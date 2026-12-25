/**
 * CPU reference contracts for the engine's volumetric froxel lattice.
 * GPU backends must preserve these depth, transport and temporal rules.
 */
const finite=Number.isFinite;
const clamp=(value,min,max)=>Math.max(min,Math.min(max,value));

export function createFroxelGrid(width,height,{tileSize=8,slices=64,near=0.08,far=180}={}) {
  for(const [name,value] of Object.entries({width,height,tileSize,slices,near,far})){
    if(!finite(value)) throw new TypeError("Froxel "+name+" must be finite.");
  }
  if(!Number.isInteger(width)||width<1||!Number.isInteger(height)||height<1) throw new RangeError("Froxel viewport dimensions must be positive integers.");
  if(!Number.isInteger(tileSize)||tileSize!==8) throw new RangeError("Froxel XY tile size is fixed at 8 pixels.");
  if(!Number.isInteger(slices)||slices!==64) throw new RangeError("Froxel depth lattice is fixed at 64 logarithmic slices.");
  if(!(near>0&&far>near)) throw new RangeError("Froxel near/far planes must satisfy 0 < near < far.");
  const x=Math.ceil(width/tileSize),y=Math.ceil(height/tileSize);
  if(!Number.isSafeInteger(x*y*slices)) throw new RangeError("Froxel grid exceeds safe integer dimensions.");
  return Object.freeze({width:x,height:y,depth:slices,tileSize,near,far,logDepthScale:Math.log(far/near)});
}

export function froxelSliceDepth(grid,slice,edge=false) {
  if(!grid||!Number.isInteger(slice)||slice<0||slice>(edge?grid.depth:grid.depth-1)) throw new RangeError("Froxel slice index is out of range.");
  const fraction=(slice+(edge?0.0:0.5))/grid.depth;
  return grid.near*Math.exp(grid.logDepthScale*fraction);
}

export function froxelSliceForDepth(grid,depth) {
  if(!finite(depth)||depth<0) throw new TypeError("Froxel depth must be finite and non-negative.");
  if(depth<=grid.near) return 0;
  if(depth>=grid.far) return grid.depth-1;
  return clamp(Math.floor(Math.log(depth/grid.near)/grid.logDepthScale*grid.depth),0,grid.depth-1);
}

function transformPoint(matrix,point) {
  if(!matrix||matrix.length!==16) throw new TypeError("Froxel transform matrix must contain 16 elements.");
  const x=point[0],y=point[1],z=point[2],w=point[3];
  const result=[
    matrix[0]*x+matrix[4]*y+matrix[8]*z+matrix[12]*w,
    matrix[1]*x+matrix[5]*y+matrix[9]*z+matrix[13]*w,
    matrix[2]*x+matrix[6]*y+matrix[10]*z+matrix[14]*w,
    matrix[3]*x+matrix[7]*y+matrix[11]*z+matrix[15]*w
  ];
  return result;
}

export function reconstructFroxelWorldPosition(uv,viewDepth,inverseProjection,inverseView) {
  if(!uv||uv.length<2||!uv.every(finite)||uv[0]<0||uv[0]>1||uv[1]<0||uv[1]>1) throw new RangeError("Froxel UV must lie in [0,1].");
  if(!finite(viewDepth)||viewDepth<=0) throw new RangeError("Froxel view depth must be finite and positive.");
  const ray=transformPoint(inverseProjection,[uv[0]*2-1,1-uv[1]*2,1,1]);
  if(Math.abs(ray[3])<1e-8||Math.abs(ray[2])<1e-8) throw new RangeError("Froxel inverse projection produced an invalid view ray.");
  const view=[ray[0]/ray[3],ray[1]/ray[3],ray[2]/ray[3]];
  const scale=viewDepth/-view[2];
  const world=transformPoint(inverseView,[view[0]*scale,view[1]*scale,viewDepth*-1,1]);
  if(Math.abs(world[3])<1e-8) throw new RangeError("Froxel inverse view produced an invalid homogeneous coordinate.");
  return world.slice(0,3).map(value=>value/world[3]);
}

export function henyeyGreenstein(cosTheta,anisotropy) {
  if(!finite(cosTheta)||!finite(anisotropy)) throw new TypeError("Phase-function inputs must be finite.");
  const g=clamp(anisotropy,-0.95,0.95);
  const denominator=Math.max(1+g*g-2*g*clamp(cosTheta,-1,1),1e-6);
  return (1-g*g)/(4*Math.PI*Math.pow(denominator,1.5));
}

export function multipleScatteringPhase(cosTheta,anisotropy,scatteringAlbedo) {
  if(!finite(cosTheta)||!finite(anisotropy)||!finite(scatteringAlbedo)) {
    throw new TypeError("Multiple-scattering phase inputs must be finite.");
  }
  const g=clamp(anisotropy,-0.95,0.95);
  const albedo=clamp(scatteringAlbedo,0,0.95);
  // Repeated HG scattering broadens the angular lobe approximately as g^n.
  // The remaining energy after three explicit orders is isotropized.
  const first=(1-albedo)*henyeyGreenstein(cosTheta,g);
  const second=(1-albedo)*albedo*henyeyGreenstein(cosTheta,g*g);
  const third=(1-albedo)*albedo*albedo*henyeyGreenstein(cosTheta,g*g*g);
  const residual=albedo*albedo*albedo/(4*Math.PI);
  return first+second+third+residual;
}

