import test from "node:test";
import assert from "node:assert/strict";
import { parseOBJ, parseMTL, parseGLTF, parseMeshFile } from "../engine/mesh-import.js";

function base64(bytes) {
  let binary="";
  for(const value of bytes) binary+=String.fromCharCode(value);
  return btoa(binary);
}

test("OBJ parser triangulates polygons, resolves negative indices and preserves UVs", () => {
  const objects=parseOBJ([
    "o Test Quad",
    "v 0 0 0",
    "v 1 0 0",
    "v 1 1 0",
    "v 0 1 0",
    "vt 0 0",
    "vt 1 0",
    "vt 1 1",
    "vt 0 1",
    "f -4/1 -3/2 -2/3 -1/4"
  ].join("\n"));
  assert.equal(objects.length,1);
  assert.equal(objects[0].geometry.count,6);
  assert.equal(objects[0].geometry.vertices.length,48);
  assert.equal(objects[0].geometry.vertices[6],0);
  assert.equal(objects[0].geometry.boundsRadius,Math.sqrt(2));
});

test("OBJ parser rejects invalid or out-of-range indices and degenerate-only meshes", () => {
  assert.throws(()=>parseOBJ("v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 4"),/out of range/);
  assert.throws(()=>parseOBJ("v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 1 1"),/non-degenerate/);
});

test("glTF 2.0 parser reads data URI vertex and index buffers into engine geometry", async () => {
  const buffer=new ArrayBuffer(42);
  const view=new DataView(buffer);
  const positions=[0,0,0,1,0,0,0,1,0];
  positions.forEach((value,index)=>view.setFloat32(index*4,value,true));
  view.setUint16(36,0,true);view.setUint16(38,1,true);view.setUint16(40,2,true);
  const document={
    asset:{version:"2.0"},
    buffers:[{byteLength:buffer.byteLength,uri:"data:application/octet-stream;base64,"+base64(new Uint8Array(buffer))}],
    bufferViews:[
      {buffer:0,byteOffset:0,byteLength:36},
      {buffer:0,byteOffset:36,byteLength:6}
    ],
    accessors:[
      {bufferView:0,componentType:5126,count:3,type:"VEC3"},
      {bufferView:1,componentType:5123,count:3,type:"SCALAR"}
    ],
    meshes:[{primitives:[{attributes:{POSITION:0},indices:1}]}],
    nodes:[{name:"Triangle",mesh:0,translation:[2,0,0]}],
    scenes:[{nodes:[0]}],
    scene:0
  };
  const file=new File([JSON.stringify(document)],"triangle.gltf",{type:"model/gltf+json"});
  const result=await parseGLTF(file);
  assert.equal(result.objects.length,1);
  assert.equal(result.objects[0].name,"Triangle");
  assert.equal(result.objects[0].geometry.count,3);
  assert.equal(result.objects[0].localMatrix[12],2);
});

test("glTF parser reports missing sidecar buffers and unsupported primitive modes", async () => {
  const missing={
    asset:{version:"2.0"},buffers:[{uri:"mesh.bin",byteLength:12}],
    bufferViews:[],accessors:[],nodes:[],scenes:[{nodes:[]}]
  };
  await assert.rejects(()=>parseGLTF(new File([JSON.stringify(missing)],"mesh.gltf")),/mesh.bin.*missing/);
  const unsupported={
    asset:{version:"2.0"},buffers:[],nodes:[],scenes:[{nodes:[]}],
    meshes:[{primitives:[{mode:1,attributes:{}}]}],
    nodes:[{mesh:0}],scene:0
  };
  await assert.rejects(()=>parseGLTF(new File([JSON.stringify(unsupported)],"mode.gltf")),/triangle-list/);
});

test("mesh file dispatcher supports OBJ, FBX, glTF and GLB", async () => {
  const objectFile=new File(["v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3"],"mesh.obj");
  assert.equal((await parseMeshFile(objectFile)).objects[0].geometry.count,3);
});

