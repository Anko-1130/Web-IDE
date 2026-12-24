import { mat4Model, mat4NormalModel } from "./math.js";

const WGSL = `
struct SceneUniforms {
  viewProjection: mat4x4<f32>,
  model: mat4x4<f32>,
  normalMatrix: mat4x4<f32>,
  baseColor: vec4<f32>,
  material: vec4<f32>,
  lightDirection: vec4<f32>,
  cameraPosition: vec4<f32>,
  lightViewProjection: mat4x4<f32>,
  environmentTop: vec4<f32>,
  environmentBottom: vec4<f32>,
  fogColor: vec4<f32>,
  environmentParams: vec4<f32>,
};

@group(0) @binding(0) var<uniform> uniforms: SceneUniforms;
@group(0) @binding(1) var shadowTexture: texture_depth_2d;
@group(0) @binding(2) var shadowSampler: sampler_comparison;

struct VertexInput {
  @location(0) position: vec3<f32>,
  @location(1) normal: vec3<f32>,
};

struct VertexOutput {
  @builtin(position) position: vec4<f32>,
  @location(0) worldPosition: vec3<f32>,
  @location(1) worldNormal: vec3<f32>,
  @location(2) lightPosition: vec4<f32>,
};

@vertex
fn vertexMain(input: VertexInput) -> VertexOutput {
  var output: VertexOutput;
  let world = uniforms.model * vec4<f32>(input.position, 1.0);
  let cameraClip = uniforms.viewProjection * world;
  output.position = vec4<f32>(cameraClip.xy, (cameraClip.z + cameraClip.w) * 0.5, cameraClip.w);
  output.worldPosition = world.xyz;
  output.worldNormal = normalize((uniforms.normalMatrix * vec4<f32>(input.normal, 0.0)).xyz);
  let lightClip = uniforms.lightViewProjection * world;
  output.lightPosition = vec4<f32>(lightClip.xy, (lightClip.z + lightClip.w) * 0.5, lightClip.w);
  return output;
}

fn fresnelSchlick(cosine: f32, f0: vec3<f32>) -> vec3<f32> {
  return f0 + (vec3<f32>(1.0) - f0) * pow(clamp(1.0 - cosine, 0.0, 1.0), 5.0);
}
fn distributionGGX(n: vec3<f32>, h: vec3<f32>, roughness: f32) -> f32 {
  let a = roughness * roughness;
  let a2 = a * a;
  let ndh = max(dot(n, h), 0.0);
  let d = ndh * ndh * (a2 - 1.0) + 1.0;
  return a2 / max(3.14159265 * d * d, 0.0001);
}
fn geometrySchlickGGX(ndv: f32, roughness: f32) -> f32 {
  let r = roughness + 1.0;
  let k = (r * r) / 8.0;
  return ndv / max(ndv * (1.0 - k) + k, 0.0001);
}
fn geometrySmith(n: vec3<f32>, v: vec3<f32>, l: vec3<f32>, roughness: f32) -> f32 {
  return geometrySchlickGGX(max(dot(n, v), 0.0), roughness) *
         geometrySchlickGGX(max(dot(n, l), 0.0), roughness);
}
fn aces(x: vec3<f32>) -> vec3<f32> {
  let a = 2.51; let b = 0.03; let c = 2.43; let d = 0.59; let e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), vec3<f32>(0.0), vec3<f32>(1.0));
}

fn shadowVisibility(input: VertexOutput, n: vec3<f32>, l: vec3<f32>) -> f32 {
  let ndc = input.lightPosition.xyz / input.lightPosition.w;
  let uv = vec2<f32>(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
  let depth = ndc.z;
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0 || depth > 1.0) { return 1.0; }
  let texel = 1.0 / vec2<f32>(textureDimensions(shadowTexture));
  let bias = max(0.0015 * (1.0 - dot(n, l)), 0.00035);
  var visibility = 0.0;
  for (var y: i32 = -1; y <= 1; y = y + 1) {
    for (var x: i32 = -1; x <= 1; x = x + 1) {
      let offset = vec2<f32>(f32(x), f32(y)) * texel;
      visibility += textureSampleCompare(shadowTexture, shadowSampler, uv + offset, depth - bias);
    }
  }
  return visibility / 9.0;
}

@fragment
fn fragmentMain(input: VertexOutput) -> @location(0) vec4<f32> {
  if (uniforms.material.w > 0.5) {
    return vec4<f32>(uniforms.baseColor.rgb, uniforms.baseColor.a);
  }
  let n = normalize(input.worldNormal);
  let v = normalize(uniforms.cameraPosition.xyz - input.worldPosition);
  let l = normalize(-uniforms.lightDirection.xyz);
  let h = normalize(v + l);
  let metallic = clamp(uniforms.material.x, 0.0, 1.0);
  let roughness = clamp(uniforms.material.y, 0.045, 1.0);
  let ndl = max(dot(n, l), 0.0);
  let ndv = max(dot(n, v), 0.001);
  let f0 = mix(vec3<f32>(0.04), uniforms.baseColor.rgb, metallic);
  let f = fresnelSchlick(max(dot(h, v), 0.0), f0);
  let d = distributionGGX(n, h, roughness);
  let g = geometrySmith(n, v, l, roughness);
  let specular = (d * g * f) / max(4.0 * ndv * max(ndl, 0.001), 0.001);
  let kd = (vec3<f32>(1.0) - f) * (1.0 - metallic);
  let direct = (kd * uniforms.baseColor.rgb / 3.14159265 + specular) * ndl * 3.2 *
    shadowVisibility(input, n, l);
  let diffuseEnvironment = mix(uniforms.environmentBottom.rgb, uniforms.environmentTop.rgb, clamp(n.y * 0.5 + 0.5, 0.0, 1.0));
  let ambient = uniforms.baseColor.rgb * diffuseEnvironment * 0.34 * (1.0 - metallic);
  let reflected = reflect(-v, n);
  var specularEnvironment = mix(uniforms.environmentBottom.rgb, uniforms.environmentTop.rgb, clamp(reflected.y * 0.5 + 0.5, 0.0, 1.0));
  let environmentFresnel = fresnelSchlick(ndv, f0);
  specularEnvironment *= environmentFresnel * (1.0 - roughness * 0.84) * uniforms.environmentParams.y;
  let mapped = aces(direct + ambient + specularEnvironment);
  let fogAmount = 1.0 - exp(-length(uniforms.cameraPosition.xyz - input.worldPosition) * uniforms.environmentParams.x);
  let fogged = mix(mapped, uniforms.fogColor.rgb, clamp(fogAmount, 0.0, 0.86));
  let color = pow(fogged, vec3<f32>(1.0 / 2.2));
  return vec4<f32>(color, uniforms.baseColor.a);
}
`;

