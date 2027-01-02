import * as THREE from 'three/webgpu';
import type { MaterialId } from '../contracts/hardware.ts';
import type { EngineDesign, JetDesign, RocketDesign, analyzeEngine } from '../program/engineArchitect.ts';
import { band, batchRigid, group, mesh, pipe, ring, shell, TAU, type Point, type Profile } from './geometry.ts';
import { getMaterial } from './materials.ts';

export type EngineAnalysis = ReturnType<typeof analyzeEngine>;
type Visual = (throttle: number, heat: number) => void;

/** Body +Z points toward the inlet. The origin bisects the ungimballed engine. */
export class ProceduralEngineMesh extends THREE.Group {
  readonly gimbalPivot = group(this, 'gimbal-pivot');
  readonly plumeAnchor = group(this.gimbalPivot, 'plume-anchor');
  readonly boundingLengthM: number;
  exitRadiusM: number;
  private readonly updateVisual: Visual;

  constructor(design: EngineDesign, analysis?: EngineAnalysis) {
    super();
    this.name = design.cycle + '-engine';
    const shape = design.kind === 'rocket' ? rocket(this, design, analysis) : jet(this, design);
    this.boundingLengthM = shape.length;
    this.exitRadiusM = shape.exit;
    this.gimbalPivot.position.z = shape.pivot;
    this.plumeAnchor.position.z = -shape.length / 2 - shape.pivot;
    this.updateVisual = shape.update;
    this.setThrottleVisual(0, 0);
  }

  setThrottleVisual(throttle01: number, throatHeat01: number) {
    this.updateVisual(THREE.MathUtils.clamp(throttle01, 0, 1), THREE.MathUtils.clamp(throatHeat01, 0, 1));
  }
}

export function buildProceduralEngineMesh(design: EngineDesign, analysis?: EngineAnalysis) {
  return new ProceduralEngineMesh(design, analysis);
}

// Author stations in throat or inlet radii. Convert before tessellation to keep material UVs in metres.
function assembly(parent: THREE.Group, name: string, u: number, x = 0, y = 0, z = 0) {
  const node = group(parent, name, x * u, y * u, z * u);
  return {
    node,
    turn: (id: MaterialId, profile: Profile, start = 0, arc = TAU, segments?: number) =>
      shell(node, id, profile.map(([r, h]) => [r * u, h * u]), start, arc, segments),
    flange: (id: MaterialId, r: number, h: number, width: number, relief: number) =>
      band(node, id, r * u, h * u, width * u, relief * u),
    hoop: (id: MaterialId, r: number, wire: number, h: number) => ring(node, id, r * u, wire * u, h * u),
    line: (id: MaterialId, r: number, ...points: Point[]) =>
      pipe(node, id, r * u, ...points.map(([a, b, c]): Point => [a * u, b * u, c * u])),
  };
}

function heated(id: MaterialId) {
  const material = getMaterial(id).clone();
  material.emissive.setHex(0xff4815);
  material.emissiveIntensity = 0;
  return material;
}

function thrustFrame(root: ProceduralEngineMesh, u: number, pivot: number, height: number, gimbal: boolean) {
  const frame = assembly(root, 'thrust-frame', u, 0, 0, pivot);
  frame.turn('al-bare', [[0.65, -0.26], [1.1, -0.26], [2.95, 0.12], [2.95, 0.34],
    [2.4, 0.34], [0.65, 0.04], [0.65, -0.26]]);
  const bolt = Math.min(0.09, 0.012 / u);
  for (let i = 0; i < 16; i++) {
    const a = TAU * i / 16;
    const head = frame.turn('stainless', [[bolt, 0.34], [bolt, 0.4], [0, 0.4]], 0, TAU, 6);
    head.position.set(2.69 * u * Math.cos(a), 2.69 * u * Math.sin(a), 0);
  }
  batchRigid(frame.node);
  if (!gimbal) return;
  const rams = assembly(root.gimbalPivot, 'gimbal-actuators', u);
  for (const sign of [-1, 1]) {
    const joint: Point = [0, 2.33 * sign, -height * 0.46];
    rams.line('al-bare', 0.2, [0, 2.85 * sign, 0.16], joint);
    rams.line('stainless', 0.105, joint, [0, 1.8 * sign, 2.25 - height]);
  }
  batchRigid(rams.node);
}

