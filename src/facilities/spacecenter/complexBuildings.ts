import {
  BoxGeometry, BufferGeometry, CylinderGeometry, Float32BufferAttribute, Group,
  IcosahedronGeometry, Mesh, MeshBasicMaterial, MeshStandardMaterial, PlaneGeometry,
  PointLight, SphereGeometry, TorusGeometry, type Material,
} from 'three/webgpu';
import type { MaterialId } from '../../contracts/hardware.ts';
import type { TimeOfDay } from '../../contracts/scenes.ts';
import { getMaterial } from '../../hardware/materials.ts';
import { FACILITIES, type SpaceCenterFacilityId } from './catalog.ts';

type XYZ = readonly [number, number, number];
type MatRef = Material | MaterialId;
type BoxSpec = readonly [XYZ, XYZ, MatRef, XYZ?];
type CylSpec = readonly [number, number, number, XYZ, MatRef, number?, XYZ?];

export interface FacilityRig {
  readonly id: SpaceCenterFacilityId;
  readonly group: Group;
  readonly haloMaterials: readonly MeshBasicMaterial[];
  readonly hoverLight: PointLight;
}

export interface AnimatedRig {
  readonly radarDish: Group;
  readonly windsock: Group;
  readonly padBeacon: MeshBasicMaterial;
  readonly towerBeacon: MeshBasicMaterial;
  readonly vaporPuffs: readonly Mesh[];
}

export interface ComplexBuildResult {
  readonly facilities: ReadonlyMap<SpaceCenterFacilityId, FacilityRig>;
  readonly animated: AnimatedRig;
  readonly ownedMaterials: ReadonlySet<Material>;
}

type StdKey = 'concrete' | 'apron' | 'asphalt' | 'desert' | 'scrub' | 'ocean'
  | 'mesa' | 'steel' | 'safety' | 'red' | 'whiteStripe' | 'radome';
type BasicKey = 'warmGlow' | 'coolGlow' | 'amberMarker' | 'greenBeacon' | 'whiteBeacon';
type Palette = Record<StdKey, MeshStandardMaterial> & Record<BasicKey, MeshBasicMaterial>;

function createPalette(time: TimeOfDay, owned: Set<Material>): Palette {
  const dusk = time === 'twilight';
  const std = (color: number, roughness = 0.78, metalness = 0.08, extra?: Partial<MeshStandardMaterial>) => {
    const mat = new MeshStandardMaterial({ color, roughness, metalness });
    if (extra) Object.assign(mat, extra);
    owned.add(mat); return mat;
  };
  const basic = (color: number) => {
    const mat = new MeshBasicMaterial({ color }); owned.add(mat); return mat;
  };
  return {
    concrete: std(0xc4b9a6, 0.88, 0.03), apron: std(0xa89f90, 0.9, 0.02),
    asphalt: std(0x46433e, 0.92, 0.04), desert: std(0xd2b384, 0.96, 0),
    scrub: std(0x7c8051, 0.92, 0), ocean: std(dusk ? 0x183449 : 0x1c5978, 0.24, 0.14),
    mesa: std(0xffffff, 0.94, 0, { vertexColors: true }), steel: std(0x5d6a72, 0.52, 0.62),
    safety: std(0xf2a93b, 0.55, 0.12), red: std(0xc7452e, 0.56, 0.14),
    whiteStripe: std(0xece6d4, 0.82, 0.02), radome: std(0xf4f6f8, 0.42, 0.06, { flatShading: true }),
    warmGlow: basic(dusk ? 0xffbe73 : 0xffe4b8), coolGlow: basic(dusk ? 0xb5e2ff : 0xeaf6ff),
    amberMarker: basic(dusk ? 0xffa822 : 0xf4b63c), greenBeacon: basic(dusk ? 0x35ff88 : 0x45dc7e),
    whiteBeacon: basic(0xf7fbff),
  };
}

const matOf = (mat: MatRef): Material => (typeof mat === 'string' ? getMaterial(mat) : mat);

