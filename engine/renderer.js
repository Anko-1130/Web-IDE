import {
  extractFrustumPlanes, sphereIntersectsFrustum,
  mat4LookAt, mat4Multiply, mat4Orthographic, mat4Perspective, clamp
} from "./math.js";
import { createDefaultScene } from "./scene.js";
import { WebGL2Backend } from "./webgl2-backend.js";
import { WebGPUBackend } from "./webgpu-backend.js";
import { RenderBatcher } from "./batching.js";
import { selectGeometryLOD } from "./lod.js";
import { buildDirectionalCascades } from "./shadow-cascades.js";
import { getPostProcessSettings } from "./post-processing.js";
import { TextureStreamManager } from "./texture-streaming.js";
import { loadRadianceHDR } from "./hdr-environment.js";

function replaceCanvas(canvas) {
  const replacement = canvas.cloneNode(false);
  if (canvas.parentNode) canvas.parentNode.replaceChild(replacement, canvas);
  return replacement;
}

export class EngineRenderer {
  constructor(canvas, callbacks = {}) {
    this.canvas = canvas;
    this.onCanvas = callbacks.onCanvas || (() => {});
    this.onState = callbacks.onState || (() => {});
    this.scene = createDefaultScene();
    this.backend = null;
    this.batcher = new RenderBatcher();
    this.textureManager = null;
    this.environmentController = null;
    this.environmentUrl = null;
    this.environmentFile = null;
    this.environmentIbl = null;
    this.cascadeData = null;
    this.postSettings = getPostProcessSettings("High");
    this.lastRenderBatches = null;
    this.lastCameraState = null;
    this.scene.cameraForward = new Float32Array([0, 0, -1]);
    this.scene.cameraTarget = new Float32Array([0, 0.85, 0]);
    this.preference = "auto";
    this.quality = "High";
    this.maxPixelRatio = 1.6;
    this.renderScale = 1;
    this.lowFpsSamples = 0;
    this.stableFpsSamples = 0;
    this.frameId = 0;
    this.running = false;
    this.lastTime = 0;
    this.frameCount = 0;
    this.fps = 0;
    this.frameMs = 0;
    this.lastStatsAt = 0;
    this.lastWidth = 0;
    this.lastHeight = 0;
    this.camera = {
      target: new Float32Array([0, 0.85, 0]),
      position: new Float32Array(3),
      yaw: 0.72,
      pitch: 0.48,
      distance: 10.8
    };
    this.view = new Float32Array(16);
    this.projection = new Float32Array(16);
    this.viewProjection = new Float32Array(16);
    this.frustumPlanes = Array.from({ length: 6 }, () => new Float32Array(4));
    this.visibleObjects = [];
    this.lightView = new Float32Array(16);
    this.lightProjection = new Float32Array(16);
    this.lightViewProjection = new Float32Array(16);
    this.cameraPosition = new Float32Array(3);
    this.pointerPositions = new Map();
    this.resizeObserver = null;
    this.boundFrame = time => this.frame(time);
    this.bindCanvasInput();
    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver(() => this.resize());
      const target = this.canvas.parentElement || this.canvas;
      this.resizeObserver.observe(target);
    }
    this.visibilityHandler = () => {
      if (document.hidden) this.stopLoop();
      else this.startLoop();
    };
    document.addEventListener("visibilitychange", this.visibilityHandler);
  }

  bindCanvasInput() {
    const canvas = this.canvas;
    canvas.style.touchAction = "none";
    canvas.addEventListener("contextmenu", event => event.preventDefault());
    canvas.addEventListener("pointerdown", event => {
      if (event.button !== 0 && event.pointerType === "mouse") return;
      canvas.setPointerCapture?.(event.pointerId);
      this.pointerPositions.set(event.pointerId, { x: event.clientX, y: event.clientY });
    });
    canvas.addEventListener("pointermove", event => {
      const previous = this.pointerPositions.get(event.pointerId);
      if (!previous) return;
      const dx = event.clientX - previous.x;
      const dy = event.clientY - previous.y;
      this.pointerPositions.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (this.pointerPositions.size === 1) {
        this.camera.yaw -= dx * 0.006;
        this.camera.pitch = clamp(this.camera.pitch + dy * 0.005, 0.12, 1.48);
      } else if (this.pointerPositions.size >= 2) {
        const points = [...this.pointerPositions.values()];
        const distance = Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y);
        if (this.lastPinchDistance > 0) {
          const ratio = distance / this.lastPinchDistance;
          this.camera.distance = clamp(this.camera.distance / ratio, 2.8, 65);
        }
        this.lastPinchDistance = distance;
        this.camera.target[0] -= dx * 0.004 * this.camera.distance;
        this.camera.target[2] += dy * 0.004 * this.camera.distance;
      }
    });
    const release = event => {
      this.pointerPositions.delete(event.pointerId);
      if (this.pointerPositions.size < 2) this.lastPinchDistance = 0;
    };
    canvas.addEventListener("pointerup", release);
    canvas.addEventListener("pointercancel", release);
    canvas.addEventListener("lostpointercapture", release);
    canvas.addEventListener("wheel", event => {
      event.preventDefault();
      this.camera.distance = clamp(this.camera.distance * Math.exp(event.deltaY * 0.001), 2.8, 65);
    }, { passive: false });
    canvas.addEventListener("dblclick", () => {
      this.camera.target = [0, 0.85, 0];
      this.camera.yaw = 0.72;
      this.camera.pitch = 0.48;
      this.camera.distance = 10.8;
    });
  }

  async initialize(preference = "auto") {
    this.preference = preference;
    this.stopLoop();
    this.environmentController?.abort();
    this.textureManager?.dispose();
    this.textureManager = null;
    const switchingContext = Boolean(this.backend);
    if (this.backend) {
      this.backend.dispose();
      this.backend = null;
    }
    if (switchingContext) {
      this.canvas = replaceCanvas(this.canvas);
      this.bindCanvasInput();
      this.onCanvas(this.canvas);
      if (this.resizeObserver) {
        this.resizeObserver.disconnect();
        this.resizeObserver.observe(this.canvas.parentElement || this.canvas);
      }
      this.lastWidth = 0;
      this.lastHeight = 0;
    }

    const attempts = preference === "webgl2" ? ["webgl2"] :
      preference === "webgpu" ? ["webgpu", "webgl2"] : ["webgpu", "webgl2"];
    let lastError = null;
    for (const target of attempts) {
      let attemptedBackend = null;
      try {
        if (target === "webgpu") {
          attemptedBackend = new WebGPUBackend(this.canvas);
          await attemptedBackend.initialize();
          this.backend = attemptedBackend;
        } else {
          attemptedBackend = new WebGL2Backend(this.canvas);
          await attemptedBackend.initialize();
          this.backend = attemptedBackend;
        }
        const resourceBackend = this.backend;
        this.textureManager = new TextureStreamManager({
          maxBytes: (navigator.deviceMemory || 4) <= 4 ? 64 * 1024 * 1024 : 192 * 1024 * 1024,
          upload: asset => resourceBackend.uploadTexture?.(asset) ?? Promise.resolve(null),
          onEvict: id => resourceBackend.setMaterialTexture?.(id, null),
          onState: state => this.onState({ status: "asset", asset: state })
        });
        const qualitySelect = document.getElementById("qualitySelect");
        this.setQuality(qualitySelect?.value || "High");
        if (this.environmentIbl) {
          await this.backend.setEnvironmentIBL?.(this.environmentIbl);
        } else if (this.environmentUrl) {
          await this.loadEnvironmentHDR(this.environmentUrl);
        } else if (this.environmentFile) {
          await this.loadEnvironmentHDRFile(this.environmentFile);
        }
        this.onState({
          status: "ready",
          backend: this.backend.kind,
          preference,
          message: preference === "webgpu" && this.backend.kind !== "WebGPU"
            ? "WebGPU unavailable; running WebGL2."
            : "Renderer ready."
        });
        this.resize();
        this.startLoop();
        return this.backend.kind;
      } catch (error) {
        lastError = error;
        attemptedBackend?.dispose();
        if (target === "webgpu") {
          this.canvas = replaceCanvas(this.canvas);
          this.bindCanvasInput();
          this.onCanvas(this.canvas);
          if (this.resizeObserver) {
            this.resizeObserver.disconnect();
            this.resizeObserver.observe(this.canvas.parentElement || this.canvas);
          }
        }
      }
    }
    this.onState({ status: "error", backend: "Unavailable", preference, message: lastError?.message || "No supported graphics backend." });
    throw lastError || new Error("No supported graphics backend.");
  }

  resize() {
    if (!this.backend || !this.canvas) return;
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) {
      this.stopLoop();
      return;
    }
    const ratio = Math.min(window.devicePixelRatio || 1, this.maxPixelRatio) * (this.postSettings?.renderScale || 1);
    const width = Math.max(1, Math.round(rect.width * ratio));
    const height = Math.max(1, Math.round(rect.height * ratio));
    if (width === this.lastWidth && height === this.lastHeight) {
      if (!this.running && !document.hidden) this.startLoop();
      return;
    }
    this.lastWidth = width;
    this.lastHeight = height;
    this.backend.resize(width, height);
    if (!this.running && !document.hidden) this.startLoop();
  }

  updatePostSettings() {
    this.postSettings = getPostProcessSettings(this.quality, this.renderScale);
    this.backend?.setPostProcessSettings?.(this.postSettings);
  }

  setQuality(name) {
    const allowed = ["Auto", "Mobile", "Balanced", "High", "Ultra"];
    this.quality = allowed.includes(name) ? name : "Auto";
    const mobile = window.matchMedia("(max-width: 767px)").matches;
    const lowMemory = (navigator.deviceMemory || 8) <= 4;
    const profiles = {
      Auto: mobile || lowMemory
        ? { pixelRatio: 1.15, shadowResolution: 768 }
        : { pixelRatio: 1.65, shadowResolution: 1280 },
      Mobile: { pixelRatio: 1.0, shadowResolution: 512 },
      Balanced: { pixelRatio: 1.25, shadowResolution: 768 },
      High: { pixelRatio: 1.6, shadowResolution: 1024 },
      Ultra: { pixelRatio: 2.0, shadowResolution: 1536 }
    };
    const profile = profiles[this.quality];
    this.maxPixelRatio = profile.pixelRatio;
    this.renderScale = 1;
    this.updatePostSettings();
    this.lowFpsSamples = 0;
    this.stableFpsSamples = 0;
    this.backend?.setShadowResolution(profile.shadowResolution);
    this.lastCameraState = null;
    this.lastWidth = 0;
    this.lastHeight = 0;
    this.resize();
    this.onState({
      status: this.backend ? "ready" : "loading",
      backend: this.backend?.kind,
      message: this.quality + " quality · shadow map " + profile.shadowResolution + "px"
    });
  }

  updateCamera() {
    const { target, yaw, pitch, distance } = this.camera;
    const aspect = this.canvas.width / Math.max(1, this.canvas.height);
    const light = this.scene.lightDirection;
    const shadowResolution = this.backend?.shadowSize || 1024;
    const previous = this.lastCameraState;
    if (previous &&
      previous.yaw === yaw && previous.pitch === pitch && previous.distance === distance &&
      previous.targetX === target[0] && previous.targetY === target[1] && previous.targetZ === target[2] &&
      previous.aspect === aspect && previous.shadowResolution === shadowResolution &&
      previous.lightX === light[0] && previous.lightY === light[1] && previous.lightZ === light[2]) {
      return;
    }

    const horizontal = Math.cos(pitch) * distance;
    this.cameraPosition[0] = target[0] + Math.sin(yaw) * horizontal;
    this.cameraPosition[1] = target[1] + Math.sin(pitch) * distance;
    this.cameraPosition[2] = target[2] + Math.cos(yaw) * horizontal;
    mat4LookAt(this.view, this.cameraPosition, target);
    const forwardX = target[0] - this.cameraPosition[0];
    const forwardY = target[1] - this.cameraPosition[1];
    const forwardZ = target[2] - this.cameraPosition[2];
    const forwardLength = Math.hypot(forwardX, forwardY, forwardZ) || 1;
    this.scene.cameraForward[0] = forwardX / forwardLength;
    this.scene.cameraForward[1] = forwardY / forwardLength;
    this.scene.cameraForward[2] = forwardZ / forwardLength;
    this.scene.cameraTarget[0] = target[0];
    this.scene.cameraTarget[1] = target[1];
    this.scene.cameraTarget[2] = target[2];
    this.camera.position.set(this.cameraPosition);

    const fov = Math.PI / 3.2;
    mat4Perspective(this.projection, fov, aspect, 0.08, 180);
    mat4Multiply(this.viewProjection, this.projection, this.view);
    extractFrustumPlanes(this.viewProjection, this.frustumPlanes);
    this.cascadeData = buildDirectionalCascades(
      this.camera, aspect, light,
      { near: 0.08, far: 180, fov, resolution: shadowResolution, lambda: 0.68 }
    );
    this.lastCameraState = {
      yaw, pitch, distance,
      targetX: target[0], targetY: target[1], targetZ: target[2],
      aspect, shadowResolution,
      lightX: light[0], lightY: light[1], lightZ: light[2]
    };
  }

  updateVisibleObjects() {
    this.visibleObjects.length = 0;
    for (const object of this.scene.objects) {
      const localRadius = object.geometry.boundsRadius ?? 1.75;
      const maxScale = Math.max(
        Math.abs(object.scale[0]),
        Math.abs(object.scale[1]),
        Math.abs(object.scale[2])
      );
      const radius = localRadius * maxScale;
      const lodGeometry = selectGeometryLOD(object, this.cameraPosition, this.canvas.height, Math.PI / 3.2);
      object._resolvedGeometry = lodGeometry;
      if (sphereIntersectsFrustum(this.frustumPlanes, object.position, radius)) {
        this.visibleObjects.push(object);
      }
    }
  }

  frame(now) {
    if (!this.running) return;
    if (!this.backend || this.canvas.clientWidth < 1 || this.canvas.clientHeight < 1) {
      this.stopLoop();
      return;
    }
    this.frameId = requestAnimationFrame(this.boundFrame);
    this.resize();
    const seconds = now * 0.001;
    this.lastTime = now;
    const start = performance.now();
    this.updateCamera();
    this.updateVisibleObjects();
    this.lastRenderBatches = this.batcher.build(this.scene.objects, seconds, this.cameraPosition, this.visibleObjects);
    this.backend.render(
      this.scene, this.viewProjection, this.cameraPosition, seconds,
      this.cascadeData, this.visibleObjects, this.lastRenderBatches, this.postSettings
    );
    this.frameMs = performance.now() - start;
    this.frameCount++;
    if (now - this.lastStatsAt >= 500) {
      const elapsed = Math.max(1, now - this.lastStatsAt);
      this.fps = this.frameCount * 1000 / elapsed;
      this.frameCount = 0;
      this.lastStatsAt = now;
      if (this.quality === "Auto") {
        if (this.fps < 48) {
          this.lowFpsSamples++;
          this.stableFpsSamples = 0;
          if (this.lowFpsSamples >= 3 && this.renderScale > 0.68) {
            this.renderScale = Math.max(0.68, this.renderScale - 0.1);
            this.updatePostSettings();
            this.lowFpsSamples = 0;
            this.lastWidth = 0;
            this.resize();
          }
        } else if (this.fps > 58) {
          this.stableFpsSamples++;
          this.lowFpsSamples = 0;
          if (this.stableFpsSamples >= 10 && this.renderScale < 1) {
            this.renderScale = Math.min(1, this.renderScale + 0.05);
            this.updatePostSettings();
            this.stableFpsSamples = 0;
            this.lastWidth = 0;
            this.resize();
          }
        } else {
          this.lowFpsSamples = 0;
          this.stableFpsSamples = 0;
        }
      }
      this.onState({
        status: "ready",
        backend: this.backend.kind,
        fps: Math.round(this.fps),
        frameMs: Number(this.frameMs.toFixed(2)),
        drawCalls: this.backend.drawCalls,
        resolution: this.canvas.width + "×" + this.canvas.height,
        quality: this.quality,
        renderScale: Number(this.renderScale.toFixed(2))
      });
    }
  }

  async loadEnvironmentHDR(url, options = {}) {
    if (!this.backend) throw new Error("Renderer backend is not initialized.");
    this.environmentController?.abort();
    const controller = new AbortController();
    this.environmentController = controller;
    this.environmentUrl = url;
    this.environmentFile = null;
    this.onState({ status: "environment", message: "Loading HDR environment and prefiltering GGX mips…" });
    const result = await loadRadianceHDR(url, {
      signal: controller.signal,
      environmentSize: options.environmentSize || 128,
      irradianceSize: options.irradianceSize || 16,
      prefilterSize: options.prefilterSize || 64,
      diffuseSamples: options.diffuseSamples || 48,
      specularSamples: options.specularSamples || 48
    });
    if (controller.signal.aborted || !this.backend) return null;
    await this.backend.setEnvironmentIBL?.(result.ibl);
    this.environmentIbl = result.ibl;
    this.onState({ status: "ready", backend: this.backend.kind, message: "HDR environment and GGX prefilter mips are ready." });
    return result;
  }

  loadTexture(id, url, priority = 0) {
    if (!this.textureManager) return Promise.reject(new Error("Texture streaming is not initialized."));
    return this.textureManager.request(id, url, priority).then(resource => {
      this.backend?.setMaterialTexture?.(id, resource);
      return resource;
    });
  }

  async loadEnvironmentHDRFile(file, options = {}) {
    if (!this.backend) throw new Error("Renderer backend is not initialized.");
    this.environmentController?.abort();
    const controller = new AbortController();
    this.environmentController = controller;
    const { parseRadianceHDRAsync, prefilterRadianceHDR } = await import("./hdr-environment.js");
    this.environmentFile = file;
    this.environmentUrl = null;
    const hdr = await parseRadianceHDRAsync(await file.arrayBuffer(), { signal: controller.signal });
    const ibl = await prefilterRadianceHDR(hdr, {
      signal: controller.signal,
      environmentSize: options.environmentSize || 128,
      irradianceSize: options.irradianceSize || 16,
      prefilterSize: options.prefilterSize || 64,
      diffuseSamples: options.diffuseSamples || 48,
      specularSamples: options.specularSamples || 48
    });
    if (controller.signal.aborted || !this.backend) return null;
    await this.backend.setEnvironmentIBL?.(ibl);
    this.environmentIbl = ibl;
    return { hdr, ibl };
  }

  startLoop() {
    if (this.running || document.hidden) return;
    this.running = true;
    this.lastTime = 0;
    this.lastStatsAt = performance.now();
    this.frameId = requestAnimationFrame(this.boundFrame);
  }

  stopLoop() {
    this.running = false;
    if (this.frameId) cancelAnimationFrame(this.frameId);
    this.frameId = 0;
  }

  dispose() {
    this.stopLoop();
    if (this.resizeObserver) this.resizeObserver.disconnect();
    document.removeEventListener("visibilitychange", this.visibilityHandler);
    this.environmentController?.abort();
    this.textureManager?.dispose();
    this.textureManager = null;
    if (this.backend) this.backend.dispose();
    this.backend = null;
  }
}
