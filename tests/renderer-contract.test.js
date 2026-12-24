import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const readEngineFile = name => readFile(new URL("../engine/" + name, import.meta.url), "utf8");

test("WebGL2 and WebGPU are independent native backends", async () => {
  const [webgl, webgpu, renderer] = await Promise.all([
    readEngineFile("webgl2-backend.js"),
    readEngineFile("webgpu-backend.js"),
    readEngineFile("renderer.js")
  ]);
  assert.match(webgl, /getContext\("webgl2"/);
  assert.match(webgpu, /getContext\("webgpu"/);
  assert.match(webgl, /distributionGGX/);
  assert.match(webgpu, /distributionGGX/);
  assert.match(webgl, /shadowVisibility/);
  assert.match(webgl, /projected.z < 0.0/);
  assert.match(webgpu, /textureSampleCompare/);
  assert.match(renderer, /new WebGPUBackend/);
  assert.match(renderer, /new WebGL2Backend/);
  assert.match(renderer, /extractFrustumPlanes/);
  assert.match(renderer, /updateVisibleObjects/);
  assert.match(webgl, /visibleObjects = scene.objects/);
  assert.match(webgpu, /visibleObjects = scene.objects/);
});

test("quality presets can change shadow-map resolution at runtime", async () => {
  const [webgl, webgpu, renderer] = await Promise.all([
    readEngineFile("webgl2-backend.js"),
    readEngineFile("webgpu-backend.js"),
    readEngineFile("renderer.js")
  ]);
  assert.match(webgl, /setShadowResolution\(size\)/);
  assert.match(webgpu, /setShadowResolution\(size\)/);
  assert.match(renderer, /setQuality\(name\)/);
  assert.match(renderer, /renderScale/);
  assert.match(renderer, /this.canvas.width \/ Math.max\(1, this.canvas.height\)/);
  assert.match(webgpu, /minBindingSize: 384/);
  assert.match(webgpu, /size: 384/);
  assert.match(webgpu, /objectResources/);
  assert.match(webgpu, /getResource\(object\)/);
  assert.match(webgl, /uNormalMatrix/);
  assert.match(webgpu, /normalMatrix: mat4x4<f32>/);
  assert.match(webgpu, /getCompilationInfo\(\)/);
  assert.match(webgpu, /new Float32Array\(96\)/);
  assert.match(webgpu, /this.resources.get\(geometry\)/);
  assert.match(webgpu, /this.objectResources.get\(object\)/);
  assert.equal([...webgpu.matchAll(/minBindingSize: 384/g)].length, 2);
  assert.equal([...webgpu.matchAll(/size: 384/g)].length, 3);
});

test("engine modules contain no Three.js runtime import", async () => {
  const names = [
    "math.js", "geometry.js", "scene.js", "renderer.js",
    "webgl2-backend.js", "webgpu-backend.js", "entry.js"
  ];
  const sources = await Promise.all(names.map(readEngineFile));
  for (const source of sources) {
    assert.doesNotMatch(source, /from\s+["']three["']/);
    assert.doesNotMatch(source, /import\s*\(\s*["']three["']\s*\)/);
  }
});
