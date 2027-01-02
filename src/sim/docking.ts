import { EARTH_BODY, STANDARD_GRAVITY_MS2 } from '../data/worlds.ts';

export type AvionicsTier = 1 | 2 | 3 | 4 | 5;
export type DockingMode = 'manual-optical' | 'radar-corridor' | 'auto-dock';
export type DockingCaptureState =
  | 'approach' | 'corridor-aligned' | 'soft-capture' | 'hard-docked' | 'collision-bounce';
export type Vec3 = readonly [number, number, number];

export interface DockingPilotInput {
  readonly tx?: number; readonly ty?: number; readonly tz?: number;
  readonly pitchCmd?: number; readonly yawCmd?: number; readonly rollCmd?: number;
  readonly attitudeDamping?: boolean;
}

export interface DockingRadarGuidance {
  readonly inCorridor: boolean; readonly corridorAngleDeg: number;
  readonly stoppingDistanceM: number; readonly brakingMargin: number;
}

export interface DockingSimConfig {
  readonly orbitAltM?: number; readonly bodyRadiusM?: number; readonly bodyMuM3S2?: number;
  readonly portAxisSign?: -1 | 1;
  readonly initialPosM?: Vec3; readonly initialVelMS?: Vec3;
  readonly initialAttitudeErrDeg?: Vec3; readonly initialAngularRateDegS?: Vec3;
  readonly dryMassKg?: number; readonly rcsPropellantKg?: number; readonly rcsIspS?: number;
  readonly rcsMaxThrustN?: number; readonly rcsMaxTorqueNm?: number;
  readonly moiKgM2?: number; readonly rcsLeverArmM?: number;
  readonly corridorLengthM?: number; readonly corridorHalfAngleDeg?: number;
  readonly fixedDtSec?: number;
  readonly avionicsTier?: AvionicsTier; readonly provenManualDockings?: number;
  readonly initialMode?: DockingMode; readonly allowAutoDockOverride?: boolean;
}

export interface DockingSnapshot {
  readonly simTimeSec: number; readonly orbitAltM: number; readonly meanMotionRadS: number;
  readonly portAxisSign: -1 | 1;
  readonly relPosM: Vec3; readonly relVelMS: Vec3;
  readonly attitudeErrDeg: Vec3; readonly angularRateDegS: Vec3; readonly totalAttitudeErrDeg: number;
  readonly rangeM: number; readonly axialDistanceM: number; readonly lateralErrorM: number;
  readonly closingRateMS: number; readonly axialClosingRateMS: number;
  readonly reticleX: number; readonly reticleY: number; readonly reticleInView: boolean;
  readonly rcsPropellantKg: number; readonly rcsPropellantCapacityKg: number;
  readonly rcsDeltaVUsedMS: number; readonly rcsDeltaVRemainingMS: number; readonly massKg: number;
  readonly rcsCommand: Vec3; readonly attitudeCommand: Vec3;
  readonly avionicsTier: AvionicsTier; readonly provenManualDockings: number;
  readonly mode: DockingMode; readonly requestedMode: DockingMode;
  readonly radarUnlocked: boolean; readonly autoDockUnlocked: boolean; readonly radarCorridorVisible: boolean;
  readonly inCorridor: boolean; readonly corridorAngleDeg: number;
  readonly stoppingDistanceM: number; readonly brakingMargin: number;
  readonly radarGuidance: DockingRadarGuidance | null;
  readonly captureState: DockingCaptureState; readonly softCaptureProgress: number;
  readonly bounceCount: number; readonly lastBounceImpulseNs: number; readonly impulseWarning: string | null;
}

export const DOCKING_CAPTURE_ENVELOPE = {
  maxLateralM: 0.65, maxAxialM: 0.8, minClosingMS: 0.02, maxClosingMS: 0.55,
  maxAttitudeErrDeg: 6.0, bounceClosingMS: 1.2, hullContactRadiusM: 2.2,
  softCaptureDurationSec: 1.5, coasHalfFovDeg: 15.0,
} as const;

