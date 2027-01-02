import * as THREE from 'three/webgpu';
import { getMaterial } from '../../hardware/materials.ts';
import type { HullViewMode, InternalSlotPlacement, RailId, WorkbenchDesign, WorkbenchDesignEvaluation } from './workbenchModel.ts';

const UP = new THREE.Vector3(0, 1, 0);
const CUTAWAY_START = Math.PI * 0.48, CUTAWAY_ARC = Math.PI * 1.32;
const toHullPos = (x: number, y: number, z: number) => new THREE.Vector3(x, z, y);

function makeTexture(w: number, h: number, px: (x: number, y: number) => [number, number, number]): THREE.DataTexture {
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const [r, g, b] = px(x, y); const i = (y * w + x) * 4; data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255;
  }
  const tex = new THREE.DataTexture(data, w, h); tex.needsUpdate = true; return tex;
}
const disposeChildGeometries = (root: THREE.Object3D) =>
  root.traverse(obj => { if (obj instanceof THREE.Mesh || obj instanceof THREE.Line) obj.geometry.dispose(); });

function buildHullProfile(shape: WorkbenchDesign['spec']['shape'], r: number, h: number, inset = 1): THREE.Vector2[] {
  const rr = Math.max(0.08, r * inset);
  if (shape === 'spherical') {
    return Array.from({ length: 19 }, (_, i) => {
      const a = -Math.PI * 0.44 + (i / 18) * (Math.PI * 0.88);
      return new THREE.Vector2(Math.max(0.05, Math.cos(a) * rr), h * 0.5 + Math.sin(a) * rr);
    });
  }
  const t = shape === 'conical' ? 0.35 : shape === 'lifting-body' ? 0.5 : 0.98;
  return [
    new THREE.Vector2(Math.max(0.05, rr * 0.92), 0.04), new THREE.Vector2(rr, h * 0.09),
    new THREE.Vector2(rr * (0.65 + 0.35 * t), h * 0.56),
    new THREE.Vector2(Math.max(0.08, rr * t), h * 0.94), new THREE.Vector2(Math.max(0.06, rr * t * 0.86), h),
  ];
}

