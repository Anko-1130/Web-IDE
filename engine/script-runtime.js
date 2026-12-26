import { setWorldPosition, updateWorldTransforms } from "./scene-transform.js";

const MAX_SCRIPT_CHARS = 500_000;
const FRAME_TIMEOUT_MS = 500;
const START_TIMEOUT_MS = 20_000;

export function validateTypeScriptSource(source) {
  if (typeof source !== "string") throw new TypeError("Script source must be a string.");
  if (source.length > MAX_SCRIPT_CHARS) throw new RangeError("A script cannot exceed 500 KB.");
  return source;
}

function normalizeEntity(entity,index) {
  if (!entity || typeof entity !== "object" || !entity.object) {
    throw new TypeError("実行対象のシーンオブジェクトが正しくありません。");
  }
  const position=entity.object._worldPosition||entity.object.position||[0,0,0];
  const rotation=entity.object.rotation||[
    Number(entity.object.rotationX)||0,
    Number(entity.object.rotationY)||0,
    Number(entity.object.rotationZ)||0
  ];
  const scale=entity.object.scale||[1,1,1];
  for (const [label,values] of [["position",position],["rotation",rotation],["scale",scale]]) {
    if (!values || values.length<3 || ![values[0],values[1],values[2]].every(Number.isFinite)) {
      throw new TypeError("実行対象の"+label+"に不正な値があります。");
    }
  }
  return {
    id:String(entity.id||("entity-"+index)),
    name:String(entity.name||entity.object.name||("Entity "+(index+1))),
    object:entity.object,
    position:[...position].slice(0,3),
    rotation:[...rotation].slice(0,3),
    scale:[...scale].slice(0,3)
  };
}

export class GameScriptRuntime {
  constructor(options={}) {
    this.window=options.window||globalThis.window;
    this.WorkerClass=options.WorkerClass||globalThis.Worker;
    this.onState=options.onState||(()=>{});
    this.onConsole=options.onConsole||(()=>{});
    this.onFrame=options.onFrame||(()=>{});
    this.worker=null;
    this.running=false;
    this.paused=false;
    this.pendingFrame=false;
    this.frameId=0;
    this.lastFrameTime=0;
    this.watchdog=0;
    this.startTimeout=0;
    this.input=Object.create(null);
    this.entities=[];
    this.startResolve=null;
    this.startReject=null;
    this.disposed=false;
    this.generation=0;
  }

