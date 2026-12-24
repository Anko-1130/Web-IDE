# Absolute Graphics Principles

This document is the engine's durable graphics contract. These requirements apply to the WebGPU and WebGL2 backends, editor preview, runtime scenes, and future renderer work. New features, optimizations, refactors, and platform-specific paths MUST preserve these principles. A performance optimization is valid only when it reduces redundant work, bandwidth, state changes, or scheduling overhead without silently lowering authored visual quality.

## Non-negotiable renderer invariants

1. **One visual contract:** WebGPU and WebGL2 share the same scene/material semantics, lighting units, reflection behavior, fixed render policy, and visual acceptance criteria. Backend-specific implementations are allowed; backend-specific quality tiers are not.
2. **Automatic backend selection only:** At page startup, initialize WebGPU first and adopt it only after successful shader/pipeline/resource initialization; otherwise fall back to WebGL2. There is no user-facing backend selector.
3. **No implicit quality degradation:** Do not introduce device-class quality profiles, automatic LOD, dynamic resolution scaling, frame-rate-driven effect reductions, reduced shadow quality, or hidden quality switches. Native viewport resolution and authored geometry remain invariant.
4. **Optimize the implementation, not the image:** Prefer culling invisible work, batching, GPU-driven scheduling, cache reuse, compact data, asynchronous asset preparation, and safe resource retirement. Never label a quality reduction as an optimization.
5. **Be evidence-led:** Shader compilation, framebuffer validation, pixel captures, GPU timings, and representative browser/device tests are required before claiming visual parity or performance wins. CPU submission time is not GPU execution time.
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

Current implementation milestone: shared point/spot light records and HDR PBR direct-light evaluation. Area-light LTC, scalable tiled/clustered light lists, local-light shadows, emissive bloom isolation, and volumetric light integration remain explicit follow-up work until implemented and validated.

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

## Required review checklist for every renderer PR

- [ ] A–F requirements remain intact; any unimplemented requirement is tracked explicitly rather than implied complete.
- [ ] WebGPU and WebGL2 share the same authored quality and material semantics.
- [ ] No device-specific quality tier, runtime LOD, dynamic resolution, or frame-rate-driven quality reduction is introduced.
- [ ] Resource lifetimes, bounds checks, invalid inputs, resize, context/device loss, and disposal are handled.
- [ ] Shader compilation and render-target completeness are checked.
- [ ] CPU tests cover data contracts; browser GPU tests and visual comparisons are identified where unavailable.
- [ ] Performance claims distinguish CPU submission, GPU time, memory, and visual quality.

This file is normative. A conflict between a convenience feature and these principles must be resolved in favor of these principles.
