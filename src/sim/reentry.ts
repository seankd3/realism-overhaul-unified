import type { OrbitalElements } from '../contracts/sim.ts';
import type { IWorldQuery, Vec3Tuple } from '../contracts/world.ts';
import { computeOrbitalElements } from '../data/orbital.ts';
import { EARTH_BODY, STANDARD_GRAVITY_MS2 } from '../data/worlds.ts';
import { cross3, dot3, ecefToGeodetic, eciToEcef, normalize3 } from './coords.ts';
import { WorldQuery } from './worldQuery.ts';

export const REENTRY_FIXED_DT_SEC = 0.01;
export const PLASMA_BLACKOUT_FLUX_WM2 = 350_000;
export const DROGUE_MAX_MACH = 1.6;
export const DROGUE_MAX_ALT_M = 14_000;
export const MAIN_MAX_ALT_M = 3_500;
export const MAIN_MAX_Q_PA = 12_000;

const SUTTON_GRAVES_EARTH_K = 1.7415e-4;
const STEFAN_BOLTZMANN = 5.670374419e-8;
const ABLATOR = { emissivity: 0.85, densityKgM3: 440, heatOfAblationJKg: 3.2e7, onsetFluxWM2: 120_000, absorbFrac: 0.65 };
const CHUTES = { drogueCd: 0.78, mainCd: 1.45, drogueInflateSec: 3.2, mainInflateSec: 7.5, safeTouchdownMS: 7.0 };

export type ReentryChuteState = 'stowed' | 'drogue' | 'main';
export type ReentryPhase = 'orbit' | 'entry' | 'blackout' | 'drogue' | 'main' | 'touchdown' | 'failed';
export type ReentryOutcome = 'active' | 'safe-touchdown' | 'hard-impact' | 'burned-through' | 'over-g';

export interface ReentryCapsuleSpec {
  readonly dryMassKg: number;
  readonly diameterM: number;
  readonly ballisticCoeffKgM2: number;
  readonly liftToDrag: number;
  readonly heatshieldMm: number;
  readonly maxGLoad: number;
  readonly drogueChuteAreaM2: number;
  readonly mainChuteAreaM2: number;
  readonly noseRadiusM?: number;
}

export interface DeorbitBurnOptions {
  readonly apoapsisAltM?: number;
  readonly periapsisAltM?: number;
  readonly inclinationRad?: number;
  readonly startTrueAnomalyRad?: number;
}

export interface ReentrySimOptions {
  readonly spec?: Partial<ReentryCapsuleSpec>;
  readonly initialState?: Float64Array;
  readonly deorbit?: DeorbitBurnOptions;
  readonly bankAngleRad?: number;
  readonly autoChutes?: boolean;
  readonly worldQuery?: IWorldQuery;
}

export interface ReentryState {
  readonly simTimeSec: number;
  readonly altitudeM: number;
  readonly airspeedMS: number;
  readonly orbitalSpeedMS: number;
  readonly verticalSpeedMS: number;
  readonly flightPathAngleRad: number;
  readonly mach: number;
  readonly densityKgM3: number;
  readonly ambientPressurePa: number;
  readonly ambientTempK: number;
  readonly dynamicPressurePa: number;
  readonly convectiveHeatFluxWM2: number;
  readonly radiativeHeatFluxWM2: number;
  readonly heatFluxWM2: number;
  readonly heatLoadJM2: number;
  readonly surfaceTempK: number;
  readonly heatshieldRemainingMm: number;
  readonly heatshieldFraction: number;
  readonly ablatedMassKg: number;
  readonly massKg: number;
  readonly dragN: number;
  readonly liftN: number;
  readonly gLoad: number;
  readonly bankAngleRad: number;
  readonly liftToDrag: number;
  readonly commsBlackout: boolean;
  readonly hadCommsBlackout: boolean;
  readonly blackoutDurationSec: number;
  readonly chuteState: ReentryChuteState;
  readonly drogueDeploy01: number;
  readonly mainDeploy01: number;
  readonly chuteDeploy01: number;
  readonly canDeployDrogue: boolean;
  readonly canDeployMain: boolean;
  readonly downrangeM: number;
  readonly crossRangeM: number;
  readonly latRad: number;
  readonly lonRad: number;
  readonly posEciM: Vec3Tuple;
  readonly velEciMS: Vec3Tuple;
  readonly orbitalElements: OrbitalElements;
  readonly phase: ReentryPhase;
  readonly outcome: ReentryOutcome;
  readonly burnedThrough: boolean;
  readonly overG: boolean;
  readonly peakHeatFluxWM2: number;
  readonly peakGLoad: number;
  readonly peakDynamicPressurePa: number;
  readonly touchdownSpeedMS: number;
}

