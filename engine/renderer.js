import {
  extractFrustumPlanes, sphereIntersectsFrustum,
  mat4LookAt, mat4Multiply, mat4Orthographic, mat4Perspective, mat4Invert, clamp
} from "./math.js";
import { createDefaultScene } from "./scene.js";
import { WebGL2Backend } from "./webgl2-backend.js";
import { WebGPUBackend } from "./webgpu-backend.js";
import { RenderBatcher } from "./batching.js";
import { buildDirectionalCascades } from "./shadow-cascades.js";
import { getPostProcessSettings, normalizeColorGrading } from "./post-processing.js";
import { TextureStreamManager } from "./texture-streaming.js";
import { loadRadianceHDR } from "./hdr-environment.js";
import { createRainStreakGeometry, createWaterSplashGeometry, createSphere } from "./geometry.js";
import { RainSystem } from "./weather.js";
import { WaterSurfaceSimulation } from "./water-surface.js";
import { WaterDropletSystem } from "./water-optics.js";
import { validateReflectionProbe,validateReflectionProbes } from "./reflection-probes.js";
import { validateAreaLight } from "./ltc-area-lights.js";
import { createPlanarReflectionCamera, normalizePlanarReflectionPlane } from "./planar-reflections.js";
import { WorldRadianceCache } from "./radiance-cache.js";
import { buildSceneRadianceInputs } from "./scene-radiance.js";
import { updateWorldTransforms, setObjectParent as reparentSceneObject, getWorldPosition } from "./scene-transform.js";
import { AudioAssetManager } from "./audio-assets.js";
import { sampleAnimationChannel, composeQuaternionMatrix, deformSkinnedGeometry } from "./animation.js";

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
    this.scene.reflectionProbe = null;
    this.scene.planarReflection = null;
    this.rainSystem = new RainSystem(createRainStreakGeometry());
    this.waterSurface = new WaterSurfaceSimulation();
    this.waterDropletSystem=new WaterDropletSystem({capacity:128});
    this.waterDropletSurfaceResolver=null;
    this.waterDropletGeometry=createSphere(12,8);
    this.waterDropletObjects=Array.from({length:128},(_,index)=>({
      name:"Surface water droplet "+index,
      geometry:this.waterDropletGeometry,
      position:[0,-1000,0],
      scale:[0,0,0],
      color:[0.96,0.985,1.0],
      metalness:0,
      roughness:0.045,
      opacity:1,
      wetness:0,
      puddleStrength:0,
      rippleStrength:0,
      waterDroplet:true,
      transmission:1,
      waterAbsorptionColor:[0.025,0.008,0.003],
      castShadow:false,
      instanceBatchGroup:"water-droplets"
    }));
    this.radianceCache = new WorldRadianceCache({
      cellSize:1,maxCells:8192,neighborRadius:1,maxBounces:4,temporalWeight:0.55
    });
    this.radianceCacheSamples=null;
    this.radianceCacheVisibilityTest=null;
    this.radianceCacheBounceCount=4;
    this.radianceCacheAutomatic=true;
    this.radianceCacheAutoOptions={maxSamples:768,bounceCount:4,updateInterval:1.0};
    this.radianceCacheRefreshPending=false;
    this.radianceCacheUpdateInterval=1.0;
    this.radianceCacheAccumulator=0;
    this.radianceCacheOrigin=[-16,-16,-16];
    this.scene.radianceCacheVolume=null;
    this.scene.radianceCacheOrigin=this.radianceCacheOrigin;
    this.scene.radianceCacheCellSize=1;
    this.scene.radianceCacheVersion=0;
    this.scene.waterSurfaceHeight = this.waterSurface.height;
    this.scene.waterSurfaceFoam = this.waterSurface.foam;
    this.waterSplashGeometry=createWaterSplashGeometry();
    this.waterSplashStates=new Array(96).fill(null);
    this.waterSplashCursor=0;
    this.waterSplashObjects=this.waterSplashStates.map((_,index)=>({
      name:"Rain impact splash "+index,
      geometry:this.waterSplashGeometry,
      position:[0,-1000,0],
      scale:[0,0,0],
      color:[0.72,0.86,0.93],
      metalness:0,
      roughness:0.18,
      opacity:0,
      unlit:true,
      instanceBatchGroup:"weather-water-splash",
      castShadow:false,
      rotationY:0
    }));
    this.rainSystem.objects.forEach(object=>{object.webideSystemObject=true;});
    this.waterSplashObjects.forEach(object=>{object.webideSystemObject=true;});
    this.waterDropletObjects.forEach(object=>{object.webideSystemObject=true;});
    this.scene.objects.push(...this.rainSystem.objects,...this.waterSplashObjects,...this.waterDropletObjects);
    this.assetFiles = new Map();
    this.animationClips = new Map();
    this.activeAnimations = new Set();
    this.audioAssets = new AudioAssetManager({
      onState: state => this.canvas.ownerDocument?.defaultView?.dispatchEvent(
        new CustomEvent("webide:audio-state",{detail:state})
      )
    });
    this.audioEmitters = new Map();
    this.scene.weather = {
      timeSeconds: 0,
      rainIntensity: this.rainSystem.rainIntensity,
      windX: this.rainSystem.windX,
      windZ: this.rainSystem.windZ,
      surfaceWetness: 0
    };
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
    this.quality = "Fixed";
    this.disposed = false;
    this.frameCallbacks = new Set();
    this.recoveryPromise = null;
    this.deviceLostHandler = event => {
      if (this.disposed || this.backend?.kind !== "WebGPU" || this.recoveryPromise) return;
      this.onState({ status: "recovering", backend: "WebGPU", message: "WebGPU device lost; switching to WebGL2…" });
      this.recoveryPromise = this.initialize("auto", { excludeWebGPU: true })
        .catch(error => this.onState({ status: "error", backend: "Unavailable", message: error.message }))
        .finally(() => { this.recoveryPromise = null; });
    };
    window.addEventListener("engine-device-lost", this.deviceLostHandler);
    this.renderScale = 1;
    this.sceneView = document.getElementById("sceneView");
    this.sceneVisible = this.isSceneVisible();
    this.sceneVisibilityObserver = typeof IntersectionObserver !== "undefined"
      ? new IntersectionObserver(entries => {
          const entry = entries[entries.length - 1];
          this.sceneVisible = Boolean(entry?.isIntersecting && entry.intersectionRatio > 0);
          if (this.sceneVisible && !document.hidden) this.startLoop();
          else this.stopLoop();
        }, { threshold: 0 })
      : null;
    this.sceneVisibilityObserver?.observe(this.sceneView || this.canvas);
    this.frameId = 0;
    this.running = false;
    this.lastTime = 0;
    this.lastFrameTimestamp = 0;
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
    this.scene.cameraViewMatrix = this.view;
    this.projection = new Float32Array(16);
    this.inverseProjection = new Float32Array(16);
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
      if (document.hidden || !this.isSceneVisible()) this.stopLoop();
      else { this.sceneVisible = true; this.startLoop(); }
    };
    document.addEventListener("visibilitychange", this.visibilityHandler);
  }

  isSceneVisible() {
    if (document.hidden) return false;
    const target = this.sceneView || this.canvas;
    const rect = target?.getBoundingClientRect();
    return Boolean(target && target.getClientRects().length && rect?.width > 0 && rect?.height > 0);
  }

  bindCanvasInput() {
    const canvas = this.canvas;
    canvas.style.touchAction = "none";
    canvas.addEventListener("webglcontextlost", event => {
      event.preventDefault();
      if (this.disposed || this.backend?.kind !== "WebGL2" || this.recoveryPromise) return;
      this.onState({ status: "recovering", backend: "WebGL2", message: "WebGL2 context lost; attempting WebGPU…" });
      this.recoveryPromise = this.initialize("auto", { excludeWebGL2: true })
        .catch(error => this.onState({ status: "error", backend: "Unavailable", message: error.message }))
        .finally(() => { this.recoveryPromise = null; });
    });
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

  async initialize(preference = "auto", options = {}) {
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

    const attempts = options.excludeWebGPU ? ["webgl2"] :
      options.excludeWebGL2 ? ["webgpu"] : ["webgpu", "webgl2"];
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
          maxBytes: 192 * 1024 * 1024,
          upload: asset => resourceBackend.uploadTexture?.(asset) ?? Promise.resolve(null),
          onEvict: id => resourceBackend.setMaterialTexture?.(id, null),
          onState: state => this.onState({ status: "asset", asset: state })
        });
        this.setQuality();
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
          message: this.backend.kind === "WebGPU"
            ? "WebGPU initialized successfully."
            : "WebGPU unavailable or initialization failed; running WebGL2."
        });
        this.resize();
        this.startLoop();
        return this.backend.kind;
      } catch (error) {
        lastError = error;
        this.textureManager?.dispose();
        this.textureManager = null;
        if (this.backend === attemptedBackend) this.backend = null;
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
    if (!this.sceneVisible || !this.isSceneVisible()) { this.stopLoop(); return; }
    const ratio = Math.max(1, window.devicePixelRatio || 1);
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

  setColorGrading(settings={}) {
    const current=this.postSettings.colorGrading||normalizeColorGrading();
    this.postSettings={
      ...this.postSettings,
      colorGrading:normalizeColorGrading({...current,...settings})
    };
    this.backend?.setPostProcessSettings?.(this.postSettings);
    return {
      ...this.postSettings.colorGrading,
      lift:this.postSettings.colorGrading.lift.slice(),
      gamma:this.postSettings.colorGrading.gamma.slice(),
      gain:this.postSettings.colorGrading.gain.slice()
    };
  }

  resetColorGrading() {
    return this.setColorGrading({
      lift:[0,0,0],gamma:[1,1,1],gain:[1,1,1],
      saturation:1,contrast:1,temperature:0
    });
  }

  updatePostSettings() {
    this.postSettings = getPostProcessSettings(this.quality, this.renderScale);
    this.backend?.setPostProcessSettings?.(this.postSettings);
  }

  setQuality() {
    // Compatibility entry point: visual quality is deliberately invariant.
    this.quality = "Fixed";
    this.renderScale = 1;
    this.postSettings = getPostProcessSettings();
    this.backend?.setPostProcessSettings?.(this.postSettings);
    this.backend?.setShadowResolution(1024);
    this.lastCameraState = null;
    this.lastWidth = 0;
    this.lastHeight = 0;
    this.resize();
    this.onState({
      status: this.backend ? "ready" : "loading",
      backend: this.backend?.kind,
      message: "Fixed rendering quality · native viewport resolution · 1024px shadow maps"
    });
  }

  focusObject(object) {
    if (!object || !this.scene?.objects?.includes(object)) return false;
    const localPosition=object.position;
    if (!localPosition||localPosition.length<3||
      ![localPosition[0],localPosition[1],localPosition[2]].every(Number.isFinite)) return false;
    try{updateWorldTransforms(this.scene.objects);}catch{return false;}
    const position = getWorldPosition(object);
    if (!position || position.length < 3 ||
      ![position[0], position[1], position[2]].every(Number.isFinite)) return false;
    const scale = object._worldScale || object.scale || [1,1,1];
    const maxScale = Math.max(Math.abs(scale[0]),Math.abs(scale[1]),Math.abs(scale[2]),0.1);
    const authoredRadius = object.geometry?.boundsRadius;
    const radius = (Number.isFinite(authoredRadius) && authoredRadius > 0 ? authoredRadius : 1) * maxScale;
    this.camera.target.set(position);
    this.camera.distance = clamp(radius * 3.5 + 2, 2.8, 65);
    this.lastCameraState = null;
    if (this.backend) this.updateCamera();
    return true;
  }

  setObjectParent(object,parent) {
    const result=reparentSceneObject(object,parent,this.scene.objects);
    this.lastRenderBatches=null;
    return result;
  }

  addSceneObject(object) {
    if(!object||typeof object!=="object") throw new TypeError("Scene object is required.");
    if(this.scene.objects.includes(object)) throw new Error("Scene object is already in this scene.");
    this.scene.objects.push(object);
    return object;
  }

  removeSceneObject(object,{preserveChildren=true}={}) {
    const index=this.scene.objects.indexOf(object);
    if(index<0) return false;
    updateWorldTransforms(this.scene.objects);
    const children=this.scene.objects.filter(candidate=>candidate.parent===object);
    for(const child of children) {
      if(preserveChildren) reparentSceneObject(child,null,this.scene.objects);
      else child.parent=null;
    }
    this.scene.objects.splice(index,1);
    const emitter=this.audioEmitters.get(object);
    if(emitter)this.audioAssets?.stop(emitter.id);
    this.audioEmitters.delete(object);
    this.lastRenderBatches=null;
    return true;
  }

  async importMeshFile(file,associatedFiles=[file]) {
    if(!file) throw new TypeError("Mesh file is required.");
    const {parseMeshFile}=await import("./mesh-import.js");
    const imported=await parseMeshFile(file,associatedFiles);
    const prefix="mesh-"+Date.now().toString(36)+"-"+Math.random().toString(36).slice(2,7);
    const textureIds=new Map();
    for(const [key,imageFile] of imported.textures) {
      const id=prefix+"-"+key;
      await this.loadTextureFile(imageFile,id);
      textureIds.set(key,id);
    }
    for(const object of imported.objects) {
      for(const role of ["baseColorMap","normalMap","metallicRoughnessMap","emissiveMap","occlusionMap"]) {
        if(object[role]&&textureIds.has(object[role])) object[role]=textureIds.get(object[role]);
      }
      object.webideCreated=true;
      object.assetSource=file.name;
      this.scene.objects.push(object);
    }
    for(const animation of imported.animations||[]) {
      let name=animation.name,ordinal=2;
      while(this.animationClips.has(name)) name=animation.name+" ("+(ordinal++)+")";
      const clip={...animation,name,sourceFile:file.name};
      this.animationClips.set(name,clip);
    }
    updateWorldTransforms(this.scene.objects);
    return imported.objects;
  }

  playAnimation(name,options={}) {
    const clip=typeof name==="string"?this.animationClips.get(name):name;
    if(!clip||!Array.isArray(clip.channels)||!clip.channels.length) {
      throw new Error("指定されたアニメーションクリップが見つかりません。");
    }
    const speed=options.speed??1;
    if(!Number.isFinite(speed)||speed<=0||speed>8) throw new RangeError("Animation speed must be in (0, 8].");
    const state={
      clip,time:Math.max(0,Math.min(clip.duration,Number(options.startTime)||0)),
      speed,loop:options.loop!==false,playing:true
    };
    for(const channel of clip.channels){
      const object=channel.targetObject;
      if(!object)throw new Error("Animation channel is not linked to a scene object.");
      object._animationBase ||= {
        position:[...(object.gltfTRS?.position||object.position)],
        rotation:[...(object.gltfTRS?.rotation||object.rotationQuaternion||[0,0,0,1])],
        scale:[...(object.gltfTRS?.scale||object.scale)]
      };
    }
    this.activeAnimations.add(state);
    return state;
  }

  stopAnimation(stateOrName=null) {
    let stopped=0;
    for(const state of [...this.activeAnimations]){
      if(stateOrName!==null&&stateOrName!==state&&stateOrName!==state.clip.name)continue;
      state.playing=false;
      this.activeAnimations.delete(state);
      for(const channel of state.clip.channels){
        const object=channel.targetObject,base=object?._animationBase;
        if(!object||!base)continue;
        object.position=[...base.position];
        object.rotationQuaternion=[...base.rotation];
        object.scale=[...base.scale];
        object.localMatrix=composeQuaternionMatrix(object.position,object.rotationQuaternion,object.scale);
        object.rotation=[0,0,0];
        object.rotationX=object.rotationY=object.rotationZ=0;
      }
      stopped++;
    }
    return stopped;
  }

  updateAnimations(deltaSeconds) {
    for(const state of [...this.activeAnimations]){
      const clip=state.clip;
      state.time+=Math.max(0,deltaSeconds)*state.speed;
      if(clip.duration>0&&state.time>clip.duration){
        if(state.loop)state.time%=clip.duration;
        else {
          state.time=clip.duration;
          state.playing=false;
          this.activeAnimations.delete(state);
        }
      }
      for(const channel of clip.channels){
        const object=channel.targetObject;
        const base=object._animationBase;
        const value=sampleAnimationChannel(channel,state.time);
        if(channel.path==="translation")object.position=Array.from(value);
        else if(channel.path==="rotation")object.rotationQuaternion=Array.from(value);
        else if(channel.path==="scale")object.scale=Array.from(value);
        object.localMatrix=composeQuaternionMatrix(object.position,object.rotationQuaternion||base.rotation,object.scale);
      }
    }
  }

  updateSkinnedMeshes() {
    for(const object of this.scene.objects){
      if(object.skin&&object.geometry?.skinJoints) deformSkinnedGeometry(object);
    }
  }

  async loadTextureFile(file,id=null) {
    if(!file||typeof file.arrayBuffer!=="function") throw new TypeError("Texture file is required.");
    if(file.size>64*1024*1024) throw new RangeError("Texture files must be 64 MB or smaller.");
    const extension=String(file.name||"").toLowerCase().split(".").pop();
    const supported=["png","jpg","jpeg","webp","avif","bmp","gif"];
    if(!supported.includes(extension) || (file.type && !file.type.startsWith("image/"))) {
      throw new Error("対応していない画像形式です。PNG、JPEG、WebP、AVIF、BMP、GIFに対応しています。");
    }
    const assetId=id||("texture-"+Date.now().toString(36)+"-"+Math.random().toString(36).slice(2,8));
    const url=URL.createObjectURL(file);
    try {
      await this.loadTexture(assetId,url,10);
      this.assetFiles.set(assetId,file);
      return assetId;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  async importAudioFile(file) {
    const id=await this.audioAssets.importFile(file);
    this.assetFiles.set(id,file);
    return id;
  }

  async restorePersistentAssets(assets) {
    for(const asset of assets||[]) {
      if(!asset?.file||typeof asset.id!=="string") continue;
      if(asset.kind==="audio") {
        const id=await this.audioAssets.importFile(asset.file,{id:asset.id});
        this.assetFiles.set(id,asset.file);
      } else if(asset.kind==="texture") {
        await this.loadTextureFile(asset.file,asset.id);
      }
    }
  }

  getPersistentAssets() {
    const result=[];
    for(const [id,file] of this.assetFiles) {
      result.push({id,kind:this.audioAssets.assets?.has(id)?"audio":"texture",name:file.name||id,file});
    }
    return result;
  }

  playAudio(id,options={}) {
    const object=options.object||null;
    const position=object?getWorldPosition(object):options.position;
    const playbackId=this.audioAssets.play(id,{...options,position});
    if(object) this.audioEmitters.set(object,{id,options:{...options}});
    return playbackId;
  }

  pauseAudio(id) { return this.audioAssets.pause(id); }
  stopAudio(id) { return this.audioAssets.stop(id); }
  removeAudioAsset(id) { return this.audioAssets.remove(id); }

  updateAudioEmitters() {
    for(const [object,emitter] of this.audioEmitters) {
      if(!this.scene.objects.includes(object)) {
        this.audioEmitters.delete(object);
        continue;
      }
      const position=getWorldPosition(object);
      if(position) this.audioAssets.setPosition(emitter.id,position);
    }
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
    if (!mat4Invert(this.inverseProjection, this.projection)) {
      throw new Error("Camera projection matrix is singular; screen-space reflections cannot reconstruct view positions.");
    }
    mat4Multiply(this.viewProjection, this.projection, this.view);
    if(this.scene.planarReflection?.enabled){
      const planar=this.scene.planarReflection;
      this.scene.planarReflectionCamera=createPlanarReflectionCamera(
        this.view,this.projection,planar.plane
      );
    }else{
      this.scene.planarReflectionCamera=null;
    }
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
      if (object.visible === false) continue;
      if (!object.geometry?.vertices || !object.geometry?.count) continue;
      if (object.instanceBatchGroup === "weather-rain" && this.rainSystem.rainIntensity <= 0) continue;
      const worldScale = object._worldScale || object.scale;
      const scaleX = Math.abs(worldScale[0]);
      const scaleY = Math.abs(worldScale[1]);
      const scaleZ = Math.abs(worldScale[2]);
      if (object._cullGeometry !== object.geometry || object._cullScaleX !== scaleX || object._cullScaleY !== scaleY || object._cullScaleZ !== scaleZ) {
        object._cullGeometry = object.geometry;
        object._cullScaleX = scaleX;
        object._cullScaleY = scaleY;
        object._cullScaleZ = scaleZ;
        object._cullRadius = (object.geometry.boundsRadius ?? 1.75) * Math.max(scaleX, scaleY, scaleZ);
      }
      const radius = object._cullRadius;
      const worldPosition=object._worldPosition||object.position;
      if (sphereIntersectsFrustum(this.frustumPlanes, worldPosition, radius)) {
        this.visibleObjects.push(object);
      }
    }
  }

  updateWaterDropletEffects(deltaSeconds) {
    const halfExtent=this.waterSurface.worldSize*0.5;
    this.waterDropletSystem.update(deltaSeconds,{
      resolveSurface:this.waterDropletSurfaceResolver,
      surfaceHeightAt:(worldX,worldZ)=>{
        if(Math.abs(worldX)>halfExtent||Math.abs(worldZ)>halfExtent) return null;
        return -0.035+this.waterSurface.getHeightAt(worldX,worldZ);
      }
    });
    const active=this.waterDropletSystem.getActiveDroplets();
    for(let index=0;index<this.waterDropletObjects.length;index++){
      const object=this.waterDropletObjects[index],drop=active[index];
      if(!drop){
        object.scale[0]=object.scale[1]=object.scale[2]=0;
        object.position[1]=-1000;
        continue;
      }
      object.position[0]=drop.position[0];
      object.position[1]=drop.position[1];
      object.position[2]=drop.position[2];
      object.scale[0]=drop.radius*1.7;
      object.scale[1]=drop.radius*1.7;
      object.scale[2]=drop.radius*1.7;
      object.rotationY=(drop.id%31)*0.201;
    }
    for(const drip of this.waterDropletSystem.consumeDripEvents()){
      this.waterSurface.addImpact(drip.x,drip.z,drip.impulse,drip.radius);
    }
  }

  updateWaterSplashEffects(deltaSeconds) {
    const impacts=this.waterSurface.consumeSplashEvents();
    const newImpactIds=new Set();
    for(const impact of impacts) {
      const slot=this.waterSplashCursor++%this.waterSplashObjects.length;
      this.waterSplashStates[slot]={...impact,age:impact.age||0};
      newImpactIds.add(impact.id);
    }
    for(let index=0;index<this.waterSplashObjects.length;index++) {
      const state=this.waterSplashStates[index];
      const object=this.waterSplashObjects[index];
      if(!state||state.age>=state.lifetime) {
        object.opacity=0;
        object.scale[0]=object.scale[1]=object.scale[2]=0;
        continue;
      }
      if(!newImpactIds.has(state.id)) state.age+=deltaSeconds;
      const phase=Math.max(0,Math.min(1,state.age/state.lifetime));
      const envelope=Math.sin(Math.PI*phase);
      const radius=state.radius*(0.8+phase*2.2);
      object.position[0]=state.x;
      object.position[1]=-0.035+this.waterSurface.getHeightAt(state.x,state.z)+
        Math.sin(phase*Math.PI)*Math.min(0.22,Math.abs(state.impulse)*0.22);
      object.position[2]=state.z;
      object.scale[0]=radius;
      object.scale[1]=Math.max(0.05,Math.abs(state.impulse)*0.65*envelope);
      object.scale[2]=radius;
      object.opacity=0.62*envelope;
      object.rotationY=(state.id%17)*0.369+phase*0.8;
      if(phase>=1) this.waterSplashStates[index]=null;
    }
  }

  frame(now) {
    if (!this.running) return;
    if (document.hidden || !this.sceneVisible || !this.isSceneVisible()) { this.stopLoop(); return; }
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
    const deltaSeconds = this.lastFrameTimestamp > 0
      ? Math.min(0.1, Math.max(0, (now - this.lastFrameTimestamp) * 0.001))
      : 0;
    this.lastFrameTimestamp = now;
    const waterHalfExtent=this.waterSurface.worldSize*0.5;
    const wetness = this.rainSystem.update(deltaSeconds, this.cameraPosition, (worldX,worldZ)=>{
      if(Math.abs(worldX)>waterHalfExtent||Math.abs(worldZ)>waterHalfExtent) return null;
      return -0.035+this.waterSurface.getHeightAt(worldX,worldZ);
    });
    const rainImpacts=this.rainSystem.consumeImpactEvents();
    this.waterSurface.update(deltaSeconds, {
      rainIntensity:this.rainSystem.rainIntensity,
      windX:this.rainSystem.windX,
      windZ:this.rainSystem.windZ
    },rainImpacts);
    this.updateWaterDropletEffects(deltaSeconds);
    this.updateWaterSplashEffects(deltaSeconds);
    this.scene.waterSurfaceHeight = this.waterSurface.height;
    this.scene.waterSurfaceFoam = this.waterSurface.foam;
    this.scene.weather.timeSeconds = this.rainSystem.elapsed;
    this.scene.weather.rainIntensity = this.rainSystem.rainIntensity;
    this.scene.weather.windX = this.rainSystem.windX;
    this.scene.weather.windZ = this.rainSystem.windZ;
    this.scene.weather.surfaceWetness = wetness;
    this.updateAnimations(deltaSeconds);
    updateWorldTransforms(this.scene.objects,seconds);
    this.updateSkinnedMeshes();
    this.updateRadianceCache(deltaSeconds,seconds);
    this.updateAudioEmitters();
    this.updateVisibleObjects();
    this.lastRenderBatches = this.batcher.build(this.scene.objects, seconds, this.cameraPosition, this.visibleObjects);
    this.backend.render(
      this.scene, this.viewProjection, this.cameraPosition, seconds,
      this.cascadeData, this.visibleObjects, this.lastRenderBatches, this.postSettings,
      this.projection, this.inverseProjection, this.view
    );
    for(const callback of this.frameCallbacks){
      try{callback({timeSeconds:seconds,deltaSeconds,cameraPosition:this.cameraPosition,viewProjection:this.viewProjection});}
      catch(error){this.onState({status:"warning",message:"フレーム連動UIの更新に失敗しました："+error.message});}
    }
    this.frameMs = performance.now() - start;
    this.frameCount++;
    if (now - this.lastStatsAt >= 500) {
      const elapsed = Math.max(1, now - this.lastStatsAt);
      this.fps = this.frameCount * 1000 / elapsed;
      this.frameCount = 0;
      this.lastStatsAt = now;
      this.onState({
        status: "ready",
        backend: this.backend.kind,
        fps: Math.round(this.fps),
        frameMs: Number(this.frameMs.toFixed(2)),
        drawCalls: this.backend.drawCalls,
        resolution: this.canvas.width + "×" + this.canvas.height,
        quality: "Fixed",
        renderScale: 1
      });
    }
  }


  addFrameCallback(callback) {
    if(typeof callback!=="function") throw new TypeError("Frame callback must be a function.");
    this.frameCallbacks.add(callback);
    return ()=>this.frameCallbacks.delete(callback);
  }

  enableAutomaticGI({maxSamples=768,bounceCount=4,updateInterval=1.0}={}) {
    if(!Number.isInteger(maxSamples)||maxSamples<16||maxSamples>8192) throw new RangeError("Automatic GI maxSamples must be in [16, 8192].");
    if(!Number.isInteger(bounceCount)||bounceCount<1||bounceCount>4) throw new RangeError("Automatic GI bounceCount must be in [1, 4].");
    if(!Number.isFinite(updateInterval)||updateInterval<0.25||updateInterval>5) throw new RangeError("Automatic GI updateInterval must be in [0.25, 5] seconds.");
    this.radianceCacheAutoOptions={maxSamples,bounceCount,updateInterval};
    this.radianceCacheAutomatic=true;
    this.radianceCacheSamples=null;
    this.radianceCacheVisibilityTest=null;
    this.radianceCacheBounceCount=bounceCount;
    this.radianceCacheUpdateInterval=updateInterval;
    this.radianceCacheAccumulator=updateInterval;
    this.radianceCache.clear();
    this.scene.radianceCacheVolume=null;
    this.scene.radianceCacheVersion=(this.scene.radianceCacheVersion||0)+1;
    return true;
  }

  disableAutomaticGI() {
    this.radianceCacheAutomatic=false;
    this.radianceCacheSamples=null;
    this.radianceCacheVisibilityTest=null;
    this.radianceCacheRefreshPending=false;
    this.radianceCache.clear();
    this.scene.radianceCacheVolume=null;
    this.scene.radianceCacheVersion=(this.scene.radianceCacheVersion||0)+1;
    return true;
  }

  refreshAutomaticGI(timeSeconds=this.rainSystem.elapsed) {
    const nextOrigin=this.radianceCacheOrigin.slice();
    const margin=5;
    let recenter=false;
    for(let axis=0;axis<3;axis++){
      const coordinate=this.cameraPosition[axis];
      if(coordinate<nextOrigin[axis]+margin||coordinate>nextOrigin[axis]+32-margin){
        nextOrigin[axis]=Math.floor(coordinate-16);
        recenter=true;
      }
    }
    if(recenter){
      this.radianceCache.clear();
      this.radianceCacheOrigin=nextOrigin;
    }
    const inputs=buildSceneRadianceInputs(this.scene,{
      origin:this.radianceCacheOrigin,
      volumeSize:32,
      maxSamples:this.radianceCacheAutoOptions.maxSamples,
      timeSeconds
    });
    this.radianceCacheSamples=inputs.samples;
    this.radianceCacheVisibilityTest=inputs.visibilityTest;
    this.radianceCacheBounceCount=this.radianceCacheAutoOptions.bounceCount;
    this.radianceCacheUpdateInterval=this.radianceCacheAutoOptions.updateInterval;
    if(inputs.sampleCount===0){
      this.radianceCache.clear();
      this.scene.radianceCacheVolume=null;
      this.scene.radianceCacheVersion=(this.scene.radianceCacheVersion||0)+1;
      return 0;
    }
    return this.refreshRadianceCache();
  }

  setRadianceCacheSamples(samples,{visibilityTest=null,bounceCount=4,updateInterval=0.25,origin=[-16,-16,-16]}={}) {
    this.radianceCacheAutomatic=false;
    if(!Array.isArray(samples)) throw new TypeError("Radiance cache samples must be an array.");
    if(typeof visibilityTest!=="function") throw new TypeError("Radiance cache rendering requires a visibilityTest callback to prevent unoccluded light leaks.");
    if(!Number.isInteger(bounceCount)||bounceCount<1||bounceCount>4) throw new RangeError("Radiance cache bounceCount must be in [1, 4].");
    if(!Number.isFinite(updateInterval)||updateInterval<0.05||updateInterval>5) throw new RangeError("Radiance cache updateInterval must be in [0.05, 5] seconds.");
    if(!origin||origin.length<3||![origin[0],origin[1],origin[2]].every(Number.isFinite)) throw new TypeError("Radiance cache origin must contain three finite coordinates.");
    this.radianceCacheSamples=samples.slice();
    this.radianceCacheVisibilityTest=visibilityTest;
    this.radianceCacheBounceCount=bounceCount;
    this.radianceCacheUpdateInterval=updateInterval;
    const cellSize=this.radianceCache.cellSize;
    this.radianceCacheOrigin=origin.slice(0,3).map(value=>Math.floor(value/cellSize)*cellSize);
    this.radianceCacheAccumulator=0;
    return this.refreshRadianceCache();
  }

  refreshRadianceCache() {
    if(!this.radianceCacheSamples) return 0;
    const count=this.radianceCache.accumulateSurfaceSamples(this.radianceCacheSamples);
    this.radianceCache.update({
      bounceCount:this.radianceCacheBounceCount,
      visibilityTest:this.radianceCacheVisibilityTest
    });
    this.scene.radianceCacheVolume=this.radianceCache.exportIrradianceVolume({
      origin:this.radianceCacheOrigin,width:32,height:32,depth:32
    });
    this.scene.radianceCacheOrigin=this.radianceCacheOrigin;
    this.scene.radianceCacheCellSize=this.radianceCache.cellSize;
    this.scene.radianceCacheVersion=(this.scene.radianceCacheVersion||0)+1;
    return count;
  }

  updateRadianceCache(deltaSeconds,timeSeconds=this.rainSystem.elapsed) {
    this.radianceCacheAccumulator+=Math.max(0,Math.min(0.1,deltaSeconds));
    if(this.radianceCacheAutomatic){
      if(this.radianceCacheRefreshPending||this.radianceCacheAccumulator<this.radianceCacheUpdateInterval)return;
      this.radianceCacheAccumulator%=this.radianceCacheUpdateInterval;
      this.radianceCacheRefreshPending=true;
      const refresh=()=>{
        try{
          if(this.disposed||!this.radianceCacheAutomatic)return;
          this.refreshAutomaticGI(timeSeconds);
        }catch(error){
          this.onState({status:"warning",message:"自動GIの更新に失敗しました："+error.message});
        }finally{
          this.radianceCacheRefreshPending=false;
        }
      };
      if(typeof requestIdleCallback==="function")requestIdleCallback(refresh,{timeout:900});
      else setTimeout(refresh,0);
      return;
    }
    if(!this.radianceCacheSamples)return;
    if(this.radianceCacheAccumulator<this.radianceCacheUpdateInterval)return;
    this.radianceCacheAccumulator%=this.radianceCacheUpdateInterval;
    this.refreshRadianceCache();
  }

  clearRadianceCache() {
    this.radianceCacheAutomatic=false;
    this.radianceCache.clear();
    this.radianceCacheSamples=null;
    this.radianceCacheVisibilityTest=null;
    this.radianceCacheAccumulator=0;
    this.scene.radianceCacheVolume=null;
    this.scene.radianceCacheVersion=(this.scene.radianceCacheVersion||0)+1;
  }

  spawnWaterDroplet(options) {
    return this.waterDropletSystem.spawn(options);
  }

  setWaterDropletSurfaceResolver(resolver=null) {
    if(resolver!==null&&typeof resolver!=="function") throw new TypeError("Water droplet surface resolver must be a function or null.");
    this.waterDropletSurfaceResolver=resolver;
  }

  clearWaterDroplets() {
    this.waterDropletSystem.clear();
    for(const object of this.waterDropletObjects){
      object.scale[0]=object.scale[1]=object.scale[2]=0;
      object.position[1]=-1000;
    }
  }

  setAreaLights(areaLights = []) {
    if(!Array.isArray(areaLights)) throw new TypeError("Area lights must be supplied as an array.");
    this.scene.areaLights=areaLights.map(validateAreaLight);
    return this.scene.areaLights;
  }

  setReflectionProbes(probes = []) {
    this.scene.reflectionProbes=validateReflectionProbes(probes);
    this.scene.reflectionProbeVersion=(this.scene.reflectionProbeVersion||0)+1;
    return this.scene.reflectionProbes;
  }

  setReflectionProbe(probe = null) {
    this.scene.reflectionProbe = probe == null ? null : validateReflectionProbe(probe);
    return this.scene.reflectionProbe;
  }

  setPlanarReflection(settings = null) {
    if(settings==null){
      this.scene.planarReflection=null;
      this.scene.planarReflectionCamera=null;
      return null;
    }
    const plane=normalizePlanarReflectionPlane(settings.plane||[0,1,0,0]);
    const weight=settings.weight??1;
    if(!Number.isFinite(weight)||weight<0||weight>1) throw new RangeError("Planar reflection weight must be in [0, 1].");
    this.scene.planarReflection={enabled:settings.enabled!==false,plane,weight};
    this.scene.planarReflectionCamera=null;
    return this.scene.planarReflection;
  }

  setWeather(settings = {}) {
    this.rainSystem.setWeather(settings);
    const state = this.rainSystem.getState();
    Object.assign(this.scene.weather, {
      timeSeconds: state.elapsed,
      rainIntensity: state.rainIntensity,
      windX: state.windX,
      windZ: state.windZ,
      surfaceWetness: state.surfaceWetness
    });
    return state;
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
    if (this.running || document.hidden || !this.sceneVisible || !this.isSceneVisible()) return;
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
    this.disposed = true;
    this.stopLoop();
    this.waterDropletSystem?.clear();
    this.radianceCache?.clear();
    this.audioAssets?.dispose();
    this.audioEmitters?.clear();
    this.assetFiles?.clear();
    this.animationClips?.clear();
    this.activeAnimations?.clear();
    this.frameCallbacks?.clear();
    if (this.resizeObserver) this.resizeObserver.disconnect();
    this.sceneVisibilityObserver?.disconnect();
    document.removeEventListener("visibilitychange", this.visibilityHandler);
    window.removeEventListener("engine-device-lost", this.deviceLostHandler);
    this.environmentController?.abort();
    this.textureManager?.dispose();
    this.textureManager = null;
    if (this.backend) this.backend.dispose();
    this.backend = null;
  }
}
