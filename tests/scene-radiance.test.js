import test from "node:test";
import assert from "node:assert/strict";
import { createPlane } from "../engine/geometry.js";
import { buildSceneRadianceInputs } from "../engine/scene-radiance.js";
import { WorldRadianceCache } from "../engine/radiance-cache.js";

function planeObject(name,position,rotationZ,color=[0.7,0.7,0.7]){
  return {
    name,
    geometry:createPlane(8),
    position,
    rotationZ,
    scale:[1,1,1],
    color,
    metalness:0,
    roughness:0.7,
    opacity:1
  };
}

test("scene GI generates bounded world-space surface samples and direct illumination",()=>{
  const floor=planeObject("floor",[0,0,0],0,[0.5,0.6,0.7]);
  const scene={
    objects:[floor],
    lightDirection:[0,-1,0],
    environmentTop:[0.2,0.3,0.4],
    environmentBottom:[0.1,0.1,0.1],
    lights:[]
  };
  const inputs=buildSceneRadianceInputs(scene,{
    origin:[-4,-4,-4],volumeSize:8,maxSamples:96
  });
  assert.equal(inputs.sampleCount,96);
  assert.ok(inputs.triangleCount>=2);
  assert.ok(inputs.clippedTriangleCount>=2);
  assert.ok(inputs.totalSurfaceArea>0);
  assert.ok(inputs.samples.every(sample=>
    sample.position.every(Number.isFinite)&&
    sample.normal.every(Number.isFinite)&&
    sample.albedo.every(value=>value>=0&&value<=1)&&
    sample.directIrradiance.every(value=>Number.isFinite(value)&&value>=0)
  ));
  assert.ok(inputs.samples.some(sample=>sample.normal[1]>0.9&&sample.directIrradiance[1]>0),
    "upward-facing samples receive the scene's directional and environment irradiance");
});

test("scene GI BVH visibility blocks a ray crossing an opaque wall",()=>{
  const floor=planeObject("floor",[0,0,0],0);
  const wall=planeObject("wall",[0,2,0],Math.PI/2,[0.7,0.7,0.7]);
  const scene={objects:[floor,wall],lightDirection:[0,-1,0],lights:[]};
  const inputs=buildSceneRadianceInputs(scene,{
    origin:[-4,-4,-4],volumeSize:8,maxSamples:96
  });
  const visible=inputs.visibilityTest(
    [-1,0.5,0],[1,0.5,0],
    {normal:[1,0,0]},{normal:[-1,0,0]}
  );
  assert.equal(visible,0,"the world-space BVH must reject inter-surface transport through the wall");
  assert.equal(inputs.visibilityTest(
    [-1,0.5,3],[1,0.5,3],
    {normal:[1,0,0]},{normal:[-1,0,0]}
  ),1,"a segment outside the wall bounds remains visible");
});

test("scene GI excludes transparent, unlit and engine-owned transient geometry as receivers",()=>{
  const opaque=planeObject("opaque",[0,0,0],0);
  const transparent={...planeObject("transparent",[0,1,0],0),opacity:0.5};
  const unlit={...planeObject("unlit",[0,2,0],0),unlit:true};
  const transient={...planeObject("transient",[0,3,0],0),webideSystemObject:true};
  const scene={objects:[opaque,transparent,unlit,transient],lightDirection:[0,-1,0],lights:[]};
  const inputs=buildSceneRadianceInputs(scene,{
    origin:[-4,-4,-4],volumeSize:8,maxSamples:64
  });
  assert.equal(inputs.sampleCount,64);
  assert.ok(inputs.samples.every(sample=>sample.albedo[0]===0.8),
    "only the default opaque receiver should contribute GI samples");
});

test("scene GI inputs feed the multi-bounce cache without an external visibility callback",()=>{
  const floor=planeObject("floor",[0,0,0],0,[0.4,0.5,0.6]);
  const emitter={
    geometry:createPlane(2),
    position:[0,1,0],
    rotationZ:Math.PI,
    scale:[1,1,1],
    color:[0,0,0],
    metalness:0,
    roughness:1,
    emissiveColor:[1,0.3,0.1],
    emissiveIntensity:2
  };
  const scene={objects:[floor,emitter],lightDirection:[0,-1,0],lights:[]};
  const inputs=buildSceneRadianceInputs(scene,{
    origin:[-4,-4,-4],volumeSize:8,maxSamples:128
  });
  const cache=new WorldRadianceCache({
    cellSize:1,maxCells:2048,neighborRadius:1,maxBounces:4,temporalWeight:0
  });
  assert.doesNotThrow(()=>cache.accumulateSurfaceSamples(inputs.samples));
  assert.doesNotThrow(()=>cache.update({
    bounceCount:4,
    visibilityTest:inputs.visibilityTest,
    temporalWeight:0
  }));
  const volume=cache.exportIrradianceVolume({
    origin:[-4,-4,-4],width:8,height:8,depth:8
  });
  assert.ok(volume.some(value=>value>0),
    "generated irradiance must propagate into the exported volume");
  assert.ok(volume.every(Number.isFinite));
});
