import { analyzeSource } from "./editor-analysis.js";

export class EditorAnalysisService {
  constructor({ onResult = () => {}, onError = () => {} } = {}) {
    this.onResult = onResult;
    this.onError = onError;
    this.versions = new Map();
    this.pendingSources = new Map();
    this.disposed = false;
    this.worker = null;

    if (typeof Worker === "function") {
      try {
        this.worker = new Worker(
          new URL("./editor-worker.js", import.meta.url),
          { type: "module", name: "web-ide-editor-analysis" }
        );
        this.worker.addEventListener("message", event => this.handleMessage(event.data));
        this.worker.addEventListener("error", event => this.handleWorkerError(event));
        this.worker.addEventListener("messageerror", event => this.handleWorkerError(event));
      } catch (error) {
        this.onError(error);
        this.worker = null;
      }
    }
  }

  analyze(documentId, source) {
    if (this.disposed) throw new Error("EditorAnalysisService has been disposed.");
    if (typeof documentId !== "string" || !documentId.trim()) {
      throw new TypeError("documentId must be a non-empty string.");
    }

    const version = (this.versions.get(documentId) || 0) + 1;
    this.versions.set(documentId, version);
    const normalizedSource = String(source ?? "");
    this.pendingSources.set(documentId, { version, source: normalizedSource });

    if (this.worker) {
      try {
        this.worker.postMessage({
          type: "analyze",
          documentId,
          version,
          source: normalizedSource
        });
      } catch (error) {
        this.onError(error);
        this.runFallback(documentId, version, normalizedSource);
      }
    } else {
      this.runFallback(documentId, version, normalizedSource);
    }
    return version;
  }

  runFallback(documentId, version, source) {
    Promise.resolve().then(() => {
      if (this.disposed || this.versions.get(documentId) !== version) return;
      const result = analyzeSource(source);
      this.handleMessage({
        type: "analysis-result",
        documentId,
        version,
        ...result,
        fallback: true
      });
    }).catch(error => this.onError(error));
  }

  handleMessage(message) {
    if (this.disposed || !message || !["analysis-result", "analysis-error"].includes(message.type)) return;
    if (this.versions.get(message.documentId) !== message.version) return;

    this.pendingSources.delete(message.documentId);
    if (message.type === "analysis-error") {
      this.onError(new Error(message.message || "Editor analysis failed."));
      return;
    }
    this.onResult(message);
  }

  handleWorkerError(event) {
    if (this.disposed) return;
    this.onError(event.error || new Error(event.message || "Editor worker failed."));
    this.worker?.terminate();
    this.worker = null;
    for (const [documentId, pending] of this.pendingSources) {
      this.runFallback(documentId, pending.version, pending.source);
    }
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.worker?.terminate();
    this.worker = null;
    this.pendingSources.clear();
    this.versions.clear();
  }
}
