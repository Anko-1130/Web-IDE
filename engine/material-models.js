export const SURFACE_MODEL_STANDARD="standard";
export const SURFACE_MODEL_WOOD="wood";
export const SURFACE_MODEL_METAL="metal";
export const SURFACE_MODEL_GLASS="glass";
export const SURFACE_MODEL_WATER="water";

const SURFACE_MODEL_CODES=Object.freeze({
  [SURFACE_MODEL_STANDARD]:0,
  [SURFACE_MODEL_WOOD]:1,
  [SURFACE_MODEL_METAL]:4,
  [SURFACE_MODEL_GLASS]:2,
  [SURFACE_MODEL_WATER]:3
});

function bounded(value,min,max,fallback,label){
  if(value===undefined||value===null)return fallback;
  const number=Number(value);
  if(!Number.isFinite(number))throw new TypeError(label+" must be a finite number.");
  return Math.max(min,Math.min(max,number));
}

export function normalizeSurfaceModel(value){
  if(value===undefined||value===null||value==="")return SURFACE_MODEL_STANDARD;
  if(Object.prototype.hasOwnProperty.call(SURFACE_MODEL_CODES,value))return value;
  throw new RangeError("Unsupported material surface model: "+String(value));
}

export function surfaceModelCode(value){
  return SURFACE_MODEL_CODES[normalizeSurfaceModel(value)];
}

export function resolveMaterialOptics(material={}){
  const model=normalizeSurfaceModel(material.surfaceModel);
  const waterDroplet=material.waterDroplet===true;
  return {
    model,
    modelCode:SURFACE_MODEL_CODES[model],
    ior:bounded(material.ior,1.0001,2.5,waterDroplet||model===SURFACE_MODEL_WATER?1.333:1.5,"material.ior"),
    transmission:bounded(material.transmission,0,1,waterDroplet||model===SURFACE_MODEL_WATER?1:0,"material.transmission"),
    anisotropy:bounded(material.anisotropy,0,0.95,model===SURFACE_MODEL_WOOD?0.72:model===SURFACE_MODEL_METAL?0.2:0,"material.anisotropy")
  };
}

/** Exact unpolarized dielectric Fresnel reflectance for an air/material interface. */
export function fresnelDielectric(cosIncident,ior){
  const cosine=bounded(cosIncident,0,1,1,"cosIncident");
  const index=bounded(ior,1,2.5,1.5,"ior");
  const sinTransmittedSquared=(1-cosine*cosine)/(index*index);
  if(sinTransmittedSquared>=1)return 1;
  const cosTransmitted=Math.sqrt(Math.max(0,1-sinTransmittedSquared));
  const rs=(cosine-index*cosTransmitted)/(cosine+index*cosTransmitted);
  const rp=(index*cosine-cosTransmitted)/(index*cosine+cosTransmitted);
  return Math.max(0,Math.min(1,0.5*(rs*rs+rp*rp)));
}

export function beerLambertTransmittance(absorption,distance){
  if(!absorption||absorption.length<3||![absorption[0],absorption[1],absorption[2],distance].every(Number.isFinite)){
    throw new TypeError("Beer-Lambert absorption requires three finite coefficients and a finite distance.");
  }
  if(distance<0)throw new RangeError("Optical path length cannot be negative.");
  return [
    Math.exp(-Math.max(0,absorption[0])*distance),
    Math.exp(-Math.max(0,absorption[1])*distance),
    Math.exp(-Math.max(0,absorption[2])*distance)
  ];
}

/** Anisotropic GGX NDF in the local tangent frame. */
export function distributionAnisotropicGGX(normal,halfVector,tangent,bitangent,roughness,anisotropy){
  const vectors=[normal,halfVector,tangent,bitangent];
  if(vectors.some(vector=>!vector||vector.length<3||!vector.slice(0,3).every(Number.isFinite))){
    throw new TypeError("Anisotropic GGX vectors must be finite 3D vectors.");
  }
  const r=bounded(roughness,0.045,1,0.5,"roughness");
  const a=bounded(anisotropy,0,0.95,0,"anisotropy");
  if(a===0){
    const ndh=Math.max(0,normal[0]*halfVector[0]+normal[1]*halfVector[1]+normal[2]*halfVector[2]);
    const alpha=r*r,alpha2=alpha*alpha,d=ndh*ndh*(alpha2-1)+1;
    return alpha2/(Math.PI*d*d);
  }
  const aspect=Math.sqrt(1-0.9*a);
  const alpha=r*r,ax=Math.max(0.001,alpha/aspect),ay=Math.max(0.001,alpha*aspect);
  const dot=(u,v)=>u[0]*v[0]+u[1]*v[1]+u[2]*v[2];
  const ht=dot(halfVector,tangent),hb=dot(halfVector,bitangent),hn=Math.max(0,dot(halfVector,normal));
  const q=ht*ht/(ax*ax)+hb*hb/(ay*ay)+hn*hn;
  return 1/(Math.PI*ax*ay*q*q);
}


/**
 * Unpolarized coherent thin-film reflectance for an air / dielectric-film /
 * dielectric-substrate stack. Wavelengths are evaluated independently in RGB.
 * Thickness is in nanometres; the result is spectral reflectance, not display RGB.
 */
export function thinFilmReflectance(cosIncident,thicknessNm,filmIor=1.38,substrateIor=1.5){
  const cosine=bounded(cosIncident,0,1,1,"cosIncident");
  const thickness=bounded(thicknessNm,0,2000,0,"thicknessNm");
  const nf=bounded(filmIor,1.0001,2.5,1.38,"filmIor");
  const ns=bounded(substrateIor,1.0001,2.5,1.5,"substrateIor");
  const sinFilmSquared=(1-cosine*cosine)/(nf*nf);
  if(sinFilmSquared>=1)return [1,1,1];
  const cosFilm=Math.sqrt(Math.max(0,1-sinFilmSquared));
  const sinSubstrateSquared=(1-cosine*cosine)/(ns*ns);
  const cosSubstrate=Math.sqrt(Math.max(0,1-sinSubstrateSquared));
  const reflectance=(wavelength)=>{
    const rs01=(cosine-nf*cosFilm)/(cosine+nf*cosFilm);
    const rp01=(nf*cosine-cosFilm)/(nf*cosine+cosFilm);
    const rs12=(nf*cosFilm-ns*cosSubstrate)/(nf*cosFilm+ns*cosSubstrate);
    const rp12=(ns*cosFilm-nf*cosSubstrate)/(ns*cosFilm+nf*cosSubstrate);
    const phase=4*Math.PI*nf*thickness*cosFilm/wavelength;
    const c=Math.cos(phase);
    const intensity=(r01,r12)=>{
      const product=r01*r12;
      const denominator=1+2*product*c+product*product;
      return Math.max(0,Math.min(1,(r01*r01+r12*r12+2*product*c)/Math.max(denominator,1e-12)));
    };
    return 0.5*(intensity(rs01,rs12)+intensity(rp01,rp12));
  };
  return [reflectance(650),reflectance(510),reflectance(475)];
}
