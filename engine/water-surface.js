/**
 * Deterministic periodic shallow-water height-field for rain impacts.
 *
 * The solver is CPU-side so both WebGPU and WebGL2 backends receive identical
 * simulation state. Rendering samples the same R32F field in both shaders.
 * This is a linear damped shallow-water wave approximation, not a full
 * nonlinear Navier-Stokes / free-surface fluid solver.
 */
export const WATER_FIELD_SIZE = 256;
export const WATER_WORLD_SIZE = 64;
export const WATER_FIELD_CELL_SIZE = WATER_WORLD_SIZE / WATER_FIELD_SIZE;
export const WATER_FIXED_STEP = 1 / 60;

const finite = Number.isFinite;
const wrap = (value, size) => { let wrapped = value % size; if (wrapped < 0) wrapped += size; return wrapped >= size ? 0 : wrapped; };

function samplePeriodicBilinear(field,size,x,y) {
  const px=wrap(x,size),py=wrap(y,size);
  const x0=Math.floor(px),y0=Math.floor(py);
  const x1=(x0+1)%size,y1=(y0+1)%size;
  const tx=px-x0,ty=py-y0;
  const top=field[y0*size+x0]*(1-tx)+field[y0*size+x1]*tx;
  const bottom=field[y1*size+x0]*(1-tx)+field[y1*size+x1]*tx;
  return top*(1-ty)+bottom*ty;
}

function xorshift32(state) {
  let value = state >>> 0;
  value ^= value << 13;
  value ^= value >>> 17;
  value ^= value << 5;
  return value >>> 0;
}

function validatePositive(value, label, maximum = Infinity) {
  if (!finite(value) || value <= 0 || value > maximum) {
    throw new RangeError(label + " must be finite, positive and no greater than " + maximum + ".");
  }
}

export class WaterSurfaceSimulation {
  constructor(options = {}) {
    const size = options.size ?? WATER_FIELD_SIZE;
    const worldSize = options.worldSize ?? WATER_WORLD_SIZE;
    const fixedStep = options.fixedStep ?? WATER_FIXED_STEP;
    const waveSpeed = options.waveSpeed ?? 2.5;
    const damping = options.damping ?? 1.4;
    const impactRate = options.impactRate ?? 180;
    const seed = options.seed ?? 0x2f6e2b1;

    if (!Number.isInteger(size) || size < 32 || size > 1024 || (size & (size - 1)) !== 0) {
      throw new RangeError("Water field size must be a power of two in [32, 1024].");
    }
    validatePositive(worldSize, "worldSize");
    validatePositive(fixedStep, "fixedStep", 0.05);
    validatePositive(waveSpeed, "waveSpeed");
    if (!finite(damping) || damping < 0) throw new RangeError("damping must be finite and non-negative.");
    if (!finite(impactRate) || impactRate < 0 || impactRate > 2000) {
      throw new RangeError("impactRate must be finite and in [0, 2000].");
    }
    if (!Number.isInteger(seed)) throw new TypeError("seed must be an integer.");

    const cellSize = worldSize / size;
    // Explicit 2-D wave solver stability bound: c * dt / dx <= 1 / sqrt(2).
    if (waveSpeed * fixedStep / cellSize > Math.SQRT1_2) {
      throw new RangeError("waveSpeed and fixedStep violate the 2-D wave solver CFL stability bound.");
    }

    this.size = size;
    this.worldSize = worldSize;
    this.cellSize = cellSize;
    this.fixedStep = fixedStep;
    this.waveSpeed = waveSpeed;
    this.damping = damping;
    this.impactRate = impactRate;
    this.seed = seed >>> 0;
    this.randomState = this.seed || 1;
    this.height = new Float32Array(size * size);
    this.velocity = new Float32Array(size * size);
    this.nextHeight = new Float32Array(size * size);
    this.nextVelocity = new Float32Array(size * size);
    this.flowX = new Float32Array(size * size);
    this.flowZ = new Float32Array(size * size);
    this.nextFlowX = new Float32Array(size * size);
    this.nextFlowZ = new Float32Array(size * size);
    this.foam = new Float32Array(size * size);
    this.nextFoam = new Float32Array(size * size);
    this.pendingSplashEvents = [];
    this.splashSequence = 0;
    this.elapsed = 0;
    this.accumulator = 0;
    this.rainImpactAccumulator = 0;
    this.totalImpacts = 0;
    this.cachedEnergy = 0;
    this.windX = 0;
    this.windZ = 0;
  }