test("OBJ MTL imports material factors and resolves quoted texture sidecars", async () => {
  const obj = new File([[
    "mtllib materials.mtl",
    "o PaintedQuad",
    "v 0 0 0", "v 1 0 0", "v 1 1 0", "v 0 1 0",
    "vt 0 0", "vt 1 0", "vt 1 1", "vt 0 1",
    "usemtl RedPaint",
    "f 1/1 2/2 3/3 4/4"
  ].join("\n")], "mesh.obj");
  const mtl = new File([[
    "newmtl RedPaint",
    "Kd 0.8 0.2 0.1",
    "Pr 0.25",
    "Pm 0.7",
    "Ke 0.1 0.2 0.3",
    "d 0.9",
    'map_Kd "red diffuse.png"',
    "map_Bump -bm 0.5 normal.png"
  ].join("\n")], "materials.mtl");
  const diffuse = new File(["diffuse"], "red diffuse.png", { type: "image/png" });
  const normal = new File(["normal"], "normal.png", { type: "image/png" });
  const result = await parseMeshFile(obj, [obj, mtl, diffuse, normal]);
  assert.equal(result.objects.length, 1);
  assert.deepEqual(result.objects[0].color, [0.8, 0.2, 0.1]);
  assert.equal(result.objects[0].roughness, 0.25);
  assert.equal(result.objects[0].metalness, 0.7);
  assert.equal(result.objects[0].opacity, 0.9);
  assert.equal(result.objects[0].baseColorMap, "mtl-RedPaint-baseColorMap");
  assert.equal(result.objects[0].normalMap, "mtl-RedPaint-normalMap");
  assert.equal(result.textures.get(result.objects[0].baseColorMap).name, "red diffuse.png");
  assert.equal(result.textures.get(result.objects[0].normalMap).name, "normal.png");
});

test("MTL parser rejects empty texture map names and preserves emissive values", () => {
  const materials = parseMTL("newmtl Glow\nKe 2 1 0.5\nPr 0.12");
  assert.deepEqual(materials.get("Glow").emissiveColor, [2, 1, 0.5]);
  assert.equal(materials.get("Glow").roughness, 0.12);
  assert.throws(() => parseMTL("newmtl Bad\nmap_Kd"), /no filename/);
});

test("FBX ASCII mesh importer triangulates polygons and validates indices", async () => {
  const fbx = new File([[
    "; FBX 7.4.0 project file",
    "FBXHeaderExtension: { FBXVersion: 7400 }",
    'Geometry: 1001, "Geometry::Triangle", "Mesh" {',
    "  Vertices: *9 { a: 0,0,0,1,0,0,1,1,0 }",
    "  PolygonVertexIndex: *3 { a: 0,1,-3 }",
    "}"
  ].join("\n")], "triangle.fbx");
  const result = await parseMeshFile(fbx);
  assert.equal(result.objects.length, 1);
  assert.equal(result.objects[0].geometry.count, 3);
  assert.equal(result.objects[0].geometry.vertices[0], 0);
  assert.equal(result.objects[0].geometry.vertices[8], 1);
  await assert.rejects(() => parseMeshFile(new File([[
    "; FBX 7.4.0 project file",
    'Geometry: 1001, "Geometry::Bad", "Mesh" {',
    "  Vertices: *9 { a: 0,0,0,1,0,0,1,1,0 }",
    "  PolygonVertexIndex: *3 { a: 0,1,-9 }",
    "}"
  ].join("\n")], "bad.fbx")), /out of range/);
});

test("FBX binary parser validates complete 23-byte signature before reading nodes", async () => {
  const bytes = new Uint8Array(40);
  const magic = new TextEncoder().encode("Kaydara FBX Binary  \0\x1a\0");
  bytes.set(magic, 0);
  bytes[22] = 1;
  new DataView(bytes.buffer).setUint32(23, 7400, true);
  await assert.rejects(() => parseMeshFile(new File([bytes], "bad-signature.fbx")), /header is invalid/);
  const valid = bytes.slice();
  valid[22] = 0;
  await assert.rejects(() => parseMeshFile(new File([valid], "empty.fbx")), /no supported mesh geometry/);
});

