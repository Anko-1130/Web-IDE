import test from "node:test";
import assert from "node:assert/strict";
import {boxProjectReflectionDirection,validateReflectionProbe,validateReflectionProbes} from "../engine/reflection-probes.js";
const probe={position:[0,1,0],boundsMin:[-2,0,-2],boundsMax:[2,3,2],intensity:0.9,fadeDistance:0.5};

test("box projection computes the correct exit plane and corrected probe direction",()=>{
  const result=boxProjectReflectionDirection([1,1,0],[1,0,0],probe);
  assert.ok(result);
  assert.equal(result.hit[0],2);
  assert.equal(result.exitDistance,1);
  assert.ok(result.direction[0]>0.8);
  assert.ok(Math.abs(result.direction[1])<1e-6);
  assert.ok(result.weight>0);
});
test("box projection rejects points outside the influence bounds",()=>{
  assert.equal(boxProjectReflectionDirection([3,1,0],[1,0,0],probe),null);
});
test("box projection handles directions parallel to box axes",()=>{
  const result=boxProjectReflectionDirection([0,1,0],[0,0,1],probe);
  assert.ok(result);
  assert.equal(result.hit[2],2);
  assert.ok(result.direction.every(Number.isFinite));
});
test("invalid boxes and zero directions fail safely",()=>{
  assert.throws(()=>validateReflectionProbe({...probe,boundsMax:[-2,3,2]}),/positive extent/);
  assert.throws(()=>validateReflectionProbe({...probe,position:[9,1,0]}),/inside/);
  assert.throws(()=>validateReflectionProbe({...probe,fadeDistance:0}),/fadeDistance/);
  assert.equal(boxProjectReflectionDirection([0,1,0],[0,0,0],probe),null);
  assert.throws(()=>boxProjectReflectionDirection([NaN,1,0],[1,0,0],probe),/finite/);
});


function makePrefiltered(size=2){
  const levels=[];
  for(let mip=0;mip<=Math.floor(Math.log2(size));mip++){
    const mipSize=Math.max(1,size>>mip);
    const faces=Array.from({length:6},(_,face)=>{
      const data=new Float32Array(mipSize*mipSize*4);
      for(let pixel=0;pixel<mipSize*mipSize;pixel++){
        data[pixel*4]=face/6;
        data[pixel*4+1]=mip/4;
        data[pixel*4+2]=0.25;
        data[pixel*4+3]=1;
      }
      return data;
    });
    levels.push({size:mipSize,roughness:mip/Math.max(1,Math.floor(Math.log2(size))),faces});
  }
  return levels;
}
const probeWithCube={...probe,prefiltered:makePrefiltered()};

test("independent reflection probes retain validated cubemap mip data",()=>{
  const result=validateReflectionProbes([probeWithCube,{...probe,position:[0,1.5,0],prefiltered:makePrefiltered()}]);
  assert.equal(result.length,2);
  assert.equal(result[0].prefiltered.length,2);
  assert.equal(result[0].prefiltered[0].faces.length,6);
  assert.equal(result[1].prefiltered[1].size,1);
  assert.equal(result[0].prefiltered[0].faces[4][3],1);
});

test("reflection probe arrays reject incompatible and malformed cubemap resources",()=>{
  assert.throws(()=>validateReflectionProbes([probe]),/prefiltered cubemap/);
  assert.throws(()=>validateReflectionProbes([probeWithCube,{...probeWithCube,prefiltered:makePrefiltered(4)}]),/mip count|incompatible/);
  const malformed=makePrefiltered();
  malformed[0].faces[0]=new Float32Array(4);
  assert.throws(()=>validateReflectionProbes([{...probe,prefiltered:malformed}]),/RGBA Float32Array/);
  const nonFinite=makePrefiltered();
  nonFinite[0].faces[0][0]=NaN;
  assert.throws(()=>validateReflectionProbes([{...probe,prefiltered:nonFinite}]),/finite/);
});


test("reflection probe validation rejects atlas memory exhaustion before reading cubemap pixels",()=>{
  const baseSize=8192;
  const mipCount=Math.floor(Math.log2(baseSize))+1;
  const prefiltered=Array.from({length:mipCount},(_,mip)=>({
    size:Math.max(1,baseSize>>mip),
    faces:Array.from({length:6},()=>new Float32Array(0))
  }));
  assert.throws(()=>validateReflectionProbes([{...probe,prefiltered}]),/256 MiB memory budget/);
});
