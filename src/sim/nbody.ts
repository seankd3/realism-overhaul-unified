import type { IOrbitalPropagator, OrbitalElements } from '../contracts/sim.ts';
import type { IWorldQuery } from '../contracts/world.ts';
import { EARTH_BODY } from '../data/worlds.ts';

// 4th-order Yoshida symplectic coefficients
const CBRT_2 = Math.cbrt(2);
const W1 = 1 / (2 - CBRT_2);
const W0 = -CBRT_2 / (2 - CBRT_2);
const YOSHIDA_C: readonly [number, number, number, number] = [
  0.5 * W1,
  0.5 * (W0 + W1),
  0.5 * (W0 + W1),
  0.5 * W1,
];
const YOSHIDA_D: readonly [number, number, number] = [W1, W0, W1];

export class OrbitalPropagator implements IOrbitalPropagator {
  private readonly worldQuery: IWorldQuery;
  private readonly scratchPos: [number, number, number] = [0, 0, 0];
  private readonly scratchAcc = new Float64Array(3);
  private readonly rkK1 = new Float64Array(6);
  private readonly rkK2 = new Float64Array(6);
  private readonly rkK3 = new Float64Array(6);
  private readonly rkK4 = new Float64Array(6);
  private readonly rkTmp = new Float64Array(6);

  constructor(worldQuery: IWorldQuery) {
    this.worldQuery = worldQuery;
  }

  /**
   * Advances state [rx, ry, rz, vx, vy, vz] in-place by dtSec.
   * Uses 4th-order Yoshida symplectic integration for conservative orbital flight,
   * and 4th-order Runge-Kutta when external non-conservative acceleration is supplied.
   */
  step(
    state: Float64Array,
    epochSec: number,
    dtSec: number,
    extraAccelEci?: readonly [number, number, number],
  ): void {
    if (dtSec === 0) {
      return;
    }
    if (!extraAccelEci || (extraAccelEci[0] === 0 && extraAccelEci[1] === 0 && extraAccelEci[2] === 0)) {
      this.stepYoshida4(state, epochSec, dtSec);
      return;
    }
    this.stepRk4(state, epochSec, dtSec, extraAccelEci);
  }

  private stepYoshida4(state: Float64Array, epochSec: number, dtSec: number): void {
    let rx = state[0]!;
    let ry = state[1]!;
    let rz = state[2]!;
    let vx = state[3]!;
    let vy = state[4]!;
    let vz = state[5]!;
    let t = epochSec;

    for (let i = 0; i < 3; i++) {
      const cDt = YOSHIDA_C[i]! * dtSec;
      rx += vx * cDt;
      ry += vy * cDt;
      rz += vz * cDt;
      t += cDt;

      this.scratchPos[0] = rx;
      this.scratchPos[1] = ry;
      this.scratchPos[2] = rz;
      this.worldQuery.computeGravityAccel(this.scratchPos, t, this.scratchAcc, 0);

      const dDt = YOSHIDA_D[i]! * dtSec;
      vx += this.scratchAcc[0]! * dDt;
      vy += this.scratchAcc[1]! * dDt;
      vz += this.scratchAcc[2]! * dDt;
    }

    const cLastDt = YOSHIDA_C[3] * dtSec;
    state[0] = rx + vx * cLastDt;
    state[1] = ry + vy * cLastDt;
    state[2] = rz + vz * cLastDt;
    state[3] = vx;
    state[4] = vy;
    state[5] = vz;
  }

  private evalDerivative(
    src: Float64Array,
    epochSec: number,
    extra: readonly [number, number, number],
    dst: Float64Array,
  ): void {
    this.scratchPos[0] = src[0]!;
    this.scratchPos[1] = src[1]!;
    this.scratchPos[2] = src[2]!;
    this.worldQuery.computeGravityAccel(this.scratchPos, epochSec, this.scratchAcc, 0);
    dst[0] = src[3]!;
    dst[1] = src[4]!;
    dst[2] = src[5]!;
    dst[3] = this.scratchAcc[0]! + extra[0];
    dst[4] = this.scratchAcc[1]! + extra[1];
    dst[5] = this.scratchAcc[2]! + extra[2];
  }

