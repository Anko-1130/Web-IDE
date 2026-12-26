import test from "node:test";
import assert from "node:assert/strict";
import { GameScriptRuntime, transpileTypeScriptSubset } from "../engine/script-runtime.js";

const starter = [
  "class PlayerController extends Component {",
  "  @exposed speed: number = 5.0;",
  "  @exposed jumpForce: number = 8.5;",
  "  private velocity = new Vector3();",
  "  onUpdate(deltaTime: number): void {",
  "    const input = Input.getVector('moveLeft', 'moveRight', 'moveForward', 'moveBack');",
  "    const direction = this.transform.forward.multiplyScalar(input.z).add(this.transform.right.multiplyScalar(input.x));",
  "    this.velocity.x = direction.x * this.speed;",
  "    this.velocity.z = direction.z * this.speed;",
  "    this.entity.get(Rigidbody).move(this.velocity, deltaTime);",
  "  }",
  "}"
].join("\n");

test("TypeScript subset transpiles the Web IDE starter component into valid JavaScript", () => {
  const output=transpileTypeScriptSubset(starter);
  assert.doesNotMatch(output,/@exposed|private|: number|: void/);
  assert.doesNotThrow(()=>new Function("Component","Vector3","Rigidbody","Input","Time","Engine",output+"\nreturn PlayerController;"));
});

test("transpiler rejects module imports, exports, and oversized source", () => {
  assert.throws(()=>transpileTypeScriptSubset("import x from './x.js';"), error=>error.message.includes("import / export"));
  assert.throws(()=>transpileTypeScriptSubset("export class X extends Component {}"), error=>error.message.includes("import / export"));
  assert.throws(()=>transpileTypeScriptSubset(" ".repeat(500_001)),/500 KB/);
});

class FakeWorker {
  static last;
  constructor(url, options) {
    this.url=url;this.options=options;this.messages=[];this.terminated=false;
    FakeWorker.last=this;
  }
  postMessage(message) {
    this.messages.push(message);
    if(message.type==="start") queueMicrotask(()=>this.onmessage?.({data:{
      type:"started",componentCount:1,entityCount:message.entities.length
    }}));
    if(message.type==="frame") queueMicrotask(()=>this.onmessage?.({data:{
      type:"frameComplete",
      entities:message.input.moveRight?[
        {id:"actor",position:[2,0,0],rotation:[0,0.2,0],scale:[1,1,1]}
      ]:[]
    }}));
  }
  terminate(){this.terminated=true;}
}

function fakeWindow(){
  let next=0;
  const raf=new Map(),timeouts=new Map();
  return {
    raf,timeouts,
    requestAnimationFrame(callback){const id=++next;raf.set(id,callback);return id;},
    cancelAnimationFrame(id){raf.delete(id);},
    setTimeout(callback,ms){const id=++next;timeouts.set(id,{callback,ms});return id;},
    clearTimeout(id){timeouts.delete(id);},
    runFrame(now=16){const entry=raf.entries().next().value;if(!entry)return false;raf.delete(entry[0]);entry[1](now);return true;}
  };
}

test("worker runtime starts, sends frame input, applies transforms and pauses/resumes/stops", async () => {
  const window=fakeWindow();
  const states=[];
  const object={name:"Actor",position:[0,0,0],rotation:[0,0,0],scale:[1,1,1]};
  const runtime=new GameScriptRuntime({window,WorkerClass:FakeWorker,onState:state=>states.push(state)});
  await runtime.start(starter,[{id:"actor",name:"Actor",object}]);
  assert.equal(runtime.running,true);
  assert.match(FakeWorker.last.url.href,/script-worker\.js$/);
  runtime.setInput("moveRight",true);
  assert.equal(window.runFrame(16),true);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(FakeWorker.last.messages.at(-1).input.moveRight,true);
  assert.deepEqual(object.position,[2,0,0]);
  assert.equal(object.rotationY,0.2);
  assert.equal(runtime.pause(),true);
  assert.equal(runtime.resume(),true);
  runtime.stop();
  assert.equal(runtime.running,false);
  assert.equal(FakeWorker.last.terminated,true);
  assert.ok(states.some(state=>state.state==="paused"));
});

test("worker startup rejects invalid entities and disposal terminates the active worker", async () => {
  const window=fakeWindow();
  const runtime=new GameScriptRuntime({window,WorkerClass:FakeWorker});
  await assert.rejects(()=>runtime.start(starter,[{id:"bad",name:"No object"}]),/シーンオブジェクト/);
  await runtime.start(starter,[{id:"actor",name:"Actor",object:{position:[0,0,0],scale:[1,1,1]}}]);
  runtime.dispose();
  assert.equal(runtime.disposed,true);
  assert.equal(FakeWorker.last.terminated,true);
});

