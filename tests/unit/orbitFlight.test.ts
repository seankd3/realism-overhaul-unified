import { describe, expect, it } from 'vitest';
import {
  GUIDANCE_MIN_TIER,
  guidanceAvailable,
  type AvionicsTier,
  type GuidanceMode,
} from '../../src/contracts/sim.ts';
import { ORBITER_1, SOUNDING_0 } from '../../src/data/craft.ts';
import { EARTH_BODY } from '../../src/data/worlds.ts';
import {
  isOrbitalCapable,
  planStages,
  SimWorld,
  stageCount,
  totalDeltaVVac,
} from '../../src/sim/index.ts';

function computeDirectOsculating(
  posEciM: Float64Array,
  velEciMS: Float64Array,
  mu: number,
  radiusM: number,
) {
  const rx = posEciM[0]!, ry = posEciM[1]!, rz = posEciM[2]!;
  const vx = velEciMS[0]!, vy = velEciMS[1]!, vz = velEciMS[2]!;
  const r = Math.hypot(rx, ry, rz);
  const v2 = vx * vx + vy * vy + vz * vz;
  const rDotV = rx * vx + ry * vy + rz * vz;

  const hx = ry * vz - rz * vy;
  const hy = rz * vx - rx * vz;
  const hz = rx * vy - ry * vx;
  const h = Math.hypot(hx, hy, hz);

  const c = v2 - mu / r;
  const ex = (c * rx - rDotV * vx) / mu;
  const ey = (c * ry - rDotV * vy) / mu;
  const ez = (c * rz - rDotV * vz) / mu;
  const eccentricity = Math.hypot(ex, ey, ez);

  const energy = 0.5 * v2 - mu / r;
  const a = -mu / (2 * energy);
  const apoapsisM = a * (1 + eccentricity) - radiusM;
  const periapsisM = a * (1 - eccentricity) - radiusM;
  const inclinationDeg = Math.acos(Math.max(-1, Math.min(1, hz / h))) * (180 / Math.PI);
  return { apoapsisM, periapsisM, eccentricity, inclinationDeg };
}