export const DEFAULT_REENTRY_CAPSULE: ReentryCapsuleSpec = {
  dryMassKg: 4_200, diameterM: 3.9, ballisticCoeffKgM2: 420, liftToDrag: 0.35,
  heatshieldMm: 48, maxGLoad: 12, drogueChuteAreaM2: 42, mainChuteAreaM2: 1_250,
};

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const smooth01 = (x: number) => { const t = clamp(x, 0, 1); return t * t * (3 - 2 * t); };

/** ECI [rx, ry, rz, vx, vy, vz] directly after a deorbit burn from apoapsisAltM targeting periapsisAltM. */
export function createDeorbitInitialState(options: DeorbitBurnOptions = {}): Float64Array {
  const apAltM = Math.max(120_000, options.apoapsisAltM ?? 220_000);
  const peAltM = options.periapsisAltM ?? 45_000;
  const inc = options.inclinationRad ?? 0;
  const ra = EARTH_BODY.radiusM + apAltM, rp = EARTH_BODY.radiusM + peAltM;
  const a = 0.5 * (ra + rp), e = Math.max(0, (ra - rp) / (ra + rp)), p = a * (1 - e * e);
  const nu = options.startTrueAnomalyRad ?? Math.PI;
  const r = p / (1 + e * Math.cos(nu)), h = Math.sqrt(EARTH_BODY.muM3S2 * p);
  const vr = (EARTH_BODY.muM3S2 / h) * e * Math.sin(nu), vt = h / r;
  const cn = Math.cos(nu), sn = Math.sin(nu), ci = Math.cos(inc), si = Math.sin(inc);
  const rx = r * cn, ryOrb = r * sn, vx = vr * cn - vt * sn, vyOrb = vr * sn + vt * cn;
  return new Float64Array([rx, ryOrb * ci, ryOrb * si, vx, vyOrb * ci, vyOrb * si]);
}

/** Sutton-Graves convective + Tauber-Sutton radiative stagnation heat flux (W/m²). */
export function computeStagnationHeatFlux(
  densityKgM3: number, airspeedMS: number, noseRadiusM: number,
): { readonly convectiveWM2: number; readonly radiativeWM2: number; readonly totalWM2: number } {
  if (densityKgM3 <= 0 || airspeedMS <= 0) return { convectiveWM2: 0, radiativeWM2: 0, totalWM2: 0 };
  const rn = Math.max(0.08, noseRadiusM);
  const convectiveWM2 = SUTTON_GRAVES_EARTH_K * Math.sqrt(densityKgM3 / rn) * (airspeedMS ** 3);
  const radiativeWM2 = airspeedMS > 5_000
    ? 4.736e8 * Math.pow(rn, 0.52) * Math.pow(densityKgM3, 1.22) * Math.pow(airspeedMS / 10_000, 8.5)
    : 0;
  return { convectiveWM2, radiativeWM2, totalWM2: convectiveWM2 + radiativeWM2 };
}

interface AeroEval {
  ax: number; ay: number; az: number; altM: number; airspeedMS: number; mach: number;
  densityKgM3: number; pressurePa: number; tempK: number; qPa: number;
  dragN: number; liftN: number; gLoad: number; convWM2: number; radWM2: number; totalWM2: number;
}

/** Headless 100 Hz 64-bit RK4 atmospheric reentry, lifting-corridor, and parachute recovery sim. */
export class ReentrySim {
  readonly spec: ReentryCapsuleSpec;
  private readonly worldQuery: IWorldQuery;
  private readonly noseRadiusM: number;
  private readonly shieldAreaM2: number;
  private readonly capsuleCdA: number;
  private readonly initialUnitPos: Vec3Tuple;
  private readonly initialPlaneNormal: Vec3Tuple;
  private readonly state = new Float64Array(6);
  private readonly rk = [0, 1, 2, 3, 4].map(() => new Float64Array(6));
  private readonly scratchPos: [number, number, number] = [0, 0, 0];

