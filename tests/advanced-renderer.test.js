import test from "node:test";
import assert from "node:assert/strict";
import { parseRadianceHDR, parseRadianceHDRAsync, prefilterRadianceHDR } from "../engine/hdr-environment.js";
import { buildDirectionalCascades } from "../engine/shadow-cascades.js";
import { selectGeometryLOD } from "../engine/lod.js";
import { RenderBatcher } from "../engine/batching.js";
import { floatToHalf } from "../engine/half-float.js";
import { getPostProcessSettings, estimateRenderTargetBytes } from "../engine/post-processing.js";
import { TextureStreamManager } from "../engine/texture-streaming.js";
import { WebGPUBackend } from "../engine/webgpu-backend.js";
import { createDefaultScene } from "../engine/scene.js";
import { getLTCTables } from "../engine/ltc-tables.js";
import { getPostProcessSettings, normalizeColorGrading } from "../engine/post-processing.js";

function makeHdr(width, height, pixels, rle = false) {
  const header = new TextEncoder().encode(
    "#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y " + height + " +X " + width + "\n"
  );
  const data = rle
    ? new Uint8Array([2,2,(width>>8)&255,width&255,...pixels.flatMap(channel=>[128+width,channel])])
    : new Uint8Array(pixels);
  const result = new Uint8Array(header.length + data.length);
  result.set(header,0);
  result.set(data,header.length);
  return result.buffer;
}

test("Radiance HDR flat RGBE decoding preserves linear radiance", () => {
  const hdr = parseRadianceHDR(makeHdr(2,1,[128,64,32,129,64,32,16,128]));
  assert.equal(hdr.width,2);
  assert.equal(hdr.height,1);
  assert.ok(Math.abs(hdr.data[0]-1)<1e-6);
  assert.ok(Math.abs(hdr.data[1]-0.5)<1e-6);
  assert.ok(Math.abs(hdr.data[2]-0.25)<1e-6);
  assert.ok(Math.abs(hdr.data[3]-0.25)<1e-6);
});

test("Radiance HDR scanline RLE decoding handles repeated channels", () => {
  const hdr = parseRadianceHDR(makeHdr(8,1,[128,64,32,129],true));
  for(let x=0;x<8;x++){
    const offset=x*3;
    assert.ok(Math.abs(hdr.data[offset]-1)<1e-6);
    assert.ok(Math.abs(hdr.data[offset+1]-0.5)<1e-6);
    assert.ok(Math.abs(hdr.data[offset+2]-0.25)<1e-6);
  }
});

test("HDR prefilter creates six irradiance faces and a complete GGX mip chain", async () => {
  const hdr=parseRadianceHDR(makeHdr(2,1,[128,64,32,129,64,32,16,128]));
  const result=await prefilterRadianceHDR(hdr,{
    environmentSize:2,irradianceSize:1,prefilterSize:4,
    diffuseSamples:4,specularSamples:4
  });
  assert.equal(result.environment.faces.length,6);
  assert.equal(result.irradiance.faces.length,6);
  assert.equal(result.prefiltered.length,3);
  assert.deepEqual(result.prefiltered.map(level=>level.size),[4,2,1]);
  for(const face of result.prefiltered[0].faces) assert.ok(face.every(Number.isFinite));
});

test("cascade splits are increasing and all light matrices are finite", () => {
  const camera={position:[0,4,12],target:[0,1,0]};
  const cascades=buildDirectionalCascades(camera,16/9,[-0.45,-0.82,-0.34],{near:0.08,far:180,resolution:1024});
  assert.equal(cascades.count,3);
  assert.equal(cascades.matrices.length,3);
  assert.ok(cascades.splits[0]<cascades.splits[1]);
  assert.ok(cascades.splits[1]<cascades.splits[2]);
  assert.ok(cascades.splits[2]<cascades.splits[3]);
  for(const matrix of cascades.matrices) assert.ok(matrix.every(Number.isFinite));
});

test("screen-space LOD uses hysteresis to avoid threshold oscillation", () => {
  const high={vertices:new Float32Array(8),count:1,topology:"triangle-list",boundsRadius:1};
  const low={vertices:new Float32Array(8),count:1,topology:"triangle-list",boundsRadius:1};
  const object={
    geometry:high,lodLevels:[
      {geometry:high,minProjectedPixels:10},
      {geometry:low,minProjectedPixels:0}
    ],
    position:[0,0,0],scale:[1,1,1],_lodIndex:0
  };
  const camera=[0,0,10];
  const nearThreshold=selectGeometryLOD(object,camera,100,1);
  assert.equal(nearThreshold,high);
  const far=selectGeometryLOD(object,[0,0,18],100,1);
  assert.equal(far,low);
  const returningNear=selectGeometryLOD(object,[0,0,10],100,1);
  assert.equal(returningNear,low);
  const clearlyNear=selectGeometryLOD(object,[0,0,6],100,1);
  assert.equal(clearlyNear,high);
});

