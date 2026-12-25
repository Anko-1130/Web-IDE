/**
 * Deterministic rain simulation feeding one instanced transparent GPU batch.
 * Particle state is CPU-simulated; geometry, transforms, blending and rasterization
 * are GPU-rendered. This is deliberately not described as a GPU-compute solver.
 */
export const RAIN_PARTICLE_COUNT = 2048;
export const RAIN_FIELD_RADIUS = 24;
export const RAIN_TOP = 14;
export const RAIN_BOTTOM = -5;

function xorshift32(state) {
  let value = state >>> 0;
  value ^= value << 13;
  value ^= value >>> 17;
  value ^= value << 5;
  return value >>> 0;
}

export class RainSystem {
  constructor(geometry, options = {}) {
    if (!geometry?.vertices || !geometry.count) throw new TypeError("RainSystem requires valid streak geometry.");
    const count = options.count ?? RAIN_PARTICLE_COUNT;
    if (!Number.isInteger(count) || count < 1 || count > 8192) {
      throw new RangeError("Rain particle count must be an integer in [1, 8192].");
    }
    this.geometry = geometry;
    this.count = count;
    if (options.seed !== undefined && !Number.isInteger(options.seed)) {
      throw new TypeError("Rain seed must be an integer.");
    }
    this.seed = (options.seed ?? 0x51f15e) >>> 0;
    this.randomState = this.seed || 1;
    this.offsets = new Float32Array(count * 4); // local x, local y, local z, fall speed
    this.lengths = new Float32Array(count);
    this.objects = new Array(count);
    this.impactEvents = [];
    this.elapsed = 0;
    this.surfaceWetness = 0;
    const initialWeather = [options.rainIntensity ?? 0.72, options.windX ?? 1.15, options.windZ ?? 0.35];
    if (!initialWeather.every(Number.isFinite)) throw new TypeError("Initial rain intensity and wind must be finite numbers.");
    this.rainIntensity = Math.max(0, Math.min(1, initialWeather[0]));
    this.windX = Math.max(-18, Math.min(18, initialWeather[1]));
    this.windZ = Math.max(-18, Math.min(18, initialWeather[2]));
    this.material = Object.freeze({
      color: [0.62, 0.75, 0.88],
      metalness: 0,
      roughness: 0.42,
      opacity: 0.34 * this.rainIntensity,
      unlit: true,
      instanceBatchGroup: "weather-rain",
      castShadow: false
    });

    for (let index = 0; index < count; index++) {
      const x = this.random();
      const y = this.random();
      const z = this.random();
      const speed = 10.5 + this.random() * 5.5;
      const length = 0.18 + this.random() * 0.34;
      const offset = index * 4;
      this.offsets[offset] = (x * 2 - 1) * RAIN_FIELD_RADIUS;
      this.offsets[offset + 1] = RAIN_BOTTOM + y * (RAIN_TOP - RAIN_BOTTOM);
      this.offsets[offset + 2] = (z * 2 - 1) * RAIN_FIELD_RADIUS;
      this.offsets[offset + 3] = speed;
      this.lengths[index] = length;
      this.objects[index] = {
        name: "Rain streak",
        geometry,
        position: [0, 0, 0],
        scale: [0.009, length, 0.009],
        rotationY: 0,
        rotationZ: 0,
        color: this.material.color,
        metalness: this.material.metalness,
        roughness: this.material.roughness,
        opacity: this.material.opacity,
        unlit: this.material.unlit,
        instanceBatchGroup: this.material.instanceBatchGroup,
        castShadow: false
      };
    }
  }

  random() {
    this.randomState = xorshift32(this.randomState);
    return this.randomState / 0x100000000;
  }

  setWeather({ rainIntensity = this.rainIntensity, windX = this.windX, windZ = this.windZ } = {}) {
    if (![rainIntensity, windX, windZ].every(Number.isFinite)) {
      throw new TypeError("Rain intensity and wind components must be finite numbers.");
    }
    this.rainIntensity = Math.max(0, Math.min(1, rainIntensity));
    const opacity = 0.34 * this.rainIntensity;
    for (const particle of this.objects) particle.opacity = opacity;
    this.windX = Math.max(-18, Math.min(18, windX));
    this.windZ = Math.max(-18, Math.min(18, windZ));
  }

