import { decomposeLocalMatrix } from "./scene-transform.js";

const MAX_FILE_BYTES = 128 * 1024 * 1024;
const MAX_TOTAL_BUFFER_BYTES = 256 * 1024 * 1024;
const MAX_VERTICES = 1_500_000;
const MAX_NODES = 20_000;

function ensure(condition, message) {
  if (!condition) throw new Error(message);
}

function geometryFromTriangles(triangles, name = "Imported Mesh") {
  const data = [];
  const jointData = [];
  const weightData = [];
  let hasSkinAttributes = false;
  let radiusSquared = 0;
  for (const triangle of triangles) {
    const [a,b,c] = triangle;
    const ab=[b.p[0]-a.p[0],b.p[1]-a.p[1],b.p[2]-a.p[2]];
    const ac=[c.p[0]-a.p[0],c.p[1]-a.p[1],c.p[2]-a.p[2]];
    const cross=[
      ab[1]*ac[2]-ab[2]*ac[1],
      ab[2]*ac[0]-ab[0]*ac[2],
      ab[0]*ac[1]-ab[1]*ac[0]
    ];
    const length=Math.hypot(...cross);
    if(length<1e-10) continue;
    const faceNormal=cross.map(value=>value/length);
    for(const vertex of triangle) {
      const normal=vertex.n || faceNormal;
      const uv=vertex.uv || [0,0];
      if(!vertex.p.every(Number.isFinite)||!normal.every(Number.isFinite)||!uv.every(Number.isFinite)) {
        throw new Error("Mesh contains non-finite vertex data.");
      }
      data.push(...vertex.p,...normal,...uv);
      if(vertex.joints||vertex.weights){
        ensure(Array.isArray(vertex.joints)&&vertex.joints.length===4&&
          Array.isArray(vertex.weights)&&vertex.weights.length===4,
          "Mesh skin influences must contain four joint indices and weights.");
        ensure(vertex.joints.every(v=>Number.isInteger(v)&&v>=0&&v<=65535)&&
          vertex.weights.every(v=>Number.isFinite(v)&&v>=0),
          "Mesh skin influences contain invalid values.");
        const sum=vertex.weights.reduce((a,b)=>a+b,0);
        ensure(sum>1e-8,"Mesh skin weights cannot all be zero.");
        jointData.push(...vertex.joints);
        weightData.push(...vertex.weights.map(v=>v/sum));
        hasSkinAttributes=true;
      }else{
        jointData.push(0,0,0,0);
        weightData.push(1,0,0,0);
      }
      radiusSquared=Math.max(radiusSquared,
        vertex.p[0]**2+vertex.p[1]**2+vertex.p[2]**2);
      if(data.length/8>MAX_VERTICES) throw new RangeError("Mesh exceeds the 1.5 million vertex import limit.");
    }
  }
  ensure(data.length>=24,"Mesh has no non-degenerate triangles.");
  const vertices=new Float32Array(data);
  return {
    name, vertices, count:vertices.length/8, topology:"triangle-list",
    boundsRadius:Math.sqrt(radiusSquared),
    ...(hasSkinAttributes?{
      skinJoints:new Uint16Array(jointData),
      skinWeights:new Float32Array(weightData),
      bindVertices:new Float32Array(vertices),
      version:0
    }:{})
  };
}

function parseIndex(raw, length, line, label) {
  const value=Number(raw);
  if(!Number.isInteger(value)||value===0) throw new Error("OBJ line "+line+": invalid "+label+" index.");
  const index=value>0?value-1:length+value;
  if(index<0||index>=length) throw new Error("OBJ line "+line+": "+label+" index is out of range.");
  return index;
}

