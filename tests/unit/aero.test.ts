import { describe, expect, it } from 'vitest';
import type { AeroStateInput } from '../../src/contracts/sim.ts';
import { XPLANE_0 } from '../../src/data/craft.ts';
import type { VesselBlueprint } from '../../src/contracts/hardware.ts';
import { aeroForcesToBodyVector, compileAeroModel, dot3, FarAeroSolver, massProperties,
  stepAttitude, windFrame, type Quat } from '../../src/sim/index.ts';

const DEG = Math.PI / 180;

function makeBaseInput(overrides: Partial<AeroStateInput> = {}): AeroStateInput {
  const speedOfSoundMS = 340.3;
  const mach = overrides.mach ?? 0.3;
  return {
    airspeedMS: overrides.airspeedMS ?? mach * speedOfSoundMS,
    alphaRad: 4 * DEG,
    betaRad: 0,
    mach,
    densityKgM3: 1.225,
    speedOfSoundMS,
    pitchCmd: 0,
    rollCmd: 0,
    yawCmd: 0,
    centerOfMassBodyM: massProperties(XPLANE_0, 1).center,
    omegaBodyRadS: [0, 0, 0],
    ...overrides,
  };
}

describe('FAR-grade Aero Solver', () => {
  const solver = new FarAeroSolver(compileAeroModel(XPLANE_0));

  it('exhibits linear subsonic lift slope at small AoA', () => {
    const a2 = solver.computeAero(makeBaseInput({ alphaRad: 2 * DEG, mach: 0.3 }));
    const a4 = solver.computeAero(makeBaseInput({ alphaRad: 4 * DEG, mach: 0.3 }));
    const a8 = solver.computeAero(makeBaseInput({ alphaRad: 8 * DEG, mach: 0.3 }));

    expect(a2.cl).toBeGreaterThan(0);
    expect(a4.cl / a2.cl).toBeCloseTo(2.0, 2);
    expect(a8.cl / a4.cl).toBeCloseTo(2.0, 2);
    expect(a8.stalled).toBe(false);
  });

  it('drops lift sharply past critical stall AoA', () => {
    const preStall = solver.computeAero(makeBaseInput({ alphaRad: 14 * DEG, mach: 0.3 }));
    const postStall = solver.computeAero(makeBaseInput({ alphaRad: 28 * DEG, mach: 0.3 }));

    expect(preStall.stalled).toBe(false);
    expect(postStall.stalled).toBe(true);
    expect(postStall.cl).toBeLessThan(preStall.cl);
    expect(postStall.cd).toBeGreaterThan(preStall.cd * 2);
  });

  it('produces a clear transonic wave-drag peak across Mach 0.9-1.2', () => {
    const subsonic = solver.computeAero(makeBaseInput({ alphaRad: 2 * DEG, mach: 0.6 }));
    const transonicLow = solver.computeAero(makeBaseInput({ alphaRad: 2 * DEG, mach: 0.95 }));
    const transonicPeak = solver.computeAero(makeBaseInput({ alphaRad: 2 * DEG, mach: 1.05 }));
    const supersonic = solver.computeAero(makeBaseInput({ alphaRad: 2 * DEG, mach: 1.8 }));

    expect(transonicPeak.cdWave).toBeGreaterThan(subsonic.cdWave * 5);
    expect(transonicPeak.cd).toBeGreaterThan(subsonic.cd * 2);
    expect(transonicLow.cdWave).toBeGreaterThan(subsonic.cdWave * 3);
    expect(transonicPeak.cdWave).toBeGreaterThan(supersonic.cdWave * 2);
  });

  it('shifts center of pressure aft in supersonic flight', () => {
    const subsonic = solver.computeAero(makeBaseInput({ alphaRad: 4 * DEG, mach: 0.4 }));
    const transonic = solver.computeAero(makeBaseInput({ alphaRad: 4 * DEG, mach: 1.05 }));
    const supersonic = solver.computeAero(makeBaseInput({ alphaRad: 4 * DEG, mach: 2.0 }));

    expect(subsonic.copShiftChordFraction).toBeCloseTo(0.25, 2);
    expect(transonic.copShiftChordFraction).toBeGreaterThan(subsonic.copShiftChordFraction);
    expect(supersonic.copShiftChordFraction).toBeGreaterThan(0.45);
  });

  it('computes exact dynamic pressure Q and cubic stagnation heat flux', () => {
    const lowV = solver.computeAero(
      makeBaseInput({ mach: 1.0, airspeedMS: 300, densityKgM3: 0.5 }),
    );
    const highV = solver.computeAero(
      makeBaseInput({ mach: 2.0, airspeedMS: 600, densityKgM3: 0.5 }),
    );

    expect(lowV.dynamicPressurePa).toBeCloseTo(0.5 * 0.5 * 300 * 300, 6);
    expect(highV.dynamicPressurePa).toBeCloseTo(0.5 * 0.5 * 600 * 600, 6);
    expect(highV.stagnationHeatFluxWM2 / lowV.stagnationHeatFluxWM2).toBeCloseTo(8.0, 4);
  });
});

