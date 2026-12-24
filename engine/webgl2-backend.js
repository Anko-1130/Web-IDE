import { mat4LookAt } from "./math.js";

const VERTEX_SHADER = [
"#version 300 es",
"precision highp float;",
"layout(location=0) in vec3 aPosition;",
"layout(location=1) in vec3 aNormal;",
"uniform mat4 uViewProjection;",
"uniform mat4 uViewMatrix;",
"uniform mat4 uLightViewProjection[3];",
"layout(location=2) in vec4 aModel0;",
"layout(location=3) in vec4 aModel1;",
"layout(location=4) in vec4 aModel2;",
"layout(location=5) in vec4 aModel3;",
"layout(location=6) in vec4 aNormal0;",
"layout(location=7) in vec4 aNormal1;",
"layout(location=8) in vec4 aNormal2;",
"layout(location=9) in vec4 aNormal3;",
"out vec3 vWorldPosition;",
"out vec3 vWorldNormal;",
"out vec4 vLightPosition0;",
"out vec4 vLightPosition1;",
"out vec4 vLightPosition2;",
"out float vViewDepth;",
"void main() {",
"  mat4 model = mat4(aModel0,aModel1,aModel2,aModel3);",
"  mat4 normalMatrix = mat4(aNormal0,aNormal1,aNormal2,aNormal3);",
"  vec4 world = model * vec4(aPosition, 1.0);",
"  vWorldPosition = world.xyz;",
"  vWorldNormal = normalize((normalMatrix * vec4(aNormal, 0.0)).xyz);",
"  vLightPosition0 = uLightViewProjection[0] * world;",
"  vLightPosition1 = uLightViewProjection[1] * world;",
"  vLightPosition2 = uLightViewProjection[2] * world;",
"  vViewDepth = -(uViewMatrix * world).z;",
"  gl_Position = uViewProjection * world;",
"}"
].join("\n");

