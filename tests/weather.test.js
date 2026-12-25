import test from "node:test";
import assert from "node:assert/strict";
import { createRainStreakGeometry } from "../engine/geometry.js";
import { RainSystem, RAIN_PARTICLE_COUNT, RAIN_BOTTOM } from "../engine/weather.js";
import { RenderBatcher } from "../engine/batching.js";

test("rain particles emit deterministic world-space ground-impact events",()=>{
  const geometry={vertices:new Float32Array(24),count:3};
  const a=new RainSystem(geometry,{count:256,seed:0x778899,rainIntensity:1});
  const b=new RainSystem(geometry,{count:256,seed:0x778899,rainIntensity:1});
  const camera=[2,4,-3];
  for(let i=0;i<120;i++){a.update(0.1,camera);b.update(0.1,camera);}
  const eventsA=a.consumeImpactEvents(),eventsB=b.consumeImpactEvents();
  assert.ok(eventsA.length>0);
  assert.deepEqual(eventsA,eventsB);
  assert.ok(eventsA.every(event=>Number.isFinite(event.x)&&Number.isFinite(event.z)));
  assert.equal(a.consumeImpactEvents().length,0);
});

test("rain particle simulation is deterministic for a fixed seed", () => {
  const geometry = createRainStreakGeometry();
  const a = new RainSystem(geometry, { count: 64, seed: 12345 });
  const b = new RainSystem(geometry, { count: 64, seed: 12345 });
  assert.deepEqual(a.offsets, b.offsets);
  assert.deepEqual(a.lengths, b.lengths);
  assert.equal(a.objects.length, 64);
  assert.equal(geometry.count, 24);
  for (let index = 0; index < geometry.vertices.length; index += 8) {
    const radius = Math.hypot(geometry.vertices[index], geometry.vertices[index+1], geometry.vertices[index+2]);
    assert.ok(radius <= geometry.boundsRadius + 1e-6);
  }
  assert.ok(a.objects.every(particle => particle.castShadow === false));
});

test("rain simulation follows camera space, wind drift, and particle wrap bounds", () => {
  const rain = new RainSystem(createRainStreakGeometry(), { count: 64, seed: 42 });
  const camera = [10, 5, -7];
  const initial = rain.offsets.slice();
  rain.update(0.05, camera);
  assert.ok(rain.objects.every(p => Number.isFinite(p.position[0]) && Number.isFinite(p.position[1]) && Number.isFinite(p.position[2])));
  assert.ok(rain.objects.every(p => Math.abs(p.position[0] - camera[0]) <= 25));
  assert.ok(rain.objects.every(p => Math.abs(p.position[2] - camera[2]) <= 25));
  assert.notDeepEqual(rain.offsets, initial);
  assert.ok(rain.objects.some(p => Math.abs(p.rotationZ) > 0));
});

test("rain accumulation is bounded and intensity/wind controls affect the simulation", () => {
  const rain = new RainSystem(createRainStreakGeometry(), { count: 8, seed: 99 });
  const initialOpacity = rain.objects[0].opacity;
  rain.setWeather({ rainIntensity: 1, windX: 5, windZ: -2 });
  assert.ok(rain.objects[0].opacity > initialOpacity);
  for (let i = 0; i < 600; i++) rain.update(1 / 60, [0, 4, 0]);
  assert.ok(rain.surfaceWetness > 0.4 && rain.surfaceWetness <= 1);
  rain.setWeather({ rainIntensity: 0, windX: 0, windZ: 0 });
  const beforeDrying = rain.surfaceWetness;
  rain.update(0.1, [0, 4, 0]);
  assert.ok(rain.surfaceWetness < beforeDrying);
  assert.equal(rain.objects[0].opacity, 0);
});

test("invalid rain controls and simulation inputs are rejected", () => {
  const rain = new RainSystem(createRainStreakGeometry(), { count: 2 });
  assert.throws(() => rain.setWeather({ rainIntensity: NaN }), TypeError);
  assert.throws(() => rain.update(-0.1, [0, 0, 0]), RangeError);
  assert.throws(() => rain.update(0.1, [0, Infinity, 0]), TypeError);
  assert.throws(() => new RainSystem(null), TypeError);
  assert.throws(() => new RainSystem(createRainStreakGeometry(), { count: 8193 }), RangeError);
});

test("rain streaks are rendered in one transparent instanced batch and cast no shadows", () => {
  const rain = new RainSystem(createRainStreakGeometry(), { count: 128, seed: 10 });
  const batcher = new RenderBatcher();
  const result = batcher.build(rain.objects, 0, [0, 0, 0], rain.objects);
  assert.equal(result.colorBatches.length, 1);
  assert.equal(result.colorBatches[0].instanceCount, 128);
  assert.equal(result.colorBatches[0].transparent, true);
  assert.equal(result.shadowBatches.length, 0);
  assert.equal(result.colorBatches[0].instanceData.length, 128 * 32);
});

test("rain impacts are emitted at the sampled moving water surface, not a camera-relative floor",()=>{
  const rain=new RainSystem(createRainStreakGeometry(),{count:1,seed:0xabc123,rainIntensity:1});
  rain.offsets[0]=0;
  rain.offsets[1]=1;
  rain.offsets[2]=0;
  rain.offsets[3]=10;
  rain.setWeather({rainIntensity:1,windX:0,windZ:0});
  rain.update(0,[0,0,0],()=>0);
  rain.update(0.1,[0,0,0],()=>0);
  const impacts=rain.consumeImpactEvents();
  assert.equal(impacts.length,1);
  assert.equal(impacts[0].surface,"water");
  assert.ok(Math.abs(impacts[0].x)<1e-6&&Math.abs(impacts[0].z)<1e-6);
  assert.ok(rain.offsets[1]>RAIN_BOTTOM);
});

test("rain waits for a distant water plane and ignores non-water regions",()=>{
  const rain=new RainSystem(createRainStreakGeometry(),{count:1,seed:0xabc124,rainIntensity:1});
  rain.offsets[0]=0;rain.offsets[1]=0;rain.offsets[2]=0;rain.offsets[3]=15;
  rain.update(0,[0,10,0],()=>0);
  rain.update(0.1,[0,10,0],()=>0);
  assert.equal(rain.consumeImpactEvents().length,0);
  rain.offsets[1]=-5.1;
  rain.update(0.1,[100,10,100],()=>null);
  assert.equal(rain.consumeImpactEvents().length,0);
});

test("rain surface sampler rejects invalid contracts",()=>{
  const rain=new RainSystem(createRainStreakGeometry(),{count:1});
  assert.throws(()=>rain.update(0,[0,0,0],{}),/function or null/);
  assert.throws(()=>rain.update(0,[0,0,0],()=>NaN),/finite height or null/);
});

test("camera teleports cannot fabricate rain-water collision events",()=>{
  const rain=new RainSystem(createRainStreakGeometry(),{count:1,seed:0xabc125,rainIntensity:1});
  rain.offsets[0]=0;rain.offsets[1]=1;rain.offsets[2]=0;rain.offsets[3]=10;
  rain.setWeather({rainIntensity:1,windX:0,windZ:0});
  rain.update(0,[0,0,0],()=>0);
  rain.update(0.1,[0,-10,0],()=>0);
  assert.equal(rain.consumeImpactEvents().length,0);
});
