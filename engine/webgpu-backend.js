import { floatToHalf } from "./half-float.js";
import { buildClusteredLightLists } from "./clustered-lighting.js";
import { WATER_FIELD_SIZE } from "./water-surface.js";
import { mat4Invert } from "./math.js";
import { resolveMaterialOptics } from "./material-models.js";
import { getLTCTables,LTC_TABLE_SIZE } from "./ltc-tables.js";

const WGSL = `
const WATER_FIELD_SIZE: u32 = 256u;
const WATER_WORLD_SIZE: f32 = 64.0;
const PI: f32 = 3.14159265359;
struct SceneUniforms {
  viewProjection: mat4x4<f32>,
  viewMatrix: mat4x4<f32>,
  baseColor: vec4<f32>,
  material: vec4<f32>,
  lightDirection: vec4<f32>,
  cameraPosition: vec4<f32>,
  lightViewProjection0: mat4x4<f32>,
  lightViewProjection1: mat4x4<f32>,
  lightViewProjection2: mat4x4<f32>,
  cascadeSplits: vec4<f32>,
  cameraForward: vec4<f32>,
  environmentTop: vec4<f32>,
  environmentBottom: vec4<f32>,
  fogColor: vec4<f32>,
  environmentParams: vec4<f32>,
  emissive: vec4<f32>,
  surfaceParams: vec4<f32>,
  weatherParams: vec4<f32>,
  clusterGrid: vec4<f32>,
  clusterDepth: vec4<f32>,
  waterOptics: vec4<f32>,
  reflectionProbePosition: vec4<f32>,
  reflectionProbeBoundsMin: vec4<f32>,
  reflectionProbeBoundsMax: vec4<f32>,
  planarViewProjection: mat4x4<f32>,
  capturePlane: vec4<f32>,
  planarParams: vec4<f32>,
  radianceCacheParams: vec4<f32>,
  radianceCacheOrigin: vec4<f32>,
  waterParams: vec4<f32>,
  materialExtras: vec4<f32>,
};
struct ShadowUniforms { lightViewProjection: mat4x4<f32> };
@group(0) @binding(0) var<uniform> uniforms: SceneUniforms;
@group(0) @binding(1) var shadowTexture: texture_depth_2d_array;
@group(0) @binding(2) var shadowSampler: sampler_comparison;
@group(0) @binding(3) var irradianceMap: texture_cube<f32>;
@group(0) @binding(4) var environmentSampler: sampler;
@group(0) @binding(5) var prefilteredMap: texture_cube<f32>;
@group(0) @binding(6) var materialMaps: texture_2d_array<f32>;
@group(0) @binding(7) var baseColorSampler: sampler;
@group(0) @binding(8) var waterHeightField: texture_2d<f32>;
@group(0) @binding(9) var waterFoamField: texture_2d<f32>;
@group(0) @binding(10) var planarReflectionTexture: texture_2d<f32>;
@group(0) @binding(11) var planarReflectionSampler: sampler;
@group(0) @binding(12) var reflectionProbeArray: texture_2d_array<f32>;
@group(0) @binding(13) var radianceCacheTexture: texture_3d<f32>;
@group(0) @binding(14) var radianceCacheSampler: sampler;
@group(1) @binding(0) var<uniform> shadowUniforms: ShadowUniforms;
@group(2) @binding(0) var<storage,read> lightData: array<vec4<f32>>;
@group(2) @binding(1) var<storage,read> clusterOffsets: array<u32>;
@group(2) @binding(2) var<storage,read> clusterLightIndices: array<u32>;
@group(3) @binding(0) var<storage,read> areaLightData: array<vec4<f32>>;
@group(3) @binding(1) var ltcMatrixTexture: texture_2d<f32>;
@group(3) @binding(2) var ltcAmplitudeTexture: texture_2d<f32>;
@group(3) @binding(3) var ltcSampler: sampler;
@group(3) @binding(4) var<storage,read> reflectionProbeData: array<vec4<f32>>;

struct VertexInput {
  @location(0) position: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) uv: vec2<f32>,
  @location(3) model0: vec4<f32>,
  @location(4) model1: vec4<f32>,
  @location(5) model2: vec4<f32>,
  @location(6) model3: vec4<f32>,
  @location(7) normal0: vec4<f32>,
  @location(8) normal1: vec4<f32>,
  @location(9) normal2: vec4<f32>,
  @location(10) normal3: vec4<f32>,
};
struct VertexOutput {
  @builtin(position) position: vec4<f32>,
  @location(0) worldPosition: vec3<f32>,
  @location(1) worldNormal: vec3<f32>,
  @location(2) lightPosition0: vec4<f32>,
  @location(3) lightPosition1: vec4<f32>,
  @location(4) lightPosition2: vec4<f32>,
  @location(5) viewDepth: f32,
  @location(6) uv: vec2<f32>,
  @location(7) viewNormal: vec3<f32>,
};
struct SceneOutput {
  @location(0) color: vec4<f32>,
  @location(1) normalData: vec4<f32>,
  @location(2) reflection: vec4<f32>,
  @location(3) optics: vec4<f32>,
};

fn modelMatrix(input: VertexInput) -> mat4x4<f32> {
  return mat4x4<f32>(input.model0,input.model1,input.model2,input.model3);
}
fn normalMatrix(input: VertexInput) -> mat4x4<f32> {
  return mat4x4<f32>(input.normal0,input.normal1,input.normal2,input.normal3);
}

@vertex
fn vertexMain(input: VertexInput) -> VertexOutput {
  var output: VertexOutput;
  let model = modelMatrix(input);
  let world = model * vec4<f32>(input.position,1.0);
  let cameraClip=uniforms.viewProjection*world;
  output.position=vec4<f32>(cameraClip.xy,(cameraClip.z+cameraClip.w)*0.5,cameraClip.w);
  output.worldPosition = world.xyz;
  output.worldNormal = normalize((normalMatrix(input) * vec4<f32>(input.normal,0.0)).xyz);
  output.viewNormal = normalize((uniforms.viewMatrix * vec4<f32>(output.worldNormal,0.0)).xyz);
  output.lightPosition0 = uniforms.lightViewProjection0 * world;
  output.lightPosition1 = uniforms.lightViewProjection1 * world;
  output.lightPosition2 = uniforms.lightViewProjection2 * world;
  output.viewDepth = dot(world.xyz-uniforms.cameraPosition.xyz,uniforms.cameraForward.xyz);
  output.uv = input.uv;
  return output;
}

@vertex
fn shadowVertexMain(input: VertexInput) -> @builtin(position) vec4<f32> {
  let clip=shadowUniforms.lightViewProjection*modelMatrix(input)*vec4<f32>(input.position,1.0);
  return vec4<f32>(clip.xy,(clip.z+clip.w)*0.5,clip.w);
}

fn srgbToLinearMap(value:vec3<f32>)->vec3<f32> {
  let low=value/12.92;
  let high=pow((value+vec3<f32>(0.055))/1.055,vec3<f32>(2.4));
  return select(high,low,value<=vec3<f32>(0.04045));
}
fn dielectricF0()->f32{
  let ior=clamp(uniforms.waterParams.w,1.0001,2.5);
  let ratio=(ior-1.0)/(ior+1.0);
  return ratio*ratio;
}
fn thinFilmChannel(cosIncident:f32,thicknessNm:f32,filmIor:f32,substrateIor:f32,wavelengthNm:f32)->f32{
  let c=clamp(cosIncident,0.0,1.0);
  let sinFilmSquared=(1.0-c*c)/(filmIor*filmIor);
  if(sinFilmSquared>=1.0){return 1.0;}
  let cosFilm=sqrt(max(0.0,1.0-sinFilmSquared));
  let sinSubstrateSquared=(1.0-c*c)/(substrateIor*substrateIor);
  if(sinSubstrateSquared>=1.0){return 1.0;}
  let cosSubstrate=sqrt(max(0.0,1.0-sinSubstrateSquared));
  let rs01=(c-filmIor*cosFilm)/(c+filmIor*cosFilm);
  let rp01=(filmIor*c-cosFilm)/(filmIor*c+cosFilm);
  let rs12=(filmIor*cosFilm-substrateIor*cosSubstrate)/(filmIor*cosFilm+substrateIor*cosSubstrate);
  let rp12=(substrateIor*cosFilm-filmIor*cosSubstrate)/(substrateIor*cosFilm+filmIor*cosSubstrate);
  let phase=4.0*PI*filmIor*thicknessNm*cosFilm/wavelengthNm;
  let phaseCos=cos(phase);
  let productS=rs01*rs12;
  let productP=rp01*rp12;
  let intensityS=(rs01*rs01+rs12*rs12+2.0*productS*phaseCos)/
    max(1.0+2.0*productS*phaseCos+productS*productS,0.000001);
  let intensityP=(rp01*rp01+rp12*rp12+2.0*productP*phaseCos)/
    max(1.0+2.0*productP*phaseCos+productP*productP,0.000001);
  return clamp(0.5*(intensityS+intensityP),0.0,1.0);
}
fn thinFilmReflectance(cosIncident:f32,filmIor:f32,substrateIor:f32,thicknessNm:f32)->vec3<f32>{
  return vec3<f32>(
    thinFilmChannel(cosIncident,thicknessNm,filmIor,substrateIor,650.0),
    thinFilmChannel(cosIncident,thicknessNm,filmIor,substrateIor,510.0),
    thinFilmChannel(cosIncident,thicknessNm,filmIor,substrateIor,475.0)
  );
}
fn fresnelSchlick(cosine:f32,f0:vec3<f32>)->vec3<f32> {
  return f0+(vec3<f32>(1.0)-f0)*pow(clamp(1.0-cosine,0.0,1.0),5.0);
}
fn fresnelSchlickRoughness(cosine:f32,f0:vec3<f32>,roughness:f32)->vec3<f32>{
  let grazing=max(vec3<f32>(1.0-roughness),f0);
  return f0+(grazing-f0)*pow(clamp(1.0-cosine,0.0,1.0),5.0);
}
fn distributionGGX(n:vec3<f32>,h:vec3<f32>,roughness:f32)->f32 {
  let a=roughness*roughness;
  let a2=a*a;
  let ndh=max(dot(n,h),0.0);
  let d=ndh*ndh*(a2-1.0)+1.0;
  return a2/max(3.14159265*d*d,0.0001);
}
fn geometrySmith(n:vec3<f32>,v:vec3<f32>,l:vec3<f32>,roughness:f32)->f32 {
  let ndv=max(dot(n,v),0.0);
  let ndl=max(dot(n,l),0.0);
  let alpha=roughness*roughness;
  let alphaSquared=alpha*alpha;
  let viewTerm=sqrt(ndl*ndl*(1.0-alphaSquared)+alphaSquared);
  let lightTerm=sqrt(ndv*ndv*(1.0-alphaSquared)+alphaSquared);
  return 0.5/max(ndl*lightTerm+ndv*viewTerm,0.0001);
}
fn distributionAnisotropicGGX(n:vec3<f32>,h:vec3<f32>,t:vec3<f32>,b:vec3<f32>,roughness:f32,anisotropy:f32)->f32 {
  let alpha=roughness*roughness;
  let aspect=sqrt(1.0-0.9*anisotropy);
  let ax=max(0.001,alpha/aspect);
  let ay=max(0.001,alpha*aspect);
  let ht=dot(h,t);
  let hb=dot(h,b);
  let hn=max(dot(h,n),0.0);
  let q=ht*ht/(ax*ax)+hb*hb/(ay*ay)+hn*hn;
  return 1.0/max(PI*ax*ay*q*q,0.000001);
}
fn lambdaAnisotropic(w:vec3<f32>,n:vec3<f32>,t:vec3<f32>,b:vec3<f32>,ax:f32,ay:f32)->f32 {
  let wn=max(dot(w,n),0.0001);
  let wt=dot(w,t);
  let wb=dot(w,b);
  let slope=(ax*ax*wt*wt+ay*ay*wb*wb)/(wn*wn);
  return 0.5*(sqrt(1.0+max(0.0,slope))-1.0);
}
fn geometrySmithAnisotropic(n:vec3<f32>,v:vec3<f32>,l:vec3<f32>,t:vec3<f32>,b:vec3<f32>,roughness:f32,anisotropy:f32)->f32 {
  let alpha=roughness*roughness;
  let aspect=sqrt(1.0-0.9*anisotropy);
  let ax=max(0.001,alpha/aspect);
  let ay=max(0.001,alpha*aspect);
  return 1.0/(1.0+lambdaAnisotropic(v,n,t,b,ax,ay)+lambdaAnisotropic(l,n,t,b,ax,ay));
}
fn encodeOctahedral(value:vec3<f32>)->vec2<f32>{
  let n=value/max(abs(value.x)+abs(value.y)+abs(value.z),0.00001);
  var p=n.xy;
  if(n.z<0.0){p=(vec2<f32>(1.0)-abs(p.yx))*sign(p.xy);}
  return p*0.5+vec2<f32>(0.5);
}
fn hash21(p0:vec2<f32>)->f32{
  var p=fract(p0*vec2<f32>(123.34,456.21));
  p+=dot(p,p+45.32);
  return fract(p.x*p.y);
}
fn valueNoise(p:vec2<f32>)->f32{
  let i=floor(p);
  var f=fract(p);
  f=f*f*(vec2<f32>(3.0)-2.0*f);
  return mix(mix(hash21(i),hash21(i+vec2<f32>(1.0,0.0)),f.x),mix(hash21(i+vec2<f32>(0.0,1.0)),hash21(i+vec2<f32>(1.0,1.0)),f.x),f.y);
}
fn puddleNoise(p0:vec2<f32>)->f32{
  var p=p0;
  var value=0.0;
  var weight=0.5;
  for(var i=0;i<4;i=i+1){value+=valueNoise(p)*weight;p=p*2.03+vec2<f32>(17.1,9.2);weight*=0.5;}
  return value;
}
fn evaluatePbrDirect(n:vec3<f32>,v:vec3<f32>,l:vec3<f32>,baseColor:vec3<f32>,metallic:f32,roughness:f32,radiance:vec3<f32>,tangent:vec3<f32>,anisotropy:f32)->vec3<f32>{
  let ndl=max(dot(n,l),0.0);
  if(ndl<=0.0){return vec3<f32>(0.0);}
  let ndv=max(dot(n,v),0.001);
  let h=normalize(v+l);
  let f0=mix(vec3<f32>(dielectricF0()),baseColor,metallic);
  let f=fresnelSchlick(max(dot(h,v),0.0),f0);
  var d=distributionGGX(n,h,roughness);
  var g=geometrySmith(n,v,l,roughness);
  if(anisotropy>0.001){
    let t=normalize(tangent-n*dot(n,tangent));
    let b=normalize(cross(n,t));
    d=distributionAnisotropicGGX(n,h,t,b,roughness,anisotropy);
    g=geometrySmithAnisotropic(n,v,l,t,b,roughness,anisotropy);
  }
  let specular=d*g*f;
  let kd=(vec3<f32>(1.0)-f)*(1.0-metallic);
  let eAverage=clamp(1.0-0.28*roughness,0.0,1.0);
  let eView=clamp(1.0-0.5*roughness*roughness*(1.0-ndv),0.0,1.0);
  let eLight=clamp(1.0-0.5*roughness*roughness*(1.0-ndl),0.0,1.0);
  let eLoss=max(1.0-eAverage,0.0001);
  let fAverage=f0+(vec3<f32>(1.0)-f0)/21.0;
  let fMultiple=fAverage*fAverage*eLoss/max(vec3<f32>(1.0)-fAverage*(1.0-eAverage),vec3<f32>(0.0001));
  let multipleScatter=(vec3<f32>(1.0)-eView)*(vec3<f32>(1.0)-eLight)*fMultiple/(3.14159265*eLoss);
  var baseBrdf=kd*baseColor/3.14159265+specular+multipleScatter;
  let clearcoat=clamp(uniforms.materialExtras.x,0.0,1.0);
  if(clearcoat>0.001){
    let coatRoughness=clamp(uniforms.materialExtras.y,0.045,1.0);
    let filmThickness=clamp(uniforms.materialExtras.z,0.0,2000.0);
    let cosCoat=max(dot(h,v),0.0);
    var coatF=fresnelSchlick(cosCoat,vec3<f32>(0.04));
    if(filmThickness>0.001){
      let substrateIor=select(clamp(uniforms.waterParams.w,1.0001,2.5),2.5,metallic>0.001);
      coatF=thinFilmReflectance(cosCoat,1.38,substrateIor,filmThickness);
    }
    let coatD=distributionGGX(n,h,coatRoughness);
    let coatG=geometrySmith(n,v,l,coatRoughness);
    let coatSpecular=coatD*coatG*coatF*clearcoat;
    let coatAttenuation=vec3<f32>(1.0)-coatF*clearcoat;
    baseBrdf=baseBrdf*coatAttenuation*coatAttenuation+coatSpecular;
  }
  return baseBrdf*radiance*ndl;
}
fn sampleCascade(lightPosition:vec4<f32>,layer:i32,n:vec3<f32>,l:vec3<f32>)->f32 {
  let ndc=lightPosition.xyz/lightPosition.w;
  let uv=vec2<f32>(ndc.x*0.5+0.5,0.5-ndc.y*0.5);
  let depth=ndc.z*0.5+0.5;
  if(uv.x<0.0||uv.x>1.0||uv.y<0.0||uv.y>1.0||depth<0.0||depth>1.0){return 1.0;}
  let dimensions=vec2<f32>(textureDimensions(shadowTexture));
  let texel=1.0/dimensions;
  let bias=max(0.0012*(1.0-dot(n,l)),0.00025);
  var visibility=0.0;
  for(var y:i32=-1;y<=1;y=y+1){
    for(var x:i32=-1;x<=1;x=x+1){
      let offset=vec2<f32>(f32(x),f32(y))*texel;
      visibility+=textureSampleCompare(shadowTexture,shadowSampler,uv+offset,layer,depth-bias);
    }
  }
  return visibility/9.0;
}
fn shadowVisibility(input:VertexOutput,n:vec3<f32>,l:vec3<f32>)->f32 {
  let splits=uniforms.cascadeSplits.xyz;
  if(input.viewDepth<=splits.x){
    return sampleCascade(input.lightPosition0,0,n,l);
  }
  if(input.viewDepth<=splits.y){
    let current=sampleCascade(input.lightPosition1,1,n,l);
    let blendStart=splits.y-(splits.y-splits.x)*0.06;
    if(input.viewDepth>blendStart){
      let previous=sampleCascade(input.lightPosition0,0,n,l);
      return mix(previous,current,smoothstep(blendStart,splits.y,input.viewDepth));
    }
    return current;
  }
  if(input.viewDepth<=splits.z){
    let current=sampleCascade(input.lightPosition2,2,n,l);
    let blendStart=splits.z-(splits.z-splits.y)*0.06;
    if(input.viewDepth>blendStart){
      let previous=sampleCascade(input.lightPosition1,1,n,l);
      return mix(previous,current,smoothstep(blendStart,splits.z,input.viewDepth));
    }
    return current;
  }
  return 1.0;
}

fn fogShadowVisibility(worldPosition:vec3<f32>,viewDepth:f32,l:vec3<f32>)->f32 {
  let world=vec4<f32>(worldPosition,1.0);
  let splits=uniforms.cascadeSplits.xyz;
  let p0=uniforms.lightViewProjection0*world;
  let p1=uniforms.lightViewProjection1*world;
  let p2=uniforms.lightViewProjection2*world;
  if(viewDepth<=splits.x){return sampleCascade(p0,0,l,l);}
  if(viewDepth<=splits.y){
    let current=sampleCascade(p1,1,l,l);
    let blendStart=splits.y-(splits.y-splits.x)*0.06;
    if(viewDepth>blendStart){
      return mix(sampleCascade(p0,0,l,l),current,smoothstep(blendStart,splits.y,viewDepth));
    }
    return current;
  }
  if(viewDepth<=splits.z){
    let current=sampleCascade(p2,2,l,l);
    let blendStart=splits.z-(splits.z-splits.y)*0.06;
    if(viewDepth>blendStart){
      return mix(sampleCascade(p1,1,l,l),current,smoothstep(blendStart,splits.z,viewDepth));
    }
    return current;
  }
  return 1.0;
}

fn integrateVolumetricFog(surfaceColor:vec3<f32>,worldPosition:vec3<f32>,surfaceViewDepth:f32)->vec3<f32> {
  let baseDensity=max(uniforms.environmentParams.x,0.0);
  if(baseDensity<=0.000001){return surfaceColor;}
  let ray=worldPosition-uniforms.cameraPosition.xyz;
  let totalDistance=length(ray);
  if(totalDistance<=0.0001){return surfaceColor;}
  let viewDirection=ray/totalDistance;
  let lightDirection=normalize(-uniforms.lightDirection.xyz);
  let anisotropy=0.68;
  let cosTheta=clamp(dot(lightDirection,viewDirection),-1.0,1.0);
  let phaseDenominator=pow(max(1.0+anisotropy*anisotropy-2.0*anisotropy*cosTheta,0.001),1.5);
  let phase=(1.0-anisotropy*anisotropy)/(12.5663706*phaseDenominator);
  let stepLength=totalDistance/32.0;
  var transmittance=1.0;
  var inScattering=vec3<f32>(0.0);
  for(var stepIndex:i32=0;stepIndex<32;stepIndex=stepIndex+1){
    let fraction=(f32(stepIndex)+0.5)/32.0;
    let samplePosition=uniforms.cameraPosition.xyz+viewDirection*(fraction*totalDistance);
    let heightDensity=exp(clamp(-samplePosition.y*0.035,-5.0,5.0));
    let density=baseDensity*heightDensity;
    let opticalDepth=density*stepLength;
    let segmentTransmittance=exp(-opticalDepth);
    let sampleViewDepth=surfaceViewDepth*fraction;
    let shadow=fogShadowVisibility(samplePosition,sampleViewDepth,lightDirection);
    let ambient=mix(uniforms.environmentBottom.rgb,uniforms.environmentTop.rgb,
      clamp(samplePosition.y*0.05+0.5,0.0,1.0))*max(uniforms.environmentParams.y,0.08);
    let source=uniforms.fogColor.rgb*(ambient*0.35+
      vec3<f32>(1.8)*phase*12.5663706*shadow);
    inScattering+=transmittance*(1.0-segmentTransmittance)*source;
    transmittance*=segmentTransmittance;
    if(transmittance<0.002){break;}
  }
  return surfaceColor*transmittance+inScattering;
}

fn integrateLtcEdge(a:vec3<f32>,b:vec3<f32>)->f32 {
  let cosine=clamp(dot(a,b),-1.0,1.0);
  let sineSquared=max(1.0-cosine*cosine,0.0);
  var thetaOverSine=1.0;
  if(sineSquared>1e-8){thetaOverSine=acos(cosine)/sqrt(sineSquared);}
  return cross(a,b).z*thetaOverSine;
}

fn evaluateLtcPolygon(
  normal:vec3<f32>,
  viewDirection:vec3<f32>,
  worldPosition:vec3<f32>,
  points:array<vec3<f32>,4>,
  inverseLtc:mat3x3<f32>,
  twoSided:bool
)->f32 {
  let tangentProjection=viewDirection-normal*dot(normal,viewDirection);
  var tangent=tangentProjection;
  if(dot(tangent,tangent)<1e-8){
    let fallback=select(vec3<f32>(0.0,0.0,1.0),vec3<f32>(0.0,1.0,0.0),abs(normal.z)>0.9);
    tangent=cross(fallback,normal);
  }
  let t1=normalize(tangent);
  let t2=normalize(cross(normal,t1));
  let basis=mat3x3<f32>(t1,t2,normal);
  let transform=inverseLtc*transpose(basis);
  var transformed:array<vec3<f32>,4>;
  for(var i=0u;i<4u;i=i+1u){transformed[i]=transform*(points[i]-worldPosition);}
  var clipped:array<vec3<f32>,8>;
  var count=0u;
  var previous=transformed[3];
  var previousInside=previous.z>=0.0;
  for(var i=0u;i<4u;i=i+1u){
    let current=transformed[i];
    let currentInside=current.z>=0.0;
    if(currentInside!=previousInside){
      let denominator=previous.z-current.z;
      if(abs(denominator)>1e-10&&count<8u){
        let t=clamp(previous.z/denominator,0.0,1.0);
        clipped[count]=mix(previous,current,t);
        count=count+1u;
      }
    }
    if(currentInside&&count<8u){
      clipped[count]=current;
      count=count+1u;
    }
    previous=current;
    previousInside=currentInside;
  }
  if(count<3u){return 0.0;}
  var unit:array<vec3<f32>,8>;
  for(var i=0u;i<count;i=i+1u){
    let magnitude=length(clipped[i]);
    if(magnitude<1e-7){return 0.0;}
    unit[i]=clipped[i]/magnitude;
  }
  var integral=0.0;
  for(var i=0u;i<count;i=i+1u){
    integral+=integrateLtcEdge(unit[i],unit[(i+1u)%count]);
  }
  return select(max(integral,0.0),abs(integral),twoSided);
}

fn evaluateLtcAreaLights(
  normal:vec3<f32>,
  viewDirection:vec3<f32>,
  worldPosition:vec3<f32>,
  baseColor:vec3<f32>,
  metallic:f32,
  roughness:f32
)->vec3<f32>{
  let lightCount=u32(max(areaLightData[0].x,0.0));
  if(lightCount==0u){return vec3<f32>(0.0);}
  let ndv=clamp(dot(normal,viewDirection),0.0,1.0);
  let lutScale=63.0/64.0;
  let lutBias=0.5/64.0;
  let lutUv=vec2<f32>(roughness,sqrt(max(1.0-ndv,0.0)))*lutScale+vec2<f32>(lutBias);
  let matrixFit=textureSampleLevel(ltcMatrixTexture,ltcSampler,lutUv,0.0);
  let amplitudeFit=textureSampleLevel(ltcAmplitudeTexture,ltcSampler,lutUv,0.0);
  let inverseLtc=mat3x3<f32>(
    vec3<f32>(matrixFit.x,0.0,matrixFit.y),
    vec3<f32>(0.0,1.0,0.0),
    vec3<f32>(matrixFit.z,0.0,matrixFit.w)
  );
  let f0=mix(vec3<f32>(dielectricF0()),baseColor,metallic);
  let diffuseWeight=(vec3<f32>(1.0)-f0)*(1.0-metallic);
  let specularMagnitude=f0*amplitudeFit.x+(vec3<f32>(1.0)-f0)*amplitudeFit.y;
  let identity=mat3x3<f32>(vec3<f32>(1.0,0.0,0.0),vec3<f32>(0.0,1.0,0.0),vec3<f32>(0.0,0.0,1.0));
  var result=vec3<f32>(0.0);
  for(var lightIndex=0u;lightIndex<lightCount;lightIndex=lightIndex+1u){
    let base=1u+lightIndex*5u;
    let centerIntensity=areaLightData[base];
    let halfAxisX=areaLightData[base+1u].xyz;
    let halfAxisY=areaLightData[base+2u].xyz;
    let radiance=areaLightData[base+3u].rgb*centerIntensity.w;
    if(centerIntensity.w<=0.0||all(radiance==vec3<f32>(0.0))){continue;}
    let twoSided=areaLightData[base+4u].x>0.5;
    var corners:array<vec3<f32>,4>;
    corners[0]=centerIntensity.xyz-halfAxisX-halfAxisY;
    corners[1]=centerIntensity.xyz+halfAxisX-halfAxisY;
    corners[2]=centerIntensity.xyz+halfAxisX+halfAxisY;
    corners[3]=centerIntensity.xyz-halfAxisX+halfAxisY;
    let specularIntegral=evaluateLtcPolygon(normal,viewDirection,worldPosition,corners,inverseLtc,twoSided);
    let diffuseIntegral=evaluateLtcPolygon(normal,viewDirection,worldPosition,corners,identity,twoSided);
    result+=radiance*(specularIntegral*specularMagnitude+diffuseIntegral*baseColor*diffuseWeight/PI);
  }
  return result;
}

fn boxProjectReflectionDirection(
  worldPosition:vec3<f32>,
  reflectionDirection:vec3<f32>
)->vec4<f32>{
  if(uniforms.reflectionProbePosition.w<=0.0){return vec4<f32>(reflectionDirection,0.0);}
  let boxMin=uniforms.reflectionProbeBoundsMin.xyz;
  let boxMax=uniforms.reflectionProbeBoundsMax.xyz;
  if(any(worldPosition<boxMin)||any(worldPosition>boxMax)){return vec4<f32>(reflectionDirection,0.0);}
  let direction=normalize(reflectionDirection);
  let safeDirection=select(vec3<f32>(0.000001),direction,abs(direction)>vec3<f32>(0.000001));
  let tMin=(boxMin-worldPosition)/safeDirection;
  let tMax=(boxMax-worldPosition)/safeDirection;
  let exitDistance=min(min(max(tMin.x,tMax.x),max(tMin.y,tMax.y)),max(tMin.z,tMax.z));
  if(exitDistance<=0.0||exitDistance>1e20){return vec4<f32>(reflectionDirection,0.0);}
  let hit=worldPosition+direction*exitDistance;
  let corrected=normalize(hit-uniforms.reflectionProbePosition.xyz);
  let edgeDistance=min(min(min(worldPosition.x-boxMin.x,boxMax.x-worldPosition.x),
      min(worldPosition.y-boxMin.y,boxMax.y-worldPosition.y)),
      min(worldPosition.z-boxMin.z,boxMax.z-worldPosition.z));
  let fade=smoothstep(0.0,max(uniforms.reflectionProbeBoundsMax.w,0.0001),edgeDistance);
  return vec4<f32>(corrected,fade*uniforms.reflectionProbePosition.w);
}

fn boxProjectForProbe(worldPosition:vec3<f32>,reflectionDirection:vec3<f32>,probePosition:vec3<f32>,boundsMin:vec3<f32>,boundsMax:vec3<f32>,fadeDistance:f32)->vec4<f32>{
  if(any(worldPosition<boundsMin)||any(worldPosition>boundsMax)){return vec4<f32>(reflectionDirection,0.0);}
  let direction=normalize(reflectionDirection);
  let safeDirection=select(vec3<f32>(0.000001),direction,abs(direction)>vec3<f32>(0.000001));
  let tMin=(boundsMin-worldPosition)/safeDirection;
  let tMax=(boundsMax-worldPosition)/safeDirection;
  let exitDistance=min(min(max(tMin.x,tMax.x),max(tMin.y,tMax.y)),max(tMin.z,tMax.z));
  if(exitDistance<=0.0||exitDistance>1e20){return vec4<f32>(reflectionDirection,0.0);}
  let hit=worldPosition+direction*exitDistance;
  let corrected=normalize(hit-probePosition);
  let edgeDistance=min(min(min(worldPosition.x-boundsMin.x,boundsMax.x-worldPosition.x),min(worldPosition.y-boundsMin.y,boundsMax.y-worldPosition.y)),min(worldPosition.z-boundsMin.z,boundsMax.z-worldPosition.z));
  return vec4<f32>(corrected,smoothstep(0.0,max(fadeDistance,0.0001),edgeDistance));
}
fn directionToCubeUv(direction:vec3<f32>)->vec3<f32>{
  let absolute=abs(direction);
  var uv=vec2<f32>(0.0); var face=0.0;
  if(absolute.x>=absolute.y&&absolute.x>=absolute.z){
    if(direction.x>=0.0){uv=vec2<f32>(-direction.z,-direction.y)/absolute.x;face=0.0;}else{uv=vec2<f32>(direction.z,-direction.y)/absolute.x;face=1.0;}
  }else if(absolute.y>=absolute.x&&absolute.y>=absolute.z){
    if(direction.y>=0.0){uv=vec2<f32>(direction.x,direction.z)/absolute.y;face=2.0;}else{uv=vec2<f32>(direction.x,-direction.z)/absolute.y;face=3.0;}
  }else{
    if(direction.z>=0.0){uv=vec2<f32>(direction.x,-direction.y)/absolute.z;face=4.0;}else{uv=vec2<f32>(-direction.x,-direction.y)/absolute.z;face=5.0;}
  }
  return vec3<f32>(uv*0.5+vec2<f32>(0.5),face);
}
fn evaluateReflectionProbes(worldPosition:vec3<f32>,reflectionDirection:vec3<f32>,roughness:f32)->vec4<f32>{
  let count=u32(max(reflectionProbeData[0].x,0.0));
  var weightedRadiance=vec3<f32>(0.0); var totalWeight=0.0;
  for(var probeIndex=0u;probeIndex<count;probeIndex=probeIndex+1u){
    let base=1u+probeIndex*3u;
    let positionIntensity=reflectionProbeData[base];
    if(positionIntensity.w<=0.0){continue;}
    let boundsMinFade=reflectionProbeData[base+1u];
    let boundsMax=reflectionProbeData[base+2u].xyz;
    let projected=boxProjectForProbe(worldPosition,reflectionDirection,positionIntensity.xyz,boundsMinFade.xyz,boundsMax,boundsMinFade.w);
    if(projected.w<=0.0){continue;}
    let cube=directionToCubeUv(projected.xyz);
    let layer=i32(probeIndex*6u+u32(cube.z));
    let radiance=textureSampleLevel(reflectionProbeArray,environmentSampler,cube.xy,layer,roughness*max(reflectionProbeData[0].y-1.0,0.0)).rgb;
    weightedRadiance+=radiance*projected.w*positionIntensity.w;
    totalWeight+=projected.w;
  }
  if(totalWeight<=0.00001){return vec4<f32>(0.0);}
  return vec4<f32>(weightedRadiance/totalWeight,clamp(totalWeight,0.0,1.0));
}

fn waterFieldAt(coordinate:vec2<i32>)->f32 {
  let dimensions=vec2<i32>(textureDimensions(waterHeightField));
  let wrapped=(coordinate%dimensions+dimensions)%dimensions;
  return textureLoad(waterHeightField,wrapped,0).r;
}

@fragment
fn fragmentMain(input:VertexOutput,@builtin(position) fragCoord:vec4<f32>)->SceneOutput {
  if(uniforms.planarParams.x>0.5 && dot(vec4<f32>(input.worldPosition,1.0),uniforms.capturePlane)<-0.001){discard;}
  var baseColor=uniforms.baseColor;
  let baseMap=textureSample(materialMaps,baseColorSampler,input.uv,0);
  baseColor=vec4<f32>(baseColor.rgb*srgbToLinearMap(baseMap.rgb),baseColor.a*baseMap.a);
  let metallicRoughnessMap=textureSample(materialMaps,baseColorSampler,input.uv,2).rgb;
  let emissiveMap=srgbToLinearMap(textureSample(materialMaps,baseColorSampler,input.uv,3).rgb);
  let ambientOcclusion=textureSample(materialMaps,baseColorSampler,input.uv,4).r;
  var tangentNormal=textureSample(materialMaps,baseColorSampler,input.uv,1).xyz*2.0-vec3<f32>(1.0);
  tangentNormal=vec3<f32>(tangentNormal.xy*uniforms.waterParams.y,tangentNormal.z);
  if(uniforms.material.z>0.5){
    var unlit:SceneOutput;
    unlit.color=baseColor;
    unlit.normalData=vec4<f32>(0.0,0.0,1.0,-1.0);
    unlit.reflection=vec4<f32>(0.0);
    unlit.optics=vec4<f32>(0.0);
    return unlit;
  }
  var n=normalize(input.worldNormal);
  let dpdxPosition=dpdx(input.worldPosition);
  let dpdyPosition=dpdy(input.worldPosition);
  let duvdx=dpdx(input.uv);
  let duvdy=dpdy(input.uv);
  let dpdyPerp=cross(dpdyPosition,n);
  let dpdxPerp=cross(n,dpdxPosition);
  let tangentRaw=dpdyPerp*duvdx.x+dpdxPerp*duvdy.x;
  let bitangentRaw=dpdyPerp*duvdx.y+dpdxPerp*duvdy.y;
  var tangent=tangentRaw-n*dot(n,tangentRaw);
  if(dot(tangent,tangent)<1e-8){
    let fallbackAxis=select(vec3<f32>(0.0,0.0,1.0),vec3<f32>(0.0,1.0,0.0),abs(n.z)>0.9);
    tangent=cross(fallbackAxis,n);
  }
  tangent=normalize(tangent);
  var handedness=1.0;
  if(dot(bitangentRaw,bitangentRaw)>1e-8&&dot(cross(n,tangent),bitangentRaw)<0.0){handedness=-1.0;}
  let bitangent=normalize(cross(n,tangent))*handedness;
  n=normalize(tangent*tangentNormal.x+bitangent*tangentNormal.y+n*tangentNormal.z);
  var woodTangent=tangent-n*dot(n,tangent);
  if(dot(woodTangent,woodTangent)<1e-8){woodTangent=normalize(cross(abs(n.y)<0.9?vec3<f32>(0.0,1.0,0.0):vec3<f32>(1.0,0.0,0.0),n));}
  woodTangent=normalize(woodTangent);
  let surfaceModel=uniforms.material.w;
  let glassModel=surfaceModel>1.5&&surfaceModel<2.5;
  let waterModel=surfaceModel>2.5&&surfaceModel<3.5;
  let woodModel=surfaceModel>0.5&&surfaceModel<1.5;
  if(woodModel){
    let warp=valueNoise(input.uv*vec2<f32>(5.0,17.0));
    let phase=input.uv.y*84.0+(warp-0.5)*8.0+sin(input.uv.x*13.0)*1.6;
    let fine=valueNoise(vec2<f32>(input.uv.x*11.0,input.uv.y*260.0));
    let antialias=1.0-smoothstep(0.08,0.65,fwidth(phase));
    let bands=0.5+0.5*sin(phase*6.2831853);
    let pores=smoothstep(0.42,0.78,fine);
    let grain=mix(0.5,mix(bands,pores,0.24),antialias);
    let grainFactor=mix(0.78,1.12,grain);
    baseColor=vec4<f32>(baseColor.rgb*grainFactor,baseColor.a);
    let woodHeight=(grain-0.5)*0.0015;
    let worldDx=dpdx(input.worldPosition);
    let worldDy=dpdy(input.worldPosition);
    let projectedArea=dot(cross(worldDx,worldDy),n);
    if(abs(projectedArea)>1e-8){
      let heightDx=dpdx(woodHeight);
      let heightDy=dpdy(woodHeight);
      let woodGradient=(cross(worldDy,n)*heightDx+cross(n,worldDx)*heightDy)/projectedArea;
      n=normalize(n-woodGradient);
    }
  }
  let rawMetallic=clamp(uniforms.material.x*metallicRoughnessMap.b,0.0,1.0);
  let metallic=select(rawMetallic,0.0,glassModel||waterModel);
  let baseRoughness=clamp(uniforms.material.y*metallicRoughnessMap.g,0.045,1.0);
  let geometricNormal=normalize(input.worldNormal);
  let groundMask=smoothstep(0.88,0.995,max(geometricNormal.y,0.0));
  var puddleMask=0.0;
  if(uniforms.surfaceParams.y>0.001&&groundMask>0.001&&max(uniforms.weatherParams.y,uniforms.weatherParams.z)>0.001){
    let puddleField=puddleNoise(input.worldPosition.xz*0.22);
    puddleMask=smoothstep(0.57,0.79,puddleField)*uniforms.surfaceParams.y*groundMask*max(uniforms.weatherParams.y,uniforms.weatherParams.z);
  }
  let wetness=clamp(uniforms.surfaceParams.x*uniforms.weatherParams.z+puddleMask,0.0,1.0);
  baseColor=vec4<f32>(baseColor.rgb*(1.0-wetness*0.24),baseColor.a);
  let waterFilm=clamp(max(max(wetness,uniforms.waterParams.x),select(0.0,1.0,waterModel)),0.0,1.0);
  let filmRoughness=mix(baseRoughness,0.065,waterFilm);
  var roughness=filmRoughness+select(0.0,(1.0-smoothstep(0.15,0.85,0.5+0.5*sin(input.uv.y*520.0)))*0.055,woodModel);
  let materialAnisotropy=clamp(uniforms.weatherParams.w,0.0,0.95);
  let pbrBaseColor=select(baseColor.rgb,vec3<f32>(0.0),glassModel||waterModel);
  var foamMask=0.0;
  if(waterFilm>0.001&&(uniforms.surfaceParams.z>0.001||puddleMask>0.001)){
    let ripplePosition=input.worldPosition.xz;
    let rippleTime=uniforms.weatherParams.x;
    let waveA=dot(ripplePosition,normalize(vec2<f32>(0.83,0.56)))*8.2-rippleTime*4.6;
    let waveB=dot(ripplePosition,normalize(vec2<f32>(-0.42,0.91)))*13.7-rippleTime*6.1;
    let waveC=dot(ripplePosition,normalize(vec2<f32>(0.97,-0.24)))*21.3-rippleTime*8.4;
    let waveSlopeA=cos(waveA)*0.010;
    let waveSlopeB=cos(waveB)*0.006;
    let waveSlopeC=cos(waveC)*0.003;
    let rippleMask=select(puddleMask,1.0,waterModel);
    let rippleStrength=rippleMask*uniforms.surfaceParams.z*waterFilm;
    let rippleGradient=normalize(vec2<f32>(0.83,0.56))*waveSlopeA+
      normalize(vec2<f32>(-0.42,0.91))*waveSlopeB+
      normalize(vec2<f32>(0.97,-0.24))*waveSlopeC;
    let waterUv=fract(input.worldPosition.xz/WATER_WORLD_SIZE+vec2<f32>(0.5));
    let waterPixel=vec2<i32>(floor(waterUv*vec2<f32>(f32(WATER_FIELD_SIZE),f32(WATER_FIELD_SIZE))));
    let waterLeft=waterFieldAt(waterPixel+vec2<i32>(-1,0));
    let waterRight=waterFieldAt(waterPixel+vec2<i32>(1,0));
    let waterDown=waterFieldAt(waterPixel+vec2<i32>(0,-1));
    let waterUp=waterFieldAt(waterPixel+vec2<i32>(0,1));
    let simulatedWaterGradient=vec2<f32>(waterRight-waterLeft,waterUp-waterDown)*2.0;
    let foamField=textureLoad(waterFoamField,waterPixel,0).r;
    foamMask=clamp(foamField*waterFilm,0.0,1.0);
    baseColor=vec4<f32>(mix(baseColor.rgb,vec3<f32>(0.82,0.9,0.95),foamMask*0.72),baseColor.a);
    roughness=mix(roughness,0.86,foamMask*0.82);
    n=normalize(n+vec3<f32>(
      rippleGradient.x*rippleStrength-simulatedWaterGradient.x*rippleStrength,
      0.0,
      rippleGradient.y*rippleStrength-simulatedWaterGradient.y*rippleStrength
    ));
  }
  let v=normalize(uniforms.cameraPosition.xyz-input.worldPosition);
  let l=normalize(-uniforms.lightDirection.xyz);
  let direct=evaluatePbrDirect(n,v,l,pbrBaseColor,metallic,roughness,vec3<f32>(3.2),woodTangent,materialAnisotropy)*shadowVisibility(input,n,l);
  var localDirect=vec3<f32>(0.0);
  let tilesX=max(u32(uniforms.clusterGrid.x),1u);
  let tilesY=max(u32(uniforms.clusterGrid.y),1u);
  let slices=max(u32(uniforms.clusterGrid.z),1u);
  let tileSize=max(u32(uniforms.clusterGrid.w),1u);
  let tileX=min(u32(fragCoord.x)/tileSize,tilesX-1u);
  let pixelFromBottom=max(uniforms.clusterDepth.w-fragCoord.y,0.0);
  let tileY=min(u32(pixelFromBottom)/tileSize,tilesY-1u);
  let viewDepth=clamp(input.viewDepth,uniforms.clusterDepth.x,uniforms.clusterDepth.y);
  let sliceValue=floor(log(viewDepth/uniforms.clusterDepth.x)*uniforms.clusterDepth.z);
  let slice=min(u32(max(sliceValue,0.0)),slices-1u);
  let clusterIndex=(slice*tilesY+tileY)*tilesX+tileX;
  let firstLight=clusterOffsets[clusterIndex];
  let endLight=clusterOffsets[clusterIndex+1u];
  for(var item=firstLight;item<endLight;item=item+1u){
    let lightIndex=clusterLightIndices[item];
    let base=lightIndex*4u;
    let positionRadius=lightData[base];
    let colorIntensity=lightData[base+1u];
    let directionType=lightData[base+2u];
    let cone=lightData[base+3u].xy;
    let toLight=positionRadius.xyz-input.worldPosition;
    let distanceSquared=max(dot(toLight,toLight),0.0001);
    let distanceToLight=sqrt(distanceSquared);
    if(distanceToLight>=positionRadius.w){continue;}
    let localL=toLight/distanceToLight;
    let rangeRatio=distanceToLight/positionRadius.w;
    let rangeWindow=pow(clamp(1.0-pow(rangeRatio,4.0),0.0,1.0),2.0);
    let attenuation=rangeWindow/max(distanceSquared,0.01);
    var spotFactor=1.0;
    if(directionType.w>0.5){
      spotFactor=smoothstep(cone.y,cone.x,dot(-localL,normalize(directionType.xyz)));
    }
    localDirect+=evaluatePbrDirect(n,v,localL,pbrBaseColor,metallic,roughness,colorIntensity.rgb*colorIntensity.a*attenuation*spotFactor,woodTangent,materialAnisotropy);
  }
  let diffuseEnvironment=mix(uniforms.environmentBottom.rgb,uniforms.environmentTop.rgb,clamp(n.y*0.5+0.5,0.0,1.0));
  var ambient=pbrBaseColor*diffuseEnvironment*0.34;
  let reflected=reflect(-v,n);
  var specularEnvironment=mix(uniforms.environmentBottom.rgb,uniforms.environmentTop.rgb,clamp(reflected.y*0.5+0.5,0.0,1.0));
  let f0=mix(vec3<f32>(dielectricF0()),baseColor.rgb,metallic);
  let ndv=clamp(dot(n,v),0.0,1.0);
  let environmentFresnel=fresnelSchlickRoughness(max(ndv,0.001),f0,roughness);
  let diffuseEnvironmentWeight=(vec3<f32>(1.0)-environmentFresnel)*(1.0-metallic);
  let brdfUv=vec2<f32>(roughness,sqrt(max(1.0-ndv,0.0)))*(63.0/64.0)+vec2<f32>(0.5/64.0);
  let integratedBrdf=textureSampleLevel(ltcAmplitudeTexture,ltcSampler,brdfUv,0.0).zw;
  let splitSumFresnel=f0*integratedBrdf.x+vec3<f32>(integratedBrdf.y);
  ambient*=diffuseEnvironmentWeight*mix(1.0,ambientOcclusion,clamp(uniforms.waterParams.z,0.0,1.0));
  specularEnvironment*=environmentFresnel*(1.0-roughness*0.84)*uniforms.environmentParams.y;
  if(uniforms.environmentParams.z>0.5){
    ambient=textureSampleLevel(irradianceMap,environmentSampler,n,0.0).rgb*pbrBaseColor*diffuseEnvironmentWeight*mix(1.0,ambientOcclusion,clamp(uniforms.waterParams.z,0.0,1.0));
    specularEnvironment=textureSampleLevel(prefilteredMap,environmentSampler,reflected,roughness*uniforms.environmentParams.w).rgb*splitSumFresnel*uniforms.environmentParams.y;
  }
  if(uniforms.radianceCacheOrigin.w>0.5){
    let cacheDimensions=uniforms.radianceCacheParams.yzw;
    let cacheUv=(input.worldPosition-uniforms.radianceCacheOrigin.xyz)/(cacheDimensions*uniforms.radianceCacheParams.x);
    if(all(cacheUv>=vec3<f32>(0.0))&&all(cacheUv<=vec3<f32>(1.0))){
      let cache=textureSampleLevel(radianceCacheTexture,radianceCacheSampler,cacheUv,0.0);
      ambient+=pbrBaseColor*diffuseEnvironmentWeight*cache.rgb*(cache.a/3.14159265);
    }
  }
  var areaDirect=evaluateLtcAreaLights(n,v,input.worldPosition,pbrBaseColor,metallic,roughness);
  let boxProjection=boxProjectReflectionDirection(input.worldPosition,reflected);
  if(boxProjection.w>0.0&&uniforms.surfaceParams.w>0.0){
    let localProbeRadiance=textureSampleLevel(prefilteredMap,environmentSampler,normalize(boxProjection.xyz),roughness*uniforms.environmentParams.w).rgb;
    let localProbeWeight=clamp(boxProjection.w*uniforms.surfaceParams.w,0.0,1.0);
    specularEnvironment=mix(specularEnvironment,localProbeRadiance*splitSumFresnel*uniforms.environmentParams.y,localProbeWeight);
  }
  let multiProbe=evaluateReflectionProbes(input.worldPosition,reflected,roughness);
  if(multiProbe.a>0.0){
    specularEnvironment=mix(specularEnvironment,multiProbe.rgb*splitSumFresnel*uniforms.environmentParams.y,clamp(multiProbe.a*uniforms.surfaceParams.w,0.0,1.0));
  }
  if(uniforms.planarParams.x<0.5&&uniforms.planarParams.y>0.0){
    let planarClip=uniforms.planarViewProjection*vec4<f32>(input.worldPosition,1.0);
    if(planarClip.w>0.0001){
      let planarNdc=planarClip.xy/planarClip.w;
      let planarUv=vec2<f32>(planarNdc.x*0.5+0.5,0.5-planarNdc.y*0.5);
      if(all(planarUv>vec2<f32>(0.001))&&all(planarUv<vec2<f32>(0.999))){
        let planarEdge=min(min(planarUv.x,1.0-planarUv.x),min(planarUv.y,1.0-planarUv.y));
        let planarConfidence=smoothstep(0.0,0.035,planarEdge);
        let planarRadiance=textureSample(planarReflectionTexture,planarReflectionSampler,planarUv).rgb;
        let planarWeight=clamp(uniforms.planarParams.y*planarConfidence,0.0,1.0);
        specularEnvironment=mix(specularEnvironment,planarRadiance*environmentFresnel*uniforms.environmentParams.y,planarWeight);
      }
    }
  }
  let clearcoatAmount=clamp(uniforms.materialExtras.x,0.0,1.0);
  if(clearcoatAmount>0.001){
    let coatRoughness=clamp(uniforms.materialExtras.y,0.045,1.0);
    let filmThickness=clamp(uniforms.materialExtras.z,0.0,2000.0);
    let cosCoat=max(dot(n,v),0.0);
    var coatF=fresnelSchlick(cosCoat,vec3<f32>(0.04));
    if(filmThickness>0.001){
      let substrateIor=select(clamp(uniforms.waterParams.w,1.0001,2.5),2.5,metallic>0.001);
      coatF=thinFilmReflectance(cosCoat,1.38,substrateIor,filmThickness);
    }
    let coatAttenuation=vec3<f32>(1.0)-coatF*clearcoatAmount;
    areaDirect=areaDirect*coatAttenuation*coatAttenuation+
      evaluateLtcAreaLights(n,v,input.worldPosition,vec3<f32>(0.0),0.0,coatRoughness)*coatF*clearcoatAmount/0.04;
    ambient*=coatAttenuation*coatAttenuation;
    var coatRadiance=mix(uniforms.environmentBottom.rgb,uniforms.environmentTop.rgb,clamp(reflected.y*0.5+0.5,0.0,1.0));
    if(uniforms.environmentParams.z>0.5){
      coatRadiance=textureSampleLevel(prefilteredMap,environmentSampler,reflected,coatRoughness*uniforms.environmentParams.w).rgb;
    }
    specularEnvironment=specularEnvironment*coatAttenuation*coatAttenuation+
      coatRadiance*coatF*clearcoatAmount*uniforms.environmentParams.y;
  }
  var color=direct+localDirect+areaDirect+ambient+specularEnvironment+uniforms.emissive.rgb*uniforms.emissive.a*emissiveMap;
  // Froxel fog is composed in the depth-aware post pass.
  var output:SceneOutput;
  output.color=vec4<f32>(color,baseColor.a);
  let reflectionNormal=normalize((uniforms.viewMatrix*vec4<f32>(n,0.0)).xyz);
  let materialTransmission=clamp(max(uniforms.waterOptics.w,waterFilm),0.0,1.0);
  let materialIor=clamp(uniforms.waterParams.w,1.0001,2.5);
  let transmissive=materialTransmission>0.001||baseColor.a<0.999;
  let glassAbsorption=uniforms.waterOptics.rgb+select(vec3<f32>(0.0),max(vec3<f32>(0.0),vec3<f32>(1.0)-baseColor.rgb)*0.45,glassModel);
  output.normalData=vec4<f32>(encodeOctahedral(reflectionNormal),roughness,select(metallic,-materialIor,transmissive));
  output.reflection=vec4<f32>(specularEnvironment,1.0);
  output.optics=vec4<f32>(glassAbsorption,materialTransmission*(1.0-foamMask));
  return output;
}
`;


