import test from "node:test";
import assert from "node:assert/strict";
import {mat4Identity,mat4LookAt,mat4Perspective} from "../engine/math.js";
import {
  normalizePlanarReflectionPlane,reflectPointAcrossPlane,reflectDirectionAcrossPlane,
  createPlanarReflectionCamera
} from "../engine/planar-reflections.js";

test("normalizes arbitrary plane coefficients and reflects points/directions",()=>{
  const plane=normalizePlanarReflectionPlane([0,2,0,-2]);
  assert.deepEqual([...plane],[0,1,0,-1]);
  assert.deepEqual([...reflectPointAcrossPlane([0,3,0],plane)],[0,-1,0]);
  assert.deepEqual([...reflectDirectionAcrossPlane([0,-1,0],plane)],[0,1,0]);
});
test("creates mirrored camera, view and projection-view matrices",()=>{
  const view=new Float32Array(16),projection=new Float32Array(16);
  mat4LookAt(view,[0,3,5],[0,1,0]);
  mat4Perspective(projection,Math.PI/3,1.5,0.08,180);
  const reflected=createPlanarReflectionCamera(view,projection,[0,1,0,0]);
  assert.ok(reflected.position[1]<0);
  assert.ok(reflected.forward[1]<0);
  assert.equal(reflected.view.length,16);
  assert.equal(reflected.viewProjection.length,16);
  assert.ok(reflected.view.every(Number.isFinite));
  assert.ok(reflected.viewProjection.every(Number.isFinite));
});
test("rejects degenerate planes and singular view matrices",()=>{
  assert.throws(()=>normalizePlanarReflectionPlane([0,0,0,1]),/non-zero/);
  assert.throws(()=>createPlanarReflectionCamera(new Float32Array(16),new Float32Array(16),[0,1,0,0]),/singular/);
});