  private stepRk4(
    state: Float64Array,
    epochSec: number,
    dtSec: number,
    extra: readonly [number, number, number],
  ): void {
    const halfDt = 0.5 * dtSec;
    const sixthDt = dtSec / 6;

    this.evalDerivative(state, epochSec, extra, this.rkK1);

    for (let i = 0; i < 6; i++) {
      this.rkTmp[i] = state[i]! + halfDt * this.rkK1[i]!;
    }
    this.evalDerivative(this.rkTmp, epochSec + halfDt, extra, this.rkK2);

    for (let i = 0; i < 6; i++) {
      this.rkTmp[i] = state[i]! + halfDt * this.rkK2[i]!;
    }
    this.evalDerivative(this.rkTmp, epochSec + halfDt, extra, this.rkK3);

    for (let i = 0; i < 6; i++) {
      this.rkTmp[i] = state[i]! + dtSec * this.rkK3[i]!;
    }
    this.evalDerivative(this.rkTmp, epochSec + dtSec, extra, this.rkK4);

    for (let i = 0; i < 6; i++) {
      state[i] =
        state[i]! +
        sixthDt * (this.rkK1[i]! + 2 * this.rkK2[i]! + 2 * this.rkK3[i]! + this.rkK4[i]!);
    }
  }

  predictTrajectory(
    initialState: Float64Array,
    epochSec: number,
    durationSec: number,
    sampleCount: number,
  ): Float64Array {
    const clampedSamples = Math.max(2, Math.floor(sampleCount));
    const result = new Float64Array(clampedSamples * 3);
    const work = new Float64Array(initialState);
    const stepDuration = durationSec / (clampedSamples - 1);
    const maxSubStep = 10;

    result[0] = work[0]!;
    result[1] = work[1]!;
    result[2] = work[2]!;

    let t = epochSec;
    for (let s = 1; s < clampedSamples; s++) {
      const subSteps = Math.max(1, Math.ceil(Math.abs(stepDuration) / maxSubStep));
      const dt = stepDuration / subSteps;
      for (let k = 0; k < subSteps; k++) {
        this.stepYoshida4(work, t, dt);
        t += dt;
      }
      const offset = s * 3;
      result[offset] = work[0]!;
      result[offset + 1] = work[1]!;
      result[offset + 2] = work[2]!;
    }
    return result;
  }

