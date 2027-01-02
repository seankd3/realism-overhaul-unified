import type { RocketAnalysis, RocketCycle, RocketDesign } from '../contracts/engine.ts';
import { KESTREL_CANYON_FLOOR_M, alienAtmosphereAt } from '../data/alienWorlds.ts';
import { WORLD_PACKS, packBody } from '../data/karmanSystem.ts';
import { PROPELLANTS } from '../data/propellants.ts';
import { BASE_CAPABILITIES, type ProgramCapabilities } from '../data/tech.ts';
import { STANDARD_GRAVITY_MS2 as g0 } from '../data/worlds.ts';
import { analyzeRocket } from './engineArchitect.ts';
import { HARDWARE_FAULT_CATALOG } from './hardwareFaults.ts';

export const INJECTOR_KINDS = ['impinging-plate', 'coaxial-swirl', 'pintle'] as const;
export type InjectorKind = (typeof INJECTOR_KINDS)[number];
export const IGNITER_KINDS = ['ground-torch', 'pyrotechnic', 'hypergolic-teateb', 'spark-torch'] as const;
export type IgniterKind = (typeof IGNITER_KINDS)[number];
export const GIMBAL_ACTUATOR_KINDS = ['fixed', 'hydraulic-tvc', 'electromechanical-tvc'] as const;
export type GimbalActuatorKind = (typeof GIMBAL_ACTUATOR_KINDS)[number];
export type NozzleFlowRegime = 'vacuum' | 'under-expanded' | 'matched' | 'over-expanded' | 'separated';
export type SootLevel = 'none' | 'trace' | 'low' | 'heavy' | 'slag';

/** Summerfield criterion threshold: nozzle flow separates when p_exit / p_ambient < 0.35. */
export const SUMMERFIELD_SEPARATION_RATIO = 0.35;

const CRYOGENIC_BOILING_LIMIT_K = 150;
const BAFFLE_SPEC = HARDWARE_FAULT_CATALOG['combustion-instability'];
const KARMAN_PACK = WORLD_PACKS['karman-uncharted'];

/** Reference ambient pressures (Pa) derived directly from Karman System world data. */
export const REFERENCE_AMBIENT_PRESSURES_PA = {
  aurelia: packBody(KARMAN_PACK, 'aurelia').seaLevelPressurePa,
  veridis: packBody(KARMAN_PACK, 'veridis').seaLevelPressurePa,
  kestrel: alienAtmosphereAt('kestrel', KESTREL_CANYON_FLOOR_M).pressurePa,
  vacuum: 0,
} as const;
export type ReferenceEnvironmentId = keyof typeof REFERENCE_AMBIENT_PRESSURES_PA;

export interface InjectorSpec {
  readonly kind: InjectorKind; readonly label: string; readonly minThrottle: number;
  readonly combustionEfficiency: number; readonly acousticDampingBonus: number;
  readonly baseMassKg: number; readonly massKgPerFlow: number; readonly summary: string;
}

export const INJECTOR_SPECS: Readonly<Record<InjectorKind, InjectorSpec>> = {
  'impinging-plate': { kind: 'impinging-plate', label: 'Impinging Plate', minThrottle: 0.8, combustionEfficiency: 0.96, acousticDampingBonus: 0, baseMassKg: 0, massKgPerFlow: 0, summary: 'Fixed-orifice impinging streams; lightest baseline with 80% throttle floor and acoustic sensitivity.' },
  'coaxial-swirl': { kind: 'coaxial-swirl', label: 'Coaxial Swirl', minThrottle: 0.5, combustionEfficiency: 0.995, acousticDampingBonus: 0.03, baseMassKg: 8, massKgPerFlow: 0.025, summary: 'Precision swirl-coaxial elements; peak mixing efficiency and moderate 50% throttling.' },
  pintle: { kind: 'pintle', label: 'Variable-Area Pintle', minThrottle: 0.12, combustionEfficiency: 0.975, acousticDampingBonus: 0.08, baseMassKg: 16, massKgPerFlow: 0.05, summary: 'Variable-area central pintle preserves injection stiffness to 12% throttle and damps transverse screech.' },
};

