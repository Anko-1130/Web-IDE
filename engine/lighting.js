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
