import test from "node:test";
import assert from "node:assert/strict";
import { mat4Model, mat4NormalModel } from "../engine/math.js";

test("Euler model transform preserves unit basis lengths under pure rotation", () => {
  const model = mat4Model(new Float32Array(16), [2, 3, 4], 0.37, [1, 1, 1], -0.62);
  for (const column of [[0,1,2],[4,5,6],[8,9,10]]) {
    const length = Math.hypot(model[column[0]],model[column[1]],model[column[2]]);
    assert.ok(Math.abs(length-1)<1e-6);
  }
  assert.deepEqual(Array.from(model.slice(12,15)),[2,3,4]);
});

test("Euler inverse-transpose normal matrix remains perpendicular to transformed tangents", () => {
  const rotationY=0.48, rotationZ=-0.31, scale=[2.1,0.65,1.3];
  const model=mat4Model(new Float32Array(16),[0,0,0],rotationY,scale,rotationZ);
  const normal=mat4NormalModel(new Float32Array(16),rotationY,scale,rotationZ);
  const tangent=[0.6,0.8,0];
  const sourceNormal=[-0.8,0.6,0];
  const transform=(m,v)=>[
    m[0]*v[0]+m[4]*v[1]+m[8]*v[2],
    m[1]*v[0]+m[5]*v[1]+m[9]*v[2],
    m[2]*v[0]+m[6]*v[1]+m[10]*v[2]
  ];
  const transformedTangent=transform(model,tangent);
  const transformedNormal=transform(normal,sourceNormal);
  const dot=transformedTangent.reduce((sum,value,index)=>sum+value*transformedNormal[index],0);
  assert.ok(Math.abs(dot)<1e-5);
});
