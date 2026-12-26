const EPSILON = 1e-8;

function finiteVector(value, fallback) {
  return value && value.length >= 3 &&
    Number.isFinite(value[0]) && Number.isFinite(value[1]) && Number.isFinite(value[2])
    ? value : fallback;
}

export function mat4Multiply(out, a, b) {
  const result = new Float32Array(16);
  for (let column = 0; column < 4; column++) {
    for (let row = 0; row < 4; row++) {
      result[column * 4 + row] =
        a[row] * b[column * 4] +
        a[4 + row] * b[column * 4 + 1] +
        a[8 + row] * b[column * 4 + 2] +
        a[12 + row] * b[column * 4 + 3];
    }
  }
  out.set(result);
  return out;
}

export function mat4Invert(out, a) {
  const a00=a[0],a01=a[1],a02=a[2],a03=a[3];
  const a10=a[4],a11=a[5],a12=a[6],a13=a[7];
  const a20=a[8],a21=a[9],a22=a[10],a23=a[11];
  const a30=a[12],a31=a[13],a32=a[14],a33=a[15];
  const b00=a00*a11-a01*a10, b01=a00*a12-a02*a10;
  const b02=a00*a13-a03*a10, b03=a01*a12-a02*a11;
  const b04=a01*a13-a03*a11, b05=a02*a13-a03*a12;
  const b06=a20*a31-a21*a30, b07=a20*a32-a22*a30;
  const b08=a20*a33-a22*a30, b09=a21*a32-a22*a31;
  const b10=a21*a33-a23*a31, b11=a22*a33-a23*a32;
  let determinant=b00*b11-b01*b10+b02*b09+b03*b08-b04*b07+b05*b06;
  if(!Number.isFinite(determinant)||Math.abs(determinant)<1e-12) return null;
  determinant=1/determinant;
  out[0]=(a11*b11-a12*b10+a13*b09)*determinant;
  out[1]=(a02*b10-a01*b11-a03*b09)*determinant;
  out[2]=(a31*b05-a32*b04+a33*b03)*determinant;
  out[3]=(a22*b04-a21*b05-a23*b03)*determinant;
  out[4]=(a12*b08-a10*b11-a13*b07)*determinant;
  out[5]=(a00*b11-a02*b08+a03*b07)*determinant;
  out[6]=(a32*b02-a30*b05-a33*b01)*determinant;
  out[7]=(a20*b05-a22*b02+a23*b01)*determinant;
  out[8]=(a10*b10-a11*b08+a13*b06)*determinant;
  out[9]=(a01*b08-a00*b10-a03*b06)*determinant;
  out[10]=(a30*b04-a31*b02+a33*b00)*determinant;
  out[11]=(a21*b02-a20*b04-a23*b00)*determinant;
  out[12]=(a11*b07-a10*b09-a12*b06)*determinant;
  out[13]=(a00*b09-a01*b07+a02*b06)*determinant;
  out[14]=(a31*b01-a30*b03-a32*b00)*determinant;
  out[15]=(a20*b03-a21*b01+a22*b00)*determinant;
  return out;
}

export function transformPoint(matrix, point, out = new Float32Array(3)) {
  const x=point[0],y=point[1],z=point[2];
  const w=matrix[3]*x+matrix[7]*y+matrix[11]*z+matrix[15];
  const inverseW=Math.abs(w)>EPSILON?1/w:1;
  out[0]=(matrix[0]*x+matrix[4]*y+matrix[8]*z+matrix[12])*inverseW;
  out[1]=(matrix[1]*x+matrix[5]*y+matrix[9]*z+matrix[13])*inverseW;
  out[2]=(matrix[2]*x+matrix[6]*y+matrix[10]*z+matrix[14])*inverseW;
  return out;
}

export function composeLocalMatrix(object, timeSeconds = 0, out = new Float32Array(16)) {
  if (object.localMatrix?.length === 16) {
    for (let index=0;index<16;index++) {
      const value=Number(object.localMatrix[index]);
      if(!Number.isFinite(value)) throw new TypeError("Object localMatrix must contain finite values.");
      out[index]=value;
    }
    return out;
  }
  const position=finiteVector(object.position,[0,0,0]);
  const scale=finiteVector(object.scale,[1,1,1]);
  const euler=finiteVector(object.rotation,[
    Number(object.rotationX)||0,
    Number(object.rotationY)||0,
    Number(object.rotationZ)||0
  ]);
  const x=euler[0]||0;
  const y=(euler[1]||0)+(Number(object.rotationSpeed)||0)*timeSeconds;
  const z=(euler[2]||0)+(Number(object.rotationSpeedZ)||0)*timeSeconds;
  const cx=Math.cos(x),sx=Math.sin(x);
  const cy=Math.cos(y),sy=Math.sin(y);
  const cz=Math.cos(z),sz=Math.sin(z);
  out.fill(0);
  // R = Ry * Rz * Rx. This preserves the renderer's previous Y/Z convention.
  out[0]=cy*cz*scale[0];
  out[1]=sz*scale[0];
  out[2]=-sy*cz*scale[0];
  out[4]=(-cy*sz*cx+sy*sx)*scale[1];
  out[5]=cz*cx*scale[1];
  out[6]=(sy*sz*cx+cy*sx)*scale[1];
  out[8]=(cy*sz*sx+sy*cx)*scale[2];
  out[9]=-cz*sx*scale[2];
  out[10]=(-sy*sz*sx+cy*cx)*scale[2];
  out[12]=position[0];out[13]=position[1];out[14]=position[2];out[15]=1;
  return out;
}

