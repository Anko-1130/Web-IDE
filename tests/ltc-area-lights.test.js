import test from "node:test";
import assert from "node:assert/strict";
import {getLTCTables,LTC_TABLE_SIZE} from "../engine/ltc-tables.js";
import {
  validateAreaLight,buildRectAreaLightCorners,clipPolygonToHorizon,integrateLtcPolygon
} from "../engine/ltc-area-lights.js";

function halfToFloat(value){
  const sign=(value&0x8000)?-1:1;
  const exponent=(value>>>10)&0x1f;
  const mantissa=value&0x3ff;
  if(exponent===0) return sign*Math.pow(2,-14)*(mantissa/1024);
  if(exponent===31) return mantissa===0?sign*Infinity:NaN;
  return sign*Math.pow(2,exponent-15)*(1+mantissa/1024);
}

test("fitted LTC tables decode to complete finite 64x64 RGBA half-float payloads",()=>{
  const tables=getLTCTables();
  assert.equal(LTC_TABLE_SIZE,64);
  assert.equal(tables.matrix.length,64*64*4);
  assert.equal(tables.amplitude.length,64*64*4);
  assert.equal(halfToFloat(tables.matrix[0]),1);
  assert.ok(Math.abs(halfToFloat(tables.matrix[3])-0.00002)<1e-7);
  assert.equal(halfToFloat(tables.amplitude[0]),1);
  for(const value of tables.matrix) assert.ok(Number.isFinite(halfToFloat(value)));
  for(const value of tables.amplitude){
    const decoded=halfToFloat(value);
    assert.ok(Number.isFinite(decoded)&&decoded>=0&&decoded<=1.001);
  }
  assert.equal(getLTCTables(),tables);
});

test("rectangular LTC area lights validate orthogonal finite half axes",()=>{
  const light=validateAreaLight({
    position:[1,2,3],halfAxisX:[2,0,0],halfAxisY:[0,0,1],
    color:[1,0.8,0.6],intensity:40,twoSided:true
  });
  assert.equal(light.intensity,40);
  assert.equal(light.twoSided,true);
  assert.deepEqual(buildRectAreaLightCorners(light),[
    [-1,2,2],[3,2,2],[3,2,4],[-1,2,4]
  ]);
  assert.throws(()=>validateAreaLight({position:[0,0,0],halfAxisX:[1,0,0],halfAxisY:[1,1,0]}),/orthogonal/);
  assert.throws(()=>validateAreaLight({position:[0,0,0],halfAxisX:[0,0,0],halfAxisY:[0,1,0]}),/non-zero/);
  assert.throws(()=>validateAreaLight({position:[0,0,0],halfAxisX:[1,0,0],halfAxisY:[0,1,0],intensity:-1}),/non-negative/);
});

test("LTC horizon clipping handles fully visible, hidden and partially clipped quads",()=>{
  const fullyVisible=[[-1,-1,1],[1,-1,1],[1,1,1],[-1,1,1]];
  const fullyHidden=[[-1,-1,-1],[1,-1,-1],[1,1,-1],[-1,1,-1]];
  const oneVisible=[[-1,-1,1],[1,-1,-1],[1,1,-1],[-1,1,-1]];
  const threeVisible=[[-1,-1,1],[1,-1,1],[1,1,1],[-1,1,-1]];
  assert.equal(clipPolygonToHorizon(fullyVisible).length,4);
  assert.equal(clipPolygonToHorizon(fullyHidden).length,0);
  assert.equal(clipPolygonToHorizon(oneVisible).length,3);
  assert.equal(clipPolygonToHorizon(threeVisible).length,5);
  assert.equal(integrateLtcPolygon(fullyHidden),0);
  assert.ok(integrateLtcPolygon(fullyVisible)>0);
});

test("LTC analytic edge integral preserves one-sided winding and two-sided energy",()=>{
  const ccw=[[-1,-1,1],[1,-1,1],[1,1,1],[-1,1,1]];
  const reversed=ccw.slice().reverse();
  const front=integrateLtcPolygon(ccw);
  const back=integrateLtcPolygon(reversed);
  assert.ok(front>0);
  assert.equal(back,0);
  assert.ok(integrateLtcPolygon(reversed,{twoSided:true})>0);
});
