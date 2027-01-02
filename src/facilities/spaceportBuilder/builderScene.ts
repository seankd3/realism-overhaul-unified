import {
  BoxGeometry, BufferGeometry, Color, CylinderGeometry, DoubleSide, Float32BufferAttribute, Group,
  MathUtils, Mesh, MeshBasicMaterial, MeshStandardMaterial, Object3D, Plane, PlaneGeometry, Raycaster,
  RingGeometry, SphereGeometry, TorusGeometry, Vector2, Vector3, type Material, type PerspectiveCamera, type Scene,
} from 'three/webgpu';
import type { MaterialId } from '../../contracts/hardware.ts';
import type { TimeOfDay } from '../../contracts/scenes.ts';
import { getMaterial } from '../../hardware/materials.ts';
import { CLASS_RANK, type Facility, type SpaceportState } from '../../program/spaceport.ts';
import { Atmosphere, sunDirection } from '../../world/atmosphere.ts';
import { adaptAtmosphereWebGL } from '../../world/webgl.ts';
import {
  buildCandidateFacility, getAllSiteFacilities, getFacilityRadii, getSpaceportLinks,
  previewPlacement, type BuildCatalogEntry, type PlacementPreview,
} from './builderState.ts';

type XYZ = readonly [number, number, number];
type MatRef = Material | MaterialId;
type Palette = ReturnType<typeof createPalette>;

export interface SpaceportBuilderSceneOptions {
  readonly scene: Scene; readonly camera: PerspectiveCamera; readonly time: TimeOfDay;
  readonly site: SpaceportState; readonly backend?: 'webgpu' | 'webgl'; readonly canvas?: HTMLElement | null;
  readonly onSelectFacility?: (facilityId: string | null) => void;
  readonly onPreviewChange?: (preview: PlacementPreview | null, pos: { xM: number; zM: number } | null) => void;
  readonly onAttemptPlace?: (entry: BuildCatalogEntry, xM: number, zM: number) => void;
  readonly onCancelBuild?: () => void;
}

const DEFAULT_CAM = { targetX: -50, targetZ: 20, yaw: 0.34, pitch: 0.64, distance: 760 };
const GROUND_PLANE = new Plane(new Vector3(0, 1, 0), 0);
const APRON_LIMIT_M = 1100, SNAP_M = 5;

function createPalette(time: TimeOfDay, owned: Set<Material>) {
  const dusk = time === 'twilight';
  const std = (color: number, roughness = 0.8, metalness = 0.08, extra = {}) => {
    const m = new MeshStandardMaterial({ color, roughness, metalness, ...extra }); owned.add(m); return m;
  };
  const bas = (color: number, opacity = 1, vertexColors = false) => {
    const m = new MeshBasicMaterial({ color, side: DoubleSide, transparent: opacity < 1, opacity, depthWrite: opacity >= 1, vertexColors });
    owned.add(m); return m;
  };
  return {
    concrete: std(0xc7bca9, 0.88, 0.03), apron: std(0xb3a895, 0.92, 0.02), asphalt: std(0x3f3c38, 0.92, 0.04),
    gravel: std(0x8e8372, 0.96, 0.01), desert: std(0xc9a878, 0.96, 0), mesa: Object.assign(std(0xffffff, 0.94, 0), { vertexColors: true }),
    ocean: std(dusk ? 0x173247 : 0x1a5474, 0.22, 0.16), steel: std(0x5e6b73, 0.5, 0.64), safety: std(0xf2a93b, 0.52, 0.12),
    red: std(0xc8452e, 0.54, 0.14), whiteStripe: std(0xeee8d7, 0.8, 0.02), warmGlow: bas(dusk ? 0xffbe73 : 0xffe4b8),
    gridLine: bas(0x6f6454, 0.28), blastFade: bas(0xe84234, 0.42, true), acousticFade: bas(0xf4a836, 0.32, true),
    blastRim: bas(0xff5245, 0.82), acousticRim: bas(0xffbe55, 0.7), selectRing: bas(0x89e8bc, 0.85), buildTint: bas(0xffc477, 0.35),
    ghostBody: std(0x3de08c, 0.45, 0.15, { transparent: true, opacity: 0.56 }), ghostFootprint: bas(0x3de08c, 0.42),
    ghostBlast: bas(0xe84234, 0.4, true), ghostAcoustic: bas(0xf4a836, 0.28, true),
    ghostLinkPipe: bas(0xffc477, 0.72), ghostLinkRoad: bas(0x89e8bc, 0.72),
  };
}

const matOf = (m: MatRef, ov?: Material) => ov ?? (typeof m === 'string' ? getMaterial(m) : m);
const clearGeoms = (g: Group) => { g.traverse(n => { if (n instanceof Mesh) n.geometry.dispose(); }); g.clear(); };

