import {
  AdditiveBlending, BackSide, BufferGeometry, Color, CylinderGeometry, DirectionalLight,
  Float32BufferAttribute, Group, HemisphereLight, LatheGeometry, MathUtils, Mesh,
  MeshBasicMaterial, MeshStandardMaterial, Points, PointsMaterial, SphereGeometry,
  Vector2,
} from 'three/webgpu';
import { DEFAULT_REENTRY_CAPSULE, type ReentryState } from '../sim/reentry.ts';
import { ReentryEffectsRig } from '../world/reentryPlasma.ts';

type Disposable = { dispose(): void };

const CAPSULE_RADIUS_M = DEFAULT_REENTRY_CAPSULE.diameterM * 0.5;
const CAPSULE_LENGTH_M = 3.4;
const PLANET_RADIUS_M = 18_000;

function buildStarfield(own: <T extends Disposable>(r: T) => T): Points {
  const count = 1_400;
  const pos = new Float32Array(count * 3);
  const col = new Float32Array(count * 3);
  let seed = 0x5245454e;
  const rand = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  for (let i = 0; i < count; i++) {
    const u = rand() * 2 - 1;
    const phi = rand() * Math.PI * 2;
    const s = Math.sqrt(Math.max(0, 1 - u * u));
    const r = 42_000;
    pos[i * 3] = r * s * Math.cos(phi);
    pos[i * 3 + 1] = r * u;
    pos[i * 3 + 2] = r * s * Math.sin(phi);
    const tint = 0.65 + rand() * 0.35;
    col[i * 3] = tint * (0.85 + rand() * 0.15);
    col[i * 3 + 1] = tint * (0.88 + rand() * 0.12);
    col[i * 3 + 2] = tint;
  }
  const geom = own(new BufferGeometry());
  geom.setAttribute('position', new Float32BufferAttribute(pos, 3));
  geom.setAttribute('color', new Float32BufferAttribute(col, 3));
  const mat = own(new PointsMaterial({ size: 2.1, sizeAttenuation: false, vertexColors: true, fog: false }));
  const stars = new Points(geom, mat);
  stars.name = 'reentry-starfield';
  return stars;
}

function buildAureliaLimb(own: <T extends Disposable>(r: T) => T): Group {
  const planetGroup = new Group();
  planetGroup.name = 'aurelia-limb-backdrop';

  const sphere = own(new SphereGeometry(PLANET_RADIUS_M, 64, 48));
  const pos = sphere.getAttribute('position');
  const cols = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i) / PLANET_RADIUS_M;
    const y = pos.getY(i) / PLANET_RADIUS_M;
    const z = pos.getZ(i) / PLANET_RADIUS_M;
    const cloud = 0.5 + 0.5 * Math.sin(x * 16 + z * 11) * Math.cos(y * 14 - x * 9);
    const band = MathUtils.clamp((cloud - 0.58) / 0.42, 0, 1);
    const land = MathUtils.clamp(Math.sin(x * 7 - z * 5) * Math.cos(z * 6 + y * 4) - 0.35, 0, 1);
    cols[i * 3] = MathUtils.clamp(0.06 + land * 0.28 + band * 0.62, 0, 1);
    cols[i * 3 + 1] = MathUtils.clamp(0.21 + land * 0.24 + band * 0.64, 0, 1);
    cols[i * 3 + 2] = MathUtils.clamp(0.48 - land * 0.14 + band * 0.46, 0, 1);
  }
  sphere.setAttribute('color', new Float32BufferAttribute(cols, 3));
  const earthMesh = new Mesh(sphere, own(new MeshStandardMaterial({ vertexColors: true, roughness: 0.78, metalness: 0.04 })));
  earthMesh.name = 'aurelia-planet-body';

  const haloGeom = own(new SphereGeometry(PLANET_RADIUS_M + 340, 64, 48));
  const hPos = haloGeom.getAttribute('position');
  const hCols = new Float32Array(hPos.count * 3);
  for (let i = 0; i < hPos.count; i++) {
    const ny = MathUtils.clamp((hPos.getY(i) / (PLANET_RADIUS_M + 340) + 1) * 0.5, 0, 1);
    hCols[i * 3] = 0.14 * ny;
    hCols[i * 3 + 1] = 0.54 * ny;
    hCols[i * 3 + 2] = 0.96 * ny;
  }
  haloGeom.setAttribute('color', new Float32BufferAttribute(hCols, 3));
  const haloMesh = new Mesh(haloGeom, own(new MeshBasicMaterial({
    vertexColors: true, side: BackSide, blending: AdditiveBlending,
    transparent: true, opacity: 0.62, depthWrite: false, fog: false,
  })));
  haloMesh.name = 'aurelia-atmosphere-limb';
  planetGroup.add(earthMesh, haloMesh);
  return planetGroup;
}