const FROXEL_WGSL = `
struct FroxelUniforms {
  inverseProjection:mat4x4<f32>,
  inverseView:mat4x4<f32>,
  viewProjection:mat4x4<f32>,
  previousViewProjection:mat4x4<f32>,
  previousView:mat4x4<f32>,
  lightViewProjection0:mat4x4<f32>,
  lightViewProjection1:mat4x4<f32>,
  lightViewProjection2:mat4x4<f32>,
  cameraPosition:vec4<f32>,
  grid:vec4<u32>,
  clusterParams:vec4<u32>,
  historyFlags:vec4<u32>,
  depthFog:vec4<f32>,
  lightDirection:vec4<f32>,
  fogColor:vec4<f32>,
  environmentTop:vec4<f32>,
  environmentBottom:vec4<f32>,
  environmentParams:vec4<f32>,
  cascadeSplits:vec4<f32>
};
@group(0) @binding(0) var<uniform> froxelUniforms:FroxelUniforms;
@group(0) @binding(1) var currentDepthTexture:texture_depth_2d;
@group(0) @binding(2) var previousDepthTexture:texture_2d<f32>;
@group(0) @binding(3) var previousVolume:texture_3d<f32>;
@group(0) @binding(4) var previousSampler:sampler;
@group(0) @binding(5) var outputVolume:texture_storage_3d<rgba16float,write>;
@group(0) @binding(6) var shadowTexture:texture_depth_2d_array;
@group(0) @binding(7) var shadowSampler:sampler_comparison;
@group(1) @binding(0) var<storage,read> froxelLightData:array<vec4<f32>>;
@group(1) @binding(1) var<storage,read> froxelClusterOffsets:array<u32>;
@group(1) @binding(2) var<storage,read> froxelClusterIndices:array<u32>;

fn froxelReconstructViewDepth(uv:vec2<f32>,rawDepth:f32)->f32 {
  let clip=vec4<f32>(uv.x*2.0-1.0,1.0-uv.y*2.0,rawDepth,1.0);
  let view=froxelUniforms.inverseProjection*clip;
  if(abs(view.w)<1e-8){return froxelUniforms.depthFog.y;}
  return max(0.0001,-view.z/view.w);
}
fn froxelReconstructWorld(uv:vec2<f32>,viewDepth:f32)->vec3<f32> {
  let rayClip=vec4<f32>(uv.x*2.0-1.0,1.0-uv.y*2.0,1.0,1.0);
  let ray4=froxelUniforms.inverseProjection*rayClip;
  let ray=ray4.xyz/max(abs(ray4.w),1e-8)*sign(ray4.w);
  let viewPosition=ray*(viewDepth/max(-ray.z,1e-8));
  return (froxelUniforms.inverseView*vec4<f32>(viewPosition,1.0)).xyz;
}
fn froxelPhaseForAnisotropy(cosTheta:f32,anisotropy:f32)->f32 {
  let g=clamp(anisotropy,-0.95,0.95);
  let denominator=max(1.0+g*g-2.0*g*clamp(cosTheta,-1.0,1.0),1e-5);
  return (1.0-g*g)/(12.5663706*pow(denominator,1.5));
}
fn froxelPhase(cosTheta:f32)->f32 {
  return froxelPhaseForAnisotropy(cosTheta,froxelUniforms.lightDirection.w);
}
fn froxelMultipleScatteringPhase(cosTheta:f32,scatteringAlbedo:f32)->f32 {
  // Repeated HG scattering broadens the lobe approximately as g^n.
  // The residual energy is distributed isotropically after three explicit orders.
  let albedo=clamp(scatteringAlbedo,0.0,0.95);
  let g=clamp(froxelUniforms.lightDirection.w,-0.95,0.95);
  let first=(1.0-albedo)*froxelPhaseForAnisotropy(cosTheta,g);
  let second=(1.0-albedo)*albedo*froxelPhaseForAnisotropy(cosTheta,g*g);
  let third=(1.0-albedo)*albedo*albedo*froxelPhaseForAnisotropy(cosTheta,g*g*g);
  let residual=albedo*albedo*albedo/12.5663706;
  return first+second+third+residual;
}
fn froxelCascadeSample(clip:vec4<f32>,layer:i32)->f32 {
  if(clip.w<=0.0){return 1.0;}
  let ndc=clip.xyz/clip.w;
  let uv=vec2<f32>(ndc.x*0.5+0.5,0.5-ndc.y*0.5);
  if(any(uv<vec2<f32>(0.0))||any(uv>vec2<f32>(1.0))||ndc.z<0.0||ndc.z>1.0){return 1.0;}
  let texel=1.0/vec2<f32>(textureDimensions(shadowTexture).xy);
  var visibility=0.0;
  for(var y=-1;y<=1;y=y+1){
    for(var x=-1;x<=1;x=x+1){
      visibility+=textureSampleCompare(shadowTexture,shadowSampler,uv+vec2<f32>(f32(x),f32(y))*texel,layer,ndc.z-0.0015);
    }
  }
  return visibility/9.0;
}
fn froxelDirectionalVisibility(worldPosition:vec3<f32>,viewDepth:f32)->f32 {
  let world=vec4<f32>(worldPosition,1.0);
  let splits=froxelUniforms.cascadeSplits.xyz;
  let p0=froxelUniforms.lightViewProjection0*world;
  let p1=froxelUniforms.lightViewProjection1*world;
  let p2=froxelUniforms.lightViewProjection2*world;
  if(viewDepth<=splits.x){return froxelCascadeSample(p0,0);}
  if(viewDepth<=splits.y){return froxelCascadeSample(p1,1);}
  if(viewDepth<=splits.z){return froxelCascadeSample(p2,2);}
  return 1.0;
}
fn froxelLocalLightVisibility(worldPosition:vec3<f32>,lightPosition:vec3<f32>,currentUv:vec2<f32>,currentDepth:f32)->f32 {
  let delta=lightPosition-worldPosition;
  let distance=length(delta);
  if(distance<0.05){return 1.0;}
  let testCount=4u;
  for(var index=1u;index<=testCount;index=index+1u){
    let fraction=f32(index)/(f32(testCount)+1.0);
    let testPosition=mix(worldPosition,lightPosition,fraction);
    let clip=froxelUniforms.viewProjection*vec4<f32>(testPosition,1.0);
    if(clip.w<=0.0){continue;}
    let ndc=clip.xyz/clip.w;
    let uv=vec2<f32>(ndc.x*0.5+0.5,0.5-ndc.y*0.5);
    if(any(uv<=vec2<f32>(0.001))||any(uv>=vec2<f32>(0.999))){continue;}
    let dimensions=textureDimensions(currentDepthTexture);
    let coordinate=clamp(vec2<i32>(uv*vec2<f32>(dimensions)),vec2<i32>(0),vec2<i32>(dimensions)-vec2<i32>(1));
    let blockerDepth=textureLoad(currentDepthTexture,coordinate,0);
    let expectedDepth=ndc.z;
    if(blockerDepth<expectedDepth-0.0012){return 0.0;}
  }
  return 1.0;
}

@compute @workgroup_size(4,4,1)
fn injectAndIntegrateFroxels(@builtin(global_invocation_id) id:vec3<u32>){
  if(id.x>=froxelUniforms.grid.x||id.y>=froxelUniforms.grid.y){return;}
  let uv=(vec2<f32>(id.xy)+vec2<f32>(0.5))/vec2<f32>(froxelUniforms.grid.xy);
  let dimensions=textureDimensions(currentDepthTexture);
  let pixel=clamp(vec2<i32>(uv*vec2<f32>(dimensions)),vec2<i32>(0),vec2<i32>(dimensions)-vec2<i32>(1));
  let rawSurfaceDepth=textureLoad(currentDepthTexture,pixel,0);
  let surfaceDepth=select(froxelUniforms.depthFog.y,froxelReconstructViewDepth(uv,rawSurfaceDepth),rawSurfaceDepth<0.999999);
  let nearDepth=froxelUniforms.depthFog.x;
  let farDepth=froxelUniforms.depthFog.y;
  let logRange=log(farDepth/nearDepth);
  let lightDirection=normalize(-froxelUniforms.lightDirection.xyz);
  let cameraToRay=normalize(froxelReconstructWorld(uv,min(farDepth,max(nearDepth,1.0)))-froxelUniforms.cameraPosition.xyz);
  var transmittance=1.0;
  var accumulated=vec3<f32>(0.0);
  var previousBoundary=nearDepth;
  for(var slice=0u;slice<64u;slice=slice+1u){
    let boundary0=nearDepth*exp(logRange*f32(slice)/64.0);
    let boundary1=nearDepth*exp(logRange*f32(slice+1u)/64.0);
    let sampleDepth=sqrt(boundary0*boundary1);
    let worldPosition=froxelReconstructWorld(uv,sampleDepth);
    let stepLength=boundary1-previousBoundary;
    if(sampleDepth<=surfaceDepth){
      let heightDensity=exp(clamp(-worldPosition.y*0.035,-5.0,5.0));
      let density=max(0.0,froxelUniforms.depthFog.z)*heightDensity;
      let viewDirection=normalize(froxelUniforms.cameraPosition.xyz-worldPosition);
      let scatteringAlbedo=clamp(froxelUniforms.fogColor.w,0.0,0.95);
      let sunPhase=froxelMultipleScatteringPhase(dot(-lightDirection,viewDirection),scatteringAlbedo);
      let sunShadow=froxelDirectionalVisibility(worldPosition,sampleDepth);
      let ambient=mix(froxelUniforms.environmentBottom.rgb,froxelUniforms.environmentTop.rgb,
        clamp(worldPosition.y*0.05+0.5,0.0,1.0))*max(froxelUniforms.environmentParams.x,0.08);
      var localIllumination=vec3<f32>(0.0);
      let clusterX=min((id.x*8u+4u)/froxelUniforms.clusterParams.z,froxelUniforms.clusterParams.x-1u);
      let clusterY=min((id.y*8u+4u)/froxelUniforms.clusterParams.z,froxelUniforms.clusterParams.y-1u);
      let clusterZ=min(u32(log(max(sampleDepth,nearDepth)/nearDepth)/logRange*f32(froxelUniforms.clusterParams.w)),froxelUniforms.clusterParams.w-1u);
      let clusterIndex=(clusterZ*froxelUniforms.clusterParams.y+clusterY)*froxelUniforms.clusterParams.x+clusterX;
      let firstLight=froxelClusterOffsets[clusterIndex];
      let endLight=froxelClusterOffsets[clusterIndex+1u];
      for(var assignment=firstLight;assignment<endLight;assignment=assignment+1u){
        let lightIndex=froxelClusterIndices[assignment];
        let base=lightIndex*4u;
        let positionRadius=froxelLightData[base];
        let colorIntensity=froxelLightData[base+1u];
        let directionType=froxelLightData[base+2u];
        let cone=froxelLightData[base+3u].xy;
        let toLight=positionRadius.xyz-worldPosition;
        let distance=length(toLight);
        if(distance>=positionRadius.w||positionRadius.w<=0.0){continue;}
        let L=toLight/max(distance,0.0001);
        let normalizedDistance=distance/positionRadius.w;
        let rangeFade=pow(max(0.0,1.0-pow(normalizedDistance,4.0)),2.0);
        let attenuation=rangeFade/max(distance*distance,0.04);
        var spotFactor=1.0;
        if(directionType.w>0.5){
          spotFactor=smoothstep(cone.y,cone.x,dot(-L,normalize(directionType.xyz)));
        }
        let visibility=froxelLocalLightVisibility(worldPosition,positionRadius.xyz,uv,rawSurfaceDepth);
        let phase=froxelMultipleScatteringPhase(dot(-L,viewDirection),scatteringAlbedo);
        localIllumination+=colorIntensity.rgb*colorIntensity.a*attenuation*spotFactor*visibility*phase*12.5663706;
      }
      let sunIllumination=vec3<f32>(1.8*sunPhase*12.5663706*sunShadow);
      let sourceFunction=froxelUniforms.fogColor.rgb*(ambient*0.35+sunIllumination+localIllumination);
      let segmentTransmittance=exp(-min(80.0,density*stepLength));
      accumulated+=transmittance*(1.0-segmentTransmittance)*sourceFunction;
      transmittance*=segmentTransmittance;
    }
    var result=vec4<f32>(accumulated,transmittance);
    if(froxelUniforms.historyFlags.x>0u){
      let previousClip=froxelUniforms.previousViewProjection*vec4<f32>(worldPosition,1.0);
      if(previousClip.w>0.0001){
        let previousNdc=previousClip.xyz/previousClip.w;
        let previousUv=vec2<f32>(previousNdc.x*0.5+0.5,0.5-previousNdc.y*0.5);
        let previousViewPosition=froxelUniforms.previousView*vec4<f32>(worldPosition,1.0);
        let previousViewDepth=-previousViewPosition.z;
        let previousZ=log(max(previousViewDepth,nearDepth)/nearDepth)/logRange;
        if(all(previousUv>vec2<f32>(0.002))&&all(previousUv<vec2<f32>(0.998))&&previousZ>=0.0&&previousZ<=1.0){
          let previousPixel=clamp(vec2<i32>(previousUv*vec2<f32>(textureDimensions(previousDepthTexture))),vec2<i32>(0),vec2<i32>(textureDimensions(previousDepthTexture))-vec2<i32>(1));
          let oldSceneDepth=textureLoad(previousDepthTexture,previousPixel,0).r;
          let expectedDepth=previousNdc.z;
          let visiblePreviously=oldSceneDepth>=expectedDepth-0.0015;
          if(visiblePreviously){
            let old=textureSampleLevel(previousVolume,previousSampler,vec3<f32>(previousUv,previousZ),0.0);
            let historyWeight=clamp(froxelUniforms.depthFog.w,0.0,0.95);
            let minColor=max(vec3<f32>(0.0),accumulated*0.5-vec3<f32>(0.015));
            let maxColor=accumulated*1.5+vec3<f32>(0.015);
            let oldColor=clamp(old.rgb,minColor,maxColor);
            let oldTransmittance=clamp(old.a,transmittance-0.12,transmittance+0.12);
            result=vec4<f32>(mix(accumulated,oldColor,historyWeight),mix(transmittance,oldTransmittance,historyWeight));
          }
        }
      }
    }
    textureStore(outputVolume,vec3<i32>(i32(id.x),i32(id.y),i32(slice)),result);
    previousBoundary=boundary1;
  }
}
`;

