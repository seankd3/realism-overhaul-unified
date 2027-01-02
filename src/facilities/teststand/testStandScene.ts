import * as THREE from 'three/webgpu';
import type { EngineAnalysis, EngineDesign } from '../../contracts/engine.ts';
import type { TimeOfDay } from '../../contracts/scenes.ts';
import type { SimSnapshot } from '../../contracts/sim.ts';
import { MATERIAL_IDS } from '../../data/materials.ts';
import { EARTH_BODY } from '../../data/worlds.ts';
import { buildProceduralEngineMesh, type ProceduralEngineMesh } from '../../hardware/engineMesh.ts';
import { getMaterial } from '../../hardware/materials.ts';
import { engineDesignToSpec } from '../../program/session.ts';
import { Atmosphere } from '../../world/atmosphere.ts';
import { ExhaustPlume } from '../../world/plume.ts';
import { adaptAtmosphereWebGL, adaptPlumeWebGL } from '../../world/webgl.ts';
import { buildTestStandBay } from './testStandPropBuilder.ts';
import type { TestStandRunnerSnapshot } from './testStandRunner.ts';

interface SteamPuff {
  readonly mesh: THREE.Mesh;
  readonly material: THREE.MeshStandardMaterial;
  readonly phase: number;
  readonly spreadZ: number;
  readonly speed: number;
  readonly maxScale: number;
}

function createReusableSnapshot(): SimSnapshot & { thrustN: number; ispS: number; simTimeSec: number } {
  const z3 = new Float64Array(3);
  const q4 = new Float64Array([0, 0, 0, 1]);
  return {
    simTimeSec: 0, epochSec: 0, craftId: 'sounding-0', siteId: 'cape', phase: 'pad-clamped',
    posEciM: z3, velEciMS: z3, positionSiteEnuM: z3, velocityLocalEnuMS: z3,
    omegaBodyRadS: z3, quatEci: q4, quatLocalEnu: q4,
    ambientPressurePa: EARTH_BODY.seaLevelPressurePa,
    latRad: 0, lonRad: 0, altitudeM: 0, aglM: 0, heightAboveSurfaceM: 0,
    verticalSpeedMS: 0, surfaceSpeedMS: 0, orbitalSpeedMS: 0, mach: 0, alphaRad: 0,
    liftN: 0, dragN: 0, dynamicPressurePa: 0, stagnationHeatFluxWM2: 0, gLoad: 1,
    pitch: 0, yaw: 0, roll: 0, throttle: 0, thrustN: 0, ispS: 0,
    massKg: 1000, dryMassKg: 1000, propellantKg: 0, propellantCapacityKg: 0,
    clampsAttached: true, gearDown: false, onGround: true,
    apogeeAltM: 0, perigeeAltM: 0, maxAltitudeM: 0,
    orbitalElements: {
      semiMajorAxisM: 0, eccentricity: 0, inclinationRad: 0, raanRad: 0,
      argPeriapsisRad: 0, trueAnomalyRad: 0, apoapsisAltM: 0, periapsisAltM: 0,
      specificEnergyJPerKg: 0, periodSec: 0,
    },
  };
}

function sharedMaterialSet(): Set<THREE.Material> {
  const set = new Set<THREE.Material>();
  for (const id of MATERIAL_IDS) set.add(getMaterial(id));
  return set;
}

function disposeObjectTree(root: THREE.Object3D, keepMaterials: Set<THREE.Material>): void {
  const toDispose = new Set<THREE.Material>();
  root.traverse(node => {
    if (node instanceof THREE.InstancedMesh) node.dispose();
    if (node instanceof THREE.Mesh) {
      node.geometry.dispose();
      const mats = Array.isArray(node.material) ? node.material : [node.material];
      for (const m of mats) {
        if (m && !keepMaterials.has(m)) toDispose.add(m);
      }
    }
  });
  for (const mat of toDispose) mat.dispose();
}

