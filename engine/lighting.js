/** Shared fixed-capacity local-light packing for both native GPU backends. */
export const MAX_LOCAL_LIGHTS = 16;
export const LOCAL_LIGHT_VEC4S_PER_LIGHT = 4;
export const LOCAL_LIGHT_FLOATS_PER_LIGHT = LOCAL_LIGHT_VEC4S_PER_LIGHT * 4;

const finite = value => Number.isFinite(Number(value));
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

function readVec3(value, fallback) {
  if (value == null) return fallback;
  if (typeof value.length !== "number" || value.length < 3) return null;
  const result = [Number(value[0]), Number(value[1]), Number(value[2])];
  return result.every(Number.isFinite) ? result : null;
}

/**
 * Packs point and spot lights into four vec4 values per light:
 * position+range, linear-color+intensity, direction+spot flag,
 * inner/outer cone cosines+reserved. Position/radius use world units;
 * color is linear RGB and intensity is scene-linear radiance scaling. Invalid lights are skipped.
 *
 * The fixed shader array is a first-stage contract, not an authored-light
 * limit. Scalable tiled/clustered light lists are a required later milestone.
 */
export function packLocalLights(lights, output = new Float32Array(MAX_LOCAL_LIGHTS * LOCAL_LIGHT_FLOATS_PER_LIGHT)) {
  if (!(output instanceof Float32Array) || output.length < MAX_LOCAL_LIGHTS * LOCAL_LIGHT_FLOATS_PER_LIGHT) {
    throw new TypeError("Local-light output must be a Float32Array with capacity for 16 lights.");
  }
  output.fill(0);
  if (!Array.isArray(lights)) return { data: output, count: 0 };

  let count = 0;
  let overflowCount = 0;
  for (const light of lights) {
    if (!light || (light.type !== "point" && light.type !== "spot")) continue;

    const position = readVec3(light.position, null);
    const color = readVec3(light.color, [1, 1, 1]);
    const radius = Number(light.radius);
    const intensity = Number(light.intensity);
    if (!position || !color || !Number.isFinite(radius) || radius <= 0 ||
        !Number.isFinite(intensity) || intensity < 0 ||
        color.some(channel => channel < 0)) continue;

    let direction = readVec3(light.direction, [0, -1, 0]);
    if (!direction) continue;
    const directionLength = Math.hypot(...direction);
    if (light.type === "spot" && directionLength < 1e-6) continue;
    direction = direction.map(value => value / (directionLength || 1));
    if (count >= MAX_LOCAL_LIGHTS) { overflowCount++; continue; }

    let inner = clamp(finite(light.innerConeCos) ? Number(light.innerConeCos) : 0.92, -1, 1);
    let outer = clamp(finite(light.outerConeCos) ? Number(light.outerConeCos) : 0.82, -1, 0.9999);
    if (inner < outer) [inner, outer] = [outer, inner];
    if (inner - outer < 1e-4) inner = Math.min(1, outer + 1e-4);

    const offset = count * LOCAL_LIGHT_FLOATS_PER_LIGHT;
    output.set([position[0], position[1], position[2], radius], offset);
    output.set([color[0], color[1], color[2], intensity], offset + 4);
    output.set([direction[0], direction[1], direction[2], light.type === "spot" ? 1 : 0], offset + 8);
    output.set([inner, outer, 0, 0], offset + 12);
    count++;
  }
  return { data: output, count, overflowCount };
}

/**
 * Select the strongest local lights intersecting a render batch's world-space
 * bounding sphere. Unlike the former scene-global list, each batch receives
 * its own relevant subset. This is conservative batch culling, not clustered
 * per-tile light indexing; the current shader ABI remains capped at 16 lights.
 */
