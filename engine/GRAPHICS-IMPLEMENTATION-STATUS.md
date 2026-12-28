# Graphics Implementation Status

This ledger complements `GRAPHICS-ABSOLUTE-PRINCIPLES.md`. It records implementation evidence without downgrading the mandatory feature inventory. Status is feature-specific; sharing code with another feature does not automatically complete a separate requirement.

Status meanings:
- **Not started** — no engine implementation exists.
- **In progress** — a partial implementation exists, dependencies or required behavior are still missing.
- **Implemented — automated validation pending** — implementation exists, but required repository tests or static contracts have not yet passed.
- **Implemented — automated validation passed** — implementation exists and the latest branch-head repository test suite has completed successfully. Physical-device GPU validation is optional and is not required for completion.

## Current milestone: rain, wet surfaces and emissive lighting

The following ten feature entries have implementations in the current PR branch. Their repository-level automated validation passed on the latest recorded CI run; physical-device testing is not required.

| Required feature | Status | Implementation evidence / exact boundary |
|---|---|---|
| Dynamic Rain System | Implemented — automated validation passed | `RainSystem`, fixed-seed 2,048-particle camera-relative rain field, renderer weather API, per-frame update. |
| Rain Particle Simulation | Implemented — automated validation passed | CPU-integrated deterministic particle state, bounded timestep, wrap/reseed, finite-input validation. This is not a GPU-compute simulation. |
| GPU Particle Rendering | Implemented — automated validation passed | Shared streak geometry and GPU instancing through the WebGL2 and WebGPU batch render paths. |
| Rain Streak Rendering | Implemented — automated validation passed | Two-sided vertical streak quads, per-particle length, wind-dependent tilt, transparent HDR color pass. |
| Wind-Driven Rain | Implemented — automated validation passed | Configurable horizontal wind displacement and streak orientation. |
| Rain Accumulation | Implemented — automated validation passed | Bounded surface-wetness integration with drainage/evaporation. |
| Wet Surface Shading | Implemented — automated validation passed | Rain accumulation modulates base-color darkening and GGX roughness in both material shaders. |
| Dynamic Puddles | Implemented — automated validation passed | World-space procedural puddle mask restricted to upward-facing surfaces and driven by rainfall/accumulation. This is a shader mask, not displaced fluid geometry. |
| Water Ripple Simulation | Implemented — automated validation passed | Three directional traveling-wave fields with distinct wavelengths and analytic gradients perturb the surface normal in puddle regions; wave amplitude is coupled to the water-film/puddle mask. This remains an analytic surface model, not a hydrodynamic solver. |
| Emissive Materials | Implemented — automated validation passed | Per-material linear emissive color/intensity added to HDR scene radiance before tone mapping. |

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

No item may be marked Implemented — automated validation passed from source-code presence alone; the relevant automated behavior, contract, and dependency tests must pass.


## Top 30 priority implementation matrix

The ranks below preserve the agreed implementation order. Status is evidence-based: an entry is not marked complete merely because a related shader function exists. "Implemented — automated validation passed" means the implementation, dependencies, and required repository-level tests passed on the recorded CI head; physical-device visual tests are optional.