export class TestStandScene {
  readonly root = new THREE.Group();
  readonly engineMount = new THREE.Group();
  readonly atmosphere: Atmosphere;

  private engineMesh: ProceduralEngineMesh | null = null;
  private plume: ExhaustPlume | null = null;
  private updatePlumeWebGL?: (clockSec: number) => void;
  private readonly plumeLight: THREE.PointLight;
  private readonly steamPuffs: SteamPuff[] = [];
  private readonly cryoPuffs: SteamPuff[] = [];
  private readonly puffGeo = new THREE.IcosahedronGeometry(1, 1);
  private readonly plumeSnap = createReusableSnapshot();
  private readonly target = new THREE.Vector3(0.35, 2.85, 0);
  private readonly orbit = { yaw: 0.64, elevation: 0.24, distance: 10.2 };
  private readonly desired = { yaw: 0.64, elevation: 0.24, distance: 10.2 };
  private readonly events = new AbortController();
  private drag?: { pointerId: number; x: number; y: number };
  private clock = 0;
  private currentKind: 'rocket' | 'jet' = 'rocket';
  private activeCamera?: THREE.PerspectiveCamera;
  private activeCanvas?: HTMLElement;
  private prevTouchAction = '';

  constructor(
    private readonly scene: THREE.Scene,
    time: TimeOfDay,
    private readonly backend: 'webgpu' | 'webgl' = 'webgpu',
    cameraFar = 60_000,
  ) {
    this.root.name = 'TestStandWorkspace';
    this.engineMount.name = 'TestStandEngineMount';
    this.atmosphere = new Atmosphere(time);
    if (this.backend === 'webgl') {
      adaptAtmosphereWebGL(this.atmosphere, time, cameraFar);
    }
    this.root.add(this.atmosphere, this.engineMount);

    buildTestStandBay(this.root, time);
    this.plumeLight = new THREE.PointLight(0xff7f2e, 0, 34, 1.4);
    this.plumeLight.position.set(0.3, 0.9, 0);
    this.root.add(this.plumeLight);

    this.buildSteamParticles();
    this.scene.add(this.root);
  }

  attachCamera(camera: THREE.PerspectiveCamera, canvas: HTMLElement): void {
    this.activeCamera = camera;
    this.activeCanvas = canvas;
    this.prevTouchAction = canvas.style.touchAction;
    canvas.style.touchAction = 'none';
    const { signal } = this.events;
    canvas.addEventListener('pointerdown', e => {
      if (e.button !== 0 || this.drag) return;
      canvas.setPointerCapture(e.pointerId);
      this.drag = { pointerId: e.pointerId, x: e.clientX, y: e.clientY };
    }, { signal });
    canvas.addEventListener('pointermove', e => {
      if (this.drag?.pointerId !== e.pointerId) return;
      this.desired.yaw -= (e.clientX - this.drag.x) * 0.006;
      this.desired.elevation = THREE.MathUtils.clamp(
        this.desired.elevation + (e.clientY - this.drag.y) * 0.006, 0.04, 1.25,
      );
      this.drag.x = e.clientX;
      this.drag.y = e.clientY;
    }, { signal });
    canvas.addEventListener('lostpointercapture', e => {
      if (e.pointerId === this.drag?.pointerId) this.drag = undefined;
    }, { signal });
    canvas.addEventListener('wheel', e => {
      e.preventDefault();
      const unit = e.deltaMode === 1 ? 16 : 1;
      const scale = Math.exp(THREE.MathUtils.clamp(e.deltaY * unit * 0.0011, -0.8, 0.8));
      this.desired.distance = THREE.MathUtils.clamp(this.desired.distance * scale, 4.2, 28);
    }, { signal, passive: false });
    canvas.addEventListener('dblclick', () => this.recenter(), { signal });
    this.updateCamera(0, 0);
  }

  recenter(): void {
    this.desired.yaw = 0.64;
    this.desired.elevation = 0.24;
    this.desired.distance = Math.max(9.5, (this.engineMesh?.boundingLengthM ?? 2.2) * 3.4);
  }

