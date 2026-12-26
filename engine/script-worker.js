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
  dot(value) { return this.x * value.x + this.y * value.y + this.z * value.z; }
  cross(value) { return new Vector3(this.y * value.z - this.z * value.y, this.z * value.x - this.x * value.z, this.x * value.y - this.y * value.x); }
  length() { return Math.hypot(this.x, this.y, this.z); }
  distanceTo(value) { return Math.hypot(this.x - value.x, this.y - value.y, this.z - value.z); }
  normalize() { const length = this.length() || 1; return this.multiplyScalar(1 / length); }
}

class Component {
  constructor() { this.entity = null; this.transform = null; this.enabled = true; }
  onStart() {}
  onUpdate() {}
  onStop() {}
  onMessage() {}
  onCollisionEnter() {}
  onCollisionStay() {}
  onCollisionExit() {}
  onTriggerEnter() {}
  onTriggerStay() {}
  onTriggerExit() {}
  sendMessage(targetId, channel, payload) {
    Engine.sendMessage(targetId, channel, payload, this.entity?.id || null);
  }
}

class Rigidbody extends Component {
  constructor() {
    super();
    this.velocity = new Vector3();
    this.mass = 1;
    this.drag = 0;
    this.restitution = 0;
    this.useGravity = true;
    this.isKinematic = false;
    this._force = new Vector3();
  }
  move(velocity, deltaTime = Time.deltaTime) {
    if (!velocity || ![velocity.x, velocity.y, velocity.z, deltaTime].every(Number.isFinite)) return;
    this.entity.transform.position.add(velocity.clone().multiplyScalar(deltaTime));
  }
  addForce(force) {
    if (!force || ![force.x, force.y, force.z].every(Number.isFinite)) return;
    this._force.add(force);
  }
  setVelocity(velocity) { this.velocity.copy(velocity); }
  applyImpulse(impulse) {
    const mass = Math.max(0.0001, Number(this.mass) || 1);
    this.velocity.add(impulse.clone().multiplyScalar(1 / mass));
  }
}

class Collider extends Component {
  constructor() { super(); this.isTrigger = false; this.offset = new Vector3(); }
}
class BoxCollider extends Collider {
  constructor() { super(); this.size = new Vector3(1, 1, 1); }
}
class SphereCollider extends Collider {
  constructor() { super(); this.radius = 0.5; }
}

const inputState = Object.create(null);
const Input = {
  isPressed(name) { return Boolean(inputState[name]); },
  getAxis(negative, positive) { return (inputState[positive] ? 1 : 0) - (inputState[negative] ? 1 : 0); },
  getVector(left, right, forward, back) {
    return new Vector3(this.getAxis(left, right), this.getAxis(back, forward), 0);
  }
};
const Time = { deltaTime: 0, elapsed: 0, frame: 0 };
const Physics = {
  gravity: new Vector3(0, -9.81, 0),
  setGravity(value) {
    if (!value || ![value.x, value.y, value.z].every(Number.isFinite)) throw new TypeError("Physics gravity must be a finite Vector3.");
    this.gravity.copy(value);
  }
};

let entities = [];
let components = [];
let active = false;
let collisionPairs = new Map();
let messageQueue = [];
let messageListeners = new Map();
let listenerSequence = 0;
const MAX_ENTITIES = 2000;
const MAX_PENDING_MESSAGES = 10000;

