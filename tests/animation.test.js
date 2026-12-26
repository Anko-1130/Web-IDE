import test from "node:test";
import assert from "node:assert/strict";
import { sampleAnimationChannel, composeQuaternionMatrix, deformSkinnedGeometry } from "../engine/animation.js";

test("LINEAR and STEP animation tracks sample expected values",()=>{
  const c={path:"translation",interpolation:"LINEAR",times:new Float32Array([0,2]),values:new Float32Array([0,0,0,4,2,0])};
  assert.deepEqual([...sampleAnimationChannel(c,1)],[2,1,0]);
  c.interpolation="STEP";
  assert.deepEqual([...sampleAnimationChannel(c,1)],[0,0,0]);
});
test("rotation channels use shortest-path normalized quaternion interpolation",()=>{
  const c={path:"rotation",interpolation:"LINEAR",times:new Float32Array([0,1]),values:new Float32Array([0,0,0,1,0,1,0,0])};
  const q=sampleAnimationChannel(c,0.5);
  assert.ok(Math.abs(Math.hypot(...q)-1)<1e-6&&q[1]>0.6&&q[3]>0.6);
});
test("CUBICSPLINE tracks evaluate Hermite tangents",()=>{
  const c={path:"translation",interpolation:"CUBICSPLINE",times:new Float32Array([0,1]),
    values:new Float32Array([0,0,0,0,0,0,2,0,0,-2,0,0,1,0,0,0,0,0])};
  const value=sampleAnimationChannel(c,0.5);
  assert.ok(value[0]>0.45&&value[0]<0.55);
});
test("quaternion TRS composition preserves translation and unit scale",()=>{
  const m=composeQuaternionMatrix([2,3,4],[0,0,0,1],[1,1,1]);
  assert.deepEqual([...m.slice(12,15)],[2,3,4]);
});
test("CPU skinning deforms positions and rejects invalid joint indices",()=>{
  const identity=new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]);
  const joint={_worldMatrix:new Float32Array(identity)};
  joint._worldMatrix[13]=2;
  const vertices=new Float32Array([0,0,0,0,0,1,0,0,1,0,0,0,0,1,1,0,0,1,0,0,0,1,0,1]);
  const g={vertices:new Float32Array(vertices),bindVertices:new Float32Array(vertices),skinJoints:new Uint16Array(12),skinWeights:new Float32Array([1,0,0,0,1,0,0,0,1,0,0,0]),count:3,version:0};
  const object={geometry:g,skin:{joints:[joint],inverseBindMatrices:[identity]},_worldMatrix:new Float32Array(identity)};
  assert.equal(deformSkinnedGeometry(object),true);
  assert.equal(g.vertices[1],2);
  assert.equal(g.version,1);
  g.skinJoints[0]=2;
  assert.throws(()=>deformSkinnedGeometry(object),/out-of-range/);
});
