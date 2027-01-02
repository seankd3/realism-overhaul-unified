import {
  AdditiveBlending, BackSide, BoxGeometry, BufferGeometry, CircleGeometry, Color,
  ConeGeometry, CylinderGeometry, DirectionalLight, DoubleSide, Float32BufferAttribute, Group,
  HemisphereLight, LineBasicMaterial, LineSegments, MathUtils, Mesh, MeshBasicMaterial,
  MeshStandardMaterial, Object3D, PointLight, RingGeometry, SphereGeometry, Vector3,
} from 'three/webgpu';
import {
  BARGE_DECK_RADIUS_M, PAD_RADIUS_M,
  type BoosterHardwareConfig, type BoosterRecoveryState,
} from '../sim/boosterRecovery.ts';
import { disposeOwnedTree } from './stageUtils.ts';

type Disposable = { dispose(): void };

const BOOSTER_RADIUS_M = 1.85;
const TANK_HEIGHT_M = 25.0;
const LEG_PIVOT_Y = 1.5;
const LEG_LENGTH_M = 6.2;
const LEG_DEPLOY_RAD = 2.38; // ~136° swing outward & down below engine bells
const OCEAN_RADIUS_M = 24_000;

function computeMinimumWorldY(root: Object3D): number {
  root.updateWorldMatrix(true, true);
  let low = Infinity;
  root.traverseVisible(node => {
    if (!(node instanceof Mesh)) return;
    const pos = node.geometry.getAttribute('position');
    if (!pos) return;
    const m = node.matrixWorld.elements;
    for (let i = 0; i < pos.count; i++) {
      low = Math.min(low, m[1] * pos.getX(i) + m[5] * pos.getY(i) + m[9] * pos.getZ(i) + m[13]);
    }
  });
  return low;
}

function buildSkyDome(): Mesh {
  const geom = new SphereGeometry(18_000, 36, 24);
  const pos = geom.getAttribute('position');
  const cols = new Float32Array(pos.count * 3);
  const v = new Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.set(pos.getX(i), pos.getY(i), pos.getZ(i)).normalize();
    const h = Math.max(0, v.y);
    const t = Math.exp(-4.5 * h);
    cols[i * 3] = MathUtils.lerp(0.08, 0.56, t);
    cols[i * 3 + 1] = MathUtils.lerp(0.24, 0.72, t);
    cols[i * 3 + 2] = MathUtils.lerp(0.52, 0.86, t);
  }
  geom.setAttribute('color', new Float32BufferAttribute(cols, 3));
  const mesh = new Mesh(geom, new MeshBasicMaterial({ vertexColors: true, side: BackSide, depthWrite: false, fog: false }));
  mesh.name = 'recovery-sky-dome';
  return mesh;
}

function buildCurvedOcean(): Mesh {
  const geom = new SphereGeometry(OCEAN_RADIUS_M, 64, 32, 0, Math.PI * 2, 0, 0.24);
  const pos = geom.getAttribute('position');
  const cols = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const r = Math.hypot(pos.getX(i), pos.getZ(i));
    const deep = MathUtils.clamp(r / 3_500, 0, 1);
    cols[i * 3] = MathUtils.lerp(0.04, 0.02, deep);
    cols[i * 3 + 1] = MathUtils.lerp(0.25, 0.12, deep);
    cols[i * 3 + 2] = MathUtils.lerp(0.42, 0.28, deep);
  }
  geom.setAttribute('color', new Float32BufferAttribute(cols, 3));
  const ocean = new Mesh(geom, new MeshStandardMaterial({ vertexColors: true, roughness: 0.28, metalness: 0.18 }));
  ocean.position.y = -OCEAN_RADIUS_M - 0.55;
  ocean.receiveShadow = true;
  ocean.name = 'recovery-curved-ocean';
  return ocean;
}