function subGroup(parent: Group, name: string, pos?: XYZ): Group {
  const g = new Group(); g.name = name;
  if (pos) g.position.set(pos[0], pos[1], pos[2]);
  parent.add(g); return g;
}

function box(parent: Group, size: XYZ, pos: XYZ, mat: MatRef, rot: XYZ = [0, 0, 0]): Mesh {
  const m = new Mesh(new BoxGeometry(...size), matOf(mat));
  m.position.set(...pos); m.rotation.set(...rot);
  m.castShadow = mat !== 'glass'; m.receiveShadow = true;
  parent.add(m); return m;
}

function boxes(parent: Group, specs: readonly BoxSpec[]): void {
  for (const [size, pos, mat, rot] of specs) box(parent, size, pos, mat, rot);
}

function cyl(parent: Group, rTop: number, rBot: number, h: number, pos: XYZ, mat: MatRef, seg = 16, rot: XYZ = [0, 0, 0]): Mesh {
  const m = new Mesh(new CylinderGeometry(rTop, rBot, h, seg), matOf(mat));
  m.position.set(...pos); m.rotation.set(...rot);
  m.castShadow = m.receiveShadow = true;
  parent.add(m); return m;
}

function cyls(parent: Group, specs: readonly CylSpec[]): void {
  for (const [rt, rb, h, pos, mat, seg, rot] of specs) cyl(parent, rt, rb, h, pos, mat, seg, rot);
}

function sculptMesa(parent: Group, x: number, z: number, radius: number, height: number, seed: number, mat: Material, stretch = 1) {
  const segs = 28, rings = 11, pos: number[] = [], col: number[] = [], idx: number[] = [];
  const strata: readonly XYZ[] = [
    [0.78, 0.52, 0.32], [0.62, 0.38, 0.24], [0.86, 0.64, 0.4], [0.55, 0.32, 0.2], [0.74, 0.48, 0.3],
  ];
  for (let i = 0; i <= rings; i++) {
    const t = i / rings, y = t * height - 0.35;
    const cliff = t < 0.16 ? 1.22 - t * 1.1 : t > 0.88 ? 0.58 + (1 - t) * 1.4 : 0.8 + 0.07 * Math.sin(t * 22 + seed);
    const band = strata[Math.min(strata.length - 1, Math.floor(t * strata.length))]!;
    for (let j = 0; j <= segs; j++) {
      const a = j / segs * Math.PI * 2;
      const wobble = 1 + 0.08 * Math.sin(a * 3 + seed) + 0.05 * Math.sin(a * 7 - seed * 1.4) + 0.03 * Math.sin(a * 13 + t * 5);
      const r = radius * cliff * wobble * (0.97 + 0.03 * ((Math.floor(t * 9) & 1) === 0 ? 1 : 0));
      pos.push(Math.cos(a) * r, y + 0.28 * Math.sin(a * 2.2 + seed) * (1 - t), Math.sin(a) * r * stretch);
      col.push(band[0] * (0.92 + 0.08 * Math.sin(a * 4 + seed)), band[1], band[2] * (0.9 + 0.1 * t));
    }
  }
  const cap = pos.length / 3; pos.push(0, height - 0.2, 0); col.push(0.84, 0.66, 0.44);
  for (let i = 0; i < rings; i++) for (let j = 0; j < segs; j++) {
    const a = i * (segs + 1) + j, b = a + segs + 1;
    idx.push(a, b, a + 1, a + 1, b, b + 1);
  }
  const rim = rings * (segs + 1);
  for (let j = 0; j < segs; j++) idx.push(rim + j, cap, rim + j + 1);
  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new Float32BufferAttribute(col, 3));
  geo.setIndex(idx); geo.computeVertexNormals();
  const mesh = new Mesh(geo, mat);
  mesh.position.set(x, 0, z); mesh.rotation.y = seed * 0.37;
  mesh.castShadow = mesh.receiveShadow = true; parent.add(mesh);
}