export function parseMTL(text, textureFiles = new Map()) {
  ensure(typeof text === "string" && text.length <= MAX_FILE_BYTES, "MTL source is invalid or too large.");
  const materials = new Map();
  let current = null;
  const textureDirectives = {
    map_Kd: "baseColorMap", map_Bump: "normalMap", bump: "normalMap", norm: "normalMap",
    map_Ks: "metallicRoughnessMap", map_Pr: "metallicRoughnessMap", map_Pm: "metallicRoughnessMap",
    map_Ke: "emissiveMap", map_AO: "occlusionMap", map_ao: "occlusionMap"
  };
  for (const [index, rawLine] of text.split(/\r?\n/).entries()) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const split = line.search(/\s/);
    const command = split < 0 ? line : line.slice(0, split);
    const value = split < 0 ? "" : line.slice(split).trim();
    if (command === "newmtl") {
      ensure(value.length > 0, "MTL line " + (index + 1) + ": newmtl requires a name.");
      current = { name: value, color: [0.8, 0.8, 0.8], opacity: 1, metalness: 0, roughness: 0.72 };
      materials.set(value, current);
      continue;
    }
    if (!current) continue;
    const numbers = value.split(/\s+/).map(Number);
    if (command === "Kd" && numbers.length >= 3 && numbers.slice(0, 3).every(Number.isFinite)) {
      current.color = numbers.slice(0, 3).map(v => Math.max(0, v));
    } else if (command === "Ke" && numbers.length >= 3 && numbers.slice(0, 3).every(Number.isFinite)) {
      current.emissiveColor = numbers.slice(0, 3).map(v => Math.max(0, v));
      current.emissiveIntensity = Math.max(...current.emissiveColor, 0);
    } else if (command === "Ns" && Number.isFinite(numbers[0])) {
      current.roughness = Math.max(0.045, Math.min(1, Math.sqrt(2 / (Math.max(0, numbers[0]) + 2))));
    } else if (command === "Pr" && Number.isFinite(numbers[0])) {
      current.roughness = Math.max(0.045, Math.min(1, numbers[0]));
    } else if (command === "Pm" && Number.isFinite(numbers[0])) {
      current.metalness = Math.max(0, Math.min(1, numbers[0]));
    } else if (command === "d" && Number.isFinite(numbers[0])) {
      current.opacity = Math.max(0, Math.min(1, numbers[0]));
    } else if (command === "Tr" && Number.isFinite(numbers[0])) {
      current.opacity = 1 - Math.max(0, Math.min(1, numbers[0]));
    } else if (textureDirectives[command]) {
      // MTL option parsing: consume known numeric/vector options before the filename.
      const tokens = value.match(/"[^"]+"|'[^']+'|\S+/g) || [];
      let cursor = 0;
      while (cursor < tokens.length && tokens[cursor].startsWith("-")) {
        const option = tokens[cursor++];
        const arity = option === "-o" || option === "-s" || option === "-t" ? 3 :
          option === "-mm" ? 2 : option === "-bm" || option === "-clamp" || option === "-type" ? 1 : 0;
        cursor = Math.min(tokens.length, cursor + arity);
      }
      const filename = tokens.slice(cursor).join(" ").replace(/^["']|["']$/g, "");
      ensure(filename.length > 0, "MTL line " + (index + 1) + ": texture map has no filename.");
      const role = textureDirectives[command];
      const key = "mtl-" + current.name + "-" + role;
      current[role] = key;
      current._textureFiles ||= {};
      current._textureFiles[role] = filename;
      const existing = textureFiles.get(filename) || textureFiles.get(filename.split(/[\\/]/).pop());
      if (existing) textureFiles.set(key, existing);
    }
  }
  return materials;
}

export function parseOBJ(text, filename = "Imported OBJ", materials = new Map()) {
  ensure(typeof text === "string", "OBJ source must be text.");
  ensure(text.length <= MAX_FILE_BYTES, "OBJ text exceeds the 128 MB import limit.");
  const positions = [], uvs = [], normals = [];
  const groups = new Map();
  let objectName = filename.replace(/\.[^.]+$/, "");
  let materialName = "";
  const getGroup = () => {
    const key = objectName + "\u0000" + materialName;
    let group = groups.get(key);
    if (!group) {
      group = { name: objectName, materialName, triangles: [] };
      groups.set(key, group);
    }
    return group;
  };
  let faceCount = 0;
  const lines = text.split(/\r?\n/);
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
    const raw = lines[lineIndex].trim();
    if (!raw || raw.startsWith("#")) continue;
    const parts = raw.split(/\s+/);
    const command = parts.shift();
    if (command === "v") {
      if (parts.length < 3) throw new Error("OBJ line " + (lineIndex + 1) + ": vertex requires x, y and z.");
      const point = parts.slice(0, 3).map(Number);
      if (!point.every(Number.isFinite)) throw new Error("OBJ line " + (lineIndex + 1) + ": vertex coordinates must be finite.");
      positions.push(point);
    } else if (command === "vt") {
      const point = parts.slice(0, 2).map(Number);
      if (point.length < 2 || !point.every(Number.isFinite)) throw new Error("OBJ line " + (lineIndex + 1) + ": invalid texture coordinate.");
      uvs.push(point);
    } else if (command === "vn") {
      const point = parts.slice(0, 3).map(Number);
      if (point.length < 3 || !point.every(Number.isFinite)) throw new Error("OBJ line " + (lineIndex + 1) + ": invalid normal.");
      const length = Math.hypot(...point) || 1;
      normals.push(point.map(value => value / length));
    } else if (command === "o" || command === "g") {
      const name = parts.join(" ").trim();
      if (name) objectName = name;
    } else if (command === "usemtl") {
      materialName = parts.join(" ").trim();
    } else if (command === "f") {
      if (parts.length < 3) throw new Error("OBJ line " + (lineIndex + 1) + ": face requires at least three vertices.");
      if (++faceCount > MAX_VERTICES) throw new RangeError("OBJ exceeds the face import limit.");
      const face = parts.map(token => {
        const fields = token.split("/");
        const p = parseIndex(fields[0], positions.length, lineIndex + 1, "position");
        const uv = fields[1] ? uvs[parseIndex(fields[1], uvs.length, lineIndex + 1, "UV")] : null;
        const n = fields[2] ? normals[parseIndex(fields[2], normals.length, lineIndex + 1, "normal")] : null;
        return { p: positions[p], uv, n };
      });
      const group = getGroup();
      for (let index = 1; index < face.length - 1; index++) group.triangles.push([face[0], face[index], face[index + 1]]);
    }
  }
  ensure(positions.length > 0, "OBJ file contains no vertex positions.");
  return [...groups.values()].filter(group => group.triangles.length).map(group => ({
    name: group.materialName ? group.name + " / " + group.materialName : group.name,
    geometry: geometryFromTriangles(group.triangles, group.name),
    position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1],
    color: [0.72, 0.74, 0.78], metalness: 0, roughness: 0.72,
    ...(materials.get(group.materialName) || {})
  }));
}

