# Absolute Graphics Principles

This document is the engine's durable graphics contract. These requirements apply to the WebGPU and WebGL2 backends, editor preview, runtime scenes, and future renderer work. New features, optimizations, refactors, and platform-specific paths MUST preserve these principles. A performance optimization is valid only when it reduces redundant work, bandwidth, state changes, or scheduling overhead without silently lowering authored visual quality.

## Non-negotiable renderer invariants

1. **One visual contract:** WebGPU and WebGL2 share the same scene/material semantics, lighting units, reflection behavior, fixed render policy, and visual acceptance criteria. Backend-specific implementations are allowed; backend-specific quality tiers are not.
2. **Automatic backend selection only:** At page startup, initialize WebGPU first and adopt it only after successful shader/pipeline/resource initialization; otherwise fall back to WebGL2. There is no user-facing backend selector.
3. **No implicit quality degradation:** Do not introduce device-class quality profiles, automatic LOD, dynamic resolution scaling, frame-rate-driven effect reductions, reduced shadow quality, or hidden quality switches. Native viewport resolution and authored geometry remain invariant.
4. **Optimize the implementation, not the image:** Prefer culling invisible work, batching, GPU-driven scheduling, cache reuse, compact data, asynchronous asset preparation, and safe resource retirement. Never label a quality reduction as an optimization.
5. **Be evidence-led without hardware gates:** Automated shader-source checks, deterministic CPU tests, render-graph/resource-contract tests, and browser-independent regression tests define implementation acceptance. Physical-device GPU tests, hardware-specific pixel captures, and device benchmarking are optional follow-up evidence, never prerequisites for feature completion or integration. Performance claims must identify the measured environment and distinguish CPU submission from GPU execution when GPU timing is available.
6. **No silent fallback in visual fidelity:** If a required HDR format or rendering capability is unavailable, report a concrete backend error and use the configured backend fallback path. Do not silently substitute a lower-quality LDR path.

## A — Lighting system (permanent requirement)

The renderer must support a physically based, HDR lighting model with:
- metallic-roughness PBR and a consistent energy-conserving microfacet BRDF (GGX distribution, Smith visibility, Fresnel);
- directional, point, spot, and area lights, with documented units/attenuation and deterministic overlap behavior;
- emissive materials and high-intensity HDR emitters;
- diffuse and specular image-based lighting (irradiance and roughness-prefiltered environment maps);
- direct/indirect light separation, physically motivated attenuation, and smooth light-range/cone falloff;
- shadowing appropriate to each light class, including stable cascaded directional shadows and future point/spot/area shadow support;
- light culling/binning that scales to dense scenes without arbitrarily truncating authored lights;
- atmospheric participation and coherent light interaction with fog/volumetrics.

Current implementation milestone: shared point/spot light records and HDR PBR direct-light evaluation. Lossless logarithmic-Z clustered lists are now consumed by both WebGPU (storage buffers) and WebGL2 (integer/float textures), with no per-cluster light cap. GPU-side cluster construction, area-light LTC, local-light shadows, emissive bloom isolation, and volumetric light integration remain explicit follow-up work until implemented and validated.

## B — Reflection system (permanent requirement)

The renderer must combine complementary reflection sources rather than depend on one technique:
- screen-space reflections (SSR) using scene depth and view-space normals, with bounded ray traversal, edge/distance confidence, and roughness-aware fading;
- planar reflections for authored reflective planes where suitable;
- local and global reflection probes with parallax correction and weighted blending;
- HDR environment specular IBL as a stable fallback for off-screen, occluded, or missing screen-space information;
- physically meaningful roughness/Fresnel response and a consistent HDR composition stage;
- explicit handling of transparency, screen edges, missing depth, and invalid rays to prevent self-reflection artifacts and leaks.

Current implementation milestone: view-normal/material MRT data plus SSR composition against HDR scene color, while preserving IBL as the fallback. Planar captures, local probe volumes/parallax correction, temporal SSR accumulation, and hierarchical depth acceleration remain explicit follow-up work.

## C — Weather and water system (permanent requirement)

The renderer must ultimately support GPU-driven precipitation, wind, rain splashes, surface wetness accumulation, puddles, ripple response, water films, droplet shading, and spatial roughness variation. Weather, material response, lighting, and reflections must interact coherently rather than exist as unrelated visual overlays.

## D — Atmosphere system (permanent requirement)

The renderer must support volumetric and height fog, local fog volumes, atmospheric perspective/scattering, mist/smoke, and physically coherent light transport through participating media. Distant structures must gain depth through atmosphere without deleting geometry or reducing detail.

## E — Post-processing and image formation (permanent requirement)

The HDR pipeline must provide controllable exposure, a documented filmic tone mapper, high-quality bloom, color grading, depth of field, motion blur, lens effects, and optional film grain/vignette. Effects must operate in a deliberate color-space order; exposure must not be confused with automatic quality selection. High-intensity emissive energy must be preserved until tone mapping.

