# World-space Radiance Cache and water optical integration

This document defines the runtime contracts for the world-space GI and water-droplet paths.

## World-space Radiance Cache

The renderer accepts authored or application-generated surface samples. Each sample describes one representative world-space surface cell:

- `position`: world-space position.
- `normal`: world-space surface normal.
- `albedo`: linear diffuse reflectance in [0, 1].
- `emissive`: emitted radiance, non-negative.
- `directIrradiance`: incident direct irradiance at the sample, before the Lambertian albedo / PI factor.
- `visibility` (optional): direct-light visibility in [0, 1].
- `weight` (optional): sample aggregation weight, positive.

The renderer also requires a pairwise visibility callback for inter-sample energy transport. It must return a finite value in [0, 1]. This is intentionally mandatory: treating every pair as visible would create GI light leaks.

Example:

```js
renderer.setRadianceCacheSamples(surfaceSamples, {
  bounceCount: 4,
  updateInterval: 0.25,
  origin: [-16, -16, -16],
  visibilityTest: (receiverPosition, emitterPosition, receiver, emitter) => {
    // Connect this to the application's scene ray-query / BVH visibility test.
    return sceneRayQuery.isOccluded(receiverPosition, emitterPosition) ? 0 : 1;
  }
});
```

The callback above is illustrative; `sceneRayQuery` must be supplied by the application. The engine does not silently substitute an always-visible result.

The cache:
- Aggregates samples into deterministic one-world-unit cells.
- Runs 1–4 Jacobi bounce iterations with a conservative geometric transfer bound.
- Accumulates indirect irradiance across all bounce orders.
- Applies bounded temporal filtering.
- Exports a 32×32×32 RGBA volume. Alpha stores cell confidence.
- Throws if any occupied cell falls outside the export window.
- Uploads the volume as RGBA16F 3D texture data in WebGPU and WebGL2.
- Adds confidence-weighted indirect diffuse irradiance in both PBR material paths.

The update is CPU-side and GPU-sampled. Visibility links are computed once per update and reused across bounce orders. CPU irradiance queries also require a visibility callback. This is not a GPU-compute cache update. Applications own surface sample generation, direct-irradiance evaluation and the scene visibility query.

To remove the cache, call `renderer.clearRadianceCache()`.

## Water droplets and water optics

`renderer.spawnWaterDroplet(options)` adds one bounded droplet to the fixed renderer pool:

```js
const dropletId = renderer.spawnWaterDroplet({
  position: [2.0, 1.4, -0.5],
  normal: [0.0, 1.0, 0.0],
  velocity: [0.0, 0.0, 0.0],
  surfaceVelocity: [0.0, 0.0, 0.0],
  surfaceId: "vehicle-roof",
  radius: 0.02,
  lifetime: 18,
  adhesion: 0.82
});
```

For moving objects, `renderer.setWaterDropletSurfaceResolver((surfaceId, droplet) => ...)` resolves the droplet's current world position, surface normal and optional surface velocity. Return `null` when the supporting surface no longer exists; the droplet detaches and follows gravity.

Droplets merge only when they share a surface ID and compatible normals. Merging conserves volume and momentum; droplets whose combined radius would exceed the supported maximum remain separate. Capacity exhaustion is an explicit error, not a silent particle drop.

Detached droplets crossing the simulated water height field deposit localized impulses into the shallow-water solver. This feeds the same height, velocity, foam and splash paths as individual rain-particle impacts.

The renderer's water optical path includes:
- A per-material water-droplet flag, independent of global rain wetness.
- Depth-aware refraction offset contraction when the offset lands on foreground geometry.
- Thickness confidence to suppress refraction when no valid behind-surface path exists.
- Fresnel-weighted transmission.
- Beer–Lambert absorption using per-material RGB extinction coefficients.
- Foam attenuation of water-film transmission.
- Semi-Lagrangian foam advection driven by surface flow and wind.

The water surface is a deterministic 2D shallow-water approximation. It is not a full volumetric fluid solver. Vehicle surface attachment requires the host application's surface resolver; automatic vehicle mesh droplet seeding is not part of this API.
