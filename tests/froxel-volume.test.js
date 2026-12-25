import test from "node:test";
import assert from "node:assert/strict";
import {
  createFroxelGrid,froxelSliceDepth,froxelSliceForDepth,reconstructFroxelWorldPosition,
  henyeyGreenstein,multipleScatteringPhase,evaluateVolumetricLocalLight,integrateFroxelColumn,
  acceptFroxelHistory,blendFroxelHistory
} from "../engine/froxel-volume.js";

const identity=new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]);

test("froxel lattice is a fixed 8-pixel by 64 logarithmic depth grid",()=>{
  const grid=createFroxelGrid(1921,1081);
  assert.deepEqual([grid.width,grid.height,grid.depth,grid.tileSize],[241,136,64,8]);
  const first=froxelSliceDepth(grid,0,true),last=froxelSliceDepth(grid,64,true);
  assert.ok(Math.abs(first-grid.near)<1e-9);
  assert.ok(Math.abs(last-grid.far)<1e-8);
  assert.equal(froxelSliceForDepth(grid,grid.near),0);
  assert.equal(froxelSliceForDepth(grid,grid.far),63);
  assert.throws(()=>createFroxelGrid(100,100,{tileSize:16}),/fixed at 8/);
  assert.throws(()=>createFroxelGrid(100,100,{slices:32}),/fixed at 64/);
});

test("froxel depth partition is monotonic and approximately uniform in log space",()=>{
  const grid=createFroxelGrid(1280,720);
  let previous=froxelSliceDepth(grid,0,true);
  let previousStep=Math.log(froxelSliceDepth(grid,1,true)/previous);
  for(let slice=1;slice<=64;slice++){
    const next=froxelSliceDepth(grid,slice,true);
    assert.ok(next>previous);
    const step=Math.log(next/previous);
    assert.ok(Math.abs(step-previousStep)<1e-10);
    previousStep=step;
    previous=next;
  }
  assert.ok(Math.abs(previous-grid.far)<1e-8);
});

test("froxel world reconstruction uses inverse projection and inverse view",()=>{
  const world=reconstructFroxelWorldPosition([0.5,0.5],12,identity,identity);
  assert.deepEqual(world,[0,0,-12]);
  assert.deepEqual(reconstructFroxelWorldPosition([0.5,0.5],4,identity,identity),[0,0,-4]);
  assert.throws(()=>reconstructFroxelWorldPosition([1.1,0.5],4,identity,identity),/UV/);
  assert.throws(()=>reconstructFroxelWorldPosition([0.5,0.5],0,identity,identity),/positive/);
});

test("Henyey-Greenstein phase is finite, normalized at isotropy and anisotropic",()=>{
  assert.ok(Math.abs(henyeyGreenstein(0,0)-1/(4*Math.PI))<1e-12);
  assert.ok(henyeyGreenstein(1,0.68)>henyeyGreenstein(-1,0.68));
  assert.ok(Number.isFinite(henyeyGreenstein(0.5,2)));
});

test("multiple-scattering phase conserves angular energy and broadens with albedo",()=>{
  const integrate=albedo=>{
    const samples=2048;
    let sum=0;
    for(let index=0;index<samples;index++){
      const cosine=-1+(index+0.5)*2/samples;
      sum+=multipleScatteringPhase(cosine,0.68,albedo);
    }
    return sum*2*Math.PI*2/samples;
  };
  assert.ok(Math.abs(integrate(0)-1)<1e-5);
  assert.ok(Math.abs(integrate(0.6)-1)<1e-5);
  assert.ok(multipleScatteringPhase(1,0.68,0.6)<multipleScatteringPhase(1,0.68,0));
  assert.ok(Number.isFinite(multipleScatteringPhase(-1,0.68,0.95)));
  assert.throws(()=>multipleScatteringPhase(0,NaN,0.5),/finite/);
});

test("point and spot lights contribute range- and cone-limited volumetric scattering",()=>{
  const world=[0,0,0],view=[0,0,1];
  const point={type:"point",position:[0,0,2],color:[1,0.5,0.25],intensity:40,radius:8};
  const pointEnergy=evaluateVolumetricLocalLight(point,world,view);
  assert.ok(pointEnergy[0]>pointEnergy[1]&&pointEnergy[1]>pointEnergy[2]);
  assert.deepEqual(evaluateVolumetricLocalLight({...point,position:[0,0,20]},world,view),[0,0,0]);
  const spot={type:"spot",position:[0,0,2],direction:[0,0,-1],color:[1,1,1],intensity:40,radius:8,innerConeCos:0.9,outerConeCos:0.6};
  assert.ok(evaluateVolumetricLocalLight(spot,world,view).every(v=>v>0));
  assert.deepEqual(evaluateVolumetricLocalLight({...spot,direction:[0,0,1]},world,view),[0,0,0]);
  assert.deepEqual(evaluateVolumetricLocalLight(point,world,view,{visibility:0}),[0,0,0]);
});

test("froxel column integration obeys Beer-Lambert transmittance and finite energy",()=>{
  const grid=createFroxelGrid(8,8);
  const source=new Float32Array(64*3),extinction=new Float32Array(64);
  source.fill(0.2);extinction.fill(0.04);
  const integrated=integrateFroxelColumn(grid,source,extinction);
  assert.equal(integrated.length,64*4);
  let previous=1;
  for(let slice=0;slice<64;slice++){
    const t=integrated[slice*4+3];
    assert.ok(t<=previous&&t>0&&t<=1);
    assert.ok(integrated[slice*4]>=0&&Number.isFinite(integrated[slice*4]));
    previous=t;
  }
  const finalDepth=grid.far-grid.near;
  assert.ok(Math.abs(integrated[63*4+3]-Math.exp(-0.04*finalDepth))<1e-5);
  assert.throws(()=>integrateFroxelColumn(grid,new Float32Array(3),extinction),/every depth slice/);
});

test("froxel temporal history rejects cuts, out-of-bounds and depth disocclusion",()=>{
  const base={historyValid:true,cameraCut:false,previousUv:[0.5,0.5],previousDepth:10,currentPreviousViewDepth:10.1};
  assert.equal(acceptFroxelHistory(base),true);
  assert.equal(acceptFroxelHistory({...base,cameraCut:true}),false);
  assert.equal(acceptFroxelHistory({...base,previousUv:[1,0.5]}),false);
  assert.equal(acceptFroxelHistory({...base,previousDepth:20}),false);
  assert.equal(acceptFroxelHistory({...base,historyValid:false}),false);
});

test("froxel temporal blending clamps history to neighborhood and preserves current on rejection",()=>{
  assert.deepEqual(blendFroxelHistory([1,1,1,0.5],[10,10,10,0.9],0.8,{neighborhoodMin:[0,0,0,0.4],neighborhoodMax:[2,2,2,0.6]}),[1.8,1.8,1.8,0.58]);
  assert.deepEqual(blendFroxelHistory([1,2,3,0.4],[9,9,9,1],0.9,{accepted:false}),[1,2,3,0.4]);
});