  private simTimeSec = 0;
  private bankAngleRad: number;
  private autoChutes: boolean;
  private outcome: ReentryOutcome = 'active';
  private thermal: { shieldMm: number; ablatedKg: number; heatLoadJM2: number; surfaceTempK: number; burnedThrough: boolean };
  private chutes = { state: 'stowed' as ReentryChuteState, drogue01: 0, main01: 0, drogueCmd: false, mainCmd: false };
  private radio = { blackout: false, hadBlackout: false, durationSec: 0 };
  private peaks = { flux: 0, g: 0, q: 0, touchdownMS: 0, overG: false };
  private lastAero: AeroEval;

  constructor(options: ReentrySimOptions = {}) {
    this.spec = { ...DEFAULT_REENTRY_CAPSULE, ...options.spec };
    this.worldQuery = options.worldQuery ?? new WorldQuery({ includeJ2: true, includeThirdBodies: false });
    this.noseRadiusM = Math.max(0.08, this.spec.noseRadiusM ?? this.spec.diameterM * 0.028);
    this.shieldAreaM2 = Math.PI * (this.spec.diameterM * 0.5) ** 2;
    this.capsuleCdA = this.spec.dryMassKg / Math.max(10, this.spec.ballisticCoeffKgM2);
    this.bankAngleRad = options.bankAngleRad ?? 0;
    this.autoChutes = options.autoChutes ?? true;
    this.thermal = {
      shieldMm: Math.max(0, this.spec.heatshieldMm), ablatedKg: 0,
      heatLoadJM2: 0, surfaceTempK: 260, burnedThrough: false,
    };
    const init = options.initialState ?? createDeorbitInitialState(options.deorbit);
    this.state.set(init.subarray(0, 6));
    const p0: Vec3Tuple = [this.state[0]!, this.state[1]!, this.state[2]!];
    const v0: Vec3Tuple = [this.state[3]!, this.state[4]!, this.state[5]!];
    this.initialUnitPos = normalize3(p0);
    this.initialPlaneNormal = normalize3(cross3(p0, v0));
    this.lastAero = this.evaluateAero(this.state);
  }

  setBankAngle(bankAngleRad: number): void { if (Number.isFinite(bankAngleRad)) this.bankAngleRad = bankAngleRad; }
  setAutoChutes(enabled: boolean): void { this.autoChutes = enabled; }

  deployDrogue(): boolean {
    if (this.chutes.drogueCmd || this.outcome !== 'active') return false;
    if (this.lastAero.mach >= DROGUE_MAX_MACH || this.lastAero.altM >= DROGUE_MAX_ALT_M) return false;
    this.chutes.drogueCmd = true;
    if (this.chutes.state === 'stowed') this.chutes.state = 'drogue';
    return true;
  }

  deployMain(): boolean {
    if (this.chutes.mainCmd || this.outcome !== 'active') return false;
    if (this.lastAero.altM >= MAIN_MAX_ALT_M || this.lastAero.qPa >= MAIN_MAX_Q_PA) return false;
    this.chutes.mainCmd = true;
    this.chutes.state = 'main';
    return true;
  }

  private currentMassKg(): number {
    return Math.max(this.spec.dryMassKg * 0.5, this.spec.dryMassKg - this.thermal.ablatedKg);
  }

