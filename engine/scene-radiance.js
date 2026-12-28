import { transformPoint, updateWorldTransforms } from "./scene-transform.js";

const STRIDE=8;
const EPSILON=1e-7;
const RAY_EPSILON=0.025;
const PI=Math.PI;
const clamp=(value,min,max)=>Math.max(min,Math.min(max,value));
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const cross=(a,b)=>[
  a[1]*b[2]-a[2]*b[1],
  a[2]*b[0]-a[0]*b[2],
  a[0]*b[1]-a[1]*b[0]
];
const length=value=>Math.hypot(value[0],value[1],value[2]);
function normalize(value){
  const magnitude=length(value);
  return magnitude>EPSILON?value.map(component=>component/magnitude):[0,0,0];
}
function finiteVec3(value,fallback){
  if(!value||value.length<3)return fallback?fallback.slice():null;
  const result=[Number(value[0]),Number(value[1]),Number(value[2])];
  return result.every(Number.isFinite)?result:(fallback?fallback.slice():null);
}
function transformNormal(matrix,normal){
  return normalize([
    matrix[0]*normal[0]+matrix[4]*normal[1]+matrix[8]*normal[2],
    matrix[1]*normal[0]+matrix[5]*normal[1]+matrix[9]*normal[2],
    matrix[2]*normal[0]+matrix[6]*normal[1]+matrix[10]*normal[2]
  ]);
}
function lerpVertex(a,b,t){
  return {
    p:a.p.map((value,index)=>value+(b.p[index]-value)*t),
    n:normalize(a.n.map((value,index)=>value+(b.n[index]-value)*t))
  };
}
function clipPolygon(polygon,axis,limit,keepGreater){
  const output=[];
  if(!polygon.length)return output;
  let previous=polygon[polygon.length-1];
  let previousInside=keepGreater?previous.p[axis]>=limit:previous.p[axis]<=limit;
  for(const current of polygon){
    const currentInside=keepGreater?current.p[axis]>=limit:current.p[axis]<=limit;
    if(currentInside!==previousInside){
      const denominator=current.p[axis]-previous.p[axis];
      if(Math.abs(denominator)>1e-12){
        const t=clamp((limit-previous.p[axis])/denominator,0,1);
        output.push(lerpVertex(previous,current,t));
      }
    }
    if(currentInside)output.push(current);
    previous=current;
    previousInside=currentInside;
  }
  return output;
}
function clipTriangleToVolume(vertices,minimum,maximum){
  let polygon=vertices;
  for(let axis=0;axis<3;axis++){
    polygon=clipPolygon(polygon,axis,minimum[axis],true);
    if(polygon.length<3)return [];
    polygon=clipPolygon(polygon,axis,maximum[axis],false);
    if(polygon.length<3)return [];
  }
  const triangles=[];
  for(let index=1;index<polygon.length-1;index++){
    triangles.push([polygon[0],polygon[index],polygon[index+1]]);
  }
  return triangles;
}
function triangleBounds(a,b,c){
  return {
    min:[0,1,2].map(axis=>Math.min(a[axis],b[axis],c[axis])),
    max:[0,1,2].map(axis=>Math.max(a[axis],b[axis],c[axis]))
  };
}
function buildBvhNode(triangles){
  const bounds={min:[Infinity,Infinity,Infinity],max:[-Infinity,-Infinity,-Infinity]};
  const centroidBounds={min:[Infinity,Infinity,Infinity],max:[-Infinity,-Infinity,-Infinity]};
  for(const triangle of triangles){
    for(let axis=0;axis<3;axis++){
      bounds.min[axis]=Math.min(bounds.min[axis],triangle.bounds.min[axis]);
      bounds.max[axis]=Math.max(bounds.max[axis],triangle.bounds.max[axis]);
      centroidBounds.min[axis]=Math.min(centroidBounds.min[axis],triangle.centroid[axis]);
      centroidBounds.max[axis]=Math.max(centroidBounds.max[axis],triangle.centroid[axis]);
    }
  }
  if(triangles.length<=8)return {bounds,triangles};
  const extent=centroidBounds.max.map((value,axis)=>value-centroidBounds.min[axis]);
  let axis=extent[1]>extent[0]?1:0;
  if(extent[2]>extent[axis])axis=2;
  const sorted=triangles.slice().sort((a,b)=>a.centroid[axis]-b.centroid[axis]);
  const middle=sorted.length>>1;
  return {
    bounds,
    left:buildBvhNode(sorted.slice(0,middle)),
    right:buildBvhNode(sorted.slice(middle))
  };
}
function rayIntersectsBounds(origin,direction,bounds,maximumDistance){
  let near=0,far=maximumDistance;
  for(let axis=0;axis<3;axis++){
    const component=direction[axis];
    if(Math.abs(component)<1e-12){
      if(origin[axis]<bounds.min[axis]||origin[axis]>bounds.max[axis])return false;
      continue;
    }
    const inverse=1/component;
    let first=(bounds.min[axis]-origin[axis])*inverse;
    let second=(bounds.max[axis]-origin[axis])*inverse;
    if(first>second)[first,second]=[second,first];
    near=Math.max(near,first);
    far=Math.min(far,second);
    if(far<near)return false;
  }
  return far>RAY_EPSILON;
}
function rayIntersectsTriangle(origin,direction,triangle,maximumDistance){
  const edge1=triangle.b.map((value,index)=>value-triangle.a[index]);
  const edge2=triangle.c.map((value,index)=>value-triangle.a[index]);
  const p=cross(direction,edge2);
  const determinant=dot(edge1,p);
  if(Math.abs(determinant)<1e-9)return false;
  const inverse=1/determinant;
  const tvec=origin.map((value,index)=>value-triangle.a[index]);
  const u=dot(tvec,p)*inverse;
  if(u<0||u>1)return false;
  const q=cross(tvec,edge1);
  const v=dot(direction,q)*inverse;
  if(v<0||u+v>1)return false;
  const distance=dot(edge2,q)*inverse;
  return distance>RAY_EPSILON&&distance<maximumDistance-RAY_EPSILON;
}
function buildOcclusionQuery(triangles){
  const root=triangles.length?buildBvhNode(triangles):null;
  return (origin,direction,maximumDistance=Infinity)=>{
    if(!root||maximumDistance<=RAY_EPSILON)return false;
    const stack=[root];
    while(stack.length){
      const node=stack.pop();
      if(!rayIntersectsBounds(origin,direction,node.bounds,maximumDistance))continue;
      if(node.triangles){
        for(const triangle of node.triangles){
          if(rayIntersectsTriangle(origin,direction,triangle,maximumDistance))return true;
        }
      }else{
        stack.push(node.left,node.right);
      }
    }
    return false;
  };
}
function radicalInverse(value,base){
  let inverse=1/base,factor=inverse,result=0,index=value;
  while(index>0){
    result+=(index%base)*factor;
    index=Math.floor(index/base);
    factor*=inverse;
  }
  return result;
}
function smoothstep(edge0,edge1,value){
  const t=clamp((value-edge0)/Math.max(edge1-edge0,1e-8),0,1);
  return t*t*(3-2*t);
}
function sampleTriangleGroup(group,count,visibilityForDirect){
  const cumulative=[];
  let totalArea=0;
  for(const triangle of group.triangles){
    totalArea+=triangle.area;
    cumulative.push(totalArea);
  }
  const result=[];
  for(let index=0;index<count;index++){
    const target=(index+0.5)/count*totalArea;
    let low=0,high=cumulative.length-1;
    while(low<high){
      const middle=(low+high)>>1;
      if(cumulative[middle]<target)low=middle+1;
      else high=middle;
    }
    const triangle=group.triangles[low];
    const root=Math.sqrt(radicalInverse(index+1,2));
    const second=radicalInverse(index+1,3);
    const barycentric=[1-root,root*(1-second),root*second];
    const position=[0,1,2].map(axis=>
      triangle.vertices.reduce((sum,vertex,vertexIndex)=>sum+vertex.p[axis]*barycentric[vertexIndex],0)
    );
    const normal=normalize([0,1,2].map(axis=>
      triangle.vertices.reduce((sum,vertex,vertexIndex)=>sum+vertex.n[axis]*barycentric[vertexIndex],0)
    ));
    const directIrradiance=visibilityForDirect(position,normal);
    result.push({
      position,
      normal,
      albedo:group.albedo.slice(),
      emissive:group.emissive.slice(),
      directIrradiance,
      visibility:1,
      weight:1
    });
  }
  return result;
}

