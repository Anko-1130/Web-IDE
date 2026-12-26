import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createContext, runInContext } from "node:vm";
import { GameScriptRuntime, validateTypeScriptSource } from "../engine/script-runtime.js";

const starter = [
  "class PlayerController extends Component {",
  "  @exposed speed: number = 5.0;",
  "  @exposed jumpForce: number = 8.5;",
  "  private velocity = new Vector3();",
  "  onUpdate(deltaTime: number): void {",
  "    const input = Input.getVector('moveLeft', 'moveRight', 'moveForward', 'moveBack');",
  "    const direction = this.transform.forward.multiplyScalar(input.y).add(this.transform.right.multiplyScalar(input.x));",
  "    this.velocity.x = direction.x * this.speed;",
  "    this.velocity.z = direction.z * this.speed;",
  "    this.entity.get(Rigidbody).move(this.velocity, deltaTime);",
  "  }",
  "}"
].join("\n");

test("TypeScript source validation accepts full language syntax and enforces size limits",()=>{
  const source="import type { Config } from './config';\ninterface Box<T>{value:T}\nclass Actor extends Component { value!: Box<Config>; }";
  assert.equal(validateTypeScriptSource(source),source);
  assert.throws(()=>validateTypeScriptSource(" ".repeat(500_001)),/500 KB/);
});