function componentsFor(entity) {
  return components.filter(item => item.entity === entity);
}
function attachComponent(entity, Type) {
  if (typeof Type !== "function" || !(Type.prototype instanceof Component) && Type !== Component) {
    throw new TypeError("Entity.addComponent requires a Component class.");
  }
  const existing = componentsFor(entity).find(item => item.component instanceof Type);
  if (existing) return existing.component;
  const component = new Type();
  component.entity = entity;
  component.transform = entity.transform;
  const record = { component, entity };
  components.push(record);
  if (active) component.onStart?.();
  return component;
}
function makeEntity(descriptor) {
  const transform = {
    position: new Vector3(...descriptor.position),
    rotation: new Vector3(...descriptor.rotation),
    scale: new Vector3(...descriptor.scale),
    get forward() { return new Vector3(0, 0, -1); },
    get right() { return new Vector3(1, 0, 0); }
  };
  const entity = {
    id: descriptor.id,
    name: descriptor.name,
    transform,
    get(type) {
      if (typeof type !== "function") return null;
      const existing = componentsFor(this).find(item => item.component instanceof type);
      if (existing) return existing.component;
      return type === Rigidbody || type === BoxCollider || type === SphereCollider
        ? attachComponent(this, type)
        : null;
    },
    addComponent(type) { return attachComponent(this, type); },
    getComponents() { return componentsFor(this).map(item => item.component); }
  };
  return entity;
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
  for (const item of [...components].reverse()) {
    try { item.component.onStop?.(); }
    catch (error) { Engine.error(error?.message || error); }
  }
  components = [];
  collisionPairs.clear();
  messageQueue.length = 0;
  messageListeners.clear();
  active = false;
}

const Engine = {
  log(...values) { sendHost({ type: "console", level: "log", message: values.map(String).join(" ") }); },
  warn(...values) { sendHost({ type: "console", level: "warning", message: values.map(String).join(" ") }); },
  error(...values) { sendHost({ type: "console", level: "error", message: values.map(String).join(" ") }); },
  findEntity(idOrName) {
    return entities.find(entity => entity.id === String(idOrName) || entity.name === String(idOrName)) || null;
  },
  getEntities() { return [...entities]; },
  sendMessage(targetId, channel, payload, senderId = null) {
    if (typeof channel !== "string" || !channel || channel.length > 128) throw new TypeError("Message channel must be a non-empty string of at most 128 characters.");
    if (messageQueue.length >= MAX_PENDING_MESSAGES) throw new RangeError("Game message queue is full.");
    messageQueue.push({ targetId: targetId == null ? null : String(targetId), channel, payload, senderId: senderId == null ? null : String(senderId) });
  },
  broadcast(channel, payload, senderId = null) { this.sendMessage(null, channel, payload, senderId); },
  onMessage(channel, callback, entityId = null) {
    if (typeof channel !== "string" || !channel || typeof callback !== "function") throw new TypeError("onMessage requires a channel and callback.");
    const id = ++listenerSequence;
    messageListeners.set(id, { channel, callback, entityId: entityId == null ? null : String(entityId) });
    return id;
  },
  offMessage(id) { return messageListeners.delete(id); }
};

function dispatchMessages() {
  const pending = messageQueue;
  messageQueue = [];
  for (const message of pending) {
    for (const item of components) {
      if (message.targetId && item.entity.id !== message.targetId) continue;
      if (!item.component.enabled) continue;
      try { item.component.onMessage?.(message.channel, message.payload, message.senderId); }
      catch (error) { Engine.error(error?.stack || error?.message || error); }
    }
    for (const listener of messageListeners.values()) {
      if (listener.channel !== message.channel) continue;
      if (listener.entityId && listener.entityId !== message.targetId && listener.entityId !== message.senderId) continue;
      try { listener.callback(message.payload, message.senderId, message.targetId); }
      catch (error) { Engine.error(error?.stack || error?.message || error); }
    }
  }
}

function integratePhysics(deltaTime) {
  for (const entity of entities) {
    const body = componentsFor(entity).find(item => item.component instanceof Rigidbody)?.component;
    if (!body || body.isKinematic || !body.enabled) continue;
    const mass = Number(body.mass);
    if (!Number.isFinite(mass) || mass <= 0) throw new RangeError("Rigidbody.mass must be greater than zero.");
    const acceleration = body._force.clone().multiplyScalar(1 / mass);
    if (body.useGravity) acceleration.add(Physics.gravity);
    body.velocity.add(acceleration.multiplyScalar(deltaTime));
    const drag = Math.max(0, Math.min(100, Number(body.drag) || 0));
    body.velocity.multiplyScalar(Math.exp(-drag * deltaTime));
    entity.transform.position.add(body.velocity.clone().multiplyScalar(deltaTime));
    body._force.set(0, 0, 0);
  }
}