function addMesh(p: Group, geom: BoxGeometry | CylinderGeometry | SphereGeometry | TorusGeometry | RingGeometry | BufferGeometry, pos: XYZ, m: MatRef, ov?: Material, rot: XYZ = [0, 0, 0]) {
  const mesh = new Mesh(geom, matOf(m, ov));
  mesh.position.set(...pos); mesh.rotation.set(...rot);
  const flat = geom instanceof RingGeometry || geom.userData.flatRing === true;
  mesh.castShadow = !ov && m !== 'glass' && !flat; mesh.receiveShadow = !ov && !flat;
  p.add(mesh); return mesh;
}
const box = (p: Group, s: XYZ, pos: XYZ, m: MatRef, ov?: Material, rot?: XYZ) => addMesh(p, new BoxGeometry(...s), pos, m, ov, rot);
const cyl = (p: Group, rT: number, rB: number, h: number, pos: XYZ, m: MatRef, ov?: Material, seg = 14, rot?: XYZ) => addMesh(p, new CylinderGeometry(rT, rB, h, seg), pos, m, ov, rot);
const flatRing = (p: Group, rIn: number, rOut: number, y: number, m: Material, name: string) => {
  const mesh = addMesh(p, new RingGeometry(Math.max(0, rIn), Math.max(rIn + 0.5, rOut), 64), [0, y, 0], m, undefined, [-Math.PI / 2, 0, 0]); mesh.name = name; return mesh;
};
function fadeRing(p: Group, rIn: number, rOut: number, y: number, m: Material, name: string) {
  const inner = Math.max(0.4, rIn), outer = Math.max(inner + 0.6, rOut), segs = 72, rings = 5;
  const pos: number[] = [], col: number[] = [], idx: number[] = [];
  for (let i = 0; i <= rings; i++) {
    const t = i / rings, r = inner + (outer - inner) * t, f = t * t;
    for (let j = 0; j <= segs; j++) { const a = j / segs * Math.PI * 2; pos.push(Math.cos(a) * r, 0, Math.sin(a) * r); col.push(f, f, f); }
  }
  for (let i = 0; i < rings; i++) for (let j = 0; j < segs; j++) { const a = i * (segs + 1) + j, b = a + segs + 1; idx.push(a, b, a + 1, a + 1, b, b + 1); }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new Float32BufferAttribute(col, 3)); geo.setIndex(idx); geo.userData.flatRing = true;
  const mesh = addMesh(p, geo, [0, y, 0], m); mesh.name = name; return mesh;
}
const addSeg = (p: Group, x1: number, z1: number, x2: number, z2: number, w: number, h: number, y: number, m: MatRef) => {
  const len = Math.hypot(x2 - x1, z2 - z1);
  if (len >= 0.5) box(p, [w, h, len], [(x1 + x2) * 0.5, y, (z1 + z2) * 0.5], m, undefined, [0, Math.atan2(x2 - x1, z2 - z1), 0]);
};

function sculptMesa(parent: Group, x: number, z: number, radius: number, height: number, seed: number, mat: Material, stretch = 1) {
  const segs = 26, rings = 10, pos: number[] = [], col: number[] = [], idx: number[] = [];
  const strata: readonly [number, number, number][] = [[0.76, 0.5, 0.3], [0.58, 0.35, 0.22], [0.84, 0.62, 0.38], [0.52, 0.3, 0.18]];
  for (let i = 0; i <= rings; i++) {
    const t = i / rings, cliff = t < 0.18 ? 1.24 - t * 1.15 : t > 0.86 ? 0.56 + (1 - t) * 1.5 : 0.78 + 0.08 * Math.sin(t * 20 + seed);
    const band = strata[Math.min(3, Math.floor(t * 4))]!;
    for (let j = 0; j <= segs; j++) {
      const a = j / segs * Math.PI * 2, r = radius * cliff * (1 + 0.09 * Math.sin(a * 3 + seed) + 0.05 * Math.sin(a * 8 - seed));
      pos.push(Math.cos(a) * r, t * height - 0.6, Math.sin(a) * r * stretch); col.push(band[0], band[1], band[2]);
    }
  }
  const cap = pos.length / 3; pos.push(0, height - 0.4, 0); col.push(0.82, 0.64, 0.42);
  for (let i = 0; i < rings; i++) for (let j = 0; j < segs; j++) { const a = i * (segs + 1) + j, b = a + segs + 1; idx.push(a, b, a + 1, a + 1, b, b + 1); }
  for (let j = 0; j < segs; j++) idx.push(rings * (segs + 1) + j, cap, rings * (segs + 1) + j + 1);
  const geo = new BufferGeometry(); geo.setAttribute('position', new Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new Float32BufferAttribute(col, 3)); geo.setIndex(idx); geo.computeVertexNormals();
  const mesh = new Mesh(geo, mat); mesh.position.set(x, 0, z); mesh.rotation.y = seed * 0.4;
  mesh.castShadow = mesh.receiveShadow = true; parent.add(mesh);
}

function cryoSphere(g: Group, pos: XYZ, r: number, shell: MaterialId, band: Material, p: Palette, ov?: Material) {
  addMesh(g, new SphereGeometry(r, 18, 12), [pos[0], pos[1] + r + 1.4, pos[2]], shell, ov);
  cyl(g, r + 0.1, r + 0.1, 0.5, [pos[0], pos[1] + r + 1.4, pos[2]], band, ov, 18);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) cyl(g, 0.25, 0.3, r + 1.4, [pos[0] + sx * r * 0.6, pos[1] + (r + 1.4) / 2, pos[2] + sz * r * 0.6], p.steel, ov, 6);
}

