import { EditorDocument } from "./editor-document.js";
import { EditorAnalysisService } from "./editor-service.js";
import { tokenizeSource } from "./editor-analysis.js";
import { EditorLanguageService } from "./editor-language-service.js";
import { ProjectStorage } from "./project-storage.js";

const DOCUMENT_ID = "scripts/PlayerController.ts";
const STORAGE_PATH = "Scripts/PlayerController.ts";
const SAVE_DELAY_MS = 650;
const ANALYSIS_DELAY_MS = 220;
const HIGHLIGHT_LIMIT = 300_000;

const input = document.getElementById("codeInput");
const highlight = document.getElementById("codeHighlight");
const lineNumbers = document.getElementById("lineNumbers");

if (input && highlight && lineNumbers) {
  const style = document.createElement("style");
  style.textContent = [
    ".code-highlight .kw{color:#b5c2ce}",
    ".code-highlight .type{color:#c7b795}",
    ".code-highlight .decorator{color:#b49b79}",
    ".code-highlight .string,.code-highlight .regex{color:#99b49f}",
    ".code-highlight .number{color:#c5a985}",
    ".code-highlight .comment{color:#707a76;font-style:italic}",
    ".code-highlight .error{color:#e1a2a2;text-decoration:underline wavy #c17d7d}",
    ".webide-problems{max-height:100%;overflow:auto;padding:8px 12px;font:10px/1.6 var(--mono,monospace)}",
    ".webide-problem{width:100%;display:flex;align-items:flex-start;gap:9px;padding:5px 7px;border-radius:3px;background:transparent;color:inherit;text-align:left}",
    ".webide-problem:hover{background:rgba(255,255,255,.06)}",
    ".webide-problem-severity{width:7px;height:7px;margin-top:5px;border-radius:50%;flex:0 0 auto;background:#b89c6d}",
    ".webide-problem-severity.error{background:#c17d7d}",
    ".webide-problem-severity.info{background:#8da9b7}",
    ".webide-problem-location{margin-left:auto;color:#858b93;white-space:nowrap}",
    ".webide-empty{padding:12px;color:#858b93}",
    ".webide-save-state{color:#858b93}",
    ".webide-completion-count{margin-left:5px;padding:1px 5px;border-radius:8px;background:rgba(255,255,255,.08);font-size:9px}",
    ".webide-completions{position:absolute;z-index:15;top:44px;right:14px;width:min(320px,calc(100% - 62px));max-height:220px;overflow:auto;padding:4px;border:1px solid #454a50;border-radius:5px;background:#202328;box-shadow:0 8px 28px rgba(0,0,0,.42)}",
    ".webide-completions[hidden]{display:none}",
    ".webide-completion{width:100%;display:flex;align-items:center;gap:8px;padding:6px 8px;border-radius:3px;background:transparent;color:#dce1e5;text-align:left;font:10px/1.4 var(--mono,monospace)}",
    ".webide-completion[aria-selected=true],.webide-completion:hover{background:#343a41}",
    ".webide-completion-detail{margin-left:auto;color:#858d96;font:9px var(--ui,sans-serif)}"
  ].join("");
  document.head.append(style);

  const statusBar = document.querySelector(".statusbar");
  const statusLabel = statusBar?.querySelector("span:first-child") || null;
  const cursorLabel = statusBar?.querySelector("span:nth-child(2)") || null;
  cursorLabel?.setAttribute("data-cursor-location", "");
  const projectStatus = document.querySelector(".project-status");
  const tabs = document.querySelector(".dock-tabs");
  const dock = document.querySelector(".bottom-dock");
  let problemsButton = null;
  let problemsPanel = null;

  if (tabs && dock) {
    problemsButton = document.createElement("button");
    problemsButton.type = "button";
    problemsButton.className = "dock-tab";
    problemsButton.dataset.dockTab = "problems";
    problemsButton.append(document.createTextNode("PROBLEMS"));
    const count = document.createElement("span");
    count.className = "webide-completion-count";
    count.textContent = "0";
    problemsButton.append(count);
    tabs.append(problemsButton);

    problemsPanel = document.createElement("div");
    problemsPanel.className = "dock-content is-hidden";
    problemsPanel.dataset.dockContent = "problems";
    const list = document.createElement("div");
    list.className = "webide-problems";
    list.dataset.problemsList = "";
    problemsPanel.append(list);
    dock.append(problemsPanel);

    problemsButton.addEventListener("click", () => {
      document.querySelectorAll("[data-dock-tab]").forEach(button =>
        button.classList.toggle("is-active", button === problemsButton)
      );
      document.querySelectorAll("[data-dock-content]").forEach(panel =>
        panel.classList.toggle("is-hidden", panel !== problemsPanel)
      );
    });
  }

  const saveState = document.createElement("span");
  saveState.className = "webide-save-state";
  saveState.textContent = "Storage initializing…";
  document.querySelector(".editor-tools")?.append(saveState);

  const model = new EditorDocument(input.value, { maxHistory: 100, maxBytes: 10 * 1024 * 1024 });
  const language = new EditorLanguageService();
  const codeEditor = document.getElementById("codeEditor");
  const completionPopup = document.createElement("div");
  completionPopup.className = "webide-completions";
  completionPopup.hidden = true;
  completionPopup.setAttribute("role", "listbox");
  completionPopup.setAttribute("aria-label", "Code completions");
  codeEditor?.append(completionPopup);
  let completionItems = [];
  let activeCompletionIndex = 0;
  let completionRange = { start: 0, end: 0 };
  const storage = new ProjectStorage({ maxFileBytes: 10 * 1024 * 1024 });
  let storageReady = false;
  let saveTimer = 0;
  let analysisTimer = 0;
  let highlightFrame = 0;
  let savePromise = null;
  let diagnostics = [];
  let analysisService = null;

  const escapeHtml = value => String(value).replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);

  function renderHighlight() {
    const source = model.value;
    const lineCount = Math.max(1, source.split("\n").length);
    lineNumbers.textContent = Array.from({ length: lineCount }, (_, index) => index + 1).join("\n");
    lineNumbers.style.height = Math.max(input.scrollHeight, 100) + "px";

    if (source.length > HIGHLIGHT_LIMIT) {
      highlight.textContent = source;
      return;
    }

    const tokens = tokenizeSource(source);
    let output = "";
    let cursor = 0;
    for (const token of tokens) {
      output += escapeHtml(source.slice(cursor, token.start));
      const cssType = token.type === "keyword" ? "kw"
        : token.type === "type" ? "type"
        : token.type === "comment" ? "comment"
        : token.type === "string" ? "string"
        : token.type === "number" ? "number"
        : token.type === "decorator" ? "decorator"
        : token.type === "regex" ? "regex"
        : token.type === "error" ? "error"
        : null;
      const text = escapeHtml(token.value);
      output += cssType ? '<span class="' + cssType + '">' + text + "</span>" : text;
      cursor = token.end;
    }
    output += escapeHtml(source.slice(cursor));
    highlight.innerHTML = output + (source.endsWith("\n") ? " " : "");
  }

  function scheduleHighlight() {
    if (highlightFrame) cancelAnimationFrame(highlightFrame);
    highlightFrame = requestAnimationFrame(() => {
      highlightFrame = 0;
      renderHighlight();
    });
  }

  function updateStatus() {
    if (statusLabel) {
      const dot = document.createElement("i");
      dot.className = "status-dot";
      statusLabel.replaceChildren(dot, document.createTextNode(
        diagnostics.filter(item => item.severity === "error").length
          ? diagnostics.filter(item => item.severity === "error").length + " errors"
          : diagnostics.filter(item => item.severity === "warning").length
            ? diagnostics.filter(item => item.severity === "warning").length + " warnings"
            : "No errors"
      ));
    }
    if (projectStatus) {
      projectStatus.title = model.dirty ? "Unsaved changes" : "All changes saved";
      projectStatus.style.background = model.dirty ? "#b9a277" : "#729985";
    }
    saveState.textContent = model.dirty ? "Unsaved" : "Saved";
  }

  function renderDiagnostics() {
    if (!problemsPanel) return;
    const list = problemsPanel.querySelector("[data-problems-list]");
    if (!list) return;
    list.replaceChildren();

    const errors = diagnostics.filter(item => item.severity === "error").length;
    const warnings = diagnostics.filter(item => item.severity === "warning").length;
    const info = diagnostics.length - errors - warnings;
    const countNode = problemsButton?.querySelector(".webide-completion-count");
    if (countNode) countNode.textContent = String(diagnostics.length);

    if (diagnostics.length === 0) {
      const empty = document.createElement("div");
      empty.className = "webide-empty";
      empty.textContent = "No editor diagnostics.";
      list.append(empty);
    } else {
      for (const item of diagnostics) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "webide-problem";
        const dot = document.createElement("i");
        dot.className = "webide-problem-severity " + item.severity;
        const message = document.createElement("span");
        message.textContent = item.message;
        const location = document.createElement("span");
        location.className = "webide-problem-location";
        location.textContent = item.line + ":" + item.column;
        button.append(dot, message, location);
        button.addEventListener("click", () => {
          const lines = model.value.split("\n");
          const offset = lines.slice(0, Math.max(0, item.line - 1)).reduce((sum, line) => sum + line.length + 1, 0)
            + Math.max(0, item.column - 1);
          input.focus();
          input.setSelectionRange(Math.min(offset, input.value.length), Math.min(offset, input.value.length));
          const lineHeight = Number.parseFloat(getComputedStyle(input).lineHeight) || 21;
          const codeEditor = document.getElementById("codeEditor");
          if (codeEditor) codeEditor.scrollTop = Math.max(0, (item.line - 1) * lineHeight - lineHeight * 3);
        });
        list.append(button);
      }
    }

    const summary = document.createElement("div");
    summary.className = "webide-empty";
    summary.textContent = errors + " errors · " + warnings + " warnings · " + info + " information";
    list.prepend(summary);
    updateStatus();
  }

  function runAnalysis() {
    if (!analysisService) return;
    analysisService.analyze(DOCUMENT_ID, model.value);
  }

  function scheduleAnalysis() {
    clearTimeout(analysisTimer);
    analysisTimer = setTimeout(runAnalysis, ANALYSIS_DELAY_MS);
  }

  function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { void saveNow(); }, SAVE_DELAY_MS);
  }

  async function saveNow() {
    if (!storageReady) return false;
    if (savePromise) {
      const pendingResult = await savePromise;
      if (pendingResult === false) return false;
      if (model.dirty) return saveNow();
      return true;
    }

    const snapshot = model.value;
    const version = model.version;
    saveState.textContent = "Saving…";
    savePromise = storage.writeText(STORAGE_PATH, snapshot)
      .then(() => {
        if (model.version === version) model.markSaved();
      })
      .catch(error => {
        saveState.textContent = "Save failed";
        saveState.title = error instanceof Error ? error.message : String(error);
        console.error("[Web IDE Storage]", error);
        return false;
      })
      .finally(() => {
        savePromise = null;
      });

    const saveResult = await savePromise;
    if (saveResult === false) return false;
    if (model.dirty) return saveNow();
    updateStatus();
    return true;
  }

  function applyModelValue() {
    input.value = model.value;
    scheduleHighlight();
    scheduleAnalysis();
    scheduleSave();
    updateStatus();
  }

  model.subscribe(event => {
    if (event.reason === "saved") {
      updateStatus();
      return;
    }
    scheduleHighlight();
    scheduleAnalysis();
    if (event.reason !== "restore") scheduleSave();
    updateStatus();
  });

  function closeCompletions() {
    completionPopup.hidden = true;
    completionPopup.replaceChildren();
    completionItems = [];
    activeCompletionIndex = 0;
  }

  function applyCompletion(index = activeCompletionIndex) {
    const item = completionItems[index];
    if (!item) return;
    input.setRangeText(item.label, completionRange.start, completionRange.end, "end");
    closeCompletions();
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.focus();
  }

  function showCompletions() {
    const result = language.getCompletions(model.value, input.selectionStart);
    completionRange = { start: result.start, end: result.end };
    completionItems = result.items.slice(0, 14);
    activeCompletionIndex = 0;
    completionPopup.replaceChildren();

    if (completionItems.length === 0) {
      closeCompletions();
      return;
    }

    completionItems.forEach((item, index) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "webide-completion";
      button.setAttribute("role", "option");
      button.setAttribute("aria-selected", String(index === activeCompletionIndex));
      const label = document.createElement("span");
      label.textContent = item.label;
      const detail = document.createElement("span");
      detail.className = "webide-completion-detail";
      detail.textContent = item.kind;
      button.append(label, detail);
      button.addEventListener("mousedown", event => event.preventDefault());
      button.addEventListener("click", () => applyCompletion(index));
      completionPopup.append(button);
    });
    completionPopup.hidden = false;
  }

  function selectCompletion(nextIndex) {
    if (completionPopup.hidden || completionItems.length === 0) return false;
    activeCompletionIndex = (nextIndex + completionItems.length) % completionItems.length;
    completionPopup.querySelectorAll(".webide-completion").forEach((button, index) => {
      button.setAttribute("aria-selected", String(index === activeCompletionIndex));
    });
    return true;
  }

  function updateHoverHelp() {
    const hover = language.getHover(model.value, input.selectionStart);
    input.title = hover ? hover.contents : "Ctrl+Space: completions · F2: rename symbol · Shift+Alt+F: format";
  }

  input.addEventListener("input", () => {
    closeCompletions();
    try {
      model.setValue(input.value);
    } catch (error) {
      input.value = model.value;
      saveState.textContent = "Document too large";
      saveState.title = error instanceof Error ? error.message : String(error);
    }
    updateCursorStatus();
    updateHoverHelp();
  });

  input.addEventListener("keydown", event => {
    if ((event.ctrlKey || event.metaKey) && event.code === "Space") {
      event.preventDefault();
      showCompletions();
      return;
    }
    if (!completionPopup.hidden) {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        selectCompletion(activeCompletionIndex + 1);
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        selectCompletion(activeCompletionIndex - 1);
        return;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        applyCompletion();
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        closeCompletions();
        return;
      }
    }
    if (event.key === "F2") {
      const currentToken = tokenizeSource(model.value).find(token =>
        token.start <= input.selectionStart && input.selectionStart <= token.end &&
        ["identifier", "type"].includes(token.type)
      );
      if (!currentToken) return;
      event.preventDefault();
      const replacement = window.prompt("Rename symbol", currentToken.value);
      if (replacement === null || replacement === currentToken.value) return;
      try {
        const result = language.renameSymbol(model.value, currentToken.start, replacement);
        model.setValue(result.source);
        input.value = model.value;
        updateCursorStatus();
      } catch (error) {
        saveState.textContent = "Rename rejected";
        saveState.title = error instanceof Error ? error.message : String(error);
      }
      return;
    }
    if (event.shiftKey && event.altKey && event.key.toLowerCase() === "f") {
      event.preventDefault();
      model.setValue(language.formatDocument(model.value));
      input.value = model.value;
      updateCursorStatus();
    }
  });

  input.addEventListener("click", event => {
    updateHoverHelp();
    if (!event.ctrlKey && !event.metaKey) return;
    const definition = language.getDefinition(model.value, input.selectionStart);
    if (!definition) return;
    input.focus();
    input.setSelectionRange(definition.start, definition.end);
    updateCursorStatus();
  });

  function updateCursorStatus() {
    if (!statusBar) return;
    const before = input.value.slice(0, input.selectionStart);
    const line = before.split("\n").length;
    const column = before.length - before.lastIndexOf("\n");
    const location = statusBar.querySelector("[data-cursor-location]");
    if (location) location.textContent = "Ln " + line + ", Col " + column;
  }

  function applyHistoryAction(action) {
    if (!model[action]()) return;
    applyModelValue();
    updateCursorStatus();
  }

  const undoButton = document.querySelector('button[aria-label="Undo"]');
  const redoButton = document.querySelector('button[aria-label="Redo"]');
  undoButton?.addEventListener("click", () => applyHistoryAction("undo"));
  redoButton?.addEventListener("click", () => applyHistoryAction("redo"));
  input.addEventListener("click", updateCursorStatus);
  input.addEventListener("keyup", () => {
    updateCursorStatus();
    updateHoverHelp();
  });
  input.addEventListener("select", updateCursorStatus);
  input.addEventListener("blur", () => {
    window.setTimeout(closeCompletions, 0);
  });

  document.addEventListener("keydown", event => {
    const command = event.ctrlKey || event.metaKey;
    if (!command) return;
    const key = event.key.toLowerCase();
    if (key === "s") {
      event.preventDefault();
      void saveNow();
    } else if (key === "z" && event.shiftKey) {
      event.preventDefault();
      applyHistoryAction("redo");
    } else if (key === "z") {
      event.preventDefault();
      applyHistoryAction("undo");
    } else if (key === "y") {
      event.preventDefault();
      applyHistoryAction("redo");
    }
  });

  async function boot() {
    try {
      const backend = await storage.initialize();
      storageReady = true;
      saveState.textContent = backend.toUpperCase();
      const restored = await storage.readText(STORAGE_PATH);
      if (restored !== null) model.replaceFromStorage(restored);
      else await storage.writeText(STORAGE_PATH, model.value);
      model.markSaved();
    } catch (error) {
      storageReady = false;
      saveState.textContent = "Storage unavailable";
      saveState.title = error instanceof Error ? error.message : String(error);
      console.warn("[Web IDE Storage] Persistent storage is unavailable.", error);
    }

    input.value = model.value;
    analysisService = new EditorAnalysisService({
      onResult: result => {
        diagnostics = result.diagnostics || [];
        renderDiagnostics();
        window.dispatchEvent(new CustomEvent("webide:editor-diagnostics", {
          detail: { documentId: DOCUMENT_ID, version: result.version, diagnostics }
        }));
      },
      onError: error => {
        saveState.title = "Analysis worker fallback/error: " + (error?.message || String(error));
        console.warn("[Web IDE Analysis]", error);
      }
    });

    renderHighlight();
    runAnalysis();
    updateCursorStatus();
    updateStatus();
  }

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") void saveNow();
  });
  window.addEventListener("pagehide", () => { void saveNow(); }, { once: true });
  window.addEventListener("beforeunload", () => {
    analysisService?.dispose();
  }, { once: true });

  void boot();
}