const FRAGMENT_SHADER = [
"#version 300 es",
"precision highp float;",
"in vec3 vWorldPosition;",
"in vec3 vWorldNormal;",
"in vec4 vLightPosition0;",
"in vec4 vLightPosition1;",
"in vec4 vLightPosition2;",
"in float vViewDepth;",
"uniform vec4 uBaseColor;",
"uniform vec4 uMaterial;",
"uniform vec3 uLightDirection;",
"uniform vec3 uCameraPosition;",
"uniform sampler2D uShadowMap;",
"uniform vec2 uShadowTexel;",
"uniform vec3 uCascadeSplits;",
"uniform vec3 uEnvironmentTop;",
"uniform vec3 uEnvironmentBottom;",
"uniform vec3 uFogColor;",
"uniform vec2 uEnvironmentParams;",
"out vec4 outColor;",
"const float PI = 3.14159265359;",
"vec3 fresnelSchlick(float cosine, vec3 f0) { return f0 + (1.0 - f0) * pow(clamp(1.0 - cosine, 0.0, 1.0), 5.0); }",
"float distributionGGX(vec3 n, vec3 h, float roughness) { float a=roughness*roughness; float a2=a*a; float ndh=max(dot(n,h),0.0); float d=ndh*ndh*(a2-1.0)+1.0; return a2/max(PI*d*d,0.0001); }",
"float geometrySchlickGGX(float ndv, float roughness) { float r=roughness+1.0; float k=(r*r)/8.0; return ndv/max(ndv*(1.0-k)+k,0.0001); }",
"float geometrySmith(vec3 n, vec3 v, vec3 l, float roughness) { return geometrySchlickGGX(max(dot(n,v),0.0),roughness)*geometrySchlickGGX(max(dot(n,l),0.0),roughness); }",
"vec3 aces(vec3 x) { const float a=2.51,b=0.03,c=2.43,d=0.59,e=0.14; return clamp((x*(a*x+b))/(x*(c*x+d)+e),0.0,1.0); }",
"float sampleCascade(vec4 lightPosition, int cascade, vec3 n, vec3 l) {",
"  vec3 projected = lightPosition.xyz / lightPosition.w * 0.5 + 0.5;",
"  if (projected.x < 0.0 || projected.x > 1.0 || projected.y < 0.0 || projected.y > 1.0 || projected.z < 0.0 || projected.z > 1.0) return 1.0;",
"  float bias = max(0.0012 * (1.0 - dot(n,l)), 0.00025);",
"  float tileMin = float(cascade) / 3.0 + uShadowTexel.x;",
"  float tileMax = float(cascade + 1) / 3.0 - uShadowTexel.x;",
"  float visibility = 0.0;",
"  for (int x=-1; x<=1; x++) for (int y=-1; y<=1; y++) {",
"    vec2 uv = vec2(clamp((projected.x + float(cascade)) / 3.0 + float(x)*uShadowTexel.x, tileMin, tileMax), clamp(projected.y + float(y)*uShadowTexel.y, uShadowTexel.y, 1.0-uShadowTexel.y));",
"    float depth = texture(uShadowMap, uv).r;",
"    visibility += projected.z - bias <= depth ? 1.0 : 0.0;",
"  }",
"  return visibility / 9.0;",
"}",
"float shadowVisibility(vec3 n, vec3 l) {",
"  if (vViewDepth <= uCascadeSplits.x) return sampleCascade(vLightPosition0,0,n,l);",
"  if (vViewDepth <= uCascadeSplits.y) return sampleCascade(vLightPosition1,1,n,l);",
"  if (vViewDepth <= uCascadeSplits.z) return sampleCascade(vLightPosition2,2,n,l);",
"  return 1.0;",
"}",
"void main() {",
"  if (uMaterial.w > 0.5) { outColor=vec4(uBaseColor.rgb,uBaseColor.a); return; }",
"  vec3 n=normalize(vWorldNormal); vec3 v=normalize(uCameraPosition-vWorldPosition);",
"  vec3 l=normalize(-uLightDirection); vec3 h=normalize(v+l);",
"  float metallic=clamp(uMaterial.x,0.0,1.0); float roughness=clamp(uMaterial.y,0.045,1.0);",
"  float ndl=max(dot(n,l),0.0); float ndv=max(dot(n,v),0.001);",
"  vec3 f0=mix(vec3(0.04),uBaseColor.rgb,metallic); vec3 f=fresnelSchlick(max(dot(h,v),0.0),f0);",
"  float d=distributionGGX(n,h,roughness); float g=geometrySmith(n,v,l,roughness);",
"  vec3 specular=(d*g*f)/max(4.0*ndv*max(ndl,0.001),0.001);",
"  vec3 kd=(vec3(1.0)-f)*(1.0-metallic); vec3 direct=(kd*uBaseColor.rgb/PI+specular)*ndl*3.2; direct *= shadowVisibility(n,l);",
"  vec3 diffuseEnvironment=mix(uEnvironmentBottom,uEnvironmentTop,clamp(n.y*0.5+0.5,0.0,1.0));",
"  vec3 ambient=uBaseColor.rgb*diffuseEnvironment*0.34*(1.0-metallic);",
"  vec3 reflected=reflect(-v,n);",
"  vec3 specularEnvironment=mix(uEnvironmentBottom,uEnvironmentTop,clamp(reflected.y*0.5+0.5,0.0,1.0));",
"  vec3 environmentFresnel=fresnelSchlick(ndv,f0);",
"  specularEnvironment*=environmentFresnel*(1.0-roughness*0.84)*uEnvironmentParams.y;",
"  vec3 color=aces(direct+ambient+specularEnvironment);",
"  float fogAmount=1.0-exp(-length(uCameraPosition-vWorldPosition)*uEnvironmentParams.x);",
"  color=mix(color,uFogColor,clamp(fogAmount,0.0,0.86));",
"  color=pow(color,vec3(1.0/2.2));",
"  outColor=vec4(color,uBaseColor.a);",
"}"
].join("\n");

function compileShader(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const message = gl.getShaderInfoLog(shader) || "Unknown shader compilation error";
    gl.deleteShader(shader);
    throw new Error(message);
  }
  return shader;
}

export class WebGL2Backend {
  constructor(canvas) {
    this.canvas = canvas;
    this.kind = "WebGL2";
    this.resources = new Map();
    this.drawCalls = 0;
    this.gl = null;
    this.program = null;
    this.uniforms = null;
  }

