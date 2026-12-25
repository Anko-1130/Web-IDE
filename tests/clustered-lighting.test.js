import test from "node:test";
import assert from "node:assert/strict";
import { buildClusteredLightLists,getClusterIndex,getClusterLightRange } from "../engine/clustered-lighting.js";

const identity=new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]);
const perspective=new Float32Array([1,0,0,0,0,1,0,0,0,0,-1,-1,0,0,-0.16,0]);
const build=(lights,options={})=>buildClusteredLightLists({
  lights,viewMatrix:identity,projectionMatrix:perspective,width:256,height:144,
  near:0.08,far:180,tileSize:64,depthSlices:24,...options
});

test("retains all valid lights beyond the former 16-light cap",()=>{
  const lights=Array.from({length:96},(_,i)=>({
    type:"point",position:[(i%8-3.5)*0.2,(Math.floor(i/8)%6-2.5)*0.2,-5-(i%3)*0.1],
    color:[0.8,0.9,1],radius:8,intensity:4+i*0.01
  }));
  const c=build(lights);
  assert.equal(c.lightCount,96);
  assert.equal(c.lightData.length,96*16);
  assert.ok(c.maxLightsPerCluster>16);
  assert.equal(c.totalAssignments,c.lightIndices.length);
});

test("cluster membership is deterministic and preserves source ordering",()=>{
  const lights=[
    {type:"point",position:[0,0,-5],radius:3,intensity:2},
    {type:"spot",position:[0.1,0,-5],direction:[0,0,1],radius:2,intensity:5}
  ];
  const a=build(lights),b=build(lights);
  assert.deepEqual(a.clusterOffsets,b.clusterOffsets);
  assert.deepEqual(a.lightIndices,b.lightIndices);
  assert.deepEqual(a.sourceLightIndices,[0,1]);
  const index=getClusterIndex(128,72,5,a);
  assert.deepEqual([...getClusterLightRange(a,index).indices],[0,1]);
});

test("near-plane-intersecting lights conservatively cover every XY tile",()=>{
  const c=build([{type:"point",position:[0,0,-0.2],radius:0.3,intensity:1}]);
  assert.equal(c.lightCount,1);
  assert.ok(c.totalAssignments>=c.grid.tilesX*c.grid.tilesY);
  assert.deepEqual([...new Set(c.lightIndices)],[0]);
});

test("rejects off-screen, behind-camera, malformed and unsupported lights",()=>{
  const c=build([
    {type:"point",position:[100,0,-5],radius:0.5,intensity:1},
    {type:"point",position:[0,0,5],radius:0.2,intensity:1},
    {type:"point",position:[0,0,-5],radius:-1,intensity:1},
    {type:"point",position:[0,0,-5],radius:1,intensity:Infinity},
    {type:"area",position:[0,0,-5],radius:1,intensity:1}
  ]);
  assert.equal(c.lightCount,0);
  assert.equal(c.totalAssignments,0);
  assert.equal(c.lightData.length,0);
});

test("validates grid arguments and cluster range boundaries",()=>{
  assert.throws(()=>build([],{width:0}),/positive integers/);
  assert.throws(()=>build([],{near:0}),/0 < near < far/);
  assert.throws(()=>build([],{depthSlices:0}),/depthSlices/);
  assert.throws(()=>build([],{viewMatrix:new Float32Array(4)}),/16 values/);
  const c=build([]);
  assert.equal(getClusterIndex(-1,1,1,c),-1);
  assert.equal(getClusterIndex(1,1,0,c),-1);
  assert.throws(()=>getClusterLightRange(c,-1),/outside/);
});