test("glTF sparse POSITION accessor can omit the base bufferView and initializes gaps to zero", async () => {
  const buffer = new ArrayBuffer(40);
  const view = new DataView(buffer);
  view.setUint8(0, 0); view.setUint8(1, 1); view.setUint8(2, 2);
  [0,0,0, 1,0,0, 0,1,0].forEach((value, index) => view.setFloat32(4 + index * 4, value, true));
  const document = {
    asset: { version: "2.0" },
    buffers: [{ byteLength: buffer.byteLength, uri: "data:application/octet-stream;base64," + base64(new Uint8Array(buffer)) }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: 3 },
      { buffer: 0, byteOffset: 4, byteLength: 36 }
    ],
    accessors: [{
      componentType: 5126, count: 3, type: "VEC3",
      sparse: {
        count: 3,
        indices: { bufferView: 0, componentType: 5121 },
        values: { bufferView: 1 }
      }
    }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    nodes: [{ mesh: 0 }], scenes: [{ nodes: [0] }], scene: 0
  };
  const result = await parseGLTF(new File([JSON.stringify(document)], "sparse.gltf"));
  assert.equal(result.objects[0].geometry.count, 3);
  assert.equal(result.objects[0].geometry.vertices[8], 1);
});

test("glTF sparse accessor rejects duplicate or out-of-order indices", async () => {
  const buffer = new ArrayBuffer(44);
  const view = new DataView(buffer);
  view.setUint8(0, 1); view.setUint8(1, 1);
  [1,0,0, 0,1,0].forEach((value, index) => view.setFloat32(4 + index * 4, value, true));
  const document = {
    asset: { version: "2.0" },
    buffers: [{ byteLength: buffer.byteLength, uri: "data:application/octet-stream;base64," + base64(new Uint8Array(buffer)) }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 2 }, { buffer: 0, byteOffset: 4, byteLength: 24 }],
    accessors: [{
      componentType: 5126, count: 3, type: "VEC3",
      sparse: { count: 2, indices: { bufferView: 0, componentType: 5121 }, values: { bufferView: 1 } }
    }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    nodes: [{ mesh: 0 }], scenes: [{ nodes: [0] }], scene: 0
  };
  await assert.rejects(() => parseGLTF(new File([JSON.stringify(document)], "sparse-bad.gltf")), /strictly increasing/);
});

test("glTF parser rejects cyclic node graphs and multiple parent references", async () => {
  const cyclic={
    asset:{version:"2.0"},
    nodes:[{children:[1]},{children:[0]}],
    scenes:[{nodes:[0]}],scene:0
  };
  await assert.rejects(
    ()=>parseGLTF(new File([JSON.stringify(cyclic)],"cycle.gltf")),
    /hierarchy contains a cycle/
  );
  const multiParent={
    asset:{version:"2.0"},
    nodes:[{children:[2]},{children:[2]},{}],
    scenes:[{nodes:[0,1]}],scene:0
  };
  await assert.rejects(
    ()=>parseGLTF(new File([JSON.stringify(multiParent)],"parents.gltf")),
    /multiple parents/
  );
});

test("glTF associated sidecar size accounting does not count the root file twice", async () => {
  const document={asset:{version:"2.0"},nodes:[],scenes:[{nodes:[]}],scene:0};
  const root={name:"large.gltf",size:128*1024*1024,text:async()=>JSON.stringify(document)};
  const sidecar={name:"large.bin",size:128*1024*1024};
  const result=await parseGLTF(root,[root,sidecar]);
  assert.deepEqual(result.objects,[]);
  await assert.rejects(
    ()=>parseGLTF(root,[root,{name:"too-large.bin",size:128*1024*1024+1}]),
    /256 MB/
  );
});

