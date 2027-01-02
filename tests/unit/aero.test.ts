import { describe, expect, it } from 'vitest';
import type { AeroStateInput } from '../../src/contracts/sim.ts';
import { FarAeroSolver } from '../../src/sim/index.ts';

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
    referenceAreaM2: 22.0,
    referenceChordM: 2.75,
    wingAspectRatio: 3.2,
    wingSweepRad: 38 * DEG,
    zeroLiftDragCoeff: 0.022,
    criticalAlphaRad: 16 * DEG,
    noseRadiusM: 0.14,
    ...overrides,
  };
}

describe('FAR-grade Aero Solver', () => {
  const solver = new FarAeroSolver();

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