  setDesign(design: EngineDesign, analysis: EngineAnalysis, name = 'Test Article'): void {
    this.disposeEngine();
    this.currentKind = design.kind;
    const mesh = buildProceduralEngineMesh(design, analysis);
    const spec = engineDesignToSpec('stand-preview', name, design, analysis);
    const plume = new ExhaustPlume(spec);
    if (this.backend === 'webgl') {
      this.updatePlumeWebGL = adaptPlumeWebGL(plume, design.kind);
    }
    mesh.plumeAnchor.add(plume);

    this.engineMount.rotation.set(0, 0, 0);
    if (design.kind === 'rocket') {
      this.engineMount.rotation.x = -Math.PI / 2;
      const centerY = Math.max(1.5 + mesh.boundingLengthM * 0.5, 5.25 - mesh.boundingLengthM * 0.5);
      this.engineMount.position.set(0, centerY, 0);
      this.target.set(0.35, Math.min(3.6, centerY - mesh.boundingLengthM * 0.15), 0);
    } else {
      this.engineMount.rotation.y = -Math.PI / 2;
      this.engineMount.position.set(-0.4, 2.75, 0);
      this.target.set(0.35, 2.65, 0);
    }

    this.engineMount.add(mesh);
    this.engineMesh = mesh;
    this.plume = plume;
    this.desired.distance = THREE.MathUtils.clamp(mesh.boundingLengthM * 3.6 + 3.2, 7.6, 22);
  }

  getEngineMesh(): ProceduralEngineMesh | null { return this.engineMesh; }
  getPlume(): ExhaustPlume | null { return this.plume; }

  update(dtSec: number, state: TestStandRunnerSnapshot): void {
    const dt = Math.max(0, Math.min(0.25, dtSec));
    this.clock += dt;

    const firing = state.state === 'igniting' || state.state === 'firing';
    const power01 = firing ? THREE.MathUtils.clamp(state.thrustN / Math.max(1, state.maxThrustN), 0, 1) : 0;

    this.engineMesh?.setThrottleVisual(power01, THREE.MathUtils.clamp(state.throatHeat01, 0, 1));
    if (this.plume) {
      this.plumeSnap.thrustN = state.thrustN;
      this.plumeSnap.ispS = state.ispS;
      this.plumeSnap.simTimeSec = this.clock;
      this.plume.update(this.plumeSnap, EARTH_BODY.seaLevelPressurePa);
      this.updatePlumeWebGL?.(this.clock);
    }

    const flicker = 0.88 + 0.12 * Math.sin(this.clock * 43) * Math.cos(this.clock * 29);
    this.plumeLight.intensity = power01 * 420 * flicker;
    this.plumeLight.position.set(this.currentKind === 'jet' ? 1.8 : 0.25, this.currentKind === 'jet' ? 2.6 : 0.8, 0);

    this.updateSteam(power01);
    this.updateCamera(dt, state.vibration01);
  }

  private updateSteam(power01: number): void {
    const active = power01 > 0.02;
    const warm = new THREE.Color().setRGB(0.92 + 0.08 * power01, 0.86 - 0.18 * power01, 0.82 - 0.32 * power01);
    for (const puff of this.steamPuffs) {
      puff.mesh.visible = active;
      if (!active) continue;
      const age = (this.clock * puff.speed + puff.phase) % 1;
      const x = 1.1 + age * (11.5 + 4.5 * power01);
      const y = -0.3 + Math.pow(age, 1.35) * (4.8 + 2.8 * power01) + Math.sin(age * 6 + puff.phase * 10) * 0.25;
      puff.mesh.position.set(x, y, puff.spreadZ * (0.45 + age * 2.1));
      puff.mesh.scale.setScalar((0.35 + puff.maxScale * Math.sin(age * Math.PI)) * (0.6 + 0.55 * power01));
      puff.material.opacity = Math.sin(age * Math.PI) * 0.5 * (0.45 + 0.55 * power01);
      puff.material.color.copy(warm);
    }
    for (const puff of this.cryoPuffs) {
      const age = (this.clock * puff.speed + puff.phase) % 1;
      puff.mesh.position.set(-2.5 + age * 2.4, 5.2 - age * 0.7 + Math.sin(age * 5) * 0.18, puff.spreadZ + age * 1.4);
      puff.mesh.scale.setScalar(0.14 + 0.42 * Math.sin(age * Math.PI));
      puff.material.opacity = Math.sin(age * Math.PI) * 0.24;
    }
  }

