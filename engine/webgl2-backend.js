import { mat4LookAt, mat4Invert } from "./math.js";
import { buildClusteredLightLists } from "./clustered-lighting.js";
import { getLTCTables,LTC_TABLE_SIZE } from "./ltc-tables.js";
import { floatToHalf } from "./half-float.js";
import { resolveMaterialOptics } from "./material-models.js";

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
"out vec3 vViewNormal;",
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
"  vViewNormal = normalize(mat3(uViewMatrix) * vWorldNormal);",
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
"precision highp int;",
"in vec3 vWorldPosition;",
"in vec3 vWorldNormal;",
"in vec3 vViewNormal;",
"in vec2 vUv;",
"in vec4 vLightPosition0;",
"in vec4 vLightPosition1;",
"in vec4 vLightPosition2;",
"in float vViewDepth;",
"uniform vec4 uBaseColor;",
"uniform vec4 uMaterial;",
"uniform vec4 uEmissive;",
"uniform vec4 uSurface;",
"uniform vec4 uWeather;",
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
"uniform sampler2DArray uMaterialMaps;",
"uniform vec2 uMapParams;",
"uniform sampler2D uClusterLightData;",
"uniform highp usampler2D uClusterRangeTexture;",
"uniform highp usampler2D uClusterIndexTexture;",
"uniform ivec4 uClusterGrid;",
"uniform vec3 uClusterDepth;",
"uniform int uClusterIndexTextureWidth;",
"uniform sampler2D uWaterHeightField;",
"uniform sampler2D uWaterFoamField;",
"uniform vec4 uWaterOptics;",
"uniform float uWaterDroplet;",
"uniform float uMaterialIor;",
"uniform vec4 uMaterialExtras;",
"uniform sampler3D uRadianceCache;",
"uniform vec4 uRadianceCacheParams;",
"uniform vec4 uRadianceCacheOrigin;",
"uniform vec4 uReflectionProbePosition;",
"uniform vec4 uReflectionProbeBoundsMin;",
"uniform vec4 uReflectionProbeBoundsMax;",
"uniform sampler2D uPlanarReflectionTexture;",
"uniform mat4 uPlanarViewProjection;",
"uniform vec4 uCapturePlane;",
"uniform float uPlanarCaptureMode;",
"uniform float uPlanarReflectionWeight;",
"uniform sampler2D uLtcMatrix;",
"uniform sampler2D uLtcAmplitude;",
"uniform sampler2D uAreaLightData;",
"uniform int uAreaLightCount;",
"uniform sampler2DArray uReflectionProbeArray;",
"uniform sampler2D uReflectionProbeData;",
"uniform int uReflectionProbeCount;",
"uniform float uReflectionProbeMaxMip;",
"layout(location=0) out vec4 outColor;",
"layout(location=1) out vec4 outNormalData;",
"layout(location=2) out vec4 outReflection;",
"layout(location=3) out vec4 outOptics;",
"const int WATER_FIELD_SIZE = 256;",
"const float WATER_WORLD_SIZE = 64.0;",
"const float PI = 3.14159265359;",
"float dielectricF0() { float ratio=(clamp(uMaterialIor,1.0001,2.5)-1.0)/(clamp(uMaterialIor,1.0001,2.5)+1.0); return ratio*ratio; }",
"float thinFilmChannel(float cosIncident,float thicknessNm,float filmIor,float substrateIor,float wavelengthNm) { float c=clamp(cosIncident,0.0,1.0); float sinFilmSquared=(1.0-c*c)/(filmIor*filmIor); if(sinFilmSquared>=1.0) return 1.0; float cosFilm=sqrt(max(0.0,1.0-sinFilmSquared)); float sinSubstrateSquared=(1.0-c*c)/(substrateIor*substrateIor); if(sinSubstrateSquared>=1.0) return 1.0; float cosSubstrate=sqrt(max(0.0,1.0-sinSubstrateSquared)); float rs01=(c-filmIor*cosFilm)/(c+filmIor*cosFilm); float rp01=(filmIor*c-cosFilm)/(filmIor*c+cosFilm); float rs12=(filmIor*cosFilm-substrateIor*cosSubstrate)/(filmIor*cosFilm+substrateIor*cosSubstrate); float rp12=(substrateIor*cosFilm-filmIor*cosSubstrate)/(substrateIor*cosFilm+filmIor*cosSubstrate); float phase=4.0*PI*filmIor*thicknessNm*cosFilm/wavelengthNm,phaseCos=cos(phase); float ps=rs01*rs12,pp=rp01*rp12; float s=(rs01*rs01+rs12*rs12+2.0*ps*phaseCos)/max(1.0+2.0*ps*phaseCos+ps*ps,0.000001); float p=(rp01*rp01+rp12*rp12+2.0*pp*phaseCos)/max(1.0+2.0*pp*phaseCos+pp*pp,0.000001); return clamp(0.5*(s+p),0.0,1.0); }",
"vec3 thinFilmReflectance(float cosIncident,float filmIor,float substrateIor,float thicknessNm) { return vec3(thinFilmChannel(cosIncident,thicknessNm,filmIor,substrateIor,650.0),thinFilmChannel(cosIncident,thicknessNm,filmIor,substrateIor,510.0),thinFilmChannel(cosIncident,thicknessNm,filmIor,substrateIor,475.0)); }",
"vec3 fresnelSchlick(float cosine, vec3 f0) { return f0 + (1.0 - f0) * pow(clamp(1.0 - cosine, 0.0, 1.0), 5.0); }",
"vec3 fresnelSchlickRoughness(float cosine, vec3 f0, float roughness) { vec3 grazing=max(vec3(1.0-roughness),f0); return f0+(grazing-f0)*pow(clamp(1.0-cosine,0.0,1.0),5.0); }",
"float distributionGGX(vec3 n, vec3 h, float roughness) { float a=roughness*roughness; float a2=a*a; float ndh=max(dot(n,h),0.0); float d=ndh*ndh*(a2-1.0)+1.0; return a2/max(PI*d*d,0.0001); }",
"float geometrySmith(vec3 n, vec3 v, vec3 l, float roughness) { float ndv=max(dot(n,v),0.0),ndl=max(dot(n,l),0.0); float alpha=roughness*roughness,alphaSquared=alpha*alpha; float viewTerm=sqrt(ndl*ndl*(1.0-alphaSquared)+alphaSquared); float lightTerm=sqrt(ndv*ndv*(1.0-alphaSquared)+alphaSquared); return 0.5/max(ndl*lightTerm+ndv*viewTerm,0.0001); }",
"float distributionAnisotropicGGX(vec3 n,vec3 h,vec3 t,vec3 b,float roughness,float anisotropy) { float alpha=roughness*roughness,aspect=sqrt(1.0-0.9*anisotropy),ax=max(0.001,alpha/aspect),ay=max(0.001,alpha*aspect); float ht=dot(h,t),hb=dot(h,b),hn=max(dot(h,n),0.0); float q=ht*ht/(ax*ax)+hb*hb/(ay*ay)+hn*hn; return 1.0/max(PI*ax*ay*q*q,0.000001); }",
"float lambdaAnisotropic(vec3 w,vec3 n,vec3 t,vec3 b,float ax,float ay) { float wn=max(dot(w,n),0.0001),wt=dot(w,t),wb=dot(w,b); float slope=(ax*ax*wt*wt+ay*ay*wb*wb)/(wn*wn); return 0.5*(sqrt(1.0+max(0.0,slope))-1.0); }",
"float geometrySmithAnisotropic(vec3 n,vec3 v,vec3 l,vec3 t,vec3 b,float roughness,float anisotropy) { float alpha=roughness*roughness,aspect=sqrt(1.0-0.9*anisotropy),ax=max(0.001,alpha/aspect),ay=max(0.001,alpha*aspect); return 1.0/(1.0+lambdaAnisotropic(v,n,t,b,ax,ay)+lambdaAnisotropic(l,n,t,b,ax,ay)); }",
"float integrateLtcEdge(vec3 a,vec3 b) {",
"  float cosine=clamp(dot(a,b),-1.0,1.0);",
"  float sineSquared=max(1.0-cosine*cosine,0.0);",
"  float thetaOverSine=sineSquared>1e-8?acos(cosine)/sqrt(sineSquared):1.0;",
"  return cross(a,b).z*thetaOverSine;",
"}",
"float evaluateLtcPolygon(vec3 normal,vec3 viewDirection,vec3 worldPosition,vec3 points[4],mat3 inverseLtc,bool twoSided) {",
"  vec3 tangentProjection=viewDirection-normal*dot(normal,viewDirection);",
"  if(dot(tangentProjection,tangentProjection)<1e-8) {",
"    vec3 fallback=abs(normal.z)>0.9?vec3(0,1,0):vec3(0,0,1);",
"    tangentProjection=cross(fallback,normal);",
"  }",
"  vec3 t1=normalize(tangentProjection);",
"  vec3 t2=normalize(cross(normal,t1));",
"  mat3 transform=inverseLtc*transpose(mat3(t1,t2,normal));",
"  vec3 transformed[4];",
"  for(int i=0;i<4;i++) transformed[i]=transform*(points[i]-worldPosition);",
"  vec3 clipped[8];",
"  int count=0;",
"  vec3 previous=transformed[3];",
"  bool previousInside=previous.z>=0.0;",
"  for(int i=0;i<4;i++) {",
"    vec3 current=transformed[i];",
"    bool currentInside=current.z>=0.0;",
"    if(currentInside!=previousInside) {",
"      float denominator=previous.z-current.z;",
"      if(abs(denominator)>1e-10&&count<8) {",
"        float t=clamp(previous.z/denominator,0.0,1.0);",
"        clipped[count++]=mix(previous,current,t);",
"      }",
"    }",
"    if(currentInside&&count<8) clipped[count++]=current;",
"    previous=current;",
"    previousInside=currentInside;",
"  }",
"  if(count<3) return 0.0;",
"  vec3 unitVertices[8];",
"  for(int i=0;i<8;i++) {",
"    if(i>=count) break;",
"    float magnitude=length(clipped[i]);",
"    if(magnitude<1e-7) return 0.0;",
"    unitVertices[i]=clipped[i]/magnitude;",
"  }",
"  float integral=0.0;",
"  for(int i=0;i<8;i++) {",
"    if(i>=count) break;",
"    integral+=integrateLtcEdge(unitVertices[i],unitVertices[(i+1)%count]);",
"  }",
"  return twoSided?abs(integral):max(integral,0.0);",
"}",
"vec3 evaluateLtcAreaLights(vec3 normal,vec3 viewDirection,vec3 worldPosition,vec3 baseColor,float metallic,float roughness) {",
"  if(uAreaLightCount<=0) return vec3(0.0);",
"  float ndv=clamp(dot(normal,viewDirection),0.0,1.0);",
"  vec2 lutUv=vec2(roughness,sqrt(max(1.0-ndv,0.0)))*(63.0/64.0)+vec2(0.5/64.0);",
"  vec4 matrixFit=texture(uLtcMatrix,lutUv);",
"  vec4 amplitudeFit=texture(uLtcAmplitude,lutUv);",
"  mat3 inverseLtc=mat3(vec3(matrixFit.x,0.0,matrixFit.y),vec3(0.0,1.0,0.0),vec3(matrixFit.z,0.0,matrixFit.w));",
"  mat3 identity=mat3(1.0);",
"  vec3 f0=mix(vec3(dielectricF0()),baseColor,metallic);",
"  vec3 diffuseWeight=(vec3(1.0)-f0)*(1.0-metallic);",
"  vec3 specularMagnitude=f0*amplitudeFit.x+(vec3(1.0)-f0)*amplitudeFit.y;",
"  vec3 result=vec3(0.0);",
"  for(int lightIndex=0;lightIndex<uAreaLightCount;lightIndex++) {",
"    int row=lightIndex*5;",
"    vec4 centerIntensity=texelFetch(uAreaLightData,ivec2(0,row),0);",
"    vec3 halfAxisX=texelFetch(uAreaLightData,ivec2(0,row+1),0).xyz;",
"    vec3 halfAxisY=texelFetch(uAreaLightData,ivec2(0,row+2),0).xyz;",
"    vec3 radiance=texelFetch(uAreaLightData,ivec2(0,row+3),0).rgb*centerIntensity.w;",
"    bool twoSided=texelFetch(uAreaLightData,ivec2(0,row+4),0).x>0.5;",
"    if(centerIntensity.w<=0.0||all(equal(radiance,vec3(0.0)))) continue;",
"    vec3 corners[4];",
"    corners[0]=centerIntensity.xyz-halfAxisX-halfAxisY;",
"    corners[1]=centerIntensity.xyz+halfAxisX-halfAxisY;",
"    corners[2]=centerIntensity.xyz+halfAxisX+halfAxisY;",
"    corners[3]=centerIntensity.xyz-halfAxisX+halfAxisY;",
"    float specularIntegral=evaluateLtcPolygon(normal,viewDirection,worldPosition,corners,inverseLtc,twoSided);",
"    float diffuseIntegral=evaluateLtcPolygon(normal,viewDirection,worldPosition,corners,identity,twoSided);",
"    result+=radiance*(specularIntegral*specularMagnitude+diffuseIntegral*baseColor*diffuseWeight/PI);",
"  }",
"  return result;",
"}",
"vec4 boxProjectReflectionDirection(vec3 worldPosition,vec3 reflectionDirection) {",
"  if(uReflectionProbePosition.w<=0.0) return vec4(reflectionDirection,0.0);",
"  vec3 boxMin=uReflectionProbeBoundsMin.xyz,boxMax=uReflectionProbeBoundsMax.xyz;",
"  if(any(lessThan(worldPosition,boxMin))||any(greaterThan(worldPosition,boxMax))) return vec4(reflectionDirection,0.0);",
"  vec3 direction=normalize(reflectionDirection);",
"  vec3 safeDirection=vec3(abs(direction.x)>0.000001?direction.x:0.000001,abs(direction.y)>0.000001?direction.y:0.000001,abs(direction.z)>0.000001?direction.z:0.000001);",
"  vec3 tMin=(boxMin-worldPosition)/safeDirection,tMax=(boxMax-worldPosition)/safeDirection;",
"  float exitDistance=min(min(max(tMin.x,tMax.x),max(tMin.y,tMax.y)),max(tMin.z,tMax.z));",
"  if(exitDistance<=0.0||exitDistance>1e20) return vec4(reflectionDirection,0.0);",
"  vec3 hit=worldPosition+direction*exitDistance;",
"  vec3 corrected=normalize(hit-uReflectionProbePosition.xyz);",
"  float edgeDistance=min(min(min(worldPosition.x-boxMin.x,boxMax.x-worldPosition.x),min(worldPosition.y-boxMin.y,boxMax.y-worldPosition.y)),min(worldPosition.z-boxMin.z,boxMax.z-worldPosition.z));",
"  float fade=smoothstep(0.0,max(uReflectionProbeBoundsMax.w,0.0001),edgeDistance);",
"  return vec4(corrected,fade*uReflectionProbePosition.w);",
"}",
"vec4 boxProjectForProbe(vec3 worldPosition,vec3 reflectionDirection,vec3 probePosition,vec3 boundsMin,vec3 boundsMax,float fadeDistance) {",
"  if(any(lessThan(worldPosition,boundsMin))||any(greaterThan(worldPosition,boundsMax))) return vec4(reflectionDirection,0.0);",
"  vec3 direction=normalize(reflectionDirection);",
"  vec3 safeDirection=vec3(abs(direction.x)>1e-6?direction.x:1e-6,abs(direction.y)>1e-6?direction.y:1e-6,abs(direction.z)>1e-6?direction.z:1e-6);",
"  vec3 tMin=(boundsMin-worldPosition)/safeDirection,tMax=(boundsMax-worldPosition)/safeDirection;",
"  float exitDistance=min(min(max(tMin.x,tMax.x),max(tMin.y,tMax.y)),max(tMin.z,tMax.z));",
"  if(exitDistance<=0.0||exitDistance>1e20) return vec4(reflectionDirection,0.0);",
"  vec3 hit=worldPosition+direction*exitDistance;",
"  vec3 corrected=normalize(hit-probePosition);",
"  float edgeDistance=min(min(min(worldPosition.x-boundsMin.x,boundsMax.x-worldPosition.x),min(worldPosition.y-boundsMin.y,boundsMax.y-worldPosition.y)),min(worldPosition.z-boundsMin.z,boundsMax.z-worldPosition.z));",
"  return vec4(corrected,smoothstep(0.0,max(fadeDistance,0.0001),edgeDistance));",
"}",
"vec3 directionToCubeUv(vec3 direction) {",
"  vec3 absolute=abs(direction);vec2 uv;float face;",
"  if(absolute.x>=absolute.y&&absolute.x>=absolute.z) {",
"    if(direction.x>=0.0){uv=vec2(-direction.z,-direction.y)/absolute.x;face=0.0;}",
"    else{uv=vec2(direction.z,-direction.y)/absolute.x;face=1.0;}",
"  } else if(absolute.y>=absolute.x&&absolute.y>=absolute.z) {",
"    if(direction.y>=0.0){uv=vec2(direction.x,direction.z)/absolute.y;face=2.0;}",
"    else{uv=vec2(direction.x,-direction.z)/absolute.y;face=3.0;}",
"  } else {",
"    if(direction.z>=0.0){uv=vec2(direction.x,-direction.y)/absolute.z;face=4.0;}",
"    else{uv=vec2(-direction.x,-direction.y)/absolute.z;face=5.0;}",
"  }",
"  return vec3(uv*0.5+0.5,face);",
"}",
"vec4 evaluateReflectionProbes(vec3 worldPosition,vec3 reflectionDirection,float roughness) {",
"  vec3 weightedRadiance=vec3(0.0);float totalWeight=0.0;",
"  for(int probeIndex=0;probeIndex<uReflectionProbeCount;probeIndex++) {",
"    vec4 positionIntensity=texelFetch(uReflectionProbeData,ivec2(0,probeIndex*3),0);",
"    if(positionIntensity.w<=0.0) continue;",
"    vec4 boundsMinFade=texelFetch(uReflectionProbeData,ivec2(0,probeIndex*3+1),0);",
"    vec3 boundsMax=texelFetch(uReflectionProbeData,ivec2(0,probeIndex*3+2),0).xyz;",
"    vec4 projected=boxProjectForProbe(worldPosition,reflectionDirection,positionIntensity.xyz,boundsMinFade.xyz,boundsMax,boundsMinFade.w);",
"    if(projected.w<=0.0) continue;",
"    vec3 cube=directionToCubeUv(projected.xyz);",
"    float layer=float(probeIndex*6+int(cube.z+0.5));",
"    vec3 radiance=textureLod(uReflectionProbeArray,vec3(cube.xy,layer),roughness*uReflectionProbeMaxMip).rgb;",
"    weightedRadiance+=radiance*projected.w*positionIntensity.w;",
"    totalWeight+=projected.w;",
"  }",
"  if(totalWeight<=1e-5) return vec4(0.0);",
"  return vec4(weightedRadiance/totalWeight,clamp(totalWeight,0.0,1.0));",
"}",
"float waterHeightAt(ivec2 coordinate) { ivec2 dimensions=ivec2(WATER_FIELD_SIZE); ivec2 wrapped=(coordinate%dimensions+dimensions)%dimensions; return texelFetch(uWaterHeightField,wrapped,0).r; }",
"float waterFoamAt(ivec2 coordinate) { ivec2 dimensions=ivec2(WATER_FIELD_SIZE); ivec2 wrapped=(coordinate%dimensions+dimensions)%dimensions; return texelFetch(uWaterFoamField,wrapped,0).r; }",
"float hash21(vec2 p) { p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }",
"float valueNoise(vec2 p) { vec2 i=floor(p),f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(hash21(i),hash21(i+vec2(1,0)),f.x),mix(hash21(i+vec2(0,1)),hash21(i+vec2(1,1)),f.x),f.y); }",
"float puddleNoise(vec2 p) { float value=0.0,weight=0.5; for(int i=0;i<4;i++){ value+=valueNoise(p)*weight; p=p*2.03+vec2(17.1,9.2); weight*=0.5; } return value; }",
"vec2 encodeOctahedral(vec3 n) { n /= max(abs(n.x)+abs(n.y)+abs(n.z),0.00001); vec2 p=n.xy; if(n.z<0.0) p=(1.0-abs(p.yx))*sign(p.xy); return p*0.5+0.5; }",
"vec3 evaluatePbrDirect(vec3 n,vec3 v,vec3 l,vec3 baseColor,float metallic,float roughness,vec3 radiance,vec3 tangent,float anisotropy) { float ndl=max(dot(n,l),0.0); if(ndl<=0.0) return vec3(0.0); float ndv=max(dot(n,v),0.001); vec3 h=normalize(v+l); vec3 f0=mix(vec3(dielectricF0()),baseColor,metallic); vec3 f=fresnelSchlick(max(dot(h,v),0.0),f0); float d=distributionGGX(n,h,roughness),g=geometrySmith(n,v,l,roughness); if(anisotropy>0.001){vec3 t=normalize(tangent-n*dot(n,tangent)),b=normalize(cross(n,t));d=distributionAnisotropicGGX(n,h,t,b,roughness,anisotropy);g=geometrySmithAnisotropic(n,v,l,t,b,roughness,anisotropy);} vec3 specular=d*g*f; vec3 kd=(vec3(1.0)-f)*(1.0-metallic); float eAverage=clamp(1.0-0.28*roughness,0.0,1.0); float eView=clamp(1.0-0.5*roughness*roughness*(1.0-ndv),0.0,1.0); float eLight=clamp(1.0-0.5*roughness*roughness*(1.0-ndl),0.0,1.0); float eLoss=max(1.0-eAverage,0.0001); vec3 fAverage=f0+(vec3(1.0)-f0)/21.0; vec3 fMultiple=fAverage*fAverage*eLoss/max(vec3(1.0)-fAverage*(1.0-eAverage),vec3(0.0001)); vec3 multipleScatter=(vec3(1.0)-eView)*(vec3(1.0)-eLight)*fMultiple/(PI*eLoss); vec3 baseBrdf=kd*baseColor/PI+specular+multipleScatter; float clearcoat=clamp(uMaterialExtras.x,0.0,1.0); if(clearcoat>0.001){float coatRoughness=clamp(uMaterialExtras.y,0.045,1.0),filmThickness=clamp(uMaterialExtras.z,0.0,2000.0),cosCoat=max(dot(h,v),0.0); vec3 coatF=vec3(0.04); if(filmThickness>0.001){float substrateIor=metallic>0.001?2.5:clamp(uMaterialIor,1.0001,2.5);coatF=thinFilmReflectance(cosCoat,1.38,substrateIor,filmThickness);}else{coatF=fresnelSchlick(cosCoat,coatF);} float coatD=distributionGGX(n,h,coatRoughness),coatG=geometrySmith(n,v,l,coatRoughness); float coatSpecular=coatD*coatG*clearcoat; baseBrdf=baseBrdf*(vec3(1.0)-coatF*clearcoat)*(vec3(1.0)-coatF*clearcoat)+coatF*coatSpecular;} return baseBrdf*radiance*ndl; }",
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
"float fogShadowVisibility(vec3 worldPosition,float viewDepth,vec3 lightDirection) {",
"  vec4 world=vec4(worldPosition,1.0);",
"  vec4 p0=uLightViewProjection[0]*world;",
"  vec4 p1=uLightViewProjection[1]*world;",
"  vec4 p2=uLightViewProjection[2]*world;",
"  if(viewDepth<=uCascadeSplits.x) return sampleCascade(p0,0,lightDirection,lightDirection);",
"  if(viewDepth<=uCascadeSplits.y) {",
"    float current=sampleCascade(p1,1,lightDirection,lightDirection);",
"    float blendStart=uCascadeSplits.x+(uCascadeSplits.y-uCascadeSplits.x)*0.94;",
"    if(viewDepth>blendStart) return mix(sampleCascade(p0,0,lightDirection,lightDirection),current,smoothstep(blendStart,uCascadeSplits.y,viewDepth));",
"    return current;",
"  }",
"  if(viewDepth<=uCascadeSplits.z) {",
"    float current=sampleCascade(p2,2,lightDirection,lightDirection);",
"    float blendStart=uCascadeSplits.y+(uCascadeSplits.z-uCascadeSplits.y)*0.94;",
"    if(viewDepth>blendStart) return mix(sampleCascade(p1,1,lightDirection,lightDirection),current,smoothstep(blendStart,uCascadeSplits.z,viewDepth));",
"    return current;",
"  }",
"  return 1.0;",
"}",
"vec3 integrateVolumetricFog(vec3 surfaceColor,vec3 worldPosition,float surfaceViewDepth) {",
"  float baseDensity=max(uEnvironmentParams.x,0.0);",
"  if(baseDensity<=0.000001) return surfaceColor;",
"  vec3 ray=worldPosition-uCameraPosition;",
"  float totalDistance=length(ray);",
"  if(totalDistance<=0.0001) return surfaceColor;",
"  vec3 viewDirection=ray/totalDistance;",
"  vec3 lightDirection=normalize(-uLightDirection);",
"  const float anisotropy=0.68;",
"  float cosTheta=clamp(dot(lightDirection,viewDirection),-1.0,1.0);",
"  float phaseDenominator=pow(max(1.0+anisotropy*anisotropy-2.0*anisotropy*cosTheta,0.001),1.5);",
"  float phase=(1.0-anisotropy*anisotropy)/(12.5663706*phaseDenominator);",
"  float stepLength=totalDistance/32.0;",
"  float transmittance=1.0;",
"  vec3 inScattering=vec3(0.0);",
"  for(int stepIndex=0;stepIndex<32;stepIndex++) {",
"    float fraction=(float(stepIndex)+0.5)/32.0;",
"    vec3 samplePosition=uCameraPosition+viewDirection*(fraction*totalDistance);",
"    float heightDensity=exp(clamp(-samplePosition.y*0.035,-5.0,5.0));",
"    float density=baseDensity*heightDensity;",
"    float opticalDepth=density*stepLength;",
"    float segmentTransmittance=exp(-opticalDepth);",
"    float sampleViewDepth=surfaceViewDepth*fraction;",
"    float shadow=fogShadowVisibility(samplePosition,sampleViewDepth,lightDirection);",
"    vec3 ambient=mix(uEnvironmentBottom,uEnvironmentTop,clamp(samplePosition.y*0.05+0.5,0.0,1.0))*max(uEnvironmentParams.y,0.08);",
"    vec3 source=uFogColor*(ambient*0.35+vec3(1.8)*phase*12.5663706*shadow);",
"    inScattering+=transmittance*(1.0-segmentTransmittance)*source;",
"    transmittance*=segmentTransmittance;",
"    if(transmittance<0.002) break;",
"  }",
"  return surfaceColor*transmittance+inScattering;",
"}",
"vec3 srgbToLinearMap(vec3 value) { vec3 low=value/12.92; vec3 high=pow((value+0.055)/1.055,vec3(2.4)); return mix(high,low,lessThanEqual(value,vec3(0.04045))); }",
"mat3 materialTangentFrame(vec3 normal,vec3 position,vec2 uv) { vec3 dpdx=dFdx(position),dpdy=dFdy(position); vec2 duvdx=dFdx(uv),duvdy=dFdy(uv); vec3 dpdyPerp=cross(dpdy,normal),dpdxPerp=cross(normal,dpdx); vec3 tangentRaw=dpdyPerp*duvdx.x+dpdxPerp*duvdy.x,bitangentRaw=dpdyPerp*duvdx.y+dpdxPerp*duvdy.y; vec3 tangent=tangentRaw-normal*dot(normal,tangentRaw); if(dot(tangent,tangent)<1e-8){vec3 fallbackAxis=abs(normal.z)<0.9?vec3(0,0,1):vec3(0,1,0);tangent=cross(fallbackAxis,normal);} tangent=normalize(tangent); float handedness=dot(bitangentRaw,bitangentRaw)>1e-8&&dot(cross(normal,tangent),bitangentRaw)<0.0?-1.0:1.0; vec3 bitangent=normalize(cross(normal,tangent))*handedness; return mat3(tangent,bitangent,normal); }",
"void main() {",
"  vec4 baseColor=uBaseColor;",
"  vec4 baseMap=texture(uMaterialMaps,vec3(vUv,0.0)); baseColor.rgb*=srgbToLinearMap(baseMap.rgb); baseColor.a*=baseMap.a;",
"  vec3 metallicRoughnessMap=texture(uMaterialMaps,vec3(vUv,2.0)).rgb;",
"  vec3 emissiveMap=srgbToLinearMap(texture(uMaterialMaps,vec3(vUv,3.0)).rgb);",
"  float ambientOcclusion=texture(uMaterialMaps,vec3(vUv,4.0)).r;",
"  vec3 tangentNormal=texture(uMaterialMaps,vec3(vUv,1.0)).xyz*2.0-1.0;",
"  tangentNormal.xy*=uMapParams.x; if(dot(tangentNormal,tangentNormal)>1e-8) tangentNormal=normalize(tangentNormal);",
"  if(uPlanarCaptureMode>0.5 && dot(vec4(vWorldPosition,1.0),uCapturePlane)<-0.001) discard;",
"  if (uMaterial.w > 0.5) { outColor=vec4(integrateVolumetricFog(baseColor.rgb,vWorldPosition,vViewDepth),baseColor.a); outNormalData=vec4(0.0,0.0,1.0,-1.0); outReflection=vec4(0.0); outOptics=vec4(0.0); return; }",
"  vec3 geometricNormal=normalize(vWorldNormal);",
"  mat3 tangentFrame=materialTangentFrame(geometricNormal,vWorldPosition,vUv);",
"  vec3 n=normalize(tangentFrame*tangentNormal);",
"  vec3 woodTangent=tangentFrame[0]-n*dot(n,tangentFrame[0]);",
"  if(dot(woodTangent,woodTangent)<1e-8){vec3 fallbackAxis=abs(n.y)<0.9?vec3(0,1,0):vec3(1,0,0);woodTangent=cross(fallbackAxis,n);}",
"  woodTangent=normalize(woodTangent);",
"  float surfaceModel=uMaterial.z;",
"  bool glassModel=surfaceModel>1.5&&surfaceModel<2.5;",
"  bool waterModel=surfaceModel>2.5&&surfaceModel<3.5;",
"  bool woodModel=surfaceModel>0.5&&surfaceModel<1.5;",
"  if(woodModel){",
"    float warp=valueNoise(vUv*vec2(5.0,17.0));",
"    float phase=vUv.y*84.0+(warp-0.5)*8.0+sin(vUv.x*13.0)*1.6;",
"    float fine=valueNoise(vec2(vUv.x*11.0,vUv.y*260.0));",
"    float antialias=1.0-smoothstep(0.08,0.65,fwidth(phase));",
"    float bands=0.5+0.5*sin(phase*6.2831853);",
"    float pores=smoothstep(0.42,0.78,fine);",
"    float grain=mix(0.5,mix(bands,pores,0.24),antialias);",
"    baseColor.rgb*=mix(0.78,1.12,grain);",
"    float woodHeight=(grain-0.5)*0.0015;",
"    vec3 worldDx=dFdx(vWorldPosition),worldDy=dFdy(vWorldPosition);",
"    float projectedArea=dot(cross(worldDx,worldDy),n);",
"    if(abs(projectedArea)>1e-8){",
"      float heightDx=dFdx(woodHeight),heightDy=dFdy(woodHeight);",
"      vec3 woodGradient=(cross(worldDy,n)*heightDx+cross(n,worldDx)*heightDy)/projectedArea;",
"      n=normalize(n-woodGradient);",
"    }",
"  }",
"  float rawMetallic=clamp(uMaterial.x*metallicRoughnessMap.b,0.0,1.0);",
"  float metallic=(glassModel||waterModel)?0.0:rawMetallic;",
"  float baseRoughness=clamp(uMaterial.y*metallicRoughnessMap.g,0.045,1.0);",
"  float groundMask=smoothstep(0.88,0.995,max(geometricNormal.y,0.0));",
"  float puddleMask=0.0;",
"  if(uSurface.y>0.001&&groundMask>0.001&&max(uWeather.y,uWeather.z)>0.001){",
"    float puddleField=puddleNoise(vWorldPosition.xz*0.22);",
"    puddleMask=smoothstep(0.57,0.79,puddleField)*uSurface.y*groundMask*max(uWeather.y,uWeather.z);",
"  }",
"  float wetness=clamp(uSurface.x*uWeather.z+puddleMask,0.0,1.0);",
"  baseColor.rgb*=1.0-wetness*0.24;",
"  float waterFilm=clamp(max(max(wetness,uWaterDroplet),waterModel?1.0:0.0),0.0,1.0);",
"  float filmRoughness=mix(baseRoughness,0.065,waterFilm);",
"  float roughness=filmRoughness+(woodModel?(1.0-smoothstep(0.15,0.85,0.5+0.5*sin(vUv.y*520.0)))*0.055:0.0);",
"  float materialAnisotropy=clamp(uWeather.w,0.0,0.95);",
"  vec3 pbrBaseColor=(glassModel||waterModel)?vec3(0.0):baseColor.rgb;",
"  float foamMask=0.0;",
"  if(waterFilm>0.001&&(uSurface.z>0.001||puddleMask>0.001)){",
"    vec2 ripplePosition=vWorldPosition.xz;",
"    float waveA=dot(ripplePosition,normalize(vec2(0.83,0.56)))*8.2-uWeather.x*4.6;",
"    float waveB=dot(ripplePosition,normalize(vec2(-0.42,0.91)))*13.7-uWeather.x*6.1;",
"    float waveC=dot(ripplePosition,normalize(vec2(0.97,-0.24)))*21.3-uWeather.x*8.4;",
"    float waveSlopeA=cos(waveA)*0.010;",
"    float waveSlopeB=cos(waveB)*0.006;",
"    float waveSlopeC=cos(waveC)*0.003;",
"    float rippleMask=waterModel?1.0:puddleMask;",
"    float rippleStrength=rippleMask*uSurface.z*waterFilm;",
"    vec2 rippleGradient=normalize(vec2(0.83,0.56))*waveSlopeA+normalize(vec2(-0.42,0.91))*waveSlopeB+normalize(vec2(0.97,-0.24))*waveSlopeC;",
"    vec2 waterUv=fract(vWorldPosition.xz/WATER_WORLD_SIZE+0.5);",
"    ivec2 waterPixel=ivec2(floor(waterUv*float(WATER_FIELD_SIZE)));",
"    float waterLeft=waterHeightAt(waterPixel+ivec2(-1,0));",
"    float waterRight=waterHeightAt(waterPixel+ivec2(1,0));",
"    float waterDown=waterHeightAt(waterPixel+ivec2(0,-1));",
"    float waterUp=waterHeightAt(waterPixel+ivec2(0,1));",
"    vec2 simulatedWaterGradient=vec2(waterRight-waterLeft,waterUp-waterDown)*float(WATER_FIELD_SIZE)/(2.0*WATER_WORLD_SIZE);",
"    foamMask=clamp(waterFoamAt(waterPixel)*waterFilm,0.0,1.0);",
"    baseColor.rgb=mix(baseColor.rgb,vec3(0.82,0.9,0.95),foamMask*0.72);",
"    roughness=mix(roughness,0.86,foamMask*0.82);",
"    n=normalize(n+vec3(rippleGradient.x*rippleStrength-simulatedWaterGradient.x*rippleStrength,0.0,rippleGradient.y*rippleStrength-simulatedWaterGradient.y*rippleStrength));",
"  }",
"  vec3 v=normalize(uCameraPosition-vWorldPosition);",
"  vec3 l=normalize(-uLightDirection);",
"  float ndv=max(dot(n,v),0.001);",
"  vec3 f0=mix(vec3(dielectricF0()),baseColor.rgb,metallic);",
"  vec3 direct=evaluatePbrDirect(n,v,l,pbrBaseColor,metallic,roughness,vec3(3.2),woodTangent,materialAnisotropy)*shadowVisibility(n,l);",
"  vec3 localDirect=vec3(0.0);",
"  int tileX=clamp(int(gl_FragCoord.x)/uClusterGrid.w,0,uClusterGrid.x-1);",
"  int tileY=clamp(int(gl_FragCoord.y)/uClusterGrid.w,0,uClusterGrid.y-1);",
"  float viewDepth=clamp(vViewDepth,uClusterDepth.x,uClusterDepth.y);",
"  int depthSlice=clamp(int(floor(log(viewDepth/uClusterDepth.x)*uClusterDepth.z)),0,uClusterGrid.z-1);",
"  uvec2 clusterRange=texelFetch(uClusterRangeTexture,ivec2(tileX,tileY+depthSlice*uClusterGrid.y),0).rg;",
"  uint firstLight=clusterRange.x;",
"  uint endLight=firstLight+clusterRange.y;",
"  for(uint item=firstLight;item<endLight;item++){",
"    uint indexX=item%uint(uClusterIndexTextureWidth);",
"    uint indexY=item/uint(uClusterIndexTextureWidth);",
"    uint lightIndex=texelFetch(uClusterIndexTexture,ivec2(int(indexX),int(indexY)),0).r;",
"    vec4 positionRadius=texelFetch(uClusterLightData,ivec2(0,int(lightIndex)),0);",
"    vec4 colorIntensity=texelFetch(uClusterLightData,ivec2(1,int(lightIndex)),0);",
"    vec4 directionType=texelFetch(uClusterLightData,ivec2(2,int(lightIndex)),0);",
"    vec2 cone=texelFetch(uClusterLightData,ivec2(3,int(lightIndex)),0).xy;",
"    vec3 toLight=positionRadius.xyz-vWorldPosition;",
"    float distanceSquared=max(dot(toLight,toLight),0.0001);",
"    float distanceToLight=sqrt(distanceSquared);",
"    if(distanceToLight>=positionRadius.w) continue;",
"    vec3 localL=toLight/distanceToLight;",
"    float rangeRatio=distanceToLight/positionRadius.w;",
"    float rangeWindow=pow(clamp(1.0-pow(rangeRatio,4.0),0.0,1.0),2.0);",
"    float attenuation=rangeWindow/max(distanceSquared,0.01);",
"    float spotFactor=directionType.w>0.5 ? smoothstep(cone.y,cone.x,dot(-localL,normalize(directionType.xyz))) : 1.0;",
"    localDirect+=evaluatePbrDirect(n,v,localL,pbrBaseColor,metallic,roughness,colorIntensity.rgb*colorIntensity.a*attenuation*spotFactor,woodTangent,materialAnisotropy);",
"  }",
"  if(uRadianceCacheOrigin.w>0.5){",
"    vec3 cacheDimensions=uRadianceCacheParams.yzw;",
"    vec3 cacheUv=(vWorldPosition-uRadianceCacheOrigin.xyz)/(cacheDimensions*uRadianceCacheParams.x);",
"    if(all(greaterThanEqual(cacheUv,vec3(0.0)))&&all(lessThanEqual(cacheUv,vec3(1.0)))){",
"      vec4 cache=texture(uRadianceCache,cacheUv);",
"      ambient+=pbrBaseColor*diffuseEnvironmentWeight*cache.rgb*(cache.a/PI);",
"    }",
"  }",
"  vec3 areaDirect=evaluateLtcAreaLights(n,v,vWorldPosition,pbrBaseColor,metallic,roughness);",
"  vec3 diffuseEnvironment=mix(uEnvironmentBottom,uEnvironmentTop,clamp(n.y*0.5+0.5,0.0,1.0));",
"  vec3 ambient=pbrBaseColor*diffuseEnvironment*0.34;",
"  vec3 reflected=reflect(-v,n);",
"  vec3 specularEnvironment=mix(uEnvironmentBottom,uEnvironmentTop,clamp(reflected.y*0.5+0.5,0.0,1.0));",
"  vec3 environmentFresnel=fresnelSchlickRoughness(ndv,f0,roughness);",
  "  vec2 brdfUv=vec2(roughness,sqrt(max(1.0-ndv,0.0)))*(63.0/64.0)+vec2(0.5/64.0);",
  "  vec2 integratedBrdf=texture(uLtcAmplitude,brdfUv).zw;",
  "  vec3 splitSumFresnel=f0*integratedBrdf.x+vec3(integratedBrdf.y);",
  "  vec3 diffuseEnvironmentWeight=(vec3(1.0)-environmentFresnel)*(1.0-metallic);",
  "  ambient*=diffuseEnvironmentWeight;",
