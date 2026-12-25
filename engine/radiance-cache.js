/**
 * Deterministic world-space radiance cache reference.
 *
 * Surface samples are accumulated into fixed world-space cells. Multi-bounce
 * transport uses Jacobi iterations so every bounce reads the previous bounce
 * buffer; this prevents traversal-order dependent energy feedback.
 */
const PI=Math.PI;
const finite=Number.isFinite;
const clamp=(value,min,max)=>Math.max(min,Math.min(max,value));
const vec3=(value,label)=>{
  if(!value||value.length<3) throw new TypeError(label+" must contain three components.");
  const result=[Number(value[0]),Number(value[1]),Number(value[2])];
  if(!result.every(finite)) throw new TypeError(label+" must contain finite values.");
  return result;
};
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const normalize=value=>{
  const magnitude=Math.hypot(value[0],value[1],value[2]);
  return magnitude>1e-8?value.map(component=>component/magnitude):[0,1,0];
};
const keyOf=(x,y,z)=>x+","+y+","+z;
const cellOf=(position,cellSize)=>position.map(value=>Math.floor(value/cellSize));

export class WorldRadianceCache {
  constructor({cellSize=1,maxCells=32768,neighborRadius=2,maxBounces=4,temporalWeight=0.65}={}) {
    if(!finite(cellSize)||cellSize<=0) throw new RangeError("Radiance cache cellSize must be finite and positive.");
    if(!Number.isInteger(maxCells)||maxCells<1||maxCells>131072) throw new RangeError("Radiance cache maxCells must be in [1, 131072].");
    if(!Number.isInteger(neighborRadius)||neighborRadius<1||neighborRadius>4) throw new RangeError("Radiance cache neighborRadius must be in [1, 4].");
    if(!Number.isInteger(maxBounces)||maxBounces<1||maxBounces>8) throw new RangeError("Radiance cache maxBounces must be in [1, 8].");
    if(!finite(temporalWeight)||temporalWeight<0||temporalWeight>=1) throw new RangeError("Radiance cache temporalWeight must be in [0, 1).");
    this.cellSize=cellSize;
    this.maxCells=maxCells;
    this.neighborRadius=neighborRadius;
    this.maxBounces=maxBounces;
    this.temporalWeight=temporalWeight;
    this.cells=new Map();
    this.version=0;
    this.lastBounceCount=0;
  }

