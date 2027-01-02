import {
  BoxGeometry, BufferGeometry, CylinderGeometry, Float32BufferAttribute, Group, Mesh,
  MeshBasicMaterial, MeshStandardMaterial, PlaneGeometry, PointLight, SphereGeometry,
  TorusGeometry, type Material,
} from 'three/webgpu';
import type { MaterialId } from '../../contracts/hardware.ts';
import type { TimeOfDay } from '../../contracts/scenes.ts';
import { getMaterial } from '../../hardware/materials.ts';
import { FACILITIES, type SpaceCenterFacilityId } from './catalog.ts';

type XYZ = readonly [number, number, number];
type MatRef = Material | MaterialId;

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

interface Palette {
  readonly concrete: MeshStandardMaterial;
  readonly apron: MeshStandardMaterial;
  readonly asphalt: MeshStandardMaterial;
  readonly desert: MeshStandardMaterial;
  readonly scrub: MeshStandardMaterial;
  readonly ocean: MeshStandardMaterial;
  readonly mesa: MeshStandardMaterial;
  readonly steel: MeshStandardMaterial;
  readonly safety: MeshStandardMaterial;
  readonly red: MeshStandardMaterial;
  readonly warmGlow: MeshBasicMaterial;
  readonly coolGlow: MeshBasicMaterial;
  readonly whiteStripe: MeshStandardMaterial;
}

function createPalette(time: TimeOfDay, owned: Set<Material>): Palette {
  const dusk = time === 'twilight';
  const std = (color: number, roughness = 0.78, metalness = 0.08) => {
    const mat = new MeshStandardMaterial({ color, roughness, metalness });
    owned.add(mat);
    return mat;
  };
  const basic = (color: number) => {
    const mat = new MeshBasicMaterial({ color });
    owned.add(mat);
    return mat;
  };
  return {
    concrete: std(0xc4b9a6, 0.88, 0.03),
    apron: std(0xa89f90, 0.9, 0.02),
    asphalt: std(0x46433e, 0.92, 0.04),
    desert: std(0xd2b384, 0.96, 0.0),
    scrub: std(0x7c8051, 0.92, 0.0),
    ocean: std(dusk ? 0x183449 : 0x1c5978, 0.24, 0.14),
    mesa: Object.assign(std(0xffffff, 0.94, 0.0), { vertexColors: true }),
    steel: std(0x5d6a72, 0.52, 0.62),
    safety: std(0xf2a93b, 0.55, 0.12),
    red: std(0xc7452e, 0.56, 0.14),
    warmGlow: basic(dusk ? 0xffbe73 : 0xffe4b8),
    coolGlow: basic(dusk ? 0xb5e2ff : 0xeaf6ff),
    whiteStripe: std(0xece6d4, 0.82, 0.02),
  };
}