const RAD_TO_DEG = 180 / Math.PI;
const STATE_LEN = 13;
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const finiteOr = (v: number | undefined, fallback: number): number =>
  v !== undefined && Number.isFinite(v) ? v : fallback;

/** Computes orbital mean motion n = sqrt(mu / r^3) for circular reference orbit. */
export function computeMeanMotionRadS(
  orbitAltM = 400_000, bodyMuM3S2 = EARTH_BODY.muM3S2, bodyRadiusM = EARTH_BODY.radiusM,
): number {
  const r = Math.max(1, bodyRadiusM + Math.max(0, orbitAltM));
  return Math.sqrt(Math.max(1, bodyMuM3S2) / (r * r * r));
}

/** Checks whether a docking guidance mode is unlocked by avionics tier and proven manual dockings. */
export function isDockingModeUnlocked(
  mode: DockingMode, avionicsTier: AvionicsTier, provenManualDockings: number, allowAutoDockOverride = false,
): boolean {
  if (mode === 'manual-optical') return true;
  if (mode === 'radar-corridor') return avionicsTier >= 3;
  return allowAutoDockOverride || (avionicsTier >= 4 && provenManualDockings >= 1);
}

/** Resolves requested mode down to the highest unlocked mode for current progression. */
export function resolveDockingMode(
  requested: DockingMode, avionicsTier: AvionicsTier, provenManualDockings: number, allowAutoDockOverride = false,
): DockingMode {
  if (isDockingModeUnlocked(requested, avionicsTier, provenManualDockings, allowAutoDockOverride)) return requested;
  return requested === 'auto-dock' && isDockingModeUnlocked('radar-corridor', avionicsTier, provenManualDockings)
    ? 'radar-corridor'
    : 'manual-optical';
}

/** Exact analytical free-drift Clohessy-Wiltshire solution at elapsed time t (seconds). */
export function evaluateClohessyWiltshireFreeDrift(
  pos0: Vec3, vel0: Vec3, n: number, tSec: number,
): { readonly posM: Vec3; readonly velMS: Vec3 } {
  const nt = n * tSec, c = Math.cos(nt), s = Math.sin(nt);
  const [x0, y0, z0] = pos0, [vx0, vy0, vz0] = vel0;
  return {
    posM: [
      (4 - 3 * c) * x0 + (s / n) * vx0 + (2 / n) * (1 - c) * vy0,
      6 * (s - nt) * x0 + y0 - (2 / n) * (1 - c) * vx0 + ((4 * s - 3 * nt) / n) * vy0,
      c * z0 + (s / n) * vz0,
    ],
    velMS: [
      3 * n * s * x0 + c * vx0 + 2 * s * vy0,
      6 * n * (c - 1) * x0 - 2 * s * vx0 + (4 * c - 3) * vy0,
      -n * s * z0 + c * vz0,
    ],
  };
}

function derivCw6Dof(
  s: Float64Array, out: Float64Array, n: number,
  ax: number, ay: number, az: number, ap: number, ayaw: number, ar: number, mdot: number,
): void {
  const n2 = n * n;
  out[0] = s[3]!; out[1] = s[4]!; out[2] = s[5]!;
  out[3] = 3 * n2 * s[0]! + 2 * n * s[4]! + ax;
  out[4] = -2 * n * s[3]! + ay;
  out[5] = -n2 * s[2]! + az;
  out[6] = s[9]!; out[7] = s[10]!; out[8] = s[11]!;
  out[9] = ap; out[10] = ayaw; out[11] = ar; out[12] = -mdot;
}

function glideSpeed(errM: number, kp: number, aSafe: number, vMax: number): number {
  const absErr = Math.abs(errM);
  return -Math.sign(errM) * Math.min(vMax, kp * absErr, Math.sqrt(2 * Math.max(1e-4, aSafe) * absErr));
}