function colliderBounds(entity, collider) {
  const scale = entity.transform.scale;
  const offset = collider.offset || new Vector3();
  const center = entity.transform.position.clone().add(new Vector3(offset.x * scale.x, offset.y * scale.y, offset.z * scale.z));
  if (collider instanceof SphereCollider) {
    const radius = Math.max(0, Number(collider.radius) || 0) * Math.max(Math.abs(scale.x), Math.abs(scale.y), Math.abs(scale.z));
    return { center, min: new Vector3(center.x - radius, center.y - radius, center.z - radius), max: new Vector3(center.x + radius, center.y + radius, center.z + radius) };
  }
  const size = collider.size || new Vector3(1, 1, 1);
  const half = new Vector3(Math.abs(size.x * scale.x) * 0.5, Math.abs(size.y * scale.y) * 0.5, Math.abs(size.z * scale.z) * 0.5);
  return { center, half, min: center.clone().subtract(half), max: center.clone().add(half) };
}
function intersectBounds(a, b) {
  const overlap = new Vector3(
    Math.min(a.max.x, b.max.x) - Math.max(a.min.x, b.min.x),
    Math.min(a.max.y, b.max.y) - Math.max(a.min.y, b.min.y),
    Math.min(a.max.z, b.max.z) - Math.max(a.min.z, b.min.z)
  );
  if (overlap.x <= 0 || overlap.y <= 0 || overlap.z <= 0) return null;
  let axis = "x";
  if (overlap.y < overlap.x) axis = "y";
  if (overlap.z < overlap[axis]) axis = "z";
  const normal = new Vector3();
  normal[axis] = a.center[axis] <= b.center[axis] ? 1 : -1;
  return {
    normal,
    penetration: overlap[axis],
    point: new Vector3(
      (Math.max(a.min.x, b.min.x) + Math.min(a.max.x, b.max.x)) * 0.5,
      (Math.max(a.min.y, b.min.y) + Math.min(a.max.y, b.max.y)) * 0.5,
      (Math.max(a.min.z, b.min.z) + Math.min(a.max.z, b.max.z)) * 0.5
    )
  };
}
function resolveCollision(a, b, collision) {
  const bodyA = componentsFor(a).find(item => item.component instanceof Rigidbody)?.component;
  const bodyB = componentsFor(b).find(item => item.component instanceof Rigidbody)?.component;
  const dynamicA = bodyA && !bodyA.isKinematic;
  const dynamicB = bodyB && !bodyB.isKinematic;
  const inverseA = dynamicA ? 1 / Math.max(0.0001, bodyA.mass) : 0;
  const inverseB = dynamicB ? 1 / Math.max(0.0001, bodyB.mass) : 0;
  const inverseTotal = inverseA + inverseB;
  if (inverseTotal <= 0) return;
  const correction = Math.max(collision.penetration - 0.001, 0) * 0.8 / inverseTotal;
  if (dynamicA) a.transform.position.subtract(collision.normal.clone().multiplyScalar(correction * inverseA));
  if (dynamicB) b.transform.position.add(collision.normal.clone().multiplyScalar(correction * inverseB));
  const velocityA = dynamicA ? bodyA.velocity : new Vector3();
  const velocityB = dynamicB ? bodyB.velocity : new Vector3();
  const relative = velocityB.clone().subtract(velocityA);
  const velocityAlongNormal = relative.dot(collision.normal);
  if (velocityAlongNormal >= 0) return;
  const restitution = Math.max(0, Math.min(1, Math.max(bodyA?.restitution || 0, bodyB?.restitution || 0)));
  const impulseMagnitude = -(1 + restitution) * velocityAlongNormal / inverseTotal;
  const impulse = collision.normal.clone().multiplyScalar(impulseMagnitude);
  if (dynamicA) bodyA.velocity.subtract(impulse.clone().multiplyScalar(inverseA));
  if (dynamicB) bodyB.velocity.add(impulse.clone().multiplyScalar(inverseB));
}
function notifyCollision(a, b, collision, phase, trigger) {
  const method = trigger
    ? phase === "enter" ? "onTriggerEnter" : phase === "stay" ? "onTriggerStay" : "onTriggerExit"
    : phase === "enter" ? "onCollisionEnter" : phase === "stay" ? "onCollisionStay" : "onCollisionExit";
  for (const item of components) {
    if (!item.component.enabled) continue;
    if (item.entity === a) {
      const data = collision && { normal: collision.normal.clone(), penetration: collision.penetration, point: collision.point.clone() };
      try { item.component[method]?.(b, data); } catch (error) { Engine.error(error?.message || error); }
    } else if (item.entity === b) {
      const data = collision && { normal: collision.normal.clone().multiplyScalar(-1), penetration: collision.penetration, point: collision.point.clone() };
      try { item.component[method]?.(a, data); } catch (error) { Engine.error(error?.message || error); }
    }
  }
}
function detectCollisions() {
  const colliders = [];
  for (const entity of entities) {
    for (const item of componentsFor(entity)) {
      const collider = item.component;
      if (collider.enabled && collider instanceof Collider) colliders.push({ entity, collider, bounds: colliderBounds(entity, collider) });
    }
  }
  if (colliders.length > 2000) throw new RangeError("Physics supports at most 2,000 active colliders in the script runtime.");
  const next = new Map();
  for (let i = 0; i < colliders.length; i++) {
    const a = colliders[i];
    for (let j = i + 1; j < colliders.length; j++) {
      const b = colliders[j];
      if (a.entity === b.entity) continue;
      const collision = intersectBounds(a.bounds, b.bounds);
      if (!collision) continue;
      const key = a.entity.id < b.entity.id ? a.entity.id + "|" + b.entity.id : b.entity.id + "|" + a.entity.id;
      const trigger = a.collider.isTrigger || b.collider.isTrigger;
      next.set(key, { a: a.entity, b: b.entity, collision, trigger });
      notifyCollision(a.entity, b.entity, collision, collisionPairs.has(key) ? "stay" : "enter", trigger);
      if (!trigger) resolveCollision(a.entity, b.entity, collision);
    }
  }
  for (const [key, pair] of collisionPairs) {
    if (!next.has(key)) notifyCollision(pair.a, pair.b, pair.collision, "exit", pair.trigger);
  }
  collisionPairs = next;
}