function buildFacilityArchitecture(f: Facility, p: Palette, dishes: Group[], ov?: Material): Group {
  const g = new Group(); g.name = `facility:${f.id}`; g.userData.facilityId = f.id;
  const sc = 'class' in f ? 0.78 + 0.28 * CLASS_RANK[f.class] : 1;
  const B = (s: XYZ, pos: XYZ, m: MatRef, rot?: XYZ) => box(g, s, pos, m, ov, rot);
  const C = (rT: number, rB: number, h: number, pos: XYZ, m: MatRef, seg?: number, rot?: XYZ) => cyl(g, rT, rB, h, pos, m, ov, seg, rot);
  const Bs = (specs: readonly (readonly [XYZ, XYZ, MatRef, XYZ?])[]) => { for (const [s, pos, m, rot] of specs) B(s, pos, m, rot); };
  if (f.type === 'vab') {
    Bs([[[58, 1.4, 50], [0, 0.7, 0], p.concrete], [[44, 52, 36], [0, 27, 0], 'paint-white'], [[16, 42, 1.2], [0, 22, 18.2], 'paint-black'],
      [[45.2, 3.2, 37.2], [0, 49, 0], p.red], [[45.4, 1.2, 37.4], [0, 46.2, 0], p.safety], [[28, 3.4, 10], [0, 54.5, 0], p.steel],
      [[46, 0.7, 1.1], [0, 43.4, 18.4], p.steel], [[1.1, 42, 1.1], [-8.2, 22, 18.5], p.steel], [[1.1, 42, 1.1], [8.2, 22, 18.5], p.steel]]);
    for (let x = -18; x <= 18; x += 9) B([1.6, 52.4, 37.2], [x, 27, 0], p.concrete);
  } else if (f.type === 'hangar') {
    Bs([[[42, 1, 34], [0, 0.5, 0], p.concrete], [[3.2, 10, 30], [-17, 5.5, 0], 'paint-white'], [[3.2, 10, 30], [17, 5.5, 0], 'paint-white'],
      [[28, 9.6, 0.8], [0, 5.4, 14.2], 'paint-black'], [[34, 1.6, 1.2], [0, 11.4, 15.2], p.red], [[0.4, 9.4, 0.4], [-14.2, 5.3, 14.4], p.steel], [[0.4, 9.4, 0.4], [14.2, 5.3, 14.4], p.steel]]);
    const arch = addMesh(g, new CylinderGeometry(18.5, 18.5, 30.5, 22, 1, false, 0, Math.PI), [0, 10.2, 0], 'al-bare', ov, [Math.PI / 2, Math.PI / 2, 0]);
    arch.scale.set(0.55, 1, 1);
  } else if (f.type === 'launch-pad') {
    const w = 32 * sc, h = 26 * sc, gx = -w * 0.28;
    Bs([[[w, 2.8, w * 0.9], [0, 1.4, 0], p.concrete], [[w * 0.55, 0.6, w * 0.25], [0, 2.9, 0], 'tps-ablative'], [[w * 0.4, 2.4, w * 0.22], [0, 1.6, -w * 0.22], 'tps-ablative', [0.35, 0, 0]],
      [[w * 0.32, 0.9, 1.1], [gx + w * 0.16, 2.8 + h * 0.65, 0], 'paint-white'], [[w * 0.7, 0.7, 1.6], [0, 0.7, w * 0.48], 'tps-ablative']]);
    for (const sx of [-1, 1]) B([w * 0.85, 0.2, 0.6], [0, 2.95, sx * w * 0.36], p.safety);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) B([0.65, h, 0.65], [gx + sx * 2.2, 2.8 + h / 2, sz * 2.2], p.red);
    for (let i = 1; i <= 4; i++) B([5.4, 0.5, 5.4], [gx, 2.8 + (h * i) / 4.2, 0], p.steel);
    C(0.12, 0.3, 8 * sc, [gx, 2.8 + h + 4 * sc, 0], 'stainless', 8);
    if (f.class === 'heavy' || f.class === 'super-heavy') for (const sz of [-1, 1]) B([0.6, h * 0.85, 0.6], [w * 0.28, 2.8 + h * 0.425, sz * 2.4], p.safety);
  } else if (f.type === 'test-stand') {
    Bs([[[28 * sc, 1.2, 24 * sc], [0, 0.6, 0], p.concrete], [[10 * sc, 4.2, 8 * sc], [0, 2.4, -2 * sc], 'tps-ablative', [0.4, 0, 0]],
      [[8.5 * sc, 0.8, 8.5 * sc], [0, 14 * sc, 0], p.steel], [[8.5 * sc, 0.8, 8.5 * sc], [0, 20.5 * sc, 0], p.safety],
      [[8, 4.2, 8], [10 * sc, 2.6, 6 * sc], p.concrete], [[0.4, 1.4, 4.8], [6 * sc - 0.1, 3.2, 6 * sc], 'glass']]);
    for (const sx of [-1, 1]) { B([1.8, 7, 12 * sc], [sx * 6 * sc, 4, 0], p.concrete); for (const sz of [-1, 1]) B([0.6, 20 * sc, 0.6], [sx * 3.4 * sc, 11 * sc, sz * 3.4 * sc], 'nozzle-alloy'); }
    C(1 * sc, 1.9 * sc, 4.2 * sc, [0, 10 * sc, 0], 'nozzle-alloy', 16);
  } else if (f.type === 'tank-farm') {
    Bs([[[42, 0.8, 36], [0, 0.4, 0], p.concrete], [[42.6, 1.4, 0.7], [0, 1.1, 18], p.safety], [[42.6, 1.4, 0.7], [0, 1.1, -18], p.safety], [[32, 0.7, 0.7], [0, 3.2, 1.2], 'stainless']]);
    cryoSphere(g, [-10, 0.8, -7], 5.6, 'paint-white', p.red, p, ov); cryoSphere(g, [8, 0.8, -7], 5.2, 'sofi-orange', p.whiteStripe, p, ov);
    C(2.8, 2.8, 16, [-9, 4.2, 9], 'al-bare', 16, [0, 0, Math.PI / 2]); C(2.6, 2.6, 16, [10, 4, 9], 'stainless', 16, [0, 0, Math.PI / 2]);
  } else if (f.type === 'runway') {
    const len = 140 * sc;
    Bs([[[len, 0.5, 22], [0, 0.25, 0], p.asphalt], [[10, 8, 8], [-len * 0.22, 4.2, 17], 'paint-white'], [[10.8, 2.8, 8.8], [-len * 0.22, 9.6, 17], 'glass'], [[11.8, 0.7, 9.8], [-len * 0.22, 11.4, 17], p.concrete]]);
    for (const sz of [-1, 1]) B([len - 6, 0.1, 0.6], [0, 0.55, sz * 9.8], p.whiteStripe);
    for (let x = -len * 0.4; x <= len * 0.4; x += 18) B([8.5, 0.1, 0.7], [x, 0.55, 0], p.whiteStripe);
  } else if (f.type === 'dsn-dish') {
    C(8.5, 10, 3.2, [0, 1.6, 0], p.concrete, 16); C(2.2, 3.2, 9, [0, 7.5, 0], p.steel, 12);
    const pivot = new Group(); pivot.position.set(0, 13, 0);
    cyl(pivot, 10.5, 2.4, 3.4, [0, 2.8, 1.4], 'al-bare', ov, 22, [0.95, 0, 0]);
    addMesh(pivot, new TorusGeometry(10.4, 0.42, 8, 24), [0, 3.7, 2.8], 'stainless', ov, [0.95 - Math.PI / 2, 0, 0]);
    cyl(pivot, 0.35, 0.35, 7.5, [0, 4.6, 4.2], p.red, ov, 8, [0.95, 0, 0]); g.add(pivot); if (!ov) dishes.push(pivot);
  } else if (f.type === 'liquefaction-plant' || f.type === 'isru-refinery') {
    Bs([[[28, 0.8, 24], [0, 0.4, 0], p.concrete], [[11, 7, 10], [7, 4.3, 4], 'paint-white'], [[9, 6, 4], [-5, 3.8, 6], 'al-bare'], [[16, 0.7, 0.7], [0, 8.2, 1], p.safety]]);
    C(2.6, 2.8, 22, [-6, 11.8, -3], 'stainless', 16); C(2.1, 2.2, 17, [1, 9.3, -4], 'al-bare', 16);
  } else if (f.type === 'power-tower') {
    Bs([[[16, 0.8, 16], [0, 0.4, 0], p.concrete], [[12, 0.9, 0.9], [0, 21, 0], p.safety], [[9, 0.8, 0.8], [0, 15.5, 0], p.steel], [[5.4, 3.4, 5.4], [0, 28, 0], 'mli-gold'], [[5, 3.6, 4], [4.5, 2.6, 4.2], 'al-bare']]);
    C(0.9, 2.6, 26, [0, 13.8, 0], p.steel, 8);
  } else if (f.type === 'habitat') {
    Bs([[[30, 0.8, 22], [0, 0.4, 0], p.concrete], [[26, 9.5, 16], [0, 5.5, 0], 'paint-white'], [[28.4, 1.1, 18.4], [0, 10.7, 0], p.concrete],
      [[26.8, 0.5, 16.8], [0, 11.5, 0], p.safety], [[22, 3.6, 0.5], [0, 6.2, 8.1], 'glass'], [[21, 3, 0.3], [0, 6.2, 7.7], p.warmGlow]]);
    C(0.18, 0.25, 7, [8, 14.8, -3], 'stainless', 8);
  }
  return g;
}