/** Headless 64-bit RK4 6-DOF Clohessy-Wiltshire orbital rendezvous & magnetic docking simulator. */
export class OrbitalDockingSim {
  readonly orbitAltM: number; readonly meanMotionRadS: number; readonly portAxisSign: -1 | 1;
  readonly dryMassKg: number; readonly rcsPropellantCapacityKg: number; readonly rcsIspS: number;
  readonly rcsMaxThrustN: number; readonly rcsMaxTorqueNm: number;
  readonly moiKgM2: number; readonly rcsLeverArmM: number;
  readonly corridorLengthM: number; readonly corridorHalfAngleDeg: number; readonly fixedDtSec: number;

  // [x, y, z, vx, vy, vz, pitchDeg, yawDeg, rollDeg, vPitch, vYaw, vRoll, propKg]
  private readonly s = new Float64Array(STATE_LEN);
  private readonly rk = Array.from({ length: 5 }, () => new Float64Array(STATE_LEN));
  private simTimeSec = 0; private rcsDeltaVUsedMS = 0;
  private avionicsTier: AvionicsTier; private provenManualDockings: number;
  private requestedMode: DockingMode; private allowAutoDockOverride: boolean;
  private captureState: DockingCaptureState = 'approach';
  private softCaptureProgress = 0; private bounceCount = 0;
  private lastBounceImpulseNs = 0; private bounceHoldSec = 0;
  private impulseWarning: string | null = null;
  private lastRcsCmd: Vec3 = [0, 0, 0]; private lastAttCmd: Vec3 = [0, 0, 0];

  constructor(config: DockingSimConfig = {}) {
    this.orbitAltM = Math.max(120_000, finiteOr(config.orbitAltM, 400_000));
    this.meanMotionRadS = computeMeanMotionRadS(
      this.orbitAltM,
      Math.max(1, finiteOr(config.bodyMuM3S2, EARTH_BODY.muM3S2)),
      Math.max(1_000, finiteOr(config.bodyRadiusM, EARTH_BODY.radiusM)),
    );
    this.portAxisSign = config.portAxisSign ?? -1;
    this.dryMassKg = Math.max(200, finiteOr(config.dryMassKg, 4_200));
    this.rcsPropellantCapacityKg = Math.max(0, finiteOr(config.rcsPropellantKg, 120));
    this.rcsIspS = Math.max(50, finiteOr(config.rcsIspS, 220));
    this.rcsMaxThrustN = Math.max(20, finiteOr(config.rcsMaxThrustN, 640));
    this.rcsMaxTorqueNm = Math.max(10, finiteOr(config.rcsMaxTorqueNm, 320));
    this.moiKgM2 = Math.max(50, finiteOr(config.moiKgM2, 2_200));
    this.rcsLeverArmM = Math.max(0.5, finiteOr(config.rcsLeverArmM, 2.0));
    this.corridorLengthM = Math.max(20, finiteOr(config.corridorLengthM, 150));
    this.corridorHalfAngleDeg = clamp(finiteOr(config.corridorHalfAngleDeg, 12), 2, 35);
    this.fixedDtSec = clamp(finiteOr(config.fixedDtSec, 0.01), 0.005, 1 / 60);
    this.avionicsTier = config.avionicsTier ?? 1;
    this.provenManualDockings = Math.max(0, Math.floor(finiteOr(config.provenManualDockings, 0)));
    this.allowAutoDockOverride = Boolean(config.allowAutoDockOverride);
    this.requestedMode = config.initialMode ?? 'manual-optical';

    const p0 = config.initialPosM ?? [18, this.portAxisSign * 120, -12];
    const v0 = config.initialVelMS ?? [0, 0, 0];
    const a0 = config.initialAttitudeErrDeg ?? [6, -5, 4];
    const w0 = config.initialAngularRateDegS ?? [0, 0, 0];
    this.s.set([p0[0], p0[1], p0[2], v0[0], v0[1], v0[2], a0[0], a0[1], a0[2], w0[0], w0[1], w0[2], this.rcsPropellantCapacityKg]);
    this.captureState = this.corridorMetrics().inCorridor ? 'corridor-aligned' : 'approach';
  }

