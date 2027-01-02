import * as THREE from 'three/webgpu';
import type { VesselBlueprint } from '../../contracts/hardware.ts';
import type { VabMode } from '../../contracts/scenes.ts';
import { MATERIAL_IDS } from '../../data/materials.ts';
import { batchRigid, block, group } from '../../hardware/geometry.ts';
import { getMaterial } from '../../hardware/materials.ts';
import { buildVesselMesh, type VesselMesh } from '../../hardware/vesselBuilder.ts';
import type { WindTunnelResult } from './windTunnel.ts';

const UP = new THREE.Vector3(0, 1, 0);
const STABILITY_HEX = { stable: 0x4ee59c, marginal: 0xffb74d, unstable: 0xff5c5c } as const;

function makeTexture(w: number, h: number, pixel: (x: number, y: number) => [number, number, number]): THREE.DataTexture {
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [r, g, b] = pixel(x, y);
      const i = (y * w + x) * 4;
      data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, w, h);
  tex.needsUpdate = true;
  return tex;
}

function disposeObjectGeometries(root: THREE.Object3D): void {
  root.traverse(obj => { if (obj instanceof THREE.Mesh) obj.geometry.dispose(); });
}

function disposeVesselResources(root: THREE.Object3D): void {
  const shared = new Set<THREE.Material>(MATERIAL_IDS.map(id => getMaterial(id)));
  const mats = new Set<THREE.Material>();
  root.traverse(obj => {
    if (!(obj instanceof THREE.Mesh)) return;
    obj.geometry.dispose();
    for (const m of [obj.material].flat()) if (m && !shared.has(m)) mats.add(m);
  });
  for (const m of mats) m.dispose();
}

export interface VabSceneOptions {
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly canvas: HTMLElement;
  readonly onSelectPart: (partId: string | null) => void;
}

export class VabScene {
  private readonly root = new THREE.Group();
  private readonly bayGroup = new THREE.Group();
  private readonly craftMount = new THREE.Group();
  private readonly markersGroup = new THREE.Group();
  private readonly streamlines: THREE.Mesh[] = [];
  private readonly ownedMaterials: THREE.Material[] = [];
  private readonly ownedTextures: THREE.Texture[] = [];
  private readonly ownedGeometries: THREE.BufferGeometry[] = [];
  private readonly events = new AbortController();
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointer = new THREE.Vector2();

  private vessel: VesselMesh | null = null;
  private mode: VabMode = 'hangar';
  private showMarkers = true;
  private windMach = 0.6;
  private flowPhase = 0;

  private readonly comMarker: THREE.Group;
  private readonly copMarker: THREE.Group;
  private readonly vectorBar: THREE.Mesh;
  private readonly vectorMat: THREE.MeshBasicMaterial;
  private readonly selectRing: THREE.Mesh;

  private desired = { yaw: 0.72, elevation: 0.28, distance: 17.5, target: new THREE.Vector3(0, 2.2, 0) };
  private orbit = { yaw: 0.72, elevation: 0.28, distance: 17.5, target: new THREE.Vector3(0, 2.2, 0) };
  private started = false;
  private drag?: { pointerId: number; button: number; shift: boolean; x: number; y: number; downX: number; downY: number };
  private readonly prevBackground: THREE.Scene['background'];
  private readonly prevFog: THREE.Scene['fog'];
  private readonly prevTouchAction: string;

  constructor(private readonly opts: VabSceneOptions) {
    this.root.name = 'vab-bay-root';
    this.prevBackground = opts.scene.background;
    this.prevFog = opts.scene.fog;
    opts.scene.background = new THREE.Color(0xd6e3ee);
    opts.scene.fog = new THREE.FogExp2(0xd6e3ee, 0.0055);
    opts.scene.add(this.root);
    this.root.add(this.bayGroup, this.craftMount);
    this.craftMount.add(this.markersGroup);

    this.setupLighting();
    const { com, cop, bar, barMat, selectRing } = this.createMarkers();
    this.comMarker = com;
    this.copMarker = cop;
    this.vectorBar = bar;
    this.vectorMat = barMat;
    this.selectRing = selectRing;
    this.craftMount.add(this.selectRing);

    this.buildBay('hangar');
    this.prevTouchAction = opts.canvas.style.touchAction;
    this.bindInput();
  }

