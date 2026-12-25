import test from "node:test";
import assert from "node:assert/strict";
import {WaterDropletSystem} from "../engine/water-optics.js";

test("surface droplets slide along gravity tangent and inherit surface velocity",()=>{
  const system=new WaterDropletSystem({capacity:4,gravity:10,drag:0.1,detachSpeed:100,evaporationRate:0});
  const id=system.spawn({position:[0,2,0],normal:[0,0,1],surfaceVelocity:[1,0,0],radius:0.02});
  system.update(0.1);
  const drop=system.getActiveDroplets()[0];
  assert.equal(drop.id,id);
  assert.ok(drop.position[0]>0.09);
  assert.ok(drop.position[1]<2);
  assert.equal(drop.attached,true);
});

test("moving surface resolver updates world position and normal deterministically",()=>{
  const system=new WaterDropletSystem({capacity:2,evaporationRate:0,detachSpeed:100});
  system.spawn({position:[0,0,0],surfaceId:"vehicle",adhesion:1});
  system.update(0.1,{resolveSurface:(id)=>({position:[4,3,-2],normal:[0,0,2],velocity:[0,0,0]})});
  const drop=system.getActiveDroplets()[0];
  assert.deepEqual(drop.position,[4,3,-2]);
  assert.deepEqual(drop.normal,[0,0,1]);
});

test("detached droplets deposit localized momentum when crossing the water surface",()=>{
  const system=new WaterDropletSystem({capacity:2,gravity:10,drag:0.01,detachSpeed:0.1,evaporationRate:0});
  system.spawn({position:[1,0.15,2],normal:[1,0,0],velocity:[0,-2,0],adhesion:0,surfaceId:"drain"});
  system.update(0.05,{resolveSurface:()=>null,surfaceHeightAt:()=>0});
  system.update(0.1,{surfaceHeightAt:()=>0});
  const events=system.consumeDripEvents();
  assert.equal(events.length,1);
  assert.ok(events[0].impulse<0);
  assert.ok(events[0].radius>0);
  assert.equal(system.getActiveDroplets().length,0);
  assert.equal(system.consumeDripEvents().length,0);
});

test("nearby attached droplets merge while conserving volume and momentum",()=>{
  const system=new WaterDropletSystem({capacity:4,mergeDistance:0.1,evaporationRate:0,detachSpeed:100});
  system.spawn({position:[0,0,0],radius:0.02,velocity:[1,0,0]});
  system.spawn({position:[0.01,0,0],radius:0.02,velocity:[-1,0,0]});
  system.update(0);
  const [merged]=system.getActiveDroplets();
  assert.equal(system.getActiveDroplets().length,1);
  assert.ok(Math.abs(merged.radius-Math.cbrt(2*0.02**3))<1e-8);
  assert.ok(Math.abs(merged.velocity[0])<1e-8);
});

test("droplet capacity and invalid physical parameters fail explicitly",()=>{
  const limited=new WaterDropletSystem({capacity:1});
  limited.spawn({position:[0,0,0]});
  assert.throws(()=>limited.spawn({position:[1,0,0]}),/capacity/);
  const system=new WaterDropletSystem({capacity:4});
  assert.throws(()=>system.spawn({position:[0,0,0],normal:[0,0,0]}),/non-zero/);
  assert.throws(()=>system.spawn({position:[0,0,0],radius:0.5}),/radius/);
  assert.throws(()=>system.update(-0.1),/deltaSeconds/);
  system.clear();
  assert.equal(system.getActiveDroplets().length,0);
});

test("droplet merging never clips volume beyond the supported radius",()=>{
  const system=new WaterDropletSystem({capacity:4,mergeDistance:0.5,evaporationRate:0,detachSpeed:100});
  system.spawn({position:[0,0,0],radius:0.12});
  system.spawn({position:[0.01,0,0],radius:0.12});
  system.update(0);
  assert.equal(system.getActiveDroplets().length,2);
  assert.ok(system.getActiveDroplets().every(drop=>drop.radius===0.12));
});


test("droplets on differently oriented surfaces never merge across a corner",()=>{
  const system=new WaterDropletSystem({capacity:4,mergeDistance:0.5,evaporationRate:0,detachSpeed:100});
  system.spawn({position:[0,0,0],normal:[0,1,0],radius:0.02});
  system.spawn({position:[0.01,0,0],normal:[1,0,0],radius:0.02});
  system.update(0);
  assert.equal(system.getActiveDroplets().length,2);
});

