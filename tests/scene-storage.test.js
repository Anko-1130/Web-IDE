import test from "node:test";
import assert from "node:assert/strict";
import { serializeScene, deserializeScene } from "../engine/scene-storage.js";

const object=(name,id,position=[0,0,0])=>({
  name,webIDEId:id,position:[...position],rotation:[0,0,0],scale:[1,1,1],
  color:[0.5,0.6,0.7],emissiveColor:[0.1,0.2,0.3],emissiveIntensity:2,
  metalness:0.3,roughness:0.4,normalMap:"normal-1",metallicRoughnessMap:"mr-1",
  emissiveMap:"emissive-1",occlusionMap:"ao-1",normalScale:0.8,occlusionStrength:0.65,
  scriptName:"Controller.ts",scriptSource:"class Controller extends Component {}"
});

test("scene serialization preserves deep hierarchy, transforms, material maps, scripts and geometry",()=>{
  const root=object("Root","root",[5,0,0]);
  const middle=object("Middle","middle",[0,2,0]);
  const leaf=object("Leaf","leaf",[0,0,3]);
  middle.parent=root;
  leaf.parent=middle;
  leaf.geometry={
    name:"triangle",
    vertices:new Float32Array([
      0,0,0, 0,0,1, 0,0,
      1,0,0, 0,0,1, 1,0,
      0,1,0, 0,0,1, 0,1
    ]),
    count:3,topology:"triangle-list",boundsRadius:1
  };
  const scene={objects:[root,middle,leaf],lightDirection:[-0.4,-0.8,-0.2],
    environmentTop:[0.2,0.3,0.4],environmentBottom:[0.05,0.06,0.07],
    fogColor:[0.1,0.12,0.15],fogDensity:0.007,environmentIntensity:0.85};
  const snapshot=serializeScene(scene);
  const restored=deserializeScene(snapshot);
  assert.equal(restored.length,3);
  assert.equal(restored[1].parent,restored[0]);
  assert.equal(restored[2].parent,restored[1]);
  assert.deepEqual(restored[2].normalMap,"normal-1");
  assert.deepEqual(restored[2].metallicRoughnessMap,"mr-1");
  assert.deepEqual(restored[2].emissiveMap,"emissive-1");
  assert.deepEqual(restored[2].occlusionMap,"ao-1");
  assert.equal(restored[2].normalScale,0.8);
  assert.equal(restored[2].occlusionStrength,0.65);
  assert.equal(restored[2].scriptName,"Controller.ts");
  assert.equal(restored[2].scriptSource,"class Controller extends Component {}");
  assert.equal(restored[2].geometry.count,3);
  assert.ok(restored[2].geometry.vertices instanceof Float32Array);
  assert.deepEqual(restored[2].geometry.vertices,leaf.geometry.vertices);
  assert.deepEqual(restored.sceneSettings.lightDirection,[-0.4,-0.8,-0.2]);
  assert.equal(restored.sceneSettings.environmentIntensity,0.85);
});

test("scene serializer rejects cycles, duplicate IDs and parents outside the saved scene",()=>{
  const a=object("A","same"),b=object("B","same");
  assert.throws(()=>serializeScene({objects:[a,b]}),/unique/);
  const parent=object("Parent","parent"),child=object("Child","child");
  child.parent=parent;
  assert.throws(()=>serializeScene({objects:[child]}),/same scene/);
  a.webIDEId="a";b.webIDEId="b";a.parent=b;b.parent=a;
  assert.throws(()=>serializeScene({objects:[a,b]}),/cycle/);
});

test("scene deserializer rejects missing parents, malformed geometry and duplicate IDs",()=>{
  const base={version:1,objects:[
    {id:"child",parentId:"missing",position:[0,0,0],rotation:[0,0,0],scale:[1,1,1]}
  ]};
  assert.throws(()=>deserializeScene(base),/missing parent/);
  assert.throws(()=>deserializeScene({version:1,objects:[
    {id:"a",position:[0,0,0],rotation:[0,0,0],scale:[1,1,1]},
    {id:"a",position:[0,0,0],rotation:[0,0,0],scale:[1,1,1]}
  ]}),/duplicate/);
  assert.throws(()=>deserializeScene({version:1,objects:[
    {id:"bad",position:[0,0,0],rotation:[0,0,0],scale:[1,1,1],
      geometry:{vertices:new Float32Array([1,2,3]),count:1}}
  ]}),/corrupt/);
});

