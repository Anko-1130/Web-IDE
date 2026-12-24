# Native Web IDE Renderer

The renderer is an independent browser-native implementation. It does not import or wrap Three.js. WebGPU and WebGL2 have separate device backends and share scene data, packed geometry, batch descriptions, camera policy and quality policy.

## Implemented render path

1. A scene update resolves screen-space geometry LOD and conservative camera-frustum visibility.
2. Opaque objects are grouped by geometry and exact material signature. Transparent instances remain individually ordered and are blended after opaque batches.
3. Each batch uploads one reusable instance stream containing model and inverse-transpose normal matrices.
4. Three texel-stabilized directional shadow cascades render into an atlas (WebGL2) or a depth-array texture (WebGPU). The material pass performs 3×3 PCF and blends cascade transitions.
5. The scene is shaded into an HDR intermediate target with GGX microfacet BRDF, Schlick Fresnel, Smith visibility, diffuse irradiance and roughness-prefiltered specular environment lighting.
6. A fullscreen composite applies depth-aware SSAO, threshold bloom, a lightweight depth-of-field blur and ACES tone mapping.

## Implemented capabilities

- Native WebGL2 GLSL ES 3.00 and native WebGPU WGSL backends.
- Radiance RGBE .hdr decoding, including scanline RLE, with cubemap conversion.
- Cosine-weighted diffuse irradiance convolution and Hammersley/GGX importance-sampled specular prefilter mips.
- Import of HDR environment files directly from the Scene toolbar.
- Three cascaded directional shadow maps with stable light-space texel snapping, PCF filtering and split blending.
- GPU instancing and material batching for opaque objects; sorted transparent instances.
- Position/normal/UV vertex streams, inverse-transpose normal transforms, streamed base-color textures and mip chains.
- Bounded texture fetch/decode/upload concurrency, priority queueing, memory accounting and LRU eviction.
- Screen-space LOD with hysteresis. The default pearl sphere includes high/medium/low mesh levels.
- HDR intermediate color, depth-aware SSAO, bloom, depth-of-field approximation and final ACES/gamma output.
- Mobile/Balanced/High/Ultra/Auto quality profiles, internal render-scale adaptation, scene-hidden render-loop suspension and deferred GPU texture retirement.

## Frame-time and memory policy

Expensive asset work is not performed inside the animation callback. HDR conversion yields between scanline blocks; texture fetch/decode uses a bounded asynchronous queue; GPU mip generation is submitted as one command batch; IBL and material assets are uploaded before they become active. In-flight WebGPU textures are retired only after submitted queue work completes.

The renderer reuses instance streams, matrix scratch storage, batch maps and uniform storage. Camera projection and cascade matrices are recalculated when camera, viewport aspect, light direction or shadow resolution changes, rather than on every frame. WebGL2 instance buffers grow geometrically and are updated with sub-buffer writes. Unused batch and geometry resources are pruned.

Auto quality reacts to sustained frame-rate pressure by changing internal resolution in small steps with hysteresis. Device memory affects the default resolution and texture residency budget. These controls reduce avoidable spikes; they do not guarantee a fixed frame rate on every browser, GPU or thermal state.

## Current quality boundaries

The current post-process implementation is intentionally bounded: SSAO uses a small depth-neighborhood kernel, bloom uses a compact thresholded neighborhood, and DOF is a lightweight depth-based blur. This is not yet a multi-resolution cinematic bloom, temporally accumulated GTAO, or physically based bokeh.

HDR IBL prefiltering is CPU-generated in yielding chunks. The resulting cubemaps are cached on the active GPU backend, but a persistent cross-session derived-asset cache and worker-based conversion are not yet implemented. Texture streaming currently covers base-color maps; normal, metallic-roughness, emissive and occlusion maps still need their material channels and texture formats wired into the shader system.

GPU frame-time queries, automated GPU shader validation on representative browsers, mobile thermal soak tests, visual regression captures and comparative reference scenes are still required before making claims about stable frame pacing or high-end visual parity. The CPU-side renderer submission metric does not represent full GPU execution time; FPS is measured from the animation loop.

## Architecture

- renderer.js: backend selection, camera, render scale, LOD/culling coordination, texture manager and asset APIs.
- scene.js: default authored scene and LOD examples.
- geometry.js: packed position/normal/UV streams and conservative local bounds.
- batching.js: reusable material/geometry batch descriptions and per-instance transforms.
- shadow-cascades.js: split calculation, light-space fitting and texel stabilization.
- hdr-environment.js: RGBE decode, equirectangular sampling, irradiance convolution and GGX prefilter.
- texture-streaming.js: bounded async asset queue, accounting and eviction.
- post-processing.js: render-target memory estimates and quality parameters.
- webgl2-backend.js: GLSL, VAOs, instancing, shadow atlas, HDR framebuffer and fullscreen composite.
- webgpu-backend.js: WGSL, pipelines, bind groups, depth-array cascades, storage, HDR framebuffer and command encoding.

The UI talks to the renderer facade. It does not receive a WebGL context, WebGPU device, pipeline or GPU buffer.

## Tests

Run npm test with Node.js 20 or newer. Tests cover matrix and geometry invariants, frustum/cascade calculations, RGBE decoding and prefilter output, LOD hysteresis, batching, half-float conversion, quality profiles and backend feature/resource contracts. Node tests cannot replace real browser GPU validation.
