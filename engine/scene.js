import { createCube, createGrid, createPlane, createPyramid, createSphere } from "./geometry.js";

export function createDefaultScene() {
  const sphereGeometry = createSphere(56, 36);
  return {
    clearColor: [0.035, 0.055, 0.075, 0],
    lightDirection: [-0.45, -0.82, -0.34],
    environmentTop: [0.24, 0.39, 0.52],
    environmentBottom: [0.16, 0.20, 0.19],
    fogColor: [0.25, 0.34, 0.37],
    fogDensity: 0.006,
    fogScatteringAlbedo: 0.72,
    environmentIntensity: 0.62,
    areaLights: [],
    reflectionProbes: [],
    lights: [
      { type: "point", position: [-1.35, 2.2, 1.2], color: [0.08, 0.42, 1.0], intensity: 24, radius: 8 },
      { type: "spot", position: [3.5, 5.2, 3.0], direction: [-0.35, -0.82, -0.45], color: [1.0, 0.17, 0.045], intensity: 42, radius: 12, innerConeCos: 0.91, outerConeCos: 0.68 }
    ],
    objects: [
      { name: "Ground", geometry: createPlane(120), position: [0, -0.035, 0], scale: [1,1,1], color: [0.115,0.16,0.17], metalness: 0.12, roughness: 0.88, wetness: 0.92, puddleStrength: 0.82, rippleStrength: 1.0 },
      { name: "Grid", geometry: createGrid(40, 40), position: [0,0,0], scale: [1,1,1], color: [0.28,0.39,0.42], metalness: 0, roughness: 1, unlit: true, opacity: 0.52 },
      { name: "Hero Cube", geometry: createCube(), position: [-1.35,1.05,0], scale: [1.05,1.05,1.05], color: [0.19,0.42,0.55], metalness: 0.68, roughness: 0.24, rotationSpeed: 0.18, emissiveColor: [0.055,0.34,0.95], emissiveIntensity: 3.6 },
      { name: "Pearl Sphere", geometry: sphereGeometry, position: [1.45,1.02,0.2], scale: [1.02,1.02,1.02], color: [0.72,0.55,0.31], metalness: 0.28, roughness: 0.2 },
      { name: "Pyramid", geometry: createPyramid(), position: [3.65,1.2,-1.1], scale: [0.9,1.1,0.9], color: [0.28,0.43,0.34], metalness: 0.12, roughness: 0.62 }
    ]
  };
}