/** Cryogenic sphere with equatorial collar, 6 equatorial support legs, and top relief stack. */
function fuelSphere(parent: Group, pos: XYZ, r: number, shell: MaterialId, bandMat: Material, steelMat: Material) {
  const cy = pos[1] + r + 1.15;
  const sphere = new Mesh(new SphereGeometry(r, 22, 16), getMaterial(shell));
  sphere.name = 'cryogenic-sphere'; sphere.userData.radiusM = r;
  sphere.position.set(pos[0], cy, pos[2]); sphere.castShadow = sphere.receiveShadow = true; parent.add(sphere);
  const band = new Mesh(new CylinderGeometry(r + 0.05, r + 0.05, 0.32, 22, 1, true), bandMat);
  band.position.copy(sphere.position); parent.add(band);
  cyl(parent, 0.14, 0.18, 0.9, [pos[0], cy + r + 0.35, pos[2]], 'stainless', 8);
  const legH = r + 1.2;
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
    cyl(parent, 0.13, 0.18, legH, [pos[0] + Math.cos(a) * r * 0.92, pos[1] + legH / 2, pos[2] + Math.sin(a) * r * 0.92], steelMat, 8);
  }
}

function addMarkerPost(parent: Group, x: number, y: number, z: number, bulbMat: Material) {
  cyl(parent, 0.07, 0.09, 0.34, [x, y + 0.17, z], 'paint-black', 6);
  const bulb = new Mesh(new SphereGeometry(0.14, 8, 6), bulbMat);
  bulb.position.set(x, y + 0.38, z); parent.add(bulb);
}

function addHoverHalo(group: Group, id: SpaceCenterFacilityId, owned: Set<Material>): FacilityRig {
  const desc = FACILITIES[id], [w, d] = desc.footprint;
  const hw = w / 2 + 0.9, hd = d / 2 + 0.9, seg = Math.min(4.2, w * 0.24, d * 0.24);
  const mat = new MeshBasicMaterial({ color: desc.accentHex, transparent: true, opacity: 0.14 });
  owned.add(mat);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    box(group, [seg, 0.16, 0.32], [sx * (hw - seg / 2), 0.12, sz * hd], mat);
    box(group, [0.32, 0.16, seg], [sx * hw, 0.12, sz * (hd - seg / 2)], mat);
  }
  const hoverLight = new PointLight(desc.accentHex, 0, Math.max(w, d) * 1.45);
  hoverLight.position.set(0, Math.min(desc.labelHeightM * 0.72, 13), 0); group.add(hoverLight);
  return { id, group, haloMaterials: [mat], hoverLight };
}

function buildPropellantTankFarm(root: Group, p: Palette) {
  const farm = subGroup(root, 'propellant-tank-farm');
  boxes(farm, [
    [[15.5, 0.26, 9.6], [22.5, 0.13, -21], p.concrete],
    [[15.8, 0.45, 0.32], [22.5, 0.36, -16.2], p.concrete], [[15.8, 0.45, 0.32], [22.5, 0.36, -25.8], p.concrete],
  ]);
  fuelSphere(farm, [17.8, 0.26, -21], 2.55, 'paint-white', p.red, p.steel);
  fuelSphere(farm, [23.6, 0.26, -21], 2.55, 'paint-white', p.red, p.steel);
  fuelSphere(farm, [28.4, 0.26, -21], 2.1, 'paint-white', p.safety, p.steel);
  const rack = subGroup(farm, 'pipe-rack');
  for (let x = 18; x <= 30; x += 4) {
    cyls(rack, [[0.14, 0.16, 3.1, [x, 1.55, -13.6], p.steel, 6], [0.14, 0.16, 3.1, [x, 1.55, -14.8], p.steel, 6]]);
    box(rack, [0.22, 0.22, 1.6], [x, 3.05, -14.2], p.steel);
  }
  boxes(rack, [[[1.2, 0.4, 2.2], [31.4, 0.2, -14.2], p.concrete], [[0.75, 0.72, 1.4], [31.4, 1.25, -14.2], p.steel]]);
  cyls(rack, [
    [0.22, 0.22, 14.0, [24.5, 3.32, -13.9], 'paint-white', 10, [0, 0, Math.PI / 2]],
    [0.18, 0.18, 14.0, [24.5, 3.32, -14.5], 'sofi-orange', 10, [0, 0, Math.PI / 2]],
    [0.22, 0.22, 3.1, [31.4, 1.85, -13.9], 'paint-white', 10],
    [0.18, 0.18, 3.1, [31.4, 1.85, -14.5], 'sofi-orange', 10],
    [0.18, 0.18, 3.9, [17.8, 3.32, -16.45], 'paint-white', 8, [Math.PI / 2, 0, 0]],
    [0.18, 0.18, 3.9, [23.6, 3.32, -16.45], 'paint-white', 8, [Math.PI / 2, 0, 0]],
  ]);
}

