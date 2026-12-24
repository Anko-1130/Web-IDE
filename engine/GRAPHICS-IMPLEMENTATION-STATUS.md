# Graphics Implementation Status

This ledger complements `GRAPHICS-ABSOLUTE-PRINCIPLES.md`. It records implementation evidence without downgrading the mandatory feature inventory. Status is feature-specific; sharing code with another feature does not automatically complete a separate requirement.

Status meanings:
- **Not started** — no engine implementation exists.
- **In progress** — a partial implementation exists, dependencies or required behavior are still missing.
- **Implemented — not GPU-validated** — implementation and CPU/source-contract tests exist, but real browser GPU validation is not complete.
- **GPU-validated** — both required backend paths have passed shader/pipeline and render-target checks, visual regression, and representative GPU execution tests.

## Current milestone: rain, wet surfaces and emissive lighting

The following ten feature entries have an implementation in the current PR branch. They are **Implemented — not GPU-validated**, not fully certified or production-complete.

| Required feature | Status | Implementation evidence / exact boundary |
|---|---|---|
| Dynamic Rain System | Implemented — not GPU-validated | `RainSystem`, fixed-seed 2,048-particle camera-relative rain field, renderer weather API, per-frame update. |
| Rain Particle Simulation | Implemented — not GPU-validated | CPU-integrated deterministic particle state, bounded timestep, wrap/reseed, finite-input validation. This is not a GPU-compute simulation. |
| GPU Particle Rendering | Implemented — not GPU-validated | Shared streak geometry and GPU instancing through the WebGL2 and WebGPU batch render paths. |
| Rain Streak Rendering | Implemented — not GPU-validated | Two-sided vertical streak quads, per-particle length, wind-dependent tilt, transparent HDR color pass. |
| Wind-Driven Rain | Implemented — not GPU-validated | Configurable horizontal wind displacement and streak orientation. |
| Rain Accumulation | Implemented — not GPU-validated | Bounded surface-wetness integration with drainage/evaporation. |
| Wet Surface Shading | Implemented — not GPU-validated | Rain accumulation modulates base-color darkening and GGX roughness in both material shaders. |
| Dynamic Puddles | Implemented — not GPU-validated | World-space procedural puddle mask restricted to upward-facing surfaces and driven by rainfall/accumulation. This is a shader mask, not displaced fluid geometry. |
| Water Ripple Simulation | Implemented — not GPU-validated | Three directional traveling-wave fields with distinct wavelengths and analytic gradients perturb the surface normal in puddle regions; wave amplitude is coupled to the water-film/puddle mask. This remains an analytic surface model, not a hydrodynamic solver. |
| Emissive Materials | Implemented — not GPU-validated | Per-material linear emissive color/intensity added to HDR scene radiance before tone mapping. |

## Wet-surface refinement in the current PR update

- Replaced the single repeating radial ripple with three directional traveling-wave components at distinct spatial frequencies in both WGSL and GLSL.
- Uses analytic wave gradients to perturb the shading normal without extra texture fetches or finite-difference samples.
- Added a continuous water-film factor that couples wetness and puddle coverage to the GGX roughness response.
- SSR compositing now applies Schlick-style view-angle Fresnel for dielectric reflections, improving grazing-angle response on wet non-metal surfaces; metallic reflections retain the metallic blend.
- The formulas and coefficients are mirrored between WebGPU and WebGL2. This is source-level parity only until browser GPU captures are compared.

## Validation still required for this milestone

- Compile and execute WebGL2 GLSL and WebGPU WGSL on real browsers.
- Verify HDR MRT completeness and that transparent rain does not overwrite opaque normal/reflection targets.
- Capture a fixed rain/wet-ground/emissive reference scene in both backends and compare color, depth, normal and reflection outputs.
- Measure actual GPU time separately from CPU submission time.
- Verify resize, context/device loss, renderer disposal and repeated weather toggles.
- Test sustained rainfall, stopped rain/drying, maximum wind, camera movement and dense transparent overlap.

## Remaining scope

All other entries in the canonical A–H graphics inventory remain required. In particular, **GPU Particle System** (compute/transform-feedback simulation) is not completed by the GPU-instanced rain renderer. Clustered light culling, area lights/LTC, local-light shadows, planar/probe reflections, volumetric atmosphere, high-quality multi-resolution bloom, advanced materials, advanced AO, occlusion culling, virtual texturing, multi-draw indirect and large-world precision remain separately tracked.

No item may be marked GPU-validated from Node tests or source-code presence alone.