function writeNormalMatrix(out, worldMatrix, inverse) {
  if(!mat4Invert(inverse,worldMatrix)) throw new RangeError("World transform is singular; scale values must not collapse an axis to zero.");
  out[0]=inverse[0];out[1]=inverse[4];out[2]=inverse[8];out[3]=0;
  out[4]=inverse[1];out[5]=inverse[5];out[6]=inverse[9];out[7]=0;
  out[8]=inverse[2];out[9]=inverse[6];out[10]=inverse[10];out[11]=0;
  out[12]=0;out[13]=0;out[14]=0;out[15]=1;
  return out;
}

function updateOne(object, objects, state, timeSeconds, stack) {
  const current=state.get(object)||0;
  if(current===2) return;
  if(current===1) throw new Error("Scene hierarchy contains a parent cycle.");
  state.set(object,1);
  if(object.parent&&!objects.has(object.parent)) {
    throw new Error("Scene object parent is not part of the active scene.");
  }
  const local=composeLocalMatrix(object,timeSeconds,object._localMatrixCache||(object._localMatrixCache=new Float32Array(16)));
  if(object.parent) {
    updateOne(object.parent,objects,state,timeSeconds,stack);
    mat4Multiply(object._worldMatrix,object.parent._worldMatrix,local);
  } else {
    object._worldMatrix.set(local);
  }
  const world=object._worldMatrix;
  const px=world[12],py=world[13],pz=world[14];
  object._worldPosition ||= new Float32Array(3);
  object._worldPosition[0]=px;object._worldPosition[1]=py;object._worldPosition[2]=pz;
  object._worldScale ||= new Float32Array(3);
  object._worldScale[0]=Math.hypot(world[0],world[1],world[2]);
  object._worldScale[1]=Math.hypot(world[4],world[5],world[6]);
  object._worldScale[2]=Math.hypot(world[8],world[9],world[10]);
  object._worldNormalMatrix ||= new Float32Array(16);
  object._inverseWorldMatrix ||= new Float32Array(16);
  writeNormalMatrix(object._worldNormalMatrix,world,object._inverseWorldMatrix);
  state.set(object,2);
  stack.push(object);
}

/** Updates world matrices for all objects. Throws on stale parents and cycles. */
export function updateWorldTransforms(objects, timeSeconds = 0) {
  if(!Array.isArray(objects)) throw new TypeError("Scene objects must be an array.");
  const membership=new Set(objects);
  const state=new Map();
  const ordered=[];
  for(const object of objects) {
    if(!object||typeof object!=="object") throw new TypeError("Scene objects must be objects.");
    object._worldMatrix ||= new Float32Array(16);
    updateOne(object,membership,state,timeSeconds,ordered);
  }
  return ordered;
}

export function getWorldPosition(object) {
  if(!object) return null;
  return object._worldPosition || object.position || null;
}

export function getWorldAxis(object, axis, out = new Float32Array(3)) {
  if(!object?._worldMatrix||!Number.isInteger(axis)||axis<0||axis>2) return null;
  const offset=axis*4;
  const x=object._worldMatrix[offset],y=object._worldMatrix[offset+1],z=object._worldMatrix[offset+2];
  const length=Math.hypot(x,y,z);
  if(length<EPSILON) return null;
  out[0]=x/length;out[1]=y/length;out[2]=z/length;
  return out;
}

export function setWorldPosition(object, worldPosition) {
  if(!object||!worldPosition||worldPosition.length<3||
    ![worldPosition[0],worldPosition[1],worldPosition[2]].every(Number.isFinite)) {
    throw new TypeError("World position must contain three finite coordinates.");
  }
  const local=object.position ||= [0,0,0];
  if(object.parent) {
    const inverse=new Float32Array(16);
    if(!mat4Invert(inverse,object.parent._worldMatrix)) throw new RangeError("Parent world transform is singular.");
    transformPoint(inverse,worldPosition,local);
  } else {
    local[0]=worldPosition[0];local[1]=worldPosition[1];local[2]=worldPosition[2];
  }
  if(object.localMatrix?.length===16) {
    object.localMatrix[12]=local[0];object.localMatrix[13]=local[1];object.localMatrix[14]=local[2];
  }
  return local;
}

