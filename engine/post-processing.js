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

const DEFAULT_COLOR_GRADING=Object.freeze({
  lift:Object.freeze([0,0,0]),
  gamma:Object.freeze([1,1,1]),
  gain:Object.freeze([1,1,1]),
  saturation:1,
  contrast:1,
  temperature:0
});

/** Validate and normalize the scene-linear grading controls shared by both GPU backends. */
export function normalizeColorGrading(settings={}){
  if(!settings||typeof settings!=="object"||Array.isArray(settings)){
    throw new TypeError("Color grading settings must be an object.");
  }
  const vector=(value,fallback,min,max,label)=>{
    const source=value??fallback;
    if(!Array.isArray(source)&&!ArrayBuffer.isView(source)){
      throw new TypeError("Color grading "+label+" must be a three-component vector.");
    }
    if(source.length<3)throw new RangeError("Color grading "+label+" must contain three components.");
    return [0,1,2].map(index=>{
      const number=Number(source[index]);
      if(!Number.isFinite(number))throw new TypeError("Color grading "+label+" values must be finite.");
      return Math.max(min,Math.min(max,number));
    });
  };
  const scalar=(value,fallback,min,max,label)=>{
    const number=Number(value??fallback);
    if(!Number.isFinite(number))throw new TypeError("Color grading "+label+" must be finite.");
    return Math.max(min,Math.min(max,number));
  };
  return {
    lift:vector(settings.lift,DEFAULT_COLOR_GRADING.lift,-1,1,"lift"),
    gamma:vector(settings.gamma,DEFAULT_COLOR_GRADING.gamma,0.1,4,"gamma"),
    gain:vector(settings.gain,DEFAULT_COLOR_GRADING.gain,0,4,"gain"),
    saturation:scalar(settings.saturation,DEFAULT_COLOR_GRADING.saturation,0,2,"saturation"),
    contrast:scalar(settings.contrast,DEFAULT_COLOR_GRADING.contrast,0,2,"contrast"),
    temperature:scalar(settings.temperature,DEFAULT_COLOR_GRADING.temperature,-1,1,"temperature")
  };
}

/** One invariant visual configuration for every supported device. */
export function getPostProcessSettings() {
  return { ...FIXED_SETTINGS, colorGrading:normalizeColorGrading() };
}

export function estimateRenderTargetBytes(width, height, options = {}) {
  const pixels = Math.max(1, width) * Math.max(1, height);
  const bytesPerPixel = (options.hdr === false ? 4 : 8) + 4 + 2;
  const multiplier = options.bloom ? 1.5 : 1;
  return Math.ceil(pixels * bytesPerPixel * multiplier);
}
