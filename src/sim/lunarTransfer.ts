import { partStage, stageCount, type EngineSpec, type VesselBlueprint } from '../contracts/hardware.ts';
import type { FlightPhase, OrbitalElements, SimSnapshot } from '../contracts/sim.ts';
import {
  CINDER_BODY, CINDER_DESCENT_ENGINE, CINDER_LANDER_1, cinderElevationM, type CinderBodyProfile,
} from '../data/lunarCraft.ts';
import { computeOrbitalElements } from '../data/orbital.ts';
import { STANDARD_GRAVITY_MS2 } from '../data/worlds.ts';
import {
  computeEnuBasisInEci, cross3, dot3, localAttitude, normalize3, quatFromBasis,
} from './coords.ts';
import { integrateBurn } from './propulsion.ts';

const TAU = Math.PI * 2;
const FIXED_DT_SEC = 0.01;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const wrapPi = (rad: number) => {
  const a = (rad + Math.PI) % TAU;
  return (a < 0 ? a + TAU : a) - Math.PI;
};

export interface LunarTransferPlan {
  readonly parkingAltM: number; readonly targetLunarOrbitAltM: number;
  readonly tliDeltaVMS: number; readonly loiDeltaVMS: number; readonly totalDeltaVMS: number;
  readonly transferTimeSec: number; readonly transferTimeDays: number;
  readonly phaseAngleRad: number; readonly phaseAngleDeg: number;
  readonly parkingSpeedMS: number; readonly transferPeriapsisSpeedMS: number;
  readonly transferApoapsisSpeedMS: number; readonly moonOrbitalSpeedMS: number;
  readonly vInfinityMS: number; readonly lunarCircularSpeedMS: number;
  readonly hyperbolicPeriapsisSpeedMS: number; readonly soiRadiusM: number;
  readonly transferOrbit: OrbitalElements; readonly arrivalOrbit: OrbitalElements;
}

/** Patched-conic Hohmann Trans-Lunar Transfer planner reusing computeOrbitalElements. */
export function planLunarTransfer(
  parkingAltM: number,
  targetLunarOrbitAltM: number,
  bodyMu = CINDER_BODY.homeworldMuM3S2,
  moonDistanceM = CINDER_BODY.orbitDistanceM,
  moonMu = CINDER_BODY.muM3S2,
  moonRadiusM = CINDER_BODY.radiusM,
  bodyRadiusM = CINDER_BODY.homeworldRadiusM,
): LunarTransferPlan {
  const safeBodyMu = Math.max(1, bodyMu), safeMoonMu = Math.max(1, moonMu);
  const safeBodyR = Math.max(1, bodyRadiusM), safeMoonR = Math.max(1, moonRadiusM);
  const r1 = safeBodyR + Math.max(0, parkingAltM);
  const r2 = Math.max(r1 + 1_000, moonDistanceM);
  const rLo = safeMoonR + Math.max(0, targetLunarOrbitAltM);

  const parkingSpeedMS = Math.sqrt(safeBodyMu / r1);
  const aTransfer = 0.5 * (r1 + r2);
  const transferPeriapsisSpeedMS = Math.sqrt(safeBodyMu * (2 / r1 - 1 / aTransfer));
  const transferApoapsisSpeedMS = Math.sqrt(safeBodyMu * (2 / r2 - 1 / aTransfer));
  const tliDeltaVMS = transferPeriapsisSpeedMS - parkingSpeedMS;

  const transferOrbit = computeOrbitalElements([r1, 0, 0], [0, transferPeriapsisSpeedMS, 0], safeBodyMu, safeBodyR);
  const transferTimeSec = transferOrbit.periodSec * 0.5;
  const moonOrbitalSpeedMS = Math.sqrt(safeBodyMu / r2);
  const moonOrbit = computeOrbitalElements([r2, 0, 0], [0, moonOrbitalSpeedMS, 0], safeBodyMu, safeBodyR);
  const phaseAngleRad = wrapPi(Math.PI - (TAU / moonOrbit.periodSec) * transferTimeSec);

  const vInfinityMS = Math.abs(moonOrbitalSpeedMS - transferApoapsisSpeedMS);
  const lunarCircularSpeedMS = Math.sqrt(safeMoonMu / rLo);
  const hyperbolicPeriapsisSpeedMS = Math.sqrt(vInfinityMS * vInfinityMS + (2 * safeMoonMu) / rLo);
  const loiDeltaVMS = hyperbolicPeriapsisSpeedMS - lunarCircularSpeedMS;
  const arrivalOrbit = computeOrbitalElements([rLo, 0, 0], [0, hyperbolicPeriapsisSpeedMS, 0], safeMoonMu, safeMoonR);

  return {
    parkingAltM, targetLunarOrbitAltM, tliDeltaVMS, loiDeltaVMS, totalDeltaVMS: tliDeltaVMS + loiDeltaVMS,
    transferTimeSec, transferTimeDays: transferTimeSec / 86_400,
    phaseAngleRad, phaseAngleDeg: (phaseAngleRad * 180) / Math.PI,
    parkingSpeedMS, transferPeriapsisSpeedMS, transferApoapsisSpeedMS, moonOrbitalSpeedMS,
    vInfinityMS, lunarCircularSpeedMS, hyperbolicPeriapsisSpeedMS,
    soiRadiusM: r2 * Math.pow(safeMoonMu / safeBodyMu, 0.4), transferOrbit, arrivalOrbit,
  };
}

