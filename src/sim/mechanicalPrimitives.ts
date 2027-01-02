import { partStage, stageCount, type PartBlueprint, type VesselBlueprint } from '../contracts/hardware.ts';
import type { Vec3Tuple } from '../contracts/world.ts';
import { cross3, DEG_TO_RAD, RAD_TO_DEG } from './coords.ts';
import { massProperties } from './geometry.ts';

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
const moveToward = (cur: number, dst: number, maxDelta: number) =>
  Math.abs(dst - cur) <= maxDelta ? dst : cur + Math.sign(dst - cur) * maxDelta;

// 1. Deterministic Lockable Mechanical Joints
export type MechanicalJointKind = 'hinge' | 'piston' | 'rotor' | 'canadarm-axis';
export type JointStallReason = 'none' | 'overload' | 'insufficient-power';

export interface MechanicalJointSpec {
  readonly id: string; readonly name: string; readonly kind: MechanicalJointKind;
  readonly minValue: number; readonly maxValue: number; readonly maxRate: number;
  readonly maxAccel?: number; readonly maxLoad: number; readonly efficiency?: number;
  readonly noLoadPowerW?: number; readonly continuous?: boolean; readonly tolerance?: number;
}

export interface MechanicalJointState {
  readonly id: string; readonly value: number; readonly velocity: number;
  readonly targetValue: number; readonly targetRate?: number; readonly locked: boolean;
  readonly stalled: boolean; readonly stallReason: JointStallReason;
  readonly powerDrawW: number; readonly energyConsumedJ: number; readonly atTarget: boolean;
}

export interface MechanicalJointStepInput {
  readonly externalLoad: number; readonly availablePowerW: number;
  readonly targetValue?: number; readonly targetRate?: number; readonly locked?: boolean;
}

export function createMechanicalJointState(
  spec: MechanicalJointSpec, initialValue = 0, locked = true,
): MechanicalJointState {
  const value = spec.kind === 'rotor' && spec.continuous
    ? initialValue : clamp(initialValue, spec.minValue, spec.maxValue);
  return {
    id: spec.id, value, velocity: 0, targetValue: value, locked,
    stalled: false, stallReason: 'none', powerDrawW: 0, energyConsumedJ: 0, atTarget: true,
  };
}