function buildGroundAndProps(root: Group, p: Palette, time: TimeOfDay) {
  const dusk = time === 'twilight';
  for (const [w, pos, mat] of [[720, [-40, -0.14, -20], p.desert], [420, [270, -0.06, -20], p.ocean]] as readonly [number, XYZ, Material][]) {
    const plane = new Mesh(new PlaneGeometry(w, 720), mat);
    plane.rotation.x = -Math.PI / 2; plane.position.set(pos[0], pos[1], pos[2]); plane.receiveShadow = true; root.add(plane);
  }
  boxes(root, [
    [[8, 0.32, 240], [62, 0.02, -10], p.concrete], [[14, 0.12, 240], [54, -0.04, -10], p.scrub],
    [[94, 0.16, 62], [-10, 0, 3], p.apron], [[14, 0.18, 28], [-18, 0.01, -30], p.apron],
    [[30, 0.22, 9], [28, 0.04, -6], p.concrete], [[0.35, 0.04, 30], [-18, 0.11, -29], p.safety],
    [[56, 0.04, 0.35], [-6, 0.11, 3], p.safety], [[0.35, 0.04, 18], [10, 0.11, 7], p.safety],
    [[32, 0.04, 0.35], [27, 0.16, -6], p.safety], [[48, 0.05, 0.28], [8, 0.14, -18], p.whiteStripe],
    [[18, 1.15, 2.4], [46, 0.42, 8.4], p.desert, [0, 0.18, 0]], [[16, 1.05, 2.2], [46, 0.38, -20.2], p.desert, [0, -0.12, 0]],
    [[2.4, 1.2, 14], [34.5, 0.44, -6], p.desert],
    [[85, 0.08, 0.08], [-8, 2.15, 32.5], p.steel], [[85, 0.06, 0.06], [-8, 1.25, 32.5], p.steel],
  ]);
  for (let x = -52; x <= 32; x += 8) box(root, [0.08, 0.03, 60], [x, 0.09, 3], p.asphalt);
  for (let z = -24; z <= 30; z += 8) box(root, [92, 0.03, 0.08], [-10, 0.09, z], p.asphalt);
  for (let x = -8; x <= 36; x += 7) box(root, [3.4, 0.04, 0.28], [x, 0.15, -18], p.safety);
  for (let x = -50; x <= 34; x += 6) cyl(root, 0.07, 0.07, 2.2, [x, 1.1, 32.5], p.steel, 6);

  const mesas: readonly [number, number, number, number, number, number][] = [
    [-190, -145, 48, 28, 0.4, 1.18], [-110, -185, 56, 34, 1.7, 0.86], [15, -195, 50, 24, 2.8, 1.32],
    [-215, -35, 40, 26, 3.6, 1.45], [-195, 95, 44, 21, 4.9, 0.78], [-40, -210, 62, 18, 5.5, 1.55],
  ];
  for (const [x, z, r, h, seed, stretch] of mesas) sculptMesa(root, x, z, r, h, seed, p.mesa, stretch);

  const floodlights = subGroup(root, 'floodlight-poles');
  const lamps: readonly [number, number, boolean][] = [
    [-46, 25, true], [-22, 26, false], [24, 26, true], [28, -27.5, false], [-32, -26, true],
  ];
  for (const [x, z, warm] of lamps) {
    cyl(floodlights, 0.12, 0.18, 10.5, [x, 5.25, z], p.steel, 8).name = 'floodlight-pole';
    boxes(floodlights, [[[1.5, 0.48, 0.5], [x, 10.6, z], 'paint-black'], [[1.15, 0.28, 0.25], [x, 10.55, z - 0.2], warm ? p.warmGlow : p.coolGlow]]);
    if (dusk) { const light = new PointLight(warm ? 0xffae56 : 0xaad9ff, 120, 42); light.position.set(x, 10.2, z); floodlights.add(light); }
  }
  fuelSphere(root, [-46, 0, -10], 2.5, 'paint-white', p.red, p.steel);
  fuelSphere(root, [-46, 0, -17], 2.5, 'sofi-orange', p.whiteStripe, p.steel);
  buildPropellantTankFarm(root, p);

  const taxi = subGroup(root, 'taxiway-lighting');
  for (let z = -37; z <= -21; z += 4) { addMarkerPost(taxi, -24.6, 0.1, z, p.amberMarker); addMarkerPost(taxi, -11.4, 0.1, z, p.amberMarker); }
  for (let x = 15; x <= 33; x += 6) { addMarkerPost(taxi, x, 0.15, -1.6, p.amberMarker); addMarkerPost(taxi, x, 0.15, -10.4, p.amberMarker); }
}

