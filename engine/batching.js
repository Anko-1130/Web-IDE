import { mat4Model, mat4NormalModel } from "./math.js";

const geometryIds = new WeakMap();
const objectIds = new WeakMap();
let nextGeometryId = 1;
let nextObjectId = 1;
function geometryId(geometry) {
  let id = geometryIds.get(geometry);
  if (!id) { id = nextGeometryId++; geometryIds.set(geometry, id); }
  return id;
}

function objectId(object) {
  let id = objectIds.get(object);
  if (!id) { id = nextObjectId++; objectIds.set(object, id); }
  return id;
}

function materialKey(object) {
  const color = object.color || [1, 1, 1];
  const mapIds = ["baseColorMap","normalMap","metallicRoughnessMap","emissiveMap","occlusionMap"]
    .map(key => object[key]?.id || object[key] || "")
    .join(",");
  return [
    object.unlit ? 1 : 0,
    Number(object.metalness || 0).toPrecision(7),
    Number(object.roughness ?? 0.72).toPrecision(7),
    color.map(value => Number(value).toPrecision(7)).join(","),
    mapIds,
    Number(object.normalScale ?? 1).toPrecision(7),
    Number(object.occlusionStrength ?? 1).toPrecision(7),
    object.opacity === undefined ? 1 : Number(object.opacity).toPrecision(7),
    (object.emissiveColor || [0,0,0]).map(value => Number(value).toPrecision(7)).join(","),
    Number(object.emissiveIntensity || 0).toPrecision(7),
    Number(object.wetness || 0).toPrecision(7),
    Number(object.puddleStrength || 0).toPrecision(7),
    Number(object.rippleStrength || 0).toPrecision(7),
    object.surfaceModel||"standard",
    Number(object.ior??(object.waterDroplet?1.333:1.5)).toPrecision(7),
    Number(object.transmission??(object.waterDroplet?1:0)).toPrecision(7),
    Number(object.anisotropy??(object.surfaceModel==="wood"?0.72:0)).toPrecision(7),
    (object.waterAbsorptionColor||[0.12,0.045,0.018]).map(value=>Number(value).toPrecision(7)).join(","),
    Number(object.reflectionProbeWeight??1).toPrecision(7),
    Number(object.clearcoat??0).toPrecision(7),
    Number(object.clearcoatRoughness??0.1).toPrecision(7),
    Number(object.thinFilmThickness??0).toPrecision(7)
  ].join("|");
}

/**
 * Reuses batch records and typed-array capacity across frames. Opaque meshes
 * are grouped by geometry/material. Transparent meshes remain individually
 * ordered to avoid incorrect blending.
 */
export class RenderBatcher {
  constructor() {
    this.records = new Map();
    this.shadowRecords = new Map();
    this.active = [];
    this.shadowActive = [];
    this.modelScratch = new Float32Array(16);
    this.normalScratch = new Float32Array(16);
    this.visibleSet = new Set();
    this.visibleMap = new Map();
    this.shadowMap = new Map();
    this.frameIndex = 0;
    this.result = { colorBatches: this.active, shadowBatches: this.shadowActive };
  }

