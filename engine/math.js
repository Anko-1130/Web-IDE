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

/** Inverts a column-major 4x4 matrix. Returns null for singular input. */
export function mat4Invert(out, a) {
  const a00=a[0],a01=a[1],a02=a[2],a03=a[3];
  const a10=a[4],a11=a[5],a12=a[6],a13=a[7];
  const a20=a[8],a21=a[9],a22=a[10],a23=a[11];
  const a30=a[12],a31=a[13],a32=a[14],a33=a[15];
  const b00=a00*a11-a01*a10;
  const b01=a00*a12-a02*a10;
  const b02=a00*a13-a03*a10;
  const b03=a01*a12-a02*a11;
  const b04=a01*a13-a03*a11;
  const b05=a02*a13-a03*a12;
  const b06=a20*a31-a21*a30;
  const b07=a20*a32-a22*a30;
  const b08=a20*a33-a23*a30;
  const b09=a21*a32-a22*a31;
  const b10=a21*a33-a23*a31;
  const b11=a22*a33-a23*a32;
  let determinant=b00*b11-b01*b10+b02*b09+b03*b08-b04*b07+b05*b06;
  if(!Number.isFinite(determinant)||Math.abs(determinant)<1e-12) return null;
  determinant=1/determinant;
  out[0]=(a11*b11-a12*b10+a13*b09)*determinant;
  out[1]=(a02*b10-a01*b11-a03*b09)*determinant;
  out[2]=(a31*b05-a32*b04+a33*b03)*determinant;
  out[3]=(a22*b04-a21*b05-a23*b03)*determinant;
  out[4]=(a12*b08-a10*b11-a13*b07)*determinant;
  out[5]=(a00*b11-a02*b08+a03*b07)*determinant;
  out[6]=(a32*b02-a30*b05-a33*b01)*determinant;
  out[7]=(a20*b05-a22*b02+a23*b01)*determinant;
  out[8]=(a10*b10-a11*b08+a13*b06)*determinant;
  out[9]=(a01*b08-a00*b10-a03*b06)*determinant;
  out[10]=(a30*b04-a31*b02+a33*b00)*determinant;
  out[11]=(a21*b02-a20*b04-a23*b00)*determinant;
  out[12]=(a11*b07-a10*b09-a12*b06)*determinant;
  out[13]=(a00*b09-a01*b07+a02*b06)*determinant;
  out[14]=(a31*b01-a30*b03-a32*b00)*determinant;
  out[15]=(a20*b03-a21*b01+a22*b00)*determinant;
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

export function mat4NormalModel(out = new Float32Array(16), rotationY = 0, scale = [1, 1, 1], rotationZ = 0) {
  const cy = Math.cos(rotationY), sy = Math.sin(rotationY);
  const cz = Math.cos(rotationZ), sz = Math.sin(rotationZ);
  const inverseX = 1 / (Math.abs(scale[0]) > 1e-6 ? scale[0] : 1e-6);
  const inverseY = 1 / (Math.abs(scale[1]) > 1e-6 ? scale[1] : 1e-6);
  const inverseZ = 1 / (Math.abs(scale[2]) > 1e-6 ? scale[2] : 1e-6);
  out.fill(0);
  out[0] = cy * cz * inverseX;
  out[1] = sz * inverseX;
  out[2] = -sy * cz * inverseX;
  out[4] = -cy * sz * inverseY;
  out[5] = cz * inverseY;
  out[6] = sy * sz * inverseY;
  out[8] = sy * inverseZ;
  out[10] = cy * inverseZ;
  out[15] = 1;
  return out;
}

export function mat4Model(out, position, rotationY = 0, scale = [1, 1, 1], rotationZ = 0) {
  const cy = Math.cos(rotationY), sy = Math.sin(rotationY);
  const cz = Math.cos(rotationZ), sz = Math.sin(rotationZ);
  out.fill(0);
  out[0] = cy * cz * scale[0];
  out[1] = sz * scale[0];
  out[2] = -sy * cz * scale[0];
  out[4] = -cy * sz * scale[1];
  out[5] = cz * scale[1];
  out[6] = sy * sz * scale[1];
  out[8] = sy * scale[2];
  out[10] = cy * scale[2];
  out[12] = position[0];
  out[13] = position[1];
  out[14] = position[2];
  out[15] = 1;
  return out;
}