  setMode(mode: DockingMode): DockingMode { this.requestedMode = mode; return this.getActiveMode(); }

  setAvionicsProgress(tier: AvionicsTier, provenManualDockings?: number, allowAutoDockOverride?: boolean): void {
    this.avionicsTier = tier;
    if (provenManualDockings !== undefined) this.provenManualDockings = Math.max(0, Math.floor(provenManualDockings));
    if (allowAutoDockOverride !== undefined) this.allowAutoDockOverride = allowAutoDockOverride;
  }

  getActiveMode(): DockingMode {
    return resolveDockingMode(this.requestedMode, this.avionicsTier, this.provenManualDockings, this.allowAutoDockOverride);
  }

  step(dtSec: number, input: DockingPilotInput = {}): DockingSnapshot {
    if (!Number.isFinite(dtSec) || dtSec <= 0) return this.getSnapshot();
    for (let rem = dtSec; rem > 1e-9;) {
      const h = Math.min(this.fixedDtSec, rem);
      this.stepSub(h, input);
      rem -= h;
    }
    return this.getSnapshot();
  }

  runAutoDock(maxTimeSec = 360, stepDtSec = 0.01): DockingSnapshot {
    this.setMode('auto-dock');
    const dt = clamp(stepDtSec, 0.005, 0.1);
    for (let t = 0; t < maxTimeSec && this.captureState !== 'hard-docked'; t += dt) {
      this.step(Math.min(dt, maxTimeSec - t));
    }
    return this.getSnapshot();
  }

  private corridorMetrics(): { axialM: number; lateralM: number; angleDeg: number; inCorridor: boolean } {
    const axialM = this.portAxisSign * this.s[1]!, lateralM = Math.hypot(this.s[0]!, this.s[2]!);
    const angleDeg = axialM > 0 ? Math.atan2(lateralM, axialM) * RAD_TO_DEG : 180;
    const inCorridor = axialM > 0 && axialM <= this.corridorLengthM
      && (angleDeg <= this.corridorHalfAngleDeg || lateralM < DOCKING_CAPTURE_ENVELOPE.maxLateralM);
    return { axialM, lateralM, angleDeg, inCorridor };
  }

  private stepSub(h: number, input: DockingPilotInput): void {
    this.simTimeSec += h;
    if (this.captureState === 'hard-docked') { this.lastRcsCmd = [0, 0, 0]; this.lastAttCmd = [0, 0, 0]; return; }
    if (this.captureState === 'soft-capture') { this.stepMagneticLatch(h); return; }
    if (this.bounceHoldSec > 0) this.bounceHoldSec = Math.max(0, this.bounceHoldSec - h);

    const prop = this.s[12]!, hasFuel = prop > 1e-6, mass = this.dryMassKg + prop;
    const aMax = hasFuel ? this.rcsMaxThrustN / mass : 0;
    const alphaMax = hasFuel ? (this.rcsMaxTorqueNm / this.moiKgM2) * RAD_TO_DEG : 0;
    const { rcsCmd, attCmd } = this.getActiveMode() === 'auto-dock'
      ? this.computeAutoDockCommand(aMax, alphaMax)
      : this.computeManualCommand(input, alphaMax);

    const [tx, ty, tz]: Vec3 = hasFuel
      ? [clamp(rcsCmd[0], -1, 1), clamp(rcsCmd[1], -1, 1), clamp(rcsCmd[2], -1, 1)] : [0, 0, 0];
    const [cp, cy, cr]: Vec3 = hasFuel
      ? [clamp(attCmd[0], -1, 1), clamp(attCmd[1], -1, 1), clamp(attCmd[2], -1, 1)] : [0, 0, 0];
    this.lastRcsCmd = [tx, ty, tz]; this.lastAttCmd = [cp, cy, cr];

    const ax = tx * aMax, ay = ty * aMax, az = tz * aMax;
    const ap = cp * alphaMax, ayaw = cy * alphaMax, ar = cr * alphaMax;
    const forceN = (Math.abs(tx) + Math.abs(ty) + Math.abs(tz)) * this.rcsMaxThrustN
      + ((Math.abs(cp) + Math.abs(cy) + Math.abs(cr)) * this.rcsMaxTorqueNm) / this.rcsLeverArmM;
    const mdot = hasFuel ? forceN / (this.rcsIspS * STANDARD_GRAVITY_MS2) : 0;

    const { s } = this;
    const [tmp, k1, k2, k3, k4] = this.rk as [Float64Array, Float64Array, Float64Array, Float64Array, Float64Array];
    const n = this.meanMotionRadS;
    const evalStage = (src: Float64Array, out: Float64Array) => derivCw6Dof(src, out, n, ax, ay, az, ap, ayaw, ar, mdot);
    evalStage(s, k1);
    for (let i = 0; i < STATE_LEN; i++) tmp[i] = s[i]! + 0.5 * h * k1[i]!;
    evalStage(tmp, k2);
    for (let i = 0; i < STATE_LEN; i++) tmp[i] = s[i]! + 0.5 * h * k2[i]!;
    evalStage(tmp, k3);
    for (let i = 0; i < STATE_LEN; i++) tmp[i] = s[i]! + h * k3[i]!;
    evalStage(tmp, k4);
    for (let i = 0; i < STATE_LEN; i++) s[i] = s[i]! + (h / 6) * (k1[i]! + 2 * k2[i]! + 2 * k3[i]! + k4[i]!);
    if (s[12]! < 0) s[12] = 0;

    this.rcsDeltaVUsedMS += Math.hypot(ax, ay, az) * h;
    this.evaluateContactAndCapture();
  }