  accumulateSurfaceSamples(samples) {
    if(!Array.isArray(samples)) throw new TypeError("Radiance cache samples must be an array.");
    const aggregates=new Map();
    for(let index=0;index<samples.length;index++){
      const sample=samples[index];
      if(!sample||typeof sample!=="object") throw new TypeError("Radiance cache sample "+index+" must be an object.");
      const position=vec3(sample.position,"sample.position");
      const rawNormal=vec3(sample.normal,"sample.normal");
      if(Math.hypot(...rawNormal)<1e-8) throw new RangeError("Radiance cache sample normal must be non-zero.");
      const normal=normalize(rawNormal);
      const albedo=vec3(sample.albedo??[0.8,0.8,0.8],"sample.albedo");
      const emissive=vec3(sample.emissive??[0,0,0],"sample.emissive");
      const directIrradiance=vec3(sample.directIrradiance??[0,0,0],"sample.directIrradiance");
      const visibility=sample.visibility??1;
      const weight=sample.weight??1;
      if(!finite(visibility)||visibility<0||visibility>1) throw new RangeError("Radiance cache sample visibility must be in [0, 1].");
      if(!finite(weight)||weight<=0) throw new RangeError("Radiance cache sample weight must be finite and positive.");
      if(albedo.some(value=>value<0||value>1)||emissive.some(value=>value<0)||directIrradiance.some(value=>value<0)){
        throw new RangeError("Radiance cache albedo must be in [0,1]; emissive and irradiance must be non-negative.");
      }
      const coordinate=cellOf(position,this.cellSize);
      const key=keyOf(...coordinate);
      let target=aggregates.get(key);
      if(!target){
        target={key,coordinate,position:[0,0,0],normal:[0,0,0],albedo:[0,0,0],emissive:[0,0,0],directIrradiance:[0,0,0],weight:0,visibility:0};
        aggregates.set(key,target);
      }
      for(let axis=0;axis<3;axis++){
        target.position[axis]+=position[axis]*weight;
        target.normal[axis]+=normal[axis]*weight;
        target.albedo[axis]+=albedo[axis]*weight;
        target.emissive[axis]+=emissive[axis]*weight;
        target.directIrradiance[axis]+=directIrradiance[axis]*weight;
      }
      target.visibility+=visibility*weight;
      target.weight+=weight;
    }
    if(aggregates.size>this.maxCells) throw new RangeError("Radiance cache update exceeds maxCells; samples were not silently dropped.");
    const next=new Map();
    for(const key of [...aggregates.keys()].sort()){
      const aggregate=aggregates.get(key),inverse=1/aggregate.weight;
      const old=this.cells.get(key);
      const position=aggregate.position.map(value=>value*inverse);
      const normal=normalize(aggregate.normal);
      const albedo=aggregate.albedo.map(value=>clamp(value*inverse,0,1));
      const emissive=aggregate.emissive.map(value=>value*inverse);
      const directIrradiance=aggregate.directIrradiance.map(value=>value*inverse);
      next.set(key,{
        key,coordinate:aggregate.coordinate,position,normal,albedo,emissive,directIrradiance,
        visibility:aggregate.visibility*inverse,confidence:clamp(aggregate.weight,0,1),
        outgoing:old?.outgoing?.slice()??[0,0,0],indirectIrradiance:old?.indirectIrradiance?.slice()??[0,0,0]
      });
    }
    this.cells=next;
    return this.cells.size;
  }

  neighborCells(cell) {
    const result=[];
    const [cx,cy,cz]=cell.coordinate;
    const radius=this.neighborRadius;
    for(let z=-radius;z<=radius;z++){
      for(let y=-radius;y<=radius;y++){
        for(let x=-radius;x<=radius;x++){
          if(x===0&&y===0&&z===0) continue;
          const neighbor=this.cells.get(keyOf(cx+x,cy+y,cz+z));
          if(neighbor) result.push(neighbor);
        }
      }
    }
    return result;
  }