function pump(parent: THREE.Group, u: number, sign: number) {
  const volute = assembly(parent, 'turbopump', u, 3.05 * sign, 0, 3.55);
  volute.node.rotation.x = Math.PI / 2;
  volute.turn('nozzle-alloy', [[0, -0.64], [0.56, -0.54], [0.7, -0.22], [0.65, 0.28],
    [0.4, 0.42], [0.38, 0.65], [0, 0.65]]);
  volute.hoop('stainless', 0.5, 0.1, -0.5);
  const scroll: Point[] = [];
  for (let i = 0; i <= 22; i++) {
    const angle = TAU * i / 22, r = 0.47 + i * 0.016;
    scroll.push([sign * r * Math.cos(angle), r * Math.sin(angle), 0.09]);
  }
  volute.line('al-bare', 0.23, ...scroll, [sign * 0.82, 0.84, 0.09], [sign * 0.3, 1.25, 0.09]);
  batchRigid(volute.node);
}

function plumbing(parent: THREE.Group, d: RocketDesign, u: number, length: number, radius: (t: number) => number) {
  const feed = assembly(parent, 'feed-system', u);
  const staged = d.cycle === 'staged-combustion' || d.cycle === 'full-flow';
  const bore = 0.16 + Math.min(0.16, d.chamberPressureBar / 1200);
  for (const s of [-1, 1]) {
    const pumped = staged || (s === 1 && d.cycle !== 'pressure-fed');
    if (!pumped) {
      feed.line('stainless', bore, [2.2 * s, 0, 7.1], [2.45 * s, 0, 5.55], [1.65 * s, 0, 4.87]);
      continue;
    }
    pump(feed.node, u, s);
    feed.line('stainless', bore, [2.24 * s, -0.62, 7.1], [3.05 * s, -1.2, 5.2],
      [3.05 * s, -1.1, 3.6], [3.05 * s, -0.52, 3.55]);
    if (staged && (s === 1 || d.cycle === 'full-flow')) {
      const dome = assembly(feed.node, 'preburner', u, s * 3.35, 0, 4.71);
      dome.turn('nozzle-alloy', [[0.3, -0.25], [0.65, 0], [0.65, 0.79], [0.56, 1.03], [0.36, 1.2], [0, 1.26]]);
      dome.flange('stainless', 0.65, 0.6, 0.22, 0.13);
    }
    feed.line('stainless', staged ? 0.36 : 0.23, [3.35 * s, 0, 4.8],
      [s * 3, 0.6, 5.35], [2.05 * s, 0.65, 5.44], [1.48 * s, 0.52, 4.95]);
  }
  if (d.cycle === 'gas-generator' || d.cycle === 'tap-off') {
    if (d.cycle === 'gas-generator') {
      const gas = assembly(feed.node, 'gas-generator', u, 2.77, 0.7, 1.55);
      gas.turn('nozzle-alloy', [[0, -0.23], [0.47, 0], [0.47, 1.13], [0.28, 1.36], [0, 1.4]]);
      gas.hoop('stainless', 0.47, 0.09, 0.84);
      feed.line('stainless', 0.13, [1.6, 0.7, 2.1], [2.77, 0.7, 1.73]);
    }
    feed.line('nozzle-alloy', 0.2, [d.cycle === 'tap-off' ? 1.6 : 2.77, 0.7, 2.55], [3.05, 0.5, 3.55]);
    const dump = assembly(feed.node, 'turbine-exhaust', u);
    const out = Math.max(3.6, radius(1) + 0.52);
    dump.line('nozzle-alloy', 0.26, [3.05, 0.48, 3.55], [3.83, 0.58, 2.85], [3.65, 0.58, 0.4],
      ...[0.2, 0.4, 0.6, 0.8].map((t): Point => [Math.max(3.6, radius(t) + 0.65), 0.58, -length * t]),
      [out, 0.58, -length * 0.9], [out, 0.58, -length * 0.98]);
  } else if (d.cycle === 'expander') {
    const coil = assembly(feed.node, 'regenerative-return', u);
    coil.hoop('stainless', radius(0.9) + 0.12, 0.12, -length * 0.9);
    const path: Point[] = [];
    for (let i = 0; i <= 96; i++) {
      const t = (1 - i / 96) * 0.9, a = TAU * i / 24, r = radius(t) + 0.22;
      path.push([r * Math.cos(a), r * Math.sin(a), -t * length]);
      if (i && i % 24 === 0) coil.line('stainless', 0.1, ...path.slice(-25));
    }
    coil.line('stainless', 0.1, path[96]!, [2.45, 0.85, 0.8], [3.05, 0.55, 3.55]);
    batchRigid(coil.node);
  }
  batchRigid(feed.node);
}