test("worker input vector maps forward and backward to the Y axis used by the starter component", async () => {
  const { readFile } = await import("node:fs/promises");
  const worker = await readFile(new URL("../engine/script-worker.js", import.meta.url), "utf8");
  assert.ok(worker.includes("return new Vector3(this.getAxis(left, right), this.getAxis(back, forward), 0);"));
  assert.ok(worker.includes("getVector(left, right, forward, back)"));
});

test("TypeScript subset strips interfaces, aliases, typed properties, generics and enums", () => {
  const source = [
    "interface Config { speed: number; axis: Vector3; }",
    "type Axis = number | Vector3;",
    "enum Direction { Forward = 0, Backward = 1, Left = 'left' }",
    "class GenericController<T> extends Component implements Config {",
    "  @exposed speed: number = 2;",
    "  axis: Vector3 = new Vector3();",
    "  onStart(): void { const mode: Direction = Direction.Forward; }",
    "  move(target: Vector3, amount?: number): Axis { return target; }",
    "}"
  ].join("\n");
  const output = transpileTypeScriptSubset(source);
  assert.doesNotMatch(output, /interface Config|type Axis|enum Direction|: number|: Vector3|implements Config|<T>/);
  assert.match(output, /Object\.freeze/);
  assert.doesNotThrow(() => new Function("Component", "Vector3", output + "\nreturn GenericController;"));
});

test("TypeScript subset preserves script bodies and rejects malformed declarations", () => {
  const source = [
    "interface Settings {",
    "  nested: { enabled: boolean };",
    "}",
    "class Controller extends Component {",
    "  settings: Settings = { nested: { enabled: true } };",
    "  onUpdate(deltaTime: number): void {",
    "    this.settings.nested.enabled = deltaTime >= 0;",
    "  }",
    "}"
  ].join("\n");
  const output = transpileTypeScriptSubset(source);
  assert.doesNotMatch(output, /interface Settings|: Settings|: boolean|: void/);
  assert.match(output, /deltaTime >= 0/);
  assert.throws(() => transpileTypeScriptSubset("interface Broken { value: number;"), /unmatched braces/);
});

test("Worker executes component messaging, Rigidbody integration and collision callbacks", async () => {
  const { readFile } = await import("node:fs/promises");
  const { runInNewContext } = await import("node:vm");
  const source = await readFile(new URL("../engine/script-worker.js", import.meta.url), "utf8");
  const output = [];
  const self = { postMessage: message => output.push(message) };
  runInNewContext(source, { self });
  self.onmessage({ data: {
    type: "start",
    source: [
      "class Player extends Component {",
      "  onStart() { const body = this.entity.get(Rigidbody); body.useGravity = false; body.velocity.set(1, 0, 0); this.entity.addComponent(BoxCollider); Engine.sendMessage('target', 'ready', { value: 42 }, this.entity.id); }",
      "  onCollisionEnter(other, hit) { Engine.log('collision', other.id, hit.penetration); }",
      "}",
      "class Target extends Component {",
      "  onStart() { this.entity.addComponent(BoxCollider); }",
      "  onMessage(channel, payload, sender) { if (channel === 'ready') Engine.log('message', sender, payload.value); }",
      "}"
    ].join("\n"),
    transpiled: [
      "class Player extends Component {",
      "  onStart() { const body = this.entity.get(Rigidbody); body.useGravity = false; body.velocity.set(1, 0, 0); this.entity.addComponent(BoxCollider); Engine.sendMessage('target', 'ready', { value: 42 }, this.entity.id); }",
      "  onCollisionEnter(other, hit) { Engine.log('collision', other.id, hit.penetration); }",
      "}",
      "class Target extends Component {",
      "  onStart() { this.entity.addComponent(BoxCollider); }",
      "  onMessage(channel, payload, sender) { if (channel === 'ready') Engine.log('message', sender, payload.value); }",
      "}"
    ].join("\n"),
    assignments: [
      { entityId: "player", className: "Player" },
      { entityId: "target", className: "Target" }
    ],
    entities: [
      { id: "player", name: "Player", position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
      { id: "target", name: "Target", position: [0.6, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }
    ]
  }});
  assert.equal(output.at(-1).type, "started");
  self.onmessage({ data: { type: "frame", deltaTime: 0.016, input: {} } });
  const logs = output.filter(item => item.type === "console").map(item => item.message);
  assert.ok(logs.some(message => message.includes("message target") || message.includes("message player")));
  assert.ok(logs.some(message => message.includes("collision")));
  const state = output.findLast(item => item.type === "frameComplete");
  assert.ok(state);
  assert.ok(state.entities[0].position[0] < 0);
});
