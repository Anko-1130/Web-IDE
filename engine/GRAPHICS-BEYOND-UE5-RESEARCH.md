# Rendering Quality Frontier: UE5.9 Review and Web-Native Approach

**Purpose:** define a measurable graphics-quality target for Lighting/GI/IBL/Clustered Lighting, Reflections, Weather/Water, and Atmosphere. This is about image formation and physical rendering capability, not FPS or lower GPU cost.

## 1. UE5.9 capability review (Epic official documentation)

Reviewed Epic documentation:
- Lumen Technical Details: https://dev.epicgames.com/documentation/en-us/unreal-engine/lumen-technical-details-in-unreal-engine
- Lumen Performance Guide: https://dev.epicgames.com/documentation/en-us/unreal-engine/lumen-performance-guide-for-unreal-engine
- MegaLights: https://dev.epicgames.com/documentation/unreal-engine/megalights-in-unreal-engine
- Reflection architecture: https://dev.epicgames.com/documentation/unreal-engine/introduction-to-rendering-in-unreal-engine-for-unity-developers
- Planar Reflections: https://dev.epicgames.com/documentation/unreal-engine/planar-reflections-in-unreal-engine
- Reflection Captures: https://dev.epicgames.com/documentation/unreal-engine/reflections-captures-in-unreal-engine
- Water System: https://dev.epicgames.com/documentation/unreal-engine/water-system-in-unreal-engine
- Volumetric Fog: https://dev.epicgames.com/documentation/unreal-engine/volumetric-fog-in-unreal-engine
- Physically Based Materials: https://dev.epicgames.com/documentation/unreal-engine/physically-based-materials-in-unreal-engine

### Lighting, GI and IBL

UE5.9 Lumen combines screen traces with either software tracing against signed distance fields or hardware ray tracing against triangles. Hardware tracing can evaluate hit lighting for more accurate reflections; software tracing has representation limits for some geometry, materials and deformation workflows. Lumen does not support forward shading and is not a universal path across all rendering profiles.

MegaLights is stochastic direct lighting: it importance-samples relevant lights with a fixed per-pixel ray budget. It supports large numbers of area lights and volumetric participation, but the finite sampling budget means quality depends on lighting complexity and sample/denoising behavior.

Reflection Captures provide approximate local environment data. Epic documents parallax/projection errors, static-capture limitations for dynamic objects and resolution limits. IBL is a stable environment term, not a substitute for visibility-aware dynamic transport.

### Reflections

UE5.9 composes SSR, Planar Reflections, Reflection Captures and Lumen according to the active rendering method. SSR is view-dependent and cannot recover off-screen surfaces. Planar Reflections render the scene again from the reflected viewpoint, giving accurate planar results at substantial cost. Reflection Captures approximate geometry and can leak across differing lighting regions.

### Weather and water

The Water System supplies spline-driven river/lake/ocean surfaces, meshing workflows, materials and gameplay integration such as ripples and wakes. This is a capable water authoring system; it is not by itself a claim that every surface is solved by a fully coupled fluid simulation. Weather must be evaluated as a coupled surface/volume problem, not as isolated rain sprites.

### Atmosphere

Volumetric Fog evaluates participating-media density and lighting in a camera-frustum-aligned voxel volume. It supports local volume materials and multiple light classes. Epic documents temporal reprojection artifacts such as trails from fast-changing lights and undersampling when view distance grows without sufficient depth slices.

## 2. Our target: reference-oriented rendering, not feature-name parity

A feature is not graphically superior merely because it exists or runs faster. The target is to reduce visible error against a converged reference image and reproduce phenomena captured by that reference, including multiple-bounce transport, visibility, off-screen reflection content and coupled water/atmosphere interactions.

### A. Lighting / GI / IBL / Clustered Lighting

