export type RocketCycle = 'solid' | 'pressure-fed' | 'gas-generator' | 'tap-off'
  | 'expander' | 'staged-combustion' | 'full-flow';
export type JetCycle = JetDesign['cycle'];
export type Cooling = 'ablative' | 'film' | 'regenerative';
export type LiquidPropellantId = 'alcohol-lox' | 'kerolox' | 'hypergolic' | 'hydrolox' | 'methalox';

interface Turbine {
  readonly pressureRatio: number;
  readonly turbineInletTempK: number;
}

export type JetDesign = {
  readonly kind: 'jet';
  /** Total air passing through the engine at the chosen test condition. */
  readonly airFlowKgS: number;
} & (
  | (Turbine & { readonly cycle: 'turbojet' | 'afterburner' })
  | (Turbine & { readonly cycle: 'turbofan'; readonly bypassRatio: number })
  | { readonly cycle: 'ramjet'; readonly combustorTempK: number; readonly inletMach: number }
);

export type RocketDesign = {
  readonly kind: 'rocket';
  readonly chamberPressureBar: number;
  readonly throatDiameterM: number;
  readonly expansionRatio: number;
  readonly nozzleAlloy: 'stainless' | 'nozzle-alloy';
  readonly gimbalDeg?: number;
} & (
  | {
      readonly propellant: LiquidPropellantId;
      readonly cycle: Exclude<RocketCycle, 'solid'>;
      readonly cooling: Cooling;
      readonly mixtureRatio?: number;
      readonly minThrottle?: number;
      readonly restarts?: number;
    }
  | { readonly propellant: 'composite-solid'; readonly cycle: 'solid'; readonly cooling: 'ablative' }
);

export type EngineDesign = JetDesign | RocketDesign;

interface RatedEngine {
  readonly unlocked: boolean;
  readonly dryMassKg: number;
  readonly massFlowKgS: number;
  readonly thrustWeightRatio: number;
  readonly designMargin: number;
  readonly startupReliability: number;
  readonly hazardPerSec: number;
  readonly burnReliability120S: number;
  readonly failureProbability120S: number;
}

export interface JetAnalysis extends RatedEngine {
  readonly kind: 'jet';
  readonly thrustN: number;
  readonly operable: boolean;
  readonly tsfcKgPerKNHour: number | null;
  readonly turbineInletTempK: number | null;
  readonly temperatureLimitK: number;
}

export interface RocketAnalysis extends RatedEngine {
  readonly kind: 'rocket';
  readonly chamberPressureBar: number;
  readonly chamberPressurePa: number;
  readonly minThrottle: number;
  readonly mixtureRatio: number | null;
  readonly cStarMS: number;
  readonly combustionTempK: number;
  readonly throatAreaM2: number;
  readonly exitAreaM2: number;
  readonly exitPressurePa: number;
  readonly flowSeparation: boolean;
  readonly maxThrustVacN: number;
  readonly maxThrustSLN: number;
  readonly ispVacS: number;
  readonly ispSLS: number;
  readonly vacuumThrustWeightRatio: number;
  readonly throatHeatFluxWM2: number;
  readonly heatFluxLimitWM2: number;
  readonly pressureLimitBar: number;
  readonly thermalMargin: number;
  readonly pressureMargin: number;
}

export type EngineAnalysis = JetAnalysis | RocketAnalysis;
