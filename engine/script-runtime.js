const MAX_SCRIPT_CHARS = 500_000;
const FRAME_TIMEOUT_MS = 500;

export function transpileTypeScriptSubset(source) {
  if(typeof source!=="string") throw new TypeError("Script source must be a string.");
  if(source.length>MAX_SCRIPT_CHARS) throw new RangeError("A script cannot exceed 500 KB.");
  if(/^\s*import\s/m.test(source)||/^\s*export\s/m.test(source)) {
    throw new Error("モジュールの import / export は現在のゲームスクリプトで使用できません。コンポーネントを同じファイルに定義してください。");
  }
  let output=source;
  output=output.replace(/@(?:exposed|serialized|serialize)(?:\s*\([^)]*\))?\s*/g,"");
  output=output.replace(/\b(?:private|public|protected|readonly|override)\s+/g,"");
  const types="(?:number|string|boolean|void|Vector3|Rigidbody|Component|any|unknown)";
  output=output.replace(new RegExp("([A-Za-z_$][\\\\w$]*)\\\\s*:\\\\s*"+types+"(?:\\\\[\\\\])?(?=\\\\s*(?:=|;|,|\\\\n))","g"),"$1");
  output=output.replace(new RegExp("([A-Za-z_$][\\\\w$]*)\\\\s*:\\\\s*"+types+"(?:\\\\[\\\\])?(?=\\\\s*[,)=])","g"),"$1");
  output=output.replace(new RegExp("\\\\)\\\\s*:\\\\s*"+types+"(?=\\\\s*[{=>])","g"),")");
  output=output.replace(/\s+as\s+(?:number|string|boolean|Vector3|Rigidbody|Component|any|unknown)\b/g,"");
  output=output.replace(/\bimplements\s+[A-Za-z_$][\w$]*(?:\s*,\s*[A-Za-z_$][\w$]*)*/g,"");
  return output;
}

