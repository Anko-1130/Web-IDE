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
  assert.match(spec, /GPU-validated/);
  for (const feature of [
    "Dynamic Rain System", "Rain Particle Simulation", "GPU Particle Rendering",
    "Rain Streak Rendering", "Wind-Driven Rain", "Rain Accumulation",
    "Wet Surface Shading", "Dynamic Puddles", "Water Ripple Simulation", "Emissive Materials"
  ]) {
    assert.ok(status.includes("| " + feature + " | Implemented — not GPU-validated |"), "implementation status missing or overstated: " + feature);
  }
  assert.match(status, /CPU-integrated deterministic particle state/);
  assert.match(status, /compute\\/transform-feedback simulation/);
  assert.match(status, /GPU Particle System.*not completed/s);
});
