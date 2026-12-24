import { EngineRenderer } from "./renderer.js";
import { RuntimeController } from "./runtime/runtime-controller.js";

const viewport = document.getElementById("viewport");
const backendBadge = document.getElementById("engineRuntimeBadge");
const metrics = document.getElementById("rendererMetrics");
const headerFps = document.getElementById("headerFps");
const headerDrawCalls = document.getElementById("headerDrawCalls");
const profilerValues = [...document.querySelectorAll(".profiler-summary b")];
const statusLine = document.getElementById("rendererStatus");
const environmentButton = document.getElementById("environmentButton");
const importHdrButton = document.getElementById("importHdrButton");
const hdrFileInput = document.getElementById("hdrFileInput");
let canvas = document.getElementById("engineCanvas");
let engine;
let runtimeController = null;

const playButton = document.getElementById("playButton");
const pauseButton = document.getElementById("pauseButton");
const stopButton = document.getElementById("stopButton");
playButton && (playButton.disabled = true);
if (pauseButton) pauseButton.disabled = true;
if (stopButton) stopButton.disabled = true;

function updateRuntimeButtons({ state }) {
  if (!playButton) return;
  const playing = state === "running";
  const paused = state === "paused";
  const label = playing ? "Stop" : paused ? "Resume" : "Play";
  playButton.disabled = false;
  playButton.classList.toggle("is-running", playing);
  playButton.setAttribute("aria-label", label);
  playButton.title = label;
  playButton.innerHTML = playing
    ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5h10v14H7z"/></svg><span class="run-label">Stop</span>'
    : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m8 5 11 7-11 7z"/></svg><span class="run-label">' + label + '</span>';
  if (pauseButton) {
    pauseButton.disabled = !playing;
    pauseButton.classList.toggle("is-active", paused);
    pauseButton.setAttribute("aria-pressed", String(paused));
  }
  if (stopButton) stopButton.disabled = state === "stopped";
}

function updateState(state) {
  if (backendBadge) {
    backendBadge.textContent = state.status === "error"
      ? "RENDERER UNAVAILABLE"
      : state.backend ? state.backend.toUpperCase() + " · LIVE" : "GPU INITIALIZING";
    backendBadge.dataset.state = state.status;
  }
  if (state.status === "ready" && state.fps !== undefined) {
    if (headerFps) headerFps.textContent = String(state.fps);
    if (headerDrawCalls) headerDrawCalls.textContent = String(state.drawCalls);
    if (profilerValues[0]) profilerValues[0].textContent = state.frameMs + " ms";
    if (profilerValues[1]) profilerValues[1].textContent = Number.isFinite(state.gpuTimeMs) ? state.gpuTimeMs + " ms" : "N/A";
    if (profilerValues[2]) profilerValues[2].textContent = "N/A";
    if (profilerValues[3]) profilerValues[3].textContent = String(state.drawCalls);
    if (metrics) {
      const gpu = Number.isFinite(state.gpuTimeMs) ? " · GPU " + state.gpuTimeMs + " MS" : "";
      metrics.textContent = "FPS " + state.fps + " · JS " + state.frameMs + " MS" + gpu + " · " +
        state.drawCalls + " DRAWS · " + state.resolution +
        (state.renderScale < 1 ? " · SCALE " + Math.round(state.renderScale * 100) + "%" : "");
    }
  }
  if (statusLine) {
    const message = state.message || (state.backend ? state.backend + " renderer" : "Initializing graphics");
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
  try {
    await engine.initialize("auto");
    runtimeController = new RuntimeController(engine, { onChange: updateRuntimeButtons });
    updateRuntimeButtons({ state: "stopped" });
    viewport?.classList.add("engine-ready");
  } catch (error) {
    if (backendBadge) backendBadge.textContent = "GPU UNAVAILABLE";
    if (statusLine) statusLine.textContent = error.message;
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
  if (statusLine) statusLine.textContent = "Decoding HDR and prefiltering diffuse/GGX environment lighting…";
  try {
    await engine.loadEnvironmentHDRFile(file, {
      environmentSize: 128,
      irradianceSize: 16,
      prefilterSize: 64,
      diffuseSamples: 48,
      specularSamples: 48
    });
    if (statusLine) statusLine.textContent = "HDR environment, irradiance and GGX mip chain ready.";
  } catch (error) {
    if (statusLine) statusLine.textContent = "HDR import failed: " + error.message;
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
  { name: "Daylight", background: "linear-gradient(180deg,#63869a 0%,#a8c2c6 48%,#536f70 100%)", light: [-0.45,-0.82,-0.34], top: [0.24,0.39,0.52], bottom: [0.16,0.20,0.19], fog: [0.25,0.34,0.37], density: 0.006, intensity: 0.62 },
  { name: "Sunset", background: "linear-gradient(180deg,#76566b 0%,#c18c72 48%,#49565d 100%)", light: [-0.72,-0.42,-0.55], top: [0.48,0.20,0.24], bottom: [0.22,0.15,0.17], fog: [0.42,0.25,0.24], density: 0.008, intensity: 0.7 },
  { name: "Night", background: "linear-gradient(180deg,#101a34 0%,#293b55 58%,#17252c 100%)", light: [0.18,-0.94,-0.3], top: [0.035,0.07,0.16], bottom: [0.025,0.035,0.055], fog: [0.06,0.10,0.17], density: 0.004, intensity: 0.28 },
  { name: "Studio", background: "radial-gradient(ellipse at 50% 30%,#63717a 0%,#303b44 56%,#172027 100%)", light: [-0.3,-0.9,-0.25], top: [0.38,0.42,0.46], bottom: [0.12,0.14,0.16], fog: [0.22,0.25,0.29], density: 0.002, intensity: 0.85 }
];
let environmentIndex = 0;
environmentButton?.addEventListener("click", () => {
  environmentIndex = (environmentIndex + 1) % environments.length;
  const environment = environments[environmentIndex];
  environmentButton.childNodes[0].textContent = environment.name + " ";
  viewport.style.background = environment.background;
  if (engine) {
    engine.scene.lightDirection = environment.light;
    engine.scene.environmentTop = environment.top;
    engine.scene.environmentBottom = environment.bottom;
    engine.scene.fogColor = environment.fog;
    engine.scene.fogDensity = environment.density;
    engine.scene.environmentIntensity = environment.intensity;
  }
});

window.addEventListener("webide:runtime-action", event => {
  if (!runtimeController) return;
  const action = event.detail?.action;
  if (action === "toggle") runtimeController.toggle();
  else if (action === "pause") runtimeController.pause();
  else if (action === "stop") runtimeController.stop();
});

window.addEventListener("beforeunload", () => {
  runtimeController?.dispose();
  engine?.dispose();
}, { once: true });
startEngine();