function decodeBase64DataUri(uri) {
  const match=/^data:([^,]*?),(.*)$/s.exec(uri);
  ensure(match,"Invalid data URI in glTF.");
  const metadata=match[1],payload=match[2];
  if(/;base64/i.test(metadata)) {
    const binary=atob(payload.replace(/\s/g,""));
    const bytes=new Uint8Array(binary.length);
    for(let i=0;i<binary.length;i++) bytes[i]=binary.charCodeAt(i);
    return {bytes,mimeType:metadata.split(";")[0]||"application/octet-stream"};
  }
  const decoded=decodeURIComponent(payload);
  return {bytes:new TextEncoder().encode(decoded),mimeType:metadata||"text/plain"};
}

function decodeGLB(arrayBuffer) {
  const view=new DataView(arrayBuffer);
  ensure(view.byteLength>=20,"GLB header is truncated.");
  ensure(view.getUint32(0,true)===0x46546c67,"Invalid GLB magic header.");
  ensure(view.getUint32(4,true)===2,"Only glTF 2.0 binary files are supported.");
  const totalLength=view.getUint32(8,true);
  ensure(totalLength<=arrayBuffer.byteLength&&totalLength>=20,"GLB declared length is invalid.");
  let offset=12,json=null,bin=null;
  while(offset+8<=totalLength) {
    const length=view.getUint32(offset,true);
    const type=view.getUint32(offset+4,true);
    offset+=8;
    ensure(length<=totalLength-offset,"GLB chunk exceeds the file boundary.");
    const chunk=arrayBuffer.slice(offset,offset+length);
    if(type===0x4e4f534a) {
      if(json) throw new Error("GLB contains multiple JSON chunks.");
      json=JSON.parse(new TextDecoder().decode(chunk).replace(/\0+$/g,"").trim());
    } else if(type===0x004e4942 && !bin) bin=chunk;
    offset+=length;
  }
  ensure(json&&typeof json==="object","GLB JSON chunk is missing.");
  return {json,bin};
}

const COMPONENTS={
  5120:{bytes:1,get:(v,o)=>v.getInt8(o),normalized:true,signed:true},
  5121:{bytes:1,get:(v,o)=>v.getUint8(o),normalized:true},
  5122:{bytes:2,get:(v,o)=>v.getInt16(o,true),normalized:true,signed:true},
  5123:{bytes:2,get:(v,o)=>v.getUint16(o,true),normalized:true},
  5125:{bytes:4,get:(v,o)=>v.getUint32(o,true),normalized:true},
  5126:{bytes:4,get:(v,o)=>v.getFloat32(o,true)}
};
const TYPE_SIZE={SCALAR:1,VEC2:2,VEC3:3,VEC4:4,MAT2:4,MAT3:9,MAT4:16};

