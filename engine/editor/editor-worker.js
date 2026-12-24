import { analyzeSource } from "./editor-analysis.js";

self.addEventListener("message", event => {
  const message = event.data;
  if (!message || message.type !== "analyze") return;

  const { documentId, version, source } = message;
  try {
    const result = analyzeSource(source);
    self.postMessage({
      type: "analysis-result",
      documentId,
      version,
      ...result
    });
  } catch (error) {
    self.postMessage({
      type: "analysis-error",
      documentId,
      version,
      message: error instanceof Error ? error.message : String(error)
    });
  }
});
