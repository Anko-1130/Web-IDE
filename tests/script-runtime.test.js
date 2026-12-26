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
