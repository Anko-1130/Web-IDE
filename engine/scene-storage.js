import { updateWorldTransforms } from "./scene-transform.js";
import { normalizeSurfaceModel } from "./material-models.js";

const DATABASE_NAME = "webide-scene-library";
const DATABASE_VERSION = 1;
const SCENE_STORE = "scenes";
const MAX_SCENE_OBJECTS = 50_000;
const MAX_SCENE_VERTICES = 30_000_000;
const MAX_ASSET_BYTES = 512 * 1024 * 1024;

const OBJECT_FIELDS = [
  "name", "position", "rotation", "rotationQuaternion", "scale", "localMatrix", "color", "opacity",
  "metalness", "roughness", "emissiveColor", "emissiveIntensity", "unlit", "surfaceModel",
  "visible", "castShadow", "receiveShadow", "wetness", "puddleStrength",
  "rippleStrength", "normalScale", "occlusionStrength", "alphaMode", "alphaCutoff",
  "doubleSided", "assetSource", "webideCreated", "baseColorMap", "normalMap",
  "metallicRoughnessMap", "emissiveMap", "occlusionMap", "transmission",
  "ior", "clearcoat", "clearcoatRoughness", "anisotropy", "thinFilmThickness",
  "waterDroplet", "waterAbsorptionColor", "planarReflectionWeight", "scriptSource", "scriptName"
];

function copyVector(value, length = 3) {
  if (value == null) return null;
  if (!Array.isArray(value) && !ArrayBuffer.isView(value)) throw new TypeError("Scene vector data must be an array or typed array.");
  if (value.length < length) throw new TypeError("Scene vector data has an invalid length.");
  const output = Array.from(value).slice(0, length).map(Number);
  if (!output.every(Number.isFinite)) throw new TypeError("Scene vector data must contain finite numbers.");
  return output;
}

function stableId(object, index) {
  const id = object.webIDEId || "scene-object-" + index.toString(36);
  if (typeof id !== "string" || !id || id.length > 128) throw new TypeError("Scene object ID is invalid.");
  object.webIDEId = id;
  return id;
}