  build(objects, timeSeconds, cameraPosition, visibleObjects = objects) {
    this.frameIndex++;
    this.active.length = 0;
    this.shadowActive.length = 0;
    this.visibleSet.clear();
    for (const object of visibleObjects) this.visibleSet.add(object);
    const visibleSet = this.visibleSet;
    const visibleMap = this.visibleMap;
    const shadowMap = this.shadowMap;
    visibleMap.clear();
    shadowMap.clear();
    for (const record of this.records.values()) record.objects.length = 0;
    for (const record of this.shadowRecords.values()) record.objects.length = 0;

    for (const object of objects) {
      const geometry = object._resolvedGeometry || object.geometry;
      if (!geometry || !geometry.vertices || !geometry.count) continue;
      const transparent = (object.opacity ?? 1) < 0.999;
      const keyBase = geometryId(geometry) + "|" + materialKey(object);
      const worldPosition = object._worldPosition || object.position;
      const distance = transparent ? Math.hypot(
        worldPosition[0] - cameraPosition[0],
        worldPosition[1] - cameraPosition[1],
        worldPosition[2] - cameraPosition[2]
      ) : 0;
      const key = transparent
        ? keyBase + "|transparent|" + (object.instanceBatchGroup ? "group:" + object.instanceBatchGroup : objectId(object))
        : keyBase;
      let record = this.records.get(key);
      if (!record) {
        record = {
          key, geometry, material: object, transparent,
          objects: [], instanceData: new Float32Array(0), instanceCount: 0,
          drawDistance: distance, timeSeconds
        };
        record.lastSeenFrame = this.frameIndex;
        this.records.set(key, record);
      }
      record.instanceCount = 0;
      record.drawDistance = distance;
      record.timeSeconds = timeSeconds;
      record.lastSeenFrame = this.frameIndex;
      if (visibleSet.has(object)) {
        visibleMap.set(key, record);
        record.objects.push(object);
      }
      if (object.castShadow !== false && geometry.topology !== "line-list") {
        const shadowKey = "shadow|" + geometryId(geometry);
        let shadowRecord = this.shadowRecords.get(shadowKey);
        if (!shadowRecord) {
          shadowRecord = {
            key: shadowKey, geometry, material: object, transparent: false,
            objects: [], instanceData: new Float32Array(0), instanceCount: 0,
            drawDistance: distance, timeSeconds
          };
          shadowRecord.lastSeenFrame = this.frameIndex;
          this.shadowRecords.set(shadowKey, shadowRecord);
        }
        shadowMap.set(shadowKey, shadowRecord);
        shadowRecord.lastSeenFrame = this.frameIndex;
        shadowRecord.objects.push(object);
      }
    }

    for (const record of visibleMap.values()) {
      if (!record.objects.length) continue;
      record.instanceCount = record.objects.length;
      const required = record.instanceCount * 32;
      if (record.instanceData.length < required) {
        let capacity = Math.max(1, record.instanceData.length / 32);
        while (capacity < record.instanceCount) capacity *= 2;
        record.instanceData = new Float32Array(capacity * 32);
      }
      let offset = 0;
      for (const object of record.objects) {
        const rotation = (object.rotationY || 0) + (object.rotationSpeed || 0) * timeSeconds;
        const rotationZ = (object.rotationZ || 0) + (object.rotationSpeedZ || 0) * timeSeconds;
        record.instanceData.set(object._worldMatrix || mat4Model(this.modelScratch, object.position, rotation, object.scale, rotationZ), offset);
        record.instanceData.set(object._worldNormalMatrix || mat4NormalModel(this.normalScratch, rotation, object.scale, rotationZ), offset + 16);
        offset += 32;
      }
      this.active.push(record);
    }
    for (const record of shadowMap.values()) {
      if (!record.objects.length) continue;
      record.instanceCount = record.objects.length;
      const required = record.instanceCount * 32;
      if (record.instanceData.length < required) {
        let capacity = Math.max(1, record.instanceData.length / 32);
        while (capacity < record.instanceCount) capacity *= 2;
        record.instanceData = new Float32Array(capacity * 32);
      }
      let offset = 0;
      for (const object of record.objects) {
        const rotation = (object.rotationY || 0) + (object.rotationSpeed || 0) * timeSeconds;
        const rotationZ = (object.rotationZ || 0) + (object.rotationSpeedZ || 0) * timeSeconds;
        record.instanceData.set(object._worldMatrix || mat4Model(this.modelScratch, object.position, rotation, object.scale, rotationZ), offset);
        record.instanceData.set(object._worldNormalMatrix || mat4NormalModel(this.normalScratch, rotation, object.scale, rotationZ), offset + 16);
        offset += 32;
      }
      this.shadowActive.push(record);
    }
    this.active.sort((a, b) => Number(a.transparent) - Number(b.transparent) || (b.transparent ? b.drawDistance - a.drawDistance : 0));
    if ((this.frameIndex % 120) === 0) {
      for (const [key, record] of this.records) {
        if (this.frameIndex - record.lastSeenFrame > 120) this.records.delete(key);
      }
      for (const [key, record] of this.shadowRecords) {
        if (this.frameIndex - record.lastSeenFrame > 120) this.shadowRecords.delete(key);
      }
    }
    return this.result;
  }
}
