import { describe, expect, it } from 'vitest';
import type { EngineSpec, PartBlueprint, VesselBlueprint } from '../../src/contracts/hardware.ts';
import { ORBITER_1, SOUNDING_0 } from '../../src/data/craft.ts';
import { massProperties } from '../../src/sim/geometry.ts';
import {
  createMechanicalJointState,
  evaluateSequencerAtTime,
  SHUTTLE_MAX_Q_BUCKET_PROGRAM,
  stepMechanicalJoint,
  sweepBurnEnvelope,
  type MechanicalJointSpec,
  type SequencerProgram,
} from '../../src/sim/mechanicalPrimitives.ts';

function makeShuttleStackBlueprint(gimbalRangeDeg: number): VesselBlueprint {
  const ssme: EngineSpec = {
    id: 'ssme-cluster',
    name: 'Tri-SSME Hydrolox Cluster',
    kind: 'rocket',
    dryMassKg: 9_600,
    maxThrustVacN: 6_600_000,
    maxThrustSLN: 5_250_000,
    ispVacS: 452,
    ispSLS: 366,
    exitAreaM2: 12.6,
    chamberPressurePa: 20_600_000,
    minThrottle: 0.67,
    gimbalRangeDeg,
  };

  const parts: PartBlueprint[] = [
    {
      id: 'external-tank',
      name: 'External Cryo Tank',
      kind: 'tank',
      materialId: 'sofi-orange',
      dryMassKg: 26_500,
      propellantCapacityKg: 720_000,
      propellantType: 'kerolox',
      lengthM: 46,
      radiusM: 4.2,
      offsetBodyM: [0, -3.6, 2.0],
      stage: 1,
    },
    {
      id: 'orbiter-fuselage',
      name: 'Delta-Wing Orbiter Fuselage',
      kind: 'fuselage',
      materialId: 'paint-white',
      dryMassKg: 78_000,
      propellantCapacityKg: 0,
      propellantType: 'none',
      lengthM: 32,
      radiusM: 2.8,
      offsetBodyM: [0, 3.2, -2.0],
      stage: 1,
    },
    {
      id: 'orbiter-ssme',
      name: 'Tri-SSME Cluster',
      kind: 'engine',
      materialId: 'nozzle-alloy',
      dryMassKg: ssme.dryMassKg,
      propellantCapacityKg: 0,
      propellantType: 'none',
      lengthM: 3.0,
      radiusM: 1.8,
      offsetBodyM: [0, 3.2, -19.5],
      attachTo: 'orbiter-fuselage',
      engine: ssme,
      stage: 1,
    },
  ];

  return {
    id: 'orbiter-1',
    customId: 'shuttle-asymmetric-test',
    name: 'Asymmetric Shuttle Stack',
    description: 'Side-mounted orbiter attached to a large ventral external tank.',
    defaultSite: 'cape',
    initialOrientation: 'vertical-pad',
    referenceAreaM2: 65,
    criticalAlphaDeg: 18,
    noseRadiusM: 0.7,
    gearHeightM: 0,
    parts,
  };
}