  random() {
    this.randomState = xorshift32(this.randomState);
    return this.randomState / 0x100000000;
  }

  addImpact(worldX, worldZ, impulse = -0.85, radius = 0.38) {
    if (![worldX, worldZ, impulse, radius].every(finite)) {
      throw new TypeError("Water impact coordinates, impulse and radius must be finite.");
    }
    if (impulse === 0) return false;
    validatePositive(radius, "impact radius", this.worldSize * 0.25);
    const centerX = wrap((worldX / this.worldSize + 0.5) * this.size, this.size);
    const centerY = wrap((worldZ / this.worldSize + 0.5) * this.size, this.size);
    const radiusCells = Math.max(1, Math.ceil(radius / this.cellSize));
    const sigma = Math.max(0.65, radiusCells * 0.42);
    const inverseVariance = 1 / (2 * sigma * sigma);

    for (let dz = -radiusCells; dz <= radiusCells; dz++) {
      for (let dx = -radiusCells; dx <= radiusCells; dx++) {
        const distanceSquared = dx * dx + dz * dz;
        if (distanceSquared > radiusCells * radiusCells) continue;
        const weight = Math.exp(-distanceSquared * inverseVariance);
        const x = wrap(Math.round(centerX) + dx, this.size);
        const y = wrap(Math.round(centerY) + dz, this.size);
        const index = y * this.size + x;
        const previousVelocity=this.velocity[index];
        const nextVelocity=previousVelocity+impulse*weight;
        this.velocity[index]=nextVelocity;
        const storedVelocity=this.velocity[index];
        this.cachedEnergy+=storedVelocity*storedVelocity-previousVelocity*previousVelocity;
        this.foam[index] = Math.min(1, this.foam[index] + Math.min(1, Math.abs(impulse) * weight * 0.34));
      }
    }
    this.pendingSplashEvents.push({
      id:++this.splashSequence,
      x:worldX,
      z:worldZ,
      impulse,
      radius,
      age:0,
      lifetime:0.42 + Math.min(0.22, Math.abs(impulse) * 0.12)
    });
    if(this.pendingSplashEvents.length>512) this.pendingSplashEvents.splice(0,this.pendingSplashEvents.length-512);
    this.totalImpacts++;
    return true;
  }

  injectRainImpacts(deltaSeconds, rainIntensity) {
    this.rainImpactAccumulator += rainIntensity * this.impactRate * deltaSeconds;
    const count = Math.floor(this.rainImpactAccumulator);
    this.rainImpactAccumulator -= count;
    for (let i = 0; i < count; i++) {
      const x = (this.random() - 0.5) * this.worldSize;
      const z = (this.random() - 0.5) * this.worldSize;
      const impulse = -(0.62 + this.random() * 0.28);
      const radius = 0.28 + this.random() * 0.18;
      this.addImpact(x, z, impulse, radius);
    }
  }

