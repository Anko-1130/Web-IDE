/**
 * Deterministic surface-water droplet transport.
 *
 * Droplets are world-space particles constrained to a supplied surface normal.
 * A host may resolve a moving surface by surfaceId each frame. Detached drops
 * follow gravity and can deposit their momentum into the shallow-water solver.
 */
const finite=Number.isFinite;
const clamp=(value,min,max)=>Math.max(min,Math.min(max,value));
const vec3=(value,label)=>{
  if(!value||value.length<3) throw new TypeError(label+" must contain three components.");
  const result=[Number(value[0]),Number(value[1]),Number(value[2])];
  if(!result.every(finite)) throw new TypeError(label+" must contain finite values.");
  return result;
};
const normalize=value=>{
  const length=Math.hypot(...value);
  if(length<1e-8) throw new RangeError("Droplet surface normal must be non-zero.");
  return value.map(component=>component/length);
};
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];

export class WaterDropletSystem {
  constructor({capacity=128,gravity=9.81,drag=2.4,evaporationRate=0.0007,detachSpeed=2.2,mergeDistance=0.025}={}) {
    if(!Number.isInteger(capacity)||capacity<1||capacity>2048) throw new RangeError("Droplet capacity must be in [1, 2048].");
    for(const [name,value] of Object.entries({gravity,drag,evaporationRate,detachSpeed,mergeDistance})) {
      if(!finite(value)||value<0) throw new RangeError("Droplet "+name+" must be finite and non-negative.");
    }
    if(gravity===0||drag===0||detachSpeed===0||mergeDistance===0) throw new RangeError("Droplet gravity, drag, detachSpeed and mergeDistance must be positive.");
    this.capacity=capacity;
    this.gravity=gravity;
    this.drag=drag;
    this.evaporationRate=evaporationRate;
    this.detachSpeed=detachSpeed;
    this.mergeDistance=mergeDistance;
    this.droplets=[];
    this.nextId=1;
    this.dripEvents=[];
    this.elapsed=0;
  }

  spawn({position,normal=[0,1,0],velocity=[0,0,0],surfaceVelocity=[0,0,0],surfaceId=null,radius=0.018,lifetime=18,adhesion=0.82}={}) {
    if(this.droplets.length>=this.capacity) throw new RangeError("Droplet capacity exhausted; no droplets were silently discarded.");
    const worldPosition=vec3(position,"droplet position");
    const worldNormal=normalize(vec3(normal,"droplet normal"));
    const initialVelocity=vec3(velocity,"droplet velocity");
    const motion=vec3(surfaceVelocity,"droplet surface velocity");
    if(!finite(radius)||radius<0.001||radius>0.12) throw new RangeError("Droplet radius must be in [0.001, 0.12].");
    if(!finite(lifetime)||lifetime<=0||lifetime>120) throw new RangeError("Droplet lifetime must be in (0, 120].");
    if(!finite(adhesion)||adhesion<0||adhesion>1) throw new RangeError("Droplet adhesion must be in [0, 1].");
    if(surfaceId!==null&&typeof surfaceId!=="string"&&typeof surfaceId!=="number") throw new TypeError("Droplet surfaceId must be a string, number or null.");
    const drop={
      id:this.nextId++,surfaceId,position:worldPosition,normal:worldNormal,velocity:initialVelocity,
      surfaceVelocity:motion,radius,lifetime,age:0,adhesion,attached:true,active:true
    };
    this.droplets.push(drop);
    return drop.id;
  }

  mergeNearby() {
    const thresholdSquared=this.mergeDistance*this.mergeDistance;
    for(let i=0;i<this.droplets.length;i++){
      const a=this.droplets[i];
      if(!a.active||!a.attached) continue;
      for(let j=i+1;j<this.droplets.length;j++){
        const b=this.droplets[j];
        if(!b.active||!b.attached||a.surfaceId!==b.surfaceId||dot(a.normal,b.normal)<0.9) continue;
        const distanceSquared=(a.position[0]-b.position[0])**2+
          (a.position[1]-b.position[1])**2+(a.position[2]-b.position[2])**2;
        if(distanceSquared>Math.max(thresholdSquared,(a.radius+b.radius)**2*0.36)) continue;
        const volumeA=a.radius**3,volumeB=b.radius**3,total=volumeA+volumeB;
        const mergedRadius=Math.cbrt(total);
        if(mergedRadius>0.12) continue;
        const inverse=1/total;
        for(let axis=0;axis<3;axis++){
          a.position[axis]=(a.position[axis]*volumeA+b.position[axis]*volumeB)*inverse;
          a.velocity[axis]=(a.velocity[axis]*volumeA+b.velocity[axis]*volumeB)*inverse;
          a.surfaceVelocity[axis]=(a.surfaceVelocity[axis]*volumeA+b.surfaceVelocity[axis]*volumeB)*inverse;
          a.normal[axis]=(a.normal[axis]*volumeA+b.normal[axis]*volumeB)*inverse;
        }
        a.normal=normalize(a.normal);
        a.radius=mergedRadius;
        a.age=Math.min(a.age,b.age);
        a.lifetime=Math.max(a.lifetime,b.lifetime);
        b.active=false;
      }
    }
    this.droplets=this.droplets.filter(drop=>drop.active);
  }

