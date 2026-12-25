/**
 * Axis-aligned box-projected reflection probe math.
 * The sampled cubemap is supplied by the renderer; this module only computes
 * the parallax-corrected lookup direction and influence weight.
 */
const finite = Number.isFinite;

function vec3(value,label) {
  if(!value||value.length<3) throw new TypeError(label+" must contain three components.");
  const result=[Number(value[0]),Number(value[1]),Number(value[2])];
  if(!result.every(finite)) throw new TypeError(label+" must contain finite values.");
  return result;
}
function normalize(value) {
  const length=Math.hypot(value[0],value[1],value[2]);
  return length<1e-8?null:value.map(component=>component/length);
}
export function validateReflectionProbe(probe) {
  if(!probe||typeof probe!=="object") throw new TypeError("Reflection probe is required.");
  const position=vec3(probe.position,"probe.position");
  const boundsMin=vec3(probe.boundsMin,"probe.boundsMin");
  const boundsMax=vec3(probe.boundsMax,"probe.boundsMax");
  for(let axis=0;axis<3;axis++){
    if(boundsMin[axis]>=boundsMax[axis]) throw new RangeError("Reflection probe bounds must have positive extent on every axis.");
    if(position[axis]<boundsMin[axis]||position[axis]>boundsMax[axis]) throw new RangeError("Reflection probe position must lie inside its influence box.");
  }
  const intensity=probe.intensity??1,fadeDistance=probe.fadeDistance??1;
  if(!finite(intensity)||intensity<0) throw new RangeError("Reflection probe intensity must be finite and non-negative.");
  if(!finite(fadeDistance)||fadeDistance<=0) throw new RangeError("Reflection probe fadeDistance must be finite and positive.");
  return {position,boundsMin,boundsMax,intensity,fadeDistance};
}
export function boxProjectReflectionDirection(worldPosition,reflectionDirection,probe) {
  const valid=validateReflectionProbe(probe);
  const position=vec3(worldPosition,"worldPosition");
  const direction=normalize(vec3(reflectionDirection,"reflectionDirection"));
  if(!direction) return null;
  for(let axis=0;axis<3;axis++) if(position[axis]<valid.boundsMin[axis]||position[axis]>valid.boundsMax[axis]) return null;
  let exitDistance=Infinity;
  for(let axis=0;axis<3;axis++){
    const component=direction[axis];
    if(Math.abs(component)<1e-8) continue;
    const a=(valid.boundsMin[axis]-position[axis])/component;
    const b=(valid.boundsMax[axis]-position[axis])/component;
    exitDistance=Math.min(exitDistance,Math.max(a,b));
  }
  if(!finite(exitDistance)||exitDistance<=0) return null;
  const hit=position.map((value,axis)=>value+direction[axis]*exitDistance);
  const corrected=normalize(hit.map((value,axis)=>value-valid.position[axis]));
  if(!corrected) return null;
  const edgeDistance=Math.min(
    position[0]-valid.boundsMin[0],valid.boundsMax[0]-position[0],
    position[1]-valid.boundsMin[1],valid.boundsMax[1]-position[1],
    position[2]-valid.boundsMin[2],valid.boundsMax[2]-position[2]
  );
  const normalized=Math.max(0,Math.min(1,edgeDistance/valid.fadeDistance));
  const fade=normalized*normalized*(3-2*normalized);
  return {direction:corrected,weight:fade*valid.intensity,exitDistance,hit};
}