  async start(source,entities,assignments=null,modules=[],defaultEntityId=null,sourceName="main.ts") {
    if (this.disposed) throw new Error("Game script runtime is disposed.");
    if (typeof this.WorkerClass!=="function" || typeof URL!=="function") {
      throw new Error("このブラウザーではゲームスクリプト用Workerを利用できません。");
    }
    if (!Array.isArray(entities) || !entities.length) {
      throw new Error("シーンにスクリプトを実行できるオブジェクトがありません。");
    }
    validateTypeScriptSource(source);
    if(!Array.isArray(modules)||modules.length>64) throw new RangeError("ゲームスクリプトの追加モジュールは64ファイルまでです。");
    const moduleBytes=modules.reduce((sum,item)=>sum+String(item?.content||"").length,source.length);
    if(moduleBytes>2_000_000) throw new RangeError("ゲームスクリプト全体は2 MBまでです。");
    const sceneObjects=entities.map(entity=>entity.object).filter(Boolean);
    updateWorldTransforms(sceneObjects);
    const normalized=entities.map(normalizeEntity);
    const ids=new Set(normalized.map(entity=>entity.id));
    if (ids.size!==normalized.length) throw new Error("シーン内の実行対象IDが重複しています。");
    const componentAssignments=assignments||null;
    if(componentAssignments!==null){
      for(const assignment of componentAssignments){
        if(!ids.has(String(assignment.entityId))||typeof assignment.className!=="string"||!assignment.className){
          throw new Error("スクリプトの割り当て先またはクラス名が不正です。");
        }
      }
    }
    if(defaultEntityId!==null&&!ids.has(String(defaultEntityId))) throw new Error("既定のスクリプト割り当て先がシーンに存在しません。");

    this.stop();
    const generation=++this.generation;
    const workerUrl=new URL("./script-worker.js",import.meta.url);
    const worker=new this.WorkerClass(workerUrl,{name:"webide-game-runtime"});
    this.worker=worker;
    this.entities=normalized;
    this.input=Object.create(null);
    worker.onmessage=event=>{
      if (generation!==this.generation || worker!==this.worker) return;
      this.handleWorkerMessage(event.data);
    };
    worker.onerror=event=>{
      if (generation!==this.generation || worker!==this.worker) return;
      event.preventDefault?.();
      this.fail(new Error(event.message||"スクリプト実行ワーカーでエラーが発生しました。"));
    };
    worker.onmessageerror=()=>{
      if (generation===this.generation && worker===this.worker) {
        this.fail(new Error("スクリプト実行ワーカーとのデータ通信に失敗しました。"));
      }
    };
    const payload={
      type:"start",
      source:String(source),
      sourceName:String(sourceName||"main.ts"),
      modules:modules.map(item=>({name:String(item.name),content:String(item.content||"")})),
      defaultEntityId:defaultEntityId==null?null:String(defaultEntityId),
      assignments:componentAssignments?.map(item=>({entityId:String(item.entityId),className:item.className}))||null,
      entities:normalized.map(({id,name,position,rotation,scale})=>({id,name,position,rotation,scale}))
    };
    const started=new Promise((resolve,reject)=>{
      this.startResolve=resolve;
      this.startReject=reject;
      this.startTimeout=this.window.setTimeout(()=>{
        this.fail(new Error("スクリプトのコンパイルと初期化が20秒以内に完了しませんでした。"));
      },START_TIMEOUT_MS);
    });
    try {
      worker.postMessage(payload);
      await started;
    } catch (error) {
      this.terminateWorker();
      throw error;
    }
    if (generation!==this.generation || worker!==this.worker) {
      throw new Error("スクリプト起動が中断されました。");
    }
    this.running=true;
    this.paused=false;
    this.lastFrameTime=0;
    this.onState({state:"playing"});
    this.scheduleFrame();
    return true;
  }

  handleWorkerMessage(message) {
    if (!message || typeof message!=="object") return;
    if (message.type==="started") {
      this.window.clearTimeout(this.startTimeout);
      this.startTimeout=0;
      const resolve=this.startResolve;
      this.startResolve=null;
      this.startReject=null;
      resolve?.(message);
      return;
    }
    if (message.type==="console") {
      this.onConsole({level:message.level||"log",message:String(message.message||"")});
      return;
    }
    if (message.type==="error") {
      this.fail(new Error(message.message||"Game script failed."));
      return;
    }
    if (message.type!=="frameComplete") return;
    this.pendingFrame=false;
    this.window.clearTimeout(this.watchdog);
    this.watchdog=0;
    const byId=new Map(this.entities.map(item=>[item.id,item.object]));
    const depth = object => {
      let value = 0, parent = object.parent, guard = 0;
      while (parent && guard++ < this.entities.length) { value++; parent = parent.parent; }
      return value;
    };
    const states = (message.entities||[]).filter(state => byId.has(state.id)).sort((a,b) =>
      depth(byId.get(a.id)) - depth(byId.get(b.id))
    );
    let previousDepth = -1;
    for (const state of states) {
      const object=byId.get(state.id);
      if (!Array.isArray(state.position)||!Array.isArray(state.rotation)||!Array.isArray(state.scale)) continue;
      const values=[...state.position,...state.rotation,...state.scale];
      if (!values.every(Number.isFinite)) continue;
      const currentDepth=depth(object);
      if (previousDepth !== -1 && currentDepth !== previousDepth) {
        updateWorldTransforms(this.entities.map(item=>item.object));
      }
      try {
        setWorldPosition(object,state.position);
      } catch (error) {
        this.fail(error);
        return;
      }
      object.rotation=[...state.rotation];
      object.rotationX=state.rotation[0];
      object.rotationY=state.rotation[1];
      object.rotationZ=state.rotation[2];
      object.scale=[...state.scale];
      object.localMatrix=null;
      previousDepth=currentDepth;
    }
    try { updateWorldTransforms(this.entities.map(item=>item.object)); }
    catch (error) { this.fail(error); return; }
    this.onFrame(message.entities||[]);
    if (this.running && !this.paused) this.scheduleFrame();
  }