  update({bounceCount=this.maxBounces,visibilityTest=null,temporalWeight=this.temporalWeight}={}) {
    if(!Number.isInteger(bounceCount)||bounceCount<1||bounceCount>this.maxBounces) throw new RangeError("Radiance cache bounceCount is outside the configured maximum.");
    if(!finite(temporalWeight)||temporalWeight<0||temporalWeight>=1) throw new RangeError("Radiance cache temporalWeight must be in [0, 1).");
    if(visibilityTest!==null&&typeof visibilityTest!=="function") throw new TypeError("visibilityTest must be a function.");
    const ordered=[...this.cells.values()].sort((a,b)=>a.key.localeCompare(b.key));
    const area=this.cellSize*this.cellSize;
    let previous=new Map();
    const cumulativeIndirect=new Map();
    for(const cell of ordered){
      cumulativeIndirect.set(cell.key,[0,0,0]);
      const direct=cell.directIrradiance.map(value=>value*cell.visibility/PI);
      const outgoing=cell.emissive.map((value,index)=>value+cell.albedo[index]*direct[index]);
      previous.set(cell.key,outgoing);
    }
    // Visibility and geometric form factors are independent of bounce order.
    // Build them once so a costly scene ray query is not repeated at every bounce.
    const transport=new Map();
    for(const receiver of ordered){
      const links=[];
      let totalTransfer=0;
      for(const emitter of this.neighborCells(receiver)){
        const delta=emitter.position.map((value,index)=>value-receiver.position[index]);
        const distanceSquared=dot(delta,delta);
        if(distanceSquared<1e-8) continue;
        const inverseDistance=1/Math.sqrt(distanceSquared);
        const direction=delta.map(value=>value*inverseDistance);
        const receiverCosine=Math.max(0,dot(receiver.normal,direction));
        const emitterCosine=Math.max(0,dot(emitter.normal,direction.map(value=>-value)));
        if(receiverCosine<=0||emitterCosine<=0) continue;
        let visibility=1;
        if(visibilityTest){
          visibility=visibilityTest(receiver.position,emitter.position,receiver,emitter);
          if(!finite(visibility)||visibility<0||visibility>1) throw new RangeError("Radiance cache visibilityTest must return a value in [0, 1].");
        }
        const transfer=visibility*receiverCosine*emitterCosine*area/(PI*distanceSquared);
        if(transfer<=0) continue;
        links.push({key:emitter.key,transfer});
        totalTransfer+=transfer;
      }
      const conservativeScale=totalTransfer>1?1/totalTransfer:1;
      transport.set(receiver.key,links.map(link=>({key:link.key,transfer:link.transfer*conservativeScale})));
    }
    for(let bounce=0;bounce<bounceCount;bounce++){
      const next=new Map();
      for(const receiver of ordered){
        const irradiance=[0,0,0];
        for(const link of transport.get(receiver.key)||[]){
          const outgoing=previous.get(link.key);
          if(!outgoing) continue;
          for(let channel=0;channel<3;channel++) irradiance[channel]+=outgoing[channel]*link.transfer;
        }
        const indirect=irradiance;
        const accumulated=cumulativeIndirect.get(receiver.key);
        for(let channel=0;channel<3;channel++) accumulated[channel]+=indirect[channel];
        const nextOutgoing=receiver.emissive.map((value,channel)=>
          value+receiver.albedo[channel]*(receiver.directIrradiance[channel]*receiver.visibility/PI+indirect[channel])
        );
        next.set(receiver.key,nextOutgoing);
      }
      previous=next;
    }
    for(const cell of ordered){
      const current=previous.get(cell.key)||[0,0,0];
      const old=this.cells.get(cell.key)?.outgoing||[0,0,0];
      cell.outgoing=current.map((value,channel)=>value*(1-temporalWeight)+old[channel]*temporalWeight);
      const currentIndirect=cumulativeIndirect.get(cell.key)||[0,0,0];
      const oldIndirect=this.cells.get(cell.key)?.indirectIrradiance||[0,0,0];
      cell.indirectIrradiance=currentIndirect.map((value,channel)=>
        value*(1-temporalWeight)+oldIndirect[channel]*temporalWeight
      );
    }
    this.lastBounceCount=bounceCount;
    this.version++;
    return this.cells.size;
  }

  sampleRadiance(position) {
    const world=vec3(position,"radiance query position");
    const coordinate=cellOf(world,this.cellSize);
    const cell=this.cells.get(keyOf(...coordinate));
    return cell?cell.outgoing.slice():[0,0,0];
  }

  sampleIrradiance(position,normal,visibilityTest) {
    if(typeof visibilityTest!=="function") throw new TypeError("sampleIrradiance requires a visibilityTest callback.");
    const world=vec3(position,"irradiance query position");
    const surfaceNormal=normalize(vec3(normal,"irradiance query normal"));
    const coordinate=cellOf(world,this.cellSize);
    let result=[0,0,0];
    const receiver={position:world,normal:surfaceNormal};
    for(let z=-this.neighborRadius;z<=this.neighborRadius;z++){
      for(let y=-this.neighborRadius;y<=this.neighborRadius;y++){
        for(let x=-this.neighborRadius;x<=this.neighborRadius;x++){
          const emitter=this.cells.get(keyOf(coordinate[0]+x,coordinate[1]+y,coordinate[2]+z));
          if(!emitter) continue;
          const delta=emitter.position.map((value,index)=>value-world[index]);
          const distanceSquared=dot(delta,delta);
          if(distanceSquared<1e-8) continue;
          const direction=delta.map(value=>value/Math.sqrt(distanceSquared));
          const receiverCosine=Math.max(0,dot(surfaceNormal,direction));
          const emitterCosine=Math.max(0,dot(emitter.normal,direction.map(value=>-value)));
          const visibility=visibilityTest(world,emitter.position,receiver,emitter);
          if(!finite(visibility)||visibility<0||visibility>1) throw new RangeError("sampleIrradiance visibilityTest must return a value in [0, 1].");
          const transfer=visibility*receiverCosine*emitterCosine*this.cellSize*this.cellSize/(PI*distanceSquared);
          for(let channel=0;channel<3;channel++) result[channel]+=emitter.outgoing[channel]*transfer;
        }
      }
    }
    return result;
  }

