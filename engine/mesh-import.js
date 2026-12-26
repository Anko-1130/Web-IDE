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
      radiusSquared=Math.max(radiusSquared,
        vertex.p[0]**2+vertex.p[1]**2+vertex.p[2]**2);
      if(data.length/8>MAX_VERTICES) throw new RangeError("Mesh exceeds the 1.5 million vertex import limit.");
    }
  }
  ensure(data.length>=24,"Mesh has no non-degenerate triangles.");
  const vertices=new Float32Array(data);
  return {
    name,
    vertices,
    count:vertices.length/8,
    topology:"triangle-list",
    boundsRadius:Math.sqrt(radiusSquared)
  };
}

function parseIndex(raw, length, line, label) {
  const value=Number(raw);
  if(!Number.isInteger(value)||value===0) throw new Error("OBJ line "+line+": invalid "+label+" index.");
  const index=value>0?value-1:length+value;
  if(index<0||index>=length) throw new Error("OBJ line "+line+": "+label+" index is out of range.");
  return index;
}

export function parseOBJ(text, filename = "Imported OBJ") {
  ensure(typeof text==="string","OBJ source must be text.");
  ensure(text.length<=MAX_FILE_BYTES,"OBJ text exceeds the 128 MB import limit.");
  const positions=[],uvs=[],normals=[];
  const groups=[];
  let current={name:filename.replace(/\.[^.]+$/,""),triangles:[]};
  groups.push(current);
  const lines=text.split(/\r?\n/);
  let faceCount=0;
  for(let lineIndex=0;lineIndex<lines.length;lineIndex++) {
    const raw=lines[lineIndex].trim();
    if(!raw||raw.startsWith("#")) continue;
    const parts=raw.split(/\s+/);
    const command=parts.shift();
    if(command==="v") {
      if(parts.length<3) throw new Error("OBJ line "+(lineIndex+1)+": vertex requires x, y and z.");
      const point=parts.slice(0,3).map(Number);
      if(!point.every(Number.isFinite)) throw new Error("OBJ line "+(lineIndex+1)+": vertex coordinates must be finite.");
      positions.push(point);
    } else if(command==="vt") {
      const point=parts.slice(0,2).map(Number);
      if(point.length<2||!point.every(Number.isFinite)) throw new Error("OBJ line "+(lineIndex+1)+": invalid texture coordinate.");
      uvs.push(point);
    } else if(command==="vn") {
      const point=parts.slice(0,3).map(Number);
      if(point.length<3||!point.every(Number.isFinite)) throw new Error("OBJ line "+(lineIndex+1)+": invalid normal.");
      const length=Math.hypot(...point)||1;
      normals.push(point.map(value=>value/length));
    } else if(command==="o"||command==="g") {
      const name=parts.join(" ").trim();
      if(name) {
        if(current.triangles.length===0) current.name=name;
        else {current={name,triangles:[]};groups.push(current);}
      }
    } else if(command==="f") {
      if(parts.length<3) throw new Error("OBJ line "+(lineIndex+1)+": face requires at least three vertices.");
      if(++faceCount>MAX_VERTICES) throw new RangeError("OBJ exceeds the face import limit.");
      const face=parts.map(token=>{
        const fields=token.split("/");
        const p=parseIndex(fields[0],positions.length,lineIndex+1,"position");
        const uv=fields[1]?uvs[parseIndex(fields[1],uvs.length,lineIndex+1,"UV")]:null;
        const n=fields[2]?normals[parseIndex(fields[2],normals.length,lineIndex+1,"normal")]:null;
        return {p:positions[p],uv,n};
      });
      for(let index=1;index<face.length-1;index++) {
        current.triangles.push([face[0],face[index],face[index+1]]);
      }
    }
  }
  ensure(positions.length>0,"OBJ file contains no vertex positions.");
  return groups.filter(group=>group.triangles.length).map(group=>({
    name:group.name||filename,
    geometry:geometryFromTriangles(group.triangles,group.name),
    position:[0,0,0],rotation:[0,0,0],scale:[1,1,1],
    color:[0.72,0.74,0.78],metalness:0,roughness:0.72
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

function readAccessor(document,buffers,index) {
  const accessor=document.accessors?.[index];
  ensure(accessor,"glTF accessor "+index+" is missing.");
  ensure(!accessor.sparse,"Sparse glTF accessors are not supported by this importer.");
  const component=COMPONENTS[accessor.componentType];
  const components=TYPE_SIZE[accessor.type];
  ensure(component&&components,"glTF accessor has an unsupported component type.");
  ensure(Number.isInteger(accessor.count)&&accessor.count>=0&&accessor.count<=MAX_VERTICES,
    "glTF accessor count is invalid or exceeds the import limit.");
  const viewInfo=document.bufferViews?.[accessor.bufferView];
  ensure(viewInfo,"glTF accessor buffer view is missing.");
  const buffer=buffers[viewInfo.buffer];
  ensure(buffer,"glTF buffer data is missing.");
  const stride=viewInfo.byteStride||component.bytes*components;
  ensure(stride>=component.bytes*components&&stride%component.bytes===0,"glTF buffer stride is invalid.");
  const start=(viewInfo.byteOffset||0)+(accessor.byteOffset||0);
  const end=start+Math.max(0,accessor.count-1)*stride+component.bytes*components;
  ensure(start>=0&&end<=buffer.byteLength,"glTF accessor reads outside its buffer.");
  const dataView=new DataView(buffer);
  const result=new Array(accessor.count);
  for(let row=0;row<accessor.count;row++) {
    const values=new Array(components);
    for(let col=0;col<components;col++) {
      let value=component.get(dataView,start+row*stride+col*component.bytes);
      if(accessor.normalized&&component.normalized) {
        const max=component.bytes===1?127:component.bytes===2?32767:4294967295;
        if(component.signed) value=Math.max(-1,value/max);
        else value=value/max;
      }
      values[col]=value;
    }
    result[row]=values;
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

function readMaterial(document,primitive,textureFiles) {
  const material=document.materials?.[primitive.material]||{};
  const pbr=material.pbrMetallicRoughness||{};
  const factor=pbr.baseColorFactor||[1,1,1,1];
  const output={
    color:factor.slice(0,3),
    opacity:factor[3]??1,
    metalness:pbr.metallicFactor??1,
    roughness:pbr.roughnessFactor??1,
    emissiveColor:material.emissiveFactor||[0,0,0],
    emissiveIntensity:1
  };
  const textureIndex=pbr.baseColorTexture?.index;
  if(Number.isInteger(textureIndex)) {
    const texture=document.textures?.[textureIndex];
    const image=document.images?.[texture?.source];
    if(image) {
      const key="gltf-image-"+textureIndex;
      textureFiles.set(key,image);
      output.baseColorMap=key;
    }
  }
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
          triangle.push({p:p.slice(0,3),n,uv});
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
      parent
    };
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
  return {objects:result,textures:textureFiles};
}

export async function parseMeshFile(file, associatedFiles = [file]) {
  if(!file||typeof file.name!=="string") throw new TypeError("A mesh file is required.");
  if((file.size||0)>MAX_FILE_BYTES) throw new RangeError("A mesh file cannot exceed 128 MB.");
  const extension=file.name.toLowerCase().split(".").pop();
  if(extension==="obj") return {objects:parseOBJ(await file.text(),file.name),textures:new Map()};
  if(extension==="glb") return await parseGLTF(await file.arrayBuffer(),associatedFiles);
  if(extension==="gltf") return await parseGLTF(file,associatedFiles);
  throw new Error("Unsupported mesh format. Supported formats are OBJ, glTF 2.0 and GLB 2.0.");
}