describe('Compiled panel geometry and body rates', () => {
  function moments(craft: VesselBlueprint) {
    const solver = new FarAeroSolver(compileAeroModel(craft));
    const centerOfMassBodyM = massProperties(craft, 1).center;
    const pitch = (degrees: number, pitchCmd = 0) =>
      solver.computeAero(makeBaseInput({ centerOfMassBodyM, alphaRad: degrees * DEG, pitchCmd })).pitchMomentNm;
    return { restoring: pitch(5) - pitch(0), control: pitch(0, 0.4) - pitch(0) };
  }

  it('changes static stability and pitch authority when the stabilator moves or disappears', () => {
    const stock = moments(XPLANE_0);
    const moved = moments({ ...XPLANE_0, parts: XPLANE_0.parts.map(p =>
      p.id === 'xp-tail-h' ? { ...p, offsetBodyM: [0, 0, -3] } : p) });
    const removed = moments({ ...XPLANE_0, parts: XPLANE_0.parts.filter(p => p.id !== 'xp-tail-h') });
    expect(stock.restoring).toBeLessThan(-1000);
    expect(moved.restoring - stock.restoring).toBeGreaterThan(1000);
    expect(removed.restoring - stock.restoring).toBeGreaterThan(2000);
    expect(stock.control).toBeGreaterThan(moved.control * 1.5);
    expect(removed.control).toBeCloseTo(0);
  });

  it('damps a 0.1 rad/s roll at 160 kPa without sign reversals', () => {
    const solver = new FarAeroSolver(compileAeroModel(XPLANE_0));
    const { inertia } = massProperties(XPLANE_0, 1);
    const omega: [number, number, number] = [0, 0, 0.1];
    let quat: Quat = [0, 0, 0, 1];
    for (let i = 0; i < 50; i++) {
      const previous = omega[2];
      const aero = solver.computeAero(makeBaseInput({ alphaRad: 0, airspeedMS: 500,
        mach: 500 / 340.3, densityKgM3: 1.28, omegaBodyRadS: omega }));
      expect(aero.dynamicPressurePa).toBe(160000);
      quat = stepAttitude(quat, omega, inertia, [0, 0, aero.rollMomentNm], 0.02);
      expect(omega[2]).toBeGreaterThanOrEqual(0);
      expect(omega[2]).toBeLessThanOrEqual(previous);
    }
    expect(omega[2]).toBeLessThan(0.001);
  });

  it('preserves signed reverse flow and strictly orthogonal lift and side forces', () => {
    for (const v of [[0, 0, -300], [12, -0.01, -100], [0, 0.1, -0.1],
      [60, -27, 80], [50, 0, 0], [0, 50, 0]] as const) {
      const wind = windFrame(v);
      expect(dot3(wind.lift, wind.side)).toBeCloseTo(0, 12);
      for (const liftN of [0, 1234]) {
        const force = aeroForcesToBodyVector({ liftN, sideForceN: liftN ? 0 : 1234, dragN: 0 }, v);
        expect(Math.hypot(...force)).toBeCloseTo(1234, 9);
        expect(dot3(force, v)).toBeCloseTo(0, 8);
      }
    }
    expect(Math.abs(windFrame([0, 0, -300]).alphaRad)).toBeCloseTo(Math.PI, 12);
    expect(windFrame([1, -0.01, -100]).alphaRad / DEG).toBeGreaterThan(179);
    expect(windFrame([0, 0.1, -0.1]).alphaRad / DEG).toBeCloseTo(-135);
  });
});

describe('Exposed body geometry at zero incidence', () => {
  function drag(parts: VesselBlueprint['parts']) {
    const model = compileAeroModel({ ...XPLANE_0, parts });
    const solver = new FarAeroSolver(model);
    const axial = (mach: number) => solver.computeAero(makeBaseInput({ mach, alphaRad: 0 }));
    return { sub: axial(0.5).dragN, total: axial(1.05).dragN, wave: axial(1.05).cdWave };
  }
  function resize(radiusM: number, lengthM = 6.4) {
    return drag(XPLANE_0.parts.map(p => p.kind === 'fuselage' ? { ...p, radiusM, lengthM } : p));
  }
  it('increases friction, axial drag and wave Cd as radius doubles and triples', () => {
    const stock = resize(0.72), double = resize(1.44), triple = resize(2.16);
    for (const key of ['sub', 'total', 'wave'] as const) {
      expect(double[key]).toBeGreaterThan(stock[key] * 1.1);
      expect(triple[key]).toBeGreaterThan(double[key] * 1.1);
    }
  });
  it('responds to body length at constant diameter', () => {
    const longer = drag(XPLANE_0.parts.map(p => p.kind === 'fuselage' ? { ...p, lengthM: 10.4 }
      : p.aeroSurface || p.kind === 'gear' ? p
      : { ...p, offsetBodyM: [0, p.offsetBodyM[1], p.offsetBodyM[2] + (p.engine ? -2 : 2)] }));
    const stock = resize(0.72);
    expect(longer.sub).toBeGreaterThan(stock.sub);
    expect(longer.wave).toBeLessThan(stock.wave);
    expect(Math.abs(longer.total - stock.total)).toBeGreaterThan(100);
  });
  it('distinguishes a waist from a straight barrel at equal length and maximum area', () => {
    const straight = drag(XPLANE_0.parts.map(p => p.kind === 'fuselage' ? { ...p, kind: 'tank' } : p));
    const stock = resize(0.72);
    expect(Math.abs(straight.total - stock.total)).toBeGreaterThan(10);
    expect(Math.abs(straight.wave - stock.wave)).toBeGreaterThan(1e-5);
  });
});