function addLinks(parent: Group, site: SpaceportState, p: Palette) {
  const links = getSpaceportLinks(site);
  for (const l of links.pipelines) {
    for (const [ax, az, bx, bz] of [[l.fromX, l.fromZ, l.toX, l.fromZ], [l.toX, l.fromZ, l.toX, l.toZ]] as const) {
      const len = Math.hypot(bx - ax, bz - az); if (len < 1) continue;
      const ang = Math.atan2(bx - ax, bz - az), nx = Math.cos(ang), nz = -Math.sin(ang);
      addSeg(parent, ax, az, bx, bz, 1.15, 1.15, 3.85, l.operational ? 'al-bare' : p.buildTint);
      addSeg(parent, ax + nx * 1.15, az + nz * 1.15, bx + nx * 1.15, bz + nz * 1.15, 0.62, 0.62, 3.85, p.safety);
      for (let i = 1, n = Math.max(1, Math.floor(len / 34)); i < n; i++) {
        const x = MathUtils.lerp(ax, bx, i / n) + nx * 0.4, z = MathUtils.lerp(az, bz, i / n) + nz * 0.4;
        box(parent, [0.38, 3.7, 0.38], [x - nx * 0.85, 1.85, z - nz * 0.85], p.steel, undefined, [0, ang, 0]);
        box(parent, [0.38, 3.7, 0.38], [x + nx * 0.85, 1.85, z + nz * 0.85], p.steel, undefined, [0, ang, 0]);
        box(parent, [2.5, 0.28, 0.55], [x, 3.55, z], p.steel, undefined, [0, ang, 0]);
      }
    }
  }
  for (const c of links.crawlerways) {
    if (Math.hypot(c.toX - c.fromX, c.toZ - c.fromZ) < 1) continue;
    const ang = Math.atan2(c.toX - c.fromX, c.toZ - c.fromZ), nx = Math.cos(ang), nz = -Math.sin(ang);
    addSeg(parent, c.fromX, c.fromZ, c.toX, c.toZ, 13.5, 0.28, 0.14, c.operational ? p.gravel : p.buildTint);
    for (const s of [-3.6, 3.6]) addSeg(parent, c.fromX + nx * s, c.fromZ + nz * s, c.toX + nx * s, c.toZ + nz * s, 2.8, 0.36, 0.18, p.concrete);
    for (const e of [-6.9, 6.9]) addSeg(parent, c.fromX + nx * e, c.fromZ + nz * e, c.toX + nx * e, c.toZ + nz * e, 0.4, 0.4, 0.2, p.safety);
  }
}