  private evaluateAero(s: Float64Array): AeroEval {
    const rx = s[0]!, ry = s[1]!, rz = s[2]!, vx = s[3]!, vy = s[4]!, vz = s[5]!;
    const r = Math.hypot(rx, ry, rz), altM = r - EARTH_BODY.radiusM;
    const omega = EARTH_BODY.rotationRateRadS;
    const vRelX = vx + omega * ry, vRelY = vy - omega * rx, vRelZ = vz;
    const airspeedMS = Math.hypot(vRelX, vRelY, vRelZ);
    if (altM >= EARTH_BODY.atmosphereHeightM || airspeedMS <= 1e-6) {
      return {
        ax: 0, ay: 0, az: 0, altM, airspeedMS, mach: 0, densityKgM3: 0, pressurePa: 0,
        tempK: 0, qPa: 0, dragN: 0, liftN: 0, gLoad: 0, convWM2: 0, radWM2: 0, totalWM2: 0,
      };
    }

    const atmo = this.worldQuery.sampleAtmosphere('earth', Math.max(0, altM));
    const rho = atmo.densityKgM3, mach = atmo.speedOfSoundMS > 1 ? airspeedMS / atmo.speedOfSoundMS : 0;
    const qPa = 0.5 * rho * airspeedMS * airspeedMS, massKg = this.currentMassKg();
    const mainEff = smooth01(this.chutes.main01), drogueEff = smooth01(this.chutes.drogue01) * (1 - mainEff);
    const chuteCdA = CHUTES.drogueCd * this.spec.drogueChuteAreaM2 * drogueEff
      + CHUTES.mainCd * this.spec.mainChuteAreaM2 * mainEff;
    const capsuleDragN = qPa * this.capsuleCdA, dragN = capsuleDragN + qPa * chuteCdA;
    const invV = 1 / airspeedMS, ux = vRelX * invV, uy = vRelY * invV, uz = vRelZ * invV;
    let ax = -(dragN / massKg) * ux, ay = -(dragN / massKg) * uy, az = -(dragN / massKg) * uz, liftN = 0;

    const ld = Math.max(0, this.spec.liftToDrag) * (1 - Math.max(drogueEff, mainEff));
    if (ld > 1e-6 && r > 1) {
      const rxU = rx / r, ryU = ry / r, rzU = rz / r;
      const sx = uy * rzU - uz * ryU, sy = uz * rxU - ux * rzU, sz = ux * ryU - uy * rxU;
      const sLen = Math.hypot(sx, sy, sz);
      if (sLen > 1e-6) {
        const sHatX = sx / sLen, sHatY = sy / sLen, sHatZ = sz / sLen;
        const lUpX = sHatY * uz - sHatZ * uy, lUpY = sHatZ * ux - sHatX * uz, lUpZ = sHatX * uy - sHatY * ux;
        const cosB = Math.cos(this.bankAngleRad), sinB = Math.sin(this.bankAngleRad);
        liftN = capsuleDragN * ld;
        const aLift = liftN / massKg;
        ax += aLift * (cosB * lUpX + sinB * sHatX);
        ay += aLift * (cosB * lUpY + sinB * sHatY);
        az += aLift * (cosB * lUpZ + sinB * sHatZ);
      }
    }

    const heat = computeStagnationHeatFlux(rho, airspeedMS, this.noseRadiusM);
    return {
      ax, ay, az, altM, airspeedMS, mach, densityKgM3: rho, pressurePa: atmo.pressurePa,
      tempK: atmo.temperatureK, qPa, dragN, liftN, gLoad: Math.hypot(ax, ay, az) / STANDARD_GRAVITY_MS2,
      convWM2: heat.convectiveWM2, radWM2: heat.radiativeWM2, totalWM2: heat.totalWM2,
    };
  }

  private evalDerivative(src: Float64Array, epochSec: number, dst: Float64Array): void {
    this.scratchPos[0] = src[0]!; this.scratchPos[1] = src[1]!; this.scratchPos[2] = src[2]!;
    const grav = this.worldQuery.computeGravityAccel(this.scratchPos, epochSec);
    const aero = this.evaluateAero(src);
    dst[0] = src[3]!; dst[1] = src[4]!; dst[2] = src[5]!;
    dst[3] = grav[0] + aero.ax; dst[4] = grav[1] + aero.ay; dst[5] = grav[2] + aero.az;
  }

