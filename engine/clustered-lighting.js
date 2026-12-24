/**
 * Backend-neutral clustered-light assignment.
 * Deterministic logarithmic-Z CSR lists; no per-cluster light cap.
 * View space looks down -Z. Matrices are column-major 4x4 matrices.
 * Pixel coordinates use the bottom-left origin used by GL and WebGPU.
 */
const finite = Number.isFinite;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function readVec3(value, fallback = null) {
  if (value == null) return fallback;
  if (typeof value.length !== "number" || value.length < 3) return null;
  const result = [Number(value[0]), Number(value[1]), Number(value[2])];
  return result.every(finite) ? result : null;
}
function validateMatrix(matrix, label) {
  if (!matrix || matrix.length < 16) throw new TypeError(label + " must contain 16 values.");
  for (let i = 0; i < 16; i++) if (!finite(Number(matrix[i]))) {
    throw new TypeError(label + " must contain only finite values.");
  }
}
function transformPoint(m, p) {
  const [x,y,z] = p;
  return [
    m[0]*x+m[4]*y+m[8]*z+m[12],
    m[1]*x+m[5]*y+m[9]*z+m[13],
    m[2]*x+m[6]*y+m[10]*z+m[14],
    m[3]*x+m[7]*y+m[11]*z+m[15]
  ];
}
function normalizeLight(light, sourceIndex) {
  if (!light || (light.type !== "point" && light.type !== "spot")) return null;
  const position = readVec3(light.position);
  const color = readVec3(light.color, [1,1,1]);
  const radius = Number(light.radius), intensity = Number(light.intensity);
  if (!position || !color || !finite(radius) || radius <= 0 ||
      !finite(intensity) || intensity < 0 || color.some(c => c < 0)) return null;
  let direction = readVec3(light.direction, [0,-1,0]);
  if (!direction) return null;
  const directionLength = Math.hypot(...direction);
  if (light.type === "spot" && directionLength < 1e-6) return null;
  direction = direction.map(v => v / (directionLength || 1));
  let innerValue = Number(light.innerConeCos), outerValue = Number(light.outerConeCos);
  let inner = clamp(finite(innerValue) ? innerValue : 0.92, -1, 1);
  let outer = clamp(finite(outerValue) ? outerValue : 0.82, -1, 0.9999);
  if (inner < outer) [inner,outer] = [outer,inner];
  if (inner - outer < 1e-4) inner = Math.min(1,outer+1e-4);
  return { sourceIndex,type:light.type,position,color,radius,intensity,direction,inner,outer };
}
function depthSlice(depth, near, far, sliceCount, logRange) {
  return clamp(Math.floor(Math.log(clamp(depth,near,far)/near)/logRange*sliceCount),0,sliceCount-1);
}
function projectBounds(light, viewMatrix, projectionMatrix, grid, near, far, depthSlices, logRange) {
  const view=transformPoint(viewMatrix,light.position);
  if (Math.abs(view[3])<1e-8) return null;
  const vx=view[0]/view[3], vy=view[1]/view[3], vz=view[2]/view[3];
  const depth=-vz, radius=light.radius;
  if (depth+radius<near || depth-radius>far) return null;
  let minX=0,maxX=grid.tilesX-1,minY=0,maxY=grid.tilesY-1;
  // A sphere intersecting the near plane is conservatively assigned to all XY tiles.
  if (depth-radius>near) {
    const clip=transformPoint(projectionMatrix,[vx,vy,vz]);
    if (Math.abs(clip[3])<1e-8) return null;
    // Project all eight corners of the view-space sphere's enclosing AABB.
    // A center +/- radius/depth approximation can under-bound eccentric lights
    // near screen edges. The AABB is conservative and exact under perspective.
    let minNdcX=Infinity,maxNdcX=-Infinity,minNdcY=Infinity,maxNdcY=-Infinity;
    const nearDepth=depth-radius,farDepth=depth+radius;
    for(const sx of [-1,1]) for(const sy of [-1,1]) for(const depthOffset of [-1,1]) {
      const cornerClip=transformPoint(projectionMatrix,[
        vx+sx*radius,vy+sy*radius,-(depth+depthOffset*radius)
      ]);
      if(cornerClip[3]<=1e-8) {
        minNdcX=-Infinity; maxNdcX=Infinity; minNdcY=-Infinity; maxNdcY=Infinity;
        break;
      }
      const ndcX=cornerClip[0]/cornerClip[3],ndcY=cornerClip[1]/cornerClip[3];
      minNdcX=Math.min(minNdcX,ndcX); maxNdcX=Math.max(maxNdcX,ndcX);
      minNdcY=Math.min(minNdcY,ndcY); maxNdcY=Math.max(maxNdcY,ndcY);
    }
    const px0=(minNdcX*0.5+0.5)*grid.width-1;
    const px1=(maxNdcX*0.5+0.5)*grid.width+1;
    const py0=(minNdcY*0.5+0.5)*grid.height-1;
    const py1=(maxNdcY*0.5+0.5)*grid.height+1;
    if (px1<0 || px0>=grid.width || py1<0 || py0>=grid.height) return null;
    minX=clamp(Math.floor(px0/grid.tileSize),0,grid.tilesX-1);
    maxX=clamp(Math.floor(px1/grid.tileSize),0,grid.tilesX-1);
    minY=clamp(Math.floor(py0/grid.tileSize),0,grid.tilesY-1);
    maxY=clamp(Math.floor(py1/grid.tileSize),0,grid.tilesY-1);
  }
  const minSlice=depthSlice(Math.max(near,depth-radius),near,far,depthSlices,logRange);
  const maxSlice=depthSlice(Math.min(far,depth+radius),near,far,depthSlices,logRange);
  return {minX,maxX,minY,maxY,minSlice,maxSlice};
}