export function selectLocalLights(lights, objects, maximum = MAX_LOCAL_LIGHTS) {
  if (!Number.isInteger(maximum) || maximum < 1 || maximum > MAX_LOCAL_LIGHTS) {
    throw new RangeError(`Local-light selection capacity must be an integer in [1, ${MAX_LOCAL_LIGHTS}].`);
  }
  if (!Array.isArray(lights) || !Array.isArray(objects) || objects.length === 0) {
    return { lights: [], candidateCount: 0, culledCount: Array.isArray(lights) ? lights.length : 0, overflowCount: 0, bounds: null };
  }
  const spheres = [];
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const object of objects) {
    const position = readVec3(object?.position, null);
    if (!position) continue;
    const scale = readVec3(object.scale, [1, 1, 1]) || [1, 1, 1];
    const geometryRadius = Number(object.geometry?.boundsRadius);
    const radius = Number.isFinite(geometryRadius) && geometryRadius > 0
      ? geometryRadius * Math.max(Math.abs(scale[0]), Math.abs(scale[1]), Math.abs(scale[2])) : 0;
    spheres.push({ position, radius });
    for (let axis = 0; axis < 3; axis++) {
      min[axis] = Math.min(min[axis], position[axis] - radius);
      max[axis] = Math.max(max[axis], position[axis] + radius);
    }
  }
  if (!spheres.length) return { lights: [], candidateCount: 0, culledCount: lights.length, overflowCount: 0, bounds: null };
  const center = min.map((value, axis) => (value + max[axis]) * 0.5);
  let boundsRadius = 0;
  for (const sphere of spheres) {
    boundsRadius = Math.max(boundsRadius, Math.hypot(
      sphere.position[0] - center[0], sphere.position[1] - center[1], sphere.position[2] - center[2]
    ) + sphere.radius);
  }
  const candidates = [];
  for (let index = 0; index < lights.length; index++) {
    const light = lights[index];
    if (!light || (light.type !== "point" && light.type !== "spot")) continue;
    const position = readVec3(light.position, null);
    const color = readVec3(light.color, [1, 1, 1]);
    const radius = Number(light.radius), intensity = Number(light.intensity);
    if (!position || !color || !Number.isFinite(radius) || radius <= 0 ||
        !Number.isFinite(intensity) || intensity <= 0 || color.some(channel => channel < 0)) continue;
    const dx = center[0] - position[0], dy = center[1] - position[1], dz = center[2] - position[2];
    const centerDistance = Math.hypot(dx, dy, dz);
    const closestDistance = Math.max(0, centerDistance - boundsRadius);
    if (closestDistance >= radius) continue;
    let spotFactor = 1;
    if (light.type === "spot") {
      const direction = readVec3(light.direction, null);
      if (!direction) continue;
      const directionLength = Math.hypot(direction[0], direction[1], direction[2]);
      if (directionLength < 1e-6) continue;
      let inner = clamp(finite(light.innerConeCos) ? Number(light.innerConeCos) : 0.92, -1, 1);
      let outer = clamp(finite(light.outerConeCos) ? Number(light.outerConeCos) : 0.82, -1, 0.9999);
      if (inner < outer) [inner, outer] = [outer, inner];
      const normalizedDirection = direction.map(value => value / directionLength);
      if (centerDistance > 1e-5) {
        const cosine = (dx * normalizedDirection[0] + dy * normalizedDirection[1] + dz * normalizedDirection[2]) / centerDistance;
        const angularRadius = Math.asin(clamp(boundsRadius / centerDistance, 0, 1));
        const expandedConeCos = Math.cos(Math.min(Math.PI, Math.acos(outer) + angularRadius));
        if (cosine < expandedConeCos) continue;
        spotFactor = clamp((cosine - outer) / Math.max(inner - outer, 1e-4), 0.05, 1);
      }
    }
    const rangeRatio = closestDistance / radius;
    const rangeWindowBase = Math.max(0, 1 - Math.pow(rangeRatio, 4));
    const rangeWindow = rangeWindowBase * rangeWindowBase;
    const peakColor = Math.max(color[0], color[1], color[2]);
    const score = intensity * peakColor * rangeWindow * spotFactor / Math.max(closestDistance * closestDistance, 0.01);
    if (score > 0 && Number.isFinite(score)) candidates.push({ light, index, score });
  }
  candidates.sort((a, b) => b.score - a.score || a.index - b.index);
  const selected = candidates.slice(0, maximum).map(candidate => candidate.light);
  return {
    lights: selected,
    candidateCount: candidates.length,
    culledCount: Math.max(0, lights.length - candidates.length),
    overflowCount: Math.max(0, candidates.length - selected.length),
    bounds: { center, radius: boundsRadius }
  };
}