const HIZ_WGSL = `
@group(0) @binding(0) var sourceDepth: texture_depth_2d;
@group(0) @binding(1) var sourceLevel: texture_2d<f32>;
@group(0) @binding(2) var targetLevel: texture_storage_2d<r32float,write>;

@compute @workgroup_size(8,8,1)
fn copyDepth(@builtin(global_invocation_id) id:vec3<u32>) {
  let targetDimensions=textureDimensions(targetLevel);
  if(id.x>=targetDimensions.x||id.y>=targetDimensions.y){return;}
  let sourceDimensions=textureDimensions(sourceDepth);
  let valid=id.x<sourceDimensions.x&&id.y<sourceDimensions.y;
  let value=select(1.0,textureLoad(sourceDepth,vec2<i32>(id.xy),0),valid);
  textureStore(targetLevel,vec2<i32>(id.xy),vec4<f32>(value,0.0,0.0,1.0));
}

@compute @workgroup_size(8,8,1)
fn reduceMin(@builtin(global_invocation_id) id:vec3<u32>) {
  let sourceDimensions=textureDimensions(sourceLevel);
  let targetDimensions=max(vec2<u32>(1u),sourceDimensions/2u);
  if(id.x>=targetDimensions.x||id.y>=targetDimensions.y){return;}
  let origin=vec2<i32>(id.xy*2u);
  let maximum=vec2<i32>(sourceDimensions)-vec2<i32>(1);
  let a=textureLoad(sourceLevel,clamp(origin,vec2<i32>(0),maximum),0).r;
  let b=textureLoad(sourceLevel,clamp(origin+vec2<i32>(1,0),vec2<i32>(0),maximum),0).r;
  let c=textureLoad(sourceLevel,clamp(origin+vec2<i32>(0,1),vec2<i32>(0),maximum),0).r;
  let d=textureLoad(sourceLevel,clamp(origin+vec2<i32>(1,1),vec2<i32>(0),maximum),0).r;
  textureStore(targetLevel,vec2<i32>(id.xy),vec4<f32>(min(min(a,b),min(c,d)),0.0,0.0,1.0));
}
`;