export function stepMechanicalJoint(
  spec: MechanicalJointSpec, state: MechanicalJointState, input: MechanicalJointStepInput, dtSec: number,
): MechanicalJointState {
  const locked = input.locked ?? state.locked;
  const unbounded = spec.kind === 'rotor' && spec.continuous === true;
  const safeDt = Number.isFinite(dtSec) ? dtSec : 0;
  const rawTarget = input.targetValue !== undefined && Number.isFinite(input.targetValue)
    ? input.targetValue : state.targetValue;
  const targetValue = unbounded ? rawTarget : clamp(rawTarget, spec.minValue, spec.maxValue);
  const targetRate = input.targetRate !== undefined
    ? (Number.isFinite(input.targetRate) ? input.targetRate : state.targetRate)
    : state.targetRate;
  const tol = spec.tolerance ?? (spec.kind === 'canadarm-axis' ? 1e-4 : 1e-3);
  const velMode = spec.kind === 'rotor' && targetRate !== undefined;

  if (locked || safeDt <= 0) {
    return {
      ...state, targetValue, targetRate, locked, velocity: 0, stalled: false, stallReason: 'none', powerDrawW: 0,
      atTarget: velMode ? Math.abs(targetRate) <= tol : Math.abs(targetValue - state.value) <= tol,
    };
  }

  const absLoad = Number.isFinite(input.externalLoad) ? Math.abs(input.externalLoad) : Infinity;
  const availPowerW = Number.isFinite(input.availablePowerW) ? Math.max(0, input.availablePowerW) : 0;
  const eff = clamp(spec.efficiency ?? 0.78, 0.05, 1);
  const noLoadW = Math.max(0, spec.noLoadPowerW ?? 12);
  const maxAccel = Math.max(1e-6, spec.maxAccel ?? spec.maxRate * 4);
  const rateToSI = spec.kind === 'piston' ? 1 : DEG_TO_RAD;
  const stall = (stallReason: JointStallReason): MechanicalJointState => ({
    ...state, targetValue, targetRate, locked: false, velocity: 0,
    stalled: true, stallReason, powerDrawW: 0, atTarget: false,
  });
  if (absLoad > spec.maxLoad) return stall('overload');

  let nextVel = 0, nextValue = state.value, atTarget = false, requiredPowerW = 0;
  if (velMode) {
    const desiredVel = clamp(targetRate, -spec.maxRate, spec.maxRate);
    nextVel = moveToward(state.velocity, desiredVel, maxAccel * safeDt);
    const speedSI = Math.abs(nextVel) * rateToSI;
    if (speedSI > 1e-9 || absLoad > 0) {
      requiredPowerW = (speedSI > 1e-9 ? noLoadW : 0)
        + (absLoad * Math.max(speedSI, 0.02 * spec.maxRate * rateToSI)) / eff;
    }
    const rawNext = state.value + nextVel * safeDt;
    nextValue = unbounded ? rawNext : clamp(rawNext, spec.minValue, spec.maxValue);
    atTarget = Math.abs(nextVel - desiredVel) <= tol;
  } else {
    const error = targetValue - state.value;
    if (Math.abs(error) <= tol && Math.abs(state.velocity) <= maxAccel * safeDt) {
      nextValue = targetValue;
      atTarget = true;
      if (absLoad > 0) requiredPowerW = (absLoad * 0.02 * spec.maxRate * rateToSI) / eff;
    } else {
      const desiredSpeed = Math.min(spec.maxRate, Math.sqrt(2 * maxAccel * Math.abs(error)), Math.abs(error) / safeDt);
      nextVel = moveToward(state.velocity, Math.sign(error) * desiredSpeed, maxAccel * safeDt);
      if (Math.sign(nextVel) === Math.sign(error) && Math.abs(nextVel * safeDt) > Math.abs(error)) nextVel = error / safeDt;
      requiredPowerW = noLoadW + (absLoad * Math.abs(nextVel) * rateToSI) / eff;
      const rawNext = state.value + nextVel * safeDt;
      nextValue = unbounded ? rawNext : clamp(rawNext, spec.minValue, spec.maxValue);
      if (Math.abs(nextValue - targetValue) <= tol) { nextValue = targetValue; nextVel = 0; atTarget = true; }
    }
  }

  if (requiredPowerW > availPowerW + 1e-9) return stall('insufficient-power');
  return {
    ...state, value: nextValue, velocity: nextVel, targetValue, targetRate, locked: false,
    stalled: false, stallReason: 'none', powerDrawW: requiredPowerW,
    energyConsumedJ: state.energyConsumedJ + requiredPowerW * safeDt, atTarget,
  };
}

// 2. Full-Burn Asymmetric CoM vs. CoT Envelope Sweeper
export interface EngineCantAngles { readonly pitchDeg?: number; readonly yawDeg?: number; }

export interface BurnEnvelopeSweepOptions {
  readonly stage?: number; readonly sampleCount?: number;
  readonly ambientMode?: 'vacuum' | 'sea-level' | 'ascent-blend';
  readonly engineCantDeg?: Readonly<Record<string, EngineCantAngles>>;
  readonly engineThrottle?: Readonly<Record<string, number>>;
  readonly activeEngineIds?: readonly string[];
}

export interface BurnEnvelopeSample {
  readonly fillFraction: number; readonly massKg: number; readonly comBodyM: Vec3Tuple;
  readonly inertiaKgM2: Vec3Tuple; readonly cotBodyM: Vec3Tuple; readonly netThrustBodyN: Vec3Tuple;
  readonly totalThrustN: number; readonly comCotLateralOffsetM: number;
  readonly requiredPitchGimbalDeg: number; readonly requiredYawGimbalDeg: number;
  readonly requiredGimbalDeg: number; readonly availableGimbalDeg: number; readonly gimbalMarginDeg: number;
  readonly residualTorqueNm: Vec3Tuple; readonly pitchTorqueMarginNm: number;
  readonly yawTorqueMarginNm: number; readonly controllable: boolean;
}

export interface BurnEnvelopeReport {
  readonly stage: number; readonly samples: readonly BurnEnvelopeSample[];
  readonly maxRequiredGimbalDeg: number; readonly maxAvailableGimbalDeg: number;
  readonly controllableAcrossFullBurn: boolean; readonly worstFillFraction: number;
  readonly comShiftM: number; readonly comShiftBodyM: Vec3Tuple; readonly dryStaticMarginNote: string;
}

