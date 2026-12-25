/** Geometry is stored as interleaved position.xyz + normal.xyz float data. */
function packTriangles(faces) {
  const data = [];
  for (const face of faces) {
    const [normal, vertices] = face;
    for (const vertex of vertices) {
      let uv;
      if (Math.abs(normal[1]) > 0.5) uv = [vertex[0] * 0.5 + 0.5, vertex[2] * 0.5 + 0.5];
      else if (Math.abs(normal[0]) > 0.5) uv = [vertex[2] * 0.5 + 0.5, vertex[1] * 0.5 + 0.5];
      else uv = [vertex[0] * 0.5 + 0.5, vertex[1] * 0.5 + 0.5];
      data.push(...vertex, ...normal, ...uv);
    }
  }
  let boundsRadiusSquared = 0;
  for (let index = 0; index < data.length; index += 8) {
    boundsRadiusSquared = Math.max(boundsRadiusSquared, data[index] ** 2 + data[index + 1] ** 2 + data[index + 2] ** 2);
  }
  return { vertices: new Float32Array(data), count: data.length / 8, topology: "triangle-list", boundsRadius: Math.sqrt(boundsRadiusSquared) };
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
        return [Math.cos(theta) * sinPhi, Math.cos(phi), Math.sin(theta) * sinPhi, theta / (Math.PI * 2), phi / Math.PI];
      };
      const a = point(theta0, phi0), b = point(theta1, phi0);
      const c = point(theta1, phi1), d = point(theta0, phi1);
      for (const p of [a, b, d, b, c, d]) data.push(p[0],p[1],p[2],p[0],p[1],p[2],p[3],p[4]);
    }
  }
  return { vertices: new Float32Array(data), count: data.length / 8, topology: "triangle-list", boundsRadius: 1 };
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
    data.push(-half,0.012,p,0,1,0,0,0, half,0.012,p,0,1,0,1,0);
    data.push(p,0.012,-half,0,1,0,0,0, p,0.012,half,0,1,0,0,1);
  }
  return { vertices: new Float32Array(data), count: data.length / 8, topology: "line-list", boundsRadius: Math.hypot(Math.SQRT2 * size * 0.5, 0.012) + 0.001 };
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
    for (const p of [a,b,apex]) data.push(...p, ...normal, p[0]*0.5+0.5, p[2]*0.5+0.5);
  }
  const bottom = [[0,-1,0], [[-1,-1,-1],[-1,-1,1],[1,-1,1],[-1,-1,-1],[1,-1,1],[1,-1,-1]]];
  for (const p of bottom[1]) data.push(...p, ...bottom[0], p[0]*0.5+0.5, p[2]*0.5+0.5);
  return { vertices: new Float32Array(data), count: data.length / 8, topology: "triangle-list", boundsRadius: Math.sqrt(3) };
}

/** Two-sided vertical quad used for rain streak instances. */
export function createRainStreakGeometry() {
  const data = [];
  const planes = [
    { normal: [0,0,1], positions: [[-0.5,-0.5,0],[0.5,-0.5,0],[0.5,0.5,0],[-0.5,-0.5,0],[0.5,0.5,0],[-0.5,0.5,0]] },
    { normal: [0,0,-1], positions: [[-0.5,0.5,0],[0.5,0.5,0],[0.5,-0.5,0],[-0.5,0.5,0],[0.5,-0.5,0],[-0.5,-0.5,0]] },
    { normal: [1,0,0], positions: [[0,-0.5,-0.5],[0,-0.5,0.5],[0,0.5,0.5],[0,-0.5,-0.5],[0,0.5,0.5],[0,0.5,-0.5]] },
    { normal: [-1,0,0], positions: [[0,0.5,0.5],[0,-0.5,0.5],[0,-0.5,-0.5],[0,0.5,0.5],[0,-0.5,-0.5],[0,0.5,-0.5]] }
  ];
  for (const plane of planes) {
    for (const position of plane.positions) {
      data.push(...position,...plane.normal,position[0]+0.5,position[1]+0.5);
    }
  }
  return {
    vertices: new Float32Array(data),
    count: data.length / 8,
    topology: "triangle-list",
    boundsRadius: Math.sqrt(3) / 2
  };
}

/** Radial translucent spray ribbons emitted by a rain/water impact. */
export function createWaterSplashGeometry(segments = 10) {
  if(!Number.isInteger(segments)||segments<4||segments>32) {
    throw new RangeError("Water splash segments must be an integer in [4, 32].");
  }
  const faces=[];
  for(let i=0;i<segments;i++) {
    const angle=(i/segments)*Math.PI*2;
    const radial=[Math.cos(angle),0,Math.sin(angle)];
    const tangent=[-radial[2],0,radial[0]];
    const nextAngle=((i+1)/segments)*Math.PI*2;
    const nextRadial=[Math.cos(nextAngle),0,Math.sin(nextAngle)];
    const inner=0.025,outer=0.13+(i%3)*0.025,halfWidth=0.012;
    const baseLeft=[radial[0]*inner-tangent[0]*halfWidth,0,radial[2]*inner-tangent[2]*halfWidth];
    const baseRight=[radial[0]*inner+tangent[0]*halfWidth,0,radial[2]*inner+tangent[2]*halfWidth];
    const tipLeft=[radial[0]*outer-tangent[0]*halfWidth*0.35,0.12+(i%2)*0.045,radial[2]*outer-tangent[2]*halfWidth*0.35];
    const tipRight=[radial[0]*outer+tangent[0]*halfWidth*0.35,0.12+(i%2)*0.045,radial[2]*outer+tangent[2]*halfWidth*0.35];
    let normal=[-radial[2],0,radial[0]];
    if(i%2) normal=normal.map(value=>-value);
    faces.push([normal,[baseLeft,baseRight,tipRight,baseLeft,tipRight,tipLeft]]);
  }
  return packTriangles(faces);
}