describe('Karman Wave 10-2: Mechanical Primitives', () => {
  it('enforces rigid zero-drift, zero-power lock across hinge, piston, rotor, and canadarm-axis', () => {
    const specs: readonly MechanicalJointSpec[] = [
      { id: 'bay-door', name: 'Cargo Bay Door', kind: 'hinge', minValue: 0, maxValue: 175, maxRate: 12, maxLoad: 400 },
      { id: 'strongback', name: 'Erector Piston', kind: 'piston', minValue: 0, maxValue: 6.5, maxRate: 0.4, maxLoad: 80_000 },
      { id: 'centrifuge', name: 'Hab Ring Rotor', kind: 'rotor', minValue: -360, maxValue: 360, maxRate: 30, maxLoad: 1_200, continuous: true },
      { id: 'arm-elbow', name: 'Canadarm Elbow', kind: 'canadarm-axis', minValue: -160, maxValue: 160, maxRate: 4, maxLoad: 600 },
    ];

    for (const spec of specs) {
      let state = createMechanicalJointState(spec, 0, true);
      state = stepMechanicalJoint(
        spec,
        state,
        { externalLoad: spec.maxLoad * 2, availablePowerW: 0, targetValue: spec.maxValue * 0.5 },
        2.0,
      );
      expect(state.locked).toBe(true);
      expect(state.value).toBe(0);
      expect(state.velocity).toBe(0);
      expect(state.powerDrawW).toBe(0);
      expect(state.stalled).toBe(false);
    }
  });

  it('drives smooth rate-limited motion with load-proportional Watt draw and stall protection', () => {
    const hinge: MechanicalJointSpec = {
      id: 'cargo-bay-port',
      name: 'Port Cargo Bay Door',
      kind: 'hinge',
      minValue: 0,
      maxValue: 175,
      maxRate: 15,
      maxAccel: 30,
      maxLoad: 500,
      efficiency: 0.8,
      noLoadPowerW: 10,
    };

    let state = createMechanicalJointState(hinge, 0, false);
    // Low load step
    const lowLoad = stepMechanicalJoint(
      hinge,
      state,
      { externalLoad: 50, availablePowerW: 2_000, targetValue: 90 },
      0.5,
    );
    // Higher load step from same starting state
    const highLoad = stepMechanicalJoint(
      hinge,
      state,
      { externalLoad: 300, availablePowerW: 2_000, targetValue: 90 },
      0.5,
    );

    expect(lowLoad.stalled).toBe(false);
    expect(lowLoad.value).toBeGreaterThan(0);
    expect(lowLoad.value).toBeLessThanOrEqual(7.5 + 1e-9); // rate-limited by maxRate * dt
    expect(highLoad.powerDrawW).toBeGreaterThan(lowLoad.powerDrawW);
    expect(highLoad.energyConsumedJ).toBeCloseTo(highLoad.powerDrawW * 0.5, 6);

    // Automatic stall protection on insufficient electrical bus power
    const underpowered = stepMechanicalJoint(
      hinge,
      highLoad,
      { externalLoad: 300, availablePowerW: 5, targetValue: 90 },
      0.5,
    );
    expect(underpowered.stalled).toBe(true);
    expect(underpowered.stallReason).toBe('insufficient-power');
    expect(underpowered.value).toBe(highLoad.value);
    expect(underpowered.powerDrawW).toBe(0);

    // Overload stall protection when external torque exceeds maxLoad
    const overloaded = stepMechanicalJoint(
      hinge,
      highLoad,
      { externalLoad: 650, availablePowerW: 5_000, targetValue: 90 },
      0.5,
    );
    expect(overloaded.stalled).toBe(true);
    expect(overloaded.stallReason).toBe('overload');
    expect(overloaded.value).toBe(highLoad.value);

    // Full convergence to target with zero overshoot
    state = lowLoad;
    for (let i = 0; i < 40; i++) {
      state = stepMechanicalJoint(
        hinge,
        state,
        { externalLoad: 40, availablePowerW: 2_000, targetValue: 90 },
        0.5,
      );
    }
    expect(state.atTarget).toBe(true);
    expect(state.value).toBeCloseTo(90, 4);
    expect(state.velocity).toBe(0);
  });

  it('supports piston linear power physics, continuous rotor velocity, and precision canadarm berthing', () => {
    const piston: MechanicalJointSpec = {
      id: 'erector',
      name: 'Pad Strongback Erector',
      kind: 'piston',
      minValue: 0,
      maxValue: 5,
      maxRate: 0.5,
      maxAccel: 5,
      maxLoad: 50_000,
      efficiency: 0.8,
      noLoadPowerW: 20,
    };
    const p0 = createMechanicalJointState(piston, 0, false);
    const p1 = stepMechanicalJoint(piston, p0, { externalLoad: 10_000, availablePowerW: 20_000, targetValue: 3 }, 1);
    // Mechanical power = F * v / eff + noLoad = 10000 * 0.5 / 0.8 + 20 = 6270 W
    expect(p1.value).toBeCloseTo(0.5, 6);
    expect(p1.powerDrawW).toBeCloseTo(6_270, 1);

    const rotor: MechanicalJointSpec = {
      id: 'hab-rotor',
      name: 'Station Centrifuge Rotor',
      kind: 'rotor',
      minValue: 0,
      maxValue: 360,
      maxRate: 60,
      maxAccel: 120,
      maxLoad: 2_000,
      continuous: true,
    };
    let r = createMechanicalJointState(rotor, 350, false);
    r = stepMechanicalJoint(rotor, r, { externalLoad: 100, availablePowerW: 5_000, targetRate: 45 }, 1);
    expect(r.value).toBeGreaterThan(360); // unbounded continuous angle
    expect(r.velocity).toBeCloseTo(45, 4);

    const arm: MechanicalJointSpec = {
      id: 'canadarm-wrist',
      name: 'Canadarm Precision Wrist',
      kind: 'canadarm-axis',
      minValue: -120,
      maxValue: 120,
      maxRate: 3,
      maxAccel: 12,
      maxLoad: 400,
    };
    let a = createMechanicalJointState(arm, 0, false);
    for (let i = 0; i < 60; i++) {
      a = stepMechanicalJoint(arm, a, { externalLoad: 25, availablePowerW: 500, targetValue: 12.345 }, 0.2);
    }
    expect(a.atTarget).toBe(true);
    expect(Math.abs(a.value - 12.345)).toBeLessThanOrEqual(1e-4);

    // Guards against non-finite (NaN) dtSec, externalLoad, availablePowerW, and targets
    const nanDt = stepMechanicalJoint(arm, a, { externalLoad: 25, availablePowerW: 500, targetValue: 40 }, Number.NaN);
    expect(Number.isFinite(nanDt.value)).toBe(true);
    expect(Number.isFinite(nanDt.powerDrawW)).toBe(true);
    expect(nanDt.value).toBe(a.value);

    const nanLoad = stepMechanicalJoint(arm, a, { externalLoad: Number.NaN, availablePowerW: 500, targetValue: 40 }, 0.5);
    expect(nanLoad.stalled).toBe(true);
    expect(nanLoad.stallReason).toBe('overload');
    expect(Number.isFinite(nanLoad.value)).toBe(true);

    const nanPower = stepMechanicalJoint(arm, a, { externalLoad: 25, availablePowerW: Number.NaN, targetValue: Number.NaN }, 0.5);
    expect(nanPower.stalled).toBe(true);
    expect(nanPower.stallReason).toBe('insufficient-power');
    expect(Number.isFinite(nanPower.value)).toBe(true);
    expect(Number.isFinite(nanPower.targetValue)).toBe(true);
  });
});