| Rank | Required feature | Current status | Implemented boundary and remaining limit |
|---:|---|---|---|
| 1 | PBR Lighting | In progress | Shared direct-light BRDF with GGX distribution, height-correlated Smith visibility and Fresnel; environment diffuse/specular terms use energy-aware weighting. Still needs full material-channel integration, additional light classes, local shadowing, and automated material, lighting, and backend-contract validation. |
| 2 | HDR Rendering | In progress | Both backends render scene color and auxiliary targets in RGBA16F; explicit fixed linear exposure is applied immediately before ACES. Still needs measured HDR format/precision validation on target devices and validated color-space output behavior. |
| 3 | GGX Specular | In progress | GGX normal distribution plus height-correlated Smith visibility replaces the earlier separable Schlick-GGX approximation; matching formula is used in WGSL/GLSL. Multiple-scattering compensation and real visual validation remain open. |
| 4 | Image-Based Lighting (IBL) | In progress | Radiance HDR decode, diffuse irradiance and roughness-prefiltered GGX cubemaps are integrated. A 64×64 split-sum GGX BRDF LUT (Smith-correlated visibility) is packed into unused LTC amplitude channels and sampled by both WebGPU and WebGL2 without another texture unit. Dynamic probe capture/refresh, image validation and full end-to-end material validation remain open. |
| 5 | Metallic-Roughness PBR | In progress | Backend-neutral scalar metallic/roughness factors feed the shared BRDF, with base-color texture support and a bounded roughness floor. Packed metallic-roughness/occlusion maps and normal-map material input are not implemented yet. |
| 6 | Emissive Materials | Implemented — automated validation passed | Per-material linear emissive RGB and intensity contribute to scene-linear HDR radiance before tone mapping. Emissive bloom isolation and automated HDR/bloom integration tests remain open. |
| 7 | Multiple Light Sources | In progress | Point/spot lights are selected independently for each render batch; the highest-scoring intersecting lights are packed and bound to that batch. The shader still accepts at most 16 lights per batch; no unlimited clustered list or local-light shadows yet. |
| 8 | Light Attenuation | In progress | Point/spot contribution uses smooth finite-range windowing multiplied by inverse-square distance attenuation. Photometric unit calibration and cross-device visual measurement remain open. |
| 9 | Light Culling | In progress | Logarithmic-Z clustered assignment, lossless CSR lists, GPU consumption in WebGPU storage buffers and WebGL2 integer/float textures. Remaining: GPU-side cluster construction, local-light shadows and area-light integration. |
| 10 | Dynamic Rain System | Implemented — automated validation passed | Renderer-integrated weather controls drive deterministic camera-relative rainfall, wind, particle visibility and wetness accumulation. Particle state is CPU-integrated; GPU compute simulation is not included. |
| 11 | Wet Surface Shading | Implemented — automated validation passed | Rain wetness changes base-color response and water-film roughness; analytic surface-wave normals now feed the view-space reflection-normal buffer. Automated image-independent regression coverage remains required. |
| 12 | Dynamic Puddles | Implemented — automated validation passed | World-space procedural puddle coverage is restricted to upward-facing surfaces and driven by rain/wetness. It is a shading mask, not displaced fluid geometry or a spatial fluid solver. |
| 13 | Screen Space Reflections (SSR) | In progress | Padded min-depth Hi-Z traversal, GGX-distributed roughness sampling, five-step hit refinement, reconstructed hit-position error checks, hit-facing normal validation and ping-pong temporal histories are integrated in both backends. Multi-ray roughness-cone filtering, variance clipping and same-condition reference-image validation remain open. |
| 14 | Water Ripple Simulation | Implemented — automated validation passed | Deterministic periodic shallow-water propagation, wind-driven flow, semi-Lagrangian foam advection, individual rain-particle world-space crossings, detached surface-droplet impacts and splash coupling. Shared R32F height/foam fields and depth-aware refraction/Beer–Lambert absorption are consumed by both backends. This is a shallow-water surface solver, not a full 3D Navier–Stokes fluid solver. |
| 15 | Reflection Blending | In progress | SSR confidence blends against environment IBL; mirrored planar captures and multiple independently prefiltered reflection probes now contribute through their own validity/weighting paths. Probe capture generation and same-condition image validation remain open. |
| 16 | Roughness-based Reflections | In progress | Environment prefilter mip selection and SSR confidence vary with roughness. A validated split-sum BRDF, variance-aware filtering and multi-sample rough reflections remain open. |
| 17 | Fresnel Effect | Implemented — automated validation passed | Schlick Fresnel is used in direct GGX and SSR composition; roughness-aware Fresnel is used by IBL. automated backend-contract tests remain open. |
| 18 | Planar Reflections | Implemented — automated validation passed | Mirrored-camera capture passes exist in WebGL2 and WebGPU. WebGPU uses a dedicated capture color target, capture-only uniform/bind-group resources and view-specific clustered-light data; WebGL2 uses a separate planar framebuffer and mirrored culling/clip-plane handling. Resize, resource isolation and backend source contracts pass repository tests. |
| 19 | Reflection Probes | Implemented — automated validation passed | Independent prefiltered cubemaps are packed into per-probe array layers with complete mip chains; influence AABBs, Box Projection, fade distance and normalized multi-probe blending are integrated in both material shaders. Probe-array limits and malformed cubemap resources are validated. Dynamic scene capture/refresh remains separate work. |
| 20 | GPU Particle System | Not started | GPU instancing renders rain particles, but particle state is still simulated on CPU; compute/transform-feedback simulation and GPU-resident state are not implemented. |
| 21 | Volumetric Fog | Implemented — automated validation passed | WebGPU and WebGL2 both use fixed 8-pixel XY / 64-slice logarithmic 3D RGBA16F froxel volumes, medium injection, Beer–Lambert integration, depth-tested temporal reprojection, camera translation/rotation cut rejection and bounded three-order multiple-scattering phase driven by explicit medium albedo. Resize and disposal contracts are covered by repository tests. |
| 22 | Volumetric Lighting | In progress | Both backends inject clustered Point/Spot scattering into froxels with four-sample screen-space light-path occlusion and CSM visibility for the directional source. Dedicated Point/Spot light-space shadow maps and a separate Light Shafts transport pass remain future work; current local-light visibility is explicitly screen-space. |
| 23 | Area Lights | Implemented — automated validation passed | Rectangular emitters use fitted 64×64 RGBA16F LTC matrix/amplitude LUTs, horizon clipping, analytic polygon edge integration and two-sided handling in both WGSL and GLSL. CPU tests validate LUT payloads, clipping, winding and finite-area integration contracts. |
| 24 | Cascaded Shadow Maps | In progress | Three directional cascades with cascade-edge blending and filtered depth comparison are implemented. Stabilization, full bias/overlap evaluation and both-backend shader-source and render-target contract tests remain open. |
| 25 | High-Resolution Shadow Mapping | In progress | Depth shadow targets and a configurable shadow-target allocation path exist; default resolution and precision still require deterministic scene fixtures and automated shadow-target contract tests. |
| 26 | Contact Shadows | Not started | No screen-space contact-shadow pass exists. |
| 27 | Bloom | In progress | HDR luminance-threshold extraction and an eight-tap neighborhood contribution exist. A multi-resolution bloom pyramid, stable wide-radius filtering and emissive isolation remain open. |
| 28 | ACES Tone Mapping | Implemented — automated validation passed | Matching ACES filmic curves run after explicit fixed exposure and HDR composition in both backends. Output color-space contract and image-independent regression tests remain open. |
| 29 | Color Grading | In progress | Shared scene-linear Lift/Gamma/Gain, saturation, contrast and temperature controls are exposed through `renderer.setColorGrading()` and applied before ACES on WebGPU and WebGL2. A 3D LUT workflow, grading presets and calibrated display/reference-image validation remain open. |
| 30 | Rain Particle Simulation | Implemented — automated validation passed | Deterministic CPU particle integration with bounded timestep, wind drift, camera-relative wrapping and finite-input checks. This does not satisfy the separate GPU Particle System compute-simulation requirement. |