export class SpaceportBuilderScene {
  readonly root = new Group(); readonly atmosphere: Atmosphere;
  readonly facilitiesGroup = new Group(); readonly ringsGroup = new Group();
  readonly linksGroup = new Group(); readonly ghostGroup = new Group();
  private readonly ghostBodyGroup = new Group(); private readonly ghostLinkGroup = new Group();
  private readonly ownedMaterials = new Set<Material>(); private readonly palette: Palette;
  private readonly raycaster = new Raycaster(); private readonly ndc = new Vector2();
  private readonly hitPoint = new Vector3(); private readonly scratch = new Vector3();
  private readonly events = new AbortController(); private readonly dishes: Group[] = [];
  private readonly desired = { ...DEFAULT_CAM }; private readonly cam = { ...DEFAULT_CAM };
  private readonly selectionHalo: Mesh; private readonly opts: SpaceportBuilderSceneOptions;
  private site: SpaceportState; private activeTool: BuildCatalogEntry | null = null;
  private selectedId: string | null = null; private ghostPos: { xM: number; zM: number } | null = null;
  private ghostPreview: PlacementPreview | null = null;
  private drag: { id: number; mode: 'pan' | 'orbit'; sx: number; sy: number; lx: number; ly: number; moved: boolean } | null = null;
  private prevTouch = ''; private prevCursor = ''; private started = false; private disposed = false;

  constructor(options: SpaceportBuilderSceneOptions) {
    this.opts = options; this.site = options.site; this.root.name = 'SpaceportBuilderScene'; this.facilitiesGroup.name = 'SpaceportFacilities';
    this.ringsGroup.name = 'SafetyRadiusRings'; this.linksGroup.name = 'SpaceportLinks'; this.ghostGroup.name = 'PlacementGhost';
    this.atmosphere = new Atmosphere(options.time);
    if (options.backend === 'webgl') adaptAtmosphereWebGL(this.atmosphere, options.time, options.camera.far);
    this.atmosphere.sun.position.copy(sunDirection(options.time)).multiplyScalar(680); this.atmosphere.sun.intensity *= options.time === 'twilight' ? 1.05 : 1.18;
    Object.assign(this.atmosphere.sun.shadow.camera, { left: -650, right: 650, bottom: -650, top: 650, near: 20, far: 1600 });
    this.atmosphere.sun.shadow.camera.updateProjectionMatrix();
    this.palette = createPalette(options.time, this.ownedMaterials);
    this.buildTerrain();
    this.selectionHalo = flatRing(this.root, 26, 30, 0.52, this.palette.selectRing, 'selection-halo');
    this.selectionHalo.visible = false;
    this.ghostGroup.add(this.ghostBodyGroup, this.ghostLinkGroup); this.ghostGroup.visible = false;
    this.root.add(this.atmosphere, this.ringsGroup, this.linksGroup, this.facilitiesGroup, this.ghostGroup);
    options.scene.add(this.root); this.syncSite(options.site); this.bindCanvasEvents(); this.update(0);
  }

