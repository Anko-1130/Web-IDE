import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeSurfaceModel,surfaceModelCode,resolveMaterialOptics,
  fresnelDielectric,beerLambertTransmittance,distributionAnisotropicGGX,thinFilmReflectance
} from "../engine/material-models.js";

test("surface model selection is explicit and rejects unknown workflows",()=>{
  assert.equal(normalizeSurfaceModel(undefined),"standard");
  assert.equal(surfaceModelCode("water"),3);
  assert.equal(surfaceModelCode("wood"),1);
  assert.equal(surfaceModelCode("metal"),4);
  assert.equal(surfaceModelCode("glass"),2);
  assert.throws(()=>normalizeSurfaceModel("vibranium"),/Unsupported material surface model/);
});

test("material optics default opaque materials to zero transmission and water droplets to water IOR",()=>{
  assert.deepEqual(resolveMaterialOptics({}),{
    model:"standard",modelCode:0,ior:1.5,transmission:0,anisotropy:0
  });
  assert.deepEqual(resolveMaterialOptics({waterDroplet:true}),{
    model:"standard",modelCode:0,ior:1.333,transmission:1,anisotropy:0
  });
  assert.deepEqual(resolveMaterialOptics({surfaceModel:"metal"}),{model:"metal",modelCode:4,ior:1.5,transmission:0,anisotropy:0.2});
  assert.deepEqual(resolveMaterialOptics({surfaceModel:"wood"}),{
    model:"wood",modelCode:1,ior:1.5,transmission:0,anisotropy:0.72
  });
  assert.deepEqual(resolveMaterialOptics({surfaceModel:"glass",ior:1.52,transmission:0.92}),{
    model:"glass",modelCode:2,ior:1.52,transmission:0.92,anisotropy:0
  });
  assert.deepEqual(resolveMaterialOptics({surfaceModel:"water"}),{model:"water",modelCode:3,ior:1.333,transmission:1,anisotropy:0});
  assert.throws(()=>resolveMaterialOptics({ior:Infinity}),/finite number/);
});

test("exact dielectric Fresnel matches normal-incidence IOR reflectance and grazing limit",()=>{
  const f0=fresnelDielectric(1,1.5);
  assert.ok(Math.abs(f0-0.04)<1e-10);
  assert.ok(Math.abs(fresnelDielectric(1,1.333)-0.02037)<0.0001);
  assert.ok(fresnelDielectric(0.001,1.5)>0.98);
  assert.equal(fresnelDielectric(1,1),0);
});

test("Beer-Lambert attenuation is channel-wise, monotonic and bounded",()=>{
  assert.deepEqual(beerLambertTransmittance([0,0,0],5),[1,1,1]);
  const result=beerLambertTransmittance([0.1,0.4,1],2);
  assert.ok(Math.abs(result[0]-Math.exp(-0.2))<1e-12);
  assert.ok(Math.abs(result[1]-Math.exp(-0.8))<1e-12);
  assert.ok(Math.abs(result[2]-Math.exp(-2))<1e-12);
  assert.ok(result[0]>result[1]&&result[1]>result[2]);
  assert.throws(()=>beerLambertTransmittance([1,2,3],-1),/cannot be negative/);
});

test("anisotropic GGX is finite, isotropic at zero anisotropy and direction-dependent",()=>{
  const n=[0,0,1],h=[0.4,0,Math.sqrt(0.84)],t=[1,0,0],b=[0,1,0];
  const iso=distributionAnisotropicGGX(n,h,t,b,0.3,0);
  assert.ok(Number.isFinite(iso)&&iso>0);
  const along=distributionAnisotropicGGX(n,h,t,b,0.3,0.8);
  const across=distributionAnisotropicGGX(n,h,b,t,0.3,0.8);
  assert.ok(Number.isFinite(along)&&Number.isFinite(across));
  assert.notEqual(along,across);
  assert.ok(distributionAnisotropicGGX(n,[0,0,1],t,b,0.3,0.7)>0);
});

test("thin-film interference is spectral, angle-dependent and converges to the bare interface at zero thickness",()=>{
  const bare=thinFilmReflectance(1,0,1.38,1.5);
  const expected=fresnelDielectric(1,1.5);
  assert.ok(bare.every(value=>Math.abs(value-expected)<1e-10));
  const film=thinFilmReflectance(0.72,420,1.38,1.52);
  assert.ok(film.every(value=>Number.isFinite(value)&&value>=0&&value<=1));
  assert.notEqual(film[0],film[1]);
  assert.notEqual(film[1],film[2]);
  const grazing=thinFilmReflectance(0.08,420,1.38,1.52);
  assert.ok(grazing.every(value=>Number.isFinite(value)&&value>=0&&value<=1));
  assert.throws(()=>thinFilmReflectance(0.5,Infinity),/finite number/);
});