export function serializeScene(scene) {
  if (!scene || !Array.isArray(scene.objects)) throw new TypeError("Scene object list is required.");
  if (scene.objects.length > MAX_SCENE_OBJECTS) throw new RangeError("Scene has more than 50,000 objects.");
  const objectSet = new Set(scene.objects);
  const ids = new Map();
  const idSet = new Set();
  scene.objects.forEach((object, index) => {
    if (!object || typeof object !== "object") throw new TypeError("Scene contains an invalid object.");
    const id = stableId(object, index);
    if (idSet.has(id)) throw new Error("Scene object IDs must be unique.");
    idSet.add(id);
    ids.set(object, id);
  });
  for (const object of scene.objects) {
    const path = new Set();
    let cursor = object;
    while (cursor) {
      if (path.has(cursor)) throw new Error("Scene hierarchy contains a cycle.");
      path.add(cursor);
      if (cursor.parent && !objectSet.has(cursor.parent)) throw new Error("Scene parent must belong to the same scene.");
      cursor = cursor.parent || null;
    }
  }
  updateWorldTransforms(scene.objects);
  let totalVertices = 0;
  const objects = scene.objects.map(object => {
    const result = { id: ids.get(object), parentId: object.parent ? ids.get(object.parent) : null };
    if (object.parent && !result.parentId) throw new Error("Scene parent must belong to the same scene.");
    for (const key of OBJECT_FIELDS) {
      const value = object[key];
      if (value === undefined || value === null) continue;
      if (["position", "rotation", "scale", "color", "emissiveColor", "waterAbsorptionColor"].includes(key)) {
        result[key] = copyVector(value);
      } else if (key === "rotationQuaternion") {
        result[key] = copyVector(value, 4);
      } else if (key === "localMatrix") {
        if (value.length !== 16) throw new TypeError("Object localMatrix must have 16 elements.");
        result[key] = copyVector(value, 16);
      } else if(key==="surfaceModel"){
        result[key]=normalizeSurfaceModel(value);
      } else if (typeof value === "string" || typeof value === "boolean" || Number.isFinite(value)) {
        result[key] = value;
      }
    }
    if (object.geometry) {
      const vertices = object.geometry.vertices;
      if (!(vertices instanceof Float32Array)) throw new TypeError("Scene geometry vertices must be Float32Array data.");
      totalVertices += vertices.length / 8;
      if (totalVertices > MAX_SCENE_VERTICES) throw new RangeError("Scene exceeds the 30-million-vertex persistence limit.");
      result.geometry = {
        name: String(object.geometry.name || object.name || "Mesh"),
        vertices: new Float32Array(vertices),
        count: Number(object.geometry.count),
        topology: object.geometry.topology || "triangle-list",
        boundsRadius: Number(object.geometry.boundsRadius) || 0,
        version: Number(object.geometry.version) || 0,
        ...(object.geometry.skinJoints && object.geometry.skinWeights && object.geometry.bindVertices ? {
          skinJoints: new Uint16Array(object.geometry.skinJoints),
          skinWeights: new Float32Array(object.geometry.skinWeights),
          bindVertices: new Float32Array(object.geometry.bindVertices)
        } : {})
      };
    }
    if(object.gltfTRS){
      result.gltfTRS={
        position:copyVector(object.gltfTRS.position),
        rotation:copyVector(object.gltfTRS.rotation,4),
        scale:copyVector(object.gltfTRS.scale)
      };
    }
    if(object.skin){
      const joints=object.skin.joints||[];
      if(joints.length!==object.skin.inverseBindMatrices?.length) throw new Error("Scene skin joint and inverse-bind counts do not match.");
      result.skin={
        name:String(object.skin.name||"Skin"),
        jointIds:joints.map(joint=>{
          const id=ids.get(joint);
          if(!id)throw new Error("Scene skin joint must belong to the saved scene.");
          return id;
        }),
        inverseBindMatrices:object.skin.inverseBindMatrices.map(matrix=>copyVector(matrix,16)),
        skeletonIndex:Number.isInteger(object.skin.skeletonIndex)?object.skin.skeletonIndex:null
      };
    }
    return result;
  });
  const animations=(scene.animations||[]).map(clip=>{
    if(typeof clip.name!=="string"||!Array.isArray(clip.channels)) throw new TypeError("Scene animation clip is invalid.");
    return {
      name:clip.name,duration:Number(clip.duration)||0,
      channels:clip.channels.map(channel=>{
        const targetId=ids.get(channel.targetObject);
        if(!targetId)throw new Error("Scene animation target must belong to the saved scene.");
        return {
          targetId,path:channel.path,interpolation:channel.interpolation,
          times:new Float32Array(channel.times),values:new Float32Array(channel.values)
        };
      })
    };
  });
  return {
    version: 1,
    savedAt: Date.now(),
    animations,
    settings: {
      lightDirection: copyVector(scene.lightDirection),
      environmentTop: copyVector(scene.environmentTop),
      environmentBottom: copyVector(scene.environmentBottom),
      fogColor: copyVector(scene.fogColor),
      fogDensity: Number.isFinite(scene.fogDensity) ? scene.fogDensity : 0,
      environmentIntensity: Number.isFinite(scene.environmentIntensity) ? scene.environmentIntensity : 1,
      planarReflection:scene.planarReflection?{
        enabled:scene.planarReflection.enabled!==false,
        plane:copyVector(scene.planarReflection.plane,4),
        weight:Number.isFinite(scene.planarReflection.weight)?scene.planarReflection.weight:1,
        waterSurfaceId:typeof scene.planarReflection.waterSurfaceId==="string"?scene.planarReflection.waterSurfaceId:null
      }:null
    },
    objects
  };
}