function buildOceanBarge(): Group {
  const barge = new Group();
  barge.name = 'ocean-recovery-barge';
  const r = BARGE_DECK_RADIUS_M;
  const hull = new Mesh(
    new CylinderGeometry(r, r * 1.04, 3.2, 12),
    new MeshStandardMaterial({ color: 0x1e252d, roughness: 0.72, metalness: 0.45 }),
  );
  hull.position.y = -1.6;
  hull.receiveShadow = true;
  const deck = new Mesh(
    new CircleGeometry(r * 0.96, 36),
    new MeshStandardMaterial({ color: 0x2a313a, roughness: 0.82, metalness: 0.2 }),
  );
  deck.rotation.x = -Math.PI / 2;
  deck.position.y = 0.01;
  deck.receiveShadow = true;

  const outerRing = new Mesh(
    new RingGeometry(r * 0.76, r * 0.82, 48),
    new MeshBasicMaterial({ color: 0x4be3ff, side: DoubleSide }),
  );
  outerRing.rotation.x = -Math.PI / 2;
  outerRing.position.y = 0.03;

  const innerRing = new Mesh(
    new RingGeometry(r * 0.34, r * 0.40, 40),
    new MeshBasicMaterial({ color: 0xffc477, side: DoubleSide }),
  );
  innerRing.rotation.x = -Math.PI / 2;
  innerRing.position.y = 0.035;

  const beaconGeom = new CylinderGeometry(0.45, 0.55, 1.4, 10);
  const beaconMat = new MeshBasicMaterial({ color: 0xffb347 });
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const beacon = new Mesh(beaconGeom, beaconMat);
    beacon.position.set(Math.cos(a) * (r * 0.9), 0.7, Math.sin(a) * (r * 0.9));
    barge.add(beacon);
  }
  barge.add(hull, deck, outerRing, innerRing);
  return barge;
}

function buildRtlsPad(): Group {
  const pad = new Group();
  pad.name = 'cape-rtls-pad';
  const r = PAD_RADIUS_M;
  const slab = new Mesh(
    new CylinderGeometry(r, r * 1.06, 2.2, 8),
    new MeshStandardMaterial({ color: 0x4c5157, roughness: 0.9, metalness: 0.08 }),
  );
  slab.position.y = -1.1;
  slab.receiveShadow = true;

  const targetRing = new Mesh(
    new RingGeometry(r * 0.68, r * 0.74, 48),
    new MeshBasicMaterial({ color: 0x6ee8a8, side: DoubleSide }),
  );
  targetRing.rotation.x = -Math.PI / 2;
  targetRing.position.y = 0.03;

  const bullseye = new Mesh(
    new RingGeometry(6.5, 8.2, 32),
    new MeshBasicMaterial({ color: 0xffc477, side: DoubleSide }),
  );
  bullseye.rotation.x = -Math.PI / 2;
  bullseye.position.y = 0.035;

  pad.add(slab, targetRing, bullseye);
  return pad;
}

function buildChutes(): { readonly group: Group; readonly drogue: Group; readonly main: Group } {
  const group = new Group();
  group.name = 'booster-chutes';
  group.position.y = 30.2;

  const makeCanopy = (radius: number, riseY: number, color: number, ox = 0, oz = 0): Group => {
    const g = new Group();
    const dome = new Mesh(
      new SphereGeometry(radius, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.56),
      new MeshStandardMaterial({ color, roughness: 0.7, side: DoubleSide }),
    );
    dome.position.set(ox, riseY, oz);
    const pts: number[] = [];
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      pts.push(0, 0, 0, ox + Math.cos(a) * radius * 0.92, riseY, oz + Math.sin(a) * radius * 0.92);
    }
    const lineGeom = new BufferGeometry();
    lineGeom.setAttribute('position', new Float32BufferAttribute(pts, 3));
    const lines = new LineSegments(lineGeom, new LineBasicMaterial({ color: 0xd8dce2 }));
    g.add(dome, lines);
    return g;
  };

  const drogue = makeCanopy(3.6, 12, 0xff8b3d);
  const main = new Group();
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    main.add(makeCanopy(6.4, 22, i === 0 ? 0xf6efe4 : 0xe86b35, Math.cos(a) * 6.8, Math.sin(a) * 6.8));
  }
  drogue.visible = false;
  main.visible = false;
  group.add(drogue, main);
  return { group, drogue, main };
}

export interface RecoveryStage {
  readonly root: Group;
  readonly boosterRoot: Group;
  readonly boosterBody: Group;
  readonly barge: Group;
  readonly pad: Group;
  update(state: BoosterRecoveryState, hw: BoosterHardwareConfig, dtSec: number): void;
  minimumClearanceM(state: BoosterRecoveryState): number;
  dispose(): void;
}

