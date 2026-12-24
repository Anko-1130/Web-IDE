# Native Web IDE Renderer

**Normative contract:** [`GRAPHICS-ABSOLUTE-PRINCIPLES.md`](./GRAPHICS-ABSOLUTE-PRINCIPLES.md) defines the permanent A–H graphics requirements and complete mandatory feature inventory. [`GRAPHICS-IMPLEMENTATION-STATUS.md`](./GRAPHICS-IMPLEMENTATION-STATUS.md) records implementation evidence and GPU-validation status. Renderer changes must preserve both documents.

The renderer is an independent browser-native implementation. It does not import or wrap Three.js. On page load it attempts WebGPU first and adopts it only after adapter, device, shader and pipeline initialization succeed; otherwise it replaces the canvas and initializes WebGL2. Device loss triggers a one-way recovery to WebGL2 for that session. WebGL2 context loss attempts WebGPU. The user does not select a quality tier or rendering backend. Both backends share scene data, packed geometry, batch descriptions, camera policy and fixed visual settings.

## Implemented render path

1. A scene update applies conservative camera-frustum visibility while retaining each object’s authored geometry at every distance.
2. Opaque objects are grouped by geometry and exact material signature. Ordinary transparent objects remain individually sortable; explicitly grouped overlays such as rain streaks use a shared transparent instancing group to avoid per-particle draw calls.
3. Each batch uploads one reusable instance stream containing model and inverse-transpose normal matrices.
4. Three texel-stabilized directional shadow cascades render into an atlas (WebGL2) or a depth-array texture (WebGPU). WebGL2 uploads each shadow batch’s instance stream once and reuses it across all three cascades. The material pass performs 3×3 PCF and blends cascade transitions.
5. The scene is shaded into HDR color plus view-normal/material and environment-specular MRTs. Directional light uses GGX/Smith/Fresnel and cascaded shadows; local point/spot lights use the same direct-light BRDF and smooth inverse-square range attenuation. Per-material emissive radiance is added before tone mapping, allowing HDR emitters to feed bloom.
6. A fullscreen composite traces bounded screen-space reflection rays against scene depth, confidence-fades edge/distance/roughness misses back to prefiltered environment specular, then applies depth-aware SSAO, threshold bloom, a lightweight depth-of-field blur and ACES tone mapping.

## Implemented capabilities

- Native WebGL2 GLSL ES 3.00 and native WebGPU WGSL backends, selected automatically at startup. WebGL2 requires `EXT_color_buffer_float`; it refuses an LDR fallback rather than silently clipping HDR highlights. RGBA16F targets remain linearly filterable using the WebGL2 format capability.
- Radiance RGBE .hdr decoding, including scanline RLE, with cubemap conversion.
- Cosine-weighted diffuse irradiance convolution and Hammersley/GGX importance-sampled specular prefilter mips.
- Import of HDR environment files directly from the Scene toolbar.
- Three cascaded directional shadow maps with stable light-space texel snapping, PCF filtering and split blending.
- Shared point/spot light packing and PBR direct-light evaluation in WebGL2 GLSL and WebGPU WGSL. The current first-stage shader list carries up to 16 valid local lights. Overflow is explicitly reported to the developer console; excess authored lights are not rendered until clustered/tiled light lists replace this bootstrap path. This is a documented current limitation, not a final lighting design.
- Opaque screen-space reflections from depth and octahedral view-normal MRTs, blended over existing HDR environment specular when ray confidence is high. SSR is screen-bounded by definition and cannot replace planar/local probes or IBL.
- GPU instancing and material batching for opaque objects; sorted ordinary transparent instances; group-instanced rain streaks with one transparent draw batch.
- Dynamic Rain System with 2,048 deterministic camera-relative particles by default. CPU simulation updates fall, wrap, wind drift and streak tilt; GPU instancing performs the particle geometry rasterization in both backends. Weather intensity is exposed through `renderer.setWeather({ rainIntensity, windX, windZ })`.
- Rain Accumulation tracks a bounded wetness state with drainage/evaporation. Wet Surface Shading darkens surfaces and reduces GGX roughness according to the accumulated wetness. A world-space procedural puddle mask and analytic animated ripple-normal perturbation provide Dynamic Puddles and Water Ripple Simulation on suitable upward-facing surfaces.
- Emissive Materials expose linear `emissiveColor` and `emissiveIntensity` per material; emissive energy remains in the HDR scene target before bloom and ACES tone mapping.
- Position/normal/UV vertex streams, inverse-transpose normal transforms, streamed base-color textures and mip chains.
- Bounded texture fetch/decode/upload concurrency, priority queueing, memory accounting and LRU eviction.
- Fixed, device-independent render settings: native viewport pixel density, fixed post-process parameters and a fixed 1024px shadow map. No runtime LOD or automatic render-resolution reduction.
- HDR intermediate color, depth-aware SSAO, bloom, depth-of-field approximation and final ACES/gamma output.
- Scene-hidden and tab-hidden render-loop suspension, plus deferred WebGPU buffer and texture retirement after queue completion.

