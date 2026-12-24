import { tokenizeSource } from "./editor-analysis.js";

const KEYWORD_COMPLETIONS = (
  "abstract as async await break case catch class const constructor continue debugger default delete do else enum export extends false finally for from function get if implements import in instanceof interface let new null of package private protected public readonly return set static super switch this throw true try typeof undefined var void while with yield"
).split(/\s+/);

const BUILTIN_COMPLETIONS = [
  { label: "Component", kind: "class", detail: "Base class for engine components." },
  { label: "Entity", kind: "class", detail: "Entity in the active scene." },
  { label: "Vector2", kind: "class", detail: "Two-dimensional vector." },
  { label: "Vector3", kind: "class", detail: "Three-dimensional vector." },
  { label: "Quaternion", kind: "class", detail: "Rotation represented by a quaternion." },
  { label: "Rigidbody", kind: "class", detail: "Physics rigid-body component." },
  { label: "Collider", kind: "class", detail: "Collision component." },
  { label: "Input", kind: "namespace", detail: "Input state and action queries." },
  { label: "Time", kind: "namespace", detail: "Frame and elapsed-time information." },
  { label: "onUpdate", kind: "method", detail: "Called when an entity update is processed." },
  { label: "onStart", kind: "method", detail: "Called when a component starts." },
  { label: "getVector", kind: "method", detail: "Reads a two-dimensional input vector." }
];

const DOCUMENTATION = new Map(BUILTIN_COMPLETIONS.map(item => [item.label, item.detail]));

function isValidIdentifier(value) {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(value);
}

export class EditorLanguageService {
  getCompletions(source, offset) {
    const text = String(source ?? "");
    const cursor = Math.max(0, Math.min(text.length, Number(offset) || 0));
    const prefixMatch = text.slice(0, cursor).match(/[A-Za-z_$][A-Za-z0-9_$]*$/);
    const prefix = prefixMatch?.[0] || "";
    const start = cursor - prefix.length;
    const keywordItems = KEYWORD_COMPLETIONS.map(label => ({
      label, kind: "keyword", detail: "Language keyword."
    }));
    const candidates = [...BUILTIN_COMPLETIONS, ...keywordItems];
    const seen = new Set();
    const items = candidates.filter(item => {
      if (!item.label.startsWith(prefix) || seen.has(item.label)) return false;
      seen.add(item.label);
      return true;
    }).sort((a, b) => a.label.localeCompare(b.label));
    return { prefix, start, end: cursor, items };
  }

  getHover(source, offset) {
    const text = String(source ?? "");
    const cursor = Math.max(0, Math.min(text.length, Number(offset) || 0));
    const token = tokenizeSource(text).find(item =>
      item.start <= cursor && cursor <= item.end &&
      ["identifier", "type", "keyword"].includes(item.type)
    );
    if (!token) return null;
    const documentation = DOCUMENTATION.get(token.value);
    return documentation ? {
      range: { start: token.start, end: token.end },
      contents: documentation
    } : null;
  }

  getDefinition(source, offset) {
    const tokens = tokenizeSource(String(source ?? ""));
    const cursor = Math.max(0, Number(offset) || 0);
    const symbol = tokens.find(token =>
      token.start <= cursor && cursor <= token.end &&
      ["identifier", "type"].includes(token.type)
    );
    if (!symbol) return null;

    const declarationKeywords = new Set(["class", "function", "const", "let", "var", "interface", "type", "enum"]);
    for (let index = 1; index < tokens.length; index++) {
      const previous = tokens[index - 1];
      const current = tokens[index];
      if (current.value === symbol.value &&
          current.start !== symbol.start &&
          previous.type === "keyword" &&
          declarationKeywords.has(previous.value)) {
        return { start: current.start, end: current.end, name: current.value };
      }
    }
    return null;
  }

  getReferences(source, offsetOrName) {
    const text = String(source ?? "");
    const tokens = tokenizeSource(text);
    let name = typeof offsetOrName === "string" ? offsetOrName : null;

    if (name === null) {
      const offset = Math.max(0, Number(offsetOrName) || 0);
      const target = tokens.find(token =>
        token.start <= offset && offset <= token.end &&
        ["identifier", "type"].includes(token.type)
      );
      name = target?.value || null;
    }
    if (!name) return [];
    return tokens
      .filter(token => token.value === name && ["identifier", "type"].includes(token.type))
      .map(token => ({ start: token.start, end: token.end, name }));
  }

  renameSymbol(source, offset, newName) {
    const text = String(source ?? "");
    if (!isValidIdentifier(newName)) {
      throw new TypeError("The replacement name is not a valid identifier.");
    }
    if (KEYWORD_COMPLETIONS.includes(newName)) {
      throw new TypeError("A language keyword cannot be used as the replacement name.");
    }
    const references = this.getReferences(text, offset);
    if (references.length === 0) return { source: text, references: [] };

    let result = text;
    for (const reference of [...references].reverse()) {
      result = result.slice(0, reference.start) + newName + result.slice(reference.end);
    }
    return { source: result, references };
  }

  formatDocument(source) {
    const text = String(source ?? "");
    const lines = text.split(/\r\n|\n|\r/).map(line => line.replace(/[ \t]+$/g, ""));
    return lines.join("\n").replace(/\n*$/, "") + (text.length > 0 ? "\n" : "");
  }
}

/** Convert editor diagnostics to the zero-based range shape used by LSP. */
export function toLspDiagnostics(diagnostics) {
  return diagnostics.map(item => ({
    range: {
      start: { line: Math.max(0, item.line - 1), character: Math.max(0, item.column - 1) },
      end: { line: Math.max(0, item.endLine - 1), character: Math.max(0, item.endColumn - 1) }
    },
    severity: item.severity === "error" ? 1 : item.severity === "warning" ? 2 : 3,
    code: item.code,
    source: "web-ide",
    message: item.message
  }));
}