export function createRecoveryStage(): RecoveryStage {
  const root = new Group();
  root.name = 'BoosterRecoveryStageRoot';
  const lights: Disposable[] = [];

  const sky = buildSkyDome();
  const ocean = buildCurvedOcean();
  const barge = buildOceanBarge();
  const pad = buildRtlsPad();
  pad.visible = false;

  const sun = new DirectionalLight(0xfff1dc, 2.9);
  sun.position.set(85, 110, 65);
  const hemi = new HemisphereLight(0x88b8e6, 0x163854, 1.15);
  lights.push(sun, hemi);

  const boosterRoot = new Group();
  boosterRoot.name = 'RecoveryBoosterFrame';
  const boosterBody = new Group();
  boosterBody.name = 'RecoveryBoosterStructure';

  const bodyMat = new MeshStandardMaterial({ color: 0xe6e8eb, roughness: 0.48, metalness: 0.24 });
  const darkMat = new MeshStandardMaterial({ color: 0x22262c, roughness: 0.62, metalness: 0.48 });
  const skirtMat = new MeshStandardMaterial({
    color: 0x2a2d32, roughness: 0.54, metalness: 0.52,
    emissive: new Color(0xff521b), emissiveIntensity: 0,
  });

  const tank = new Mesh(new CylinderGeometry(BOOSTER_RADIUS_M, BOOSTER_RADIUS_M, TANK_HEIGHT_M, 28), bodyMat);
  tank.position.y = 1.6 + TANK_HEIGHT_M * 0.5;
  const sootBand = new Mesh(new CylinderGeometry(BOOSTER_RADIUS_M * 1.005, BOOSTER_RADIUS_M * 1.005, 7.5, 28), darkMat);
  sootBand.position.y = 5.6;
  const interstage = new Mesh(new CylinderGeometry(BOOSTER_RADIUS_M * 1.01, BOOSTER_RADIUS_M, 3.6, 28), darkMat);
  interstage.position.y = 28.4;
  const octaweb = new Mesh(new CylinderGeometry(BOOSTER_RADIUS_M * 1.04, BOOSTER_RADIUS_M * 1.08, 1.1, 24), skirtMat);
  octaweb.position.y = 1.05;
  boosterBody.add(tank, sootBand, interstage, octaweb);

  const bellGeom = new CylinderGeometry(0.24, 0.42, 0.72, 14);
  for (let i = 0; i < 9; i++) {
    const bell = new Mesh(bellGeom, darkMat);
    if (i === 0) bell.position.set(0, 0.36, 0);
    else {
      const a = ((i - 1) / 8) * Math.PI * 2;
      bell.position.set(Math.cos(a) * 1.18, 0.38, Math.sin(a) * 1.18);
    }
    boosterBody.add(bell);
  }

  const gridFinsGroup = new Group();
  gridFinsGroup.name = 'booster-grid-fins';
  const finGeom = new BoxGeometry(1.45, 1.25, 0.14);
  const finMat = new MeshStandardMaterial({ color: 0x7b8591, roughness: 0.42, metalness: 0.78 });
  const gridFins: Mesh[] = [];
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const fin = new Mesh(finGeom, finMat);
    fin.position.set(Math.cos(a) * (BOOSTER_RADIUS_M + 0.65), 28.2, Math.sin(a) * (BOOSTER_RADIUS_M + 0.65));
    fin.rotation.y = -a;
    gridFins.push(fin);
    gridFinsGroup.add(fin);
  }
  boosterBody.add(gridFinsGroup);

  const legPivots: Group[] = [];
  const legGeom = new CylinderGeometry(0.14, 0.24, LEG_LENGTH_M, 10);
  const padGeom = new CylinderGeometry(0.45, 0.52, 0.18, 12);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    const mount = new Group();
    mount.rotation.y = a;
    const pivot = new Group();
    pivot.position.set(BOOSTER_RADIUS_M + 0.08, LEG_PIVOT_Y, 0);
    const strut = new Mesh(legGeom, darkMat);
    strut.position.y = LEG_LENGTH_M * 0.5;
    const foot = new Mesh(padGeom, finMat);
    foot.position.y = LEG_LENGTH_M;
    pivot.add(strut, foot);
    mount.add(pivot);
    boosterBody.add(mount);
    legPivots.push(pivot);
  }

  const flameGroup = new Group();
  flameGroup.name = 'booster-retro-flame';
  flameGroup.position.y = 0.05;
  const outerFlame = new Mesh(
    new ConeGeometry(2.1, 16, 18, 1, true),
    new MeshBasicMaterial({ color: 0xff7b29, transparent: true, opacity: 0.78, blending: AdditiveBlending, depthWrite: false, side: DoubleSide }),
  );
  outerFlame.position.y = -8;
  const innerFlame = new Mesh(
    new ConeGeometry(1.05, 10, 14, 1, true),
    new MeshBasicMaterial({ color: 0xfff0b8, transparent: true, opacity: 0.92, blending: AdditiveBlending, depthWrite: false, side: DoubleSide }),
  );
  innerFlame.position.y = -5;
  const engineLight = new PointLight(0xff9b4a, 0, 80);
  engineLight.position.y = -2.2;
  lights.push(engineLight);
  flameGroup.add(outerFlame, innerFlame, engineLight);
  flameGroup.visible = false;

  const chutes = buildChutes();
  boosterRoot.add(boosterBody, flameGroup, chutes.group);
  root.add(sky, ocean, barge, pad, sun, hemi, boosterRoot);

  // Measure exact deployed leg ground offset once in canonical upright stance.
  for (const p of legPivots) p.rotation.z = -LEG_DEPLOY_RAD;
  boosterRoot.position.set(0, 0, 0);
  boosterRoot.rotation.set(0, 0, 0);
  const deployedGroundOffsetM = Math.max(0, -computeMinimumWorldY(boosterBody));
  for (const p of legPivots) p.rotation.z = 0;

  let clockSec = 0;

  return {
    root, boosterRoot, boosterBody, barge, pad,
    update(state, hw, dtSec) {
      if (Number.isFinite(dtSec) && dtSec > 0) clockSec += dtSec;
      const isPad = state.mode === 'rtls-pad';
      barge.visible = !isPad;
      pad.visible = isPad;
      gridFinsGroup.visible = hw.hasGridFins;

      const legDeploy = state.mode === 'chute-splashdown' ? 0
        : state.altitudeM <= 250 ? 1
        : MathUtils.clamp((1_200 - state.altitudeM) / 950, 0, 1);
      for (const p of legPivots) p.rotation.z = -LEG_DEPLOY_RAD * legDeploy;

      const finTilt = state.phase === 'aero-descent' ? 0.22 * Math.sin(clockSec * 2.2) : 0;
      for (const fin of gridFins) fin.rotation.x = finTilt;

      const relX = state.downrangeM - state.targetDownrangeM;
      const relZ = -state.crossrangeM;
      const visAlt = state.altitudeM <= 250 ? state.altitudeM : 250 + Math.pow(state.altitudeM - 250, 0.52) * 3.4;
      const horizScale = state.altitudeM <= 250 ? 1 : MathUtils.clamp(250 / Math.max(250, state.altitudeM), 0.002, 1);
      const visX = MathUtils.clamp(relX * horizScale, -180, 180);
      const visZ = MathUtils.clamp(relZ * horizScale, -180, 180);
      const baseY = state.mode === 'chute-splashdown' && state.outcome === 'recovered-ocean'
        ? -1.2 : deployedGroundOffsetM;

      boosterRoot.position.set(visX, visAlt + baseY, visZ);
      if (state.outcome === 'impact-destroyed') {
        boosterRoot.rotation.set(0.18, 0, 1.28);
      } else if (state.outcome === 'active') {
        const pitch = MathUtils.clamp(-state.vxMS / Math.max(40, state.speedMS) * 0.28, -0.32, 0.32);
        boosterRoot.rotation.set(0, 0, state.phase === 'touchdown' ? 0 : pitch);
      } else {
        boosterRoot.rotation.set(0, 0, 0);
      }

      const burnActive = state.throttle > 0.01 && state.thrustN > 0;
      flameGroup.visible = burnActive;
      if (burnActive) {
        const flicker = 0.92 + 0.14 * Math.sin(clockSec * 38);
        const sLen = (0.55 + state.throttle * 1.15) * flicker;
        flameGroup.scale.set(0.7 + state.throttle * 0.5, sLen, 0.7 + state.throttle * 0.5);
        engineLight.intensity = 18 * state.throttle * flicker;
      } else {
        engineLight.intensity = 0;
      }

      const heatGlow = MathUtils.clamp((state.heatFluxWM2 - 20_000) / 140_000, 0, 1);
      skirtMat.emissiveIntensity = (state.phase === 'entry-burn' ? Math.max(0.9, heatGlow) : heatGlow) * 2.4;

      const showMain = state.mainDeploy01 > 0.02;
      const showDrogue = state.drogueDeploy01 > 0.02 && !showMain;
      chutes.drogue.visible = showDrogue;
      chutes.main.visible = showMain;
      if (showDrogue) chutes.drogue.scale.setScalar(0.2 + 0.8 * state.drogueDeploy01);
      if (showMain) chutes.main.scale.setScalar(0.2 + 0.8 * state.mainDeploy01);
    },
    minimumClearanceM(state) {
      if (state.outcome === 'recovered-barge' || state.outcome === 'recovered-pad') {
        return computeMinimumWorldY(boosterBody);
      }
      return state.altitudeM;
    },
    dispose() {
      for (const l of lights) l.dispose();
      lights.length = 0;
      root.traverse(node => {
        if (node instanceof LineSegments) {
          node.geometry.dispose();
          for (const mat of [node.material].flat()) mat.dispose();
        }
      });
      disposeOwnedTree(root);
      root.removeFromParent();
      root.clear();
    },
  };
}
