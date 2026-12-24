import test from "node:test";
import assert from "node:assert/strict";
import { analyzeSource, tokenizeSource } from "../engine/editor/editor-analysis.js";
import { EditorDocument } from "../engine/editor/editor-document.js";
import { EditorLanguageService, toLspDiagnostics } from "../engine/editor/editor-language-service.js";
import { normalizeProjectPath } from "../engine/editor/project-storage.js";
import { RuntimeController } from "../engine/runtime/runtime-controller.js";
import { EditorAnalysisService } from "../engine/editor/editor-service.js";

test("lexer ignores delimiters inside strings and comments", () => {
  const result = analyzeSource([
    'const text = "not a } delimiter";',
    "// TODO: finish this",
    "const pattern = /[{}]/;",
    "/* FIXME: revisit */",
    "function run() { return 1; }"
  ].join("\n"));

  assert.equal(result.diagnostics.some(item => item.code.startsWith("PARSE_")), false);
  assert.equal(result.diagnostics.filter(item => item.code === "TODO").length, 1);
  assert.equal(result.diagnostics.filter(item => item.code === "FIXME").length, 1);
});

test("lexer reports unclosed strings, comments, and delimiters", () => {
  const result = analyzeSource('const value = "unfinished\nfunction test() {');
  const codes = result.diagnostics.map(item => item.code);
  assert.ok(codes.includes("LEX_UNTERMINATED_STRING"));
  assert.ok(codes.includes("PARSE_UNCLOSED_DELIMITER"));
});

test("unexpected closing delimiters are diagnosed", () => {
  const result = analyzeSource("const value = 1; }");
  assert.ok(result.diagnostics.some(item => item.code === "PARSE_UNEXPECTED_CLOSER"));
});

test("tokenizer returns source-safe ranges in ascending order", () => {
  const source = 'const title = "Hello"; // note';
  const tokens = tokenizeSource(source);
  assert.ok(tokens.length > 0);
  for (let index = 1; index < tokens.length; index++) {
    assert.ok(tokens[index - 1].end <= tokens[index].start);
  }
  assert.equal(tokens.map(item => item.value).join(""), "consttitle=\"Hello\";// note");
});

test("editor document coalesces typing and supports undo/redo", () => {
  const document = new EditorDocument("a", { groupDelayMs: 1000 });
  document.setValue("ab", { timestamp: 100 });
  document.setValue("abc", { timestamp: 200 });
  assert.equal(document.value, "abc");
  assert.equal(document.undo(), true);
  assert.equal(document.value, "a");
  assert.equal(document.redo(), true);
  assert.equal(document.value, "abc");
  document.markSaved();
  assert.equal(document.dirty, false);
});

test("editor document limits document size and truncates redo history on new edits", () => {
  const document = new EditorDocument("a", { maxBytes: 1024, groupDelayMs: 0 });
  document.setValue("b", { timestamp: 100 });
  document.undo();
  document.setValue("c", { timestamp: 200 });
  assert.equal(document.canRedo, false);
  assert.throws(() => document.setValue("x".repeat(2048)), RangeError);
});

test("language service finds references and safely renames lexical identifiers", () => {
  const service = new EditorLanguageService();
  const source = "const speed = 5; // speed\nthis.speed = speed;";
  const result = service.renameSymbol(source, source.indexOf("speed"), "movementSpeed");
  assert.equal(result.references.length, 3);
  assert.equal(result.source, "const movementSpeed = 5; // speed\nthis.movementSpeed = movementSpeed;");
  assert.throws(() => service.renameSymbol(source, source.indexOf("speed"), "class"), TypeError);
});

test("language service emits LSP-shaped diagnostics", () => {
  const result = toLspDiagnostics(analyzeSource("}").diagnostics);
  assert.equal(result[0].severity, 1);
  assert.equal(result[0].range.start.line, 0);
  assert.equal(result[0].source, "web-ide");
});

test("project path validation rejects traversal and absolute paths", () => {
  assert.equal(normalizeProjectPath("Scripts/Player.ts"), "Scripts/Player.ts");
  for (const path of ["../secrets.txt", "/root/file", "Scripts//x.ts", "C:/file", "a\\b", "a/\0b"]) {
    assert.throws(() => normalizeProjectPath(path), TypeError);
  }
});

test("runtime controller delegates transitions and rejects invalid engine state", () => {
  const calls = [];
  const engine = { setPreviewState: state => calls.push(state) };
  const runtime = new RuntimeController(engine);
  runtime.play();
  runtime.pause();
  runtime.play();
  runtime.stop();
  assert.deepEqual(calls, ["running", "paused", "running", "stopped"]);
  assert.equal(runtime.state, "stopped");
  runtime.dispose();
  assert.throws(() => new RuntimeController({}), TypeError);
});


test("analysis service falls back without Worker and discards stale results", async () => {
  const results = [];
  const errors = [];
  const service = new EditorAnalysisService({
    onResult: result => results.push(result),
    onError: error => errors.push(error)
  });

  const firstVersion = service.analyze("doc-a", "const a = {");
  const secondVersion = service.analyze("doc-a", "const a = {};");
  await new Promise(resolve => setTimeout(resolve, 0));

  assert.ok(secondVersion > firstVersion);
  assert.equal(results.length, 1);
  assert.equal(results[0].version, secondVersion);
  assert.equal(results[0].diagnostics.some(item => item.code === "PARSE_UNCLOSED_DELIMITER"), false);
  assert.equal(errors.length, 0);
  service.dispose();
  assert.throws(() => service.analyze("doc-a", "const b = 2"), /disposed/);
});

test("language service formats line endings and trailing whitespace", () => {
  const service = new EditorLanguageService();
  assert.equal(service.formatDocument("const a = 1;  \r\nconst b = 2;\t"), "const a = 1;\nconst b = 2;\n");
  assert.equal(service.formatDocument(""), "");
});

test("analysis reports accurate one-based positions", () => {
  const result = analyzeSource("const x = 1;\n}");
  const diagnostic = result.diagnostics.find(item => item.code === "PARSE_UNEXPECTED_CLOSER");
  assert.deepEqual(
    { line: diagnostic.line, column: diagnostic.column },
    { line: 2, column: 1 }
  );
});


test("language service supplies engine completion and hover metadata", () => {
  const service = new EditorLanguageService();
  const source = "const value = Vec";
  const completions = service.getCompletions(source, source.length);
  assert.ok(completions.items.some(item => item.label === "Vector3"));
  assert.equal(completions.start, source.length - 3);

  const hoverSource = "Input.getVector()";
  const hover = service.getHover(hoverSource, 2);
  assert.match(hover.contents, /Input state/);
});

test("language service resolves a same-document class declaration", () => {
  const service = new EditorLanguageService();
  const source = "class Player {}\nconst actor = new Player();";
  const usageOffset = source.lastIndexOf("Player");
  const definition = service.getDefinition(source, usageOffset);
  assert.equal(definition.name, "Player");
  assert.equal(source.slice(definition.start, definition.end), "Player");
});


test("editor history is bounded by total retained snapshot bytes", () => {
  const document = new EditorDocument("a", {
    maxBytes: 1024,
    maxHistory: 100,
    maxHistoryBytes: 3,
    groupDelayMs: 0
  });
  document.setValue("bc", { timestamp: 1 });
  document.setValue("ef", { timestamp: 2 });
  assert.ok(document.historyBytes <= 3);
  assert.equal(document.history.length, 1);
  assert.equal(document.canUndo, false);
});
