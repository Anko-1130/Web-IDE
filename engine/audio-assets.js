const MAX_AUDIO_BYTES = 128 * 1024 * 1024;
const MAX_DECODED_AUDIO_BYTES = 256 * 1024 * 1024;
const MIME_BY_EXTENSION = {
  wav: "audio/wav", mp3: "audio/mpeg", ogg: "audio/ogg", opus: "audio/ogg; codecs=opus",
  m4a: "audio/mp4", aac: "audio/aac", flac: "audio/flac", weba: "audio/webm"
};

function audioMime(file) {
  if (file.type && file.type.startsWith("audio/")) return file.type;
  const extension = String(file.name || "").toLowerCase().split(".").pop();
  return MIME_BY_EXTENSION[extension] || "audio/unknown";
}
function supportedAudioFile(file) {
  const extension = String(file.name || "").toLowerCase().split(".").pop();
  return Boolean(MIME_BY_EXTENSION[extension]) || (typeof file.type === "string" && file.type.startsWith("audio/"));
}
function clamp(value, min, max, fallback) {
  return Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;
}

export class AudioAssetManager {
  constructor(options = {}) {
    this.AudioContextClass = options.AudioContextClass || globalThis.AudioContext || globalThis.webkitAudioContext || null;
    this.AudioClass = options.AudioClass || globalThis.Audio || null;
    this.urlApi = options.urlApi || globalThis.URL;
    this.onState = options.onState || (() => {});
    this.context = null;
    this.assets = new Map();
    this.playbacks = new Map();
    this.sequence = 0;
    this.disposed = false;
  }

  ensureContext() {
    if (this.disposed) throw new Error("Audio manager is disposed.");
    if (!this.AudioContextClass) throw new Error("このブラウザーはWeb Audio APIに対応していません。");
    if (!this.context) this.context = new this.AudioContextClass({ latencyHint: "interactive" });
    return this.context;
  }

  canPlayNatively(mime) {
    if (!this.AudioClass) return false;
    try {
      const probe = new this.AudioClass();
      const support = probe.canPlayType?.(mime);
      return support === "probably" || support === "maybe";
    } catch {
      return false;
    }
  }

  async importFile(file, options = {}) {
    if (!file || typeof file.arrayBuffer !== "function") throw new TypeError("Audio file is required.");
    if (!supportedAudioFile(file)) throw new Error("対応していない音声形式です。WAV、MP3、Ogg、AAC、M4A、FLACを選択してください。");
    if (!Number.isFinite(file.size) || file.size < 0 || file.size > MAX_AUDIO_BYTES) throw new RangeError("音声ファイルは128 MB以下にしてください。");
    if (this.disposed) throw new Error("Audio manager is disposed.");
    const mime = audioMime(file);
    let buffer = null, nativeFallback = false, decodeError = null;

    if (this.AudioContextClass) {
      try {
        const context = this.ensureContext();
        if (context.state === "suspended") await context.resume();
        const bytes = await file.arrayBuffer();
        buffer = await context.decodeAudioData(bytes.slice(0));
        const decodedBytes = buffer.length * buffer.numberOfChannels * 4;
        if (!Number.isFinite(decodedBytes) || decodedBytes > MAX_DECODED_AUDIO_BYTES) {
          throw new RangeError("デコード後の音声データが256 MBを超えるため読み込めません。");
        }
      } catch (error) {
        if (error instanceof RangeError) throw error;
        decodeError = error;
      }
    }

    if (!buffer) {
      if (!this.canPlayNatively(mime)) {
        const cause = decodeError ? " Web Audio APIでのデコードにも失敗しました。" : "";
        throw new Error("このブラウザーは " + mime + " を再生できません。" + cause + " WAVまたはMP3など、ブラウザーが対応する形式へ変換してください。", { cause: decodeError || undefined });
      }
      nativeFallback = true;
    }
    if (this.disposed) throw new Error("Audio manager was disposed during import.");

    const id = options.id || ("audio-" + (++this.sequence).toString(36) + "-" + Date.now().toString(36));
    if (typeof id !== "string" || !id || id.length > 160) throw new TypeError("Audio asset ID is invalid.");
    if (this.assets.has(id)) this.remove(id);
    const asset = {
      id, name: String(file.name || "audio").slice(0, 128), type: mime,
      size: file.size, duration: buffer?.duration ?? null, channels: buffer?.numberOfChannels ?? null,
      sampleRate: buffer?.sampleRate ?? null, buffer, file, nativeFallback
    };
    this.assets.set(id, asset);
    this.onState({ type: "imported", asset: this.describe(asset) });
    return this.describe(asset);
  }