export class WebGPUBackend {
  constructor(canvas) {
    this.canvas = canvas;
    this.kind = "WebGPU";
    this.drawCalls = 0;
    this.resources = new Map();
    this.objectResources = new Map();
    this.device = null;
    this.context = null;
    this.format = null;
    this.depthTexture = null;
    this.depthSize = [0, 0];
    this.pipelines = null;
    this.bindGroupLayout = null;
  }

  async initialize() {
    if (!navigator.gpu) throw new Error("WebGPU is not available in this browser.");
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
    if (!adapter) throw new Error("No compatible WebGPU adapter was found.");
    this.device = await adapter.requestDevice();
    this.device.lost.then(info => {
      this.lostReason = info.message || info.reason || "WebGPU device lost";
      window.dispatchEvent(new CustomEvent("engine-device-lost", { detail: this.lostReason }));
    });
    const context = this.canvas.getContext("webgpu");
    if (!context) throw new Error("Unable to create a WebGPU canvas context.");
    this.context = context;
    this.format = navigator.gpu.getPreferredCanvasFormat();
    context.configure({ device: this.device, format: this.format, alphaMode: "premultiplied" });

    this.shadowSize = 1024;
    this.shadowTexture = this.device.createTexture({
      size: [this.shadowSize, this.shadowSize, 1],
      format: "depth32float",
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING
    });
    this.shadowView = this.shadowTexture.createView();
    this.shadowSampler = this.device.createSampler({
      addressModeU: "clamp-to-edge", addressModeV: "clamp-to-edge",
      magFilter: "nearest", minFilter: "nearest", compare: "less-equal"
    });
    this.shadowBindGroupLayout = this.device.createBindGroupLayout({
      entries: [{
        binding: 0,
        visibility: GPUShaderStage.VERTEX,
        buffer: { type: "uniform", minBindingSize: 384 }
      }]
    });
    this.bindGroupLayout = this.device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: "uniform", minBindingSize: 384 } },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "depth", viewDimension: "2d" } },
        { binding: 2, visibility: GPUShaderStage.FRAGMENT, sampler: { type: "comparison" } }
      ]
    });
    const module = this.device.createShaderModule({ code: WGSL });
    const compilationInfo = await module.getCompilationInfo();
    const shaderErrors = compilationInfo.messages.filter(message => message.type === "error");
    if (shaderErrors.length) {
      throw new Error("WebGPU shader compilation failed: " + shaderErrors.map(message => message.message).join("\\n"));
    }
    this.device.pushErrorScope("validation");
    const pipelineLayout = this.device.createPipelineLayout({ bindGroupLayouts: [this.bindGroupLayout] });
    const shadowPipelineLayout = this.device.createPipelineLayout({ bindGroupLayouts: [this.shadowBindGroupLayout] });
    const makePipeline = topology => this.device.createRenderPipeline({
      layout: pipelineLayout,
      vertex: {
        module, entryPoint: "vertexMain",
        buffers: [{
          arrayStride: 24,
          attributes: [
            { shaderLocation: 0, offset: 0, format: "float32x3" },
            { shaderLocation: 1, offset: 12, format: "float32x3" }
          ]
        }]
      },
      fragment: {
        module, entryPoint: "fragmentMain",
        targets: [{
          format: this.format,
          blend: {
            color: { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha", operation: "add" },
            alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" }
          }
        }]
      },
      primitive: { topology, cullMode: topology === "triangle-list" ? "back" : "none" },
      depthStencil: {
        format: "depth24plus",
        depthWriteEnabled: true,
        depthCompare: "less-equal"
      }
    });
    this.pipelines = {
      "triangle-list": makePipeline("triangle-list"),
      "line-list": makePipeline("line-list")
    };
    this.shadowPipeline = this.device.createRenderPipeline({
      layout: shadowPipelineLayout,
      vertex: {
        module, entryPoint: "shadowVertexMain",
        buffers: [{
          arrayStride: 24,
          attributes: [
            { shaderLocation: 0, offset: 0, format: "float32x3" },
            { shaderLocation: 1, offset: 12, format: "float32x3" }
          ]
        }]
      },
      primitive: { topology: "triangle-list", cullMode: "back" },
      depthStencil: { format: "depth32float", depthWriteEnabled: true, depthCompare: "less" }
    });
    const pipelineError = await this.device.popErrorScope();
    if (pipelineError) throw new Error("WebGPU pipeline validation failed: " + pipelineError.message);
    return this;
  }

  setShadowResolution(size) {
    if (!this.device || size === this.shadowSize) return;
    if (this.shadowTexture) this.shadowTexture.destroy();
    this.shadowSize = size;
    this.shadowTexture = this.device.createTexture({
      size: [this.shadowSize, this.shadowSize, 1],
      format: "depth32float",
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING
    });
    this.shadowView = this.shadowTexture.createView();
    for (const resource of this.objectResources.values()) {
      resource.bindGroup = this.device.createBindGroup({
        layout: this.bindGroupLayout,
        entries: [
          { binding: 0, resource: { buffer: resource.uniformBuffer, offset: 0, size: 384 } },
          { binding: 1, resource: this.shadowView },
          { binding: 2, resource: this.shadowSampler }
        ]
      });
    }
  }

  resize(width, height) {
    if (!this.device) return;
    this.canvas.width = Math.max(1, width);
    this.canvas.height = Math.max(1, height);
    if (this.depthTexture) this.depthTexture.destroy();
    this.depthTexture = this.device.createTexture({
      size: [this.canvas.width, this.canvas.height, 1],
      format: "depth24plus",
      usage: GPUTextureUsage.RENDER_ATTACHMENT
    });
    this.depthSize = [this.canvas.width, this.canvas.height];
  }

  getResource(object) {
    const geometry = object.geometry;
    let geometryResource = this.resources.get(geometry);
    if (!geometryResource) {
      const vertexBuffer = this.device.createBuffer({
        size: geometry.vertices.byteLength,
        usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST
      });
      this.device.queue.writeBuffer(vertexBuffer, 0, geometry.vertices);
      geometryResource = { vertexBuffer, count: geometry.count, topology: geometry.topology };
      this.resources.set(geometry, geometryResource);
    }

    let resource = this.objectResources.get(object);
    if (resource && resource.geometry !== geometry) {
      resource.uniformBuffer.destroy();
      this.objectResources.delete(object);
      resource = null;
    }
    if (resource) return resource;

    const uniformBuffer = this.device.createBuffer({
      size: 512,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
    });
    const bindGroup = this.device.createBindGroup({
      layout: this.bindGroupLayout,
      entries: [
        { binding: 0, resource: { buffer: uniformBuffer, offset: 0, size: 384 } },
        { binding: 1, resource: this.shadowView },
        { binding: 2, resource: this.shadowSampler }
      ]
    });
    const shadowBindGroup = this.device.createBindGroup({
      layout: this.shadowBindGroupLayout,
      entries: [{ binding: 0, resource: { buffer: uniformBuffer, offset: 0, size: 384 } }]
    });
    resource = {
      geometry, vertexBuffer: geometryResource.vertexBuffer, uniformBuffer,
      bindGroup, shadowBindGroup, count: geometryResource.count, topology: geometryResource.topology
    };
    this.objectResources.set(object, resource);
    return resource;
  }

  render(scene, viewProjection, cameraPosition, timeSeconds, lightViewProjection, visibleObjects = scene.objects) {
    if (!this.device || !this.context || !this.depthTexture) return;
    this.drawCalls = 0;
    const encoder = this.device.createCommandEncoder();
    for (const object of scene.objects) {
      const resource = this.getResource(object);
      const rotation = (object.rotationY || 0) + (object.rotationSpeed || 0) * timeSeconds;
      const model = mat4Model(new Float32Array(16), object.position, rotation, object.scale);
      const uniforms = new Float32Array(96);
      uniforms.set(viewProjection, 0);
      uniforms.set(model, 16);
      const normalMatrix = mat4NormalModel(new Float32Array(16), rotation, object.scale);
      uniforms.set(normalMatrix, 32);
      uniforms.set([object.color[0], object.color[1], object.color[2], object.opacity ?? 1], 48);
      uniforms.set([object.metalness || 0, object.roughness ?? 0.72, 0, object.unlit ? 1 : 0], 52);
      uniforms.set([scene.lightDirection[0], scene.lightDirection[1], scene.lightDirection[2], 0], 56);
      uniforms.set([cameraPosition[0], cameraPosition[1], cameraPosition[2], 1], 60);
      uniforms.set(lightViewProjection, 64);
      uniforms.set([scene.environmentTop[0], scene.environmentTop[1], scene.environmentTop[2], 0], 80);
      uniforms.set([scene.environmentBottom[0], scene.environmentBottom[1], scene.environmentBottom[2], 0], 84);
      uniforms.set([scene.fogColor[0], scene.fogColor[1], scene.fogColor[2], 0], 88);
      uniforms.set([scene.fogDensity, scene.environmentIntensity, 0, 0], 92);
      this.device.queue.writeBuffer(resource.uniformBuffer, 0, uniforms);
    }
    const shadowPass = encoder.beginRenderPass({
      colorAttachments: [],
      depthStencilAttachment: {
        view: this.shadowView,
        depthClearValue: 1,
        depthLoadOp: "clear",
        depthStoreOp: "store"
      }
    });
    shadowPass.setPipeline(this.shadowPipeline);
    for (const object of scene.objects) {
      if (object.geometry.topology === "line-list" || object.castShadow === false) continue;
      const resource = this.getResource(object);
      shadowPass.setBindGroup(0, resource.shadowBindGroup);
      shadowPass.setVertexBuffer(0, resource.vertexBuffer);
      shadowPass.draw(resource.count);
      this.drawCalls++;
    }
    shadowPass.end();
    const pass = encoder.beginRenderPass({
      colorAttachments: [{
        view: this.context.getCurrentTexture().createView(),
        clearValue: { r: scene.clearColor[0], g: scene.clearColor[1], b: scene.clearColor[2], a: 0 },
        loadOp: "clear",
        storeOp: "store"
      }],
      depthStencilAttachment: {
        view: this.depthTexture.createView(),
        depthClearValue: 1,
        depthLoadOp: "clear",
        depthStoreOp: "store"
      }
    });
    for (const object of visibleObjects) {
      const resource = this.getResource(object);
      pass.setPipeline(this.pipelines[resource.topology] || this.pipelines["triangle-list"]);
      pass.setBindGroup(0, resource.bindGroup);
      pass.setVertexBuffer(0, resource.vertexBuffer);
      pass.draw(resource.count);
      this.drawCalls++;
    }
    pass.end();
    this.device.queue.submit([encoder.finish()]);
  }

  dispose() {
    for (const resource of this.objectResources.values()) resource.uniformBuffer.destroy();
    for (const resource of this.resources.values()) resource.vertexBuffer.destroy();
    this.objectResources.clear();
    this.resources.clear();
    if (this.depthTexture) this.depthTexture.destroy();
    if (this.shadowTexture) this.shadowTexture.destroy();
    if (this.device) this.device.destroy();
    this.device = null;
    this.context = null;
  }
}
