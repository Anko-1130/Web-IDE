import { EngineRenderer } from "./renderer.js";

const viewport = document.getElementById("viewport");
const backendBadge = document.getElementById("engineRuntimeBadge");
const metrics = document.getElementById("rendererMetrics");
const headerFps = document.getElementById("headerFps");
const headerDrawCalls = document.getElementById("headerDrawCalls");
const statusLine = document.getElementById("rendererStatus");
const environmentButton = document.getElementById("environmentButton");
const importHdrButton = document.getElementById("importHdrButton");
const hdrFileInput = document.getElementById("hdrFileInput");
const rendererErrorPanel = document.getElementById("rendererErrorPanel");
const rendererErrorMessage = document.getElementById("rendererErrorMessage");
let canvas = document.getElementById("engineCanvas");
let engine;

function updateState(state) {
  if (backendBadge) {
    backendBadge.textContent = state.status === "error"
      ? "描画エンジンを利用できません"
      : state.backend ? state.backend + " · 描画中" : "グラフィックスを初期化しています…";
    backendBadge.dataset.state = state.status;
  }
  if (rendererErrorPanel) rendererErrorPanel.hidden = state.status !== "error";
  if (rendererErrorMessage && state.status === "error") {
    rendererErrorMessage.textContent = state.message || "利用可能な描画バックエンドがありません。";
  }
  if (state.status === "ready" && state.fps !== undefined) {
    if (headerFps) headerFps.textContent = String(state.fps);
    if (headerDrawCalls) headerDrawCalls.textContent = String(state.drawCalls);
    if (metrics) metrics.textContent = "FPS " + state.fps + " · JS " + state.frameMs + " MS · " +
      state.drawCalls + " DRAWS · " + state.resolution;
    const profilerFps = document.getElementById("profilerFps");
    const profilerFrameMs = document.getElementById("profilerFrameMs");
    const profilerDrawCalls = document.getElementById("profilerDrawCalls");
    const profilerBackend = document.getElementById("profilerBackend");
    if (profilerFps) profilerFps.textContent = String(state.fps);
    if (profilerFrameMs) profilerFrameMs.textContent = Number(state.frameMs).toFixed(2) + " ms";
    if (profilerDrawCalls) profilerDrawCalls.textContent = String(state.drawCalls);
    if (profilerBackend) profilerBackend.textContent = state.backend || "—";
  }
  if (statusLine) {
    const message = state.status === "error" ? "3D描画を開始できません" : state.backend ? state.backend + " で描画中" : "グラフィックスを初期化しています…";
    statusLine.textContent = message;
    statusLine.title = message;
  }

}

function updateCanvas(nextCanvas) {
  canvas = nextCanvas;
  canvas.id = "engineCanvas";
  canvas.classList.add("engine-canvas");
}

async function startEngine() {
  engine = new EngineRenderer(canvas, { onCanvas: updateCanvas, onState: updateState });
  applyEnvironment(environmentIndex);
  setExposure(exposureValue);
  window.webIDEEngine = engine;
  window.dispatchEvent(new CustomEvent("webide:engine-created", { detail: { engine } }));
  try {
    await engine.initialize("auto");
    setExposure(exposureValue);
    viewport?.classList.add("engine-ready");
  } catch (error) {
    if (backendBadge) { backendBadge.textContent = "描画エンジンを利用できません"; backendBadge.dataset.state = "error"; }
    if (rendererErrorPanel) rendererErrorPanel.hidden = false;
    if (rendererErrorMessage) rendererErrorMessage.textContent = error?.message || String(error);
    if (statusLine) statusLine.textContent = "3D描画を開始できません";
    window.dispatchEvent(new CustomEvent("webide:console", {
      detail: { level: "error", message: "レンダラーの初期化に失敗しました: " + (error?.message || String(error)) }
    }));
    console.error("[Web IDE Renderer]", error);
  }
}


importHdrButton?.addEventListener("click", () => {
  if (engine && hdrFileInput) hdrFileInput.click();
});

hdrFileInput?.addEventListener("change", async () => {
  const file = hdrFileInput.files && hdrFileInput.files[0];
  if (!file || !engine || importHdrButton?.disabled) return;
  if (importHdrButton) {
    importHdrButton.disabled = true;
    importHdrButton.textContent = "HDR…";
  }
  if (statusLine) statusLine.textContent = "HDR環境マップを読み込み、IBLを生成しています…";
  try {
    await engine.loadEnvironmentHDRFile(file, {
      environmentSize: 128,
      irradianceSize: 16,
      prefilterSize: 64,
      diffuseSamples: 48,
      specularSamples: 48
    });
    if (statusLine) statusLine.textContent = "HDR環境マップとGGXプリフィルタリングが完了しました。";
  } catch (error) {
    if (statusLine) statusLine.textContent = "HDRの読み込みに失敗しました：" + error.message;
    console.error("[Web IDE HDR Import]", error);
  } finally {
    if (importHdrButton) {
      importHdrButton.disabled = false;
      importHdrButton.textContent = "HDR…";
    }
    hdrFileInput.value = "";
  }
});


