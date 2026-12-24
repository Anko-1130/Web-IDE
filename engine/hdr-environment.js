const PI = Math.PI;
const TAU = PI * 2;

function yieldToBrowser() {
  return new Promise(resolve => setTimeout(resolve, 0));
}

function decodeRadianceHeader(bytes) {
  let cursor = 0;
  const readLine = () => {
    const start = cursor;
    while (cursor < bytes.length && bytes[cursor] !== 10) cursor++;
    const line = new TextDecoder().decode(bytes.subarray(start, cursor)).replace(/\r$/, "");
    cursor++;
    return line;
  };
  let first = readLine();
  if (!first.startsWith("#?")) throw new Error("Not a Radiance HDR image.");
  const header = [];
  while (cursor < bytes.length) {
    const line = readLine();
    if (!line) break;
    header.push(line);
  }
  let resolution = readLine().trim().match(/^([+-])Y\s+(\d+)\s+([+-])X\s+(\d+)$/);
  if (!resolution) throw new Error("Unsupported Radiance HDR resolution line.");
  return {
    cursor, header, width: Number(resolution[4]), height: Number(resolution[2]),
    ySign: resolution[1], xSign: resolution[3]
  };
}

const MAX_HDR_PIXELS = 8_388_608;

function validateHDRDimensions(header) {
  const { width, height } = header;
  if (!width || !height || width > 16384 || height > 16384 || width * height > MAX_HDR_PIXELS) {
    throw new Error("HDR dimensions exceed the safe decode budget (maximum 8.4 megapixels).");
  }
}

function decodeRadianceScanline(bytes, header, y, cursor, scanline, rgbe) {
  const width = header.width;
  const rle = width >= 8 && width <= 32767 &&
    cursor + 4 <= bytes.length &&
    bytes[cursor] === 2 && bytes[cursor + 1] === 2 &&
    (bytes[cursor + 2] & 0x80) === 0 &&
    ((bytes[cursor + 2] << 8) | bytes[cursor + 3]) === width;
  if (rle) {
    cursor += 4;
    for (let channel = 0; channel < 4; channel++) {
      let x = 0;
      while (x < width) {
        if (cursor >= bytes.length) throw new Error("Radiance HDR RLE scanline is truncated.");
        const count = bytes[cursor++];
        if (count > 128) {
          const run = count - 128;
          if (cursor >= bytes.length) throw new Error("Radiance HDR RLE run is truncated.");
          const value = bytes[cursor++];
          if (!run || x + run > width) throw new Error("Corrupt Radiance HDR RLE run.");
          for (let i = 0; i < run; i++) scanline[(x + i) * 4 + channel] = value;
          x += run;
        } else {
          const run = count;
          if (!run || x + run > width || cursor + run > bytes.length) {
            throw new Error("Corrupt Radiance HDR literal run.");
          }
          for (let i = 0; i < run; i++) scanline[(x + i) * 4 + channel] = bytes[cursor++];
          x += run;
        }
      }
    }
  } else {
    const required = width * 4;
    if (cursor + required > bytes.length) throw new Error("Radiance HDR pixel data is truncated.");
    scanline.set(bytes.subarray(cursor, cursor + required));
    cursor += required;
  }

  const destinationY = header.ySign === "-" ? y : header.height - 1 - y;
  const rowOffset = destinationY * width * 4;
  for (let x = 0; x < width; x++) {
    const destinationX = header.xSign === "+" ? x : width - 1 - x;
    const source = x * 4;
    const destination = rowOffset + destinationX * 4;
    rgbe[destination] = scanline[source];
    rgbe[destination + 1] = scanline[source + 1];
    rgbe[destination + 2] = scanline[source + 2];
    rgbe[destination + 3] = scanline[source + 3];
  }
  return cursor;
}

function convertRGBEToFloat(header, rgbe) {
  const data = new Float32Array(header.width * header.height * 3);
  for (let index = 0, output = 0; index < rgbe.length; index += 4, output += 3) {
    const exponent = rgbe[index + 3];
    if (!exponent) continue;
    const scale = Math.pow(2, exponent - 136);
    data[output] = rgbe[index] * scale;
    data[output + 1] = rgbe[index + 1] * scale;
    data[output + 2] = rgbe[index + 2] * scale;
  }
  return {
    width: header.width,
    height: header.height,
    data,
    encoding: "linear-rgb-float32",
    header: header.header
  };
}

export function parseRadianceHDR(buffer) {
  const bytes = new Uint8Array(buffer);
  const header = decodeRadianceHeader(bytes);
  validateHDRDimensions(header);
  const rgbe = new Uint8Array(header.width * header.height * 4);
  const scanline = new Uint8Array(header.width * 4);
  let cursor = header.cursor;
  for (let y = 0; y < header.height; y++) {
    cursor = decodeRadianceScanline(bytes, header, y, cursor, scanline, rgbe);
  }
  return convertRGBEToFloat(header, rgbe);
}