  exportVolume({origin=[0,0,0],width=32,height=32,depth=32}={}) {
    const start=vec3(origin,"radiance volume origin");
    for(const [name,value] of Object.entries({width,height,depth})){
      if(!Number.isInteger(value)||value<1||value>128) throw new RangeError("Radiance volume "+name+" must be an integer in [1, 128].");
    }
    const voxels=width*height*depth;
    if(voxels>128*128*128) throw new RangeError("Radiance volume exceeds the fixed voxel budget.");
    const data=new Float32Array(voxels*4);
    for(let z=0;z<depth;z++) for(let y=0;y<height;y++) for(let x=0;x<width;x++){
      const key=keyOf(Math.floor(start[0]/this.cellSize)+x,Math.floor(start[1]/this.cellSize)+y,Math.floor(start[2]/this.cellSize)+z);
      const cell=this.cells.get(key);
      if(!cell) continue;
      const offset=((z*height+y)*width+x)*4;
      data[offset]=cell.outgoing[0];
      data[offset+1]=cell.outgoing[1];
      data[offset+2]=cell.outgoing[2];
      data[offset+3]=cell.confidence;
    }
    return data;
  }


  exportIrradianceVolume({origin=[-16,-16,-16],width=32,height=32,depth=32}={}) {
    const start=vec3(origin,"radiance irradiance volume origin");
    for(const [name,value] of Object.entries({width,height,depth})){
      if(!Number.isInteger(value)||value<1||value>128) throw new RangeError("Radiance irradiance volume "+name+" must be an integer in [1, 128].");
    }
    const voxels=width*height*depth;
    if(voxels>128*128*128) throw new RangeError("Radiance irradiance volume exceeds the fixed voxel budget.");
    const data=new Float32Array(voxels*4);
    const base=cellOf(start,this.cellSize);
    for(const cell of this.cells.values()){
      const [x,y,z]=cell.coordinate;
      if(x<base[0]||y<base[1]||z<base[2]||
         x>=base[0]+width||y>=base[1]+height||z>=base[2]+depth){
        throw new RangeError("Radiance cache contains cells outside the exported volume; enlarge or reposition the volume instead of dropping energy.");
      }
    }
    for(let z=0;z<depth;z++) for(let y=0;y<height;y++) for(let x=0;x<width;x++){
      const key=keyOf(base[0]+x,base[1]+y,base[2]+z);
      const cell=this.cells.get(key);
      if(!cell) continue;
      const offset=((z*height+y)*width+x)*4;
      data[offset]=cell.indirectIrradiance[0];
      data[offset+1]=cell.indirectIrradiance[1];
      data[offset+2]=cell.indirectIrradiance[2];
      data[offset+3]=cell.confidence;
      if(data[offset]>65504||data[offset+1]>65504||data[offset+2]>65504){
        throw new RangeError("Radiance cache irradiance exceeds the RGBA16F transport range.");
      }
    }
    return data;
  }

  clear() {
    this.cells.clear();
    this.lastBounceCount=0;
    this.version++;
  }
}

export function createRadianceTransportKernel({cellSize=1,normal=[0,1,0],neighborNormal=[0,-1,0]}={}) {
  if(!finite(cellSize)||cellSize<=0) throw new RangeError("Transport kernel cellSize must be positive.");
  const n=normalize(vec3(normal,"kernel normal"));
  const other=normalize(vec3(neighborNormal,"neighbor normal"));
  return {cellArea:cellSize*cellSize,receiverNormal:n,emitterNormal:other};
}
