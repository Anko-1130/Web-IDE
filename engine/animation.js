import { mat4Invert, mat4Multiply, transformPoint } from "./scene-transform.js";

const EPSILON = 1e-8;

function normalizeQuaternion(value) {
  const length = Math.hypot(value[0], value[1], value[2], value[3]);
  if (!Number.isFinite(length) || length < EPSILON) return new Float32Array([0, 0, 0, 1]);
  return new Float32Array(value.map(component => component / length));
}

function quaternionSlerp(a, b, t) {
  let bx=b[0],by=b[1],bz=b[2],bw=b[3];
  let cosine=a[0]*bx+a[1]*by+a[2]*bz+a[3]*bw;
  if(cosine<0){cosine=-cosine;bx=-bx;by=-by;bz=-bz;bw=-bw;}
  if(cosine>0.9995) return normalizeQuaternion([
    a[0]+(bx-a[0])*t,a[1]+(by-a[1])*t,
    a[2]+(bz-a[2])*t,a[3]+(bw-a[3])*t
  ]);
  const theta=Math.acos(Math.max(-1,Math.min(1,cosine)));
  const sine=Math.sin(theta);
  const left=Math.sin((1-t)*theta)/sine;
  const right=Math.sin(t*theta)/sine;
  return new Float32Array([
    a[0]*left+bx*right,a[1]*left+by*right,
    a[2]*left+bz*right,a[3]*left+bw*right
  ]);
}

function findInterval(times, time) {
  let low=0,high=times.length-1;
  if(time<=times[0]) return [0,0];
  if(time>=times[high]) return [high,high];
  while(low+1<high){
    const middle=(low+high)>>1;
    if(times[middle]<=time) low=middle;
    else high=middle;
  }
  return [low,high];
}

export function sampleAnimationChannel(channel, timeSeconds) {
  if(!channel||!channel.times?.length||!Number.isFinite(timeSeconds)) {
    throw new TypeError("Animation channel and finite sample time are required.");
  }
  const times=channel.times;
  const width=channel.path==="rotation"?4:3;
  const cubic=channel.interpolation==="CUBICSPLINE";
  const stride=width*(cubic?3:1);
  const [left,right]=findInterval(times,timeSeconds);
  const read=(key,offset=0)=>{
    const base=(key*stride)+offset*width;
    return Array.from(channel.values.slice(base,base+width));
  };
  if(left===right) return new Float32Array(cubic?read(left,1):read(left));
  const duration=times[right]-times[left];
  const t=Math.max(0,Math.min(1,(timeSeconds-times[left])/duration));
  if(channel.interpolation==="STEP") return new Float32Array(read(left));
  if(cubic){
    const p0=read(left,1),m0=read(left,2);
    const p1=read(right,1),m1=read(right,0);
    const t2=t*t,t3=t2*t;
    const h00=2*t3-3*t2+1,h10=t3-2*t2+t,h01=-2*t3+3*t2,h11=t3-t2;
    const result=p0.map((value,index)=>
      h00*value+h10*duration*m0[index]+h01*p1[index]+h11*duration*m1[index]
    );
    return channel.path==="rotation"?normalizeQuaternion(result):new Float32Array(result);
  }
  const a=read(left),b=read(right);
  return channel.path==="rotation"
    ? quaternionSlerp(a,b,t)
    : new Float32Array(a.map((value,index)=>value+(b[index]-value)*t));
}

export function composeQuaternionMatrix(position, quaternion, scale, out=new Float32Array(16)) {
  if(!position||position.length<3||!scale||scale.length<3||
    ![...position,...scale,...quaternion].every(Number.isFinite)||
    quaternion.length!==4) throw new TypeError("Animated TRS values must be finite.");
  const q=normalizeQuaternion(quaternion);
  const [x,y,z,w]=q;
  const x2=x+x,y2=y+y,z2=z+z;
  const xx=x*x2,xy=x*y2,xz=x*z2,yy=y*y2,yz=y*z2,zz=z*z2;
  const wx=w*x2,wy=w*y2,wz=w*z2;
  out[0]=(1-(yy+zz))*scale[0];out[1]=(xy+wz)*scale[0];out[2]=(xz-wy)*scale[0];out[3]=0;
  out[4]=(xy-wz)*scale[1];out[5]=(1-(xx+zz))*scale[1];out[6]=(yz+wx)*scale[1];out[7]=0;
  out[8]=(xz+wy)*scale[2];out[9]=(yz-wx)*scale[2];out[10]=(1-(xx+yy))*scale[2];out[11]=0;
  out[12]=position[0];out[13]=position[1];out[14]=position[2];out[15]=1;
  return out;
}

