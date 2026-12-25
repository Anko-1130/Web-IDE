import test from "node:test";
import assert from "node:assert/strict";
import {WorldRadianceCache} from "../engine/radiance-cache.js";

function opposingPair(temporalWeight=0){
  const cache=new WorldRadianceCache({cellSize:1,maxCells:16,neighborRadius:1,maxBounces:4,temporalWeight});
  cache.accumulateSurfaceSamples([
    {position:[0.5,0.5,0.5],normal:[1,0,0],albedo:[1,1,1],emissive:[1,0,0]},
    {position:[1.5,0.5,0.5],normal:[-1,0,0],albedo:[1,1,1],emissive:[0,0,0]}
  ]);
  return cache;
}

test("world-space cache quantizes samples into deterministic fixed cells",()=>{
  const cache=new WorldRadianceCache({cellSize:2,maxCells:8});
  assert.equal(cache.accumulateSurfaceSamples([
    {position:[0.1,0.2,0.3],normal:[0,1,0],albedo:[0.4,0.5,0.6],directIrradiance:[1,2,3]},
    {position:[1.8,0.4,1.7],normal:[0,1,0],albedo:[0.8,0.7,0.6],directIrradiance:[3,2,1]}
  ]),1);
  cache.update({bounceCount:1});
  const radiance=cache.sampleRadiance([0.2,0.2,0.2]);
  assert.ok(radiance[0]>0&&radiance[1]>0&&radiance[2]>0);
  assert.deepEqual(cache.sampleRadiance([4,4,4]),[0,0,0]);
});

test("multi-bounce Jacobi transport propagates emissive energy and remains finite",()=>{
  const cache=opposingPair(0);
  cache.update({bounceCount:1});
  const oneBounce=cache.sampleRadiance([0.5,0.5,0.5]);
  const neighborAfterOne=cache.sampleRadiance([1.5,0.5,0.5]);
  assert.equal(oneBounce[0],1);
  assert.ok(Math.abs(neighborAfterOne[0]-1/Math.PI)<1e-6);
  cache.update({bounceCount:4});
  const fourBounce=cache.sampleRadiance([0.5,0.5,0.5]);
  assert.ok(fourBounce[0]>oneBounce[0]);
  assert.ok(fourBounce[0]<1.2);
  assert.ok(fourBounce.every(Number.isFinite));
});

test("visibility rejection prevents transport across an occluded world-space connection",()=>{
  const cache=opposingPair(0);
  cache.update({bounceCount:4,visibilityTest:()=>0});
  assert.equal(cache.sampleRadiance([1.5,0.5,0.5])[0],0);
  assert.equal(cache.sampleRadiance([0.5,0.5,0.5])[0],1);
});

test("transport is independent of input sample order and temporal history is bounded",()=>{
  const samples=[
    {position:[0.5,0.5,0.5],normal:[1,0,0],albedo:[1,1,1],emissive:[1,0,0]},
    {position:[1.5,0.5,0.5],normal:[-1,0,0],albedo:[1,1,1],emissive:[0,0,0]}
  ];
  const a=new WorldRadianceCache({cellSize:1,neighborRadius:1,maxBounces:4,temporalWeight:0});
  const b=new WorldRadianceCache({cellSize:1,neighborRadius:1,maxBounces:4,temporalWeight:0});
  a.accumulateSurfaceSamples(samples);b.accumulateSurfaceSamples(samples.slice().reverse());
  a.update({bounceCount:3});b.update({bounceCount:3});
  assert.deepEqual(a.sampleRadiance([0.5,0.5,0.5]),b.sampleRadiance([0.5,0.5,0.5]));
  const smoothed=new WorldRadianceCache({cellSize:1,maxCells:8,neighborRadius:1,maxBounces:2,temporalWeight:0.5});
  smoothed.accumulateSurfaceSamples(samples);smoothed.update({bounceCount:2});
  const previous=smoothed.sampleRadiance([1.5,0.5,0.5])[0];
  smoothed.accumulateSurfaceSamples([{...samples[0],emissive:[2,0,0]},samples[1]]);
  smoothed.update({bounceCount:2});
  const next=smoothed.sampleRadiance([1.5,0.5,0.5])[0];
  assert.ok(next>previous);
  assert.ok(next<2);
});