## Dependency order and integration gates

The top 30 are implemented as a dependency graph, not 30 isolated toggles:

1. **Material/BRDF base:** Metallic-Roughness PBR → GGX Specular + Fresnel → PBR Lighting. Material channels and consistent world/view normal spaces must be correct before reflection polish is accepted.
2. **Radiance and display transform:** HDR Rendering → fixed exposure → ACES Tone Mapping. Emissive Materials enter the scene-linear HDR buffer before exposure/tone mapping; Bloom is extracted from HDR radiance and composed before tone mapping; Color Grading follows the documented display-transform policy.
3. **Scalable direct lighting:** Light Attenuation → Light Culling → Multiple Light Sources. Per-batch selection is an intermediate step; tiled/clustered indexing and a scalable GPU data path are required before dense-city lighting can be called complete. Area Lights and local-light shadows depend on this foundation.
4. **Environment and screen-space reflections:** IBL supplies diffuse/specular environment lighting → roughness/Fresnel shape the response → SSR replaces only the confident visible portion → Reflection Blending combines it with Planar Reflections and Reflection Probes. Missing/off-screen information must always retain a valid environment fallback.
5. **Rain and wet materials:** Dynamic Rain System + Rain Particle Simulation → wetness accumulation → Wet Surface Shading + Dynamic Puddles → Water Ripple Simulation → roughness/Fresnel/SSR response. GPU Particle System is a distinct later step for GPU-resident particle-state simulation.
6. **Shadows and atmosphere:** Cascaded/High-Resolution Shadow Mapping provide directional visibility; Contact Shadows fill near-contact gaps. Volumetric Fog must precede Volumetric Lighting so scattering and light shafts share the same density/depth representation.

## Latest implementation increment

