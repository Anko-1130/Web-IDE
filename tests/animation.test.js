import test from "node:test";
import assert from "node:assert/strict";
import { sampleAnimationChannel, composeQuaternionMatrix, deformSkinnedGeometry } from "../engine/animation.js";

test("LINEAR and STEP animation tracks sample the expected values",()=>{
  const channel={path:"translation",interpolation:"LINEAR",times:new Float32Array([0,2]),
    values:new Float32Array([0,0,0, 4,2,0])};
  assert.deepEqual([...sampleAnimationChannel(channel,1)],[2,1,0]);
  channel.interpolation="STEP";
  assert.deepEqual([...sampleAnimationChannel(channel,1)],[0,0,0]);
  assert.deepEqual([...sampleAnimationChannel(channel,3)],[4,2,0]);
});

test("rotation tracks use shortest-path quaternion interpolation",()=>{
  const q0=[0,0,0,1],q1=[0,1,0,0];
  const channel={path:"rotation",interpolation:"LINEAR",times:new Float32Array([0,1]),
    values:new Float32Array([...q0,...q1])};
  const result=sampleAnimationChannel(channel,0.5);
  assert.ok(Math.abs(Math.hypot(...result)-1)<1e-6);
  assert.ok(result[1]>0.6&&result[3]>0.6);
});

test("CUBICSPLINE translation uses Hermite tangents and normalizes rotation values",()=>{
  const channel={path:"translation",interpolation:"CUBICSPLINE",times:new Float32Array([0,1]),
    values:new Float32Array([
      0,0,0, 0,0,0, 2,0,0,
      -2,0,0, 1,0,0, 0,0,0
    ])};
  const result=sampleAnimationChannel(channel,0.5);
  assert.ok(result[0]>0.45&&result[0]<0.55);
  const quaternion={path:"rotation",interpolation:"CUBICSPLINE",times:new Float32Array([0,1]),
    values:new Float32Array([0,0,0,0, 0,0,0,1, 0,0,0,0, 0,0,0,0, 0,0,0,2, 0,0,0,0])};
  const rotation=sampleAnimationChannel(quaternion,0.5);
  assert.ok(Math.abs(Math.hypot(...rotation)-1)<1e-6);
});

test("quaternion TRS composition preserves translation and unit scale",()=>{
  const matrix=composeQuaternionMatrix([2,3,4],[0,0,0,1],[1,1,1]);
  assert.deepEqual([...matrix.slice(12,15)],[2,3,4]);
  assert.deepEqual([...matrix.slice(0,12)],[1,0,0,0,0,1,0,0,0,0,1,0]);
});

test("CPU skin deformation applies joint pose and validates influence indices",()=>{
  const identity=new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]);
  const joint={_worldMatrix:new Float32Array(identity)};
  joint._worldMatrix[13]=2;
  const vertices=new Float32Array([
    0,0,0, 0,0,1, 0,0,
    1,0,0, 0,0,1, 1,0,
    0,1,0, 0,0,1, 0,1
  ]);
  const geometry={
    vertices:new Float32Array(vertices),
    bindVertices:new Float32Array(vertices),
    skinJoints:new Uint16Array([0,0,0,0,0,0,0,0,0,0,0,0]),
    skinWeights:new Float32Array([1,0,0,0,1,0,0,0,1,0,0,0]),
    count:3,version:0
  };
  const object={
    geometry,skin:{joints:[joint],inverseBindMatrices:[identity]},
    _worldMatrix:new Float32Array(identity)
  };
  assert.equal(deformSkinnedGeometry(object),true);
  assert.equal(geometry.vertices[1],2);
  assert.equal(geometry.vertices[9],2);
  assert.equal(geometry.version,1);
  geometry.skinJoints[0]=2;
  assert.throws(()=>deformSkinnedGeometry(object),/out-of-range/);
});
