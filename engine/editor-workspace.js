import { createCube, createSphere, createPlane, createPyramid } from "./geometry.js";
import { GameScriptRuntime } from "./script-runtime.js";
import { SceneStorage } from "./scene-storage.js";
import { projectGizmoPoint, projectedAxisDelta, wrappedAngleDelta, snapScalar, scaleAxisValue } from "./gizmo-math.js";
import { resolveMaterialOptics, normalizeSurfaceModel } from "./material-models.js";
import {
  updateWorldTransforms, getWorldPosition, getWorldAxis,
  setWorldPosition, setObjectParent, setLocalRotation, rotateObjectInWorld
} from "./scene-transform.js";

export class TextHistory {
  constructor(value = "", limit = 80, maxStoredChars = 1_500_000) {
    this.limit = Math.max(10, limit);
    this.maxStoredChars = Math.max(1, maxStoredChars);
    this.undoStack = [];
    this.redoStack = [];
    this.undoStoredChars = 0;
    this.redoStoredChars = 0;
    this.current = { value: String(value), start: 0, end: 0 };
    this.lastInputType = "";
    this.lastChangeAt = 0;
  }

  pushSnapshot(stack, snapshot, direction) {
    const copy = { ...snapshot };
    stack.push(copy);
    if (direction === "undo") this.undoStoredChars += copy.value.length;
    else this.redoStoredChars += copy.value.length;
    const overLimit = () => stack.length > this.limit ||
      (direction === "undo" ? this.undoStoredChars : this.redoStoredChars) > this.maxStoredChars;
    while (stack.length > 1 && overLimit()) {
      const removed = stack.shift();
      if (direction === "undo") this.undoStoredChars -= removed.value.length;
      else this.redoStoredChars -= removed.value.length;
    }
  }

  record(value, start, end, inputType = "insertText", now = Date.now()) {
    const next = { value: String(value), start: Number(start) || 0, end: Number(end) || 0 };
    if (next.value === this.current.value) {
      this.current.start = next.start;
      this.current.end = next.end;
      return false;
    }
    const groupable = inputType === "insertText" ||
      inputType === "deleteContentBackward" ||
      inputType === "deleteContentForward";
    const previousGroupable = this.lastInputType === "insertText" ||
      this.lastInputType === "deleteContentBackward" ||
      this.lastInputType === "deleteContentForward";
    const group = groupable && previousGroupable &&
      inputType === this.lastInputType && now - this.lastChangeAt <= 700;
    if (!group) this.pushSnapshot(this.undoStack, this.current, "undo");
    this.redoStack.length = 0;
    this.redoStoredChars = 0;
    this.current = next;
    this.lastInputType = inputType;
    this.lastChangeAt = now;
    return true;
  }

  undo() {
    if (!this.undoStack.length) return null;
    this.pushSnapshot(this.redoStack, this.current, "redo");
    this.current = this.undoStack.pop();
    this.undoStoredChars -= this.current.value.length;
    this.lastInputType = "";
    this.lastChangeAt = 0;
    return { ...this.current };
  }

  redo() {
    if (!this.redoStack.length) return null;
    this.pushSnapshot(this.undoStack, this.current, "undo");
    this.current = this.redoStack.pop();
    this.redoStoredChars -= this.current.value.length;
    this.lastInputType = "";
    this.lastChangeAt = 0;
    return { ...this.current };
  }

  reset(value, start = 0, end = start) {
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    this.undoStoredChars = 0;
    this.redoStoredChars = 0;
    this.current = { value: String(value), start, end };
    this.lastInputType = "";
    this.lastChangeAt = 0;
  }
}

const STORAGE_KEY = "webide.workspace.v1";
const MAX_DOCUMENTS = 24;
const MAX_DOCUMENT_CHARS = 750000;
const MAX_LOCAL_STORAGE_CHARS = 1800000;

