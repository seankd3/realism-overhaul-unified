import type { GuidanceMode, GuidanceTarget, IAeroSolver, SimCommand } from '../contracts/sim.ts';
import type { Vec3Tuple } from '../contracts/world.ts';
import type { LocalSurfaceFrame } from './contact.ts';
import { DEG_TO_RAD, dot3, normalize3, rotateVecByQuat, rotateVecByQuatInverse, type Quat } from './coords.ts';
import { timeToGo, type StageBurn } from './staging.ts';

export const DEFAULT_GUIDANCE_TARGET: GuidanceTarget = { orbitAltitudeM: 200_000, headingDeg: 90 };

/** Steering and ascent constants shared by every vehicle the computer flies. */
const ATTITUDE_GAIN = 0.8;
const RATE_GAIN = 3;
const MAX_RATE_RAD_S = 5 * DEG_TO_RAD;
const KICK_SPEED_MS = 60;
const TURN_END_ALT_M = 60_000;
const TURN_END_ELEVATION = 18 * DEG_TO_RAD;
const CLOSED_LOOP_ALT_M = 40_000;
const FREEZE_TGO_SEC = 8;
const MAX_CLIMB_SIN = 0.75;
const SENSIBLE_ATMOSPHERE_M = 40_000;

export interface GuidanceInput {
  readonly frame: Pick<LocalSurfaceFrame, 'posEci' | 'velEci' | 'velRelEci' | 'basis' | 'altM'>;
  readonly quatEci: Quat;
  readonly omegaBody: Vec3Tuple;
  readonly dynamicPressurePa: number;
  readonly muM3S2: number;
  readonly radiusM: number;
  /** Body angular acceleration from full pitch and full yaw commands. */
  readonly authority: { readonly pitch: Vec3Tuple; readonly yaw: Vec3Tuple };
  /** Full vacuum thrust of the active engine over current mass. */
  readonly thrustAccelMS2: number;
  readonly stage: number;
  readonly totalStages: number;
  readonly stagePropellantKg: number;
  readonly burns: readonly StageBurn[];
}

export type GuidanceOutput = Pick<SimCommand, 'pitch' | 'yaw' | 'roll'> & Partial<Pick<SimCommand, 'throttle'>> & {
  readonly separate?: boolean;
};

const scale = (v: Vec3Tuple, s: number): Vec3Tuple => [v[0] * s, v[1] * s, v[2] * s];
const add = (a: Vec3Tuple, b: Vec3Tuple): Vec3Tuple => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export interface AeroAuthorityProbe {
  readonly airspeedMS: number;
  readonly alphaRad: number;
  readonly betaRad: number;
  readonly mach: number;
  readonly densityKgM3: number;
  readonly speedOfSoundMS: number;
  readonly centerOfMassBodyM: Vec3Tuple;
  readonly omegaBodyRadS: Vec3Tuple;
}

/** Combine TVC gimbal authority with aerodynamic control-surface authority. */
export function combinedAuthority(
  gimbal: { readonly pitch: Vec3Tuple; readonly yaw: Vec3Tuple },
  inertia: Vec3Tuple,
  aeroSolver: IAeroSolver,
  probe: AeroAuthorityProbe,
): { readonly pitch: Vec3Tuple; readonly yaw: Vec3Tuple } {
  const q = 0.5 * probe.densityKgM3 * probe.airspeedMS * probe.airspeedMS;
  if (q <= 1) return gimbal;
  const base = { ...probe, rollCmd: 0 };
  const a0 = aeroSolver.computeAero({ ...base, pitchCmd: 0, yawCmd: 0 });
  const ap = aeroSolver.computeAero({ ...base, pitchCmd: 1, yawCmd: 0 });
  const ay = aeroSolver.computeAero({ ...base, pitchCmd: 0, yawCmd: 1 });
  return {
    pitch: [
      gimbal.pitch[0] - (ap.pitchMomentNm - a0.pitchMomentNm) / inertia[0],
      gimbal.pitch[1] - (ap.yawMomentNm - a0.yawMomentNm) / inertia[1],
      gimbal.pitch[2] + (ap.rollMomentNm - a0.rollMomentNm) / inertia[2],
    ],
    yaw: [
      gimbal.yaw[0] - (ay.pitchMomentNm - a0.pitchMomentNm) / inertia[0],
      gimbal.yaw[1] - (ay.yawMomentNm - a0.yawMomentNm) / inertia[1],
      gimbal.yaw[2] + (ay.rollMomentNm - a0.rollMomentNm) / inertia[2],
    ],
  };
}

/** Turn the nose toward an inertial direction: a rate-limited attitude loop over
 * a rate loop, solved for the pitch and yaw commands the vehicle can actually apply. */
export function steer(direction: Vec3Tuple, input: GuidanceInput): GuidanceOutput {
  const d = normalize3(rotateVecByQuatInverse(direction, input.quatEci));
  const lateral = Math.hypot(d[0], d[1]);
  const angle = Math.atan2(lateral, d[2]);
  const axis: [number, number] = lateral > 1e-12 ? [-d[1] / lateral, d[0] / lateral] : [0, 0];
  const rate = Math.min(MAX_RATE_RAD_S, ATTITUDE_GAIN * angle);
  const ax = RATE_GAIN * (axis[0] * rate - input.omegaBody[0]);
  const ay = RATE_GAIN * (axis[1] * rate - input.omegaBody[1]);
  const { pitch: p, yaw: y } = input.authority;
  const det = p[0] * y[1] - p[1] * y[0];
  if (Math.abs(det) < 1e-12) return { pitch: 0, yaw: 0, roll: 0 };
  return {
    pitch: clamp((ax * y[1] - ay * y[0]) / det, -1, 1),
    yaw: clamp((p[0] * ay - p[1] * ax) / det, -1, 1),
    roll: 0,
  };
}

