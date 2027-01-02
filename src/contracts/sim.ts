import type { CraftId, PropulsionKind } from './hardware.ts';
import type { SiteId } from './world.ts';

export interface EngineSimSpec {
  readonly id: string;
  readonly kind: PropulsionKind;
  readonly maxThrustVacN: number;
  readonly maxThrustSLN: number;
  readonly ispVacS: number;
  readonly ispSLS: number;
  readonly exitAreaM2: number;
  readonly minThrottle: number;
  readonly afterburnerMultiplier?: number;
  readonly maxMach?: number;
  readonly serviceCeilingM?: number;
}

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
  readonly referenceAreaM2: number;
  readonly referenceChordM: number;
  readonly wingAspectRatio: number;
  readonly wingSweepRad: number;
  readonly zeroLiftDragCoeff: number;
  readonly criticalAlphaRad: number;
  readonly noseRadiusM: number;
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
  readonly ignite: boolean;
  readonly releaseClamps: boolean;
  readonly brakes: boolean;
  readonly gearDown: boolean;
  readonly timeWarp: number;
  readonly reset: boolean;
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
  readonly posLocalEnuM: Float64Array;
  readonly velSurfaceEnuMS: Float64Array;
  readonly quatEnu: Float64Array;
  readonly latRad: number;
  readonly lonRad: number;
  readonly altitudeM: number;
  readonly aglM: number;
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
