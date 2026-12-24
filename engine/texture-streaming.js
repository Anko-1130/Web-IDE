/**
 * Bounded asynchronous texture loader. Decoding/network work is never started
 * from the frame loop; GPU upload happens only after a completed decode.
 */
export class TextureStreamManager {
  constructor(options = {}) {
    this.maxConcurrent = options.maxConcurrent ?? 2;
    this.maxBytes = options.maxBytes ?? 192 * 1024 * 1024;
    this.upload = options.upload || (async asset => asset);
    this.onState = options.onState || (() => {});
    this.cache = new Map();
    this.queue = [];
    this.active = 0;
    this.usedBytes = 0;
    this.clock = 0;
    this.disposed = false;
  }

  request(id, url, priority = 0) {
    if (this.disposed) return Promise.reject(new Error("Texture stream manager is disposed."));
    const cached = this.cache.get(id);
    if (cached && cached.url === url && cached.state === "ready") {
      cached.lastUsed = ++this.clock;
      return Promise.resolve(cached.gpuResource);
    }
    if (cached && cached.promise && cached.url === url) return cached.promise;
    const controller = new AbortController();
    let resolvePromise, rejectPromise;
    const promise = new Promise((resolve, reject) => { resolvePromise = resolve; rejectPromise = reject; });
    const entry = {
      id, url, priority, controller, promise, resolvePromise, rejectPromise,
      state: "queued", lastUsed: ++this.clock, bytes: 0, bitmap: null, gpuResource: null
    };
    const previous = this.cache.get(id);
    previous?.controller?.abort();
    this.cache.set(id, entry);
    this.queue.push(entry);
    this.queue.sort((a, b) => b.priority - a.priority);
    this.pump();
    return promise;
  }

  pump() {
    while (!this.disposed && this.active < this.maxConcurrent && this.queue.length) {
      const entry = this.queue.shift();
      if (entry.controller.signal.aborted) continue;
      this.active++;
      this.load(entry).finally(() => {
        this.active--;
        this.pump();
      });
    }
  }

  async load(entry) {
    try {
      entry.state = "fetching";
      this.onState({ id: entry.id, state: entry.state });
      const response = await fetch(entry.url, { signal: entry.controller.signal, mode: "cors", credentials: "omit" });
      if (!response.ok) throw new Error("Texture fetch failed (" + response.status + "): " + entry.url);
      const blob = await response.blob();
      if (entry.controller.signal.aborted) throw new DOMException("Aborted", "AbortError");
      entry.bytes = blob.size;
      entry.state = "decoding";
      this.onState({ id: entry.id, state: entry.state });
      if (typeof createImageBitmap !== "function") throw new Error("createImageBitmap is unavailable.");
      entry.bitmap = await createImageBitmap(blob, { imageOrientation: "flipY", premultiplyAlpha: "none", colorSpaceConversion: "none" });
      entry.gpuResource = await this.upload(entry);
      if (entry.controller.signal.aborted) throw new DOMException("Aborted", "AbortError");
      entry.state = "ready";
      entry.lastUsed = ++this.clock;
      this.usedBytes += entry.bytes;
      this.evict();
      this.onState({ id: entry.id, state: "ready", width: entry.bitmap.width, height: entry.bitmap.height });
      entry.resolvePromise(entry.gpuResource);
    } catch (error) {
      entry.state = "error";
      this.onState({ id: entry.id, state: "error", message: error.message });
      entry.rejectPromise(error);
    } finally {
      entry.bitmap?.close?.();
      entry.bitmap = null;
    }
  }

  evict() {
    if (this.usedBytes <= this.maxBytes) return;
    const candidates = [...this.cache.values()]
      .filter(entry => entry.state === "ready")
      .sort((a, b) => a.lastUsed - b.lastUsed);
    for (const entry of candidates) {
      if (this.usedBytes <= this.maxBytes) break;
      entry.gpuResource?.dispose?.();
      this.usedBytes -= entry.bytes;
      entry.state = "evicted";
      entry.gpuResource = null;
    }
  }

  touch(id) {
    const entry = this.cache.get(id);
    if (entry) entry.lastUsed = ++this.clock;
  }

  dispose() {
    this.disposed = true;
    for (const entry of this.cache.values()) {
      entry.controller?.abort();
      entry.gpuResource?.dispose?.();
      entry.bitmap?.close?.();
    }
    this.cache.clear();
    this.queue.length = 0;
    this.usedBytes = 0;
  }
}