describe('Karman Wave 10-2: Asymmetric Full-Burn CoM/CoT Envelope Sweeper', () => {
  it('reuses massProperties directly and reports symmetric ORBITER_1 inside full-burn TVC authority', () => {
    const report = sweepBurnEnvelope(ORBITER_1, { stage: 1, sampleCount: 11 });
    expect(report.samples).toHaveLength(11);
    expect(report.samples[0]!.fillFraction).toBeCloseTo(1, 6);
    expect(report.samples[10]!.fillFraction).toBeCloseTo(0, 6);

    // Exact Single-Source-of-Truth check against massProperties
    const expectedWet = massProperties(ORBITER_1, 1);
    expect(report.samples[0]!.massKg).toBeCloseTo(expectedWet.massKg, 6);
    expect(report.samples[0]!.comBodyM).toEqual(expectedWet.center);

    // Symmetric booster needs ~0 deg trim and has positive torque margin
    expect(report.maxRequiredGimbalDeg).toBeCloseTo(0, 4);
    expect(report.maxAvailableGimbalDeg).toBeCloseTo(5, 4);
    expect(report.controllableAcrossFullBurn).toBe(true);
    expect(report.comShiftM).toBeGreaterThan(1.0);
    expect(report.samples[0]!.pitchTorqueMarginNm).toBeGreaterThan(0);
    expect(report.samples[0]!.yawTorqueMarginNm).toBeGreaterThan(0);
    expect(report.dryStaticMarginNote.length).toBeGreaterThan(10);
  });

  it('catches TVC saturation on an uncanted asymmetric Shuttle stack and proves canted SSMEs stay controllable to MECO', () => {
    const shuttleUncanted = makeShuttleStackBlueprint(10.5);
    const uncantedReport = sweepBurnEnvelope(shuttleUncanted, { sampleCount: 11 });

    // Without static SSME cant, heavy ventral ET pulls CoM far below orbiter centerline -> exceeds 10.5° gimbal
    expect(uncantedReport.controllableAcrossFullBurn).toBe(false);
    expect(uncantedReport.maxRequiredGimbalDeg).toBeGreaterThan(10.5);
    expect(uncantedReport.worstFillFraction).toBeCloseTo(1.0, 2);
    expect(uncantedReport.samples[0]!.pitchTorqueMarginNm).toBeLessThan(0);
    expect(uncantedReport.comShiftM).toBeGreaterThan(4.0);

    // With realistic static dorsal cant (+12° pitch cant toward ET), required TVC stays well inside ±10.5° from liftoff to MECO!
    const cantedReport = sweepBurnEnvelope(shuttleUncanted, {
      sampleCount: 11,
      engineCantDeg: { 'orbiter-ssme': { pitchDeg: 12.0 } },
    });
    expect(cantedReport.controllableAcrossFullBurn).toBe(true);
    expect(cantedReport.maxRequiredGimbalDeg).toBeLessThan(10.5);
    expect(cantedReport.maxAvailableGimbalDeg).toBeCloseTo(10.5, 4);
    for (const s of cantedReport.samples) {
      expect(s.controllable).toBe(true);
      expect(s.pitchTorqueMarginNm).toBeGreaterThan(0);
      expect(Math.hypot(s.residualTorqueNm[0], s.residualTorqueNm[1])).toBeLessThan(1);
    }

    // Also verify fixed-nozzle craft (SOUNDING_0, gimbalRangeDeg undefined -> 0) stays valid when symmetric
    const soundingReport = sweepBurnEnvelope(SOUNDING_0, { sampleCount: 5 });
    expect(soundingReport.maxAvailableGimbalDeg).toBe(0);
    expect(soundingReport.maxRequiredGimbalDeg).toBeCloseTo(0, 5);
    expect(soundingReport.controllableAcrossFullBurn).toBe(true);
  });

  it('solves multi-stage upper-stage sweeps and lateral yaw CoM/CoT engine-out asymmetries', () => {
    // Stage 2 sweep of ORBITER_1 drops stage 1 parts via partStage()
    const s2Report = sweepBurnEnvelope(ORBITER_1, { stage: 2, sampleCount: 6 });
    expect(s2Report.stage).toBe(2);
    expect(s2Report.samples[0]!.massKg).toBeLessThan(ORBITER_1.parts.reduce((s, p) => s + p.dryMassKg + p.propellantCapacityKg, 0));
    expect(s2Report.controllableAcrossFullBurn).toBe(true);

    // Twin-engine side-mounted carrier with starboard engine-out -> requires yaw gimbal trim
    const twinEngine: EngineSpec = {
      id: 'carrier-eng',
      name: 'Twin Booster Engine',
      kind: 'rocket',
      dryMassKg: 900,
      maxThrustVacN: 400_000,
      maxThrustSLN: 360_000,
      ispVacS: 320,
      ispSLS: 290,
      exitAreaM2: 0.4,
      chamberPressurePa: 9_000_000,
      minThrottle: 0.4,
      gimbalRangeDeg: 15,
    };
    const twinCraft: VesselBlueprint = {
      ...ORBITER_1,
      customId: 'twin-asymmetric-yaw',
      stages: undefined,
      parts: [
        {
          id: 'core-tank', name: 'Core Tank', kind: 'tank', materialId: 'al-bare',
          dryMassKg: 2_000, propellantCapacityKg: 20_000, propellantType: 'kerolox',
          lengthM: 14, radiusM: 1.5, offsetBodyM: [0, 0, 0], stage: 1,
        },
        {
          id: 'eng-port', name: 'Port Engine', kind: 'engine', materialId: 'nozzle-alloy',
          dryMassKg: 900, propellantCapacityKg: 0, propellantType: 'none',
          lengthM: 2, radiusM: 0.6, offsetBodyM: [2.0, 0, -11], engine: twinEngine, stage: 1,
        },
        {
          id: 'eng-stbd', name: 'Starboard Engine', kind: 'engine', materialId: 'nozzle-alloy',
          dryMassKg: 900, propellantCapacityKg: 0, propellantType: 'none',
          lengthM: 2, radiusM: 0.6, offsetBodyM: [-2.0, 0, -11], engine: twinEngine, stage: 1,
        },
      ],
    };

    const engineOut = sweepBurnEnvelope(twinCraft, {
      sampleCount: 5,
      engineThrottle: { 'eng-port': 1.0, 'eng-stbd': 0.0 },
    });
    // Wet liftoff is controllable (~12.2° < 15°), while dry burnout shifts CoM aft and saturates 15° TVC
    expect(engineOut.samples[0]!.controllable).toBe(true);
    expect(Math.abs(engineOut.samples[0]!.requiredYawGimbalDeg)).toBeGreaterThan(8);
    expect(Math.abs(engineOut.samples[0]!.requiredYawGimbalDeg)).toBeLessThan(15);
    expect(engineOut.samples[0]!.yawTorqueMarginNm).toBeGreaterThan(0);
    expect(engineOut.controllableAcrossFullBurn).toBe(false);
    expect(engineOut.worstFillFraction).toBeCloseTo(0, 6);
    expect(engineOut.samples[4]!.yawTorqueMarginNm).toBeLessThan(0);

    // Zero-engine stage reports clean note without misleading TVC saturation message
    const unpoweredStage: VesselBlueprint = {
      ...SOUNDING_0,
      parts: SOUNDING_0.parts.filter((p) => p.kind !== 'engine'),
    };
    const noEngReport = sweepBurnEnvelope(unpoweredStage, { sampleCount: 4 });
    expect(noEngReport.controllableAcrossFullBurn).toBe(false);
    expect(noEngReport.dryStaticMarginNote).toBe('No active engine on this stage');
  });
});