  update(deltaSeconds, cameraPosition, surfaceSampler = null) {
    if (!Number.isFinite(deltaSeconds) || deltaSeconds < 0) {
      throw new RangeError("Rain delta time must be a finite non-negative number.");
    }
    if (!cameraPosition || cameraPosition.length < 3 ||
        ![cameraPosition[0], cameraPosition[1], cameraPosition[2]].every(Number.isFinite)) {
      throw new TypeError("Rain simulation requires a finite camera position.");
    }

    if(surfaceSampler!==null&&typeof surfaceSampler!=="function") {
      throw new TypeError("Rain surfaceSampler must be a function or null.");
    }

    // Bound a single integration step after tab suspension; particle wrapping
    // remains deterministic and no enormous catch-up step can explode positions.
    const dt = Math.min(deltaSeconds, 0.1);
    this.impactEvents.length = 0;
    this.elapsed += dt;
    const intensity = this.rainIntensity;
    const lower = RAIN_BOTTOM;
    const span = RAIN_TOP - RAIN_BOTTOM;
    const windX = this.windX * intensity;
    const windZ = this.windZ * intensity;
    const fallSpeedScale = 0.72 + intensity * 0.28;
    const previousCamera=this.previousCameraPosition||cameraPosition;
    const cameraDiscontinuity=Math.hypot(
      cameraPosition[0]-previousCamera[0],
      cameraPosition[1]-previousCamera[1],
      cameraPosition[2]-previousCamera[2]
    )>8.0;

    for (let index = 0; intensity > 0 && index < this.count; index++) {
      const offset = index * 4;
      const previousX=previousCamera[0]+this.offsets[offset];
      const previousY=previousCamera[1]+this.offsets[offset+1];
      const previousZ=previousCamera[2]+this.offsets[offset+2];
      let x = this.offsets[offset] + windX * dt;
      let y = this.offsets[offset + 1] - this.offsets[offset + 3] * fallSpeedScale * dt;
      let z = this.offsets[offset + 2] + windZ * dt;
      const worldX=cameraPosition[0]+x;
      const worldY=cameraPosition[1]+y;
      const worldZ=cameraPosition[2]+z;
      const surfaceY=surfaceSampler?surfaceSampler(worldX,worldZ):null;
      if(surfaceY!==null&&(!Number.isFinite(surfaceY))) {
        throw new TypeError("Rain surfaceSampler must return a finite height or null.");
      }
      const crossedSurface=!cameraDiscontinuity&&surfaceY!==null&&previousY>surfaceY&&worldY<=surfaceY;
      if(crossedSurface) {
        const t=Math.max(0,Math.min(1,(previousY-surfaceY)/Math.max(previousY-worldY,1e-8)));
        this.impactEvents.push({
          x:previousX+(worldX-previousX)*t,
          z:previousZ+(worldZ-previousZ)*t,
          impulse:-(0.58+this.random()*0.3),
          radius:0.18+this.random()*0.14,
          surface:"water"
        });
        y+=span;
        x=(this.random()*2-1)*RAIN_FIELD_RADIUS;
        z=(this.random()*2-1)*RAIN_FIELD_RADIUS;
      } else {
        // Keep particles alive until they reach the sampled surface even when
        // the camera is high above it; the camera-relative field bottom must
        // not recycle them before a real water collision can be observed.
        const surfaceRelativeBottom=surfaceY===null?lower:Math.min(lower,surfaceY-cameraPosition[1]-1);
        if(y<surfaceRelativeBottom) {
          if(surfaceSampler===null) {
            this.impactEvents.push({
              x:worldX,z:worldZ,
              impulse:-(0.58+this.random()*0.3),
              radius:0.18+this.random()*0.14
            });
          }
          y+=span;
          x=(this.random()*2-1)*RAIN_FIELD_RADIUS;
          z=(this.random()*2-1)*RAIN_FIELD_RADIUS;
        }
      }
      if (x > RAIN_FIELD_RADIUS) x -= RAIN_FIELD_RADIUS * 2;
      else if (x < -RAIN_FIELD_RADIUS) x += RAIN_FIELD_RADIUS * 2;
      if (z > RAIN_FIELD_RADIUS) z -= RAIN_FIELD_RADIUS * 2;
      else if (z < -RAIN_FIELD_RADIUS) z += RAIN_FIELD_RADIUS * 2;
      this.offsets[offset] = x;
      this.offsets[offset + 1] = y;
      this.offsets[offset + 2] = z;

      const particle = this.objects[index];
      particle.position[0] = cameraPosition[0] + x;
      particle.position[1] = cameraPosition[1] + y;
      particle.position[2] = cameraPosition[2] + z;
      particle.rotationZ = -Math.atan2(windX, this.offsets[offset + 3] * fallSpeedScale) * 0.82;
    }

    this.previousCameraPosition=Array.from(cameraPosition);

    // Integrate rain accumulation and natural drainage/evaporation separately
    // from the visual particle rate. It modifies material response, not quality.
    const wetGain = 0.075 * intensity;
    const drying = 0.006 + this.surfaceWetness * 0.012;
    this.surfaceWetness = Math.max(0, Math.min(1, this.surfaceWetness + (wetGain - drying) * dt));
    return this.surfaceWetness;
  }

  consumeImpactEvents() {
    const events=this.impactEvents.slice();
    this.impactEvents.length=0;
    return events;
  }

  getState() {
    return {
      elapsed: this.elapsed,
      count: this.count,
      rainIntensity: this.rainIntensity,
      windX: this.windX,
      windZ: this.windZ,
      surfaceWetness: this.surfaceWetness
    };
  }
}
