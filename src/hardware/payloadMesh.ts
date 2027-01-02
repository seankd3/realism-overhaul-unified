import * as THREE from 'three/webgpu';
import { band, batchRigid, block, group, pipe, ring, shell, TAU, type Point } from './geometry.ts';

export type PayloadMeshArchetype = 'probe' | 'comms-sat' | 'telescope' | 'cryo-module';

const ARCHETYPES: readonly PayloadMeshArchetype[] = ['probe', 'comms-sat', 'telescope', 'cryo-module'];

function octagon(parent: THREE.Object3D, radius: number, z0: number, z1: number) {
  return shell(parent, 'mli-gold', [[radius, z0], [radius, z1]], 0, TAU, 8);
}

function dish(parent: THREE.Object3D, radius: number, depth: number, z: number) {
  const profile: [number, number][] = [];
  for (let i = 0; i <= 8; i++) {
    const t = i / 8;
    profile.push([radius * t, z + depth * t * t]);
  }
  profile.push([radius * 0.08, z + depth + radius * 0.18]);
  return shell(parent, 'al-bare', profile, 0, TAU, 28);
}

function solarWing(parent: THREE.Object3D, name: string, x: number, span: number, chord: number, thick: number) {
  const wing = group(parent, name, x, 0, 0);
  block(wing, 'carbon', [span, thick, chord], [Math.sign(x) * span * 0.5, 0, 0]);
  const cells = 4;
  for (let i = 0; i < cells; i++) {
    const cz = -chord * 0.38 + (i + 0.5) * (chord * 0.76 / cells);
    block(wing, 'glass', [span * 0.86, thick * 0.35, chord * 0.16],
      [Math.sign(x) * span * 0.5, thick * 0.55, cz]);
  }
  return wing;
}

function buildProbe(root: THREE.Group, r: number, h: number) {
  const busR = r * 0.62, busH = h * 0.42;
  octagon(root, busR, -busH, busH);
  band(root, 'al-bare', busR * 1.01, busH, busH * 0.08, busR * 0.02);
  band(root, 'stainless', busR * 1.01, -busH, busH * 0.08, busR * 0.02);
  const boom = group(root, 'magnetometer-boom');
  pipe(boom, 'carbon', r * 0.025, [busR, 0, 0], [r * 0.92, 0, 0]);
  shell(boom, 'stainless', [[r * 0.04, 0], [r * 0.04, r * 0.08], [0, r * 0.1]], 0, TAU, 8)
    .position.set(r * 0.92, 0, 0);
  const dishNode = group(root, 'telemetry-dish', 0, 0, busH);
  dish(dishNode, r * 0.48, r * 0.16, 0);
  pipe(dishNode, 'stainless', r * 0.018, [0, 0, r * 0.16], [0, 0, r * 0.34]);
  for (const [x, y] of [[busR * 0.7, busR * 0.35], [-busR * 0.55, busR * 0.5]] as const) {
    const lens = shell(root, 'glass', [[0, 0], [r * 0.07, 0], [r * 0.07, r * 0.05], [0, r * 0.05]], 0, TAU, 12);
    lens.position.set(x, y, busH * 0.15);
    lens.rotation.x = Math.PI / 2;
  }
}

function buildComms(root: THREE.Group, r: number, h: number) {
  const bus: Point = [r * 0.72, r * 0.62, h * 0.7];
  block(root, 'mli-gold', bus, [0, 0, 0]);
  band(root, 'al-bare', r * 0.38, h * 0.36, h * 0.04, r * 0.015);
  const hingeL = group(root, 'array-hinge-port', -bus[0] * 0.5, 0, 0);
  const hingeR = group(root, 'array-hinge-starboard', bus[0] * 0.5, 0, 0);
  solarWing(hingeL, 'array-port', 0, r * 0.42, h * 0.62, r * 0.035).rotation.z = 0.18;
  solarWing(hingeR, 'array-starboard', 0, r * 0.42, h * 0.62, r * 0.035).rotation.z = -0.18;
  for (const sign of [-1, 1] as const) {
    const reflector = group(root, sign < 0 ? 'dish-port' : 'dish-starboard', 0, sign * r * 0.42, h * 0.08);
    dish(reflector, r * 0.28, r * 0.1, 0);
    reflector.rotation.x = sign * 0.9;
    pipe(reflector, 'stainless', r * 0.016, [0, 0, r * 0.1], [0, 0, r * 0.26]);
    shell(reflector, 'nozzle-alloy', [[r * 0.03, r * 0.24], [r * 0.045, r * 0.28], [0, r * 0.3]], 0, TAU, 10);
  }
}