1. **Radiometric HDR contract:** scene-linear radiance, documented light units, explicit exposure, multiple-scattering energy handling and no early clamp. Preserve semantics in WGSL and GLSL ES 3.00.
2. **Multiple-scattering microfacet BRDF:** GGX with height-correlated masking-shadowing, Fresnel and energy compensation for inter-reflection within rough microfacets. Extend with anisotropy, clear coat and area-light integration while preserving energy conservation.
3. **Lossless clustered assignment:** logarithmic-Z clusters with conservative projected light bounds, CSR offset/index lists and no per-cluster truncation. WebGPU consumes storage buffers; WebGL2 consumes equivalent float textures/texelFetch. Spot-cone and BRDF evaluation belongs in the shading stage.
4. **Area emitters:** integrate finite emitter shape and radiance over visible solid angle using LTC or stochastic integration with a converged/reference mode.
5. **Dynamic indirect light:** scene acceleration structure and multiple-bounce radiance transport. Long-term target: spatiotemporal reservoir sampling plus a world-space radiance cache/probe hierarchy, visibility-aware updates and explicit cache invalidation for moving geometry/lights. Provide a high-sample reference mode to measure bias and denoising error.
6. **IBL:** spherical-harmonic diffuse irradiance plus solid-angle-correct specular prefiltering, BRDF integration, roughness-aware multi-scattering energy compensation and local probes with box/parallax correction. Keep environment IBL as fallback for rays with no valid hit.

### B. Reflections

1. **Hierarchical stochastic SSR:** traverse a min/max depth hierarchy, refine ray hits, sample a roughness-aware cone and temporally accumulate with disocclusion rejection. SSR is not a complete visibility source.
2. **World-space ray fallback:** trace a BVH for off-screen and occluded content. Primary, GI and reflection rays must use the same geometry/material representation.
3. **Planar captures:** reflected-camera rendering with oblique clip planes, correct winding, independent capture scheduling and HDR pre-tone-map composition. This is a specialized accurate path for planes, not a universal reflection system.
4. **Reflection probes:** parallax-corrected local OBB and global environment probes, with radiance/visibility metadata, overlap weighting, temporal updates and stable transitions. Blend SSR, world-space hits, planar results, probes and IBL by confidence and physical validity.

### C. Weather / water

1. **Coupled rain-to-surface transport:** precipitation flux updates wetness and a shallow-water film/height field; flow follows gravity, surface slope and permeability; evaporation/drainage conserve the expected water budget.
2. **Multi-scale waves:** long-wave spectral ocean components plus short-wave stochastic ripples; displacement and analytic derivatives feed normals, reflections and foam consistently.
3. **Impact response:** raindrop impacts inject impulses into the surface field and generate splash crowns, secondary droplets and capillary waves. Do not model every interaction as a decorative billboard.
4. **Optical water:** Fresnel, Beer-Lambert absorption, wavelength-dependent scattering, thin-film interference where applicable, depth-aware refraction, caustic transport and film-driven roughness variation.
5. **Droplets:** approximate adhesion, gravity, coalescence and airflow on vehicle glass/body surfaces; use the same droplets for refraction, lensing, normals and motion.

### D. Atmosphere

1. **Participating media:** explicit extinction, single/multiple scattering, Rayleigh/Mie/Henyey-Greenstein phase functions and HDR radiance integration.
2. **Shadowed volumetrics:** inject direct and indirect lighting into a 3D froxel field, include volumetric shadow visibility and integrate transmittance front-to-back per pixel.
3. **Temporal stability:** motion/depth reprojection with history validation; disocclusion, density changes and fast lights reject stale history instead of producing trails.
4. **Local media:** compose height fog, local density volumes, mist and smoke in one coefficient field, avoiding inconsistent independent fog layers.

## 3. Quality acceptance and comparison protocol

