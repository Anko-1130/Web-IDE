import { mat4LookAt } from "./math.js";

const VERTEX_SHADER = [
"#version 300 es",
"precision highp float;",
"layout(location=0) in vec3 aPosition;",
"layout(location=1) in vec3 aNormal;",
"layout(location=2) in vec2 aUv;",
"uniform mat4 uViewProjection;",
"uniform mat4 uViewMatrix;",
"uniform mat4 uLightViewProjection[3];",
"layout(location=3) in vec4 aModel0;",
"layout(location=4) in vec4 aModel1;",
"layout(location=5) in vec4 aModel2;",
"layout(location=6) in vec4 aModel3;",
"layout(location=7) in vec4 aNormal0;",
"layout(location=8) in vec4 aNormal1;",
"layout(location=9) in vec4 aNormal2;",
"layout(location=10) in vec4 aNormal3;",
"out vec3 vWorldPosition;",
"out vec3 vWorldNormal;",
"out vec2 vUv;",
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
"  vUv = aUv;",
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
"in vec2 vUv;",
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
"uniform samplerCube uIrradianceMap;",
"uniform samplerCube uPrefilterMap;",
"uniform float uEnvironmentReady;",
"uniform float uPrefilterMaxMip;",
"uniform sampler2D uBaseColorMap;",
"uniform float uHasBaseColorMap;",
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
"  if (vViewDepth <= uCascadeSplits.y) {",
"    float current = sampleCascade(vLightPosition1,1,n,l);",
"    float blendStart = uCascadeSplits.x + (uCascadeSplits.y-uCascadeSplits.x)*0.94;",
"    if (vViewDepth > blendStart) {",
"      float previous = sampleCascade(vLightPosition0,0,n,l);",
"      return mix(previous,current,smoothstep(blendStart,uCascadeSplits.y,vViewDepth));",
"    }",
"    return current;",
"  }",
"  if (vViewDepth <= uCascadeSplits.z) {",
"    float current = sampleCascade(vLightPosition2,2,n,l);",
"    float blendStart = uCascadeSplits.y + (uCascadeSplits.z-uCascadeSplits.y)*0.94;",
"    if (vViewDepth > blendStart) {",
"      float previous = sampleCascade(vLightPosition1,1,n,l);",
"      return mix(previous,current,smoothstep(blendStart,uCascadeSplits.z,vViewDepth));",
"    }",
"    return current;",
"  }",
"  return 1.0;",
"}",
"void main() {",
"  vec4 baseColor=uBaseColor;",
"  if(uHasBaseColorMap>0.5) { vec4 mapSample=texture(uBaseColorMap,vUv); baseColor.rgb*=mapSample.rgb; baseColor.a*=mapSample.a; }",
"  if (uMaterial.w > 0.5) { outColor=vec4(baseColor.rgb,baseColor.a); return; }",
"  vec3 n=normalize(vWorldNormal); vec3 v=normalize(uCameraPosition-vWorldPosition);",
"  vec3 l=normalize(-uLightDirection); vec3 h=normalize(v+l);",
"  float metallic=clamp(uMaterial.x,0.0,1.0); float roughness=clamp(uMaterial.y,0.045,1.0);",
"  float ndl=max(dot(n,l),0.0); float ndv=max(dot(n,v),0.001);",
"  vec3 f0=mix(vec3(0.04),baseColor.rgb,metallic); vec3 f=fresnelSchlick(max(dot(h,v),0.0),f0);",
"  float d=distributionGGX(n,h,roughness); float g=geometrySmith(n,v,l,roughness);",
"  vec3 specular=(d*g*f)/max(4.0*ndv*max(ndl,0.001),0.001);",
"  vec3 kd=(vec3(1.0)-f)*(1.0-metallic); vec3 direct=(kd*baseColor.rgb/PI+specular)*ndl*3.2; direct *= shadowVisibility(n,l);",
"  vec3 diffuseEnvironment=mix(uEnvironmentBottom,uEnvironmentTop,clamp(n.y*0.5+0.5,0.0,1.0));",
"  vec3 ambient=baseColor.rgb*diffuseEnvironment*0.34*(1.0-metallic);",
"  vec3 reflected=reflect(-v,n);",
"  vec3 specularEnvironment=mix(uEnvironmentBottom,uEnvironmentTop,clamp(reflected.y*0.5+0.5,0.0,1.0));",
"  vec3 environmentFresnel=fresnelSchlick(ndv,f0);",
"  specularEnvironment*=environmentFresnel*(1.0-roughness*0.84)*uEnvironmentParams.y;",
"  if (uEnvironmentReady > 0.5) {",
"    ambient=texture(uIrradianceMap,n).rgb*baseColor.rgb*(1.0-metallic);",
"    specularEnvironment=textureLod(uPrefilterMap,reflected,roughness*uPrefilterMaxMip).rgb*environmentFresnel*uEnvironmentParams.y;",
"  }",
"  vec3 color=direct+ambient+specularEnvironment;",
"  float fogAmount=1.0-exp(-length(uCameraPosition-vWorldPosition)*uEnvironmentParams.x);",
"  color=mix(color,uFogColor,clamp(fogAmount,0.0,0.86));",
"  outColor=vec4(color,baseColor.a);",
"}"
].join("\n");