const POST_WGSL = `
struct PostUniforms {
  inverseProjection: mat4x4<f32>,
  projection: mat4x4<f32>,
  params: vec4<f32>,
  lens: vec4<f32>,
  depth: vec4<f32>,
  hizScale: vec4<f32>,
  inverseView: mat4x4<f32>,
  previousViewProjection: mat4x4<f32>,
  colorLift: vec4<f32>,
  colorGamma: vec4<f32>,
  colorGain: vec4<f32>
};
@group(0) @binding(0) var sceneTexture: texture_2d<f32>;
@group(0) @binding(1) var depthTexture: texture_depth_2d;
@group(0) @binding(2) var postSampler: sampler;
@group(0) @binding(3) var<uniform> settings: PostUniforms;
@group(0) @binding(4) var normalTexture: texture_2d<f32>;
@group(0) @binding(5) var reflectionTexture: texture_2d<f32>;
@group(0) @binding(6) var opticsTexture: texture_2d<f32>;
@group(0) @binding(7) var hiZTexture: texture_2d<f32>;
@group(0) @binding(8) var historyTexture: texture_2d<f32>;
@group(0) @binding(9) var historyDepthTexture: texture_2d<f32>;
@group(0) @binding(10) var froxelVolume:texture_3d<f32>;
@group(0) @binding(11) var froxelSampler:sampler;
struct FullscreenOutput { @builtin(position) position:vec4<f32>, @location(0) uv:vec2<f32> };
@vertex fn fullscreenVertex(@builtin(vertex_index) index:u32)->FullscreenOutput{
  var out:FullscreenOutput;
  var p=vec2<f32>(-1.0,-1.0);
  if(index==1u){p=vec2<f32>(3.0,-1.0);}
  if(index==2u){p=vec2<f32>(-1.0,3.0);}
  out.position=vec4<f32>(p,0.0,1.0);
  out.uv=vec2<f32>(p.x*0.5+0.5,0.5-p.y*0.5);
  return out;
}
fn linearDepth(depth:f32)->f32{
  let z=depth*2.0-1.0;
  return (2.0*settings.lens.x*settings.lens.y)/(settings.lens.y+settings.lens.x-z*(settings.lens.y-settings.lens.x));
}
fn reconstructViewPosition(uv:vec2<f32>,depth:f32)->vec3<f32>{
  let ndc=vec3<f32>(uv.x*2.0-1.0,1.0-uv.y*2.0,depth*2.0-1.0);
  let view=settings.inverseProjection*vec4<f32>(ndc,1.0);
  return view.xyz/max(abs(view.w),0.00001)*sign(view.w);
}
fn decodeOctahedral(encoded:vec2<f32>)->vec3<f32>{
  let f=encoded*2.0-vec2<f32>(1.0);
  var n=vec3<f32>(f,1.0-abs(f.x)-abs(f.y));
  if(n.z<0.0){n=vec3<f32>((vec2<f32>(1.0)-abs(n.yx))*sign(n.xy),n.z);}
  return normalize(n);
}
fn applyColorGrading(inputColor:vec3<f32>)->vec3<f32>{
  var graded=max(inputColor+settings.colorLift.xyz,vec3<f32>(0.0));
  graded=pow(graded,vec3<f32>(1.0)/max(settings.colorGamma.xyz,vec3<f32>(0.1)));
  graded*=max(settings.colorGain.xyz,vec3<f32>(0.0));
  let luminance=dot(graded,vec3<f32>(0.2126,0.7152,0.0722));
  graded=mix(vec3<f32>(luminance),graded,clamp(settings.colorLift.w,0.0,2.0));
  graded=(graded-vec3<f32>(0.18))*clamp(settings.colorGamma.w,0.0,2.0)+vec3<f32>(0.18);
  let temperature=clamp(settings.colorGain.w,-1.0,1.0);
  graded.r*=1.0+max(temperature,0.0)*0.08;
  graded.b*=1.0+max(-temperature,0.0)*0.08;
  return max(graded,vec3<f32>(0.0));
}
fn aces(x:vec3<f32>)->vec3<f32>{
  return clamp((x*(2.51*x+0.03))/(x*(2.43*x+0.59)+0.14),vec3<f32>(0.0),vec3<f32>(1.0));
}
fn depthAt(uv:vec2<f32>,dimensions:vec2<u32>)->f32{
  let coord=clamp(vec2<i32>(uv*vec2<f32>(dimensions)),vec2<i32>(0),vec2<i32>(dimensions)-vec2<i32>(1));
  return textureLoad(depthTexture,coord,0);
}
fn colorAt(uv:vec2<f32>)->vec3<f32>{
  return textureSample(sceneTexture,postSampler,clamp(uv,vec2<f32>(0.001),vec2<f32>(0.999))).rgb;
}
fn sampleFoggedScene(uv:vec2<f32>)->vec3<f32>{
  let dimensions=textureDimensions(sceneTexture);
  let safeUv=clamp(uv,vec2<f32>(0.001),vec2<f32>(0.999));
  let rawDepth=depthAt(safeUv,dimensions);
  let viewDepth=linearDepth(rawDepth);
  let fogZ=clamp(log(max(viewDepth,0.08)/0.08)/log(180.0/0.08),0.0,1.0);
  let volume=textureSampleLevel(froxelVolume,froxelSampler,vec3<f32>(safeUv,fogZ),0.0);
  return colorAt(safeUv)*volume.a+volume.rgb;
}
fn ssrHash21(point:vec2<f32>)->f32{
  return fract(sin(dot(point,vec2<f32>(127.1,311.7)))*43758.5453);
}
fn sampleGgxReflection(normal:vec3<f32>,viewDirection:vec3<f32>,roughness:f32,seed:vec2<f32>)->vec3<f32>{
  if(roughness<=0.045){return normalize(reflect(-viewDirection,normal));}
  let alpha=max(roughness*roughness,0.002);
  let alphaSquared=alpha*alpha;
  let phi=6.28318530718*seed.x;
  let cosTheta=sqrt((1.0-seed.y)/max(1.0+(alphaSquared-1.0)*seed.y,0.0001));
  let sinTheta=sqrt(max(0.0,1.0-cosTheta*cosTheta));
  let helper=select(vec3<f32>(0.0,1.0,0.0),vec3<f32>(1.0,0.0,0.0),abs(normal.y)>0.999);
  let tangent=normalize(cross(helper,normal));
  let bitangent=cross(normal,tangent);
  let halfVector=normalize(tangent*(cos(phi)*sinTheta)+bitangent*(sin(phi)*sinTheta)+normal*cosTheta);
  return normalize(reflect(-viewDirection,halfVector));
}
fn traceSSR(sourceUv:vec2<f32>,origin:vec3<f32>,direction:vec3<f32>,roughness:f32,dimensions:vec2<u32>)->vec4<f32>{
  if(direction.z>=-0.015||roughness>=0.88){return vec4<f32>(0.0);}
  let maxMip=i32(textureNumLevels(hiZTexture))-1;
  var mip=maxMip;
  var rayT=0.12;
  var previousT=0.08;
  var hitT=0.0;
  var hitUv=sourceUv;
  var hit=false;
  for(var iteration:u32=0u;iteration<64u;iteration=iteration+1u){
    let rayPosition=origin+direction*rayT;
    let clip=settings.projection*vec4<f32>(rayPosition,1.0);
    if(clip.w<=0.0001){break;}
    let ndc=clip.xy/clip.w;
    let uv=vec2<f32>(ndc.x*0.5+0.5,0.5-ndc.y*0.5);
    if(any(uv<=vec2<f32>(0.002))||any(uv>=vec2<f32>(0.998))){break;}
    let paddedMipDimensions=vec2<f32>(textureDimensions(hiZTexture,u32(mip)));
    let mipDimensions=vec2<u32>(max(vec2<f32>(1.0),floor(paddedMipDimensions*settings.hizScale.xy)));
    let coord=clamp(vec2<i32>(uv*vec2<f32>(mipDimensions)),vec2<i32>(0),vec2<i32>(mipDimensions)-vec2<i32>(1));
    let sceneDepthRaw=textureLoad(hiZTexture,coord,u32(mip)).r;
    let rayDepth=-rayPosition.z;
    let surfaceDepth=linearDepth(sceneDepthRaw);
    let thickness=max(0.08,rayDepth*0.012);
    if(sceneDepthRaw<0.999999&&rayDepth>=surfaceDepth){
      if(mip>0){
        mip=mip-1;
      }else if(rayDepth-surfaceDepth<=thickness&&rayT>0.25){
        var low=previousT;
        var high=rayT;
        for(var refine:u32=0u;refine<5u;refine=refine+1u){
          let middle=(low+high)*0.5;
          let middlePosition=origin+direction*middle;
          let middleClip=settings.projection*vec4<f32>(middlePosition,1.0);
          let middleNdc=middleClip.xy/middleClip.w;
          let middleUv=vec2<f32>(middleNdc.x*0.5+0.5,0.5-middleNdc.y*0.5);
          let middleDepth=depthAt(middleUv,dimensions);
          let sampledPosition=reconstructViewPosition(middleUv,middleDepth);
          if(middleDepth<0.999999&&-middlePosition.z>=-sampledPosition.z){high=middle;}else{low=middle;}
        }
        let refinedPosition=origin+direction*high;
        let refinedClip=settings.projection*vec4<f32>(refinedPosition,1.0);
        let refinedNdc=refinedClip.xy/refinedClip.w;
        hitUv=vec2<f32>(refinedNdc.x*0.5+0.5,0.5-refinedNdc.y*0.5);
        hitT=high;
        hit=true;
        break;
      }else{
        previousT=rayT;
        rayT+=max(0.035,rayDepth*0.006);
        mip=max(0,mip-1);
      }
    }else{
      previousT=rayT;
      let stride=max(0.06,rayDepth*0.008)*exp2(f32(mip));
      rayT+=stride;
      mip=min(maxMip,mip+1);
    }
  }
  if(!hit){return vec4<f32>(0.0);}
  let dimensionsF=vec2<f32>(dimensions);
  let hitCoord=clamp(vec2<i32>(hitUv*dimensionsF),vec2<i32>(0),vec2<i32>(dimensions)-vec2<i32>(1));
  let hitRawDepth=textureLoad(depthTexture,hitCoord,0);
  if(hitRawDepth>=0.999999){return vec4<f32>(0.0);}
  let reconstructedHit=reconstructViewPosition(hitUv,hitRawDepth);
  let rayHit=origin+direction*hitT;
  let positionError=length(reconstructedHit-rayHit);
  let positionTolerance=max(0.08,-rayHit.z*0.012)*1.5;
  if(positionError>positionTolerance){return vec4<f32>(0.0);}
  let hitNormalData=textureLoad(normalTexture,hitCoord,0);
  let hitNormal=decodeOctahedral(hitNormalData.xy);
  let hitFacing=dot(hitNormal,-direction);
  if(hitFacing<=0.01){return vec4<f32>(0.0);}
  let edge=min(min(hitUv.x,1.0-hitUv.x),min(hitUv.y,1.0-hitUv.y));
  let confidence=smoothstep(0.015,0.12,edge)*(1.0-smoothstep(16.0,34.0,hitT))*
    (1.0-smoothstep(0.45,0.88,roughness))*smoothstep(0.01,0.28,hitFacing)*0.88;
  return vec4<f32>(colorAt(hitUv),confidence);
}
struct PostOutput {
  @location(0) color: vec4<f32>,
  @location(1) history: vec4<f32>,
  @location(2) historyDepth: f32
};
@fragment fn fullscreenFragment(input:FullscreenOutput)->PostOutput{
  let dimensions=textureDimensions(sceneTexture);
  let dimensionsF=vec2<f32>(dimensions);
  let texel=1.0/dimensionsF;
  var color=textureSample(sceneTexture,postSampler,input.uv).rgb;
  let rawDepth=depthAt(input.uv,dimensions);
  let centerDepth=linearDepth(rawDepth);
  let normalData=textureLoad(normalTexture,vec2<i32>(input.position.xy),0);
  let roughness=normalData.z;
  let metallic=normalData.w;
  let fogZ=clamp(log(max(centerDepth,0.08)/0.08)/log(180.0/0.08),0.0,1.0);
  let froxel=textureSampleLevel(froxelVolume,froxelSampler,vec3<f32>(input.uv,fogZ),0.0);
  color=color*froxel.a+froxel.rgb;
  var temporalReflection=vec4<f32>(0.0);
  var currentViewPosition=vec3<f32>(0.0);
  var currentViewNormal=vec3<f32>(0.0,0.0,1.0);
  if(roughness<0.88&&rawDepth<0.999999){
    currentViewPosition=reconstructViewPosition(input.uv,rawDepth);
    currentViewNormal=decodeOctahedral(normalData.xy);
    let pixel=floor(input.uv*dimensionsF);
    let ssrSeed=vec2<f32>(ssrHash21(pixel),ssrHash21(pixel+vec2<f32>(19.19,73.73)));
    let ssrDirection=sampleGgxReflection(currentViewNormal,normalize(-currentViewPosition),roughness,ssrSeed);
    temporalReflection=traceSSR(input.uv,currentViewPosition+currentViewNormal*0.035,
      ssrDirection,roughness,dimensions);
    if(settings.depth.z>0.5){
      let worldPosition=settings.inverseView*vec4<f32>(currentViewPosition,1.0);
      let previousClip=settings.previousViewProjection*worldPosition;
      if(previousClip.w>0.0001){
        let previousNdc=previousClip.xyz/previousClip.w;
        let previousUv=vec2<f32>(previousNdc.x*0.5+0.5,0.5-previousNdc.y*0.5);
        if(all(previousUv>vec2<f32>(0.002))&&all(previousUv<vec2<f32>(0.998))){
          let previousCoord=clamp(vec2<i32>(previousUv*dimensionsF),vec2<i32>(0),vec2<i32>(dimensions)-vec2<i32>(1));
          let previousDepth=textureLoad(historyDepthTexture,previousCoord,0).r;
          let expectedDepth=previousNdc.z*0.5+0.5;
          let depthAgreement=1.0-smoothstep(0.0015,0.018,abs(previousDepth-expectedDepth));
          let history=textureLoad(historyTexture,previousCoord,0);
          let historyWeight=clamp(history.a*depthAgreement*0.88,0.0,0.88);
          if(depthAgreement>0.0&&history.a>0.001){
            temporalReflection=vec4<f32>(
              mix(temporalReflection.rgb,history.rgb,historyWeight),
              max(temporalReflection.a,historyWeight)
            );
          }
        }
      }
    }
    if(temporalReflection.a>0.0){
      let environmentSpecular=textureSample(reflectionTexture,postSampler,input.uv).rgb;
      let viewDirection=normalize(-currentViewPosition);
      let dielectricFresnel=0.04+0.96*pow(1.0-max(dot(viewDirection,currentViewNormal),0.0),5.0);
      let reflectionFresnel=mix(dielectricFresnel,1.0,clamp(metallic,0.0,1.0));
      let screenSpecular=temporalReflection.rgb*reflectionFresnel;
      color+=(screenSpecular-environmentSpecular)*temporalReflection.a;
    }
  }
  var occlusion=0.0;
  let offsets=array<vec2<f32>,8>(
    vec2<f32>(1.0,0.0),vec2<f32>(-1.0,0.0),vec2<f32>(0.0,1.0),vec2<f32>(0.0,-1.0),
    vec2<f32>(0.707,0.707),vec2<f32>(-0.707,0.707),vec2<f32>(0.707,-0.707),vec2<f32>(-0.707,-0.707)
  );
  for(var i:u32=0u;i<8u;i=i+1u){
    let sampleDepth=linearDepth(depthAt(clamp(input.uv+offsets[i]*texel*2.0,vec2<f32>(0.001),vec2<f32>(0.999)),dimensions));
    let delta=centerDepth-sampleDepth;
    occlusion+=smoothstep(0.035,0.42,delta)*(1.0-smoothstep(1.2,8.0,abs(delta)));
  }
  let optics=textureLoad(opticsTexture,vec2<i32>(input.position.xy),0);
  if(optics.a>0.001&&rawDepth<0.999999){
    let waterPosition=reconstructViewPosition(input.uv,rawDepth);
    var interfaceNormal=decodeOctahedral(normalData.xy);
    let incident=normalize(waterPosition);
    let ior=clamp(abs(normalData.w),1.0001,2.5);
    var etaIncident=1.0;
    var etaTransmitted=ior;
    if(dot(incident,interfaceNormal)>0.0){
      interfaceNormal=-interfaceNormal;
      etaIncident=ior;
      etaTransmitted=1.0;
    }
    let eta=etaIncident/etaTransmitted;
    let cosIncident=clamp(-dot(incident,interfaceNormal),0.0,1.0);
    let sinTransmittedSquared=eta*eta*(1.0-cosIncident*cosIncident);
    var fresnel=1.0;
    var refractOffset=vec2<f32>(0.0);
    if(sinTransmittedSquared<1.0){
      let cosTransmitted=sqrt(max(0.0,1.0-sinTransmittedSquared));
      let rs=(etaIncident*cosIncident-etaTransmitted*cosTransmitted)/
        max(etaIncident*cosIncident+etaTransmitted*cosTransmitted,1e-6);
      let rp=(etaIncident*cosTransmitted-etaTransmitted*cosIncident)/
        max(etaIncident*cosTransmitted+etaTransmitted*cosIncident,1e-6);
      fresnel=clamp(0.5*(rs*rs+rp*rp),0.0,1.0);
      let refractedDirection=refract(incident,interfaceNormal,eta);
      refractOffset=refractedDirection.xy/max(abs(refractedDirection.z),0.08)*
        texel*clamp(centerDepth*0.28,2.0,16.0);
    }
    var refractUv=clamp(input.uv+refractOffset,vec2<f32>(0.001),vec2<f32>(0.999));
    var behindDepth=linearDepth(depthAt(refractUv,dimensions));
    let minimumThickness=max(0.02,centerDepth*0.001);
    for(var attempt:u32=0u;attempt<3u;attempt=attempt+1u){
      if(behindDepth<=centerDepth+minimumThickness){
        refractOffset*=0.5;
        refractUv=clamp(input.uv+refractOffset,vec2<f32>(0.001),vec2<f32>(0.999));
        behindDepth=linearDepth(depthAt(refractUv,dimensions));
      }
    }
    let pathLength=clamp(behindDepth-centerDepth,0.0,12.0);
    let thicknessConfidence=smoothstep(minimumThickness,max(minimumThickness*2.0,0.035),pathLength);
    let transmittance=exp(-max(optics.rgb,vec3<f32>(0.0))*pathLength);
    let refracted=sampleFoggedScene(refractUv)*transmittance+color*(vec3<f32>(1.0)-transmittance);
    color=mix(color,refracted,clamp(optics.a*(1.0-fresnel)*thicknessConfidence,0.0,1.0));
  }
  let ao=1.0-(occlusion/8.0)*settings.params.x;
  var bloom=vec3<f32>(0.0);
  let bloomOffsets=array<vec2<f32>,8>(
    vec2<f32>(1.0,0.0),vec2<f32>(-1.0,0.0),vec2<f32>(0.0,1.0),vec2<f32>(0.0,-1.0),
    vec2<f32>(1.0,1.0),vec2<f32>(-1.0,1.0),vec2<f32>(1.0,-1.0),vec2<f32>(-1.0,-1.0)
  );
  for(var i:u32=0u;i<8u;i=i+1u){
    let sampleValue=textureSample(sceneTexture,postSampler,clamp(input.uv+bloomOffsets[i]*texel*settings.lens.z,vec2<f32>(0.001),vec2<f32>(0.999))).rgb;
    let luminance=dot(sampleValue,vec3<f32>(0.2126,0.7152,0.0722));
    bloom+=sampleValue*smoothstep(settings.params.w,settings.params.w+0.25,luminance);
  }
  bloom*=settings.params.y/8.0;
  let focusDelta=abs(centerDepth-settings.lens.w);
  let blurAmount=clamp((focusDelta-settings.depth.x)/max(settings.depth.x,0.001),0.0,1.0)*settings.params.z;
  let blur=(textureSample(sceneTexture,postSampler,input.uv+texel*vec2<f32>(2.0,0.0)).rgb+
    textureSample(sceneTexture,postSampler,input.uv-texel*vec2<f32>(2.0,0.0)).rgb+
    textureSample(sceneTexture,postSampler,input.uv+texel*vec2<f32>(0.0,2.0)).rgb+
    textureSample(sceneTexture,postSampler,input.uv-texel*vec2<f32>(0.0,2.0)).rgb)*0.25;
  color=mix(color,blur,blurAmount);
  color=aces(applyColorGrading((color*ao+bloom)*max(settings.depth.y,0.0001)));
  var output:PostOutput;
  output.color=vec4<f32>(pow(color,vec3<f32>(1.0/2.2)),1.0);
  output.history=temporalReflection;
  output.historyDepth=rawDepth;
  return output;
}

`;