test("opaque meshes batch by geometry and material while transparency stays sortable", () => {
  const geometry={vertices:new Float32Array(24),count:3,topology:"triangle-list",boundsRadius:1};
  const create=(color,opacity=1,x=0)=>({
    geometry,position:[x,0,0],scale:[1,1,1],color,metalness:0.2,roughness:0.6,opacity
  });
  const objects=[
    create([0.2,0.4,0.6],1,-1),
    create([0.2,0.4,0.6],1,1),
    create([0.8,0.2,0.1],1,2),
    create([0.2,0.4,0.6],0.4,3)
  ];
  const batcher=new RenderBatcher();
  const result=batcher.build(objects,1,[0,0,10],objects);
  assert.equal(result.colorBatches.length,3);
  const shared=result.colorBatches.find(batch=>batch.instanceCount===2);
  assert.ok(shared);
  assert.equal(shared.geometry,geometry);
  assert.equal(shared.drawDistance,0,"opaque batches do not calculate transparent sort distance");
  assert.equal(result.shadowBatches.reduce((sum,batch)=>sum+batch.instanceCount,0),4);
  assert.equal(result.shadowBatches.length,1,"shadow casters with shared geometry batch regardless of material");
  assert.equal(shared.instanceData.length>=64,true);
  const sameResult=batcher.build(objects,2,[0,0,10],objects);
  assert.equal(sameResult,result,"batch result containers are reused across frames");
});

test("half-float conversion returns standard binary16 representations", () => {
  assert.equal(floatToHalf(0),0x0000);
  assert.equal(floatToHalf(1),0x3c00);
  assert.equal(floatToHalf(-2),0xc000);
  assert.equal(floatToHalf(65504),0x7bff);
  assert.equal(floatToHalf(Infinity),0x7c00);
});

test("rendering settings remain visually invariant regardless of device profile input", () => {
  const baseline=getPostProcessSettings();
  for(const profile of ["Mobile","Balanced","High","Ultra","Auto",null]) {
    assert.deepEqual(getPostProcessSettings(profile,0.55),baseline);
  }
  assert.equal(baseline.renderScale,1);
  assert.ok(baseline.ssaoIntensity>0);
  assert.ok(baseline.bloomIntensity>0);
  assert.ok(baseline.dofIntensity>0);
  assert.ok(estimateRenderTargetBytes(1920,1080,{hdr:true,bloom:true})>
    estimateRenderTargetBytes(1920,1080,{hdr:false,bloom:false}));
});

test("WebGPU resource retirement waits for submitted queue work", async () => {
  let complete;
  let destroyed = false;
  const queueDone = new Promise(resolve => { complete = resolve; });
  const backend = Object.create(WebGPUBackend.prototype);
  backend.device = { queue: { onSubmittedWorkDone: () => queueDone } };
  backend.retireResource({ destroy() { destroyed = true; } });
  assert.equal(destroyed, false, "resource must remain alive while queue work is pending");
  complete();
  await queueDone;
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(destroyed, true, "resource is destroyed after queue completion");
});

test("texture streaming enforces a resident memory budget and detaches evicted GPU assets", async () => {
  const previousFetch = globalThis.fetch;
  const previousBitmap = globalThis.createImageBitmap;
  const disposed = [];
  const detached = [];
  globalThis.fetch = async () => ({ ok: true, blob: async () => ({ size: 16 }) });
  globalThis.createImageBitmap = async () => ({ width: 2, height: 2, close() {} });
  const manager = new TextureStreamManager({
    maxConcurrent: 1,
    maxBytes: 60,
    upload: async entry => ({
      id: entry.id,
      dispose() { disposed.push(entry.id); }
    }),
    onEvict: id => detached.push(id)
  });
  try {
    await manager.request("first", "first.png");
    await manager.request("second", "second.png");
    assert.equal(manager.usedBytes, 38);
    assert.deepEqual(detached, ["first"]);
    assert.deepEqual(disposed, ["first"]);
    manager.dispose();
    assert.equal(manager.usedBytes, 0);
    assert.deepEqual(detached, ["first", "second"]);
    assert.deepEqual(disposed, ["first", "second"]);
  } finally {
    manager.dispose();
    if (previousFetch) globalThis.fetch = previousFetch;
    else delete globalThis.fetch;
    if (previousBitmap) globalThis.createImageBitmap = previousBitmap;
    else delete globalThis.createImageBitmap;
  }
});

test("queued texture requests reject immediately when the manager is disposed", async () => {
  const manager = new TextureStreamManager({ maxConcurrent: 0 });
  const pending = manager.request("queued", "never-fetched.png");
  manager.dispose();
  await assert.rejects(pending, error => error.name === "AbortError");
});