  private computeManualCommand(input: DockingPilotInput, alphaMax: number): { rcsCmd: Vec3; attCmd: Vec3 } {
    const damp = input.attitudeDamping !== false && alphaMax > 0;
    const att = (cmd: number | undefined, rate: number) => {
      const c = clamp(finiteOr(cmd, 0), -1, 1);
      return Math.abs(c) > 1e-3 || !damp ? c : clamp((-1.4 * rate) / alphaMax, -0.5, 0.5);
    };
    return {
      rcsCmd: [clamp(finiteOr(input.tx, 0), -1, 1), clamp(finiteOr(input.ty, 0), -1, 1), clamp(finiteOr(input.tz, 0), -1, 1)],
      attCmd: [att(input.pitchCmd, this.s[9]!), att(input.yawCmd, this.s[10]!), att(input.rollCmd, this.s[11]!)],
    };
  }

  private computeAutoDockCommand(aMax: number, alphaMax: number): { rcsCmd: Vec3; attCmd: Vec3 } {
    if (aMax <= 0) return { rcsCmd: [0, 0, 0], attCmd: [0, 0, 0] };
    const s = this.s, n = this.meanMotionRadS, aSafe = 0.4 * aMax;
    const { axialM, lateralM, angleDeg } = this.corridorMetrics();
    const totalAtt = Math.hypot(s[6]!, s[7]!, s[8]!);
    const axCmd = 0.8 * (glideSpeed(s[0]!, 0.16, aSafe, 1.25) - s[3]!) - (3 * n * n * s[0]! + 2 * n * s[4]!);
    const azCmd = 0.8 * (glideSpeed(s[2]!, 0.16, aSafe, 1.25) - s[5]!) + n * n * s[2]!;

    let vyDes: number;
    if (axialM < 0) {
      vyDes = this.portAxisSign * glideSpeed(axialM - 16, 0.12, aSafe, 1.2);
    } else if (axialM < 14 && (lateralM > 0.35 || totalAtt > 3.5)) {
      vyDes = this.portAxisSign * glideSpeed(axialM - 12, 0.12, aSafe, 0.6);
    } else {
      const vTerm = 0.15, dPort = Math.max(0, axialM - 0.9);
      let vClose = Math.min(1.8, vTerm + 0.03 * dPort, Math.sqrt(vTerm * vTerm + 2 * aSafe * dPort));
      if (angleDeg > this.corridorHalfAngleDeg * 0.85 && axialM > 12) vClose *= 0.4;
      vyDes = -this.portAxisSign * vClose;
    }
    const ayCmd = 0.9 * (vyDes - s[4]!) + 2 * n * s[3]!;
    const attAxis = (err: number, rate: number) =>
      alphaMax > 0 ? clamp((1.6 * (glideSpeed(err, 0.7, 0.4 * alphaMax, 8.0) - rate)) / alphaMax, -1, 1) : 0;
    return {
      rcsCmd: [clamp(axCmd / aMax, -1, 1), clamp(ayCmd / aMax, -1, 1), clamp(azCmd / aMax, -1, 1)],
      attCmd: [attAxis(s[6]!, s[9]!), attAxis(s[7]!, s[10]!), attAxis(s[8]!, s[11]!)],
    };
  }