export interface IgniterSpec {
  readonly kind: IgniterKind; readonly label: string; readonly restarts: number;
  readonly dryMassDeltaKg: number; readonly powerBusWatts: number;
  readonly refurbTurnaroundHours: number; readonly summary: string;
}

export const IGNITER_SPECS: Readonly<Record<IgniterKind, IgniterSpec>> = {
  'ground-torch': { kind: 'ground-torch', label: 'Ground Torch', restarts: 0, dryMassDeltaKg: 0, powerBusWatts: 0, refurbTurnaroundHours: 0, summary: 'Pad-mounted ground torch; zero flight mass or bus load, single pad ignition only.' },
  pyrotechnic: { kind: 'pyrotechnic', label: 'Pyrotechnic Cartridges', restarts: 2, dryMassDeltaKg: 3.5, powerBusWatts: 15, refurbTurnaroundHours: 4, summary: 'Two sealed solid squib cartridges providing up to 2 in-flight restarts.' },
  'hypergolic-teateb': { kind: 'hypergolic-teateb', label: 'Hypergolic TEA-TEB', restarts: 5, dryMassDeltaKg: 12, powerBusWatts: 35, refurbTurnaroundHours: 8, summary: 'Pyrophoric TEA-TEB canister bank enabling up to 5 reliable restarts; requires canister reload.' },
  'spark-torch': { kind: 'spark-torch', label: 'Augmented Spark Torch', restarts: 99, dryMassDeltaKg: 16, powerBusWatts: 450, refurbTurnaroundHours: 0, summary: 'Main-propellant torch with high-voltage spark exciter; unlimited restarts drawing real bus power.' },
};

export interface GimbalActuatorSpec {
  readonly kind: GimbalActuatorKind; readonly label: string; readonly defaultGimbalDeg: number;
  readonly maxGimbalDeg: number; readonly slewRateDegS: number; readonly baseMassKg: number;
  readonly massKgPerMN: number; readonly powerBusWatts: number; readonly refurbTurnaroundHours: number;
}

export const GIMBAL_ACTUATOR_SPECS: Readonly<Record<GimbalActuatorKind, GimbalActuatorSpec>> = {
  fixed: { kind: 'fixed', label: 'Fixed Mount', defaultGimbalDeg: 0, maxGimbalDeg: 0, slewRateDegS: 0, baseMassKg: 0, massKgPerMN: 0, powerBusWatts: 0, refurbTurnaroundHours: 0 },
  'hydraulic-tvc': { kind: 'hydraulic-tvc', label: 'Hydraulic TVC', defaultGimbalDeg: 8, maxGimbalDeg: 12, slewRateDegS: 25, baseMassKg: 18, massKgPerMN: 14, powerBusWatts: 80, refurbTurnaroundHours: 10 },
  'electromechanical-tvc': { kind: 'electromechanical-tvc', label: 'Electromechanical TVC', defaultGimbalDeg: 12, maxGimbalDeg: 15, slewRateDegS: 30, baseMassKg: 12, massKgPerMN: 10, powerBusWatts: 650, refurbTurnaroundHours: 2 },
};

export interface PropellantCokingSpec {
  readonly cokingFactor: number; readonly sootLevel: SootLevel;
  readonly baseWearPerFlight: number; readonly baseTurnaroundHours: number; readonly summary: string;
}

export const PROPELLANT_COKING_SPECS: Readonly<Record<RocketDesign['propellant'], PropellantCokingSpec>> = {
  hydrolox: { cokingFactor: 0.05, sootLevel: 'none', baseWearPerFlight: 0.025, baseTurnaroundHours: 14, summary: 'Ultra-clean H2O exhaust with zero carbon soot or cooling-channel coking.' },
  methalox: { cokingFactor: 0.2, sootLevel: 'trace', baseWearPerFlight: 0.04, baseTurnaroundHours: 20, summary: 'Clean methane combustion with trace soot and minimal coking for rapid reuse.' },
  'alcohol-lox': { cokingFactor: 0.35, sootLevel: 'low', baseWearPerFlight: 0.06, baseTurnaroundHours: 28, summary: 'Low-soot ethanol combustion with light chamber deposit inspection.' },
  hypergolic: { cokingFactor: 0.45, sootLevel: 'low', baseWearPerFlight: 0.08, baseTurnaroundHours: 42, summary: 'Low carbon residue, but corrosive propellants require toxic decontamination and seal checks.' },
  kerolox: { cokingFactor: 1.0, sootLevel: 'heavy', baseWearPerFlight: 0.12, baseTurnaroundHours: 64, summary: 'Heavy RP-1 soot and thermal coking in cooling channels demand extended flushing and refurbishment.' },
  'composite-solid': { cokingFactor: 1.5, sootLevel: 'slag', baseWearPerFlight: 1.0, baseTurnaroundHours: 168, summary: 'Aluminized slag and consumed cast grain require full casing strip and recasting.' },
};