## F — Material and shader system (permanent requirement)

The material system must support layered PBR, base-color/normal/metallic-roughness/emissive/occlusion channels, clear coat, anisotropy, transmission/refraction, thin-film effects, subsurface scattering, parallax/height techniques, decals, and procedural/detail materials. Material definitions must be backend-neutral; GLSL ES 3.00 and WGSL implementations must match semantics.


## Complete mandatory graphics feature inventory (canonical; no omissions)

Every feature name below is a **required engine capability**, not a suggestion or optional stretch goal. The list is the acceptance-scope inventory for future design, implementation, testing, optimization, and renderer PR reviews. A feature is not complete merely because its name exists here: completion requires a working implementation on both backends where applicable, automated contract/regression tests, documented limitations, and verified dependency integration. Physical-device validation and GPU benchmarks are explicitly not completion gates.

The same feature may appear in more than one domain because it must satisfy each system's integration requirements. Cross-system features (for example Volumetric Lighting, Light Shafts, and Cascaded Shadow Maps) must be implemented coherently rather than as isolated effects.

### A — Lighting

- **PBR Lighting** — natural light interaction based on the object's physical material.
- **HDR Lighting** — high-intensity neon and light-source representation without clipping the lighting calculation prematurely.
- **Image-Based Lighting (IBL)** — environment-driven diffuse and specular illumination.
- **GGX Specular** — high-quality specular response for metal, paint, glass, and other surfaces.
- **Multiple Light Sources** — simultaneous illumination from dense groups of neon signs, lamps, and other emitters.
- **Area Lights** — illumination from finite-size signs and lighting fixtures.
- **Emissive Materials** — materials that emit light, including signs, windows, and vehicle lamps.
- **Light Attenuation** — physically motivated distance falloff.
- **Light Culling** — efficient selection/binning of relevant lights for each rendered region.
- **Cascaded Shadow Maps** — high-quality directional-light shadows across near and distant view ranges.
- **Volumetric Lighting** — visible light transport through fog, haze, and rain.
- **Light Shafts** — directional extensions and scattering around strong light sources.
- **Indirect Lighting** — neon and other illumination contributing to surrounding buildings, surfaces, and roads.

### B — Reflections

- **Screen Space Reflections (SSR)** — reflection of visible scene objects and light on surfaces such as roads.
- **Planar Reflections** — high-quality reflections for authored planes and water surfaces.
- **Reflection Probes** — local and global capture-based environmental reflections.
- **Roughness-based Reflections** — reflection response that changes with surface roughness.
- **Metallic Reflections** — physically credible reflections on vehicle bodies and other metallic surfaces.
- **Fresnel Effect** — view-angle-dependent reflectance.
- **Reflection Blending** — stable integration of SSR, planar captures, probes, and environment IBL, including fallback and confidence handling.

### C — Weather and water

- **Dynamic Rain System**
- **Rain Particle Simulation**
- **GPU Particle System**
- **Wet Surface Shading**
- **Dynamic Puddles**
- **Water Ripple Simulation**
- **Raindrop Splash Effects**
- **Water Droplet Materials**
- **Rain Streak Rendering**
- **Wind-Driven Rain**
- **Rain Accumulation**
- **Surface Roughness Variation**
- **Water Film Rendering**
- **Vehicle Water Droplets**

These features must interact: rain intensity and wind affect precipitation; accumulation changes wetness; wetness changes roughness and reflectance; impacts produce splashes and ripples; vehicles receive their own droplet/water response. They must not be implemented as disconnected decorative overlays.

### D — Atmosphere

- **Volumetric Fog**
- **Height Fog**
- **Local Fog Volumes**
- **Atmospheric Scattering**
- **Volumetric Lighting**
- **Light Shafts**
- **Distance Fog**
- **Particle-based Mist**
- **Smoke Simulation**
- **Depth-based Atmospheric Perspective**

Fog, mist, smoke, atmospheric perspective, and lighting must share consistent depth, density, scattering, and compositing semantics.

### E — Post-processing and image formation

- **HDR Rendering** — preserve a wide range of scene luminance through the HDR pipeline.
- **ACES Tone Mapping** — filmic luminance and color transformation.
- **Bloom** — controlled light spread around emissive neon and other bright sources.
- **Fixed Exposure Control (no Auto Exposure)** — stable authored exposure that does not automatically adapt the scene's image brightness.
- **Depth of Field** — depth-dependent optical defocus.
- **Motion Blur** — motion-dependent image integration.
- **Chromatic Aberration** — lens-related wavelength separation near image boundaries.
- **Film Grain** — subtle cinematic image texture.
- **Vignette** — controlled peripheral falloff.
- **Color Grading** — coherent scene-wide color look.
- **Lens Dirt** — optical response around intense light sources.

All post effects must be ordered in a documented color-space pipeline. Fixed exposure is an image-formation rule, never a mechanism for device-specific quality adaptation.