describe('Karman Wave 10-2: Programmable Timeline Sequencer', () => {
  it('drives a cargo bay door joint cleanly from locked ascent to open orbit via SHUTTLE_MAX_Q_BUCKET_PROGRAM', () => {
    const portDoorSpec: MechanicalJointSpec = {
      id: 'cargo-bay-port',
      name: 'Port Payload Bay Door',
      kind: 'hinge',
      minValue: 0,
      maxValue: 175,
      maxRate: 5,
      maxAccel: 10,
      maxLoad: 400,
    };
    let door = createMechanicalJointState(portDoorSpec, 0, true);
    for (let t = 500; t <= 580; t += 2) {
      const seq = evaluateSequencerAtTime(SHUTTLE_MAX_Q_BUCKET_PROGRAM, t, t - 2);
      const shouldUnlock = seq.elapsedEvents.some((e) => e.kind === 'unlatch' && e.targetId === 'cargo-bay-latches');
      door = stepMechanicalJoint(
        portDoorSpec,
        door,
        {
          externalLoad: 30,
          availablePowerW: 500,
          locked: !shouldUnlock,
          targetValue: seq.jointTargets['cargo-bay-port'],
        },
        2,
      );
      if (t < 508) {
        expect(door.locked).toBe(true);
        expect(door.value).toBe(0);
      }
    }
    expect(door.locked).toBe(false);
    expect(door.value).toBeCloseTo(175, 1);
  });
  it('executes SHUTTLE_MAX_Q_BUCKET_PROGRAM through Max-Q throttle bucket, staging, and post-MECO payload bay doors', () => {
    const liftoff = evaluateSequencerAtTime(SHUTTLE_MAX_Q_BUCKET_PROGRAM, 0);
    expect(liftoff.throttle).toBeCloseTo(1.0, 6);
    expect(liftoff.jointTargets['cargo-bay-port']).toBeCloseTo(0, 6);
    expect(liftoff.jointTargets['cargo-bay-starboard']).toBeCloseTo(0, 6);

    // Inside Max-Q bucket (T+35..58s)
    const maxQMid = evaluateSequencerAtTime(SHUTTLE_MAX_Q_BUCKET_PROGRAM, 46);
    expect(maxQMid.throttle).toBeCloseTo(0.72, 6);

    // Smoothstep transition entering bucket at T+32.5s (midpoint between 1.0 and 0.72 = 0.86)
    const bucketRamp = evaluateSequencerAtTime(SHUTTLE_MAX_Q_BUCKET_PROGRAM, 32.5);
    expect(bucketRamp.throttle).toBeCloseTo(0.86, 4);

    // Ramp back up after Max-Q
    const postMaxQ = evaluateSequencerAtTime(SHUTTLE_MAX_Q_BUCKET_PROGRAM, 70);
    expect(postMaxQ.throttle).toBeCloseTo(1.0, 6);

    // Discrete staging trigger fired exactly once across (prevTimeSec, timeSec]
    const srbSep = evaluateSequencerAtTime(SHUTTLE_MAX_Q_BUCKET_PROGRAM, 127, 125);
    expect(srbSep.triggeredEvents.map((e) => e.kind)).toEqual(['stage']);
    const afterSrbSep = evaluateSequencerAtTime(SHUTTLE_MAX_Q_BUCKET_PROGRAM, 129, 127);
    expect(afterSrbSep.triggeredEvents).toEqual([]);

    // Post-MECO engine cutoff & payload bay doors fully open
    const orbit = evaluateSequencerAtTime(SHUTTLE_MAX_Q_BUCKET_PROGRAM, 580, 500);
    expect(orbit.throttle).toBeCloseTo(0, 6);
    expect(orbit.jointTargets['cargo-bay-port']).toBeCloseTo(175, 4);
    expect(orbit.jointTargets['cargo-bay-starboard']).toBeCloseTo(175, 4);
    expect(orbit.triggeredEvents.some((e) => e.kind === 'unlatch')).toBe(true);
    expect(orbit.completed).toBe(true);
  });

  it('supports linear, smoothstep, step curves, and abort-les event triggers', () => {
    const abortProgram: SequencerProgram = {
      id: 'max-q-les-abort',
      name: 'Max-Q Launch Escape Test',
      description: 'Verifies linear/smoothstep curves and discrete LES abort event.',
      durationSec: 20,
      tracks: [
        {
          channel: 'gimbal-trim-deg',
          defaultInterp: 'linear',
          keyframes: [
            { timeSec: 0, value: 0 },
            { timeSec: 10, value: 10 },
          ],
        },
        {
          channel: 'joint:canadarm-pitch',
          defaultInterp: 'smoothstep',
          keyframes: [
            { timeSec: 0, value: 0 },
            { timeSec: 10, value: 100 },
          ],
        },
      ],
      events: [{ timeSec: 4.5, kind: 'abort-les', targetId: 'les-tower', label: 'Fire LES' }],
    };

    // At t = 2.5s (u = 0.25): linear = 2.5, smoothstep = (0.25^2 * (3 - 0.5)) * 100 = 15.625
    const eval25 = evaluateSequencerAtTime(abortProgram, 2.5, 0);
    expect(eval25.gimbalTrimDeg).toBeCloseTo(2.5, 6);
    expect(eval25.jointTargets['canadarm-pitch']).toBeCloseTo(15.625, 6);
    expect(eval25.triggeredEvents).toEqual([]);

    const evalAbort = evaluateSequencerAtTime(abortProgram, 5.0, 2.5);
    expect(evalAbort.triggeredEvents).toHaveLength(1);
    expect(evalAbort.triggeredEvents[0]!.kind).toBe('abort-les');
  });
});