function buildTestStand(group: Group, p: Palette, owned: Set<Material>): MeshBasicMaterial {
  boxes(group, [
    [[21, 0.36, 19], [0, 0.18, 0], p.concrete], [[7.2, 0.2, 6.2], [0, 0.34, 0], 'tps-ablative'],
    [[5.6, 1.4, 4.4], [0, 0.9, -1.2], 'tps-ablative', [0.42, 0, 0]], [[3.2, 0.45, 0.45], [0, 15.1, 0], p.safety],
    [[5.2, 0.24, 0.24], [-4.2, 3.1, -3.5], 'paint-white'], [[5.2, 0.24, 0.24], [-4.2, 3.1, 3.1], 'paint-white'],
    [[5.8, 3.1, 6.2], [7.2, 1.8, 4.8], p.concrete], [[6.2, 0.42, 6.6], [7.2, 3.45, 4.8], 'paint-white'],
    [[0.22, 0.85, 3.4], [4.25, 2.35, 4.8], 'glass'],
  ]);
  for (const sx of [-1, 1]) {
    boxes(group, [[[1.2, 4.2, 8.6], [sx * 4.2, 2.2, 0], p.concrete], [[0.16, 0.08, 8.8], [sx * 4.2, 4.35, 0], p.safety]]);
    for (const sz of [-1, 1]) box(group, [0.32, 14.5, 0.32], [sx * 2.4, 7.6, sz * 2.4], 'nozzle-alloy');
  }
  for (const y of [4.8, 9.2, 13.6]) boxes(group, [[[5.6, 0.26, 5.6], [0, y, 0], p.steel], [[5.8, 0.09, 0.09], [0, y + 0.9, 2.85], p.safety]]);
  cyl(group, 0.55, 0.92, 2.2, [0, 7.1, 0], 'nozzle-alloy', 18);
  fuelSphere(group, [-7.2, 0.36, -4.4], 2.2, 'sofi-orange', p.whiteStripe, p.steel);
  fuelSphere(group, [-7.2, 0.36, 3.6], 2.1, 'paint-white', p.red, p.steel);
  const beaconMat = new MeshBasicMaterial({ color: 0xff4020 }); owned.add(beaconMat);
  const beacon = new Mesh(new SphereGeometry(0.32, 10, 8), beaconMat); beacon.position.set(2.4, 15.6, 2.4); group.add(beacon);
  return beaconMat;
}