  private stepSub(dtSec: number): void {
    const [k1, k2, k3, k4, tmp] = this.rk as [Float64Array, Float64Array, Float64Array, Float64Array, Float64Array];
    const halfDt = 0.5 * dtSec, sixthDt = dtSec / 6;
    this.evalDerivative(this.state, this.simTimeSec, k1);
    for (let i = 0; i < 6; i++) tmp[i] = this.state[i]! + halfDt * k1[i]!;
    this.evalDerivative(tmp, this.simTimeSec + halfDt, k2);
    for (let i = 0; i < 6; i++) tmp[i] = this.state[i]! + halfDt * k2[i]!;
    this.evalDerivative(tmp, this.simTimeSec + halfDt, k3);
    for (let i = 0; i < 6; i++) tmp[i] = this.state[i]! + dtSec * k3[i]!;
    this.evalDerivative(tmp, this.simTimeSec + dtSec, k4);
    for (let i = 0; i < 6; i++) {
      this.state[i] = this.state[i]! + sixthDt * (k1[i]! + 2 * k2[i]! + 2 * k3[i]! + k4[i]!);
    }
    this.simTimeSec += dtSec;

    const aero = this.evaluateAero(this.state);
    this.lastAero = aero;
    if (aero.totalWM2 > this.peaks.flux) this.peaks.flux = aero.totalWM2;
    if (aero.gLoad > this.peaks.g) this.peaks.g = aero.gLoad;
    if (aero.qPa > this.peaks.q) this.peaks.q = aero.qPa;

    this.thermal.heatLoadJM2 += aero.totalWM2 * dtSec;
    const eqT = aero.totalWM2 > 1
      ? Math.min(2_650, Math.max(aero.tempK || 240, Math.pow(aero.totalWM2 / (ABLATOR.emissivity * STEFAN_BOLTZMANN), 0.25)))
      : Math.max(200, aero.tempK || 240);
    this.thermal.surfaceTempK += (eqT - this.thermal.surfaceTempK) * Math.min(1, dtSec * 0.45);

    this.radio.blackout = aero.totalWM2 > PLASMA_BLACKOUT_FLUX_WM2;
    if (this.radio.blackout) { this.radio.hadBlackout = true; this.radio.durationSec += dtSec; }

    if (aero.totalWM2 > ABLATOR.onsetFluxWM2) {
      if (this.thermal.shieldMm > 0) {
        const qAblate = (aero.totalWM2 - ABLATOR.onsetFluxWM2) * ABLATOR.absorbFrac;
        const dhMm = ((qAblate * dtSec) / (ABLATOR.heatOfAblationJKg * ABLATOR.densityKgM3)) * 1_000;
        const actualDhMm = Math.min(this.thermal.shieldMm, dhMm);
        this.thermal.shieldMm -= actualDhMm;
        this.thermal.ablatedKg += actualDhMm * 1e-3 * ABLATOR.densityKgM3 * this.shieldAreaM2;
      }
      if (this.thermal.shieldMm <= 1e-6) {
        this.thermal.shieldMm = 0; this.thermal.burnedThrough = true; this.outcome = 'burned-through'; return;
      }
    }

    if (aero.gLoad > this.spec.maxGLoad) {
      this.peaks.overG = true; this.outcome = 'over-g'; return;
    }

    if (this.autoChutes) {
      if (!this.chutes.drogueCmd && aero.mach < DROGUE_MAX_MACH && aero.altM < DROGUE_MAX_ALT_M) this.deployDrogue();
      if (!this.chutes.mainCmd && aero.altM < MAIN_MAX_ALT_M && aero.qPa < MAIN_MAX_Q_PA) this.deployMain();
    }
    if (this.chutes.drogueCmd && this.chutes.drogue01 < 1) {
      this.chutes.drogue01 = Math.min(1, this.chutes.drogue01 + dtSec / CHUTES.drogueInflateSec);
    }
    if (this.chutes.mainCmd && this.chutes.main01 < 1) {
      this.chutes.main01 = Math.min(1, this.chutes.main01 + dtSec / CHUTES.mainInflateSec);
    }

    if (aero.altM <= 0) {
      const r = Math.hypot(this.state[0]!, this.state[1]!, this.state[2]!);
      if (r > 1) { const s = EARTH_BODY.radiusM / r; this.state[0]! *= s; this.state[1]! *= s; this.state[2]! *= s; }
      this.peaks.touchdownMS = aero.airspeedMS;
      this.outcome = aero.airspeedMS <= CHUTES.safeTouchdownMS ? 'safe-touchdown' : 'hard-impact';
      this.lastAero = { ...aero, altM: 0 };
    }
  }

  /** Advances the simulation by dtSec in fixed <= 10 ms (100 Hz) RK4 steps. */
  step(dtSec: number): ReentryState {
    if (this.outcome !== 'active' || !Number.isFinite(dtSec) || dtSec <= 0) return this.getState();
    for (let rem = dtSec; rem > 1e-9 && this.outcome === 'active'; ) {
      const sub = Math.min(REENTRY_FIXED_DT_SEC, rem);
      this.stepSub(sub);
      rem -= sub;
    }
    return this.getState();
  }

  /** Runs until touchdown, burn-through, or maxTimeSec is reached. */
  runUntilComplete(maxTimeSec = 4_500): ReentryState {
    for (let t = 0; this.outcome === 'active' && t < maxTimeSec; t += 1) this.step(Math.min(1, maxTimeSec - t));
    return this.getState();
  }