export type LunarDescentPhase = 'orbit' | 'deorbit' | 'coast' | 'braking' | 'approach' | 'terminal' | 'landed';

export interface LunarBodyParams {
  readonly radiusM: number; readonly muM3S2: number; readonly rotationRateRadS: number;
}

export interface LunarDescentConfig {
  readonly initialOrbitAltM?: number; readonly deorbitPeriapsisAltM?: number;
  readonly initialLonRad?: number; readonly blueprint?: VesselBlueprint;
  readonly body?: LunarBodyParams | CinderBodyProfile;
}

export interface LunarDescentSnapshot extends SimSnapshot {
  readonly bodyId: 'cinder'; readonly descentPhase: LunarDescentPhase;
  readonly horizontalSpeedMS: number; readonly groundElevationM: number;
  readonly eastM: number; readonly northM: number;
  readonly deltaVUsedMS: number; readonly deltaVRemainingMS: number;
  readonly touchdownVerticalSpeedMS: number | null; readonly touchdownHorizontalSpeedMS: number | null;
}

function extractDescentStage(blueprint: VesselBlueprint) {
  let dryTotal = 0, upperProp = 0, descentProp = 0;
  let engine: EngineSpec | undefined;
  const totalStages = stageCount(blueprint);
  for (const p of blueprint.parts) {
    dryTotal += p.dryMassKg;
    if (partStage(p, totalStages) === 1) {
      descentProp += p.propellantCapacityKg;
      if (p.engine) engine = p.engine;
    } else upperProp += p.propellantCapacityKg;
  }
  return { engine: engine ?? CINDER_DESCENT_ENGINE, burnoutMassKg: dryTotal + upperProp, propellantCapacityKg: descentProp };
}

/** 64-bit 100 Hz headless powered lunar descent & touchdown simulation in vacuum Cinder gravity. */
export class LunarDescentSim {
  private readonly body: LunarBodyParams;
  private readonly blueprint: VesselBlueprint;
  private readonly engine: EngineSpec;
  private readonly burnoutMassKg: number;
  private readonly propellantCapacityKg: number;
  private readonly initialOrbitAltM: number;
  private readonly deorbitPeriapsisAltM: number;
  private readonly initialLonRad: number;
  private simTimeSec = 0;
  private descentPhase: LunarDescentPhase = 'orbit';
  private readonly phaseHistory: LunarDescentPhase[] = ['orbit'];
  private readonly pos = new Float64Array(3);
  private readonly vel = new Float64Array(3);
  private readonly thrustDir: [number, number, number] = [1, 0, 0];
  private propellantKg = 0;
  private throttle = 0;
  private thrustN = 0;
  private ispS = 0;
  private gLoad = 0;
  private maxAltitudeM = 0;
  private deltaVUsedMS = 0;
  private touchdownVerticalSpeedMS: number | null = null;
  private touchdownHorizontalSpeedMS: number | null = null;
  private deorbitTargetSpeedMS = 0;

