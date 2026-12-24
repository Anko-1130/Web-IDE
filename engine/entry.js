import { EngineRenderer } from "./renderer.js";

const viewport = document.getElementById("viewport");
const backendButton = document.getElementById("backendToggle");
const backendBadge = document.getElementById("engineRuntimeBadge");
const metrics = document.getElementById("rendererMetrics");
const statusLine = document.getElementById("rendererStatus");
const environmentButton = document.getElementById("environmentButton");
const qualitySelect = document.getElementById("qualitySelect");
let canvas = document.getElementById("engineCanvas");
let requestedBackend = "auto";
let engine;

function updateState(state) {
  if (backendBadge) {
    backendBadge.textContent = state.status === "error"
      ? "RENDERER UNAVAILABLE"
      : state.backend ? state.backend.toUpperCase() + " · LIVE" : "GPU INITIALIZING";
    backendBadge.dataset.state = state.status;
  }
  if (metrics && state.status === "ready" && state.fps !== undefined) {
    metrics.textContent = "FPS " + state.fps + " · " + state.frameMs + " MS · " +
      state.drawCalls + " DRAWS · " + state.resolution;
  }
  if (statusLine) {
    const message = state.message || (state.backend ? state.backend + " renderer" : "Initializing graphics");
    statusLine.textContent = message;
    statusLine.title = message;
  }
  if (backendButton && state.backend) {
    backendButton.textContent = requestedBackend.toUpperCase() + "  /  " + state.backend.toUpperCase();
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
    viewport?.classList.add("engine-ready");
  } catch (error) {
    if (backendBadge) backendBadge.textContent = "GPU UNAVAILABLE";
    if (statusLine) statusLine.textContent = error.message;
    console.error("[Web IDE Renderer]", error);
  }
}

qualitySelect?.addEventListener("change", () => engine?.setQuality(qualitySelect.value));

if (backendButton) {
  backendButton.addEventListener("click", async () => {
    if (!engine || backendButton.disabled) return;
    const cycle = ["auto", "webgl2", "webgpu"];
    requestedBackend = cycle[(cycle.indexOf(requestedBackend) + 1) % cycle.length];
    backendButton.disabled = true;
    backendButton.textContent = "SWITCHING…";
    try {
      await engine.initialize(requestedBackend);
      viewport?.classList.add("engine-ready");
    } catch (error) {
      console.error("[Web IDE Renderer]", error);
    } finally {
      backendButton.disabled = false;
    }
  });
}

const environments = [
  { name: "Daylight", background: "linear-gradient(180deg,#63869a 0%,#a8c2c6 48%,#536f70 100%)", light: [-0.45,-0.82,-0.34] },
  { name: "Sunset", background: "linear-gradient(180deg,#76566b 0%,#c18c72 48%,#49565d 100%)", light: [-0.72,-0.42,-0.55] },
  { name: "Night", background: "linear-gradient(180deg,#101a34 0%,#293b55 58%,#17252c 100%)", light: [0.18,-0.94,-0.3] },
  { name: "Studio", background: "radial-gradient(ellipse at 50% 30%,#63717a 0%,#303b44 56%,#172027 100%)", light: [-0.3,-0.9,-0.25] }
];
let environmentIndex = 0;
environmentButton?.addEventListener("click", () => {
  environmentIndex = (environmentIndex + 1) % environments.length;
  const environment = environments[environmentIndex];
  environmentButton.childNodes[0].textContent = environment.name + " ";
  viewport.style.background = environment.background;
  if (engine) engine.scene.lightDirection = environment.light;
});

window.addEventListener("beforeunload", () => engine?.dispose(), { once: true });
startEngine();