### F — Materials and shaders

- **Metallic-Roughness PBR**
- **Clear Coat**
- **Anisotropic Shading**
- **Transmission**
- **Refraction**
- **Thin Film Effects**
- **Subsurface Scattering**
- **Parallax Occlusion Mapping**
- **Normal Mapping**
- **Height Mapping**
- **Detail Mapping**
- **Decal System**
- **Layered Materials**
- **Procedural Materials**

Material definitions must remain backend-neutral. WebGL2 GLSL ES 3.00 and WebGPU WGSL must preserve the same material semantics, parameter ranges, texture interpretation, energy behavior, and visual acceptance criteria.

### G — Shadows and occlusion

- **High-Resolution Shadow Mapping**
- **Cascaded Shadow Maps**
- **Percentage-Closer Filtering (PCF)**
- **Percentage-Closer Soft Shadows (PCSS)**
- **Contact Shadows**
- **Screen Space Ambient Occlusion (SSAO)**
- **Ground Truth Ambient Occlusion (GTAO)**
- **Horizon-Based Ambient Occlusion (HBAO)**
- **Screen Space Contact Occlusion**

Shadowing and occlusion must be coherent across directional/local lighting, contact regions, fine geometry, and large environments. Multiple AO algorithms are required capabilities for the engine's rendering toolbox; they must not be stacked blindly if doing so double-counts occlusion or damages the image.

### H — GPU and large-scene rendering

- **GPU Instancing**
- **Multi-Draw Indirect**
- **Geometry Batching**
- **Advanced Frustum Culling**
- **Occlusion Culling**
- **GPU-driven Rendering**
- **Texture Arrays**
- **Virtual Texturing**
- **Bindless Resource Management (where supported, as an optimization)**
- **Large World Coordinates**
- **Streaming Asset Management**
- **GPU Particle Rendering**

The purpose of these systems is to make dense, detailed environments feasible without reducing authored geometry, texture detail, output resolution, shadow quality, or effect quality. API-specific implementations are acceptable where required by WebGPU/WebGL2 capabilities, but they must preserve the same authored quality contract. Unsupported native capabilities must be handled explicitly; do not silently replace them with a lower-quality visual path.

## Inventory completion policy

1. Every feature above remains in scope until its implementation and validation are complete. The inventory must not be shortened simply because an item is difficult, expensive, or backend-specific.
2. Shared foundational systems must be designed before dependent effects are considered complete. Examples: emissive material output must integrate with HDR/Bloom and lighting; wetness must affect PBR roughness/reflections; fog must integrate with volumetric lighting and shafts; SSR must blend with probes and IBL.
3. The same quality intent applies to WebGPU and WebGL2. Different GPU APIs may require different algorithms or data paths, but not different user-visible quality tiers.
4. Performance work must target algorithmic complexity, light/geometry visibility, memory bandwidth, cache locality, batching, scheduling, and resource lifetimes. No automatic LOD, dynamic resolution scaling, device-class quality profile, or frame-rate-triggered quality reduction is permitted.
5. Each feature must have a traceable status in implementation planning: **Not started**, **In progress**, **Implemented — automated validation pending**, or **Implemented — automated validation passed**. Never mark a feature complete from source-code presence alone; required deterministic behavior, integration, and backend-contract tests must pass.
6. A future PR that implements any inventory item must link to this canonical section, identify affected dependencies, update its status evidence, and add tests for invalid input, resource lifetime, resize, context/device loss, and cross-backend behavior as applicable.

## Current implementation evidence

The current branch's feature status is tracked separately in [GRAPHICS-IMPLEMENTATION-STATUS.md](./GRAPHICS-IMPLEMENTATION-STATUS.md). That ledger identifies ten weather, wet-surface, particle-rendering, and emissive capabilities with their current repository-validation state. It also explicitly distinguishes CPU particle simulation from GPU particle rendering; this does not complete the separate **GPU Particle System** compute/transform-feedback requirement.

## Required review checklist for every renderer PR

- [ ] A–F requirements remain intact; any unimplemented requirement is tracked explicitly rather than implied complete.
- [ ] WebGPU and WebGL2 share the same authored quality and material semantics.
- [ ] No device-specific quality tier, runtime LOD, dynamic resolution, or frame-rate-driven quality reduction is introduced.
- [ ] Resource lifetimes, bounds checks, invalid inputs, resize, context/device loss, and disposal are handled.
- [ ] Shader source/contract checks and render-target descriptor/completeness logic are covered by automated tests; hardware-only compilation is not a merge gate.
- [ ] CPU tests cover data contracts, deterministic output, resource lifetime, resize and backend parity; optional physical-device tests may be recorded separately but are not required.
- [ ] Performance claims distinguish algorithmic complexity, CPU submission, memory, and GPU measurements when available; no unmeasured FPS or hardware-performance claim is allowed.

This file is normative. A conflict between a convenience feature and these principles must be resolved in favor of these principles.
