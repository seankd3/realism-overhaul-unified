import type { CraftId } from './hardware.ts';
import type { SiteId, Vec3Tuple } from './world.ts';

export interface EngineEvalInput {
  readonly throttle: number;
  readonly ambientPressurePa: number;
  readonly airDensityKgM3: number;
  readonly mach: number;
  readonly altitudeM: number;
  readonly propellantAvailableKg: number;
}

export interface EngineEvalOutput {
  readonly thrustN: number;
  readonly massFlowKgS: number;
  readonly effectiveIspS: number;
  readonly afterburnerActive: boolean;
}

export interface AeroStateInput {
  readonly airspeedMS: number;
  readonly alphaRad: number;
  readonly betaRad: number;
  readonly mach: number;
  readonly densityKgM3: number;
  readonly speedOfSoundMS: number;
  readonly pitchCmd: number;
  readonly rollCmd: number;
  readonly yawCmd: number;
  readonly centerOfMassBodyM: Vec3Tuple;
  readonly omegaBodyRadS: Vec3Tuple;
}

export interface AeroForcesResult {
  readonly liftN: number;
  readonly dragN: number;
  readonly sideForceN: number;
  readonly pitchMomentNm: number;
  readonly rollMomentNm: number;
  readonly yawMomentNm: number;
  readonly cl: number;
  readonly cd: number;
  readonly cdInduced: number;
  readonly cdWave: number;
  readonly cdParasitic: number;
  readonly dynamicPressurePa: number;
  readonly copShiftChordFraction: number;
  readonly stagnationHeatFluxWM2: number;
  readonly stalled: boolean;
}

export interface IAeroSolver {
  computeAero(input: AeroStateInput): AeroForcesResult;
}

export interface OrbitalElements {
  readonly semiMajorAxisM: number;
  readonly eccentricity: number;
  readonly inclinationRad: number;
  readonly raanRad: number;
  readonly argPeriapsisRad: number;
  readonly trueAnomalyRad: number;
  readonly apoapsisAltM: number;
  readonly periapsisAltM: number;
  readonly specificEnergyJPerKg: number;
  readonly periodSec: number;
}

export interface IOrbitalPropagator {
  step(
    state: Float64Array,
    epochSec: number,
    dtSec: number,
    extraAccelEci?: readonly [number, number, number],
  ): void;
  predictTrajectory(
    initialState: Float64Array,
    epochSec: number,
    durationSec: number,
    sampleCount: number,
  ): Float64Array;
  computeOrbitalElements(state: Float64Array): OrbitalElements;
}

export interface SimCommand {
  readonly throttle: number;
  readonly pitch: number;
  readonly yaw: number;
  readonly roll: number;
  /** Normalized additive pitch trim, held until changed. */
  readonly trim: number;
  /** One-shot activation of the current stage (ignition and automatic clamp release). */
  readonly stage: boolean;
  readonly ignite: boolean;
  readonly releaseClamps: boolean;
  readonly brakes: boolean;
  readonly gearDown: boolean;
  readonly timeWarp: number;
  /** One-shot return to the selected site and initial vehicle state. */
  readonly reset: boolean;
}

export function initialCommand(craft: CraftId): SimCommand {
  return {
    throttle: 0, pitch: 0, yaw: 0, roll: 0, stage: false, trim: 0,
    ignite: false, releaseClamps: craft === 'xplane-0',
    gearDown: craft === 'xplane-0', brakes: false, timeWarp: 1, reset: false,
  };
}

export type FlightPhase =
  | 'pad-clamped'
  | 'runway'
  | 'flight'
  | 'suborbital'
  | 'orbit'
  | 'landed';

export interface SimSnapshot {
  readonly simTimeSec: number;
  readonly epochSec: number;
  readonly craftId: CraftId;
  readonly siteId: SiteId;
  readonly phase: FlightPhase;
  readonly posEciM: Float64Array;
  readonly velEciMS: Float64Array;
  readonly positionSiteEnuM: Float64Array;
  readonly velocityLocalEnuMS: Float64Array;
  readonly omegaBodyRadS: Float64Array;
  /** Body-to-frame rotations, xyzw. Local ENU follows the current subsatellite point. */
  readonly quatEci: Float64Array;
  readonly quatLocalEnu: Float64Array;
  readonly ambientPressurePa: number;
  readonly latRad: number;
  readonly lonRad: number;
  readonly altitudeM: number;
  readonly aglM: number;
  /** Signed blueprint-origin height over the terrain or pad deck. */
  readonly heightAboveSurfaceM: number;
  readonly verticalSpeedMS: number;
  readonly surfaceSpeedMS: number;
  readonly orbitalSpeedMS: number;
  readonly mach: number;
  readonly alphaRad: number;
  readonly liftN: number;
  readonly dragN: number;
  readonly dynamicPressurePa: number;
  readonly stagnationHeatFluxWM2: number;
  readonly gLoad: number;
  readonly pitch: number;
  readonly yaw: number;
  readonly roll: number;
  readonly throttle: number;
  readonly thrustN: number;
  readonly ispS: number;
  readonly massKg: number;
  readonly dryMassKg: number;
  readonly propellantKg: number;
  readonly propellantCapacityKg: number;
  readonly clampsAttached: boolean;
  readonly gearDown: boolean;
  readonly onGround: boolean;
  readonly apogeeAltM: number;
  readonly perigeeAltM: number;
  readonly maxAltitudeM: number;
  readonly orbitalElements: OrbitalElements;
}

export type FlightTelemetrySample = Pick<
  SimSnapshot,
  | 'onGround'
  | 'clampsAttached'
  | 'mach'
  | 'dynamicPressurePa'
  | 'altitudeM'
  | 'maxAltitudeM'
  | 'verticalSpeedMS'
  | 'stagnationHeatFluxWM2'
  | 'phase'
  | 'perigeeAltM'
>;