const environments = [
  { name: "昼光", background: "linear-gradient(180deg,#63869a 0%,#a8c2c6 48%,#536f70 100%)", light: [-0.45,-0.82,-0.34], top: [0.24,0.39,0.52], bottom: [0.16,0.20,0.19], fog: [0.25,0.34,0.37], density: 0.006, intensity: 0.62 },
  { name: "夕景", background: "linear-gradient(180deg,#76566b 0%,#c18c72 48%,#49565d 100%)", light: [-0.72,-0.42,-0.55], top: [0.48,0.20,0.24], bottom: [0.22,0.15,0.17], fog: [0.42,0.25,0.24], density: 0.008, intensity: 0.7 },
  { name: "夜景", background: "linear-gradient(180deg,#101a34 0%,#293b55 58%,#17252c 100%)", light: [0.18,-0.94,-0.3], top: [0.035,0.07,0.16], bottom: [0.025,0.035,0.055], fog: [0.06,0.10,0.17], density: 0.004, intensity: 0.28 },
  { name: "スタジオ", background: "radial-gradient(ellipse at 50% 30%,#63717a 0%,#303b44 56%,#172027 100%)", light: [-0.3,-0.9,-0.25], top: [0.38,0.42,0.46], bottom: [0.12,0.14,0.16], fog: [0.22,0.25,0.29], density: 0.002, intensity: 0.85 }
];
let environmentIndex = 0;
let fogEnabled = true;
let exposureValue = 1;

function publishEnvironmentState() {
  window.dispatchEvent(new CustomEvent("webide:environment-changed", {
    detail: { index: environmentIndex, fogEnabled, exposure: exposureValue, intensity: engine?.scene?.environmentIntensity ?? environments[environmentIndex].intensity }
  }));
}

function applyEnvironment(index) {
  const requested = Number(index);
  if (!Number.isInteger(requested)) return false;
  environmentIndex = ((requested % environments.length) + environments.length) % environments.length;
  const environment = environments[environmentIndex];
  if (environmentButton) {
    const label = environmentButton.firstChild;
    if (label?.nodeType === 3) label.textContent = environment.name + " ";
    else environmentButton.textContent = environment.name + " ";
  }
  if (viewport) viewport.style.background = environment.background;
  if (engine?.scene) {
    engine.scene.lightDirection = [...environment.light];
    engine.scene.environmentTop = [...environment.top];
    engine.scene.environmentBottom = [...environment.bottom];
    engine.scene.fogColor = [...environment.fog];
    engine.scene.fogDensity = fogEnabled ? environment.density : 0;
    engine.scene.environmentIntensity = environment.intensity;
  }
  publishEnvironmentState();
  return true;
}

function setFogEnabled(enabled) {
  fogEnabled = Boolean(enabled);
  if (engine?.scene) {
    engine.scene.fogDensity = fogEnabled ? environments[environmentIndex].density : 0;
  }
  publishEnvironmentState();
  return fogEnabled;
}

function setEnvironmentIntensity(value) {
  const intensity = Number(value);
  if (!Number.isFinite(intensity)) return false;
  const clamped = Math.max(0, Math.min(4, intensity));
  if (engine?.scene) engine.scene.environmentIntensity = clamped;
  window.dispatchEvent(new CustomEvent("webide:environment-intensity-changed", {
    detail: { intensity: clamped }
  }));
  return clamped;
}

function setExposure(value) {
  const exposure = Number(value);
  if (!Number.isFinite(exposure)) return false;
  exposureValue = Math.max(0.25, Math.min(3, exposure));
  if (engine?.postSettings) engine.postSettings.exposure = exposureValue;
  engine?.backend?.setPostProcessSettings?.(engine.postSettings);
  publishEnvironmentState();
  return exposureValue;
}

window.webIDEApplyEnvironment = applyEnvironment;
window.webIDESetFogEnabled = setFogEnabled;
window.webIDESetEnvironmentIntensity = setEnvironmentIntensity;
window.webIDESetExposure = setExposure;

environmentButton?.addEventListener("click", () => {
  applyEnvironment(environmentIndex + 1);
});

window.addEventListener("beforeunload", () => engine?.dispose(), { once: true });
startEngine();