  private buildTerrain() {
    const t = new Group(); t.name = 'SpaceportTerrain';
    const plane = (w: number, d: number, x: number, y: number, m: Material) => {
      const mesh = new Mesh(new PlaneGeometry(w, d), m); mesh.rotation.x = -Math.PI / 2; mesh.position.set(x, y, 0); mesh.receiveShadow = true; t.add(mesh);
    };
    plane(3600, 3600, 0, -0.3, this.palette.desert);
    if (this.site.siteId === 'cape') plane(1600, 3600, 1450, -0.15, this.palette.ocean);
    plane(2200, 2200, 0, -0.05, this.palette.apron);
    for (let c = -1000; c <= 1000; c += 100) { box(t, [2000, 0.04, 0.8], [0, 0.02, c], this.palette.gridLine); box(t, [0.8, 0.04, 2000], [c, 0.02, 0], this.palette.gridLine); }
    for (let x = -900; x <= 900; x += 60) box(t, [0.18, 0.03, 1800], [x, 0.01, 0], this.palette.asphalt);
    for (const [x, z, r, h, seed, stretch] of [[-1150, -820, 210, 74, 0.5, 1.22], [-640, -1180, 250, 82, 1.8, 0.84], [240, -1200, 230, 62, 2.9, 1.36], [-1220, 380, 180, 58, 3.7, 1.48], [980, -980, 200, 54, 4.6, 0.76]] as const)
      sculptMesa(t, x, z, r, h, seed, this.palette.mesa, stretch);
    this.root.add(t);
  }

  syncSite(site: SpaceportState): void {
    this.site = site; this.dishes.length = 0;
    clearGeoms(this.facilitiesGroup); clearGeoms(this.ringsGroup); clearGeoms(this.linksGroup);
    const opIds = new Set(site.facilities.map(f => f.id));
    for (const f of getAllSiteFacilities(site)) {
      if (f.type === 'crawlerway') continue;
      const g = buildFacilityArchitecture(f, this.palette, this.dishes); g.position.set(f.xM, 0, f.zM);
      const r = getFacilityRadii(f);
      if (!opIds.has(f.id)) flatRing(g, Math.max(4, r.footprintRadiusM - 3), r.footprintRadiusM, 0.44, this.palette.buildTint, 'construction-marker');
      this.facilitiesGroup.add(g);
      if (r.blastRadiusM > 0 || r.acousticRadiusM > 0) {
        const rg = new Group(); rg.position.set(f.xM, 0, f.zM);
        if (r.blastRadiusM > 0) { fadeRing(rg, r.footprintRadiusM, r.blastRadiusM, 0.34, this.palette.blastFade, `ring:blast:${f.id}`); flatRing(rg, r.blastRadiusM - 1.6, r.blastRadiusM, 0.4, this.palette.blastRim, `ring:blast-rim:${f.id}`); }
        if (r.acousticRadiusM > 0) { fadeRing(rg, Math.max(r.blastRadiusM, r.footprintRadiusM), r.acousticRadiusM, 0.24, this.palette.acousticFade, `ring:acoustic:${f.id}`); flatRing(rg, r.acousticRadiusM - 1.6, r.acousticRadiusM, 0.3, this.palette.acousticRim, `ring:acoustic-rim:${f.id}`); }
        this.ringsGroup.add(rg);
      }
    }
    addLinks(this.linksGroup, site, this.palette); this.updateSelectionHalo();
    if (this.activeTool && this.ghostPos) this.setGhostAt(this.ghostPos.xM, this.ghostPos.zM);
  }

  setBuildTool(entry: BuildCatalogEntry | null): void {
    this.activeTool = entry; this.ghostPreview = null;
    clearGeoms(this.ghostBodyGroup); clearGeoms(this.ghostLinkGroup);
    if (!entry) { this.ghostGroup.visible = false; this.ghostPos = null; this.opts.onPreviewChange?.(null, null); if (this.opts.canvas) this.opts.canvas.style.cursor = 'grab'; return; }
    this.ghostBodyGroup.add(buildFacilityArchitecture(buildCandidateFacility(this.site, entry, 0, 0, '__ghost__'), this.palette, [], this.palette.ghostBody));
    flatRing(this.ghostBodyGroup, 0.5, entry.footprintRadiusM, 0.46, this.palette.ghostFootprint, 'ghost:footprint');
    if (entry.blastRadiusM > 0) fadeRing(this.ghostBodyGroup, entry.footprintRadiusM, entry.blastRadiusM, 0.42, this.palette.ghostBlast, 'ghost:blast');
    if (entry.acousticRadiusM > 0) fadeRing(this.ghostBodyGroup, Math.max(entry.blastRadiusM, entry.footprintRadiusM), entry.acousticRadiusM, 0.32, this.palette.ghostAcoustic, 'ghost:acoustic');
    if (this.opts.canvas) this.opts.canvas.style.cursor = 'crosshair';
    if (this.ghostPos) this.setGhostAt(this.ghostPos.xM, this.ghostPos.zM);
  }