- Compare identical camera paths, geometry, materials, textures, lights, weather state, output resolution, color space, tone mapper and exposure.
- Compare against a converged offline path-traced reference where possible; report linear-HDR RMSE/relative luminance error, perceptual color error after display transform and blinded expert image review.
- Include indoor multi-bounce, dense emissive night city, glossy metallic vehicles, wet asphalt with off-screen emitters, planar water, moving lights in fog, camera cuts/disocclusion and high-frequency rain/water impacts.
- Do not count FPS, GPU milliseconds, memory, upscaling, lower resolution, denoising aggressiveness or dynamic quality reduction as a graphics-quality win.
- A claim that this engine visually exceeds UE5 requires same-condition output captures and a documented comparison. Repository unit tests and shader-contract tests verify implementation correctness, not final perceptual superiority.

## 4. Current implementation state (branch head: CI-verified follow-up)

### Integrated in both renderers

**Clustered direct lighting**
- A deterministic logarithmic-Z CPU builder creates conservative projected cluster bounds and CSR offset/index lists.
- No per-cluster light count is truncated. All valid intersecting point/spot lights remain in the list.
- WebGPU consumes the lists from read-only storage buffers; WebGL2 consumes the same records from R32F/RG32UI/R32UI textures using integer texel fetches.
- WebGPU storage and WebGL2 texture API limits are checked explicitly and fail closed rather than dropping lights.
- This is clustered direct-light assignment, not a completed area-light/LTC or multi-bounce GI system.

**Volumetric atmosphere**
- Both WGSL and GLSL integrate a height-dependent participating medium along the view ray using 32 integration segments, Beer–Lambert transmittance and a Henyey–Greenstein phase function.
- Directional in-scattering uses cascaded directional-shadow visibility; environment-top/bottom radiance contributes an ambient term.
- Current implementation is single-scattering view-ray integration. It is not yet a temporally accumulated froxel volume and does not implement local density volumes, multiple scattering, point/spot volumetric shadow injection or dedicated light shafts.

**Rain-driven water-surface response**
- A deterministic periodic damped shallow-water field uses a fixed-step wave equation with an explicit CFL stability check.
- Seeded stochastic rainfall impulses are injected into the field; the height gradient is sampled in both renderers and perturbs wet-surface shading normals.
- WebGPU samples R32F with integer texture loads; WebGL2 samples the same R32F field with integer texel fetches.
- This is a shallow-water surface approximation, not a coupled nonlinear fluid solver. It does not yet transport foam/runoff, deform mesh geometry, or create individual splash particles matched to each rendered raindrop.

**Existing reflection base**
- Depth-buffer SSR with hit refinement and confidence blending remains integrated with environment IBL fallback.
- The current SSR path does not yet have a hierarchical Z traversal or temporal history.

### Not yet implemented to the required quality bar
- Multiple-bounce dynamic GI / a scene-wide radiance cache and reference path tracer.
- Finite area-light integration (LTC or converged stochastic integration) and local-light shadowing.
- Hi-Z SSR, temporal accumulation and robust disocclusion rejection.
- Actual Planar Reflection capture passes and local Reflection Probe cubemaps with box/parallax correction.
- Multi-scale optical water with depth-aware refraction/absorption, foam transport, splashes, droplets and geometric displacement.
- Local volumetric media, temporally validated froxel history, multiple scattering and light shafts.

### Automated validation status
- Latest confirmed GitHub Actions run: **61 tests passed, 0 failed**.
- Tests cover deterministic CPU algorithms, clustered light membership/overflow boundaries, backend resource and shader-source contracts, volumetric integration source contracts, shallow-water numerical stability and the shared water-texture path.
- These tests do not establish runtime GPU shader compilation or perceptual superiority over UE5. No such superiority claim is made until same-condition captures are produced and compared against a converged reference.


## 5. Rendering frontier audit — 2026-12-25

This audit distinguishes implemented shader mathematics from a complete renderer feature. A helper, uniform, texture allocation or shader branch alone is not counted as completion.