const CYCLE_WEAR_FACTOR: Readonly<Record<RocketCycle, number>> = {
  solid: 1.0, 'pressure-fed': 0.95, 'gas-generator': 1.2, 'tap-off': 1.15,
  expander: 0.9, 'staged-combustion': 1.0, 'full-flow': 0.85,
};
const COOLING_WEAR_FACTOR = { regenerative: 1.0, film: 1.35, ablative: 2.2 } as const;

export interface InjectorProfile {
  readonly kind: InjectorKind; readonly minThrottle: number; readonly combustionEfficiency: number;
  readonly acousticDampingBonus: number; readonly hasBaffles: boolean; readonly baffleDampingBonus: number;
  readonly totalAcousticDamping: number; readonly lowThrottleScreechDamped: boolean;
  readonly injectorDryMassDeltaKg: number; readonly baffleDryMassDeltaKg: number; readonly dryMassDeltaKg: number;
}
export interface IgniterProfile {
  readonly kind: IgniterKind; readonly restarts: number; readonly requiresUllageSettling: boolean;
  readonly dryMassDeltaKg: number; readonly powerBusWatts: number; readonly refurbTurnaroundHours: number;
}
export interface GimbalActuatorProfile {
  readonly kind: GimbalActuatorKind; readonly gimbalDeg: number; readonly maxGimbalDeg: number;
  readonly slewRateDegS: number; readonly dryMassDeltaKg: number;
  readonly powerBusWatts: number; readonly refurbTurnaroundHours: number;
}
export interface NozzleSeparationInput {
  readonly chamberPressureBar: number; readonly expansionRatio: number; readonly ambientPressurePa: number;
  readonly gamma?: number; readonly throttle?: number;
}
export interface NozzleSeparationAnalysis {
  readonly effectiveChamberPressurePa: number; readonly exitMach: number; readonly exitPressurePa: number;
  readonly ambientPressurePa: number; readonly pressureRatio: number; readonly separationMargin: number;
  readonly separated: boolean; readonly regime: NozzleFlowRegime; readonly sideLoadSeverity: number;
  readonly maxSafeAmbientPressurePa: number; readonly minAttachedThrottle: number;
  readonly requiresVacuumTestCell: boolean; readonly warning: string | null;
}
export interface RefurbishmentWearProfile {
  readonly cokingFactor: number; readonly sootLevel: SootLevel; readonly wearPerFlight: number;
  readonly flightsBeforeOverhaul: number; readonly turnaroundHours: number;
  readonly refurbCostFraction: number; readonly wearSummary: string;
}
export interface PropulsiveRecoveryCapabilities {
  readonly canRelightInFlight: boolean; readonly supportsMultiBurnRecovery: boolean;
  readonly deepThrottleCapable: boolean; readonly hasTvcAuthority: boolean;
  readonly requiresUllageSettling: boolean; readonly ambientSeparationSafe: boolean;
}
export interface EngineArchitectureConfig {
  readonly injector: InjectorKind; readonly igniter: IgniterKind; readonly gimbalActuator: GimbalActuatorKind;
  readonly hasInjectorBaffles?: boolean; readonly ambientPressurePa?: number; readonly throttle?: number;
  readonly capabilities?: ProgramCapabilities; readonly qualifiedSeconds?: number;
}
export interface EngineArchitectureProfile {
  readonly effectiveDesign: RocketDesign; readonly baseAnalysis: RocketAnalysis;
  readonly injector: InjectorProfile; readonly igniter: IgniterProfile;
  readonly gimbal: GimbalActuatorProfile; readonly nozzleSeparation: NozzleSeparationAnalysis;
  readonly refurbishment: RefurbishmentWearProfile; readonly recoveryCapabilities: PropulsiveRecoveryCapabilities;
  readonly minThrottle: number; readonly restarts: number; readonly requiresUllageSettling: boolean;
  readonly gimbalDeg: number; readonly coreDryMassKg: number; readonly dryMassDeltaKg: number;
  readonly dryMassKg: number; readonly massFlowKgS: number; readonly exitAreaM2: number;
  readonly effectiveCStarMS: number; readonly maxThrustVacN: number; readonly maxThrustSLN: number;
  readonly ispVacS: number; readonly ispSLS: number; readonly thrustWeightRatio: number;
  readonly vacuumThrustWeightRatio: number; readonly totalPowerBusWatts: number;
  readonly lowThrottleStabilityMargin: number; readonly effectiveDesignMargin: number;
}