function safeName(value) {
  const cleaned = String(value || "無題.ts")
    .replace(/[\\/:*?"<>|]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 64);
  return cleaned || "無題.ts";
}

function createId() {
  return "doc-" + Date.now().toString(36) + "-" + (++createId.counter).toString(36);
}
createId.counter = 0;

function readWorkspace(storage, fallbackName, fallbackContent) {
  try {
    const raw = storage && storage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed.version !== 1 || !Array.isArray(parsed.documents)) return null;
    const documents = parsed.documents
      .filter(item => item && typeof item.name === "string" &&
        typeof item.content === "string" && item.content.length <= MAX_DOCUMENT_CHARS)
      .slice(0, MAX_DOCUMENTS)
      .map(item => ({
        id: typeof item.id === "string" ? item.id : createId(),
        name: safeName(item.name),
        content: item.content,
        dirty: false
      }));
    if (!documents.length) return null;
    const activeId = documents.some(item => item.id === parsed.activeId)
      ? parsed.activeId : documents[0].id;
    return { documents, activeId, preferences: parsed.preferences || {} };
  } catch {
    return null;
  }
}

function installStyles(root = document) {
  if (root.getElementById("workspaceInteractionStyles")) return;
  const style = root.createElement("style");
  style.id = "workspaceInteractionStyles";
  style.textContent = [
    ".document-tab{position:relative;max-width:220px;min-width:96px;padding:0 5px 0 9px;cursor:pointer}",
    ".document-tab[aria-selected=true]{background:#1a1b1e;color:#e4e6e8;border-top-color:#aebbc5}",
    ".document-tab-label{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0;flex:1;text-align:left;background:transparent;color:inherit;font-size:10px}",
    ".tab-close{width:22px;height:22px;flex:0 0 auto;border-radius:3px}",
    ".tab-close:hover{background:#3a3030;color:#f0b5a9}",
    ".workspace-toast{position:fixed;z-index:1000;left:50%;bottom:28px;transform:translateX(-50%);max-width:min(92vw,560px);padding:10px 14px;border:1px solid #51565d;border-radius:6px;background:#25282d;color:#e7eaed;box-shadow:0 8px 28px #0008;font:12px/1.5 var(--ui);text-align:center}",
    ".workspace-modal-backdrop{position:fixed;z-index:1100;inset:0;display:grid;place-items:center;padding:18px;background:#080a0dcc}",
    ".workspace-modal{width:min(460px,100%);max-height:min(80vh,680px);overflow:auto;padding:18px;border:1px solid #41454b;border-radius:8px;background:#22252a;box-shadow:0 18px 70px #0009}",
    ".workspace-modal h2{margin:0 0 14px;font-size:16px;color:#edf0f2}",
    ".workspace-modal p{color:#aeb5bd;line-height:1.6}",
    ".workspace-modal-row{display:flex;align-items:center;justify-content:space-between;gap:16px;margin:12px 0;padding:10px 0;border-bottom:1px solid #34383d}",
    ".workspace-modal-row label{color:#d4d9de}",
    ".workspace-modal input[type=range]{width:150px;accent-color:#aebbc5}",
    ".workspace-modal select{background:#17191c;color:#e6e9ec;border:1px solid #454a50;border-radius:4px;padding:6px}",
    ".workspace-modal-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:18px}",
    ".workspace-modal button{padding:7px 12px;border:1px solid #454a50;border-radius:4px;background:#30343a;color:#e6e9ec}",
    ".workspace-modal button.primary{background:#46545e;border-color:#62727d}",
    ".workspace-find{display:flex;align-items:center;gap:8px;padding:8px 12px;border-bottom:1px solid #34383d;background:#25282c}",
    ".workspace-find input{min-width:0;flex:1;padding:7px 9px;border:1px solid #454a50;border-radius:4px;background:#17191c;color:#edf0f2}",
    ".workspace-find button{padding:6px 9px;border:1px solid #454a50;border-radius:4px;background:#30343a;color:#dce1e5}",
    ".console-entry{padding:4px 10px;border-bottom:1px solid #2b3036;color:#bfc7cf;font:11px/1.5 var(--mono);white-space:pre-wrap;overflow-wrap:anywhere}",
    ".console-entry[data-level=error]{color:#f2a29a}",
    ".console-entry[data-level=warning]{color:#e7c17c}",
    ".console-placeholder{padding:10px 12px;color:#929aa3;font-size:11px}",
    ".tree-row[data-scene-object-id]{cursor:pointer}",
    ".tree-row[data-scene-object-id]:focus-visible{outline:1px solid #aebbc5}",
    ".inspector-content input[data-transform-kind],.mobile-inspector-content input[data-transform-kind]{min-width:0;width:100%}",
    ".tool-button:focus-visible,.document-tab:focus-visible{outline:1px solid #aebbc5;outline-offset:1px}",
    ".component-section .component-heading{cursor:pointer}",
    ".workspace-find[hidden],.workspace-toast[hidden],.tree-children[hidden]{display:none!important}",
    ".editor-save-state{color:#8fae9a}",
    ".status-dot.has-errors{background:#ff727e;box-shadow:0 0 0 2px #ff727e33}",
    ".editor-cursor-status{color:#929aa3}",
    ".material-color-input{width:48px;height:28px;padding:2px;border:1px solid #454a50;border-radius:4px;background:#17191c}",
    ".material-number-input{width:88px;max-width:45%;font-variant-numeric:tabular-nums}",
    ".tree-row.is-hidden{opacity:.48}",
    ".object-header .mesh-icon{display:grid;place-items:center}",
    ".object-header .mesh-icon svg{width:21px;height:21px;stroke:currentColor;fill:none;stroke-width:1.5;stroke-linejoin:round}",
    ".scene-tree-node{display:grid;grid-template-columns:22px minmax(0,1fr);align-items:start;min-width:0}.scene-tree-node:not(.has-children)>.tree-row{grid-column:1/-1}.scene-tree-node.has-children>.tree-row{grid-column:2}.scene-tree-node>.tree-children{grid-column:2;margin-left:10px;padding-left:10px;border-left:1px solid #3c4653}",
    ".scene-tree-disclosure{width:22px;min-width:22px;height:26px;border:0;background:transparent;color:#9daabb;border-radius:4px}",
    ".scene-tree-disclosure:hover{background:#303b49;color:#edf2f8}",
    ".tree-row[data-scene-object-id]{display:flex;width:100%;min-width:0;text-align:left;gap:7px;align-items:center;touch-action:pan-y}",
    ".tree-row[data-scene-object-id] .scene-node-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1}",
    ".tree-row.is-drag-over{outline:1px solid #b8c7d9;background:#364657}",
    ".scene-parent-select{width:100%;min-width:0;background:#17191c;color:#e6e9ec;border:1px solid #454a50;border-radius:4px;padding:7px}",
    ".transform-gizmo-overlay{position:absolute;inset:0;width:100%;height:100%;z-index:7;overflow:visible;pointer-events:none;touch-action:none}",
    ".transform-gizmo-overlay.is-active{pointer-events:auto}",
    ".gizmo-axis-line{fill:none;stroke-width:3;stroke-linecap:round;pointer-events:none}",
    ".gizmo-hit-line{fill:none;stroke:transparent;stroke-width:24;stroke-linecap:round;pointer-events:stroke;cursor:grab}",
    ".gizmo-rotation-hit{fill:none;stroke:transparent;stroke-width:20;pointer-events:stroke;cursor:grab}",
    ".gizmo-center{fill:#e5eaf0;stroke:#151a20;stroke-width:2}",
    ".game-controls{position:absolute;z-index:8;inset:auto 12px 16px;display:none;align-items:end;justify-content:space-between;pointer-events:none}",
    ".game-controls.is-active{display:flex}.game-dpad{display:grid;grid-template-columns:repeat(3,46px);grid-template-rows:repeat(3,46px);gap:4px;pointer-events:auto}",
    ".game-pad-button,.game-action-button{border:1px solid #9aaaba88;border-radius:12px;background:#131c28cc;color:#eef3f8;backdrop-filter:blur(8px);font-size:16px;touch-action:none;user-select:none;-webkit-user-select:none}",
    ".game-pad-button[data-game-input=moveForward]{grid-column:2;grid-row:1}.game-pad-button[data-game-input=moveLeft]{grid-column:1;grid-row:2}.game-pad-button[data-game-input=moveBack]{grid-column:2;grid-row:2}.game-pad-button[data-game-input=moveRight]{grid-column:3;grid-row:2}",
    ".game-action-stack{display:flex;flex-direction:column;gap:9px;pointer-events:auto;align-items:center}",
    ".game-action-button{min-width:68px;min-height:54px;padding:8px 12px;font-size:12px}",
    ".game-controls .game-hint{position:absolute;left:0;bottom:156px;color:#c5d0df;font-size:10px;text-shadow:0 1px 3px #000}",
    ".asset-list{display:grid;gap:6px;padding:8px 2px}.asset-row{display:flex;align-items:center;gap:8px;min-width:0;padding:7px;border:1px solid #343b46;border-radius:5px;background:#1b2028;color:#dce3eb;font-size:11px}",
    ".asset-row-name{min-width:0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.asset-row button{padding:5px 7px;border:1px solid #485464;border-radius:4px;background:#303b49;color:#e8edf3;font-size:10px}",
    ".runtime-state{color:#cbd5e1;font-size:10px}.runtime-state[data-state=playing]{color:#78dba5}.runtime-state[data-state=error]{color:#ff9da4}",
    "@media(max-width:700px){.transform-gizmo-overlay{z-index:9}.gizmo-hit-line{stroke-width:32}.gizmo-rotation-hit{stroke-width:26}.game-controls{inset:auto 10px 10px}.game-dpad{grid-template-columns:repeat(3,54px);grid-template-rows:repeat(3,54px)}.game-action-button{min-width:78px;min-height:62px;font-size:13px}.scene-tree-node>.tree-children{margin-left:12px;padding-left:10px}.scene-parent-select{min-height:42px;font-size:13px}}",
  ].join("");
  root.head.append(style);
}

export function initializeEditorWorkspace(root = document) {
  const codeInput = root.getElementById("codeInput");
  const tabBar = root.querySelector(".document-tabs");
  if (!codeInput || !tabBar) return null;
  installStyles(root);

  const storage = (() => {
    try { return root.defaultView?.localStorage || globalThis.localStorage; }
    catch { return null; }
  })();
  const initialContent = codeInput.value;
  const restored = readWorkspace(storage, "PlayerController.ts", initialContent);
  let documents = restored?.documents || [{
    id: createId(), name: "PlayerController.ts", content: initialContent, dirty: true
  }];
  let activeId = restored?.activeId || documents[0].id;
  let engine = null;
  const sceneStorage = new SceneStorage({ indexedDB: root.defaultView?.indexedDB });
  let selectedObject = null;
  let selectedTool = "select";
  let scriptRuntime = null;
  let runtimeState = "stopped";
  let runtimeStartPromise = null;
  let runtimeSnapshot = null;
  let gizmoDrag = null;
  let gizmoSvg = null;
  let gizmoFrameState = new Float64Array(34);
  let gizmoHasFrameState = false;
  let lastGizmoObject = null;
  let lastGizmoTool = "";
  let lastGizmoSpace = "";
  let gizmoFrameUnsubscribe = null;
  let draggedSceneObject = null;
  let nextSceneNodeId = 1;
  const assetRecords = { meshes: [], textures: [], audio: [] };
  const assetById = new Map();
  const audioPlaybackState = new Map();
  let snapEnabled = false;
  let transformSpace = "world";
  let saveTimer = 0;
  let toastTimer = 0;
  let runtimeErrorCount = 0;
  let autoSave = restored?.preferences?.autoSave !== false;
  let fontSize = Number.isFinite(restored?.preferences?.fontSize)
    ? Math.max(10, Math.min(18, restored.preferences.fontSize)) : 12;
  let indentWidth = restored?.preferences?.indentWidth === 4 ? 4 : 2;

  const find = selector => root.querySelector(selector);
  const getActive = () => documents.find(item => item.id === activeId) || documents[0];
  let history = new TextHistory(getActive().content);
  const newTabButton = tabBar.querySelector(".new-tab");
  const docActions = tabBar.querySelector(".document-actions");

  function toast(message) {
    let node = root.getElementById("workspaceToast");
    if (!node) {
      node = root.createElement("div");
      node.id = "workspaceToast";
      node.className = "workspace-toast";
      node.setAttribute("role", "status");
      node.setAttribute("aria-live", "polite");
      root.body.append(node);
    }
    node.textContent = message;
    node.hidden = false;
    root.defaultView.clearTimeout(toastTimer);
    toastTimer = root.defaultView.setTimeout(() => { node.hidden = true; }, 3200);
  }

  function updateDirtyUI() {
    const active = getActive();
    const dot = find(".editor-status-unsaved");
    if (dot) dot.hidden = !active.dirty;
    tabBar.querySelectorAll("[data-document-id]").forEach(tab => {
      const item = documents.find(doc => doc.id === tab.dataset.documentId);
      const mark = tab.querySelector(".unsaved-dot");
      if (mark) mark.hidden = !item?.dirty;
      tab.setAttribute("aria-selected", String(tab.dataset.documentId === activeId));
      tab.classList.toggle("is-active", tab.dataset.documentId === activeId);
    });
    const saveLabel = find("#editorSaveState");
    if (saveLabel) saveLabel.textContent = active.dirty ? "未保存" : "ブラウザー内に保存済み";
    const undoButton = find("#undoButton");
    const redoButton = find("#redoButton");
    if (undoButton) {
      undoButton.disabled = history.undoStack.length === 0;
      undoButton.setAttribute("aria-disabled", String(undoButton.disabled));
    }
    if (redoButton) {
      redoButton.disabled = history.redoStack.length === 0;
      redoButton.setAttribute("aria-disabled", String(redoButton.disabled));
    }
  }

  function persist(showMessage = false) {
    if (!storage || typeof storage.setItem !== "function") {
      toast("このブラウザーではローカル保存を利用できません。");
      return false;
    }
    const payload = JSON.stringify({
      version: 1,
      activeId,
      preferences: { autoSave, fontSize, indentWidth },
      documents: documents.map(({ id, name, content }) => ({ id, name, content }))
    });
    if (payload.length > MAX_LOCAL_STORAGE_CHARS) {
      toast("保存容量の上限に近いため、タブを整理してください。");
      return false;
    }
    try {
      storage.setItem(STORAGE_KEY, payload);
      documents.forEach(item => { item.dirty = false; });
      updateDirtyUI();
      if (showMessage) toast("下書きをこのブラウザーに保存しました。GitHubには同期されません。");
      return true;
    } catch (error) {
      toast("ローカル保存に失敗しました：" + (error?.message || "保存領域を確認してください。"));
      return false;
    }
  }

  function queueSave() {
    root.defaultView.clearTimeout(saveTimer);
    if (!autoSave) return;
    saveTimer = root.defaultView.setTimeout(() => persist(false), 650);
  }

  function syncHighlight() {
    codeInput.dispatchEvent(new root.defaultView.Event("input", { bubbles: true }));
    updateCursor();
  }

  function updateCursor() {
    const before = codeInput.value.slice(0, codeInput.selectionStart);
    const line = before.split("\n").length;
    const column = before.length - before.lastIndexOf("\n");
    const value = "行 " + line + "、列 " + column;
    const cursor = find("#editorCursorStatusText");
    const status = find("#editorPositionStatus");
    if (cursor) cursor.textContent = value;
    if (status) status.textContent = value;
    const indentStatus = find("#editorIndentStatus");
    if (indentStatus) indentStatus.textContent = "インデント: " + indentWidth + " スペース";
  }

  function renderTabs() {
    tabBar.querySelectorAll(".document-tab").forEach(node => node.remove());
    documents.forEach(item => {
      const tab = root.createElement("div");
      tab.className = "document-tab" + (item.id === activeId ? " is-active" : "");
      tab.dataset.documentId = item.id;
      tab.setAttribute("role", "tab");
      tab.setAttribute("tabindex", "0");
      tab.setAttribute("aria-selected", String(item.id === activeId));
      const type = root.createElement("span");
      type.className = "file-type ts";
      type.textContent = "TS";
      const label = root.createElement("button");
      label.type = "button";
      label.className = "document-tab-label";
      label.textContent = item.name;
      label.setAttribute("aria-label", item.name + " を開く");
      const dot = root.createElement("span");
      dot.className = "unsaved-dot";
      dot.hidden = !item.dirty;
      dot.title = "未保存の変更";
      const close = root.createElement("button");
      close.type = "button";
      close.className = "tab-close";
      close.textContent = "×";
      close.title = "タブを閉じる";
      close.setAttribute("aria-label", item.name + " を閉じる");
      tab.append(type, label, dot, close);
      tab.addEventListener("click", event => {
        if (event.target.closest(".tab-close")) closeDocument(item.id);
        else activateDocument(item.id);
      });
      tab.addEventListener("keydown", event => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          activateDocument(item.id);
        }
      });
      tabBar.insertBefore(tab, newTabButton || docActions || null);
    });
    updateDirtyUI();
  }

  function updateDocumentTitle() {
    const active = getActive();
    const breadcrumb = find(".breadcrumbs strong");
    if (breadcrumb) breadcrumb.textContent = active.name;
    const language = find(".language-status");
    const languageName = /\.tsx?$/i.test(active.name) ? "TypeScript" : "テキスト";
    if (language) language.textContent = languageName;
    const statusLanguage = find("#editorLanguageStatus");
    if (statusLanguage) statusLanguage.textContent = languageName;
    const cursor = find("#editorCursorStatusText");
    if (cursor) updateCursor();
  }

  function activateDocument(id) {
    const next = documents.find(item => item.id === id);
    if (!next || id === activeId) return;
    const current = getActive();
    current.content = codeInput.value;
    activeId = id;
    codeInput.value = next.content;
    history = new TextHistory(next.content);
    renderTabs();
    updateDocumentTitle();
    syncHighlight();
    codeInput.focus();
    if (autoSave) persist(false);
  }

  function createDocument(name) {
    if (documents.length >= MAX_DOCUMENTS) {
      toast("同時に開けるタブは " + MAX_DOCUMENTS + " 個までです。");
      return;
    }
    const candidate = safeName(name || ("Script-" + (documents.length + 1) + ".ts"));
    let finalName = candidate;
    let suffix = 2;
    while (documents.some(item => item.name.toLowerCase() === finalName.toLowerCase())) {
      const dot = candidate.lastIndexOf(".");
      finalName = dot > 0
        ? candidate.slice(0, dot) + "-" + suffix + candidate.slice(dot)
        : candidate + "-" + suffix;
      suffix += 1;
    }
    const item = { id: createId(), name: finalName, content: "", dirty: true };
    documents.push(item);
    activeId = item.id;
    codeInput.value = "";
    history = new TextHistory("");
    renderTabs();
    updateDocumentTitle();
    syncHighlight();
    queueSave();
    codeInput.focus();
    const codeMode = find('[data-mode-button="code"]');
    codeMode?.click();
    toast("新しいローカル草稿「" + finalName + "」を作成しました。");
    return item;
  }

  function closeDocument(id) {
    if (documents.length === 1) {
      toast("最後のタブは閉じられません。");
      return;
    }
    const item = documents.find(doc => doc.id === id);
    if (!item) return;
    if (item.dirty && !root.defaultView.confirm("「" + item.name + "」には未保存の変更があります。タブを閉じますか？")) return;
    const remaining = documents.filter(doc => doc.id !== id);
    documents = remaining;
    if (activeId === id) {
      activeId = remaining[Math.max(0, remaining.length - 1)].id;
      const active = getActive();
      codeInput.value = active.content;
      history = new TextHistory(active.content);
      updateDocumentTitle();
      syncHighlight();
    }
    renderTabs();
    if (autoSave) persist(false);
  }

  function undo() {
    const snapshot = history.undo();
    if (!snapshot) { toast("これ以上元に戻せません。"); return; }
    codeInput.value = snapshot.value;
    codeInput.setSelectionRange(snapshot.start, snapshot.end);
    const active = getActive();
    active.content = snapshot.value;
    active.dirty = true;
    syncHighlight();
    renderTabs();
    queueSave();
  }

  function redo() {
    const snapshot = history.redo();
    if (!snapshot) { toast("やり直せる操作がありません。"); return; }
    codeInput.value = snapshot.value;
    codeInput.setSelectionRange(snapshot.start, snapshot.end);
    const active = getActive();
    active.content = snapshot.value;
    active.dirty = true;
    syncHighlight();
    renderTabs();
    queueSave();
  }

  function dispatchEditorInput(inputType, data) {
    const InputEventConstructor = root.defaultView?.InputEvent;
    const inputEvent = typeof InputEventConstructor === "function"
      ? new InputEventConstructor("input", { bubbles: true, inputType, data })
      : new root.defaultView.Event("input", { bubbles: true });
    codeInput.dispatchEvent(inputEvent);
  }

  function setEditorText(next, start, end) {
    codeInput.value = next;
    codeInput.setSelectionRange(start, end);
    codeInput.dispatchEvent(new root.defaultView.Event("input", { bubbles: true }));
    codeInput.focus();
  }

  function indentSelection(outdent = false) {
    const value = codeInput.value;
    const start = codeInput.selectionStart;
    const end = codeInput.selectionEnd;
    const lineStart = value.lastIndexOf("\n", Math.max(0, start - 1)) + 1;
    let lineEnd = value.indexOf("\n", end);
    if (lineEnd < 0) lineEnd = value.length;
    const block = value.slice(lineStart, lineEnd);
    const lines = block.split("\n");
    const indent = " ".repeat(indentWidth);
    const changed = lines.map(line => {
      if (outdent) return line.startsWith(indent) ? line.slice(indent.length) : line.replace(/^\t/, "");
      return indent + line;
    }).join("\n");
    setEditorText(value.slice(0, lineStart) + changed + value.slice(lineEnd),
      Math.max(lineStart, start + (outdent ? -indentWidth : indentWidth)),
      Math.max(lineStart, end + (outdent ? -indentWidth * lines.length : indentWidth * lines.length)));
  }

  function duplicateCurrentLine() {
    const value = codeInput.value;
    const start = value.lastIndexOf("\n", Math.max(0, codeInput.selectionStart - 1)) + 1;
    let end = value.indexOf("\n", codeInput.selectionStart);
    if (end < 0) end = value.length;
    const line = value.slice(start, end);
    const insert = line + "\n";
    setEditorText(value.slice(0, end) + insert + value.slice(end), start + insert.length, start + insert.length);
  }

  function openFindBar() {
    let bar = find("#workspaceFindBar");
    if (!bar) {
      bar = root.createElement("div");
      bar.id = "workspaceFindBar";
      bar.className = "workspace-find";
      const input = root.createElement("input");
      input.type = "search";
      input.placeholder = "このファイル内を検索";
      input.setAttribute("aria-label", "検索語");
      const count = root.createElement("span");
      count.className = "find-count";
      count.textContent = "0 件";
      const next = root.createElement("button");
      next.type = "button";
      next.textContent = "次へ";
      const close = root.createElement("button");
      close.type = "button";
      close.textContent = "閉じる";
      bar.append(input, count, next, close);
      const editorToolbar = find(".editor-toolbar");
      editorToolbar?.after(bar);
      const runSearch = backwards => {
        const needle = input.value;
        const haystack = codeInput.value.toLocaleLowerCase();
        const term = needle.toLocaleLowerCase();
        if (!term) { count.textContent = "0 件"; return; }
        const positions = [];
        let cursor = 0;
        while ((cursor = haystack.indexOf(term, cursor)) !== -1) {
          positions.push(cursor);
          cursor += Math.max(1, term.length);
        }
        count.textContent = positions.length + " 件";
        if (!positions.length) return;
        const current = codeInput.selectionStart;
        const index = backwards
          ? [...positions].reverse().find(pos => pos < current) ?? positions[positions.length - 1]
          : positions.find(pos => pos >= current) ?? positions[0];
        codeInput.focus();
        codeInput.setSelectionRange(index, index + term.length);
      };
      next.addEventListener("click", () => runSearch(false));
      input.addEventListener("input", () => runSearch(false));
      input.addEventListener("keydown", event => {
        if (event.key === "Enter") { event.preventDefault(); runSearch(event.shiftKey); }
        if (event.key === "Escape") { bar.hidden = true; codeInput.focus(); }
      });
      close.addEventListener("click", () => { bar.hidden = true; codeInput.focus(); });
    }
    bar.hidden = false;
    bar.querySelector("input")?.focus();
  }

  function openModal(title, buildContent) {
    closeModal();
    const backdrop = root.createElement("div");
    backdrop.className = "workspace-modal-backdrop";
    backdrop.id = "workspaceModal";
    backdrop.setAttribute("role", "presentation");
    const panel = root.createElement("section");
    panel.className = "workspace-modal";
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-modal", "true");
    panel.setAttribute("aria-labelledby", "workspaceModalTitle");
    const heading = root.createElement("h2");
    heading.id = "workspaceModalTitle";
    heading.textContent = title;
    const body = root.createElement("div");
    const footer = root.createElement("div");
    footer.className = "workspace-modal-actions";
    const close = root.createElement("button");
    close.type = "button";
    close.textContent = "閉じる";
    close.addEventListener("click", closeModal);
    panel.append(heading, body, footer);
    footer.append(close);
    backdrop.append(panel);
    backdrop.addEventListener("click", event => {
      if (event.target === backdrop) closeModal();
    });
    root.body.append(backdrop);
    buildContent(body, footer);
    close.focus();
    return backdrop;
  }

  async function saveSceneToLibrary(name) {
    if(!engine?.scene){toast("3Dエンジンの初期化が完了していません。");return;}
    const sceneObjects=engine.scene.objects.filter(object=>!object.webideSystemObject);
    if(!sceneObjects.length){toast("保存するシーンオブジェクトがありません。");return;}
    const scene={
      objects:sceneObjects,
      lightDirection:engine.scene.lightDirection,
      environmentTop:engine.scene.environmentTop,
      environmentBottom:engine.scene.environmentBottom,
      fogColor:engine.scene.fogColor,
      fogDensity:engine.scene.fogDensity,
      environmentIntensity:engine.scene.environmentIntensity,
      planarReflection:engine.scene.planarReflection?{
        enabled:engine.scene.planarReflection.enabled,
        plane:[...engine.scene.planarReflection.plane],
        weight:engine.scene.planarReflection.weight,
        waterSurfaceId:engine.scene.planarReflection.waterSurfaceId||null
      }:null,
      animations:[...engine.animationClips.values()].filter(clip=>
        clip.channels.every(channel=>sceneObjects.includes(channel.targetObject))
      )
    };
    const saved=await sceneStorage.save(name,scene,engine.getPersistentAssets());
    persist(false);
    toast("シーン「"+saved.name+"」をブラウザー内に保存しました。");
    return saved;
  }

  function openSaveSceneDialog() {
    if(!engine?.scene){toast("3Dエンジンの初期化が完了していません。");return;}
    openModal("シーンを保存",(body,footer)=>{
      const label=root.createElement("label");
      label.textContent="シーン名";
      label.style.display="block";
      label.style.marginBottom="6px";
      const input=root.createElement("input");
      input.type="text";
      input.maxLength=128;
      input.value="Scene "+new Date().toLocaleDateString();
      input.style.width="100%";
      input.style.boxSizing="border-box";
      input.style.padding="9px";
      input.style.background="#17191c";
      input.style.color="#edf0f2";
      input.style.border="1px solid #454a50";
      input.style.borderRadius="4px";
      label.append(input);
      body.append(label);
      const save=root.createElement("button");
      save.type="button";
      save.className="primary";
      save.textContent="保存する";
      save.addEventListener("click",async()=>{
        try{
          await saveSceneToLibrary(input.value.trim());
          closeModal();
        }catch(error){toast("シーンを保存できません："+error.message);}
      });
      footer.append(save);
      input.focus();
      input.select();
    });
  }

  async function loadSceneFromLibrary(id) {
    if(!engine?.scene){toast("3Dエンジンの初期化が完了していません。");return;}
    if(runtimeState==="playing"||runtimeState==="paused") stopGame();
    const loaded=await sceneStorage.load(id);
    await engine.restorePersistentAssets(loaded.assets);
    const systemObjects=engine.scene.objects.filter(object=>object.webideSystemObject);
    engine.scene.objects=[...systemObjects,...loaded.objects];
    engine.animationClips.clear();
    for(const clip of loaded.animations||[])engine.animationClips.set(clip.name,clip);
    const settings=loaded.objects.sceneSettings||{};
    for(const key of ["lightDirection","environmentTop","environmentBottom","fogColor"]) {
      if(settings[key]) engine.scene[key]=[...settings[key]];
    }
    engine.scene.fogDensity=settings.fogDensity??engine.scene.fogDensity;
    engine.scene.environmentIntensity=settings.environmentIntensity??engine.scene.environmentIntensity;
    engine.setPlanarReflection?.(settings.planarReflection||null);
    if(engine.scene.planarReflection)engine.scene.planarReflection.waterSurfaceId=settings.planarReflection?.waterSurfaceId||null;
    assetRecords.meshes=[];
    assetRecords.textures=[];
    assetRecords.audio=[];
    assetById.clear();
    for(const [assetId,file] of engine.assetFiles) {
      if(engine.audioAssets.assets?.has(assetId)) {
        const metadata=engine.audioAssets.list().find(item=>item.id===assetId);
        if(metadata) addAssetRecord("audio",{...metadata,volume:1,loop:false});
      }else addAssetRecord("textures",{id:assetId,name:file.name||assetId,file});
    }
    selectedObject=null;
    renderSceneTree();
    renderImportedAssets();
    updateInspector(null);
    drawTransformGizmo();
    toast("シーン「"+loaded.name+"」を復元しました。");
    closeModal();
  }

  async function openLoadSceneDialog() {
    try{
      const scenes=await sceneStorage.list();
      openModal("保存済みシーン",(body)=>{
        if(!scenes.length){
          const empty=root.createElement("p");
          empty.textContent="保存済みシーンはありません。";
          body.append(empty);
          return;
        }
        for(const scene of scenes){
          const row=root.createElement("div");
          row.className="workspace-modal-row";
          const label=root.createElement("span");
          label.textContent=scene.name+" · "+new Date(scene.updatedAt).toLocaleString();
          const actions=root.createElement("div");
          actions.style.display="flex";
          actions.style.gap="6px";
          const load=root.createElement("button");
          load.type="button";load.textContent="開く";
          load.addEventListener("click",async()=>{
            try{await loadSceneFromLibrary(scene.id);}
            catch(error){toast("シーンを復元できません："+error.message);}
          });
          const remove=root.createElement("button");
          remove.type="button";remove.textContent="削除";
          remove.addEventListener("click",async()=>{
            try{
              await sceneStorage.remove(scene.id);
              row.remove();
              if(!body.children.length){const empty=root.createElement("p");empty.textContent="保存済みシーンはありません。";body.append(empty);}
              toast("保存済みシーンを削除しました。");
            }catch(error){toast("シーンを削除できません："+error.message);}
          });
          actions.append(load,remove);
          row.append(label,actions);
          body.append(row);
        }
      });
    }catch(error){toast("保存済みシーンを取得できません："+error.message);}
  }

  function closeModal() {
    find("#workspaceModal")?.remove();
  }
  function appendConsoleEntry(level, message) {
    if (level === "error") {
      runtimeErrorCount += 1;
      const errorStatus = find("#editorErrorStatus");
      if (errorStatus) errorStatus.textContent = runtimeErrorCount + " 件のエラー";
      find(".status-dot")?.classList.add("has-errors");
    }
    const panels = [
      find('[data-dock-content="console"]'),
      find('[data-sheet-content="console"]')
    ].filter(Boolean);
    if (!panels.length) return;
    const timestamp = new Date().toLocaleTimeString();
    panels.forEach(panel => {
      panel.querySelector("[data-console-placeholder], .empty-console")?.remove();
      const row = root.createElement("div");
      row.className = "console-entry";
      row.dataset.level = level === "error" || level === "warning" ? level : "log";
      row.textContent = "[" + timestamp + "] " + String(message);
      panel.append(row);
      while (panel.querySelectorAll(".console-entry").length > 200) {
        panel.querySelector(".console-entry")?.remove();
      }
    });
    const desktopPanel = find('[data-dock-content="console"]');
    const count = find(".dock-tabs .count-pill");
    if (count && desktopPanel) count.textContent = String(desktopPanel.querySelectorAll(".console-entry").length);
    const filter = find('[aria-label="コンソールを検索"]');
    if (filter?.value) applyConsoleFilter(filter.value);
  }

  function applyConsoleFilter(query) {
    const normalized = String(query || "").trim().toLocaleLowerCase();
    find('[data-dock-content="console"]')?.querySelectorAll(".console-entry").forEach(row => {
      row.hidden = normalized !== "" && !row.textContent.toLocaleLowerCase().includes(normalized);
    });
  }

  function clearConsole() {
    const panels = [
      find('[data-dock-content="console"]'),
      find('[data-sheet-content="console"]')
    ].filter(Boolean);
    if (!panels.length) return;
    panels.forEach(panel => {
      panel.replaceChildren();
      const placeholder = root.createElement("div");
      placeholder.className = "console-placeholder";
      placeholder.dataset.consolePlaceholder = "";
      placeholder.textContent = "コンソールの出力はありません。";
      panel.append(placeholder);
    });
    const count = find(".dock-tabs .count-pill");
    if (count) count.textContent = "0";
    runtimeErrorCount = 0;
    const errorStatus = find("#editorErrorStatus");
    if (errorStatus) errorStatus.textContent = "エラーなし";
    find(".status-dot")?.classList.remove("has-errors");
    const filter = find('[aria-label="コンソールを検索"]');
    if (filter) filter.value = "";
    toast("コンソールの出力を消去しました。");
  }

  function toggleOutputPanel(_event, button) {
    const dock = find(".bottom-dock");
    if (!dock) return;
    const collapsed = !dock.classList.contains("is-collapsed");
    dock.classList.toggle("is-collapsed", collapsed);
    button.setAttribute("aria-expanded", String(!collapsed));
    button.title = collapsed ? "出力パネルを展開" : "出力パネルを折りたたむ";
    button.setAttribute("aria-label", button.title);
  }

  function toggleEnvironmentFog(_event, button) {
    const enabled = button.getAttribute("aria-pressed") !== "true";
    const setter = root.defaultView.webIDESetFogEnabled;
    if (typeof setter !== "function") {
      toast("環境設定エンジンがまだ初期化されていません。");
      return;
    }
    setter(enabled);
  }

  function syncEnvironmentControls(detail = {}) {
    const preset = find("[data-environment-preset]");
    const exposure = find('[data-environment-kind="exposure"]');
    const exposureValue = find("#environmentExposureValue");
    const fog = find("[data-environment-fog]");
    if (Number.isInteger(detail.index) && preset) preset.value = String(detail.index);
    if (Number.isFinite(detail.exposure)) {
      if (exposure) exposure.value = String(detail.exposure);
      if (exposureValue) exposureValue.textContent = Number(detail.exposure).toFixed(2);
    }
    const intensity = find('[data-environment-kind="intensity"]');
    if (Number.isFinite(detail.intensity) && intensity) {
      intensity.value = Number(detail.intensity).toFixed(2);
    }
    if (typeof detail.fogEnabled === "boolean" && fog) {
      fog.classList.toggle("is-on", detail.fogEnabled);
      fog.setAttribute("aria-pressed", String(detail.fogEnabled));
    }
  }

  function applyEnvironmentPreset() {
    const preset = find("[data-environment-preset]");
    const apply = root.defaultView.webIDEApplyEnvironment;
    if (!preset || typeof apply !== "function") {
      toast("環境設定エンジンがまだ初期化されていません。");
      return;
    }
    apply(Number(preset.value));
  }

  function applyEnvironmentExposure() {
    const exposure = find('[data-environment-kind="exposure"]');
    const value = find("#environmentExposureValue");
    const setter = root.defaultView.webIDESetExposure;
    if (!exposure || typeof setter !== "function") {
      toast("露出設定エンジンがまだ初期化されていません。");
      return;
    }
    const actual = setter(Number(exposure.value));
    if (actual !== false && value) value.textContent = Number(actual).toFixed(2);
  }

  function applyEnvironmentIntensity() {
    const input = find('[data-environment-kind="intensity"]');
    const setter = root.defaultView.webIDESetEnvironmentIntensity;
    if (!input || typeof setter !== "function") {
      toast("環境光設定エンジンがまだ初期化されていません。");
      return;
    }
    const raw = input.value.trim();
    const actual = setter(Number(raw));
    if (actual === false || raw === "") {
      toast("環境光の強度には 0 ～ 4 の数値を入力してください。");
      return;
    }
    input.value = Number(actual).toFixed(2);
  }


  function openSettings() {
    openModal("エディター設定", (body, footer) => {
      const fontRow = root.createElement("div");
      fontRow.className = "workspace-modal-row";
      const fontLabel = root.createElement("label");
      fontLabel.textContent = "コードの文字サイズ";
      const fontControl = root.createElement("input");
      fontControl.type = "range";
      fontControl.min = "10";
      fontControl.max = "18";
      fontControl.value = String(fontSize);
      const fontValue = root.createElement("span");
      fontValue.textContent = fontSize + " px";
      fontControl.addEventListener("input", () => {
        fontSize = Number(fontControl.value);
        fontValue.textContent = fontSize + " px";
        applyPreferences();
      });
      fontRow.append(fontLabel, fontControl, fontValue);
      const indentRow = root.createElement("div");
      indentRow.className = "workspace-modal-row";
      const indentLabel = root.createElement("label");
      indentLabel.textContent = "インデント幅";
      const indentSelect = root.createElement("select");
      [2, 4].forEach(width => {
        const option = root.createElement("option");
        option.value = String(width);
        option.textContent = width + " スペース";
        option.selected = width === indentWidth;
        indentSelect.append(option);
      });
      indentSelect.addEventListener("change", () => {
        indentWidth = Number(indentSelect.value) === 4 ? 4 : 2;
        applyPreferences();
      });
      indentRow.append(indentLabel, indentSelect);
      const autoRow = root.createElement("div");
      autoRow.className = "workspace-modal-row";
      const autoLabel = root.createElement("label");
      autoLabel.textContent = "ブラウザー内へ自動保存";
      const autoCheck = root.createElement("input");
      autoCheck.type = "checkbox";
      autoCheck.checked = autoSave;
      autoCheck.addEventListener("change", () => {
        autoSave = autoCheck.checked;
        if (autoSave) queueSave();
        persist(false);
      });
      autoRow.append(autoLabel, autoCheck);
      const note = root.createElement("p");
      note.textContent = "コード草稿はこのブラウザーの保存領域に保存されます。GitHubや他の端末には自動同期されません。";
      body.append(fontRow, indentRow, autoRow, note);
      const save = root.createElement("button");
      save.type = "button";
      save.className = "primary";
      save.textContent = "設定を保存";
      save.addEventListener("click", () => { persist(false); closeModal(); toast("エディター設定を保存しました。"); });
      footer.append(save);
    });
  }

  function openCommandPalette() {
    openModal("コマンド", (body) => {
      const commands = [
        ["保存", () => persist(true)],
        ["現在のスクリプトをダウンロード", exportActiveDocument],
        ["新しいスクリプト", () => createDocument()],
        ["コード画面", () => find('[data-mode-button="code"]')?.click()],
        ["シーン画面", () => find('[data-mode-button="scene"]')?.click()],
        ["分割表示", () => toggleSplitMode()],
        ["選択中のオブジェクトにフォーカス", () => focusSelection()],
        ["オブジェクトを追加", openPrimitiveMenu],
        ["エディター設定", () => openSettings()]
      ];
      commands.forEach(([label, action]) => {
        const button = root.createElement("button");
        button.type = "button";
        button.textContent = label;
        button.style.display = "block";
        button.style.width = "100%";
        button.style.margin = "5px 0";
        button.addEventListener("click", () => { closeModal(); action(); });
        body.append(button);
      });
      const hint = root.createElement("p");
      hint.textContent = "Ctrl / ⌘ + Shift + P でいつでも開けます。";
      body.append(hint);
    });
  }

  function sceneObjects() {
    if (!engine?.scene?.objects) return [];
    const objects=engine.scene.objects.filter(object =>
      object && typeof object==="object" && !object.instanceBatchGroup &&
      (object.geometry?.vertices || object.webideGroup || object.children?.length)
    );
    objects.forEach((object,index)=>{
      if(!object.webIDEId) object.webIDEId="scene-node-"+(nextSceneNodeId++);
      object.parent=object.parent&&engine.scene.objects.includes(object.parent)?object.parent:null;
    });
    return objects;
  }

  function descendantsOf(object) {
    const result=new Set();
    const visit=parent=>{
      for(const item of sceneObjects()){
        if(item.parent===parent&&!result.has(item)){
          result.add(item);
          visit(item);
        }
      }
    };
    visit(object);
    return result;
  }

  function createSceneTreeRow(object,index,depth) {
    const row=root.createElement("button");
    row.type="button";
    row.className="tree-row";
    row.dataset.webideHandled="true";
    row.dataset.sceneObjectId=object.webIDEId;
    row.setAttribute("role","treeitem");
    row.setAttribute("aria-level",String(depth+1));
    row.setAttribute("aria-pressed",String(object===selectedObject));
    row.setAttribute("aria-selected",String(object===selectedObject));
    row.classList.toggle("is-hidden",object.visible===false);
    row.draggable=true;
    const dot=root.createElement("span");
    dot.className="object-dot "+(object.geometry?"mesh-dot":"camera-dot");
    const label=root.createElement("span");
    label.className="scene-node-name";
    const names={Ground:"地面",Grid:"グリッド","Hero Cube":"キューブ","Pearl Sphere":"球体",Pyramid:"ピラミッド"};
    label.textContent=names[object.name]||object.name||("オブジェクト "+(index+1));
    const group=sceneObjects().some(item=>item.parent===object);
    if(group) row.insertAdjacentText("beforeend"," ▾");
    row.append(dot,label);
    row.addEventListener("click",()=>selectObject(object));
    row.addEventListener("keydown",event=>{
      if(event.key==="Enter"||event.key===" "){event.preventDefault();selectObject(object);}
    });
    row.addEventListener("dragstart",event=>{
      draggedSceneObject=object;
      event.dataTransfer?.setData("application/x-webide-scene-node",object.webIDEId);
      if(event.dataTransfer) event.dataTransfer.effectAllowed="move";
    });
    row.addEventListener("dragend",()=>{draggedSceneObject=null;});
    row.addEventListener("dragover",event=>{
      const movingId=event.dataTransfer?.getData("application/x-webide-scene-node");
      const moving=draggedSceneObject||sceneObjects().find(item=>item.webIDEId===movingId);
      if(moving&&moving!==object&&!descendantsOf(moving).has(object)){
        event.preventDefault();
        row.classList.add("is-drag-over");
      }
    });
    row.addEventListener("dragleave",()=>row.classList.remove("is-drag-over"));
    row.addEventListener("drop",event=>{
      event.preventDefault();
      row.classList.remove("is-drag-over");
      const movingId=event.dataTransfer?.getData("application/x-webide-scene-node");
      const moving=draggedSceneObject||sceneObjects().find(item=>item.webIDEId===movingId);
      draggedSceneObject=null;
      if(!moving||moving===object||descendantsOf(moving).has(object)) return;
      try{
        engine.setObjectParent(moving,object);
        renderSceneTree();
        selectObject(moving);
      }catch(error){toast("階層を変更できません："+error.message);}
    });
    return row;
  }

  function renderSceneTree() {
    if (!engine) return;
    const objects=sceneObjects();
    const containers=[
      find(".scene-tree"),
      find('[data-drawer-content="hierarchy"] .tree-list')
    ].filter(Boolean);
    containers.forEach(container=>{
      container.replaceChildren();
      const visited=new Set();
      const appendBranch=(parent,parentNode,depth)=>{
        const children=objects.filter(item=>(item.parent||null)===parent);
        children.forEach((object,index)=>{
          if(visited.has(object)) return;
          visited.add(object);
          const node=root.createElement("div");
          node.className="scene-tree-node";
          const nested=objects.some(item=>item.parent===object);
          node.classList.toggle("has-children",nested);
          const row=createSceneTreeRow(object,index,depth);
          if(nested){
            const childList=root.createElement("div");
            childList.className="tree-children";
            appendBranch(object,childList,depth+1);
            const disclosure=root.createElement("button");
            disclosure.type="button";
            disclosure.className="scene-tree-disclosure";
            disclosure.textContent="▾";
            disclosure.setAttribute("aria-label","子オブジェクトを折りたたむ");
            disclosure.setAttribute("aria-expanded","true");
            disclosure.addEventListener("click",event=>{
              event.preventDefault();
              event.stopPropagation();
              childList.hidden=!childList.hidden;
              disclosure.textContent=childList.hidden?"▸":"▾";
              disclosure.setAttribute("aria-expanded",String(!childList.hidden));
              disclosure.setAttribute("aria-label",childList.hidden?"子オブジェクトを展開":"子オブジェクトを折りたたむ");
            });
            node.append(disclosure,row,childList);
          }else{
            node.append(row);
          }
          parentNode.append(node);
        });
      };
      appendBranch(null,container,0);
      for(const object of objects){
        if(!visited.has(object)){
          const node=root.createElement("div");
          node.className="scene-tree-node";
          node.append(createSceneTreeRow(object,objects.indexOf(object),0));
          container.append(node);
        }
      }
    });
  }

  function updateParentControls(container,object) {
    const select=container.querySelector("[data-parent-select]");
    if(!select)return;
    select.replaceChildren();
    const none=root.createElement("option");
    none.value="";none.textContent="なし（ルート）";
    select.append(none);
    const excluded=object?descendantsOf(object):new Set();
    for(const candidate of sceneObjects()){
      if(candidate===object||excluded.has(candidate)) continue;
      const option=root.createElement("option");
      option.value=candidate.webIDEId;
      option.textContent=candidate.name||"無題オブジェクト";
      select.append(option);
    }
    select.disabled=!object;
    select.value=object?.parent?.webIDEId||"";
    if(select.dataset.bound!=="true"){
      select.dataset.bound="true";
      select.addEventListener("change",()=>{
        if(!selectedObject||!engine)return;
        const parent=sceneObjects().find(item=>item.webIDEId===select.value)||null;
        try{
          engine.setObjectParent(selectedObject,parent);
          updateInspector(selectedObject);
          renderSceneTree();
          toast(parent?"親オブジェクトを設定しました。":"ルート階層へ移動しました。");
        }catch(error){toast("親子関係を変更できません："+error.message);updateInspector(selectedObject);}
      });
    }
  }

  function bindTransformFields(container) {
    if (!container) return;
    const groups = [...container.querySelectorAll(".vector-group")];
    const kinds = ["position", "rotation", "scale"];
    groups.forEach(group => {
      const label = group.querySelector("label")?.textContent?.trim() || "";
      const kind = label.includes("位置") ? "position" :
        label.includes("回転") ? "rotation" :
        label.includes("スケール") ? "scale" : null;
      if (!kind || !kinds.includes(kind)) return;
      [...group.querySelectorAll(".vector-fields input")].forEach((input, axis) => {
        input.type = "number";
        input.step = kind === "rotation" ? "1" : kind === "scale" ? "0.01" : "0.01";
        input.inputMode = "decimal";
        input.dataset.transformKind = kind;
        input.dataset.transformAxis = String(axis);
        input.disabled = false;
        input.removeAttribute("title");
        if (input.dataset.transformBound === "true") return;
        input.dataset.transformBound = "true";
        input.addEventListener("change", () => applyTransformInput(input));
      });
    });
    const transformBody=container.querySelector(".component-section .component-body");
    if(transformBody&&!container.querySelector("[data-parent-select]")){
      const parentRow=root.createElement("div");
      parentRow.className="property-row scene-parent-row";
      const parentLabel=root.createElement("label");
      parentLabel.textContent="親オブジェクト";
      const parentSelect=root.createElement("select");
      parentSelect.className="scene-parent-select";
      parentSelect.dataset.parentSelect="";
      parentSelect.setAttribute("aria-label","親オブジェクト");
      parentRow.append(parentLabel,parentSelect);
      transformBody.append(parentRow);
    }
  }

  function colorToHex(color) {
    const toSrgb = value => value <= 0.0031308 ? value * 12.92 : 1.055 * Math.pow(value, 1 / 2.4) - 0.055;
    const channel = value => Math.max(0, Math.min(255, Math.round(toSrgb(Math.max(0, Number(value) || 0)) * 255)))
      .toString(16).padStart(2, "0");
    return "#" + channel(color?.[0]) + channel(color?.[1]) + channel(color?.[2]);
  }

  function colorFromHex(hex) {
    if (!/^#[0-9a-f]{6}$/i.test(hex)) return null;
    const toLinear = value => value <= 0.04045 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
    return [1, 3, 5].map(index => toLinear(parseInt(hex.slice(index, index + 2), 16) / 255));
  }

  function syncAutoWaterReflectionPlane(object) {
    if(!object||!engine?.scene?.planarReflection||
      engine.scene.planarReflection.waterSurfaceId!==object.webIDEId)return;
    updateWorldTransforms(engine.scene.objects);
    const position=getWorldPosition(object)||object.position||[0,0,0];
    const rawNormal=getWorldAxis(object,1)||[0,1,0];
    const normalLength=Math.hypot(rawNormal[0],rawNormal[1],rawNormal[2]);
    if(!Number.isFinite(normalLength)||normalLength<1e-8)return;
    const normal=rawNormal.map(value=>value/normalLength);
    const planeOffset=-(normal[0]*position[0]+normal[1]*position[1]+normal[2]*position[2]);
    const current=engine.scene.planarReflection.plane;
    if(current&&current.length===4&&current.every((value,index)=>Math.abs(value-[...normal,planeOffset][index])<1e-5))return;
    const weight=engine.scene.planarReflection.weight??1;
    engine.setPlanarReflection({enabled:true,plane:[...normal,planeOffset],weight});
    engine.scene.planarReflection.waterSurfaceId=object.webIDEId;
  }

  function applyMaterialInput(input) {
    if (!selectedObject) return;
    const kind = input.dataset.materialKind;
    if (kind === "color") {
      const color = colorFromHex(input.value);
      if (!color) { updateInspector(selectedObject); return; }
      selectedObject.color = color;
      return;
    }
    if(["absorptionR","absorptionG","absorptionB"].includes(kind)){
      const raw=Number(input.value);
      if(input.value.trim()===""||!Number.isFinite(raw)){
        updateInspector(selectedObject);
        toast("吸収係数には有効な数値を入力してください。");
        return;
      }
      const channel={absorptionR:0,absorptionG:1,absorptionB:2}[kind];
      const absorption=[...(selectedObject.waterAbsorptionColor||[0.12,0.045,0.018])];
      absorption[channel]=Math.max(0,Math.min(10,raw));
      selectedObject.waterAbsorptionColor=absorption;
      updateInspector(selectedObject);
      return;
    }
    if(kind==="surfaceModel"){
      try{
        selectedObject.surfaceModel=normalizeSurfaceModel(input.value);
        if(selectedObject.surfaceModel==="metal"){
          selectedObject.metalness=1;
          if(selectedObject.roughness===undefined)selectedObject.roughness=0.28;
          if(selectedObject.anisotropy===undefined)selectedObject.anisotropy=0.2;
          selectedObject.transmission=0;
        }else if(selectedObject.surfaceModel==="wood"){
          selectedObject.metalness=0;
          if(selectedObject.anisotropy===undefined)selectedObject.anisotropy=0.72;
          if(selectedObject.transmission===undefined)selectedObject.transmission=0;
        }else if(selectedObject.surfaceModel==="glass"){
          selectedObject.metalness=0;
          if(selectedObject.ior===undefined)selectedObject.ior=1.5;
          if(selectedObject.transmission===undefined)selectedObject.transmission=1;
        }else if(selectedObject.surfaceModel==="water"){
          selectedObject.metalness=0;
          selectedObject.roughness=0.045;
          selectedObject.ior=1.333;
          selectedObject.transmission=1;
          selectedObject.wetness=1;
          selectedObject.waterAbsorptionColor=[0.12,0.045,0.018];
          selectedObject.rippleStrength=1;
          selectedObject.planarReflectionWeight=1;
          if(engine&&!engine.scene.planarReflection){
            updateWorldTransforms(engine.scene.objects);
            const position=getWorldPosition(selectedObject)||selectedObject.position||[0,0,0];
            const rawNormal=getWorldAxis(selectedObject,1)||[0,1,0];
            const normalLength=Math.hypot(rawNormal[0],rawNormal[1],rawNormal[2])||1;
            const normal=rawNormal.map(value=>value/normalLength);
            const planeOffset=-(normal[0]*position[0]+normal[1]*position[1]+normal[2]*position[2]);
            engine.setPlanarReflection({enabled:true,plane:[...normal,planeOffset],weight:1});
            engine.scene.planarReflection.waterSurfaceId=selectedObject.webIDEId;
          }
        }
      }catch(error){toast("材質モデルを変更できません："+error.message);}
      updateInspector(selectedObject);
      return;
    }
    const ranges = {
      metalness: [0, 1],
      roughness: [0.045, 1],
      emissiveIntensity: [0, 100],
      wetness: [0, 1],
      puddleStrength: [0, 1],
      rippleStrength: [0, 1],
      ior: [1.0001, 2.5],
      transmission: [0, 1],
      anisotropy: [0, 0.95],
      clearcoat: [0, 1],
      clearcoatRoughness: [0.045, 1],
      thinFilmThickness: [0, 2000]
    };
    const range = ranges[kind];
    const raw = Number(input.value);
    if (!range || input.value.trim() === "" || !Number.isFinite(raw)) {
      updateInspector(selectedObject);
      toast("マテリアル値には有効な数値を入力してください。");
      return;
    }
    const value = Math.max(range[0], Math.min(range[1], raw));
    selectedObject[kind] = value;
    if (kind === "emissiveIntensity" && value > 0 && !selectedObject.emissiveColor) {
      selectedObject.emissiveColor = [1, 1, 1];
    }
    updateInspector(selectedObject);
  }

  function bindMaterialFields(container) {
    if (!container) return;
    container.querySelectorAll("[data-material-kind]").forEach(input => {
      if (input.dataset.materialBound === "true") return;
      input.dataset.materialBound = "true";
      input.addEventListener("change", () => applyMaterialInput(input));
    });
  }

  function toggleObjectVisibility(_event, button) {
    if (!selectedObject) {
      toast("シーン階層からオブジェクトを選択してください。");
      return;
    }
    selectedObject.visible = selectedObject.visible === false;
    updateInspector(selectedObject);
    renderSceneTree();
    toast(selectedObject.visible ? "オブジェクトを表示しました。" : "オブジェクトを非表示にしました。");
  }

  function openObjectActionsMenu() {
    if (!selectedObject) { toast("シーン階層からオブジェクトを選択してください。"); return; }
    openModal("オブジェクト操作", body => {
      const commands = [
        ["選択物にフォーカス", focusSelection],
        ["複製", () => addPrimitive(selectedObject)],
        ["削除", deleteSelection]
      ];
      commands.forEach(([label, action]) => {
        const button = root.createElement("button");
        button.type = "button";
        button.textContent = label;
        button.style.display = "block";
        button.style.width = "100%";
        button.style.margin = "6px 0";
        button.addEventListener("click", () => { closeModal(); action(); });
        body.append(button);
      });
    });
  }

  function updateInspector(object) {
    [find(".inspector-content"), find(".mobile-inspector-content")].filter(Boolean).forEach(container => {
      const title = container.querySelector(".object-header strong") ||
        (container === find(".mobile-inspector-content") ? null : null);
      if (title) title.textContent = object?.name || "選択なし";
      const type = container.querySelector(".object-header span");
      if (type) type.textContent = object ? "メッシュ" : "オブジェクトを選択してください";
      const drawerLabel = find(".drawer-object-label");
      if (drawerLabel && container === find(".mobile-inspector-content")) {
        drawerLabel.textContent = object?.name || "選択なし";
      }
      bindTransformFields(container);
      bindMaterialFields(container);
      if(object&&engine) updateWorldTransforms(engine.scene.objects);
      const fields = [...container.querySelectorAll("input[data-transform-kind]")];
      fields.forEach(input => {
        if (!object) { input.value = ""; input.disabled = true; return; }
        input.disabled = false;
        const axis = Number(input.dataset.transformAxis);
        const kind = input.dataset.transformKind;
        let value = 0;
        if (kind === "position") {
          const position=transformSpace==="world"?(getWorldPosition(object)||object.position):object.position;
          value=position?.[axis]??0;
        }
        if (kind === "scale") value=object.scale?.[axis]??1;
        if (kind === "rotation") {
          const rotation=object.rotation||[object.rotationX||0,object.rotationY||0,object.rotationZ||0];
          value=(rotation[axis]||0)*180/Math.PI;
        }
        input.value = Number(value).toFixed(2);
      });
      updateParentControls(container,object);
      container.querySelectorAll("[data-material-kind]").forEach(input => {
        const kind = input.dataset.materialKind;
        input.disabled = !object;
        if (!object) {
          input.value = kind === "color" ? "#808080" : "";
          return;
        }
        if (kind === "color") {
          input.value = colorToHex(object.color || [0.5, 0.5, 0.5]);
          return;
        }
        if(kind==="surfaceModel"){
          input.value=resolveMaterialOptics(object).model;
          return;
        }
        if(["absorptionR","absorptionG","absorptionB"].includes(kind)){
          const channel={absorptionR:0,absorptionG:1,absorptionB:2}[kind];
          input.value=Number((object.waterAbsorptionColor||[0.12,0.045,0.018])[channel]).toFixed(3);
          return;
        }
        const optics=resolveMaterialOptics(object);
        const defaults={roughness:1,ior:optics.ior,transmission:optics.transmission,anisotropy:optics.anisotropy,clearcoat:0,clearcoatRoughness:0.1,thinFilmThickness:0};
        const value = object[kind] ?? defaults[kind] ?? 0;
        input.value = Number(value).toFixed(kind === "emissiveIntensity" ? 1 : kind==="ior"?3:kind==="thinFilmThickness"?0:2);
      });
      const visibility = container.querySelector("[data-object-visibility]");
      if (visibility) {
        const visible = object ? object.visible !== false : false;
        visibility.disabled = !object;
        visibility.classList.toggle("is-on", visible);
        visibility.setAttribute("aria-pressed", String(visible));
      }
    });
    const header = find(".object-header strong");
    if (header && !object) header.textContent = "選択なし";
  }

  function selectObject(object) {
    selectedObject = object || null;
    gizmoHasFrameState=false;
    renderSceneTree();
    updateInspector(selectedObject);
    drawTransformGizmo();
    if (selectedObject) {
      toast("「" + (selectedObject.name || "オブジェクト") + "」を選択しました。");
    }
  }

  function applyTransformInput(input) {
    if (!selectedObject || !engine) return;
    const value = Number(input.value);
    const kind = input.dataset.transformKind;
    const axis = Number(input.dataset.transformAxis);
    if (!Number.isInteger(axis)||axis<0||axis>2||!Number.isFinite(value)||Math.abs(value)>1000000) {
      updateInspector(selectedObject);
      toast("変換値には有効な数値を入力してください。");
      return;
    }
    const step = kind === "rotation" ? 15 : kind === "scale" ? 0.1 : 0.5;
    const adjusted = snapEnabled ? Math.round(value / step) * step : value;
    try{
      if(kind==="position"){
        if(transformSpace==="world"){
          updateWorldTransforms(engine.scene.objects);
          const current=[...(getWorldPosition(selectedObject)||selectedObject.position)];
          current[axis]=adjusted;
          setWorldPosition(selectedObject,current);
        }else{
          selectedObject.position[axis]=adjusted;
          if(selectedObject.localMatrix?.length===16) selectedObject.localMatrix[12+axis]=adjusted;
        }
      }else if(kind==="rotation"){
        setLocalRotation(selectedObject,axis,adjusted*Math.PI/180);
      }else if(kind==="scale"){
        if(Math.abs(adjusted)<0.0001) throw new RangeError("スケールを0にすることはできません。");
        selectedObject.scale[axis]=adjusted;
        selectedObject.localMatrix=null;
      }
      updateWorldTransforms(engine.scene.objects);
      syncAutoWaterReflectionPlane(selectedObject);
      updateInspector(selectedObject);
      renderSceneTree();
    }catch(error){
      updateInspector(selectedObject);
      toast("変換を適用できません："+error.message);
    }
  }

  function focusSelection() {
    if (!selectedObject || !engine) {
      toast("シーン階層からオブジェクトを選択してください。");
      return;
    }
    if (typeof engine.focusObject !== "function" || !engine.focusObject(selectedObject)) {
      toast("選択中のオブジェクトにフォーカスできません。");
      return;
    }
    find('[data-mode-button="scene"]')?.click();
    toast("選択中のオブジェクトにカメラを合わせました。");
  }

  function addPrimitive(source = null, definition = null) {
    if (!engine?.scene?.objects) {
      toast("3Dエンジンの初期化が完了していません。");
      return;
    }
    const count = engine.scene.objects.filter(item => item?.webideCreated).length + 1;
    const base = source || definition || {
      name: "Cube " + count,
      geometry: createCube(),
      position: [0, 1, 0],
      scale: [1, 1, 1],
      color: [0.28, 0.48, 0.62],
      metalness: 0.2,
      roughness: 0.38,
      rotationY: 0
    };
    const object = {
      ...base,
      name: source ? source.name + " の複製" : base.name.replace(/ [0-9]+$/, "") + " " + count,
      position: [...base.position],
      scale: [...base.scale],
      color: [...(base.color || [0.5, 0.5, 0.5])],
      webideCreated: true
    };
    engine.scene.objects.push(object);
    renderSceneTree();
    selectObject(object);
    engine.focusObject?.(object);
    toast(source ? "オブジェクトを複製しました。" : "「" + object.name + "」をシーンに追加しました。");
  }

  function openPrimitiveMenu() {
    if (!engine) { toast("3Dエンジンの初期化が完了していません。"); return; }
    const primitives = [
      { name: "立方体", label: "立方体", geometry: () => createCube(), position: [0, 1, 0], color: [0.28, 0.48, 0.62], metalness: 0.2, roughness: 0.38 },
      { name: "球体", label: "球体", geometry: () => createSphere(32, 20), position: [0, 1, 0], color: [0.62, 0.51, 0.36], metalness: 0.28, roughness: 0.24 },
      { name: "平面", label: "平面", geometry: () => createPlane(4), position: [0, 0, 0], color: [0.32, 0.38, 0.4], metalness: 0.05, roughness: 0.78 },
      { name: "ピラミッド", label: "ピラミッド", geometry: () => createPyramid(), position: [0, 1, 0], color: [0.32, 0.48, 0.37], metalness: 0.1, roughness: 0.62 }
    ];
    openModal("オブジェクトを追加", (body) => {
      const note = root.createElement("p");
      note.textContent = "選択したプリミティブを現在のシーンに追加します。追加後はインスペクターで位置・回転・スケール・マテリアルを編集できます。";
      body.append(note);
      primitives.forEach(item => {
        const button = root.createElement("button");
        button.type = "button";
        button.style.display = "block";
        button.style.width = "100%";
        button.style.margin = "6px 0";
        button.textContent = item.label;
        button.addEventListener("click", () => {
          closeModal();
          addPrimitive(null, {
            name: item.name,
            geometry: item.geometry(),
            position: [...item.position],
            scale: [1, 1, 1],
            color: [...item.color],
            metalness: item.metalness,
            roughness: item.roughness,
            rotationY: 0
          });
        });
        body.append(button);
      });
    });
  }

  function exportActiveDocument() {
    const active = getActive();
    try {
      const BlobConstructor = root.defaultView.Blob;
      const urlApi = root.defaultView.URL;
      const blob = new BlobConstructor([codeInput.value], { type: "text/plain;charset=utf-8" });
      const url = urlApi.createObjectURL(blob);
      const link = root.createElement("a");
      link.href = url;
      link.download = safeName(active.name);
      link.hidden = true;
      root.body.append(link);
      link.click();
      link.remove();
      root.defaultView.setTimeout(() => urlApi.revokeObjectURL(url), 1000);
      toast("「" + active.name + "」をダウンロードしました。");
    } catch (error) {
      toast("ファイルを書き出せませんでした：" + (error?.message || "ブラウザーを確認してください。"));
    }
  }

  function deleteSelection() {
    if (!selectedObject || !engine) return;
    if (!selectedObject.webideCreated) {
      toast("初期シーンのオブジェクトは削除できません。追加したオブジェクトのみ削除できます。");
      return;
    }
    const removed = selectedObject;
    try {
      if (!engine.removeSceneObject(removed,{preserveChildren:true})) return;
      selectedObject = null;
      renderSceneTree();
      updateInspector(null);
      drawTransformGizmo();
      toast("「" + removed.name + "」を削除しました。子オブジェクトはルート階層へ移動しました。");
    } catch(error) {
      toast("オブジェクトを削除できません："+error.message);
    }
  }

  function setTool(tool) {
    if (!["select", "move", "rotate", "scale"].includes(tool)) return;
    selectedTool = tool;
    root.querySelectorAll(".tool-button[data-tool]").forEach(button => {
      const active = button.dataset.tool === tool;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", String(active));
    });
    const names = { select: "選択", move: "移動", rotate: "回転", scale: "拡大・縮小" };
    const toolsLabel = find("#activeToolLabel");
    if (toolsLabel) toolsLabel.textContent = names[tool];
    gizmoHasFrameState=false;
    drawTransformGizmo();
    toast(names[tool] + "ツールを選択しました。選択中のオブジェクトの軸をドラッグして操作できます。");
  }

  const SVG_NS="http://www.w3.org/2000/svg";
  const GIZMO_COLORS=["#ee7777","#74d39a","#78aaff"];
  const WORLD_AXES=[[1,0,0],[0,1,0],[0,0,1]];

  function projectWorldPoint(point) {
    if(!engine?.viewProjection)return null;
    const rect=find("#viewport")?.getBoundingClientRect();
    if(!rect?.width||!rect.height)return null;
    return projectGizmoPoint(engine.viewProjection,point,rect.width,rect.height);
  }

  function axisForGizmo(axisIndex) {
    if(transformSpace==="local"||selectedTool==="scale") {
      const local=getWorldAxis(selectedObject,axisIndex);
      if(local)return [...local];
    }
    return [...WORLD_AXES[axisIndex]];
  }

  function addSvgElement(tag,attributes,parent=gizmoSvg) {
    const element=root.createElementNS(SVG_NS,tag);
    for(const [name,value] of Object.entries(attributes))element.setAttribute(name,String(value));
    parent.append(element);
    return element;
  }

  function drawTransformGizmo() {
    if(!gizmoSvg)return;
    if(!engine||!selectedObject||selectedObject.visible===false||!["scene","split"].includes(root.body.dataset.mode)) {
      gizmoSvg.classList.remove("is-active");
      if(gizmoSvg.childNodes.length)gizmoSvg.replaceChildren();
      gizmoHasFrameState=false;
      return;
    }
    const viewport=find("#viewport");
    const rect=viewport?.getBoundingClientRect();
    if(!rect?.width||!rect.height||!engine.backend) {
      gizmoSvg.classList.remove("is-active");
      return;
    }
    const worldPosition=getWorldPosition(selectedObject);
    const center=projectWorldPoint(worldPosition);
    if(!center) {
      gizmoSvg.classList.remove("is-active");
      gizmoSvg.replaceChildren();
      return;
    }
    gizmoSvg.classList.add("is-active");
    gizmoSvg.setAttribute("viewBox","0 0 "+rect.width+" "+rect.height);
    gizmoSvg.setAttribute("width",String(rect.width));
    gizmoSvg.setAttribute("height",String(rect.height));
    const stateValues=[...engine.viewProjection,...(selectedObject._worldMatrix||[]),rect.width,rect.height];
    let dirty=!gizmoHasFrameState||lastGizmoObject!==selectedObject||lastGizmoTool!==selectedTool||lastGizmoSpace!==transformSpace;
    if(!dirty){
      for(let index=0;index<stateValues.length;index++){
        if(gizmoFrameState[index]!==stateValues[index]){dirty=true;break;}
      }
    }
    if(!dirty)return;
    gizmoHasFrameState=true;
    lastGizmoObject=selectedObject;lastGizmoTool=selectedTool;lastGizmoSpace=transformSpace;
    for(let index=0;index<stateValues.length;index++)gizmoFrameState[index]=stateValues[index];
    gizmoSvg.replaceChildren();
    const worldLength=Math.max(0.65,Math.min(3.5,engine.camera.distance*0.16));
    if(selectedTool==="rotate") {
      for(let axisIndex=0;axisIndex<3;axisIndex++) {
        const normal=axisForGizmo(axisIndex);
        let u=axisForGizmo((axisIndex+1)%3);
        const dot=u[0]*normal[0]+u[1]*normal[1]+u[2]*normal[2];
        u=[u[0]-normal[0]*dot,u[1]-normal[1]*dot,u[2]-normal[2]*dot];
        let length=Math.hypot(...u);
        if(length<0.0001) {
          const fallback=Math.abs(normal[0])<0.8?[1,0,0]:[0,1,0];
          const projection=fallback[0]*normal[0]+fallback[1]*normal[1]+fallback[2]*normal[2];
          u=[fallback[0]-normal[0]*projection,fallback[1]-normal[1]*projection,fallback[2]-normal[2]*projection];
          length=Math.hypot(...u);
        }
        u=u.map(value=>value/length);
        const v=[
          normal[1]*u[2]-normal[2]*u[1],
          normal[2]*u[0]-normal[0]*u[2],
          normal[0]*u[1]-normal[1]*u[0]
        ];
        const points=[];
        const radius=worldLength*0.72;
        for(let step=0;step<=48;step++) {
          const theta=step/48*Math.PI*2;
          const p=[
            worldPosition[0]+(u[0]*Math.cos(theta)+v[0]*Math.sin(theta))*radius,
            worldPosition[1]+(u[1]*Math.cos(theta)+v[1]*Math.sin(theta))*radius,
            worldPosition[2]+(u[2]*Math.cos(theta)+v[2]*Math.sin(theta))*radius
          ];
          const projected=projectWorldPoint(p);
          if(projected)points.push(projected);
        }
        if(points.length<3)continue;
        const d=points.map((p,index)=>(index?"L":"M")+p.x.toFixed(2)+" "+p.y.toFixed(2)).join(" ");
        addSvgElement("path",{d,fill:"none",stroke:GIZMO_COLORS[axisIndex],"stroke-width":2.5,"stroke-linecap":"round","pointer-events":"none",opacity:0.95});
        addSvgElement("path",{d,fill:"none",stroke:"transparent","stroke-width":26,"pointer-events":"stroke","data-gizmo-kind":"rotate","data-axis":axisIndex,class:"gizmo-rotation-hit"});
      }
    } else {
      for(let axisIndex=0;axisIndex<3;axisIndex++) {
        const axis=axisForGizmo(axisIndex);
        const endpoint=[
          worldPosition[0]+axis[0]*worldLength,
          worldPosition[1]+axis[1]*worldLength,
          worldPosition[2]+axis[2]*worldLength
        ];
        const projected=projectWorldPoint(endpoint);
        if(!projected)continue;
        const dataKind=selectedTool==="scale"?"scale":"move";
        addSvgElement("line",{x1:center.x,y1:center.y,x2:projected.x,y2:projected.y,stroke:GIZMO_COLORS[axisIndex],class:"gizmo-axis-line"});
        addSvgElement("line",{x1:center.x,y1:center.y,x2:projected.x,y2:projected.y,class:"gizmo-hit-line","data-gizmo-kind":dataKind,"data-axis":axisIndex});
        const radius=selectedTool==="scale"?8:5;
        addSvgElement("circle",{cx:projected.x,cy:projected.y,r:radius,fill:GIZMO_COLORS[axisIndex],stroke:"#121820","stroke-width":2,"pointer-events":"none"});
      }
    }
    addSvgElement("circle",{cx:center.x,cy:center.y,r:7,class:"gizmo-center","pointer-events":"none"});
  }

  function axisIndexFromElement(target) {
    const handle=target?.closest?.("[data-gizmo-kind][data-axis]");
    if(!handle)return null;
    const kind=handle.dataset.gizmoKind;
    const axis=Number(handle.dataset.axis);
    if(!Number.isInteger(axis)||axis<0||axis>2)return null;
    return {kind,axis,element:handle};
  }

  function beginGizmoDrag(event) {
    const handle=axisIndexFromElement(event.target);
    if(!handle||!selectedObject||!engine)return;
    event.preventDefault();
    event.stopPropagation();
    const center=getWorldPosition(selectedObject);
    const screenCenter=projectWorldPoint(center);
    const axis=axisForGizmo(handle.axis);
    if(!screenCenter)return;
    const rect=find("#viewport").getBoundingClientRect();
    const worldLength=Math.max(0.65,Math.min(3.5,engine.camera.distance*0.16));
    const endpoint=projectWorldPoint([
      center[0]+axis[0]*worldLength,
      center[1]+axis[1]*worldLength,
      center[2]+axis[2]*worldLength
    ]);
    const screenAxis=endpoint?{x:endpoint.x-screenCenter.x,y:endpoint.y-screenCenter.y}:null;
    const screenLength=screenAxis?Math.hypot(screenAxis.x,screenAxis.y):0;
    const pointerAngle=Math.atan2(event.clientY-rect.top-screenCenter.y,event.clientX-rect.left-screenCenter.x);
    gizmoDrag={
      pointerId:event.pointerId,kind:handle.kind,axisIndex:handle.axis,axis,
      startX:event.clientX,startY:event.clientY,
      screenCenter,screenAxis,screenLength,worldLength,pointerAngle,
      appliedAngle:0,
      initialWorldPosition:[...center],
      initialScale:[...selectedObject.scale],
      initialPosition:[...selectedObject.position]
    };
    gizmoSvg.setPointerCapture?.(event.pointerId);
  }

  function moveGizmoDrag(event) {
    if(!gizmoDrag||event.pointerId!==gizmoDrag.pointerId||!selectedObject||!engine)return;
    event.preventDefault();
    event.stopPropagation();
    const drag=gizmoDrag;
    if(drag.kind==="rotate") {
      const rect=find("#viewport").getBoundingClientRect();
      const angle=Math.atan2(event.clientY-rect.top-drag.screenCenter.y,event.clientX-rect.left-drag.screenCenter.x);
      let total=wrappedAngleDelta(angle,drag.pointerAngle);
      if(snapEnabled)total=snapScalar(total,Math.PI/12);
      const delta=total-drag.appliedAngle;
      if(Math.abs(delta)<1e-5)return;
      try {
        rotateObjectInWorld(selectedObject,drag.axis,delta,engine.scene.objects);
        drag.appliedAngle=total;
      } catch(error) { toast("回転を適用できません："+error.message); }
    } else {
      const dx=event.clientX-drag.startX,dy=event.clientY-drag.startY;
      let worldDelta=projectedAxisDelta(dx,dy,drag.screenAxis,drag.worldLength,3);
      if(worldDelta===null)return;
      if(drag.kind==="move") {
        if(snapEnabled) {
          const current=drag.initialWorldPosition;
          const step=0.5;
          worldDelta=snapScalar(worldDelta,step);
          const position=[
            current[0]+drag.axis[0]*worldDelta,
            current[1]+drag.axis[1]*worldDelta,
            current[2]+drag.axis[2]*worldDelta
          ];
          setWorldPosition(selectedObject,position);
        } else {
          setWorldPosition(selectedObject,[
            drag.initialWorldPosition[0]+drag.axis[0]*worldDelta,
            drag.initialWorldPosition[1]+drag.axis[1]*worldDelta,
            drag.initialWorldPosition[2]+drag.axis[2]*worldDelta
          ]);
        }
      } else if(drag.kind==="scale") {
        const next=scaleAxisValue(drag.initialScale[drag.axisIndex],worldDelta,{
          sensitivity:0.35,snapStep:snapEnabled?0.1:0,minValue:0.01
        });
        selectedObject.scale[drag.axisIndex]=next;
        selectedObject.localMatrix=null;
      }
    }
    updateWorldTransforms(engine.scene.objects);
    syncAutoWaterReflectionPlane(selectedObject);
    updateInspector(selectedObject);
    drawTransformGizmo();
  }

  function endGizmoDrag(event) {
    if(!gizmoDrag||event.pointerId!==gizmoDrag.pointerId)return;
    gizmoDrag=null;
    try{gizmoSvg?.releasePointerCapture?.(event.pointerId);}catch{}
  }

  function bindTransformGizmo(instance) {
    gizmoSvg=find("#transformGizmoOverlay");
    if(!gizmoSvg||!instance?.addFrameCallback)return;
    gizmoSvg.addEventListener("pointerdown",beginGizmoDrag);
    root.defaultView.addEventListener("pointermove",moveGizmoDrag,{passive:false});
    root.defaultView.addEventListener("pointerup",endGizmoDrag);
    root.defaultView.addEventListener("pointercancel",endGizmoDrag);
    gizmoFrameUnsubscribe=instance.addFrameCallback(drawTransformGizmo);
    drawTransformGizmo();
  }

  function toggleSplitMode() {
    if (root.defaultView.matchMedia("(max-width: 1023px)").matches) {
      toast("分割表示は画面幅 1024 px 以上で利用できます。");
      return;
    }
    const isSplit = root.body.dataset.mode === "split";
    find('[data-mode-button="' + (isSplit ? "code" : "split") + '"]')?.click();
  }

  function registerButton(selector, handler, capture = true) {
    root.querySelectorAll(selector).forEach(button => {
      button.dataset.webideHandled = "true";
      button.addEventListener("click", event => {
        if (capture) {
          event.preventDefault();
          event.stopImmediatePropagation();
        }
        handler(event, button);
      }, capture);
    });
  }

  function openFilePicker(id) {
    const input=find("#"+id);
    if(!input){toast("ファイル選択欄が見つかりません。");return;}
    input.click();
  }

  function addAssetRecord(kind,record) {
    assetRecords[kind].push(record);
    assetById.set(record.id,{kind,record});
    renderImportedAssets();
  }

  function addAssetButton(parent,label,handler) {
    const button=root.createElement("button");
    button.type="button";
    button.textContent=label;
    button.dataset.webideHandled="true";
    button.addEventListener("click",event=>{
      event.preventDefault();
      event.stopPropagation();
      handler();
    });
    parent.append(button);
    return button;
  }

  function renderImportedAssets() {
    for(const [kind,selector] of [
      ["desktop","#importedAssetsDesktop"],
      ["mobile","#importedAssetsMobile"]
    ]) {
      const container=find(selector);
      if(!container) continue;
      container.replaceChildren();
      const entries=[
        ...assetRecords.meshes.map(record=>({kind:"meshes",record})),
        ...assetRecords.textures.map(record=>({kind:"textures",record})),
        ...assetRecords.audio.map(record=>({kind:"audio",record}))
      ];
      if(!entries.length) {
        const empty=root.createElement("p");
        empty.className="console-placeholder";
        empty.textContent="読み込んだアセットはまだありません。";
        container.append(empty);
        continue;
      }
      entries.forEach(({kind:assetKind,record})=>{
        const row=root.createElement("div");
        row.className="asset-row";
        const name=root.createElement("span");
        name.className="asset-row-name";
        name.textContent=record.name;
        name.title=record.name;
        row.append(name);
        if(assetKind==="meshes") {
          addAssetButton(row,"選択",()=>{
            const object=record.objects.find(item=>engine?.scene.objects.includes(item));
            if(object){selectObject(object);engine.focusObject(object);find('[data-mode-button="scene"]')?.click();}
          });
          if(record.animations?.length){
            const animationSelect=root.createElement("select");
            animationSelect.className="asset-channel-select";
            animationSelect.setAttribute("aria-label","再生するアニメーション");
            for(const animation of record.animations){
              const option=root.createElement("option");
              option.value=animation.name;
              option.textContent=animation.name;
              animationSelect.append(option);
            }
            row.append(animationSelect);
            addAssetButton(row,"アニメーション再生",()=>{
              try{
                engine.playAnimation(animationSelect.value,{loop:true});
                toast("「"+animationSelect.value+"」を再生します。");
              }catch(error){toast("アニメーションを再生できません："+error.message);}
            });
            addAssetButton(row,"停止",()=>{
              engine.stopAnimation(animationSelect.value);
              toast("アニメーションを停止しました。");
            });
          }
        }else if(assetKind==="textures") {
          const channel=root.createElement("select");
          channel.className="asset-channel-select";
          channel.setAttribute("aria-label","適用するマテリアルチャンネル");
          for(const [value,label] of [
            ["baseColorMap","Base Color"],
            ["normalMap","Normal"],
            ["metallicRoughnessMap","Metallic / Roughness"],
            ["emissiveMap","Emissive"],
            ["occlusionMap","Occlusion"]
          ]) {
            const option=root.createElement("option");
            option.value=value;option.textContent=label;channel.append(option);
          }
          row.append(channel);
          addAssetButton(row,"適用",()=>{
            if(!selectedObject){toast("先にシーン階層からメッシュを選択してください。");return;}
            const role=channel.value;
            selectedObject[role]=record.id;
            updateInspector(selectedObject);
            engine.lastRenderBatches=null;
            toast("「"+record.name+"」を"+channel.options[channel.selectedIndex].textContent+"マップとして適用しました。");
          });
        }else if(assetKind==="audio") {
          const state=audioPlaybackState.get(record.id)||{playing:false,offset:0};
          addAssetButton(row,state.playing?"一時停止":"再生",()=>{
            try{
              if(state.playing){
                const offset=engine.pauseAudio(record.id);
                audioPlaybackState.set(record.id,{playing:false,offset:Number(offset)||state.offset||0});
              }else{
                engine.playAudio(record.id,{
                  offset:state.offset||0,volume:record.volume??1,
                  loop:Boolean(record.loop),object:selectedObject,spatial:true
                });
                audioPlaybackState.set(record.id,{playing:true,offset:0});
              }
              renderImportedAssets();
            }catch(error){toast("音声を再生できません："+error.message);}
          });
          addAssetButton(row,"停止",()=>{
            engine.stopAudio(record.id);
            audioPlaybackState.set(record.id,{playing:false,offset:0});
            renderImportedAssets();
          });
          addAssetButton(row,"削除",()=>{
            engine.removeAudioAsset(record.id);
            audioPlaybackState.delete(record.id);
            assetRecords.audio=assetRecords.audio.filter(item=>item.id!==record.id);
            assetById.delete(record.id);
            renderImportedAssets();
          });
        }
        container.append(row);
      });
    }
  }

  async function importMeshFiles(files) {
    if(!engine){toast("3Dエンジンの初期化が完了していません。");return;}
    const list=[...files];
    const meshFiles=list.filter(file=>/\.(obj|fbx|gltf|glb)$/i.test(file.name));
    if(!meshFiles.length){toast("OBJ、FBX、glTF 2.0、GLB 2.0のいずれかを選択してください。");return;}
    for(const file of meshFiles) {
      try {
        const objects=await engine.importMeshFile(file,list);
        const animations=[...engine.animationClips.values()].filter(clip=>clip.sourceFile===file.name);
        const record={id:"mesh-asset-"+Date.now().toString(36)+"-"+assetRecords.meshes.length,name:file.name,objects,animations};
        addAssetRecord("meshes",record);
        renderSceneTree();
        if(objects.length){selectObject(objects[0]);engine.focusObject(objects[0]);}
        toast("「"+file.name+"」から "+objects.length+" 個のシーンノードを読み込みました。");
      }catch(error){
        appendConsoleEntry("error","メッシュ読み込み失敗（"+file.name+"）: "+error.message);
        toast("メッシュを読み込めませんでした："+error.message);
      }
    }
  }

  async function importTextureFiles(files) {
    if(!engine){toast("3Dエンジンの初期化が完了していません。");return;}
    for(const file of files) {
      if(!/\.(png|jpe?g|webp|avif|bmp|gif)$/i.test(file.name)) continue;
      try{
        const id=await engine.loadTextureFile(file);
        addAssetRecord("textures",{id,name:file.name,file});
        if(selectedObject){
          selectedObject.baseColorMap=id;
          updateInspector(selectedObject);
        }
        toast("テクスチャ「"+file.name+"」を読み込みました。");
      }catch(error){
        appendConsoleEntry("error","テクスチャ読み込み失敗（"+file.name+"）: "+error.message);
        toast("テクスチャを読み込めませんでした："+error.message);
      }
    }
  }

  async function importAudioFiles(files) {
    if(!engine){toast("3Dエンジンの初期化が完了していません。");return;}
    for(const file of files) {
      try{
        const meta=await engine.importAudioFile(file);
        addAssetRecord("audio",{...meta,volume:1,loop:false});
        toast("音声「"+meta.name+"」を読み込みました。");
      }catch(error){
        appendConsoleEntry("error","音声読み込み失敗（"+file.name+"）: "+error.message);
        toast("音声を読み込めませんでした："+error.message);
      }
    }
  }

  function handleAssetTile(_event,button) {
    const label=button.textContent.trim();
    if(/メッシュ|Meshes/i.test(label)){openFilePicker("meshFileInput");return;}
    if(/マテリアル|Materials/i.test(label)){
      if(!engine){toast("3Dエンジンの初期化が完了していません。");return;}
      const object=selectedObject||sceneObjects().find(item=>item.name==="Hero Cube")||sceneObjects().find(item=>item.geometry);
      if(!object){toast("シーンに編集できるメッシュがありません。");return;}
      selectObject(object);
      if(root.defaultView.matchMedia("(max-width: 1023px)").matches)find("#mobileMore")?.click();
      else find('[data-inspector-tab="inspector"]')?.click();
      return;
    }
    if(/テクスチャ|Textures/i.test(label)){openFilePicker("textureFileInput");return;}
    if(/オーディオ|Audio/i.test(label)){openFilePicker("audioFileInput");return;}
    toast("このアセット種別はまだ利用できません。");
  }

  function runtimeTarget() {
    if(selectedObject?.geometry?.vertices) return selectedObject;
    const fallback=sceneObjects().find(object=>object.name==="Hero Cube"&&object.geometry?.vertices) ||
      sceneObjects().find(object=>object.geometry?.vertices) || null;
    return fallback;
  }

  function setRuntimeButtons(state) {
    runtimeState=state;
    const play=find("#playButton");
    const pause=find("#pauseButton");
    const mobilePause=find("#gamePauseButton");
    const controls=find("#gameControls");
    const active=state==="playing"||state==="paused";
    if(play){
      const text=state==="playing"?"停止":state==="paused"?"再開":"再生";
      play.classList.toggle("is-running",active);
      play.setAttribute("aria-label",text);
      play.title=text;
      const path=state==="playing"?"M7 5h10v14H7z":state==="paused"?"m8 5 11 7-11 7z":"m8 5 11 7-11 7z";
      play.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+path+'"/></svg><span class="run-label">'+text+'</span>';
    }
    if(pause){
      pause.disabled=!active;
      pause.setAttribute("aria-pressed",String(state==="paused"));
      pause.title=state==="paused"?"再開":"一時停止";
    }
    if(mobilePause){
      mobilePause.textContent=state==="paused"?"再開":"一時停止";
      mobilePause.disabled=!active;
    }
    if(controls) controls.classList.toggle("is-active",active);
    const badge=find("#runtimeStateBadge");
    if(badge){
      badge.dataset.state=state;
      badge.textContent=state==="playing"?"再生中":state==="paused"?"一時停止中":state==="starting"?"起動中":state==="error"?"実行エラー":"停止中";
    }
    if(state!=="playing") {
      scriptRuntime?.clearInput();
      for(const button of root.querySelectorAll("[data-game-input]")) button.classList.remove("is-pressed");
    }
  }

  function restoreRuntimeSnapshot() {
    if(!runtimeSnapshot?.length||!engine)return;
    for(const snapshot of runtimeSnapshot) {
      const {object,position,rotation,scale,localMatrix}=snapshot;
      object.position=[...position];object.rotation=[...rotation];object.scale=[...scale];
      object.rotationX=rotation[0];object.rotationY=rotation[1];object.rotationZ=rotation[2];
      object.localMatrix=localMatrix?new Float32Array(localMatrix):null;
    }
    updateWorldTransforms(engine.scene.objects);
    runtimeSnapshot=null;
    updateInspector(selectedObject);
    renderSceneTree();
  }

  function ensureScriptRuntime() {
    if(scriptRuntime)return scriptRuntime;
    scriptRuntime=new GameScriptRuntime({
      window:root.defaultView,
      WorkerClass:root.defaultView.Worker,
      onState:event=>{
        setRuntimeButtons(event.state);
        if(event.state==="playing") void engine?.audioAssets?.resume();
        if(event.state==="paused") void engine?.audioAssets?.suspend();
        if(event.state==="stopped") void engine?.audioAssets?.resume();
        if(event.state==="error"){
          restoreRuntimeSnapshot();
          if(event.error) appendConsoleEntry("error",event.error.message||String(event.error));
        }
      },
      onConsole:event=>appendConsoleEntry(event.level,event.message),
      onFrame:()=>{}
    });
    return scriptRuntime;
  }

  async function startGame() {
    if(!engine){toast("3Dエンジンの初期化が完了していません。");return;}
    const target=runtimeTarget();
    if(!target){toast("実行対象のメッシュをシーンに追加してください。");return;}
    if(!codeInput.value.trim()){toast("実行するスクリプトが空です。");return;}
    if(runtimeStartPromise)return runtimeStartPromise;
    const objects=sceneObjects();
    updateWorldTransforms(objects);
    const descriptors=objects.map((object,index)=>{
      const id=object.webIDEId||(object.webIDEId="scene-node-"+(nextSceneNodeId++));
      return {id,name:object.name||("Game Object "+(index+1)),object};
    });
    const targetDescriptor=descriptors.find(item=>item.object===target);
    if(!targetDescriptor){toast("実行対象が現在のシーンに存在しません。");return;}
    runtimeSnapshot=objects.map(object=>({
      object,
      position:[...(object.position||[0,0,0])],
      rotation:[...(object.rotation||[object.rotationX||0,object.rotationY||0,object.rotationZ||0])],
      scale:[...(object.scale||[1,1,1])],
      localMatrix:object.localMatrix?new Float32Array(object.localMatrix):null
    }));
    const activeDocument=getActive();
    const moduleDocuments=documents
      .filter(item=>item.id!==activeDocument.id&&/\.(?:tsx?|jsx?|mjs)$/i.test(item.name))
      .map(item=>({name:item.name,content:item.content}));
    setRuntimeButtons("starting");
    const runtime=ensureScriptRuntime();
    runtimeStartPromise=runtime.start(
      codeInput.value,descriptors,null,moduleDocuments,targetDescriptor.id,activeDocument.name
    )
      .then(()=>{
        toast("シーン内の "+descriptors.length+" 個のオブジェクトを実行コンテキストへ登録しました。");
      })
      .catch(error=>{
        restoreRuntimeSnapshot();
        setRuntimeButtons("error");
        appendConsoleEntry("error",error.message||String(error));
        toast("スクリプトを開始できません："+error.message);
      })
      .finally(()=>{runtimeStartPromise=null;});
    return runtimeStartPromise;
  }

  function stopGame() {
    scriptRuntime?.stop();
    restoreRuntimeSnapshot();
    setRuntimeButtons("stopped");
    toast("ゲームを停止し、実行前のトランスフォームへ戻しました。");
  }

  function toggleGamePlayback() {
    if(runtimeState==="playing"){stopGame();return;}
    if(runtimeState==="paused"){scriptRuntime?.resume();return;}
    void startGame();
  }

  function toggleGamePause() {
    if(runtimeState==="playing"){scriptRuntime?.pause();return;}
    if(runtimeState==="paused"){scriptRuntime?.resume();return;}
    toast("ゲームを再生してから一時停止してください。");
  }

  function handleGameInput(button,pressed) {
    if(!scriptRuntime||runtimeState!=="playing")return;
    const action=button.dataset.gameInput;
    if(!action)return;
    scriptRuntime.setInput(action,pressed);
    button.classList.toggle("is-pressed",pressed);
  }

  function bindRuntimeControls() {
    root.querySelectorAll("[data-game-input]").forEach(button=>{
      button.dataset.webideHandled="true";
      button.addEventListener("pointerdown",event=>{
        event.preventDefault();
        button.setPointerCapture?.(event.pointerId);
        handleGameInput(button,true);
      });
      const release=event=>{
        event.preventDefault();
        handleGameInput(button,false);
      };
      button.addEventListener("pointerup",release);
      button.addEventListener("pointercancel",release);
      button.addEventListener("lostpointercapture",release);
    });
    const meshInput=find("#meshFileInput");
    meshInput?.addEventListener("change",async()=>{
      try{await importMeshFiles(meshInput.files||[]);}
      finally{meshInput.value="";}
    });
    const textureInput=find("#textureFileInput");
    textureInput?.addEventListener("change",async()=>{
      try{await importTextureFiles(textureInput.files||[]);}
      finally{textureInput.value="";}
    });
    const audioInput=find("#audioFileInput");
    audioInput?.addEventListener("change",async()=>{
      try{await importAudioFiles(audioInput.files||[]);}
      finally{audioInput.value="";}
    });
    root.defaultView.addEventListener("keydown",event=>{
      if(runtimeState!=="playing"||event.repeat)return;
      if(event.target instanceof root.defaultView.Element&&event.target.closest("input,textarea,select,[contenteditable=true]"))return;
      const key=event.key.toLowerCase();
      const actions={w:"moveForward",arrowup:"moveForward",a:"moveLeft",arrowleft:"moveLeft",s:"moveBack",arrowdown:"moveBack",d:"moveRight",arrowright:"moveRight"," ":"jump"};
      const action=actions[key];
      if(action){event.preventDefault();scriptRuntime?.setInput(action,true);}
    });
    root.defaultView.addEventListener("keyup",event=>{
      const key=event.key.toLowerCase();
      const actions={w:"moveForward",arrowup:"moveForward",a:"moveLeft",arrowleft:"moveLeft",s:"moveBack",arrowdown:"moveBack",d:"moveRight",arrowright:"moveRight"," ":"jump"};
      const action=actions[key];
      if(action)scriptRuntime?.setInput(action,false);
    });
    root.defaultView.addEventListener("blur",()=>scriptRuntime?.clearInput());
    root.defaultView.addEventListener("webide:script-state",event=>{
      if(event.detail?.state==="stop")stopGame();
      else if(event.detail?.state==="pause")toggleGamePause();
    });
    root.defaultView.addEventListener("webide:audio-state",event=>{
      const detail=event.detail||{};
      const state=audioPlaybackState.get(detail.id)||{playing:false,offset:0};
      if(detail.type==="playing")audioPlaybackState.set(detail.id,{...state,playing:true});
      else if(detail.type==="paused")audioPlaybackState.set(detail.id,{playing:false,offset:Number(detail.offset)||0});
      else if(detail.type==="stopped"||detail.type==="ended")audioPlaybackState.set(detail.id,{playing:false,offset:0});
      if(["playing","paused","stopped","ended"].includes(detail.type))renderImportedAssets();
    });
  }

  function addFileFromButton() {
    createDocument();
  }

  registerButton('#undoButton, [aria-label="Undo"], [aria-label="元に戻す"]', undo);
  registerButton('#redoButton, [aria-label="Redo"], [aria-label="やり直す"]', redo);
  registerButton('[aria-label="Settings"], [aria-label="エディター設定"]', openSettings);
  registerButton('[aria-label="More object actions"], [aria-label="オブジェクト操作"], [aria-label="インスペクターの操作"]', openObjectActionsMenu);
  registerButton('[aria-label="Panel options"], [aria-label="パネルの操作"]', openCommandPalette);
  registerButton(".toggle[data-object-visibility]", toggleObjectVisibility);
  registerButton(".toggle[data-environment-fog]", toggleEnvironmentFog);
  registerButton(".toggle:not([data-object-visibility]):not([data-environment-fog])", (_event, button) => {
    const label = button.getAttribute("aria-label") || button.title || button.textContent.trim() || "この設定";
    toast(label + "は現在の描画エンジンに接続されていません。表示だけを切り替える動作は行いません。");
  });
  registerButton("[data-insert]", (_event, button) => {
    const insertion = String(button.dataset.insert || "").replace(/&quot;/g, '"');
    const start = codeInput.selectionStart;
    const end = codeInput.selectionEnd;
    codeInput.setRangeText(insertion, start, end, "end");
    dispatchEditorInput("insertText", insertion);
    codeInput.focus();
  });
  registerButton(".new-tab", () => createDocument());
  registerButton('[aria-label="Add file"], [aria-label="スクリプトを追加"]', addFileFromButton);
  registerButton('[aria-label="Create object"], [aria-label="Add entity"], [aria-label="オブジェクトを追加"]', openPrimitiveMenu);
  registerButton('[aria-label="Split editor"]', toggleSplitMode);
  registerButton('[aria-label="More editor options"]', openCommandPalette);
  registerButton('[aria-label="出力を消去"]', clearConsole);
  registerButton('[aria-label="出力パネルを折りたたむ"]', toggleOutputPanel);
  registerButton(".component-heading", (_event, button) => {
    const section = button.closest(".component-section");
    if (!section) return;
    const collapsed = !section.classList.contains("collapsed");
    section.classList.toggle("collapsed", collapsed);
    const body = section.querySelector(".component-body");
    if (body) body.classList.toggle("is-hidden", collapsed);
    button.setAttribute("aria-expanded", String(!collapsed));
    const chevron = button.querySelector(".component-chevron");
    if (chevron) chevron.textContent = collapsed ? "›" : "⌄";
  });
  registerButton('button[title="Focus selection"], button[title="選択物にフォーカス"]', focusSelection);
  registerButton(".tool-button[data-tool]", (_event, button) => setTool(button.dataset.tool));
  registerButton("#snapToggle", () => {
    snapEnabled = !snapEnabled;
    const button = find("#snapToggle");
    button?.classList.toggle("is-active", snapEnabled);
    button?.setAttribute("aria-pressed", String(snapEnabled));
    toast(snapEnabled ? "スナップを有効にしました（位置 0.5、回転 15°、スケール 0.1）。" : "スナップを無効にしました。");
  });
  registerButton("#spaceToggle", () => {
    transformSpace = transformSpace === "world" ? "local" : "world";
    const button = find("#spaceToggle");
    if (button?.firstChild) button.firstChild.textContent = transformSpace === "world" ? "ワールド " : "ローカル ";
    gizmoHasFrameState=false;
    updateInspector(selectedObject);
    drawTransformGizmo();
    toast(transformSpace === "local"
      ? "ローカル座標を選択しました。親オブジェクトを基準に変換します。"
      : "ワールド座標を選択しました。");
  });
  registerButton("#sceneSaveButton",openSaveSceneDialog);
  registerButton("#sceneLoadButton",openLoadSceneDialog);
  registerButton("#playButton",toggleGamePlayback);
  registerButton("#pauseButton, #gamePauseButton",toggleGamePause);
  registerButton("#stopButton",stopGame);
  registerButton('[aria-label="Import asset"], [aria-label="アセットを読み込む"]',()=>{
    openModal("アセットを読み込む",body=>{
      const commands=[
        ["3Dメッシュ（OBJ / FBX / glTF / GLB）","meshFileInput"],
        ["テクスチャ画像","textureFileInput"],
        ["音声（WAV / MP3 / Ogg など）","audioFileInput"]
      ];
      commands.forEach(([label,id])=>{
        const button=root.createElement("button");
        button.type="button";button.textContent=label;
        button.style.display="block";button.style.width="100%";button.style.margin="7px 0";
        button.addEventListener("click",()=>{closeModal();openFilePicker(id);});
        body.append(button);
      });
      const note=root.createElement("p");
      note.textContent="OBJのMTL・画像ファイル、glTFの.bin・画像ファイルを参照している場合は、関連ファイルも同時に選択してください。";
      body.append(note);
    });
  });
  registerButton(".asset-tile, .mobile-asset-grid button", handleAssetTile);
  bindRuntimeControls();
  registerButton(".color-field, .add-component", (_event, button) => {
    const label = button.textContent.trim() || button.getAttribute("aria-label") || "この操作";
    toast(label + "はまだエンジン設定に接続されていません。表示だけが切り替わる動作は行いません。");
  });

  const fileRows = new Set([
    ...root.querySelectorAll(".tree-row.file-row"),
    ...root.querySelectorAll('[data-drawer-content="files"] .tree-row')
  ].filter(button => button.querySelector(".file-type")));
  fileRows.forEach(button => {
    button.dataset.webideHandled = "true";
    button.addEventListener("click", event => {
      event.preventDefault();
      event.stopImmediatePropagation();
      const name = button.querySelector("span:last-child")?.textContent?.trim() || "無題.ts";
      let item = documents.find(doc => doc.name === name);
      if (!item) {
        item = { id: createId(), name: safeName(name), content: "", dirty: false };
        documents.push(item);
        if (documents.length > MAX_DOCUMENTS) documents.shift();
        toast("「" + item.name + "」を空のローカル草稿として開きました。");
      }
      activateDocument(item.id);
      find('[data-mode-button="code"]')?.click();
      renderTabs();
    }, true);
  });

  const folderRows = [
    ...root.querySelectorAll('.left-tab-content[data-left-content="project"] .tree-row:not(.file-row)'),
    ...root.querySelectorAll('[data-drawer-content="files"] .tree-row')
  ].filter(row => row.nextElementSibling?.classList.contains("tree-children"));
  folderRows.forEach(row => {
    const children = row.nextElementSibling;
    row.dataset.webideHandled = "true";
    row.setAttribute("aria-expanded", String(!children.hidden));
    row.addEventListener("click", event => {
      event.preventDefault();
      event.stopImmediatePropagation();
      children.hidden = !children.hidden;
      row.setAttribute("aria-expanded", String(!children.hidden));
    }, true);
  });

  root.querySelectorAll(".scene-tree .tree-row, [data-drawer-content='hierarchy'] .tree-row").forEach(row => {
    row.dataset.webideHandled = "true";
  });

  root.querySelectorAll(".component-heading, [data-mode-button], [data-left-tab], [data-inspector-tab], [data-dock-tab], [data-drawer-tab], [data-open-drawer], [data-open-sheet], .close-overlay, .sheet-handle-button, [data-insert], #environmentButton, #importHdrButton, #openHierarchy, #mobileMore").forEach(button => {
    button.dataset.webideHandled = "true";
  });


  root.addEventListener("click", event => {
    const button = event.target.closest("button");
    if (!button || button.disabled || button.dataset.webideHandled === "true" || button.closest("#workspaceModal")) return;
    const label = button.getAttribute("aria-label") || button.title || button.textContent.trim() || "この操作";
    toast(label + "はまだ利用できません。機能が接続されるまで状態は変更しません。");
  });

  codeInput.addEventListener("input", event => {
    const active = getActive();
    history.record(codeInput.value, codeInput.selectionStart, codeInput.selectionEnd,
      event.inputType || "insertText");
    active.content = codeInput.value;
    active.dirty = true;
    updateDirtyUI();
    queueSave();
    updateCursor();
  });
  ["click", "keyup", "select"].forEach(type => codeInput.addEventListener(type, updateCursor));
  codeInput.addEventListener("scroll", () => {
    const highlight = find("#codeHighlight");
    const lineNumbers = find("#lineNumbers");
    if (highlight) highlight.scrollTop = codeInput.scrollTop;
    if (lineNumbers) lineNumbers.style.transform = "translateY(" + (-codeInput.scrollTop) + "px)";
  });
  codeInput.addEventListener("keydown", event => {
    if (event.key === "Tab") {
      event.preventDefault();
      if (event.shiftKey) indentSelection(true);
      else {
        const start = codeInput.selectionStart;
        const end = codeInput.selectionEnd;
        codeInput.setRangeText(" ".repeat(indentWidth), start, end, "end");
        dispatchEditorInput("insertText", " ".repeat(indentWidth));
      }
    } else if (event.key === "Enter") {
      event.preventDefault();
      const before = codeInput.value.slice(0, codeInput.selectionStart);
      const currentLine = before.slice(before.lastIndexOf("\n") + 1);
      let indent = (currentLine.match(/^[ \t]*/) || [""])[0];
      if (/[{[(]\s*$/.test(currentLine)) indent += " ".repeat(indentWidth);
      if (/^\s*[})\]]/.test(codeInput.value.slice(codeInput.selectionEnd)) && indent.length >= indentWidth) {
        indent = indent.slice(0, -indentWidth);
      }
      const start = codeInput.selectionStart;
      const end = codeInput.selectionEnd;
      codeInput.setRangeText("\n" + indent, start, end, "end");
      dispatchEditorInput("insertLineBreak", null);
    } else {
      const pairs = { "(": ")", "[": "]", "{": "}", "\"": "\"", "'": "'" };
      if (pairs[event.key] && codeInput.selectionStart === codeInput.selectionEnd) {
        const start = codeInput.selectionStart;
        const closer = pairs[event.key];
        codeInput.setRangeText(event.key + closer, start, start, "select");
        codeInput.setSelectionRange(start + 1, start + 1);
        dispatchEditorInput("insertText", event.key + closer);
        event.preventDefault();
      } else if ([")", "]", "}"].includes(event.key) &&
        codeInput.value[codeInput.selectionStart] === event.key) {
        codeInput.setSelectionRange(codeInput.selectionStart + 1, codeInput.selectionStart + 1);
        event.preventDefault();
      }
    }
  });

  root.addEventListener("keydown", event => {
    if (event.key === "Escape") {
      closeModal();
      return;
    }
    if (event.target instanceof root.defaultView.Element && event.target.closest("#workspaceModal")) return;
    const modifier = event.ctrlKey || event.metaKey;
    if (modifier && event.key.toLowerCase() === "s") {
      event.preventDefault();
      persist(true);
      return;
    }
    if (modifier && event.shiftKey && event.key.toLowerCase() === "p") {
      event.preventDefault();
      openCommandPalette();
      return;
    }
    if (modifier && event.key.toLowerCase() === "f") {
      event.preventDefault();
      openFindBar();
      return;
    }
    if (modifier && event.key.toLowerCase() === "z") {
      event.preventDefault();
      if (event.shiftKey) redo(); else undo();
      return;
    }
    if (modifier && event.key.toLowerCase() === "y") {
      event.preventDefault();
      redo();
      return;
    }
    if (modifier && event.key.toLowerCase() === "d") {
      if (root.activeElement === codeInput) {
        event.preventDefault();
        duplicateCurrentLine();
      } else if (selectedObject) {
        event.preventDefault();
        addPrimitive(selectedObject);
      }
      return;
    }
    if (event.target instanceof root.defaultView.Element && event.target.closest("input, textarea, select, [contenteditable='true'], #workspaceModal")) return;
    if (root.activeElement === codeInput || modifier || event.altKey) return;
    const tools = { q: "select", w: "move", e: "rotate", r: "scale" };
    const tool = tools[event.key.toLowerCase()];
    if (tool) { event.preventDefault(); setTool(tool); return; }
    if (event.key.toLowerCase() === "f") {
      event.preventDefault();
      focusSelection();
      return;
    }
    if (event.key === "Delete" || event.key === "Backspace") {
      if (selectedObject) { event.preventDefault(); deleteSelection(); }
    }
  });

  function applyPreferences() {
    [codeInput, find("#codeHighlight"), find("#lineNumbers")].filter(Boolean).forEach(node => {
      node.style.fontSize = fontSize + "px";
      node.style.tabSize = String(indentWidth);
    });
    if (autoSave) persist(false);
  }

  function bindEngine(instance) {
    engine = instance;
    bindTransformGizmo(instance);
    setRuntimeButtons("stopped");
    renderSceneTree();
    renderImportedAssets();
    const all = sceneObjects();
    const preferred = all.find(object => object.name === "Hero Cube") || all.find(object => object.geometry) || null;
    selectObject(preferred);
    updateInspector(preferred);
  }

  root.defaultView.addEventListener("webide:engine-created", event => {
    bindEngine(event.detail?.engine);
  });
  root.defaultView.addEventListener("beforeunload", () => {
    scriptRuntime?.dispose();
    gizmoFrameUnsubscribe?.();
    if (!autoSave) return;
    getActive().content = codeInput.value;
    persist(false);
  });
  root.defaultView.addEventListener("webide:environment-changed", event => {
    syncEnvironmentControls(event.detail || {});
  });
  root.defaultView.addEventListener("webide:environment-intensity-changed", event => {
    const input = find('[data-environment-kind="intensity"]');
    if (input && Number.isFinite(event.detail?.intensity)) {
      input.value = Number(event.detail.intensity).toFixed(2);
    }
  });
  find("[data-environment-preset]")?.addEventListener("change", applyEnvironmentPreset);
  find('[data-environment-kind="exposure"]')?.addEventListener("input", applyEnvironmentExposure);
  find('[data-environment-kind="intensity"]')?.addEventListener("change", applyEnvironmentIntensity);
  const consoleFilter = find('[aria-label="コンソールを検索"]');
  consoleFilter?.addEventListener("input", () => applyConsoleFilter(consoleFilter.value));
  root.defaultView.addEventListener("error", event => {
    appendConsoleEntry("error", event.message || "JavaScript エラー");
  });
  root.defaultView.addEventListener("unhandledrejection", event => {
    appendConsoleEntry("error", event.reason?.message || String(event.reason || "未処理の非同期エラー"));
  });
  root.defaultView.addEventListener("webide:console", event => {
    appendConsoleEntry(event.detail?.level || "log", event.detail?.message || "");
  });

  if (root.defaultView.webIDEEngine) bindEngine(root.defaultView.webIDEEngine);

  // Save-state and editor controls that were previously presentational only.
  const editorTools = find(".editor-tools");
  if (editorTools && !find("#editorCursorStatusText")) {
    const separator = root.createElement("span");
    separator.className = "editor-separator";
    const cursor = root.createElement("span");
    cursor.id = "editorCursorStatusText";
    cursor.className = "editor-cursor-status";
    editorTools.append(separator, cursor);
  }
  const oldDot = find(".document-tab .unsaved-dot");
  if (oldDot) oldDot.classList.add("editor-status-unsaved");
  if (newTabButton) {
    newTabButton.dataset.webideHandled = "true";
  }
  if (find("#playButton")) find("#playButton").dataset.webideHandled = "true";

  codeInput.value = getActive().content;
  codeInput.style.fontSize = fontSize + "px";
  codeInput.style.tabSize = String(indentWidth);
  renderTabs();
  updateDocumentTitle();
  syncHighlight();
  applyPreferences();
  updateInspector(null);
  return {
    get documents() { return documents.map(({ id, name, content }) => ({ id, name, content })); },
    get activeDocument() { return getActive(); },
    save: () => persist(true),
    createDocument,
    focusSelection,
    addPrimitive
  };
}

if (typeof document !== "undefined") initializeEditorWorkspace(document);
