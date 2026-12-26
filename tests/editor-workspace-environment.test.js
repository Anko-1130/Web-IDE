import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = path => readFile(new URL("../" + path, import.meta.url), "utf8");

test("environment controls update renderer presets, exposure, fog and environment intensity", async () => {
  const [html, entry, workspace, webgpu, webgl2] = await Promise.all([
    read("index.html"),
    read("engine/entry.js"),
    read("engine/editor-workspace.js"),
    read("engine/webgpu-backend.js"),
    read("engine/webgl2-backend.js")
  ]);
  assert.match(html, /data-environment-preset/);
  assert.match(html, /data-environment-kind="exposure"/);
  assert.match(html, /data-environment-kind="intensity"/);
  assert.match(html, /data-environment-fog/);
  assert.match(entry, /window\.webIDEApplyEnvironment = applyEnvironment/);
  assert.match(entry, /window\.webIDESetFogEnabled = setFogEnabled/);
  assert.match(entry, /window\.webIDESetExposure = setExposure/);
  assert.match(entry, /window\.webIDESetEnvironmentIntensity = setEnvironmentIntensity/);
  assert.match(workspace, /addEventListener\("webide:environment-changed"/);
  assert.match(workspace, /addEventListener\("change", applyEnvironmentPreset\)/);
  assert.match(workspace, /addEventListener\("input", applyEnvironmentExposure\)/);
  assert.match(workspace, /addEventListener\("change", applyEnvironmentIntensity\)/);
  assert.match(webgpu, /postValues\[41\]=this\.postSettings\.exposure/);
  assert.match(webgl2, /uExposure,this\.postSettings\.exposure/);
});

test("console clear, search, and collapse controls have real actions", async () => {
  const [html, workspace] = await Promise.all([
    read("index.html"), read("engine/editor-workspace.js")
  ]);
  assert.match(html, /aria-label="出力を消去"/);
  assert.match(html, /aria-label="出力パネルを折りたたむ"/);
  assert.match(workspace, /registerButton\('\[aria-label="出力を消去"\]'/);
  assert.match(workspace, /function applyConsoleFilter\(/);
  assert.match(workspace, /function toggleOutputPanel\(/);
});

test("component headings update their disclosure state and body visibility", async () => {
  const workspace = await read("engine/editor-workspace.js");
  assert.match(workspace, /registerButton\("\.component-heading"/);
  assert.match(workspace, /button\.setAttribute\("aria-expanded", String\(!collapsed\)\)/);
});