  setSelectedFacility(facilityId: string | null): void { this.selectedId = facilityId; this.updateSelectionHalo(); }
  getGhostPreview(): PlacementPreview | null { return this.ghostPreview; }
  getGhostState() {
    return this.ghostPreview ? { valid: this.ghostPreview.valid, bodyColorHex: this.palette.ghostBody.color.getHex(), footprintColorHex: this.palette.ghostFootprint.color.getHex() } : null;
  }

  setGhostAt(rawX: number, rawZ: number): PlacementPreview | null {
    if (!this.activeTool) return null;
    const xM = MathUtils.clamp(Math.round(rawX / SNAP_M) * SNAP_M, -APRON_LIMIT_M, APRON_LIMIT_M);
    const zM = MathUtils.clamp(Math.round(rawZ / SNAP_M) * SNAP_M, -APRON_LIMIT_M, APRON_LIMIT_M);
    this.ghostPos = { xM, zM }; this.ghostBodyGroup.position.set(xM, 0, zM);
    const preview = previewPlacement(this.site, buildCandidateFacility(this.site, this.activeTool, xM, zM, '__ghost__'));
    this.ghostPreview = preview; this.ghostGroup.visible = true;
    const tint = new Color(preview.valid ? 0x3de08c : 0xff3030);
    this.palette.ghostBody.color.copy(tint); this.palette.ghostFootprint.color.copy(tint);
    this.palette.ghostBlast.color.setHex(preview.valid ? 0xe84234 : 0xff1e1e); this.palette.ghostBlast.opacity = preview.valid ? 0.4 : 0.55;
    this.palette.ghostAcoustic.color.setHex(preview.valid ? 0xf4a836 : 0xff2e2e); this.palette.ghostAcoustic.opacity = preview.valid ? 0.28 : 0.4;
    clearGeoms(this.ghostLinkGroup);
    const all = getAllSiteFacilities(this.site);
    const farm = preview.autoLinkFarmId ? all.find(f => f.id === preview.autoLinkFarmId) : null;
    const hall = preview.autoLinkHallId ? all.find(f => f.id === preview.autoLinkHallId) : null;
    if (farm) addSeg(this.ghostLinkGroup, farm.xM, farm.zM, xM, zM, 1.4, 0.8, 3.9, this.palette.ghostLinkPipe);
    if (hall) addSeg(this.ghostLinkGroup, hall.xM, hall.zM, xM, zM, 5, 0.3, 0.55, this.palette.ghostLinkRoad);
    this.opts.onPreviewChange?.(preview, { xM, zM }); return preview;
  }

  recenter(): void { Object.assign(this.desired, DEFAULT_CAM); }
  raycastGround(ndcX: number, ndcY: number) {
    if (this.disposed) return null;
    this.opts.camera.updateMatrixWorld(true); this.ndc.set(ndcX, ndcY); this.raycaster.setFromCamera(this.ndc, this.opts.camera);
    return this.raycaster.ray.intersectPlane(GROUND_PLANE, this.hitPoint) && Math.abs(this.hitPoint.x) <= APRON_LIMIT_M && Math.abs(this.hitPoint.z) <= APRON_LIMIT_M ? { xM: this.hitPoint.x, zM: this.hitPoint.z } : null;
  }
  raycastFacility(ndcX: number, ndcY: number): string | null {
    if (this.disposed) return null;
    this.facilitiesGroup.updateMatrixWorld(true); this.opts.camera.updateMatrixWorld(true);
    this.ndc.set(ndcX, ndcY); this.raycaster.setFromCamera(this.ndc, this.opts.camera);
    for (const hit of this.raycaster.intersectObjects(this.facilitiesGroup.children, true))
      for (let cur: Object3D | null = hit.object; cur; cur = cur.parent) if (typeof cur.userData.facilityId === 'string') return cur.userData.facilityId;
    return null;
  }

  update(dtSec: number): void {
    if (this.disposed) return;
    const dt = Math.max(0, Math.min(0.25, dtSec)), a = this.started ? 1 - Math.exp(-9 * dt) : 1;
    for (const k of ['targetX', 'targetZ', 'yaw', 'pitch', 'distance'] as const) this.cam[k] = MathUtils.lerp(this.cam[k], this.desired[k], a);
    this.started = true;
    const off = this.scratch.setFromSphericalCoords(this.cam.distance, Math.PI / 2 - this.cam.pitch, this.cam.yaw);
    this.opts.camera.position.set(this.cam.targetX + off.x, off.y, this.cam.targetZ + off.z);
    this.opts.camera.up.set(0, 1, 0); this.opts.camera.lookAt(this.cam.targetX, 0, this.cam.targetZ); this.opts.camera.updateMatrixWorld();
    for (const dish of this.dishes) dish.rotation.y += dt * 0.35;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true; this.events.abort();
    const c = this.opts.canvas;
    if (c) { if (this.drag && c.hasPointerCapture?.(this.drag.id)) c.releasePointerCapture(this.drag.id); c.style.touchAction = this.prevTouch; c.style.cursor = this.prevCursor; }
    this.drag = null; this.root.removeFromParent(); this.atmosphere.sun.dispose();
    const atmoMats = new Set<Material>();
    this.atmosphere.traverse(n => { if (n instanceof Mesh) { n.geometry.dispose(); for (const m of [n.material].flat()) atmoMats.add(m); } });
    atmoMats.forEach(m => m.dispose());
    this.root.traverse(n => { if (n instanceof Mesh && n.parent !== this.atmosphere) n.geometry.dispose(); });
    this.ownedMaterials.forEach(m => m.dispose());
  }