describe('Multi-stage separation, flight computer guidance & orbital insertion', () => {
  it('launches ORBITER_1 from Cape Pad at 100 Hz under orbital-pvg into a ~220 km circular orbit', () => {
    const sim = new SimWorld({
      craftId: 'sounding-0',
      blueprint: ORBITER_1,
      siteId: 'cape',
      avionicsTier: 3,
    });

    const plans = planStages(ORBITER_1);
    const stage1DryMassKg = plans[0]!.dryMassKg;
    const stage2DryMassKg = plans[1]!.dryMassKg;

    const pad = sim.getSnapshot();
    expect(pad.clampsAttached).toBe(true);
    expect(pad.currentStage).toBe(1);
    expect(pad.totalStages).toBe(2);
    expect(pad.dryMassKg).toBeCloseTo(stage1DryMassKg + stage2DryMassKg, 6);

    sim.applyCommand({
      stage: true,
      guidanceMode: 'orbital-pvg',
      guidanceTarget: { orbitAltitudeM: 220_000, headingDeg: 90 },
    });

    const dt = 0.01;
    let prev = pad;
    let sepTimeSec = -1;
    let massBeforeSepKg = 0;
    let massAfterSepKg = 0;
    let dryBeforeSepKg = 0;
    let dryAfterSepKg = 0;
    let s2IgniteTimeSec = -1;
    let secoTimeSec = -1;
    let maxDynamicPressurePa = 0;

    for (let tick = 1; tick <= 60_000; tick++) {
      sim.step(dt);
      const snap = sim.getSnapshot();
      if (snap.dynamicPressurePa > maxDynamicPressurePa) {
        maxDynamicPressurePa = snap.dynamicPressurePa;
      }

      if (sepTimeSec < 0 && prev.currentStage === 1 && snap.currentStage === 2) {
        sepTimeSec = snap.simTimeSec;
        massBeforeSepKg = prev.massKg;
        massAfterSepKg = snap.massKg;
        dryBeforeSepKg = prev.dryMassKg;
        dryAfterSepKg = snap.dryMassKg;
      }

      if (sepTimeSec > 0 && s2IgniteTimeSec < 0 && snap.currentStage === 2 && snap.thrustN > 0) {
        s2IgniteTimeSec = snap.simTimeSec;
      }

      if (s2IgniteTimeSec > 0 && secoTimeSec < 0 && snap.thrustN === 0) {
        secoTimeSec = snap.simTimeSec;
        break;
      }

      prev = snap;
    }

    const insertion = sim.getSnapshot();
    expect(insertion.clampsAttached).toBe(false);
    expect(insertion.guidanceMode).toBe('orbital-pvg');
    expect(sepTimeSec).toBeGreaterThan(100);
    expect(sepTimeSec).toBeLessThan(200);
    expect(dryBeforeSepKg - dryAfterSepKg).toBeCloseTo(stage1DryMassKg, 6);
    expect(massBeforeSepKg - massAfterSepKg).toBeCloseTo(stage1DryMassKg, 1);

    expect(s2IgniteTimeSec).toBeGreaterThanOrEqual(sepTimeSec + 1.95);
    expect(s2IgniteTimeSec).toBeLessThanOrEqual(sepTimeSec + 2.1);

    expect(secoTimeSec).toBeGreaterThan(s2IgniteTimeSec + 100);
    expect(insertion.thrustN).toBe(0);
    expect(insertion.throttle).toBe(0);
    expect(insertion.phase).toBe('orbit');

    expect(insertion.orbitalElements.periapsisAltM).toBeGreaterThan(180_000);
    expect(insertion.orbitalElements.apoapsisAltM).toBeGreaterThan(180_000);
    expect(insertion.orbitalElements.eccentricity).toBeLessThan(0.05);
    const insertionIncDeg = insertion.orbitalElements.inclinationRad * (180 / Math.PI);
    expect(insertionIncDeg).toBeGreaterThan(25);
    expect(insertionIncDeg).toBeLessThan(35);

    // Verify 64-bit osculating orbital elements match ECI r, v and mu exactly.
    const direct = computeDirectOsculating(
      insertion.posEciM,
      insertion.velEciMS,
      EARTH_BODY.muM3S2,
      EARTH_BODY.radiusM,
    );
    expect(insertion.apogeeAltM).toBeCloseTo(direct.apoapsisM, 4);
    expect(insertion.perigeeAltM).toBeCloseTo(direct.periapsisM, 4);
    expect(insertion.orbitalElements.eccentricity).toBeCloseTo(direct.eccentricity, 10);
    expect(insertionIncDeg).toBeCloseTo(direct.inclinationDeg, 8);

    // Coast 30 s in orbit: engine stays off and orbit remains intact.
    for (let i = 0; i < 3000; i++) sim.step(dt);
    const coasted = sim.getSnapshot();
    expect(coasted.thrustN).toBe(0);
    expect(coasted.phase).toBe('orbit');
    expect(coasted.perigeeAltM).toBeGreaterThan(180_000);
    expect(coasted.orbitalElements.eccentricity).toBeLessThan(0.05);
  });

  it('enforces avionics tier gating across flight computer modes', () => {
    const allModes: readonly GuidanceMode[] = [
      'manual', 'attitude-hold', 'prograde', 'pitch-program', 'orbital-pvg',
    ];
    expect(GUIDANCE_MIN_TIER['orbital-pvg']).toBe(3);
    expect(GUIDANCE_MIN_TIER['pitch-program']).toBe(2);

    const expectTier = (tier: AvionicsTier, allowed: readonly GuidanceMode[]) => {
      const sim = new SimWorld({ craftId: 'sounding-0', blueprint: ORBITER_1, avionicsTier: tier });
      for (const mode of allModes) {
        const shouldAllow = allowed.includes(mode);
        expect(guidanceAvailable(mode, tier)).toBe(shouldAllow);
        sim.applyCommand({ guidanceMode: 'manual' });
        sim.applyCommand({ guidanceMode: mode });
        expect(sim.getSnapshot().guidanceMode).toBe(shouldAllow ? mode : 'manual');
      }
    };

    expectTier(1, ['manual', 'attitude-hold']);
    expectTier(2, ['manual', 'attitude-hold', 'prograde', 'pitch-program']);
    expectTier(3, allModes);
    expectTier(4, allModes);
    expectTier(5, allModes);
  });

  it('computes multi-stage delta-V and supports manual staging + clean reset', () => {
    expect(stageCount(SOUNDING_0)).toBe(1);
    expect(stageCount(ORBITER_1)).toBe(2);
    expect(isOrbitalCapable(SOUNDING_0)).toBe(false);
    expect(isOrbitalCapable(ORBITER_1)).toBe(true);
    expect(totalDeltaVVac(ORBITER_1)).toBeGreaterThan(9_500);

    const sim = new SimWorld({ craftId: 'sounding-0', blueprint: ORBITER_1, siteId: 'cape' });
    const initial = sim.getSnapshot();
    const s1Dry = planStages(ORBITER_1)[0]!.dryMassKg;

    // Staging on pad ignites Stage 1 and releases clamps without jettisoning Stage 1.
    sim.applyCommand({ stage: true });
    sim.step(1);
    const rising = sim.getSnapshot();
    expect(rising.clampsAttached).toBe(false);
    expect(rising.currentStage).toBe(1);

    // Staging again in flight separates Stage 1 immediately.
    sim.applyCommand({ stage: true });
    const separated = sim.getSnapshot();
    expect(separated.currentStage).toBe(2);
    expect(rising.dryMassKg - separated.dryMassKg).toBeCloseTo(s1Dry, 6);

    sim.applyCommand({ reset: true });
    expect(sim.getSnapshot()).toEqual(initial);
  });

  it('separates Stage 1 on the first Space tap after an X engine cutoff (B2)', () => {
    const sim = new SimWorld({ craftId: 'orbiter-1', blueprint: ORBITER_1, siteId: 'cape' });
    sim.applyCommand({ stage: true });
    sim.step(1.5);
    expect(sim.getSnapshot().clampsAttached).toBe(false);
    expect(sim.getSnapshot().currentStage).toBe(1);

    // Engine cutoff (X key): throttle 0, ignite false
    sim.applyCommand({ throttle: 0, ignite: false, releaseClamps: false });
    sim.step(0.2);
    expect(sim.getSnapshot().thrustN).toBe(0);
    expect(sim.getSnapshot().currentStage).toBe(1);

    // Single Space tap separates Stage 1 cleanly without needing a double-tap
    sim.applyCommand({ stage: true });
    expect(sim.getSnapshot().currentStage).toBe(2);
  });

  it('executes pitch-program gravity turn under Tier 2 avionics and builds downrange speed', () => {
    const sim = new SimWorld({
      craftId: 'sounding-0',
      blueprint: ORBITER_1,
      siteId: 'cape',
      avionicsTier: 2,
    });
    sim.applyCommand({
      stage: true,
      guidanceMode: 'pitch-program',
      guidanceTarget: { orbitAltitudeM: 220_000, headingDeg: 90 },
    });
    expect(sim.getSnapshot().guidanceMode).toBe('pitch-program');

    for (let i = 0; i < 6000; i++) sim.step(0.01);
    const snap = sim.getSnapshot();
    expect(snap.altitudeM).toBeGreaterThan(8_000);
    // Heading 90 deg (due east) builds strong eastward surface velocity.
    expect(snap.velocityLocalEnuMS[0]!).toBeGreaterThan(150);
  });
});