  computeOrbitalElements(state: Float64Array): OrbitalElements {
    const mu = EARTH_BODY.muM3S2;
    const re = EARTH_BODY.radiusM;

    const rx = state[0]!;
    const ry = state[1]!;
    const rz = state[2]!;
    const vx = state[3]!;
    const vy = state[4]!;
    const vz = state[5]!;

    const r = Math.hypot(rx, ry, rz);
    const v2 = vx * vx + vy * vy + vz * vz;

    // Specific angular momentum h = r x v
    const hx = ry * vz - rz * vy;
    const hy = rz * vx - rx * vz;
    const hz = rx * vy - ry * vx;
    const h = Math.hypot(hx, hy, hz);

    // Node vector n = k x h = (-hy, hx, 0)
    const nx = -hy;
    const ny = hx;
    const n = Math.hypot(nx, ny);

    // Eccentricity vector e = ((v^2 - mu/r)*r - (r.v)*v) / mu
    const rDotV = rx * vx + ry * vy + rz * vz;
    const coeffR = v2 - mu / r;
    const ex = (coeffR * rx - rDotV * vx) / mu;
    const ey = (coeffR * ry - rDotV * vy) / mu;
    const ez = (coeffR * rz - rDotV * vz) / mu;
    const eccentricity = Math.hypot(ex, ey, ez);

    const specificEnergyJPerKg = 0.5 * v2 - mu / r;
    const semiMajorAxisM =
      Math.abs(specificEnergyJPerKg) > 1e-12 ? -mu / (2 * specificEnergyJPerKg) : Number.POSITIVE_INFINITY;

    const inclinationRad = h > 1e-12 ? Math.acos(Math.max(-1, Math.min(1, hz / h))) : 0;

    let raanRad = 0;
    if (n > 1e-12) {
      raanRad = Math.atan2(ny, nx);
      if (raanRad < 0) {
        raanRad += 2 * Math.PI;
      }
    }

    let argPeriapsisRad = 0;
    if (n > 1e-12 && eccentricity > 1e-10) {
      const cosW = Math.max(-1, Math.min(1, (nx * ex + ny * ey) / (n * eccentricity)));
      argPeriapsisRad = ez >= 0 ? Math.acos(cosW) : 2 * Math.PI - Math.acos(cosW);
    }

    let trueAnomalyRad = 0;
    if (eccentricity > 1e-10 && r > 1e-12) {
      const cosNu = Math.max(-1, Math.min(1, (ex * rx + ey * ry + ez * rz) / (eccentricity * r)));
      trueAnomalyRad = rDotV >= 0 ? Math.acos(cosNu) : 2 * Math.PI - Math.acos(cosNu);
    } else if (n > 1e-12 && r > 1e-12) {
      const cosU = Math.max(-1, Math.min(1, (nx * rx + ny * ry) / (n * r)));
      trueAnomalyRad = rz >= 0 ? Math.acos(cosU) : 2 * Math.PI - Math.acos(cosU);
    }

    let apoapsisAltM: number;
    let periapsisAltM: number;
    let periodSec: number;

    if (semiMajorAxisM > 0 && Number.isFinite(semiMajorAxisM)) {
      apoapsisAltM = semiMajorAxisM * (1 + eccentricity) - re;
      periapsisAltM = semiMajorAxisM * (1 - eccentricity) - re;
      periodSec = 2 * Math.PI * Math.sqrt((semiMajorAxisM * semiMajorAxisM * semiMajorAxisM) / mu);
    } else {
      const rp = (h * h) / (mu * (1 + eccentricity));
      periapsisAltM = rp - re;
      apoapsisAltM = Number.POSITIVE_INFINITY;
      periodSec = Number.POSITIVE_INFINITY;
    }

    return {
      semiMajorAxisM,
      eccentricity,
      inclinationRad,
      raanRad,
      argPeriapsisRad,
      trueAnomalyRad,
      apoapsisAltM,
      periapsisAltM,
      specificEnergyJPerKg,
      periodSec,
    };
  }
}

/**
 * Computes exact total specific mechanical energy (kinetic + central + J2 potential)
 * for an Earth-orbiting body in ECI coordinates.
 */
export function computeEarthJ2SpecificEnergy(state: Float64Array, includeJ2 = true): number {
  const rx = state[0]!;
  const ry = state[1]!;
  const rz = state[2]!;
  const vx = state[3]!;
  const vy = state[4]!;
  const vz = state[5]!;

  const r2 = rx * rx + ry * ry + rz * rz;
  const r = Math.sqrt(r2);
  const v2 = vx * vx + vy * vy + vz * vz;

  let energy = 0.5 * v2 - EARTH_BODY.muM3S2 / r;
  if (includeJ2) {
    const re2 = EARTH_BODY.radiusM * EARTH_BODY.radiusM;
    const z2OverR2 = (rz * rz) / r2;
    // Potential U_J2 = +0.5 * J2 * mu * Re^2 / r^3 * (3*(z/r)^2 - 1), since a = -grad(U)
    energy += (0.5 * EARTH_BODY.j2 * EARTH_BODY.muM3S2 * re2 * (3 * z2OverR2 - 1)) / (r2 * r);
  }
  return energy;
}