test("radiance cache validates energy inputs, visibility and fixed capacity instead of dropping samples",()=>{
  const cache=new WorldRadianceCache({maxCells:1});
  assert.throws(()=>cache.accumulateSurfaceSamples([{position:[0,0,0],normal:[0,0,0]}]),/non-zero/);
  assert.throws(()=>cache.accumulateSurfaceSamples([{position:[0,0,0],normal:[0,1,0],albedo:[2,0,0]}]),/albedo/);
  assert.throws(()=>cache.accumulateSurfaceSamples([
    {position:[0,0,0],normal:[0,1,0]},
    {position:[2,0,0],normal:[0,1,0]}
  ]),/maxCells/);
  cache.accumulateSurfaceSamples([{position:[0,0,0],normal:[0,1,0]}]);
  assert.throws(()=>cache.update({bounceCount:2,visibilityTest:"invalid"}),/function/);
  const paired=opposingPair(0);
  assert.throws(()=>paired.update({bounceCount:2,visibilityTest:()=>2}),/visibilityTest/);
  assert.throws(()=>new WorldRadianceCache({maxBounces:9}),/maxBounces/);
});

test("radiance cache exports deterministic RGBA world volume and clears state",()=>{
  const cache=opposingPair(0);
  cache.update({bounceCount:2});
  const volume=cache.exportVolume({origin:[0,0,0],width:2,height:1,depth:1});
  assert.equal(volume.length,8);
  assert.ok(volume[0]>0&&volume[4]>0);
  assert.equal(volume[3],1);
  assert.equal(volume[7],1);
  cache.clear();
  assert.equal(cache.cells.size,0);
  assert.deepEqual(cache.sampleRadiance([0.5,0.5,0.5]),[0,0,0]);
});

test("GPU irradiance volume exports the accumulated indirect contribution from every bounce",()=>{
  const cache=opposingPair(0);
  cache.update({bounceCount:4});
  const volume=cache.exportIrradianceVolume({origin:[0,0,0],width:2,height:1,depth:1});
  assert.equal(volume.length,8);
  assert.ok(volume[0]>0,"the emissive cell receives indirect transport from the opposing surface");
  assert.ok(volume[4]>0,"the receiving cell receives the first-bounce irradiance");
  assert.equal(volume[3],1);
  assert.equal(volume[7],1);
  const oneBounce=opposingPair(0);
  oneBounce.update({bounceCount:1});
  const first=oneBounce.exportIrradianceVolume({origin:[0,0,0],width:2,height:1,depth:1});
  assert.ok(volume[0]>first[0],"later bounces must contribute to the exported irradiance field");
});


test("radiance irradiance export refuses to silently omit out-of-volume cells",()=>{
  const cache=new WorldRadianceCache({cellSize:1,maxCells:8,neighborRadius:1,maxBounces:1});
  cache.accumulateSurfaceSamples([
    {position:[0.5,0.5,0.5],normal:[0,1,0],emissive:[1,1,1]},
    {position:[40.5,0.5,0.5],normal:[0,1,0],emissive:[1,1,1]}
  ]);
  cache.update({bounceCount:1});
  assert.throws(()=>cache.exportIrradianceVolume({origin:[0,0,0],width:32,height:32,depth:32}),/outside the exported volume/);
});


test("radiance visibility queries are cached across all bounce orders in one update",()=>{
  const cache=opposingPair(0);
  let visibilityQueries=0;
  cache.update({bounceCount:4,visibilityTest:()=>{visibilityQueries++;return 1;}});
  assert.equal(visibilityQueries,2,"each directed receiver/emitter link is queried once, not once per bounce");
});


test("CPU irradiance queries require visibility and respect occlusion",()=>{
  const cache=opposingPair(0);
  cache.update({bounceCount:2});
  assert.throws(()=>cache.sampleIrradiance([1.5,0.5,0.5],[-1,0,0]),/visibilityTest/);
  const visible=cache.sampleIrradiance([1.5,0.5,0.5],[-1,0,0],()=>1);
  const blocked=cache.sampleIrradiance([1.5,0.5,0.5],[-1,0,0],()=>0);
  assert.ok(visible[0]>0);
  assert.deepEqual(blocked,[0,0,0]);
});

test("radiance cache refuses values that cannot be represented by RGBA16F",()=>{
  const cache=new WorldRadianceCache({cellSize:1,maxCells:4,neighborRadius:1,maxBounces:1});
  cache.accumulateSurfaceSamples([
    {position:[0.5,0.5,0.5],normal:[1,0,0],emissive:[1e6,0,0]},
    {position:[1.5,0.5,0.5],normal:[-1,0,0],albedo:[1,1,1]}
  ]);
  cache.update({bounceCount:1});
  assert.throws(()=>cache.exportIrradianceVolume({origin:[0,0,0],width:2,height:1,depth:1}),/RGBA16F/);
});

