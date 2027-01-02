import { describe, expect, it, vi } from 'vitest';
import { BufferGeometry, LineSegments, Material, Mesh, Scene } from 'three/webgpu';
import {
  DEFAULT_REENTRY_CAPSULE,
  DROGUE_MAX_ALT_M,
  DROGUE_MAX_MACH,
  MAIN_MAX_ALT_M,
  MAIN_MAX_Q_PA,
  PLASMA_BLACKOUT_FLUX_WM2,
  ReentrySim,
  createDeorbitInitialState,
  type ReentryState,
} from '../../src/sim/reentry.ts';
import {
  PLASMA_ONSET_FLUX_WM2,
  ReentryEffectsRig,
  plasmaIntensityFromFlux,
} from '../../src/world/reentryPlasma.ts';

function expectAllFinite(state: ReentryState): void {
  const nums: number[] = [
    state.simTimeSec, state.altitudeM, state.airspeedMS, state.orbitalSpeedMS,
    state.verticalSpeedMS, state.flightPathAngleRad, state.mach, state.densityKgM3,
    state.ambientPressurePa, state.ambientTempK, state.dynamicPressurePa,
    state.convectiveHeatFluxWM2, state.radiativeHeatFluxWM2, state.heatFluxWM2,
    state.heatLoadJM2, state.surfaceTempK, state.heatshieldRemainingMm,
    state.heatshieldFraction, state.ablatedMassKg, state.massKg,
    state.dragN, state.liftN, state.gLoad, state.bankAngleRad, state.liftToDrag,
    state.blackoutDurationSec, state.drogueDeploy01, state.mainDeploy01,
    state.chuteDeploy01, state.downrangeM, state.crossRangeM,
    state.latRad, state.lonRad, state.peakHeatFluxWM2, state.peakGLoad,
    state.peakDynamicPressurePa, state.touchdownSpeedMS,
    ...state.posEciM, ...state.velEciMS,
  ];
  for (const n of nums) {
    expect(Number.isFinite(n)).toBe(true);
  }
}

