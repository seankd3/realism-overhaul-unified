import { describe, expect, it } from 'vitest';
import { EARTH_BODY } from '../../src/data/worlds.ts';
import {
  computeEarthJ2SpecificEnergy,
  OrbitalPropagator,
  WorldQuery,
} from '../../src/sim/index.ts';

const SECONDS_PER_DAY = 86_400;
const SOLAR_YEAR_DAYS = 365.24219;

describe('64-bit N-Body + J2 Orbital Propagator', () => {
  it('conserves LEO specific mechanical energy over 10 orbits', () => {
    const altM = 420_000;
    const r0 = EARTH_BODY.radiusM + altM;
    const vCirc = Math.sqrt(EARTH_BODY.muM3S2 / r0);
    const incRad = (51.6 * Math.PI) / 180;
    const periodSec = 2 * Math.PI * Math.sqrt((r0 * r0 * r0) / EARTH_BODY.muM3S2);

    // 1) Pure Earth + J2 conservative Hamiltonian check (exact energy conservation)
    const earthJ2World = new WorldQuery({ includeJ2: true, includeThirdBodies: false });
    const propJ2 = new OrbitalPropagator(earthJ2World);
    const stateJ2 = new Float64Array([
      r0,
      0,
      0,
      0,
      vCirc * Math.cos(incRad),
      vCirc * Math.sin(incRad),
    ]);

    const initialEnergy = computeEarthJ2SpecificEnergy(stateJ2, true);
    const dt = 5.0;
    const totalTime = 10 * periodSec;
    const steps = Math.ceil(totalTime / dt);
    const stepDt = totalTime / steps;

    let maxRelDriftJ2 = 0;
    for (let i = 0; i < steps; i++) {
      propJ2.step(stateJ2, i * stepDt, stepDt);
      if (i % 50 === 0 || i === steps - 1) {
        const energy = computeEarthJ2SpecificEnergy(stateJ2, true);
        const relDrift = Math.abs((energy - initialEnergy) / initialEnergy);
        if (relDrift > maxRelDriftJ2) {
          maxRelDriftJ2 = relDrift;
        }
      }
    }
    expect(maxRelDriftJ2).toBeLessThan(1e-8);

    // 2) Full Earth + J2 + Moon + Sun N-body propagation over 10 orbits
    const fullWorld = new WorldQuery({ includeJ2: true, includeThirdBodies: true });
    const propFull = new OrbitalPropagator(fullWorld);
    const stateFull = new Float64Array([
      r0,
      0,
      0,
      0,
      vCirc * Math.cos(incRad),
      vCirc * Math.sin(incRad),
    ]);

    const initialFullEnergy = computeEarthJ2SpecificEnergy(stateFull, true);
    for (let i = 0; i < steps; i++) {
      propFull.step(stateFull, i * stepDt, stepDt);
    }
    const finalFullEnergy = computeEarthJ2SpecificEnergy(stateFull, true);
    const relDriftFull = Math.abs((finalFullEnergy - initialFullEnergy) / initialFullEnergy);
    expect(relDriftFull).toBeLessThan(1e-4);
  });

  it('produces Earth J2 Sun-Synchronous nodal precession within 2% of analytical rate', () => {
    const altM = 500_000;
    const a = EARTH_BODY.radiusM + altM;
    const n = Math.sqrt(EARTH_BODY.muM3S2 / (a * a * a));
    const targetOmegaDotRadS = (2 * Math.PI) / (SOLAR_YEAR_DAYS * SECONDS_PER_DAY);

    // Analytical SSO inclination: cos(i) = -omegaDot / (1.5 * n * J2 * (Re / a)^2)
    const j2Coeff = 1.5 * n * EARTH_BODY.j2 * (EARTH_BODY.radiusM / a) ** 2;
    const cosInc = -targetOmegaDotRadS / j2Coeff;
    const incRad = Math.acos(cosInc);

    // Circular orbit at ascending node with J2-adjusted mean orbital speed
    const vCirc = Math.sqrt(EARTH_BODY.muM3S2 / a);
    const state = new Float64Array([
      a,
      0,
      0,
      0,
      vCirc * Math.cos(incRad),
      vCirc * Math.sin(incRad),
    ]);

    const world = new WorldQuery({ includeJ2: true, includeThirdBodies: true });
    const propagator = new OrbitalPropagator(world);

    const initialEls = propagator.computeOrbitalElements(state);
    const periodSec = 2 * Math.PI / n;
    const totalOrbits = 10;
    const totalTime = totalOrbits * periodSec;
    const dt = 5.0;
    const steps = Math.ceil(totalTime / dt);
    const stepDt = totalTime / steps;

    for (let i = 0; i < steps; i++) {
      propagator.step(state, i * stepDt, stepDt);
    }

    const finalEls = propagator.computeOrbitalElements(state);

    // Unwrap small positive RAAN shift across 0/2pi boundary
    let deltaRaan = finalEls.raanRad - initialEls.raanRad;
    if (deltaRaan < -Math.PI) {
      deltaRaan += 2 * Math.PI;
    } else if (deltaRaan > Math.PI) {
      deltaRaan -= 2 * Math.PI;
    }

    const measuredRateRadS = deltaRaan / totalTime;
    const relativeError = Math.abs(measuredRateRadS - targetOmegaDotRadS) / targetOmegaDotRadS;

    expect(measuredRateRadS).toBeGreaterThan(0);
    expect(relativeError).toBeLessThan(0.02);
  });

  it('computes finite Moon and Sun tidal accelerations and trajectory predictions', () => {
    const worldNo3B = new WorldQuery({ includeJ2: true, includeThirdBodies: false });
    const worldFull = new WorldQuery({ includeJ2: true, includeThirdBodies: true });
    const leoPos: [number, number, number] = [EARTH_BODY.radiusM + 400_000, 0, 0];

    const accNo3B = worldNo3B.computeGravityAccel(leoPos, 0);
    const accFull = worldFull.computeGravityAccel(leoPos, 0);
    const tidalDiff = Math.hypot(
      accFull[0] - accNo3B[0],
      accFull[1] - accNo3B[1],
      accFull[2] - accNo3B[2],
    );

    // Expected Moon+Sun tidal accel at LEO is O(1e-6 m/s^2)
    expect(tidalDiff).toBeGreaterThan(1e-7);
    expect(tidalDiff).toBeLessThan(1e-4);

    const propagator = new OrbitalPropagator(worldFull);
    const r0 = EARTH_BODY.radiusM + 400_000;
    const v0 = Math.sqrt(EARTH_BODY.muM3S2 / r0);
    const traj = propagator.predictTrajectory(new Float64Array([r0, 0, 0, 0, v0, 0]), 0, 600, 12);
    expect(traj.length).toBe(36);
    expect(Number.isFinite(traj[35])).toBe(true);
  });
});