/**
 * Builds renderer-owned GI inputs from opaque scene geometry.
 *
 * Surface samples are area-weighted and clipped to the fixed world-space
 * cache volume. A median-split triangle BVH supplies both direct-light
 * visibility and pairwise inter-surface visibility; callers do not need to
 * provide a scene ray-query callback. Texture-backed albedo is represented
 * by the material's linear base colour until a CPU texture sampler is added.
 */
export function buildSceneRadianceInputs(scene,{
  origin=[-16,-16,-16],
  volumeSize=32,
  maxSamples=768,
  timeSeconds=0
}={}){
  if(!scene||typeof scene!=="object"||!Array.isArray(scene.objects)){
    throw new TypeError("Scene GI requires a scene with an objects array.");
  }
  if(!Number.isInteger(volumeSize)||volumeSize<4||volumeSize>128){
    throw new RangeError("Scene GI volumeSize must be an integer in [4, 128].");
  }
  if(!Number.isInteger(maxSamples)||maxSamples<16||maxSamples>8192){
    throw new RangeError("Scene GI maxSamples must be an integer in [16, 8192].");
  }
  const volumeOrigin=finiteVec3(origin,null);
  if(!volumeOrigin)throw new TypeError("Scene GI origin must contain three finite coordinates.");
  if(!Number.isFinite(timeSeconds))throw new TypeError("Scene GI timeSeconds must be finite.");
  updateWorldTransforms(scene.objects,timeSeconds);
  const minimum=volumeOrigin;
  const maximum=volumeOrigin.map(value=>value+volumeSize-1e-3);
  const occluderTriangles=[];
  const surfaceGroups=new Map();
  let sourceTriangleCount=0,clippedTriangleCount=0,totalSurfaceArea=0;
  for(let objectIndex=0;objectIndex<scene.objects.length;objectIndex++){
    const object=scene.objects[objectIndex];
    const geometry=object?._resolvedGeometry||object?.geometry;
    if(!geometry||geometry.topology!=="triangle-list"||!(geometry.vertices instanceof Float32Array)||
      !Number.isInteger(geometry.count)||geometry.count<3)continue;
    if(object.webideSystemObject||object.giOccluder===false||Number(object.opacity??1)<0.999||
      Number(object.transmission??0)>0.25||object.surfaceModel==="glass"||object.surfaceModel==="water")continue;
    const world=object._worldMatrix,normalMatrix=object._worldNormalMatrix;
    if(!world||world.length!==16||!normalMatrix||normalMatrix.length!==16)continue;
    const data=geometry.vertices;
    const localCount=Math.min(geometry.count,Math.floor(data.length/STRIDE));
    const sampleSurface=!object.unlit&&object.giSurface!==false&&!object.waterDroplet;
    const color=finiteVec3(object.color,[0.8,0.8,0.8]).map(value=>clamp(value,0,1));
    const metallic=clamp(Number.isFinite(Number(object.metalness))?Number(object.metalness):0,0,1);
    const albedo=color.map(value=>value*(1-metallic));
    const emissiveColor=finiteVec3(object.emissiveColor,[0,0,0]).map(value=>Math.max(0,value));
    const emissiveIntensity=Number.isFinite(Number(object.emissiveIntensity))?Math.max(0,Number(object.emissiveIntensity)):0;
    const emissive=emissiveColor.map(value=>value*emissiveIntensity);
    let group=null;
    if(sampleSurface){
      group={object,objectIndex,triangles:[],area:0,albedo,emissive};
      surfaceGroups.set(objectIndex,group);
    }
    for(let vertexIndex=0;vertexIndex+2<localCount;vertexIndex+=3){
      const vertices=[];
      for(let vertex=0;vertex<3;vertex++){
        const offset=(vertexIndex+vertex)*STRIDE;
        const local=[data[offset],data[offset+1],data[offset+2]];
        const localNormal=[data[offset+3],data[offset+4],data[offset+5]];
        if(!local.every(Number.isFinite)||!localNormal.every(Number.isFinite)){
          vertices.length=0;break;
        }
        vertices.push({
          p:Array.from(transformPoint(world,local)),
          n:transformNormal(normalMatrix,localNormal)
        });
      }
      if(vertices.length!==3)continue;
      const faceVector=cross(
        vertices[1].p.map((value,index)=>value-vertices[0].p[index]),
        vertices[2].p.map((value,index)=>value-vertices[0].p[index])
      );
      const faceMagnitude=length(faceVector);
      const faceNormal=faceMagnitude>EPSILON?faceVector.map(value=>value/faceMagnitude):[0,0,0];
      const area=0.5*faceMagnitude;
      if(!Number.isFinite(area)||area<=1e-9)continue;
      for(const vertex of vertices){
        if(length(vertex.n)<=EPSILON)vertex.n=faceNormal.slice();
        else if(dot(vertex.n,faceNormal)<0)vertex.n=vertex.n.map(value=>-value);
      }
      sourceTriangleCount++;
      const a=vertices[0].p,b=vertices[1].p,c=vertices[2].p;
      occluderTriangles.push({
        a,b,c,
        centroid:a.map((value,index)=>(value+b[index]+c[index])/3),
        bounds:triangleBounds(a,b,c)
      });
      if(!group)continue;
      const fragments=clipTriangleToVolume(vertices,minimum,maximum);
      for(const fragment of fragments){
        const fa=fragment[0].p,fb=fragment[1].p,fc=fragment[2].p;
        const fragmentArea=0.5*length(cross(
          fb.map((value,index)=>value-fa[index]),
          fc.map((value,index)=>value-fa[index])
        ));
        if(fragmentArea<=1e-9)continue;
        group.triangles.push({vertices:fragment,area:fragmentArea});
        group.area+=fragmentArea;
        totalSurfaceArea+=fragmentArea;
        clippedTriangleCount++;
      }
    }
    if(group&&!group.triangles.length)surfaceGroups.delete(objectIndex);
  }
  const occluded=buildOcclusionQuery(occluderTriangles);
  const groups=[...surfaceGroups.values()].filter(group=>group.area>1e-9);
  if(!groups.length){
    return {
      samples:[],
      visibilityTest:()=>1,
      origin:volumeOrigin,
      cellSize:1,
      triangleCount:sourceTriangleCount,
      clippedTriangleCount,
      sampleCount:0,
      totalSurfaceArea:0
    };
  }
  if(groups.length>maxSamples)throw new RangeError("Scene GI has more opaque mesh objects than its surface-sample budget.");
  const minimumPerGroup=Math.min(8,Math.max(1,Math.floor(maxSamples/groups.length)));
  const quotas=groups.map(group=>minimumPerGroup);
  let remaining=maxSamples-quotas.reduce((sum,value)=>sum+value,0);
  const areaSum=groups.reduce((sum,group)=>sum+group.area,0);
  const fractions=[];
  for(let index=0;index<groups.length;index++){
    const exact=remaining*groups[index].area/areaSum;
    const whole=Math.floor(exact);
    quotas[index]+=whole;
    fractions.push({index,fraction:exact-whole});
  }
  let assigned=quotas.reduce((sum,value)=>sum+value,0);
  fractions.sort((a,b)=>b.fraction-a.fraction);
  for(let index=0;assigned<maxSamples;index++,assigned++)quotas[fractions[index%fractions.length].index]++;
  const directional=finiteVec3(scene.lightDirection,[-0.45,-0.82,-0.34]);
  const directionalLength=length(directional);
  const directionalToLight=directionalLength>EPSILON?directional.map(value=>-value/directionalLength):[0,1,0];
  const environmentTop=finiteVec3(scene.environmentTop,[0.24,0.39,0.52]).map(value=>Math.max(0,value));
  const environmentBottom=finiteVec3(scene.environmentBottom,[0.16,0.20,0.19]).map(value=>Math.max(0,value));
  const pointLights=Array.isArray(scene.lights)?scene.lights:[];
  const areaLights=Array.isArray(scene.areaLights)?scene.areaLights:[];
  const lightVisible=(position,normal,direction,distance)=>{
    const start=position.map((value,index)=>value+normal[index]*RAY_EPSILON);
    return occluded(start,direction,Math.max(RAY_EPSILON,distance))?0:1;
  };
  const directIrradiance=(position,normal)=>{
    const environmentT=clamp(normal[1]*0.5+0.5,0,1);
    const result=environmentBottom.map((value,index)=>
      (value+(environmentTop[index]-value)*environmentT)*0.34*PI
    );
    const directionalNoL=Math.max(0,dot(normal,directionalToLight));
    if(directionalNoL>0&&lightVisible(position,normal,directionalToLight,10000)>0){
      for(let channel=0;channel<3;channel++)result[channel]+=3.2*directionalNoL;
    }
    for(const light of pointLights){
      if(!light||(light.type!=="point"&&light.type!=="spot"))continue;
      const lightPosition=finiteVec3(light.position,null);
      const lightColor=finiteVec3(light.color,[1,1,1]);
      const radius=Number(light.radius),intensity=Number(light.intensity);
      if(!lightPosition||!Number.isFinite(radius)||radius<=0||!Number.isFinite(intensity)||intensity<=0)continue;
      const delta=lightPosition.map((value,index)=>value-position[index]);
      const distance=length(delta);
      if(distance<=RAY_EPSILON||distance>=radius)continue;
      const direction=delta.map(value=>value/distance);
      const noL=Math.max(0,dot(normal,direction));
      if(noL<=0||lightVisible(position,normal,direction,distance)<=0)continue;
      const ratio=distance/radius;
      const rangeWindow=Math.pow(clamp(1-Math.pow(ratio,4),0,1),2);
      const attenuation=rangeWindow/Math.max(distance*distance,0.01);
      let spot=1;
      if(light.type==="spot"){
        const rawDirection=finiteVec3(light.direction,null);
        if(!rawDirection)continue;
        const lightDirection=normalize(rawDirection);
        const cosine=dot(direction.map(value=>-value),lightDirection);
        const inner=clamp(Number.isFinite(Number(light.innerConeCos))?Number(light.innerConeCos):0.92,-1,1);
        const outer=clamp(Number.isFinite(Number(light.outerConeCos))?Number(light.outerConeCos):0.82,-1,0.9999);
        spot=smoothstep(Math.min(inner,outer),Math.max(inner,outer),cosine);
      }
      for(let channel=0;channel<3;channel++){
        result[channel]+=Math.max(0,lightColor[channel])*intensity*attenuation*spot*noL;
      }
    }
    // Four-point Gauss quadrature over each rectangular emitter. The direct
    // raster path remains the analytic LTC solution; this quadrature is used
    // only to seed world-space diffuse transport.
    const gauss=0.5773502691896258;
    for(const light of areaLights){
      if(!light)continue;
      const center=finiteVec3(light.position,null);
      const axisX=finiteVec3(light.halfAxisX,null);
      const axisY=finiteVec3(light.halfAxisY,null);
      const radiance=finiteVec3(light.color,[1,1,1]);
      const intensity=Number(light.intensity??1);
      if(!center||!axisX||!axisY||!Number.isFinite(intensity)||intensity<=0)continue;
      const area=4*length(axisX)*length(axisY);
      const emitterNormal=normalize(cross(axisX,axisY));
      if(area<=1e-8||length(emitterNormal)<=EPSILON)continue;
      for(const sx of [-gauss,gauss])for(const sy of [-gauss,gauss]){
        const lightPoint=center.map((value,index)=>value+axisX[index]*sx+axisY[index]*sy);
        const delta=lightPoint.map((value,index)=>value-position[index]);
        const distance=length(delta);
        if(distance<=RAY_EPSILON)continue;
        const direction=delta.map(value=>value/distance);
        const receiverNoL=Math.max(0,dot(normal,direction));
        const emitterCosine=dot(emitterNormal,direction.map(value=>-value));
        const emitterNoL=light.twoSided?Math.abs(emitterCosine):Math.max(0,emitterCosine);
        if(receiverNoL<=0||emitterNoL<=0||lightVisible(position,normal,direction,distance)<=0)continue;
        const weight=area*0.25*emitterNoL/Math.max(distance*distance,0.01);
        for(let channel=0;channel<3;channel++){
          result[channel]+=Math.max(0,radiance[channel])*intensity*weight*receiverNoL;
        }
      }
    }
    return result.map(value=>Math.max(0,Math.min(65504,value)));
  };
  const samples=[];
  for(let index=0;index<groups.length;index++){
    samples.push(...sampleTriangleGroup(groups[index],quotas[index],directIrradiance));
  }
  const visibilityTest=(receiverPosition,emitterPosition,receiver,emitter)=>{
    const from=finiteVec3(receiverPosition,null),to=finiteVec3(emitterPosition,null);
    if(!from||!to)return 0;
    const receiverNormal=finiteVec3(receiver?.normal,[0,0,0]);
    const emitterNormal=finiteVec3(emitter?.normal,[0,0,0]);
    const start=from.map((value,index)=>value+receiverNormal[index]*RAY_EPSILON);
    const end=to.map((value,index)=>value+emitterNormal[index]*RAY_EPSILON);
    const delta=end.map((value,index)=>value-start[index]);
    const distance=length(delta);
    if(distance<=RAY_EPSILON*2)return 1;
    const direction=delta.map(value=>value/distance);
    return occluded(start,direction,distance)?0:1;
  };
  return {
    samples,
    visibilityTest,
    origin:volumeOrigin,
    cellSize:1,
    triangleCount:sourceTriangleCount,
    clippedTriangleCount,
    sampleCount:samples.length,
    totalSurfaceArea
  };
}
