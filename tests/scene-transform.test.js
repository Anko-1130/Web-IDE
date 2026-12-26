import test from "node:test";
import assert from "node:assert/strict";
import {
  updateWorldTransforms, setObjectParent, setWorldPosition, getWorldAxis
} from "../engine/scene-transform.js";

const object=(name,position=[0,0,0],scale=[1,1,1])=>({
  name,position:[...position],rotation:[0,0,0],scale:[...scale]
});

test("hierarchical world transforms compose parent translation, rotation and scale", () => {
  const parent=object("Parent",[10,0,0],[2,2,2]);
  parent.rotation[1]=Math.PI/2;
  const child=object("Child",[0,0,1]);
  child.parent=parent;
  updateWorldTransforms([parent,child]);
  assert.ok(Math.abs(child._worldPosition[0]-12)<1e-5);
  assert.ok(Math.abs(child._worldPosition[2])<1e-5);
  assert.ok(Math.abs(child._worldScale[0]-2)<1e-5);
  const axis=getWorldAxis(child,2);
  assert.ok(Math.abs(axis[0]-1)<1e-5);
  assert.ok(Math.abs(axis[2])<1e-5);
});

test("reparenting preserves the child's world transform", () => {
  const first=object("First",[5,0,0]);
  const second=object("Second",[-2,0,0],[2,2,2]);
  const child=object("Child",[1,2,3]);
  updateWorldTransforms([first,second,child]);
  const before=[...child._worldPosition];
  setObjectParent(child,second,[first,second,child]);
  assert.deepEqual([...child._worldPosition],before);
  assert.equal(child.parent,second);
});

test("world-space position edits are converted into parent-local coordinates", () => {
  const parent=object("Parent",[3,0,-2],[2,2,2]);
  const child=object("Child");
  child.parent=parent;
  updateWorldTransforms([parent,child]);
  setWorldPosition(child,[7,4,6]);
  updateWorldTransforms([parent,child]);
  assert.ok(Math.abs(child._worldPosition[0]-7)<1e-5);
  assert.ok(Math.abs(child._worldPosition[1]-4)<1e-5);
  assert.ok(Math.abs(child._worldPosition[2]-6)<1e-5);
});

test("hierarchy rejects cycles, foreign parents and singular parent matrices", () => {
  const a=object("A"),b=object("B");
  a.parent=b;b.parent=a;
  assert.throws(()=>updateWorldTransforms([a,b]),/cycle/);
  a.parent=null;b.parent=null;
  assert.throws(()=>setObjectParent(a,object("Foreign"),[a,b]),/same scene/);
  const collapsed=object("Collapsed",[0,0,0],[0,1,1]);
  const child=object("Child");
  child.parent=collapsed;
  assert.throws(()=>setObjectParent(child,null,[collapsed,child]),/singular/);
});

test("imported affine local matrices are retained as the authoritative local transform", () => {
  const parent=object("Parent",[4,0,0]);
  const child=object("Imported");
  child.localMatrix=new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,2,3,4,1]);
  child.parent=parent;
  updateWorldTransforms([parent,child]);
  assert.deepEqual([...child._worldPosition],[6,3,4]);
});

test("world-axis rotation preserves the pivot and changes the child's world basis", async () => {
  const { rotateObjectInWorld } = await import("../engine/scene-transform.js");
  const parent=object("Parent",[3,0,0]);
  const child=object("Child",[2,0,0]);
  child.parent=parent;
  const objects=[parent,child];
  updateWorldTransforms(objects);
  const before=[...child._worldPosition];
  rotateObjectInWorld(child,[0,0,1],Math.PI/2,objects);
  assert.deepEqual([...child._worldPosition],before);
  assert.ok(Math.abs(child._worldMatrix[0])<1e-5);
  assert.ok(Math.abs(child._worldMatrix[1]-1)<1e-5);
});

test("local matrix rotation matches the renderer legacy Y then Z Euler convention", async () => {
  const { composeLocalMatrix } = await import("../engine/scene-transform.js");
  const { mat4Model } = await import("../engine/math.js");
  const value=object("Rotated",[2,3,4],[1.5,0.8,2]);
  value.rotation[1]=0.63;
  value.rotation[2]=-0.42;
  value.rotationY=0.63;
  value.rotationZ=-0.42;
  const expected=mat4Model(new Float32Array(16),value.position,value.rotationY,value.scale,value.rotationZ);
  const actual=composeLocalMatrix(value);
  for(let index=0;index<16;index++)assert.ok(Math.abs(actual[index]-expected[index])<1e-6,"matrix element "+index);
});