const WORKER_SOURCE = String.raw\`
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
try { if (self.navigator && self.navigator.sendBeacon) self.navigator.sendBeacon = () => false; } catch {}

class Vector3 {
  constructor(x=0,y=0,z=0){this.x=Number(x)||0;this.y=Number(y)||0;this.z=Number(z)||0;}
  set(x,y,z){this.x=x;this.y=y;this.z=z;return this;}
  copy(value){return this.set(value.x,value.y,value.z);}
  clone(){return new Vector3(this.x,this.y,this.z);}
  add(value){this.x+=value.x;this.y+=value.y;this.z+=value.z;return this;}
  subtract(value){this.x-=value.x;this.y-=value.y;this.z-=value.z;return this;}
  multiplyScalar(value){this.x*=value;this.y*=value;this.z*=value;return this;}
  length(){return Math.hypot(this.x,this.y,this.z);}
  normalize(){const n=this.length()||1;return this.multiplyScalar(1/n);}
}
class Component {
  constructor(){this.entity=null;this.transform=null;this.enabled=true;}
  onStart(){}
  onUpdate(){}
  onStop(){}
}
class Rigidbody {
  constructor(entity){this.entity=entity;this.velocity=new Vector3();}
  move(velocity,deltaTime){const position=this.entity.transform.position;position.add(velocity.clone().multiplyScalar(deltaTime));}
  addForce(force,deltaTime=1){this.velocity.add(force.clone().multiplyScalar(deltaTime));}
}
const inputState={};
const Input={
  isPressed(name){return Boolean(inputState[name]);},
  getAxis(negative,positive){return (inputState[positive]?1:0)-(inputState[negative]?1:0);},
  getVector(left,right,forward,back){return new Vector3(this.getAxis(left,right),0,this.getAxis(back,forward));}
};
const Time={deltaTime:0,elapsed:0,frame:0};
const Engine={
  log(...values){sendHost({type:"console",level:"log",message:values.map(String).join(" ")});},
  warn(...values){sendHost({type:"console",level:"warning",message:values.map(String).join(" ")});},
  error(...values){sendHost({type:"console",level:"error",message:values.map(String).join(" ")});}
};
let entities=[];
let components=[];
let active=false;

function makeEntity(descriptor){
  const transform={
    position:new Vector3(...descriptor.position),
    rotation:new Vector3(...descriptor.rotation),
    scale:new Vector3(...descriptor.scale),
    forward:new Vector3(0,0,-1),
    right:new Vector3(1,0,0)
  };
  const entity={
    id:descriptor.id,name:descriptor.name,transform,
    get(type){if(type===Rigidbody)return this._rigidbody||(this._rigidbody=new Rigidbody(this));return null;}
  };
  return entity;
}
function serializeEntities(){
  return entities.map(entity=>({
    id:entity.id,
    position:[entity.transform.position.x,entity.transform.position.y,entity.transform.position.z],
    rotation:[entity.transform.rotation.x,entity.transform.rotation.y,entity.transform.rotation.z],
    scale:[entity.transform.scale.x,entity.transform.scale.y,entity.transform.scale.z]
  }));
}
function stopComponents(){
  for(const item of components){try{item.component.onStop?.();}catch(error){Engine.error(error?.message||error);}}
  active=false;
}
function handleMessage(event){
  const message=event.data;
  if(!message||typeof message!=="object")return;
  if(message.type==="start"){
    stopComponents();
    try{
      const source=message.source;
      const names=[...source.matchAll(/\\bclass\\s+([A-Za-z_$][\\w$]*)\\s+extends\\s+Component\\b/g)].map(match=>match[1]);
      const transpiled=message.transpiled;
      const factory=new Function("Component","Vector3","Rigidbody","Input","Time","Engine",transpiled+"\\nreturn ["+names.join(",")+"];");
      const classes=factory(Component,Vector3,Rigidbody,Input,Time,Engine);
      if(!Array.isArray(classes)||classes.some(Type=>typeof Type!=="function")){
        throw new Error("コンポーネントクラスを構築できませんでした。");
      }
      entities=(message.entities||[]).map(makeEntity);
      components=[];
      for(const entity of entities){
        for(const Type of classes){
          const component=new Type();
          component.entity=entity;component.transform=entity.transform;
          components.push({component,entity});
        }
      }
      Time.elapsed=0;Time.frame=0;Time.deltaTime=0;
      active=true;
      for(const item of components)item.component.onStart?.();
      sendHost({type:"started",componentCount:components.length,entityCount:entities.length});
    }catch(error){
      stopComponents();
      sendHost({type:"error",message:error?.stack||error?.message||String(error)});
    }
  }else if(message.type==="frame"&&active){
    try{
      const dt=Math.max(0,Math.min(0.05,Number(message.deltaTime)||0));
      Object.assign(inputState,message.input||{});
      Time.deltaTime=dt;Time.elapsed+=dt;Time.frame++;
      for(const item of components){
        if(item.component.enabled===false)continue;
        item.component.onUpdate?.(dt);
      }
      sendHost({type:"frameComplete",entities:serializeEntities()});
    }catch(error){
      stopComponents();
      sendHost({type:"error",message:error?.stack||error?.message||String(error)});
    }
  }else if(message.type==="stop")stopComponents();
}
self.onmessage=handleMessage;
\`;

export class GameScriptRuntime {
  constructor(options={}) {
    this.window=options.window||globalThis.window;
    this.onState=options.onState||(()=>{});
    this.onConsole=options.onConsole||(()=>{});
    this.onFrame=options.onFrame||(()=>{});
    this.worker=null;
    this.workerUrl=null;
    this.running=false;
    this.paused=false;
    this.pendingFrame=false;
    this.frameId=0;
    this.lastFrameTime=0;
    this.watchdog=0;
    this.input={};
    this.entities=[];
    this.startResolve=null;
    this.startReject=null;
    this.disposed=false;
  }

  async start(source,entities) {
    if(this.disposed)throw new Error("Game script runtime is disposed.");
    if(!Array.isArray(entities)||!entities.length)throw new Error("シーンにスクリプトを実行できるオブジェクトがありません。");
    const transpiled=transpileTypeScriptSubset(source);
    this.stop();
    const blob=new Blob([WORKER_SOURCE],{type:"text/javascript"});
    this.workerUrl=URL.createObjectURL(blob);
    this.worker=new Worker(this.workerUrl);
    this.entities=entities.map(entity=>({id:entity.id,name:entity.name,object:entity.object}));
    this.worker.onmessage=event=>this.handleWorkerMessage(event.data);
    this.worker.onerror=event=>{
      this.fail(new Error(event.message||"スクリプト実行ワーカーでエラーが発生しました。"));
    };
    this.worker.postMessage({
      type:"start",
      source,
      transpiled,
      entities:entities.map(entity=>({
        id:entity.id,name:entity.name,
        position:[...(entity.position||[0,0,0])],
        rotation:[...(entity.rotation||[0,0,0])],
        scale:[...(entity.scale||[1,1,1])]
      }))
    });
    await new Promise((resolve,reject)=>{
      this.startResolve=resolve;
      this.startReject=reject;
      this.watchdog=this.window.setTimeout(()=>{
        this.fail(new Error("スクリプトの初期化がタイムアウトしました。"));
      },5000);
    });
    this.running=true;this.paused=false;this.lastFrameTime=0;
    this.onState({state:"playing"});
    this.scheduleFrame();
    return true;
  }

  handleWorkerMessage(message) {
    if(!message||typeof message!=="object")return;
    if(message.type==="started") {
      this.window.clearTimeout(this.watchdog);this.watchdog=0;
      const resolve=this.startResolve;this.startResolve=null;this.startReject=null;
      resolve?.(message);
    } else if(message.type==="frameComplete") {
      this.pendingFrame=false;
      this.window.clearTimeout(this.watchdog);this.watchdog=0;
      const byId=new Map(this.entities.map(item=>[item.id,item.object]));
      for(const state of message.entities||[]) {
        const object=byId.get(state.id);
        if(!object)continue;
        object.position=state.position;
        object.rotation=state.rotation;
        object.rotationY=state.rotation[1];
        object.rotationZ=state.rotation[2];
        object.scale=state.scale;
        object.localMatrix=null;
      }
      this.onFrame(message.entities||[]);
      if(this.running&&!this.paused)this.scheduleFrame();
    } else if(message.type==="console") {
      this.onConsole(message);
    } else if(message.type==="error") {
      this.fail(new Error(message.message||"Game script failed."));
    }
  }

  setInput(name,pressed) {
    this.input[String(name)]=Boolean(pressed);
  }

  scheduleFrame() {
    if(!this.running||this.paused||this.pendingFrame||!this.worker)return;
    this.frameId=this.window.requestAnimationFrame(now=>{
      if(!this.running||this.paused||!this.worker)return;
      const deltaTime=this.lastFrameTime?Math.min(0.05,Math.max(0,(now-this.lastFrameTime)*0.001)):0;
      this.lastFrameTime=now;
      this.pendingFrame=true;
      this.worker.postMessage({type:"frame",deltaTime,input:{...this.input}});
      this.watchdog=this.window.setTimeout(()=>{
        this.fail(new Error("ゲームスクリプトの更新が500 ms以内に完了しませんでした。無限ループや重い処理を確認してください。"));
      },FRAME_TIMEOUT_MS);
    });
  }

  pause() {
    if(!this.running||this.paused)return false;
    this.paused=true;
    if(this.frameId)this.window.cancelAnimationFrame(this.frameId);
    this.frameId=0;
    this.window.clearTimeout(this.watchdog);this.watchdog=0;
    this.audioPause?.();
    this.onState({state:"paused"});
    return true;
  }

  resume() {
    if(!this.running||!this.paused)return false;
    this.paused=false;this.lastFrameTime=0;
    this.audioResume?.();
    this.onState({state:"playing"});
    this.scheduleFrame();
    return true;
  }

  fail(error) {
    this.onConsole({level:"error",message:error.message||String(error)});
    this.onState({state:"error",error});
    const reject=this.startReject;this.startReject=null;this.startResolve=null;
    reject?.(error);
    this.running=false;this.paused=false;
    this.terminateWorker();
  }

  terminateWorker() {
    if(this.frameId)this.window.cancelAnimationFrame(this.frameId);
    this.frameId=0;
    if(this.watchdog)this.window.clearTimeout(this.watchdog);
    this.watchdog=0;
    this.worker?.terminate();
    this.worker=null;
    if(this.workerUrl)URL.revokeObjectURL(this.workerUrl);
    this.workerUrl=null;
    this.pendingFrame=false;
  }

  stop() {
    if(this.worker) {
      try{this.worker.postMessage({type:"stop"});}catch{}
    }
    this.running=false;this.paused=false;
    this.terminateWorker();
    this.onState({state:"stopped"});
  }

  dispose() {
    if(this.disposed)return;
    this.stop();this.disposed=true;
    this.input={};this.entities=[];
  }
}