function box(parent: Group, size: XYZ, pos: XYZ, mat: MatRef, rot: XYZ = [0, 0, 0]): Mesh {
  const m = new Mesh(new BoxGeometry(...size), typeof mat === 'string' ? getMaterial(mat) : mat);
  m.position.set(...pos);
  m.rotation.set(...rot);
  m.castShadow = mat !== 'glass';
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

function cyl(parent: Group, rTop: number, rBot: number, h: number, pos: XYZ, mat: MatRef, seg = 16, rot: XYZ = [0, 0, 0]): Mesh {
  const m = new Mesh(new CylinderGeometry(rTop, rBot, h, seg), typeof mat === 'string' ? getMaterial(mat) : mat);
  m.position.set(...pos);
  m.rotation.set(...rot);
  m.castShadow = m.receiveShadow = true;
  parent.add(m);
  return m;
}

function sculptMesa(parent: Group, x: number, z: number, radius: number, height: number, seed: number, mat: Material, stretch = 1) {
  const segs = 28, rings = 11, pos: number[] = [], col: number[] = [], idx: number[] = [];
  const strata: readonly [number, number, number][] = [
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
  const cap = pos.length / 3;
  pos.push(0, height - 0.2, 0); col.push(0.84, 0.66, 0.44);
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

function fuelSphere(parent: Group, pos: XYZ, r: number, shell: MaterialId, bandMat: Material, steelMat: Material) {
  const sphere = new Mesh(new SphereGeometry(r, 22, 16), getMaterial(shell));
  sphere.position.set(pos[0], pos[1] + r + 1.1, pos[2]);
  sphere.castShadow = sphere.receiveShadow = true;
  parent.add(sphere);
  const band = new Mesh(new CylinderGeometry(r + 0.04, r + 0.04, 0.34, 22, 1, true), bandMat);
  band.position.copy(sphere.position);
  parent.add(band);
  for (const dx of [-1, 1]) for (const dz of [-1, 1]) {
    cyl(parent, 0.16, 0.2, r + 1.1, [pos[0] + dx * r * 0.62, (r + 1.1) / 2, pos[2] + dz * r * 0.62], steelMat, 8);
  }
}

function addHoverHalo(group: Group, id: SpaceCenterFacilityId, owned: Set<Material>): FacilityRig {
  const desc = FACILITIES[id];
  const [w, d] = desc.footprint;
  const hw = w / 2 + 0.9, hd = d / 2 + 0.9;
  const mat = new MeshBasicMaterial({ color: desc.accentHex, transparent: true, opacity: 0.14 });
  owned.add(mat);
  const seg = Math.min(4.2, w * 0.24, d * 0.24);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    box(group, [seg, 0.16, 0.32], [sx * (hw - seg / 2), 0.12, sz * hd], mat);
    box(group, [0.32, 0.16, seg], [sx * hw, 0.12, sz * (hd - seg / 2)], mat);
  }
  const hoverLight = new PointLight(desc.accentHex, 0, Math.max(w, d) * 1.45);
  hoverLight.position.set(0, Math.min(desc.labelHeightM * 0.72, 13), 0);
  group.add(hoverLight);
  return { id, group, haloMaterials: [mat], hoverLight };
}

function buildGroundAndProps(root: Group, p: Palette, time: TimeOfDay) {
  const dusk = time === 'twilight';
  const desert = new Mesh(new PlaneGeometry(720, 720), p.desert);
  desert.rotation.x = -Math.PI / 2;
  desert.position.set(-40, -0.14, -20);
  desert.receiveShadow = true;
  root.add(desert);

  const ocean = new Mesh(new PlaneGeometry(420, 720), p.ocean);
  ocean.rotation.x = -Math.PI / 2;
  ocean.position.set(270, -0.06, -20);
  ocean.receiveShadow = true;
  root.add(ocean);

  box(root, [8, 0.32, 240], [62, 0.02, -10], p.concrete);
  box(root, [14, 0.12, 240], [54, -0.04, -10], p.scrub);
  box(root, [94, 0.16, 62], [-10, 0, 3], p.apron);
  box(root, [14, 0.18, 28], [-18, 0.01, -30], p.apron);
  box(root, [30, 0.22, 9], [28, 0.04, -6], p.concrete);
  for (let x = -52; x <= 32; x += 8) box(root, [0.08, 0.03, 60], [x, 0.09, 3], p.asphalt);
  for (let z = -24; z <= 30; z += 8) box(root, [92, 0.03, 0.08], [-10, 0.09, z], p.asphalt);
  box(root, [0.35, 0.04, 30], [-18, 0.11, -29], p.safety);
  box(root, [56, 0.04, 0.35], [-6, 0.11, 3], p.safety);
  box(root, [0.35, 0.04, 18], [10, 0.11, 7], p.safety);
  box(root, [32, 0.04, 0.35], [27, 0.16, -6], p.safety);
  box(root, [48, 0.05, 0.28], [8, 0.14, -18], p.whiteStripe);
  for (let x = -8; x <= 36; x += 7) box(root, [3.4, 0.04, 0.28], [x, 0.15, -18], p.safety);
  box(root, [18, 1.15, 2.4], [46, 0.42, 8.4], p.desert, [0, 0.18, 0]);
  box(root, [16, 1.05, 2.2], [46, 0.38, -20.2], p.desert, [0, -0.12, 0]);
  box(root, [2.4, 1.2, 14], [34.5, 0.44, -6], p.desert);

  const mesas: readonly [number, number, number, number, number, number][] = [
    [-190, -145, 48, 28, 0.4, 1.18], [-110, -185, 56, 34, 1.7, 0.86], [15, -195, 50, 24, 2.8, 1.32],
    [-215, -35, 40, 26, 3.6, 1.45], [-195, 95, 44, 21, 4.9, 0.78], [-40, -210, 62, 18, 5.5, 1.55],
  ];
  for (const [x, z, r, h, seed, stretch] of mesas) sculptMesa(root, x, z, r, h, seed, p.mesa, stretch);

  for (let x = -50; x <= 34; x += 6) cyl(root, 0.07, 0.07, 2.2, [x, 1.1, 32.5], p.steel, 6);
  box(root, [85, 0.08, 0.08], [-8, 2.15, 32.5], p.steel);
  box(root, [85, 0.06, 0.06], [-8, 1.25, 32.5], p.steel);

  const lamps: readonly [number, number, boolean][] = [
    [-46, 25, true], [-22, 26, false], [24, 26, true], [28, -20, false], [-32, -26, true],
  ];
  for (const [x, z, warm] of lamps) {
    cyl(root, 0.12, 0.18, 10.5, [x, 5.25, z], p.steel, 8);
    box(root, [1.5, 0.48, 0.5], [x, 10.6, z], 'paint-black');
    box(root, [1.15, 0.28, 0.25], [x, 10.55, z - 0.2], warm ? p.warmGlow : p.coolGlow);
    if (dusk) {
      const light = new PointLight(warm ? 0xffae56 : 0xaad9ff, 120, 42);
      light.position.set(x, 10.2, z);
      root.add(light);
    }
  }
  fuelSphere(root, [-46, 0, -10], 2.5, 'paint-white', p.red, p.steel);
  fuelSphere(root, [-46, 0, -17], 2.5, 'sofi-orange', p.whiteStripe, p.steel);
}

function buildTestStand(group: Group, p: Palette, owned: Set<Material>): MeshBasicMaterial {
  box(group, [21, 0.36, 19], [0, 0.18, 0], p.concrete);
  box(group, [7.2, 0.2, 6.2], [0, 0.34, 0], 'tps-ablative');
  box(group, [5.6, 1.4, 4.4], [0, 0.9, -1.2], 'tps-ablative', [0.42, 0, 0]);
  for (const sx of [-1, 1]) {
    box(group, [1.2, 4.2, 8.6], [sx * 4.2, 2.2, 0], p.concrete);
    box(group, [0.16, 0.08, 8.8], [sx * 4.2, 4.35, 0], p.safety);
    for (const sz of [-1, 1]) box(group, [0.32, 14.5, 0.32], [sx * 2.4, 7.6, sz * 2.4], 'nozzle-alloy');
  }
  for (const y of [4.8, 9.2, 13.6]) {
    box(group, [5.6, 0.26, 5.6], [0, y, 0], p.steel);
    box(group, [5.8, 0.09, 0.09], [0, y + 0.9, 2.85], p.safety);
  }
  box(group, [3.2, 0.45, 0.45], [0, 15.1, 0], p.safety);
  cyl(group, 0.55, 0.92, 2.2, [0, 7.1, 0], 'nozzle-alloy', 18);
  fuelSphere(group, [-7.2, 0.36, -4.4], 2.2, 'sofi-orange', p.whiteStripe, p.steel);
  fuelSphere(group, [-7.2, 0.36, 3.6], 2.1, 'paint-white', p.red, p.steel);
  box(group, [5.2, 0.24, 0.24], [-4.2, 3.1, -3.5], 'paint-white');
  box(group, [5.2, 0.24, 0.24], [-4.2, 3.1, 3.1], 'paint-white');
  box(group, [5.8, 3.1, 6.2], [7.2, 1.8, 4.8], p.concrete);
  box(group, [6.2, 0.42, 6.6], [7.2, 3.45, 4.8], 'paint-white');
  box(group, [0.22, 0.85, 3.4], [4.25, 2.35, 4.8], 'glass');
  const beaconMat = new MeshBasicMaterial({ color: 0xff4020 });
  owned.add(beaconMat);
  const beacon = new Mesh(new SphereGeometry(0.32, 10, 8), beaconMat);
  beacon.position.set(2.4, 15.6, 2.4);
  group.add(beacon);
  return beaconMat;
}

function buildVab(group: Group, p: Palette) {
  box(group, [25, 0.32, 21], [0, 0.16, 0], p.concrete);
  for (const sx of [-1, 1]) {
    box(group, [2.1, 8.8, 19.2], [sx * 10.6, 4.6, 0], 'paint-white');
    for (let z = -8; z <= 8; z += 4) box(group, [2.5, 8.9, 0.65], [sx * 10.6, 4.6, z], p.concrete);
  }
  box(group, [23.2, 9.2, 1.2], [0, 4.8, -9.2], 'paint-white');
  const arch = new Mesh(new CylinderGeometry(11.6, 11.6, 19.6, 28, 1, false, 0, Math.PI), getMaterial('al-bare'));
  arch.rotation.set(Math.PI / 2, Math.PI / 2, 0);
  arch.position.set(0, 8.4, 0);
  arch.scale.set(0.56, 1, 1);
  arch.castShadow = arch.receiveShadow = true;
  group.add(arch);
  for (let z = -9; z <= 9; z += 3) {
    const rib = new Mesh(new TorusGeometry(11.68, 0.18, 8, 28, Math.PI), getMaterial('stainless'));
    rib.position.set(0, 8.4, z);
    rib.scale.set(1, 0.56, 1);
    group.add(rib);
  }
  box(group, [18.8, 8.2, 0.4], [0, 4.4, 8.2], 'paint-black');
  box(group, [19.2, 0.22, 0.5], [0, 8.55, 8.35], p.steel);
  box(group, [0.28, 8.1, 0.28], [-9.3, 4.3, 8.4], p.steel);
  box(group, [0.28, 8.1, 0.28], [9.3, 4.3, 8.4], p.steel);
  box(group, [18.4, 1.35, 0.65], [0, 9.2, 9.5], p.red);
  box(group, [18.4, 0.35, 0.72], [0, 8.3, 9.55], p.safety);
  for (const sx of [-1, 1]) {
    box(group, [3.2, 7.8, 0.42], [sx * 7.8, 4.2, 9.4], 'stainless');
    box(group, [0.35, 0.35, 22.5], [sx * 7.2, 7.6, 1.6], p.safety);
  }
  box(group, [14.8, 0.5, 0.7], [0, 7.7, 11.4], p.safety);
  cyl(group, 0.65, 1.15, 7.4, [0, 2.5, 3.2], 'al-bare', 16, [Math.PI / 2, 0, 0]);
  box(group, [6.4, 0.18, 1.9], [0, 2.1, 3.6], 'paint-white');
}

function buildLab(group: Group, p: Palette): Group {
  box(group, [21, 0.3, 15], [0, 0.15, 0], p.concrete);
  box(group, [18.4, 6.4, 11.8], [0, 3.5, 0], 'paint-white');
  box(group, [19.8, 0.58, 13.2], [0, 6.9, 0], p.concrete);
  box(group, [18.6, 0.28, 12.1], [0, 7.32, 0], p.safety);
  box(group, [15.4, 2.6, 0.28], [0, 4.1, 5.98], 'glass');
  box(group, [14.8, 2.2, 0.2], [0, 4.1, 5.7], p.warmGlow);
  box(group, [0.28, 2.6, 8.2], [9.28, 4.1, 0], 'glass');
  for (let x = -7.2; x <= 7.2; x += 2.4) box(group, [0.22, 6.2, 0.68], [x, 3.5, 6.1], p.concrete);
  cyl(group, 1.1, 1.3, 4.8, [-7.2, 2.7, -4.4], 'stainless', 16);
  const dishPivot = new Group();
  dishPivot.position.set(3.2, 7.5, -1.2);
  cyl(dishPivot, 0.36, 0.52, 2.0, [0, 1.0, 0], p.steel, 12);
  cyl(dishPivot, 2.5, 0.55, 0.85, [0, 2.55, 0.45], 'al-bare', 22, [1.05, 0, 0]);
  const rim = new Mesh(new TorusGeometry(2.48, 0.1, 8, 24), getMaterial('stainless'));
  rim.position.set(0, 2.75, 0.8);
  rim.rotation.x = 1.05 - Math.PI / 2;
  dishPivot.add(rim);
  cyl(dishPivot, 0.08, 0.08, 1.9, [0, 2.95, 1.15], p.red, 8, [1.05, 0, 0]);
  group.add(dishPivot);
  return dishPivot;
}

function buildRunway(group: Group, p: Palette): Group {
  box(group, [90, 0.16, 16], [0, 0.08, 0], p.asphalt);
  for (const sz of [-1, 1]) box(group, [88, 0.04, 0.32], [0, 0.18, sz * 7.2], p.whiteStripe);
  for (let x = -34; x <= 34; x += 8.5) box(group, [4.6, 0.04, 0.36], [x, 0.18, 0], p.whiteStripe);
  for (const end of [-41, 41]) {
    for (let z = -5.6; z <= 5.6; z += 1.6) box(group, [4.2, 0.04, 0.72], [end, 0.18, z], p.whiteStripe);
  }
  box(group, [6.2, 3.8, 4.4], [-22, 2.0, 10.6], 'paint-white');
  box(group, [6.6, 1.6, 4.8], [-22, 4.6, 10.6], 'glass');
  box(group, [7.2, 0.32, 5.4], [-22, 5.55, 10.6], p.concrete);
  cyl(group, 0.11, 0.14, 5.8, [26, 2.9, 9.6], p.red, 8);
  const windsock = new Group();
  windsock.position.set(26, 5.65, 9.6);
  for (let i = 0; i < 4; i++) {
    cyl(windsock, 0.46 - i * 0.07, 0.39 - i * 0.07, 0.72, [0.4 + i * 0.72, 0, 0], i % 2 === 0 ? p.red : p.whiteStripe, 12, [0, 0, Math.PI / 2]);
  }
  group.add(windsock);
  return windsock;
}

function buildCoastalPad(group: Group, p: Palette, owned: Set<Material>): { beacon: MeshBasicMaterial; puffs: Mesh[] } {
  box(group, [22, 1.2, 19], [0, 0.6, 0], p.concrete);
  box(group, [8.4, 0.55, 2.6], [0, 0.42, 7.6], 'tps-ablative');
  box(group, [12, 0.3, 3.2], [0, 1.12, 0], 'tps-ablative');
  for (const sz of [-1, 1]) box(group, [18, 0.06, 0.28], [0, 1.23, sz * 2.1], p.safety);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    box(group, [0.28, 19.5, 0.28], [-5.2 + sx * 1.35, 10.9, -2.2 + sz * 1.35], p.red);
  }
  for (let y = 4.2; y <= 19.2; y += 3.0) box(group, [3.3, 0.22, 3.3], [-5.2, y, -2.2], p.steel);
  box(group, [4.6, 0.35, 0.45], [-2.4, 12.6, -1.2], 'paint-white');
  cyl(group, 0.05, 0.14, 3.8, [-5.2, 22.4, -2.2], 'stainless', 8);
  fuelSphere(group, [-9.2, 0, 6.2], 2.15, 'paint-white', p.red, p.steel);
  fuelSphere(group, [-9.2, 0, -7.2], 2.15, 'sofi-orange', p.whiteStripe, p.steel);
  box(group, [6.4, 0.24, 0.24], [-6.2, 1.6, 6.2], 'paint-white');
  const beacon = new MeshBasicMaterial({ color: 0xff3b1c });
  owned.add(beacon);
  const bulb = new Mesh(new SphereGeometry(0.34, 10, 8), beacon);
  bulb.position.set(-5.2, 24.3, -2.2);
  group.add(bulb);
  const mistMat = new MeshBasicMaterial({ color: 0xe6f6ff, transparent: true, opacity: 0.34, depthWrite: false });
  owned.add(mistMat);
  const puffs = Array.from({ length: 6 }, () => {
    const puff = new Mesh(new SphereGeometry(0.42, 8, 6), mistMat);
    group.add(puff);
    return puff;
  });
  return { beacon, puffs };
}

export function buildSpaceCenterComplex(root: Group, time: TimeOfDay): ComplexBuildResult {
  const ownedMaterials = new Set<Material>();
  const palette = createPalette(time, ownedMaterials);
  buildGroundAndProps(root, palette, time);
  const facilities = new Map<SpaceCenterFacilityId, FacilityRig>();
  const makeGroup = (id: SpaceCenterFacilityId): Group => {
    const g = new Group();
    g.name = `facility:${id}`;
    g.userData.facilityId = id;
    g.position.set(...FACILITIES[id].anchor);
    root.add(g);
    return g;
  };
  const testStandGroup = makeGroup('teststand');
  const towerBeacon = buildTestStand(testStandGroup, palette, ownedMaterials);
  facilities.set('teststand', addHoverHalo(testStandGroup, 'teststand', ownedMaterials));

  const vabGroup = makeGroup('vab');
  buildVab(vabGroup, palette);
  facilities.set('vab', addHoverHalo(vabGroup, 'vab', ownedMaterials));

  const labGroup = makeGroup('lab');
  const radarDish = buildLab(labGroup, palette);
  facilities.set('lab', addHoverHalo(labGroup, 'lab', ownedMaterials));

  const runwayGroup = makeGroup('runway');
  const windsock = buildRunway(runwayGroup, palette);
  facilities.set('runway', addHoverHalo(runwayGroup, 'runway', ownedMaterials));

  const padGroup = makeGroup('pad');
  const { beacon: padBeacon, puffs: vaporPuffs } = buildCoastalPad(padGroup, palette, ownedMaterials);
  facilities.set('pad', addHoverHalo(padGroup, 'pad', ownedMaterials));

  return {
    facilities,
    animated: { radarDish, windsock, padBeacon, towerBeacon, vaporPuffs },
    ownedMaterials,
  };
}