export async function parseRadianceHDRAsync(buffer, options = {}) {
  const bytes = new Uint8Array(buffer);
  const header = decodeRadianceHeader(bytes);
  validateHDRDimensions(header);
  const rgbe = new Uint8Array(header.width * header.height * 4);
  const scanline = new Uint8Array(header.width * 4);
  const yieldRows = Math.max(1, options.yieldRows ?? 16);
  let cursor = header.cursor;
  for (let y = 0; y < header.height; y++) {
    if (options.signal?.aborted) throw new DOMException("Aborted", "AbortError");
    cursor = decodeRadianceScanline(bytes, header, y, cursor, scanline, rgbe);
    if ((y + 1) % yieldRows === 0) await yieldToBrowser();
  }
  if (options.signal?.aborted) throw new DOMException("Aborted", "AbortError");
  return convertRGBEToFloat(header, rgbe);
}

function directionForFace(face, u, v) {
  const x = u * 2 - 1;
  const y = v * 2 - 1;
  const vectors = [
    [1, -y, -x], [-1, -y, x], [x, 1, y],
    [x, -1, -y], [x, -y, 1], [-x, -y, -1]
  ];
  const vector = vectors[face];
  const length = Math.hypot(...vector) || 1;
  return vector.map(value => value / length);
}

function sampleEquirectangular(hdr, direction) {
  const u = Math.atan2(direction[2], direction[0]) / TAU + 0.5;
  const v = Math.acos(Math.max(-1, Math.min(1, direction[1]))) / PI;
  const x = (u * hdr.width) % hdr.width;
  const y = Math.max(0, Math.min(hdr.height - 1, v * (hdr.height - 1)));
  const x0 = Math.floor(x), x1 = (x0 + 1) % hdr.width;
  const y0 = Math.floor(y), y1 = Math.min(hdr.height - 1, y0 + 1);
  const tx = x - x0, ty = y - y0;
  const result = [0, 0, 0];
  for (let channel = 0; channel < 3; channel++) {
    const a = hdr.data[(y0 * hdr.width + x0) * 3 + channel];
    const b = hdr.data[(y0 * hdr.width + x1) * 3 + channel];
    const c = hdr.data[(y1 * hdr.width + x0) * 3 + channel];
    const d = hdr.data[(y1 * hdr.width + x1) * 3 + channel];
    result[channel] = (a + (b - a) * tx) * (1 - ty) + (c + (d - c) * tx) * ty;
  }
  return result;
}

function radicalInverseVdC(bits) {
  bits = (bits << 16) | (bits >>> 16);
  bits = ((bits & 0x55555555) << 1) | ((bits & 0xAAAAAAAA) >>> 1);
  bits = ((bits & 0x33333333) << 2) | ((bits & 0xCCCCCCCC) >>> 2);
  bits = ((bits & 0x0F0F0F0F) << 4) | ((bits & 0xF0F0F0F0) >>> 4);
  bits = ((bits & 0x00FF00FF) << 8) | ((bits & 0xFF00FF00) >>> 8);
  return bits * 2.3283064365386963e-10;
}

function hammersley(index, count) {
  return [index / count, radicalInverseVdC(index)];
}

function tangentBasis(normal) {
  const up = Math.abs(normal[1]) < 0.999 ? [0, 1, 0] : [1, 0, 0];
  const tangent = [
    up[1] * normal[2] - up[2] * normal[1],
    up[2] * normal[0] - up[0] * normal[2],
    up[0] * normal[1] - up[1] * normal[0]
  ];
  const length = Math.hypot(...tangent) || 1;
  for (let i = 0; i < 3; i++) tangent[i] /= length;
  const bitangent = [
    normal[1] * tangent[2] - normal[2] * tangent[1],
    normal[2] * tangent[0] - normal[0] * tangent[2],
    normal[0] * tangent[1] - normal[1] * tangent[0]
  ];
  return { tangent, bitangent };
}

function localToWorld(local, basis) {
  const value = [
    basis.tangent[0] * local[0] + basis.bitangent[0] * local[1] + basis.normal[0] * local[2],
    basis.tangent[1] * local[0] + basis.bitangent[1] * local[1] + basis.normal[1] * local[2],
    basis.tangent[2] * local[0] + basis.bitangent[2] * local[1] + basis.normal[2] * local[2]
  ];
  const length = Math.hypot(...value) || 1;
  return value.map(component => component / length);
}