interface ActiveEngineGeom {
  readonly hingeBodyM: Vec3Tuple; readonly thrustN: number;
  readonly cantPitchRad: number; readonly cantYawRad: number; readonly gimbalRangeRad: number;
}

const thrustDir = (p: number, y: number): Vec3Tuple => [Math.sin(y), -Math.sin(p) * Math.cos(y), Math.cos(p) * Math.cos(y)];

function engineTorque(e: ActiveEngineGeom, com: Vec3Tuple, ep: number, ey: number): Vec3Tuple {
  const u = thrustDir(e.cantPitchRad + ep, e.cantYawRad + ey);
  return cross3(
    [e.hingeBodyM[0] - com[0], e.hingeBodyM[1] - com[1], e.hingeBodyM[2] - com[2]],
    [e.thrustN * u[0], e.thrustN * u[1], e.thrustN * u[2]],
  );
}

function stackTorque(
  engines: readonly ActiveEngineGeom[], com: Vec3Tuple, dp: number, dy: number, mode: 'gimballed-only' | 'all' | 'clamped',
): Vec3Tuple {
  let tx = 0, ty = 0, tz = 0;
  const reqMag = Math.hypot(dp, dy);
  for (const e of engines) {
    let ep = 0, ey = 0;
    if (mode === 'all' || (mode === 'gimballed-only' && e.gimbalRangeRad > 0)) { ep = dp; ey = dy; }
    else if (mode === 'clamped' && e.gimbalRangeRad > 0) {
      const s = reqMag > e.gimbalRangeRad && reqMag > 1e-12 ? e.gimbalRangeRad / reqMag : 1;
      ep = dp * s; ey = dy * s;
    }
    const [cx, cy, cz] = engineTorque(e, com, ep, ey);
    tx += cx; ty += cy; tz += cz;
  }
  return [tx, ty, tz];
}

function solveTrimGimbalRad(engines: readonly ActiveEngineGeom[], com: Vec3Tuple, hasGimbal: boolean) {
  const mode = hasGimbal ? 'gimballed-only' : 'all';
  const lim = 60 * DEG_TO_RAD, eps = 1e-5;
  let dp = 0, dy = 0;
  for (let i = 0; i < 8; i++) {
    const [tx, ty] = stackTorque(engines, com, dp, dy, mode);
    if (Math.hypot(tx, ty) < 1e-4) break;
    const [txP, tyP] = stackTorque(engines, com, dp + eps, dy, mode);
    const [txY, tyY] = stackTorque(engines, com, dp, dy + eps, mode);
    const j00 = (txP - tx) / eps, j10 = (tyP - ty) / eps, j01 = (txY - tx) / eps, j11 = (tyY - ty) / eps;
    const det = j00 * j11 - j01 * j10;
    if (Math.abs(det) < 1e-9) break;
    const sp = clamp(-(j11 * tx - j01 * ty) / det, -0.35, 0.35);
    const sy = clamp(-(-j10 * tx + j00 * ty) / det, -0.35, 0.35);
    dp = clamp(dp + sp, -lim, lim);
    dy = clamp(dy + sy, -lim, lim);
    if (Math.hypot(sp, sy) < 1e-7) break;
  }
  return { pitchRad: dp, yawRad: dy };
}

function axisTorqueMargin(
  engines: readonly ActiveEngineGeom[], com: Vec3Tuple, trimP: number, trimY: number, axis: 'pitch' | 'yaw',
): number {
  const reqMag = Math.hypot(trimP, trimY);
  const evalEnd = (sign: 1 | -1): number => {
    let sum = 0;
    for (const e of engines) {
      let ep = 0, ey = 0;
      const r = e.gimbalRangeRad;
      if (r > 0) {
        const s = reqMag > r && reqMag > 1e-12 ? r / reqMag : 1;
        if (axis === 'pitch') { ey = trimY * s; ep = sign * Math.sqrt(Math.max(0, r * r - ey * ey)); }
        else { ep = trimP * s; ey = sign * Math.sqrt(Math.max(0, r * r - ep * ep)); }
      }
      const [cx, cy] = engineTorque(e, com, ep, ey);
      sum += axis === 'pitch' ? cx : cy;
    }
    return sum;
  };
  const a = evalEnd(1), b = evalEnd(-1), w = Math.min(Math.abs(a), Math.abs(b));
  return w < 1e-4 ? 0 : a * b < 0 ? w : -w;
}