const MIPMAP_WGSL = `
@group(0) @binding(0) var sourceTexture:texture_2d<f32>;
@group(0) @binding(1) var sourceSampler:sampler;
struct Output{@builtin(position) position:vec4<f32>,@location(0) uv:vec2<f32>};
@vertex fn vertexMain(@builtin(vertex_index) index:u32)->Output{
 var out:Output;
 var p=vec2<f32>(-1.0,-1.0);
 if(index==1u){p=vec2<f32>(3.0,-1.0);}
 if(index==2u){p=vec2<f32>(-1.0,3.0);}
 out.position=vec4<f32>(p,0.0,1.0);
 out.uv=p*0.5+vec2<f32>(0.5);
 return out;
}
@fragment fn fragmentMain(input:Output)->@location(0) vec4<f32>{
 return textureSampleLevel(sourceTexture,sourceSampler,input.uv,0.0);
}
`;

function align(value, alignment) { return Math.ceil(value / alignment) * alignment; }

function floatToHalfArray(values) {
  const output = new Uint16Array(values.length);
  for (let index = 0; index < values.length; index++) output[index] = floatToHalf(values[index]);
  return output;
}

export class WebGPUBackend {
  constructor(canvas) {
    this.canvas = canvas;
    this.kind = "WebGPU";
    this.drawCalls = 0;
    this.geometryResources = new Map();
    this.batchResources = new Map();
    this.usedGeometryResources = new Set();
    this.usedBatchResources = new Set();
    this.device = null;
    this.context = null;
    this.format = null;
    this.depthTexture = null;
    this.sceneColorTexture = null;
    this.shadowTexture = null;
    this.retiredTextures = [];
    this.retireScheduled = false;
    this.shadowSize = 1024;
    this.pipelines = null;
    this.postSettings = { ssaoIntensity:0.7,bloomIntensity:0.25,dofIntensity:0.1,bloomThreshold:1.12,bloomRadius:1.6,focusDistance:12,focusRange:5.5 };
    this.postUniformScratch = new Float32Array(96);
    this.localLightOverflowReported = false;
  }

  async initialize() {
    if (!navigator.gpu) throw new Error("WebGPU is not available in this browser.");
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
    if (!adapter) throw new Error("No compatible WebGPU adapter was found.");
    this.adapter = adapter;
    this.device = await adapter.requestDevice();
    this.device.lost.then(info => {
      this.lostReason = info.message || info.reason || "WebGPU device lost";
      window.dispatchEvent(new CustomEvent("engine-device-lost", { detail: { backend: "WebGPU", reason: this.lostReason } }));
    });
    this.context = this.canvas.getContext("webgpu");
    if (!this.context) throw new Error("Unable to create a WebGPU canvas context.");
    this.format = navigator.gpu.getPreferredCanvasFormat();
    this.context.configure({ device:this.device,format:this.format,alphaMode:"premultiplied" });

    this.createShadowTexture();
    this.createFallbackEnvironment();
    this.createLtcTextures();
    this.createWaterFieldTexture();
    this.createRadianceCacheResources();
    await this.createLayoutsAndPipelines();
    this.createMipmapPipeline();
    await this.createPostPipeline();
    this.createPostTargets();
    this.createHiZPipelines();
    await this.createFroxelPipeline();
    return this;
  }

  retireResource(resource) {
    if(!resource) return;
    const device=this.device;
    if(!device) { resource.destroy?.(); return; }
    // Each retirement waits for all submissions that existed when this
    // resource was detached. Do not merge later retirements into an older
    // completion promise: that promise does not cover later queue work.
    device.queue.onSubmittedWorkDone().catch(()=>{}).then(()=>{
      resource.destroy?.();
    });
  }

  retireTexture(texture) {
    this.retireResource(texture);
  }

  createHiZPipelines() {
    const module=this.device.createShaderModule({code:HIZ_WGSL});
    this.hiZBaseLayout=this.device.createBindGroupLayout({entries:[
      {binding:0,visibility:GPUShaderStage.COMPUTE,texture:{sampleType:"depth",viewDimension:"2d"}},
      {binding:2,visibility:GPUShaderStage.COMPUTE,storageTexture:{access:"write-only",format:"r32float",viewDimension:"2d"}}
    ]});
    this.hiZReduceLayout=this.device.createBindGroupLayout({entries:[
      {binding:1,visibility:GPUShaderStage.COMPUTE,texture:{sampleType:"unfilterable-float",viewDimension:"2d"}},
      {binding:2,visibility:GPUShaderStage.COMPUTE,storageTexture:{access:"write-only",format:"r32float",viewDimension:"2d"}}
    ]});
    this.hiZBasePipeline=this.device.createComputePipeline({
      layout:this.device.createPipelineLayout({bindGroupLayouts:[this.hiZBaseLayout]}),
      compute:{module,entryPoint:"copyDepth"}
    });
    this.hiZReducePipeline=this.device.createComputePipeline({
      layout:this.device.createPipelineLayout({bindGroupLayouts:[this.hiZReduceLayout]}),
      compute:{module,entryPoint:"reduceMin"}
    });
  }

  encodeHiZPyramid(encoder) {
    const baseView=this.hiZTexture.createView({baseMipLevel:0,mipLevelCount:1});
    const baseGroup=this.device.createBindGroup({
      layout:this.hiZBaseLayout,
      entries:[
        {binding:0,resource:this.depthView},
        {binding:2,resource:baseView}
      ]
    });
    const basePass=encoder.beginComputePass();
    basePass.setPipeline(this.hiZBasePipeline);
    basePass.setBindGroup(0,baseGroup);
    basePass.dispatchWorkgroups(Math.ceil(this.hiZWidth/8),Math.ceil(this.hiZHeight/8));
    basePass.end();

    for(let mip=1;mip<this.hiZMipLevelCount;mip++){
      const sourceView=this.hiZTexture.createView({baseMipLevel:mip-1,mipLevelCount:1});
      const targetView=this.hiZTexture.createView({baseMipLevel:mip,mipLevelCount:1});
      const group=this.device.createBindGroup({
        layout:this.hiZReduceLayout,
        entries:[
          {binding:1,resource:sourceView},
          {binding:2,resource:targetView}
        ]
      });
      const width=Math.max(1,this.hiZWidth>>mip);
      const height=Math.max(1,this.hiZHeight>>mip);
      const pass=encoder.beginComputePass();
      pass.setPipeline(this.hiZReducePipeline);
      pass.setBindGroup(0,group);
      pass.dispatchWorkgroups(Math.ceil(width/8),Math.ceil(height/8));
      pass.end();
    }
  }

  createRadianceCacheResources() {
    const size=32;
    this.radianceCacheTexture=this.device.createTexture({
      size:{width:size,height:size,depthOrArrayLayers:size},dimension:"3d",format:"rgba16float",
      usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST
    });
    this.radianceCacheView=this.radianceCacheTexture.createView({dimension:"3d"});
    this.radianceCacheSampler=this.device.createSampler({
      magFilter:"linear",minFilter:"linear",addressModeU:"clamp-to-edge",
      addressModeV:"clamp-to-edge",addressModeW:"clamp-to-edge"
    });
    this.radianceCacheVersion=-1;
    const zero=new Uint16Array(size*size*size*4);
    this.device.queue.writeTexture({texture:this.radianceCacheTexture},zero,
      {bytesPerRow:size*8,rowsPerImage:size},{width:size,height:size,depthOrArrayLayers:size});
  }

  uploadRadianceCache(scene) {
    const volume=scene.radianceCacheVolume;
    const version=scene.radianceCacheVersion??0;
    if(version===this.radianceCacheVersion) return;
    if(volume!=null){
      const expected=32*32*32*4;
      if(!(volume instanceof Float32Array)||volume.length!==expected) {
        throw new TypeError("Radiance cache volume must be a 32x32x32 RGBA Float32Array.");
      }
      for(let index=0;index<expected;index++) if(!Number.isFinite(volume[index])) {
        throw new TypeError("Radiance cache volume must contain only finite values.");
      }
      if(Math.abs(volume[index])>65504) throw new RangeError("Radiance cache volume exceeds the RGBA16F transport range.");
      const half=new Uint16Array(expected);
      for(let index=0;index<expected;index++) half[index]=floatToHalf(volume[index]);
      this.device.queue.writeTexture({texture:this.radianceCacheTexture},half,
        {bytesPerRow:32*8,rowsPerImage:32},{width:32,height:32,depthOrArrayLayers:32});
    }else{
      const zero=new Uint16Array(32*32*32*4);
      this.device.queue.writeTexture({texture:this.radianceCacheTexture},zero,
        {bytesPerRow:32*8,rowsPerImage:32},{width:32,height:32,depthOrArrayLayers:32});
    }
    this.radianceCacheVersion=version;
  }

  createWaterFieldTexture() {
    const size=WATER_FIELD_SIZE;
    this.waterFieldTexture=this.device.createTexture({
      size:{width:size,height:size,depthOrArrayLayers:1},
      format:"r32float",
      usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST
    });
    this.waterFieldView=this.waterFieldTexture.createView({dimension:"2d"});
    this.waterFoamTexture=this.device.createTexture({size:{width:size,height:size,depthOrArrayLayers:1},format:"r32float",usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST});
    this.waterFoamView=this.waterFoamTexture.createView({dimension:"2d"});
    this.waterFoamScratch=new Float32Array(size*size);
    this.device.queue.writeTexture({texture:this.waterFoamTexture},this.waterFoamScratch,{bytesPerRow:size*4,rowsPerImage:size},{width:size,height:size,depthOrArrayLayers:1});
    this.waterFieldScratch=new Float32Array(size*size);
    this.device.queue.writeTexture(
      {texture:this.waterFieldTexture},
      this.waterFieldScratch,
      {bytesPerRow:size*4,rowsPerImage:size},
      {width:size,height:size,depthOrArrayLayers:1}
    );
  }

  uploadWaterHeightField(scene) {
    const foam=scene.waterSurfaceFoam;
    if(foam!=null){
      const size=WATER_FIELD_SIZE;
      if(!(foam instanceof Float32Array)||foam.length!==size*size) throw new TypeError("scene.waterSurfaceFoam must be a Float32Array matching the water field dimensions.");
      this.device.queue.writeTexture({texture:this.waterFoamTexture},foam,{bytesPerRow:size*4,rowsPerImage:size},{width:size,height:size,depthOrArrayLayers:1});
    }
    const data=scene.waterSurfaceHeight;
    if(data==null) return;
    const size=WATER_FIELD_SIZE;
    if(!(data instanceof Float32Array)||data.length!==size*size) {
      throw new TypeError("scene.waterSurfaceHeight must be a Float32Array matching the water field dimensions.");
    }
    this.device.queue.writeTexture(
      {texture:this.waterFieldTexture},
      data,
      {bytesPerRow:size*4,rowsPerImage:size},
      {width:size,height:size,depthOrArrayLayers:1}
    );
  }

  createShadowTexture() {
    if (this.shadowTexture) this.retireTexture(this.shadowTexture);
    this.shadowTexture = this.device.createTexture({
      size:{width:this.shadowSize,height:this.shadowSize,depthOrArrayLayers:3},
      format:"depth32float",
      usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING
    });
    this.shadowArrayView=this.shadowTexture.createView({dimension:"2d-array"});
    this.shadowLayerViews=Array.from({length:3},(_,layer)=>this.shadowTexture.createView({
      dimension:"2d",baseArrayLayer:layer,arrayLayerCount:1
    }));
    this.shadowSampler=this.device.createSampler({
      addressModeU:"clamp-to-edge",addressModeV:"clamp-to-edge",
      magFilter:"nearest",minFilter:"nearest",compare:"less-equal"
    });
  }

  createFallbackEnvironment() {
    const data = new Uint16Array([0,0,0,floatToHalf(1)]);
    const createCube = () => {
      const texture=this.device.createTexture({
        size:{width:1,height:1,depthOrArrayLayers:6},format:"rgba16float",mipLevelCount:1,
        usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST
      });
      for(let face=0;face<6;face++){
        this.device.queue.writeTexture({texture,origin:{x:0,y:0,z:face}},data,{bytesPerRow:8,rowsPerImage:1},{width:1,height:1,depthOrArrayLayers:1});
      }
      return texture;
    };
    this.irradianceTexture=createCube();
    this.prefilterTexture=createCube();
    this.materialTextures=new Map();
    this.materialMapArrays=new Map();
    this.defaultMaterialMapArray=null;
    this.materialMapSampler=this.device.createSampler({magFilter:"linear",minFilter:"linear",mipmapFilter:"linear",addressModeU:"repeat",addressModeV:"repeat"});
    this.irradianceView=this.irradianceTexture.createView({dimension:"cube"});
    this.prefilterView=this.prefilterTexture.createView({dimension:"cube"});
    this.environmentSampler=this.device.createSampler({
      addressModeU:"clamp-to-edge",addressModeV:"clamp-to-edge",addressModeW:"clamp-to-edge",
      magFilter:"linear",minFilter:"linear",mipmapFilter:"linear"
    });
    this.environmentReady=0;
    this.prefilterMaxMip=0;
    const whiteData=new Uint8Array([255,255,255,255]);
    this.whiteTexture=this.device.createTexture({
      size:{width:1,height:1},format:"rgba8unorm",
      usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST
    });
    this.device.queue.writeTexture({texture:this.whiteTexture},whiteData,{bytesPerRow:4,rowsPerImage:1},{width:1,height:1});
    this.whiteView=this.whiteTexture.createView();
    this.whiteSampler=this.device.createSampler({magFilter:"linear",minFilter:"linear"});
    this.planarFallbackTexture=this.device.createTexture({size:{width:1,height:1},format:"rgba8unorm",usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST});
    this.device.queue.writeTexture({texture:this.planarFallbackTexture},new Uint8Array([0,0,0,255]),{bytesPerRow:4,rowsPerImage:1},{width:1,height:1,depthOrArrayLayers:1});
    this.planarFallbackView=this.planarFallbackTexture.createView();
    this.reflectionProbeFallbackTexture=this.device.createTexture({size:{width:1,height:1,depthOrArrayLayers:6},format:"rgba16float",usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST});
    for(let face=0;face<6;face++) this.device.queue.writeTexture({texture:this.reflectionProbeFallbackTexture,origin:{x:0,y:0,z:face}},new Uint16Array([0,0,0,floatToHalf(1)]),{bytesPerRow:8,rowsPerImage:1},{width:1,height:1,depthOrArrayLayers:1});
    this.reflectionProbeFallbackView=this.reflectionProbeFallbackTexture.createView({dimension:"2d-array"});
    this.reflectionProbeArrayTexture=null;
    this.reflectionProbeArrayView=this.reflectionProbeFallbackView;
    this.reflectionProbeVersion=-1;
    this.reflectionProbeMipCount=1;
  }

  uploadCubeMap(levels) {
    const mipLevelCount=levels.length;
    const baseSize=levels[0].size;
    const texture=this.device.createTexture({
      size:{width:baseSize,height:baseSize,depthOrArrayLayers:6},
      format:"rgba16float",mipLevelCount,
      usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST
    });
    for(let mip=0;mip<levels.length;mip++){
      const level=levels[mip];
      for(let face=0;face<6;face++){
        const size=level.size;
        const rowBytes=size*8;
        const bytesPerRow=align(rowBytes,256);
        const padded=new Uint16Array((bytesPerRow/2)*size);
        const source=floatToHalfArray(level.faces[face]);
        for(let row=0;row<size;row++){
          padded.set(source.subarray(row*size*4,(row+1)*size*4),(row*bytesPerRow/2));
        }
        this.device.queue.writeTexture(
          {texture,mipLevel:mip,origin:{x:0,y:0,z:face}},
          padded,
          {bytesPerRow,rowsPerImage:size},
          {width:size,height:size,depthOrArrayLayers:1}
        );
      }
    }
    return texture;
  }