  constructor(config: LunarDescentConfig = {}) {
    this.body = config.body ?? CINDER_BODY;
    this.blueprint = config.blueprint ?? CINDER_LANDER_1;
    const stage = extractDescentStage(this.blueprint);
    this.engine = stage.engine;
    this.burnoutMassKg = stage.burnoutMassKg;
    this.propellantCapacityKg = stage.propellantCapacityKg;
    this.initialOrbitAltM = config.initialOrbitAltM ?? 50_000;
    this.deorbitPeriapsisAltM = config.deorbitPeriapsisAltM ?? 12_000;
    this.initialLonRad = config.initialLonRad ?? -2.86503;
    this.reset();
  }

  reset(): void {
    const r0 = this.body.radiusM + this.initialOrbitAltM;
    const v0 = Math.sqrt(this.body.muM3S2 / r0);
    const c = Math.cos(this.initialLonRad), s = Math.sin(this.initialLonRad);
    this.pos.set([r0 * c, r0 * s, 0]);
    this.vel.set([-v0 * s, v0 * c, 0]);
    this.thrustDir[0] = s; this.thrustDir[1] = -c; this.thrustDir[2] = 0;
    const aDeorbit = 0.5 * (r0 + this.body.radiusM + this.deorbitPeriapsisAltM);
    this.deorbitTargetSpeedMS = Math.sqrt(this.body.muM3S2 * (2 / r0 - 1 / aDeorbit));
    this.simTimeSec = 0;
    this.propellantKg = this.propellantCapacityKg;
    this.throttle = this.thrustN = this.ispS = this.gLoad = this.deltaVUsedMS = 0;
    this.maxAltitudeM = this.initialOrbitAltM;
    this.touchdownVerticalSpeedMS = this.touchdownHorizontalSpeedMS = null;
    this.descentPhase = 'orbit';
    this.phaseHistory.length = 0;
    this.phaseHistory.push('orbit');
  }

  getPhaseHistory(): readonly LunarDescentPhase[] {
    return [...this.phaseHistory];
  }

  private setPhase(next: LunarDescentPhase): void {
    if (this.descentPhase === next) return;
    this.descentPhase = next;
    this.phaseHistory.push(next);
  }

  private surfaceCoords(rx: number, ry: number, rz: number, timeSec: number) {
    const r = Math.hypot(rx, ry, rz);
    const latRad = r > 0 ? Math.asin(clamp(rz / r, -1, 1)) : 0;
    const lonRad = wrapPi(Math.atan2(ry, rx) - this.body.rotationRateRadS * timeSec);
    const eastM = this.body.radiusM * lonRad, northM = this.body.radiusM * latRad;
    const groundElevationM = cinderElevationM(eastM, northM);
    const altitudeM = r - this.body.radiusM;
    return { r, latRad, lonRad, eastM, northM, groundElevationM, altitudeM, aglM: altitudeM - groundElevationM };
  }

  private relativeKinematics(rx: number, ry: number, rz: number, vx: number, vy: number, vz: number) {
    const r = Math.max(1, Math.hypot(rx, ry, rz));
    const ux = rx / r, uy = ry / r, uz = rz / r, omega = this.body.rotationRateRadS;
    const vrx = vx + omega * ry, vry = vy - omega * rx, vrz = vz;
    const vVert = vrx * ux + vry * uy + vrz * uz;
    const vhx = vrx - vVert * ux, vhy = vry - vVert * uy, vhz = vrz - vVert * uz;
    return { r, ux, uy, uz, vrx, vry, vrz, vVert, vhx, vhy, vhz, vHoriz: Math.hypot(vhx, vhy, vhz) };
  }