test("scene persistence restores skinned vertex data, joint links and animation targets",()=>{
  const bone=object("Bone","bone",[0,1,0]);
  const mesh=object("Mesh","mesh");
  const identity=new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]);
  const vertices=new Float32Array([
    0,0,0, 0,0,1, 0,0,
    1,0,0, 0,0,1, 1,0,
    0,1,0, 0,0,1, 0,1
  ]);
  mesh.rotationQuaternion=[0,0,0,1];
  mesh.gltfTRS={position:[0,0,0],rotation:[0,0,0,1],scale:[1,1,1]};
  mesh.geometry={name:"Skin",vertices:new Float32Array(vertices),bindVertices:new Float32Array(vertices),
    skinJoints:new Uint16Array([0,0,0,0,0,0,0,0,0,0,0,0]),
    skinWeights:new Float32Array([1,0,0,0,1,0,0,0,1,0,0,0]),
    count:3,topology:"triangle-list",boundsRadius:1,version:7};
  mesh.skin={name:"Rig",joints:[bone],inverseBindMatrices:[identity],skeletonIndex:0};
  const clip={
    name:"Move",
    duration:1,
    channels:[{
      targetObject:mesh,path:"translation",interpolation:"LINEAR",
      times:new Float32Array([0,1]),values:new Float32Array([0,0,0,2,0,0])
    }]
  };
  const snapshot=serializeScene({objects:[bone,mesh],animations:[clip]});
  const restored=deserializeScene(snapshot);
  const restoredBone=restored.find(item=>item.webIDEId==="bone");
  const restoredMesh=restored.find(item=>item.webIDEId==="mesh");
  assert.equal(restoredMesh.skin.joints[0],restoredBone);
  assert.deepEqual(restoredMesh.geometry.skinJoints,mesh.geometry.skinJoints);
  assert.deepEqual(restoredMesh.geometry.skinWeights,mesh.geometry.skinWeights);
  assert.deepEqual(restoredMesh.geometry.bindVertices,mesh.geometry.bindVertices);
  assert.equal(restoredMesh.geometry.version,7);
  assert.deepEqual(restoredMesh.gltfTRS,mesh.gltfTRS);
  assert.deepEqual(restoredMesh.rotationQuaternion,[0,0,0,1]);
  assert.equal(restored.sceneAnimations.length,1);
  assert.equal(restored.sceneAnimations[0].channels[0].targetObject,restoredMesh);
});

test("scene persistence round-trips wood, glass and water optics and reflection settings",()=>{
  const wood=object("Wood","wood");
  Object.assign(wood,{surfaceModel:"wood",metalness:0,roughness:0.48,anisotropy:0.78,ior:1.5,transmission:0,wetness:0.25});
  const glass=object("Glass","glass");
  Object.assign(glass,{surfaceModel:"glass",metalness:0,roughness:0.08,ior:1.52,transmission:0.96,
    waterAbsorptionColor:[0.04,0.015,0.008],planarReflectionWeight:0.85});
  const metal=object("Brushed Metal","metal");
  Object.assign(metal,{surfaceModel:"metal",metalness:1,roughness:0.28,anisotropy:0.2});
  const water=object("Water","water");
  Object.assign(water,{surfaceModel:"water",metalness:0,roughness:0.045,ior:1.333,transmission:1,
    waterAbsorptionColor:[0.12,0.045,0.018],rippleStrength:1,planarReflectionWeight:1});
  const restored=deserializeScene(serializeScene({objects:[wood,glass,metal,water],planarReflection:{
    enabled:true,plane:[0,1,0,-2.5],weight:0.9,waterSurfaceId:"water"
  }}));
  assert.deepEqual(restored.map(item=>item.surfaceModel),["wood","glass","metal","water"]);
  assert.equal(restored[2].metalness,1);
  assert.equal(restored[2].anisotropy,0.2);
  assert.equal(restored[0].anisotropy,0.78);
  assert.equal(restored[1].ior,1.52);
  assert.equal(restored[1].transmission,0.96);
  assert.deepEqual(restored[1].waterAbsorptionColor,[0.04,0.015,0.008]);
  assert.equal(restored[1].planarReflectionWeight,0.85);
  assert.deepEqual(restored[3].waterAbsorptionColor,[0.12,0.045,0.018]);
  assert.equal(restored[3].planarReflectionWeight,1);
  assert.deepEqual(restored.sceneSettings.planarReflection,{
    enabled:true,plane:[0,1,0,-2.5],weight:0.9,waterSurfaceId:"water"
  });
});

test("scene restoration rejects unknown material optical workflows",()=>{
  assert.throws(()=>deserializeScene({version:1,objects:[
    {id:"bad",surfaceModel:"magic"}
  ]}),/Unsupported material surface model/);
});