"  specularEnvironment*=environmentFresnel*(1.0-roughness*0.84)*uEnvironmentParams.y;",
"  if (uEnvironmentReady > 0.5) {",
"    ambient=texture(uIrradianceMap,n).rgb*pbrBaseColor*diffuseEnvironmentWeight;",
"    specularEnvironment=textureLod(uPrefilterMap,reflected,roughness*uPrefilterMaxMip).rgb*splitSumFresnel*uEnvironmentParams.y;",
"    vec4 boxProjection=boxProjectReflectionDirection(vWorldPosition,reflected);",
"    if(boxProjection.w>0.0&&uSurface.w>0.0){",
"      vec3 localProbeRadiance=textureLod(uPrefilterMap,normalize(boxProjection.xyz),roughness*uPrefilterMaxMip).rgb;",
"      float localProbeWeight=clamp(boxProjection.w*uSurface.w,0.0,1.0);",
"      specularEnvironment=mix(specularEnvironment,localProbeRadiance*splitSumFresnel*uEnvironmentParams.y,localProbeWeight);",
"    }",
"  }",
"  vec4 multiProbe=evaluateReflectionProbes(vWorldPosition,reflected,roughness);",
"  if(multiProbe.a>0.0) specularEnvironment=mix(specularEnvironment,multiProbe.rgb*splitSumFresnel*uEnvironmentParams.y,clamp(multiProbe.a*uSurface.w,0.0,1.0));",
"  vec4 planarClip=uPlanarViewProjection*vec4(vWorldPosition,1.0);",
"  if(uPlanarCaptureMode<0.5 && uPlanarReflectionWeight>0.0 && planarClip.w>0.0001){",
"    vec2 planarUv=vec2(planarClip.x/planarClip.w*0.5+0.5,0.5-planarClip.y/planarClip.w*0.5);",
"    if(all(greaterThan(planarUv,vec2(0.001)))&&all(lessThan(planarUv,vec2(0.999)))){",
"      vec3 planarRadiance=texture(uPlanarReflectionTexture,planarUv).rgb;",
"      float planarEdge=min(min(planarUv.x,1.0-planarUv.x),min(planarUv.y,1.0-planarUv.y));",
"      float planarConfidence=smoothstep(0.0,0.035,planarEdge);",
"      specularEnvironment=mix(specularEnvironment,planarRadiance*environmentFresnel*uEnvironmentParams.y,clamp(uPlanarReflectionWeight*planarConfidence,0.0,1.0));",
"    }",
"  }",
"  float clearcoat=clamp(uMaterialExtras.x,0.0,1.0);",
"  if(clearcoat>0.001){",
"    float coatRoughness=clamp(uMaterialExtras.y,0.045,1.0),filmThickness=clamp(uMaterialExtras.z,0.0,2000.0);",
"    float cosCoat=max(dot(n,v),0.0);",
"    vec3 coatF=filmThickness>0.001?thinFilmReflectance(cosCoat,1.38,metallic>0.001?2.5:uMaterialIor,filmThickness):fresnelSchlick(cosCoat,vec3(0.04));",
"    vec3 coatAttenuation=vec3(1.0)-coatF*clearcoat;",
"    areaDirect=areaDirect*coatAttenuation*coatAttenuation+evaluateLtcAreaLights(n,v,vWorldPosition,vec3(0.0),0.0,coatRoughness)*coatF*clearcoat/0.04;",
"    ambient*=coatAttenuation*coatAttenuation;",
"    vec3 coatEnvironment=textureLod(uPrefilterMap,reflected,coatRoughness*uPrefilterMaxMip).rgb;",
"    if(uEnvironmentReady<0.5)coatEnvironment=mix(uEnvironmentBottom,uEnvironmentTop,clamp(reflected.y*0.5+0.5,0.0,1.0));",
"    specularEnvironment=specularEnvironment*coatAttenuation*coatAttenuation+coatEnvironment*coatF*clearcoat*uEnvironmentParams.y;",
"  }","  vec3 color=direct+localDirect+areaDirect+ambient+specularEnvironment+uEmissive.rgb*uEmissive.a*emissiveMap;",
"  color=integrateVolumetricFog(color,vWorldPosition,vViewDepth);",
"  outColor=vec4(color,baseColor.a);",
"  vec3 reflectionNormal=normalize(mat3(uViewMatrix)*n);",
  "  float materialTransmission=clamp(max(uWaterOptics.a,waterFilm),0.0,1.0);",