  describe(asset) {
    return {
      id: asset.id, name: asset.name, type: asset.type, size: asset.size,
      duration: asset.duration, channels: asset.channels, sampleRate: asset.sampleRate,
      playbackBackend: asset.nativeFallback ? "html-audio" : "web-audio",
      spatialAudio: !asset.nativeFallback
    };
  }
  list() { return [...this.assets.values()].map(asset => this.describe(asset)); }

  play(id, options = {}) {
    const asset = this.assets.get(id);
    if (!asset) throw new Error("指定された音声アセットが見つかりません。");
    this.stop(id);
    if (asset.nativeFallback) return this.playNative(asset, options);
    const context = this.ensureContext();
    const source = context.createBufferSource();
    const gain = context.createGain();
    source.buffer = asset.buffer;
    source.loop = Boolean(options.loop);
    gain.gain.value = clamp(options.volume, 0, 1, 1);
    let panner = null;
    if (options.spatial !== false && typeof context.createPanner === "function") {
      panner = context.createPanner();
      panner.panningModel = "HRTF";
      panner.distanceModel = "inverse";
      panner.refDistance = 1;
      panner.maxDistance = 100;
      panner.rolloffFactor = 1;
      source.connect(panner);
      panner.connect(gain);
    } else source.connect(gain);
    gain.connect(context.destination);
    const offset = clamp(options.offset ?? asset.resumeOffset, 0, asset.duration, 0);
    const playback = { id, source, gain, panner, startedAt: context.currentTime, offset, paused: false, loop: source.loop, native: false };
    this.playbacks.set(id, playback);
    source.onended = () => {
      if (this.playbacks.get(id) === playback) {
        this.playbacks.delete(id);
        asset.resumeOffset = 0;
        this.onState({ type: "ended", id });
      }
    };
    source.start(0, offset);
    if (options.position) this.setPosition(id, options.position);
    this.onState({ type: "playing", id, backend: "web-audio" });
    return id;
  }

  playNative(asset, options = {}) {
    if (!this.AudioClass || !this.urlApi?.createObjectURL) throw new Error("HTMLAudioElementによるフォールバック再生を利用できません。");
    const audio = new this.AudioClass();
    const objectUrl = this.urlApi.createObjectURL(asset.file);
    audio.src = objectUrl;
    audio.preload = "auto";
    audio.loop = Boolean(options.loop);
    audio.volume = clamp(options.volume, 0, 1, 1);
    const offset = clamp(options.offset ?? asset.resumeOffset, 0, Number.isFinite(asset.duration) ? asset.duration : Number.MAX_SAFE_INTEGER, 0);
    const playback = { id: asset.id, audio, objectUrl, offset, startedAt: 0, loop: audio.loop, native: true };
    this.playbacks.set(asset.id, playback);
    const cleanup = () => {
      if (this.playbacks.get(asset.id) !== playback) return;
      this.playbacks.delete(asset.id);
      asset.resumeOffset = 0;
      this.revokePlaybackUrl(playback);
      this.onState({ type: "ended", id: asset.id });
    };
    audio.addEventListener?.("ended", cleanup, { once: true });
    audio.onended ||= cleanup;
    if (offset > 0) {
      const seek = () => {
        try { audio.currentTime = offset; } catch {}
        audio.removeEventListener?.("loadedmetadata", seek);
      };
      audio.addEventListener?.("loadedmetadata", seek, { once: true });
    }
    const started = audio.play?.();
    if (started && typeof started.catch === "function") {
      started.catch(error => {
        if (this.playbacks.get(asset.id) === playback) {
          this.playbacks.delete(asset.id);
          this.revokePlaybackUrl(playback);
          this.onState({ type: "error", id: asset.id, message: error?.message || "Audio playback was rejected." });
        }
      });
    }
    this.onState({ type: "playing", id: asset.id, backend: "html-audio", spatial: false });
    return asset.id;
  }