function buildCutawayStrip(outer: readonly THREE.Vector2[], inner: readonly THREE.Vector2[], ang: number): THREE.BufferGeometry {
  const s = Math.sin(ang), c = Math.cos(ang), n = Math.min(outer.length, inner.length);
  const pos: number[] = [], idx: number[] = [];
  for (let i = 0; i < n; i++) {
    const o = outer[i]!, inn = inner[i]!;
    pos.push(o.x * s, o.y, o.x * c, inn.x * s, inn.y, inn.x * c);
    if (i < n - 1) idx.push(2 * i, 2 * i + 1, 2 * (i + 1), 2 * i + 1, 2 * (i + 1) + 1, 2 * (i + 1));
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

export interface WorkbenchSceneOptions {
  readonly scene: THREE.Scene; readonly camera: THREE.PerspectiveCamera; readonly canvas: HTMLElement;
  readonly onSelectSlot?: (slotId: string | null) => void; readonly onSelectRail?: (rail: RailId) => void;
}

export class WorkbenchScene {
  private readonly root = new THREE.Group();
  private readonly bayGroup = new THREE.Group();
  private readonly hullMount = new THREE.Group();
  private readonly dynamicGroup = new THREE.Group();
  private readonly markersGroup = new THREE.Group();
  private readonly ownedMaterials: THREE.Material[] = [];
  private readonly ownedTextures: THREE.Texture[] = [];
  private readonly ownedGeometries: THREE.BufferGeometry[] = [];
  private readonly events = new AbortController();
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointer = new THREE.Vector2();
  private readonly mats: Record<'xray' | 'power' | 'coolant' | 'avionics' | 'water' | 'mfd' | 'led' | 'flange' | 'seat', THREE.Material>;
  private readonly markers: { readonly com: THREE.Group; readonly axisRod: THREE.Mesh; readonly offsetBar: THREE.Mesh; readonly liftArrow: THREE.Group; readonly selectRing: THREE.Mesh };
  private desired = { yaw: 0.68, elevation: 0.28, distance: 4.9, target: new THREE.Vector3(0, 1.85, 0) };
  private orbit = { yaw: 0.68, elevation: 0.28, distance: 4.9, target: new THREE.Vector3(0, 1.85, 0) };
  private started = false;
  private drag?: { pointerId: number; button: number; shift: boolean; x: number; y: number; downX: number; downY: number };
  private readonly prevBackground: THREE.Scene['background'];
  private readonly prevFog: THREE.Scene['fog'];
  private readonly prevTouchAction: string;

  constructor(private readonly opts: WorkbenchSceneOptions) {
    this.root.name = 'workbench-bay-root';
    this.prevBackground = opts.scene.background; this.prevFog = opts.scene.fog;
    opts.scene.background = new THREE.Color(0x16120f); opts.scene.fog = new THREE.FogExp2(0x16120f, 0.02);
    opts.scene.add(this.root);
    this.hullMount.name = 'workbench-hull-mount'; this.hullMount.position.set(0, 0.62, 0);
    this.dynamicGroup.name = 'workbench-component-assembly'; this.markersGroup.name = 'workbench-markers';
    this.hullMount.add(this.dynamicGroup, this.markersGroup); this.root.add(this.bayGroup, this.hullMount);
    this.mats = {
      xray: this.trackMat(new THREE.MeshPhysicalMaterial({ color: 0x7ec8e3, roughness: 0.15, metalness: 0.1, transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide })),
      power: this.trackMat(new THREE.MeshBasicMaterial({ color: 0xffc15a })),
      coolant: this.trackMat(new THREE.MeshBasicMaterial({ color: 0x4af0ff })),
      avionics: this.trackMat(new THREE.MeshBasicMaterial({ color: 0x5dffb0 })),
      water: this.trackMat(new THREE.MeshStandardMaterial({ color: 0x2d94bf, roughness: 0.28, metalness: 0.15, transparent: true, opacity: 0.85 })),
      mfd: this.trackMat(new THREE.MeshBasicMaterial({ color: 0x4be3ff })),
      led: this.trackMat(new THREE.MeshBasicMaterial({ color: 0x89e8bc })),
      flange: this.trackMat(new THREE.MeshStandardMaterial({ color: 0xd7c08a, roughness: 0.28, metalness: 0.82, side: THREE.DoubleSide })),
      seat: this.trackMat(new THREE.MeshStandardMaterial({ color: 0x2a3138, roughness: 0.62, metalness: 0.18 })),
    };
    this.setupBayAndLights();
    this.markers = this.createMarkers();
    this.markersGroup.add(this.markers.axisRod, this.markers.offsetBar, this.markers.com, this.markers.liftArrow, this.markers.selectRing);
    this.prevTouchAction = opts.canvas.style.touchAction; this.bindInput();
  }

  private trackMat<T extends THREE.Material>(m: T): T { this.ownedMaterials.push(m); return m; }
  private trackGeo<T extends THREE.BufferGeometry>(g: T): T { this.ownedGeometries.push(g); return g; }

  private setupBayAndLights(): void {
    const key = new THREE.DirectionalLight(0xffe2b8, 2.85); key.position.set(5.4, 11.2, 5.2); key.castShadow = true;
    const fill = new THREE.PointLight(0x8eb7d8, 28, 22); fill.position.set(-4.8, 3.8, 4.2);
    const rim = new THREE.DirectionalLight(0xffc27a, 1.15); rim.position.set(-3.2, 4.4, -6.2);
    const warm = new THREE.PointLight(0xffb56a, 34, 18); warm.position.set(3.8, 2.4, -3.6);
    this.root.add(new THREE.HemisphereLight(0xf0e2cc, 0x2a241e, 1.15), key, fill, rim, warm);
    const gridTex = makeTexture(128, 128, (x, y) => (x < 3 || y < 3) ? [92, 78, 62] : (x % 32 < 2 || y % 32 < 2) ? [52, 44, 36] : [32, 28, 24]);
    gridTex.wrapS = gridTex.wrapT = THREE.RepeatWrapping; gridTex.repeat.set(12, 12); this.ownedTextures.push(gridTex);
    const floor = new THREE.Mesh(this.trackGeo(new THREE.PlaneGeometry(36, 36)), this.trackMat(new THREE.MeshStandardMaterial({ map: gridTex, roughness: 0.7, metalness: 0.14 })));
    floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true;
    const base = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(1.55, 1.8, 0.36, 32)), getMaterial('paint-black')); base.position.y = 0.18;
    const deck = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(1.38, 1.46, 0.24, 32)), getMaterial('al-bare')); deck.position.y = 0.48;
    const trim = new THREE.Mesh(this.trackGeo(new THREE.TorusGeometry(1.42, 0.03, 10, 48)), getMaterial('mli-gold'));
    trim.rotation.x = Math.PI / 2; trim.position.y = 0.6; this.bayGroup.add(floor, base, deck, trim);
  }

  private createMarkers() {
    const checker = makeTexture(64, 32, (x, y) => ((Math.floor(x / 16) + Math.floor(y / 16)) & 1) === 0 ? [246, 192, 56] : [22, 25, 30]);
    this.ownedTextures.push(checker);
    const overlayMat = (color: number, opacity = 0.9) => this.trackMat(new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true, opacity }));
    const com = new THREE.Group(); com.name = 'com-marker';
    const ball = new THREE.Mesh(this.trackGeo(new THREE.SphereGeometry(0.145, 22, 16)), this.trackMat(new THREE.MeshBasicMaterial({ map: checker, depthTest: false, transparent: true, opacity: 0.98 })));
    const gold = this.trackMat(new THREE.MeshStandardMaterial({ color: 0xf0c14a, roughness: 0.22, metalness: 0.88, emissive: 0x6a4a10, emissiveIntensity: 0.35 }));
    const core = new THREE.Mesh(this.trackGeo(new THREE.SphereGeometry(0.09, 18, 14)), gold);
    const rMat = overlayMat(0xf6c344);
    const r1 = new THREE.Mesh(this.trackGeo(new THREE.TorusGeometry(0.2, 0.014, 8, 32)), rMat);
    const r2 = new THREE.Mesh(this.trackGeo(new THREE.TorusGeometry(0.2, 0.014, 8, 32)), rMat); r2.rotation.y = Math.PI / 2;
    ball.renderOrder = core.renderOrder = r1.renderOrder = r2.renderOrder = 22; com.add(ball, core, r1, r2);
    const axisRod = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(0.008, 0.008, 1, 8)), this.trackMat(new THREE.MeshBasicMaterial({ color: 0x9aa9b8, transparent: true, opacity: 0.55 })));
    const offsetBar = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(0.02, 0.02, 1, 8)), overlayMat(0xffc477, 0.92)); offsetBar.renderOrder = 21;
    const liftArrow = new THREE.Group(); liftArrow.name = 'reentry-lift-vector';
    const liftMat = overlayMat(0x4be3ff, 0.96);
    const shaft = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(0.028, 0.028, 0.62, 10)), liftMat);
    const cone = new THREE.Mesh(this.trackGeo(new THREE.ConeGeometry(0.085, 0.22, 14)), liftMat);
    const fin = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.16, 0.018, 0.05)), liftMat);
    shaft.position.y = 0.31; cone.position.y = 0.72; fin.position.y = 0.18; shaft.renderOrder = cone.renderOrder = fin.renderOrder = 21;
    liftArrow.add(shaft, cone, fin);
    const selectRing = new THREE.Mesh(this.trackGeo(new THREE.TorusGeometry(0.24, 0.015, 8, 32)), overlayMat(0xffc477));
    selectRing.renderOrder = 20; selectRing.visible = false;
    return { com, axisRod, offsetBar, liftArrow, selectRing };
  }

  setDesign(design: WorkbenchDesign, ev: WorkbenchDesignEvaluation, viewMode: HullViewMode, selectedSlotId: string | null): void {
    disposeChildGeometries(this.dynamicGroup); this.dynamicGroup.clear();
    const { spec } = design, r = spec.diameterM * 0.5, h = spec.lengthM;
    this.buildHullShell(spec, viewMode); this.buildRailsAndPanel(spec.panel, r, h);
    for (const slot of design.slots) this.buildInternalModule(slot, r);
    this.buildBusConduits(design.buses, r, h); this.updateMarkers(design, ev, selectedSlotId);
  }

  private buildHullShell(spec: WorkbenchDesign['spec'], viewMode: HullViewMode): void {
    const r = spec.diameterM * 0.5, h = spec.lengthM;
    const arc = viewMode === 'cutaway' ? CUTAWAY_ARC : Math.PI * 2, start = viewMode === 'cutaway' ? CUTAWAY_START : 0;
    const scaleLifting = (m: THREE.Object3D) => { if (spec.shape === 'lifting-body') m.scale.set(1.12, 1, 0.72); };
    const outerProfile = buildHullProfile(spec.shape, r, h, 1);
    const outer = new THREE.Mesh(new THREE.LatheGeometry(outerProfile, 38, start, arc), viewMode === 'xray' ? this.mats.xray : getMaterial(spec.alloy));
    outer.name = 'hull-outer'; outer.castShadow = viewMode !== 'xray'; outer.receiveShadow = true; scaleLifting(outer); this.dynamicGroup.add(outer);
    if (viewMode === 'cutaway') {
      const innerProfile = buildHullProfile(spec.shape, r, h, 0.94);
      const inner = new THREE.Mesh(new THREE.LatheGeometry([...innerProfile].reverse(), 38, start, arc), getMaterial('al-bare'));
      inner.name = 'hull-inner-liner'; scaleLifting(inner); this.dynamicGroup.add(inner);
      for (const ang of [start, start + arc]) {
        const wall = new THREE.Mesh(buildCutawayStrip(outerProfile, innerProfile, ang), this.mats.flange);
        wall.name = 'cutaway-wall-thickness';
        scaleLifting(wall);
        this.dynamicGroup.add(wall);
      }
    }
    if (spec.heatshieldMm > 0) {
      const tpsH = Math.max(0.06, Math.min(0.24, spec.heatshieldMm / 420)), tpsR = spec.shape === 'spherical' ? r * 0.62 : r * 1.015;
      const tps = new THREE.Mesh(new THREE.CylinderGeometry(tpsR, tpsR * 0.96, tpsH, 32), getMaterial('tps-ablative'));
      tps.name = 'ablative-heatshield'; tps.position.y = tpsH * 0.45; scaleLifting(tps); this.dynamicGroup.add(tps);
    }
    const dockR = spec.shape === 'conical' ? r * 0.34 : spec.shape === 'lifting-body' ? r * 0.44 : r * 0.38;
    const dock = new THREE.Mesh(new THREE.TorusGeometry(dockR, 0.045, 10, 32), getMaterial('stainless'));
    dock.name = 'docking-ring'; dock.rotation.x = Math.PI / 2; dock.position.y = h; this.dynamicGroup.add(dock);
    for (const frac of [0.22, 0.52, 0.78]) {
      const rr = spec.shape === 'conical' ? r * (1 - 0.62 * frac) * 0.94 : spec.shape === 'spherical' ? Math.max(0.18, Math.sin(frac * Math.PI) * r * 0.94) : r * 0.94;
      const rib = new THREE.Mesh(new THREE.TorusGeometry(rr, 0.016, 8, 32, arc), getMaterial('nozzle-alloy'));
      rib.rotation.set(-Math.PI / 2, 0, start - Math.PI / 2); rib.position.y = h * frac; scaleLifting(rib); this.dynamicGroup.add(rib);
    }
  }

  private buildRailsAndPanel(panel: WorkbenchDesign['spec']['panel'], r: number, h: number): void {
    const railR = r * 0.72;
    for (const [id, rx, rz] of [['port', -railR, 0], ['starboard', railR, 0], ['dorsal', 0, railR], ['ventral', 0, -railR]] as const) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.036, h * 0.76, 0.036), getMaterial('al-bare'));
      post.name = `rail-${id}`; post.position.set(rx, h * 0.48, rz); post.userData.railId = id; this.dynamicGroup.add(post);
    }
    if (panel === 'none') return;
    const pg = new THREE.Group(); pg.name = `instrument-panel-${panel}`; pg.position.set(0, h * 0.63, -r * 0.34); pg.rotation.x = 0.35;
    const w = Math.min(0.86, r * 0.72); pg.add(new THREE.Mesh(new THREE.BoxGeometry(w, 0.28, 0.07), getMaterial('paint-black')));
    if (panel === 'analog') {
      for (const f of [-0.32, 0, 0.32]) { const dial = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.02, 14), getMaterial('paint-white')); dial.rotation.x = Math.PI / 2; dial.position.set(w * f, 0.02, 0.04); pg.add(dial); }
    } else if (panel === 'digital') {
      for (const f of [-0.24, 0.24]) { const seg = new THREE.Mesh(new THREE.BoxGeometry(w * 0.36, 0.14, 0.02), this.mats.led); seg.position.set(w * f, 0.01, 0.04); pg.add(seg); }
    } else { const mfd = new THREE.Mesh(new THREE.BoxGeometry(w * 0.86, 0.18, 0.02), this.mats.mfd); mfd.position.set(0, 0.01, 0.04); pg.add(mfd); }
    this.dynamicGroup.add(pg);
  }

  private buildInternalModule(slot: InternalSlotPlacement, hullR: number): void {
    const node = new THREE.Group(); node.name = slot.slotId; node.position.copy(toHullPos(...slot.offsetM));
    const s = Math.max(0.65, Math.min(1.15, hullR));
    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0, rx = 0) => {
      const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.x = rx; m.userData.slotId = slot.slotId; m.userData.railId = slot.rail; node.add(m);
    };
    if (slot.kind === 'crew-seat') {
      add(new THREE.BoxGeometry(0.44 * s, 0.08 * s, 0.38 * s), this.mats.seat, 0, -0.14 * s, 0.08 * s);
      add(new THREE.BoxGeometry(0.42 * s, 0.54 * s, 0.09 * s), this.mats.seat, 0, 0.14 * s, -0.1 * s, -0.22);
      add(new THREE.BoxGeometry(0.26 * s, 0.14 * s, 0.1 * s), getMaterial('paint-white'), 0, 0.44 * s, -0.14 * s);
      add(new THREE.BoxGeometry(0.08 * s, 0.28 * s, 0.22 * s), getMaterial('carbon'), -0.24 * s, 0.02 * s, 0.02 * s);
      add(new THREE.BoxGeometry(0.08 * s, 0.28 * s, 0.22 * s), getMaterial('carbon'), 0.24 * s, 0.02 * s, 0.02 * s);
      add(new THREE.BoxGeometry(0.28 * s, 0.03 * s, 0.04 * s), getMaterial('mli-gold'), 0, 0.08 * s, 0.16 * s);
    } else if (slot.kind === 'o2-tank') {
      add(new THREE.SphereGeometry(0.19 * s, 18, 14), getMaterial('al-bare'));
      add(new THREE.TorusGeometry(0.195 * s, 0.016 * s, 8, 24), getMaterial('stainless'), 0, 0, 0, Math.PI / 2);
      add(new THREE.CylinderGeometry(0.035 * s, 0.04 * s, 0.08 * s, 10), getMaterial('stainless'), 0, 0.2 * s, 0);
    } else if (slot.kind === 'water-wall') {
      add(new THREE.BoxGeometry(0.32 * s, 0.42 * s, 0.11 * s), this.mats.water);
      add(new THREE.BoxGeometry(0.35 * s, 0.04 * s, 0.13 * s), getMaterial('al-bare'), 0, 0.21 * s, 0);
      add(new THREE.BoxGeometry(0.35 * s, 0.04 * s, 0.13 * s), getMaterial('al-bare'), 0, -0.21 * s, 0);
    } else if (slot.kind === 'battery') {
      add(new THREE.BoxGeometry(0.3 * s, 0.26 * s, 0.22 * s), getMaterial('paint-black'));
      for (const dy of [-0.09, -0.03, 0.03, 0.09]) add(new THREE.BoxGeometry(0.32 * s, 0.02 * s, 0.24 * s), getMaterial('mli-gold'), 0, dy * s, 0);
      add(new THREE.BoxGeometry(0.08 * s, 0.04 * s, 0.04 * s), this.mats.power, 0.12 * s, 0.12 * s, 0.1 * s);
    } else if (slot.kind === 'fuel-cell') {
      add(new THREE.CylinderGeometry(0.14 * s, 0.14 * s, 0.36 * s, 14), getMaterial('stainless'));
      add(new THREE.CylinderGeometry(0.16 * s, 0.16 * s, 0.06 * s, 14), getMaterial('nozzle-alloy'), 0, 0.12 * s, 0);
    } else if (slot.kind === 'avionics') {
      add(new THREE.BoxGeometry(0.3 * s, 0.22 * s, 0.22 * s), getMaterial('mli-gold'));
      add(new THREE.BoxGeometry(0.26 * s, 0.16 * s, 0.03 * s), getMaterial('paint-black'), 0, 0, 0.11 * s);
      add(new THREE.BoxGeometry(0.16 * s, 0.028 * s, 0.04 * s), this.mats.led, 0, 0.04 * s, 0.12 * s);
      add(new THREE.BoxGeometry(0.05 * s, 0.05 * s, 0.05 * s), getMaterial('stainless'), -0.1 * s, -0.06 * s, 0.12 * s);
    } else if (slot.kind === 'rcs-pod') {
      add(new THREE.CylinderGeometry(0.12 * s, 0.14 * s, 0.16 * s, 12), getMaterial('stainless'));
      for (const [dx, dz] of [[0.14, 0], [-0.14, 0], [0, 0.14], [0, -0.14]] as const) add(new THREE.ConeGeometry(0.04 * s, 0.11 * s, 8), getMaterial('nozzle-alloy'), dx * s, 0, dz * s);
    } else {
      add(new THREE.BoxGeometry(0.24 * s, 0.24 * s, 0.24 * s), getMaterial('paint-white'));
      add(new THREE.CylinderGeometry(0.08 * s, 0.09 * s, 0.12 * s, 12), getMaterial('glass'), 0, 0.14 * s, 0);
    }
    this.dynamicGroup.add(node);
  }

  private buildBusConduits(buses: WorkbenchDesign['buses'], r: number, h: number): void {
    const pipe = (name: string, pts: [number, number, number][], mat: THREE.Material, rad = 0.022) => {
      const curve = new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(...p)));
      const m = new THREE.Mesh(new THREE.TubeGeometry(curve, 22, rad, 8, false), mat); m.name = name; this.dynamicGroup.add(m);
    };
    const br = r * 0.64;
    pipe('bus-power-a', [[-br * 0.8, h * 0.16, -br * 0.35], [-br * 0.9, h * 0.5, 0], [-br * 0.45, h * 0.82, 0]], this.mats.power);
    if (buses.powerRedundant) pipe('bus-power-b', [[br * 0.8, h * 0.16, -br * 0.35], [br * 0.9, h * 0.5, 0], [br * 0.45, h * 0.82, 0]], this.mats.power);
    if (buses.coolantLoop) pipe('bus-coolant-loop', [[-br * 0.55, h * 0.22, br * 0.55], [0, h * 0.36, br * 0.82], [br * 0.55, h * 0.64, br * 0.55], [0, h * 0.78, br * 0.35]], this.mats.coolant, 0.024);
    if (buses.backupAvionics) pipe('bus-backup-avionics', [[br * 0.3, h * 0.26, -br * 0.6], [br * 0.38, h * 0.55, -br * 0.42], [0, h * 0.74, -br * 0.22]], this.mats.avionics, 0.02);
  }

  private updateMarkers(design: WorkbenchDesign, ev: WorkbenchDesignEvaluation, selectedSlotId: string | null): void {
    const h = design.spec.lengthM, { axisRod, com, offsetBar, liftArrow, selectRing } = this.markers;
    axisRod.scale.set(1, h + 0.55, 1); axisRod.position.set(0, h * 0.5, 0);
    const comPos = toHullPos(...ev.comHullM), axisAnchor = new THREE.Vector3(0, comPos.y, 0); com.position.copy(comPos);
    const delta = comPos.clone().sub(axisAnchor), latLen = delta.length(); offsetBar.visible = latLen > 0.012;
    if (offsetBar.visible) { offsetBar.position.copy(axisAnchor).add(comPos).multiplyScalar(0.5); offsetBar.scale.set(1, latLen, 1); offsetBar.quaternion.setFromUnitVectors(UP, delta.clone().normalize()); }
    liftArrow.visible = ev.reentryLiftToDrag >= 0.05 && latLen > 0.01;
    if (liftArrow.visible) { liftArrow.position.set(0, 0.14, 0); liftArrow.quaternion.setFromUnitVectors(UP, delta.clone().normalize().negate()); liftArrow.scale.setScalar(0.78 + Math.min(1.25, ev.reentryLiftToDrag * 1.55)); }
    const sel = design.slots.find(s => s.slotId === selectedSlotId); selectRing.visible = Boolean(sel);
    if (sel) selectRing.position.copy(toHullPos(...sel.offsetM));
  }

  recenter(): void { this.desired = { yaw: 0.68, elevation: 0.28, distance: 4.9, target: new THREE.Vector3(0, 1.85, 0) }; }

  private bindInput(): void {
    const { canvas } = this.opts; canvas.style.touchAction = 'none'; const sig = { signal: this.events.signal };
    canvas.addEventListener('pointerdown', e => {
      if (this.drag) return; canvas.setPointerCapture(e.pointerId);
      this.drag = { pointerId: e.pointerId, button: e.button, shift: e.shiftKey, x: e.clientX, y: e.clientY, downX: e.clientX, downY: e.clientY };
    }, sig);
    canvas.addEventListener('pointermove', e => {
      if (this.drag?.pointerId !== e.pointerId) return;
      const dx = e.clientX - this.drag.x, dy = e.clientY - this.drag.y; this.drag.x = e.clientX; this.drag.y = e.clientY;
      if (this.drag.button === 2 || this.drag.button === 1 || this.drag.shift) {
        const s = this.desired.distance * 0.0014;
        this.desired.target.addScaledVector(new THREE.Vector3().setFromMatrixColumn(this.opts.camera.matrixWorld, 0), -dx * s)
          .addScaledVector(new THREE.Vector3().setFromMatrixColumn(this.opts.camera.matrixWorld, 1), dy * s);
        this.desired.target.y = THREE.MathUtils.clamp(this.desired.target.y, 0.5, 5.5);
      } else { this.desired.yaw -= dx * 0.007; this.desired.elevation = THREE.MathUtils.clamp(this.desired.elevation + dy * 0.007, -0.2, 1.28); }
    }, sig);
    canvas.addEventListener('pointerup', e => {
      if (this.drag?.pointerId !== e.pointerId) return;
      const moved = Math.hypot(e.clientX - this.drag.downX, e.clientY - this.drag.downY), isLeft = this.drag.button === 0 && !this.drag.shift; this.drag = undefined;
      if (isLeft && moved < 5) this.pick(e.clientX, e.clientY);
    }, sig);
    canvas.addEventListener('lostpointercapture', e => { if (e.pointerId === this.drag?.pointerId) this.drag = undefined; }, sig);
    canvas.addEventListener('wheel', e => {
      e.preventDefault(); this.desired.distance = THREE.MathUtils.clamp(this.desired.distance * Math.exp(THREE.MathUtils.clamp(e.deltaY * 0.0012, -0.6, 0.6)), 2.2, 12.0);
    }, { ...sig, passive: false });
    canvas.addEventListener('contextmenu', e => e.preventDefault(), sig); canvas.addEventListener('dblclick', () => this.recenter(), sig);
  }

  private pick(clientX: number, clientY: number): void {
    const rect = this.opts.canvas.getBoundingClientRect();
    this.pointer.set(((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1, -((clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1);
    this.raycaster.setFromCamera(this.pointer, this.opts.camera);
    for (const hit of this.raycaster.intersectObject(this.dynamicGroup, true)) {
      if (hit.object.userData.slotId) { this.opts.onSelectSlot?.(hit.object.userData.slotId as string); return; }
      if (hit.object.userData.railId) { this.opts.onSelectRail?.(hit.object.userData.railId as RailId); return; }
    }
  }

  update(dtSec: number): void {
    const dt = Math.min(0.1, Math.max(0, dtSec)), k = this.started ? 1 - Math.exp(-10 * dt) : 1;
    this.orbit.yaw = THREE.MathUtils.lerp(this.orbit.yaw, this.desired.yaw, k);
    this.orbit.elevation = THREE.MathUtils.lerp(this.orbit.elevation, this.desired.elevation, k);
    this.orbit.distance = THREE.MathUtils.lerp(this.orbit.distance, this.desired.distance, k);
    this.orbit.target.lerp(this.desired.target, k); this.started = true;
    const offset = new THREE.Vector3().setFromSphericalCoords(this.orbit.distance, Math.PI / 2 - this.orbit.elevation, this.orbit.yaw);
    this.opts.camera.position.copy(this.orbit.target).add(offset); this.opts.camera.position.y = Math.max(0.55, this.opts.camera.position.y);
    this.opts.camera.up.set(0, 1, 0); this.opts.camera.lookAt(this.orbit.target); this.markers.selectRing.rotation.y += dt * 1.4;
  }

  dispose(): void {
    this.events.abort(); this.opts.canvas.style.touchAction = this.prevTouchAction; disposeChildGeometries(this.dynamicGroup);
    for (const g of this.ownedGeometries) g.dispose(); for (const m of this.ownedMaterials) m.dispose(); for (const t of this.ownedTextures) t.dispose();
    this.opts.scene.remove(this.root); this.opts.scene.background = this.prevBackground; this.opts.scene.fog = this.prevFog;
  }
}