const clamp = (v: number, min: number, max: number): number => Math.max(min, Math.min(max, v));
const round1 = (v: number): number => Math.round(v * 10) / 10;
const round2 = (v: number): number => Math.round(v * 100) / 100;
const round4 = (v: number): number => Math.round(v * 10_000) / 10_000;

function areaRatio(mach: number, gamma: number): number {
  const power = (gamma + 1) / (2 * (gamma - 1));
  return ((2 + (gamma - 1) * mach ** 2) / (gamma + 1)) ** power / mach;
}

function solveExitMach(expansionRatio: number, gamma: number): number {
  if (expansionRatio <= 1) return 1;
  let lo = 1;
  let hi = 12;
  while (areaRatio(hi, gamma) < expansionRatio && hi < 64) hi *= 2;
  for (let step = 0; step < 48; step++) {
    const mid = (lo + hi) / 2;
    if (areaRatio(mid, gamma) < expansionRatio) lo = mid;
    else hi = mid;
  }
  return lo;
}

function isCryogenicPropellant(propellant: RocketDesign['propellant']): boolean {
  const chemistry = PROPELLANTS[propellant];
  if (chemistry.kind !== 'liquid') return false;
  return (chemistry.fuel.boilingPointK !== null && chemistry.fuel.boilingPointK < CRYOGENIC_BOILING_LIMIT_K)
    || (chemistry.oxidizer.boilingPointK !== null && chemistry.oxidizer.boilingPointK < CRYOGENIC_BOILING_LIMIT_K);
}

/** Evaluates injector throttling floor, combustion efficiency, acoustic damping, and mass delta. */
export function evaluateInjector(
  kind: InjectorKind, massFlowKgS: number,
  options: { readonly hasBaffles?: boolean; readonly isSolid?: boolean } = {},
): InjectorProfile {
  if (!Number.isFinite(massFlowKgS) || massFlowKgS < 0) throw new RangeError('Invalid mass flow');
  if (options.isSolid) {
    return {
      kind, minThrottle: 1, combustionEfficiency: 1, acousticDampingBonus: 0,
      hasBaffles: false, baffleDampingBonus: 0, totalAcousticDamping: 0,
      lowThrottleScreechDamped: false, injectorDryMassDeltaKg: 0, baffleDryMassDeltaKg: 0, dryMassDeltaKg: 0,
    };
  }
  const spec = INJECTOR_SPECS[kind];
  const hasBaffles = Boolean(options.hasBaffles);
  const baffleDampingBonus = hasBaffles ? BAFFLE_SPEC.marginDelta : 0;
  const totalAcousticDamping = round4(spec.acousticDampingBonus + baffleDampingBonus);
  const injectorDryMassDeltaKg = round2(spec.baseMassKg + spec.massKgPerFlow * massFlowKgS);
  const baffleDryMassDeltaKg = hasBaffles ? BAFFLE_SPEC.fixMassKg : 0;
  return {
    kind, minThrottle: spec.minThrottle, combustionEfficiency: spec.combustionEfficiency,
    acousticDampingBonus: spec.acousticDampingBonus, hasBaffles, baffleDampingBonus,
    totalAcousticDamping, lowThrottleScreechDamped: totalAcousticDamping >= 0.08,
    injectorDryMassDeltaKg, baffleDryMassDeltaKg, dryMassDeltaKg: round2(injectorDryMassDeltaKg + baffleDryMassDeltaKg),
  };
}