| Requested capability | Current verified code state | Remaining completion work |
|---|---|---|
| Multiple-scattering GGX | A multiple-scattering energy-compensation term is present in the direct-light BRDF in WGSL and GLSL. | Verify its normalization against a numerical hemispherical reference; apply consistent compensation to all IBL and area-light paths; test grazing angles and high metallic/low roughness cases. |
| LTC area lights | Not implemented. | Generate and license/provenance-track fitted LTC matrix and amplitude LUTs; implement polygon horizon clipping and edge integration; connect rectangular emitters and material BRDF to both backends; validate against high-sample integration. |
| Multiple-bounce GI | Not implemented. | Build a world-space radiance cache with visibility-aware updates, multi-bounce energy transport, disocclusion handling and a converged reference comparison. |
| Hi-Z SSR | Implemented in WebGPU and WebGL2: hierarchical depth construction and mip traversal exist. | Validate conservative depth reduction, odd/non-power-of-two dimensions, edge padding, thickness, and missed-hit behavior against a ray-traced reference. |
| Temporal SSR | Implemented in both backends with previous view-projection, history color/depth and depth agreement. | Add robust normal/roughness/material disocclusion tests, camera cuts, object motion rejection, neighborhood clamping and confidence-aware history validation. |
| Planar Reflection capture | Real mirrored-camera capture pass is implemented in WebGL2, including clip-plane discard and reflected culling. | Implement equivalent WebGPU capture, separate capture resources and correct per-capture clustered-light data; test multiple planes, resize, clipping and recursion prevention. |
| Reflection Probe box projection | Box-projection math exists in CPU and both shader paths. | Current render path exposes a single probe descriptor and reuses the global environment cubemap; add independently captured/stored probe cubemaps, multiple-probe selection/blending, mip handling and per-probe validity. |
| Water refraction / absorption | Screen-space refraction offset and depth-difference Beer–Lambert absorption are present in both post paths. | Validate foreground rejection, disocclusion, depth discontinuities, total internal reflection handling and physically meaningful thickness/IOR inputs. |
| Water foam / splashes / rain coupling | Shallow-water field, foam evolution, rain particle impact events and splash geometry are connected in the renderer. | Add foam advection/decay validation, splash-to-impact visual coherence, droplets on camera/vehicles/surfaces and robust non-periodic scene-boundary handling. |
| Froxel volume / temporal reprojection | Not implemented; current atmosphere is a 32-segment per-fragment single-scattering view-ray integration. | Add 3D froxel injection/integration, history reprojection with depth/volume rejection, camera-cut invalidation and stable compositing in both backends. |
| Multiple scattering atmosphere | Not implemented. | Add energy-conserving multi-scattering approximation or precomputed transport, validated against high-sample volumetric reference. |
| Point/Spot volumetric shadows | Not implemented. | Add local-light shadow representations and inject visibility into volumetric transport; point-light cube shadows and spot projections require separate resource and filtering paths. |
| Light Shafts | Not implemented as a distinct transport/post effect. | Add physically grounded volumetric source integration and temporal stability rather than a screen-space radial-blur substitute. |

### Validation
- The latest GitHub Actions run after correcting the mirrored-camera expectation passed **73/73 tests**.
- The corrected test now expects a camera above the reflecting plane looking downward to mirror below the plane and look upward; the previous assertion had the reflected forward direction reversed.
- Repository tests do not replace real GPU shader compilation or reference-image comparison. The renderer feature-completion policy remains repository-level automated validation; physical-device testing is optional.


## Follow-up implementation checkpoint — 2026-12-25

The branch has moved beyond the earlier audit snapshot:

