import test from "node:test";
import assert from "node:assert/strict";
import {
  WaterSurfaceSimulation
} from "../engine/water-surface.js";

function create(options={}) {
  return new WaterSurfaceSimulation({size:64,worldSize:32,impactRate:180,seed:0x12345678,...options});
}

test("water field uses deterministic, periodic shallow-water propagation",()=>{
  const a=create(),b=create();
  a.addImpact(0,0,-0.9,0.8);
  b.addImpact(0,0,-0.9,0.8);
  a.update(1/30);
  b.update(1/30);
  assert.deepEqual(a.height,b.height);
  assert.deepEqual(a.velocity,b.velocity);
  assert.ok(a.height.some(value=>value!==0));
  assert.ok(a.height.some(value=>Math.abs(value)>1e-6));
  assert.ok(a.energy()>0);
  assert.equal(a.getHeightAt(-16,0),a.getHeightAt(16,0));
});

test("rain produces deterministic spatially distributed surface impacts",()=>{
  const a=create(),b=create();
  a.update(0.1,{rainIntensity:0.8,windX:2,windZ:-1});
  b.update(0.1,{rainIntensity:0.8,windX:2,windZ:-1});
  assert.equal(a.totalImpacts,b.totalImpacts);
  assert.ok(a.totalImpacts>0);
  assert.deepEqual(a.velocity,b.velocity);
  assert.ok(a.foam.some(value=>value>0));
  assert.ok(a.pendingSplashEvents.length>0);
  const direct=create();
  direct.update(1/60,{rainIntensity:0},[{x:1,z:-2,impulse:-0.8,radius:0.3}]);
  assert.equal(direct.totalImpacts,1);
  assert.ok(direct.foam.some(value=>value>0));
  const events=a.consumeSplashEvents();
  assert.ok(events.every(event=>Number.isFinite(event.x)&&Number.isFinite(event.z)));
  assert.equal(a.consumeSplashEvents().length,0);
  assert.ok(a.sampleFoamAt(0,0)>=0&&a.sampleFoamAt(0,0)<=1);
});

test("water field decays after impulses under damping",()=>{
  const sim=create({damping:2.2});
  sim.addImpact(2,-3,-0.7,0.55);
  sim.update(0.12);
  const initialEnergy=sim.energy();
  sim.update(0.5);
  assert.ok(sim.energy()<initialEnergy);
  assert.ok([...sim.height].every(Number.isFinite));
  assert.ok([...sim.velocity].every(Number.isFinite));
});

test("invalid unstable solver configuration and impact inputs fail closed",()=>{
  assert.throws(()=>new WaterSurfaceSimulation({size:63}),/power of two/);
  assert.throws(()=>new WaterSurfaceSimulation({waveSpeed:200}),/CFL stability/);
  const sim=create();
  assert.throws(()=>sim.addImpact(NaN,0),/finite/);
  assert.throws(()=>sim.addImpact(0,0,1,100),/impact radius/);
  assert.throws(()=>sim.update(-0.1),/deltaSeconds/);
  assert.throws(()=>sim.update(0.01,{rainIntensity:2}),/rainIntensity/);
});

test("height sampling is periodic, bilinear and clear resets all solver state",()=>{
  const sim=create();
  sim.addImpact(0,0,-1,0.7);
  sim.update(1/60);
  assert.equal(sim.getHeightAt(-16,0),sim.getHeightAt(16,0));
  assert.equal(sim.getHeightAt(0,-16),sim.getHeightAt(0,16));
  assert.ok(Number.isFinite(sim.getHeightAt(0,0)));
  sim.clear();
  assert.equal(sim.height.length,sim.size*sim.size);
  assert.equal(sim.getHeightAt(0,0),0);
  assert.equal(sim.totalImpacts,0);
  assert.equal(sim.foam.some(value=>value!==0),false);
  assert.equal(sim.pendingSplashEvents.length,0);
  assert.equal(sim.elapsed,0);
  assert.equal(sim.worldSize,32);
});