const POST_VERTEX = `#version 300 es
precision highp float;
out vec2 vUv;
void main() {
  vec2 p = gl_VertexID == 0 ? vec2(-1.0,-1.0) : (gl_VertexID == 1 ? vec2(3.0,-1.0) : vec2(-1.0,3.0));
  vUv = p * 0.5 + 0.5;
  gl_Position = vec4(p,0.0,1.0);
}`;

const POST_FRAGMENT = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uSceneTexture;
uniform sampler2D uDepthTexture;
uniform vec2 uResolution;
uniform vec4 uPostParams;
uniform vec4 uLensParams;
uniform float uFocusDistance;
out vec4 outColor;
vec3 aces(vec3 x) {
  const float a=2.51,b=0.03,c=2.43,d=0.59,e=0.14;
  return clamp((x*(a*x+b))/(x*(c*x+d)+e),0.0,1.0);
}
float linearDepth(float depth) {
  float z = depth * 2.0 - 1.0;
  return (2.0 * uLensParams.x * uLensParams.y) /
    (uLensParams.y + uLensParams.x - z * (uLensParams.y - uLensParams.x));
}
vec3 sampleColor(vec2 uv) {
  return texture(uSceneTexture, clamp(uv,vec2(0.001),vec2(0.999))).rgb;
}
void main() {
  vec2 texel = 1.0 / uResolution;
  vec3 color = sampleColor(vUv);
  float centerDepth = linearDepth(texture(uDepthTexture,vUv).r);
  float occlusion = 0.0;
  vec2 offsets[8] = vec2[8](
    vec2(1,0),vec2(-1,0),vec2(0,1),vec2(0,-1),
    vec2(0.707,0.707),vec2(-0.707,0.707),
    vec2(0.707,-0.707),vec2(-0.707,-0.707)
  );
  for (int i=0;i<8;i++) {
    float sampleDepth = linearDepth(texture(uDepthTexture,vUv+offsets[i]*texel*2.0).r);
    float delta = centerDepth - sampleDepth;
    occlusion += smoothstep(0.035,0.42,delta) * (1.0-smoothstep(1.2,8.0,abs(delta)));
  }
  float ao = 1.0 - (occlusion / 8.0) * uPostParams.x;
  vec3 bloom = vec3(0.0);
  vec2 bloomOffsets[8] = vec2[8](
    vec2(1,0),vec2(-1,0),vec2(0,1),vec2(0,-1),
    vec2(1,1),vec2(-1,1),vec2(1,-1),vec2(-1,-1)
  );
  for (int i=0;i<8;i++) {
    vec3 sampleValue = sampleColor(vUv+bloomOffsets[i]*texel*uLensParams.z);
    float luminance = dot(sampleValue,vec3(0.2126,0.7152,0.0722));
    bloom += sampleValue * smoothstep(uPostParams.w, uPostParams.w+0.25, luminance);
  }
  bloom *= (1.0/8.0) * uPostParams.y;
  float focusDelta = abs(centerDepth-uFocusDistance);
  float blurAmount = clamp((focusDelta-uLensParams.w)/max(uLensParams.w,0.001),0.0,1.0)*uPostParams.z;
  vec3 blurred = sampleColor(vUv+texel*vec2(2.0,0.0)) +
                 sampleColor(vUv-texel*vec2(2.0,0.0)) +
                 sampleColor(vUv+texel*vec2(0.0,2.0)) +
                 sampleColor(vUv-texel*vec2(0.0,2.0));
  blurred *= 0.25;
  color = mix(color,blurred,blurAmount);
  color = aces(color * ao + bloom);
  color = pow(color,vec3(1.0/2.2));
  outColor = vec4(color,1.0);
}`;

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
    this.usedResources = new Set();
    this.drawCalls = 0;
    this.timerExtension = null;
    this.pendingGpuQueries = [];
    this.gpuTimeMs = null;
    this.viewMatrixScratch = new Float32Array(16);
    this.cascadeMatrixScratch = new Float32Array(48);
    this.cascadeSplitScratch = new Float32Array(3);
    this.shadowResourceScratch = [];
    this.gl = null;
    this.program = null;
    this.uniforms = null;
    this.irradianceTexture = null;
    this.prefilterTexture = null;
    this.materialTextures = new Map();
    this.whiteTexture = null;
    this.environmentReady = false;
    this.postSettings = { ssaoIntensity: 0.7, bloomIntensity: 0.25, dofIntensity: 0.1, bloomThreshold: 0.76, bloomRadius: 1.6, focusDistance: 12, focusRange: 5.5 };
  }

  async initialize() {
    const gl = this.canvas.getContext("webgl2", {
      alpha: true, antialias: true, depth: true, stencil: false,
      powerPreference: "high-performance", preserveDrawingBuffer: false
    });
    if (!gl) throw new Error("WebGL2 is unavailable on this device.");
    this.gl = gl;
    this.timerExtension = gl.getExtension("EXT_disjoint_timer_query_webgl2");
    this.floatColorBufferExtension = gl.getExtension("EXT_color_buffer_float");
    if (!this.floatColorBufferExtension) {
      throw new Error("WebGL2 requires EXT_color_buffer_float for invariant HDR rendering; refusing an LDR quality downgrade.");
    }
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
      "uEnvironmentTop", "uEnvironmentBottom", "uFogColor", "uEnvironmentParams",
      "uIrradianceMap", "uPrefilterMap", "uEnvironmentReady", "uPrefilterMaxMip",
      "uBaseColorMap", "uHasBaseColorMap"
    ].map(name => [name, gl.getUniformLocation(program, name)]));
    gl.uniform1i(this.uniforms.uIrradianceMap, 1);
    gl.uniform1i(this.uniforms.uPrefilterMap, 2);
    gl.uniform1i(this.uniforms.uBaseColorMap,3);
    const createFallbackCube = color => {
      const texture=gl.createTexture();
      gl.bindTexture(gl.TEXTURE_CUBE_MAP,texture);
      for(let face=0;face<6;face++){
        gl.texImage2D(gl.TEXTURE_CUBE_MAP_POSITIVE_X+face,0,gl.RGBA8,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array(color));
      }
      gl.texParameteri(gl.TEXTURE_CUBE_MAP,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_CUBE_MAP,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_CUBE_MAP,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_CUBE_MAP,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_CUBE_MAP,gl.TEXTURE_WRAP_R,gl.CLAMP_TO_EDGE);
      gl.bindTexture(gl.TEXTURE_CUBE_MAP,null);
      return texture;
    };
    this.irradianceTexture=createFallbackCube([54,68,78,255]);
    this.prefilterTexture=createFallbackCube([76,86,94,255]);
    this.environmentReady=false;
    this.prefilterMaxMip=0;
    this.whiteTexture=gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D,this.whiteTexture);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array([255,255,255,255]));
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    this.postProgram = gl.createProgram();
    const postVertex = compileShader(gl, gl.VERTEX_SHADER, POST_VERTEX);
    const postFragment = compileShader(gl, gl.FRAGMENT_SHADER, POST_FRAGMENT);
    gl.attachShader(this.postProgram, postVertex);
    gl.attachShader(this.postProgram, postFragment);
    gl.linkProgram(this.postProgram);
    gl.deleteShader(postVertex);
    gl.deleteShader(postFragment);
    if (!gl.getProgramParameter(this.postProgram, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(this.postProgram) || "Post process pipeline link failed");
    this.postUniforms = Object.fromEntries(["uSceneTexture","uDepthTexture","uResolution","uPostParams","uLensParams","uFocusDistance"].map(name=>[name,gl.getUniformLocation(this.postProgram,name)]));
    this.postVao = gl.createVertexArray();
    this.createPostTargets();
    this.createShadowTargets();
    this.shadowProgram = gl.createProgram();
    const shadowVertex = compileShader(gl, gl.VERTEX_SHADER, [
      "#version 300 es", "precision highp float;",
      "layout(location=0) in vec3 aPosition;",
      "layout(location=3) in vec4 aModel0;", "layout(location=4) in vec4 aModel1;",
      "layout(location=5) in vec4 aModel2;", "layout(location=6) in vec4 aModel3;",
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

  createPostTargets() {
    const gl = this.gl;
    if (this.postFramebuffer) gl.deleteFramebuffer(this.postFramebuffer);
    if (this.sceneColorTexture) gl.deleteTexture(this.sceneColorTexture);
    if (this.sceneDepthTexture) gl.deleteTexture(this.sceneDepthTexture);
    this.postFramebuffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.postFramebuffer);
    this.sceneColorTexture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.sceneColorTexture);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    this.postColorFormat = gl.RGBA16F;
    gl.texImage2D(gl.TEXTURE_2D,0,this.postColorFormat,this.canvas.width,this.canvas.height,0,gl.RGBA,this.postColorFormat===gl.RGBA16F?gl.HALF_FLOAT:gl.UNSIGNED_BYTE,null);
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,this.sceneColorTexture,0);
    this.sceneDepthTexture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D,this.sceneDepthTexture);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.DEPTH_COMPONENT24,this.canvas.width,this.canvas.height,0,gl.DEPTH_COMPONENT,gl.UNSIGNED_INT,null);
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.TEXTURE_2D,this.sceneDepthTexture,0);
    const status=gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    gl.bindTexture(gl.TEXTURE_2D,null);
    if(status!==gl.FRAMEBUFFER_COMPLETE) throw new Error("WebGL2 HDR framebuffer is incomplete: "+status);
  }

  setPostProcessSettings(settings) {
    this.postSettings = settings || this.postSettings;
  }

  async setEnvironmentIBL(ibl) {
    const gl=this.gl;
    if(!gl) throw new Error("WebGL2 backend is not initialized.");
    if(this.irradianceTexture) gl.deleteTexture(this.irradianceTexture);
    if(this.prefilterTexture) gl.deleteTexture(this.prefilterTexture);
    const uploadCube=(levels)=>{
      const texture=gl.createTexture();
      gl.bindTexture(gl.TEXTURE_CUBE_MAP,texture);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT,1);
      for(let mip=0;mip<levels.length;mip++){
        const level=levels[mip];
        for(let face=0;face<6;face++){
          gl.texImage2D(gl.TEXTURE_CUBE_MAP_POSITIVE_X+face,mip,gl.RGBA16F,level.size,level.size,0,gl.RGBA,gl.FLOAT,level.faces[face]);
        }
      }
      gl.texParameteri(gl.TEXTURE_CUBE_MAP,gl.TEXTURE_MIN_FILTER,levels.length>1?gl.LINEAR_MIPMAP_LINEAR:gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_CUBE_MAP,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_CUBE_MAP,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_CUBE_MAP,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_CUBE_MAP,gl.TEXTURE_WRAP_R,gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_CUBE_MAP,gl.TEXTURE_MAX_LEVEL,levels.length-1);
      gl.bindTexture(gl.TEXTURE_CUBE_MAP,null);
      return texture;
    };
    this.irradianceTexture=uploadCube([ibl.irradiance]);
    this.prefilterTexture=uploadCube(ibl.prefiltered);
    this.prefilterMaxMip=ibl.prefiltered.length-1;
    this.environmentReady=true;
  }

  setMaterialTexture(id, resource) {
    if(!id) return;
    if(!resource) {
      this.materialTextures.delete(id);
      return;
    }
    this.materialTextures.set(id,resource);
  }

  async uploadTexture(asset) {
    const gl=this.gl;
    if(!gl||!asset.bitmap) throw new Error("Texture bitmap is unavailable.");
    const texture=gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D,texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.SRGB8_ALPHA8,gl.RGBA,gl.UNSIGNED_BYTE,asset.bitmap);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.REPEAT);
    gl.bindTexture(gl.TEXTURE_2D,null);
    return {texture,width:asset.bitmap.width,height:asset.bitmap.height,dispose:()=>gl.deleteTexture(texture)};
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
    this.createPostTargets();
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
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 32, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 32, 12);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2,2,gl.FLOAT,false,32,24);
    gl.bindBuffer(gl.ARRAY_BUFFER, instanceBuffer);
    const initialInstanceBytes = 128;
    gl.bufferData(gl.ARRAY_BUFFER, initialInstanceBytes, gl.DYNAMIC_DRAW);
    for (let column = 0; column < 8; column++) {
      const location = column + 3;
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, 4, gl.FLOAT, false, 128, column * 16);
      gl.vertexAttribDivisor(location, 1);
    }
    gl.bindVertexArray(null);
    resource = { vao, buffer, instanceBuffer, instanceCapacity: initialInstanceBytes, count: geometry.count, topology: geometry.topology };
    this.resources.set(geometry, resource);
    this.usedResources.add(geometry);
    return resource;
  }

  uploadInstances(resource, data) {
    const gl = this.gl;
    const bytes = data.byteLength;
    gl.bindBuffer(gl.ARRAY_BUFFER, resource.instanceBuffer);
    if (bytes > resource.instanceCapacity) {
      let capacity = resource.instanceCapacity;
      while (capacity < bytes) capacity *= 2;
      resource.instanceCapacity = capacity;
      gl.bufferData(gl.ARRAY_BUFFER, capacity, gl.DYNAMIC_DRAW);
    }
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, data);
  }

  pollGpuTimerQueries() {
    const gl = this.gl;
    const extension = this.timerExtension;
    if (!gl || !extension || !this.pendingGpuQueries.length) return;

    let disjoint = false;
    try {
      disjoint = Boolean(gl.getParameter(extension.GPU_DISJOINT_EXT));
    } catch {
      return;
    }

    if (disjoint) {
      for (const query of this.pendingGpuQueries) gl.deleteQuery(query);
      this.pendingGpuQueries.length = 0;
      this.gpuTimeMs = null;
      return;
    }

    let writeIndex = 0;
    for (const query of this.pendingGpuQueries) {
      const available = gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE);
      if (available) {
        const nanoseconds = gl.getQueryParameter(query, gl.QUERY_RESULT);
        if (Number.isFinite(nanoseconds) && nanoseconds >= 0) this.gpuTimeMs = nanoseconds / 1e6;
        gl.deleteQuery(query);
      } else {
        this.pendingGpuQueries[writeIndex++] = query;
      }
    }
    this.pendingGpuQueries.length = writeIndex;
  }

  render(scene, viewProjection, cameraPosition, timeSeconds, cascades, visibleObjects = scene.objects, batches = null, postSettings = null) {
    const gl = this.gl;
    if (!gl || !this.program) return;
    this.pollGpuTimerQueries();
    const extension = this.timerExtension;
    let timerQuery = null;
    let timerStarted = false;
    if (extension && this.pendingGpuQueries.length < 4) {
      try {
        timerQuery = gl.createQuery();
        if (timerQuery) {
          gl.beginQuery(extension.TIME_ELAPSED_EXT, timerQuery);
          timerStarted = true;
        }
      } catch {
        if (timerQuery) gl.deleteQuery(timerQuery);
        timerQuery = null;
      }
    }
    try {
      if (postSettings) this.postSettings = postSettings;
    this.drawCalls = 0;
    const colorBatches = batches?.colorBatches || visibleObjects.map(object => ({
      geometry: object._resolvedGeometry || object.geometry, material: object,
      instanceCount: 1, instanceData: object._fallbackInstanceData || (object._fallbackInstanceData = new Float32Array(32))
    }));
    this.usedResources.clear();
    const shadowBatches = batches?.shadowBatches || [];
    // Instance transforms are identical for all three cascades. Upload each
    // shadow batch once, then reuse the same GPU stream for every cascade.
    this.shadowResourceScratch.length = shadowBatches.length;
    for (let index = 0; index < shadowBatches.length; index++) {
      const batch = shadowBatches[index];
      const resource = this.getResource(batch.geometry);
      this.uploadInstances(resource, batch.instanceData.subarray(0, batch.instanceCount * 32));
      this.shadowResourceScratch[index] = resource;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFramebuffer);
    gl.viewport(0, 0, this.shadowSize * 3, this.shadowSize);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.useProgram(this.shadowProgram);
    for (let cascade = 0; cascade < 3; cascade++) {
      gl.viewport(cascade * this.shadowSize, 0, this.shadowSize, this.shadowSize);
      gl.uniformMatrix4fv(this.shadowUniforms.lightViewProjection, false, cascades.matrices[cascade]);
      for (let index = 0; index < shadowBatches.length; index++) {
        const batch = shadowBatches[index];
        const resource = this.shadowResourceScratch[index];
        gl.bindVertexArray(resource.vao);
        gl.drawArraysInstanced(gl.TRIANGLES, 0, resource.count, batch.instanceCount);
        this.drawCalls++;
      }
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.postFramebuffer);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(this.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.shadowTexture);
    gl.uniform1i(this.uniforms.uShadowMap, 0);
    gl.uniform2f(this.uniforms.uShadowTexel, 1 / (this.shadowSize * 3), 1 / this.shadowSize);
    gl.uniformMatrix4fv(this.uniforms.uViewProjection, false, viewProjection);
    const viewMatrix = scene.cameraViewMatrix || this.viewMatrixScratch;
    if (!scene.cameraViewMatrix) mat4LookAt(viewMatrix, cameraPosition, scene.cameraTarget || [0, 0.85, 0]);
    gl.uniformMatrix4fv(this.uniforms.uViewMatrix, false, viewMatrix);
    const packedCascades = this.cascadeMatrixScratch;
    for (let cascade = 0; cascade < 3; cascade++) packedCascades.set(cascades.matrices[cascade], cascade * 16);
    gl.uniformMatrix4fv(this.uniforms["uLightViewProjection[0]"], false, packedCascades);
    this.cascadeSplitScratch[0] = cascades.splits[1];
    this.cascadeSplitScratch[1] = cascades.splits[2];
    this.cascadeSplitScratch[2] = cascades.splits[3];
    gl.uniform3fv(this.uniforms.uCascadeSplits, this.cascadeSplitScratch);
    gl.uniform3fv(this.uniforms.uLightDirection, scene.lightDirection);
    gl.uniform3fv(this.uniforms.uCameraPosition, cameraPosition);
    gl.uniform3fv(this.uniforms.uEnvironmentTop, scene.environmentTop);
    gl.uniform3fv(this.uniforms.uEnvironmentBottom, scene.environmentBottom);
    gl.uniform3fv(this.uniforms.uFogColor, scene.fogColor);
    gl.uniform2f(this.uniforms.uEnvironmentParams, scene.fogDensity, scene.environmentIntensity);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_CUBE_MAP,this.irradianceTexture);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_CUBE_MAP,this.prefilterTexture);
    gl.uniform1f(this.uniforms.uEnvironmentReady,this.environmentReady?1:0);
    gl.uniform1f(this.uniforms.uPrefilterMaxMip,this.prefilterMaxMip||0);

    for (const batch of colorBatches) {
      const resource = this.getResource(batch.geometry);
      this.uploadInstances(resource, batch.instanceData.subarray(0, batch.instanceCount * 32));
      const material = batch.material;
      const color = material.color || [1, 1, 1];
      gl.uniform4f(this.uniforms.uBaseColor, color[0], color[1], color[2], material.opacity ?? 1);
      gl.uniform4f(this.uniforms.uMaterial, material.metalness || 0, material.roughness ?? 0.72, 0, material.unlit ? 1 : 0);
      const textureId=material.baseColorMap?.id||material.baseColorMap;
      const textureResource=textureId?this.materialTextures.get(textureId):null;
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D,textureResource?.texture||this.whiteTexture);
      gl.uniform1f(this.uniforms.uHasBaseColorMap,textureResource?1:0);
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
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    gl.viewport(0,0,this.canvas.width,this.canvas.height);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.useProgram(this.postProgram);
    gl.bindVertexArray(this.postVao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D,this.sceneColorTexture);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D,this.sceneDepthTexture);
    gl.uniform1i(this.postUniforms.uSceneTexture,0);
    gl.uniform1i(this.postUniforms.uDepthTexture,1);
    gl.uniform2f(this.postUniforms.uResolution,this.canvas.width,this.canvas.height);
    gl.uniform4f(this.postUniforms.uPostParams,
      this.postSettings.ssaoIntensity,this.postSettings.bloomIntensity,
      this.postSettings.dofIntensity,this.postSettings.bloomThreshold);
    gl.uniform4f(this.postUniforms.uLensParams,0.08,180,
      this.postSettings.bloomRadius,this.postSettings.focusRange);
    gl.uniform1f(this.postUniforms.uFocusDistance,this.postSettings.focusDistance);
    gl.drawArrays(gl.TRIANGLES,0,3);
    gl.bindVertexArray(null);
    gl.enable(gl.DEPTH_TEST);
    for (const [geometry, resource] of this.resources) {
      if (!this.usedResources.has(geometry)) {
        gl.deleteBuffer(resource.buffer);
        gl.deleteBuffer(resource.instanceBuffer);
        gl.deleteVertexArray(resource.vao);
        this.resources.delete(geometry);
      }
    }
    } finally {
      if (timerStarted) {
        gl.endQuery(extension.TIME_ELAPSED_EXT);
        this.pendingGpuQueries.push(timerQuery);
      }
    }
  }

  dispose() {
    if (!this.gl) return;
    for (const query of this.pendingGpuQueries) this.gl.deleteQuery(query);
    this.pendingGpuQueries.length = 0;
    for (const resource of this.resources.values()) {
      this.gl.deleteBuffer(resource.buffer);
      this.gl.deleteBuffer(resource.instanceBuffer);
      this.gl.deleteVertexArray(resource.vao);
    }
    this.resources.clear();
    if (this.shadowTexture) this.gl.deleteTexture(this.shadowTexture);
    if(this.irradianceTexture) this.gl.deleteTexture(this.irradianceTexture);
    if(this.prefilterTexture) this.gl.deleteTexture(this.prefilterTexture);
    if(this.postFramebuffer) this.gl.deleteFramebuffer(this.postFramebuffer);
    if(this.sceneColorTexture) this.gl.deleteTexture(this.sceneColorTexture);
    if(this.sceneDepthTexture) this.gl.deleteTexture(this.sceneDepthTexture);
    if(this.postProgram) this.gl.deleteProgram(this.postProgram);
    if(this.postVao) this.gl.deleteVertexArray(this.postVao);
    if(this.whiteTexture) this.gl.deleteTexture(this.whiteTexture);
    for(const resource of this.materialTextures.values()) resource.dispose?.();
    this.materialTextures.clear();
    if (this.shadowFramebuffer) this.gl.deleteFramebuffer(this.shadowFramebuffer);
    if (this.shadowProgram) this.gl.deleteProgram(this.shadowProgram);
    if (this.program) this.gl.deleteProgram(this.program);
    this.program = null;
    this.gl = null;
  }
}
