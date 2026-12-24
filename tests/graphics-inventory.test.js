import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("the canonical graphics feature inventory contains every required feature name", async () => {
  const [spec, status] = await Promise.all([
    readFile(new URL("../engine/GRAPHICS-ABSOLUTE-PRINCIPLES.md", import.meta.url), "utf8"),
    readFile(new URL("../engine/GRAPHICS-IMPLEMENTATION-STATUS.md", import.meta.url), "utf8")
  ]);
  const required = [
    "PBR Lighting", "HDR Lighting", "Image-Based Lighting (IBL)", "GGX Specular",
    "Multiple Light Sources", "Area Lights", "Emissive Materials", "Light Attenuation",
    "Light Culling", "Cascaded Shadow Maps", "Volumetric Lighting", "Light Shafts", "Indirect Lighting",
    "Screen Space Reflections (SSR)", "Planar Reflections", "Reflection Probes",
    "Roughness-based Reflections", "Metallic Reflections", "Fresnel Effect", "Reflection Blending",
    "Dynamic Rain System", "Rain Particle Simulation", "GPU Particle System", "Wet Surface Shading",
    "Dynamic Puddles", "Water Ripple Simulation", "Raindrop Splash Effects", "Water Droplet Materials",
    "Rain Streak Rendering", "Wind-Driven Rain", "Rain Accumulation", "Surface Roughness Variation",
    "Water Film Rendering", "Vehicle Water Droplets",
    "Volumetric Fog", "Height Fog", "Local Fog Volumes", "Atmospheric Scattering",
    "Distance Fog", "Particle-based Mist", "Smoke Simulation", "Depth-based Atmospheric Perspective",
    "HDR Rendering", "ACES Tone Mapping", "Bloom", "Fixed Exposure Control (no Auto Exposure)",
    "Depth of Field", "Motion Blur", "Chromatic Aberration", "Film Grain", "Vignette", "Color Grading", "Lens Dirt",
    "Metallic-Roughness PBR", "Clear Coat", "Anisotropic Shading", "Transmission", "Refraction",
    "Thin Film Effects", "Subsurface Scattering", "Parallax Occlusion Mapping", "Normal Mapping",
    "Height Mapping", "Detail Mapping", "Decal System", "Layered Materials", "Procedural Materials",
    "High-Resolution Shadow Mapping", "Percentage-Closer Filtering (PCF)",
    "Percentage-Closer Soft Shadows (PCSS)", "Contact Shadows",
    "Screen Space Ambient Occlusion (SSAO)", "Ground Truth Ambient Occlusion (GTAO)",
    "Horizon-Based Ambient Occlusion (HBAO)", "Screen Space Contact Occlusion",
    "GPU Instancing", "Multi-Draw Indirect", "Geometry Batching", "Advanced Frustum Culling",
    "Occlusion Culling", "GPU-driven Rendering", "Texture Arrays", "Virtual Texturing",
    "Bindless Resource Management (where supported, as an optimization)",
    "Large World Coordinates", "Streaming Asset Management", "GPU Particle Rendering"
  ];
  for (const feature of required) {
    assert.ok(spec.includes("**" + feature + "**"), "canonical feature inventory is missing: " + feature);
  }
  for (const section of [
    "### A — Lighting", "### B — Reflections", "### C — Weather and water",
    "### D — Atmosphere", "### E — Post-processing and image formation",
    "### F — Materials and shaders", "### G — Shadows and occlusion",
    "### H — GPU and large-scene rendering"
  ]) {
    assert.ok(spec.includes(section), "canonical inventory section missing: " + section);
  }
  assert.match(spec, /No implicit quality degradation/);
  assert.match(spec, /Optimize the implementation, not the image/);
  assert.match(spec, /Implemented — automated validation pending/);
  for (const feature of [
    "Dynamic Rain System", "Rain Particle Simulation", "GPU Particle Rendering",
    "Rain Streak Rendering", "Wind-Driven Rain", "Rain Accumulation",
    "Wet Surface Shading", "Dynamic Puddles", "Water Ripple Simulation", "Emissive Materials"
  ]) {
    assert.ok(status.includes("| " + feature + " | Implemented — automated validation pending |"), "implementation status missing or overstated: " + feature);
  }
  assert.match(status, /CPU-integrated deterministic particle state/);
  assert.match(status, /compute\/transform-feedback simulation/);
  assert.match(status, /GPU Particle System.*not completed/s);
});


test("top-30 priority matrix preserves every ranked feature, status and dependency ledger", async () => {
  const status = await readFile(new URL("../engine/GRAPHICS-IMPLEMENTATION-STATUS.md", import.meta.url), "utf8");
  const heading = "## Top 30 priority implementation matrix";
  const start = status.indexOf(heading);
  assert.notEqual(start, -1, "top-30 implementation matrix is missing");
  const matrix = status.slice(start, status.indexOf("## Dependency order and integration gates", start));
  const rows = [...matrix.matchAll(/^\|\s*(\d+)\s*\|\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|/gm)];
  const expected = [
    "PBR Lighting", "HDR Rendering", "GGX Specular", "Image-Based Lighting (IBL)",
    "Metallic-Roughness PBR", "Emissive Materials", "Multiple Light Sources", "Light Attenuation",
    "Light Culling", "Dynamic Rain System", "Wet Surface Shading", "Dynamic Puddles",
    "Screen Space Reflections (SSR)", "Water Ripple Simulation", "Reflection Blending",
    "Roughness-based Reflections", "Fresnel Effect", "Planar Reflections", "Reflection Probes",
    "GPU Particle System", "Volumetric Fog", "Volumetric Lighting", "Area Lights",
    "Cascaded Shadow Maps", "High-Resolution Shadow Mapping", "Contact Shadows", "Bloom",
    "ACES Tone Mapping", "Color Grading", "Rain Particle Simulation"
  ];
  assert.equal(rows.length, 30, "priority matrix must contain exactly 30 entries");
  assert.deepEqual(rows.map(row => Number(row[1])), Array.from({ length: 30 }, (_, index) => index + 1));
  assert.deepEqual(rows.map(row => row[2].trim()), expected);
  const validStatuses = new Set(["Not started", "In progress", "Implemented — automated validation pending", "Implemented — automated validation passed"]);
  for (const row of rows) assert.ok(validStatuses.has(row[3].trim()), "invalid status for " + row[2]);
  assert.match(status, /## Dependency order and integration gates/);
  assert.match(status, /## Latest implementation increment/);
});