  getState(): ReentryState {
    const pos: Vec3Tuple = [this.state[0]!, this.state[1]!, this.state[2]!];
    const vel: Vec3Tuple = [this.state[3]!, this.state[4]!, this.state[5]!];
    const r = Math.hypot(pos[0], pos[1], pos[2]);
    const rUnit: Vec3Tuple = r > 1 ? [pos[0] / r, pos[1] / r, pos[2] / r] : [1, 0, 0];
    const omega = EARTH_BODY.rotationRateRadS, aero = this.lastAero;
    const verticalSpeedMS = dot3([vel[0] + omega * pos[1], vel[1] - omega * pos[0], vel[2]], rUnit);
    const flightPathAngleRad = aero.airspeedMS > 1e-6 ? Math.asin(clamp(verticalSpeedMS / aero.airspeedMS, -1, 1)) : 0;
    const downrangeM = EARTH_BODY.radiusM * Math.acos(clamp(dot3(rUnit, this.initialUnitPos), -1, 1));
    const crossRangeM = EARTH_BODY.radiusM * Math.asin(clamp(dot3(rUnit, this.initialPlaneNormal), -1, 1));
    const geo = ecefToGeodetic(eciToEcef(pos, omega * this.simTimeSec), EARTH_BODY.radiusM);
    const orbitalElements = computeOrbitalElements(pos, vel, EARTH_BODY.muM3S2, EARTH_BODY.radiusM);
    const phase: ReentryPhase = this.outcome === 'burned-through' || this.outcome === 'over-g' ? 'failed'
      : this.outcome === 'safe-touchdown' || this.outcome === 'hard-impact' ? 'touchdown'
      : this.chutes.mainCmd ? 'main' : this.chutes.drogueCmd ? 'drogue'
      : this.radio.blackout ? 'blackout' : aero.altM < EARTH_BODY.atmosphereHeightM ? 'entry' : 'orbit';

    return {
      simTimeSec: this.simTimeSec, altitudeM: Math.max(0, aero.altM), airspeedMS: aero.airspeedMS,
      orbitalSpeedMS: Math.hypot(vel[0], vel[1], vel[2]), verticalSpeedMS, flightPathAngleRad,
      mach: aero.mach, densityKgM3: aero.densityKgM3, ambientPressurePa: aero.pressurePa,
      ambientTempK: aero.tempK, dynamicPressurePa: aero.qPa,
      convectiveHeatFluxWM2: aero.convWM2, radiativeHeatFluxWM2: aero.radWM2, heatFluxWM2: aero.totalWM2,
      heatLoadJM2: this.thermal.heatLoadJM2, surfaceTempK: this.thermal.surfaceTempK,
      heatshieldRemainingMm: this.thermal.shieldMm,
      heatshieldFraction: this.spec.heatshieldMm > 0 ? this.thermal.shieldMm / this.spec.heatshieldMm : 0,
      ablatedMassKg: this.thermal.ablatedKg, massKg: this.currentMassKg(),
      dragN: aero.dragN, liftN: aero.liftN, gLoad: aero.gLoad,
      bankAngleRad: this.bankAngleRad, liftToDrag: this.spec.liftToDrag,
      commsBlackout: this.radio.blackout, hadCommsBlackout: this.radio.hadBlackout,
      blackoutDurationSec: this.radio.durationSec, chuteState: this.chutes.state,
      drogueDeploy01: this.chutes.drogue01, mainDeploy01: this.chutes.main01,
      chuteDeploy01: Math.max(this.chutes.drogue01, this.chutes.main01),
      canDeployDrogue: !this.chutes.drogueCmd && this.outcome === 'active'
        && aero.mach < DROGUE_MAX_MACH && aero.altM < DROGUE_MAX_ALT_M,
      canDeployMain: !this.chutes.mainCmd && this.outcome === 'active'
        && aero.altM < MAIN_MAX_ALT_M && aero.qPa < MAIN_MAX_Q_PA,
      downrangeM, crossRangeM, latRad: geo.latRad, lonRad: geo.lonRad,
      posEciM: pos, velEciMS: vel, orbitalElements, phase, outcome: this.outcome,
      burnedThrough: this.thermal.burnedThrough, overG: this.peaks.overG,
      peakHeatFluxWM2: this.peaks.flux, peakGLoad: this.peaks.g,
      peakDynamicPressurePa: this.peaks.q, touchdownSpeedMS: this.peaks.touchdownMS,
    };
  }
}
