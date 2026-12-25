/** Stable render-pipeline quality policy shared by both GPU backends. */
const FIXED_SETTINGS = Object.freeze({
  ssaoIntensity: 0.72,
  bloomIntensity: 0.28,
  dofIntensity: 0.14,
  renderScale: 1,
  sampleCount: 8,
  bloomThreshold: 1.12,
  bloomRadius: 1.6,
  exposure: 1.0,
  focusDistance: 12,
  focusRange: 5.5
});

/** One invariant visual configuration for every supported device. */
export function getPostProcessSettings() {
  return { ...FIXED_SETTINGS };
}

export function estimateRenderTargetBytes(width, height, options = {}) {
  const pixels = Math.max(1, width) * Math.max(1, height);
  const bytesPerPixel = (options.hdr === false ? 4 : 8) + 4 + 2;
  const multiplier = options.bloom ? 1.5 : 1;
  return Math.ceil(pixels * bytesPerPixel * multiplier);
}