test("asynchronous HDR parsing matches the synchronous decoder and honors cancellation", async () => {
  const buffer=makeHdr(2,1,[128,64,32,129,64,32,16,128]);
  const sync=parseRadianceHDR(buffer);
  const asyncResult=await parseRadianceHDRAsync(buffer,{yieldRows:1});
  assert.deepEqual(Array.from(asyncResult.data),Array.from(sync.data));
  const controller=new AbortController();
  controller.abort();
  await assert.rejects(parseRadianceHDRAsync(buffer,{signal:controller.signal}),error=>error.name==="AbortError");
});

test("HDR parser rejects inputs beyond its decoded-memory budget before allocation", () => {
  const header=new TextEncoder().encode(["#?RADIANCE","FORMAT=32-bit_rle_rgbe","","-Y 4096 +X 4096",""].join(String.fromCharCode(10)));
  assert.throws(()=>parseRadianceHDR(header.buffer),/safe decode budget/);
});

test("default scene keeps full authored geometry without runtime LOD variants", () => {
  const scene=createDefaultScene();
  const sphere=scene.objects.find(object=>object.name==="Pearl Sphere");
  assert.ok(sphere);
  assert.equal(sphere.geometry.count,56*36*6);
  assert.equal(sphere.lodLevels,undefined);
});

test("material batching separates distinct optical models and reuses identical wood and glass surfaces",()=>{
  const geometry={vertices:new Float32Array(24),count:3,topology:"triangle-list",boundsRadius:1};
  const common={geometry,position:[0,0,0],scale:[1,1,1],color:[0.7,0.5,0.3],metalness:0,roughness:0.3};
  const woodA={...common,surfaceModel:"wood",anisotropy:0.72,ior:1.5,transmission:0};
  const woodB={...common,surfaceModel:"wood",anisotropy:0.72,ior:1.5,transmission:0};
  const glass={...common,surfaceModel:"glass",anisotropy:0,ior:1.52,transmission:0.96};
  const water={...common,surfaceModel:"water",anisotropy:0,ior:1.333,transmission:1};
  const metal={...common,surfaceModel:"metal",metalness:1,anisotropy:0.2,ior:1.5,transmission:0};
  const batcher=new RenderBatcher();
  const result=batcher.build([woodA,woodB,glass,water,metal],1,[0,0,8],[woodA,woodB,glass,water,metal]);
  assert.equal(result.colorBatches.length,4);
  assert.equal(result.colorBatches.find(batch=>batch.instanceCount===2).material,woodA);
});

function halfToFloat(value){
  const sign=(value&0x8000)?-1:1;
  const exponent=(value>>>10)&0x1f;
  const mantissa=value&0x3ff;
  if(exponent===0)return sign*Math.pow(2,-14)*(mantissa/1024);
  if(exponent===31)return mantissa===0?sign*Infinity:NaN;
  return sign*Math.pow(2,exponent-15)*(1+mantissa/1024);
}

test("LTC amplitude texture also carries finite split-sum GGX BRDF scale and bias",()=>{
  const {amplitude}=getLTCTables();
  assert.equal(amplitude.length,64*64*4);
  for(const y of [0,8,24,40,63]){
    for(const x of [0,8,24,40,63]){
      const offset=(y*64+x)*4;
      const scale=halfToFloat(amplitude[offset+2]);
      const bias=halfToFloat(amplitude[offset+3]);
      assert.ok(Number.isFinite(scale)&&scale>=0&&scale<=1.01);
      assert.ok(Number.isFinite(bias)&&bias>=0&&bias<=0.9);
    }
  }
  assert.ok(halfToFloat(amplitude[(32*64+32)*4+2])>0,
    "the integrated specular scale term must not be an empty placeholder");
});


test("color grading defaults are neutral and all artist controls are bounded",()=>{
  const defaults=normalizeColorGrading();
  assert.deepEqual(defaults,{
    lift:[0,0,0],gamma:[1,1,1],gain:[1,1,1],
    saturation:1,contrast:1,temperature:0
  });
  const settings=normalizeColorGrading({
    lift:[-5,0.25,5],gamma:[0,1,8],gain:[-1,2,8],
    saturation:5,contrast:-1,temperature:3
  });
  assert.deepEqual(settings,{
    lift:[-1,0.25,1],gamma:[0.1,1,4],gain:[0,2,4],
    saturation:2,contrast:0,temperature:1
  });
  assert.throws(()=>normalizeColorGrading({lift:[0,NaN,0]}),/finite/);
  assert.throws(()=>normalizeColorGrading({gamma:[1,1]}),/three components/);
  assert.deepEqual(getPostProcessSettings().colorGrading,defaults);
});
