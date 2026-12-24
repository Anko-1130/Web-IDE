/** Minimal column-major math layer used by the native renderer. */
export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
export const degToRad = degrees => degrees * Math.PI / 180;

export function vec3(x = 0, y = 0, z = 0) { return new Float32Array([x, y, z]); }
export function normalize3(v) {
  const length = Math.hypot(v[0], v[1], v[2]) || 1;
  return new Float32Array([v[0] / length, v[1] / length, v[2] / length]);
}
export function cross3(a, b) {
  return new Float32Array([
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0]
  ]);
}
export function dot3(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }

export function mat4Identity(out = new Float32Array(16)) {
  out.fill(0);
  out[0] = out[5] = out[10] = out[15] = 1;
  return out;
}

export function mat4Multiply(out, a, b) {
  const result = new Float32Array(16);
  for (let column = 0; column < 4; column++) {
    for (let row = 0; row < 4; row++) {
      result[column * 4 + row] =
        a[row] * b[column * 4] +
        a[4 + row] * b[column * 4 + 1] +
        a[8 + row] * b[column * 4 + 2] +
        a[12 + row] * b[column * 4 + 3];
    }
  }
  out.set(result);
  return out;
}

export function mat4Perspective(out, fovRadians, aspect, near = 0.1, far = 1000) {
  const f = 1 / Math.tan(fovRadians / 2);
  const nf = 1 / (near - far);
  out.fill(0);
  out[0] = f / Math.max(aspect, 1e-5);
  out[5] = f;
  out[10] = (far + near) * nf;
  out[11] = -1;
  out[14] = 2 * far * near * nf;
  return out;
}

export function mat4LookAt(out, eye, center, up = [0, 1, 0]) {
  const z = normalize3([eye[0] - center[0], eye[1] - center[1], eye[2] - center[2]]);
  const x = normalize3(cross3(up, z));
  const y = cross3(z, x);
  out[0] = x[0]; out[1] = y[0]; out[2] = z[0]; out[3] = 0;
  out[4] = x[1]; out[5] = y[1]; out[6] = z[1]; out[7] = 0;
  out[8] = x[2]; out[9] = y[2]; out[10] = z[2]; out[11] = 0;
  out[12] = -dot3(x, eye); out[13] = -dot3(y, eye); out[14] = -dot3(z, eye); out[15] = 1;
  return out;
}

export function mat4Orthographic(out, left, right, bottom, top, near = 0.1, far = 100) {
  const lr = 1 / (left - right);
  const bt = 1 / (bottom - top);
  const nf = 1 / (near - far);
  out[0] = -2 * lr; out[1] = 0; out[2] = 0; out[3] = 0;
  out[4] = 0; out[5] = -2 * bt; out[6] = 0; out[7] = 0;
  out[8] = 0; out[9] = 0; out[10] = 2 * nf; out[11] = 0;
  out[12] = (left + right) * lr;
  out[13] = (top + bottom) * bt;
  out[14] = (far + near) * nf;
  out[15] = 1;
  return out;
}

export function extractFrustumPlanes(matrix, out = Array.from({ length: 6 }, () => new Float32Array(4))) {
  const rows = [
    [matrix[0], matrix[4], matrix[8], matrix[12]],
    [matrix[1], matrix[5], matrix[9], matrix[13]],
    [matrix[2], matrix[6], matrix[10], matrix[14]],
    [matrix[3], matrix[7], matrix[11], matrix[15]]
  ];
  const combinations = [
    [1, 0], [-1, 0], [1, 1], [-1, 1], [1, 2], [-1, 2]
  ];
  for (let index = 0; index < combinations.length; index++) {
    const [sign, row] = combinations[index];
    const plane = out[index];
    const a = rows[3][0] + sign * rows[row][0];
    const b = rows[3][1] + sign * rows[row][1];
    const c = rows[3][2] + sign * rows[row][2];
    const d = rows[3][3] + sign * rows[row][3];
    const length = Math.hypot(a, b, c) || 1;
    plane[0] = a / length;
    plane[1] = b / length;
    plane[2] = c / length;
    plane[3] = d / length;
  }
  return out;
}

export function sphereIntersectsFrustum(planes, center, radius) {
  for (const plane of planes) {
    if (
      plane[0] * center[0] +
      plane[1] * center[1] +
      plane[2] * center[2] +
      plane[3] < -radius
    ) return false;
  }
  return true;
}

export function mat4NormalModel(out = new Float32Array(16), rotationY = 0, scale = [1, 1, 1]) {
  const cosine = Math.cos(rotationY);
  const sine = Math.sin(rotationY);
  const inverseX = 1 / (Math.abs(scale[0]) > 1e-6 ? scale[0] : 1e-6);
  const inverseY = 1 / (Math.abs(scale[1]) > 1e-6 ? scale[1] : 1e-6);
  const inverseZ = 1 / (Math.abs(scale[2]) > 1e-6 ? scale[2] : 1e-6);
  out.fill(0);
  out[0] = cosine * inverseX;
  out[2] = -sine * inverseX;
  out[5] = inverseY;
  out[8] = sine * inverseZ;
  out[10] = cosine * inverseZ;
  out[15] = 1;
  return out;
}

export function mat4Model(out, position, rotationY = 0, scale = [1, 1, 1]) {
  const c = Math.cos(rotationY);
  const s = Math.sin(rotationY);
  out.fill(0);
  out[0] = c * scale[0];
  out[2] = -s * scale[0];
  out[5] = scale[1];
  out[8] = s * scale[2];
  out[10] = c * scale[2];
  out[12] = position[0];
  out[13] = position[1];
  out[14] = position[2];
  out[15] = 1;
  return out;
}