  uploadReflectionProbeArray(probes) {
    if(!probes.length) return null;
    const levels=probes[0].prefiltered;
    const baseSize=levels[0].size;
    const layerCount=probes.length*6;
    const maxLayers=this.device.limits.maxTextureArrayLayers;
    if(layerCount>maxLayers) throw new RangeError("Reflection probe atlas exceeds maxTextureArrayLayers; no probes were silently dropped.");
    if(baseSize>this.device.limits.maxTextureDimension2D) throw new RangeError("Reflection probe cubemap exceeds maxTextureDimension2D.");
    const texture=this.device.createTexture({size:{width:baseSize,height:baseSize,depthOrArrayLayers:layerCount},mipLevelCount:levels.length,format:"rgba16float",usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST});
    for(let mip=0;mip<levels.length;mip++){
      const size=levels[mip].size;
      const bytesPerRow=align(size*8,256);
      for(let probeIndex=0;probeIndex<probes.length;probeIndex++){
        for(let face=0;face<6;face++){
          const source=floatToHalfArray(probes[probeIndex].prefiltered[mip].faces[face]);
          const padded=new Uint16Array((bytesPerRow/2)*size);
          for(let row=0;row<size;row++) padded.set(source.subarray(row*size*4,(row+1)*size*4),row*(bytesPerRow/2));
          this.device.queue.writeTexture({texture,mipLevel:mip,origin:{x:0,y:0,z:probeIndex*6+face}},padded,{bytesPerRow,rowsPerImage:size},{width:size,height:size,depthOrArrayLayers:1});
        }
      }
    }
    return texture;
  }

  updateReflectionProbes(scene) {
    const version=scene.reflectionProbeVersion??0;
    if(version===this.reflectionProbeVersion) return;
    const probes=Array.isArray(scene.reflectionProbes)?scene.reflectionProbes:[];
    const requiredBytes=16+probes.length*48;
    const limit=Math.min(this.device.limits.maxStorageBufferBindingSize,this.device.limits.maxBufferSize);
    if(requiredBytes>limit) throw new RangeError("Reflection probe metadata exceeds WebGPU storage-buffer limits; no probes were silently dropped.");
    if(requiredBytes>this.reflectionProbeBuffer.size){
      const size=Math.min(limit,2**Math.ceil(Math.log2(requiredBytes)));
      if(size<requiredBytes) throw new RangeError("Reflection probe metadata cannot be allocated within WebGPU buffer limits.");
      const old=this.reflectionProbeBuffer;
      this.reflectionProbeBuffer=this.device.createBuffer({size,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST});
      this.retireResource(old);
    }
    const oldTexture=this.reflectionProbeArrayTexture;
    const nextTexture=this.uploadReflectionProbeArray(probes);
    this.reflectionProbeArrayTexture=nextTexture;
    this.reflectionProbeArrayView=nextTexture?nextTexture.createView({dimension:"2d-array"}):this.reflectionProbeFallbackView;
    this.reflectionProbeMipCount=probes.length?probes[0].prefiltered.length:1;
    const values=new Float32Array(4+probes.length*12);
    values[0]=probes.length;
    values[1]=this.reflectionProbeMipCount;
    for(let index=0;index<probes.length;index++){
      const probe=probes[index],base=4+index*12;
      values.set([...probe.position,probe.intensity],base);
      values.set([...probe.boundsMin,probe.fadeDistance],base+4);
      values.set([...probe.boundsMax,0],base+8);
    }
    this.device.queue.writeBuffer(this.reflectionProbeBuffer,0,values,0,values.byteLength);
    this.reflectionProbeVersion=version;
    for(const resource of this.batchResources.values()) this.rebuildBatchBindGroup(resource);
    this.areaLightBindGroup=this.createAreaLightBindGroup();
    if(oldTexture) this.retireTexture(oldTexture);
  }

  async setEnvironmentIBL(ibl) {
    const irradiance=this.uploadCubeMap([ibl.irradiance]);
    const prefiltered=this.uploadCubeMap(ibl.prefiltered);
    const oldIrradiance=this.irradianceTexture;
    const oldPrefilter=this.prefilterTexture;
    this.irradianceTexture=irradiance;
    this.prefilterTexture=prefiltered;
    this.irradianceView=irradiance.createView({dimension:"cube"});
    this.prefilterView=prefiltered.createView({dimension:"cube"});
    this.prefilterMaxMip=ibl.prefiltered.length-1;
    this.environmentReady=1;
    for(const resource of this.batchResources.values()) this.rebuildBatchBindGroup(resource);
    this.retireTexture(oldIrradiance);
    this.retireTexture(oldPrefilter);
  }

  createLtcTextures() {
    const tables=getLTCTables();
    const createTable=(data)=>{
      const texture=this.device.createTexture({
        size:{width:LTC_TABLE_SIZE,height:LTC_TABLE_SIZE,depthOrArrayLayers:1},
        format:"rgba16float",usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST
      });
      this.device.queue.writeTexture({texture},data,{bytesPerRow:LTC_TABLE_SIZE*8,rowsPerImage:LTC_TABLE_SIZE},{width:LTC_TABLE_SIZE,height:LTC_TABLE_SIZE,depthOrArrayLayers:1});
      return {texture,view:texture.createView({dimension:"2d"})};
    };
    this.ltcMatrix=createTable(tables.matrix);
    this.ltcAmplitude=createTable(tables.amplitude);
    this.ltcSampler=this.device.createSampler({magFilter:"linear",minFilter:"linear",addressModeU:"clamp-to-edge",addressModeV:"clamp-to-edge"});
  }

  createAreaLightBindGroup() {
    return this.device.createBindGroup({layout:this.areaLightBindGroupLayout,entries:[
      {binding:0,resource:{buffer:this.areaLightBuffer,offset:0,size:this.areaLightBuffer.size}},
      {binding:1,resource:this.ltcMatrix.view},{binding:2,resource:this.ltcAmplitude.view},{binding:3,resource:this.ltcSampler},
      {binding:4,resource:{buffer:this.reflectionProbeBuffer,offset:0,size:this.reflectionProbeBuffer.size}}
    ]});
  }

  updateAreaLights(scene) {
    const lights=Array.isArray(scene.areaLights)?scene.areaLights:[];
    const requiredBytes=16+lights.length*80;
    const bindingLimit=Math.min(this.device.limits.maxStorageBufferBindingSize,this.device.limits.maxBufferSize);
    if(requiredBytes>bindingLimit) throw new RangeError("Area-light storage exceeds WebGPU buffer limits; no area lights were silently dropped.");
    if(requiredBytes>this.areaLightBuffer.size){
      const nextSize=Math.min(bindingLimit,2**Math.ceil(Math.log2(requiredBytes)));
      if(nextSize<requiredBytes) throw new RangeError("Area-light storage cannot be allocated within WebGPU buffer limits.");
      const old=this.areaLightBuffer;
      this.areaLightBuffer=this.device.createBuffer({size:nextSize,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST});
      this.areaLightBindGroup=this.createAreaLightBindGroup();
      this.retireResource(old);
      this.areaLightScratch=new Float32Array(nextSize/4);
    }
    const floatCount=4+lights.length*20;
    this.areaLightScratch.fill(0,0,floatCount);
    this.areaLightScratch[0]=lights.length;
    for(let index=0;index<lights.length;index++){
      const light=lights[index],base=4+index*20;
      this.areaLightScratch.set([light.position[0],light.position[1],light.position[2],light.intensity],base);
      this.areaLightScratch.set([light.halfAxisX[0],light.halfAxisX[1],light.halfAxisX[2],0],base+4);
      this.areaLightScratch.set([light.halfAxisY[0],light.halfAxisY[1],light.halfAxisY[2],0],base+8);
      this.areaLightScratch.set([light.color[0],light.color[1],light.color[2],0],base+12);
      this.areaLightScratch.set([light.twoSided?1:0,0,0,0],base+16);
    }
    this.device.queue.writeBuffer(this.areaLightBuffer,0,this.areaLightScratch,0,floatCount*4);
  }

  async createLayoutsAndPipelines() {
    this.device.pushErrorScope("validation");
    this.mainBindGroupLayout=this.device.createBindGroupLayout({entries:[
      {binding:0,visibility:GPUShaderStage.VERTEX|GPUShaderStage.FRAGMENT,buffer:{type:"uniform",minBindingSize:784}},
      {binding:1,visibility:GPUShaderStage.FRAGMENT,texture:{sampleType:"depth",viewDimension:"2d-array"}},
      {binding:2,visibility:GPUShaderStage.FRAGMENT,sampler:{type:"comparison"}},
      {binding:3,visibility:GPUShaderStage.FRAGMENT,texture:{sampleType:"float",viewDimension:"cube"}},
      {binding:4,visibility:GPUShaderStage.FRAGMENT,sampler:{type:"filtering"}},
      {binding:5,visibility:GPUShaderStage.FRAGMENT,texture:{sampleType:"float",viewDimension:"cube"}},
      {binding:6,visibility:GPUShaderStage.FRAGMENT,texture:{sampleType:"float",viewDimension:"2d-array"}},
      {binding:7,visibility:GPUShaderStage.FRAGMENT,sampler:{type:"filtering"}},
      {binding:8,visibility:GPUShaderStage.FRAGMENT,texture:{sampleType:"float",viewDimension:"2d"}},
      {binding:9,visibility:GPUShaderStage.FRAGMENT,texture:{sampleType:"unfilterable-float",viewDimension:"2d"}},
      {binding:10,visibility:GPUShaderStage.FRAGMENT,texture:{sampleType:"float",viewDimension:"2d"}},
      {binding:11,visibility:GPUShaderStage.FRAGMENT,sampler:{type:"filtering"}},
      {binding:12,visibility:GPUShaderStage.FRAGMENT,texture:{sampleType:"float",viewDimension:"2d-array"}},
      {binding:13,visibility:GPUShaderStage.FRAGMENT,texture:{sampleType:"float",viewDimension:"3d"}},
      {binding:14,visibility:GPUShaderStage.FRAGMENT,sampler:{type:"filtering"}}
    ]});
    this.emptyBindGroupLayout=this.device.createBindGroupLayout({entries:[]});
    this.emptyBindGroup=this.device.createBindGroup({layout:this.emptyBindGroupLayout,entries:[]});
    this.lightBindGroupLayout=this.device.createBindGroupLayout({entries:[
      {binding:0,visibility:GPUShaderStage.FRAGMENT,buffer:{type:"read-only-storage",minBindingSize:16}},
      {binding:1,visibility:GPUShaderStage.FRAGMENT,buffer:{type:"read-only-storage",minBindingSize:4}},
      {binding:2,visibility:GPUShaderStage.FRAGMENT,buffer:{type:"read-only-storage",minBindingSize:4}}
    ]});
    this.clusterBufferCapacities={light:16,offset:4,index:4};
    this.clusterLightBuffer=this.device.createBuffer({size:16,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST});
    this.clusterOffsetBuffer=this.device.createBuffer({size:4,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST});
    this.clusterIndexBuffer=this.device.createBuffer({size:4,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST});
    this.clusterBindGroup=this.createClusterBindGroup();
    this.areaLightBindGroupLayout=this.device.createBindGroupLayout({entries:[
      {binding:0,visibility:GPUShaderStage.FRAGMENT,buffer:{type:"read-only-storage",minBindingSize:16}},
      {binding:1,visibility:GPUShaderStage.FRAGMENT,texture:{sampleType:"float",viewDimension:"2d"}},
      {binding:2,visibility:GPUShaderStage.FRAGMENT,texture:{sampleType:"float",viewDimension:"2d"}},
      {binding:3,visibility:GPUShaderStage.FRAGMENT,sampler:{type:"filtering"}},
      {binding:4,visibility:GPUShaderStage.FRAGMENT,buffer:{type:"read-only-storage",minBindingSize:16}}
    ]});
    this.areaLightBuffer=this.device.createBuffer({size:16,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST});
    this.reflectionProbeBuffer=this.device.createBuffer({size:16,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST});
    this.areaLightScratch=new Float32Array(4);
    this.areaLightBindGroup=this.createAreaLightBindGroup();
    this.shadowBindGroupLayout=this.device.createBindGroupLayout({entries:[
      {binding:0,visibility:GPUShaderStage.VERTEX,buffer:{type:"uniform",minBindingSize:64}}
    ]});
    this.shadowUniformBuffers=[];
    this.shadowBindGroups=[];
    for(let cascade=0;cascade<3;cascade++){
      const buffer=this.device.createBuffer({size:64,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});
      this.shadowUniformBuffers.push(buffer);
      this.shadowBindGroups.push(this.device.createBindGroup({
        layout:this.shadowBindGroupLayout,entries:[{binding:0,resource:{buffer}}]
      }));
    }

    const module=this.device.createShaderModule({code:WGSL});
    const info=await module.getCompilationInfo();
    const errors=info.messages.filter(message=>message.type==="error");
    if(errors.length) throw new Error("WGSL compilation failed: "+errors.map(error=>error.message).join("\n"));
    const mainLayout=this.device.createPipelineLayout({bindGroupLayouts:[this.mainBindGroupLayout,this.emptyBindGroupLayout,this.lightBindGroupLayout,this.areaLightBindGroupLayout]});
    const shadowLayout=this.device.createPipelineLayout({bindGroupLayouts:[this.emptyBindGroupLayout,this.shadowBindGroupLayout]});
    const geometryBuffer=[{
      arrayStride:32,stepMode:"vertex",
      attributes:[
        {shaderLocation:0,offset:0,format:"float32x3"},
        {shaderLocation:1,offset:12,format:"float32x3"},
        {shaderLocation:2,offset:24,format:"float32x2"}
      ]
    }];
    const instanceBuffer=[{
      arrayStride:128,stepMode:"instance",
      attributes:Array.from({length:8},(_,index)=>({
        shaderLocation:index+3,offset:index*16,format:"float32x4"
      }))
    }];
    const makePipeline=(topology,transparent=false,capture=false)=>this.device.createRenderPipeline({
      layout:mainLayout,
      vertex:{module,entryPoint:"vertexMain",buffers:[...geometryBuffer,...instanceBuffer]},
      fragment:{module,entryPoint:"fragmentMain",targets:[{format:"rgba16float",blend:transparent?{
        color:{srcFactor:"src-alpha",dstFactor:"one-minus-src-alpha",operation:"add"},
        alpha:{srcFactor:"one",dstFactor:"one-minus-src-alpha",operation:"add"}
      }:undefined},{format:"rgba16float",writeMask:transparent?0:0xF},{format:"rgba16float",writeMask:transparent?0:0xF},{format:"rgba16float",writeMask:transparent?0:0xF}]},
      primitive:{topology,cullMode:topology==="triangle-list"?(capture?"front":"back"):"none"},
      depthStencil:{format:"depth24plus",depthWriteEnabled:!transparent,depthCompare:"less-equal"}
    });
    this.pipelines={
      "triangle-list":makePipeline("triangle-list"),
      "line-list":makePipeline("line-list"),
      "transparent-triangle-list":makePipeline("triangle-list",true),
      "transparent-line-list":makePipeline("line-list",true)
    };
    this.capturePipelines={"triangle-list":makePipeline("triangle-list",false,true),"line-list":makePipeline("line-list",false,true)};
    this.shadowPipeline=this.device.createRenderPipeline({
      layout:shadowLayout,
      vertex:{module,entryPoint:"shadowVertexMain",buffers:[...geometryBuffer,...instanceBuffer]},
      primitive:{topology:"triangle-list",cullMode:"back"},
      depthStencil:{format:"depth32float",depthWriteEnabled:true,depthCompare:"less"}
    });
    const error=await this.device.popErrorScope();
    if(error) throw new Error("WebGPU pipeline validation failed: "+error.message);

    this.shadowDummyLayout=this.mainBindGroupLayout;
  }

  setShadowResolution(size) {
    if(!this.device||size===this.shadowSize) return;
    this.shadowSize=size;
    this.createShadowTexture();
    for(const resource of this.batchResources.values()) this.rebuildBatchBindGroup(resource);
  }


  createFroxelTargets() {
    for(const texture of this.froxelTextures||[]) this.retireTexture(texture);
    if(this.froxelUniformBuffer) this.retireResource(this.froxelUniformBuffer);
    this.froxelWidth=Math.ceil(this.canvas.width/8);
    this.froxelHeight=Math.ceil(this.canvas.height/8);
    this.froxelDepth=64;
    const bytes=this.froxelWidth*this.froxelHeight*this.froxelDepth*8*2;
    if(!Number.isSafeInteger(bytes)||bytes>256*1024*1024){
      throw new RangeError("Froxel history exceeds the fixed 256 MiB volume budget; the engine will not silently reduce volume quality.");
    }
    const max3d=this.device.limits.maxTextureDimension3D;
    if(this.froxelWidth>max3d||this.froxelHeight>max3d||this.froxelDepth>max3d){
      throw new RangeError("Froxel volume exceeds WebGPU maxTextureDimension3D.");
    }
    this.froxelTextures=Array.from({length:2},()=>this.device.createTexture({
      size:{width:this.froxelWidth,height:this.froxelHeight,depthOrArrayLayers:this.froxelDepth},
      dimension:"3d",format:"rgba16float",
      usage:GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.TEXTURE_BINDING
    }));
    this.froxelViews=this.froxelTextures.map(texture=>texture.createView({dimension:"3d"}));
    this.froxelSampler=this.device.createSampler({
      magFilter:"linear",minFilter:"linear",mipmapFilter:"nearest",
      addressModeU:"clamp-to-edge",addressModeV:"clamp-to-edge",addressModeW:"clamp-to-edge"
    });
    this.froxelUniformBuffer=this.device.createBuffer({size:688,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});
    this.froxelUniformScratch=new Float32Array(172);
    this.froxelUniformU32=new Uint32Array(this.froxelUniformScratch.buffer);
    this.froxelPreviousViewMatrix=null;
    this.froxelPreviousCameraPosition=null;
    this.froxelHistoryValid=false;
  }

  async createFroxelPipeline() {
    const module=this.device.createShaderModule({code:FROXEL_WGSL});
    const compilation=await module.getCompilationInfo();
    const errors=compilation.messages.filter(message=>message.type==="error");
    if(errors.length) throw new Error("Froxel WGSL compilation failed: "+errors.map(error=>error.message).join("\\n"));
    this.froxelBindGroupLayout=this.device.createBindGroupLayout({entries:[
      {binding:0,visibility:GPUShaderStage.COMPUTE,buffer:{type:"uniform",minBindingSize:688}},
      {binding:1,visibility:GPUShaderStage.COMPUTE,texture:{sampleType:"depth",viewDimension:"2d"}},
      {binding:2,visibility:GPUShaderStage.COMPUTE,texture:{sampleType:"unfilterable-float",viewDimension:"2d"}},
      {binding:3,visibility:GPUShaderStage.COMPUTE,texture:{sampleType:"float",viewDimension:"3d"}},
      {binding:4,visibility:GPUShaderStage.COMPUTE,sampler:{type:"filtering"}},
      {binding:5,visibility:GPUShaderStage.COMPUTE,storageTexture:{access:"write-only",format:"rgba16float",viewDimension:"3d"}},
      {binding:6,visibility:GPUShaderStage.COMPUTE,texture:{sampleType:"depth",viewDimension:"2d-array"}},
      {binding:7,visibility:GPUShaderStage.COMPUTE,sampler:{type:"comparison"}}
    ]});
    this.froxelLightBindGroupLayout=this.device.createBindGroupLayout({entries:[
      {binding:0,visibility:GPUShaderStage.COMPUTE,buffer:{type:"read-only-storage",minBindingSize:16}},
      {binding:1,visibility:GPUShaderStage.COMPUTE,buffer:{type:"read-only-storage",minBindingSize:4}},
      {binding:2,visibility:GPUShaderStage.COMPUTE,buffer:{type:"read-only-storage",minBindingSize:4}}
    ]});
    const layout=this.device.createPipelineLayout({bindGroupLayouts:[this.froxelBindGroupLayout,this.froxelLightBindGroupLayout]});
    this.froxelComputePipeline=this.device.createComputePipeline({
      layout,compute:{module,entryPoint:"injectAndIntegrateFroxels"}
    });
  }