  private applyBurn(throttleCmd: number, dtSec: number): readonly [number, number, number] {
    if (this.propellantKg <= 1e-9 || throttleCmd <= 1e-4) {
      this.throttle = this.thrustN = this.ispS = this.gLoad = 0;
      return [0, 0, 0];
    }
    const burn = integrateBurn(
      this.engine,
      { throttle: throttleCmd, ambientPressurePa: 0, airDensityKgM3: 0, mach: 0, altitudeM: 0, propellantAvailableKg: this.propellantKg },
      this.burnoutMassKg,
      dtSec,
    );
    this.propellantKg = Math.max(0, this.propellantKg - burn.consumedKg);
    this.throttle = throttleCmd; this.thrustN = burn.thrustN; this.ispS = burn.ispS;
    const accel = burn.thrustN / Math.max(1, burn.midpointMassKg);
    this.deltaVUsedMS += accel * dtSec;
    this.gLoad = accel / STANDARD_GRAVITY_MS2;
    return [accel * this.thrustDir[0], accel * this.thrustDir[1], accel * this.thrustDir[2]];
  }

  private steerAndBurn(tx: number, ty: number, tz: number, throttleCmd: number, dtSec: number) {
    const len = Math.max(1e-9, Math.hypot(tx, ty, tz));
    this.thrustDir[0] = tx / len; this.thrustDir[1] = ty / len; this.thrustDir[2] = tz / len;
    return this.applyBurn(throttleCmd, dtSec);
  }

  private computeGuidance(dtSec: number): readonly [number, number, number] {
    const rx = this.pos[0]!, ry = this.pos[1]!, rz = this.pos[2]!;
    const vx = this.vel[0]!, vy = this.vel[1]!, vz = this.vel[2]!;
    const surf = this.surfaceCoords(rx, ry, rz, this.simTimeSec);
    const kin = this.relativeKinematics(rx, ry, rz, vx, vy, vz);
    const aMax = this.engine.maxThrustVacN / (this.burnoutMassKg + this.propellantKg);
    const gLocal = this.body.muM3S2 / (kin.r * kin.r);
    const vRadI = vx * kin.ux + vy * kin.uy + vz * kin.uz;
    const gEff = Math.max(0, gLocal - Math.max(0, vx * vx + vy * vy + vz * vz - vRadI * vRadI) / kin.r);

    if (this.descentPhase === 'orbit') this.setPhase('deorbit');
    if (this.descentPhase === 'deorbit') {
      const dvRem = Math.hypot(vx, vy, vz) - this.deorbitTargetSpeedMS;
      if (dvRem <= 0.05) { this.setPhase('coast'); return this.applyBurn(0, dtSec); }
      return this.steerAndBurn(-vx, -vy, -vz, clamp(dvRem / (dtSec * aMax), this.engine.minThrottle, 1), dtSec);
    }

    const invH = kin.vHoriz > 1e-6 ? 1 / kin.vHoriz : 0;
    if (this.descentPhase === 'coast') {
      if ((surf.aglM <= this.deorbitPeriapsisAltM + 2_200 && kin.vVert >= -10) || surf.aglM <= 11_000) {
        this.setPhase('braking');
      } else {
        this.thrustDir[0] = -kin.vhx * invH; this.thrustDir[1] = -kin.vhy * invH; this.thrustDir[2] = -kin.vhz * invH;
        return this.applyBurn(0, dtSec);
      }
    }

    if (this.descentPhase === 'braking') {
      if (kin.vHoriz <= 35 || surf.aglM <= 450) {
        this.setPhase('approach');
      } else {
        const tGo = Math.max(12, kin.vHoriz / Math.max(1.0, aMax * 0.88));
        const aRad = clamp(gEff + 0.55 * (clamp((700 - surf.aglM) / tGo, -32, 6) - kin.vVert), 0, aMax * 0.82);
        const aHoriz = Math.sqrt(Math.max(0, aMax * aMax - aRad * aRad));
        return this.steerAndBurn(aRad * kin.ux - aHoriz * kin.vhx * invH, aRad * kin.uy - aHoriz * kin.vhy * invH, aRad * kin.uz - aHoriz * kin.vhz * invH, 1.0, dtSec);
      }
    }

    if (this.descentPhase === 'approach') {
      if ((surf.aglM <= 42 && kin.vHoriz <= 2.2) || surf.aglM <= 24) {
        this.setPhase('terminal');
      } else {
        const aBrake = Math.max(0.6, 0.58 * (aMax - gLocal));
        const vVertDes = -Math.min(28, Math.sqrt(2 * aBrake * Math.max(0, surf.aglM - 25)) + 2.4);
        const aRad = clamp(gEff + 1.6 * (vVertDes - kin.vVert), 0.15 * gLocal, aMax * 0.92);
        const lat = Math.min(Math.min(aMax * 0.65, aRad * 0.9), 0.55 * kin.vHoriz);
        const tx = aRad * kin.ux - lat * kin.vhx * invH, ty = aRad * kin.uy - lat * kin.vhy * invH, tz = aRad * kin.uz - lat * kin.vhz * invH;
        return this.steerAndBurn(tx, ty, tz, clamp(Math.hypot(tx, ty, tz) / aMax, this.engine.minThrottle, 1), dtSec);
      }
    }

    const vVertDes = surf.aglM > 6 ? -clamp(0.95 + 0.065 * surf.aglM, 1.0, 3.6) : -1.05;
    const aRad = clamp(gEff + 2.4 * (vVertDes - kin.vVert), 0.2 * gLocal, aMax * 0.9);
    const lat = Math.min(aRad * 0.3, 1.4 * kin.vHoriz);
    const tx = aRad * kin.ux - lat * kin.vhx * invH, ty = aRad * kin.uy - lat * kin.vhy * invH, tz = aRad * kin.uz - lat * kin.vhz * invH;
    return this.steerAndBurn(tx, ty, tz, clamp(Math.hypot(tx, ty, tz) / aMax, this.engine.minThrottle, 1), dtSec);
  }

