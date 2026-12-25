/**
 * Rectangular LTC area-light validation and scalar reference operations.
 * GPU implementations in both backends mirror the polygon clipping and
 * analytic edge integral defined here.
 */
const finite=Number.isFinite;
function vec3(value,label){
  if(!value||value.length<3) throw new TypeError(label+" must contain three components.");
  const result=[Number(value[0]),Number(value[1]),Number(value[2])];
  if(!result.every(finite)) throw new TypeError(label+" must contain finite values.");
  return result;
}
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const length=v=>Math.hypot(v[0],v[1],v[2]);
const normalize=v=>{
  const d=length(v);
  return d>1e-10?v.map(x=>x/d):null;
};
export function validateAreaLight(light){
  if(!light||typeof light!=="object") throw new TypeError("Area light must be an object.");
  const position=vec3(light.position,"areaLight.position");
  const halfAxisX=vec3(light.halfAxisX,"areaLight.halfAxisX");
  const halfAxisY=vec3(light.halfAxisY,"areaLight.halfAxisY");
  const color=vec3(light.color??[1,1,1],"areaLight.color");
  if(halfAxisX.some((_,i)=>!finite(halfAxisX[i]))||length(halfAxisX)<1e-6||length(halfAxisY)<1e-6){
    throw new RangeError("Area-light half axes must have finite, non-zero lengths.");
  }
  const orthogonality=Math.abs(dot(halfAxisX,halfAxisY))/(length(halfAxisX)*length(halfAxisY));
  if(orthogonality>1e-4) throw new RangeError("Rectangular area-light half axes must be orthogonal.");
  if(color.some(value=>value<0)) throw new RangeError("Area-light radiance must be non-negative.");
  const intensity=light.intensity??1;
  if(!finite(intensity)||intensity<0) throw new RangeError("Area-light intensity must be finite and non-negative.");
  if(light.twoSided!==undefined&&typeof light.twoSided!=="boolean"){
    throw new TypeError("Area-light twoSided must be boolean.");
  }
  return {position,halfAxisX,halfAxisY,color,intensity,twoSided:light.twoSided??false};
}
export function buildRectAreaLightCorners(light){
  const p=vec3(light.position,"areaLight.position");
  const x=vec3(light.halfAxisX,"areaLight.halfAxisX");
  const y=vec3(light.halfAxisY,"areaLight.halfAxisY");
  return [
    [p[0]-x[0]-y[0],p[1]-x[1]-y[1],p[2]-x[2]-y[2]],
    [p[0]+x[0]-y[0],p[1]+x[1]-y[1],p[2]+x[2]-y[2]],
    [p[0]+x[0]+y[0],p[1]+x[1]+y[1],p[2]+x[2]+y[2]],
    [p[0]-x[0]+y[0],p[1]-x[1]+y[1],p[2]-x[2]+y[2]]
  ];
}
export function clipPolygonToHorizon(vertices){
  if(!Array.isArray(vertices)||vertices.length<3||vertices.length>8){
    throw new RangeError("LTC polygon must contain between three and eight vertices.");
  }
  const points=vertices.map((point,index)=>vec3(point,"polygon vertex "+index));
  const output=[];
  let previous=points[points.length-1];
  let previousInside=previous[2]>=0;
  for(const current of points){
    const currentInside=current[2]>=0;
    if(currentInside!==previousInside){
      const denominator=previous[2]-current[2];
      if(Math.abs(denominator)>1e-12){
        const t=Math.max(0,Math.min(1,previous[2]/denominator));
        output.push([
          previous[0]+(current[0]-previous[0])*t,
          previous[1]+(current[1]-previous[1])*t,
          0
        ]);
      }
    }
    if(currentInside) output.push(current.slice());
    previous=current;
    previousInside=currentInside;
  }
  const unique=[];
  for(const point of output){
    if(!unique.length||Math.hypot(
      point[0]-unique[unique.length-1][0],
      point[1]-unique[unique.length-1][1],
      point[2]-unique[unique.length-1][2]
    )>1e-9) unique.push(point);
  }
  if(unique.length>1&&Math.hypot(
    unique[0][0]-unique[unique.length-1][0],
    unique[0][1]-unique[unique.length-1][1],
    unique[0][2]-unique[unique.length-1][2]
  )<=1e-9) unique.pop();
  return unique.length>=3?unique:[];
}
export function integrateLtcPolygon(vertices,{twoSided=false}={}){
  const clipped=clipPolygonToHorizon(vertices);
  if(clipped.length<3) return 0;
  const unit=clipped.map(normalize);
  if(unit.some(value=>!value)) return 0;
  let sum=0;
  for(let i=0;i<unit.length;i++){
    const a=unit[i],b=unit[(i+1)%unit.length];
    const cosine=Math.max(-1,Math.min(1,dot(a,b)));
    const sine=Math.sqrt(Math.max(0,1-cosine*cosine));
    const thetaOverSine=sine<1e-6?1:Math.acos(cosine)/sine;
    const crossZ=a[0]*b[1]-a[1]*b[0];
    sum+=crossZ*thetaOverSine;
  }
  return twoSided?Math.abs(sum):Math.max(0,sum);
}