function readAccessor(document, buffers, index) {
  const accessor = document.accessors?.[index];
  ensure(accessor, "glTF accessor " + index + " is missing.");
  const component = COMPONENTS[accessor.componentType];
  const components = TYPE_SIZE[accessor.type];
  ensure(component && components, "glTF accessor has an unsupported component type.");
  ensure(Number.isInteger(accessor.count) && accessor.count >= 0 && accessor.count <= MAX_VERTICES,
    "glTF accessor count is invalid or exceeds the import limit.");
  const componentBytes = component.bytes;
  const elementBytes = componentBytes * components;
  const result = Array.from({ length: accessor.count }, () => new Array(components).fill(0));
  const decodeElement = (dataView, start, componentInfo, normalized) => {
    const values = new Array(components);
    for (let column = 0; column < components; column++) {
      let value = componentInfo.get(dataView, start + column * componentInfo.bytes);
      if (normalized && componentInfo.normalized) {
        const max = componentInfo.bytes === 1
          ? (componentInfo.signed ? 127 : 255)
          : componentInfo.bytes === 2
            ? (componentInfo.signed ? 32767 : 65535)
            : (componentInfo.signed ? 2147483647 : 4294967295);
        value = componentInfo.signed ? Math.max(-1, value / max) : value / max;
      }
      values[column] = value;
    }
    return values;
  };
  if (Number.isInteger(accessor.bufferView)) {
    const viewInfo = document.bufferViews?.[accessor.bufferView];
    ensure(viewInfo, "glTF accessor buffer view is missing.");
    const buffer = buffers[viewInfo.buffer];
    ensure(buffer, "glTF buffer data is missing.");
    const stride = viewInfo.byteStride || elementBytes;
    ensure(stride >= elementBytes && stride % componentBytes === 0, "glTF buffer stride is invalid.");
    const start = (viewInfo.byteOffset || 0) + (accessor.byteOffset || 0);
    ensure(start % componentBytes === 0, "glTF accessor byteOffset is not component-aligned.");
    const end = accessor.count ? start + (accessor.count - 1) * stride + elementBytes : start;
    ensure(start >= 0 && end <= buffer.byteLength, "glTF accessor reads outside its buffer.");
    const dataView = new DataView(buffer);
    for (let row = 0; row < accessor.count; row++) {
      result[row] = decodeElement(dataView, start + row * stride, component, accessor.normalized === true);
    }
  } else {
    ensure(accessor.byteOffset === undefined || accessor.byteOffset === 0,
      "glTF accessor without a bufferView cannot specify a non-zero byteOffset.");
  }
  if (accessor.sparse) {
    const sparse = accessor.sparse;
    ensure(Number.isInteger(sparse.count) && sparse.count >= 0 && sparse.count <= accessor.count,
      "glTF sparse accessor count is invalid.");
    const sparseIndexType = COMPONENTS[sparse.indices?.componentType];
    ensure(sparseIndexType && [5121, 5123, 5125].includes(sparse.indices.componentType),
      "glTF sparse indices must use unsigned byte, short, or int components.");
    const indexView = document.bufferViews?.[sparse.indices.bufferView];
    const valueView = document.bufferViews?.[sparse.values.bufferView];
    ensure(indexView && valueView, "glTF sparse accessor buffer view is missing.");
    ensure(indexView.byteStride === undefined && valueView.byteStride === undefined,
      "glTF sparse buffer views cannot define byteStride.");
    const indexBuffer = buffers[indexView.buffer], valueBuffer = buffers[valueView.buffer];
    ensure(indexBuffer && valueBuffer, "glTF sparse accessor buffer is missing.");
    const indexStart = (indexView.byteOffset || 0) + (sparse.indices.byteOffset || 0);
    const valueStart = (valueView.byteOffset || 0) + (sparse.values.byteOffset || 0);
    ensure(indexStart % sparseIndexType.bytes === 0 && valueStart % componentBytes === 0,
      "glTF sparse accessor offsets are not component-aligned.");
    ensure(indexStart + sparse.count * sparseIndexType.bytes <= indexBuffer.byteLength,
      "glTF sparse index data exceeds its buffer.");
    ensure(valueStart + sparse.count * elementBytes <= valueBuffer.byteLength,
      "glTF sparse value data exceeds its buffer.");
    const indexData = new DataView(indexBuffer), valueData = new DataView(valueBuffer);
    let previous = -1;
    for (let sparseIndex = 0; sparseIndex < sparse.count; sparseIndex++) {
      const target = sparseIndexType.get(indexData, indexStart + sparseIndex * sparseIndexType.bytes);
      ensure(Number.isInteger(target) && target >= 0 && target < accessor.count && target > previous,
        "glTF sparse indices must be strictly increasing and within accessor bounds.");
      previous = target;
      result[target] = decodeElement(valueData, valueStart + sparseIndex * elementBytes, component, accessor.normalized === true);
    }
  }
  return result;
}

function matrixFromNode(node) {
  if(node.matrix) {
    ensure(node.matrix.length===16&&node.matrix.every(Number.isFinite),"glTF node matrix is invalid.");
    return new Float32Array(node.matrix);
  }
  const translation=node.translation||[0,0,0];
  const scale=node.scale||[1,1,1];
  const q=node.rotation||[0,0,0,1];
  ensure(translation.length===3&&scale.length===3&&q.length===4&&
    [...translation,...scale,...q].every(Number.isFinite),"glTF node transform is invalid.");
  const qLength=Math.hypot(...q);
  ensure(qLength>1e-10,"glTF node quaternion has zero length.");
  const x=q[0]/qLength,y=q[1]/qLength,z=q[2]/qLength,w=q[3]/qLength;
  const x2=x+x,y2=y+y,z2=z+z;
  const xx=x*x2,xy=x*y2,xz=x*z2,yy=y*y2,yz=y*z2,zz=z*z2;
  const wx=w*x2,wy=w*y2,wz=w*z2;
  const out=new Float32Array(16);
  out[0]=(1-(yy+zz))*scale[0];out[1]=(xy+wz)*scale[0];out[2]=(xz-wy)*scale[0];out[3]=0;
  out[4]=(xy-wz)*scale[1];out[5]=(1-(xx+zz))*scale[1];out[6]=(yz+wx)*scale[1];out[7]=0;
  out[8]=(xz+wy)*scale[2];out[9]=(yz-wx)*scale[2];out[10]=(1-(xx+yy))*scale[2];out[11]=0;
  out[12]=translation[0];out[13]=translation[1];out[14]=translation[2];out[15]=1;
  return out;
}