  step(dt) {
    const size = this.size;
    const height = this.height;
    const velocity = this.velocity;
    const nextHeight = this.nextHeight;
    const nextVelocity = this.nextVelocity;
    const flowX = this.flowX;
    const flowZ = this.flowZ;
    const nextFlowX = this.nextFlowX;
    const nextFlowZ = this.nextFlowZ;
    const foam = this.foam;
    const nextFoam = this.nextFoam;
    const c2 = this.waveSpeed * this.waveSpeed;
    const inverseCellSquared = 1 / (this.cellSize * this.cellSize);
    const damping = this.damping;
    const flowDamping=Math.exp(-Math.max(0.04,damping*0.32)*dt);
    const foamDecay=Math.exp(-1.15*dt);
    const maximumFlow=this.waveSpeed*1.5;
    const maximumFlowSquared=maximumFlow*maximumFlow;
    let nextEnergy=0;
    for (let y = 0; y < size; y++) {
      const row = y * size;
      const northRow = (y === 0 ? size - 1 : y - 1) * size;
      const southRow = (y + 1 === size ? 0 : y + 1) * size;
      for (let x = 0; x < size; x++) {
        const index = row + x;
        const west = row + (x === 0 ? size - 1 : x - 1);
        const east = row + (x + 1 === size ? 0 : x + 1);
        const laplacian = height[west] + height[east] +
          height[northRow + x] + height[southRow + x] - 4 * height[index];
        const acceleration = c2 * laplacian * inverseCellSquared - damping * velocity[index];
        const nextSpeed = velocity[index] + acceleration * dt;
        const nextValue = height[index] + nextSpeed * dt;
        const gradientX=(height[east]-height[west])/(2*this.cellSize);
        const gradientZ=(height[southRow+x]-height[northRow+x])/(2*this.cellSize);
        let nextSurfaceFlowX=(flowX[index]-c2*gradientX*dt)*flowDamping;
        let nextSurfaceFlowZ=(flowZ[index]-c2*gradientZ*dt)*flowDamping;
        const flowLength=Math.hypot(nextSurfaceFlowX,nextSurfaceFlowZ);
        if(flowLength>maximumFlow){
          const scale=maximumFlow/flowLength;
          nextSurfaceFlowX*=scale;
          nextSurfaceFlowZ*=scale;
        }
        const backtraceX=x-(nextSurfaceFlowX+this.windX)*dt/this.cellSize;
        const backtraceZ=y-(nextSurfaceFlowZ+this.windZ)*dt/this.cellSize;
        const advectedFoam=samplePeriodicBilinear(foam,size,backtraceX,backtraceZ);
        const foamNeighbours = foam[west] + foam[east] + foam[northRow + x] + foam[southRow + x];
        const foamDiffusion = (foamNeighbours - 4 * foam[index]) * 0.075;
        const crestFoam = Math.min(0.12, Math.abs(laplacian) * 0.018 + Math.abs(nextSpeed) * 0.0015);
        const nextFoamValue = Math.max(0, Math.min(1,
          advectedFoam * foamDecay + crestFoam * dt + foamDiffusion * dt
        ));
        if (!finite(nextSpeed) || !finite(nextValue) || !finite(nextFoamValue)) {
          throw new RangeError("Water surface solver became non-finite at cell "+index+
            " (speed="+nextSpeed+", height="+nextValue+", foam="+nextFoamValue+
            ", advectedFoam="+advectedFoam+", backtrace="+backtraceX+","+backtraceZ+");");
        }
        nextVelocity[index] = nextSpeed;
        nextHeight[index] = nextValue;
        const storedSpeed=nextVelocity[index];
        const storedHeight=nextHeight[index];
        if(!finite(storedSpeed)||!finite(storedHeight)){
          throw new RangeError("Water surface Float32 storage exceeded its finite range.");
        }
        nextEnergy+=storedSpeed*storedSpeed+c2*storedHeight*storedHeight*inverseCellSquared;
        nextFlowX[index]=nextSurfaceFlowX;
        nextFlowZ[index]=nextSurfaceFlowZ;
        nextFoam[index] = nextFoamValue;
      }
    }
    this.height = nextHeight;
    this.velocity = nextVelocity;
    this.flowX=nextFlowX;
    this.flowZ=nextFlowZ;
    this.foam = nextFoam;
    this.nextHeight = height;
    this.nextVelocity = velocity;
    this.nextFlowX=flowX;
    this.nextFlowZ=flowZ;
    this.nextFoam = foam;
    this.cachedEnergy=nextEnergy;
    this.elapsed += dt;
  }