  private stepMagneticLatch(h: number): void {
    this.lastRcsCmd = [0, 0, 0]; this.lastAttCmd = [0, 0, 0];
    this.softCaptureProgress = Math.min(1, this.softCaptureProgress + h / DOCKING_CAPTURE_ENVELOPE.softCaptureDurationSec);
    const decay = Math.exp(-3.8 * h);
    for (let i = 0; i < 12; i++) this.s[i] = this.s[i]! * decay;
    if (this.softCaptureProgress >= 1) {
      for (let i = 0; i < 12; i++) this.s[i] = 0;
      this.captureState = 'hard-docked';
      if (this.getActiveMode() !== 'auto-dock') this.provenManualDockings += 1;
    }
  }

  private evaluateContactAndCapture(): void {
    const s = this.s, env = DOCKING_CAPTURE_ENVELOPE;
    const { axialM, lateralM, inCorridor } = this.corridorMetrics();
    const axialCloseMS = -this.portAxisSign * s[4]!, totalAtt = Math.hypot(s[6]!, s[7]!, s[8]!);

    if (axialM < env.maxAxialM && axialM > -1.0 && lateralM < env.hullContactRadiusM && axialCloseMS > env.bounceClosingMS) {
      const restitution = 0.65;
      this.lastBounceImpulseNs = (this.dryMassKg + s[12]!) * (1 + restitution) * axialCloseMS;
      this.bounceCount += 1; this.bounceHoldSec = 4.0; this.captureState = 'collision-bounce';
      this.impulseWarning = `Hard contact at ${axialCloseMS.toFixed(2)} m/s (> ${env.bounceClosingMS.toFixed(1)} m/s limit); elastic rebound`;
      s[1] = this.portAxisSign * (env.maxAxialM + 0.05);
      s[4] = this.portAxisSign * restitution * axialCloseMS;
      s[9] = s[9]! + clamp(s[0]! * 2.5, -6, 6);
      s[10] = s[10]! + clamp(-s[2]! * 2.5, -6, 6);
      return;
    }
    if (
      axialM >= -0.25 && axialM < env.maxAxialM && lateralM < env.maxLateralM
      && axialCloseMS >= env.minClosingMS && axialCloseMS <= env.maxClosingMS && totalAtt < env.maxAttitudeErrDeg
    ) {
      this.captureState = 'soft-capture'; this.softCaptureProgress = 0; this.impulseWarning = null;
      return;
    }
    if (axialM <= 0.15 && axialM > -1.0 && lateralM < env.hullContactRadiusM && axialCloseMS > 0.05) {
      s[1] = this.portAxisSign * 0.22; s[4] = this.portAxisSign * 0.35 * axialCloseMS;
    }
    if (this.captureState === 'collision-bounce' && (this.bounceHoldSec > 0 || axialM < 3.5)) return;
    this.captureState = inCorridor ? 'corridor-aligned' : 'approach';
  }