function readMaterial(document, primitive, textureFiles) {
  const material = document.materials?.[primitive.material] || {};
  const pbr = material.pbrMetallicRoughness || {};
  const baseFactor = pbr.baseColorFactor || [1, 1, 1, 1];
  const emissiveFactor = material.emissiveFactor || [0, 0, 0];
  const emissiveStrength = material.extensions?.KHR_materials_emissive_strength?.emissiveStrength ?? 1;
  const output = {
    color: baseFactor.slice(0, 3),
    opacity: baseFactor[3] ?? 1,
    metalness: pbr.metallicFactor ?? 1,
    roughness: pbr.roughnessFactor ?? 1,
    emissiveColor: emissiveFactor,
    emissiveIntensity: emissiveStrength,
    alphaMode: material.alphaMode || "OPAQUE",
    alphaCutoff: material.alphaCutoff ?? 0.5,
    doubleSided: material.doubleSided === true,
    normalScale: material.normalTexture?.scale ?? 1,
    occlusionStrength: material.occlusionTexture?.strength ?? 1
  };
  const textureSlots = [
    ["baseColorMap", pbr.baseColorTexture],
    ["metallicRoughnessMap", pbr.metallicRoughnessTexture],
    ["normalMap", material.normalTexture],
    ["emissiveMap", material.emissiveTexture],
    ["occlusionMap", material.occlusionTexture]
  ];
  for (const [role, info] of textureSlots) {
    const textureIndex = info?.index;
    if (!Number.isInteger(textureIndex)) continue;
    const texture = document.textures?.[textureIndex];
    ensure(texture && Number.isInteger(texture.source), "glTF " + role + " references a missing texture image.");
    const image = document.images?.[texture.source];
    ensure(image, "glTF " + role + " references a missing image.");
    const key = "gltf-image-" + textureIndex;
    textureFiles.set(key, image);
    output[role] = key;
  }
  if (output.alphaMode === "BLEND") output.opacity = Math.min(output.opacity, baseFactor[3] ?? 1);
  return output;
}