  private rk4Step(dtSec: number, ax: number, ay: number, az: number): void {
    const mu = this.body.muM3S2, h = 0.5 * dtSec, s = dtSec / 6;
    const rx0 = this.pos[0]!, ry0 = this.pos[1]!, rz0 = this.pos[2]!;
    const vx0 = this.vel[0]!, vy0 = this.vel[1]!, vz0 = this.vel[2]!;
    const g1 = -mu / Math.pow(rx0 * rx0 + ry0 * ry0 + rz0 * rz0, 1.5);
    const a1x = rx0 * g1 + ax, a1y = ry0 * g1 + ay, a1z = rz0 * g1 + az;
    const rx1 = rx0 + h * vx0, ry1 = ry0 + h * vy0, rz1 = rz0 + h * vz0;
    const vx1 = vx0 + h * a1x, vy1 = vy0 + h * a1y, vz1 = vz0 + h * a1z;
    const g2 = -mu / Math.pow(rx1 * rx1 + ry1 * ry1 + rz1 * rz1, 1.5);
    const a2x = rx1 * g2 + ax, a2y = ry1 * g2 + ay, a2z = rz1 * g2 + az;
    const rx2 = rx0 + h * vx1, ry2 = ry0 + h * vy1, rz2 = rz0 + h * vz1;
    const vx2 = vx0 + h * a2x, vy2 = vy0 + h * a2y, vz2 = vz0 + h * a2z;
    const g3 = -mu / Math.pow(rx2 * rx2 + ry2 * ry2 + rz2 * rz2, 1.5);
    const a3x = rx2 * g3 + ax, a3y = ry2 * g3 + ay, a3z = rz2 * g3 + az;
    const rx3 = rx0 + dtSec * vx2, ry3 = ry0 + dtSec * vy2, rz3 = rz0 + dtSec * vz2;
    const vx3 = vx0 + dtSec * a3x, vy3 = vy0 + dtSec * a3y, vz3 = vz0 + dtSec * a3z;
    const g4 = -mu / Math.pow(rx3 * rx3 + ry3 * ry3 + rz3 * rz3, 1.5);
    this.pos[0] = rx0 + s * (vx0 + 2 * vx1 + 2 * vx2 + vx3);
    this.pos[1] = ry0 + s * (vy0 + 2 * vy1 + 2 * vy2 + vy3);
    this.pos[2] = rz0 + s * (vz0 + 2 * vz1 + 2 * vz2 + vz3);
    this.vel[0] = vx0 + s * (a1x + 2 * a2x + 2 * a3x + rx3 * g4 + ax);
    this.vel[1] = vy0 + s * (a1y + 2 * a2y + 2 * a3y + ry3 * g4 + ay);
    this.vel[2] = vz0 + s * (a1z + 2 * a2z + 2 * a3z + rz3 * g4 + az);
  }

