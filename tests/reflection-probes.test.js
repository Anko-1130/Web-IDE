import test from "node:test";
import assert from "node:assert/strict";
import {boxProjectReflectionDirection,validateReflectionProbe} from "../engine/reflection-probes.js";

const probe={position:[0,1,0],boundsMin:[-2,0,-2],boundsMax:[2,3,2],intensity:0.9,fadeDistance:0.5};

test("box projection intersects the correct exit plane and offsets direction from probe origin",()=>{
  const result=boxProjectReflectionDirection([1,1,0],[1,0,0],probe);
  assert.ok(result);
  assert.equal(result.hit[0],2);
  assert.equal(result.exitDistance,1);
  assert.ok(result.direction[0]>0.8);
  assert.ok(Math.abs(result.direction[1])<1e-6);
  assert.ok(result.weight>0);
});

test("box projection rejects surface points outside the probe influence volume",()=>{
  assert.equal(boxProjectReflectionDirection([3,1,0],[1,0,0],probe),null);
});

test("box projection handles rays parallel to box axes without division by zero",()=>{
  const result=boxProjectReflectionDirection([0,1,0],[0,0,1],probe);
  assert.ok(result);
  assert.equal(result.hit[2],2);
  assert.ok(result.direction.every(Number.isFinite));
});

test("invalid boxes, origins and zero directions are rejected safely",()=>{
  assert.throws(()=>validateReflectionProbe({...probe,boundsMax:[-2,3,2]}),/positive extent/);
  assert.throws(()=>validateReflectionProbe({...probe,position:[9,1,0]}),/inside/);
  assert.throws(()=>validateReflectionProbe({...probe,fadeDistance:0}),/fadeDistance/);
  assert.equal(boxProjectReflectionDirection([0,1,0],[0,0,0],probe),null);
  assert.throws(()=>boxProjectReflectionDirection([NaN,1,0],[1,0,0],probe),/finite/);
});