  update(deltaSeconds,{resolveSurface=null,surfaceHeightAt=null}={}) {
    if(!finite(deltaSeconds)||deltaSeconds<0) throw new RangeError("Droplet deltaSeconds must be finite and non-negative.");
    if(resolveSurface!==null&&typeof resolveSurface!=="function") throw new TypeError("resolveSurface must be a function or null.");
    if(surfaceHeightAt!==null&&typeof surfaceHeightAt!=="function") throw new TypeError("surfaceHeightAt must be a function or null.");
    const dt=deltaSeconds;
    this.elapsed+=dt;
    this.dripEvents.length=0;
    const gravity=[0,-this.gravity,0];
    const airDamping=Math.exp(-this.drag*0.12*dt);
    for(const drop of this.droplets){
      if(!drop.active) continue;
      const previous=drop.position.slice();
      if(drop.attached){
        if(resolveSurface&&drop.surfaceId!==null){
          const resolved=resolveSurface(drop.surfaceId,drop);
          if(resolved===null){
            drop.attached=false;
          }else{
            if(!resolved||typeof resolved!=="object") throw new TypeError("Droplet surface resolver must return a surface object or null.");
            drop.position=vec3(resolved.position,"resolved droplet position");
            drop.normal=normalize(vec3(resolved.normal,"resolved droplet normal"));
            if(resolved.velocity!==undefined) drop.surfaceVelocity=vec3(resolved.velocity,"resolved surface velocity");
          }
        }
      }
      if(drop.attached){
        const normalAcceleration=dot(gravity,drop.normal);
        const tangentGravity=gravity.map((value,axis)=>(value-normalAcceleration*drop.normal[axis])*(1-drop.adhesion));
        for(let axis=0;axis<3;axis++){
          drop.velocity[axis]=(drop.velocity[axis]+tangentGravity[axis]*dt)*Math.exp(-this.drag*dt);
          drop.position[axis]+=(drop.velocity[axis]+drop.surfaceVelocity[axis])*dt;
        }
        if(Math.hypot(...drop.velocity)>this.detachSpeed) drop.attached=false;
      }else{
        for(let axis=0;axis<3;axis++){
          drop.velocity[axis]+=gravity[axis]*dt;
          drop.velocity[axis]*=airDamping;
          drop.position[axis]+=drop.velocity[axis]*dt;
        }
        if(surfaceHeightAt){
          const surface=surfaceHeightAt(drop.position[0],drop.position[2]);
          if(surface!==null&&!finite(surface)) throw new TypeError("Droplet surfaceHeightAt must return a finite height or null.");
          if(surface!==null&&previous[1]>surface&&drop.position[1]<=surface){
            const t=clamp((previous[1]-surface)/Math.max(previous[1]-drop.position[1],1e-8),0,1);
            this.dripEvents.push({
              id:drop.id,x:previous[0]+(drop.position[0]-previous[0])*t,
              z:previous[2]+(drop.position[2]-previous[2])*t,
              impulse:-clamp(drop.radius*drop.radius*drop.radius*1800,0.08,1.2),
              radius:clamp(drop.radius*5,0.12,0.65)
            });
            drop.active=false;
          }
        }
      }
      drop.age+=dt;
      drop.radius=Math.max(0,drop.radius-this.evaporationRate*dt);
      if(drop.age>=drop.lifetime||drop.radius<0.001) drop.active=false;
    }
    this.droplets=this.droplets.filter(drop=>drop.active);
    this.mergeNearby();
    return this.droplets.length;
  }

  getActiveDroplets() {
    return this.droplets;
  }

  consumeDripEvents() {
    const events=this.dripEvents.slice();
    this.dripEvents.length=0;
    return events;
  }

  clear() {
    this.droplets.length=0;
    this.dripEvents.length=0;
    this.elapsed=0;
  }
}