class FakeWorker {
  static last;
  constructor(url,options){this.url=url;this.options=options;this.messages=[];this.terminated=false;FakeWorker.last=this;}
  postMessage(message){
    this.messages.push(message);
    if(message.type==="start")queueMicrotask(()=>this.onmessage?.({data:{type:"started",componentCount:1,entityCount:message.entities.length}}));
    if(message.type==="frame")queueMicrotask(()=>this.onmessage?.({data:{type:"frameComplete",entities:message.input.moveRight?[{id:"actor",position:[2,0,0],rotation:[0,0.2,0],scale:[1,1,1]}]:[]}}));
  }
  terminate(){this.terminated=true;}
}
function fakeWindow(){
  let next=0;const raf=new Map(),timeouts=new Map();
  return {
    raf,timeouts,
    requestAnimationFrame(callback){const id=++next;raf.set(id,callback);return id;},
    cancelAnimationFrame(id){raf.delete(id);},
    setTimeout(callback,ms){const id=++next;timeouts.set(id,{callback,ms});return id;},
    clearTimeout(id){timeouts.delete(id);},
    runFrame(now=16){const entry=raf.entries().next().value;if(!entry)return false;raf.delete(entry[0]);entry[1](now);return true;}
  };
}
test("runtime passes linked modules and target identity to its Worker",async()=>{
  const window=fakeWindow(),object={name:"Actor",position:[0,0,0],rotation:[0,0,0],scale:[1,1,1]};
  const runtime=new GameScriptRuntime({window,WorkerClass:FakeWorker});
  const modules=[{name:"config.ts",content:"export const SPEED:number=4;"}];
  await runtime.start(starter,[{id:"actor",name:"Actor",object}],null,modules,"actor","Player.ts");
  const payload=FakeWorker.last.messages[0];
  assert.equal(payload.sourceName,"Player.ts");
  assert.deepEqual(payload.modules,modules);
  assert.equal(payload.defaultEntityId,"actor");
  runtime.dispose();
});
test("runtime starts, sends frame input, applies transforms and pauses/resumes/stops",async()=>{
  const window=fakeWindow(),states=[];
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
test("runtime rejects invalid entities and disposal terminates its Worker",async()=>{
  const window=fakeWindow(),runtime=new GameScriptRuntime({window,WorkerClass:FakeWorker});
  await assert.rejects(()=>runtime.start(starter,[{id:"bad",name:"No object"}]),/シーンオブジェクト/);
  await runtime.start(starter,[{id:"actor",name:"Actor",object:{position:[0,0,0],scale:[1,1,1]}}]);
  runtime.dispose();
  assert.equal(runtime.disposed,true);
  assert.equal(FakeWorker.last.terminated,true);
});

async function createWorkerHarness(){
  const workerSource=await readFile(new URL("../engine/script-worker.js",import.meta.url),"utf8");
  const physicsSource=await readFile(new URL("../engine/physics-core.js",import.meta.url),"utf8");
  const typecheckSource=await readFile(new URL("../engine/script-typecheck.js",import.meta.url),"utf8");
  const output=[];
  const context={
    location:{href:"https://webide.test/engine/script-worker.js"},
    URL,
    postMessage:message=>output.push(message),
    fetch:async url=>{
      const name=new URL(url).pathname.split("/").pop();
      const source=await readFile(new URL("../engine/vendor/"+name,import.meta.url),"utf8");
      return {ok:true,text:async()=>source,json:async()=>JSON.parse(source)};
    },
    importScripts:url=>{
      const path=new URL(url).pathname;
      if(path.endsWith("/physics-core.js"))runInContext(physicsSource,vmContext);
      else if(path.endsWith("/script-typecheck.js"))runInContext(typecheckSource,vmContext);
      else throw new Error("Unexpected Worker import: "+url);
    }
  };
  const vmContext=createContext(context);
  context.self=vmContext;
  runInContext(workerSource,vmContext);
  return {context,output};
}
async function waitFor(output,predicate,timeout=15000){
  const start=Date.now();
  while(Date.now()-start<timeout){
    const match=output.find(predicate);
    if(match)return match;
    await new Promise(resolve=>setTimeout(resolve,10));
  }
  throw new Error("Worker did not report the expected message before timeout: "+JSON.stringify(output.slice(-3)));
}
test("vendored TypeScript compiler supports decorators, generics, enums and local module imports",async()=>{
  const {context,output}=await createWorkerHarness();
  context.onmessage({data:{
    type:"start",sourceName:"Player.ts",
    source:[
      "import { SPEED } from './config';",
      "import { Vector3 } from '@webide/engine';",
      "interface Config<T>{mode:T}",
      "enum Mode { Ready = 'ready' }",
      "export class Player extends Component {",
      "  @exposed speed:number=SPEED;",
      "  private config:Config<Mode>={mode:Mode.Ready};",
      "  direction:Vector3=new Vector3(0,0,1);",
      "  onStart():void { Engine.log(this.config.mode,this.speed); }",
      "}"
    ].join("\n"),
    modules:[{name:"config.ts",content:"export const SPEED:number=3;"}],
    defaultEntityId:"actor",
    entities:[{id:"actor",name:"Actor",position:[0,0,0],rotation:[0,0,0],scale:[1,1,1]}]
  }});
  const started=await waitFor(output,item=>item.type==="started"||item.type==="error");
  assert.equal(started.type,"started",JSON.stringify(started));
  assert.equal(started.compiler,"5.8.3");
  assert.equal(started.componentCount,1);
  assert.ok(output.some(item=>item.type==="console"&&item.message.includes("ready 3")));
});
test("TypeScript syntax diagnostics and unresolved external package imports fail clearly",async()=>{
  const first=await createWorkerHarness();
  first.context.onmessage({data:{type:"start",sourceName:"Broken.ts",source:"class Broken extends Component { method( { }",entities:[{id:"a",name:"A",position:[0,0,0],rotation:[0,0,0],scale:[1,1,1]}]}});
  const syntax=await waitFor(first.output,item=>item.type==="error");
  assert.match(syntax.message,/Broken\.ts/);
  const second=await createWorkerHarness();
  second.context.onmessage({data:{type:"start",sourceName:"External.ts",source:"import value from 'not-installed'; class Actor extends Component {}",entities:[{id:"a",name:"A",position:[0,0,0],rotation:[0,0,0],scale:[1,1,1]}]}});
  const external=await waitFor(second.output,item=>item.type==="error");
  assert.match(external.message,/外部パッケージ/);
});
test("Worker executes component messaging, Rigidbody integration and collision callbacks",async()=>{
  const {context,output}=await createWorkerHarness();
  context.onmessage({data:{
    type:"start",sourceName:"Game.ts",
    source:[
      "class Player extends Component {",
      "  onStart(){const body=this.entity.get(Rigidbody);body.useGravity=false;body.velocity.set(1,0,0);this.entity.addComponent(BoxCollider);Engine.sendMessage('target','ready',{value:42},this.entity.id);}",
      "  onCollisionEnter(other,hit){Engine.log('collision',other.id,hit.penetration);}",
      "}",
      "class Target extends Component {",
      "  onStart(){this.entity.addComponent(BoxCollider);}",
      "  onMessage(channel,payload,sender){if(channel==='ready')Engine.log('message',sender,payload.value);}",
      "}"
    ].join("\n"),
    assignments:[{entityId:"player",className:"Player"},{entityId:"target",className:"Target"}],
    entities:[
      {id:"player",name:"Player",position:[0,0,0],rotation:[0,0,0],scale:[1,1,1]},
      {id:"target",name:"Target",position:[0.6,0,0],rotation:[0,0,0],scale:[1,1,1]}
    ]
  }});
  const started=await waitFor(output,item=>item.type==="started"||item.type==="error");
  assert.equal(started.type,"started",JSON.stringify(started));
  context.onmessage({data:{type:"frame",deltaTime:0.016,input:{}}});
  await waitFor(output,item=>item.type==="frameComplete");
  const logs=output.filter(item=>item.type==="console").map(item=>item.message);
  assert.ok(logs.some(message=>message.includes("message player")||message.includes("message target")));
  assert.ok(logs.some(message=>message.includes("collision")));
  const state=output.findLast(item=>item.type==="frameComplete");
  assert.ok(state.entities[0].position[0]<0);
});
test("continuous collision detection prevents a fast sphere tunneling through a thin wall",async()=>{
  const {context,output}=await createWorkerHarness();
  context.onmessage({data:{
    type:"start",sourceName:"CCD.ts",
    source:[
      "class Bullet extends Component {",
      "  onStart(){const body=this.entity.get(Rigidbody);body.useGravity=false;body.velocity.set(1000,0,0);this.entity.addComponent(SphereCollider).radius=0.1;}",
      "}",
      "class Wall extends Component {",
      "  onStart(){this.entity.addComponent(BoxCollider).size.set(0.1,10,10);}",
      "}"
    ].join("\n"),
    assignments:[{entityId:"bullet",className:"Bullet"},{entityId:"wall",className:"Wall"}],
    entities:[
      {id:"bullet",name:"Bullet",position:[-5,0,0],rotation:[0,0,0],scale:[1,1,1]},
      {id:"wall",name:"Wall",position:[0,0,0],rotation:[0,0,0],scale:[1,1,1]}
    ]
  }});
  const started=await waitFor(output,item=>item.type==="started"||item.type==="error");
  assert.equal(started.type,"started",JSON.stringify(started));
  context.onmessage({data:{type:"frame",deltaTime:0.05,input:{}}});
  const state=await waitFor(output,item=>item.type==="frameComplete");
  assert.ok(state.entities.find(item=>item.id==="bullet").position[0]<0);
});