  private updateCamera(dt: number, vibration01: number): void {
    if (!this.activeCamera) return;
    const response = dt > 0 ? 1 - Math.exp(-8 * dt) : 1;
    this.orbit.yaw = THREE.MathUtils.lerp(this.orbit.yaw, this.desired.yaw, response);
    this.orbit.elevation = THREE.MathUtils.lerp(this.orbit.elevation, this.desired.elevation, response);
    this.orbit.distance = THREE.MathUtils.lerp(this.orbit.distance, this.desired.distance, response);

    const shake = vibration01 * 0.055;
    const offset = new THREE.Vector3().setFromSphericalCoords(
      this.orbit.distance, Math.PI / 2 - this.orbit.elevation, this.orbit.yaw,
    );
    this.activeCamera.position.copy(this.target).add(offset);
    this.activeCamera.position.x += Math.sin(this.clock * 71) * shake;
    this.activeCamera.position.y += Math.cos(this.clock * 59) * shake;
    this.activeCamera.lookAt(this.target);
  }

  private buildSteamParticles(): void {
    for (let i = 0; i < 28; i++) {
      const material = new THREE.MeshStandardMaterial({
        color: 0xece7df, roughness: 0.96, metalness: 0, transparent: true, opacity: 0, depthWrite: false,
      });
      const mesh = new THREE.Mesh(this.puffGeo, material);
      mesh.visible = false;
      this.root.add(mesh);
      this.steamPuffs.push({
        mesh, material, phase: i / 28, spreadZ: ((i % 7) - 3) * 0.48,
        speed: 0.55 + (i % 5) * 0.11, maxScale: 1.15 + (i % 4) * 0.48,
      });
    }
    for (let i = 0; i < 8; i++) {
      const material = new THREE.MeshStandardMaterial({
        color: 0xe7f4ff, roughness: 0.95, metalness: 0, transparent: true, opacity: 0.18, depthWrite: false,
      });
      const mesh = new THREE.Mesh(this.puffGeo, material);
      this.root.add(mesh);
      this.cryoPuffs.push({
        mesh, material, phase: i / 8, spreadZ: -0.9 + (i % 3) * 0.9,
        speed: 0.22 + (i % 3) * 0.05, maxScale: 0.5,
      });
    }
  }

  private disposeEngine(): void {
    const keep = sharedMaterialSet();
    this.updatePlumeWebGL = undefined;
    if (this.plume) {
      this.plume.removeFromParent();
      this.plume.geometry.dispose();
      this.plume.material.dispose();
      this.plume = null;
    }
    if (this.engineMesh) {
      this.engineMesh.removeFromParent();
      disposeObjectTree(this.engineMesh, keep);
      this.engineMesh = null;
    }
  }

  dispose(): void {
    this.events.abort();
    if (this.activeCanvas) {
      if (this.drag && this.activeCanvas.hasPointerCapture(this.drag.pointerId)) {
        this.activeCanvas.releasePointerCapture(this.drag.pointerId);
      }
      this.activeCanvas.style.touchAction = this.prevTouchAction;
    }
    this.disposeEngine();
    this.atmosphere.sun.dispose();
    this.root.removeFromParent();
    disposeObjectTree(this.root, sharedMaterialSet());
    this.puffGeo.dispose();
  }
}