/**
 * Build lossless clustered-light lists using count -> prefix-sum -> fill.
 * Every valid point/spot light is retained in every conservatively intersected
 * cluster. High-density clusters grow their ranges instead of dropping lights.
 */
export function buildClusteredLightLists({
  lights,viewMatrix,projectionMatrix,width,height,near=0.08,far=180,tileSize=64,depthSlices=24
}={}) {
  if (!Array.isArray(lights)) throw new TypeError("lights must be an array.");
  validateMatrix(viewMatrix,"viewMatrix");
  validateMatrix(projectionMatrix,"projectionMatrix");
  if (!Number.isInteger(width)||width<1||!Number.isInteger(height)||height<1) {
    throw new RangeError("Cluster viewport dimensions must be positive integers.");
  }
  if (!Number.isInteger(tileSize)||tileSize<1||tileSize>1024) throw new RangeError("tileSize must be in [1, 1024].");
  if (!Number.isInteger(depthSlices)||depthSlices<1||depthSlices>256) throw new RangeError("depthSlices must be in [1, 256].");
  if (!finite(near)||!finite(far)||near<=0||far<=near) throw new RangeError("near and far must satisfy 0 < near < far.");
  const grid={width,height,tileSize,tilesX:Math.ceil(width/tileSize),tilesY:Math.ceil(height/tileSize)};
  const clusterCount=grid.tilesX*grid.tilesY*depthSlices;
  if (!Number.isSafeInteger(clusterCount)||clusterCount>0xffffffff-1) {
    throw new RangeError("Cluster grid exceeds the supported 32-bit index range.");
  }
  const logRange=Math.log(far/near), valid=[], bounds=[];
  for (let sourceIndex=0;sourceIndex<lights.length;sourceIndex++) {
    const light=normalizeLight(lights[sourceIndex],sourceIndex);
    if (!light) continue;
    const projected=projectBounds(light,viewMatrix,projectionMatrix,grid,near,far,depthSlices,logRange);
    if (projected) { valid.push(light); bounds.push(projected); }
  }
  const lightData=new Float32Array(valid.length*16);
  for (let i=0;i<valid.length;i++) {
    const l=valid[i],o=i*16;
    lightData.set([l.position[0],l.position[1],l.position[2],l.radius],o);
    lightData.set([l.color[0],l.color[1],l.color[2],l.intensity],o+4);
    lightData.set([l.direction[0],l.direction[1],l.direction[2],l.type==="spot"?1:0],o+8);
    lightData.set([l.inner,l.outer,0,0],o+12);
  }
  const counts=new Uint32Array(clusterCount);
  const visit=(b,fn)=>{
    for(let z=b.minSlice;z<=b.maxSlice;z++) for(let y=b.minY;y<=b.maxY;y++) for(let x=b.minX;x<=b.maxX;x++) {
      fn((z*grid.tilesY+y)*grid.tilesX+x);
    }
  };
  for(const b of bounds) visit(b,index=>{
    if(counts[index]===0xffffffff) throw new RangeError("Cluster light count exceeds uint32.");
    counts[index]++;
  });
  const clusterOffsets=new Uint32Array(clusterCount+1);
  let totalAssignments=0,maxLightsPerCluster=0;
  for(let i=0;i<clusterCount;i++) {
    clusterOffsets[i]=totalAssignments;
    totalAssignments+=counts[i];
    maxLightsPerCluster=Math.max(maxLightsPerCluster,counts[i]);
    if(!Number.isSafeInteger(totalAssignments)||totalAssignments>0xffffffff-1) {
      throw new RangeError("Cluster light index list exceeds uint32.");
    }
  }
  clusterOffsets[clusterCount]=totalAssignments;
  const lightIndices=new Uint32Array(totalAssignments);
  const cursors=clusterOffsets.slice(0,clusterCount);
  for(let lightIndex=0;lightIndex<bounds.length;lightIndex++) visit(bounds[lightIndex],clusterIndex=>{
    lightIndices[cursors[clusterIndex]++]=lightIndex;
  });
  return {
    grid,near,far,depthSlices,lightCount:valid.length,clusterCount,totalAssignments,maxLightsPerCluster,
    lightData,clusterOffsets,lightIndices,sourceLightIndices:valid.map(l=>l.sourceIndex)
  };
}

export function getClusterIndex(pixelX,pixelY,viewDepth,clustered) {
  if (!clustered?.grid || !finite(pixelX)||!finite(pixelY)||!finite(viewDepth)) {
    throw new TypeError("Finite pixel coordinates/depth and clustered data are required.");
  }
  const {grid,near,far,depthSlices}=clustered;
  if(viewDepth<=0||viewDepth<near||viewDepth>far||pixelX<0||pixelX>=grid.width||pixelY<0||pixelY>=grid.height) return -1;
  const x=clamp(Math.floor(pixelX/grid.tileSize),0,grid.tilesX-1);
  const y=clamp(Math.floor(pixelY/grid.tileSize),0,grid.tilesY-1);
  const z=depthSlice(viewDepth,near,far,depthSlices,Math.log(far/near));
  return (z*grid.tilesY+y)*grid.tilesX+x;
}

export function getClusterLightRange(clustered,clusterIndex) {
  if(!clustered||!Number.isInteger(clusterIndex)||clusterIndex<0||clusterIndex>=clustered.clusterCount) {
    throw new RangeError("clusterIndex is outside the clustered-light grid.");
  }
  const start=clustered.clusterOffsets[clusterIndex],end=clustered.clusterOffsets[clusterIndex+1];
  return {start,count:end-start,indices:clustered.lightIndices.subarray(start,end)};
}