function buildVab(group: Group, p: Palette) {
  boxes(group, [
    [[25, 0.32, 21], [0, 0.16, 0], p.concrete], [[23.2, 9.2, 1.2], [0, 4.8, -9.2], 'paint-white'],
    [[18.8, 8.2, 0.4], [0, 4.4, 8.2], 'paint-black'], [[19.2, 0.22, 0.5], [0, 8.55, 8.35], p.steel],
    [[0.28, 8.1, 0.28], [-9.3, 4.3, 8.4], p.steel], [[0.28, 8.1, 0.28], [9.3, 4.3, 8.4], p.steel],
    [[18.4, 1.35, 0.65], [0, 9.2, 9.5], p.red], [[18.4, 0.35, 0.72], [0, 8.3, 9.55], p.safety],
    [[14.8, 0.5, 0.7], [0, 7.7, 11.4], p.safety], [[6.4, 0.18, 1.9], [0, 2.1, 3.6], 'paint-white'],
  ]);
  for (const sx of [-1, 1]) {
    boxes(group, [
      [[2.1, 8.8, 19.2], [sx * 10.6, 4.6, 0], 'paint-white'],
      [[3.2, 7.8, 0.42], [sx * 7.8, 4.2, 9.4], 'stainless'], [[0.35, 0.35, 22.5], [sx * 7.2, 7.6, 1.6], p.safety],
    ]);
    for (let z = -8; z <= 8; z += 4) box(group, [2.5, 8.9, 0.65], [sx * 10.6, 4.6, z], p.concrete);
  }
  const arch = new Mesh(new CylinderGeometry(11.6, 11.6, 19.6, 28, 1, false, 0, Math.PI), getMaterial('al-bare'));
  arch.rotation.set(Math.PI / 2, Math.PI / 2, 0); arch.position.set(0, 8.4, 0); arch.scale.set(0.56, 1, 1);
  arch.castShadow = arch.receiveShadow = true; group.add(arch);
  for (let z = -9; z <= 9; z += 3) {
    const rib = new Mesh(new TorusGeometry(11.68, 0.18, 8, 28, Math.PI), getMaterial('stainless'));
    rib.position.set(0, 8.4, z); rib.scale.set(1, 0.56, 1); group.add(rib);
  }
  cyl(group, 0.65, 1.15, 7.4, [0, 2.5, 3.2], 'al-bare', 16, [Math.PI / 2, 0, 0]);
}

function buildLab(group: Group, p: Palette): Group {
  boxes(group, [
    [[21, 0.3, 15], [0, 0.15, 0], p.concrete], [[18.4, 6.4, 11.8], [0, 3.5, 0], 'paint-white'],
    [[19.8, 0.58, 13.2], [0, 6.9, 0], p.concrete], [[18.6, 0.28, 12.1], [0, 7.32, 0], p.safety],
    [[15.4, 2.6, 0.28], [0, 4.1, 5.98], 'glass'], [[14.8, 2.2, 0.2], [0, 4.1, 5.7], p.warmGlow],
    [[0.28, 2.6, 8.2], [9.28, 4.1, 0], 'glass'],
  ]);
  for (let x = -7.2; x <= 7.2; x += 2.4) box(group, [0.22, 6.2, 0.68], [x, 3.5, 6.1], p.concrete);
  cyl(group, 1.1, 1.3, 4.8, [-7.2, 2.7, -4.4], 'stainless', 16);

  const radome = subGroup(group, 'geodesic-radome', [-4.5, 7.45, -0.5]);
  cyls(radome, [
    [2.45, 2.65, 1.2, [0, 0.6, 0], p.concrete, 12], [2.52, 2.52, 0.2, [0, 1.25, 0], p.steel, 16],
    [0.14, 0.24, 0.45, [0, 5.75, 0], p.red, 8],
  ]);
  const dome = new Mesh(new IcosahedronGeometry(2.55, 2), p.radome);
  dome.position.set(0, 3.1, 0); dome.castShadow = dome.receiveShadow = true; radome.add(dome);

  const dishPivot = subGroup(group, 'radar-dish', [3.8, 7.5, -1.0]);
  cyls(dishPivot, [
    [0.36, 0.52, 2.0, [0, 1.0, 0], p.steel, 12], [2.5, 0.55, 0.85, [0, 2.55, 0.45], 'al-bare', 22, [1.05, 0, 0]],
    [0.08, 0.08, 1.9, [0, 2.95, 1.15], p.red, 8, [1.05, 0, 0]],
  ]);
  const rim = new Mesh(new TorusGeometry(2.48, 0.1, 8, 24), getMaterial('stainless'));
  rim.position.set(0, 2.75, 0.8); rim.rotation.x = 1.05 - Math.PI / 2; dishPivot.add(rim);
  return dishPivot;
}