export function sweepBurnEnvelope(
  blueprint: VesselBlueprint, options: BurnEnvelopeSweepOptions = {},
): BurnEnvelopeReport {
  const totalStages = stageCount(blueprint);
  const stage = clamp(Math.round(options.stage ?? 1), 1, totalStages);
  const count = Math.max(2, Math.round(options.sampleCount ?? 11));
  const mode = options.ambientMode ?? 'vacuum';
  const flying = blueprint.parts.filter((p) => partStage(p, totalStages) >= stage);
  const vehicle: VesselBlueprint = flying.length === blueprint.parts.length ? blueprint : { ...blueprint, parts: flying };
  const idSet = options.activeEngineIds ? new Set(options.activeEngineIds) : undefined;
  const engParts: readonly PartBlueprint[] = flying.filter(
    (p) => p.engine !== undefined && (idSet ? idSet.has(p.id) : partStage(p, totalStages) === stage),
  );

  const samples: BurnEnvelopeSample[] = [];
  for (let i = 0; i < count; i++) {
    const fill = 1 - i / (count - 1);
    const props = massProperties(vehicle, (p) => (partStage(p, totalStages) === stage ? fill : 1));
    const engines: ActiveEngineGeom[] = [];
    let tSum = 0, cotX = 0, cotY = 0, cotZ = 0, fx = 0, fy = 0, fz = 0, gSum = 0, gTSum = 0;
    for (const p of engParts) {
      const eng = p.engine!;
      const throttle = clamp(options.engineThrottle?.[p.id] ?? 1, 0, 1);
      const base = mode === 'sea-level' ? eng.maxThrustSLN
        : mode === 'ascent-blend' ? eng.maxThrustSLN * fill + eng.maxThrustVacN * (1 - fill) : eng.maxThrustVacN;
      const thrustN = Math.max(0, base * throttle);
      if (thrustN <= 0) continue;
      const cant = options.engineCantDeg?.[p.id];
      const cantPitchRad = (cant?.pitchDeg ?? 0) * DEG_TO_RAD, cantYawRad = (cant?.yawDeg ?? 0) * DEG_TO_RAD;
      const gDeg = Math.max(0, eng.gimbalRangeDeg ?? 0);
      const hinge: Vec3Tuple = [p.offsetBodyM[0], p.offsetBodyM[1], p.offsetBodyM[2] + p.lengthM / 2];
      engines.push({ hingeBodyM: hinge, thrustN, cantPitchRad, cantYawRad, gimbalRangeRad: gDeg * DEG_TO_RAD });
      const u = thrustDir(cantPitchRad, cantYawRad);
      tSum += thrustN; cotX += thrustN * hinge[0]; cotY += thrustN * hinge[1]; cotZ += thrustN * hinge[2];
      fx += thrustN * u[0]; fy += thrustN * u[1]; fz += thrustN * u[2];
      if (gDeg > 0) { gSum += thrustN * gDeg; gTSum += thrustN; }
    }

    const cotBodyM: Vec3Tuple = tSum > 0 ? [cotX / tSum, cotY / tSum, cotZ / tSum] : props.center;
    const availableGimbalDeg = gTSum > 0 ? gSum / gTSum : 0;
    const trim = engines.length > 0 ? solveTrimGimbalRad(engines, props.center, gTSum > 0) : { pitchRad: 0, yawRad: 0 };
    const reqP = trim.pitchRad * RAD_TO_DEG, reqY = trim.yawRad * RAD_TO_DEG, reqDeg = Math.hypot(reqP, reqY);
    const residualTorqueNm: Vec3Tuple = engines.length > 0 ? stackTorque(engines, props.center, trim.pitchRad, trim.yawRad, 'clamped') : [0, 0, 0];
    const pitchTorqueMarginNm = engines.length > 0 ? axisTorqueMargin(engines, props.center, trim.pitchRad, trim.yawRad, 'pitch') : 0;
    const yawTorqueMarginNm = engines.length > 0 ? axisTorqueMargin(engines, props.center, trim.pitchRad, trim.yawRad, 'yaw') : 0;
    const gimbalMarginDeg = availableGimbalDeg - reqDeg;

    samples.push({
      fillFraction: fill, massKg: props.massKg, comBodyM: props.center, inertiaKgM2: props.inertia,
      cotBodyM, netThrustBodyN: [fx, fy, fz], totalThrustN: Math.hypot(fx, fy, fz),
      comCotLateralOffsetM: Math.hypot(props.center[0] - cotBodyM[0], props.center[1] - cotBodyM[1]),
      requiredPitchGimbalDeg: reqP, requiredYawGimbalDeg: reqY, requiredGimbalDeg: reqDeg,
      availableGimbalDeg, gimbalMarginDeg, residualTorqueNm, pitchTorqueMarginNm, yawTorqueMarginNm,
      controllable: engines.length > 0 && gimbalMarginDeg >= -1e-6 && pitchTorqueMarginNm >= -1e-2 && yawTorqueMarginNm >= -1e-2,
    });
  }

  let worst = samples[0]!;
  for (const s of samples) if (s.requiredGimbalDeg > worst.requiredGimbalDeg) worst = s;
  const wet = samples[0]!.comBodyM, dry = samples[samples.length - 1]!;
  const comShiftBodyM: Vec3Tuple = [dry.comBodyM[0] - wet[0], dry.comBodyM[1] - wet[1], dry.comBodyM[2] - wet[2]];
  const comShiftM = Math.hypot(comShiftBodyM[0], comShiftBodyM[1], comShiftBodyM[2]);
  const controllableAcrossFullBurn = samples.every((s) => s.controllable);
  const dir = Math.abs(comShiftBodyM[2]) < 0.01 ? 'neutral' : comShiftBodyM[2] > 0 ? 'forward' : 'aft';
  const lat = Math.hypot(comShiftBodyM[0], comShiftBodyM[1]);
  const hasActiveEngine = samples.some((s) => s.totalThrustN > 0);
  const dryStaticMarginNote = !hasActiveEngine
    ? 'No active engine on this stage'
    : controllableAcrossFullBurn
      ? `Dry CoM shifts ${Math.abs(comShiftBodyM[2]).toFixed(2)} m ${dir} (${lat.toFixed(2)} m lateral); full burn inside TVC authority (${dry.gimbalMarginDeg.toFixed(2)}° dry margin).`
      : `Dry CoM shifts ${Math.abs(comShiftBodyM[2]).toFixed(2)} m ${dir} (${lat.toFixed(2)} m lateral); TVC saturated at ${Math.round(worst.fillFraction * 100)}% fill (needs ${worst.requiredGimbalDeg.toFixed(2)}° vs ${worst.availableGimbalDeg.toFixed(2)}° available).`;

  return {
    stage, samples, maxRequiredGimbalDeg: worst.requiredGimbalDeg,
    maxAvailableGimbalDeg: Math.max(...samples.map((s) => s.availableGimbalDeg)),
    controllableAcrossFullBurn, worstFillFraction: worst.fillFraction, comShiftM, comShiftBodyM, dryStaticMarginNote,
  };
}

