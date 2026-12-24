import test from "node:test";
import assert from "node:assert/strict";
import { MAX_LOCAL_LIGHTS, LOCAL_LIGHT_FLOATS_PER_LIGHT, packLocalLights, selectLocalLights } from "../engine/lighting.js";

test("local point and spot lights pack into the shared backend-neutral ABI", () => {
  const lights = [
    { type: "point", position: [1, 2, 3], color: [0.5, 0.25, 1], intensity: 12, radius: 8 },
    { type: "spot", position: [-1, 0, 2], direction: [0, -2, 0], color: [1, 0.5, 0.25], intensity: 6, radius: 10, innerConeCos: 0.7, outerConeCos: 0.9 }
  ];
  const { data, count } = packLocalLights(lights);
  assert.equal(count, 2);
  assert.equal(data.length, MAX_LOCAL_LIGHTS * LOCAL_LIGHT_FLOATS_PER_LIGHT);
  assert.deepEqual(Array.from(data.slice(0, 4)), [1, 2, 3, 8]);
  assert.deepEqual(Array.from(data.slice(4, 8)), [0.5, 0.25, 1, 12]);
  assert.deepEqual(Array.from(data.slice(16, 20)), [-1, 0, 2, 10]);
  assert.deepEqual(Array.from(data.slice(24, 28)), [0, -1, 0, 1]);
  const packedCone = Array.from(data.slice(28, 32));
  assert.ok(Math.abs(packedCone[0] - 0.9) < 1e-6);
  assert.ok(Math.abs(packedCone[1] - 0.7) < 1e-6);
  assert.deepEqual(packedCone.slice(2), [0, 0]);
});

test("invalid local lights are rejected without leaking NaN or stale records", () => {
  const output = new Float32Array(MAX_LOCAL_LIGHTS * LOCAL_LIGHT_FLOATS_PER_LIGHT).fill(99);
  const { data, count } = packLocalLights([
    null,
    { type: "directional", position: [0, 0, 0], intensity: 5, radius: 4 },
    { type: "point", position: [0, 0, 0], intensity: 1, radius: 0 },
    { type: "point", position: [NaN, 0, 0], intensity: 1, radius: 4 },
    { type: "point", position: [0, 0, 0], color: [-1, 1, 1], intensity: 1, radius: 4 },
    { type: "point", position: [0, 0, 0], intensity: 1, radius: 4 }
  ], output);
  assert.equal(count, 1);
  assert.ok(Array.from(data).every(Number.isFinite));
  assert.deepEqual(Array.from(data.slice(16)), new Array(data.length - 16).fill(0));
});

test("equal spotlight cone edges are separated to keep smoothstep defined", () => {
  const { data, count } = packLocalLights([{
    type: "spot", position: [0, 0, 0], direction: [0, -1, 0],
    intensity: 1, radius: 5, innerConeCos: 1, outerConeCos: 1
  }]);
  assert.equal(count, 1);
  assert.ok(data[12] > data[13]);
});

test("local light packing enforces capacity without writing outside the GPU ABI", () => {
  const lights = Array.from({ length: MAX_LOCAL_LIGHTS + 3 }, (_, index) => ({
    type: "point", position: [index, 0, 0], color: [1, 1, 1], intensity: 1, radius: 5
  }));
  const { data, count, overflowCount } = packLocalLights(lights);
  assert.equal(count, MAX_LOCAL_LIGHTS);
  assert.equal(overflowCount, 3);
  assert.equal(data.length, MAX_LOCAL_LIGHTS * LOCAL_LIGHT_FLOATS_PER_LIGHT);
});

test("per-batch culling selects influential lights beyond the old scene-global limit", () => {
  const object = { position: [0, 0, 0], scale: [1, 1, 1], geometry: { boundsRadius: 1 } };
  const lights = Array.from({ length: 24 }, (_, index) => ({
    type: "point", position: [0, 0, 2], color: [1, 0.8, 0.6], intensity: index + 1, radius: 8
  }));
  lights.push({ type: "point", position: [100, 0, 0], intensity: 10000, radius: 2 });
  const result = selectLocalLights(lights, [object]);
  assert.equal(result.candidateCount, 24);
  assert.equal(result.overflowCount, 8);
  assert.equal(result.lights.length, MAX_LOCAL_LIGHTS);
  assert.equal(result.lights[0].intensity, 24);
  assert.equal(result.culledCount, 1);
});
test("per-batch culling preserves stable ties and rejects invalid inputs", () => {
  const object = { position: [0, 0, 0], scale: [1, 1, 1], geometry: { boundsRadius: 0.5 } };
  const first = { type: "point", position: [1, 0, 0], color: [1, 1, 1], intensity: 10, radius: 5 };
  const second = { ...first, position: [-1, 0, 0] };
  const result = selectLocalLights([first, second, null, { type: "point", position: [NaN, 0, 0], radius: 5, intensity: 1 }], [object]);
  assert.deepEqual(result.lights, [first, second]);
  assert.equal(result.candidateCount, 2);
  assert.throws(() => selectLocalLights([], [object], 17), RangeError);
});
test("spotlight culling keeps intersecting cones and rejects lights aimed away", () => {
  const object = { position: [0, 0, 0], scale: [1, 1, 1], geometry: { boundsRadius: 0.5 } };
  const aimedAtBatch = { type: "spot", position: [0, 5, 0], direction: [0, -1, 0], innerConeCos: 0.95, outerConeCos: 0.8, intensity: 20, radius: 12 };
  const aimedAway = { ...aimedAtBatch, direction: [0, 1, 0] };
  const result = selectLocalLights([aimedAtBatch, aimedAway], [object]);
  assert.deepEqual(result.lights, [aimedAtBatch]);
  assert.equal(result.culledCount, 1);
});