export function evaluateVolumetricLocalLight(light,worldPosition,viewDirection,{anisotropy=0.68,visibility=1}={}) {
  if(!light||!Array.isArray(light.position)||!Array.isArray(light.color)) throw new TypeError("Volumetric local light requires position and color.");
  const dx=light.position[0]-worldPosition[0],dy=light.position[1]-worldPosition[1],dz=light.position[2]-worldPosition[2];
  const distance=Math.hypot(dx,dy,dz);
  const radius=light.radius;
  if(!finite(radius)||radius<=0||!finite(distance)||distance>=radius||!finite(visibility)) return [0,0,0];
  if(!light.color.every(finite)||!finite(light.intensity)||light.intensity<0) throw new RangeError("Volumetric light radiance must be finite and non-negative.");
  const toLight=distance>1e-7?[dx/distance,dy/distance,dz/distance]:[0,1,0];
  let cone=1;
  if(light.type==="spot"){
    const direction=light.direction;
    if(!Array.isArray(direction)||!direction.every(finite)) throw new TypeError("Volumetric spot light direction must be finite.");
    const length=Math.hypot(...direction);
    if(length<1e-7) throw new RangeError("Volumetric spot light direction must be non-zero.");
    const cosine=-(toLight[0]*direction[0]+toLight[1]*direction[1]+toLight[2]*direction[2])/length;
    const inner=light.innerConeCos??light.inner??0.9;
    const outer=light.outerConeCos??light.outer??0.7;
    if(!finite(inner)||!finite(outer)||inner<outer||inner>1||outer< -1) throw new RangeError("Volumetric spot cone is invalid.");
    const t=clamp((cosine-outer)/Math.max(inner-outer,1e-6),0,1);
    cone=t*t*(3-2*t);
  }else if(light.type!=="point"){
    throw new TypeError("Volumetric local light type must be point or spot.");
  }
  const normalizedDistance=distance/radius;
  const rangeFade=Math.pow(Math.max(0,1-normalizedDistance**4),2);
  const attenuation=rangeFade/Math.max(distance*distance,0.04);
  const phase=henyeyGreenstein(
    -(toLight[0]*viewDirection[0]+toLight[1]*viewDirection[1]+toLight[2]*viewDirection[2]),
    anisotropy
  );
  const energy=light.intensity*attenuation*cone*Math.max(0,Math.min(1,visibility))*phase;
  return light.color.map(channel=>channel*energy);
}

/**
 * Integrates one logarithmic depth column. Each source term is radiance
 * emitted per metre and extinction is inverse metres (sigma_t).
 */
export function integrateFroxelColumn(grid,source,extinction) {
  const cells=grid.depth;
  if(!(source instanceof Float32Array)||source.length!==cells*3) throw new TypeError("Froxel source must contain RGB for every depth slice.");
  if(!(extinction instanceof Float32Array)||extinction.length!==cells) throw new TypeError("Froxel extinction must contain one coefficient per depth slice.");
  const integrated=new Float32Array(cells*4);
  let transmittance=1;
  const radiance=[0,0,0];
  let previousDepth=grid.near;
  for(let slice=0;slice<cells;slice++){
    const nextDepth=grid.near*Math.exp(grid.logDepthScale*(slice+1)/cells);
    const segmentLength=nextDepth-previousDepth;
    const sigmaT=extinction[slice];
    if(!finite(sigmaT)||sigmaT<0) throw new RangeError("Froxel extinction must be finite and non-negative.");
    const opticalDepth=Math.min(80,sigmaT*segmentLength);
    const segmentTransmittance=Math.exp(-opticalDepth);
    const integratedSourceScale=sigmaT>1e-7?(1-segmentTransmittance)/sigmaT:segmentLength;
    for(let channel=0;channel<3;channel++){
      const value=source[slice*3+channel];
      if(!finite(value)||value<0) throw new RangeError("Froxel source radiance must be finite and non-negative.");
      radiance[channel]+=transmittance*value*integratedSourceScale;
      integrated[slice*4+channel]=radiance[channel];
    }
    transmittance*=segmentTransmittance;
    integrated[slice*4+3]=transmittance;
    previousDepth=nextDepth;
  }
  return integrated;
}

export function acceptFroxelHistory({historyValid,cameraCut,previousUv,previousDepth,currentPreviousViewDepth,relativeDepthThreshold=0.025}={}) {
  if(!historyValid||cameraCut||!previousUv||previousUv.length<2) return false;
  if(!previousUv.every(finite)||previousUv[0]<0||previousUv[0]>=1||previousUv[1]<0||previousUv[1]>=1) return false;
  if(!finite(previousDepth)||!finite(currentPreviousViewDepth)||previousDepth<=0||currentPreviousViewDepth<=0) return false;
  if(!finite(relativeDepthThreshold)||relativeDepthThreshold<0) throw new RangeError("Froxel history threshold must be finite and non-negative.");
  return Math.abs(previousDepth-currentPreviousViewDepth)<=Math.max(0.05,currentPreviousViewDepth*relativeDepthThreshold);
}

export function blendFroxelHistory(current,history,weight,{accepted=true,neighborhoodMin=null,neighborhoodMax=null}={}) {
  if(!current||!history||current.length!==4||history.length!==4) throw new TypeError("Froxel history samples must be RGBA.");
  if(!accepted) return Array.from(current);
  if(!finite(weight)||weight<0||weight>1) throw new RangeError("Froxel temporal weight must lie in [0,1].");
  const result=[];
  for(let channel=0;channel<4;channel++){
    let previous=history[channel];
    if(!finite(current[channel])||!finite(previous)) throw new TypeError("Froxel history samples must be finite.");
    if(neighborhoodMin&&neighborhoodMax){
      previous=clamp(previous,neighborhoodMin[channel],neighborhoodMax[channel]);
    }
    result.push(current[channel]*(1-weight)+previous*weight);
  }
  result[3]=clamp(result[3],0,1);
  return result;
}