  setInput(name,pressed) {
    const key=String(name);
    if (key.length>64) throw new RangeError("Input action names are limited to 64 characters.");
    this.input[key]=Boolean(pressed);
  }

  clearInput() {
    this.input=Object.create(null);
  }

  scheduleFrame() {
    if (!this.running || this.paused || this.pendingFrame || !this.worker) return;
    this.frameId=this.window.requestAnimationFrame(now=>{
      this.frameId=0;
      if (!this.running || this.paused || !this.worker) return;
      const deltaTime=this.lastFrameTime
        ? Math.min(0.05,Math.max(0,(now-this.lastFrameTime)*0.001)) : 0;
      this.lastFrameTime=now;
      this.pendingFrame=true;
      try {
        this.worker.postMessage({type:"frame",deltaTime,input:{...this.input}});
      } catch (error) {
        this.fail(error);
        return;
      }
      this.watchdog=this.window.setTimeout(()=>{
        this.fail(new Error("ゲームスクリプトの更新が500 ms以内に完了しませんでした。無限ループや重い処理を確認してください。"));
      },FRAME_TIMEOUT_MS);
    });
  }

  pause() {
    if (!this.running || this.paused) return false;
    this.paused=true;
    if (this.frameId) this.window.cancelAnimationFrame(this.frameId);
    this.frameId=0;
    if(!this.pendingFrame){
      this.window.clearTimeout(this.watchdog);
      this.watchdog=0;
    }
    this.clearInput();
    this.onState({state:"paused"});
    return true;
  }

  resume() {
    if (!this.running || !this.paused) return false;
    this.paused=false;
    this.lastFrameTime=0;
    this.onState({state:"playing"});
    this.scheduleFrame();
    return true;
  }

  fail(error) {
    this.onConsole({level:"error",message:error.message||String(error)});
    this.onState({state:"error",error});
    const reject=this.startReject;
    this.startReject=null;
    this.startResolve=null;
    reject?.(error);
    this.running=false;
    this.paused=false;
    this.terminateWorker();
  }

  terminateWorker() {
    if (this.frameId) this.window.cancelAnimationFrame(this.frameId);
    this.frameId=0;
    if (this.watchdog) this.window.clearTimeout(this.watchdog);
    if (this.startTimeout) this.window.clearTimeout(this.startTimeout);
    this.watchdog=0;
    this.startTimeout=0;
    const worker=this.worker;
    this.worker=null;
    this.generation++;
    const rejectPending=this.startReject;
    this.startReject=null;
    this.startResolve=null;
    rejectPending?.(new Error("ゲームスクリプトの起動を中断しました。"));
    if (worker) {
      worker.onmessage=null;
      worker.onerror=null;
      worker.onmessageerror=null;
      worker.terminate();
    }
    this.pendingFrame=false;
  }

  stop() {
    const wasActive=this.running||this.paused||Boolean(this.worker);
    this.running=false;
    this.paused=false;
    this.clearInput();
    this.terminateWorker();
    if (wasActive) this.onState({state:"stopped"});
  }

  dispose() {
    if (this.disposed) return;
    this.stop();
    this.disposed=true;
    this.entities=[];
  }
}