function buildCapsuleRig(own: <T extends Disposable>(r: T) => T): {
  readonly group: Group;
  readonly shieldMat: MeshStandardMaterial;
} {
  const group = new Group();
  group.name = 'reentry-capsule-body';

  const shieldPts: Vector2[] = [];
  for (let i = 0; i <= 12; i++) {
    const t = i / 12;
    const r = Math.max(0.005, CAPSULE_RADIUS_M * 1.02 * Math.sin(t * Math.PI * 0.5));
    shieldPts.push(new Vector2(r, -0.38 * Math.cos(t * Math.PI * 0.5)));
  }
  const shieldGeom = own(new LatheGeometry(shieldPts, 36));
  shieldGeom.rotateX(Math.PI * 0.5);
  const shieldMat = own(new MeshStandardMaterial({
    color: 0x2a2420, roughness: 0.88, metalness: 0.08,
    emissive: new Color(0xff5518), emissiveIntensity: 0,
  }));
  const shield = new Mesh(shieldGeom, shieldMat);
  shield.name = 'ablative-heatshield';

  const hullGeom = own(new CylinderGeometry(0.84, CAPSULE_RADIUS_M, 2.45, 36));
  hullGeom.rotateX(Math.PI * 0.5);
  const hull = new Mesh(hullGeom, own(new MeshStandardMaterial({ color: 0x242930, roughness: 0.56, metalness: 0.52 })));
  hull.position.z = 1.225;
  hull.name = 'capsule-conical-hull';

  const ringGeom = own(new CylinderGeometry(CAPSULE_RADIUS_M * 1.01, CAPSULE_RADIUS_M * 1.02, 0.14, 36));
  ringGeom.rotateX(Math.PI * 0.5);
  const baseRing = new Mesh(ringGeom, own(new MeshStandardMaterial({ color: 0xc8ced6, roughness: 0.34, metalness: 0.82 })));
  baseRing.position.z = 0.06;

  const chuteCapGeom = own(new CylinderGeometry(0.56, 0.84, 0.92, 28));
  chuteCapGeom.rotateX(Math.PI * 0.5);
  const chuteCap = new Mesh(chuteCapGeom, own(new MeshStandardMaterial({ color: 0xd9dde2, roughness: 0.45, metalness: 0.32 })));
  chuteCap.position.z = 2.91;
  chuteCap.name = 'parachute-compartment';

  const glassMat = own(new MeshStandardMaterial({ color: 0x162430, roughness: 0.12, metalness: 0.85 }));
  const windowGeom = own(new CylinderGeometry(0.24, 0.24, 0.08, 16));
  for (const side of [-1, 1]) {
    const win = new Mesh(windowGeom, glassMat);
    win.position.set(side * 0.62, 0.98, 1.48);
    win.rotation.set(0.42, 0, -side * 0.5);
    group.add(win);
  }

  group.add(shield, hull, baseRing, chuteCap);
  return { group, shieldMat };
}

export interface ReentryStage {
  readonly root: Group;
  update(state: ReentryState, dtSec: number): number;
  dispose(): void;
}

export function createReentryStage(): ReentryStage {
  const disposables: Disposable[] = [];
  const own = <T extends Disposable>(r: T): T => { disposables.push(r); return r; };

  const root = new Group();
  root.name = 'ReentrySceneRoot';
  const stars = buildStarfield(own);
  const aureliaLimb = buildAureliaLimb(own);
  const sunLight = own(new DirectionalLight(0xfff1dc, 3.0));
  sunLight.position.set(35, 22, -18);
  const earthshine = own(new HemisphereLight(0x4b74a6, 0x2a66b0, 1.15));

  const capsulePivot = new Group();
  capsulePivot.name = 'reentry-capsule-pivot';
  const capsuleRoll = new Group();
  capsuleRoll.name = 'reentry-capsule-roll';
  const { group: capsuleBody, shieldMat } = buildCapsuleRig(own);
  const effectsRig = new ReentryEffectsRig({ capsuleRadiusM: CAPSULE_RADIUS_M, capsuleLengthM: CAPSULE_LENGTH_M });
  capsuleRoll.add(capsuleBody, effectsRig);
  capsulePivot.add(capsuleRoll);
  root.add(stars, aureliaLimb, sunLight, earthshine, capsulePivot);

  return {
    root,
    update(state, dtSec) {
      const chuteBlend = MathUtils.clamp(Math.max(state.drogueDeploy01, state.mainDeploy01), 0, 1);
      capsulePivot.rotation.set(
        MathUtils.lerp(-0.26, -Math.PI * 0.5, chuteBlend),
        MathUtils.lerp(-0.92, 0, chuteBlend),
        0,
      );
      capsuleRoll.rotation.z = state.bankAngleRad;
      shieldMat.emissiveIntensity = MathUtils.clamp((state.surfaceTempK - 800) / 1400, 0, 1) * 2.8;
      effectsRig.update(state, dtSec);
      const altFrac = MathUtils.clamp(state.altitudeM / 220_000, 0, 1);
      aureliaLimb.position.set(0, -PLANET_RADIUS_M - (16 + altFrac * 2_200), -900);
      aureliaLimb.rotation.y = state.simTimeSec * 0.0012;
      return chuteBlend;
    },
    dispose() {
      effectsRig.dispose();
      for (const r of disposables) r.dispose();
      disposables.length = 0;
      root.removeFromParent();
      root.clear();
    },
  };
}