"  float materialIor=clamp(uMaterialIor,1.0001,2.5);",
"  bool transmissive=materialTransmission>0.001||baseColor.a<0.999;",
"  vec3 glassAbsorption=uWaterOptics.rgb+(glassModel?max(vec3(0.0),vec3(1.0)-baseColor.rgb)*0.45:vec3(0.0));",
"  outNormalData=vec4(encodeOctahedral(reflectionNormal),roughness,transmissive?-materialIor:metallic);",
"  outReflection=vec4(specularEnvironment,1.0);",
"  outOptics=vec4(glassAbsorption,materialTransmission*(1.0-foamMask));",
"}"
].join("\n");

const FROXEL_FRAGMENT = [
"#version 300 es",
"precision highp float;",
"precision highp int;",
"precision highp sampler3D;",
"in vec2 vUv;",
"layout(location=0) out vec4 outAccumulation;",
"layout(location=1) out vec4 outFroxel;",
"uniform sampler2D uCurrentDepth;",
"uniform sampler2D uPreviousDepth;",
"uniform sampler3D uPreviousVolume;",
"uniform sampler2D uPreviousAccumulation;",
"uniform sampler2D uShadowAtlas;",
"uniform sampler2D uClusterLightData;",
"uniform highp usampler2D uClusterRange;",
"uniform highp usampler2D uClusterIndices;",
"uniform mat4 uInverseProjection,uInverseView,uViewProjection,uPreviousViewProjection,uPreviousView;",
"uniform mat4 uShadowViewProjection[3];",
"uniform vec4 uFroxelParams,uClusterParams;",
"uniform vec3 uCascadeSplits,uCameraPosition,uLightDirection,uFogColor,uEnvironmentTop,uEnvironmentBottom;",
"uniform float uEnvironmentIntensity;",
"uniform float uScatteringAlbedo;",
"uniform vec2 uShadowTexel;",
"uniform int uClusterIndexTextureWidth,uSlice,uHistoryValid;",
"float linearDepth(float d){float z=d*2.0-1.0;return(2.0*uFroxelParams.x*uFroxelParams.y)/(uFroxelParams.y+uFroxelParams.x-z*(uFroxelParams.y-uFroxelParams.x));}",
"vec3 reconstructWorld(vec2 uv,float d){vec4 r=uInverseProjection*vec4(uv*2.0-1.0,1.0,1.0);vec3 ray=r.xyz/max(abs(r.w),1e-8)*sign(r.w);vec3 p=ray*(d/max(-ray.z,1e-8));return(uInverseView*vec4(p,1.0)).xyz;}",
"float phaseHGAnisotropy(float c,float g){g=clamp(g,-0.95,0.95);float q=max(1.0+g*g-2.0*g*clamp(c,-1.0,1.0),1e-5);return(1.0-g*g)/(12.5663706144*pow(q,1.5));}",
"float phaseHG(float c){return phaseHGAnisotropy(c,0.68);}",
"float multipleScatteringPhase(float c,float albedo){float a=clamp(albedo,0.0,0.95);float g=0.68;float first=(1.0-a)*phaseHGAnisotropy(c,g);float second=(1.0-a)*a*phaseHGAnisotropy(c,g*g);float third=(1.0-a)*a*a*phaseHGAnisotropy(c,g*g*g);return first+second+third+a*a*a/12.5663706144;}",
"float shadowCSM(vec3 world,float depth){int c=depth<=uCascadeSplits.x?0:(depth<=uCascadeSplits.y?1:(depth<=uCascadeSplits.z?2:-1));if(c<0)return 1.0;vec4 clip=uShadowViewProjection[c]*vec4(world,1.0);if(clip.w<=0.0)return 1.0;vec3 n=clip.xyz/clip.w;vec2 uv=vec2(n.x*0.5+0.5,0.5-n.y*0.5);if(any(lessThan(uv,vec2(0.0)))||any(greaterThan(uv,vec2(1.0)))||n.z<0.0||n.z>1.0)return 1.0;uv.x=(uv.x+float(c))/3.0;float reference=n.z*0.5+0.5-0.0015;float sum=0.0;for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){float d=texture(uShadowAtlas,uv+vec2(x,y)*uShadowTexel).r;sum+=reference<=d?1.0:0.0;}return sum/9.0;}",
"float localVisibility(vec3 world,vec3 light){if(length(light-world)<0.05)return 1.0;for(int i=1;i<=4;i++){vec3 p=mix(world,light,float(i)/5.0);vec4 clip=uViewProjection*vec4(p,1.0);if(clip.w<=0.0)continue;vec3 n=clip.xyz/clip.w;vec2 uv=vec2(n.x*0.5+0.5,0.5-n.y*0.5);if(any(lessThanEqual(uv,vec2(0.001)))||any(greaterThanEqual(uv,vec2(0.999))))continue;float blocker=texture(uCurrentDepth,uv).r;if(blocker<n.z*0.5+0.5-0.0012)return 0.0;}return 1.0;}",
"vec3 localLighting(vec3 world,vec3 viewDir,float depth){uvec2 tile=uvec2(gl_FragCoord.xy*8.0)/uint(uClusterParams.z);tile=min(tile,uvec2(uClusterParams.xy)-uvec2(1u));uint z=min(uint(log(max(depth,uFroxelParams.x)/uFroxelParams.x)/log(uFroxelParams.y/uFroxelParams.x)*uClusterParams.w),uint(uClusterParams.w)-1u);uvec2 range=texelFetch(uClusterRange,ivec2(int(tile.x),int(tile.y+z*uint(uClusterParams.y))),0).rg;vec3 sum=vec3(0.0);for(uint item=range.x;item<range.x+range.y;item++){uint x=item%uint(uClusterIndexTextureWidth),y=item/uint(uClusterIndexTextureWidth);uint index=texelFetch(uClusterIndices,ivec2(int(x),int(y)),0).r;vec4 pr=texelFetch(uClusterLightData,ivec2(0,int(index)),0);vec4 ci=texelFetch(uClusterLightData,ivec2(1,int(index)),0);vec4 dt=texelFetch(uClusterLightData,ivec2(2,int(index)),0);vec2 cone=texelFetch(uClusterLightData,ivec2(3,int(index)),0).xy;vec3 toLight=pr.xyz-world;float distance=length(toLight);if(pr.w<=0.0||distance>=pr.w)continue;vec3 L=toLight/max(distance,0.0001);float r=distance/pr.w;float attenuation=pow(max(0.0,1.0-pow(r,4.0)),2.0)/max(distance*distance,0.04);float spot=dt.w>0.5?smoothstep(cone.y,cone.x,dot(-L,normalize(dt.xyz))):1.0;sum+=ci.rgb*ci.a*attenuation*spot*localVisibility(world,pr.xyz)*multipleScatteringPhase(dot(-L,viewDir),clamp(uScatteringAlbedo,0.0,0.95))*12.5663706144;}return sum;}",
"void main(){float nearD=uFroxelParams.x,farD=uFroxelParams.y;float logRange=log(farD/nearD);float d0=nearD*exp(logRange*float(uSlice)/64.0);float d1=nearD*exp(logRange*float(uSlice+1)/64.0);float depth=sqrt(d0*d1);float raw=texture(uCurrentDepth,vUv).r;float surface=raw<0.999999?linearDepth(raw):farD;vec3 world=reconstructWorld(vUv,depth);vec4 previous=uSlice==0?vec4(0.0,0.0,0.0,1.0):texture(uPreviousAccumulation,vUv);vec3 radiance=previous.rgb;float trans=previous.a;if(depth<=surface){float density=max(0.0,uFroxelParams.z)*exp(clamp(-world.y*0.035,-5.0,5.0));vec3 V=normalize(uCameraPosition-world);float scatteringAlbedo=clamp(uScatteringAlbedo,0.0,0.95);float sun=multipleScatteringPhase(dot(normalize(uLightDirection),V),scatteringAlbedo)*12.5663706144*1.8*shadowCSM(world,depth);vec3 ambient=mix(uEnvironmentBottom,uEnvironmentTop,clamp(world.y*0.05+0.5,0.0,1.0))*max(uEnvironmentIntensity,0.08);vec3 source=uFogColor*(ambient*0.35+vec3(sun)+localLighting(world,V,depth));float segmentT=exp(-min(80.0,density*(d1-d0)));radiance+=trans*(1.0-segmentT)*source;trans*=segmentT;}vec4 current=vec4(radiance,trans);if(uHistoryValid==1){vec4 clip=uPreviousViewProjection*vec4(world,1.0);if(clip.w>0.0001){vec3 ndc=clip.xyz/clip.w;vec2 oldUv=vec2(ndc.x*0.5+0.5,0.5-ndc.y*0.5);float oldDepthView=-(uPreviousView*vec4(world,1.0)).z;float oldZ=log(max(oldDepthView,nearD)/nearD)/logRange;if(all(greaterThan(oldUv,vec2(0.002)))&&all(lessThan(oldUv,vec2(0.998)))&&oldZ>=0.0&&oldZ<=1.0){float sceneOld=texture(uPreviousDepth,oldUv).r;if(sceneOld>=ndc.z*0.5+0.5-0.0015){vec4 old=texture(uPreviousVolume,vec3(oldUv,oldZ));vec3 oldRgb=clamp(old.rgb,max(vec3(0.0),radiance*0.5-0.015),radiance*1.5+0.015);float oldT=clamp(old.a,trans-0.12,trans+0.12);current=vec4(mix(radiance,oldRgb,uFroxelParams.w),mix(trans,oldT,uFroxelParams.w));}}}}outAccumulation=vec4(radiance,trans);outFroxel=current;}"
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
uniform sampler2D uNormalTexture;
uniform sampler2D uReflectionTexture;
uniform sampler2D uOpticsTexture;
uniform sampler2D uHiZTexture;
uniform int uHiZMaxMip;
uniform vec2 uHiZScale;
uniform sampler2D uHistoryTexture;
uniform sampler2D uHistoryDepthTexture;
uniform sampler3D uFroxelVolume;
uniform mat4 uInverseViewMatrix;
uniform mat4 uPreviousViewProjectionMatrix;
uniform int uHistoryValid;
uniform vec2 uResolution;
uniform vec4 uPostParams;
uniform vec4 uLensParams;
uniform float uFocusDistance;
uniform float uExposure;
uniform vec4 uColorLift;
uniform vec4 uColorGamma;
uniform vec4 uColorGain;
uniform mat4 uInverseProjectionMatrix;
uniform mat4 uProjectionMatrix;
layout(location=0) out vec4 outColor;
layout(location=1) out vec4 outHistory;
layout(location=2) out float outHistoryDepth;
vec3 applyColorGrading(vec3 inputColor){
  vec3 graded=max(inputColor+uColorLift.rgb,vec3(0.0));
  graded=pow(graded,vec3(1.0)/max(uColorGamma.rgb,vec3(0.1)));
  graded*=max(uColorGain.rgb,vec3(0.0));
  float luminance=dot(graded,vec3(0.2126,0.7152,0.0722));
  graded=mix(vec3(luminance),graded,clamp(uColorLift.a,0.0,2.0));
  graded=(graded-vec3(0.18))*clamp(uColorGamma.a,0.0,2.0)+vec3(0.18);
  float temperature=clamp(uColorGain.a,-1.0,1.0);
  graded.r*=1.0+max(temperature,0.0)*0.08;
  graded.b*=1.0+max(-temperature,0.0)*0.08;
  return max(graded,vec3(0.0));
}
vec3 aces(vec3 x) {
  const float a=2.51,b=0.03,c=2.43,d=0.59,e=0.14;
  return clamp((x*(a*x+b))/(x*(c*x+d)+e),0.0,1.0);
}
float linearDepth(float depth) {
  float z=depth*2.0-1.0;
  return (2.0*uLensParams.x*uLensParams.y)/(uLensParams.y+uLensParams.x-z*(uLensParams.y-uLensParams.x));
}
vec3 reconstructViewPosition(vec2 uv,float depth) {
  vec4 view=uInverseProjectionMatrix*vec4(uv*2.0-1.0,depth*2.0-1.0,1.0);
  return view.xyz/max(abs(view.w),0.00001)*sign(view.w);
}
vec3 decodeOctahedral(vec2 encoded) {
  vec2 f=encoded*2.0-1.0;
  vec3 n=vec3(f,1.0-abs(f.x)-abs(f.y));
  if(n.z<0.0) n.xy=(1.0-abs(n.yx))*sign(n.xy);
  return normalize(n);
}
vec3 sampleColor(vec2 uv) { return texture(uSceneTexture,clamp(uv,vec2(0.001),vec2(0.999))).rgb; }
vec3 sampleFoggedColor(vec2 uv) {
  vec2 safeUv=clamp(uv,vec2(0.001),vec2(0.999));
  float depth=linearDepth(texture(uDepthTexture,safeUv).r);
  float z=clamp(log(max(depth,0.08)/0.08)/log(180.0/0.08),0.0,1.0);
  vec4 volume=texture(uFroxelVolume,vec3(safeUv,z));
  return sampleColor(safeUv)*volume.a+volume.rgb;
}
float ssrHash21(vec2 point){
  return fract(sin(dot(point,vec2(127.1,311.7)))*43758.5453);
}
vec3 sampleGgxReflection(vec3 normal,vec3 viewDirection,float roughness,vec2 seed){
  if(roughness<=0.045)return normalize(reflect(-viewDirection,normal));
  float alpha=max(roughness*roughness,0.002);
  float alphaSquared=alpha*alpha;
  float phi=6.28318530718*seed.x;
  float cosTheta=sqrt((1.0-seed.y)/max(1.0+(alphaSquared-1.0)*seed.y,0.0001));
  float sinTheta=sqrt(max(0.0,1.0-cosTheta*cosTheta));
  vec3 helper=abs(normal.y)>0.999?vec3(1.0,0.0,0.0):vec3(0.0,1.0,0.0);
  vec3 tangent=normalize(cross(helper,normal));
  vec3 bitangent=cross(normal,tangent);
  vec3 halfVector=normalize(tangent*(cos(phi)*sinTheta)+bitangent*(sin(phi)*sinTheta)+normal*cosTheta);
  return normalize(reflect(-viewDirection,halfVector));
}
vec4 traceSSR(vec2 sourceUv,vec3 origin,vec3 direction,float roughness) {
  if(direction.z>=-0.015||roughness>=0.88) return vec4(0.0);
  float previousT=0.08;
  float rayT=0.12;
  int mip=uHiZMaxMip;
  float hitT=0.0;
  vec2 hitUv=sourceUv;
  bool hit=false;
  for(int iteration=0;iteration<64;iteration++) {
    vec3 rayPosition=origin+direction*rayT;
    vec4 clip=uProjectionMatrix*vec4(rayPosition,1.0);
    if(clip.w<=0.0001) break;
    vec2 ndc=clip.xy/clip.w;
    vec2 uv=vec2(ndc.x*0.5+0.5,0.5-ndc.y*0.5);
    if(any(lessThanEqual(uv,vec2(0.002)))||any(greaterThanEqual(uv,vec2(0.998)))) break;
    ivec2 paddedMipSize=textureSize(uHiZTexture,mip);
    ivec2 mipSize=max(ivec2(1),ivec2(floor(vec2(paddedMipSize)*uHiZScale)));
    ivec2 coordinate=clamp(ivec2(uv*vec2(mipSize)),ivec2(0),mipSize-1);
    float sceneRaw=texelFetch(uHiZTexture,coordinate,mip).r;
    float rayDepth=-rayPosition.z;
    float surfaceDepth=linearDepth(sceneRaw);
    float thickness=max(0.08,rayDepth*0.012);
    if(sceneRaw<0.999999&&rayDepth>=surfaceDepth) {
      if(mip>0) {
        mip--;
        continue;
      }
      if(rayDepth-surfaceDepth<=thickness&&rayT>0.25) {
        float low=previousT,high=rayT;
        for(int refine=0;refine<5;refine++) {
          float middle=(low+high)*0.5;
          vec3 middlePosition=origin+direction*middle;
          vec4 middleClip=uProjectionMatrix*vec4(middlePosition,1.0);
          vec2 middleNdc=middleClip.xy/middleClip.w;
          vec2 middleUv=vec2(middleNdc.x*0.5+0.5,0.5-middleNdc.y*0.5);
          float middleRaw=texture(uDepthTexture,middleUv).r;
          vec3 sampledPosition=reconstructViewPosition(middleUv,middleRaw);
          if(middleRaw<0.999999&&-middlePosition.z>=-sampledPosition.z) high=middle;
          else low=middle;
        }
        vec3 refinedPosition=origin+direction*high;
        vec4 refinedClip=uProjectionMatrix*vec4(refinedPosition,1.0);
        vec2 refinedNdc=refinedClip.xy/refinedClip.w;
        hitUv=vec2(refinedNdc.x*0.5+0.5,0.5-refinedNdc.y*0.5);
        hitT=high;
        hit=true;
        break;
      }
      previousT=rayT;
      rayT+=max(0.035,rayDepth*0.006);
    } else {
      previousT=rayT;
      rayT+=max(0.06,rayDepth*0.008)*exp2(float(mip));
      mip=min(uHiZMaxMip,mip+1);
    }
  }
  if(!hit) return vec4(0.0);
  ivec2 hitCoord=clamp(ivec2(hitUv*uResolution),ivec2(0),ivec2(uResolution)-1);
  float hitRawDepth=texelFetch(uDepthTexture,hitCoord,0).r;
  if(hitRawDepth>=0.999999)return vec4(0.0);
  vec3 reconstructedHit=reconstructViewPosition(hitUv,hitRawDepth);
  vec3 rayHit=origin+direction*hitT;
  float positionError=length(reconstructedHit-rayHit);
  float positionTolerance=max(0.08,-rayHit.z*0.012)*1.5;
  if(positionError>positionTolerance)return vec4(0.0);
  vec4 hitNormalData=texelFetch(uNormalTexture,hitCoord,0);
  vec3 hitNormal=decodeOctahedral(hitNormalData.xy);
  float hitFacing=dot(hitNormal,-direction);
  if(hitFacing<=0.01)return vec4(0.0);
  float edge=min(min(hitUv.x,1.0-hitUv.x),min(hitUv.y,1.0-hitUv.y));
  float confidence=smoothstep(0.015,0.12,edge)*(1.0-smoothstep(16.0,34.0,hitT))*
    (1.0-smoothstep(0.45,0.88,roughness))*smoothstep(0.01,0.28,hitFacing)*0.88;
  return vec4(sampleFoggedColor(hitUv),confidence);
}
void main() {
  vec2 texel=1.0/uResolution;
  vec3 color=sampleColor(vUv);
  vec4 optics=texture(uOpticsTexture,vUv);
  float rawDepth=texture(uDepthTexture,vUv).r;
  float centerDepth=linearDepth(rawDepth);
  vec4 normalData=texture(uNormalTexture,vUv);
  float roughness=normalData.z;
  float metallic=normalData.w;
  float froxelZ=clamp(log(max(centerDepth,0.08)/0.08)/log(180.0/0.08),0.0,1.0);
  vec4 froxel=texture(uFroxelVolume,vec3(vUv,froxelZ));
  color=color*froxel.a+froxel.rgb;
  vec4 temporalReflection=vec4(0.0);
  vec3 currentViewPosition=vec3(0.0);
  vec3 currentViewNormal=vec3(0.0,0.0,1.0);
  if(rawDepth<0.999999&&roughness<0.88) {
    currentViewPosition=reconstructViewPosition(vUv,rawDepth);
    currentViewNormal=decodeOctahedral(normalData.xy);
    vec2 ssrPixel=floor(vUv*uResolution);
    vec2 ssrSeed=vec2(ssrHash21(ssrPixel),ssrHash21(ssrPixel+vec2(19.19,73.73)));
    vec3 ssrDirection=sampleGgxReflection(currentViewNormal,normalize(-currentViewPosition),roughness,ssrSeed);
    temporalReflection=traceSSR(vUv,currentViewPosition+currentViewNormal*0.035,
      ssrDirection,roughness);
    if(uHistoryValid==1){
      vec4 worldPosition=uInverseViewMatrix*vec4(currentViewPosition,1.0);
      vec4 previousClip=uPreviousViewProjectionMatrix*worldPosition;
      if(previousClip.w>0.0001){
        vec3 previousNdc=previousClip.xyz/previousClip.w;
        vec2 previousUv=vec2(previousNdc.x*0.5+0.5,0.5-previousNdc.y*0.5);
        if(all(greaterThan(previousUv,vec2(0.002)))&&all(lessThan(previousUv,vec2(0.998)))){
          float previousDepth=texture(uHistoryDepthTexture,previousUv).r;
          float expectedDepth=previousNdc.z*0.5+0.5;
          float depthAgreement=1.0-smoothstep(0.0015,0.018,abs(previousDepth-expectedDepth));
          vec4 history=texture(uHistoryTexture,previousUv);
          float historyWeight=clamp(history.a*depthAgreement*0.88,0.0,0.88);
          if(depthAgreement>0.0&&history.a>0.001){
            temporalReflection=vec4(mix(temporalReflection.rgb,history.rgb,historyWeight),
              max(temporalReflection.a,historyWeight));
          }
        }
      }
    }
    if(temporalReflection.a>0.0){
      vec3 environmentSpecular=texture(uReflectionTexture,vUv).rgb;
      vec3 viewDirection=normalize(-currentViewPosition);
      float dielectricFresnel=0.04+0.96*pow(1.0-max(dot(viewDirection,currentViewNormal),0.0),5.0);
      float reflectionFresnel=mix(dielectricFresnel,1.0,clamp(metallic,0.0,1.0));
      vec3 screenSpecular=temporalReflection.rgb*reflectionFresnel;
      color+=(screenSpecular-environmentSpecular)*temporalReflection.a;
    }
  }
  float occlusion=0.0;
  vec2 offsets[8]=vec2[8](vec2(1,0),vec2(-1,0),vec2(0,1),vec2(0,-1),vec2(0.707,0.707),vec2(-0.707,0.707),vec2(0.707,-0.707),vec2(-0.707,-0.707));
  for(int i=0;i<8;i++) {
    float sampleDepth=linearDepth(texture(uDepthTexture,clamp(vUv+offsets[i]*texel*2.0,vec2(0.001),vec2(0.999))).r);
    float delta=centerDepth-sampleDepth;
    occlusion+=smoothstep(0.035,0.42,delta)*(1.0-smoothstep(1.2,8.0,abs(delta)));
  }
  if(optics.a>0.001&&rawDepth<0.999999){
    vec3 interfacePosition=reconstructViewPosition(vUv,rawDepth);
    vec3 interfaceNormal=decodeOctahedral(normalData.xy);
    vec3 incident=normalize(interfacePosition);
    float ior=clamp(abs(normalData.w),1.0001,2.5);
    float etaIncident=1.0,etaTransmitted=ior;
    if(dot(incident,interfaceNormal)>0.0){
      interfaceNormal=-interfaceNormal;
      etaIncident=ior;
      etaTransmitted=1.0;
    }
    float eta=etaIncident/etaTransmitted;
    float cosIncident=clamp(-dot(incident,interfaceNormal),0.0,1.0);
    float sinTransmittedSquared=eta*eta*(1.0-cosIncident*cosIncident);
    float fresnel=1.0;
    vec2 refractOffset=vec2(0.0);
    if(sinTransmittedSquared<1.0){
      float cosTransmitted=sqrt(max(0.0,1.0-sinTransmittedSquared));
      float rs=(etaIncident*cosIncident-etaTransmitted*cosTransmitted)/
        max(etaIncident*cosIncident+etaTransmitted*cosTransmitted,1e-6);
      float rp=(etaIncident*cosTransmitted-etaTransmitted*cosIncident)/
        max(etaIncident*cosTransmitted+etaTransmitted*cosIncident,1e-6);
      fresnel=clamp(0.5*(rs*rs+rp*rp),0.0,1.0);
      vec3 refractedDirection=refract(incident,interfaceNormal,eta);
      refractOffset=refractedDirection.xy/max(abs(refractedDirection.z),0.08)*
        texel*clamp(centerDepth*0.28,2.0,16.0);
    }
    vec2 refractUv=clamp(vUv+refractOffset,vec2(0.001),vec2(0.999));
    float behindDepth=linearDepth(texture(uDepthTexture,refractUv).r);
    float minimumThickness=max(0.02,centerDepth*0.001);
    for(int attempt=0;attempt<3;attempt++){
      if(behindDepth<=centerDepth+minimumThickness){
        refractOffset*=0.5;
        refractUv=clamp(vUv+refractOffset,vec2(0.001),vec2(0.999));
        behindDepth=linearDepth(texture(uDepthTexture,refractUv).r);
      }
    }
    float pathLength=clamp(behindDepth-centerDepth,0.0,12.0);
    float thicknessConfidence=smoothstep(minimumThickness,max(minimumThickness*2.0,0.035),pathLength);
    vec3 transmittance=exp(-max(optics.rgb,vec3(0.0))*pathLength);
    vec3 refracted=sampleFoggedColor(refractUv)*transmittance+color*(vec3(1.0)-transmittance);
    color=mix(color,refracted,clamp(optics.a*(1.0-fresnel)*thicknessConfidence,0.0,1.0));
  }
  float ao=1.0-(occlusion/8.0)*uPostParams.x;
  vec3 bloom=vec3(0.0);
  vec2 bloomOffsets[8]=vec2[8](vec2(1,0),vec2(-1,0),vec2(0,1),vec2(0,-1),vec2(1,1),vec2(-1,1),vec2(1,-1),vec2(-1,-1));
  for(int i=0;i<8;i++) {
    vec3 sampleValue=sampleFoggedColor(vUv+bloomOffsets[i]*texel*uLensParams.z);
    float luminance=dot(sampleValue,vec3(0.2126,0.7152,0.0722));
    bloom+=sampleValue*smoothstep(uPostParams.w,uPostParams.w+0.25,luminance);
  }
  bloom*=uPostParams.y/8.0;
  float focusDelta=abs(centerDepth-uFocusDistance);
  float blurAmount=clamp((focusDelta-uLensParams.w)/max(uLensParams.w,0.001),0.0,1.0)*uPostParams.z;
  vec3 blurred=sampleFoggedColor(vUv+texel*vec2(2.0,0.0))+sampleFoggedColor(vUv-texel*vec2(2.0,0.0))+sampleFoggedColor(vUv+texel*vec2(0.0,2.0))+sampleFoggedColor(vUv-texel*vec2(0.0,2.0));
  color=mix(color,blurred*0.25,blurAmount);
  color=aces(applyColorGrading((color*ao+bloom)*max(uExposure,0.0001)));
  outColor=vec4(pow(color,vec3(1.0/2.2)),1.0);
  outHistory=temporalReflection;
  outHistoryDepth=rawDepth;
}`;


const HIZ_FRAGMENT = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uSourceTexture;
uniform int uCopyDepth;
uniform int uSourceMip;
layout(location=0) out vec4 outDepth;
void main() {
  if(uCopyDepth==1) {
    float depth=textureLod(uSourceTexture,vUv,0.0).r;
    outDepth=vec4(depth,0.0,0.0,1.0);
    return;
  }
  ivec2 sourceSize=textureSize(uSourceTexture,uSourceMip);
  vec2 texel=1.0/vec2(sourceSize);
  float level=float(uSourceMip);
  vec2 a=vUv+texel*vec2(-0.5,-0.5);
  vec2 b=vUv+texel*vec2( 0.5,-0.5);
  vec2 c=vUv+texel*vec2(-0.5, 0.5);
  vec2 d=vUv+texel*vec2( 0.5, 0.5);
  float minimumDepth=min(min(textureLod(uSourceTexture,a,level).r,textureLod(uSourceTexture,b,level).r),
                         min(textureLod(uSourceTexture,c,level).r,textureLod(uSourceTexture,d,level).r));
  outDepth=vec4(minimumDepth,0.0,0.0,1.0);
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
    this.materialMapArrays = new Map();
    this.defaultMaterialMapArray = null;
    this.materialMapReadFramebuffer = null;
    this.materialMapDrawFramebuffer = null;
    this.whiteTexture = null;
    this.environmentReady = false;
    this.postSettings = { ssaoIntensity: 0.7, bloomIntensity: 0.25, dofIntensity: 0.1, bloomThreshold: 0.76, bloomRadius: 1.6, exposure: 1.0, focusDistance: 12, focusRange: 5.5 };
    this.clusterLightTexture = null;
    this.clusterRangeTexture = null;
    this.clusterIndexTexture = null;
    this.clusterTextureSizes = {
      light: { width: 0, height: 0 },
      range: { width: 0, height: 0 },
      index: { width: 0, height: 0 }
    };
    this.clusterIndexTextureWidth = 0;
    this.clusterTextureScratch = null;
    this.ltcMatrixTexture=null;
    this.ltcAmplitudeTexture=null;
    this.areaLightTexture=null;
    this.areaLightTextureHeight=0;
    this.areaLightDataScratch=null;
    this.reflectionProbeArrayTexture=null;
    this.reflectionProbeArrayHeight=0;
    this.reflectionProbeDataTexture=null;
    this.reflectionProbeDataScratch=null;
    this.reflectionProbeVersion=-1;
    this.reflectionProbeCount=0;
    this.reflectionProbeMaxMip=0;
  }

  async initialize() {
    const gl = this.canvas.getContext("webgl2", {
      alpha: true, antialias: true, depth: true, stencil: false,
      powerPreference: "high-performance", preserveDrawingBuffer: false
    });
    if (!gl) throw new Error("WebGL2 is unavailable on this device.");
    this.gl = gl;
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
      "uMaterialMaps", "uMapParams", "uClusterLightData", "uClusterRangeTexture", "uClusterIndexTexture", "uClusterGrid", "uClusterDepth", "uClusterIndexTextureWidth", "uWaterHeightField", "uWaterFoamField", "uWaterOptics", "uWaterDroplet", "uMaterialIor", "uMaterialExtras", "uReflectionProbePosition", "uReflectionProbeBoundsMin", "uReflectionProbeBoundsMax", "uPlanarReflectionTexture", "uPlanarViewProjection", "uCapturePlane", "uPlanarCaptureMode", "uPlanarReflectionWeight", "uLtcMatrix", "uLtcAmplitude", "uAreaLightData", "uAreaLightCount", "uReflectionProbeArray", "uReflectionProbeData", "uReflectionProbeCount", "uReflectionProbeMaxMip", "uEmissive", "uSurface", "uWeather", "uRadianceCache", "uRadianceCacheParams", "uRadianceCacheOrigin"
    ].map(name => [name, gl.getUniformLocation(program, name)]));
    gl.useProgram(program);
    gl.uniform1i(this.uniforms.uIrradianceMap, 1);
    gl.uniform1i(this.uniforms.uPrefilterMap, 2);
    gl.uniform1i(this.uniforms.uMaterialMaps,3);
    gl.uniform1i(this.uniforms.uClusterLightData,4);
    gl.uniform1i(this.uniforms.uClusterRangeTexture,5);
    gl.uniform1i(this.uniforms.uClusterIndexTexture,6);
    gl.uniform1i(this.uniforms.uWaterHeightField,7);
    gl.uniform1i(this.uniforms.uWaterFoamField,8);
    gl.uniform1i(this.uniforms.uPlanarReflectionTexture,9);
    gl.uniform1i(this.uniforms.uLtcMatrix,10);
    gl.uniform1i(this.uniforms.uLtcAmplitude,11);
    gl.uniform1i(this.uniforms.uAreaLightData,12);
    gl.uniform1i(this.uniforms.uReflectionProbeArray,13);
    gl.uniform1i(this.uniforms.uReflectionProbeData,14);
    gl.uniform1i(this.uniforms.uRadianceCache,15);
    const createClusterTexture = () => {
      const texture=gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D,texture);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
      return texture;
    };
    this.clusterLightTexture=createClusterTexture();
    this.clusterRangeTexture=createClusterTexture();
    this.clusterIndexTexture=createClusterTexture();
    this.waterHeightTexture=gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D,this.waterHeightTexture);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.REPEAT);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.R32F,256,256,0,gl.RED,gl.FLOAT,new Float32Array(256*256));
    this.waterFoamTexture=gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D,this.waterFoamTexture);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.REPEAT);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.R32F,256,256,0,gl.RED,gl.FLOAT,new Float32Array(256*256));
    this.maxClusterTextureSize=gl.getParameter(gl.MAX_TEXTURE_SIZE);
    if(this.maxClusterTextureSize<256) throw new Error("WebGL2 water height field requires a texture size of at least 256.");
    if(gl.getParameter(gl.MAX_COMBINED_TEXTURE_IMAGE_UNITS)<16 ||
       gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS)<16) {
      throw new Error("WebGL2 requires at least sixteen fragment texture units for clustered lighting, water, LTC, reflection probes and radiance cache.");
    }
    if(gl.getParameter(gl.MAX_ARRAY_TEXTURE_LAYERS)<6) throw new Error("WebGL2 requires at least six 2D-array texture layers for reflection probes.");
    this.createRadianceCacheTexture();
    this.createLTCTables();
    this.createReflectionProbeResources();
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
    this.postUniforms = Object.fromEntries(["uSceneTexture","uDepthTexture","uNormalTexture","uReflectionTexture","uOpticsTexture","uHiZTexture","uHiZMaxMip","uHiZScale","uHistoryTexture","uHistoryDepthTexture","uHistoryValid","uInverseViewMatrix","uPreviousViewProjectionMatrix","uResolution","uPostParams","uLensParams","uFocusDistance","uExposure","uColorLift","uColorGamma","uColorGain","uInverseProjectionMatrix","uProjectionMatrix","uFroxelVolume"].map(name=>[name,gl.getUniformLocation(this.postProgram,name)]));
    gl.useProgram(this.postProgram);
    gl.uniform1i(this.postUniforms.uSceneTexture,0);
    gl.uniform1i(this.postUniforms.uDepthTexture,1);
    gl.uniform1i(this.postUniforms.uNormalTexture,2);
    gl.uniform1i(this.postUniforms.uReflectionTexture,3);
    gl.uniform1i(this.postUniforms.uOpticsTexture,4);
    gl.uniform1i(this.postUniforms.uHiZTexture,5);
    gl.uniform1i(this.postUniforms.uHistoryTexture,6);
    gl.uniform1i(this.postUniforms.uHistoryDepthTexture,7);
    gl.uniform1i(this.postUniforms.uFroxelVolume,8);
    gl.useProgram(null);
    this.postVao = gl.createVertexArray();
    this.createPostTargets();
    this.createHiZProgram();
    this.createFroxelProgram();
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

  createRadianceCacheTexture() {
    const gl=this.gl,size=32;
    const maximum=gl.getParameter(gl.MAX_3D_TEXTURE_SIZE);
    if(maximum<size) throw new Error("WebGL2 radiance cache requires MAX_3D_TEXTURE_SIZE of at least 32.");
    this.radianceCacheTexture=gl.createTexture();
    gl.bindTexture(gl.TEXTURE_3D,this.radianceCacheTexture);
    gl.texStorage3D(gl.TEXTURE_3D,1,gl.RGBA16F,size,size,size);
    gl.texParameteri(gl.TEXTURE_3D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D,gl.TEXTURE_WRAP_R,gl.CLAMP_TO_EDGE);
    gl.texSubImage3D(gl.TEXTURE_3D,0,0,0,0,size,size,size,gl.RGBA,gl.HALF_FLOAT,new Uint16Array(size*size*size*4));
    gl.bindTexture(gl.TEXTURE_3D,null);
    this.radianceCacheVersion=-1;
  }

  uploadRadianceCache(scene) {
    const version=scene.radianceCacheVersion??0;
    if(version===this.radianceCacheVersion) return;
    const volume=scene.radianceCacheVolume;
    const size=32,expected=size*size*size*4;
    let half;
    if(volume==null) half=new Uint16Array(expected);
    else {
      if(!(volume instanceof Float32Array)||volume.length!==expected) {
        throw new TypeError("Radiance cache volume must be a 32x32x32 RGBA Float32Array.");
      }
      half=new Uint16Array(expected);
      for(let index=0;index<expected;index++){
        if(!Number.isFinite(volume[index])) throw new TypeError("Radiance cache volume must contain only finite values.");
        if(Math.abs(volume[index])>65504) throw new RangeError("Radiance cache volume exceeds the RGBA16F transport range.");
        half[index]=floatToHalf(volume[index]);
      }
    }
    const gl=this.gl;
    gl.bindTexture(gl.TEXTURE_3D,this.radianceCacheTexture);
    gl.texSubImage3D(gl.TEXTURE_3D,0,0,0,0,size,size,size,gl.RGBA,gl.HALF_FLOAT,half);
    gl.bindTexture(gl.TEXTURE_3D,null);
    this.radianceCacheVersion=version;
  }

  createLTCTables() {
    const gl=this.gl;
    const tables=getLTCTables();
    const createTexture=data=>{
      const texture=gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D,texture);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA16F,LTC_TABLE_SIZE,LTC_TABLE_SIZE,0,gl.RGBA,gl.HALF_FLOAT,data);
      return texture;
    };
    this.ltcMatrixTexture=createTexture(tables.matrix);
    this.ltcAmplitudeTexture=createTexture(tables.amplitude);
    this.areaLightTexture=gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D,this.areaLightTexture);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    this.areaLightTextureHeight=1;
    this.areaLightDataScratch=new Float32Array(4);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA32F,1,1,0,gl.RGBA,gl.FLOAT,this.areaLightDataScratch);
    gl.bindTexture(gl.TEXTURE_2D,null);
  }

  updateAreaLights(scene) {
    const gl=this.gl;
    const lights=Array.isArray(scene.areaLights)?scene.areaLights:[];
    const height=Math.max(1,lights.length*5);
    if(height>this.maxClusterTextureSize){
      throw new RangeError("Area-light texture exceeds WebGL2 MAX_TEXTURE_SIZE; no area lights were silently dropped.");
    }
    const requiredFloats=height*4;
    if(!this.areaLightDataScratch||this.areaLightDataScratch.length!==requiredFloats){
      this.areaLightDataScratch=new Float32Array(requiredFloats);
    }else{
      this.areaLightDataScratch.fill(0);
    }
    for(let index=0;index<lights.length;index++){
      const light=lights[index],base=index*20;
      this.areaLightDataScratch.set([light.position[0],light.position[1],light.position[2],light.intensity],base);
      this.areaLightDataScratch.set([light.halfAxisX[0],light.halfAxisX[1],light.halfAxisX[2],0],base+4);
      this.areaLightDataScratch.set([light.halfAxisY[0],light.halfAxisY[1],light.halfAxisY[2],0],base+8);
      this.areaLightDataScratch.set([light.color[0],light.color[1],light.color[2],0],base+12);
      this.areaLightDataScratch.set([light.twoSided?1:0,0,0,0],base+16);
    }
    gl.activeTexture(gl.TEXTURE12);
    gl.bindTexture(gl.TEXTURE_2D,this.areaLightTexture);
    if(height!==this.areaLightTextureHeight){
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA32F,1,height,0,gl.RGBA,gl.FLOAT,this.areaLightDataScratch);
      this.areaLightTextureHeight=height;
    }else{
      gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,1,height,gl.RGBA,gl.FLOAT,this.areaLightDataScratch);
    }
  }

  bindLtcResources(scene) {
    const gl=this.gl;
    gl.activeTexture(gl.TEXTURE10);
    gl.bindTexture(gl.TEXTURE_2D,this.ltcMatrixTexture);
    gl.activeTexture(gl.TEXTURE11);
    gl.bindTexture(gl.TEXTURE_2D,this.ltcAmplitudeTexture);
    gl.activeTexture(gl.TEXTURE12);
    gl.bindTexture(gl.TEXTURE_2D,this.areaLightTexture);
    gl.uniform1i(this.uniforms.uAreaLightCount,Array.isArray(scene.areaLights)?scene.areaLights.length:0);
  }

  createReflectionProbeResources() {
    const gl=this.gl;
    this.reflectionProbeFallbackTexture=gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D_ARRAY,this.reflectionProbeFallbackTexture);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY,1,gl.RGBA16F,1,1,6);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    const fallback=new Uint16Array(24);
    for(let face=0;face<6;face++) fallback.set([0,0,0,floatToHalf(1)],face*4);
    gl.texSubImage3D(gl.TEXTURE_2D_ARRAY,0,0,0,0,1,1,6,gl.RGBA,gl.HALF_FLOAT,fallback);
    this.reflectionProbeArrayTexture=this.reflectionProbeFallbackTexture;
    this.reflectionProbeArrayHeight=1;
    this.reflectionProbeDataTexture=gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D,this.reflectionProbeDataTexture);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    this.reflectionProbeDataScratch=new Float32Array(4);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA32F,1,1,0,gl.RGBA,gl.FLOAT,this.reflectionProbeDataScratch);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY,null);
    gl.bindTexture(gl.TEXTURE_2D,null);
  }

  uploadReflectionProbeArray(probes) {
    if(!probes.length) return this.reflectionProbeFallbackTexture;
    const gl=this.gl;
    const levels=probes[0].prefiltered;
    const baseSize=levels[0].size;
    const layers=probes.length*6;
    if(layers>gl.getParameter(gl.MAX_ARRAY_TEXTURE_LAYERS)) throw new RangeError("Reflection probe atlas exceeds WebGL2 MAX_ARRAY_TEXTURE_LAYERS; no probes were silently dropped.");
    if(baseSize>this.maxClusterTextureSize) throw new RangeError("Reflection probe cubemap exceeds WebGL2 MAX_TEXTURE_SIZE.");
    const texture=gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D_ARRAY,texture);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY,levels.length,gl.RGBA16F,baseSize,baseSize,layers);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY,gl.TEXTURE_MIN_FILTER,levels.length>1?gl.LINEAR_MIPMAP_LINEAR:gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    for(let mip=0;mip<levels.length;mip++){
      const size=levels[mip].size;
      for(let probeIndex=0;probeIndex<probes.length;probeIndex++){
        for(let face=0;face<6;face++){
          const source=probes[probeIndex].prefiltered[mip].faces[face];
          const half=new Uint16Array(source.length);
          for(let component=0;component<source.length;component++) half[component]=floatToHalf(source[component]);
          const layer=probeIndex*6+face;
          gl.texSubImage3D(gl.TEXTURE_2D_ARRAY,mip,0,0,layer,size,size,1,gl.RGBA,gl.HALF_FLOAT,half);
        }
      }
    }
    gl.bindTexture(gl.TEXTURE_2D_ARRAY,null);
    return texture;
  }

  updateReflectionProbes(scene) {
    const version=scene.reflectionProbeVersion??0;
    if(version===this.reflectionProbeVersion) return;
    const gl=this.gl;
    const probes=Array.isArray(scene.reflectionProbes)?scene.reflectionProbes:[];
    const oldTexture=this.reflectionProbeArrayTexture;
    const nextTexture=this.uploadReflectionProbeArray(probes);
    this.reflectionProbeArrayTexture=nextTexture;
    this.reflectionProbeCount=probes.length;
    this.reflectionProbeMaxMip=probes.length?probes[0].prefiltered.length-1:0;
    const requiredHeight=Math.max(1,probes.length*3);
    const values=new Float32Array(requiredHeight*4);
    for(let index=0;index<probes.length;index++){
      const probe=probes[index],base=index*12;
      values.set([...probe.position,probe.intensity],base);
      values.set([...probe.boundsMin,probe.fadeDistance],base+4);
      values.set([...probe.boundsMax,0],base+8);
    }
    gl.bindTexture(gl.TEXTURE_2D,this.reflectionProbeDataTexture);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA32F,1,requiredHeight,0,gl.RGBA,gl.FLOAT,values);
    this.reflectionProbeDataScratch=values;
    this.reflectionProbeDataHeight=requiredHeight;
    this.reflectionProbeVersion=version;
    if(oldTexture&&oldTexture!==this.reflectionProbeFallbackTexture) gl.deleteTexture(oldTexture);
    gl.bindTexture(gl.TEXTURE_2D,null);
  }

  bindReflectionProbeResources() {
    const gl=this.gl;
    gl.activeTexture(gl.TEXTURE13);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY,this.reflectionProbeArrayTexture||this.reflectionProbeFallbackTexture);
    gl.activeTexture(gl.TEXTURE14);
    gl.bindTexture(gl.TEXTURE_2D,this.reflectionProbeDataTexture);
    gl.uniform1i(this.uniforms.uReflectionProbeCount,this.reflectionProbeCount||0);
    gl.uniform1f(this.uniforms.uReflectionProbeMaxMip,this.reflectionProbeMaxMip||0);
  }

  createPostTargets() {
    const gl = this.gl;
    if (this.postFramebuffer) gl.deleteFramebuffer(this.postFramebuffer);
    if (this.sceneColorTexture) gl.deleteTexture(this.sceneColorTexture);
    if (this.sceneNormalTexture) gl.deleteTexture(this.sceneNormalTexture);
    if (this.sceneReflectionTexture) gl.deleteTexture(this.sceneReflectionTexture);
    if (this.sceneOpticsTexture) gl.deleteTexture(this.sceneOpticsTexture);
    if (this.sceneDepthTexture) gl.deleteTexture(this.sceneDepthTexture);
    if(this.planarFramebuffer) gl.deleteFramebuffer(this.planarFramebuffer);
    if(this.planarReflectionTexture) gl.deleteTexture(this.planarReflectionTexture);
    this.sceneOpticsTexture=null;
    this.planarFramebuffer=gl.createFramebuffer();
    this.planarReflectionTexture=gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D,this.planarReflectionTexture);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA16F,this.canvas.width,this.canvas.height,0,gl.RGBA,gl.HALF_FLOAT,null);
    this.postFramebuffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.postFramebuffer);
    this.sceneColorTexture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.sceneColorTexture);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    this.postColorFormat = gl.RGBA16F;
    gl.texImage2D(gl.TEXTURE_2D,0,this.postColorFormat,this.canvas.width,this.canvas.height,0,gl.RGBA,this.postColorFormat===gl.RGBA16F?gl.HALF_FLOAT:gl.UNSIGNED_BYTE,null);
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,this.sceneColorTexture,0);
    this.sceneNormalTexture=gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D,this.sceneNormalTexture);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA16F,this.canvas.width,this.canvas.height,0,gl.RGBA,gl.HALF_FLOAT,null);
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT1,gl.TEXTURE_2D,this.sceneNormalTexture,0);
    this.sceneReflectionTexture=gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D,this.sceneReflectionTexture);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA16F,this.canvas.width,this.canvas.height,0,gl.RGBA,gl.HALF_FLOAT,null);
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT2,gl.TEXTURE_2D,this.sceneReflectionTexture,0);
    this.sceneOpticsTexture=gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D,this.sceneOpticsTexture);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA16F,this.canvas.width,this.canvas.height,0,gl.RGBA,gl.HALF_FLOAT,null);
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT3,gl.TEXTURE_2D,this.sceneOpticsTexture,0);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0,gl.COLOR_ATTACHMENT1,gl.COLOR_ATTACHMENT2,gl.COLOR_ATTACHMENT3]);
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
    gl.bindFramebuffer(gl.FRAMEBUFFER,this.planarFramebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,this.planarReflectionTexture,0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT1,gl.TEXTURE_2D,this.sceneNormalTexture,0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT2,gl.TEXTURE_2D,this.sceneReflectionTexture,0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT3,gl.TEXTURE_2D,this.sceneOpticsTexture,0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.TEXTURE_2D,this.sceneDepthTexture,0);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0,gl.COLOR_ATTACHMENT1,gl.COLOR_ATTACHMENT2,gl.COLOR_ATTACHMENT3]);
    const planarStatus=gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    if(planarStatus!==gl.FRAMEBUFFER_COMPLETE) throw new Error("WebGL2 planar reflection framebuffer is incomplete: "+planarStatus);
    this.createHiZTargets();
    this.createTemporalTargets();
    this.createFroxelTargets();
  }

  createTemporalTargets() {
    const gl=this.gl;
    if(this.historyFramebuffers) for(const framebuffer of this.historyFramebuffers) gl.deleteFramebuffer(framebuffer);
    if(this.temporalColorTexture) gl.deleteTexture(this.temporalColorTexture);
    for(const texture of this.historyColorTextures||[]) gl.deleteTexture(texture);
    for(const texture of this.historyDepthTextures||[]) gl.deleteTexture(texture);
    this.temporalColorTexture=gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D,this.temporalColorTexture);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA16F,this.canvas.width,this.canvas.height,0,gl.RGBA,gl.HALF_FLOAT,null);
    this.historyColorTextures=Array.from({length:2},()=>{
      const texture=gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D,texture);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA16F,this.canvas.width,this.canvas.height,0,gl.RGBA,gl.HALF_FLOAT,null);
      return texture;
    });
    this.historyDepthTextures=Array.from({length:2},()=>{
      const texture=gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D,texture);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.R32F,this.canvas.width,this.canvas.height,0,gl.RED,gl.FLOAT,null);
      return texture;
    });
    this.historyFramebuffers=Array.from({length:2},(_,index)=>{
      const framebuffer=gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER,framebuffer);
      gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,this.temporalColorTexture,0);
      gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT1,gl.TEXTURE_2D,this.historyColorTextures[index],0);
      gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT2,gl.TEXTURE_2D,this.historyDepthTextures[index],0);
      gl.drawBuffers([gl.COLOR_ATTACHMENT0,gl.COLOR_ATTACHMENT1,gl.COLOR_ATTACHMENT2]);
      const status=gl.checkFramebufferStatus(gl.FRAMEBUFFER);
      if(status!==gl.FRAMEBUFFER_COMPLETE) throw new Error("WebGL2 temporal SSR framebuffer is incomplete: "+status);
      return framebuffer;
    });
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    gl.bindTexture(gl.TEXTURE_2D,null);
    this.historyReadIndex=0;
    this.historyValid=false;
    this.previousViewProjection=new Float32Array(16);
    this.inverseViewScratch=new Float32Array(16);
  }

  createHiZTargets() {
    const gl=this.gl;
    if(this.hiZFramebuffer) gl.deleteFramebuffer(this.hiZFramebuffer);
    if(this.hiZTexture) gl.deleteTexture(this.hiZTexture);
    this.hiZFramebuffer=gl.createFramebuffer();
    this.hiZTexture=gl.createTexture();
    this.hiZWidth=2**Math.ceil(Math.log2(this.canvas.width));
    this.hiZHeight=2**Math.ceil(Math.log2(this.canvas.height));
    this.hiZMipLevels=Math.floor(Math.log2(Math.max(this.hiZWidth,this.hiZHeight)))+1;
    const maximumTextureSize=gl.getParameter(gl.MAX_TEXTURE_SIZE);
    if(this.hiZWidth>maximumTextureSize||this.hiZHeight>maximumTextureSize) throw new RangeError("Hi-Z pyramid exceeds WebGL2 MAX_TEXTURE_SIZE.");
    gl.bindTexture(gl.TEXTURE_2D,this.hiZTexture);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST_MIPMAP_NEAREST);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_BASE_LEVEL,0);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAX_LEVEL,this.hiZMipLevels-1);
    for(let level=0;level<this.hiZMipLevels;level++){
      const width=Math.max(1,this.hiZWidth>>level);
      const height=Math.max(1,this.hiZHeight>>level);
      gl.texImage2D(gl.TEXTURE_2D,level,gl.R32F,width,height,0,gl.RED,gl.FLOAT,null);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER,this.hiZFramebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,this.hiZTexture,0);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
    const status=gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    gl.bindTexture(gl.TEXTURE_2D,null);
    if(status!==gl.FRAMEBUFFER_COMPLETE) throw new Error("WebGL2 Hi-Z framebuffer is incomplete: "+status);
  }

  createHiZProgram() {
    const gl=this.gl;
    const vertex=compileShader(gl,gl.VERTEX_SHADER,POST_VERTEX);
    const fragment=compileShader(gl,gl.FRAGMENT_SHADER,HIZ_FRAGMENT);
    this.hiZProgram=gl.createProgram();
    gl.attachShader(this.hiZProgram,vertex);
    gl.attachShader(this.hiZProgram,fragment);
    gl.linkProgram(this.hiZProgram);
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    if(!gl.getProgramParameter(this.hiZProgram,gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(this.hiZProgram)||"Hi-Z pyramid shader link failed");
    }
    this.hiZUniforms={
      sourceTexture:gl.getUniformLocation(this.hiZProgram,"uSourceTexture"),
      copyDepth:gl.getUniformLocation(this.hiZProgram,"uCopyDepth"),
      sourceMip:gl.getUniformLocation(this.hiZProgram,"uSourceMip")
    };
  }


  createFroxelProgram() {
    const gl=this.gl;
    if(this.froxelProgram) gl.deleteProgram(this.froxelProgram);
    const program=gl.createProgram();
    const vertex=compileShader(gl,gl.VERTEX_SHADER,POST_VERTEX);
    const fragment=compileShader(gl,gl.FRAGMENT_SHADER,FROXEL_FRAGMENT);
    gl.attachShader(program,vertex);
    gl.attachShader(program,fragment);
    gl.linkProgram(program);
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    if(!gl.getProgramParameter(program,gl.LINK_STATUS)){
      const message=gl.getProgramInfoLog(program)||"Froxel shader link failed.";
      gl.deleteProgram(program);
      throw new Error(message);
    }
    this.froxelProgram=program;
    const names=[
      "uCurrentDepth","uPreviousDepth","uPreviousVolume","uPreviousAccumulation",
      "uShadowAtlas","uClusterLightData","uClusterRange","uClusterIndices",
      "uInverseProjection","uInverseView","uViewProjection",
      "uPreviousViewProjection","uPreviousView","uFroxelParams","uClusterParams",
      "uCascadeSplits","uCameraPosition","uLightDirection","uFogColor",
      "uEnvironmentTop","uEnvironmentBottom","uEnvironmentIntensity","uScatteringAlbedo","uShadowTexel",
      "uClusterIndexTextureWidth","uSlice","uHistoryValid"
    ];
    this.froxelUniforms=Object.fromEntries(names.map(name=>[name,gl.getUniformLocation(program,name)]));
    this.froxelUniforms.uShadowViewProjection=gl.getUniformLocation(program,"uShadowViewProjection[0]");
    gl.useProgram(program);
    const samplers=[
      ["uCurrentDepth",0],["uPreviousDepth",1],["uPreviousVolume",2],["uPreviousAccumulation",3],
      ["uShadowAtlas",4],["uClusterLightData",5],["uClusterRange",6],["uClusterIndices",7]
    ];
    for(const [name,unit] of samplers) gl.uniform1i(this.froxelUniforms[name],unit);
    gl.useProgram(null);
  }

  createFroxelTargets() {
    const gl=this.gl;
    const existingTextures=[
      ...(this.froxelVolumeTextures||[]),...(this.froxelAccumulationTextures||[])
    ];
    for(const texture of existingTextures) gl.deleteTexture(texture);
    if(this.froxelFramebuffer) gl.deleteFramebuffer(this.froxelFramebuffer);
    this.froxelWidth=Math.ceil(this.canvas.width/8);
    this.froxelHeight=Math.ceil(this.canvas.height/8);
    this.froxelDepth=64;
    const volumeBytes=this.froxelWidth*this.froxelHeight*this.froxelDepth*8*2;
    const accumulationBytes=this.froxelWidth*this.froxelHeight*8*2;
    const totalBytes=volumeBytes+accumulationBytes;
    if(!Number.isSafeInteger(totalBytes)||totalBytes>256*1024*1024){
      throw new RangeError("Froxel resources exceed the fixed 256 MiB budget; the engine will not silently reduce volume quality.");
    }
    const max3d=gl.getParameter(gl.MAX_3D_TEXTURE_SIZE);
    if(this.froxelWidth>max3d||this.froxelHeight>max3d||this.froxelDepth>max3d){
      throw new RangeError("Froxel volume exceeds WebGL2 MAX_3D_TEXTURE_SIZE.");
    }
    const makeVolume=()=>{
      const texture=gl.createTexture();
      gl.bindTexture(gl.TEXTURE_3D,texture);
      gl.texStorage3D(gl.TEXTURE_3D,1,gl.RGBA16F,this.froxelWidth,this.froxelHeight,this.froxelDepth);
      gl.texParameteri(gl.TEXTURE_3D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_3D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_3D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_3D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_3D,gl.TEXTURE_WRAP_R,gl.CLAMP_TO_EDGE);
      return texture;
    };
    const makeAccumulation=()=>{
      const texture=gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D,texture);
      gl.texStorage2D(gl.TEXTURE_2D,1,gl.RGBA16F,this.froxelWidth,this.froxelHeight);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
      return texture;
    };
    this.froxelVolumeTextures=Array.from({length:2},makeVolume);
    this.froxelAccumulationTextures=Array.from({length:2},makeAccumulation);
    this.froxelFramebuffer=gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER,this.froxelFramebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,this.froxelAccumulationTextures[0],0);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
    const status=gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    if(status!==gl.FRAMEBUFFER_COMPLETE){
      throw new Error("WebGL2 froxel framebuffer is incomplete: "+status);
    }
    this.froxelReadIndex=0;
    this.froxelHistoryValid=false;
    this.froxelPreviousViewMatrix=null;
    this.froxelPreviousViewProjection=new Float32Array(16);
    this.froxelPreviousCameraPosition=null;
  }

  renderFroxelVolume(scene,projection,inverseProjection,viewProjection,viewMatrix,cameraPosition,cascades) {
    const gl=this.gl;
    if(!this.froxelProgram||!this.froxelFramebuffer) return;
    const grid=this.clusteredLighting.grid;
    const depthSlices=this.clusteredLighting.depthSlices;
    if(!Number.isInteger(depthSlices)||depthSlices<1) throw new RangeError("Froxel clustered-light depth slice count is invalid.");
    if(!mat4Invert(this.froxelInverseViewScratch||(this.froxelInverseViewScratch=new Float32Array(16)),viewMatrix)){
      throw new Error("Froxel injection requires an invertible view matrix.");
    }
    const previousView=this.froxelPreviousViewMatrix||viewMatrix;
    const previousViewProjection=this.froxelHistoryValid?this.froxelPreviousViewProjection:viewProjection;
    let translationDelta=Infinity,rotationDelta=Infinity;
    if(this.froxelPreviousCameraPosition&&this.froxelPreviousViewMatrix){
      translationDelta=Math.hypot(
        cameraPosition[0]-this.froxelPreviousCameraPosition[0],
        cameraPosition[1]-this.froxelPreviousCameraPosition[1],
        cameraPosition[2]-this.froxelPreviousCameraPosition[2]
      );
      rotationDelta=0;
      for(const index of [0,1,2,4,5,6,8,9,10]){
        rotationDelta=Math.max(rotationDelta,Math.abs(viewMatrix[index]-this.froxelPreviousViewMatrix[index]));
      }
    }
    let projectionDelta=Infinity;
    if(this.froxelPreviousProjection){
      projectionDelta=0;
      for(let index=0;index<16;index++) projectionDelta=Math.max(projectionDelta,Math.abs(projection[index]-this.froxelPreviousProjection[index]));
    }
    const historyAccepted=this.froxelHistoryValid&&this.historyValid&&translationDelta<8.0&&rotationDelta<0.35&&projectionDelta<0.001;
    const readVolume=this.froxelReadIndex;
    const writeVolume=1-readVolume;
    const readDepth=this.historyDepthTextures[this.historyReadIndex];
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.colorMask(true,true,true,true);
    gl.useProgram(this.froxelProgram);
    gl.bindVertexArray(this.postVao);
    const u=this.froxelUniforms;
    gl.uniformMatrix4fv(u.uInverseProjection,false,inverseProjection);
    gl.uniformMatrix4fv(u.uInverseView,false,this.froxelInverseViewScratch);
    gl.uniformMatrix4fv(u.uViewProjection,false,viewProjection);
    gl.uniformMatrix4fv(u.uPreviousViewProjection,false,previousViewProjection);
    gl.uniformMatrix4fv(u.uPreviousView,false,previousView);
    const packedCascades=new Float32Array(48);
    for(let cascade=0;cascade<3;cascade++) packedCascades.set(cascades.matrices[cascade],cascade*16);
    gl.uniformMatrix4fv(u.uShadowViewProjection,false,packedCascades);
    gl.uniform4f(u.uFroxelParams,0.08,180,Math.max(0,scene.fogDensity??0),historyAccepted?0.88:0);
    gl.uniform4f(u.uClusterParams,grid.tilesX,grid.tilesY,grid.tileSize,depthSlices);
    gl.uniform3f(u.uCascadeSplits,cascades.splits[1],cascades.splits[2],cascades.splits[3]);
    gl.uniform3fv(u.uCameraPosition,cameraPosition);
    const lightDirection=scene.lightDirection||[0,-1,0];
    gl.uniform3f(u.uLightDirection,lightDirection[0],lightDirection[1],lightDirection[2]);
    gl.uniform3fv(u.uFogColor,scene.fogColor||[0.25,0.34,0.37]);
    gl.uniform3fv(u.uEnvironmentTop,scene.environmentTop||[0.2,0.25,0.3]);
    gl.uniform3fv(u.uEnvironmentBottom,scene.environmentBottom||[0.1,0.12,0.14]);
    gl.uniform1f(u.uEnvironmentIntensity,scene.environmentIntensity??1);
    gl.uniform1f(u.uScatteringAlbedo,Math.max(0,Math.min(0.95,scene.fogScatteringAlbedo??0.72)));
    gl.uniform2f(u.uShadowTexel,1/(this.shadowSize*3),1/this.shadowSize);
    gl.uniform1i(u.uClusterIndexTextureWidth,this.clusterIndexTextureWidth);
    gl.uniform1i(u.uHistoryValid,historyAccepted?1:0);
    const bind2d=(unit,texture)=>{
      gl.activeTexture(gl.TEXTURE0+unit);
      gl.bindTexture(gl.TEXTURE_2D,texture);
    };
    bind2d(0,this.sceneDepthTexture);
    bind2d(1,readDepth);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_3D,this.froxelVolumeTextures[readVolume]);
    bind2d(4,this.shadowTexture);
    bind2d(5,this.clusterLightTexture);
    bind2d(6,this.clusterRangeTexture);
    bind2d(7,this.clusterIndexTexture);
    gl.bindFramebuffer(gl.FRAMEBUFFER,this.froxelFramebuffer);
    gl.viewport(0,0,this.froxelWidth,this.froxelHeight);
    let accumulationRead=0,accumulationWrite=1;
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,this.froxelAccumulationTextures[accumulationRead],0);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
    gl.clearBufferfv(gl.COLOR,0,new Float32Array([0,0,0,1]));
    gl.drawBuffers([gl.COLOR_ATTACHMENT0,gl.COLOR_ATTACHMENT1]);
    for(let slice=0;slice<this.froxelDepth;slice++){
      gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,this.froxelAccumulationTextures[accumulationWrite],0);
      gl.framebufferTextureLayer(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT1,this.froxelVolumeTextures[writeVolume],0,slice);
      if(slice===0&&gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE){
        throw new Error("WebGL2 froxel MRT framebuffer is incomplete.");
      }
      bind2d(3,this.froxelAccumulationTextures[accumulationRead]);
      gl.uniform1i(u.uSlice,slice);
      gl.drawArrays(gl.TRIANGLES,0,3);
      const swap=accumulationRead;accumulationRead=accumulationWrite;accumulationWrite=swap;
    }
    gl.bindVertexArray(null);
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    this.froxelReadIndex=writeVolume;
    this.froxelPreviousViewMatrix=new Float32Array(viewMatrix);
    this.froxelPreviousProjection=new Float32Array(projection);
    this.froxelPreviousViewProjection.set(viewProjection);
    this.froxelPreviousCameraPosition=Array.from(cameraPosition);
    this.froxelHistoryValid=true;
  }

  generateHiZPyramid() {
    const gl=this.gl;
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.colorMask(true,true,true,true);
    gl.bindFramebuffer(gl.FRAMEBUFFER,this.hiZFramebuffer);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
    gl.useProgram(this.hiZProgram);
    gl.bindVertexArray(this.postVao);
    gl.activeTexture(gl.TEXTURE0);
    gl.uniform1i(this.hiZUniforms.sourceTexture,0);
    gl.uniform1i(this.hiZUniforms.copyDepth,1);
    gl.uniform1i(this.hiZUniforms.sourceMip,0);
    gl.bindTexture(gl.TEXTURE_2D,this.sceneDepthTexture);
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,this.hiZTexture,0);
    gl.viewport(0,0,this.hiZWidth,this.hiZHeight);
    gl.clearColor(1.0,0.0,0.0,1.0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.viewport(0,0,this.canvas.width,this.canvas.height);
    gl.drawArrays(gl.TRIANGLES,0,3);
    gl.uniform1i(this.hiZUniforms.copyDepth,0);
    gl.bindTexture(gl.TEXTURE_2D,this.hiZTexture);
    for(let level=1;level<this.hiZMipLevels;level++){
      const width=Math.max(1,this.hiZWidth>>level);
      const height=Math.max(1,this.hiZHeight>>level);
      gl.uniform1i(this.hiZUniforms.sourceMip,level-1);
      gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,this.hiZTexture,level);
      gl.viewport(0,0,width,height);
      gl.drawArrays(gl.TRIANGLES,0,3);
    }
    gl.bindVertexArray(null);
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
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

  disposeMaterialMapArrays() {
    for(const resource of this.materialMapArrays.values()) resource.dispose?.();
    this.materialMapArrays.clear();
    this.defaultMaterialMapArray?.dispose?.();
    this.defaultMaterialMapArray=null;
  }

  setMaterialTexture(id, resource) {
    if(!id) return;
    if(resource) this.materialTextures.set(id,resource);
    else this.materialTextures.delete(id);
    this.disposeMaterialMapArrays();
  }

  getMaterialMapArray(material) {
    const roles=["baseColorMap","normalMap","metallicRoughnessMap","emissiveMap","occlusionMap"];
    const ids=roles.map(role=>material?.[role]?.id||material?.[role]||"");
    const key=ids.join("|");
    if(!ids.some(Boolean) && this.defaultMaterialMapArray) return this.defaultMaterialMapArray;
    if(ids.some(Boolean) && this.materialMapArrays.has(key)) return this.materialMapArrays.get(key);
    const gl=this.gl;
    const resources=ids.map(id=>id?this.materialTextures.get(id):null);
    const width=Math.max(1,...resources.filter(Boolean).map(item=>item.width));
    const height=Math.max(1,...resources.filter(Boolean).map(item=>item.height));
    const maxSize=gl.getParameter(gl.MAX_TEXTURE_SIZE);
    if(width>maxSize||height>maxSize) throw new RangeError("Material texture dimensions exceed the WebGL2 texture limit.");
    const levels=Math.floor(Math.log2(Math.max(width,height)))+1;
    const texture=gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D_ARRAY,texture);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY,levels,gl.RGBA8,width,height,5);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY,gl.TEXTURE_WRAP_S,gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY,gl.TEXTURE_WRAP_T,gl.REPEAT);
    const previousRead=gl.getParameter(gl.READ_FRAMEBUFFER_BINDING);
    const previousDraw=gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING);
    const previousViewport=gl.getParameter(gl.VIEWPORT);
    const previousActive=gl.getParameter(gl.ACTIVE_TEXTURE);
    const readFramebuffer=this.materialMapReadFramebuffer||(this.materialMapReadFramebuffer=gl.createFramebuffer());
    const drawFramebuffer=this.materialMapDrawFramebuffer||(this.materialMapDrawFramebuffer=gl.createFramebuffer());
    const defaults=[
      [1,1,1,1],[0.5,0.5,1,1],[1,1,1,1],[1,1,1,1],[1,1,1,1]
    ];
    try {
      for(let layer=0;layer<5;layer++) {
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,drawFramebuffer);
        gl.framebufferTextureLayer(gl.DRAW_FRAMEBUFFER,gl.COLOR_ATTACHMENT0,texture,0,layer);
        gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
        if(gl.checkFramebufferStatus(gl.DRAW_FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE) {
          throw new Error("Material texture array framebuffer is incomplete.");
        }
        if(resources[layer]) {
          const source=resources[layer];
          gl.bindFramebuffer(gl.READ_FRAMEBUFFER,readFramebuffer);
          gl.framebufferTexture2D(gl.READ_FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,source.texture,0);
          gl.readBuffer(gl.COLOR_ATTACHMENT0);
          if(gl.checkFramebufferStatus(gl.READ_FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE) {
            throw new Error("Source material texture framebuffer is incomplete.");
          }
          gl.blitFramebuffer(0,0,source.width,source.height,0,0,width,height,gl.COLOR_BUFFER_BIT,gl.LINEAR);
        } else {
          gl.clearBufferfv(gl.COLOR,0,new Float32Array(defaults[layer]));
        }
      }
      gl.bindTexture(gl.TEXTURE_2D_ARRAY,texture);
      gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
    } catch(error) {
      gl.deleteTexture(texture);
      throw error;
    } finally {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER,previousRead);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,previousDraw);
      gl.viewport(previousViewport[0],previousViewport[1],previousViewport[2],previousViewport[3]);
      gl.activeTexture(previousActive);
    }
    const result={texture,width,height,dispose:()=>gl.deleteTexture(texture)};
    if(ids.some(Boolean)) this.materialMapArrays.set(key,result);
    else this.defaultMaterialMapArray=result;
    return result;
  }

  async uploadTexture(asset) {
    const gl=this.gl;
    if(!gl||!asset.bitmap) throw new Error("Texture bitmap is unavailable.");
    const texture=gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D,texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,gl.RGBA,gl.UNSIGNED_BYTE,asset.bitmap);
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
    if (resource) {
      const version=geometry.version||0;
      if(resource.version!==version){
        const gl=this.gl;
        gl.bindBuffer(gl.ARRAY_BUFFER,resource.buffer);
        gl.bufferSubData(gl.ARRAY_BUFFER,0,geometry.vertices);
        gl.bindBuffer(gl.ARRAY_BUFFER,null);
        resource.version=version;
        resource.count=geometry.count;
      }
      this.usedResources.add(geometry);
      return resource;
    }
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
    resource = { vao, buffer, instanceBuffer, instanceCapacity: initialInstanceBytes, count: geometry.count, topology: geometry.topology, version: geometry.version||0 };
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

  uploadClusterTexture(texture,kind,width,height,internalFormat,format,type,data) {
    const gl=this.gl;
    const size=this.clusterTextureSizes[kind];
    gl.bindTexture(gl.TEXTURE_2D,texture);
    if(size.width!==width||size.height!==height){
      gl.texImage2D(gl.TEXTURE_2D,0,internalFormat,width,height,0,format,type,data);
      size.width=width; size.height=height;
    } else {
      gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,width,height,format,type,data);
    }
  }

  uploadWaterHeightField(scene) {
    const foam=scene.waterSurfaceFoam;
    if(foam!=null){
      if(!(foam instanceof Float32Array)||foam.length!==256*256) throw new TypeError("scene.waterSurfaceFoam must be a 256x256 Float32Array.");
      const gl=this.gl;
      gl.activeTexture(gl.TEXTURE8);
      gl.bindTexture(gl.TEXTURE_2D,this.waterFoamTexture);
      gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,256,256,gl.RED,gl.FLOAT,foam);
    }
    const data=scene.waterSurfaceHeight;
    if(data==null) return;
    if(!(data instanceof Float32Array)||data.length!==256*256) {
      throw new TypeError("scene.waterSurfaceHeight must be a 256x256 Float32Array.");
    }
    const gl=this.gl;
    gl.activeTexture(gl.TEXTURE7);
    gl.bindTexture(gl.TEXTURE_2D,this.waterHeightTexture);
    gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,256,256,gl.RED,gl.FLOAT,data);
  }

  updateClusteredLighting(scene,viewMatrix,projectionMatrix) {
    const gl=this.gl;
    const clustered=buildClusteredLightLists({
      lights:Array.isArray(scene.lights)?scene.lights:[],
      viewMatrix,projectionMatrix,
      width:this.canvas.width,height:this.canvas.height,
      near:0.08,far:180,tileSize:64,depthSlices:24
    });
    const lightCount=Math.max(1,clustered.lightCount);
    if(lightCount>this.maxClusterTextureSize){
      throw new RangeError("Cluster light-data texture exceeds WebGL2 MAX_TEXTURE_SIZE; no lights are silently discarded.");
    }
    const lightData=clustered.lightCount?clustered.lightData:new Float32Array(16);
    const rangeWidth=clustered.grid.tilesX;
    const rangeHeight=clustered.grid.tilesY*clustered.depthSlices;
    if(rangeWidth>this.maxClusterTextureSize||rangeHeight>this.maxClusterTextureSize){
      throw new RangeError("Cluster range texture exceeds WebGL2 MAX_TEXTURE_SIZE; lights will not be silently discarded.");
    }
    const rangeData=new Uint32Array(rangeWidth*rangeHeight*2);
    for(let cluster=0;cluster<clustered.clusterCount;cluster++){
      const offset=cluster*2;
      rangeData[offset]=clustered.clusterOffsets[cluster];
      rangeData[offset+1]=clustered.clusterOffsets[cluster+1]-clustered.clusterOffsets[cluster];
    }
    const indexWidth=Math.min(this.maxClusterTextureSize,Math.max(1,Math.ceil(Math.sqrt(Math.max(1,clustered.totalAssignments)))));
    const indexHeight=Math.max(1,Math.ceil(clustered.totalAssignments/indexWidth));
    if(indexHeight>this.maxClusterTextureSize){
      throw new RangeError("Cluster index texture exceeds WebGL2 MAX_TEXTURE_SIZE; no cluster members were dropped.");
    }
    const indexData=new Uint32Array(indexWidth*indexHeight);
    if(clustered.totalAssignments) indexData.set(clustered.lightIndices);
    this.uploadClusterTexture(this.clusterLightTexture,"light",4,lightCount,gl.RGBA32F,gl.RGBA,gl.FLOAT,lightData);
    this.uploadClusterTexture(this.clusterRangeTexture,"range",rangeWidth,rangeHeight,gl.RG32UI,gl.RG_INTEGER,gl.UNSIGNED_INT,rangeData);
    this.uploadClusterTexture(this.clusterIndexTexture,"index",indexWidth,indexHeight,gl.R32UI,gl.RED_INTEGER,gl.UNSIGNED_INT,indexData);
    this.clusterIndexTextureWidth=indexWidth;
    this.clusteredLighting=clustered;
    return clustered;
  }

  renderPlanarReflectionCapture(scene,colorBatches,viewProjection,viewMatrix,cameraPosition,projection,cascades) {
    const gl=this.gl;
    const planar=scene.planarReflection;
    const camera=scene.planarReflectionCamera;
    this.bindLtcResources(scene);
    this.bindReflectionProbeResources();
    if(!planar?.enabled||!camera) return false;

    gl.bindFramebuffer(gl.FRAMEBUFFER,this.planarFramebuffer);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0,gl.COLOR_ATTACHMENT1,gl.COLOR_ATTACHMENT2,gl.COLOR_ATTACHMENT3]);
    gl.viewport(0,0,this.canvas.width,this.canvas.height);
    gl.clearColor(0,0,0,0);
    gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
    gl.disable(gl.BLEND);
    gl.depthMask(true);
    gl.cullFace(gl.FRONT);
    gl.useProgram(this.program);
    gl.uniformMatrix4fv(this.uniforms.uViewProjection,false,camera.viewProjection);
    gl.uniformMatrix4fv(this.uniforms.uViewMatrix,false,camera.view);
    gl.uniform3fv(this.uniforms.uCameraPosition,camera.position);
    gl.uniformMatrix4fv(this.uniforms.uPlanarViewProjection,false,camera.viewProjection);
    gl.uniform4fv(this.uniforms.uCapturePlane,camera.plane);
    gl.uniform1f(this.uniforms.uPlanarCaptureMode,1);
    gl.uniform1f(this.uniforms.uPlanarReflectionWeight,0);
    gl.activeTexture(gl.TEXTURE9);
    gl.bindTexture(gl.TEXTURE_2D,this.whiteTexture);

    this.updateClusteredLighting(scene,camera.view,projection);
    gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D,this.clusterLightTexture);
    gl.activeTexture(gl.TEXTURE5); gl.bindTexture(gl.TEXTURE_2D,this.clusterRangeTexture);
    gl.activeTexture(gl.TEXTURE6); gl.bindTexture(gl.TEXTURE_2D,this.clusterIndexTexture);
    gl.uniform4i(this.uniforms.uClusterGrid,
      this.clusteredLighting.grid.tilesX,this.clusteredLighting.grid.tilesY,
      this.clusteredLighting.depthSlices,this.clusteredLighting.grid.tileSize);
    gl.uniform3f(this.uniforms.uClusterDepth,this.clusteredLighting.near,this.clusteredLighting.far,
      this.clusteredLighting.depthSlices/Math.log(this.clusteredLighting.far/this.clusteredLighting.near));

    const weather=scene.weather||{};
    for(const batch of colorBatches){
      if(batch.transparent||batch.material?.surfaceModel==="water") continue;
      const resource=this.getResource(batch.geometry);
      this.uploadInstances(resource,batch.instanceData.subarray(0,batch.instanceCount*32));
      const material=batch.material;
      const color=material.color||[1,1,1];
      gl.uniform4f(this.uniforms.uBaseColor,color[0],color[1],color[2],material.opacity??1);
      const materialOptics=resolveMaterialOptics(material);
      gl.uniform4f(this.uniforms.uMaterial,material.metalness||0,material.roughness??0.72,materialOptics.modelCode,material.unlit?1:0);
      const emissive=material.emissiveColor||[0,0,0];
      gl.uniform4f(this.uniforms.uEmissive,emissive[0],emissive[1],emissive[2],material.emissiveIntensity||0);
      gl.uniform4f(this.uniforms.uSurface,material.wetness||0,material.puddleStrength||0,material.rippleStrength||0,
        Math.max(0,Math.min(1,material.reflectionProbeWeight??1)));
      const absorption=material.waterAbsorptionColor||[0.12,0.045,0.018];
      gl.uniform4f(this.uniforms.uWaterOptics,
        Math.max(0,Number(absorption[0])||0),Math.max(0,Number(absorption[1])||0),
        Math.max(0,Number(absorption[2])||0),materialOptics.transmission);
      gl.uniform1f(this.uniforms.uMaterialIor,materialOptics.ior);
      gl.uniform4f(this.uniforms.uMaterialExtras,
        Math.max(0,Math.min(1,Number(material.clearcoat)||0)),
        Math.max(0.045,Math.min(1,Number(material.clearcoatRoughness??0.1))),
        Math.max(0,Math.min(2000,Number(material.thinFilmThickness)||0)),0);
      gl.uniform1f(this.uniforms.uWaterDroplet,material.waterDroplet?1:0);
      const probe=scene.reflectionProbe;
      gl.uniform4f(this.uniforms.uReflectionProbePosition,probe?.position[0]??0,probe?.position[1]??0,probe?.position[2]??0,probe?.intensity??0);
      gl.uniform4f(this.uniforms.uReflectionProbeBoundsMin,probe?.boundsMin[0]??0,probe?.boundsMin[1]??0,probe?.boundsMin[2]??0,probe?1:0);
      gl.uniform4f(this.uniforms.uReflectionProbeBoundsMax,probe?.boundsMax[0]??0,probe?.boundsMax[1]??0,probe?.boundsMax[2]??0,probe?.fadeDistance??1);
      gl.uniform1f(this.uniforms.uPlanarReflectionWeight,0);
      gl.uniform4f(this.uniforms.uWeather,weather.timeSeconds||0,weather.rainIntensity||0,weather.surfaceWetness||0,materialOptics.anisotropy);
      const textureArray=this.getMaterialMapArray(material);
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY,textureArray.texture);
      gl.uniform2f(this.uniforms.uMapParams,material.normalScale??1,material.occlusionStrength??1);
      gl.bindVertexArray(resource.vao);
      gl.drawArraysInstanced(resource.topology==="line-list"?gl.LINES:gl.TRIANGLES,0,resource.count,batch.instanceCount);
      this.drawCalls++;
    }
    gl.bindVertexArray(null);
    gl.cullFace(gl.BACK);
    gl.bindFramebuffer(gl.FRAMEBUFFER,this.postFramebuffer);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0,gl.COLOR_ATTACHMENT1,gl.COLOR_ATTACHMENT2,gl.COLOR_ATTACHMENT3]);
    gl.viewport(0,0,this.canvas.width,this.canvas.height);
    gl.clearColor(0,0,0,0);
    gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
    gl.uniformMatrix4fv(this.uniforms.uViewProjection,false,viewProjection);
    gl.uniformMatrix4fv(this.uniforms.uViewMatrix,false,viewMatrix);
    gl.uniform3fv(this.uniforms.uCameraPosition,cameraPosition);
    gl.uniform1f(this.uniforms.uPlanarCaptureMode,0);
    gl.uniformMatrix4fv(this.uniforms.uPlanarViewProjection,false,camera.viewProjection);
    gl.uniform4fv(this.uniforms.uCapturePlane,camera.plane);

    this.updateClusteredLighting(scene,viewMatrix,projection);
    gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D,this.clusterLightTexture);
    gl.activeTexture(gl.TEXTURE5); gl.bindTexture(gl.TEXTURE_2D,this.clusterRangeTexture);
    gl.activeTexture(gl.TEXTURE6); gl.bindTexture(gl.TEXTURE_2D,this.clusterIndexTexture);
    gl.uniform4i(this.uniforms.uClusterGrid,
      this.clusteredLighting.grid.tilesX,this.clusteredLighting.grid.tilesY,
      this.clusteredLighting.depthSlices,this.clusteredLighting.grid.tileSize);
    gl.uniform3f(this.uniforms.uClusterDepth,this.clusteredLighting.near,this.clusteredLighting.far,
      this.clusteredLighting.depthSlices/Math.log(this.clusteredLighting.far/this.clusteredLighting.near));
    gl.activeTexture(gl.TEXTURE9);
    gl.bindTexture(gl.TEXTURE_2D,this.planarReflectionTexture);
    return true;
  }

  render(scene, viewProjection, cameraPosition, timeSeconds, cascades, visibleObjects = scene.objects, batches = null, postSettings = null, projection = null, inverseProjection = null, viewMatrix = null) {
    const gl = this.gl;
    if (!gl || !this.program) return;
    if (postSettings) this.postSettings = postSettings;
    this.drawCalls = 0;
    const colorBatches = batches?.colorBatches || visibleObjects.map(object => ({
      geometry: object._resolvedGeometry || object.geometry, material: object, objects: [object],
      instanceCount: 1, instanceData: object._fallbackInstanceData || (object._fallbackInstanceData = new Float32Array(32))
    }));
    this.usedResources.clear();
    if(!projection) throw new Error("Clustered lighting requires the current camera projection matrix.");
    this.updateAreaLights(scene);
    this.updateReflectionProbes(scene);
    const cameraViewMatrix=viewMatrix||scene.cameraViewMatrix||this.viewMatrixScratch;
    if(!viewMatrix&&!scene.cameraViewMatrix) mat4LookAt(cameraViewMatrix,cameraPosition,scene.cameraTarget||[0,0.85,0]);
    this.updateClusteredLighting(scene,cameraViewMatrix,projection);
    this.uploadWaterHeightField(scene);
    this.uploadRadianceCache(scene);
    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_2D,this.clusterLightTexture);
    gl.activeTexture(gl.TEXTURE5);
    gl.bindTexture(gl.TEXTURE_2D,this.clusterRangeTexture);
    gl.activeTexture(gl.TEXTURE6);
    gl.bindTexture(gl.TEXTURE_2D,this.clusterIndexTexture);
    gl.activeTexture(gl.TEXTURE7);
    gl.bindTexture(gl.TEXTURE_2D,this.waterHeightTexture);
    gl.activeTexture(gl.TEXTURE8);
    gl.bindTexture(gl.TEXTURE_2D,this.waterFoamTexture);
    gl.uniform4i(this.uniforms.uClusterGrid,
      this.clusteredLighting.grid.tilesX,this.clusteredLighting.grid.tilesY,
      this.clusteredLighting.depthSlices,this.clusteredLighting.grid.tileSize);
    gl.uniform3f(this.uniforms.uClusterDepth,
      this.clusteredLighting.near,this.clusteredLighting.far,
      this.clusteredLighting.depthSlices/Math.log(this.clusteredLighting.far/this.clusteredLighting.near));
    gl.uniform1i(this.uniforms.uClusterIndexTextureWidth,this.clusterIndexTextureWidth);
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
    const activeViewMatrix = cameraViewMatrix;
    gl.uniformMatrix4fv(this.uniforms.uViewMatrix, false, activeViewMatrix);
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
    const cacheOrigin=scene.radianceCacheOrigin||[0,0,0];
    gl.uniform4f(this.uniforms.uRadianceCacheParams,scene.radianceCacheCellSize||1,32,32,32);
    gl.uniform4f(this.uniforms.uRadianceCacheOrigin,cacheOrigin[0]||0,cacheOrigin[1]||0,cacheOrigin[2]||0,scene.radianceCacheVolume instanceof Float32Array?1:0);
    gl.activeTexture(gl.TEXTURE15);
    gl.bindTexture(gl.TEXTURE_3D,this.radianceCacheTexture);
    gl.uniform1f(this.uniforms.uPrefilterMaxMip,this.prefilterMaxMip||0);
    gl.uniformMatrix4fv(this.uniforms.uPlanarViewProjection,false,scene.planarReflectionCamera?.viewProjection||viewProjection);
    gl.uniform4fv(this.uniforms.uCapturePlane,scene.planarReflectionCamera?.plane||new Float32Array([0,1,0,0]));
    gl.uniform1f(this.uniforms.uPlanarCaptureMode,0);
    this.bindLtcResources(scene);
    this.bindReflectionProbeResources();
    this.renderPlanarReflectionCapture(scene,colorBatches,viewProjection,cameraViewMatrix,cameraPosition,projection,cascades);
    this.bindLtcResources(scene);
    this.bindReflectionProbeResources();

    for (const batch of colorBatches) {
      const resource = this.getResource(batch.geometry);
      this.uploadInstances(resource, batch.instanceData.subarray(0, batch.instanceCount * 32));
      const material = batch.material;
      const color = material.color || [1, 1, 1];
      gl.uniform4f(this.uniforms.uBaseColor, color[0], color[1], color[2], material.opacity ?? 1);
      const materialOptics=resolveMaterialOptics(material);
      gl.uniform4f(this.uniforms.uMaterial, material.metalness || 0, material.roughness ?? 0.72, materialOptics.modelCode, material.unlit ? 1 : 0);
      const emissive = material.emissiveColor || [0,0,0];
      gl.uniform4f(this.uniforms.uEmissive, emissive[0], emissive[1], emissive[2], material.emissiveIntensity || 0);
      gl.uniform4f(this.uniforms.uSurface, material.wetness || 0, material.puddleStrength || 0, material.rippleStrength || 0, Math.max(0,Math.min(1,material.reflectionProbeWeight??1)));
      gl.uniform1f(this.uniforms.uPlanarReflectionWeight,scene.planarReflection?.enabled?Math.max(0,Math.min(1,material.planarReflectionWeight??0))*scene.planarReflection.weight:0);
      const absorption=material.waterAbsorptionColor||[0.12,0.045,0.018];
      gl.uniform4f(this.uniforms.uWaterOptics,Math.max(0,Number(absorption[0])||0),Math.max(0,Number(absorption[1])||0),Math.max(0,Number(absorption[2])||0),materialOptics.transmission);
      gl.uniform1f(this.uniforms.uMaterialIor,materialOptics.ior);
      gl.uniform4f(this.uniforms.uMaterialExtras,
        Math.max(0,Math.min(1,Number(material.clearcoat)||0)),
        Math.max(0.045,Math.min(1,Number(material.clearcoatRoughness??0.1))),
        Math.max(0,Math.min(2000,Number(material.thinFilmThickness)||0)),0);
      gl.uniform1f(this.uniforms.uWaterDroplet,material.waterDroplet?1:0);
      const probe=scene.reflectionProbe;
      gl.uniform4f(this.uniforms.uReflectionProbePosition,probe?.position[0]??0,probe?.position[1]??0,probe?.position[2]??0,probe?.intensity??0);
      gl.uniform4f(this.uniforms.uReflectionProbeBoundsMin,probe?.boundsMin[0]??0,probe?.boundsMin[1]??0,probe?.boundsMin[2]??0,probe?1:0);
      gl.uniform4f(this.uniforms.uReflectionProbeBoundsMax,probe?.boundsMax[0]??0,probe?.boundsMax[1]??0,probe?.boundsMax[2]??0,probe?.fadeDistance??1);
      const weather = scene.weather || {};
      gl.uniform4f(this.uniforms.uWeather, weather.timeSeconds || 0, weather.rainIntensity || 0, weather.surfaceWetness || 0, materialOptics.anisotropy);
      const textureArray=this.getMaterialMapArray(material);
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY,textureArray.texture);
      gl.uniform2f(this.uniforms.uMapParams,material.normalScale??1,material.occlusionStrength??1);
      if (batch.transparent) {
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        gl.depthMask(false);
        // Transparent overlays contribute only to HDR color. They must not
        // replace opaque normal/material or environment-reflection MRT data.
        gl.colorMaski(1,false,false,false,false);
        gl.colorMaski(2,false,false,false,false);
        gl.colorMaski(3,false,false,false,false);
      } else {
        gl.disable(gl.BLEND);
        gl.depthMask(true);
        gl.colorMaski(1,true,true,true,true);
        gl.colorMaski(2,true,true,true,true);
        gl.colorMaski(3,true,true,true,true);
      }
      gl.bindVertexArray(resource.vao);
      gl.drawArraysInstanced(resource.topology === "line-list" ? gl.LINES : gl.TRIANGLES, 0, resource.count, batch.instanceCount);
      if (batch.transparent) {
        gl.colorMaski(1,true,true,true,true);
        gl.colorMaski(2,true,true,true,true);
        gl.colorMaski(3,true,true,true,true);
      }
      this.drawCalls++;
    }
    gl.depthMask(true);
    gl.bindVertexArray(null);
    this.generateHiZPyramid();
    if(!projection||!inverseProjection||!activeViewMatrix) throw new Error("Temporal SSR requires current camera matrices.");
    this.renderFroxelVolume(scene,projection,inverseProjection,viewProjection,activeViewMatrix,cameraPosition,cascades);
    if(!mat4Invert(this.inverseViewScratch,activeViewMatrix)) throw new Error("Temporal SSR requires an invertible view matrix.");
    const writeIndex=1-this.historyReadIndex;
    const previousViewProjection=this.historyValid?this.previousViewProjection:viewProjection;
    gl.bindFramebuffer(gl.FRAMEBUFFER,this.historyFramebuffers[writeIndex]);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0,gl.COLOR_ATTACHMENT1,gl.COLOR_ATTACHMENT2]);
    gl.viewport(0,0,this.canvas.width,this.canvas.height);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.useProgram(this.postProgram);
    gl.bindVertexArray(this.postVao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D,this.sceneColorTexture);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D,this.sceneDepthTexture);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D,this.sceneNormalTexture);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D,this.sceneReflectionTexture);
    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_2D,this.sceneOpticsTexture);
    gl.activeTexture(gl.TEXTURE5);
    gl.bindTexture(gl.TEXTURE_2D,this.hiZTexture);
    gl.activeTexture(gl.TEXTURE6);
    gl.bindTexture(gl.TEXTURE_2D,this.historyColorTextures[this.historyReadIndex]);
    gl.activeTexture(gl.TEXTURE7);
    gl.bindTexture(gl.TEXTURE_2D,this.historyDepthTextures[this.historyReadIndex]);
    gl.activeTexture(gl.TEXTURE8);
    gl.bindTexture(gl.TEXTURE_3D,this.froxelVolumeTextures[this.froxelReadIndex]);
    gl.uniform1i(this.postUniforms.uFroxelVolume,8);
    gl.uniform1i(this.postUniforms.uHiZMaxMip,this.hiZMipLevels-1);
    gl.uniform2f(this.postUniforms.uHiZScale,this.canvas.width/this.hiZWidth,this.canvas.height/this.hiZHeight);
    gl.uniform1i(this.postUniforms.uHistoryValid,this.historyValid?1:0);
    gl.uniformMatrix4fv(this.postUniforms.uInverseViewMatrix,false,this.inverseViewScratch);
    gl.uniformMatrix4fv(this.postUniforms.uPreviousViewProjectionMatrix,false,previousViewProjection);
    gl.uniformMatrix4fv(this.postUniforms.uInverseProjectionMatrix,false,inverseProjection);
    gl.uniformMatrix4fv(this.postUniforms.uProjectionMatrix,false,projection);
    gl.uniform1i(this.postUniforms.uSceneTexture,0);
    gl.uniform1i(this.postUniforms.uDepthTexture,1);
    gl.uniform2f(this.postUniforms.uResolution,this.canvas.width,this.canvas.height);
    gl.uniform4f(this.postUniforms.uPostParams,
      this.postSettings.ssaoIntensity,this.postSettings.bloomIntensity,
      this.postSettings.dofIntensity,this.postSettings.bloomThreshold);
    gl.uniform4f(this.postUniforms.uLensParams,0.08,180,
      this.postSettings.bloomRadius,this.postSettings.focusRange);
    gl.uniform1f(this.postUniforms.uFocusDistance,this.postSettings.focusDistance);
    gl.uniform1f(this.postUniforms.uExposure,this.postSettings.exposure??1.0);
    const grading=this.postSettings.colorGrading||{};
    const lift=grading.lift||[0,0,0],gamma=grading.gamma||[1,1,1],gain=grading.gain||[1,1,1];
    gl.uniform4f(this.postUniforms.uColorLift,lift[0],lift[1],lift[2],grading.saturation??1);
    gl.uniform4f(this.postUniforms.uColorGamma,gamma[0],gamma[1],gamma[2],grading.contrast??1);
    gl.uniform4f(this.postUniforms.uColorGain,gain[0],gain[1],gain[2],grading.temperature??0);
    gl.drawArrays(gl.TRIANGLES,0,3);
    gl.bindVertexArray(null);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER,this.historyFramebuffers[writeIndex]);
    gl.readBuffer(gl.COLOR_ATTACHMENT0);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,null);
    gl.blitFramebuffer(0,0,this.canvas.width,this.canvas.height,0,0,this.canvas.width,this.canvas.height,gl.COLOR_BUFFER_BIT,gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    this.historyReadIndex=writeIndex;
    this.historyValid=true;
    this.previousViewProjection.set(viewProjection);
    gl.enable(gl.DEPTH_TEST);
    for (const [geometry, resource] of this.resources) {
      if (!this.usedResources.has(geometry)) {
        gl.deleteBuffer(resource.buffer);
        gl.deleteBuffer(resource.instanceBuffer);
        gl.deleteVertexArray(resource.vao);
        this.resources.delete(geometry);
      }
    }
  }

  dispose() {
    if (!this.gl) return;
    for (const resource of this.resources.values()) {
      this.gl.deleteBuffer(resource.buffer);
      this.gl.deleteBuffer(resource.instanceBuffer);
      this.gl.deleteVertexArray(resource.vao);
    }
    this.resources.clear();
    if(this.clusterLightTexture) this.gl.deleteTexture(this.clusterLightTexture);
    if(this.clusterRangeTexture) this.gl.deleteTexture(this.clusterRangeTexture);
    if(this.clusterIndexTexture) this.gl.deleteTexture(this.clusterIndexTexture);
    if(this.waterHeightTexture) this.gl.deleteTexture(this.waterHeightTexture);
    if(this.waterFoamTexture) this.gl.deleteTexture(this.waterFoamTexture);
    if(this.radianceCacheTexture) this.gl.deleteTexture(this.radianceCacheTexture);
    if(this.ltcMatrixTexture) this.gl.deleteTexture(this.ltcMatrixTexture);
    if(this.ltcAmplitudeTexture) this.gl.deleteTexture(this.ltcAmplitudeTexture);
    if(this.areaLightTexture) this.gl.deleteTexture(this.areaLightTexture);
    if(this.reflectionProbeArrayTexture&&this.reflectionProbeArrayTexture!==this.reflectionProbeFallbackTexture) this.gl.deleteTexture(this.reflectionProbeArrayTexture);
    if(this.reflectionProbeFallbackTexture) this.gl.deleteTexture(this.reflectionProbeFallbackTexture);
    if(this.reflectionProbeDataTexture) this.gl.deleteTexture(this.reflectionProbeDataTexture);
    for(const texture of this.froxelVolumeTextures||[]) this.gl.deleteTexture(texture);
    for(const texture of this.froxelAccumulationTextures||[]) this.gl.deleteTexture(texture);
    if(this.froxelFramebuffer) this.gl.deleteFramebuffer(this.froxelFramebuffer);
    if(this.froxelProgram) this.gl.deleteProgram(this.froxelProgram);
    if (this.shadowTexture) this.gl.deleteTexture(this.shadowTexture);
    if(this.irradianceTexture) this.gl.deleteTexture(this.irradianceTexture);
    if(this.prefilterTexture) this.gl.deleteTexture(this.prefilterTexture);
    if(this.postFramebuffer) this.gl.deleteFramebuffer(this.postFramebuffer);
    for(const framebuffer of this.historyFramebuffers||[]) this.gl.deleteFramebuffer(framebuffer);
    if(this.hiZFramebuffer) this.gl.deleteFramebuffer(this.hiZFramebuffer);
    if(this.hiZTexture) this.gl.deleteTexture(this.hiZTexture);
    if(this.hiZProgram) this.gl.deleteProgram(this.hiZProgram);
    if(this.sceneColorTexture) this.gl.deleteTexture(this.sceneColorTexture);
    if(this.sceneNormalTexture) this.gl.deleteTexture(this.sceneNormalTexture);
    if(this.sceneReflectionTexture) this.gl.deleteTexture(this.sceneReflectionTexture);
    if(this.sceneOpticsTexture) this.gl.deleteTexture(this.sceneOpticsTexture);
    if(this.planarFramebuffer) this.gl.deleteFramebuffer(this.planarFramebuffer);
    if(this.planarReflectionTexture) this.gl.deleteTexture(this.planarReflectionTexture);
    if(this.temporalColorTexture) this.gl.deleteTexture(this.temporalColorTexture);
    for(const texture of this.historyColorTextures||[]) this.gl.deleteTexture(texture);
    for(const texture of this.historyDepthTextures||[]) this.gl.deleteTexture(texture);
    if(this.sceneDepthTexture) this.gl.deleteTexture(this.sceneDepthTexture);
    if(this.postProgram) this.gl.deleteProgram(this.postProgram);
    if(this.postVao) this.gl.deleteVertexArray(this.postVao);
    if(this.whiteTexture) this.gl.deleteTexture(this.whiteTexture);
    for(const resource of this.materialTextures.values()) resource.dispose?.();
    this.materialTextures.clear();
    this.disposeMaterialMapArrays();
    if(this.materialMapReadFramebuffer) this.gl.deleteFramebuffer(this.materialMapReadFramebuffer);
    if(this.materialMapDrawFramebuffer) this.gl.deleteFramebuffer(this.materialMapDrawFramebuffer);
    if (this.shadowFramebuffer) this.gl.deleteFramebuffer(this.shadowFramebuffer);
    if (this.shadowProgram) this.gl.deleteProgram(this.shadowProgram);
    if (this.program) this.gl.deleteProgram(this.program);
    this.program = null;
    this.gl = null;
  }
}