describe('Atmospheric Reentry Physics & Recovery (ReentrySim)', () => {
  it('completes a full 220 km LEO deorbit through peak heating, blackout, ablation, chutes, and < 7 m/s touchdown', () => {
    const initialState = createDeorbitInitialState({ apoapsisAltM: 220_000, periapsisAltM: 45_000 });
    const sim = new ReentrySim({
      initialState,
      spec: { ...DEFAULT_REENTRY_CAPSULE, liftToDrag: 0.35, heatshieldMm: 48 },
      bankAngleRad: 0,
    });

    const start = sim.getState();
    expect(start.altitudeM).toBeCloseTo(220_000, -1);
    expect(start.orbitalElements.apoapsisAltM).toBeCloseTo(220_000, -2);
    expect(start.orbitalElements.periapsisAltM).toBeCloseTo(45_000, -2);
    expect(start.phase).toBe('orbit');

    let drogueDeploySample: ReentryState | null = null;
    let mainDeploySample: ReentryState | null = null;
    let sawBlackout = false;
    let current = start;

    for (let t = 0; t < 4_500 && current.outcome === 'active'; t++) {
      current = sim.step(1);
      if (current.commsBlackout) {
        sawBlackout = true;
        expect(current.heatFluxWM2).toBeGreaterThan(PLASMA_BLACKOUT_FLUX_WM2);
      }
      if (!drogueDeploySample && current.chuteState === 'drogue') {
        drogueDeploySample = current;
      }
      if (!mainDeploySample && current.chuteState === 'main') {
        mainDeploySample = current;
      }
    }

    expectAllFinite(current);
    expect(current.outcome).toBe('safe-touchdown');
    expect(current.phase).toBe('touchdown');
    expect(current.altitudeM).toBe(0);
    expect(current.peakHeatFluxWM2).toBeGreaterThan(1_500_000);
    expect(sawBlackout).toBe(true);
    expect(current.hadCommsBlackout).toBe(true);
    expect(current.blackoutDurationSec).toBeGreaterThan(20);
    expect(current.commsBlackout).toBe(false);

    // Ablator consumed measurably but survived with positive margin.
    expect(current.heatshieldRemainingMm).toBeGreaterThan(5);
    expect(current.heatshieldRemainingMm).toBeLessThan(DEFAULT_REENTRY_CAPSULE.heatshieldMm);
    expect(current.ablatedMassKg).toBeGreaterThan(1);
    expect(current.burnedThrough).toBe(false);

    // Safe drogue and main chute deployment envelopes.
    expect(drogueDeploySample).not.toBeNull();
    expect(drogueDeploySample!.mach).toBeLessThan(DROGUE_MAX_MACH);
    expect(drogueDeploySample!.altitudeM).toBeLessThan(DROGUE_MAX_ALT_M);

    expect(mainDeploySample).not.toBeNull();
    expect(mainDeploySample!.altitudeM).toBeLessThan(MAIN_MAX_ALT_M);
    expect(mainDeploySample!.dynamicPressurePa).toBeLessThan(MAIN_MAX_Q_PA);

    expect(current.drogueDeploy01).toBe(1);
    expect(current.mainDeploy01).toBe(1);
    expect(current.touchdownSpeedMS).toBeGreaterThan(1.5);
    expect(current.touchdownSpeedMS).toBeLessThan(7.0);
  });

  it('proves lifting reentry (L/D = 0.35, bank = 0) reduces peak G-load vs ballistic (L/D = 0) and steers cross-range', { timeout: 15_000 }, () => {
    const initial = createDeorbitInitialState({ apoapsisAltM: 220_000, periapsisAltM: 45_000 });

    const ballistic = new ReentrySim({
      initialState: new Float64Array(initial),
      spec: { ...DEFAULT_REENTRY_CAPSULE, liftToDrag: 0, heatshieldMm: 60 },
      bankAngleRad: 0,
    }).runUntilComplete();

    const liftUp = new ReentrySim({
      initialState: new Float64Array(initial),
      spec: { ...DEFAULT_REENTRY_CAPSULE, liftToDrag: 0.35, heatshieldMm: 60 },
      bankAngleRad: 0,
    }).runUntilComplete();

    const liftDown = new ReentrySim({
      initialState: new Float64Array(initial),
      spec: { ...DEFAULT_REENTRY_CAPSULE, liftToDrag: 0.35, heatshieldMm: 60, maxGLoad: 40 },
      bankAngleRad: Math.PI,
    }).runUntilComplete();

    const bankRight = new ReentrySim({
      initialState: new Float64Array(initial),
      spec: { ...DEFAULT_REENTRY_CAPSULE, liftToDrag: 0.35, heatshieldMm: 60 },
      bankAngleRad: Math.PI / 2,
    }).runUntilComplete();

    const bankLeft = new ReentrySim({
      initialState: new Float64Array(initial),
      spec: { ...DEFAULT_REENTRY_CAPSULE, liftToDrag: 0.35, heatshieldMm: 60 },
      bankAngleRad: -Math.PI / 2,
    }).runUntilComplete();

    expect(ballistic.outcome).toBe('safe-touchdown');
    expect(liftUp.outcome).toBe('safe-touchdown');
    expect(liftDown.outcome).toBe('safe-touchdown');
    expect(bankRight.outcome).toBe('safe-touchdown');
    expect(bankLeft.outcome).toBe('safe-touchdown');

    // Lifting entry lofts in thinner air -> measurably lower peak G-load than ballistic & lift-down.
    expect(liftUp.peakGLoad).toBeLessThan(ballistic.peakGLoad * 0.78);
    expect(liftDown.peakGLoad).toBeGreaterThan(ballistic.peakGLoad);
    expect(liftUp.downrangeM).toBeGreaterThan(ballistic.downrangeM);

    // ±π/2 bank angles produce symmetric opposite cross-range steering.
    expect(Math.abs(bankRight.crossRangeM)).toBeGreaterThan(30_000);
    expect(Math.sign(bankRight.crossRangeM)).toBe(-Math.sign(bankLeft.crossRangeM));
    expect(Math.abs(bankRight.crossRangeM + bankLeft.crossRangeM)).toBeLessThan(5_000);
  });

  it('burns through a thin 5 mm heatshield and fails cleanly with zero NaN', () => {
    const sim = new ReentrySim({
      deorbit: { apoapsisAltM: 220_000, periapsisAltM: 45_000 },
      spec: { ...DEFAULT_REENTRY_CAPSULE, liftToDrag: 0.35, heatshieldMm: 5 },
      bankAngleRad: 0,
    });

    const result = sim.runUntilComplete();
    expectAllFinite(result);
    expect(result.burnedThrough).toBe(true);
    expect(result.heatshieldRemainingMm).toBe(0);
    expect(result.outcome).toBe('burned-through');
    expect(result.phase).toBe('failed');
    expect(result.altitudeM).toBeGreaterThan(20_000);

    // Further stepping after failure is a safe no-op.
    const after = sim.step(10);
    expect(after.simTimeSec).toBe(result.simTimeSec);
    expect(after.outcome).toBe('burned-through');
  });

  it('fails immediately on Dive 180° over-G at default maxGLoad = 12', () => {
    const sim = new ReentrySim({
      deorbit: { apoapsisAltM: 220_000, periapsisAltM: 45_000 },
      spec: { ...DEFAULT_REENTRY_CAPSULE, liftToDrag: 0.35, heatshieldMm: 60 },
      bankAngleRad: Math.PI,
    });

    const result = sim.runUntilComplete();
    expectAllFinite(result);
    expect(result.overG).toBe(true);
    expect(result.peakGLoad).toBeGreaterThan(DEFAULT_REENTRY_CAPSULE.maxGLoad);
    expect(result.outcome).toBe('over-g');
    expect(result.phase).toBe('failed');

    const after = sim.step(10);
    expect(after.simTimeSec).toBe(result.simTimeSec);
    expect(after.outcome).toBe('over-g');
  });

  it('fails with burn-through when heatshieldMm is 0 instead of reaching safe-touchdown', () => {
    const sim = new ReentrySim({
      deorbit: { apoapsisAltM: 220_000, periapsisAltM: 45_000 },
      spec: { ...DEFAULT_REENTRY_CAPSULE, liftToDrag: 0.35, heatshieldMm: 0 },
      bankAngleRad: 0,
    });

    const result = sim.runUntilComplete();
    expectAllFinite(result);
    expect(result.burnedThrough).toBe(true);
    expect(result.heatshieldRemainingMm).toBe(0);
    expect(result.outcome).toBe('burned-through');
    expect(result.phase).toBe('failed');
  });

  it('rejects commanded chute deployment outside safe Mach/altitude/Q envelopes', () => {
    const sim = new ReentrySim({
      deorbit: { apoapsisAltM: 220_000, periapsisAltM: 45_000 },
      autoChutes: false,
    });
    expect(sim.deployDrogue()).toBe(false);
    expect(sim.deployMain()).toBe(false);

    // Advance until drogue envelope opens, then command manually.
    let s = sim.getState();
    for (let i = 0; i < 4_500 && s.outcome === 'active'; i++) {
      s = sim.step(1);
      if (s.canDeployDrogue) expect(sim.deployDrogue()).toBe(true);
      if (s.canDeployMain) expect(sim.deployMain()).toBe(true);
    }
    expect(s.outcome).toBe('safe-touchdown');
    expect(s.touchdownSpeedMS).toBeLessThan(7.0);
  });
});

