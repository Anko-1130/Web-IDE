# Native Web IDE Renderer

This renderer is an independent browser-native graphics implementation. It does not import or wrap Three.js.

## Current implementation

- Shared scene and geometry data with independent WebGL2 and WebGPU device backends.
- Column-major vector/matrix camera math, perspective camera, directional-light orthographic projection.
- Native vertex/index-free geometry buffers for cube, sphere, plane, pyramid and editor grid.
- GGX microfacet direct lighting, Schlick Fresnel, Smith masking-shadowing and ACES tone mapping.
- Procedural sky/ground environment fill, roughness-attenuated environment reflection and distance fog (an inexpensive analytic approximation, not yet HDR cubemap IBL).
- Directional depth shadow map with a 3×3 percentage-closer filter in both backends.
- Automatic WebGPU-first selection with WebGL2 fallback, plus an explicit backend switch in the viewport.
- Orbit, pinch-zoom and two-pointer pan controls.
- Conservative camera-frustum culling for the main color pass while retaining off-camera objects that may still cast visible shadows.
- Quality presets that control render resolution and shadow-map resolution. Auto mode adjusts internal resolution in response to sustained frame-rate pressure.
- The render loop stops when the Scene workspace is not visible and when the browser tab is hidden.

## Architecture

`renderer.js` owns the frame loop, camera, resolution policy and backend selection.
`scene.js` owns the initial scene data.
`geometry.js` creates packed position/normal streams.
`webgl2-backend.js` owns WebGL2 shaders, framebuffers and GPU buffers.
`webgpu-backend.js` owns WebGPU pipelines, bind groups, command encoding and GPU resources.

The UI talks to the renderer facade; it does not get direct access to a WebGL context, WebGPU device, pipeline or buffer.

## Deliberate next milestones

The current renderer is a functional real-time foundation with physically based direct lighting and directional shadows, not a claim of AAA parity. The remaining high-impact work is substantial:

1. HDR environment ingestion, cubemap conversion, irradiance convolution and GGX prefiltered specular IBL.
2. Cascaded directional shadows, stable shadow projections, configurable PCF kernels and bias tuning.
3. Frustum culling, GPU instancing, material batching and GPU-driven visibility where available.
4. Texture formats, mip streaming, anisotropic filtering and asynchronous asset upload.
5. Skinning, morph targets, animation blending and animation compression.
6. Render graph, depth prepass, SSAO, bloom, exposure and temporal anti-aliasing.
7. Device-specific profiling and a maintained WebGL2/WebGPU conformance suite.

Every milestone must be measured on representative desktop and Android hardware. A visual-quality or performance claim is not considered complete without repeatable captures and frame-time measurements.

## Tests

Run `npm test` with Node.js 20 or newer. The test suite covers CPU math, geometry invariants and backend feature contracts. Browser GPU validation remains a separate required step because a Node process does not provide a browser GPU device.