function rocket(root: ProceduralEngineMesh, d: RocketDesign, analysis?: EngineAnalysis) {
  const point = analysis?.kind === 'rocket' ? analysis : undefined;
  const u = point ? Math.sqrt(point.throatAreaM2 / Math.PI) : d.throatDiameterM / 2;
  const exit = point ? Math.sqrt(point.exitAreaM2 / Math.PI) : u * Math.sqrt(d.expansionRatio);
  const growth = exit / u - 1;
  // 80% of an equivalent 15-degree cone. Ease the initial parabola into a rounded throat.
  const bell = Math.max(1.25, 0.8 * growth / Math.tan(Math.PI / 12));
  function radius(t: number) {
    const round = Math.min(1, t / 0.08);
    return 1 + growth * t * (1.62 - 0.62 * t) * round * (2 - round);
  }
  const height = d.cycle === 'solid' ? 12 : 7;
  const length = (height + 0.4 + bell) * u, pivot = length / 2 - 0.4 * u;
  thrustFrame(root, u, pivot / u, height, (d.gimbalDeg ?? 0) > 0);
  const chamber = assembly(root.gimbalPivot, 'combustion-chamber', u, 0, 0, -height);
  const staged = d.cycle === 'staged-combustion' || d.cycle === 'full-flow';
  const regen = d.cooling === 'regenerative', ablative = d.cooling === 'ablative';
  const id = ablative ? 'tps-ablative' : d.nozzleAlloy;
  const wall = ablative ? 0.15 : 0.075;
  const end = height - 2.1;
  chamber.turn(d.nozzleAlloy, [[1 + wall, 0], [1.12 + wall, 0.48], [1.74, 1.45],
    [1.82, 1.8], [1.82, end], [1.6, end + 0.55], [0.76, height - 0.44], [0.76, height], [0, height]]);
  const head = assembly(chamber.node, d.cycle === 'solid' ? 'case-closure' : 'injector-manifold', u, 0, 0, end);
  head.flange('al-bare', 1.79, -0.16, 0.38, staged ? 0.48 : 0.24);
  if (d.cycle !== 'solid') {
    head.hoop('stainless', 1.73, 0.14, 0.24);
    head.hoop('nozzle-alloy', 1.49, 0.12, 0.69);
  }
  batchRigid(head.node);
  chamber.hoop('stainless', 1.8, 0.14, 2.25);
  if (staged) {
    for (let i = 0; i < 12; i++) chamber.turn('stainless', [[1.8, 2.2], [1.97, 2.6],
      [2.07, end - 0.3], [1.8, end]], i * TAU / 12, 0.13);
  }
  if (d.cycle !== 'solid') plumbing(chamber.node, d, u, bell, radius);
  else for (const z of [4, 6, 8]) chamber.flange('stainless', 1.82, z, 0.18, 0.08);
  batchRigid(chamber.node);

  const nozzle = assembly(chamber.node, 'bell', u);
  const jacketId = regen ? 'nozzle-alloy' : id;
  const liner = heated(id), jacket = heated(jacketId), skirt = heated(id);
  liner.color.multiplyScalar(0.36);
  // The exposed extension rejects heat radiatively beyond the jacket.
  if (!ablative && id === 'nozzle-alloy') {
    skirt.color.setHex(0x565363);
    skirt.roughness = 0.48;
  }
  const profile: Profile = [];
  for (let i = 0; i <= 32; i++) profile.push([radius(i / 32), -bell * i / 32]);
  nozzle.turn(id, [[0, 1.1], [1.25, 0.74], ...profile]).material = liner;
  const outer = profile.map(([r, z]): [number, number] => [r + wall, z]).reverse();
  nozzle.turn(id, [[exit / u, -bell], ...outer.slice(0, 17)]).material = skirt;
  nozzle.turn(jacketId, outer.slice(16)).material = jacket;
  if (regen) {
    jacket.color.setHex(0xc37c50);
    for (let i = 1; i <= 8; i++) {
      const t = i / 16;
      nozzle.hoop('nozzle-alloy', radius(t) + wall, Math.min(0.04, bell / 48), -bell * t).material = jacket;
    }
    nozzle.hoop('stainless', radius(0.5) + wall, 0.11, -bell * 0.5);
  }
  if (d.cooling === 'film') {
    nozzle.hoop('stainless', 1 + wall, 0.1, 0);
    nozzle.line('stainless', 0.065, [0, -1.82, 2.25], [0, -1.96, 1.42], [0, -1.1, 0]);
  }
  if (!ablative) nozzle.hoop('stainless', radius(0.94) + wall, 0.045, -bell * 0.94);
  batchRigid(nozzle.node);
  return { length, exit, pivot, update(throttle: number, heat: number) {
    liner.emissiveIntensity = 0.65 * throttle + heat ** 3;
    jacket.emissiveIntensity = heat ** 3 * (regen ? 0.14 : ablative ? 0.06 : 0.5);
    skirt.emissiveIntensity = heat ** 3 * (ablative ? 0.04 : 0.32);
  } };
}

