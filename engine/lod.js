import { clamp } from "./math.js";

/**
 * Screen-space LOD selection with hysteresis. levels are ordered from highest
 * detail to lowest detail and use minProjectedPixels thresholds.
 */
export function selectGeometryLOD(object, cameraPosition, viewportHeight, fovRadians, deltaTime = 0) {
  const levels = object.lodLevels;
  if (!Array.isArray(levels) || levels.length === 0) return object.geometry;
  const distance = Math.max(0.001, Math.hypot(
    object.position[0] - cameraPosition[0],
    object.position[1] - cameraPosition[1],
    object.position[2] - cameraPosition[2]
  ));
  const radius = (object.geometry.boundsRadius ?? 1) * Math.max(
    Math.abs(object.scale[0]), Math.abs(object.scale[1]), Math.abs(object.scale[2])
  );
  const projectedPixels = radius * viewportHeight / (2 * Math.tan(fovRadians * 0.5) * distance);
  let candidate = levels.length - 1;
  for (let index = 0; index < levels.length; index++) {
    const threshold = levels[index].minProjectedPixels ?? (levels.length - index - 1) * 28;
    if (projectedPixels >= threshold) { candidate = index; break; }
  }
  const previous = clamp(object._lodIndex ?? candidate, 0, levels.length - 1);
  const hysteresis = Math.max(2, projectedPixels * 0.12);
  let selected = candidate;
  if (candidate > previous) {
    const threshold = levels[previous].minProjectedPixels ?? 0;
    if (projectedPixels > threshold - hysteresis) selected = previous;
  } else if (candidate < previous) {
    const threshold = levels[candidate].minProjectedPixels ?? 0;
    if (projectedPixels < threshold + hysteresis) selected = previous;
  }
  object._lodIndex = selected;
  object._lodProjectedPixels = projectedPixels;
  return levels[selected].geometry || object.geometry;
}
