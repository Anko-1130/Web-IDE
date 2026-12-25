import {mat4Invert,mat4LookAt,mat4Multiply} from "./math.js";
const finite=Number.isFinite;

function vector3(value,label) {
  if(!value||value.length<3) throw new TypeError(label+" must have three components.");
  const out=[Number(value[0]),Number(value[1]),Number(value[2])];
  if(!out.every(finite)) throw new TypeError(label+" must contain finite components.");
  return out;
}
export function normalizePlanarReflectionPlane(plane) {
  if(!plane||plane.length<4) throw new TypeError("Reflection plane must contain nx, ny, nz and d.");
  const values=[Number(plane[0]),Number(plane[1]),Number(plane[2]),Number(plane[3])];
  if(!values.every(finite)) throw new TypeError("Reflection plane must contain finite values.");
  const length=Math.hypot(values[0],values[1],values[2]);
  if(length<1e-8) throw new RangeError("Reflection plane normal must be non-zero.");
  return new Float32Array(values.map(value=>value/length));
}
export function reflectPointAcrossPlane(point,plane) {
  const p=vector3(point,"point"),n=normalizePlanarReflectionPlane(plane);
  const distance=p[0]*n[0]+p[1]*n[1]+p[2]*n[2]+n[3];
  return new Float32Array([
    p[0]-2*distance*n[0],
    p[1]-2*distance*n[1],
    p[2]-2*distance*n[2]
  ]);
}
export function reflectDirectionAcrossPlane(direction,plane) {
  const v=vector3(direction,"direction"),n=normalizePlanarReflectionPlane(plane);
  const dot=v[0]*n[0]+v[1]*n[1]+v[2]*n[2];
  const reflected=[v[0]-2*dot*n[0],v[1]-2*dot*n[1],v[2]-2*dot*n[2]];
  const length=Math.hypot(...reflected);
  if(length<1e-8) throw new RangeError("Reflected camera direction is degenerate.");
  return new Float32Array(reflected.map(value=>value/length));
}
/**
 * Constructs a mirrored camera for a planar reflection. The input plane's
 * positive half-space is retained by the capture clip test; the reflected
 * camera is placed on the opposite side of that plane.
 */
export function createPlanarReflectionCamera(viewMatrix,projectionMatrix,plane) {
  if(!viewMatrix||viewMatrix.length<16||!projectionMatrix||projectionMatrix.length<16) {
    throw new TypeError("Planar reflection requires 4x4 view and projection matrices.");
  }
  const normalizedPlane=normalizePlanarReflectionPlane(plane);
  const inverseView=new Float32Array(16);
  if(!mat4Invert(inverseView,viewMatrix)) throw new RangeError("Planar reflection view matrix is singular.");
  const cameraPosition=[inverseView[12],inverseView[13],inverseView[14]];
  const forward=[-inverseView[8],-inverseView[9],-inverseView[10]];
  const up=[inverseView[4],inverseView[5],inverseView[6]];
  const reflectedPosition=reflectPointAcrossPlane(cameraPosition,normalizedPlane);
  const reflectedForward=reflectDirectionAcrossPlane(forward,normalizedPlane);
  const reflectedUp=reflectDirectionAcrossPlane(up,normalizedPlane);
  const reflectedTarget=[
    reflectedPosition[0]+reflectedForward[0],
    reflectedPosition[1]+reflectedForward[1],
    reflectedPosition[2]+reflectedForward[2]
  ];
  const reflectedView=new Float32Array(16);
  mat4LookAt(reflectedView,reflectedPosition,reflectedTarget,reflectedUp);
  const viewProjection=new Float32Array(16);
  mat4Multiply(viewProjection,projectionMatrix,reflectedView);
  return {
    position:reflectedPosition,
    forward:reflectedForward,
    up:reflectedUp,
    view:reflectedView,
    projection:new Float32Array(projectionMatrix),
    viewProjection,
    plane:normalizedPlane
  };
}
