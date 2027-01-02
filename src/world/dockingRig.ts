import {
  AdditiveBlending, AmbientLight, BackSide, BoxGeometry, BufferGeometry, Color, ConeGeometry,
  CylinderGeometry, DirectionalLight, DoubleSide, Euler, Float32BufferAttribute, Group, Line,
  LineBasicMaterial, Mesh, MeshBasicMaterial, MeshStandardMaterial, Points, PointsMaterial,
  RingGeometry, SphereGeometry, TorusGeometry, Vector3, type Material,
} from 'three/webgpu';

export type DockingRigCaptureState =
  | 'approach' | 'corridor-aligned' | 'soft-capture' | 'hard-docked' | 'collision-bounce';

export interface DockingVisualState {
  readonly relPosM: readonly [number, number, number];
  readonly attitudeErrDeg: readonly [number, number, number];
  readonly rcsCommand: readonly [number, number, number];
  readonly captureState: DockingRigCaptureState;
  readonly mode: 'manual-optical' | 'radar-corridor' | 'auto-dock';
  readonly avionicsTier: 1 | 2 | 3 | 4 | 5;
  readonly inCorridor: boolean;
  readonly radarCorridorVisible: boolean;
  readonly portAxisSign?: -1 | 1;
  readonly simTimeSec?: number;
}

export interface DockingSharedMaterials {
  readonly hullWhite?: Material; readonly foilGold?: Material;
  readonly solarPanel?: Material; readonly darkMetal?: Material;
}

export interface DockingRigOptions {
  readonly corridorLengthM?: number; readonly corridorHalfAngleDeg?: number;
  readonly portAxisSign?: -1 | 1; readonly starCount?: number;
  readonly sharedMaterials?: DockingSharedMaterials;
}

export interface RcsPlumeDescriptor {
  readonly name: string; readonly axis: 0 | 1 | 2; readonly commandSign: -1 | 1;
  readonly mesh: Mesh<ConeGeometry, MeshBasicMaterial>;
}

const DEG_TO_RAD = Math.PI / 180;
const EMERALD_HEX = 0x34d399, AMBER_HEX = 0xf59e0b, DANGER_HEX = 0xf43f5e, DOCKED_HEX = 0x38bdf8;
const RCS_SPECS: readonly (readonly [string, 0 | 1 | 2, -1 | 1, number, number, number, number, number, number])[] = [
  ['rcs-tx-pos-a', 0, 1, -1.45, -0.55, -0.6, 0, 0, 0],
  ['rcs-tx-pos-b', 0, 1, 1.45, -0.55, -0.6, 0, 0, 0],
  ['rcs-tx-neg-a', 0, -1, -1.45, 0.55, -0.6, Math.PI, 0, 0],
  ['rcs-tx-neg-b', 0, -1, 1.45, 0.55, -0.6, Math.PI, 0, 0],
  ['rcs-ty-pos-a', 1, 1, -1.15, 0, -1.75, Math.PI / 2, 0, 0],
  ['rcs-ty-pos-b', 1, 1, 1.15, 0, -1.75, Math.PI / 2, 0, 0],
  ['rcs-ty-neg-a', 1, -1, -1.2, 0, 0.35, -Math.PI / 2, 0, 0],
  ['rcs-ty-neg-b', 1, -1, 1.2, 0, 0.35, -Math.PI / 2, 0, 0],
  ['rcs-tz-pos-a', 2, 1, -1.52, 0, -0.95, 0, 0, -Math.PI / 2],
  ['rcs-tz-pos-b', 2, 1, -1.52, 0, -0.25, 0, 0, -Math.PI / 2],
  ['rcs-tz-neg-a', 2, -1, 1.52, 0, -0.95, 0, 0, Math.PI / 2],
  ['rcs-tz-neg-b', 2, -1, 1.52, 0, -0.25, 0, 0, Math.PI / 2],
];

/** Right-handed LVLH [x radial, y V-bar, z cross-track] -> Three.js [X=z, Y=x, Z=y]. */
export function lvlhToWorld(pos: readonly [number, number, number], out = new Vector3()): Vector3 {
  return out.set(
    Number.isFinite(pos[2]) ? pos[2] : 0,
    Number.isFinite(pos[0]) ? pos[0] : 0,
    Number.isFinite(pos[1]) ? pos[1] : 0,
  );
}