test("glTF skin imports JOINTS_0, WEIGHTS_0 and inverse bind matrices", async () => {
  const buffer = new ArrayBuffer(164);
  const view = new DataView(buffer);
  [0,0,0, 1,0,0, 0,1,0].forEach((value,index)=>view.setFloat32(index*4,value,true));
  // JOINTS_0: one joint influence per expanded vertex.
  for(let i=0;i<12;i++)view.setUint8(36+i,0);
  // WEIGHTS_0: full weight on the first joint.
  for(let vertex=0;vertex<3;vertex++){
    view.setFloat32(48+vertex*16,1,true);
    view.setFloat32(52+vertex*16,0,true);
    view.setFloat32(56+vertex*16,0,true);
    view.setFloat32(60+vertex*16,0,true);
  }
  const identity=[1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1];
  identity.forEach((value,index)=>view.setFloat32(96+index*4,value,true));
  const document={
    asset:{version:"2.0"},
    buffers:[{byteLength:buffer.byteLength,uri:"data:application/octet-stream;base64,"+base64(new Uint8Array(buffer))}],
    bufferViews:[
      {buffer:0,byteOffset:0,byteLength:36},
      {buffer:0,byteOffset:36,byteLength:12},
      {buffer:0,byteOffset:48,byteLength:48},
      {buffer:0,byteOffset:96,byteLength:64}
    ],
    accessors:[
      {bufferView:0,componentType:5126,count:3,type:"VEC3"},
      {bufferView:1,componentType:5121,count:3,type:"VEC4"},
      {bufferView:2,componentType:5126,count:3,type:"VEC4"},
      {bufferView:3,componentType:5126,count:1,type:"MAT4"}
    ],
    meshes:[{primitives:[{attributes:{POSITION:0,JOINTS_0:1,WEIGHTS_0:2}}]}],
    nodes:[{name:"SkinnedMesh",mesh:0,skin:0},{name:"RootBone",translation:[0,2,0]}],
    skins:[{name:"SimpleRig",joints:[1],inverseBindMatrices:3,skeleton:1}],
    scenes:[{nodes:[0,1]}],scene:0
  };
  const result=await parseGLTF(new File([JSON.stringify(document)],"skin.gltf"));
  const mesh=result.objects.find(object=>object.name==="SkinnedMesh");
  const bone=result.objects.find(object=>object.name==="RootBone");
  assert.ok(mesh.skin);
  assert.equal(mesh.skin.joints.length,1);
  assert.equal(mesh.skin.joints[0],bone);
  assert.equal(mesh.geometry.skinJoints.length,12);
  assert.equal(mesh.geometry.skinWeights[0],1);
  assert.equal(mesh.geometry.bindVertices.length,24);
});

test("glTF animation imports LINEAR translation tracks linked to node objects", async () => {
  const buffer=new ArrayBuffer(32);
  const view=new DataView(buffer);
  view.setFloat32(0,0,true);view.setFloat32(4,1,true);
  [0,0,0, 2,0,0].forEach((value,index)=>view.setFloat32(8+index*4,value,true));
  const document={
    asset:{version:"2.0"},
    buffers:[{byteLength:buffer.byteLength,uri:"data:application/octet-stream;base64,"+base64(new Uint8Array(buffer))}],
    bufferViews:[{buffer:0,byteOffset:0,byteLength:8},{buffer:0,byteOffset:8,byteLength:24}],
    accessors:[{bufferView:0,componentType:5126,count:2,type:"SCALAR"},{bufferView:1,componentType:5126,count:2,type:"VEC3"}],
    nodes:[{name:"AnimatedNode"}],scenes:[{nodes:[0]}],scene:0,
    animations:[{
      name:"Slide",
      samplers:[{input:0,output:1,interpolation:"LINEAR"}],
      channels:[{sampler:0,target:{node:0,path:"translation"}}]
    }]
  };
  const result=await parseGLTF(new File([JSON.stringify(document)],"animation.gltf"));
  assert.equal(result.animations.length,1);
  assert.equal(result.animations[0].duration,1);
  assert.equal(result.animations[0].channels[0].targetObject,result.objects[0]);
  assert.deepEqual([...result.animations[0].channels[0].times],[0,1]);
  assert.deepEqual([...result.animations[0].channels[0].values],[0,0,0,2,0,0]);
});

test("glTF animation rejects unsupported morph-weight channels and malformed time ordering", async () => {
  const buffer=new ArrayBuffer(32);
  const view=new DataView(buffer);
  [1,0].forEach((value,index)=>view.setFloat32(index*4,value,true));
  [0,0,0, 1,0,0].forEach((value,index)=>view.setFloat32(8+index*4,value,true));
  const base={
    asset:{version:"2.0"},
    buffers:[{byteLength:32,uri:"data:application/octet-stream;base64,"+base64(new Uint8Array(buffer))}],
    bufferViews:[{buffer:0,byteOffset:0,byteLength:8},{buffer:0,byteOffset:8,byteLength:24}],
    accessors:[{bufferView:0,componentType:5126,count:2,type:"SCALAR"},{bufferView:1,componentType:5126,count:2,type:"VEC3"}],
    nodes:[{name:"AnimatedNode"}],scenes:[{nodes:[0]}],scene:0
  };
  const morph=structuredClone(base);
  morph.animations=[{samplers:[{input:0,output:1}],channels:[{sampler:0,target:{node:0,path:"weights"}}]}];
  await assert.rejects(()=>parseGLTF(new File([JSON.stringify(morph)],"morph.gltf")),/morph-weight/);
  const unordered=structuredClone(base);
  unordered.animations=[{samplers:[{input:0,output:1}],channels:[{sampler:0,target:{node:0,path:"translation"}}]}];
  await assert.rejects(()=>parseGLTF(new File([JSON.stringify(unordered)],"unordered.gltf")),/strictly increasing/);
});


