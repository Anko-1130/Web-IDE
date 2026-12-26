function bodyFor(entity) {
  return componentsFor(entity).find(item => item.component instanceof Rigidbody)?.component || null;
}
function integratePhysics(deltaTime) {
  for (const entity of entities) {
    const body = bodyFor(entity);
    if (!body || body.isKinematic || !body.enabled) continue;
    const mass = Number(body.mass);
    if (!Number.isFinite(mass) || mass <= 0) throw new RangeError("Rigidbody.mass must be greater than zero.");
    const acceleration = body._force.clone().multiplyScalar(1 / mass);
    if (body.useGravity) acceleration.add(Physics.gravity);
    body.velocity.add(acceleration.multiplyScalar(deltaTime));
    body.velocity.multiplyScalar(Math.exp(-Math.max(0, Math.min(100, Number(body.drag) || 0)) * deltaTime));
    body.angularVelocity.add(inverseInertia(body,entity,body._torque).multiplyScalar(deltaTime));
    body.angularVelocity.multiplyScalar(Math.exp(-Math.max(0,Math.min(100,Number(body.angularDrag)||0))*deltaTime));
    entity.transform.position.add(body.velocity.clone().multiplyScalar(deltaTime));
    entity.transform.rotation.add(body.angularVelocity.clone().multiplyScalar(deltaTime));
  }
}
function clearBodyForces() {
  for (const item of components) if (item.component instanceof Rigidbody) { item.component._force.set(0, 0, 0); item.component._torque.set(0,0,0); }
}
function colliderBounds(entity, collider) {
  const scale=entity.transform.scale,offset=collider.offset||new Vector3();
  const center=entity.transform.position.clone().add(new Vector3(offset.x*scale.x,offset.y*scale.y,offset.z*scale.z));
  if(collider instanceof SphereCollider){
    const radius=Math.max(0,Number(collider.radius)||0)*Math.max(Math.abs(scale.x),Math.abs(scale.y),Math.abs(scale.z));
    const half=new Vector3(radius,radius,radius);
    return {type:"sphere",radius,center,half,min:center.clone().subtract(half),max:center.clone().add(half)};
  }
  const size=collider.size||new Vector3(1,1,1);
  const local=new Vector3(Math.abs(size.x*scale.x)*0.5,Math.abs(size.y*scale.y)*0.5,Math.abs(size.z*scale.z)*0.5);
  const r=entity.transform.rotation||new Vector3();
  const sx=Math.sin(r.x),cx=Math.cos(r.x),sy=Math.sin(r.y),cy=Math.cos(r.y),sz=Math.sin(r.z),cz=Math.cos(r.z);
  const rows=[
    [cy*cz,-cy*sz*cx+sy*sx,cy*sz*sx+sy*cx],
    [sz,cz*cx,-cz*sx],
    [-sy*cz,sy*sz*cx+cy*sx,sy*sz*sx-cy*cx]
  ];
  const half=new Vector3(
    Math.abs(rows[0][0])*local.x+Math.abs(rows[0][1])*local.y+Math.abs(rows[0][2])*local.z,
    Math.abs(rows[1][0])*local.x+Math.abs(rows[1][1])*local.y+Math.abs(rows[1][2])*local.z,
    Math.abs(rows[2][0])*local.x+Math.abs(rows[2][1])*local.y+Math.abs(rows[2][2])*local.z
  );
  return {type:"box",center,half,min:center.clone().subtract(half),max:center.clone().add(half)};
}
function overlapAABB(a,b){
  return a.min.x<=b.max.x&&a.max.x>=b.min.x&&a.min.y<=b.max.y&&a.max.y>=b.min.y&&a.min.z<=b.max.z&&a.max.z>=b.min.z;
}
function contactPoint(a,b){
  return new Vector3(
    (Math.max(a.min.x,b.min.x)+Math.min(a.max.x,b.max.x))*0.5,
    (Math.max(a.min.y,b.min.y)+Math.min(a.max.y,b.max.y))*0.5,
    (Math.max(a.min.z,b.min.z)+Math.min(a.max.z,b.max.z))*0.5
  );
}
function intersectBounds(a,b){
  if(!overlapAABB(a,b))return null;
  if(a.type==="sphere"&&b.type==="sphere"){
    const delta=b.center.clone().subtract(a.center),distance=delta.length(),sum=a.radius+b.radius;
    if(distance>=sum)return null;
    const normal=distance>1e-8?delta.multiplyScalar(1/distance):new Vector3(1,0,0);
    return {normal,penetration:sum-distance,point:a.center.clone().add(normal.clone().multiplyScalar(a.radius-(sum-distance)*0.5))};
  }
  if(a.type==="sphere"&&b.type==="box"){
    const closest=new Vector3(
      Math.max(b.min.x,Math.min(a.center.x,b.max.x)),
      Math.max(b.min.y,Math.min(a.center.y,b.max.y)),
      Math.max(b.min.z,Math.min(a.center.z,b.max.z))
    );
    const delta=closest.clone().subtract(a.center),distance=delta.length();
    if(distance>a.radius)return null;
    if(distance>1e-8)return {normal:delta.multiplyScalar(1/distance),penetration:a.radius-distance,point:closest};
    const gaps=["x","y","z"].map(axis=>({axis,distance:Math.min(a.center[axis]-b.min[axis],b.max[axis]-a.center[axis])})).sort((x,y)=>x.distance-y.distance);
    const axis=gaps[0].axis,normal=new Vector3();
    normal[axis]=a.center[axis]<(b.min[axis]+b.max[axis])*0.5?1:-1;
    return {normal,penetration:a.radius+gaps[0].distance,point:closest};
  }
  if(a.type==="box"&&b.type==="sphere"){
    const result=intersectBounds(b,a);
    if(!result)return null;
    result.normal.multiplyScalar(-1);
    return result;
  }
  const overlap=new Vector3(
    Math.min(a.max.x,b.max.x)-Math.max(a.min.x,b.min.x),
    Math.min(a.max.y,b.max.y)-Math.max(a.min.y,b.min.y),
    Math.min(a.max.z,b.max.z)-Math.max(a.min.z,b.min.z)
  );
  let axis="x";
  if(overlap.y<overlap.x)axis="y";
  if(overlap.z<overlap[axis])axis="z";
  const normal=new Vector3();
  normal[axis]=a.center[axis]<=b.center[axis]?1:-1;
  return {normal,penetration:overlap[axis],point:contactPoint(a,b)};
}
function sweptAABB(startA,endA,startB,endB){
  const relative=startA.center.clone().subtract(startB.center);
  const delta=endA.center.clone().subtract(startA.center).subtract(endB.center.clone().subtract(startB.center));
  const extent=new Vector3(startA.half.x+startB.half.x,startA.half.y+startB.half.y,startA.half.z+startB.half.z);
  let enter=0,exit=1,axis=null,sign=0;
  for(const key of ["x","y","z"]){
    const p=relative[key],v=delta[key],limit=extent[key];
    if(Math.abs(v)<1e-10){if(p < -limit||p > limit)return null;continue;}
    let t1=(-limit-p)/v,t2=(limit-p)/v;
    if(t1>t2){const temp=t1;t1=t2;t2=temp;}
    if(t1>enter){enter=t1;axis=key;sign=v>0?1:-1;}
    exit=Math.min(exit,t2);
    if(enter>exit)return null;
  }
  if(axis===null||enter<0||enter>1)return null;
  const normal=new Vector3();normal[axis]=sign;
  return {time:enter,normal};
}
function rotationRows(entity){
  const r=entity.transform.rotation||new Vector3(),sx=Math.sin(r.x),cx=Math.cos(r.x),sy=Math.sin(r.y),cy=Math.cos(r.y),sz=Math.sin(r.z),cz=Math.cos(r.z);
  return [[cy*cz,-cy*sz*cx+sy*sx,cy*sz*sx+sy*cx],[sz,cz*cx,-cz*sx],[-sy*cz,sy*sz*cx+cy*sx,sy*sz*sx-cy*cx]];
}
function inverseInertia(body,entity,vector){
  if(!body||body.isKinematic||body.lockRotation)return new Vector3();
  const mass=Math.max(0.0001,Number(body.mass)||1),collider=componentsFor(entity).find(item=>item.component instanceof Collider)?.component,scale=entity.transform.scale;
  let ix,iy,iz;
  if(collider instanceof SphereCollider){const radius=Math.max(0.0001,(Number(collider.radius)||0.5)*Math.max(Math.abs(scale.x),Math.abs(scale.y),Math.abs(scale.z)));ix=iy=iz=0.4*mass*radius*radius;}
  else {const size=collider?.size||new Vector3(1,1,1),hx=Math.abs(size.x*scale.x)*0.5,hy=Math.abs(size.y*scale.y)*0.5,hz=Math.abs(size.z*scale.z)*0.5;ix=mass*(hy*hy+hz*hz)/3;iy=mass*(hx*hx+hz*hz)/3;iz=mass*(hx*hx+hy*hy)/3;}
  ix=Math.max(ix,1e-8);iy=Math.max(iy,1e-8);iz=Math.max(iz,1e-8);
  const rows=rotationRows(entity),local=new Vector3(rows[0][0]*vector.x+rows[1][0]*vector.y+rows[2][0]*vector.z,rows[0][1]*vector.x+rows[1][1]*vector.y+rows[2][1]*vector.z,rows[0][2]*vector.x+rows[1][2]*vector.y+rows[2][2]*vector.z);
  local.x/=ix;local.y/=iy;local.z/=iz;
  return new Vector3(rows[0][0]*local.x+rows[0][1]*local.y+rows[0][2]*local.z,rows[1][0]*local.x+rows[1][1]*local.y+rows[1][2]*local.z,rows[2][0]*local.x+rows[2][1]*local.y+rows[2][2]*local.z);
}
function applyImpulse(body,entity,impulse,lever,sign){
  if(!body||body.isKinematic)return;
  body.velocity.add(impulse.clone().multiplyScalar(sign/Math.max(0.0001,body.mass)));
  body.angularVelocity.add(inverseInertia(body,entity,lever.cross(impulse)).multiplyScalar(sign));
}
function effectiveMass(normal,bodyA,a,ra,bodyB,b,rb,invA,invB){
  let value=invA+invB;
  if(bodyA&&!bodyA.isKinematic){const angular=inverseInertia(bodyA,a,ra.cross(normal)).cross(ra);value+=normal.dot(angular);}
  if(bodyB&&!bodyB.isKinematic){const angular=inverseInertia(bodyB,b,rb.cross(normal)).cross(rb);value+=normal.dot(angular);}
  return Math.max(value,1e-8);
}
function resolveCollision(a,b,collision,iteration){
  const bodyA=bodyFor(a),bodyB=bodyFor(b),dynamicA=bodyA&&!bodyA.isKinematic&&bodyA.enabled,dynamicB=bodyB&&!bodyB.isKinematic&&bodyB.enabled,invA=dynamicA?1/bodyA.mass:0,invB=dynamicB?1/bodyB.mass:0,total=invA+invB;
  if(total<=0)return;
  if(iteration===0){const correction=Math.max(collision.penetration-0.001,0)*0.65/total;if(dynamicA)a.transform.position.subtract(collision.normal.clone().multiplyScalar(correction*invA));if(dynamicB)b.transform.position.add(collision.normal.clone().multiplyScalar(correction*invB));}
  const ra=collision.point.clone().subtract(a.transform.position),rb=collision.point.clone().subtract(b.transform.position),va=dynamicA?bodyA.velocity.clone().add(bodyA.angularVelocity.cross(ra)):new Vector3(),vb=dynamicB?bodyB.velocity.clone().add(bodyB.angularVelocity.cross(rb)):new Vector3(),relative=vb.subtract(va),vn=relative.dot(collision.normal);
  if(vn>=0)return;
  const restitution=Math.max(0,Math.min(1,Math.max(bodyA?.restitution||0,bodyB?.restitution||0))),bounce=iteration===0&&vn < -1?restitution*vn:0,denom=effectiveMass(collision.normal,bodyA,a,ra,bodyB,b,rb,invA,invB),magnitude=-(vn+bounce)/denom,normalImpulse=collision.normal.clone().multiplyScalar(magnitude);
  applyImpulse(bodyA,a,normalImpulse,ra,-1);applyImpulse(bodyB,b,normalImpulse,rb,1);
  const va2=dynamicA?bodyA.velocity.clone().add(bodyA.angularVelocity.cross(ra)):new Vector3(),vb2=dynamicB?bodyB.velocity.clone().add(bodyB.angularVelocity.cross(rb)):new Vector3(),after=vb2.subtract(va2),tangent=after.clone().subtract(collision.normal.clone().multiplyScalar(after.dot(collision.normal))),length=tangent.length();
  if(length>1e-8){tangent.multiplyScalar(1/length);const friction=Math.sqrt(Math.max(0,bodyA?.friction??0.6)*Math.max(0,bodyB?.friction??0.6)),tangentMass=effectiveMass(tangent,bodyA,a,ra,bodyB,b,rb,invA,invB),jt=Math.max(-magnitude*friction,Math.min(magnitude*friction,-after.dot(tangent)/tangentMass)),frictionImpulse=tangent.multiplyScalar(jt);applyImpulse(bodyA,a,frictionImpulse,ra,-1);applyImpulse(bodyB,b,frictionImpulse,rb,1);}
}
function capturePositions(){
  return new Map(entities.map(entity=>[entity,entity.transform.position.clone()]));
}
function detectCollisions(previousPositions,deltaTime){
  const colliders=[];
  for(const entity of entities){
    for(const item of componentsFor(entity)){
      const collider=item.component;
      if(!(collider instanceof Collider)||!collider.enabled)continue;
      const bounds=colliderBounds(entity,collider),previous=previousPositions?.get(entity);
      const start=previous?colliderBounds({...entity,transform:{...entity.transform,position:previous}},collider):bounds;
      const broad={...bounds,min:new Vector3(Math.min(start.min.x,bounds.min.x),Math.min(start.min.y,bounds.min.y),Math.min(start.min.z,bounds.min.z)),max:new Vector3(Math.max(start.max.x,bounds.max.x),Math.max(start.max.y,bounds.max.y),Math.max(start.max.z,bounds.max.z))};
      colliders.push({entity,collider,bounds,start,broad});
    }
  }
  if(colliders.length>2000)throw new RangeError("Physics supports at most 2,000 active colliders.");
  colliders.sort((a,b)=>a.broad.min.x-b.broad.min.x);
  const next=new Map(),contacts=[];
  for(let i=0;i<colliders.length;i++){
    const a=colliders[i];
    for(let j=i+1;j<colliders.length;j++){
      const b=colliders[j];
      if(b.broad.min.x>a.broad.max.x)break;
      if(a.entity===b.entity||a.broad.max.y<b.broad.min.y||a.broad.min.y>b.broad.max.y||a.broad.max.z<b.broad.min.z||a.broad.min.z>b.broad.max.z)continue;
      let collision=intersectBounds(a.bounds,b.bounds),swept=null;
      if(!collision&&deltaTime>0&&(bodyFor(a.entity)||bodyFor(b.entity)))swept=sweptAABB(a.start,a.bounds,b.start,b.bounds);
      const key=a.entity.id+"|"+a.collider._physicsId+"|"+b.entity.id+"|"+b.collider._physicsId;
      const trigger=a.collider.isTrigger||b.collider.isTrigger;
      if(swept){
        const oldA=previousPositions.get(a.entity)||a.start.center,oldB=previousPositions.get(b.entity)||b.start.center;
        const bodyA=bodyFor(a.entity),bodyB=bodyFor(b.entity);
        const moveA=a.entity.transform.position.clone().subtract(oldA),moveB=b.entity.transform.position.clone().subtract(oldB);
        if(bodyA&&!bodyA.isKinematic)a.entity.transform.position=oldA.clone().add(moveA.multiplyScalar(swept.time));
        if(bodyB&&!bodyB.isKinematic)b.entity.transform.position=oldB.clone().add(moveB.multiplyScalar(swept.time));
        const atA=colliderBounds(a.entity,a.collider),atB=colliderBounds(b.entity,b.collider);
        collision={normal:swept.normal,penetration:0,point:contactPoint(atA,atB)};
        const remaining=deltaTime*(1-swept.time);
        if(!trigger){
          resolveCollision(a.entity,b.entity,collision,0);
          if(bodyA&&!bodyA.isKinematic)a.entity.transform.position.add(bodyA.velocity.clone().multiplyScalar(remaining));
          if(bodyB&&!bodyB.isKinematic)b.entity.transform.position.add(bodyB.velocity.clone().multiplyScalar(remaining));
        }
      }else if(!collision)continue;
      next.set(key,{a:a.entity,b:b.entity,collision,trigger});
      contacts.push({a:a.entity,b:b.entity,collision,trigger,key});
    }
  }
  for(const contact of contacts){
    const previous=collisionPairs.get(contact.key);
    notifyCollision(contact.a,contact.b,contact.collision,previous?"stay":"enter",contact.trigger);
  }
  for(let iteration=0;iteration<Physics.solverIterations;iteration++){
    for(const contact of contacts)if(!contact.trigger)resolveCollision(contact.a,contact.b,contact.collision,iteration);
  }
  for(const [key,pair] of collisionPairs)if(!next.has(key))notifyCollision(pair.a,pair.b,pair.collision,"exit",pair.trigger);
  collisionPairs=next;
}
function stepPhysics(deltaTime,previousPositions){
  integratePhysics(deltaTime);
  detectCollisions(previousPositions,deltaTime);
}
self.__webidePhysicsCore={bodyFor,integratePhysics,clearBodyForces,capturePositions,detectCollisions,stepPhysics};
