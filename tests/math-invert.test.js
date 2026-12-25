import test from "node:test";
import assert from "node:assert/strict";
import { mat4Identity, mat4Invert, mat4Multiply, mat4Perspective } from "../engine/math.js";

test("mat4Invert produces a valid inverse for the camera perspective matrix", () => {
  const projection = new Float32Array(16);
  const inverse = new Float32Array(16);
  const product = new Float32Array(16);
  mat4Perspective(projection, Math.PI / 3.2, 16 / 9, 0.08, 180);
  assert.equal(mat4Invert(inverse, projection), inverse);
  mat4Multiply(product, projection, inverse);
  const identity = mat4Identity();
  for (let index = 0; index < 16; index++) {
    assert.ok(Math.abs(product[index] - identity[index]) < 1e-4, `matrix element ${index} differs: ${product[index]}`);
  }
});

test("mat4Invert reports singular matrices without mutating an existing output", () => {
  const singular = new Float32Array(16);
  const output = new Float32Array(16).fill(7);
  const before = output.slice();
  assert.equal(mat4Invert(output, singular), null);
  assert.deepEqual(output, before);
});
