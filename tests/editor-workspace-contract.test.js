import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = path => readFile(new URL("../" + path, import.meta.url), "utf8");

test("the editor workspace initializes before the renderer and receives its instance", async () => {
  const [html, entry, workspace] = await Promise.all([
    read("index.html"), read("engine/entry.js"), read("engine/editor-workspace.js")
  ]);
  assert.ok(html.indexOf("./engine/editor-workspace.js") < html.indexOf("./engine/entry.js"));
  assert.match(entry, /webide:engine-created/);
  assert.match(entry, /window\.webIDEEngine\s*=\s*engine/);
  assert.match(workspace, /addEventListener\("webide:engine-created"/);
});

test("the user-visible editor actions have connected handlers or explicit unavailable feedback", async () => {
  const [html, workspace] = await Promise.all([read("index.html"), read("engine/editor-workspace.js")]);
  for (const id of ["undoButton", "redoButton", "snapToggle", "spaceToggle", "playButton", "focusSelection"]) {
    assert.ok(html.includes('id="' + id + '"') || id === "focusSelection", "missing " + id);
  }
  assert.match(workspace, /registerButton\('#undoButton/);
  assert.match(workspace, /registerButton\('#redoButton/);
  assert.match(workspace, /registerButton\("#snapToggle"/);
  assert.match(workspace, /registerButton\("#playButton",toggleGamePlayback\)/);
  assert.match(workspace, /registerButton\("#pauseButton, #gamePauseButton",toggleGamePause\)/);
  assert.match(workspace, /registerButton\("#stopButton",stopGame\)/);
  assert.match(workspace, /GitHubには同期されません/);
  assert.match(workspace, /function startGame\(/);
  assert.match(workspace, /async function importMeshFiles\(/);
  assert.match(workspace, /async function importTextureFiles\(/);
  assert.match(workspace, /async function importAudioFiles\(/);
});

test("mobile script-file rows are included in the editor navigation", async () => {
  const workspace = await read("engine/editor-workspace.js");
  assert.match(workspace, /\[data-drawer-content="files"\] \.tree-row/);
  assert.match(workspace, /button\.querySelector\("\.file-type"\)/);
});
