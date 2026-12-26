import test from "node:test";
import assert from "node:assert/strict";
import { EngineRenderer } from "../engine/renderer.js";

test("focusObject rejects foreign objects and invalid positions without mutating the camera", () => {
  const object = { position: [1, 2, 3], scale: [1, 1, 1], geometry: { boundsRadius: 1, vertices: new Float32Array(24), count: 3 } };
  const invalidPositionObject = { ...object, position: [0, Number.NaN, 0] };
  const engine = Object.create(EngineRenderer.prototype);
  engine.scene = { objects: [object, invalidPositionObject] };
  engine.camera = { target: new Float32Array([0, 0, 0]), distance: 10 };
  engine.backend = null;
  assert.equal(engine.focusObject({ ...object }), false);
  assert.equal(engine.focusObject(invalidPositionObject), false);
  assert.deepEqual([...engine.camera.target], [0, 0, 0]);
  assert.equal(engine.camera.distance, 10);
});

test("focusObject frames a scene object using its bounds and scale", () => {
  const object = {
    position: [2, 3, -4],
    scale: [2, 1, 1],
    geometry: { boundsRadius: 2, vertices: new Float32Array(24), count: 3 }
  };
  const engine = Object.create(EngineRenderer.prototype);
  engine.scene = { objects: [object] };
  engine.camera = { target: new Float32Array(3), distance: 10 };
  engine.backend = null;
  engine.lastCameraState = {};
  assert.equal(engine.focusObject(object), true);
  assert.deepEqual([...engine.camera.target], [2, 3, -4]);
  assert.equal(engine.camera.distance, 16);
  assert.equal(engine.lastCameraState, null);
});

test("focusObject clamps extremely large framing distances", () => {
  const object = {
    position: [0, 0, 0],
    scale: [1000, 1000, 1000],
    geometry: { boundsRadius: 1000, vertices: new Float32Array(24), count: 3 }
  };
  const engine = Object.create(EngineRenderer.prototype);
  engine.scene = { objects: [object] };
  engine.camera = { target: new Float32Array(3), distance: 10 };
  engine.backend = null;
  assert.equal(engine.focusObject(object), true);
  assert.equal(engine.camera.distance, 65);
});

test("hidden scene objects are omitted from the renderer visibility list", () => {
  const visible = { position: [0, 0, 0], scale: [1, 1, 1], geometry: { boundsRadius: 1, vertices: new Float32Array(24), count: 3 } };
  const hidden = { ...visible, position: [1, 0, 0], visible: false };
  const engine = Object.create(EngineRenderer.prototype);
  engine.scene = { objects: [visible, hidden] };
  engine.visibleObjects = [];
  engine.frustumPlanes = [];
  engine.rainSystem = { rainIntensity: 1 };
  engine.updateVisibleObjects();
  assert.deepEqual(engine.visibleObjects, [visible]);
});