export async function parseGLTF(input, files = []) {
  let document,binaryChunk=null;
  if(input instanceof ArrayBuffer) {
    const decoded=decodeGLB(input);document=decoded.json;binaryChunk=decoded.bin;
  } else if(input&&typeof input==="object"&&typeof input.text==="function") {
    document=JSON.parse(await input.text());
  } else throw new TypeError("glTF input must be an ArrayBuffer or File.");
  ensure(document.asset?.version?.startsWith("2."),"Only glTF 2.0 assets are supported.");
  ensure((document.nodes||[]).length<=MAX_NODES,"glTF scene exceeds the node limit.");
  for(const extension of document.extensionsRequired||[]) {
    if(!["KHR_mesh_quantization","KHR_texture_transform"].includes(extension)) {
      throw new Error("Required glTF extension is unsupported: "+extension);
    }
  }
  const inputBytes=input?.size||input?.byteLength||0;
  const totalFiles=inputBytes+files.reduce((sum,file)=>sum+(file===input?0:(file.size||0)),0);
  ensure(totalFiles<=MAX_TOTAL_BUFFER_BYTES,"glTF asset set exceeds the 256 MB import limit.");
  const fileMap=new Map();
  for(const file of files) {
    fileMap.set(file.name,file);
    fileMap.set(file.name.split("/").pop(),file);
  }
  const buffers=[];
  for(let index=0;index<(document.buffers||[]).length;index++) {
    const descriptor=document.buffers[index];
    let bytes;
    if(descriptor.uri?.startsWith("data:")) bytes=decodeBase64DataUri(descriptor.uri).bytes.buffer;
    else if(!descriptor.uri&&index===0&&binaryChunk) bytes=binaryChunk;
    else if(descriptor.uri) {
      const normalized=descriptor.uri.split("/").pop();
      const file=fileMap.get(descriptor.uri)||fileMap.get(normalized);
      if(!file) throw new Error("glTF buffer '"+descriptor.uri+"' is missing. Select the .gltf and its .bin file together.");
      bytes=await file.arrayBuffer();
    } else throw new Error("glTF buffer "+index+" has no data source.");
    ensure(bytes.byteLength>=descriptor.byteLength,"glTF buffer is shorter than its declared byteLength.");
    buffers.push(bytes);
  }
  const textureFiles=new Map();
  const nodeRecords=(document.nodes||[]).map((node,index)=>{
    const record={
      index,node,
      name:String(node.name||("Node "+(index+1))).slice(0,96),
      parent:null,children:[],
      geometry:null,material:null,
      position:[0,0,0],rotation:[0,0,0],scale:[1,1,1],
      translation:[...(node.translation||[0,0,0])],
      rotationQuaternion:[...(node.rotation||[0,0,0,1])],
      localMatrix:matrixFromNode(node)
    };
    decomposeLocalMatrix(record.localMatrix,record);
    return record;
  });
  for(const record of nodeRecords) {
    for(const childIndex of record.node.children||[]) {
      ensure(Number.isInteger(childIndex)&&nodeRecords[childIndex],"glTF child node index is invalid.");
      ensure(!nodeRecords[childIndex].parent,"glTF node has multiple parents.");
      nodeRecords[childIndex].parent=record;
      record.children.push(nodeRecords[childIndex]);
    }
  }
  const nodeVisit=new Uint8Array(nodeRecords.length);
  const validateHierarchy=record=>{
    if(nodeVisit[record.index]===1)throw new Error("glTF node hierarchy contains a cycle.");
    if(nodeVisit[record.index]===2)return;
    nodeVisit[record.index]=1;
    for(const child of record.children)validateHierarchy(child);
    nodeVisit[record.index]=2;
  };
  for(const record of nodeRecords)validateHierarchy(record);
  for(const record of nodeRecords) {
    if(!Number.isInteger(record.node.mesh)) continue;
    const mesh=document.meshes?.[record.node.mesh];
    ensure(mesh&&Array.isArray(mesh.primitives),"glTF mesh reference is invalid.");
    let first=true;
    for(let primitiveIndex=0;primitiveIndex<mesh.primitives.length;primitiveIndex++) {
      const primitive=mesh.primitives[primitiveIndex];
      ensure((primitive.mode??4)===4,"Only triangle-list glTF primitives are supported.");
      const attributes=primitive.attributes||{};
      ensure(Number.isInteger(attributes.POSITION),"glTF primitive is missing POSITION.");
      const positions=readAccessor(document,buffers,attributes.POSITION);
      const normals=Number.isInteger(attributes.NORMAL)?readAccessor(document,buffers,attributes.NORMAL):null;
      const uvs=Number.isInteger(attributes.TEXCOORD_0)?readAccessor(document,buffers,attributes.TEXCOORD_0):null;
      const joints=Number.isInteger(attributes.JOINTS_0)?readAccessor(document,buffers,attributes.JOINTS_0):null;
      const weights=Number.isInteger(attributes.WEIGHTS_0)?readAccessor(document,buffers,attributes.WEIGHTS_0):null;
      ensure(Boolean(joints)===Boolean(weights),"glTF skin data requires both JOINTS_0 and WEIGHTS_0.");
      ensure(!joints||(joints.length===positions.length&&weights.length===positions.length),
        "glTF skin attribute counts differ from POSITION.");
      if(joints) for(let vertex=0;vertex<joints.length;vertex++){
        ensure(joints[vertex].length===4&&weights[vertex].length===4,
          "glTF JOINTS_0 and WEIGHTS_0 must be VEC4.");
        ensure(joints[vertex].every(value=>Number.isInteger(value)&&value>=0&&value<=65535),
          "glTF joint index is invalid.");
        ensure(weights[vertex].every(value=>Number.isFinite(value)&&value>=0)&&
          weights[vertex].some(value=>value>0),"glTF vertex weights are invalid.");
      }
      const indices=Number.isInteger(primitive.indices)
        ? readAccessor(document,buffers,primitive.indices).map(values=>values[0])
        : positions.map((_,index)=>index);
      ensure(indices.length%3===0,"glTF triangle index count is not divisible by three.");
      ensure(!normals||normals.length===positions.length,"glTF NORMAL count differs from POSITION.");
      ensure(!uvs||uvs.length===positions.length,"glTF TEXCOORD_0 count differs from POSITION.");
      const triangles=[];
      for(let index=0;index<indices.length;index+=3) {
        const triangle=[];
        for(let corner=0;corner<3;corner++) {
          const vertexIndex=indices[index+corner];
          ensure(Number.isInteger(vertexIndex)&&vertexIndex>=0&&vertexIndex<positions.length,"glTF index is out of range.");
          const p=positions[vertexIndex];
          ensure(p.length>=3&&p.slice(0,3).every(Number.isFinite),"glTF position is invalid.");
          const n=normals?normals[vertexIndex].slice(0,3):null;
          const uv=uvs?uvs[vertexIndex].slice(0,2):null;
          if(joints){
            const jointIndices=joints[vertexIndex].slice(0,4);
            const jointWeights=weights[vertexIndex].slice(0,4);
            const total=jointWeights.reduce((sum,value)=>sum+value,0);
            ensure(total>1e-8,"glTF vertex weights cannot all be zero.");
            triangle.push({p:p.slice(0,3),n,uv,joints:jointIndices,weights:jointWeights.map(value=>value/total)});
          }else triangle.push({p:p.slice(0,3),n,uv});
        }
        triangles.push(triangle);
      }
      const geometry=geometryFromTriangles(triangles,record.name);
      const material=readMaterial(document,primitive,textureFiles);
      if(first) {
        record.geometry=geometry;record.material=material;first=false;
      } else {
        const extra={
          name:record.name+" / Primitive "+(primitiveIndex+1),
          geometry, ...material,
          position:[0,0,0],rotation:[0,0,0],scale:[1,1,1],
          skinIndex:record.node.skin,
          parent:record
        };
        record.children.push({index:-1,node:{},name:extra.name,parent:record,children:[],instance:extra,position:extra.position,rotation:extra.rotation,scale:extra.scale,localMatrix:null});
      }
    }
  }
  const selectedScene=document.scenes?.[document.scene??0];
  const roots=selectedScene?.nodes || nodeRecords.map(record=>record.index).filter(index=>!nodeRecords[index].parent);
  const result=[];
  const byRecord=new Map();
  const appendRecord=(record,parent=null)=>{
    const instance=record.instance||{
      name:record.name,geometry:record.geometry,
      ...(record.material||{}),
      position:[...record.position],rotation:[...record.rotation],scale:[...record.scale],
      localMatrix:record.localMatrix?new Float32Array(record.localMatrix):null,
      webideGroup:!record.geometry,
      skinIndex:record.node.skin,
      webideNodeIndex:record.index,
      rotationQuaternion:[...(record.node.rotation||[0,0,0,1])],
      gltfTRS:{
        position:[...(record.node.translation||record.position)],
        rotation:[...(record.node.rotation||[0,0,0,1])],
        scale:[...(record.node.scale||record.scale)]
      },
      parent
    };
    instance.webideNodeIndex=record.index;
    instance.parent=parent;
    result.push(instance);
    byRecord.set(record,instance);
    for(const child of record.children) appendRecord(child,instance);
  };
  for(const rootIndex of roots) {
    const root=nodeRecords[rootIndex];
    ensure(root,"glTF scene root index is invalid.");
    appendRecord(root,null);
  }
  const parsedSkins=(document.skins||[]).map((skin,skinIndex)=>{
    ensure(Array.isArray(skin.joints)&&skin.joints.length>0&&skin.joints.length<=256,
      "glTF skin must contain between 1 and 256 joints.");
    const joints=skin.joints.map(nodeIndex=>{
      ensure(Number.isInteger(nodeIndex)&&nodeRecords[nodeIndex],"glTF skin references an invalid joint node.");
      return nodeRecords[nodeIndex];
    });
    const inverseBindMatrices=Number.isInteger(skin.inverseBindMatrices)
      ? readAccessor(document,buffers,skin.inverseBindMatrices).map(matrix=>{
          ensure(matrix.length===16&&matrix.every(Number.isFinite),"glTF inverse bind matrix is invalid.");
          return new Float32Array(matrix);
        })
      : joints.map(()=>new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]));
    ensure(inverseBindMatrices.length===joints.length,
      "glTF inverse bind matrix count differs from joint count.");
    return {name:skin.name||("Skin "+(skinIndex+1)),joints,inverseBindMatrices,skeleton:skin.skeleton??null};
  });
  for(const record of nodeRecords){
    if(!Number.isInteger(record.node.skin)) continue;
    const skin=parsedSkins[record.node.skin];
    ensure(skin,"glTF node references a missing skin.");
    ensure(record.geometry?.skinJoints||record.children.some(child=>child.instance?.geometry?.skinJoints),
      "glTF node uses a skin but its mesh has no JOINTS_0/WEIGHTS_0 attributes.");
  }
  for(const record of nodeRecords){
    if(!Number.isInteger(record.node.skin)) continue;
    const skin=parsedSkins[record.node.skin];
    const instance=byRecord.get(record);
    if(instance) instance.skin={
      name:skin.name,
      joints:skin.joints.map(joint=>{
        const target=byRecord.get(joint);
        ensure(target,"glTF skin joint is outside the selected scene hierarchy.");
        return target;
      }),
      inverseBindMatrices:skin.inverseBindMatrices.map(matrix=>new Float32Array(matrix)),
      skeletonIndex:skin.skeleton
    };
    for(const child of record.children){
      if(child.instance&&child.instance.geometry?.skinJoints) child.instance.skin=instance?.skin||null;
    }
  }
  const animations=[];
  for(let animationIndex=0;animationIndex<(document.animations||[]).length;animationIndex++){
    const sourceAnimation=document.animations[animationIndex];
    const channels=[];
    for(const channel of sourceAnimation.channels||[]){
      const target=channel.target;
      ensure(target&&nodeRecords[target.node],"glTF animation channel references an invalid target node.");
      ensure(["translation","rotation","scale"].includes(target.path),
        "glTF morph-weight animation is not supported; only translation, rotation and scale channels are accepted.");
      ensure(!nodeRecords[target.node].node.matrix,
        "glTF animation cannot target a node authored with a matrix transform.");
      const sampler=sourceAnimation.samplers?.[channel.sampler];
      ensure(sampler,"glTF animation sampler is missing.");
      const times=readAccessor(document,buffers,sampler.input).map(value=>value[0]);
      const outputValues=readAccessor(document,buffers,sampler.output);
      ensure(times.length>0&&times.every(Number.isFinite),"glTF animation keyframe times are invalid.");
      for(let i=1;i<times.length;i++) ensure(times[i]>times[i-1],"glTF animation keyframe times must be strictly increasing.");
      const components=target.path==="rotation"?4:3;
      const interpolation=sampler.interpolation||"LINEAR";
      ensure(["LINEAR","STEP","CUBICSPLINE"].includes(interpolation),
        "glTF animation interpolation mode is unsupported: "+interpolation);
      const multiplier=interpolation==="CUBICSPLINE"?3:1;
      ensure(outputValues.length===times.length*multiplier&&
        outputValues.every(value=>value.length===components&&value.every(Number.isFinite)),
        "glTF animation output count or component width is invalid.");
      channels.push({nodeIndex:target.node,path:target.path,interpolation,
        times:new Float32Array(times),values:new Float32Array(outputValues.flat())});
    }
    if(channels.length) animations.push({
      name:String(sourceAnimation.name||("Animation "+(animationIndex+1))).slice(0,128),
      duration:Math.max(...channels.map(channel=>channel.times[channel.times.length-1])),
      channels
    });
  }
  for(const animation of animations){
    for(const channel of animation.channels){
      const target=byRecord.get(nodeRecords[channel.nodeIndex]);
      ensure(target,"glTF animation target is outside the selected scene hierarchy.");
      channel.targetObject=target;
    }
  }
  for(const [key,image] of textureFiles) {
    const sourceImage=document.images[document.textures?.[Number(key.replace("gltf-image-",""))]?.source];
    let file=null;
    if(sourceImage?.uri?.startsWith("data:")) {
      const decoded=decodeBase64DataUri(sourceImage.uri);
      file=new File([decoded.bytes],key+"."+(decoded.mimeType.split("/")[1]||"bin"),{type:decoded.mimeType});
    } else if(sourceImage?.uri) {
      const found=fileMap.get(sourceImage.uri)||fileMap.get(sourceImage.uri.split("/").pop());
      if(found) file=found;
      else throw new Error("glTF image '"+sourceImage.uri+"' is missing. Select the related image file together.");
    } else if(Number.isInteger(sourceImage?.bufferView)) {
      const view= document.bufferViews[sourceImage.bufferView];
      const buffer=buffers[view.buffer];
      const bytes=buffer.slice(view.byteOffset||0,(view.byteOffset||0)+view.byteLength);
      file=new File([bytes],key+"."+(sourceImage.mimeType?.split("/")[1]||"bin"),{type:sourceImage.mimeType||"application/octet-stream"});
    }
    if(file) textureFiles.set(key,file);
  }
  return {objects:result,textures:textureFiles,animations};
}