export function deserializeScene(snapshot) {
  if (!snapshot || snapshot.version !== 1 || !Array.isArray(snapshot.objects)) {
    throw new TypeError("Unsupported or invalid scene snapshot.");
  }
  if (snapshot.objects.length > MAX_SCENE_OBJECTS) throw new RangeError("Scene snapshot contains too many objects.");
  const objects = [];
  const byId = new Map();
  let totalVertices = 0;
  for (const entry of snapshot.objects) {
    if (!entry || typeof entry.id !== "string" || !entry.id || byId.has(entry.id)) {
      throw new Error("Scene snapshot contains a missing or duplicate object ID.");
    }
    const object = {};
    for (const key of OBJECT_FIELDS) {
      if (entry[key] === undefined) continue;
      const value = entry[key];
      if (["position", "rotation", "scale", "color", "emissiveColor", "waterAbsorptionColor"].includes(key)) object[key] = copyVector(value);
      else if (key === "rotationQuaternion") object.rotationQuaternion = copyVector(value, 4);
      else if (key === "localMatrix") object.localMatrix = new Float32Array(copyVector(value, 16));
      else if(key==="surfaceModel") object[key]=normalizeSurfaceModel(value);
      else if (typeof value === "string" || typeof value === "boolean" || Number.isFinite(value)) object[key] = value;
      else throw new TypeError("Scene property '" + key + "' has an unsupported value.");
    }
    if(entry.gltfTRS){
      object.gltfTRS={
        position:copyVector(entry.gltfTRS.position),
        rotation:copyVector(entry.gltfTRS.rotation,4),
        scale:copyVector(entry.gltfTRS.scale)
      };
    }
    object.webIDEId = entry.id;
    if (entry.geometry) {
      const vertices = entry.geometry.vertices;
      if (!(vertices instanceof Float32Array) && !ArrayBuffer.isView(vertices)) throw new TypeError("Saved geometry has an invalid vertex buffer.");
      totalVertices += vertices.length / 8;
      if (totalVertices > MAX_SCENE_VERTICES) throw new RangeError("Scene snapshot exceeds the vertex limit.");
      if (vertices.length % 8 !== 0 || !Array.from(vertices).every(Number.isFinite)) throw new TypeError("Saved geometry vertex data is corrupt.");
      const skinJoints=entry.geometry.skinJoints;
      const skinWeights=entry.geometry.skinWeights;
      const bindVertices=entry.geometry.bindVertices;
      const hasSkin=skinJoints!==undefined||skinWeights!==undefined||bindVertices!==undefined;
      if(hasSkin&&(!skinJoints||!skinWeights||!bindVertices||
        skinJoints.length!==vertices.length/8*4||skinWeights.length!==vertices.length/8*4||
        bindVertices.length!==vertices.length)) throw new Error("Saved skin vertex attributes are malformed.");
      if(hasSkin&&Array.from(skinWeights).some(value=>!Number.isFinite(value)||value<0)) {
        throw new Error("Saved skin weights contain invalid values.");
      }
      object.geometry = {
        name: String(entry.geometry.name || object.name || "Mesh"),
        vertices: new Float32Array(vertices),
        count: Number(entry.geometry.count),
        topology: entry.geometry.topology === "line-list" ? "line-list" : "triangle-list",
        boundsRadius: Number(entry.geometry.boundsRadius) || 0,
        version:Number(entry.geometry.version)||0,
        ...(hasSkin?{
          skinJoints:new Uint16Array(skinJoints),
          skinWeights:new Float32Array(skinWeights),
          bindVertices:new Float32Array(bindVertices)
        }:{})
      };
      if (!Number.isInteger(object.geometry.count) || object.geometry.count !== object.geometry.vertices.length / 8) {
        throw new Error("Saved geometry vertex count does not match its buffer.");
      }
    }
    objects.push(object);
    byId.set(entry.id, object);
  }
  for (let index = 0; index < snapshot.objects.length; index++) {
    const parentId = snapshot.objects[index].parentId;
    if (parentId != null) {
      const parent = byId.get(parentId);
      if (!parent) throw new Error("Scene snapshot references a missing parent.");
      objects[index].parent = parent;
    }
  }
  for(let index=0;index<snapshot.objects.length;index++){
    const skin=snapshot.objects[index].skin;
    if(!skin)continue;
    if(!Array.isArray(skin.jointIds)||!Array.isArray(skin.inverseBindMatrices)||
      skin.jointIds.length!==skin.inverseBindMatrices.length) throw new Error("Saved skin joint references are malformed.");
    const joints=skin.jointIds.map(id=>{
      const joint=byId.get(id);
      if(!joint)throw new Error("Saved skin references a missing joint object.");
      return joint;
    });
    objects[index].skin={
      name:String(skin.name||"Skin"),
      joints,
      inverseBindMatrices:skin.inverseBindMatrices.map(matrix=>new Float32Array(copyVector(matrix,16))),
      skeletonIndex:Number.isInteger(skin.skeletonIndex)?skin.skeletonIndex:null
    };
  }
  updateWorldTransforms(objects);
  const rawSettings = snapshot.settings || {};
  const sceneSettings = {};
  for (const key of ["lightDirection", "environmentTop", "environmentBottom", "fogColor"]) {
    if (rawSettings[key] != null) sceneSettings[key] = copyVector(rawSettings[key]);
  }
  sceneSettings.fogDensity = Number.isFinite(rawSettings.fogDensity) ? rawSettings.fogDensity : 0;
  sceneSettings.environmentIntensity = Number.isFinite(rawSettings.environmentIntensity) ? rawSettings.environmentIntensity : 1;
  if(rawSettings.planarReflection){
    const weight=Number(rawSettings.planarReflection.weight??1);
    if(!Number.isFinite(weight)||weight<0||weight>1)throw new RangeError("Saved planar reflection weight is invalid.");
    sceneSettings.planarReflection={
      enabled:rawSettings.planarReflection.enabled!==false,
      plane:copyVector(rawSettings.planarReflection.plane,4),
      weight,
      waterSurfaceId:typeof rawSettings.planarReflection.waterSurfaceId==="string"?rawSettings.planarReflection.waterSurfaceId:null
    };
  }else sceneSettings.planarReflection=null;
  Object.defineProperty(objects, "sceneSettings", { value: sceneSettings, enumerable: false });
  const sceneAnimations=(snapshot.animations||[]).map(clip=>{
    if(!clip||typeof clip.name!=="string"||!Array.isArray(clip.channels)) throw new Error("Saved animation clip is invalid.");
    return {
      name:clip.name,duration:Number(clip.duration)||0,
      channels:clip.channels.map(channel=>{
        const targetObject=byId.get(channel.targetId);
        if(!targetObject)throw new Error("Saved animation references a missing target object.");
        if(!["translation","rotation","scale"].includes(channel.path)||
          !["LINEAR","STEP","CUBICSPLINE"].includes(channel.interpolation)) throw new Error("Saved animation channel is unsupported.");
        if(!(channel.times instanceof Float32Array)||!(channel.values instanceof Float32Array)) {
          throw new Error("Saved animation keyframe buffers are invalid.");
        }
        return {
          targetObject,path:channel.path,interpolation:channel.interpolation,
          times:new Float32Array(channel.times),values:new Float32Array(channel.values)
        };
      })
    };
  });
  Object.defineProperty(objects, "sceneAnimations", { value: sceneAnimations, enumerable: false });
  return objects;
}