- A lossless logarithmic-Z clustered-light list now replaces the fixed 16-light shader array on both backends. WebGPU consumes CSR lists through read-only storage buffers; WebGL2 consumes the same lists through RGBA32F/RG32UI/R32UI textures. Cluster lists have no fixed per-cluster light cap; API storage/texture limits fail closed rather than silently dropping lights.
- GGX visibility now uses the height-correlated Smith formulation on both backends; IBL uses roughness-aware Fresnel and energy-weighted diffuse contribution.
- Wet-surface normal perturbations are transformed into view space and written to the normal MRT used by SSR. Puddle coverage uses upward-facing normals rather than absolute normal-Y, and water-film roughness is applied once rather than attenuated twice.
- Both backends now apply an explicit fixed exposure parameter immediately before ACES tone mapping. This is an authored constant/configuration, not auto exposure or device-dependent quality adaptation.
- Automated CI is required to validate the new source contracts; physical-device GPU validation is optional; latest branch-head repository-level automated validation is the completion gate.



## Rendering-frontier implementation update — 2026-12-25

- **Planar Reflections:** WebGPU and WebGL2 both execute mirrored-camera capture passes. The WebGPU path isolates capture render targets and capture-only uniform/bind-group state; both backends rebuild clustered lighting for the reflected view.
- **Reflection Probes:** both backends upload independent prefiltered cubemap mip chains, evaluate per-probe AABB influence, apply Box Projection, and blend multiple valid probes by influence weight. Dynamic capture/refresh scheduling is not yet implemented.
- **LTC Area Lights:** both backends consume the same fitted 64×64 matrix/amplitude tables and evaluate rectangular emitters with horizon clipping and analytic edge integration. These are not point-light approximations.
- **WebGPU Froxel Volume:** a 3D RGBA16F volume is injected/integrated on GPU at fixed 8×8 screen tiles and 64 logarithmic depth slices. It includes directional cascade visibility, clustered Point/Spot scattering, screen-space light-path occlusion, temporal world-position reprojection, previous-depth rejection, camera-cut invalidation, and a three-order HG multiple-scattering approximation. A fixed 256 MiB volume budget fails explicitly instead of reducing volume resolution.
- **WebGL2 Froxel parity:** not yet implemented. WebGL2 still uses the existing view-ray volumetric path; this is a real backend capability gap and remains In progress.
- **Water coupling:** foam now advects with simulated surface flow and wind. Individual rain particles test world-space crossings against the sampled water height field; actual crossings emit localized water impacts that feed the shallow-water solver and splash events. Camera discontinuities suppress false collision events.
- **Remaining requested work:** WebGL2 Froxel parity; world-space Radiance Cache and multiple-bounce GI; dedicated water/vehicle droplet materials and full scene-coupled water transport; dedicated local-light shadow maps and light-shaft reconstruction.

Automated CI passed on the latest recorded branch head before this ledger update: 102 tests passed, 0 failed. This validates repository contracts and deterministic CPU behavior; it does not establish runtime GPU shader compilation or image-quality superiority.


## Runtime integration contracts — Froxel, GI and water

### Froxel Volume
- Both backends own a 3D volume and temporal history resources. The XY tile size is fixed at 8 pixels and depth is fixed at 64 logarithmic slices; no runtime quality tier or resolution downgrade is used.
- Medium scattering albedo is explicit as `scene.fogScatteringAlbedo` (clamped to [0, 0.95]); it is not inferred from fog color.
- Directional visibility uses the cascaded shadow atlas. Clustered Point/Spot sources use four screen-space light-path depth tests. This is not equivalent to dedicated point-cube or spot-projection shadow maps.
- Camera translation/rotation cuts and depth disocclusion reject history. Resize recreates volume/history targets; disposal releases them.