  update(deltaSeconds, weather = {}, rainImpactEvents = null) {
    if (!finite(deltaSeconds) || deltaSeconds < 0 || deltaSeconds > 0.5) {
      throw new RangeError("Water deltaSeconds must be finite and in [0, 0.5].");
    }
    const rainIntensity = weather.rainIntensity ?? 0;
    if (!finite(rainIntensity) || rainIntensity < 0 || rainIntensity > 1) {
      throw new RangeError("rainIntensity must be finite and in [0, 1].");
    }
    const windX = weather.windX ?? 0;
    const windZ = weather.windZ ?? 0;
    if (!finite(windX) || !finite(windZ)) throw new TypeError("Wind components must be finite.");
    if(Math.abs(windX)>18||Math.abs(windZ)>18) throw new RangeError("Water wind components must be within the rain system range [-18, 18].");
    this.windX=windX;
    this.windZ=windZ;
    if(rainImpactEvents!==null&&!Array.isArray(rainImpactEvents)) {
      throw new TypeError("rainImpactEvents must be an array or null.");
    }
    if(rainImpactEvents?.length) {
      for(const impact of rainImpactEvents) {
        if(!impact||!finite(impact.x)||!finite(impact.z)) {
          throw new TypeError("Rain impact events require finite world-space x/z coordinates.");
        }
        this.addImpact(impact.x,impact.z,impact.impulse??-0.76,impact.radius??0.24);
      }
    } else {
      this.injectRainImpacts(deltaSeconds,rainIntensity);
    }
    for(const event of this.pendingSplashEvents) event.age += deltaSeconds;
    this.pendingSplashEvents=this.pendingSplashEvents.filter(event=>event.age<event.lifetime);
    this.accumulator += deltaSeconds;
    let steps = 0;
    while (this.accumulator + 1e-12 >= this.fixedStep) {
      this.step(this.fixedStep);
      this.accumulator -= this.fixedStep;
      steps++;
    }
    return {
      elapsed: this.elapsed,
      steps,
      impacts: this.totalImpacts,
      activeEnergy: this.cachedEnergy,
      pendingSplashCount:this.pendingSplashEvents.length,
      windX,
      windZ
    };
  }

  consumeSplashEvents() {
    const events=this.pendingSplashEvents.slice();
    this.pendingSplashEvents.length=0;
    return events;
  }

  sampleFoamAt(worldX,worldZ) {
    if(!finite(worldX)||!finite(worldZ)) throw new TypeError("Foam sample coordinates must be finite.");
    const x=wrap(Math.floor((worldX/this.worldSize+0.5)*this.size),this.size);
    const y=wrap(Math.floor((worldZ/this.worldSize+0.5)*this.size),this.size);
    return this.foam[y*this.size+x];
  }

  energy() {
    let total = 0;
    for (let i = 0; i < this.height.length; i++) {
      total += this.velocity[i] * this.velocity[i] +
        this.waveSpeed * this.waveSpeed * this.height[i] * this.height[i] /
        (this.cellSize * this.cellSize);
    }
    return total;
  }

  getHeightAt(worldX, worldZ) {
    if (!finite(worldX) || !finite(worldZ)) {
      throw new TypeError("Water sample coordinates must be finite.");
    }
    const x = wrap((worldX / this.worldSize + 0.5) * this.size, this.size);
    const y = wrap((worldZ / this.worldSize + 0.5) * this.size, this.size);
    const x0 = Math.floor(x), y0 = Math.floor(y);
    const x1 = (x0 + 1) % this.size, y1 = (y0 + 1) % this.size;
    const tx = x - x0, ty = y - y0;
    const h00 = this.height[y0 * this.size + x0];
    const h10 = this.height[y0 * this.size + x1];
    const h01 = this.height[y1 * this.size + x0];
    const h11 = this.height[y1 * this.size + x1];
    return (h00 * (1 - tx) + h10 * tx) * (1 - ty) +
      (h01 * (1 - tx) + h11 * tx) * ty;
  }

  clear() {
    this.height.fill(0);
    this.velocity.fill(0);
    this.nextHeight.fill(0);
    this.nextVelocity.fill(0);
    this.flowX.fill(0);
    this.flowZ.fill(0);
    this.nextFlowX.fill(0);
    this.nextFlowZ.fill(0);
    this.foam.fill(0);
    this.nextFoam.fill(0);
    this.pendingSplashEvents.length=0;
    this.accumulator = 0;
    this.rainImpactAccumulator = 0;
    this.totalImpacts = 0;
    this.cachedEnergy = 0;
    this.windX=0;
    this.windZ=0;
    this.elapsed = 0;
  }
}