function compressor(parent: THREE.Group, u: number, fan: boolean) {
  const rotor = group(parent, fan ? 'bypass-fan' : 'compressor');
  const count = fan ? 20 : 32, pitch = TAU / count;
  for (let i = 0; i < count; i++) {
    const face = new THREE.PlaneGeometry(1, 1, 8, 4);
    const p = face.getAttribute('position'), uv = face.getAttribute('uv');
    for (let j = 0; j < p.count; j++) {
      const span = uv.getX(j), chord = uv.getY(j) - 0.5;
      const r = (0.22 + span * 0.68) * u;
      const a = pitch * (i + 0.87 * chord + (fan ? 0.84 : 0.32) * span ** 2);
      const z = -0.54 + chord * (0.26 - 0.15 * span) - 0.1 * chord ** 2;
      p.setXYZ(j, r * Math.cos(a), r * Math.sin(a), u * z);
      uv.setXY(j, r, chord * pitch * r);
    }
    face.computeVertexNormals();
    mesh(rotor, face, 'al-bare');
  }
  batchRigid(rotor);
}

// Build both petal positions once. The GPU interpolates the aperture without moving the hinge or exit plane.
function petals(parent: THREE.Group, u: number, travel: number) {
  const row = assembly(parent, 'nozzle-petals', u);
  const pitch = TAU / 18;
  for (let i = 0; i < 18; i++) {
    row.turn('nozzle-alloy', [[0.66, 0], [0.71, 0], [0.94, 0.78], [0.94, 1.04],
      [0.89, 1.04], [0.89, 0.78], [0.66, 0]], i * pitch, pitch * 0.965, 5);
  }
  batchRigid(row.node);
  const feathers = row.node.children[0] as THREE.Mesh;
  const geo = feathers.geometry, open = geo.clone();
  const p = open.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    if (p.getZ(i) > u * 0.1) continue;
    const scale = 1 + travel * u / Math.hypot(p.getX(i), p.getY(i));
    p.setXY(i, p.getX(i) * scale, p.getY(i) * scale);
  }
  open.computeVertexNormals();
  geo.morphAttributes.position = [p];
  geo.morphAttributes.normal = [open.getAttribute('normal')];
  feathers.updateMorphTargets();
  return feathers;
}

