/** Geometry is stored as interleaved position.xyz + normal.xyz float data. */
function packTriangles(faces) {
  const data = [];
  for (const face of faces) {
    const [normal, vertices] = face;
    for (const vertex of vertices) data.push(...vertex, ...normal);
  }
  let boundsRadiusSquared = 0;
  for (let index = 0; index < data.length; index += 6) {
    boundsRadiusSquared = Math.max(boundsRadiusSquared, data[index] ** 2 + data[index + 1] ** 2 + data[index + 2] ** 2);
  }
  return { vertices: new Float32Array(data), count: data.length / 6, topology: "triangle-list", boundsRadius: Math.sqrt(boundsRadiusSquared) };
}

export function createCube() {
  const faces = [
    [[0, 0, 1], [[-1,-1,1],[1,-1,1],[1,1,1],[-1,-1,1],[1,1,1],[-1,1,1]]],
    [[0, 0,-1], [[1,-1,-1],[-1,-1,-1],[-1,1,-1],[1,-1,-1],[-1,1,-1],[1,1,-1]]],
    [[1, 0, 0], [[1,-1,1],[1,-1,-1],[1,1,-1],[1,-1,1],[1,1,-1],[1,1,1]]],
    [[-1,0,0], [[-1,-1,-1],[-1,-1,1],[-1,1,1],[-1,-1,-1],[-1,1,1],[-1,1,-1]]],
    [[0, 1, 0], [[-1,1,1],[1,1,1],[1,1,-1],[-1,1,1],[1,1,-1],[-1,1,-1]]],
    [[0,-1, 0], [[-1,-1,-1],[1,-1,-1],[1,-1,1],[-1,-1,-1],[1,-1,1],[-1,-1,1]]]
  ];
  return packTriangles(faces);
}

export function createSphere(segments = 48, rings = 32) {
  const data = [];
  for (let y = 0; y < rings; y++) {
    const v0 = y / rings;
    const v1 = (y + 1) / rings;
    const phi0 = v0 * Math.PI;
    const phi1 = v1 * Math.PI;
    for (let x = 0; x < segments; x++) {
      const u0 = x / segments;
      const u1 = (x + 1) / segments;
      const theta0 = u0 * Math.PI * 2;
      const theta1 = u1 * Math.PI * 2;
      const point = (theta, phi) => {
        const sinPhi = Math.sin(phi);
        return [Math.cos(theta) * sinPhi, Math.cos(phi), Math.sin(theta) * sinPhi];
      };
      const a = point(theta0, phi0), b = point(theta1, phi0);
      const c = point(theta1, phi1), d = point(theta0, phi1);
      for (const p of [a, b, d, b, c, d]) data.push(...p, ...p);
    }
  }
  return { vertices: new Float32Array(data), count: data.length / 6, topology: "triangle-list", boundsRadius: 1 };
}

export function createPlane(size = 80) {
  const h = size / 2;
  return packTriangles([[[0,1,0], [[-h,0,-h],[-h,0,h],[h,0,h],[-h,0,-h],[h,0,h],[h,0,-h]]]]);
}

export function createGrid(size = 40, divisions = 40) {
  const data = [];
  const half = size / 2;
  const step = size / divisions;
  for (let i = 0; i <= divisions; i++) {
    const p = -half + i * step;
    data.push(-half, 0.012, p, 0, 1, 0, half, 0.012, p, 0, 1, 0);
    data.push(p, 0.012, -half, 0, 1, 0, p, 0.012, half, 0, 1, 0);
  }
  return { vertices: new Float32Array(data), count: data.length / 6, topology: "line-list", boundsRadius: Math.SQRT2 * size * 0.5 };
}

export function createPyramid() {
  const apex = [0, 1.2, 0];
  const base = [[-1,-1,-1],[1,-1,-1],[1,-1,1],[-1,-1,1]];
  const data = [];
  for (let i = 0; i < 4; i++) {
    const a = base[i], b = base[(i + 1) % 4];
    const ab = [b[0]-a[0], b[1]-a[1], b[2]-a[2]];
    const ac = [apex[0]-a[0], apex[1]-a[1], apex[2]-a[2]];
    const n = [ab[1]*ac[2]-ab[2]*ac[1], ab[2]*ac[0]-ab[0]*ac[2], ab[0]*ac[1]-ab[1]*ac[0]];
    const length = Math.hypot(...n) || 1;
    const normal = n.map(value => value / length);
    for (const p of [a,b,apex]) data.push(...p, ...normal);
  }
  const bottom = [[0,-1,0], [[-1,-1,-1],[-1,-1,1],[1,-1,1],[-1,-1,-1],[1,-1,1],[1,-1,-1]]];
  for (const p of bottom[1]) data.push(...p, ...bottom[0]);
  return { vertices: new Float32Array(data), count: data.length / 6, topology: "triangle-list", boundsRadius: Math.sqrt(3) };
}
