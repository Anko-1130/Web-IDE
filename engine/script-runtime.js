import { setWorldPosition, updateWorldTransforms } from "./scene-transform.js";

const MAX_SCRIPT_CHARS = 500_000;
const FRAME_TIMEOUT_MS = 500;
const START_TIMEOUT_MS = 5_000;

const PRIMITIVE_TYPE = "(?:any|unknown|never|void|boolean|string|number|bigint|symbol|null|undefined|object|this)";
const IDENTIFIER = "[A-Za-z_$][\\w$]*";

function stripBalancedDeclaration(source, keyword) {
  const pattern = new RegExp("\\\\b(?:export\\\\s+)?(?:declare\\\\s+)?" + keyword + "\\\\s+" + IDENTIFIER + "(?:\\\\s*<[^<>]*>)?[^\\\\{;]*\\\\{", "g");
  let output = source, cursor = 0;
  while (true) {
    pattern.lastIndex = cursor;
    const found = pattern.exec(output);
    if (!found) break;
    const open = output.indexOf("{", found.index);
    let depth = 1, quote = "";
    let index = open + 1;
    while (index < output.length && depth > 0) {
      const ch = output[index];
      if (quote) {
        if (ch === "\\" && index + 1 < output.length) index++;
        else if (ch === quote) quote = "";
      } else if (ch === "'" || ch === '"' || ch === "\`") quote = ch;
      else if (ch === "{") depth++;
      else if (ch === "}") depth--;
      index++;
    }
    if (depth !== 0) throw new SyntaxError("TypeScript " + keyword + " declaration has unmatched braces.");
    output = output.slice(0, found.index) + output.slice(index);
    cursor = found.index;
  }
  return output;
}

function stripTypeAliases(source) {
  return source.replace(/^\\s*(?:export\\s+)?(?:declare\\s+)?type\\s+[\w$]+(?:\\s*<[^>]+>)?\\s*=.*?;\\s*$/gm, "");
}

function transpileEnumDeclarations(source) {
  return source.replace(/\\b(?:const\\s+)?enum\\s+([\w$]+)\\s*\\{([^{}]*)\\}/g, (_match, name, body) => {
    const members = [];
    let nextValue = 0;
    for (const entry of body.split(",")) {
      const value = entry.trim();
      if (!value) continue;
      const item = /^([\w$]+)\\s*(?:=\\s*(.+))?$/.exec(value);
      if (!item) throw new SyntaxError("Only simple TypeScript enum members are supported.");
      let memberValue;
      if (item[2] === undefined) memberValue = nextValue;
      else if (/^-?\\d+(?:\\.\\d+)?$/.test(item[2].trim())) memberValue = Number(item[2]);
      else if (/^(['"]).*\\1$/.test(item[2].trim())) memberValue = item[2].trim().slice(1, -1);
      else throw new SyntaxError("Enum member values must be numeric or string literals.");
      members.push(JSON.stringify(item[1]) + ":" + JSON.stringify(memberValue));
      nextValue = typeof memberValue === "number" ? memberValue + 1 : nextValue + 1;
    }
    return "const " + name + " = Object.freeze({" + members.join(",") + "});";
  });
}

function stripTypeAnnotation(source, annotation, terminator) {
  const pattern = new RegExp("(:\\\\s*)" + annotation + "(?=\\\\s*(?:" + terminator + "))", "g");
  return source.replace(pattern, "");
}

export function transpileTypeScriptSubset(source) {
  if (typeof source !== "string") throw new TypeError("Script source must be a string.");
  if (source.length > MAX_SCRIPT_CHARS) throw new RangeError("A script cannot exceed 500 KB.");
  if (/^\\s*(?:import|export)\\s/m.test(source)) {
    throw new Error("モジュールの import / export は現在のゲームスクリプトで使用できません。");
  }

  let output = stripTypeAliases(stripBalancedDeclaration(source, "interface"));
  output = transpileEnumDeclarations(output);
  output = stripBalancedDeclaration(output, "namespace");
  output = output
    .replace(/@(?:exposed|serialized|serialize)(?:\\s*\\([^)]*\\))?\\s*/g, "")
    .replace(/\\b(?:private|public|protected|readonly|override|declare|abstract)\\s+/g, "")
    .replace(/\\bimplements\\s+[\w$]+(?:\\s*<[^<>]*>)?(?:\\s*,\\s*[\w$]+(?:\\s*<[^<>]*>)?)*/g, "")
    .replace(/\\bclass\\s+([\w$]+)\\s*<[^>{}]+>/g, "class $1")
    .replace(/\\b(?:const|let|var)\\s+([\w$]+)\\s*!?\\s*:\\s*([^=;\\n]+)(?=\\s*[=;])/g, "$&")
    .replace(/\\s+as\\s+(?:const|[\w$]+(?:\\s*<[^<>]*>)?(?:\\[\\])?)/g, "")
    .replace(/\\s+satisfies\\s+[\w$]+(?:\\s*<[^<>]*>)?/g, "")
    .replace(/([A-Za-z_$][\\w$]*)!(?=\\s*[.\\[;,)=])/g, "$1");

  // Remove simple parameter/property/return annotations, including custom and generic types.
  const typeExpr = "(?:typeof\\\\s+)?[\\\\w$]+(?:\\\\s*<[^<>\\\\n]*>)?(?:\\\\[\\\\])?(?:\\\\s*\\\\|\\\\s*[\\\\w$]+(?:\\\\s*<[^<>\\\\n]*>)?(?:\\\\[\\\\])?)*";
  output = output.replace(new RegExp("(" + IDENTIFIER + "\\\\s*\\\\?)\\\\s*:\\\\s*" + typeExpr + "(?=\\\\s*[,)=])", "g"), "$1");
  output = output.replace(new RegExp("(" + IDENTIFIER + ")\\\\s*:\\\\s*" + typeExpr + "(?=\\\\s*[,)=])", "g"), "$1");
  output = output.replace(new RegExp("\\\\)\\\\s*:\\\\s*(?:" + typeExpr + "|Promise\\\\s*<[^<>\\\\n]+>)(?=\\\\s*[{=>])", "g"), ")");
  output = output.replace(new RegExp("([\\\\w$]+)\\\\s*\\\\??\\\\s*:\\\\s*" + typeExpr + "(?=\\\\s*(?:=|;|,|\\\\n|\\\\}))", "g"), "$1");
  output = output.replace(/\\b(?:public|private|protected|readonly|override)\\s+/g, "");

  if (output.length > MAX_SCRIPT_CHARS) throw new RangeError("Transpiled script exceeds the 500 KB limit.");
  return output;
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

  async start(source,entities,assignments=null) {
    if (this.disposed) throw new Error("Game script runtime is disposed.");
    if (typeof this.WorkerClass!=="function" || typeof URL!=="function") {
      throw new Error("このブラウザーではゲームスクリプト用Workerを利用できません。");
    }
    if (!Array.isArray(entities) || !entities.length) {
      throw new Error("シーンにスクリプトを実行できるオブジェクトがありません。");
    }
    const transpiled=transpileTypeScriptSubset(source);
    const sceneObjects=entities.map(entity=>entity.object).filter(Boolean);
    updateWorldTransforms(sceneObjects);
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
