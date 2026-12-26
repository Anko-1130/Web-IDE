const MAX_FILE_BYTES = 128 * 1024 * 1024;
const MAX_VERTICES = 1_500_000;
const BINARY_MAGIC = "Kaydara FBX Binary  \0\x1a\0";

function ensure(value, message) { if (!value) throw new Error(message); }
function finiteVector(values, fallback) {
  const result=(values||fallback).map(Number);
  ensure(result.length>=3&&result.slice(0,3).every(Number.isFinite),"FBX transform contains invalid coordinates.");
  return result.slice(0,3);
}
function geometryFromTriangles(triangles,name) {
  const data=[];let radiusSquared=0;
  for(const triangle of triangles){
    const [a,b,c]=triangle;
    const ab=b.p.map((v,i)=>v-a.p[i]),ac=c.p.map((v,i)=>v-a.p[i]);
    const cross=[ab[1]*ac[2]-ab[2]*ac[1],ab[2]*ac[0]-ab[0]*ac[2],ab[0]*ac[1]-ab[1]*ac[0]];
    const length=Math.hypot(...cross);if(length<1e-10)continue;
    const face=cross.map(v=>v/length);
    for(const v of triangle){
      const n=v.n||face,uv=v.uv||[0,0];
      ensure([...v.p,...n,...uv].every(Number.isFinite),"FBX mesh contains non-finite vertex data.");
      data.push(...v.p,...n,...uv);
      radiusSquared=Math.max(radiusSquared,v.p[0]**2+v.p[1]**2+v.p[2]**2);
      ensure(data.length/8<=MAX_VERTICES,"FBX mesh exceeds the vertex limit.");
    }
  }
  ensure(data.length>=24,"FBX geometry contains no non-degenerate triangles.");
  const vertices=new Float32Array(data);
  return {name,vertices,count:vertices.length/8,topology:"triangle-list",boundsRadius:Math.sqrt(radiusSquared)};
}
function readArrayBlock(text,name) {
  const escaped=name.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
  const match=new RegExp("\\b"+escaped+"\\s*:\\s*\\*\\d+\\s*\\{\\s*a\\s*:\\s*([\\s\\S]*?)\\}").exec(text);
  if(!match)return [];
  return match[1].split(/[\s,]+/).filter(Boolean).map(Number);
}
function parseAscii(text,filename) {
  const vertices=readArrayBlock(text,"Vertices"),polygons=readArrayBlock(text,"PolygonVertexIndex");
  ensure(vertices.length>=9&&vertices.length%3===0,"FBX ASCII mesh has invalid Vertices data.");
  ensure(polygons.length>=3,"FBX ASCII mesh has no PolygonVertexIndex data.");
  ensure(vertices.length/3<=MAX_VERTICES,"FBX mesh exceeds the vertex limit.");
  ensure(vertices.every(Number.isFinite)&&polygons.every(Number.isInteger),"FBX mesh arrays contain invalid values.");
  const normalBlock=readArrayBlock(text,"Normals");
  const normalIndices=readArrayBlock(text,"NormalsIndex");
  const uvBlock=readArrayBlock(text,"UV");
  const uvIndices=readArrayBlock(text,"UVIndex");
  const normalLayer=/LayerElementNormal:[\s\S]*?MappingInformationType\s*:\s*"([^"]+)"[\s\S]*?ReferenceInformationType\s*:\s*"([^"]+)"/.exec(text);
  const uvLayer=/LayerElementUV:[\s\S]*?MappingInformationType\s*:\s*"([^"]+)"[\s\S]*?ReferenceInformationType\s*:\s*"([^"]+)"/.exec(text);
  const normalMapping=normalLayer?.[1]||"ByPolygonVertex",normalReference=normalLayer?.[2]||"Direct";
  const uvMapping=uvLayer?.[1]||"ByPolygonVertex",uvReference=uvLayer?.[2]||"Direct";
  const triangles=[];let polygon=[],polygonIndex=0,polygonVertex=0;
  const vertexCount=vertices.length/3;
  const vertexAt=(sourceIndex,polyIndex,polyVertex)=>{
    ensure(sourceIndex>=0&&sourceIndex<vertexCount,"FBX polygon vertex index is out of range.");
    const p=vertices.slice(sourceIndex*3,sourceIndex*3+3);
    let n=null,uv=null;
    const mapped=(mode,corner,polygonNo,source)=>mode==="ByVertice"||mode==="ByVertex"?source:mode==="ByPolygon"?polygonNo:mode==="AllSame"?0:corner;
    if(normalBlock.length){
      const mappedIndex=mapped(normalMapping,polyVertex,polyIndex,sourceIndex);
      const directIndex=normalReference==="IndexToDirect"||normalReference==="Index"?normalIndices[mappedIndex]:mappedIndex;
      if(Number.isInteger(directIndex)&&directIndex>=0&&directIndex*3+2<normalBlock.length){
        n=normalBlock.slice(directIndex*3,directIndex*3+3);const len=Math.hypot(...n)||1;n=n.map(v=>v/len);
      }
    }
    if(uvBlock.length){
      const mappedIndex=mapped(uvMapping,polyVertex,polyIndex,sourceIndex);
      const directIndex=uvReference==="IndexToDirect"||uvReference==="Index"?uvIndices[mappedIndex]:mappedIndex;
      if(Number.isInteger(directIndex)&&directIndex>=0&&directIndex*2+1<uvBlock.length)uv=uvBlock.slice(directIndex*2,directIndex*2+2);
    }
    return {p,n,uv};
  };
  for(const encoded of polygons){
    const end=encoded<0,index=end?-encoded-1:encoded;
    polygon.push(index);
    if(end){
      if(polygon.length>=3){
        const face=polygon.map((source,corner)=>vertexAt(source,polygonIndex,polygonVertex+corner));
        for(let i=1;i<face.length-1;i++)triangles.push([face[0],face[i],face[i+1]]);
      }
      polygonVertex+=polygon.length;polygon=[];polygonIndex++;
    }
  }
  ensure(polygon.length===0,"FBX polygon index stream ended before the last polygon.");
  const nameMatch=/Geometry:\s*[^,]*,\s*"([^"]+)"/.exec(text);
  return [{
    name:(nameMatch?.[1]||filename.replace(/\.fbx$/i,"")).replace(/^Geometry::/,""),
    geometry:geometryFromTriangles(triangles,nameMatch?.[1]||filename),
    position:[0,0,0],rotation:[0,0,0],scale:[1,1,1],
    color:[0.72,0.74,0.78],metalness:0,roughness:0.72
  }];
}
async function inflate(bytes) {
  if(typeof DecompressionStream!=="function")throw new Error("圧縮されたFBX配列にはDecompressionStream対応ブラウザーが必要です。");
  const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate"));
  return await new Response(stream).arrayBuffer();
}
async function parseBinary(arrayBuffer,filename) {
  const view=new DataView(arrayBuffer),bytes=new Uint8Array(arrayBuffer);
  ensure(bytes.length>=27&&new TextDecoder().decode(bytes.slice(0,23))==="Kaydara FBX Binary  \0\x1a","FBX binary header is invalid.");
  const version=view.getUint32(23,true),wide=version>=7500,headerSize=wide?25:13;
  ensure(version>=7000&&version<=8000,"Unsupported FBX binary version "+version+".");
  let offset=27,nodesRead=0;
  const readString=(start,length)=>new TextDecoder().decode(bytes.slice(start,start+length));
  async function readNode(endLimit,depth=0){
    if(depth>64||++nodesRead>1_000_000)throw new RangeError("FBX node hierarchy exceeds parser limits.");
    const headerStart=offset;
    if(offset+headerSize>endLimit)return null;
    const endOffset=wide?Number(view.getBigUint64(offset,true)):view.getUint32(offset,true);offset+=wide?8:4;
    const propertyCount=wide?Number(view.getBigUint64(offset,true)):view.getUint32(offset,true);offset+=wide?8:4;
    const propertyLength=wide?Number(view.getBigUint64(offset,true)):view.getUint32(offset,true);offset+=wide?8:4;
    const nameLength=view.getUint8(offset++);
    if(endOffset===0&&propertyCount===0&&propertyLength===0&&nameLength===0){offset=headerStart+headerSize;return null;}
    ensure(Number.isSafeInteger(endOffset)&&endOffset>offset&&endOffset<=endLimit&&endOffset<=arrayBuffer.byteLength,"FBX node end offset is invalid.");
    const name=readString(offset,nameLength);offset+=nameLength;
    const props=[];const propsStart=offset;
    for(let i=0;i<propertyCount;i++){
      ensure(offset<endOffset,"FBX property list is truncated.");
      const type=String.fromCharCode(view.getUint8(offset++));
      if(type==="Y"){props.push(view.getInt16(offset,true));offset+=2;}
      else if(type==="C"){props.push(view.getUint8(offset)!==0);offset+=1;}
      else if(type==="I"){props.push(view.getInt32(offset,true));offset+=4;}
      else if(type==="F"){props.push(view.getFloat32(offset,true));offset+=4;}
      else if(type==="D"){props.push(view.getFloat64(offset,true));offset+=8;}
      else if(type==="L"){props.push(Number(view.getBigInt64(offset,true)));offset+=8;}
      else if(type==="S"||type==="R"){
        const length=view.getUint32(offset,true);offset+=4;
        ensure(length<=endOffset-offset,"FBX string/raw property exceeds node bounds.");
        props.push(type==="S"?readString(offset,length):arrayBuffer.slice(offset,offset+length));offset+=length;
      } else if("fdlibc".includes(type)){
        const length=view.getUint32(offset,true);offset+=4;
        const encoding=view.getUint32(offset,true);offset+=4;
        const compressedLength=view.getUint32(offset,true);offset+=4;
        const bytesPer=type==="b"||type==="c"?1:type==="f"||type==="i"?4:8;
        ensure(length<=MAX_FILE_BYTES/bytesPer&&compressedLength<=endOffset-offset,"FBX array property exceeds limits.");
        let raw=arrayBuffer.slice(offset,offset+compressedLength);offset+=compressedLength;
        if(encoding===1)raw=await inflate(raw);
        else ensure(encoding===0,"FBX array uses an unsupported compression encoding.");
        ensure(raw.byteLength===length*bytesPer,"FBX array decoded length is invalid.");
        const arrayView=new DataView(raw),values=new Array(length);
        for(let j=0;j<length;j++){
          const at=j*bytesPer;
          values[j]=type==="f"?arrayView.getFloat32(at,true):type==="d"?arrayView.getFloat64(at,true):type==="i"?arrayView.getInt32(at,true):type==="l"?Number(arrayView.getBigInt64(at,true)):type==="b"?arrayView.getUint8(at):arrayView.getInt8(at);
        }
        props.push(values);
      } else throw new Error("Unsupported FBX binary property type: "+type);
    }
    ensure(offset-propsStart===propertyLength,"FBX property list length does not match its node header.");
    const children=[];
    while(offset<endOffset){
      const child=await readNode(endOffset,depth+1);
      if(!child)break;
      children.push(child);
    }
    offset=endOffset;
    return {name,props,children};
  }
  const roots=[];
  while(offset+headerSize<=arrayBuffer.byteLength){
    const node=await readNode(arrayBuffer.byteLength,0);
    if(!node)break;
    roots.push(node);
  }
  const all=[];
  const visit=node=>{all.push(node);for(const child of node.children)visit(child);};
  roots.forEach(visit);
  const findChildren=(node,name)=>node?.children?.filter(child=>child.name===name)||[];
  const objects=all.find(node=>node.name==="Objects");
  const connections=all.find(node=>node.name==="Connections");
  const models=new Map(),geometries=new Map(),materials=new Map();
  for(const node of findChildren(objects,"Model"))models.set(Number(node.props[0]),node);
  for(const node of findChildren(objects,"Geometry"))if(node.props[2]==="Mesh")geometries.set(Number(node.props[0]),node);
  for(const node of findChildren(objects,"Material"))materials.set(Number(node.props[0]),node);
  const geometryParents=new Map(),materialParents=new Map();
  for(const link of findChildren(connections,"C")){
    const [kind,child,parent]=link.props.map(String);
    if(kind==="OO"&&geometries.has(Number(child)))geometryParents.set(Number(child),Number(parent));
    if(kind==="OO"&&materials.has(Number(child)))materialParents.set(Number(child),Number(parent));
  }
  const result=[];
  for(const [geometryId,geometryNode] of geometries){
    const modelId=geometryParents.get(geometryId),model=models.get(modelId);
    const verticesNode=findChildren(geometryNode,"Vertices")[0];
    const polygonsNode=findChildren(geometryNode,"PolygonVertexIndex")[0];
    const vertices=verticesNode?.props[0],polygons=polygonsNode?.props[0];
    ensure(Array.isArray(vertices)&&Array.isArray(polygons)&&vertices.length>=9&&vertices.length%3===0,"FBX geometry arrays are missing or invalid.");
    ensure(vertices.length/3<=MAX_VERTICES,"FBX geometry exceeds vertex limits.");
    const layerNormal=findChildren(geometryNode,"LayerElementNormal")[0];
    const layerUv=findChildren(geometryNode,"LayerElementUV")[0];
    const normals=findChildren(layerNormal,"Normals")[0]?.props[0]||[];
    const normalIndices=findChildren(layerNormal,"NormalsIndex")[0]?.props[0]||[];
    const uvs=findChildren(layerUv,"UV")[0]?.props[0]||[];
    const uvIndices=findChildren(layerUv,"UVIndex")[0]?.props[0]||[];
    const prop=(node,key)=>{
      const properties=findChildren(node,"Properties70")[0];
      const item=findChildren(properties,"P").find(p=>p.props[0]===key);
      return item?.props.slice(-3);
    };
    const position=finiteVector(prop(model,"Lcl Translation"),[0,0,0]);
    const rotation=finiteVector(prop(model,"Lcl Rotation"),[0,0,0]).map(v=>v*Math.PI/180);
    const scale=finiteVector(prop(model,"Lcl Scaling"),[1,1,1]);
    const triangles=[];let polygon=[],polygonNo=0,cornerNo=0;
    for(const encoded of polygons){
      const end=encoded<0,index=end?-encoded-1:encoded;
      ensure(Number.isInteger(index)&&index>=0&&index<vertices.length/3,"FBX polygon index is out of range.");
      polygon.push(index);
      if(end){
        const face=polygon.map((source,corner)=>{
          const nIndex=normalIndices.length?normalIndices[cornerNo+corner]:cornerNo+corner;
          const uvIndex=uvIndices.length?uvIndices[cornerNo+corner]:cornerNo+corner;
          const n=normals.length>=nIndex*3+3?normals.slice(nIndex*3,nIndex*3+3):null;
          const uv=uvs.length>=uvIndex*2+2?uvs.slice(uvIndex*2,uvIndex*2+2):null;
          return {p:vertices.slice(source*3,source*3+3),n,uv};
        });
        for(let k=1;k<face.length-1;k++)triangles.push([face[0],face[k],face[k+1]]);
        cornerNo+=polygon.length;polygon=[];polygonNo++;
      }
    }
    ensure(!polygon.length,"FBX polygon index data is truncated.");
    const materialId=[...materialParents.entries()].find(([,parent])=>parent===modelId)?.[0];
    const materialNode=materials.get(materialId);
    const diffuse=prop(materialNode,"DiffuseColor");
    const opacity=prop(materialNode,"Opacity")?.[0]??1;
    result.push({
      name:(model?.props?.[1]||geometryNode.props[1]||filename).toString().replace(/^(Model|Geometry)::/,""),
      geometry:geometryFromTriangles(triangles,geometryNode.props[1]||filename),
      position,rotation,scale,color:diffuse?diffuse.slice(0,3):[0.72,0.74,0.78],
      opacity,metalness:0,roughness:0.72,webIDEFbxModelId:modelId
    });
  }
  return result;
}
export async function parseFBX(file){
  if(!file||typeof file.arrayBuffer!=="function")throw new TypeError("FBX file is required.");
  if(file.size>MAX_FILE_BYTES)throw new RangeError("FBX file exceeds the 128 MB import limit.");
  const buffer=await file.arrayBuffer();
  const binary=new TextDecoder().decode(new Uint8Array(buffer,0,Math.min(23,buffer.byteLength))).startsWith("Kaydara FBX Binary");
  if(binary){const objects=await parseBinary(buffer,file.name);ensure(objects.length>0,"FBX file contains no supported mesh geometry.");return {objects,textures:new Map(),animations:[]};}
  const text=new TextDecoder().decode(buffer);
  ensure(text.startsWith("; FBX")||/FBXHeaderExtension:|Geometry:/.test(text),"Unrecognized FBX file.");
  const objects=parseAscii(text,file.name);ensure(objects.length>0,"FBX file contains no supported mesh geometry.");return {objects,textures:new Map(),animations:[]};
}