## Frame-time and memory policy

Expensive asset work is not performed inside the animation callback. HDR conversion yields between scanline blocks; texture fetch/decode uses a bounded asynchronous queue; GPU mip generation is submitted as one command batch; IBL and material assets are uploaded before they become active. In-flight WebGPU buffers and textures are retired only after submitted queue work completes, including resize, cache eviction, buffer growth, pruning and backend disposal.

The renderer reuses instance streams, matrix scratch storage, batch maps, culling radii, cascade split storage and uniform storage. Opaque batches skip transparent-sort distance calculations; WebGL2 shadow instance uploads are shared across all cascades. Camera projection and cascade matrices are recalculated when camera, viewport aspect, light direction or shadow resolution changes, rather than on every frame. WebGL2 instance buffers grow geometrically and are updated with sub-buffer writes. Unused batch and geometry resources are pruned.

Visual settings and texture residency budget no longer branch on device class. The renderer does not reduce resolution or geometry detail when frame rate falls. Performance work is limited to eliminating redundant work, batching, culling objects outside the camera frustum, reusing allocations and scheduling resource retirement safely. This preserves renderer settings but cannot guarantee identical frame rate across different GPUs, browsers or thermal states.

## Current quality boundaries

The current post-process implementation is intentionally bounded: SSAO uses a small depth-neighborhood kernel, bloom uses a compact thresholded neighborhood, and DOF is a lightweight depth-based blur. This is not yet a multi-resolution cinematic bloom, temporally accumulated GTAO, or physically based bokeh. Rain particles are currently CPU-simulated and GPU-instanced; a true GPU-compute particle solver is not yet implemented. Puddles use a world-space procedural mask and water ripples use an analytic shader wave, not a hydrodynamic fluid solver.

HDR IBL prefiltering is CPU-generated in yielding chunks. The resulting cubemaps are cached on the active GPU backend, but a persistent cross-session derived-asset cache and worker-based conversion are not yet implemented. Texture streaming currently covers base-color maps; normal, metallic-roughness, emissive and occlusion maps still need their material channels and texture formats wired into the shader system.

GPU frame-time queries, automated GPU shader validation on representative browsers, mobile thermal soak tests, visual regression captures and comparative reference scenes are still required before making claims about stable frame pacing or high-end visual parity. The rain, wet-surface, puddle/ripple and emissive additions are marked implemented but not GPU-validated until both actual browser backends have been exercised. The new local-light and SSR code has CPU-side source-contract coverage only until it runs on real WebGPU and WebGL2 hardware. The current SSR marcher uses a fixed 32-step traversal plus 5-step refinement; hierarchical depth acceleration and temporal accumulation remain future work. The shader equations and post-process sampling parameters are aligned, but GPU-driver precision, texture filtering and framebuffer behavior can still create measurable differences. The CPU-side renderer submission metric does not represent full GPU execution time; FPS is measured from the animation loop.

## Architecture

- renderer.js: backend selection, camera, fixed render settings, frustum culling, texture manager and asset APIs.
- scene.js: default authored scene geometry and material data.
- geometry.js: packed position/normal/UV streams and conservative local bounds.
- batching.js: reusable material/geometry batch descriptions and per-instance transforms.
- shadow-cascades.js: split calculation, light-space fitting and texel stabilization.
- hdr-environment.js: RGBE decode, equirectangular sampling, irradiance convolution and GGX prefilter.
- texture-streaming.js: bounded async asset queue, accounting and eviction.
- post-processing.js: invariant post-processing parameters and render-target memory estimates.
- lighting.js: backend-neutral point/spot light validation and packed GPU light records.
- weather.js: deterministic rain particle integration, camera-relative wrapping, wind drift, intensity controls and rain accumulation.
- webgl2-backend.js: GLSL, VAOs, instancing, shadow atlas, HDR MRT framebuffer and SSR composite.
- webgpu-backend.js: WGSL, pipelines, bind groups, depth-array cascades, storage, HDR MRT framebuffer and SSR composite.

The UI talks to the renderer facade. It does not receive a WebGL context, WebGPU device, pipeline or GPU buffer.

## Tests

Run npm test with Node.js 20 or newer. Tests cover matrix and geometry invariants, frustum/cascade calculations, RGBE decoding and prefilter output, batching, half-float conversion, invariant render settings, queue-safe GPU resource retirement and backend feature/resource contracts. Node tests cannot replace real browser GPU validation.