function buildRunway(group: Group, p: Palette): Group {
  boxes(group, [
    [[90, 0.16, 16], [0, 0.08, 0], p.asphalt], [[6.2, 3.8, 4.4], [-22, 2.0, 10.6], 'paint-white'],
    [[6.6, 1.6, 4.8], [-22, 4.6, 10.6], 'glass'], [[7.2, 0.32, 5.4], [-22, 5.55, 10.6], p.concrete],
  ]);
  for (const sz of [-1, 1]) box(group, [88, 0.04, 0.32], [0, 0.18, sz * 7.2], p.whiteStripe);
  for (let x = -34; x <= 34; x += 8.5) box(group, [4.6, 0.04, 0.36], [x, 0.18, 0], p.whiteStripe);
  for (const end of [-41, 41]) for (let z = -5.6; z <= 5.6; z += 1.6) box(group, [4.2, 0.04, 0.72], [end, 0.18, z], p.whiteStripe);
  const lights = subGroup(group, 'runway-lighting');
  for (const end of [-44.3, 44.3]) for (let z = -6.4; z <= 6.4; z += 1.6) addMarkerPost(lights, end, 0.16, z, Math.abs(z) > 4.2 ? p.whiteBeacon : p.greenBeacon);
  for (let x = -36; x <= 36; x += 12) for (const sz of [-1, 1]) addMarkerPost(lights, x, 0.12, sz * 8.15, p.whiteBeacon);
  cyl(group, 0.11, 0.14, 5.8, [26, 2.9, 9.6], p.red, 8);
  const windsock = subGroup(group, 'windsock', [26, 5.65, 9.6]);
  for (let i = 0; i < 4; i++) cyl(windsock, 0.46 - i * 0.07, 0.39 - i * 0.07, 0.72, [0.4 + i * 0.72, 0, 0], i % 2 === 0 ? p.red : p.whiteStripe, 12, [0, 0, Math.PI / 2]);
  return windsock;
}