  revokePlaybackUrl(playback) {
    if (playback?.objectUrl && this.urlApi?.revokeObjectURL) {
      this.urlApi.revokeObjectURL(playback.objectUrl);
      playback.objectUrl = null;
    }
  }

  pause(id) {
    const playback = this.playbacks.get(id);
    if (!playback) return false;
    if (playback.native) {
      playback.offset = Number.isFinite(playback.audio.currentTime) ? playback.audio.currentTime : playback.offset;
      const asset = this.assets.get(id);
      if (asset) asset.resumeOffset = playback.offset;
      playback.audio.pause?.();
      this.playbacks.delete(id);
      this.revokePlaybackUrl(playback);
      this.onState({ type: "paused", id, offset: playback.offset, backend: "html-audio" });
      return playback.offset;
    }
    const context = this.context;
    const asset = this.assets.get(id);
    if (asset?.duration) {
      const elapsed = Math.max(0, context.currentTime - playback.startedAt);
      playback.offset = playback.loop ? (playback.offset + elapsed) % asset.duration : Math.min(asset.duration, playback.offset + elapsed);
      asset.resumeOffset = playback.offset;
    }
    playback.source.onended = null;
    try { playback.source.stop(); } catch {}
    playback.source.disconnect();
    playback.panner?.disconnect();
    playback.gain.disconnect();
    this.playbacks.delete(id);
    this.onState({ type: "paused", id, offset: playback.offset });
    return playback.offset;
  }

  stop(id) {
    const playback = this.playbacks.get(id);
    if (!playback) {
      const asset = this.assets.get(id);
      if (asset) asset.resumeOffset = 0;
      return false;
    }
    const asset = this.assets.get(id);
    if (asset) asset.resumeOffset = 0;
    if (playback.native) {
      playback.audio.onended = null;
      playback.audio.pause?.();
      try { playback.audio.removeAttribute?.("src"); playback.audio.load?.(); } catch {}
      this.revokePlaybackUrl(playback);
    } else {
      playback.source.onended = null;
      try { playback.source.stop(); } catch {}
      playback.source.disconnect();
      playback.panner?.disconnect();
      playback.gain.disconnect();
    }
    this.playbacks.delete(id);
    this.onState({ type: "stopped", id });
    return true;
  }

  setPosition(id, position) {
    const playback = this.playbacks.get(id);
    if (!playback || playback.native || !playback.panner || !position || position.length < 3 ||
      ![position[0], position[1], position[2]].every(Number.isFinite)) return false;
    const p = playback.panner;
    if (p.positionX) {
      p.positionX.value = position[0]; p.positionY.value = position[1]; p.positionZ.value = position[2];
    } else p.setPosition(position[0], position[1], position[2]);
    return true;
  }

  resumeAsset(id, options = {}) {
    const asset = this.assets.get(id);
    if (!asset) throw new Error("指定された音声アセットが見つかりません。");
    return this.play(id, { ...options, offset: options.offset ?? asset.resumeOffset ?? 0 });
  }

  pauseAll() { for (const id of [...this.playbacks.keys()]) this.pause(id); }
  stopAll() { for (const id of [...this.playbacks.keys()]) this.stop(id); }
  suspend() {
    if (!this.context || this.context.state === "closed" || this.context.state === "suspended") return Promise.resolve(false);
    return this.context.suspend().then(() => true);
  }
  resume() {
    if (!this.context || this.context.state === "closed" || this.context.state === "running") return Promise.resolve(false);
    return this.context.resume().then(() => true);
  }

  remove(id) {
    this.stop(id);
    return this.assets.delete(id);
  }

  dispose() {
    if (this.disposed) return;
    this.stopAll();
    this.disposed = true;
    this.assets.clear();
    const context = this.context;
    this.context = null;
    if (context && context.state !== "closed") void context.close();
  }
}