  getSnapshot(): DockingSnapshot {
    const s = this.s, propKg = s[12]!, massKg = this.dryMassKg + propKg;
    const x = s[0]!, y = s[1]!, z = s[2]!, vx = s[3]!, vy = s[4]!, vz = s[5]!;
    const p = s[6]!, yaw = s[7]!, r = s[8]!;
    const rangeM = Math.hypot(x, y, z), axialClosingRateMS = -this.portAxisSign * vy;
    const closingRateMS = rangeM > 1e-6 ? -(x * vx + y * vy + z * vz) / rangeM : axialClosingRateMS;
    const { axialM: axialDistanceM, lateralM: lateralErrorM, angleDeg: corridorAngleDeg, inCorridor } = this.corridorMetrics();
    const depth = Math.max(0.1, axialDistanceM), fov = DOCKING_CAPTURE_ENVELOPE.coasHalfFovDeg;
    const relPitchDeg = Math.atan2(-x, depth) * RAD_TO_DEG - p, relYawDeg = Math.atan2(this.portAxisSign * z, depth) * RAD_TO_DEG - yaw;
    const aMax = propKg > 1e-6 ? this.rcsMaxThrustN / massKg : 0;
    const stoppingDistanceM = axialClosingRateMS > 0
      ? (aMax > 0 ? (axialClosingRateMS * axialClosingRateMS) / (2 * aMax) : Number.POSITIVE_INFINITY) : 0;
    const brakingMargin = Number.isFinite(stoppingDistanceM)
      ? (axialDistanceM - stoppingDistanceM) / Math.max(1, Math.abs(axialDistanceM)) : -1;
    const mode = this.getActiveMode();
    const radarUnlocked = isDockingModeUnlocked('radar-corridor', this.avionicsTier, this.provenManualDockings);
    const autoDockUnlocked = isDockingModeUnlocked('auto-dock', this.avionicsTier, this.provenManualDockings, this.allowAutoDockOverride);
    const radarCorridorVisible = radarUnlocked && mode !== 'manual-optical';
    const veMS = this.rcsIspS * STANDARD_GRAVITY_MS2;

    return {
      simTimeSec: this.simTimeSec, orbitAltM: this.orbitAltM, meanMotionRadS: this.meanMotionRadS,
      portAxisSign: this.portAxisSign, relPosM: [x, y, z], relVelMS: [vx, vy, vz],
      attitudeErrDeg: [p, yaw, r], angularRateDegS: [s[9]!, s[10]!, s[11]!], totalAttitudeErrDeg: Math.hypot(p, yaw, r),
      rangeM, axialDistanceM, lateralErrorM, closingRateMS, axialClosingRateMS,
      reticleX: clamp(relYawDeg / fov, -1, 1), reticleY: clamp(relPitchDeg / fov, -1, 1),
      reticleInView: axialDistanceM > 0 && Math.abs(relYawDeg) <= fov && Math.abs(relPitchDeg) <= fov,
      rcsPropellantKg: propKg, rcsPropellantCapacityKg: this.rcsPropellantCapacityKg,
      rcsDeltaVUsedMS: this.rcsDeltaVUsedMS, rcsDeltaVRemainingMS: propKg > 0 ? veMS * Math.log(massKg / this.dryMassKg) : 0,
      massKg, rcsCommand: this.lastRcsCmd, attitudeCommand: this.lastAttCmd,
      avionicsTier: this.avionicsTier, provenManualDockings: this.provenManualDockings,
      mode, requestedMode: this.requestedMode, radarUnlocked, autoDockUnlocked, radarCorridorVisible,
      inCorridor, corridorAngleDeg, stoppingDistanceM, brakingMargin,
      radarGuidance: radarCorridorVisible ? { inCorridor, corridorAngleDeg, stoppingDistanceM, brakingMargin } : null,
      captureState: this.captureState, softCaptureProgress: this.softCaptureProgress,
      bounceCount: this.bounceCount, lastBounceImpulseNs: this.lastBounceImpulseNs, impulseWarning: this.impulseWarning,
    };
  }
}

export function createOrbitalDockingSim(config?: DockingSimConfig): OrbitalDockingSim { return new OrbitalDockingSim(config); }