function integrateDiffuse(hdr, normal, samples) {
  const basis = { ...tangentBasis(normal), normal };
  const output = [0, 0, 0];
  for (let index = 0; index < samples; index++) {
    const xi = hammersley(index, samples);
    const phi = TAU * xi[0];
    const cosTheta = Math.sqrt(1 - xi[1]);
    const sinTheta = Math.sqrt(xi[1]);
    const direction = localToWorld([Math.cos(phi) * sinTheta, Math.sin(phi) * sinTheta, cosTheta], basis);
    const color = sampleEquirectangular(hdr, direction);
    for (let channel = 0; channel < 3; channel++) output[channel] += color[channel] * PI / samples;
  }
  return output;
}

function importanceSampleGGX(xi, normal, roughness, basis) {
  const alpha = roughness * roughness;
  const phi = TAU * xi[0];
  const cosTheta = Math.sqrt((1 - xi[1]) / (1 + (alpha * alpha - 1) * xi[1]));
  const sinTheta = Math.sqrt(Math.max(0, 1 - cosTheta * cosTheta));
  const half = localToWorld([Math.cos(phi) * sinTheta, Math.sin(phi) * sinTheta, cosTheta], basis);
  const dotVH = Math.max(0, normal[0] * half[0] + normal[1] * half[1] + normal[2] * half[2]);
  return [
    2 * dotVH * half[0] - normal[0],
    2 * dotVH * half[1] - normal[1],
    2 * dotVH * half[2] - normal[2]
  ];
}

function integrateSpecular(hdr, normal, roughness, samples) {
  if (roughness < 0.001) return sampleEquirectangular(hdr, normal);
  const basis = { ...tangentBasis(normal), normal };
  const output = [0, 0, 0];
  let weight = 0;
  for (let index = 0; index < samples; index++) {
    const xi = hammersley(index, samples);
    const light = importanceSampleGGX(xi, normal, roughness, basis);
    const ndl = Math.max(0, normal[0] * light[0] + normal[1] * light[1] + normal[2] * light[2]);
    if (ndl <= 0) continue;
    const color = sampleEquirectangular(hdr, light);
    for (let channel = 0; channel < 3; channel++) output[channel] += color[channel] * ndl;
    weight += ndl;
  }
  return output.map(value => value / Math.max(weight, 1e-5));
}

/** Builds cubemap faces, diffuse irradiance and GGX roughness mips incrementally. */
export async function prefilterRadianceHDR(hdr, options = {}) {
  const environmentSize = options.environmentSize ?? 128;
  const irradianceSize = options.irradianceSize ?? 16;
  const prefilterSize = options.prefilterSize ?? 64;
  const diffuseSamples = options.diffuseSamples ?? 48;
  const specularSamples = options.specularSamples ?? 48;
  const signal = options.signal;
  const makeFace = async (size, sampler) => {
    const faces = [];
    for (let face = 0; face < 6; face++) {
      const data = new Float32Array(size * size * 4);
      for (let y = 0; y < size; y++) {
        if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
        for (let x = 0; x < size; x++) {
          const direction = directionForFace(face, (x + 0.5) / size, (y + 0.5) / size);
          const color = sampler(direction, x, y, face);
          const offset = (y * size + x) * 4;
          data[offset] = color[0]; data[offset + 1] = color[1]; data[offset + 2] = color[2]; data[offset + 3] = 1;
        }
        if ((y & 7) === 7) await yieldToBrowser();
      }
      faces.push(data);
    }
    return faces;
  };

  const environment = await makeFace(environmentSize, direction => sampleEquirectangular(hdr, direction));
  const irradiance = await makeFace(irradianceSize, direction => integrateDiffuse(hdr, direction, diffuseSamples));
  const mipCount = Math.floor(Math.log2(prefilterSize)) + 1;
  const prefiltered = [];
  for (let mip = 0; mip < mipCount; mip++) {
    const size = Math.max(1, prefilterSize >> mip);
    const roughness = mip / Math.max(1, mipCount - 1);
    const faces = await makeFace(size, direction => integrateSpecular(hdr, direction, roughness, specularSamples));
    prefiltered.push({ size, roughness, faces });
  }
  return { environment: { size: environmentSize, faces: environment }, irradiance: { size: irradianceSize, faces: irradiance }, prefiltered, encoding: "rgba32float-linear" };
}

export async function loadRadianceHDR(url, options = {}) {
  const response = await fetch(url, { mode: "cors", credentials: "omit", signal: options.signal });
  if (!response.ok) throw new Error("HDR fetch failed (" + response.status + "): " + url);
  const hdr = await parseRadianceHDRAsync(await response.arrayBuffer(), { signal: options.signal });
  return { hdr, ibl: await prefilterRadianceHDR(hdr, options) };
}