/** Evaluates igniter restart count, zero-G ullage requirement, dry mass delta, and electrical bus load. */
export function evaluateIgniter(
  kind: IgniterKind, propellant: RocketDesign['propellant'], options: { readonly isSolid?: boolean } = {},
): IgniterProfile {
  const spec = IGNITER_SPECS[kind];
  const isSolid = Boolean(options.isSolid) || propellant === 'composite-solid';
  const restarts = isSolid ? 0 : spec.restarts;
  const requiresUllageSettling = !isSolid && restarts > 0
    && (isCryogenicPropellant(propellant) || propellant !== 'hypergolic');
  return {
    kind, restarts, requiresUllageSettling,
    dryMassDeltaKg: isSolid ? 0 : spec.dryMassDeltaKg,
    powerBusWatts: isSolid ? 0 : spec.powerBusWatts,
    refurbTurnaroundHours: isSolid ? 0 : spec.refurbTurnaroundHours,
  };
}

/** Evaluates thrust-vector-control actuator authority, slew rate, mass delta, and bus Watts. */
export function evaluateGimbalActuator(
  kind: GimbalActuatorKind, requestedGimbalDeg?: number, maxThrustVacN = 0,
): GimbalActuatorProfile {
  if (requestedGimbalDeg !== undefined && (!Number.isFinite(requestedGimbalDeg) || requestedGimbalDeg < 0 || requestedGimbalDeg > 30)) {
    throw new RangeError('Invalid requested gimbal angle');
  }
  if (!Number.isFinite(maxThrustVacN) || maxThrustVacN < 0) throw new RangeError('Invalid thrust');
  const spec = GIMBAL_ACTUATOR_SPECS[kind];
  if (kind === 'fixed') {
    return { kind, gimbalDeg: 0, maxGimbalDeg: 0, slewRateDegS: 0, dryMassDeltaKg: 0, powerBusWatts: 0, refurbTurnaroundHours: 0 };
  }
  const gimbalDeg = requestedGimbalDeg !== undefined && requestedGimbalDeg > 0
    ? Math.min(requestedGimbalDeg, spec.maxGimbalDeg) : spec.defaultGimbalDeg;
  return {
    kind, gimbalDeg, maxGimbalDeg: spec.maxGimbalDeg, slewRateDegS: spec.slewRateDegS,
    dryMassDeltaKg: round2(spec.baseMassKg + spec.massKgPerMN * (maxThrustVacN / 1e6)),
    powerBusWatts: spec.powerBusWatts, refurbTurnaroundHours: spec.refurbTurnaroundHours,
  };
}

