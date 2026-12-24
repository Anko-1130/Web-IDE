/**
 * Bounded asynchronous texture loader. Decode and GPU upload are kept out of
 * the frame loop; resource accounting includes source, decoded and mip storage.
 */
export class TextureStreamManager {
  constructor(options = {}) {
    this.maxConcurrent = options.maxConcurrent ?? 2;
    this.maxBytes = options.maxBytes ?? 192 * 1024 * 1024;
    this.upload = options.upload || (async asset => asset);
    this.onState = options.onState || (() => {});
    this.onEvict = options.onEvict || (() => {});
    this.cache = new Map();
    this.queue = [];
    this.active = 0;
    this.usedBytes = 0;
    this.clock = 0;
    this.disposed = false;
  }

  releaseEntry(entry, nextState = "evicted") {
    if (!entry) return;
    const wasQueued = entry.state === "queued";
    entry.controller?.abort();
    if (wasQueued) entry.rejectPromise(new DOMException("Aborted", "AbortError"));
    if (entry.gpuResource) {
      this.onEvict(entry.id, entry.gpuResource);
      entry.gpuResource.dispose?.();
      entry.gpuResource = null;
    }
    if (entry.bitmap) {
      entry.bitmap.close?.();
      entry.bitmap = null;
    }
    if (entry.accounted && entry.bytes) {
      this.usedBytes = Math.max(0, this.usedBytes - entry.bytes);
      entry.accounted = false;
    }
    entry.bytes = 0;
    entry.state = nextState;
  }

  request(id, url, priority = 0) {
    if (this.disposed) return Promise.reject(new Error("Texture stream manager is disposed."));
    const cached = this.cache.get(id);
    if (cached && cached.url === url && cached.state === "ready") {
      cached.lastUsed = ++this.clock;
      return Promise.resolve(cached.gpuResource);
    }
    if (cached && cached.promise && cached.url === url) return cached.promise;
    if (cached) {
      this.releaseEntry(cached, "replaced");
      this.cache.delete(id);
    }

    const controller = new AbortController();
    let resolvePromise, rejectPromise;
    const promise = new Promise((resolve, reject) => {
      resolvePromise = resolve;
      rejectPromise = reject;
    });
    const entry = {
      id, url, priority, controller, promise, resolvePromise, rejectPromise,
      state: "queued", lastUsed: ++this.clock, bytes: 0, accounted: false,
      bitmap: null, gpuResource: null
    };
    this.cache.set(id, entry);
    this.queue.push(entry);
    this.queue.sort((a, b) => b.priority - a.priority);
    this.pump();
    return promise;
  }

  pump() {
    while (!this.disposed && this.active < this.maxConcurrent && this.queue.length) {
      const entry = this.queue.shift();
      if (entry.controller.signal.aborted || this.cache.get(entry.id) !== entry) continue;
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
      const response = await fetch(entry.url, {
        signal: entry.controller.signal,
        mode: "cors",
        credentials: "omit"
      });
      if (!response.ok) throw new Error("Texture fetch failed (" + response.status + "): " + entry.url);
      const blob = await response.blob();
      if (entry.controller.signal.aborted) throw new DOMException("Aborted", "AbortError");

      entry.state = "decoding";
      this.onState({ id: entry.id, state: entry.state });
      if (typeof createImageBitmap !== "function") {
        throw new Error("createImageBitmap is unavailable.");
      }
      entry.bitmap = await createImageBitmap(blob, {
        imageOrientation: "flipY",
        premultiplyAlpha: "none",
        colorSpaceConversion: "none"
      });
      // Source blob + decoded bitmap + complete RGBA mip chain. This is a
      // conservative budget estimate rather than the encoded download size.
      const pixelBytes = entry.bitmap.width * entry.bitmap.height * 4;
      entry.bytes = blob.size + pixelBytes + Math.ceil(pixelBytes / 3);
      if (entry.bytes > this.maxBytes) {
        throw new RangeError("Texture exceeds the configured GPU memory budget.");
      }
      if (entry.controller.signal.aborted) throw new DOMException("Aborted", "AbortError");

      entry.gpuResource = await this.upload(entry);
      if (entry.controller.signal.aborted || this.cache.get(entry.id) !== entry) {
        throw new DOMException("Aborted", "AbortError");
      }
      entry.state = "ready";
      entry.lastUsed = ++this.clock;
      this.usedBytes += entry.bytes;
      entry.accounted = true;
      this.evict(entry.id);
      this.onState({
        id: entry.id,
        state: "ready",
        width: entry.bitmap.width,
        height: entry.bitmap.height,
        accountedBytes: entry.bytes,
        residentBytes: this.usedBytes
      });
      entry.resolvePromise(entry.gpuResource);
    } catch (error) {
      entry.gpuResource?.dispose?.();
      entry.gpuResource = null;
      entry.bitmap?.close?.();
      entry.bitmap = null;
      entry.state = "error";
      if (this.cache.get(entry.id) === entry) this.cache.delete(entry.id);
      this.onState({ id: entry.id, state: "error", message: error.message });
      entry.rejectPromise(error);
    } finally {
      entry.bitmap?.close?.();
      entry.bitmap = null;
    }
  }

  evict(protectedId = null) {
    if (this.usedBytes <= this.maxBytes) return;
    const candidates = [...this.cache.values()]
      .filter(entry => entry.id !== protectedId && entry.state === "ready")
      .sort((a, b) => a.lastUsed - b.lastUsed);
    for (const entry of candidates) {
      if (this.usedBytes <= this.maxBytes) break;
      this.releaseEntry(entry);
      this.cache.delete(entry.id);
      this.onState({ id: entry.id, state: "evicted", residentBytes: this.usedBytes });
    }
  }

  touch(id) {
    const entry = this.cache.get(id);
    if (entry) entry.lastUsed = ++this.clock;
  }

  dispose() {
    this.disposed = true;
    for (const entry of this.cache.values()) this.releaseEntry(entry, "disposed");
    this.cache.clear();
    this.queue.length = 0;
    this.usedBytes = 0;
  }
}