function openDatabase(indexedDB) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(SCENE_STORE)) db.createObjectStore(SCENE_STORE, { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("シーン保存用データベースを開けませんでした。"));
    request.onblocked = () => reject(new Error("別のタブがシーン保存用データベースを使用しています。"));
  });
}

export class SceneStorage {
  constructor(options = {}) {
    this.indexedDB = options.indexedDB || globalThis.indexedDB;
    this.databasePromise = null;
  }

  async database() {
    if (!this.indexedDB) throw new Error("このブラウザーではIndexedDBを利用できません。");
    if (!this.databasePromise) this.databasePromise = openDatabase(this.indexedDB);
    return this.databasePromise;
  }

  async save(name, scene, assets = []) {
    if (typeof name !== "string" || !name.trim() || name.length > 128) throw new TypeError("Scene name must contain 1 to 128 characters.");
    if (!Array.isArray(assets)) throw new TypeError("Scene assets must be an array.");
    let assetBytes = 0;
    const savedAssets = assets.map(asset => {
      if (!asset || typeof asset.id !== "string" || !asset.id || !asset.file || typeof asset.file.size !== "number") {
        throw new TypeError("Scene asset reference is invalid.");
      }
      assetBytes += asset.file.size;
      if (assetBytes > MAX_ASSET_BYTES) throw new RangeError("Scene assets exceed the 512 MB persistence limit.");
      return { id: asset.id, kind: asset.kind || "file", name: asset.name || asset.file.name || asset.id, file: asset.file };
    });
    const snapshot = serializeScene(scene);
    const record = {
      id: "scene-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8),
      name: name.trim(),
      createdAt: Date.now(),
      updatedAt: Date.now(),
      snapshot,
      assets: savedAssets
    };
    const db = await this.database();
    await new Promise((resolve, reject) => {
      const transaction = db.transaction(SCENE_STORE, "readwrite");
      transaction.objectStore(SCENE_STORE).put(record);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error || new Error("シーンを保存できませんでした。"));
      transaction.onabort = () => reject(transaction.error || new Error("シーン保存が中断されました。"));
    });
    return { id: record.id, name: record.name, updatedAt: record.updatedAt };
  }

  async list() {
    const db = await this.database();
    return await new Promise((resolve, reject) => {
      const request = db.transaction(SCENE_STORE, "readonly").objectStore(SCENE_STORE).getAll();
      request.onsuccess = () => resolve(request.result.map(({ id, name, createdAt, updatedAt }) => ({ id, name, createdAt, updatedAt })).sort((a, b) => b.updatedAt - a.updatedAt));
      request.onerror = () => reject(request.error || new Error("保存済みシーン一覧を取得できませんでした。"));
    });
  }

  async load(id) {
    const db = await this.database();
    const record = await new Promise((resolve, reject) => {
      const request = db.transaction(SCENE_STORE, "readonly").objectStore(SCENE_STORE).get(id);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error || new Error("シーンを読み込めませんでした。"));
    });
    if (!record) throw new Error("指定されたシーンが見つかりません。");
    const objects=deserializeScene(record.snapshot);
    return {
      id: record.id,
      name: record.name,
      objects,
      animations:objects.sceneAnimations||[],
      assets: record.assets || [],
      createdAt: record.createdAt,
      updatedAt: record.updatedAt
    };
  }

  async remove(id) {
    const db = await this.database();
    await new Promise((resolve, reject) => {
      const transaction = db.transaction(SCENE_STORE, "readwrite");
      transaction.objectStore(SCENE_STORE).delete(id);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error || new Error("シーンを削除できませんでした。"));
      transaction.onabort = () => reject(transaction.error || new Error("シーン削除が中断されました。"));
    });
  }

  async close() {
    if (!this.databasePromise) return;
    const db = await this.databasePromise;
    db.close();
    this.databasePromise = null;
  }
}
