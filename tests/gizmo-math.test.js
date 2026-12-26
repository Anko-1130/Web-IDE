import test from "node:test";
import assert from "node:assert/strict";
import {
  projectGizmoPoint, projectedAxisDelta, wrappedAngleDelta, snapScalar, scaleAxisValue
} from "../engine/gizmo-math.js";

test("world point projection maps clip coordinates to viewport pixels",()=>{
  const identity=new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]);
  assert.deepEqual(projectGizmoPoint(identity,[0,0,0],200,100),{x:100,y:50,clipW:1});
  assert.deepEqual(projectGizmoPoint(identity,[1,-1,0],200,100),{x:200,y:100,clipW:1});
  assert.equal(projectGizmoPoint(identity,[0,0,2],200,100),null);
  assert.equal(projectGizmoPoint(identity,[0,0,0],0,100),null);
});

test("projected axis drag converts pointer displacement to world-axis distance",()=>{
  const axis={x:0,y:-40};
  assert.equal(projectedAxisDelta(0,-20,axis,2),1);
  assert.equal(projectedAxisDelta(10,0,axis,2),0);
  assert.equal(projectedAxisDelta(5,5,{x:1,y:1},1),null);
  assert.equal(projectedAxisDelta(5,5,null,1),null);
});

test("rotation drag remains continuous across the negative pi / positive pi boundary",()=>{
  const previous=179*Math.PI/180;
  const current=-179*Math.PI/180;
  const delta=wrappedAngleDelta(current,previous);
  assert.ok(Math.abs(delta-2*Math.PI/180)<1e-8);
  assert.ok(Math.abs(wrappedAngleDelta(0,0))<1e-12);
});

test("translation and rotation snapping use symmetric nearest-step rounding",()=>{
  assert.equal(snapScalar(0.74,0.5),0.5);
  assert.equal(snapScalar(0.76,0.5),1);
  assert.equal(snapScalar(-0.76,0.5),-1);
  assert.throws(()=>snapScalar(1,-1),/Snap step/);
});

test("scale drag honors snapping and never crosses the zero-scale singularity",()=>{
  assert.ok(Math.abs(scaleAxisValue(1,1,{sensitivity:0.35,snapStep:0.1,minValue:0.01})-1.4)<1e-9);
  assert.equal(scaleAxisValue(0.2,-10,{sensitivity:0.35,minValue:0.01}),0.01);
  assert.throws(()=>scaleAxisValue(1,1,{snapStep:-0.1}),/invalid/);
});