/** Evaluates nozzle flow separation using the Summerfield criterion (p_exit / p_ambient < 0.35). */
export function evaluateNozzleSeparation(input: NozzleSeparationInput): NozzleSeparationAnalysis {
  const { chamberPressureBar, expansionRatio, ambientPressurePa, gamma = 1.21, throttle = 1 } = input;
  if (!(Number.isFinite(chamberPressureBar) && chamberPressureBar > 0 && Number.isFinite(expansionRatio) && expansionRatio >= 1
    && Number.isFinite(ambientPressurePa) && ambientPressurePa >= 0 && Number.isFinite(gamma) && gamma > 1 && gamma < 2
    && Number.isFinite(throttle) && throttle > 0 && throttle <= 1)) {
    throw new RangeError('Invalid nozzle separation operating point');
  }
  const fullChamberPressurePa = chamberPressureBar * 1e5;
  const effectiveChamberPressurePa = fullChamberPressurePa * throttle;
  const exitMach = solveExitMach(expansionRatio, gamma);
  const pePc = (1 + (gamma - 1) * exitMach ** 2 / 2) ** (-gamma / (gamma - 1));
  const exitPressurePa = effectiveChamberPressurePa * pePc;
  const maxSafeAmbientPressurePa = exitPressurePa / SUMMERFIELD_SEPARATION_RATIO;
  if (ambientPressurePa === 0) {
    return {
      effectiveChamberPressurePa, exitMach, exitPressurePa, ambientPressurePa: 0,
      pressureRatio: Infinity, separationMargin: Infinity, separated: false, regime: 'vacuum',
      sideLoadSeverity: 0, maxSafeAmbientPressurePa, minAttachedThrottle: 0, requiresVacuumTestCell: false, warning: null,
    };
  }
  const pressureRatio = exitPressurePa / ambientPressurePa;
  const separationMargin = pressureRatio - SUMMERFIELD_SEPARATION_RATIO;
  const separated = pressureRatio < SUMMERFIELD_SEPARATION_RATIO;
  const sideLoadSeverity = separated ? round4(clamp(1 - pressureRatio / SUMMERFIELD_SEPARATION_RATIO, 0, 1)) : 0;
  const minAttachedThrottle = (SUMMERFIELD_SEPARATION_RATIO * ambientPressurePa) / (fullChamberPressurePa * pePc);
  const regime: NozzleFlowRegime = separated ? 'separated'
    : pressureRatio < 0.9 ? 'over-expanded' : pressureRatio <= 1.1 ? 'matched' : 'under-expanded';
  const warning = separated
    ? `Nozzle flow separation (Pe/Pa = ${pressureRatio.toFixed(2)} < ${SUMMERFIELD_SEPARATION_RATIO} Summerfield limit): asymmetric side-loads risk bell damage. Qualify in the Vacuum Test Cell or lower expansion ratio.`
    : null;
  return {
    effectiveChamberPressurePa, exitMach, exitPressurePa, ambientPressurePa,
    pressureRatio, separationMargin, separated, regime, sideLoadSeverity,
    maxSafeAmbientPressurePa, minAttachedThrottle, requiresVacuumTestCell: separated, warning,
  };
}

/** Evaluates propellant coking/soot accumulation, reuse wear per flight, and turnaround time. */
export function evaluatePropellantWear(
  design: RocketDesign, thermalMargin: number, igniter: IgniterKind, gimbalActuator: GimbalActuatorKind,
): RefurbishmentWearProfile {
  const coking = PROPELLANT_COKING_SPECS[design.propellant];
  if (design.cycle === 'solid') {
    return {
      cokingFactor: coking.cokingFactor, sootLevel: coking.sootLevel, wearPerFlight: 1,
      flightsBeforeOverhaul: 1, turnaroundHours: coking.baseTurnaroundHours,
      refurbCostFraction: 0.85, wearSummary: coking.summary,
    };
  }
  const thermalStress = 1 + Math.max(0, 0.25 - thermalMargin) * 2.5;
  const coolingFactor = COOLING_WEAR_FACTOR[design.cooling];
  const wearPerFlight = round4(clamp(
    coking.baseWearPerFlight * coolingFactor * CYCLE_WEAR_FACTOR[design.cycle] * thermalStress, 0.01, 1,
  ));
  const turnaroundHours = round1(
    coking.baseTurnaroundHours * coolingFactor * thermalStress
    + IGNITER_SPECS[igniter].refurbTurnaroundHours + GIMBAL_ACTUATOR_SPECS[gimbalActuator].refurbTurnaroundHours,
  );
  return {
    cokingFactor: coking.cokingFactor, sootLevel: coking.sootLevel, wearPerFlight,
    flightsBeforeOverhaul: Math.max(1, Math.floor(1 / wearPerFlight)), turnaroundHours,
    refurbCostFraction: round4(clamp(0.03 + 0.45 * wearPerFlight, 0.03, 0.9)), wearSummary: coking.summary,
  };
}