function jet(root: ProceduralEngineMesh, d: JetDesign) {
  const ram = d.cycle === 'ramjet', fan = d.cycle === 'turbofan', reheat = d.cycle === 'afterburner';
  // Nominal inlet mass flux in kg/(s m²). Use total flow for the lip, core flow for the hot section.
  const u = Math.sqrt(d.airFlowKgS / (Math.PI * 180));
  const core = fan ? 0.23 + 0.77 / Math.sqrt(1 + d.bypassRatio) : 1;
  const stages = ram ? 0 : Math.ceil(Math.log(d.pressureRatio) / Math.log(1.35));
  const depth = 1.5 + core * ((ram ? 4.7 : reheat ? 6.3 : 4.5) + stages * 0.14);
  const spike = ram ? 1.15 : 0, length = (depth + spike) * u;
  const intake = assembly(root.gimbalPivot, 'intake', u, 0, 0, depth - length / (2 * u));
  const duct = fan ? 2.2 : 1.3;
  intake.turn('stainless', [[1, -0.32], [1, -0.09], [0.985, -0.034], [0.95, 0],
    [0.919, -0.01], [0.89, -0.08], [0.88, -0.31]]);
  intake.turn('carbon', [[0.88, -0.31], [0.9, -0.66], [0.89, -duct]]);
  intake.turn(fan ? 'paint-white' : 'al-bare', [[0.89, -duct], [0.99, -duct + 0.28],
    [1.025, -0.74], [1, -0.32]]);
  intake.hoop('stainless', 1.02, 0.022, -0.74);
  if (!fan) intake.flange('stainless', 0.88, -1.28, 0.18, 0.065);
  if (ram) {
    intake.turn('nozzle-alloy', [[0, -1.95], [0.43, -0.72], [0.44, -0.31], [0, spike]]);
    for (let i = 0; i < 4; i++) {
      const a = TAU * i / 4;
      intake.line('stainless', 0.035, [0, 0, -0.62], [0.91 * Math.cos(a), 0.91 * Math.sin(a), -0.81]);
    }
  } else {
    compressor(intake.node, u, fan);
    intake.turn('nozzle-alloy', [[0.27, -0.84], [0.26, -0.48], [0.2, -0.26], [0.1, -0.12], [0, -0.09]]);
    intake.hoop('stainless', 0.25, 0.018, -0.45);
  }
  intake.turn('paint-black', [[0.9, -0.96], [0, -1.2]]);
  if (fan) {
    const fairing = Math.min(0.82, core + 0.06);
    intake.turn('stainless', [[0.9 * core, -2.46], [fairing, -1.8], [fairing, -1]]);
    for (let i = 0; i < 10; i++) {
      intake.turn('al-bare', [[core * 0.89, -1.93], [0.91, -1.67],
        [0.91, -1.36], [core * 0.89, -1.62]], TAU * i / 10, 0.04);
    }
  }
  batchRigid(intake.node);

  const r = u * core, tail = assembly(root.gimbalPivot, 'hot-section', r, 0, 0, -length / (2 * r));
  const span = (depth - 1) / core;
  tail.turn('al-bare', [[0.92, 0.95], [0.94, 1.4], [0.86, 2.12], [0.86, span - 0.5], [0.91, span]]);
  tail.flange('stainless', 0.92, 1.15, 0.22, 0.07);
  const manifold = reheat ? 3.65 : 2.55;
  tail.hoop('nozzle-alloy', 0.92, 0.074, manifold);
  for (let i = 0; i < 8; i++) {
    const a = TAU * i / 8, x = Math.cos(a), y = Math.sin(a);
    tail.line('stainless', 0.028, [x * 0.91, y * 0.91, manifold], [x, y, manifold - 0.17],
      [x * 0.98, y * 0.98, 1.85], [x * 0.9, y * 0.9, 1.68]);
  }
  for (let i = 0; i <= stages; i++) {
    tail.flange(i % 3 ? 'stainless' : 'nozzle-alloy', 0.86, manifold + 0.32 + i * 0.14, 0.057, 0.037);
  }
  const hot = heated('nozzle-alloy');
  tail.turn('nozzle-alloy', [[0, 2.52], [0.7, 2.26], [0.83, 1.3], [0.89, 0.78]]).material = hot;
  if (reheat || ram) {
    const holder = assembly(tail.node, 'flameholder', r);
    for (const size of [0.35, 0.62]) holder.hoop('stainless', size, 0.036, 1.57);
    for (let i = 0; i < 3; i++) {
      const a = TAU * i / 3;
      holder.line('stainless', 0.018, [0, 0, 1.57], [0.86 * Math.cos(a), 0.86 * Math.sin(a), 1.57]);
    }
    batchRigid(holder.node);
  }
  batchRigid(tail.node);
  const travel = reheat ? 0.24 : ram ? 0.17 : fan ? 0.035 : 0.09;
  const feathers = petals(tail.node, r, travel);
  return { length, exit: 0.66 * r, pivot: 0, update(throttle: number, heat: number) {
    hot.emissiveIntensity = heat ** 3 * 0.45 + throttle ** 2 * (reheat ? 1.6 : 0.32);
    const opening = reheat ? Math.max(0, (throttle - 0.65) / 0.35) : throttle;
    feathers.morphTargetInfluences![0] = opening;
    root.exitRadiusM = (0.66 + opening * travel) * r;
  } };
}