function runStart(message) {
  stopComponents();
  try {
    const source = String(message.source || "");
    const names = [...source.matchAll(/\bclass\s+([A-Za-z_$][\w$]*)\s+extends\s+Component\b/g)].map(match => match[1]);
    if (!names.length) throw new Error("Componentを継承したクラスが見つかりません。");
    if ((message.entities || []).length > MAX_ENTITIES) throw new RangeError("Game script supports at most 2,000 scene entities.");
    const factory = new Function(
      "Component", "Vector3", "Rigidbody", "Collider", "BoxCollider", "SphereCollider", "Input", "Time", "Physics", "Engine",
      message.transpiled + "\nreturn [" + names.join(",") + "];"
    );
    const classes = factory(Component, Vector3, Rigidbody, Collider, BoxCollider, SphereCollider, Input, Time, Physics, Engine);
    if (!Array.isArray(classes) || classes.some(Type => typeof Type !== "function")) throw new Error("コンポーネントクラスを構築できませんでした。");
    entities = (message.entities || []).map(makeEntity);
    components = [];
    collisionPairs.clear();
    messageQueue = [];
    messageListeners.clear();
    for (const assignment of message.assignments || []) {
      const entity = entities.find(item => item.id === assignment.entityId);
      const Type = classes.find(item => item.name === assignment.className);
      if (!entity || !Type) throw new Error("スクリプトの割り当て先またはクラス名が不正です。");
      attachComponent(entity, Type);
    }
    Time.elapsed = 0;
    Time.frame = 0;
    Time.deltaTime = 0;
    active = true;
    for (const item of [...components]) item.component.onStart?.();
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
    dispatchMessages();
    for (const item of [...components]) {
      if (item.component.enabled === false) continue;
      item.component.onUpdate?.(deltaTime);
    }
    integratePhysics(deltaTime);
    detectCollisions();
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