function buildCoastalPad(group: Group, p: Palette, owned: Set<Material>): { beacon: MeshBasicMaterial; puffs: Mesh[] } {
  boxes(group, [
    [[22, 1.2, 19], [0, 0.6, 0], p.concrete], [[8.4, 0.55, 2.6], [0, 0.42, 7.6], 'tps-ablative'],
    [[12, 0.3, 3.2], [0, 1.12, 0], 'tps-ablative'], [[6.4, 0.24, 0.24], [-6.2, 1.6, 5.2], 'paint-white'],
  ]);
  for (const sz of [-1, 1]) box(group, [18, 0.06, 0.28], [0, 1.23, sz * 2.1], p.safety);

  const strongback = subGroup(group, 'strongback-tower', [-5.3, 1.2, -2.2]);
  box(strongback, [3.8, 0.9, 3.8], [0, 0.45, 0], p.steel);
  const spine = subGroup(strongback, 'strongback-spine', [0, 0.85, 0]); spine.rotation.z = 0.085;
  for (let i = 0; i < 6; i++) {
    const segMat = i % 2 === 0 ? p.red : p.whiteStripe, y0 = i * 3.2;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) box(spine, [0.24, 3.2, 0.24], [sx * 1.25, y0 + 1.6, sz * 1.25], segMat);
    box(spine, [2.85, 0.18, 2.85], [0, y0 + 3.15, 0], p.steel);
    for (const sz of [-1, 1]) box(spine, [3.2, 0.11, 0.11], [0, y0 + 1.6, sz * 1.25], segMat, [0, 0, i % 2 === 0 ? 0.82 : -0.82]);
  }
  boxes(spine, [[[4.5, 0.36, 0.48], [2.6, 11.4, 0.9], 'paint-white'], [[3.6, 0.28, 0.38], [2.1, 16.6, 0.6], 'paint-white']]);
  cyl(spine, 0.05, 0.13, 3.4, [0, 20.9, 0], 'stainless', 8);
  const beacon = new MeshBasicMaterial({ color: 0xff3b1c }); owned.add(beacon);
  const bulb = new Mesh(new SphereGeometry(0.32, 10, 8), beacon); bulb.position.set(0, 22.65, 0); spine.add(bulb);

  const deluge = subGroup(group, 'deluge-tower', [7.8, 1.2, -6.2]);
  box(deluge, [4.4, 0.7, 4.4], [0, 0.35, 0], p.concrete);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) cyl(deluge, 0.24, 0.32, 11.6, [sx * 1.35, 6.2, sz * 1.35], p.concrete, 8);
  cyls(deluge, [
    [0.48, 0.54, 11.8, [0, 6.2, 0], p.steel, 12], [2.35, 2.15, 3.8, [0, 13.6, 0], 'paint-white', 18],
    [2.4, 2.4, 0.42, [0, 13.6, 0], p.safety, 18], [0.35, 0.35, 6.5, [-3.0, 1.0, 3.4], p.steel, 8, [0, 0.8, Math.PI / 2]],
  ]);

  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const mast = subGroup(group, 'lightning-mast', [sx * 10.6, 0, sz * 9.0]);
    box(mast, [1.5, 1.1, 1.5], [0, 0.55, 0], p.concrete);
    cyls(mast, [[0.22, 0.42, 11.5, [0, 6.8, 0], p.whiteStripe, 8], [0.14, 0.22, 9.5, [0, 17.3, 0], p.red, 8], [0.03, 0.09, 4.4, [0, 24.2, 0], 'stainless', 6]]);
  }
  fuelSphere(group, [-9.2, 0, 5.2], 2.15, 'paint-white', p.red, p.steel);
  fuelSphere(group, [-9.2, 0, -6.2], 2.15, 'sofi-orange', p.whiteStripe, p.steel);
  const mistMat = new MeshBasicMaterial({ color: 0xe6f6ff, transparent: true, opacity: 0.34, depthWrite: false });
  owned.add(mistMat);
  const puffs = Array.from({ length: 6 }, () => { const puff = new Mesh(new SphereGeometry(0.42, 8, 6), mistMat); group.add(puff); return puff; });
  return { beacon, puffs };
}

export function buildSpaceCenterComplex(root: Group, time: TimeOfDay): ComplexBuildResult {
  const ownedMaterials = new Set<Material>(), palette = createPalette(time, ownedMaterials);
  buildGroundAndProps(root, palette, time);
  const facilities = new Map<SpaceCenterFacilityId, FacilityRig>();
  const makeGroup = (id: SpaceCenterFacilityId): Group => {
    const g = subGroup(root, `facility:${id}`, FACILITIES[id].anchor);
    g.userData.facilityId = id; return g;
  };
  const reg = <T>(id: SpaceCenterFacilityId, build: (g: Group) => T): T => {
    const g = makeGroup(id), res = build(g);
    facilities.set(id, addHoverHalo(g, id, ownedMaterials)); return res;
  };
  const towerBeacon = reg('teststand', g => buildTestStand(g, palette, ownedMaterials));
  reg('vab', g => buildVab(g, palette));
  const radarDish = reg('lab', g => buildLab(g, palette));
  const windsock = reg('runway', g => buildRunway(g, palette));
  const { beacon: padBeacon, puffs: vaporPuffs } = reg('pad', g => buildCoastalPad(g, palette, ownedMaterials));
  return { facilities, animated: { radarDish, windsock, padBeacon, towerBeacon, vaporPuffs }, ownedMaterials };
}
