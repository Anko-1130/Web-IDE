/** Stable render-pipeline quality policy shared by both GPU backends. */
const PROFILES = {
  Mobile:   { ssao: 0.35, bloom: 0.12, dof: 0, scale: 0.72, samples: 4 },
  Balanced: { ssao: 0.52, bloom: 0.20, dof: 0.08, scale: 0.82, samples: 6 },
  High:     { ssao: 0.72, bloom: 0.28, dof: 0.14, scale: 0.90, samples: 8 },
  Ultra:    { ssao: 0.88, bloom: 0.36, dof: 0.22, scale: 1.0, samples: 12 }
};

export function getPostProcessSettings(quality = "High", frameScale = 1) {
  const profile = PROFILES[quality] || PROFILES.High;
  const scale = Math.max(0.55, Math.min(1, profile.scale * frameScale));
  return {
    ssaoIntensity: profile.ssao,
    bloomIntensity: profile.bloom,
    dofIntensity: profile.dof,
    renderScale: scale,
    sampleCount: profile.samples,
    bloomThreshold: 1.12,
    bloomRadius: quality === "Ultra" ? 2.4 : 1.6,
    focusDistance: 12,
    focusRange: 5.5
  };
}

export function estimateRenderTargetBytes(width, height, options = {}) {
  const pixels = Math.max(1, width) * Math.max(1, height);
  const bytesPerPixel = (options.hdr === false ? 4 : 8) + 4 + 2;
  const multiplier = options.bloom ? 1.5 : 1;
  return Math.ceil(pixels * bytesPerPixel * multiplier);
}