  encodeFroxels(encoder,scene,projection,inverseProjection,viewProjection,viewMatrix,cameraPosition,cascades) {
    const readIndex=this.historyReadIndex,writeIndex=1-readIndex;
    const inverseView=new Float32Array(16);
    if(!mat4Invert(inverseView,viewMatrix)) throw new Error("Froxel injection requires an invertible view matrix.");
    const previousView=this.froxelPreviousViewMatrix||viewMatrix;
    const previousViewProjection=this.historyValid?this.previousViewProjection:viewProjection;
    const previousCamera=this.froxelPreviousCameraPosition||cameraPosition;
    const cameraDelta=Math.hypot(
      cameraPosition[0]-previousCamera[0],
      cameraPosition[1]-previousCamera[1],
      cameraPosition[2]-previousCamera[2]
    );
    const previousForward=[-previousView[8],-previousView[9],-previousView[10]];
    const currentForward=[-viewMatrix[8],-viewMatrix[9],-viewMatrix[10]];
    const previousForwardLength=Math.hypot(...previousForward)||1;
    const currentForwardLength=Math.hypot(...currentForward)||1;
    const forwardAgreement=(
      previousForward[0]*currentForward[0]+
      previousForward[1]*currentForward[1]+
      previousForward[2]*currentForward[2]
    )/(previousForwardLength*currentForwardLength);
    // Reject both translational camera cuts and abrupt camera rotations.
    let projectionDelta=Infinity;
    if(this.froxelPreviousProjection){
      projectionDelta=0;
      for(let index=0;index<16;index++) projectionDelta=Math.max(projectionDelta,Math.abs(projection[index]-this.froxelPreviousProjection[index]));
    }
    const historyAccepted=this.historyValid&&this.froxelHistoryValid&&cameraDelta<8.0&&forwardAgreement>0.9063078&&projectionDelta<0.001;
    const data=this.froxelUniformScratch;
    data.fill(0);
    data.set(inverseProjection,0);
    data.set(inverseView,16);
    data.set(viewProjection,32);
    data.set(previousViewProjection,48);
    data.set(previousView,64);
    for(let cascade=0;cascade<3;cascade++) data.set(cascades.matrices[cascade],80+cascade*16);
    data.set([cameraPosition[0],cameraPosition[1],cameraPosition[2],0],128);
    this.froxelUniformU32.set([this.froxelWidth,this.froxelHeight,this.froxelDepth,this.clusteredLighting.lightCount],132);
    this.froxelUniformU32.set([this.clusteredLighting.grid.tilesX,this.clusteredLighting.grid.tilesY,this.clusteredLighting.grid.tileSize,this.clusteredLighting.depthSlices],136);
    this.froxelUniformU32.set([historyAccepted?1:0,0,0,0],140);
    data.set([0.08,180,Math.max(0,scene.fogDensity??0),historyAccepted?0.88:0],144);
    const direction=scene.lightDirection||[0,-1,0];
    const directionLength=Math.hypot(direction[0],direction[1],direction[2])||1;
    data.set([direction[0]/directionLength,direction[1]/directionLength,direction[2]/directionLength,0.68],148);
    data.set([...(scene.fogColor||[0.25,0.34,0.37]),Math.max(0,Math.min(0.95,scene.fogScatteringAlbedo??0.72))],152);
    data.set([...(scene.environmentTop||[0.2,0.25,0.3]),1],156);
    data.set([...(scene.environmentBottom||[0.1,0.12,0.14]),1],160);
    data.set([scene.environmentIntensity??1,0,0,0],164);
    data.set([cascades.splits[1],cascades.splits[2],cascades.splits[3],0],168);
    this.device.queue.writeBuffer(this.froxelUniformBuffer,0,data);
    const bindGroup=this.device.createBindGroup({
      layout:this.froxelBindGroupLayout,
      entries:[
        {binding:0,resource:{buffer:this.froxelUniformBuffer}},
        {binding:1,resource:this.depthView},
        {binding:2,resource:this.historyDepthViews[readIndex]},
        {binding:3,resource:this.froxelViews[readIndex]},
        {binding:4,resource:this.froxelSampler},
        {binding:5,resource:this.froxelViews[writeIndex]},
        {binding:6,resource:this.shadowArrayView},
        {binding:7,resource:this.shadowSampler}
      ]
    });
    const lightBindGroup=this.device.createBindGroup({
      layout:this.froxelLightBindGroupLayout,
      entries:[
        {binding:0,resource:{buffer:this.clusterLightBuffer,offset:0,size:this.clusterLightBuffer.size}},
        {binding:1,resource:{buffer:this.clusterOffsetBuffer,offset:0,size:this.clusterOffsetBuffer.size}},
        {binding:2,resource:{buffer:this.clusterIndexBuffer,offset:0,size:this.clusterIndexBuffer.size}}
      ]
    });
    const pass=encoder.beginComputePass({label:"Froxel media injection and temporal scattering integration"});
    pass.setPipeline(this.froxelComputePipeline);
    pass.setBindGroup(0,bindGroup);
    pass.setBindGroup(1,lightBindGroup);
    pass.dispatchWorkgroups(Math.ceil(this.froxelWidth/4),Math.ceil(this.froxelHeight/4),1);
    pass.end();
    this.froxelPreviousViewMatrix=new Float32Array(viewMatrix);
    this.froxelPreviousProjection=new Float32Array(projection);
    this.froxelPreviousCameraPosition=Array.from(cameraPosition);
    this.froxelHistoryValid=true;
  }

  createPostTargets() {
    if(this.sceneColorTexture) this.retireTexture(this.sceneColorTexture);
    if(this.sceneNormalTexture) this.retireTexture(this.sceneNormalTexture);
    if(this.sceneReflectionTexture) this.retireTexture(this.sceneReflectionTexture);
    if(this.sceneOpticsTexture) this.retireTexture(this.sceneOpticsTexture);
    if(this.planarCaptureTexture) this.retireTexture(this.planarCaptureTexture);
    for(const texture of this.historyColorTextures||[]) this.retireTexture(texture);
    for(const texture of this.historyDepthTextures||[]) this.retireTexture(texture);
    this.historyValid=false;
    if(this.depthTexture) this.retireTexture(this.depthTexture);
    if(this.hiZTexture) this.retireTexture(this.hiZTexture);
    this.sceneColorTexture=this.device.createTexture({
      size:{width:this.canvas.width,height:this.canvas.height},
      format:"rgba16float",
      usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING
    });
    this.sceneColorView=this.sceneColorTexture.createView();
    this.sceneNormalTexture=this.device.createTexture({
      size:{width:this.canvas.width,height:this.canvas.height},format:"rgba16float",
      usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING
    });
    this.sceneNormalView=this.sceneNormalTexture.createView();
    this.sceneReflectionTexture=this.device.createTexture({
      size:{width:this.canvas.width,height:this.canvas.height},format:"rgba16float",
      usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING
    });
    this.sceneReflectionView=this.sceneReflectionTexture.createView();
    this.sceneOpticsTexture=this.device.createTexture({size:{width:this.canvas.width,height:this.canvas.height},format:"rgba16float",usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING});
    this.sceneOpticsView=this.sceneOpticsTexture.createView();
    this.depthTexture=this.device.createTexture({
      size:{width:this.canvas.width,height:this.canvas.height},
      format:"depth24plus",
      usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING
    });
    this.depthView=this.depthTexture.createView();
    this.planarCaptureTexture=this.device.createTexture({size:{width:this.canvas.width,height:this.canvas.height},format:"rgba16float",usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING});
    this.planarCaptureView=this.planarCaptureTexture.createView();
    this.hiZWidth=2**Math.ceil(Math.log2(this.canvas.width));
    this.hiZHeight=2**Math.ceil(Math.log2(this.canvas.height));
    this.hiZMipLevelCount=Math.floor(Math.log2(Math.max(this.hiZWidth,this.hiZHeight)))+1;
    if(this.hiZWidth>this.device.limits.maxTextureDimension2D||this.hiZHeight>this.device.limits.maxTextureDimension2D) throw new RangeError("Hi-Z pyramid exceeds WebGPU texture dimensions.");
    this.hiZTexture=this.device.createTexture({
      size:{width:this.hiZWidth,height:this.hiZHeight,depthOrArrayLayers:1},
      mipLevelCount:this.hiZMipLevelCount,format:"r32float",
      usage:GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.TEXTURE_BINDING
    });
    this.hiZView=this.hiZTexture.createView({baseMipLevel:0,mipLevelCount:this.hiZMipLevelCount});
    if(!this.postSampler) this.postSampler=this.device.createSampler({magFilter:"linear",minFilter:"linear"});
    if(!this.postUniformBuffer) this.postUniformBuffer=this.device.createBuffer({size:384,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});
    this.historyColorTextures=Array.from({length:2},()=>this.device.createTexture({
      size:{width:this.canvas.width,height:this.canvas.height,depthOrArrayLayers:1},
      format:"rgba16float",usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING
    }));
    this.historyDepthTextures=Array.from({length:2},()=>this.device.createTexture({
      size:{width:this.canvas.width,height:this.canvas.height,depthOrArrayLayers:1},
      format:"r32float",usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING
    }));
    this.historyColorViews=this.historyColorTextures.map(texture=>texture.createView());
    this.historyDepthViews=this.historyDepthTextures.map(texture=>texture.createView());
    this.createFroxelTargets();
    this.historyReadIndex=0;
    this.historyValid=false;
    this.previousViewProjection=new Float32Array(16);
    this.inverseViewScratch=new Float32Array(16);
    this.postBindGroups=Array.from({length:2},(_,readIndex)=>this.device.createBindGroup({
      layout:this.postBindGroupLayout,
      entries:[
        {binding:0,resource:this.sceneColorView},
        {binding:1,resource:this.depthView},
        {binding:2,resource:this.postSampler},
        {binding:3,resource:{buffer:this.postUniformBuffer}},
        {binding:4,resource:this.sceneNormalView},
        {binding:5,resource:this.sceneReflectionView},
        {binding:6,resource:this.sceneOpticsView},
        {binding:7,resource:this.hiZView},
        {binding:8,resource:this.historyColorViews[readIndex]},
        {binding:9,resource:this.historyDepthViews[readIndex]},
        {binding:10,resource:this.froxelViews[1-readIndex]},
        {binding:11,resource:this.froxelSampler}
      ]
    }));
    for(const resource of this.batchResources.values()) this.rebuildBatchBindGroup(resource);
  }

  async createPostPipeline() {
    this.postBindGroupLayout=this.device.createBindGroupLayout({entries:[
      {binding:0,visibility:GPUShaderStage.FRAGMENT,texture:{sampleType:"float",viewDimension:"2d"}},
      {binding:1,visibility:GPUShaderStage.FRAGMENT,texture:{sampleType:"depth",viewDimension:"2d"}},
      {binding:2,visibility:GPUShaderStage.FRAGMENT,sampler:{type:"filtering"}},
      {binding:3,visibility:GPUShaderStage.FRAGMENT,buffer:{type:"uniform",minBindingSize:320}},
      {binding:4,visibility:GPUShaderStage.FRAGMENT,texture:{sampleType:"float",viewDimension:"2d"}},
      {binding:5,visibility:GPUShaderStage.FRAGMENT,texture:{sampleType:"float",viewDimension:"2d"}},
      {binding:6,visibility:GPUShaderStage.FRAGMENT,texture:{sampleType:"float",viewDimension:"2d"}},
      {binding:7,visibility:GPUShaderStage.FRAGMENT,texture:{sampleType:"float",viewDimension:"2d"}},
      {binding:8,visibility:GPUShaderStage.FRAGMENT,texture:{sampleType:"unfilterable-float",viewDimension:"2d"}},
      {binding:9,visibility:GPUShaderStage.FRAGMENT,texture:{sampleType:"unfilterable-float",viewDimension:"2d"}},
      {binding:10,visibility:GPUShaderStage.FRAGMENT,texture:{sampleType:"float",viewDimension:"3d"}},
      {binding:11,visibility:GPUShaderStage.FRAGMENT,sampler:{type:"filtering"}}
    ]});
    const module=this.device.createShaderModule({code:POST_WGSL});
    const info=await module.getCompilationInfo();
    const errors=info.messages.filter(message=>message.type==="error");
    if(errors.length) throw new Error("Post-process WGSL compilation failed: "+errors.map(error=>error.message).join("\n"));
    this.postPipeline=this.device.createRenderPipeline({
      layout:this.device.createPipelineLayout({bindGroupLayouts:[this.postBindGroupLayout]}),
      vertex:{module,entryPoint:"fullscreenVertex"},
      fragment:{module,entryPoint:"fullscreenFragment",targets:[
        {format:this.format},{format:"rgba16float"},{format:"r32float"}
      ]},
      primitive:{topology:"triangle-list"}
    });
  }

  createMipmapPipeline() {
    const module=this.device.createShaderModule({code:MIPMAP_WGSL});
    this.mipmapBindGroupLayout=this.device.createBindGroupLayout({entries:[
      {binding:0,visibility:GPUShaderStage.FRAGMENT,texture:{sampleType:"float",viewDimension:"2d"}},
      {binding:1,visibility:GPUShaderStage.FRAGMENT,sampler:{type:"filtering"}}
    ]});
    this.mipmapPipeline=this.device.createRenderPipeline({
      layout:this.device.createPipelineLayout({bindGroupLayouts:[this.mipmapBindGroupLayout]}),
      vertex:{module,entryPoint:"vertexMain"},
      fragment:{module,entryPoint:"fragmentMain",targets:[{format:"rgba8unorm"}]},
      primitive:{topology:"triangle-list"}
    });
    this.mipmapSampler=this.device.createSampler({magFilter:"linear",minFilter:"linear"});
  }

  setPostProcessSettings(settings) { this.postSettings=settings||this.postSettings; }

  resize(width,height) {
    if(!this.device) return;
    this.canvas.width=Math.max(1,width);
    this.canvas.height=Math.max(1,height);
    this.createPostTargets();
  }

  getGeometryResource(geometry) {
    this.usedGeometryResources.add(geometry);
    let resource=this.geometryResources.get(geometry);
    if(resource){
      const version=geometry.version||0;
      if(resource.version!==version){
        if(resource.buffer.size!==geometry.vertices.byteLength){
          throw new RangeError("Animated geometry cannot change its allocated vertex-buffer size.");
        }
        this.device.queue.writeBuffer(resource.buffer,0,geometry.vertices);
        resource.version=version;
        resource.count=geometry.count;
      }
      return resource;
    }
    const buffer=this.device.createBuffer({
      size:geometry.vertices.byteLength,
      usage:GPUBufferUsage.VERTEX|GPUBufferUsage.COPY_DST
    });
    this.device.queue.writeBuffer(buffer,0,geometry.vertices);
    resource={buffer,count:geometry.count,topology:geometry.topology,version:geometry.version||0};
    this.geometryResources.set(geometry,resource);
    return resource;
  }

  disposeMaterialMapArrays() {
    for(const resource of this.materialMapArrays.values()) this.retireTexture(resource.texture);
    this.materialMapArrays.clear();
    if(this.defaultMaterialMapArray) this.retireTexture(this.defaultMaterialMapArray.texture);
    this.defaultMaterialMapArray=null;
  }

  getMaterialMapArray(material) {
    const roles=["baseColorMap","normalMap","metallicRoughnessMap","emissiveMap","occlusionMap"];
    const ids=roles.map(role=>material?.[role]?.id||material?.[role]||"");
    const key=ids.join("|");
    if(!ids.some(Boolean) && this.defaultMaterialMapArray) return this.defaultMaterialMapArray;
    if(ids.some(Boolean) && this.materialMapArrays.has(key)) return this.materialMapArrays.get(key);
    const resources=ids.map(id=>id?this.materialTextures.get(id):null);
    const validResources=resources.filter(Boolean);
    const width=Math.max(1,...validResources.map(item=>item.width));
    const height=Math.max(1,...validResources.map(item=>item.height));
    if(width>this.device.limits.maxTextureDimension2D||height>this.device.limits.maxTextureDimension2D) {
      throw new RangeError("Material texture dimensions exceed the WebGPU 2D texture limit.");
    }
    const mipLevelCount=Math.floor(Math.log2(Math.max(width,height)))+1;
    const texture=this.device.createTexture({
      size:{width,height,depthOrArrayLayers:5},
      mipLevelCount,
      format:"rgba8unorm",
      usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.COPY_DST
    });
    const defaults=[
      {r:1,g:1,b:1,a:1},
      {r:0.5,g:0.5,b:1,a:1},
      {r:1,g:1,b:1,a:1},
      {r:1,g:1,b:1,a:1},
      {r:1,g:1,b:1,a:1}
    ];
    const encoder=this.device.createCommandEncoder();
    for(let layer=0;layer<5;layer++) {
      const targetView=texture.createView({
        dimension:"2d",baseArrayLayer:layer,arrayLayerCount:1,baseMipLevel:0,mipLevelCount:1
      });
      const source=resources[layer];
      let bindGroup=null;
      if(source) {
        const sourceView=source.texture.createView({dimension:"2d",baseMipLevel:0,mipLevelCount:1});
        bindGroup=this.device.createBindGroup({
          layout:this.mipmapBindGroupLayout,
          entries:[{binding:0,resource:sourceView},{binding:1,resource:this.materialMapSampler}]
        });
      }
      const pass=encoder.beginRenderPass({
        colorAttachments:[{view:targetView,loadOp:"clear",storeOp:"store",clearValue:defaults[layer]}]
      });
      if(source) {
        pass.setPipeline(this.mipmapPipeline);
        pass.setBindGroup(0,bindGroup);
        pass.draw(3);
      }
      pass.end();
      for(let mip=1;mip<mipLevelCount;mip++) {
        const previousView=texture.createView({
          dimension:"2d",baseArrayLayer:layer,arrayLayerCount:1,baseMipLevel:mip-1,mipLevelCount:1
        });
        const nextView=texture.createView({
          dimension:"2d",baseArrayLayer:layer,arrayLayerCount:1,baseMipLevel:mip,mipLevelCount:1
        });
        const mipBindGroup=this.device.createBindGroup({
          layout:this.mipmapBindGroupLayout,
          entries:[{binding:0,resource:previousView},{binding:1,resource:this.materialMapSampler}]
        });
        const mipPass=encoder.beginRenderPass({
          colorAttachments:[{view:nextView,loadOp:"clear",storeOp:"store",clearValue:defaults[layer]}]
        });
        mipPass.setPipeline(this.mipmapPipeline);
        mipPass.setBindGroup(0,mipBindGroup);
        mipPass.draw(3);
        mipPass.end();
      }
    }
    this.device.queue.submit([encoder.finish()]);
    const result={
      texture,
      view:texture.createView({dimension:"2d-array"}),
      sampler:this.materialMapSampler
    };
    if(ids.some(Boolean)) this.materialMapArrays.set(key,result);
    else this.defaultMaterialMapArray=result;
    return result;
  }

  rebuildBatchBindGroup(resource) {
    const materialMapArray=this.getMaterialMapArray(resource.material);
    resource.bindGroup=this.device.createBindGroup({
      layout:this.mainBindGroupLayout,
      entries:[
        {binding:0,resource:{buffer:resource.uniformBuffer,offset:0,size:784}},
        {binding:1,resource:this.shadowArrayView},
        {binding:2,resource:this.shadowSampler},
        {binding:3,resource:this.irradianceView},
        {binding:4,resource:this.environmentSampler},
        {binding:5,resource:this.prefilterView},
        {binding:6,resource:materialMapArray.view},
        {binding:7,resource:materialMapArray.sampler},
        {binding:8,resource:this.waterFieldView},
        {binding:9,resource:this.waterFoamView},
        {binding:10,resource:this.planarCaptureView||this.planarFallbackView},
        {binding:11,resource:this.environmentSampler},
        {binding:12,resource:this.reflectionProbeArrayView},
        {binding:13,resource:this.radianceCacheView},
        {binding:14,resource:this.radianceCacheSampler}
      ]
    });
    resource.captureBindGroup=this.device.createBindGroup({
      layout:this.mainBindGroupLayout,
      entries:[
        {binding:0,resource:{buffer:resource.captureUniformBuffer,offset:0,size:784}},
        {binding:1,resource:this.shadowArrayView},
        {binding:2,resource:this.shadowSampler},
        {binding:3,resource:this.irradianceView},
        {binding:4,resource:this.environmentSampler},
        {binding:5,resource:this.prefilterView},
        {binding:6,resource:materialMapArray.view},
        {binding:7,resource:materialMapArray.sampler},
        {binding:8,resource:this.waterFieldView},
        {binding:9,resource:this.waterFoamView},
        {binding:10,resource:this.planarFallbackView},
        {binding:11,resource:this.environmentSampler},
        {binding:12,resource:this.reflectionProbeArrayView},
        {binding:13,resource:this.radianceCacheView},
        {binding:14,resource:this.radianceCacheSampler}
      ]
    });
  }

  getBatchResource(batch) {
    this.usedBatchResources.add(batch.key);
    let resource=this.batchResources.get(batch.key);
    const geometry=batch.geometry;
    if(resource&&resource.geometry!==geometry){
      this.retireResource(resource.uniformBuffer);
      this.retireResource(resource.captureUniformBuffer);
      this.retireResource(resource.instanceBuffer);
      this.batchResources.delete(batch.key);
      resource=null;
    }
    if(!resource){
      const uniformBuffer=this.device.createBuffer({size:784,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});
      const captureUniformBuffer=this.device.createBuffer({size:784,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});
      const instanceCapacity=Math.max(1,batch.instanceCount);
      const instanceBuffer=this.device.createBuffer({
        size:instanceCapacity*128,
        usage:GPUBufferUsage.VERTEX|GPUBufferUsage.COPY_DST
      });
      const textureId=batch.material.baseColorMap?.id||batch.material.baseColorMap||null;
      resource={
        key:batch.key,geometry,uniformBuffer,captureUniformBuffer,instanceBuffer,capacity:instanceCapacity,materialId:textureId,material:batch.material,
        uniformScratch:new Float32Array(196),captureUniformScratch:new Float32Array(196)
      };
      this.rebuildBatchBindGroup(resource);
      this.batchResources.set(batch.key,resource);
    }
    if(batch.instanceCount>resource.capacity){
      this.retireResource(resource.instanceBuffer);
      resource.capacity=2**Math.ceil(Math.log2(batch.instanceCount));
      resource.instanceBuffer=this.device.createBuffer({
        size:resource.capacity*128,
        usage:GPUBufferUsage.VERTEX|GPUBufferUsage.COPY_DST
      });
    }
    return resource;
  }