// 3. Programmable Timeline Sequencer
export type SequencerChannelId = 'throttle' | 'gimbal-trim-deg' | `joint:${string}`;
export type SequencerInterpolation = 'linear' | 'smoothstep' | 'step';
export type SequencerEventKind = 'stage' | 'unlatch' | 'abort-les';

export interface SequencerKeyframe { readonly timeSec: number; readonly value: number; readonly interp?: SequencerInterpolation; }
export interface SequencerTrack { readonly channel: SequencerChannelId; readonly defaultInterp?: SequencerInterpolation; readonly keyframes: readonly SequencerKeyframe[]; }
export interface SequencerEvent { readonly timeSec: number; readonly kind: SequencerEventKind; readonly targetId?: string; readonly label?: string; }
export interface SequencerProgram {
  readonly id: string; readonly name: string; readonly description: string; readonly durationSec: number;
  readonly tracks: readonly SequencerTrack[]; readonly events: readonly SequencerEvent[];
}
export interface SequencerEvaluation {
  readonly timeSec: number; readonly values: Readonly<Record<string, number>>; readonly throttle?: number;
  readonly gimbalTrimDeg?: number; readonly jointTargets: Readonly<Record<string, number>>;
  readonly elapsedEvents: readonly SequencerEvent[]; readonly triggeredEvents: readonly SequencerEvent[]; readonly completed: boolean;
}