function hash1(i: number): number {
  const s = Math.sin(i * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function buildStarfieldGeometry(starCount: number, radiusM: number): BufferGeometry {
  const positions = new Float32Array(starCount * 3);
  const colors = new Float32Array(starCount * 3);
  const tint = new Color();
  for (let i = 0; i < starCount; i++) {
    const u = hash1(i * 3 + 1) * 2 - 1, phi = hash1(i * 3 + 2) * Math.PI * 2;
    const s = Math.sqrt(Math.max(0, 1 - u * u));
    positions[i * 3] = radiusM * s * Math.cos(phi);
    positions[i * 3 + 1] = radiusM * u;
    positions[i * 3 + 2] = radiusM * s * Math.sin(phi);
    const temp = hash1(i * 3 + 3), bright = 0.58 + 0.42 * hash1(i * 5 + 7);
    if (temp < 0.22) tint.setRGB(0.76 * bright, 0.87 * bright, bright);
    else if (temp > 0.82) tint.setRGB(bright, 0.91 * bright, 0.76 * bright);
    else tint.setRGB(bright, bright, bright);
    colors[i * 3] = tint.r; colors[i * 3 + 1] = tint.g; colors[i * 3 + 2] = tint.b;
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new Float32BufferAttribute(colors, 3));
  geo.computeBoundingSphere();
  return geo;
}

/** WebGPU + WebGL2 compatible 3D orbital rendezvous, target station, corridor cone & chaser RCS rig. */
export class DockingVisualRig extends Group {
  readonly stationGroup = new Group();
  readonly chaserGroup = new Group();
  readonly corridorGroup = new Group();
  readonly backdropGroup = new Group();
  readonly rcsPlumes: readonly RcsPlumeDescriptor[];
  readonly starfield: Points<BufferGeometry, PointsMaterial>;
  readonly horizonPlanet: Mesh<SphereGeometry, MeshStandardMaterial>;
  readonly corridorCone: Mesh<CylinderGeometry, MeshBasicMaterial>;
  readonly dockingCollar: Mesh<TorusGeometry, MeshStandardMaterial>;
  readonly portBeacon: Mesh<SphereGeometry, MeshBasicMaterial>;
  readonly starboardBeacon: Mesh<SphereGeometry, MeshBasicMaterial>;

  private readonly ownedGeometries = new Set<BufferGeometry>();
  private readonly ownedMaterials = new Set<Material>();
  private readonly sunLight: DirectionalLight;
  private readonly fillLight: AmbientLight;
  private readonly collarMat: MeshStandardMaterial;
  private readonly corridorMat: MeshBasicMaterial;
  private readonly corridorLineMat: LineBasicMaterial;
  private readonly portBeaconMat: MeshBasicMaterial;
  private readonly stbdBeaconMat: MeshBasicMaterial;
  private readonly plumeMaterials: MeshBasicMaterial[] = [];
  private readonly tmpPos = new Vector3();
  private readonly tmpEuler = new Euler(0, 0, 0, 'YXZ');
  private readonly portAxisSign: -1 | 1;
  private elapsedSec = 0;
  private disposed = false;

  constructor(options: DockingRigOptions = {}) {
    super();
    this.name = 'docking-visual-rig';
    this.portAxisSign = options.portAxisSign ?? -1;
    const corridorLen = Math.max(20, options.corridorLengthM ?? 150);
    const corridorAngleDeg = Math.min(35, Math.max(2, options.corridorHalfAngleDeg ?? 12));
    const starCount = Math.max(64, Math.floor(options.starCount ?? 900));
    const shared = options.sharedMaterials;

    const hullMat = shared?.hullWhite ?? this.ownMat(new MeshStandardMaterial({ color: 0xeaeef2, roughness: 0.44, metalness: 0.18 }));
    const goldMat = shared?.foilGold ?? this.ownMat(new MeshStandardMaterial({
      color: 0xd8a83c, roughness: 0.32, metalness: 0.84, emissive: 0x221604, emissiveIntensity: 0.18,
    }));
    const solarMat = shared?.solarPanel ?? this.ownMat(new MeshStandardMaterial({
      color: 0x162d54, roughness: 0.28, metalness: 0.62, emissive: 0x071326, emissiveIntensity: 0.32,
    }));
    const darkMat = shared?.darkMetal ?? this.ownMat(new MeshStandardMaterial({ color: 0x2b313a, roughness: 0.56, metalness: 0.72 }));
    this.collarMat = this.ownMat(new MeshStandardMaterial({
      color: 0xf6b93b, emissive: AMBER_HEX, emissiveIntensity: 0.85, roughness: 0.28, metalness: 0.68,
    }));

    this.sunLight = new DirectionalLight(0xfff6e8, 2.6);
    this.sunLight.position.set(160, 120, -90);
    this.fillLight = new AmbientLight(0x3a5f8a, 0.52);
    this.add(this.sunLight, this.fillLight);

    // 1. Target Orbital Station Module (pressurized white-gold hull, solar wings, amber collar, nav beacons)
    this.stationGroup.name = 'target-orbital-station';
    const bodySign = -this.portAxisSign;
    const mainHull = new Mesh(this.ownGeo(new CylinderGeometry(2.15, 2.15, 9.6, 28)), hullMat);
    mainHull.name = 'station-pressurized-hull'; mainHull.rotation.x = Math.PI / 2; mainHull.position.z = bodySign * 5.6;
    const goldBand = new Mesh(this.ownGeo(new CylinderGeometry(2.22, 2.22, 2.4, 28)), goldMat);
    goldBand.name = 'station-gold-mli-band'; goldBand.rotation.x = Math.PI / 2; goldBand.position.z = bodySign * 6.0;
    const adapterCone = new Mesh(this.ownGeo(new CylinderGeometry(1.15, 2.15, 1.0, 24)), hullMat);
    adapterCone.rotation.x = bodySign > 0 ? Math.PI / 2 : -Math.PI / 2; adapterCone.position.z = bodySign * 0.5;
    const aftCap = new Mesh(this.ownGeo(new CylinderGeometry(1.75, 2.15, 1.6, 24)), darkMat);
    aftCap.rotation.x = bodySign > 0 ? -Math.PI / 2 : Math.PI / 2; aftCap.position.z = bodySign * 11.2;

    this.dockingCollar = new Mesh(this.ownGeo(new TorusGeometry(0.95, 0.14, 14, 32)), this.collarMat);
    this.dockingCollar.name = 'station-docking-collar';
    const petalGeo = this.ownGeo(new BoxGeometry(0.16, 0.42, 0.24));
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2 + Math.PI / 4;
      const petal = new Mesh(petalGeo, darkMat);
      petal.position.set(Math.cos(a) * 0.92, Math.sin(a) * 0.92, this.portAxisSign * 0.14);
      petal.rotation.z = a;
      this.stationGroup.add(petal);
    }

    const solarTruss = new Mesh(this.ownGeo(new BoxGeometry(18.5, 0.32, 0.32)), darkMat);
    solarTruss.name = 'station-solar-truss'; solarTruss.position.z = bodySign * 5.8;
    const wingGeo = this.ownGeo(new BoxGeometry(7.2, 0.08, 2.7));
    const barGeo = this.ownGeo(new BoxGeometry(7.35, 0.1, 0.14));
    for (const side of [-1, 1] as const) {
      for (const dz of [-1.55, 1.55]) {
        const wing = new Mesh(wingGeo, solarMat), bar = new Mesh(barGeo, goldMat);
        wing.position.set(side * 5.9, 0, bodySign * 5.8 + dz);
        bar.position.set(side * 5.9, 0, bodySign * 5.8 + dz);
        this.stationGroup.add(wing, bar);
      }
    }

    this.portBeaconMat = this.ownMat(new MeshBasicMaterial({ color: 0xff3b30 }));
    this.stbdBeaconMat = this.ownMat(new MeshBasicMaterial({ color: 0x30d158 }));
    const beaconGeo = this.ownGeo(new SphereGeometry(0.22, 12, 10));
    this.portBeacon = new Mesh(beaconGeo, this.portBeaconMat);
    this.portBeacon.name = 'station-beacon-port-red'; this.portBeacon.position.set(-9.4, 0.35, bodySign * 5.8);
    this.starboardBeacon = new Mesh(beaconGeo, this.stbdBeaconMat);
    this.starboardBeacon.name = 'station-beacon-starboard-green'; this.starboardBeacon.position.set(9.4, 0.35, bodySign * 5.8);
    this.stationGroup.add(mainHull, goldBand, adapterCone, aftCap, this.dockingCollar, solarTruss, this.portBeacon, this.starboardBeacon);

    // 2. 3D Translucent Radar Approach Corridor Cone (150 m along docking axis)
    this.corridorGroup.name = 'radar-approach-corridor';
    const farRadius = Math.tan(corridorAngleDeg * DEG_TO_RAD) * corridorLen;
    const coneGeo = this.ownGeo(new CylinderGeometry(0.75, farRadius, corridorLen, 32, 1, true));
    coneGeo.rotateX(Math.PI / 2);
    this.corridorMat = this.ownMat(new MeshBasicMaterial({
      color: EMERALD_HEX, transparent: true, opacity: 0.14, side: DoubleSide, blending: AdditiveBlending, depthWrite: false,
    }));
    this.corridorCone = new Mesh(coneGeo, this.corridorMat);
    this.corridorCone.name = 'corridor-cone-shell';
    this.corridorCone.position.z = this.portAxisSign * (corridorLen * 0.5);
    if (this.portAxisSign > 0) this.corridorCone.rotation.y = Math.PI;

    this.corridorLineMat = this.ownMat(new LineBasicMaterial({ color: EMERALD_HEX, transparent: true, opacity: 0.48 }));
    const axisGeo = this.ownGeo(new BufferGeometry());
    axisGeo.setAttribute('position', new Float32BufferAttribute([0, 0, 0, 0, 0, this.portAxisSign * corridorLen], 3));
    this.corridorGroup.add(this.corridorCone, new Line(axisGeo, this.corridorLineMat));
    for (const d of [25, 50, 100, corridorLen]) {
      const r = Math.max(0.85, Math.tan(corridorAngleDeg * DEG_TO_RAD) * d);
      const ring = new Mesh(this.ownGeo(new RingGeometry(r * 0.965, r, 48)), this.corridorMat);
      ring.position.z = this.portAxisSign * d;
      this.corridorGroup.add(ring);
    }
    this.corridorGroup.visible = false;

    // 3. Chaser Crew Capsule + 12 Visual RCS Thruster Plume Puffs (noseRing anchored at local z = 0)
    this.chaserGroup.name = 'chaser-crew-capsule';
    const chaserHull = new Group();
    chaserHull.name = 'chaser-hull';
    chaserHull.position.z = -2.12;
    this.chaserGroup.add(chaserHull);

    const cabin = new Mesh(this.ownGeo(new CylinderGeometry(0.72, 1.48, 2.1, 24)), hullMat);
    cabin.name = 'chaser-cabin'; cabin.rotation.x = Math.PI / 2; cabin.position.z = 1.05;
    const serviceMod = new Mesh(this.ownGeo(new CylinderGeometry(1.48, 1.48, 1.75, 24)), goldMat);
    serviceMod.name = 'chaser-service-module'; serviceMod.rotation.x = Math.PI / 2; serviceMod.position.z = -0.88;
    const noseRing = new Mesh(this.ownGeo(new TorusGeometry(0.68, 0.09, 12, 24)), darkMat);
    noseRing.name = 'chaser-nose-ring'; noseRing.position.z = 2.12;
    const heatRing = new Mesh(this.ownGeo(new CylinderGeometry(1.52, 1.52, 0.24, 24)), darkMat);
    heatRing.rotation.x = Math.PI / 2;
    chaserHull.add(cabin, serviceMod, noseRing, heatRing);

    const plumeGeo = this.ownGeo(new ConeGeometry(0.16, 1.05, 10, 1, true));
    plumeGeo.translate(0, -0.525, 0);
    this.rcsPlumes = RCS_SPECS.map(([name, axis, sign, px, py, pz, rx, ry, rz]) => {
      const mat = this.ownMat(new MeshBasicMaterial({
        color: 0xc8f1ff, transparent: true, opacity: 0.72, side: DoubleSide, blending: AdditiveBlending, depthWrite: false,
      }));
      this.plumeMaterials.push(mat);
      const mesh = new Mesh(plumeGeo, mat);
      mesh.name = name; mesh.position.set(px, py, pz); mesh.rotation.set(rx, ry, rz); mesh.visible = false;
      chaserHull.add(mesh);
      return { name, axis, commandSign: sign, mesh };
    });

    // 4. Curved Earth / Aurelia Horizon Glow + Crisp Starfield Backdrop
    this.backdropGroup.name = 'orbital-horizon-backdrop';
    const planetRadius = 1_650;
    this.horizonPlanet = new Mesh(
      this.ownGeo(new SphereGeometry(planetRadius, 48, 32)),
      this.ownMat(new MeshStandardMaterial({
        color: 0x164e82, emissive: 0x09243d, emissiveIntensity: 0.55, roughness: 0.78, metalness: 0.06,
      })),
    );
    this.horizonPlanet.name = 'aurelia-horizon-sphere';
    this.horizonPlanet.position.set(0, -(planetRadius + 240), 0);
    const limbGlow = new Mesh(
      this.ownGeo(new SphereGeometry(planetRadius * 1.035, 48, 32)),
      this.ownMat(new MeshBasicMaterial({
        color: 0x5cc8ff, transparent: true, opacity: 0.24, side: BackSide, blending: AdditiveBlending, depthWrite: false,
      })),
    );
    limbGlow.name = 'aurelia-horizon-glow'; limbGlow.position.copy(this.horizonPlanet.position);
    this.starfield = new Points(
      this.ownGeo(buildStarfieldGeometry(starCount, 2_800)),
      this.ownMat(new PointsMaterial({ size: 2.0, sizeAttenuation: false, vertexColors: true, depthWrite: false })),
    );
    this.starfield.name = 'orbital-starfield';
    this.backdropGroup.add(this.horizonPlanet, limbGlow, this.starfield);

    this.add(this.backdropGroup, this.stationGroup, this.corridorGroup, this.chaserGroup);
  }

  private ownGeo<T extends BufferGeometry>(geo: T): T { this.ownedGeometries.add(geo); return geo; }
  private ownMat<T extends Material>(mat: T): T { this.ownedMaterials.add(mat); return mat; }

  update(state: DockingVisualState, dtSec = 0): void {
    if (this.disposed) return;
    if (Number.isFinite(dtSec) && dtSec > 0) this.elapsedSec += dtSec;
    const t = state.simTimeSec !== undefined && Number.isFinite(state.simTimeSec) ? state.simTimeSec : this.elapsedSec;
    const sign = state.portAxisSign ?? this.portAxisSign;

    lvlhToWorld(state.relPosM, this.tmpPos);
    this.chaserGroup.position.copy(this.tmpPos);
    const pitchRad = (Number.isFinite(state.attitudeErrDeg[0]) ? state.attitudeErrDeg[0] : 0) * DEG_TO_RAD;
    const yawRad = (Number.isFinite(state.attitudeErrDeg[1]) ? state.attitudeErrDeg[1] : 0) * DEG_TO_RAD;
    const rollRad = (Number.isFinite(state.attitudeErrDeg[2]) ? state.attitudeErrDeg[2] : 0) * DEG_TO_RAD;
    this.tmpEuler.set(pitchRad, (sign < 0 ? 0 : Math.PI) + yawRad, rollRad, 'YXZ');
    this.chaserGroup.quaternion.setFromEuler(this.tmpEuler);

    this.corridorGroup.visible = Boolean(state.radarCorridorVisible) && state.avionicsTier >= 3;
    const corridorHex = state.captureState === 'collision-bounce' ? DANGER_HEX
      : state.captureState === 'hard-docked' ? DOCKED_HEX
        : state.inCorridor || state.captureState === 'soft-capture' ? EMERALD_HEX : AMBER_HEX;
    this.corridorMat.color.setHex(corridorHex);
    this.corridorLineMat.color.setHex(corridorHex);
    this.corridorMat.opacity = state.captureState === 'soft-capture' ? 0.22 : 0.14;

    const collarHex = state.captureState === 'hard-docked' ? DOCKED_HEX
      : state.captureState === 'collision-bounce' ? DANGER_HEX
        : state.captureState === 'soft-capture' ? EMERALD_HEX : AMBER_HEX;
    this.collarMat.emissive.setHex(collarHex);
    this.collarMat.emissiveIntensity = state.captureState === 'hard-docked' ? 1.15 : 0.72 + 0.28 * Math.sin(t * 4.0);
    this.portBeaconMat.color.setHex(Math.sin(t * Math.PI * 2.0) > 0 ? 0xff3b30 : 0x451210);
    this.stbdBeaconMat.color.setHex(Math.sin(t * Math.PI * 2.0 + Math.PI) > 0 ? 0x30d158 : 0x103b1c);

    const flicker = 0.9 + 0.1 * Math.sin(t * 62.0);
    for (let i = 0; i < this.rcsPlumes.length; i++) {
      const p = this.rcsPlumes[i]!;
      const rawCmd = state.rcsCommand[p.axis];
      const cmd = Number.isFinite(rawCmd) ? rawCmd : 0;
      const thrust = cmd * p.commandSign * (sign > 0 && p.axis !== 0 ? -1 : 1);
      const active = thrust > 0.02;
      p.mesh.visible = active;
      if (active) {
        const mag = Math.min(1, thrust);
        p.mesh.scale.set(0.65 + 0.55 * mag, (0.45 + 1.15 * mag) * flicker, 0.65 + 0.55 * mag);
        this.plumeMaterials[i]!.opacity = 0.35 + 0.5 * mag;
      }
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.removeFromParent();
    this.sunLight.dispose();
    this.fillLight.dispose();
    for (const geo of this.ownedGeometries) geo.dispose();
    for (const mat of this.ownedMaterials) mat.dispose();
    this.ownedGeometries.clear();
    this.ownedMaterials.clear();
    this.plumeMaterials.length = 0;
    this.clear();
  }
}

export function createDockingVisualRig(options?: DockingRigOptions): DockingVisualRig {
  return new DockingVisualRig(options);
}
