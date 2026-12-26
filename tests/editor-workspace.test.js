import test from "node:test";
import assert from "node:assert/strict";
import { TextHistory } from "../engine/editor-workspace.js";

test("editor history groups consecutive typing and restores the pre-edit snapshot", () => {
  const history = new TextHistory("");
  history.record("h", 1, 1, "insertText", 100);
  history.record("he", 2, 2, "insertText", 180);
  history.record("hel", 3, 3, "insertText", 260);
  const undone = history.undo();
  assert.equal(undone.value, "");
  const redone = history.redo();
  assert.equal(redone.value, "hel");
});

test("editor history separates edits after a pause and supports redo invalidation", () => {
  const history = new TextHistory("");
  history.record("a", 1, 1, "insertText", 100);
  history.record("ab", 2, 2, "insertText", 900);
  assert.equal(history.undo().value, "a");
  history.record("ax", 2, 2, "insertText", 1200);
  assert.equal(history.redo(), null);
});

test("editor history preserves selection snapshots and enforces its memory limit", () => {
  const history = new TextHistory("", 10);
  history.record("one", 1, 2, "insertFromPaste", 100);
  history.record("two", 2, 3, "insertFromPaste", 900);
  assert.deepEqual(history.undo(), { value: "one", start: 1, end: 2 });
  history.reset("clean", 5, 5);
  assert.equal(history.undo(), null);
  assert.equal(history.redo(), null);
});

test("editor history enforces a snapshot memory budget while retaining the newest undo point", () => {
  const history = new TextHistory("", 80, 5);
  history.record("one", 3, 3, "insertFromPaste", 100);
  history.record("second", 6, 6, "insertFromPaste", 200);
  history.record("third-value", 11, 11, "insertFromPaste", 300);
  assert.equal(history.undo().value, "second");
  assert.equal(history.undo(), null);
  assert.equal(history.undoStoredChars, 0);
  assert.equal(history.redoStoredChars, "third-value".length + "second".length);
});
