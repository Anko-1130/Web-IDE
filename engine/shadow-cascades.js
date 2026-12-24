import { mat4LookAt, mat4Multiply, mat4Orthographic, normalize3, cross3 } from "./math.js";

/**
 * Builds stable directional-light cascade matrices from the camera frustum.
 * Distances are camera-space units; no GPU work is performed here.
 */
export function buildDirectionalCascades(camera, aspect, lightDirection, options = {}) {
  const count = 3;
  const near = options.near ?? 0.08;
  const far = options.far ?? 180;
  const lambda = options.lambda ?? 0.68;
  const shadowResolution = options.resolution ?? 1024;
  const fov = options.fov ?? Math.PI / 3.2;
  const splits = new Float32Array(count + 1);
  splits[0] = near;
  for (let index = 1; index <= count; index++) {
    const ratio = index / count;
    const logarithmic = near * Math.pow(far / near, ratio);
    const uniform = near + (far - near) * ratio;
    splits[index] = logarithmic * lambda + uniform * (1 - lambda);
  }

  const forward = normalize3([
    camera.target[0] - camera.position[0],
    camera.target[1] - camera.position[1],
    camera.target[2] - camera.position[2]
  ]);
  const right = normalize3(cross3(forward, [0, 1, 0]));
  const up = normalize3(cross3(right, forward));
  const lightDir = normalize3(lightDirection);
  const matrices = [];
  const radii = [];
  const centers = [];
  const tangent = Math.tan(fov * 0.5);

  for (let cascade = 0; cascade < count; cascade++) {
    const corners = [];
    for (const distance of [splits[cascade], splits[cascade + 1]]) {
      const halfHeight = tangent * distance;
      const halfWidth = halfHeight * aspect;
      const center = [
        camera.position[0] + forward[0] * distance,
        camera.position[1] + forward[1] * distance,
        camera.position[2] + forward[2] * distance
      ];
      for (const y of [-1, 1]) for (const x of [-1, 1]) {
        corners.push([
          center[0] + right[0] * halfWidth * x + up[0] * halfHeight * y,
          center[1] + right[1] * halfWidth * x + up[1] * halfHeight * y,
          center[2] + right[2] * halfWidth * x + up[2] * halfHeight * y
        ]);
      }
    }
    const center = [0, 0, 0];
    for (const point of corners) {
      center[0] += point[0] / corners.length;
      center[1] += point[1] / corners.length;
      center[2] += point[2] / corners.length;
    }
    let radius = 0;
    for (const point of corners) {
      radius = Math.max(radius, Math.hypot(
        point[0] - center[0], point[1] - center[1], point[2] - center[2]
      ));
    }
    radius = Math.ceil(radius * 16) / 16;
    const texelWorld = (radius * 2) / shadowResolution;
    const lightView = mat4LookAt(new Float32Array(16), [
      center[0] - lightDir[0] * (radius * 2 + 20),
      center[1] - lightDir[1] * (radius * 2 + 20),
      center[2] - lightDir[2] * (radius * 2 + 20)
    ], center);
    // Snap light-space center to the shadow texel grid to reduce shimmer.
    const lightCenterX = lightView[0] * center[0] + lightView[4] * center[1] + lightView[8] * center[2] + lightView[12];
    const lightCenterY = lightView[1] * center[0] + lightView[5] * center[1] + lightView[9] * center[2] + lightView[13];
    const snapX = Math.round(lightCenterX / texelWorld) * texelWorld - lightCenterX;
    const snapY = Math.round(lightCenterY / texelWorld) * texelWorld - lightCenterY;
    lightView[12] += snapX;
    lightView[13] += snapY;
    const lightProjection = mat4Orthographic(new Float32Array(16), -radius, radius, -radius, radius, 0.1, radius * 4 + 50);
    const viewProjection = mat4Multiply(new Float32Array(16), lightProjection, lightView);
    matrices.push(viewProjection);
    radii.push(radius);
    centers.push(center);
  }
  return { matrices, splits, radii, centers, count };
}