function nose(input: GuidanceInput): Vec3Tuple {
  return rotateVecByQuat([0, 0, 1], input.quatEci);
}

/** Surface prograde inside the sensible atmosphere, orbital prograde above it. */
export function prograde(input: GuidanceInput): Vec3Tuple {
  const { velRelEci, velEci, altM, basis } = input.frame;
  const v = altM < SENSIBLE_ATMOSPHERE_M ? velRelEci : velEci;
  return Math.hypot(...v) > 1 ? normalize3(v) : [...basis.up];
}

/** Open-loop gravity turn: vertical rise, a kick at low speed, then flight-path
 * elevation scheduled on altitude and held near the relative wind while air loads are high. */
export function pitchProgram(target: GuidanceTarget, input: GuidanceInput): Vec3Tuple {
  const { basis, altM, velRelEci } = input.frame;
  const up: Vec3Tuple = [...basis.up];
  if (Math.hypot(...velRelEci) < KICK_SPEED_MS) return up;
  const heading = target.headingDeg * DEG_TO_RAD;
  const horizontal = add(scale([...basis.east], Math.sin(heading)), scale([...basis.north], Math.cos(heading)));
  const f = clamp(altM / TURN_END_ALT_M, 0, 1);
  const elevation = Math.PI / 2 - (Math.PI / 2 - TURN_END_ELEVATION) * Math.sqrt(f);
  const scheduled = add(scale(up, Math.sin(elevation)), scale(horizontal, Math.cos(elevation)));
  const wind = normalize3(velRelEci);
  const limit = clamp(15 * DEG_TO_RAD * 3000 / Math.max(1, input.dynamicPressurePa), 2 * DEG_TO_RAD, 15 * DEG_TO_RAD);
  const alpha = Math.acos(clamp(dot3(scheduled, wind), -1, 1));
  if (alpha <= limit) return scheduled;
  const t = limit / alpha;
  return normalize3(add(scale(wind, 1 - t), scale(scheduled, t)));
}

/** The flight computer. It holds only what a mode needs to remember between steps. */
export class FlightComputer {
  private mode: GuidanceMode = 'manual';
  private hold?: Vec3Tuple;
  private closedLoop = false;
  private inserted = false;
  private frozenClimb?: number;

  get orbitInserted(): boolean { return this.inserted; }

  reset(): void { this.engage('manual'); }

  update(mode: GuidanceMode, target: GuidanceTarget, input: GuidanceInput): GuidanceOutput | undefined {
    if (mode !== this.mode) this.engage(mode);
    switch (mode) {
      case 'manual': return undefined;
      case 'attitude-hold': return steer(this.hold ??= nose(input), input);
      case 'prograde': return steer(prograde(input), input);
      case 'pitch-program': return steer(pitchProgram(target, input), input);
      case 'orbital-pvg': return this.orbital(target, input);
    }
  }

  private engage(mode: GuidanceMode): void {
    this.mode = mode;
    this.hold = undefined;
    this.closedLoop = false;
    this.inserted = false;
    this.frozenClimb = undefined;
  }

  /** Open-loop through the dense atmosphere, then closed-loop to a circular
   * orbit: radial acceleration drives altitude and vertical speed to the target
   * together at burnout, horizontal thrust supplies the rest, and the engine cuts
   * off when the orbit's energy reaches the target's. */
  private orbital(target: GuidanceTarget, input: GuidanceInput): GuidanceOutput {
    if (this.inserted) return { ...steer(prograde(input), input), throttle: 0 };
    const separate = input.stagePropellantKg <= 0 && input.stage < input.totalStages;
    this.closedLoop ||= input.frame.altM > CLOSED_LOOP_ALT_M;
    if (!this.closedLoop) return { ...steer(pitchProgram(target, input), input), throttle: 1, separate };

    const { posEci, velEci } = input.frame;
    const mu = input.muM3S2, r = Math.hypot(...posEci), rt = input.radiusM + target.orbitAltitudeM;
    const v2 = dot3(velEci, velEci);
    if (0.5 * v2 - mu / r >= -mu / (2 * rt)) {
      this.inserted = true;
      return { ...steer(prograde(input), input), throttle: 0 };
    }
    const up = scale(posEci, 1 / r);
    const vr = dot3(velEci, up);
    const along = normalize3(add(velEci, scale(up, -vr)));
    const vh = dot3(velEci, along);
    const tgo = timeToGo(input.burns, Math.hypot(Math.sqrt(mu / rt) - vh, vr));
    if (tgo > FREEZE_TGO_SEC) {
      const radial = 6 * (rt - r) / (tgo * tgo) - 4 * vr / tgo + mu / (r * r) - vh * vh / r;
      this.frozenClimb = clamp(radial / Math.max(1e-6, input.thrustAccelMS2), -MAX_CLIMB_SIN, MAX_CLIMB_SIN);
    }
    const climb = this.frozenClimb ?? 0;
    const direction = add(scale(up, climb), scale(along, Math.sqrt(1 - climb * climb)));
    return { ...steer(direction, input), throttle: 1, separate };
  }
}
