import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const readEngineFile = name => readFile(new URL("../engine/" + name, import.meta.url), "utf8");

test("both native renderers implement HDR PBR, cascaded shadows and instanced batches", async () => {
  const [webgl, webgpu, renderer, batching, cascades] = await Promise.all([
    readEngineFile("webgl2-backend.js"),
    readEngineFile("webgpu-backend.js"),
    readEngineFile("renderer.js"),
    readEngineFile("batching.js"),
    readEngineFile("shadow-cascades.js")
  ]);
  assert.match(webgl,/getContext\("webgl2"/);
  assert.match(webgpu,/getContext\("webgpu"/);
  assert.match(renderer,/const attempts = options\.excludeWebGPU \? \["webgl2"\]/);
  assert.match(renderer,/options\.excludeWebGL2 \? \["webgpu"\]/);
  assert.match(renderer,/engine-device-lost/);
  assert.match(renderer,/webglcontextlost/);
  assert.doesNotMatch(renderer,/preference === "webgpu"/);
  assert.match(webgl,/distributionGGX/);
  assert.match(webgpu,/distributionGGX/);
  assert.match(webgl,/uPrefilterMap/);
  assert.match(webgpu,/textureSampleLevel\(prefilteredMap/);
  assert.match(webgl,/uLightViewProjection\[3\]/);
  assert.match(webgl,/smoothstep\(blendStart,uCascadeSplits\.y,vViewDepth\)/);
  assert.match(webgl,/gl\.bufferSubData/);
  assert.match(webgpu,/texture_depth_2d_array/);
  assert.match(webgl,/gl\.drawArraysInstanced/);
  assert.match(webgpu,/pass\.draw\(geometry\.count,batch\.instanceCount\)/);
  assert.match(webgl,/gl\.vertexAttribDivisor/);
  assert.match(webgpu,/stepMode:"instance"/);
  assert.match(webgpu,/textureSampleCompare/);
  assert.match(webgpu,/evaluatePbrDirect/);
  assert.match(webgpu,/alphaSquared=alpha\*alpha/);
  assert.match(webgl,/alphaSquared=alpha\*alpha/);
  assert.match(webgpu,/array<vec4<f32>>/);
  assert.match(webgpu,/traceSSR/);
  assert.match(webgpu,/sceneNormalView/);
  assert.match(webgl,/traceSSR/);
  assert.match(webgl,/uClusterLightData/);
  assert.match(webgl,/gl\.useProgram\(program\);[\s\S]*?gl\.uniform1i\(this\.uniforms\.uClusterLightData,4\)/);
  assert.match(webgl,/sceneReflectionTexture/);
  assert.match(renderer,/this\.projection, this\.inverseProjection, this\.view/);
  assert.match(webgpu,/setBindGroup\(1,this\.emptyBindGroup\)/);
  assert.match(webgpu,/setBindGroup\(2,this\.clusterBindGroup\)/);
  assert.match(webgpu,/updateClusteredLighting\(scene,viewMatrix,projectionMatrix\)/);
  assert.match(webgl,/updateClusteredLighting\(scene,viewMatrix,projectionMatrix\)/);
  assert.match(webgpu,/fresnelSchlickRoughness/);
  assert.match(webgl,/fresnelSchlickRoughness/);
  assert.match(webgl,/uEmissive/);
  assert.match(webgl,/uSurface/);
  assert.match(webgl,/uWeather/);
  assert.match(webgl,/colorMaski\(1,false/);
  assert.match(webgl,/colorMaski\(2,false/);
  assert.match(webgl,/puddleNoise/);
  assert.match(webgl,/float waterFilm=clamp/);
  assert.match(webgl,/float waveA=dot\(ripplePosition/);
  assert.match(webgl,/vec2 rippleGradient=normalize/);
  assert.match(webgl,/dielectricF0/);
  assert.match(webgl,/reflectionNormal=normalize\(mat3\(uViewMatrix\)\*n\)/);
  assert.match(webgl,/groundMask=smoothstep\(0\.88,0\.995,max\(geometricNormal\.y,0\.0\)\)/);
  assert.match(webgl,/roughness=filmRoughness/);
  assert.match(webgpu,/uniforms\.emissive/);
  assert.match(webgpu,/uniforms\.surfaceParams/);
  assert.match(webgpu,/uniforms\.weatherParams/);
  assert.match(webgpu,/writeMask:transparent\?0:0xF/);
  assert.match(webgpu,/puddleNoise/);
  assert.match(webgpu,/let waterFilm=clamp/);
  assert.match(webgpu,/let waveA=dot\(ripplePosition/);
  assert.match(webgpu,/let rippleGradient=normalize/);
  assert.match(webgpu,/dielectricF0/);
  assert.match(webgpu,/reflectionNormal=normalize\(\(uniforms\.viewMatrix\*vec4<f32>\(n,0\.0\)\)\.xyz\)/);
  assert.match(webgpu,/groundMask=smoothstep\(0\.88,0\.995,max\(geometricNormal\.y,0\.0\)\)/);
  assert.match(webgpu,/roughness=filmRoughness/);
  assert.match(renderer,/new RainSystem/);
  assert.match(renderer,/this\.rainSystem\.update/);
  assert.match(renderer,/setWeather\(settings/);
  assert.match(batching,/instanceBatchGroup/);
  assert.match(batching,/rotationSpeedZ/);
  assert.match(webgpu,/blendStart=splits\.y-\(splits\.y-splits\.x\)\*0\.06/);
  assert.match(webgl,/float blendStart = uCascadeSplits\.x \+ \(uCascadeSplits\.y-uCascadeSplits\.x\)\*0\.94/);
  assert.match(webgpu,/magFilter:"nearest",minFilter:"nearest",compare:"less-equal"/);
  assert.match(webgpu,/retireTexture\(texture\)/);
  assert.match(webgpu,/retireResource\(resource\)/);
  assert.match(webgpu,/postUniformScratch/);
  assert.match(batching,/class RenderBatcher/);
  assert.match(cascades,/buildDirectionalCascades/);
  assert.match(renderer,/buildDirectionalCascades/);
});

test("HDR environment and texture streaming use precomputed GPU resources", async () => {
  const [hdr, textures, webgl, webgpu, renderer] = await Promise.all([
    readEngineFile("hdr-environment.js"),
    readEngineFile("texture-streaming.js"),
    readEngineFile("webgl2-backend.js"),
    readEngineFile("webgpu-backend.js"),
    readEngineFile("renderer.js")
  ]);
  assert.match(hdr,/parseRadianceHDR/);
  assert.match(hdr,/parseRadianceHDRAsync/);
  assert.match(renderer,/parseRadianceHDRAsync/);
  assert.match(hdr,/prefilterRadianceHDR/);
  assert.match(hdr,/importanceSampleGGX/);
  assert.match(hdr,/yieldToBrowser/);
  assert.match(textures,/maxConcurrent/);
  assert.match(textures,/maxBytes/);
  assert.match(textures,/createImageBitmap/);
  assert.match(webgl,/setEnvironmentIBL/);
  assert.match(webgl,/gl\.generateMipmap/);
  assert.match(webgpu,/setEnvironmentIBL/);
  assert.match(webgpu,/createMipmapPipeline/);
  assert.match(webgpu,/format:"rgba8unorm"/);
  assert.match(webgpu,/viewDimension:"2d-array"/);
  assert.match(webgpu,/getMaterialMapArray\(material\)/);
  assert.match(renderer,/loadEnvironmentHDR/);
  assert.match(renderer,/loadTexture/);
});

test("HDR post-process pipeline includes SSAO, bloom, depth of field and tone mapping", async () => {
  const [webgl, webgpu, post] = await Promise.all([
    readEngineFile("webgl2-backend.js"),
    readEngineFile("webgpu-backend.js"),
    readEngineFile("post-processing.js")
  ]);
  for (const feature of ["occlusion","bloom","focusDelta","aces"]) {
    assert.ok(webgl.toLowerCase().includes(feature.toLowerCase()),"WebGL2 missing "+feature);
    assert.ok(webgpu.toLowerCase().includes(feature.toLowerCase()),"WebGPU missing "+feature);
  }
  assert.match(webgl,/EXT_color_buffer_float/);
  assert.match(webgl,/postColorFormat = gl\.RGBA16F/);
  assert.doesNotMatch(webgl,/postColorFormat = gl\.getExtension\("EXT_color_buffer_float"\) \? gl\.RGBA16F : gl\.RGBA8/);
  assert.match(webgpu,/format:"rgba16float"/);
  assert.match(webgpu,/settings\.depth\.y/);
  assert.match(webgl,/uExposure/);
  assert.match(post,/exposure: 1\.0/);
  assert.match(post,/renderScale: 1/);
  assert.match(post,/FIXED_SETTINGS/);
  assert.doesNotMatch(post,/const PROFILES/);
  assert.match(webgl,/uFocusDistance/);
  assert.match(webgpu,/fullscreenFragment/);
});

test("GPU uniform ABI and geometry vertex layout are consistent", async () => {
  const [webgpu, webgl, geometry, renderer] = await Promise.all([
    readEngineFile("webgpu-backend.js"),
    readEngineFile("webgl2-backend.js"),
    readEngineFile("geometry.js"),
    readEngineFile("renderer.js")
  ]);
  assert.match(webgpu,/minBindingSize:784/);
  assert.match(webgpu,/buffer:resource\.uniformBuffer,offset:0,size:784/);
  assert.match(webgpu,/size:784/);
  assert.match(webgpu,/new Float32Array\(196\)/);
  assert.match(webgpu,/arrayStride:32/);
  assert.match(webgl,/false,32,24/);
  assert.match(geometry,/data\.length \/ 8/);
  assert.match(geometry,/boundsRadius: Math\.hypot/);
  assert.match(renderer,/this\.canvas\.width \/ Math\.max\(1, this\.canvas\.height\)/);
  assert.doesNotMatch(renderer,/selectGeometryLOD/);
  assert.match(renderer,/sphereIntersectsFrustum/);
  assert.match(renderer,/sceneVisibilityObserver/);
  assert.match(renderer,/this\.backend\.kind === "WebGPU"/);
  assert.doesNotMatch(renderer,/backendToggle/);
});

test("A-F graphics principles are normative and explicitly linked by the renderer documentation", async () => {
  const [principles, readme] = await Promise.all([
    readFile(new URL("../engine/GRAPHICS-ABSOLUTE-PRINCIPLES.md", import.meta.url), "utf8"),
    readEngineFile("README.md")
  ]);
  for (const section of ["## A — Lighting system", "## B — Reflection system", "## C — Weather and water system", "## D — Atmosphere system", "## E — Post-processing and image formation", "## F — Material and shader system", "Required review checklist"]) {
    assert.ok(principles.includes(section), "graphics principles missing " + section);
  }
  assert.match(principles,/No implicit quality degradation/);
  assert.match(principles,/Optimize the implementation, not the image/);
  assert.match(readme,/GRAPHICS-ABSOLUTE-PRINCIPLES\.md/);
});

test("engine modules contain no Three.js runtime import", async () => {
  const names = [
    "math.js","geometry.js","scene.js","renderer.js","batching.js","lighting.js","clustered-lighting.js",
    "webgl2-backend.js","webgpu-backend.js","entry.js",
    "hdr-environment.js","texture-streaming.js","shadow-cascades.js","weather.js","water-surface.js","reflection-probes.js"
  ];
  const sources=await Promise.all(names.map(readEngineFile));
  for(const source of sources){
    assert.doesNotMatch(source,/from\s+["']three["']/);
    assert.doesNotMatch(source,/import\s*\(\s*["']three["']\s*\)/);
  }
});


test("both renderers consume clustered-light lists without a fixed shader light cap", async () => {
  const [webgl,webgpu,clusters] = await Promise.all([
    readEngineFile("webgl2-backend.js"),
    readEngineFile("webgpu-backend.js"),
    readEngineFile("clustered-lighting.js")
  ]);
  assert.match(webgpu,/var<storage,read> lightData: array<vec4<f32>>/);
  assert.match(webgpu,/var<storage,read> clusterOffsets: array<u32>/);
  assert.match(webgpu,/var<storage,read> clusterLightIndices: array<u32>/);
  assert.match(webgpu,/for\(var item=firstLight;item<endLight;item=item\+1u\)/);
  assert.match(webgpu,/ensureClusterBuffer\(kind,requiredBytes\)/);
  assert.match(webgpu,/maxStorageBufferBindingSize/);
  assert.match(webgpu,/no lights are silently discarded/);
  assert.match(webgpu,/minBindingSize:784/);
  assert.match(webgl,/uniform sampler2D uClusterLightData/);
  assert.match(webgl,/uniform highp usampler2D uClusterRangeTexture/);
  assert.match(webgl,/uniform highp usampler2D uClusterIndexTexture/);
  assert.match(webgl,/precision highp int/);
  assert.match(webgl,/gl\.RGBA32F/);
  assert.match(webgl,/gl\.RG32UI/);
  assert.match(webgl,/gl\.R32UI/);
  assert.match(webgl,/texelFetch\(uClusterIndexTexture/);
  assert.match(webgl,/MAX_TEXTURE_SIZE/);
  assert.match(webgl,/clusterIndexTextureWidth/);
  assert.doesNotMatch(webgl,/lightIndex<16/);
  assert.doesNotMatch(webgpu,/lightIndex<16/);
  assert.match(clusters,/clusterOffsets/);
  assert.match(clusters,/lightIndices/);
});


test("both native renderers integrate height-dependent volumetric scattering with shadow visibility", async () => {
  const [webgl,webgpu] = await Promise.all([
    readEngineFile("webgl2-backend.js"),
    readEngineFile("webgpu-backend.js")
  ]);
  assert.match(webgpu,/fn integrateVolumetricFog/);
  assert.match(webgpu,/fn fogShadowVisibility/);
  assert.match(webgpu,/anisotropy=0\.68/);
  assert.match(webgpu,/phaseDenominator/);
  assert.match(webgpu,/heightDensity=exp/);
  assert.match(webgpu,/stepIndex:i32=0;stepIndex<32/);
  assert.match(webgpu,/inScattering\+=transmittance/);
  assert.match(webgpu,/surfaceColor\*transmittance\+inScattering/);
  assert.match(webgl,/vec3 integrateVolumetricFog/);
  assert.match(webgl,/float fogShadowVisibility/);
  assert.match(webgl,/anisotropy=0\.68/);
  assert.match(webgl,/stepIndex<32/);
  assert.match(webgl,/inScattering\+=transmittance/);
  assert.match(webgl,/integrateVolumetricFog\(baseColor\.rgb,vWorldPosition,vViewDepth\)/);
});


test("rain-driven shallow-water field is connected to both native material shaders", async () => {
  const [renderer,webgpu,webgl,water] = await Promise.all([
    readEngineFile("renderer.js"),
    readEngineFile("webgpu-backend.js"),
    readEngineFile("webgl2-backend.js"),
    readEngineFile("water-surface.js")
  ]);
  assert.match(renderer,/new WaterSurfaceSimulation/);
  assert.match(renderer,/this\.waterSurface\.update\(deltaSeconds/);
  assert.match(renderer,/this\.scene\.waterSurfaceHeight\s*=\s*this\.waterSurface\.height/);
  assert.match(webgpu,/@group\(0\) @binding\(8\) var waterHeightField: texture_2d<f32>/);
  assert.match(webgpu,/format:"r32float"/);
  assert.match(webgpu,/sampleType:"unfilterable-float"/);
  assert.match(webgpu,/textureLoad\(waterHeightField/);
  assert.match(webgpu,/waterRight-waterLeft/);
  assert.match(webgpu,/const WATER_FIELD_SIZE: u32 = 256u/);
  assert.match(webgpu,/const WATER_WORLD_SIZE: f32 = 64\.0/);
  assert.match(webgpu,/waterPixel=vec2<i32>/);
  assert.match(webgpu,/f32\(WATER_FIELD_SIZE\)/);
  
  assert.match(webgpu,/uploadWaterHeightField\(scene\)/);
  assert.match(webgl,/uniform sampler2D uWaterHeightField/);
  assert.match(webgl,/gl\.R32F/);
  assert.match(webgl,/gl\.RED,gl\.FLOAT/);
  assert.match(webgl,/texelFetch\(uWaterHeightField/);
  assert.match(webgl,/gl\.TEXTURE7/);
  assert.match(webgl,/uploadWaterHeightField\(scene\)/);
  assert.match(water,/class WaterSurfaceSimulation/);
  assert.match(water,/CFL stability bound/);
  assert.match(water,/injectRainImpacts/);
  assert.match(water,/getHeightAt/);
});


test("multiple-scattering GGX and water optics use a dedicated HDR MRT on both backends", async () => {
  const [webgpu,webgl,renderer,geometry] = await Promise.all([
    readEngineFile("webgpu-backend.js"),
    readEngineFile("webgl2-backend.js"),
    readEngineFile("renderer.js"),
    readEngineFile("geometry.js")
  ]);
  assert.match(webgpu,/multipleScatter/);
  assert.match(webgl,/multipleScatter/);
  assert.match(webgpu,/waterFoamField: texture_2d<f32>/);
  assert.match(webgl,/uniform sampler2D uWaterFoamField/);
  assert.match(webgpu,/format:"r32float"/);
  assert.match(webgl,/gl\.R32F/);
  assert.match(webgpu,/waterOptics: vec4<f32>/);
  assert.match(webgl,/uniform vec4 uWaterOptics/);
  assert.match(webgpu,/output\.optics=vec4<f32>/);
  assert.match(webgl,/outOptics=vec4\(glassAbsorption/);
  assert.match(webgpu,/sceneOpticsTexture=this\.device\.createTexture/);
  assert.match(webgl,/sceneOpticsTexture=gl\.createTexture/);
  assert.match(webgpu,/opticsTexture: texture_2d<f32>/);
  assert.match(webgl,/uniform sampler2D uOpticsTexture/);
  assert.match(webgpu,/transmittance=exp\(-max\(optics\.rgb/);
  assert.match(webgl,/transmittance=exp\(-max\(optics\.rgb/);
  assert.match(webgl,/gl\.COLOR_ATTACHMENT3/);
  assert.match(webgl,/gl\.colorMaski\(3,false/);
  assert.match(geometry,/createWaterSplashGeometry/);
  assert.match(renderer,/updateWaterSplashEffects/);
  assert.match(renderer,/weather-water-splash/);
});


test("both backends build a padded min-depth Hi-Z pyramid and consume it in SSR", async () => {
  const [webgpu,webgl] = await Promise.all([
    readEngineFile("webgpu-backend.js"),
    readEngineFile("webgl2-backend.js")
  ]);
  assert.match(webgpu,/const HIZ_WGSL/);
  assert.match(webgpu,/texture_storage_2d<r32float,write>/);
  assert.match(webgpu,/fn copyDepth/);
  assert.match(webgpu,/fn reduceMin/);
  assert.match(webgpu,/createHiZPipelines\(\)/);
  assert.match(webgpu,/encodeHiZPyramid\(encoder\)/);
  assert.match(webgpu,/textureNumLevels\(hiZTexture\)/);
  assert.match(webgpu,/textureLoad\(hiZTexture,coord,u32\(mip\)\)/);
  assert.match(webgpu,/hizScale: vec4<f32>/);
  assert.match(webgpu,/paddedMipDimensions\*settings\.hizScale\.xy/);
  assert.match(webgpu,/hiZWidth=2\*\*Math\.ceil\(Math\.log2\(this\.canvas\.width\)\)/);
  assert.match(webgl,/const HIZ_FRAGMENT/);
  assert.match(webgl,/createHiZTargets\(\)/);
  assert.match(webgl,/generateHiZPyramid\(\)/);
  assert.match(webgl,/uniform sampler2D uHiZTexture/);
  assert.match(webgl,/uHiZMaxMip/);
  assert.match(webgl,/uniform vec2 uHiZScale/);
  assert.match(webgl,/vec2\(paddedMipSize\)\*uHiZScale/);
  assert.match(webgl,/texelFetch\(uHiZTexture,coordinate,mip\)/);
  assert.match(webgl,/textureLod\(uSourceTexture/);
  assert.match(webgl,/hiZWidth=2\*\*Math\.ceil\(Math\.log2\(this\.canvas\.width\)\)/);
  assert.match(webgl,/const width=Math\.max\(1,this\.hiZWidth>>level\)/);
  assert.match(webgl,/const height=Math\.max\(1,this\.hiZHeight>>level\)/);
  assert.match(webgl,/gl\.R32F/);
});


test("temporal SSR reprojects reflection history and rejects disoccluded samples in both backends", async () => {
  const [webgpu,webgl] = await Promise.all([
    readEngineFile("webgpu-backend.js"),
    readEngineFile("webgl2-backend.js")
  ]);
  assert.match(webgpu,/previousViewProjection: mat4x4<f32>/);
  assert.match(webgpu,/inverseView: mat4x4<f32>/);
  assert.match(webgpu,/historyTexture: texture_2d<f32>/);
  assert.match(webgpu,/historyDepthTexture: texture_2d<f32>/);
  assert.match(webgpu,/previousClip=settings\.previousViewProjection\*worldPosition/);
  assert.match(webgpu,/depthAgreement=1\.0-smoothstep/);
  assert.match(webgpu,/historyWeight=clamp\(history\.a\*depthAgreement/);
  assert.match(webgpu,/historyColorTextures=Array\.from\(\{length:2\}/);
  assert.match(webgpu,/historyDepthTextures=Array\.from\(\{length:2\}/);
  assert.match(webgpu,/minBindingSize:320/);
  assert.match(webgpu,/new Float32Array\(96\)/);
  assert.match(webgpu,/targets:\[\s*\{format:this\.format\},\{format:"rgba16float"\},\{format:"r32float"\}/);
  assert.match(webgpu,/historyReadIndex=writeIndex/);
  assert.match(webgpu,/previousViewProjection\.set\(viewProjection\)/);
  assert.match(webgl,/uniform sampler2D uHistoryTexture/);
  assert.match(webgl,/uniform sampler2D uHistoryDepthTexture/);
  assert.match(webgl,/uniform mat4 uInverseViewMatrix/);
  assert.match(webgl,/uniform mat4 uPreviousViewProjectionMatrix/);
  assert.match(webgl,/depthAgreement=1\.0-smoothstep/);
  assert.match(webgl,/historyWeight=clamp\(history\.a\*depthAgreement/);
  assert.match(webgl,/historyFramebuffers=Array\.from\(\{length:2\}/);
  assert.match(webgl,/gl\.framebufferTexture2D\(gl\.FRAMEBUFFER,gl\.COLOR_ATTACHMENT2,gl\.TEXTURE_2D,this\.historyDepthTextures\[index\],0\)/);
  assert.match(webgl,/gl\.uniformMatrix4fv\(this\.postUniforms\.uPreviousViewProjectionMatrix/);
  assert.match(webgl,/gl\.blitFramebuffer\(/);
  assert.match(webgl,/this\.historyValid=false/);
  assert.match(webgl,/this\.previousViewProjection\.set\(viewProjection\)/);
});


test("box-projected reflection probe metadata is connected to both material shaders", async () => {
  const [renderer,webgpu,webgl,probeMath] = await Promise.all([
    readEngineFile("renderer.js"),
    readEngineFile("webgpu-backend.js"),
    readEngineFile("webgl2-backend.js"),
    readEngineFile("reflection-probes.js")
  ]);
  assert.match(renderer,/setReflectionProbe\(probe\s*=\s*null\)/);
  assert.match(renderer,/validateReflectionProbe\(probe\)/);
  assert.match(webgpu,/boxProjectReflectionDirection/);
  assert.match(webgl,/boxProjectReflectionDirection/);
  assert.match(webgpu,/reflectionProbePosition: vec4<f32>/);
  assert.match(webgpu,/reflectionProbeBoundsMin: vec4<f32>/);
  assert.match(webgpu,/reflectionProbeBoundsMax: vec4<f32>/);
  assert.match(webgpu,/minBindingSize:784/);
  assert.match(webgpu,/offset:0,size:784/);
  assert.match(webgpu,/new Float32Array\(196\)/);
  assert.match(webgl,/uniform vec4 uReflectionProbePosition/);
  assert.match(webgl,/uniform vec4 uReflectionProbeBoundsMin/);
  assert.match(webgl,/uniform vec4 uReflectionProbeBoundsMax/);
  assert.match(webgl,/boxProjection\.w>0\.0/);
  assert.match(probeMath,/export function boxProjectReflectionDirection/);
  assert.match(probeMath,/export function validateReflectionProbe/);
});


test("WebGPU planar reflection capture has an isolated render target and capture-only bindings", async () => {
  const [webgpu, webgl, renderer] = await Promise.all([
    readEngineFile("webgpu-backend.js"),
    readEngineFile("webgl2-backend.js"),
    readEngineFile("renderer.js")
  ]);
  assert.match(renderer,/createPlanarReflectionCamera/);
  assert.match(webgl,/renderPlanarReflectionCapture/);
  assert.match(webgpu,/if\(batch\.transparent\|\|batch\.material\?\.surfaceModel==="water"\) continue;/);
  assert.match(webgl,/if\(batch\.transparent\|\|batch\.material\?\.surfaceModel==="water"\) continue;/);
  assert.match(webgpu,/planarCaptureTexture=this\.device\.createTexture/);
  assert.match(webgpu,/usage:GPUTextureUsage\.RENDER_ATTACHMENT\|GPUTextureUsage\.TEXTURE_BINDING/);
  assert.match(webgpu,/planarReflectionTexture: texture_2d<f32>/);
  assert.match(webgpu,/planarReflectionSampler: sampler/);
  assert.match(webgpu,/captureUniformBuffer=this\.device\.createBuffer\(\{size:784/);
  assert.match(webgpu,/captureUniformScratch:new Float32Array\(196\)/);
  assert.match(webgpu,/resource\.captureBindGroup=this\.device\.createBindGroup/);
  assert.match(webgpu,/\{binding:10,resource:this\.planarFallbackView\}/);
  assert.match(webgpu,/capturePipelines=/);
  assert.match(webgpu,/capture\?"front":"back"/);
  assert.match(webgpu,/uniforms\.planarParams\.x>0\.5/);
  assert.match(webgpu,/dot\(vec4<f32>\(input\.worldPosition,1\.0\),uniforms\.capturePlane\)/);
  assert.match(webgpu,/textureSample\(planarReflectionTexture,planarReflectionSampler,planarUv\)/);
  assert.match(webgpu,/capturePass\.setBindGroup\(0,resource\.captureBindGroup\)/);
  assert.match(webgpu,/updateClusteredLighting\(scene,captureCamera\.view/);
  assert.match(webgpu,/queue\.submit\(\[captureEncoder\.finish\(\)\]\)/);
  assert.match(webgpu,/this\.retireResource\(resource\.captureUniformBuffer\)/);
  assert.match(webgpu,/this\.planarCaptureTexture,this\.planarFallbackTexture/);
});


test("fitted LTC area lights are uploaded and evaluated identically by both rendering backends", async () => {
  const [webgpu,webgl,renderer,scene,ltc] = await Promise.all([
    readEngineFile("webgpu-backend.js"),
    readEngineFile("webgl2-backend.js"),
    readEngineFile("renderer.js"),
    readEngineFile("scene.js"),
    readEngineFile("ltc-area-lights.js")
  ]);
  assert.match(renderer,/setAreaLights\(areaLights = \[\]\)/);
  assert.match(renderer,/areaLights\.map\(validateAreaLight\)/);
  assert.match(scene,/areaLights: \[\]/);
  assert.match(ltc,/export function clipPolygonToHorizon/);
  assert.match(ltc,/Math\.acos\(cosine\)\/sine/);
  assert.match(webgpu,/format:"rgba16float",usage:GPUTextureUsage\.TEXTURE_BINDING\|GPUTextureUsage\.COPY_DST/);
  assert.match(webgpu,/bytesPerRow:LTC_TABLE_SIZE\*8/);
  assert.match(webgpu,/@group\(3\) @binding\(0\) var<storage,read> areaLightData/);
  assert.match(webgpu,/@group\(3\) @binding\(1\) var ltcMatrixTexture/);
  assert.match(webgpu,/@group\(3\) @binding\(2\) var ltcAmplitudeTexture/);
  assert.match(webgpu,/@group\(3\) @binding\(3\) var ltcSampler/);
  assert.match(webgpu,/evaluateLtcPolygon/);
  assert.match(webgpu,/integrateLtcEdge/);
  assert.match(webgpu,/ClipQuadToHorizon|previousInside/);
  assert.match(webgpu,/updateAreaLights\(scene\)/);
  assert.match(webgpu,/writeBuffer\(this\.areaLightBuffer,0,this\.areaLightScratch,0,floatCount\*4\)/);
  assert.match(webgpu,/setBindGroup\(3,this\.areaLightBindGroup\)/);
  assert.match(webgpu,/maxStorageBufferBindingSize/);
  assert.match(webgl,/uniform sampler2D uLtcMatrix/);
  assert.match(webgl,/uniform sampler2D uLtcAmplitude/);
  assert.match(webgl,/uniform sampler2D uAreaLightData/);
  assert.match(webgl,/evaluateLtcAreaLights/);
  assert.match(webgl,/integrateLtcEdge/);
  assert.match(webgl,/gl\.RGBA16F,LTC_TABLE_SIZE,LTC_TABLE_SIZE,0,gl\.RGBA,gl\.HALF_FLOAT,data/);
  assert.match(webgl,/gl\.RGBA32F,1,height,0,gl\.RGBA,gl\.FLOAT,this\.areaLightDataScratch/);
  assert.match(webgl,/gl\.TEXTURE10/);
  assert.match(webgl,/gl\.TEXTURE11/);
  assert.match(webgl,/gl\.TEXTURE12/);
  assert.match(webgl,/MAX_TEXTURE_IMAGE_UNITS\)<16/);
  assert.match(webgl,/updateAreaLights\(scene\)/);
  assert.match(webgl,/this\.gl\.deleteTexture\(this\.ltcMatrixTexture\)/);
  assert.match(webgl,/this\.gl\.deleteTexture\(this\.ltcAmplitudeTexture\)/);
  assert.match(webgl,/this\.gl\.deleteTexture\(this\.areaLightTexture\)/);
});


test("independent reflection probe cubemaps are uploaded and box blended on both backends",async()=>{
  const [webgpu,webgl,renderer,scene,probes]=await Promise.all([
    readEngineFile("webgpu-backend.js"),
    readEngineFile("webgl2-backend.js"),
    readEngineFile("renderer.js"),
    readEngineFile("scene.js"),
    readEngineFile("reflection-probes.js")
  ]);
  assert.match(renderer,/setReflectionProbes\(probes = \[\]\)/);
  assert.match(renderer,/validateReflectionProbes\(probes\)/);
  assert.match(renderer,/reflectionProbeVersion=\(this\.scene\.reflectionProbeVersion\|\|0\)\+1/);
  assert.match(scene,/reflectionProbes: \[\]/);
  assert.match(probes,/complete mip chain/);
  assert.match(probes,/RGBA Float32Array/);
  assert.match(webgpu,/@group\(0\) @binding\(12\) var reflectionProbeArray: texture_2d_array/);
  assert.match(webgpu,/@group\(3\) @binding\(4\) var<storage,read> reflectionProbeData/);
  assert.match(webgpu,/uploadReflectionProbeArray\(probes\)/);
  assert.match(webgpu,/maxTextureArrayLayers/);
  assert.match(webgpu,/reflectionProbeArrayView=this\.reflectionProbeFallbackView/);
  assert.match(webgpu,/directionToCubeUv/);
  assert.match(webgpu,/evaluateReflectionProbes/);
  assert.match(webgpu,/positionIntensity\.w<=0\.0\)\{continue;\}/);
  assert.match(webgpu,/textureSampleLevel\(reflectionProbeArray,environmentSampler/);
  assert.match(webgpu,/roughness\*max\(reflectionProbeData\[0\]\.y-1\.0,0\.0\)/);
  assert.match(webgpu,/setBindGroup\(3,this\.areaLightBindGroup\)/);
  assert.match(webgl,/uniform sampler2DArray uReflectionProbeArray/);
  assert.match(webgl,/uniform sampler2D uReflectionProbeData/);
  assert.match(webgl,/uploadReflectionProbeArray\(probes\)/);
  assert.match(webgl,/gl\.texStorage3D\(gl\.TEXTURE_2D_ARRAY,levels\.length,gl\.RGBA16F/);
  assert.match(webgl,/gl\.texSubImage3D\(gl\.TEXTURE_2D_ARRAY,mip/);
  assert.match(webgl,/evaluateReflectionProbes/);
  assert.match(webgl,/positionIntensity\.w<=0\.0\) continue/);
  assert.match(webgl,/uReflectionProbeCount/);
  assert.match(webgl,/gl\.TEXTURE13/);
  assert.match(webgl,/gl\.TEXTURE14/);
  assert.match(webgl,/MAX_ARRAY_TEXTURE_LAYERS/);
  assert.match(webgl,/updateReflectionProbes\(scene\)/);
});


test("WebGPU froxel volume performs 3D scattering, CSM sampling and temporal depth rejection",async()=>{
  const webgpu=await readEngineFile("webgpu-backend.js");
  const shaderMarker="const FROXEL_WGSL = "+String.fromCharCode(96);
  const start=webgpu.indexOf(shaderMarker);
  const end=webgpu.indexOf("\n"+String.fromCharCode(96)+";",start);
  assert.ok(start>=0&&end>start,"dedicated froxel compute shader must exist");
  const compute=webgpu.slice(start+shaderMarker.length,end);
  assert.ok(compute.includes("@compute @workgroup_size(4,4,1)"));
  assert.ok(compute.includes("texture_storage_3d<rgba16float,write>"));
  assert.ok(compute.includes("froxelDirectionalVisibility"));
  assert.ok(compute.includes("froxelMultipleScatteringPhase"));
  assert.ok(compute.includes("let scatteringAlbedo="));
  assert.ok(compute.includes("textureSampleCompare(shadowTexture"));
  assert.ok(compute.includes("froxelLocalLightVisibility"));
  assert.ok(compute.includes("directionType.w>0.5"));
  assert.ok(compute.includes("previousViewProjection"));
  assert.ok(compute.includes("previousDepthTexture"));
  assert.ok(compute.includes("visiblePreviously"));
  assert.ok(compute.includes("textureSampleLevel(previousVolume"));
  assert.equal((compute.match(/let worldPosition=/g)||[]).length,1,
    "each depth slice must have exactly one world-position declaration");
  const bindings=[...compute.matchAll(new RegExp("@group\\((\\d+)\\) @binding\\((\\d+)\\)","g"))]
    .map(match=>match[1]+":"+match[2]);
  assert.equal(new Set(bindings).size,bindings.length,"froxel binding indices must be unique");
  for(const token of [
    "maxTextureDimension3D",
    "bytes>256*1024*1024",
    "this.froxelDepth=64",
    "await this.createFroxelPipeline()",
    "encodeFroxels(sceneEncoder",
    "this.froxelViews[1-readIndex]",
    "froxelSampler",
    "forwardAgreement>0.9063078",
    "color=color*froxel.a+froxel.rgb",
    "...(this.froxelTextures||[])"
  ]) assert.ok(webgpu.includes(token),"missing froxel lifecycle/integration contract: "+token);
  assert.ok(!webgpu.includes("unlit.color=vec4<f32>(integrateVolumetricFog"),
    "the legacy per-fragment fog path must not double-apply the froxel volume");
});

test("WGSL scene and froxel resources do not contain duplicate group-binding declarations",async()=>{
  const webgpu=await readEngineFile("webgpu-backend.js");
  const shaders=["WGSL","FROXEL_WGSL","POST_WGSL"];
  for(const shaderName of shaders){
    const marker="const "+shaderName+" = "+String.fromCharCode(96);
    const start=webgpu.indexOf(marker);
    const end=webgpu.indexOf("\n"+String.fromCharCode(96)+";",start);
    assert.ok(start>=0&&end>start,"missing shader source "+shaderName);
    const source=webgpu.slice(start+marker.length,end);
    const bindings=[...source.matchAll(new RegExp("@group\\((\\d+)\\) @binding\\((\\d+)\\)","g"))]
      .map(match=>match[1]+":"+match[2]);
    assert.equal(new Set(bindings).size,bindings.length,shaderName+" has duplicate resource bindings");
  }
});

test("Froxel local-light injection uses the renderer's lossless clustered CSR assignment",async()=>{
  const webgpu=await readEngineFile("webgpu-backend.js");
  const marker="const FROXEL_WGSL = "+String.fromCharCode(96);
  const start=webgpu.indexOf(marker),end=webgpu.indexOf("\n"+String.fromCharCode(96)+";",start);
  const shader=webgpu.slice(start+marker.length,end);
  assert.ok(shader.includes("@group(1) @binding(1) var<storage,read> froxelClusterOffsets:array<u32>;"));
  assert.ok(shader.includes("@group(1) @binding(2) var<storage,read> froxelClusterIndices:array<u32>;"));
  assert.ok(shader.includes("let firstLight=froxelClusterOffsets[clusterIndex];"));
  assert.ok(shader.includes("let endLight=froxelClusterOffsets[clusterIndex+1u];"));
  assert.ok(shader.includes("let lightIndex=froxelClusterIndices[assignment];"));
  assert.ok(shader.includes("froxelUniforms.clusterParams"));
  assert.ok(webgpu.includes("minBindingSize:688"));
  assert.ok(webgpu.includes("size:688,usage:GPUBufferUsage.UNIFORM"));
  assert.ok(webgpu.includes("new Float32Array(172)"));
  assert.ok(webgpu.includes("this.clusteredLighting.grid.tileSize"));
  assert.ok(webgpu.includes("this.clusterOffsetBuffer"));
  assert.ok(webgpu.includes("this.clusterIndexBuffer"));
  assert.ok(shader.includes("textureSampleCompare(shadowTexture,shadowSampler,uv+vec2<f32>(f32(x),f32(y))*texel,layer,ndc.z-0.0015)"));
  assert.ok(shader.includes("let expectedDepth=ndc.z;"));
  assert.ok(webgpu.includes("data.set([cascades.splits[1],cascades.splits[2],cascades.splits[3],0],168)"));
});


test("WebGL2 Froxel volume uses a fixed 3D atlas, 64-slice MRT integration and temporal history",async()=>{
  const webgl=await readEngineFile("webgl2-backend.js");
  const shaderStart=webgl.indexOf("const FROXEL_FRAGMENT = [");
  const joinStart=webgl.indexOf("].join(",shaderStart);
  const shaderEnd=joinStart>=0?webgl.indexOf(");",joinStart): -1;
  const fragment=shaderStart>=0&&shaderEnd>shaderStart?webgl.slice(shaderStart,shaderEnd):"";
  assert.ok(fragment,"dedicated WebGL2 froxel shader must exist");
  assert.match(webgl,/createFroxelProgram\(\)/);
  assert.match(webgl,/compileShader\(gl,gl\.FRAGMENT_SHADER,FROXEL_FRAGMENT\)/);
  assert.match(webgl,/createFroxelTargets\(\)/);
  assert.match(webgl,/gl\.MAX_3D_TEXTURE_SIZE/);
  assert.match(webgl,/gl\.texStorage3D\(gl\.TEXTURE_3D,1,gl\.RGBA16F/);
  assert.match(webgl,/this\.froxelDepth=64/);
  assert.match(webgl,/totalBytes>256\*1024\*1024/);
  assert.match(webgl,/gl\.framebufferTextureLayer\(gl\.FRAMEBUFFER,gl\.COLOR_ATTACHMENT1/);
  assert.match(webgl,/gl\.drawBuffers\(\[gl\.COLOR_ATTACHMENT0,gl\.COLOR_ATTACHMENT1\]\)/);
  assert.match(webgl,/renderFroxelVolume\(scene,projection,inverseProjection,viewProjection,activeViewMatrix,cameraPosition,cascades\)/);
  assert.match(webgl,/uSlice,slice/);
  assert.match(webgl,/froxelPreviousViewProjection/);
  assert.match(webgl,/uPreviousVolume/);
  assert.match(webgl,/uPreviousDepth/);
  assert.match(webgl,/uHistoryValid/);
  assert.match(webgl,/uClusterRange/);
  assert.match(webgl,/uClusterIndices/);
  assert.match(webgl,/localScattering|localLighting/);
  assert.match(webgl,/shadowCSM|cascadeVisibility/);
  assert.match(webgl,/localVisibility/);
  assert.match(webgl,/uFroxelVolume,8/);
  assert.match(webgl,/gl\.TEXTURE8/);
  assert.match(webgl,/deleteTexture\(texture\)/);
  assert.match(webgl,/deleteFramebuffer\(this\.froxelFramebuffer\)/);
  assert.match(webgl,/deleteProgram\(this\.froxelProgram\)/);
});

test("WebGL2 froxel sampler and post sampler bindings do not collide with LTC or probes",async()=>{
  const webgl=await readEngineFile("webgl2-backend.js");
  assert.match(webgl,/\["uCurrentDepth",0\],\["uPreviousDepth",1\],\["uPreviousVolume",2\],\["uPreviousAccumulation",3\]/);
  assert.match(webgl,/\["uShadowAtlas",4\],\["uClusterLightData",5\],\["uClusterRange",6\],\["uClusterIndices",7\]/);
  assert.match(webgl,/gl\.uniform1i\(this\.postUniforms\.uFroxelVolume,8\)/);
  assert.match(webgl,/gl\.uniform1i\(this\.uniforms\.uLtcMatrix,10\)/);
  assert.match(webgl,/gl\.uniform1i\(this\.uniforms\.uLtcAmplitude,11\)/);
  assert.match(webgl,/gl\.uniform1i\(this\.uniforms\.uAreaLightData,12\)/);
  assert.match(webgl,/gl\.uniform1i\(this\.uniforms\.uReflectionProbeArray,13\)/);
  assert.match(webgl,/gl\.uniform1i\(this\.uniforms\.uReflectionProbeData,14\)/);
  assert.match(webgl,/MAX_TEXTURE_IMAGE_UNITS\)<16/);
});

test("world-space Radiance Cache is sampled by both material backends and updated by the renderer",async()=>{
  const [webgpu,webgl,renderer]=await Promise.all([
    readEngineFile("webgpu-backend.js"),readEngineFile("webgl2-backend.js"),readEngineFile("renderer.js")
  ]);
  assert.match(webgpu,/@group\(0\) @binding\(13\) var radianceCacheTexture: texture_3d/);
  assert.match(webgpu,/radianceCacheSampler/);
  assert.match(webgpu,/textureSampleLevel\(radianceCacheTexture/);
  assert.match(webgpu,/minBindingSize:784/);
  assert.match(webgpu,/createRadianceCacheResources\(\)/);
  assert.match(webgpu,/uploadRadianceCache\(scene\)/);
  assert.match(webgpu,/data\.set\(\[material\.waterDroplet\?1:0,material\.normalScale\?\?1,material\.occlusionStrength\?\?1,materialOptics\.ior\],188\)/);
  assert.match(webgl,/uniform sampler3D uRadianceCache/);
  assert.match(webgl,/texture\(uRadianceCache,cacheUv\)/);
  assert.match(webgl,/gl\.texStorage3D\(gl\.TEXTURE_3D,1,gl\.RGBA16F,size,size,size\)/);
  assert.match(webgl,/gl\.uniform1i\(this\.uniforms\.uRadianceCache,15\)/);
  assert.match(webgl,/uploadRadianceCache\(scene\)/);
  assert.match(renderer,/new WorldRadianceCache/);
  assert.match(renderer,/setRadianceCacheSamples\(/);
  assert.match(renderer,/requires a visibilityTest callback/);
  assert.match(renderer,/clearRadianceCache\(/);
  assert.match(renderer,/radianceCacheUpdateInterval/);
  assert.match(renderer,/refreshRadianceCache\(/);
  assert.match(renderer,/exportIrradianceVolume/);
});

test("water droplet materials activate optical transmission in both backends",async()=>{
  const [webgpu,webgl,renderer]=await Promise.all([
    readEngineFile("webgpu-backend.js"),readEngineFile("webgl2-backend.js"),readEngineFile("renderer.js")
  ]);
  assert.match(webgpu,/waterParams: vec4<f32>/);
  assert.match(webgpu,/max\(max\(wetness,uniforms\.waterParams\.x\),select\(0\.0,1\.0,waterModel\)\)/);
  assert.match(webgl,/uniform float uWaterDroplet/);
  assert.match(webgl,/max\(max\(wetness,uWaterDroplet\),waterModel\?1\.0:0\.0\)/);
  assert.match(renderer,/waterDroplet:true/);
  assert.match(renderer,/spawnWaterDroplet\(/);
  assert.match(renderer,/updateWaterDropletEffects\(/);
  assert.match(renderer,/waterSurface\.addImpact\(drip\.x,drip\.z,drip\.impulse,drip\.radius\)/);
});

test("water refraction rejects foreground depth and gates Beer-Lambert transmission",async()=>{
  const [webgpu,webgl]=await Promise.all([
    readEngineFile("webgpu-backend.js"),readEngineFile("webgl2-backend.js")
  ]);
  for(const source of [webgpu,webgl]){
    assert.match(source,/behindDepth<=centerDepth\+minimumThickness/);
    assert.match(source,/refractOffset\*=0\.5/);
    assert.match(source,/thicknessConfidence=smoothstep/);
    assert.match(source,/exp\(-max\(optics\.rgb/);
    assert.match(source,/1\.0-fresnel\).*thicknessConfidence/);
    assert.match(source,/refract\(/);
    assert.match(source,/etaIncident/);
    assert.match(source,/sinTransmittedSquared/);
  }
});

test("WebGL2 froxel uses the same bounded multi-scattering phase orders as WebGPU",async()=>{
  const [webgpu,webgl]=await Promise.all([
    readEngineFile("webgpu-backend.js"),readEngineFile("webgl2-backend.js")
  ]);
  assert.match(webgpu,/froxelMultipleScatteringPhase/);
  assert.match(webgl,/multipleScatteringPhase/);
  assert.match(webgl,/phaseHGAnisotropy\(c,g\*g\*g\)/);
  assert.match(webgl,/translationDelta<8\.0&&rotationDelta<0\.35/);
  assert.match(webgpu,/projectionDelta<0\.001/);
  assert.match(webgl,/projectionDelta<0\.001/);
});


test("both native shaders provide separate wood anisotropy, glass and water dielectric paths",async()=>{
  const [webgpu,webgl]=await Promise.all([
    readEngineFile("webgpu-backend.js"),readEngineFile("webgl2-backend.js")
  ]);
  for(const source of [webgpu,webgl]){
    assert.match(source,/distributionAnisotropicGGX/);
    assert.match(source,/geometrySmithAnisotropic/);
    assert.match(source,/surfaceModel/);
    assert.match(source,/woodModel/);
    assert.match(source,/glassModel/);
    assert.match(source,/waterModel/);
    assert.match(source,/dielectricF0/);
    assert.match(source,/uMaterialIor|waterParams\.w/);
    assert.match(source,/glassAbsorption/);
    assert.match(source,/groundMask=.*geometricNormal/);
    assert.match(source,/planarRadiance\*environmentFresnel/);
    assert.match(source,/woodHeight/);
    assert.match(source,/woodGradient/);
    assert.match(source,/materialAnisotropy=clamp/);
  }
});

test("metal material model does not enter the water transmission and wave-simulation shader path",async()=>{
  const [webgpu,webgl]=await Promise.all([
    readEngineFile("webgpu-backend.js"),readEngineFile("webgl2-backend.js")
  ]);
  assert.match(webgpu,/waterModel=surfaceModel>2\.5&&surfaceModel<3\.5/);
  assert.match(webgl,/waterModel=surfaceModel>2\.5&&surfaceModel<3\.5/);
  assert.match(webgpu,/metallic=select\(rawMetallic,0\.0,glassModel\|\|waterModel\)/);
  assert.match(webgl,/metallic=\(glassModel\|\|waterModel\)\?0\.0:rawMetallic/);
});

test("degenerate UV tangent frames fall back to a finite orthonormal basis on both backends",async()=>{
  const [webgpu,webgl]=await Promise.all([
    readEngineFile("webgpu-backend.js"),readEngineFile("webgl2-backend.js")
  ]);
  assert.match(webgpu,/dot\(tangent,tangent\)<1e-8/);
  assert.match(webgpu,/tangent=normalize\(tangent\)/);
  assert.match(webgpu,/bitangent=normalize\(cross\(n,tangent\)\)\*handedness/);
  assert.match(webgl,/dot\(tangent,tangent\)<1e-8/);
  assert.match(webgl,/tangent=normalize\(tangent\)/);
  assert.match(webgl,/bitangent=normalize\(cross\(normal,tangent\)\)\*handedness/);
});

test("dry non-water materials bypass puddle noise and water heightfield loads",async()=>{
  const [webgpu,webgl]=await Promise.all([
    readEngineFile("webgpu-backend.js"),readEngineFile("webgl2-backend.js")
  ]);
  assert.match(webgpu,/if\(uniforms\.surfaceParams\.y>0\.001&&groundMask>0\.001/);
  assert.match(webgpu,/if\(waterFilm>0\.001&&\(uniforms\.surfaceParams\.z>0\.001\|\|puddleMask>0\.001\)\)/);
  assert.match(webgl,/if\(uSurface\.y>0\.001&&groundMask>0\.001/);
  assert.match(webgl,/if\(waterFilm>0\.001&&\(uSurface\.z>0\.001\|\|puddleMask>0\.001\)\)/);
});

test("clearcoat and spectral thin-film coatings are evaluated by both rendering backends",async()=>{
  const [webgpu,webgl,batching,materials]=await Promise.all([
    readEngineFile("webgpu-backend.js"),readEngineFile("webgl2-backend.js"),
    readEngineFile("batching.js"),readEngineFile("material-models.js")
  ]);
  for(const shader of [webgpu,webgl]){
    assert.match(shader,/thinFilmChannel/);
    assert.match(shader,/thinFilmReflectance/);
    assert.match(shader,/materialExtras|uMaterialExtras/);
    assert.match(shader,/clearcoat/);
    assert.match(shader,/coatRoughness/);
    assert.match(shader,/coatAttenuation/);
  }
  assert.match(webgpu,/minBindingSize:784/);
  assert.match(webgpu,/new Float32Array\(196\)/);
  assert.match(webgpu,/data\.set\(\[\s*Math\.max\(0,Math\.min\(1,Number\(material\.clearcoat\)/);
  assert.match(webgl,/uMaterialExtras/);
  assert.match(batching,/clearcoatRoughness/);
  assert.match(batching,/thinFilmThickness/);
  assert.match(materials,/thinFilmReflectance/);
});


test("split-sum BRDF integration is sampled by both PBR backends without adding a WebGL2 sampler",async()=>{
  const [webgpu,webgl]=await Promise.all([
    readEngineFile("webgpu-backend.js"),readEngineFile("webgl2-backend.js")
  ]);
  assert.match(webgpu,/textureSampleLevel\(ltcAmplitudeTexture,ltcSampler,brdfUv,0\.0\)\.zw/);
  assert.match(webgl,/texture\(uLtcAmplitude,brdfUv\)\.zw/);
  assert.match(webgpu,/splitSumFresnel=f0\*integratedBrdf\.x/);
  assert.match(webgl,/splitSumFresnel=f0\*integratedBrdf\.x/);
  assert.match(webgl,/gl\.uniform1i\(this\.uniforms\.uLtcAmplitude,11\)/);
  assert.doesNotMatch(webgl,/uniform sampler2D uBrdfIntegrationLut/);
});


test("SSR uses GGX roughness sampling and validates reconstructed hit position and facing normals on both backends",async()=>{
  const [webgpu,webgl]=await Promise.all([
    readEngineFile("webgpu-backend.js"),readEngineFile("webgl2-backend.js")
  ]);
  for(const shader of [webgpu,webgl]){
    assert.match(shader,/sampleGgxReflection/);
    assert.match(shader,/ssrHash21/);
    assert.match(shader,/hitFacing/);
    assert.match(shader,/positionTolerance/);
    assert.match(shader,/reconstructedHit/);
    assert.match(shader,/smoothstep\(0\.01,0\.28,hitFacing\)/);
  }
  assert.match(webgpu,/textureLoad\(normalTexture,hitCoord,0\)/);
  assert.match(webgl,/texelFetch\(uNormalTexture,hitCoord,0\)/);
  assert.match(webgpu,/let ssrDirection=sampleGgxReflection/);
  assert.match(webgl,/vec3 ssrDirection=sampleGgxReflection/);
});


test("color grading is evaluated before tone mapping on WebGPU and WebGL2",async()=>{
  const [webgpu,webgl,renderer]=await Promise.all([
    readEngineFile("webgpu-backend.js"),
    readEngineFile("webgl2-backend.js"),
    readEngineFile("renderer.js")
  ]);
  assert.match(webgpu,/applyColorGrading\(\(color\*ao\+bloom\)\*max\(settings\.depth\.y/);
  assert.match(webgl,/applyColorGrading\(\(color\*ao\+bloom\)\*max\(uExposure/);
  for(const shader of [webgpu,webgl]){
    assert.match(shader,/colorLift|uColorLift/);
    assert.match(shader,/colorGamma|uColorGamma/);
    assert.match(shader,/colorGain|uColorGain/);
  }
  assert.match(webgpu,/postValues\.set\(\[lift\[0\],lift\[1\],lift\[2\],grading\.saturation\?\?1\],80\)/);
  assert.match(webgpu,/createBuffer\(\{size:384,usage:GPUBufferUsage\.UNIFORM/);
  assert.match(webgl,/uColorLift/);
  assert.match(renderer,/setColorGrading\(settings=\{\}\)/);
  assert.match(renderer,/resetColorGrading\(\)/);
});
