import type { AeroForcesResult, AeroStateInput, IAeroSolver } from '../contracts/sim.ts';
import type { Vec3Tuple } from '../contracts/world.ts';
import { cross3, dot3 } from './coords.ts';
import type { CompiledAeroModel } from './geometry.ts';

function smoothstep(lo: number, hi: number, x: number) {
  const t = Math.max(0, Math.min(1, (x - lo) / (hi - lo)));
  return t * t * (3 - 2 * t);
}

/** Signed angles and orthonormal wind triad, including pure sideslip and tail-first flow. */
export function windFrame(v: Vec3Tuple) {
  const [x, y, z] = v;
  const yz = Math.hypot(y, z);
  const airspeedMS = Math.hypot(x, yz);
  const alphaRad = yz ? Math.atan2(-y, z) : 0;
  const betaRad = Math.atan2(x, yz);
  const forward: Vec3Tuple = airspeedMS ? [x / airspeedMS, y / airspeedMS, z / airspeedMS] : [0, 0, 1];
  const lift: Vec3Tuple = yz ? [0, z / yz, -y / yz] : [0, 1, 0];
  return { airspeedMS, alphaRad, betaRad, forward, lift, side: cross3(lift, forward) };
}

export function aeroForcesToBodyVector(
  aero: Pick<AeroForcesResult, 'liftN' | 'dragN' | 'sideForceN'>, velBody: Vec3Tuple,
): [number, number, number] {
  const { lift, side, forward } = windFrame(velBody);
  const component = (i: 0 | 1 | 2) =>
    lift[i] * aero.liftN + side[i] * aero.sideForceN - forward[i] * aero.dragN;
  return [component(0), component(1), component(2)];
}

/** Compressible strip theory. Incidence includes the local rotational velocity
 * at each pressure center, so damping comes from the same forces as lift. */
export class FarAeroSolver implements IAeroSolver {
  readonly model: CompiledAeroModel;
  constructor(model: CompiledAeroModel) { this.model = model; }

  computeAero(input: AeroStateInput): AeroForcesResult {
    const { airspeedMS: speed, densityKgM3: rho, mach, alphaRad, betaRad,
      centerOfMassBodyM: com, omegaBodyRadS: omega } = input;
    const { referenceAreaM2: area, criticalAlphaRad: crit, panels, noseRadiusM } = this.model;
    const q = 0.5 * rho * speed ** 2;
    const qS = q * area;
    const yz = speed * Math.cos(betaRad);
    const velocity: Vec3Tuple = [speed * Math.sin(betaRad), -yz * Math.sin(alphaRad), yz * Math.cos(alphaRad)];
    const wind = windFrame(velocity);
    const commands = { pitch: input.pitchCmd, yaw: input.yawCmd, roll: input.rollCmd, none: 0 };
    const sub = Math.max(0.16, 1 - mach * mach);
    const sup = Math.sqrt(Math.max(0.36, mach * mach - 1));
    const blend = smoothstep(0.92, 1.35, mach);
    const cop = 0.25 + 0.23 * smoothstep(0.85, 1.35, mach);
    const wave = 0.045 * Math.exp(-(((mach - 1.05) / (mach < 1.05 ? 0.13 : 0.24)) ** 2))
      + 0.014 * smoothstep(1.05, 1.3, mach) / sup;
    const axialQ = 0.5 * rho * velocity[2] ** 2;
    let parasitic = axialQ * this.model.frictionAreaM2;
    let waveDrag = axialQ * this.model.waveAreaM2 * wave / 0.045;
    let liftN = 0, sideForceN = 0, induced = 0;
    let pitchMomentNm = 0, yawMomentNm = 0, rollMomentNm = 0;
    let stalled = false;
    if (qS > 1e-12) for (const p of panels) {
      const [x, y, z] = p.center;
      const shift = p.body ? 0 : (0.5 - cop) * p.chordM * Math.sign(velocity[2]);
      const r: Vec3Tuple = [x - com[0], y - com[1], z + shift - com[2]];
      const dv = cross3(omega, r);
      const lateral = dot3(velocity, p.normal) + dot3(dv, p.normal);
      const axial = velocity[2] + dv[2];
      const deflection = Math.max(-1, Math.min(1, commands[p.axis])) * p.deflectionRad;
      const incidence = Math.atan2(-lateral, Math.abs(axial)) - deflection * Math.sign(axial);
      const projectedQ = 0.5 * rho * (axial * axial + lateral * lateral);
      const ar = p.aspect;
      const subSlope = 2 * Math.PI * ar / (2 + Math.sqrt(4 + ar * ar * (sub + Math.tan(p.sweep) ** 2)));
      const slope = subSlope + blend * (Math.min(subSlope, 4 / sup) - subSlope);
      const separation = smoothstep(crit, crit + 0.14, Math.abs(incidence));
      const sin = Math.sin(incidence);
      const cl = p.body ? 0.18 * sin * Math.cos(incidence)
        : slope * incidence * (1 - separation)
          + Math.min(0.58 * slope * crit, 0.85) * Math.sin(2 * incidence) * separation;
      if (!p.body && Math.abs(incidence) > crit) stalled = true;
      const lift = projectedQ * p.areaM2 * cl;
      const di = projectedQ * p.areaM2 * (p.body ? 0.85 * sin * sin * Math.abs(sin)
        : cl * cl / (Math.PI * 0.82 * ar) * (1 - separation) + 1.45 * sin * sin * separation);
      const dp = q * p.dragAreaM2;
      const dw = q * wave * (p.body ? 0 : p.areaM2 * Math.cos(p.sweep));
      induced += di;
      parasitic += dp;
      waveDrag += dw;
      // Resolve the panel normal into the wind plane before computing r × F.
      const l = dot3(p.normal, wind.lift), s = dot3(p.normal, wind.side);
      const length = Math.hypot(l, s);
      const panelLift = length > 1e-10 ? lift * l / length : 0;
      const panelSide = length > 1e-10 ? lift * s / length : 0;
      liftN += panelLift;
      sideForceN += panelSide;
      const component = (i: 0 | 1 | 2) => panelLift * wind.lift[i] + panelSide * wind.side[i]
        - (dp + di + dw) * wind.forward[i];
      const moment = cross3(r, [component(0), component(1), component(2)]);
      // Positive pilot pitch and yaw are negative body X and Y rotations.
      pitchMomentNm -= moment[0];
      yawMomentNm -= moment[1];
      rollMomentNm += moment[2];
    }
    const dragN = parasitic + induced + waveDrag;
    const scale = qS > 1e-12 ? 1 / qS : 0;
    return {
      liftN, sideForceN, dragN, pitchMomentNm, yawMomentNm, rollMomentNm,
      cl: liftN * scale, cd: dragN * scale, cdInduced: induced * scale,
      cdParasitic: parasitic * scale, cdWave: waveDrag * scale, dynamicPressurePa: q,
      copShiftChordFraction: cop, stalled,
      stagnationHeatFluxWM2: 1.7415e-4 * Math.sqrt(rho / Math.max(0.05, noseRadiusM)) * speed ** 3,
    };
  }
}