  writeBatchUniform(resource,scene,viewProjection,viewMatrix,cameraPosition,cascades,material,captureSettings=null) {
    const capture=captureSettings!==null;
    if(capture){viewProjection=captureSettings.camera.viewProjection;viewMatrix=captureSettings.camera.view;cameraPosition=captureSettings.camera.position;}
    const buffer=capture?resource.captureUniformBuffer:resource.uniformBuffer;
    const data=capture?resource.captureUniformScratch:resource.uniformScratch;
    data.set(viewProjection,0);
    data.set(viewMatrix,16);
    const color=material.color||[1,1,1];
    data.set([color[0],color[1],color[2],material.opacity??1],32);
    const textureId=material.baseColorMap?.id||material.baseColorMap||null;
    const materialOptics=resolveMaterialOptics(material);
    data.set([material.metalness||0,material.roughness??0.72,material.unlit?1:0,materialOptics.modelCode],36);
    data.set([scene.lightDirection[0],scene.lightDirection[1],scene.lightDirection[2],0],40);
    data.set([cameraPosition[0],cameraPosition[1],cameraPosition[2],1],44);
    data.set(cascades.matrices[0],48);
    data.set(cascades.matrices[1],64);
    data.set(cascades.matrices[2],80);
    data.set([cascades.splits[1],cascades.splits[2],cascades.splits[3],0],96);
    data.set([scene.cameraForward[0],scene.cameraForward[1],scene.cameraForward[2],0],100);
    data.set([scene.environmentTop[0],scene.environmentTop[1],scene.environmentTop[2],0],104);
    data.set([scene.environmentBottom[0],scene.environmentBottom[1],scene.environmentBottom[2],0],108);
    data.set([scene.fogColor[0],scene.fogColor[1],scene.fogColor[2],0],112);
    data.set([scene.fogDensity,scene.environmentIntensity,this.environmentReady,this.prefilterMaxMip],116);
    const emissive=material.emissiveColor||[0,0,0];
    data.set([emissive[0],emissive[1],emissive[2],material.emissiveIntensity||0],120);
    data.set([material.wetness||0,material.puddleStrength||0,material.rippleStrength||0,Math.max(0,Math.min(1,material.reflectionProbeWeight??1))],124);
    const weather=scene.weather||{};
    data.set([weather.timeSeconds||0,weather.rainIntensity||0,weather.surfaceWetness||0,materialOptics.anisotropy],128);
    const clusters=this.clusteredLighting;
    data.set([clusters.grid.tilesX,clusters.grid.tilesY,clusters.depthSlices,clusters.grid.tileSize],132);
    data.set([clusters.near,clusters.far,clusters.depthSlices/Math.log(clusters.far/clusters.near),clusters.grid.height],136);
    const absorption=material.waterAbsorptionColor||[0.12,0.045,0.018];
    data.set([Math.max(0,Number(absorption[0])||0),Math.max(0,Number(absorption[1])||0),Math.max(0,Number(absorption[2])||0),materialOptics.transmission],140);
    const probe=scene.reflectionProbe;
    if(probe){
      data.set([probe.position[0],probe.position[1],probe.position[2],probe.intensity],144);
      data.set([probe.boundsMin[0],probe.boundsMin[1],probe.boundsMin[2],1],148);
      data.set([probe.boundsMax[0],probe.boundsMax[1],probe.boundsMax[2],probe.fadeDistance],152);
    }else{
      data.fill(0,144,156);
    }
    const planarCamera=scene.planarReflectionCamera;
    if(planarCamera){data.set(planarCamera.viewProjection,156);data.set(planarCamera.plane,172);}else{data.fill(0,156,176);}
    const planarWeight=!capture&&scene.planarReflection?.enabled?scene.planarReflection.weight*Math.max(0,Math.min(1,material.planarReflectionWeight??0)):0;
    data.set([capture?1:0,planarWeight,0,0],176);
    const cacheOrigin=scene.radianceCacheOrigin||[0,0,0];
    const cacheEnabled=scene.radianceCacheVolume instanceof Float32Array;
    data.set([scene.radianceCacheCellSize||1,32,32,32],180);
    data.set([cacheOrigin[0]||0,cacheOrigin[1]||0,cacheOrigin[2]||0,cacheEnabled?1:0],184);
    data.set([material.waterDroplet?1:0,material.normalScale??1,material.occlusionStrength??1,materialOptics.ior],188);
    data.set([
      Math.max(0,Math.min(1,Number(material.clearcoat)||0)),
      Math.max(0.045,Math.min(1,Number(material.clearcoatRoughness??0.1))),
      Math.max(0,Math.min(2000,Number(material.thinFilmThickness)||0)),
      0
    ],192);
    this.device.queue.writeBuffer(buffer,0,data);
  }

  createClusterBindGroup() {
    return this.device.createBindGroup({
      layout:this.lightBindGroupLayout,
      entries:[
        {binding:0,resource:{buffer:this.clusterLightBuffer}},
        {binding:1,resource:{buffer:this.clusterOffsetBuffer}},
        {binding:2,resource:{buffer:this.clusterIndexBuffer}}
      ]
    });
  }

  ensureClusterBuffer(kind,requiredBytes) {
    const key=kind==="light"?"clusterLightBuffer":kind==="offset"?"clusterOffsetBuffer":"clusterIndexBuffer";
    const minimum=kind==="offset"?4:16;
    const required=Math.max(minimum,Math.ceil(requiredBytes/4)*4);
    if(required>this.device.limits.maxStorageBufferBindingSize||required>this.device.limits.maxBufferSize) {
      throw new RangeError("Clustered lighting "+kind+" buffer exceeds WebGPU storage-buffer limits; no lights are silently discarded.");
    }
    if(this.clusterBufferCapacities[kind]>=required) return false;
    const doubled=2**Math.ceil(Math.log2(required));
    const maximum=Math.min(this.device.limits.maxStorageBufferBindingSize,this.device.limits.maxBufferSize);
    const size=doubled<=maximum?doubled:required;
    this.retireResource(this[key]);
    this[key]=this.device.createBuffer({size,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST});
    this.clusterBufferCapacities[kind]=size;
    return true;
  }

  updateClusteredLighting(scene,viewMatrix,projectionMatrix) {
    const clustered=buildClusteredLightLists({
      lights:Array.isArray(scene.lights)?scene.lights:[],
      viewMatrix,projectionMatrix,
      width:this.canvas.width,height:this.canvas.height,
      near:0.08,far:180,tileSize:64,depthSlices:24
    });
    const emptyLightData=new Float32Array(4);
    const emptyIndices=new Uint32Array(1);
    const lightData=clustered.lightData.length?clustered.lightData:emptyLightData;
    const indices=clustered.lightIndices.length?clustered.lightIndices:emptyIndices;
    let changed=false;
    changed=this.ensureClusterBuffer("light",lightData.byteLength)||changed;
    changed=this.ensureClusterBuffer("offset",clustered.clusterOffsets.byteLength)||changed;
    changed=this.ensureClusterBuffer("index",indices.byteLength)||changed;
    if(changed) this.clusterBindGroup=this.createClusterBindGroup();
    this.device.queue.writeBuffer(this.clusterLightBuffer,0,lightData);
    this.device.queue.writeBuffer(this.clusterOffsetBuffer,0,clustered.clusterOffsets);
    this.device.queue.writeBuffer(this.clusterIndexBuffer,0,indices);
    return clustered;
  }

  uploadInstances(resource,batch) {
    const used=batch.instanceData.subarray(0,batch.instanceCount*32);
    this.device.queue.writeBuffer(resource.instanceBuffer,0,used);
  }

  setMaterialTexture(id,resource) {
    if(!id) return;
    if(resource) this.materialTextures.set(id,resource);
    else this.materialTextures.delete(id);
    this.disposeMaterialMapArrays();
    for(const batch of this.batchResources.values()) this.rebuildBatchBindGroup(batch);
  }

  async uploadTexture(asset) {
    if(!asset.bitmap) throw new Error("Decoded image bitmap is unavailable.");
    const width=asset.bitmap.width,height=asset.bitmap.height;
    const mipLevelCount=Math.floor(Math.log2(Math.max(width,height)))+1;
    const texture=this.device.createTexture({
      size:{width,height},mipLevelCount,format:"rgba8unorm",
      usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST|GPUTextureUsage.RENDER_ATTACHMENT
    });
    this.device.queue.copyExternalImageToTexture(
      {source:asset.bitmap,flipY:true},
      {texture},
      {width,height}
    );
    if(mipLevelCount>1){
      const encoder=this.device.createCommandEncoder();
      for(let mip=1;mip<mipLevelCount;mip++){
        const sourceView=texture.createView({baseMipLevel:mip-1,mipLevelCount:1});
        const targetView=texture.createView({baseMipLevel:mip,mipLevelCount:1});
        const bindGroup=this.device.createBindGroup({
          layout:this.mipmapBindGroupLayout,
          entries:[{binding:0,resource:sourceView},{binding:1,resource:this.mipmapSampler}]
        });
        const pass=encoder.beginRenderPass({
          colorAttachments:[{view:targetView,loadOp:"clear",storeOp:"store",clearValue:{r:0,g:0,b:0,a:1}}]
        });
        pass.setPipeline(this.mipmapPipeline);
        pass.setBindGroup(0,bindGroup);
        pass.draw(3);
        pass.end();
      }
      this.device.queue.submit([encoder.finish()]);
    }
    const view=texture.createView();
    const sampler=this.device.createSampler({
      magFilter:"linear",minFilter:"linear",mipmapFilter:"linear",
      addressModeU:"repeat",addressModeV:"repeat"
    });
    return {texture,view,sampler,width,height,dispose:()=>this.retireTexture(texture)};
  }

  render(scene,viewProjection,cameraPosition,timeSeconds,cascades,visibleObjects=scene.objects,batches=null,postSettings=null,projection=null,inverseProjection=null,viewMatrix=null) {
    if(!this.device||!this.context||!this.depthTexture) return;
    this.drawCalls=0;
    this.usedGeometryResources.clear();
    this.usedBatchResources.clear();
    if(postSettings) this.postSettings=postSettings;
    const colorBatches=batches?.colorBatches||[];
    const shadowBatches=batches?.shadowBatches||[];
    if(!projection||!inverseProjection||!viewMatrix) throw new Error("SSR and view-space lighting require current camera matrices.");
    this.updateAreaLights(scene);
    this.updateReflectionProbes(scene);
    this.clusteredLighting=this.updateClusteredLighting(scene,viewMatrix,projection);
    this.uploadWaterHeightField(scene);
    this.uploadRadianceCache(scene);
    const encoder=this.device.createCommandEncoder();

    for(const batch of colorBatches){
      const resource=this.getBatchResource(batch);
      const geometry=this.getGeometryResource(batch.geometry);
      this.uploadInstances(resource,batch);
      this.writeBatchUniform(resource,scene,viewProjection,viewMatrix,cameraPosition,cascades,batch.material);
    }
    for(const batch of shadowBatches){
      const resource=this.getBatchResource(batch);
      this.getGeometryResource(batch.geometry);
      this.uploadInstances(resource,batch);
    }

    for(let cascade=0;cascade<3;cascade++){
      this.device.queue.writeBuffer(this.shadowUniformBuffers[cascade],0,cascades.matrices[cascade]);
      const pass=encoder.beginRenderPass({
        colorAttachments:[],
        depthStencilAttachment:{
          view:this.shadowLayerViews[cascade],depthClearValue:1,
          depthLoadOp:"clear",depthStoreOp:"store"
        }
      });
      pass.setPipeline(this.shadowPipeline);
      pass.setBindGroup(1,this.shadowBindGroups[cascade]);
      for(const batch of shadowBatches){
        const resource=this.getBatchResource(batch);
        const geometry=this.getGeometryResource(batch.geometry);
        pass.setVertexBuffer(0,geometry.buffer);
        pass.setVertexBuffer(1,resource.instanceBuffer);
        pass.draw(geometry.count,batch.instanceCount);
        this.drawCalls++;
      }
      pass.end();
    }

    let sceneEncoder=encoder;
    if(scene.planarReflection?.enabled&&scene.planarReflectionCamera&&this.planarCaptureView){
      this.device.queue.submit([encoder.finish()]);
      const captureCamera=scene.planarReflectionCamera;
      this.clusteredLighting=this.updateClusteredLighting(scene,captureCamera.view,captureCamera.projection||projection);
      const captureSettings={camera:captureCamera};
      for(const batch of colorBatches){
        if(batch.transparent||batch.material?.surfaceModel==="water") continue;
        const resource=this.getBatchResource(batch);
        this.writeBatchUniform(resource,scene,viewProjection,viewMatrix,cameraPosition,cascades,batch.material,captureSettings);
      }
      const captureEncoder=this.device.createCommandEncoder();
      const capturePass=captureEncoder.beginRenderPass({
        colorAttachments:[
          {view:this.planarCaptureView,clearValue:{r:0,g:0,b:0,a:1},loadOp:"clear",storeOp:"store"},
          {view:this.sceneNormalView,clearValue:{r:0,g:0,b:0,a:0},loadOp:"clear",storeOp:"store"},
          {view:this.sceneReflectionView,clearValue:{r:0,g:0,b:0,a:0},loadOp:"clear",storeOp:"store"},
          {view:this.sceneOpticsView,clearValue:{r:0,g:0,b:0,a:0},loadOp:"clear",storeOp:"store"}
        ],
        depthStencilAttachment:{view:this.depthView,depthClearValue:1,depthLoadOp:"clear",depthStoreOp:"store"}
      });
      for(const batch of colorBatches){
        if(batch.transparent) continue;
        const resource=this.getBatchResource(batch);
        const geometry=this.getGeometryResource(batch.geometry);
        capturePass.setPipeline(this.capturePipelines[geometry.topology]||this.capturePipelines["triangle-list"]);
        capturePass.setBindGroup(0,resource.captureBindGroup);
        capturePass.setBindGroup(1,this.emptyBindGroup);
        capturePass.setBindGroup(2,this.clusterBindGroup);
        capturePass.setBindGroup(3,this.areaLightBindGroup);
        capturePass.setVertexBuffer(0,geometry.buffer);
        capturePass.setVertexBuffer(1,resource.instanceBuffer);
        capturePass.draw(geometry.count,batch.instanceCount);
        this.drawCalls++;
      }
      capturePass.end();
      this.device.queue.submit([captureEncoder.finish()]);
      this.clusteredLighting=this.updateClusteredLighting(scene,viewMatrix,projection);
      sceneEncoder=this.device.createCommandEncoder();
    }

    const scenePass=sceneEncoder.beginRenderPass({
      colorAttachments:[
        {view:this.sceneColorView,clearValue:{r:0,g:0,b:0,a:1},loadOp:"clear",storeOp:"store"},
        {view:this.sceneNormalView,clearValue:{r:0,g:0,b:0,a:0},loadOp:"clear",storeOp:"store"},
        {view:this.sceneReflectionView,clearValue:{r:0,g:0,b:0,a:0},loadOp:"clear",storeOp:"store"},
        {view:this.sceneOpticsView,clearValue:{r:0,g:0,b:0,a:0},loadOp:"clear",storeOp:"store"}
      ],
      depthStencilAttachment:{
        view:this.depthView,depthClearValue:1,depthLoadOp:"clear",depthStoreOp:"store"
      }
    });
    for(const batch of colorBatches){
      const resource=this.getBatchResource(batch);
      const geometry=this.getGeometryResource(batch.geometry);
      scenePass.setPipeline(batch.transparent
        ? (this.pipelines["transparent-"+geometry.topology]||this.pipelines["transparent-triangle-list"])
        : (this.pipelines[geometry.topology]||this.pipelines["triangle-list"]));
      scenePass.setBindGroup(0,resource.bindGroup);
      scenePass.setBindGroup(1,this.emptyBindGroup);
      scenePass.setBindGroup(2,this.clusterBindGroup);
      scenePass.setBindGroup(3,this.areaLightBindGroup);
      scenePass.setVertexBuffer(0,geometry.buffer);
      scenePass.setVertexBuffer(1,resource.instanceBuffer);
      scenePass.draw(geometry.count,batch.instanceCount);
      this.drawCalls++;
    }
    scenePass.end();
    this.encodeFroxels(sceneEncoder,scene,projection,inverseProjection,viewProjection,viewMatrix,cameraPosition,cascades);
    this.encodeHiZPyramid(sceneEncoder);

    const postValues=this.postUniformScratch;
    postValues.set(inverseProjection,0);
    postValues.set(projection,16);
    postValues[32]=this.postSettings.ssaoIntensity;
    postValues[33]=this.postSettings.bloomIntensity;
    postValues[34]=this.postSettings.dofIntensity;
    postValues[35]=this.postSettings.bloomThreshold;
    postValues[36]=0.08;
    postValues[37]=180;
    postValues[38]=this.postSettings.bloomRadius;
    postValues[39]=this.postSettings.focusDistance;
    postValues[40]=this.postSettings.focusRange;
    postValues[41]=this.postSettings.exposure??1.0;
    if(!mat4Invert(this.inverseViewScratch,viewMatrix)) throw new Error("Temporal SSR requires an invertible current view matrix.");
    const previousViewProjection=this.historyValid?this.previousViewProjection:viewProjection;
    postValues[42]=this.historyValid?1:0;
    postValues[43]=0;
    postValues[44]=this.canvas.width/this.hiZWidth;
    postValues[45]=this.canvas.height/this.hiZHeight;
    postValues[46]=postValues[47]=0;
    postValues.set(this.inverseViewScratch,48);
    postValues.set(previousViewProjection,64);
    const grading=this.postSettings.colorGrading||{};
    const lift=grading.lift||[0,0,0],gamma=grading.gamma||[1,1,1],gain=grading.gain||[1,1,1];
    postValues.set([lift[0],lift[1],lift[2],grading.saturation??1],80);
    postValues.set([gamma[0],gamma[1],gamma[2],grading.contrast??1],84);
    postValues.set([gain[0],gain[1],gain[2],grading.temperature??0],88);
    this.device.queue.writeBuffer(this.postUniformBuffer,0,postValues);
    const writeIndex=1-this.historyReadIndex;
    const finalPass=sceneEncoder.beginRenderPass({
      colorAttachments:[
        {view:this.context.getCurrentTexture().createView(),clearValue:{r:0,g:0,b:0,a:1},loadOp:"clear",storeOp:"store"},
        {view:this.historyColorViews[writeIndex],clearValue:{r:0,g:0,b:0,a:0},loadOp:"clear",storeOp:"store"},
        {view:this.historyDepthViews[writeIndex],clearValue:{r:1,g:0,b:0,a:0},loadOp:"clear",storeOp:"store"}
      ]
    });
    finalPass.setPipeline(this.postPipeline);
    finalPass.setBindGroup(0,this.postBindGroups[this.historyReadIndex]);
    finalPass.draw(3);
    finalPass.end();
    this.device.queue.submit([sceneEncoder.finish()]);
    this.historyReadIndex=writeIndex;
    this.historyValid=true;
    this.previousViewProjection.set(viewProjection);
    for(const [key,resource] of this.batchResources) {
      if(!this.usedBatchResources.has(key)) {
        this.retireResource(resource.uniformBuffer);
        this.retireResource(resource.captureUniformBuffer);
        this.retireResource(resource.instanceBuffer);
        this.batchResources.delete(key);
      }
    }
    for(const [geometry,resource] of this.geometryResources) {
      if(!this.usedGeometryResources.has(geometry)) {
        this.retireResource(resource.buffer);
        this.geometryResources.delete(geometry);
      }
    }
  }

  dispose() {
    const device=this.device;
    if(!device) return;
    const resources=[];
    for(const resource of this.batchResources.values()){
      resources.push(resource.uniformBuffer,resource.captureUniformBuffer,resource.instanceBuffer);
    }
    for(const resource of this.geometryResources.values()) resources.push(resource.buffer);
    resources.push(...(this.shadowUniformBuffers||[]));
    resources.push(
      this.depthTexture,this.sceneColorTexture,this.sceneNormalTexture,this.sceneReflectionTexture,this.sceneOpticsTexture,this.hiZTexture,...(this.historyColorTextures||[]),...(this.historyDepthTextures||[]),...(this.froxelTextures||[]),this.froxelUniformBuffer,this.shadowTexture,
      this.irradianceTexture,this.prefilterTexture,this.whiteTexture,
      this.clusterLightBuffer,this.clusterOffsetBuffer,this.clusterIndexBuffer,
      this.waterFieldTexture,this.waterFoamTexture,this.radianceCacheTexture,this.planarCaptureTexture,this.planarFallbackTexture,this.postUniformBuffer,
      this.areaLightBuffer,this.reflectionProbeBuffer,this.ltcMatrix?.texture,this.ltcAmplitude?.texture,this.reflectionProbeArrayTexture,this.reflectionProbeFallbackTexture
    );
    this.batchResources.clear();
    this.geometryResources.clear();
    this.disposeMaterialMapArrays();
    this.materialTextures?.clear();
    this.device=null;
    this.context=null;
    // Stop issuing work first, then release all live resources after the
    // submitted queue has drained. Device loss still runs the cleanup path.
    device.queue.onSubmittedWorkDone().catch(()=>{}).then(()=>{
      for(const resource of resources) resource?.destroy?.();
      device.destroy();
    });
  }
}