function buildTelescope(root: THREE.Group, r: number, h: number) {
  const baffleR = r * 0.7;
  shell(root, 'paint-black', [[baffleR, -h * 0.55], [baffleR, h * 0.72]]);
  shell(root, 'paint-black', [[baffleR * 0.92, h * 0.72], [baffleR * 0.78, h * 0.86], [baffleR * 0.62, h * 0.9]]);
  ring(root, 'stainless', baffleR * 0.8, r * 0.035, h * 0.88);
  shell(root, 'glass', [[0, h * 0.62], [baffleR * 0.58, h * 0.62], [baffleR * 0.58, h * 0.66], [0, h * 0.66]]);
  const wheels = group(root, 'reaction-wheels', 0, 0, -h * 0.62);
  shell(wheels, 'al-bare', [[r * 0.42, -h * 0.16], [r * 0.46, -h * 0.12], [r * 0.46, h * 0.12], [r * 0.42, h * 0.16]]);
  for (let i = 0; i < 3; i++) {
    const a = i * TAU / 3;
    const wheel = ring(wheels, 'stainless', r * 0.12, r * 0.028, 0);
    wheel.position.set(Math.cos(a) * r * 0.22, Math.sin(a) * r * 0.22, 0);
  }
  for (const sign of [-1, 1] as const) {
    const tracker = group(root, sign < 0 ? 'star-tracker-a' : 'star-tracker-b',
      sign * baffleR * 0.85, baffleR * 0.2, h * 0.1);
    shell(tracker, 'al-bare', [[r * 0.07, -r * 0.08], [r * 0.08, r * 0.08], [r * 0.04, r * 0.14]]);
    shell(tracker, 'glass', [[0, r * 0.14], [r * 0.045, r * 0.14], [r * 0.045, r * 0.17], [0, r * 0.17]]);
    tracker.rotation.z = sign * 0.4;
  }
}

function buildCryo(root: THREE.Group, r: number, h: number) {
  const tankR = Math.min(r * 0.58, h * 0.42);
  shell(root, 'sofi-orange', [
    [0, -tankR], [tankR * 0.55, -tankR * 0.84], [tankR, 0], [tankR * 0.55, tankR * 0.84], [0, tankR],
  ]);
  const cage = group(root, 'truss-cage');
  const posts = 6;
  for (let i = 0; i < posts; i++) {
    const a = i * TAU / posts;
    const x = Math.cos(a) * r * 0.78, y = Math.sin(a) * r * 0.78;
    pipe(cage, 'al-bare', r * 0.028, [x, y, -h * 0.78], [x, y, h * 0.78]);
    const b = (i + 1) * TAU / posts;
    pipe(cage, 'al-bare', r * 0.02,
      [x, y, h * 0.55], [Math.cos(b) * r * 0.78, Math.sin(b) * r * 0.78, h * 0.55]);
    pipe(cage, 'al-bare', r * 0.02,
      [x, y, -h * 0.55], [Math.cos(b) * r * 0.78, Math.sin(b) * r * 0.78, -h * 0.55]);
  }
  ring(root, 'stainless', r * 0.34, r * 0.03, h * 0.86);
  ring(root, 'al-bare', r * 0.3, r * 0.018, h * 0.86);
  const manifolds = group(root, 'propellant-manifolds');
  pipe(manifolds, 'stainless', r * 0.035, [tankR * 0.7, 0, 0], [r * 0.7, 0, h * 0.35], [r * 0.55, 0, h * 0.72]);
  pipe(manifolds, 'nozzle-alloy', r * 0.03, [-tankR * 0.7, 0, 0], [-r * 0.7, 0, -h * 0.3], [-r * 0.5, 0, -h * 0.7]);
}

function envelopeExtent(root: THREE.Object3D) {
  root.updateMatrixWorld(true);
  const point = new THREE.Vector3();
  let maxR = 0, minZ = Infinity, maxZ = -Infinity;
  root.traverse(node => {
    if (!(node instanceof THREE.Mesh)) return;
    const pos = node.geometry.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      node.getVertexPosition(i, point).applyMatrix4(node.matrixWorld);
      maxR = Math.max(maxR, Math.hypot(point.x, point.y));
      minZ = Math.min(minZ, point.z);
      maxZ = Math.max(maxZ, point.z);
    }
  });
  return { maxR, minZ, maxZ };
}

function fitEnvelope(root: THREE.Group, diameterM: number, lengthM: number) {
  const { maxR, minZ, maxZ } = envelopeExtent(root);
  const radial = maxR > 0 ? (diameterM * 0.5) / maxR : 1;
  const axial = maxZ > minZ ? lengthM / (maxZ - minZ) : 1;
  const scale = Math.min(1, radial, axial) * 0.995;
  if (scale < 1) root.scale.setScalar(scale);
  root.position.z -= ((minZ + maxZ) * 0.5) * root.scale.z;
}

/** Museum-grade sealed customer payload. Body +Z is the long axis; shared PBR materials. */
export function buildPayloadMesh(
  archetype: PayloadMeshArchetype,
  diameterM: number,
  lengthM: number,
): THREE.Group {
  if (!ARCHETYPES.includes(archetype)) throw new RangeError('Unknown payload archetype');
  if (!(diameterM > 0) || !(lengthM > 0) || !Number.isFinite(diameterM) || !Number.isFinite(lengthM)) {
    throw new RangeError('Payload envelope must be finite and positive');
  }
  const root = new THREE.Group();
  root.name = `payload-${archetype}`;
  const r = diameterM * 0.5, h = lengthM * 0.5;
  if (archetype === 'probe') buildProbe(root, r, h);
  else if (archetype === 'comms-sat') buildComms(root, r, h);
  else if (archetype === 'telescope') buildTelescope(root, r, h);
  else buildCryo(root, r, h);
  batchRigid(root);
  fitEnvelope(root, diameterM, lengthM);
  return root;
}