export async function parseMeshFile(file, associatedFiles = [file]) {
  if(!file||typeof file.name!=="string") throw new TypeError("A mesh file is required.");
  if((file.size||0)>MAX_FILE_BYTES) throw new RangeError("A mesh file cannot exceed 128 MB.");
  const extension = file.name.toLowerCase().split(".").pop();
  if (extension === "fbx") {
    const { parseFBX } = await import("./fbx-import.js");
    return parseFBX(file);
  }
  if (extension === "obj") {
    const fileMap = new Map();
    for (const candidate of associatedFiles || []) {
      fileMap.set(candidate.name, candidate);
      fileMap.set(candidate.name.split(/[\\/]/).pop(), candidate);
    }
    const textureFiles = new Map();
    const materials = new Map();
    const objText = await file.text();
    const libraries = objText.split(/\r?\n/).map(line => /^\s*mtllib\s+(.+?)\s*$/.exec(line)?.[1]).filter(Boolean);
    for (const libraryEntry of libraries) {
      const names = libraryEntry.match(/"[^"]+"|'[^']+'|\S+/g) || [];
      for (const rawName of names) {
        const name = rawName.replace(/^["']|["']$/g, "");
        const library = fileMap.get(name) || fileMap.get(name.split(/[\\/]/).pop());
        if (!library) throw new Error("OBJ material library '" + name + "' is missing. Select the .mtl file together with the .obj file.");
        const parsedTextures = new Map(fileMap);
        const parsed = parseMTL(await library.text(), parsedTextures);
        for (const [materialName, material] of parsed) {
          materials.set(materialName, material);
          for (const [role, textureName] of Object.entries(material._textureFiles || {})) {
            const textureFile = fileMap.get(textureName) || fileMap.get(textureName.split(/[\\/]/).pop());
            if (!textureFile) throw new Error("MTL texture '" + textureName + "' is missing. Select it with the OBJ and MTL files.");
            textureFiles.set(material[role], textureFile);
          }
        }
      }
    }
    const objects = parseOBJ(objText, file.name, materials);
    return { objects, textures: textureFiles, animations: [] };
  }
  if (extension === "glb") return await parseGLTF(await file.arrayBuffer(), associatedFiles);
  if (extension === "gltf") return await parseGLTF(file, associatedFiles);
  throw new Error("Unsupported mesh format. Supported formats are OBJ, FBX, glTF 2.0 and GLB 2.0.");
}
