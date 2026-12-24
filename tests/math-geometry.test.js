import test from "node:test";
import assert from "node:assert/strict";
import {
  mat4Identity,
  mat4Multiply,
  mat4Perspective,
  mat4LookAt,
  mat4Orthographic,
  extractFrustumPlanes,
  sphereIntersectsFrustum,
  mat4Model,
  mat4NormalModel
} from "../engine/math.js";
import {
  createCube,
  createGrid,
  createPlane,
  createPyramid,
  createSphere
} from "../engine/geometry.js";

function transformPoint(matrix, point) {
  const [x, y, z, w = 1] = point;
  return [
    matrix[0] * x + matrix[4] * y + matrix[8] * z + matrix[12] * w,
    matrix[1] * x + matrix[5] * y + matrix[9] * z + matrix[13] * w,
    matrix[2] * x + matrix[6] * y + matrix[10] * z + matrix[14] * w,
    matrix[3] * x + matrix[7] * y + matrix[11] * z + matrix[15] * w
  ];
}

test("identity multiplication preserves a matrix", () => {
  const identity = mat4Identity();
  const matrix = new Float32Array([1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16]);
  const output = new Float32Array(16);
  mat4Multiply(output, identity, matrix);
  assert.deepEqual(Array.from(output), Array.from(matrix));
});

test("perspective projection maps the near and far planes to OpenGL clip depth", () => {
  const near = 0.1;
  const far = 100;
  const projection = mat4Perspective(new Float32Array(16), Math.PI / 3, 16 / 9, near, far);
  const nearClip = transformPoint(projection, [0, 0, -near, 1]);
  const farClip = transformPoint(projection, [0, 0, -far, 1]);
  assert.ok(Math.abs(nearClip[2] / nearClip[3] + 1) < 1e-4);
  assert.ok(Math.abs(farClip[2] / farClip[3] - 1) < 1e-4);
});

test("look-at matrix maps the eye position to the camera origin", () => {
  const eye = [3, 4, 8];
  const view = mat4LookAt(new Float32Array(16), eye, [0, 0, 0]);
  const transformed = transformPoint(view, eye);
  assert.ok(Math.hypot(transformed[0], transformed[1], transformed[2]) < 1e-5);
});

test("orthographic shadow projection maps its extents to normalized clip bounds", () => {
  const projection = mat4Orthographic(new Float32Array(16), -14, 14, -14, 14, 0.1, 70);
  const left = transformPoint(projection, [-14, 0, 0]);
  const right = transformPoint(projection, [14, 0, 0]);
  assert.ok(Math.abs(left[0] + 1) < 1e-6);
  assert.ok(Math.abs(right[0] - 1) < 1e-6);
});

test("model matrix retains the supplied translation", () => {
  const model = mat4Model(new Float32Array(16), [4, 2, -3], 0, [2, 2, 2]);
  const origin = transformPoint(model, [0, 0, 0]);
  assert.deepEqual(origin, [4, 2, -3, 1]);
});

test("all built-in geometry uses finite interleaved position/normal data", () => {
  const geometries = [
    createCube(), createSphere(24, 16), createPlane(20), createGrid(20, 20), createPyramid()
  ];
  for (const geometry of geometries) {
    assert.ok(geometry.vertices instanceof Float32Array);
    assert.equal(geometry.vertices.length, geometry.count * 8);
    assert.ok(geometry.vertices.length > 0);
    assert.ok(geometry.vertices.every(Number.isFinite));
  }
});

test("sphere normals are unit length within floating-point tolerance", () => {
  const sphere = createSphere(32, 20);
  for (let index = 3; index < sphere.vertices.length; index += 8) {
    const length = Math.hypot(
      sphere.vertices[index],
      sphere.vertices[index + 1],
      sphere.vertices[index + 2]
    );
    assert.ok(Math.abs(length - 1) < 1e-5);
  }
});

test("frustum culling retains in-view geometry and rejects distant spheres", () => {
  const view = mat4LookAt(new Float32Array(16), [0, 0, 5], [0, 0, 0]);
  const projection = mat4Perspective(new Float32Array(16), Math.PI / 3, 16 / 9, 0.1, 100);
  const viewProjection = new Float32Array(16);
  mat4Multiply(viewProjection, projection, view);
  const planes = extractFrustumPlanes(viewProjection);
  assert.equal(sphereIntersectsFrustum(planes, [0, 0, 0], 1), true);
  assert.equal(sphereIntersectsFrustum(planes, [100, 0, 0], 1), false);
  assert.equal(sphereIntersectsFrustum(planes, [0, 0, 120], 1), false);
});

test("geometry bounds conservatively contain every generated vertex", () => {
  const geometries = [
    createCube(), createSphere(24, 16), createPlane(20), createGrid(20, 20), createPyramid()
  ];
  for (const geometry of geometries) {
    assert.ok(Number.isFinite(geometry.boundsRadius));
    for (let index = 0; index < geometry.vertices.length; index += 8) {
      const radius = Math.hypot(
        geometry.vertices[index],
        geometry.vertices[index + 1],
        geometry.vertices[index + 2]
      );
      assert.ok(radius <= geometry.boundsRadius + 1e-4);
    }
  }
});

test("normal matrix remains perpendicular to transformed tangents under non-uniform scale", () => {
  const angle = 0.73;
  const scale = [2.4, 0.65, 1.3];
  const model = mat4Model(new Float32Array(16), [0, 0, 0], angle, scale);
  const normal = mat4NormalModel(new Float32Array(16), angle, scale);
  const tangent = transformPoint(model, [1, 0, 0, 0]);
  const transformedNormal = transformPoint(normal, [0, 0, 1, 0]);
  const dot = tangent[0] * transformedNormal[0] +
    tangent[1] * transformedNormal[1] + tangent[2] * transformedNormal[2];
  assert.ok(Math.abs(dot) < 1e-5);
});