describe('ReentryEffectsRig (3D bow-shock plasma & parachute canopies)', () => {
  it('fades plasma smoothly above 80 kW/m², animates drogue & tri-canopy mains with zero NaN vertices, and disposes cleanly', () => {
    const scene = new Scene();
    const rig = new ReentryEffectsRig({ capsuleRadiusM: 1.95, capsuleLengthM: 3.4 });
    scene.add(rig);

    expect(plasmaIntensityFromFlux(0)).toBe(0);
    expect(plasmaIntensityFromFlux(PLASMA_ONSET_FLUX_WM2)).toBe(0);
    expect(plasmaIntensityFromFlux(900_000)).toBeGreaterThan(0.2);
    expect(plasmaIntensityFromFlux(2_200_000)).toBe(1);

    // Verify all vertices & colors finite across every mesh and line segment.
    let meshCount = 0;
    let lineCount = 0;
    const geometries = new Set<BufferGeometry>();
    const materials = new Set<Material>();
    rig.traverse(node => {
      if (node instanceof Mesh || node instanceof LineSegments) {
        if (node instanceof Mesh) meshCount++;
        else lineCount++;
        geometries.add(node.geometry);
        for (const m of [node.material].flat()) materials.add(m);
        const pos = node.geometry.getAttribute('position');
        expect(pos).toBeDefined();
        expect(pos.count).toBeGreaterThan(0);
        for (let i = 0; i < pos.count; i++) {
          expect(Number.isFinite(pos.getX(i))).toBe(true);
          expect(Number.isFinite(pos.getY(i))).toBe(true);
          expect(Number.isFinite(pos.getZ(i))).toBe(true);
        }
      }
    });
    expect(meshCount).toBe(7); // 3 plasma shells + 1 drogue canopy + 3 main canopies
    expect(lineCount).toBe(4); // 1 drogue riser set + 3 main riser sets

    // Orbit cold state: plasma & chutes hidden.
    rig.update({ heatFluxWM2: 0, mach: 24, drogueDeploy01: 0, mainDeploy01: 0 }, 0.016);
    expect(rig.plasmaGroup.visible).toBe(false);
    expect(rig.drogueGroup.visible).toBe(false);
    expect(rig.mainGroup.visible).toBe(false);
    expect(rig.plasmaLight.intensity).toBe(0);

    // Peak heating plasma envelope.
    rig.update({ heatFluxWM2: 2_000_000, mach: 21, drogueDeploy01: 0, mainDeploy01: 0, commsBlackout: true }, 0.05);
    expect(rig.plasmaGroup.visible).toBe(true);
    expect(rig.plasmaIntensity).toBe(1);
    expect(rig.plasmaLight.intensity).toBeGreaterThan(8);

    // Drogue inflation phase.
    rig.update({ heatFluxWM2: 20_000, mach: 1.2, drogueDeploy01: 0.75, mainDeploy01: 0 }, 0.05);
    expect(rig.plasmaGroup.visible).toBe(false);
    expect(rig.drogueGroup.visible).toBe(true);
    expect(rig.mainGroup.visible).toBe(false);
    expect(rig.drogueGroup.scale.x).toBeGreaterThan(0.5);

    // Tri-canopy main inflation phase (drogue fades cleanly).
    rig.update({ heatFluxWM2: 0, mach: 0.12, drogueDeploy01: 1, mainDeploy01: 1 }, 0.05);
    expect(rig.drogueGroup.visible).toBe(false);
    expect(rig.mainGroup.visible).toBe(true);
    expect(rig.mainGroup.scale.x).toBeCloseTo(1, 3);

    // NaN/negative inputs remain finite.
    rig.update({ heatFluxWM2: Number.NaN, mach: Number.NaN, drogueDeploy01: Number.NaN, mainDeploy01: -5 }, Number.NaN);
    expect(Number.isFinite(rig.plasmaIntensity)).toBe(true);
    expect(Number.isFinite(rig.plasmaLight.intensity)).toBe(true);
    rig.updateMatrixWorld(true);
    for (const v of rig.matrixWorld.elements) expect(Number.isFinite(v)).toBe(true);

    // Dispose releases every owned geometry, material, and light cleanly.
    const geomSpies = [...geometries].map(g => vi.spyOn(g, 'dispose'));
    const matSpies = [...materials].map(m => vi.spyOn(m, 'dispose'));
    const lightSpy = vi.spyOn(rig.plasmaLight, 'dispose');

    rig.dispose();
    expect(rig.parent).toBeNull();
    expect(rig.children).toHaveLength(0);
    for (const spy of geomSpies) expect(spy).toHaveBeenCalledOnce();
    for (const spy of matSpies) expect(spy).toHaveBeenCalledOnce();
    expect(lightSpy).toHaveBeenCalledOnce();

    // Idempotent second dispose does not throw.
    expect(() => rig.dispose()).not.toThrow();
  });
});