export function decomposeLocalMatrix(matrix, object) {
  const sx=Math.hypot(matrix[0],matrix[1],matrix[2]);
  const sy=Math.hypot(matrix[4],matrix[5],matrix[6]);
  const sz=Math.hypot(matrix[8],matrix[9],matrix[10]);
  if(Math.min(sx,sy,sz)<EPSILON) throw new RangeError("Cannot decompose a singular transform.");
  let r00=matrix[0]/sx,r10=matrix[1]/sx,r20=matrix[2]/sx;
  let r01=matrix[4]/sy,r11=matrix[5]/sy,r21=matrix[6]/sy;
  let r02=matrix[8]/sz,r12=matrix[9]/sz,r22=matrix[10]/sz;
  const rotationZ=Math.asin(Math.max(-1,Math.min(1,r10)));
  const cosineZ=Math.cos(rotationZ);
  let rotationY,rotationX;
  if(Math.abs(cosineZ)>1e-5) {
    rotationY=Math.atan2(-r20,r00);
    rotationX=Math.atan2(-r12,r11);
  } else {
    rotationX=0;
    rotationY=Math.atan2(r02,r22);
  }
  object.position ||= [0,0,0];
  object.scale ||= [1,1,1];
  object.rotation ||= [0,0,0];
  object.position[0]=matrix[12];object.position[1]=matrix[13];object.position[2]=matrix[14];
  object.scale[0]=sx;object.scale[1]=sy;object.scale[2]=sz;
  object.rotation[0]=rotationX;object.rotation[1]=rotationY;object.rotation[2]=rotationZ;
  object.rotationY=rotationY;object.rotationZ=rotationZ;
  return object;
}

/** Reparents an object while preserving its current world transform. */
export function setObjectParent(object, parent, objects) {
  if(!object||object===parent) throw new TypeError("An object cannot be its own parent.");
  const membership=new Set(objects);
  if(!membership.has(object)||parent&&!membership.has(parent)) throw new Error("Parent and child must belong to the same scene.");
  updateWorldTransforms(objects);
  let ancestor=parent;
  while(ancestor) {
    if(ancestor===object) throw new Error("Reparenting would create a hierarchy cycle.");
    ancestor=ancestor.parent||null;
  }
  const world=new Float32Array(object._worldMatrix);
  let nextLocal=world;
  if(parent) {
    const inverse=new Float32Array(16);
    if(!mat4Invert(inverse,parent._worldMatrix)) throw new RangeError("Cannot parent beneath a singular transform.");
    nextLocal=mat4Multiply(new Float32Array(16),inverse,world);
  }
  object.parent=parent||null;
  object.localMatrix=new Float32Array(nextLocal);
  decomposeLocalMatrix(object.localMatrix,object);
  updateWorldTransforms(objects);
  return object;
}

export function setLocalRotation(object, axis, radians) {
  if(!object||!Number.isInteger(axis)||axis<0||axis>2||!Number.isFinite(radians)) {
    throw new TypeError("Rotation requires an object, axis 0-2, and a finite angle.");
  }
  object.rotation ||= [
    Number(object.rotationX)||0,Number(object.rotationY)||0,Number(object.rotationZ)||0
  ];
  object.rotation[axis]=radians;
  if(axis===0)object.rotationX=radians;
  if(axis===1)object.rotationY=radians;
  if(axis===2)object.rotationZ=radians;
  object.localMatrix=null;
  return object.rotation;
}

/** Applies a world-axis rotation around the object's current world origin. */
export function rotateObjectInWorld(object, axis, radians, objects) {
  if (!object || !objects.includes(object) || !axis || axis.length < 3 ||
      ![axis[0],axis[1],axis[2],radians].every(Number.isFinite)) {
    throw new TypeError("World rotation requires an in-scene object, a finite axis and a finite angle.");
  }
  const length=Math.hypot(axis[0],axis[1],axis[2]);
  if(length<EPSILON) throw new RangeError("World rotation axis cannot be zero.");
  updateWorldTransforms(objects);
  const x=axis[0]/length,y=axis[1]/length,z=axis[2]/length;
  const c=Math.cos(radians),s=Math.sin(radians),t=1-c;
  const rotation=new Float32Array([
    t*x*x+c, t*x*y+s*z, t*x*z-s*y, 0,
    t*x*y-s*z, t*y*y+c, t*y*z+s*x, 0,
    t*x*z+s*y, t*y*z-s*x, t*z*z+c, 0,
    0,0,0,1
  ]);
  const position=object._worldPosition;
  const toOrigin=new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,-position[0],-position[1],-position[2],1]);
  const fromOrigin=new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,position[0],position[1],position[2],1]);
  const around=mat4Multiply(new Float32Array(16),fromOrigin,mat4Multiply(new Float32Array(16),rotation,toOrigin));
  const nextWorld=mat4Multiply(new Float32Array(16),around,object._worldMatrix);
  let nextLocal=nextWorld;
  if(object.parent) {
    const inverse=new Float32Array(16);
    if(!mat4Invert(inverse,object.parent._worldMatrix)) throw new RangeError("Parent world transform is singular.");
    nextLocal=mat4Multiply(new Float32Array(16),inverse,nextWorld);
  }
  object.localMatrix=new Float32Array(nextLocal);
  decomposeLocalMatrix(object.localMatrix,object);
  updateWorldTransforms(objects);
  return object;
}