/** First-principles engine analyzer combining analyzeRocket with injector, igniter, TVC, flow separation, and coking wear. */
export function evaluateEngineArchitecture(
  design: RocketDesign, config: EngineArchitectureConfig,
): EngineArchitectureProfile {
  const isSolid = design.cycle === 'solid';
  const coreDesign: RocketDesign = isSolid
    ? { ...design, gimbalDeg: 0 } : { ...design, gimbalDeg: 0, minThrottle: 1, restarts: 0 };
  const baseAnalysis = analyzeRocket(coreDesign, config.capabilities ?? BASE_CAPABILITIES, config.qualifiedSeconds ?? 0);
  const injector = evaluateInjector(config.injector, baseAnalysis.massFlowKgS, { hasBaffles: config.hasInjectorBaffles, isSolid });
  const igniter = evaluateIgniter(config.igniter, design.propellant, { isSolid });

  const eta = injector.combustionEfficiency;
  const effectiveCStarMS = baseAnalysis.cStarMS * eta;
  const maxThrustVacN = baseAnalysis.maxThrustVacN * eta;
  const maxThrustSLN = baseAnalysis.maxThrustSLN * eta;
  const ispVacS = baseAnalysis.ispVacS * eta;
  const ispSLS = baseAnalysis.ispSLS * eta;
  const gimbal = evaluateGimbalActuator(config.gimbalActuator, design.gimbalDeg, maxThrustVacN);

  const coreDryMassKg = baseAnalysis.dryMassKg;
  const dryMassDeltaKg = round2(injector.dryMassDeltaKg + igniter.dryMassDeltaKg + gimbal.dryMassDeltaKg);
  const dryMassKg = round2(coreDryMassKg + dryMassDeltaKg);
  const effectiveDesign: RocketDesign = isSolid
    ? { ...design, gimbalDeg: gimbal.gimbalDeg }
    : { ...design, gimbalDeg: gimbal.gimbalDeg, minThrottle: injector.minThrottle, restarts: igniter.restarts };

  const nozzleSeparation = evaluateNozzleSeparation({
    chamberPressureBar: design.chamberPressureBar, expansionRatio: design.expansionRatio,
    ambientPressurePa: config.ambientPressurePa ?? REFERENCE_AMBIENT_PRESSURES_PA.aurelia,
    gamma: PROPELLANTS[design.propellant].gamma, throttle: config.throttle ?? 1,
  });
  const refurbishment = evaluatePropellantWear(design, baseAnalysis.thermalMargin, config.igniter, config.gimbalActuator);
  const separationPenalty = nozzleSeparation.separated ? 0.08 + 0.12 * nozzleSeparation.sideLoadSeverity : 0;
  const baseStructuralMargin = Math.min(baseAnalysis.pressureMargin, baseAnalysis.thermalMargin);
  const effectiveDesignMargin = round4(baseStructuralMargin + injector.totalAcousticDamping - separationPenalty);
  const lowThrottleStabilityMargin = round4(baseStructuralMargin + injector.totalAcousticDamping);

  return {
    effectiveDesign, baseAnalysis, injector, igniter, gimbal, nozzleSeparation, refurbishment,
    recoveryCapabilities: {
      canRelightInFlight: igniter.restarts >= 1, supportsMultiBurnRecovery: igniter.restarts >= 3,
      deepThrottleCapable: injector.minThrottle <= 0.25, hasTvcAuthority: gimbal.gimbalDeg > 0,
      requiresUllageSettling: igniter.requiresUllageSettling, ambientSeparationSafe: !nozzleSeparation.separated,
    },
    minThrottle: injector.minThrottle, restarts: igniter.restarts,
    requiresUllageSettling: igniter.requiresUllageSettling, gimbalDeg: gimbal.gimbalDeg,
    coreDryMassKg, dryMassDeltaKg, dryMassKg, massFlowKgS: baseAnalysis.massFlowKgS, exitAreaM2: baseAnalysis.exitAreaM2,
    effectiveCStarMS, maxThrustVacN, maxThrustSLN, ispVacS, ispSLS,
    thrustWeightRatio: maxThrustSLN / (dryMassKg * g0), vacuumThrustWeightRatio: maxThrustVacN / (dryMassKg * g0),
    totalPowerBusWatts: igniter.powerBusWatts + gimbal.powerBusWatts,
    lowThrottleStabilityMargin, effectiveDesignMargin,
  };
}