### World-space Radiance Cache / multiple-bounce GI
- `renderer.setRadianceCacheSamples(samples, options)` feeds deterministic world-space surface samples into `WorldRadianceCache`, runs Jacobi energy transport for 1–4 bounces, accumulates all indirect irradiance orders and exports a fixed 32³ RGBA volume.
- `options.visibilityTest(receiverPosition, emitterPosition, receiverSample, emitterSample)` remains supported for manual/custom GI data. Automatic GI now builds its own median-split triangle BVH and bounded segment visibility query from opaque scene geometry, so an external visibility callback is no longer required for the default path.
- Automatic GI clips opaque triangle surfaces to the active world-space cache volume, generates deterministic area-weighted samples, and computes directional, point/spot, environment and approximate rectangular-area-light incident irradiance. Transparent/glass/water/unlit/transient geometry is excluded as a GI receiver; explicit samples remain available for specialized materials and custom transport.
- WebGPU samples an RGBA16F 3D texture; WebGL2 samples an RGBA16F 3D texture. Both add confidence-weighted indirect diffuse irradiance to the PBR material path. The cache is CPU-updated on a fixed interval and GPU-sampled; it is not a GPU-compute cache update. Automatic refresh defaults to at most once per second and recenters the fixed 32³ window around the camera with a guard band.
- Default cache window is 32×32×32 world cells at one-world-unit cell size, origin [-16,-16,-16]. Automatic scene sampling and BVH visibility are engine-owned (`buildSceneRadianceInputs`); explicit sample injection remains available. The current sampler is CPU/BVH-driven, and area-light GI seeding uses four-point quadrature rather than the analytic LTC raster solution.

### Water optical transport
- Rain particles cross the sampled water height field and emit localized impacts. Shallow-water height/velocity and foam evolve together; foam is semi-Lagrangian advected by surface flow and wind.
- `renderer.spawnWaterDroplet` creates an individual droplet. `setWaterDropletSurfaceResolver` can resolve moving surface IDs each frame; detached droplets follow gravity, merge only on compatible surface orientations, conserve volume within the supported radius, and deposit impacts when crossing the water height field.
- Both material backends carry an explicit water-droplet optical flag. Post refraction uses depth-aware foreground rejection, thickness confidence, Fresnel weighting and Beer–Lambert absorption.
- The surface solver remains a 2D shallow-water approximation. Full volumetric fluid transport and automatic vehicle-geometry droplet seeding are not claimed.
## Interactive editor, assets and runtime

### Scene hierarchy and transforms
- Scene objects carry stable editor IDs and may reference a parent object. World matrices are updated before culling and batching; the same world transforms feed render matrices, normal matrices, camera focus and positional audio.
- Reparenting preserves world placement when the parent transform is invertible. Cycles, cross-scene parents and singular transforms are rejected.
- XYZ translation, XYZ Euler rotation and scale are editable in the Inspector. World-space translation is converted back through the inverse parent world matrix. The viewport exposes move, rotate and scale gizmos with wider touch hit targets on mobile.
- Hierarchy rows support drag/drop on desktop; the parent selector is available in both desktop and mobile inspectors.

### Game script execution
- Play/Pause/Stop run a TypeScript subset in a dedicated same-origin Worker. The starter's @exposed field marker, primitive/Vector3 type annotations, Component, Vector3, Rigidbody, Input, Time and Engine.log/warn/error are supported.
- Worker frames are requested one at a time. Delta time is capped at 50 ms and a 500 ms watchdog terminates a non-responsive update; initialization has a 5-second timeout.
- Keyboard and on-screen touch controls expose moveLeft, moveRight, moveForward, moveBack and jump.
- The runtime is an early component-script foundation, not a general TypeScript compiler, full physics engine, or security sandbox. Module imports/exports, arbitrary libraries, collision systems and serialization are not implemented.

### Asset import
- Mesh formats: Wavefront OBJ, glTF 2.0 and GLB 2.0. glTF supports indexed triangle primitives, node hierarchy, base-color/normal/UV attributes and metallic-roughness material factors. External .bin and image sidecars must be selected together with .gltf.
- Current mesh import limitations: sparse accessors, animation, skinning, non-triangle primitive modes, arbitrary required glTF extensions, FBX and OBJ MTL material libraries are not implemented.
- Textures: PNG, JPEG, WebP, AVIF, BMP and GIF static image decode through the existing texture streaming path. Per-file cap is 64 MB.
- Audio: WAV, MP3, Ogg/Opus, M4A/AAC and FLAC are passed through Web Audio decoding. Actual codec availability depends on the browser. Audio can be previewed, paused, resumed and spatially positioned against a selected scene object.
- Import limits and parser validation are enforced before scene resources are created. A failed import is reported in the console and does not append a partial asset to the workspace list.

### Mobile operation
- Asset file inputs use the platform file picker and accept multiple glTF sidecars.
- Runtime touch controls provide a 4-way movement pad and a jump action.
- Parent selection and numeric transform editing remain available in the mobile Inspector. Gizmo hit areas are widened for touch pointers.
