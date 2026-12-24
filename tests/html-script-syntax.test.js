import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Script } from "node:vm";

test("inline application script in index.html parses as JavaScript", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
    .filter(([, attributes, source]) => !/\bsrc\s*=/.test(attributes) && source.trim());
  assert.ok(scripts.length > 0, "expected at least one inline script");
  for (const [, , source] of scripts) {
    assert.doesNotThrow(() => new Script(source));
  }
});

test("editor and runtime module entry files are present", () => {
  for (const relativePath of [
    "../engine/editor/editor-entry.js",
    "../engine/editor/editor-worker.js",
    "../engine/entry.js"
  ]) {
    const source = readFileSync(new URL(relativePath, import.meta.url), "utf8");
    assert.ok(source.length > 0, relativePath + " should not be empty");
  }
});