function sampleTrack(track: SequencerTrack, timeSec: number): number | undefined {
  const kfs = track.keyframes;
  if (kfs.length === 0) return undefined;
  const sorted = kfs.some((k, i) => i > 0 && k.timeSec < kfs[i - 1]!.timeSec) ? [...kfs].sort((a, b) => a.timeSec - b.timeSec) : kfs;
  if (timeSec <= sorted[0]!.timeSec) return sorted[0]!.value;
  const last = sorted[sorted.length - 1]!;
  if (timeSec >= last.timeSec) return last.value;
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i]!, b = sorted[i + 1]!;
    if (timeSec > b.timeSec) continue;
    const span = b.timeSec - a.timeSec;
    if (span <= 0) return b.value;
    const u = clamp((timeSec - a.timeSec) / span, 0, 1);
    const mode = a.interp ?? track.defaultInterp ?? 'linear';
    if (mode === 'step') return a.value;
    return a.value + (b.value - a.value) * (mode === 'smoothstep' ? u * u * (3 - 2 * u) : u);
  }
  return last.value;
}

export function evaluateSequencerAtTime(program: SequencerProgram, timeSec: number, prevTimeSec?: number): SequencerEvaluation {
  const values: Record<string, number> = {};
  const jointTargets: Record<string, number> = {};
  for (const track of program.tracks) {
    const val = sampleTrack(track, timeSec);
    if (val === undefined) continue;
    values[track.channel] = val;
    if (track.channel.startsWith('joint:')) jointTargets[track.channel.slice(6)] = val;
  }
  const events = [...program.events].sort((a, b) => a.timeSec - b.timeSec);
  const elapsedEvents = events.filter((e) => e.timeSec <= timeSec + 1e-9);
  const triggeredEvents = prevTimeSec !== undefined
    ? prevTimeSec <= timeSec ? events.filter((e) => e.timeSec > prevTimeSec && e.timeSec <= timeSec) : []
    : events.filter((e) => Math.abs(e.timeSec - timeSec) <= 1e-9);
  return {
    timeSec, values, throttle: values['throttle'], gimbalTrimDeg: values['gimbal-trim-deg'],
    jointTargets, elapsedEvents, triggeredEvents, completed: timeSec >= program.durationSec,
  };
}

export const SHUTTLE_MAX_Q_BUCKET_PROGRAM: SequencerProgram = {
  id: 'shuttle-max-q-bucket',
  name: 'Shuttle Ascent Max-Q Bucket & Payload Bay Deployment',
  description: 'Throttles down through Max-Q (T+35..58s), ramps back up to MECO, and opens payload bay doors.',
  durationSec: 580,
  tracks: [
    {
      channel: 'throttle', defaultInterp: 'smoothstep',
      keyframes: [
        { timeSec: 0, value: 1.0 }, { timeSec: 30, value: 1.0 }, { timeSec: 35, value: 0.72 },
        { timeSec: 58, value: 0.72 }, { timeSec: 64, value: 1.0 }, { timeSec: 480, value: 1.0 }, { timeSec: 485, value: 0.0 },
      ],
    },
    {
      channel: 'gimbal-trim-deg', defaultInterp: 'linear',
      keyframes: [
        { timeSec: 0, value: 2.5 }, { timeSec: 125, value: 4.0 }, { timeSec: 128, value: -1.5 },
        { timeSec: 480, value: -4.5 }, { timeSec: 485, value: 0.0 },
      ],
    },
    {
      channel: 'joint:cargo-bay-port', defaultInterp: 'smoothstep',
      keyframes: [{ timeSec: 0, value: 0 }, { timeSec: 510, value: 0 }, { timeSec: 570, value: 175 }],
    },
    {
      channel: 'joint:cargo-bay-starboard', defaultInterp: 'smoothstep',
      keyframes: [{ timeSec: 0, value: 0 }, { timeSec: 510, value: 0 }, { timeSec: 570, value: 175 }],
    },
  ],
  events: [
    { timeSec: 126, kind: 'stage', targetId: 'srb-pair', label: 'SRB Separation' },
    { timeSec: 495, kind: 'unlatch', targetId: 'external-tank', label: 'External Tank Unlatch' },
    { timeSec: 508, kind: 'unlatch', targetId: 'cargo-bay-latches', label: 'Cargo Bay Unlatch' },
  ],
};