  private trackMat<T extends THREE.Material>(m: T): T { this.ownedMaterials.push(m); return m; }
  private trackGeo<T extends THREE.BufferGeometry>(g: T): T { this.ownedGeometries.push(g); return g; }

  private setupLighting(): void {
    const hemi = new THREE.HemisphereLight(0xedf5ff, 0x8e8373, 1.45);
    const skylight = new THREE.DirectionalLight(0xfff5e4, 2.65);
    skylight.position.set(12, 26, 10);
    skylight.castShadow = true;
    skylight.shadow.mapSize.set(2048, 2048);
    skylight.shadow.camera.near = 2;
    skylight.shadow.camera.far = 75;
    skylight.shadow.camera.left = -22; skylight.shadow.camera.right = 22;
    skylight.shadow.camera.top = 24; skylight.shadow.camera.bottom = -22;
    const warmFill = new THREE.PointLight(0xffcf99, 110, 42);
    warmFill.position.set(-12, 10, 11);
    const coolRim = new THREE.PointLight(0x9fd2ff, 95, 42);
    coolRim.position.set(13, 9, -12);
    this.root.add(hemi, skylight, warmFill, coolRim);
  }

  private createMarkers() {
    const checkerTex = makeTexture(64, 32, (x, y) =>
      ((Math.floor(x / 16) + Math.floor(y / 16)) & 1) === 0 ? [244, 186, 52] : [26, 29, 34],
    );
    this.ownedTextures.push(checkerTex);

    const com = new THREE.Group();
    const comSphere = new THREE.Mesh(
      this.trackGeo(new THREE.SphereGeometry(0.32, 24, 16)),
      this.trackMat(new THREE.MeshBasicMaterial({ map: checkerTex, depthTest: false, transparent: true, opacity: 0.96 })),
    );
    const comRingMat = this.trackMat(new THREE.MeshBasicMaterial({ color: 0xf4c44e, depthTest: false, transparent: true, opacity: 0.85 }));
    const r1 = new THREE.Mesh(this.trackGeo(new THREE.TorusGeometry(0.46, 0.025, 10, 36)), comRingMat);
    const r2 = new THREE.Mesh(this.trackGeo(new THREE.TorusGeometry(0.46, 0.025, 10, 36)), comRingMat);
    r2.rotation.y = Math.PI / 2;
    comSphere.renderOrder = r1.renderOrder = r2.renderOrder = 22;
    com.add(comSphere, r1, r2);

    const cop = new THREE.Group();
    const copSphere = new THREE.Mesh(
      this.trackGeo(new THREE.SphereGeometry(0.29, 24, 16)),
      this.trackMat(new THREE.MeshBasicMaterial({ color: 0x35e0ff, depthTest: false, transparent: true, opacity: 0.9 })),
    );
    const copRing = new THREE.Mesh(
      this.trackGeo(new THREE.TorusGeometry(0.44, 0.028, 10, 36)),
      this.trackMat(new THREE.MeshBasicMaterial({ color: 0x9cf4ff, depthTest: false, transparent: true, opacity: 0.9 })),
    );
    copRing.rotation.x = Math.PI / 2;
    const arrow = new THREE.Mesh(
      this.trackGeo(new THREE.ConeGeometry(0.11, 0.42, 12)),
      this.trackMat(new THREE.MeshBasicMaterial({ color: 0x35e0ff, depthTest: false, transparent: true, opacity: 0.92 })),
    );
    arrow.position.set(0, 0.56, 0);
    copSphere.renderOrder = copRing.renderOrder = arrow.renderOrder = 23;
    cop.add(copSphere, copRing, arrow);

    const barMat = this.trackMat(new THREE.MeshBasicMaterial({ color: STABILITY_HEX.stable, depthTest: false, transparent: true, opacity: 0.9 }));
    const bar = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(0.055, 0.055, 1, 12)), barMat);
    bar.renderOrder = 20;

    const streamMat = this.trackMat(new THREE.MeshBasicMaterial({ color: 0x7ceaff, transparent: true, opacity: 0.28, depthWrite: false }));
    const streamGeo = this.trackGeo(new THREE.CylinderGeometry(0.018, 0.018, 3.2, 6));
    streamGeo.rotateX(Math.PI / 2);
    for (const [sx, sy] of [[-2.4, 0.6], [2.4, 0.6], [-1.3, 1.5], [1.3, 1.5], [-1.8, -0.5], [1.8, -0.5]] as const) {
      const m = new THREE.Mesh(streamGeo, streamMat);
      m.position.set(sx, sy, 0);
      this.streamlines.push(m);
      this.markersGroup.add(m);
    }
    this.markersGroup.add(com, cop, bar);

    const selectRing = new THREE.Mesh(
      this.trackGeo(new THREE.TorusGeometry(1, 0.032, 10, 48)),
      this.trackMat(new THREE.MeshBasicMaterial({ color: 0xffc477, depthTest: false, transparent: true, opacity: 0.88 })),
    );
    selectRing.renderOrder = 18;
    selectRing.visible = false;
    return { com, cop, bar, barMat, selectRing };
  }

  private buildBay(mode: VabMode): void {
    disposeObjectGeometries(this.bayGroup);
    this.bayGroup.clear();
    this.mode = mode;

    const floorTex = makeTexture(256, 256, (x, y) => {
      const b = (x < 4 || y < 4) ? 132 : (x % 64 < 2 || y % 64 < 2) ? 154 : 174;
      return [b, b - 2, b - 6];
    });
    floorTex.wrapS = floorTex.wrapT = THREE.RepeatWrapping;
    floorTex.repeat.set(16, 16);
    this.ownedTextures.push(floorTex);
    const floor = new THREE.Mesh(
      this.trackGeo(new THREE.PlaneGeometry(72, 72)),
      this.trackMat(new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.78, metalness: 0.06 })),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.bayGroup.add(floor);

    const structure = group(this.bayGroup, 'gantry');
    const isVab = mode === 'vab';
    const bayH = isVab ? 26 : 13;
    const spanX = isVab ? 13 : 19;
    for (const side of [-1, 1]) {
      for (const z of [-14, -4, 6, 16]) {
        block(structure, 'al-bare', [0.7, bayH, 0.7], [side * spanX, bayH / 2, z]);
        block(structure, 'paint-black', [1.15, 0.45, 1.15], [side * spanX, 0.225, z]);
      }
      block(structure, 'stainless', [0.5, 0.65, 32], [side * spanX, bayH - 0.5, 1]);
    }
    for (const z of [-14, -4, 6, 16]) block(structure, 'al-bare', [spanX * 2, 0.55, 0.45], [0, bayH - 0.3, z]);
    if (isVab) {
      block(structure, 'paint-black', [5.6, 0.42, 5.6], [0, 0.21, 0]);
      block(structure, 'al-bare', [4.2, 0.08, 4.2], [0, 0.45, 0]);
      for (const y of [6, 12, 18]) {
        block(structure, 'stainless', [4.5, 0.16, 2.2], [-spanX + 2.6, y, -4]);
        block(structure, 'paint-black', [4.5, 0.08, 0.08], [-spanX + 2.6, y + 0.9, -2.95]);
      }
    } else {
      block(structure, 'paint-black', [16, 0.03, 0.25], [0, 0.015, 9.5]);
      block(structure, 'paint-black', [16, 0.03, 0.25], [0, 0.015, -9.5]);
    }
    batchRigid(structure);

    const skyMat = this.trackMat(new THREE.MeshBasicMaterial({ color: 0xfff8eb }));
    for (const z of [-9, 1, 11]) {
      const strip = new THREE.Mesh(this.trackGeo(new THREE.PlaneGeometry(spanX * 1.4, 2.2)), skyMat);
      strip.rotation.x = Math.PI / 2;
      strip.position.set(0, bayH - 0.65, z);
      this.bayGroup.add(strip);
    }
  }

  setCraft(blueprint: VesselBlueprint, mode: VabMode, selectedPartId: string | null): void {
    if (mode !== this.mode) { this.buildBay(mode); this.recenter(mode); }
    if (this.vessel) { disposeVesselResources(this.vessel); this.craftMount.remove(this.vessel); }
    const vessel = buildVesselMesh(blueprint);
    for (const part of blueprint.parts) {
      const node = vessel.getObjectByName(part.id);
      if (!node) continue;
      node.traverse(child => { child.userData.partId = part.id; });
    }
    this.vessel = vessel;
    this.craftMount.add(vessel);
    this.craftMount.rotation.set(mode === 'vab' ? -Math.PI / 2 : 0, 0, 0);
    this.craftMount.position.set(0, 0, 0);
    this.craftMount.updateWorldMatrix(true, true);
    const lowY = vessel.minimumWorldY();
    const deckY = mode === 'vab' ? 0.49 : 0.02;
    this.craftMount.position.y = Number.isFinite(lowY) ? deckY - lowY : deckY + 2;
    this.setSelectedPart(blueprint, selectedPartId);
  }

  setSelectedPart(blueprint: VesselBlueprint, partId: string | null): void {
    const part = blueprint.parts.find(p => p.id === partId);
    if (!part) { this.selectRing.visible = false; return; }
    this.selectRing.visible = true;
    this.selectRing.position.set(...part.offsetBodyM);
    const r = Math.max(0.55, part.aeroSurface
      ? Math.max(part.aeroSurface.spanM * 0.45, part.aeroSurface.rootChordM * 0.4)
      : part.radiusM + 0.35);
    this.selectRing.scale.setScalar(r);
  }

  setWindTunnel(result: WindTunnelResult, visible: boolean): void {
    this.showMarkers = visible;
    this.windMach = result.mach;
    this.markersGroup.visible = visible;
    if (!visible) return;
    const com = new THREE.Vector3(...result.comBodyM);
    const cop = new THREE.Vector3(...result.copBodyM);
    this.comMarker.position.copy(com);
    this.copMarker.position.copy(cop);
    const delta = cop.clone().sub(com);
    const len = delta.length();
    this.vectorBar.visible = len > 0.02;
    if (len > 0.02) {
      this.vectorBar.position.copy(com).add(cop).multiplyScalar(0.5);
      this.vectorBar.scale.set(1, len, 1);
      this.vectorBar.quaternion.setFromUnitVectors(UP, delta.normalize());
    }
    this.vectorMat.color.setHex(STABILITY_HEX[result.stability]);
  }

  recenter(mode: VabMode = this.mode): void {
    this.desired = mode === 'vab'
      ? { yaw: 0.72, elevation: 0.16, distance: 20.5, target: new THREE.Vector3(0, 6.8, 0) }
      : { yaw: 0.74, elevation: 0.28, distance: 17.5, target: new THREE.Vector3(0, 2.2, 0) };
  }

  private bindInput(): void {
    const { canvas } = this.opts;
    canvas.style.touchAction = 'none';
    const { signal } = this.events;
    canvas.addEventListener('pointerdown', e => {
      if (this.drag) return;
      canvas.setPointerCapture(e.pointerId);
      this.drag = { pointerId: e.pointerId, button: e.button, shift: e.shiftKey,
        x: e.clientX, y: e.clientY, downX: e.clientX, downY: e.clientY };
    }, { signal });
    canvas.addEventListener('pointermove', e => {
      if (this.drag?.pointerId !== e.pointerId) return;
      const dx = e.clientX - this.drag.x, dy = e.clientY - this.drag.y;
      this.drag.x = e.clientX; this.drag.y = e.clientY;
      if (this.drag.button === 2 || this.drag.button === 1 || this.drag.shift) {
        const s = this.desired.distance * 0.0014;
        const right = new THREE.Vector3().setFromMatrixColumn(this.opts.camera.matrixWorld, 0);
        const up = new THREE.Vector3().setFromMatrixColumn(this.opts.camera.matrixWorld, 1);
        this.desired.target.addScaledVector(right, -dx * s).addScaledVector(up, dy * s);
        this.desired.target.y = THREE.MathUtils.clamp(this.desired.target.y, 0.5, 22);
      } else {
        this.desired.yaw -= dx * 0.0065;
        this.desired.elevation = THREE.MathUtils.clamp(this.desired.elevation + dy * 0.0065, -0.25, 1.35);
      }
    }, { signal });
    canvas.addEventListener('pointerup', e => {
      if (this.drag?.pointerId !== e.pointerId) return;
      const moved = Math.hypot(e.clientX - this.drag.downX, e.clientY - this.drag.downY);
      const isLeft = this.drag.button === 0 && !this.drag.shift;
      this.drag = undefined;
      if (isLeft && moved < 5) this.pickPart(e.clientX, e.clientY);
    }, { signal });
    canvas.addEventListener('lostpointercapture', e => {
      if (e.pointerId === this.drag?.pointerId) this.drag = undefined;
    }, { signal });
    canvas.addEventListener('wheel', e => {
      e.preventDefault();
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? canvas.clientHeight : 1;
      const scale = Math.exp(THREE.MathUtils.clamp(e.deltaY * unit * 0.001, -0.8, 0.8));
      this.desired.distance = THREE.MathUtils.clamp(this.desired.distance * scale, 4.5, 42);
    }, { signal, passive: false });
    canvas.addEventListener('contextmenu', e => e.preventDefault(), { signal });
    canvas.addEventListener('dblclick', () => this.recenter(), { signal });
  }

  private pickPart(clientX: number, clientY: number): void {
    if (!this.vessel) return;
    const rect = this.opts.canvas.getBoundingClientRect();
    this.pointer.x = ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
    this.pointer.y = -((clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.opts.camera);
    for (const hit of this.raycaster.intersectObject(this.vessel, true)) {
      const partId = hit.object.userData.partId as string | undefined;
      if (partId) { this.opts.onSelectPart(partId); return; }
    }
  }

  update(dtSec: number): void {
    const dt = Math.min(0.1, Math.max(0, dtSec));
    const k = this.started ? 1 - Math.exp(-10 * dt) : 1;
    this.orbit.yaw = THREE.MathUtils.lerp(this.orbit.yaw, this.desired.yaw, k);
    this.orbit.elevation = THREE.MathUtils.lerp(this.orbit.elevation, this.desired.elevation, k);
    this.orbit.distance = THREE.MathUtils.lerp(this.orbit.distance, this.desired.distance, k);
    this.orbit.target.lerp(this.desired.target, k);
    this.started = true;

    const offset = new THREE.Vector3().setFromSphericalCoords(
      this.orbit.distance, Math.PI / 2 - this.orbit.elevation, this.orbit.yaw,
    );
    this.opts.camera.position.copy(this.orbit.target).add(offset);
    this.opts.camera.position.y = Math.max(0.6, this.opts.camera.position.y);
    this.opts.camera.up.set(0, 1, 0);
    this.opts.camera.lookAt(this.orbit.target);

    if (this.showMarkers) {
      this.flowPhase = (this.flowPhase + dt * (5 + this.windMach * 10)) % 18;
      for (let i = 0; i < this.streamlines.length; i++) {
        this.streamlines[i]!.position.z = 9 - ((this.flowPhase + i * 3) % 18);
      }
    }
  }

  dispose(): void {
    this.events.abort();
    this.opts.canvas.style.touchAction = this.prevTouchAction;
    if (this.vessel) disposeVesselResources(this.vessel);
    disposeObjectGeometries(this.bayGroup);
    for (const g of this.ownedGeometries) g.dispose();
    for (const m of this.ownedMaterials) m.dispose();
    for (const t of this.ownedTextures) t.dispose();
    this.opts.scene.remove(this.root);
    this.opts.scene.background = this.prevBackground;
    this.opts.scene.fog = this.prevFog;
  }
}