  async initialize() {
    const gl = this.canvas.getContext("webgl2", {
      alpha: true, antialias: true, depth: true, stencil: false,
      powerPreference: "high-performance", preserveDrawingBuffer: false
    });
    if (!gl) throw new Error("WebGL2 is unavailable on this device.");
    this.gl = gl;
    const vertex = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
    const fragment = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
    const program = gl.createProgram();
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const message = gl.getProgramInfoLog(program) || "Program link failed";
      gl.deleteProgram(program);
      throw new Error(message);
    }
    this.program = program;
    this.uniforms = Object.fromEntries([
      "uViewProjection", "uViewMatrix", "uBaseColor", "uMaterial",
      "uLightDirection", "uCameraPosition", "uLightViewProjection[0]", "uCascadeSplits", "uShadowMap", "uShadowTexel",
      "uEnvironmentTop", "uEnvironmentBottom", "uFogColor", "uEnvironmentParams"
    ].map(name => [name, gl.getUniformLocation(program, name)]));
    this.createShadowTargets();
    this.shadowProgram = gl.createProgram();
    const shadowVertex = compileShader(gl, gl.VERTEX_SHADER, [
      "#version 300 es", "precision highp float;",
      "layout(location=0) in vec3 aPosition;",
      "layout(location=2) in vec4 aModel0;", "layout(location=3) in vec4 aModel1;",
      "layout(location=4) in vec4 aModel2;", "layout(location=5) in vec4 aModel3;",
      "uniform mat4 uLightViewProjection;",
      "void main(){ mat4 model=mat4(aModel0,aModel1,aModel2,aModel3); gl_Position = uLightViewProjection * model * vec4(aPosition,1.0); }"
    ].join("\n"));
    const shadowFragment = compileShader(gl, gl.FRAGMENT_SHADER, [
      "#version 300 es", "precision highp float;", "void main(){}"
    ].join("\n"));
    gl.attachShader(this.shadowProgram, shadowVertex);
    gl.attachShader(this.shadowProgram, shadowFragment);
    gl.linkProgram(this.shadowProgram);
    gl.deleteShader(shadowVertex);
    gl.deleteShader(shadowFragment);
    if (!gl.getProgramParameter(this.shadowProgram, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(this.shadowProgram) || "Shadow shader link failed");
    }
    this.shadowUniforms = {
      lightViewProjection: gl.getUniformLocation(this.shadowProgram, "uLightViewProjection")
    };
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
    gl.clearColor(0, 0, 0, 0);
    return this;
  }

  createShadowTargets(size = 1024) {
    const gl = this.gl;
    this.shadowSize = size;
    this.shadowTexture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.shadowTexture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, this.shadowSize * 3, this.shadowSize, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
    this.shadowFramebuffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFramebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.shadowTexture, 0);
    gl.drawBuffers([gl.NONE]);
    gl.readBuffer(gl.NONE);
    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    if (status !== gl.FRAMEBUFFER_COMPLETE) throw new Error("WebGL2 shadow framebuffer is incomplete: " + status);
  }

  setShadowResolution(size) {
    if (!this.gl || size === this.shadowSize) return;
    this.gl.deleteTexture(this.shadowTexture);
    this.gl.deleteFramebuffer(this.shadowFramebuffer);
    this.createShadowTargets(size);
  }

  resize(width, height) {
    if (!this.gl) return;
    this.canvas.width = Math.max(1, width);
    this.canvas.height = Math.max(1, height);
    this.gl.viewport(0, 0, this.canvas.width, this.canvas.height);
  }

  getResource(geometry) {
    let resource = this.resources.get(geometry);
    if (resource) return resource;
    const gl = this.gl;
    const vao = gl.createVertexArray();
    const buffer = gl.createBuffer();
    const instanceBuffer = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, geometry.vertices, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
    gl.bindBuffer(gl.ARRAY_BUFFER, instanceBuffer);
    for (let column = 0; column < 8; column++) {
      const location = column + 2;
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, 4, gl.FLOAT, false, 128, column * 16);
      gl.vertexAttribDivisor(location, 1);
    }
    gl.bindVertexArray(null);
    resource = { vao, buffer, instanceBuffer, count: geometry.count, topology: geometry.topology };
    this.resources.set(geometry, resource);
    return resource;
  }

  uploadInstances(resource, data) {
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, resource.instanceBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
  }

  render(scene, viewProjection, cameraPosition, timeSeconds, cascades, visibleObjects = scene.objects, batches = null, postSettings = null) {
    const gl = this.gl;
    if (!gl || !this.program) return;
    this.drawCalls = 0;
    const colorBatches = batches?.colorBatches || visibleObjects.map(object => ({
      geometry: object._resolvedGeometry || object.geometry, material: object,
      instanceCount: 1, instanceData: new Float32Array(32)
    }));
    const shadowBatches = batches?.shadowBatches || [];
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFramebuffer);
    gl.viewport(0, 0, this.shadowSize * 3, this.shadowSize);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.useProgram(this.shadowProgram);
    for (let cascade = 0; cascade < 3; cascade++) {
      gl.viewport(cascade * this.shadowSize, 0, this.shadowSize, this.shadowSize);
      gl.uniformMatrix4fv(this.shadowUniforms.lightViewProjection, false, cascades.matrices[cascade]);
      for (const batch of shadowBatches) {
        const resource = this.getResource(batch.geometry);
        this.uploadInstances(resource, batch.instanceData.subarray(0, batch.instanceCount * 32));
        gl.bindVertexArray(resource.vao);
        gl.drawArraysInstanced(gl.TRIANGLES, 0, resource.count, batch.instanceCount);
        this.drawCalls++;
      }
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(this.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.shadowTexture);
    gl.uniform1i(this.uniforms.uShadowMap, 0);
    gl.uniform2f(this.uniforms.uShadowTexel, 1 / (this.shadowSize * 3), 1 / this.shadowSize);
    gl.uniformMatrix4fv(this.uniforms.uViewProjection, false, viewProjection);
    const viewMatrix = new Float32Array(16);
    // Reconstruct camera view matrix from the view-projection and camera data supplied by the facade.
    const aspect = this.canvas.width / Math.max(1, this.canvas.height);
    const cameraTarget = scene.cameraTarget || [0, 0.85, 0];
    const viewDirection = [
      cameraTarget[0] - cameraPosition[0],
      cameraTarget[1] - cameraPosition[1],
      cameraTarget[2] - cameraPosition[2]
    ];
    const target = [
      cameraPosition[0] + viewDirection[0],
      cameraPosition[1] + viewDirection[1],
      cameraPosition[2] + viewDirection[2]
    ];
    mat4LookAt(viewMatrix, cameraPosition, target);
    gl.uniformMatrix4fv(this.uniforms.uViewMatrix, false, viewMatrix);
    const packedCascades = new Float32Array(48);
    for (let cascade = 0; cascade < 3; cascade++) packedCascades.set(cascades.matrices[cascade], cascade * 16);
    gl.uniformMatrix4fv(this.uniforms["uLightViewProjection[0]"], false, packedCascades);
    gl.uniform3fv(this.uniforms.uCascadeSplits, cascades.splits.subarray(1, 4));
    gl.uniform3fv(this.uniforms.uLightDirection, scene.lightDirection);
    gl.uniform3fv(this.uniforms.uCameraPosition, cameraPosition);
    gl.uniform3fv(this.uniforms.uEnvironmentTop, scene.environmentTop);
    gl.uniform3fv(this.uniforms.uEnvironmentBottom, scene.environmentBottom);
    gl.uniform3fv(this.uniforms.uFogColor, scene.fogColor);
    gl.uniform2f(this.uniforms.uEnvironmentParams, scene.fogDensity, scene.environmentIntensity);

    for (const batch of colorBatches) {
      const resource = this.getResource(batch.geometry);
      this.uploadInstances(resource, batch.instanceData.subarray(0, batch.instanceCount * 32));
      const material = batch.material;
      const color = material.color || [1, 1, 1];
      gl.uniform4f(this.uniforms.uBaseColor, color[0], color[1], color[2], material.opacity ?? 1);
      gl.uniform4f(this.uniforms.uMaterial, material.metalness || 0, material.roughness ?? 0.72, 0, material.unlit ? 1 : 0);
      if (batch.transparent) {
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        gl.depthMask(false);
      } else {
        gl.disable(gl.BLEND);
        gl.depthMask(true);
      }
      gl.bindVertexArray(resource.vao);
      gl.drawArraysInstanced(resource.topology === "line-list" ? gl.LINES : gl.TRIANGLES, 0, resource.count, batch.instanceCount);
      this.drawCalls++;
    }
    gl.depthMask(true);
    gl.bindVertexArray(null);
  }

  dispose() {
    if (!this.gl) return;
    for (const resource of this.resources.values()) {
      this.gl.deleteBuffer(resource.buffer);
      this.gl.deleteBuffer(resource.instanceBuffer);
      this.gl.deleteVertexArray(resource.vao);
    }
    this.resources.clear();
    if (this.shadowTexture) this.gl.deleteTexture(this.shadowTexture);
    if (this.shadowFramebuffer) this.gl.deleteFramebuffer(this.shadowFramebuffer);
    if (this.shadowProgram) this.gl.deleteProgram(this.shadowProgram);
    if (this.program) this.gl.deleteProgram(this.program);
    this.program = null;
    this.gl = null;
  }
}