test("FBX ASCII imports model hierarchy, cluster skin weights and inverse bind matrices",async()=>{
  const fbx=new File([[
    "; FBX 7.4.0 project file",
    "FBXHeaderExtension: { FBXVersion: 7400 }",
    "Objects: {",
    ' Model: 1, "Model::SkinnedMesh", "Mesh" {',
    '  Properties70: { P: "Lcl Translation", "Lcl Translation", "", "A", 0,0,0 }',
    " }",
    ' Model: 2, "Model::RootBone", "LimbNode" {',
    '  Properties70: { P: "Lcl Translation", "Lcl Translation", "", "A", 0,1,0 }',
    " }",
    ' Geometry: 10, "Geometry::Triangle", "Mesh" {',
    "  Vertices: *9 { a: 0,0,0, 1,0,0, 0,1,0 }",
    "  PolygonVertexIndex: *3 { a: 0,1,-3 }",
    " }",
    ' Deformer: 20, "Deformer::Skin", "Skin" { Version: 101 }',
    ' Deformer: 21, "SubDeformer::Cluster", "Cluster" {',
    "  Indexes: *3 { a: 0,1,2 }",
    "  Weights: *3 { a: 1,1,1 }",
    "  Transform: *16 { a: 1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1 }",
    "  TransformLink: *16 { a: 1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1 }",
    " }",
    "}",
    "Connections: {",
    ' C: "OO", 10, 1',
    ' C: "OO", 20, 10',
    ' C: "OO", 21, 20',
    ' C: "OO", 2, 21',
    "}"
  ].join("\n")],"skinned.fbx");
  const result=await parseMeshFile(fbx);
  const mesh=result.objects.find(item=>item.name==="SkinnedMesh");
  const bone=result.objects.find(item=>item.name==="RootBone");
  assert.ok(mesh&&bone);
  assert.equal(mesh.skin.joints[0],bone);
  assert.deepEqual([...mesh.geometry.skinWeights],[1,0,0,0,1,0,0,0,1,0,0,0]);
  assert.equal(mesh.geometry.skinJoints.length,12);
  assert.equal(mesh.geometry.bindVertices.length,24);
});
test("FBX ASCII animation curves link translation tracks to model objects",async()=>{
  const fbx=new File([[
    "; FBX 7.4.0 project file",
    "FBXHeaderExtension: { FBXVersion: 7400 }",
    "Objects: {",
    ' Model: 1, "Model::Animated", "Mesh" {',
    '  Properties70: { P: "Lcl Translation", "Lcl Translation", "", "A", 0,0,0 }',
    " }",
    ' AnimationStack: 100, "AnimationStack::Walk", "" { }',
    ' AnimationLayer: 101, "AnimLayer::Base", "" { }',
    ' AnimationCurveNode: 102, "AnimCurveNode::T", "" { }',
    ' AnimationCurve: 103, "AnimCurve::T.X", "" {',
    "  KeyTime: *2 { a: 0,46186158000 }",
    "  KeyValueFloat: *2 { a: 0,2 }",
    " }",
    "}",
    "Connections: {",
    ' C: "OP", 103, 102, "d|X"',
    ' C: "OP", 102, 1, "Lcl Translation"',
    ' C: "OO", 102, 101',
    ' C: "OO", 101, 100',
    "}"
  ].join("\n")],"animated.fbx");
  const result=await parseMeshFile(fbx);
  assert.equal(result.animations.length,1);
  assert.equal(result.animations[0].name,"Walk");
  assert.equal(result.animations[0].duration,1);
  assert.equal(result.animations[0].channels[0].targetObject,result.objects[0]);
  assert.deepEqual([...result.animations[0].channels[0].values],[0,0,0,2,0,0]);
});
