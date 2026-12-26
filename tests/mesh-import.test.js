import test from "node:test";
import assert from "node:assert/strict";
import { parseOBJ, parseGLTF, parseMeshFile } from "../engine/mesh-import.js";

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

test("mesh file dispatcher only accepts declared import formats", async () => {
  await assert.rejects(()=>parseMeshFile(new File(["x"],"model.fbx")),/Unsupported mesh format/);
  const objectFile=new File(["v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3"],"mesh.obj");
  assert.equal((await parseMeshFile(objectFile)).objects[0].geometry.count,3);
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
