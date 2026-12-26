"use strict";

const sendHost = self.postMessage.bind(self);
self.fetch = undefined;
self.XMLHttpRequest = undefined;
self.WebSocket = undefined;
self.EventSource = undefined;
self.Worker = undefined;
self.SharedWorker = undefined;
self.importScripts = () => { throw new Error("外部スクリプトの読み込みは無効です。"); };
self.indexedDB = undefined;
self.caches = undefined;

class Vector3 {
  constructor(x = 0, y = 0, z = 0) { this.x = Number(x) || 0; this.y = Number(y) || 0; this.z = Number(z) || 0; }
  set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
  copy(value) { return this.set(value.x, value.y, value.z); }
  clone() { return new Vector3(this.x, this.y, this.z); }
  add(value) { this.x += value.x; this.y += value.y; this.z += value.z; return this; }
  subtract(value) { this.x -= value.x; this.y -= value.y; this.z -= value.z; return this; }
  multiplyScalar(value) { this.x *= value; this.y *= value; this.z *= value; return this; }
  length() { return Math.hypot(this.x, this.y, this.z); }
  normalize() { const length = this.length() || 1; return this.multiplyScalar(1 / length); }
}

class Component {
  constructor() { this.entity = null; this.transform = null; this.enabled = true; }
  onStart() {}
  onUpdate() {}
  onStop() {}
}

class Rigidbody {
  constructor(entity) { this.entity = entity; this.velocity = new Vector3(); }
  move(velocity, deltaTime) {
    this.entity.transform.position.add(velocity.clone().multiplyScalar(deltaTime));
  }
  addForce(force, deltaTime = 1) { this.velocity.add(force.clone().multiplyScalar(deltaTime)); }
}

const inputState = Object.create(null);
const Input = {
  isPressed(name) { return Boolean(inputState[name]); },
  getAxis(negative, positive) { return (inputState[positive] ? 1 : 0) - (inputState[negative] ? 1 : 0); },
  getVector(left, right, forward, back) {
    return new Vector3(this.getAxis(left, right), 0, this.getAxis(back, forward));
  }
};
const Time = { deltaTime: 0, elapsed: 0, frame: 0 };
const Engine = {
  log(...values) { sendHost({ type: "console", level: "log", message: values.map(String).join(" ") }); },
  warn(...values) { sendHost({ type: "console", level: "warning", message: values.map(String).join(" ") }); },
  error(...values) { sendHost({ type: "console", level: "error", message: values.map(String).join(" ") }); }
};

let entities = [];
let components = [];
let active = false;

function makeEntity(descriptor) {
  const transform = {
    position: new Vector3(...descriptor.position),
    rotation: new Vector3(...descriptor.rotation),
    scale: new Vector3(...descriptor.scale),
    forward: new Vector3(0, 0, -1),
    right: new Vector3(1, 0, 0)
  };
  return {
    id: descriptor.id,
    name: descriptor.name,
    transform,
    get(type) {
      if (type === Rigidbody) return this._rigidbody || (this._rigidbody = new Rigidbody(this));
      return null;
    }
  };
}

function serializeEntities() {
  return entities.map(entity => ({
    id: entity.id,
    position: [entity.transform.position.x, entity.transform.position.y, entity.transform.position.z],
    rotation: [entity.transform.rotation.x, entity.transform.rotation.y, entity.transform.rotation.z],
    scale: [entity.transform.scale.x, entity.transform.scale.y, entity.transform.scale.z]
  }));
}

function stopComponents() {
  for (const item of components) {
    try { item.component.onStop?.(); }
    catch (error) { Engine.error(error?.message || error); }
  }
  active = false;
}

function runStart(message) {
  stopComponents();
  try {
    const source = String(message.source || "");
    const names = [...source.matchAll(/\bclass\s+([A-Za-z_$][\w$]*)\s+extends\s+Component\b/g)]
      .map(match => match[1]);
    if (!names.length) throw new Error("Componentを継承したクラスが見つかりません。");
    const factory = new Function(
      "Component", "Vector3", "Rigidbody", "Input", "Time", "Engine",
      message.transpiled + "\nreturn [" + names.join(",") + "];"
    );
    const classes = factory(Component, Vector3, Rigidbody, Input, Time, Engine);
    if (!Array.isArray(classes) || classes.some(Type => typeof Type !== "function")) {
      throw new Error("コンポーネントクラスを構築できませんでした。");
    }
    entities = (message.entities || []).map(makeEntity);
    components = [];
    const assignments = message.assignments || [];
    for (const assignment of assignments) {
      const entity = entities.find(item => item.id === assignment.entityId);
      const Type = classes.find(item => item.name === assignment.className);
      if (!entity || !Type) continue;
      const component = new Type();
      component.entity = entity;
      component.transform = entity.transform;
      components.push({ component, entity });
    }
    Time.elapsed = 0;
    Time.frame = 0;
    Time.deltaTime = 0;
    active = true;
    for (const item of components) item.component.onStart?.();
    sendHost({ type: "started", componentCount: components.length, entityCount: entities.length });
  } catch (error) {
    stopComponents();
    sendHost({ type: "error", message: error?.stack || error?.message || String(error) });
  }
}

function runFrame(message) {
  if (!active) return;
  try {
    const deltaTime = Math.max(0, Math.min(0.05, Number(message.deltaTime) || 0));
    for (const key of Object.keys(inputState)) delete inputState[key];
    Object.assign(inputState, message.input || {});
    Time.deltaTime = deltaTime;
    Time.elapsed += deltaTime;
    Time.frame++;
    for (const item of components) {
      if (item.component.enabled === false) continue;
      item.component.onUpdate?.(deltaTime);
    }
    sendHost({ type: "frameComplete", entities: serializeEntities() });
  } catch (error) {
    stopComponents();
    sendHost({ type: "error", message: error?.stack || error?.message || String(error) });
  }
}

self.onmessage = event => {
  const message = event.data;
  if (!message || typeof message !== "object") return;
  if (message.type === "start") runStart(message);
  else if (message.type === "frame") runFrame(message);
  else if (message.type === "stop") stopComponents();
};