  private updateSelectionHalo() {
    const f = this.selectedId ? getAllSiteFacilities(this.site).find(x => x.id === this.selectedId) : null;
    this.selectionHalo.visible = Boolean(f);
    if (f) { this.selectionHalo.scale.setScalar(Math.max(18, getFacilityRadii(f).footprintRadiusM) / 28); this.selectionHalo.position.set(f.xM, 0.52, f.zM); }
  }
  private toNdc(cx: number, cy: number): [number, number] | null {
    const r = this.opts.canvas?.getBoundingClientRect();
    return r && r.width > 0 && r.height > 0 ? [((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1] : null;
  }
  private bindCanvasEvents() {
    const c = this.opts.canvas; if (!c) return;
    this.prevTouch = c.style.touchAction; this.prevCursor = c.style.cursor; c.style.touchAction = 'none'; c.style.cursor = 'grab';
    const opt = { signal: this.events.signal };
    c.addEventListener('pointerdown', e => {
      if (this.drag || (e.button !== 0 && e.button !== 1 && e.button !== 2)) return;
      c.setPointerCapture?.(e.pointerId);
      this.drag = { id: e.pointerId, mode: (e.button === 2 || e.button === 1 || e.shiftKey) ? 'orbit' : 'pan', sx: e.clientX, sy: e.clientY, lx: e.clientX, ly: e.clientY, moved: false };
    }, opt);
    c.addEventListener('pointermove', e => {
      if (this.drag && this.drag.id === e.pointerId) {
        const dx = e.clientX - this.drag.lx, dy = e.clientY - this.drag.ly;
        if (!this.drag.moved && Math.hypot(e.clientX - this.drag.sx, e.clientY - this.drag.sy) > 5) this.drag.moved = true;
        if (this.drag.moved) {
          if (this.drag.mode === 'orbit') { this.desired.yaw -= dx * 0.0055; this.desired.pitch = MathUtils.clamp(this.desired.pitch + dy * 0.0045, 0.2, 1.38); }
          else { const s = this.desired.distance * 0.0014, sn = Math.sin(this.cam.yaw), cs = Math.cos(this.cam.yaw);
            this.desired.targetX = MathUtils.clamp(this.desired.targetX - (dx * cs + dy * sn) * s, -950, 950);
            this.desired.targetZ = MathUtils.clamp(this.desired.targetZ - (-dx * sn + dy * cs) * s, -950, 950); }
          c.style.cursor = 'grabbing';
        }
        this.drag.lx = e.clientX; this.drag.ly = e.clientY; return;
      }
      const ndc = this.activeTool ? this.toNdc(e.clientX, e.clientY) : null;
      const pt = ndc ? this.raycastGround(ndc[0], ndc[1]) : null; if (pt) this.setGhostAt(pt.xM, pt.zM);
    }, opt);
    c.addEventListener('pointerup', e => {
      if (!this.drag || this.drag.id !== e.pointerId) return;
      const { moved, mode } = this.drag; this.drag = null;
      if (c.hasPointerCapture?.(e.pointerId)) c.releasePointerCapture(e.pointerId);
      c.style.cursor = this.activeTool ? 'crosshair' : 'grab'; if (moved) return;
      if (mode === 'orbit' && this.activeTool) { this.opts.onCancelBuild?.(); return; }
      const ndc = this.toNdc(e.clientX, e.clientY); if (!ndc) return;
      if (this.activeTool) { const pt = this.raycastGround(ndc[0], ndc[1]); if (pt) { this.setGhostAt(pt.xM, pt.zM); if (this.ghostPos) this.opts.onAttemptPlace?.(this.activeTool, this.ghostPos.xM, this.ghostPos.zM); } }
      else { const hit = this.raycastFacility(ndc[0], ndc[1]); this.setSelectedFacility(hit); this.opts.onSelectFacility?.(hit); }
    }, opt);
    c.addEventListener('wheel', e => {
      e.preventDefault(); const u = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? c.clientHeight : 1;
      this.desired.distance = MathUtils.clamp(this.desired.distance * Math.exp(MathUtils.clamp(e.deltaY * u * 0.001, -0.8, 0.8)), 140, 1650);
    }, { ...opt, passive: false });
    c.addEventListener('contextmenu', e => e.preventDefault(), opt); c.addEventListener('dblclick', () => this.recenter(), opt);
  }
}