  private stepFixed(dtSec: number): void {
    const omega = this.body.rotationRateRadS;
    if (this.descentPhase === 'landed') {
      const c = Math.cos(omega * dtSec), s = Math.sin(omega * dtSec), x = this.pos[0]!, y = this.pos[1]!;
      this.pos[0] = x * c - y * s; this.pos[1] = x * s + y * c;
      this.vel[0] = -omega * this.pos[1]!; this.vel[1] = omega * this.pos[0]!; this.vel[2] = 0;
      this.simTimeSec += dtSec;
      return;
    }
    const [ax, ay, az] = this.computeGuidance(dtSec);
    this.rk4Step(dtSec, ax, ay, az);
    this.simTimeSec += dtSec;
    const surf = this.surfaceCoords(this.pos[0]!, this.pos[1]!, this.pos[2]!, this.simTimeSec);
    if (surf.altitudeM > this.maxAltitudeM) this.maxAltitudeM = surf.altitudeM;
    if (surf.aglM <= 0) {
      const kin = this.relativeKinematics(this.pos[0]!, this.pos[1]!, this.pos[2]!, this.vel[0]!, this.vel[1]!, this.vel[2]!);
      this.touchdownVerticalSpeedMS = kin.vVert;
      this.touchdownHorizontalSpeedMS = kin.vHoriz;
      const targetR = this.body.radiusM + surf.groundElevationM, scale = targetR / Math.max(1, surf.r);
      this.pos[0] = this.pos[0]! * scale; this.pos[1] = this.pos[1]! * scale; this.pos[2] = this.pos[2]! * scale;
      this.vel[0] = -omega * this.pos[1]!; this.vel[1] = omega * this.pos[0]!; this.vel[2] = 0;
      this.thrustDir[0] = kin.ux; this.thrustDir[1] = kin.uy; this.thrustDir[2] = kin.uz;
      this.throttle = this.thrustN = this.ispS = 0;
      this.gLoad = (this.body.muM3S2 / (targetR * targetR)) / STANDARD_GRAVITY_MS2;
      this.setPhase('landed');
    }
  }

  step(dtSec = FIXED_DT_SEC): LunarDescentSnapshot {
    if (dtSec > 0) {
      const subSteps = Math.max(1, Math.round(dtSec / FIXED_DT_SEC)), subDt = dtSec / subSteps;
      for (let i = 0; i < subSteps && this.descentPhase !== 'landed'; i++) this.stepFixed(subDt);
    }
    return this.getSnapshot();
  }

  runToTouchdown(maxSimTimeSec = 6_000, dtSec = FIXED_DT_SEC): LunarDescentSnapshot {
    const maxSteps = Math.ceil(maxSimTimeSec / dtSec);
    for (let i = 0; i < maxSteps && this.descentPhase !== 'landed'; i++) this.stepFixed(dtSec);
    return this.getSnapshot();
  }