function multiply3(out,a,b) { return mat4Multiply(out,a,b); }

export function deformSkinnedGeometry(object) {
  const skin=object?.skin,geometry=object?.geometry;
  if(!skin||!geometry?.skinJoints||!geometry?.skinWeights||!geometry?.bindVertices) return false;
  const joints=skin.joints||[];
  const inverseBind=skin.inverseBindMatrices||[];
  if(!joints.length||joints.length!==inverseBind.length) {
    throw new Error("Skinned mesh joint and inverse-bind-matrix counts do not match.");
  }
  if(geometry.skinJoints.length!==geometry.count*4||geometry.skinWeights.length!==geometry.count*4||
    geometry.bindVertices.length!==geometry.count*8) {
    throw new Error("Skinned mesh vertex influence data is malformed.");
  }
  const inverseMesh=new Float32Array(16);
  if(!mat4Invert(inverseMesh,object._worldMatrix)) throw new RangeError("Skinned mesh world matrix is singular.");
  const skinMatrices=joints.map((joint,index)=>{
    if(!joint?._worldMatrix) throw new Error("A skin joint is not part of the active scene hierarchy.");
    const jointToMesh=new Float32Array(16);
    const skinMatrix=new Float32Array(16);
    multiply3(jointToMesh,inverseMesh,joint._worldMatrix);
    multiply3(skinMatrix,jointToMesh,inverseBind[index]);
    const inverse=new Float32Array(16);
    if(!mat4Invert(inverse,skinMatrix)) throw new RangeError("Skin matrix is singular.");
    return {matrix:skinMatrix,inverse};
  });
  const source=geometry.bindVertices;
  let output=geometry.vertices;
  if(!(output instanceof Float32Array)||output.length!==source.length) output=new Float32Array(source.length);
  for(let vertex=0;vertex<geometry.count;vertex++){
    const base=vertex*8, influence=vertex*4;
    const px=source[base],py=source[base+1],pz=source[base+2];
    const nx=source[base+3],ny=source[base+4],nz=source[base+5];
    let outX=0,outY=0,outZ=0,normX=0,normY=0,normZ=0,totalWeight=0;
    for(let slot=0;slot<4;slot++){
      const weight=geometry.skinWeights[influence+slot];
      if(weight<=0)continue;
      const jointIndex=geometry.skinJoints[influence+slot];
      if(jointIndex>=skinMatrices.length) throw new RangeError("Skin vertex references an out-of-range joint index.");
      const {matrix,inverse}=skinMatrices[jointIndex];
      const world=transformPoint(matrix,[px,py,pz]);
      outX+=world[0]*weight;outY+=world[1]*weight;outZ+=world[2]*weight;
      // Normal transform is the inverse transpose of the skin matrix.
      let tx=inverse[0]*nx+inverse[1]*ny+inverse[2]*nz;
      let ty=inverse[4]*nx+inverse[5]*ny+inverse[6]*nz;
      let tz=inverse[8]*nx+inverse[9]*ny+inverse[10]*nz;
      const length=Math.hypot(tx,ty,tz)||1;
      tx/=length;ty/=length;tz/=length;
      normX+=tx*weight;normY+=ty*weight;normZ+=tz*weight;
      totalWeight+=weight;
    }
    if(totalWeight<=EPSILON) throw new RangeError("Skinned vertex has no valid joint influence.");
    const normalLength=Math.hypot(normX,normY,normZ)||1;
    output[base]=outX/totalWeight;
    output[base+1]=outY/totalWeight;
    output[base+2]=outZ/totalWeight;
    output[base+3]=normX/normalLength;
    output[base+4]=normY/normalLength;
    output[base+5]=normZ/normalLength;
    output[base+6]=source[base+6];
    output[base+7]=source[base+7];
  }
  geometry.vertices=output;
  geometry.version=(geometry.version||0)+1;
  return true;
}
