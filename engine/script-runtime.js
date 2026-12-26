const MAX_SCRIPT_CHARS = 500_000;
const FRAME_TIMEOUT_MS = 500;
const START_TIMEOUT_MS = 5_000;

const TYPE = "(?:number|string|boolean|void|Vector3|Rigidbody|Component|any|unknown)";

export function transpileTypeScriptSubset(source) {
  if (typeof source !== "string") throw new TypeError("Script source must be a string.");
  if (source.length > MAX_SCRIPT_CHARS) throw new RangeError("A script cannot exceed 500 KB.");
  if (/^\s*(?:import|export)\s/m.test(source)) {
    throw new Error("モジュールの import / export は現在のゲームスクリプトで使用できません。");
  }
  let output = source
    .replace(/@(?:exposed|serialized|serialize)(?:\s*\([^)]*\))?\s*/g, "")
    .replace(/\b(?:private|public|protected|readonly|override)\s+/g, "")
    .replace(new RegExp("\\b([A-Za-z_$][\\w$]*)\\s*:\\s*" + TYPE + "(?:\\[\\])?(?=\\s*(?:=|;|,|\\n|\\)))", "g"), "$1")
    .replace(new RegExp("\\)\\s*:\\s*" + TYPE + "(?=\\s*[{=>])", "g"), ")")
    .replace(/\s+as\s+(?:number|string|boolean|Vector3|Rigidbody|Component|any|unknown)\b/g, "")
    .replace(/\bimplements\s+[A-Za-z_$][\w$]*(?:\s*,\s*[A-Za-z_$][\w$]*)*/g, "");
  if (output.length > MAX_SCRIPT_CHARS) throw new RangeError("Transpiled script exceeds the 500 KB limit.");
  return output;
}

function normalizeEntity(entity,index) {
  if (!entity || typeof entity !== "object" || !entity.object) {
    throw new TypeError("実行対象のシーンオブジェクトが正しくありません。");
  }
  const position=entity.object.position||[0,0,0];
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

  async start(source,entities,assignments=null) {
    if (this.disposed) throw new Error("Game script runtime is disposed.");
    if (typeof this.WorkerClass!=="function" || typeof URL!=="function") {
      throw new Error("このブラウザーではゲームスクリプト用Workerを利用できません。");
    }
    if (!Array.isArray(entities) || !entities.length) {
      throw new Error("シーンにスクリプトを実行できるオブジェクトがありません。");
    }
    const transpiled=transpileTypeScriptSubset(source);
    const normalized=entities.map(normalizeEntity);
    const ids=new Set(normalized.map(entity=>entity.id));
    if (ids.size!==normalized.length) throw new Error("シーン内の実行対象IDが重複しています。");
    const componentNames=[...source.matchAll(/\bclass\s+([A-Za-z_$][\w$]*)\s+extends\s+Component\b/g)].map(match=>match[1]);
    if (!componentNames.length) throw new Error("Componentを継承したクラスが見つかりません。");
    const componentAssignments=assignments||normalized.flatMap(entity=>
      componentNames.map(className=>({entityId:entity.id,className}))
    );
    for (const assignment of componentAssignments) {
      if (!ids.has(String(assignment.entityId)) || !componentNames.includes(assignment.className)) {
        throw new Error("スクリプトの割り当て先またはクラス名が不正です。");
      }
    }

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
      transpiled,
      assignments:componentAssignments.map(item=>({entityId:String(item.entityId),className:item.className})),
      entities:normalized.map(({id,name,position,rotation,scale})=>({id,name,position,rotation,scale}))
    };
    const started=new Promise((resolve,reject)=>{
      this.startResolve=resolve;
      this.startReject=reject;
      this.startTimeout=this.window.setTimeout(()=>{
        this.fail(new Error("スクリプト初期化が5秒以内に完了しませんでした。"));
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
    for (const state of message.entities||[]) {
      const object=byId.get(state.id);
      if (!object) continue;
      if (!Array.isArray(state.position)||!Array.isArray(state.rotation)||!Array.isArray(state.scale)) continue;
      const values=[...state.position,...state.rotation,...state.scale];
      if (!values.every(Number.isFinite)) continue;
      object.position=state.position;
      object.rotation=state.rotation;
      object.rotationX=state.rotation[0];
      object.rotationY=state.rotation[1];
      object.rotationZ=state.rotation[2];
      object.scale=state.scale;
      object.localMatrix=null;
    }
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