  getSnapshot(): LunarDescentSnapshot {
    const rx = this.pos[0]!, ry = this.pos[1]!, rz = this.pos[2]!;
    const vx = this.vel[0]!, vy = this.vel[1]!, vz = this.vel[2]!;
    const surf = this.surfaceCoords(rx, ry, rz, this.simTimeSec);
    const kin = this.relativeKinematics(rx, ry, rz, vx, vy, vz);
    const elements = computeOrbitalElements(this.pos, this.vel, this.body.muM3S2, this.body.radiusM);
    const basis = computeEnuBasisInEci(surf.latRad, surf.lonRad, this.body.rotationRateRadS * this.simTimeSec);
    const zAxis = normalize3(this.thrustDir);
    const xAxis = normalize3(cross3(Math.abs(zAxis[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0], zAxis));
    const quatEci = quatFromBasis(xAxis, normalize3(cross3(zAxis, xAxis)), zAxis);
    const massKg = this.burnoutMassKg + this.propellantKg, onGround = this.descentPhase === 'landed';
    const aglM = onGround ? 0 : Math.max(0, surf.aglM);
    const altitudeM = onGround ? surf.groundElevationM : surf.altitudeM;
    const phase: FlightPhase = onGround ? 'landed' : elements.periapsisAltM > 0 ? 'orbit' : 'suborbital';

    return {
      simTimeSec: this.simTimeSec, epochSec: this.simTimeSec,
      craftId: this.blueprint.id, siteId: this.blueprint.defaultSite, phase, bodyId: 'cinder',
      descentPhase: this.descentPhase, posEciM: new Float64Array([rx, ry, rz]), velEciMS: new Float64Array([vx, vy, vz]),
      positionSiteEnuM: new Float64Array([surf.eastM, surf.northM, altitudeM]),
      velocityLocalEnuMS: new Float64Array([dot3([kin.vrx, kin.vry, kin.vrz], basis.east), dot3([kin.vrx, kin.vry, kin.vrz], basis.north), kin.vVert]),
      omegaBodyRadS: new Float64Array([0, 0, 0]), quatEci: new Float64Array(quatEci),
      quatLocalEnu: new Float64Array(localAttitude(quatEci, basis)),
      ambientPressurePa: 0, latRad: surf.latRad, lonRad: surf.lonRad,
      altitudeM, aglM, heightAboveSurfaceM: aglM,
      verticalSpeedMS: onGround ? 0 : kin.vVert, horizontalSpeedMS: onGround ? 0 : kin.vHoriz,
      surfaceSpeedMS: onGround ? 0 : Math.hypot(kin.vVert, kin.vHoriz), orbitalSpeedMS: Math.hypot(vx, vy, vz),
      mach: 0, alphaRad: 0, liftN: 0, dragN: 0, dynamicPressurePa: 0, stagnationHeatFluxWM2: 0,
      gLoad: this.gLoad, pitch: Math.asin(clamp(dot3(zAxis, basis.up), -1, 1)), yaw: 0, roll: 0,
      throttle: this.throttle, thrustN: this.thrustN, ispS: this.ispS,
      massKg, dryMassKg: this.burnoutMassKg, propellantKg: this.propellantKg, propellantCapacityKg: this.propellantCapacityKg,
      clampsAttached: false, gearDown: true, onGround,
      apogeeAltM: elements.apoapsisAltM, perigeeAltM: elements.periapsisAltM, maxAltitudeM: this.maxAltitudeM,
      orbitalElements: elements, guidanceMode: 'orbital-pvg', currentStage: 1, totalStages: 2,
      groundElevationM: surf.groundElevationM, eastM: surf.eastM, northM: surf.northM,
      deltaVUsedMS: this.deltaVUsedMS,
      deltaVRemainingMS: this.engine.ispVacS * STANDARD_GRAVITY_MS2 * Math.log(massKg / this.burnoutMassKg),
      touchdownVerticalSpeedMS: this.touchdownVerticalSpeedMS, touchdownHorizontalSpeedMS: this.touchdownHorizontalSpeedMS,
    };
  }
}