- WebGPU and WebGL2 planar-reflection capture paths are present, with capture-specific view state and separate capture targets.
- Reflection probes use independent prefiltered cubemap array layers, per-probe influence bounds, Box Projection and multi-probe blending in both backends.
- LTC rectangular area lights use fitted 64×64 matrix/amplitude tables, horizon clipping and analytic edge integration in WGSL and GLSL.
- WebGPU now injects and integrates a 3D froxel volume (8×8 screen tiles, 64 logarithmic depth slices), with cascaded directional visibility, clustered Point/Spot scattering, screen-space light-path occlusion, temporal reprojection/depth rejection, camera-cut rejection and a bounded three-order multiple-scattering phase approximation.
- WebGL2 does not yet have the matching froxel volume path; it still uses the legacy view-ray volumetric implementation.
- Water foam advection follows surface flow and wind. Individual rain particles now emit water impacts only when their world-space trajectories cross the sampled water surface; camera teleports suppress false crossings. Impacts feed the existing shallow-water and splash paths.
- World-space Radiance Cache / multiple-bounce GI and dedicated water/vehicle droplet materials are still not implemented. Dedicated light-space Point/Spot volumetric shadow maps and Light Shafts also remain open.

The automated suite passed at commit `5da1adff01587b5856f5d515f5cc0af34938a061`: **102 passed, 0 failed**. This is repository-level validation, not a claim of runtime GPU shader compilation or perceptual superiority.


## Verified implementation checkpoint — 2026-12-25

The current branch supersedes the earlier audit snapshot above:

- **Froxel Volume:** WebGPU and WebGL2 both have dedicated 3D RGBA16F froxel volumes, fixed 8-pixel XY tiles and 64 logarithmic depth slices. Both paths inject clustered Point/Spot lights, apply directional CSM visibility, integrate Beer–Lambert transmittance, reproject temporally with depth rejection and reject camera cuts. Both now use a bounded three-order multiple-scattering phase driven by explicit `scene.fogScatteringAlbedo`.
- **World-space Radiance Cache:** the CPU cache now accumulates all bounce orders, exports indirect irradiance in a fixed 32³ volume, rejects cells outside that volume rather than dropping them, and is updated through the renderer API. WebGPU and WebGL2 sample the volume in their PBR diffuse lighting paths. Renderer integration requires a caller-provided visibility callback and surface samples with direct incident irradiance.
- **Water optics:** both backends have explicit water-droplet material flags, depth-aware foreground rejection and Beer–Lambert transmission weighted by thickness confidence and Fresnel. A fixed-capacity droplet system supports surface-resolved motion, gravity detachment, volume-conserving merges and localized water impacts. Rain-particle crossings, shallow-water propagation, wind/surface-flow foam advection and splash generation remain connected.
- **Scope boundaries:** local volumetric light visibility is currently screen-space, not dedicated point/spot shadow maps. The radiance cache update is CPU-side and its surface-sample/visibility providers are application responsibilities. Water is a 2D shallow-water solver, not a full 3D fluid solver. These distinctions are intentional and are not represented as completed capabilities.
- **Validation:** GitHub Actions passed **124/124 tests** at commit `94da61e7240a9a7593db401b9d281d425d991a30`. Subsequent renderer-disposal cleanup and documentation updates require their own CI result before being marked validated. Automated tests validate deterministic CPU behavior and source/resource contracts; they do not prove runtime GPU compilation or image-quality superiority.


## Final integration checkpoint — 2026-12-25

The latest branch head `390eeb28a74b46b503243484dcd06b2dce49bff8` passed **127/127 automated tests**.

Additional hardening after the preceding checkpoint:
- Froxel temporal history is now rejected when projection parameters change, in addition to translation, rotation and depth-disocclusion checks, on both backends.
- Radiance transport visibility links are precomputed once per cache update and reused across bounce orders, avoiding repeated scene visibility queries for every bounce.
- CPU irradiance queries require visibility input; cache-volume export and both backend upload paths reject values outside RGBA16F range.
- Renderer disposal clears the water-droplet and Radiance Cache simulation state.
- Water refraction contracts include foreground-depth rejection, thin-droplet thickness confidence and water-IOR Fresnel weighting.

The 127 passing tests cover deterministic CPU transport, water droplet motion/merging/collision, volume export bounds and overflow, plus source/resource contracts for WebGPU and WebGL2. They do not constitute a runtime GPU shader compilation or visual reference-image comparison.
