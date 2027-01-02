import type { EngineDesign, RocketCycle, RocketDesign } from '../contracts/engine.ts';
import { PROPELLANTS } from '../data/propellants.ts';

export const HARDWARE_FAULT_IDS = [
  'combustion-instability', 'pogo-oscillation', 'turbopump-cavitation',
  'thermal-soakback', 'vacuum-valve-freeze', 'compressor-surge',
] as const;

export type HardwareFaultId = (typeof HARDWARE_FAULT_IDS)[number];
export type FaultStatus = 'hidden' | 'discovered' | 'resolved';
export type EngineMaturityLabel = 'PROTOTYPE' | 'TESTED' | 'FLIGHT-PROVEN';
export type BurnEnvironment = 'sea-level' | 'altitude' | 'vacuum';
export type BurnSource = 'test-stand' | 'flight';

export interface HardwareFaultSpec {
  readonly id: HardwareFaultId;
  readonly name: string;
  readonly fixName: string;
  readonly fixMassKg: number;
  readonly marginDelta: number;
  readonly regimeLabel: string;
  readonly symptom: string;
  readonly rootCause: string;
  readonly fixPrinciple: string;
}

export interface EngineFaultState extends HardwareFaultSpec {
  readonly status: FaultStatus;
  readonly discoveredAtBurnSec: number | null;
  readonly resolvedAtBurnSec: number | null;
}

export interface EngineMaturity {
  readonly designKey: string;
  readonly design: EngineDesign;
  readonly totalBurnSec: number;
  readonly staticFireSec: number;
  readonly flightBurnSec: number;
  readonly burnCount: number;
  readonly thrustDispersionPct: number;
  readonly ispDispersionPct: number;
  readonly thermalDispersionPct: number;
  readonly addedDryMassKg: number;
  readonly marginBonus: number;
  readonly faults: readonly EngineFaultState[];
}

export interface BurnTelemetryContext {
  readonly burnDurationSec: number;
  readonly throttle: number;
  readonly environment: BurnEnvironment;
  readonly isRestart?: boolean;
  readonly inletMach?: number;
  readonly peakGLoad?: number;
  readonly source?: BurnSource;
}

export interface BurnEvaluationResult {
  readonly maturity: EngineMaturity;
  readonly newlyDiscovered: readonly EngineFaultState[];
  readonly activeFaults: readonly EngineFaultState[];
  readonly effectiveBurnSec: number;
  readonly dispersionDelta: {
    readonly thrustPct: number;
    readonly ispPct: number;
    readonly thermalPct: number;
  };
}

export interface EngineSimUncertainty {
  readonly thrustSpreadFrac: number;
  readonly ispSpreadFrac: number;
  readonly thermalSpreadFrac: number;
  readonly maturityLabel: EngineMaturityLabel;
  readonly openFaultCount: number;
}

export const BASELINE_DISPERSION_PCT = { thrust: 8.0, isp: 5.0, thermal: 18.0 } as const;
export const MIN_DISPERSION_PCT = 0.5;
const DISPERSION_DECAY_SCALE_SEC = 150;
const FLIGHT_PROVEN_THRUST_PCT = 1.0;
const TESTED_MIN_BURN_SEC = 30;
const BOOSTER_THRUST_THRESHOLD_N = 200_000;
const CRYOGENIC_BOILING_LIMIT_K = 150;

const PUMP_FED_CYCLES: ReadonlySet<RocketCycle> = new Set([
  'gas-generator', 'tap-off', 'expander', 'staged-combustion', 'full-flow',
]);

export const HARDWARE_FAULT_CATALOG: Readonly<Record<HardwareFaultId, HardwareFaultSpec>> = {
  'combustion-instability': {
    id: 'combustion-instability', name: 'High-Frequency Combustion Instability',
    fixName: 'Injector Baffle Plate', fixMassKg: 4, marginDelta: 0.04,
    regimeLabel: 'Sustained high throttle (>88% for >15s)',
    symptom: 'Violent 1-4 kHz chamber pressure oscillations and injector-face hot spots during high-throttle firing.',
    rootCause: 'Transverse acoustic pressure waves couple with propellant atomization delay across an unbaffled injector face.',
    fixPrinciple: 'Radial injector baffles partition the combustion zone so transverse acoustic modes cannot self-amplify.',
  },
  'pogo-oscillation': {
    id: 'pogo-oscillation', name: 'Longitudinal Pogo Oscillation',
    fixName: 'Helium Pogo Accumulator', fixMassKg: 6, marginDelta: 0.05,
    regimeLabel: 'High-thrust ascent burn (throttle >80%, >18s, flight or >=2.2g)',
    symptom: 'Low-frequency 5-25 Hz fore-and-aft thrust surging synchronized with airframe structural bounce.',
    rootCause: 'Axial acceleration couples feedline liquid inertia with pump suction swings and longitudinal vehicle resonance.',
    fixPrinciple: 'A helium-charged pogo accumulator near the pump inlet damps pressure pulses and breaks feed-structure coupling.',
  },
  'turbopump-cavitation': {
    id: 'turbopump-cavitation', name: 'Cryogenic Turbopump Cavitation',
    fixName: 'Inducer Impeller Stage', fixMassKg: 5, marginDelta: 0.04,
    regimeLabel: 'High cryogenic pump flow (throttle >=82%, >=8s)',
    symptom: 'Erratic pump discharge pressure drops, impeller blade pitting, and abrupt thrust sag at high mass flow.',
    rootCause: 'Static pressure at the main impeller eye drops below cryogenic vapor pressure, collapsing vapor bubbles on the blades.',
    fixPrinciple: 'An axial low-NPSH inducer stage pre-pressurizes boiling cryogen ahead of the main centrifugal impeller.',
  },
  'thermal-soakback': {
    id: 'thermal-soakback', name: 'Throat Thermal Soakback',
    fixName: 'Post-Cutoff Purge Manifold', fixMassKg: 3, marginDelta: 0.05,
    regimeLabel: 'Long ablative or film-cooled firing (>25s, throttle >=60%)',
    symptom: 'Post-burn throat temperature spike and liner delamination after sustained heating.',
    rootCause: 'Stored heat in the ablative or film-cooled throat conducts inward into seals once propellant cooling stops.',
    fixPrinciple: 'An inert post-cutoff purge manifold clears residual vapor and carries peak soakback heat out of the throat jacket.',
  },
  'vacuum-valve-freeze': {
    id: 'vacuum-valve-freeze', name: 'Vacuum Propellant Valve Freeze',
    fixName: 'Heated Propellant Valve Seals', fixMassKg: 2.5, marginDelta: 0.03,
    regimeLabel: 'First zero-G vacuum restart',
    symptom: 'Sluggish propellant valve actuation and off-ratio hard start during orbital vacuum relight.',
    rootCause: 'Radiative cooling in zero-G vacuum chills valve seals and trapped residual fluid below reliable operating limits.',
    fixPrinciple: 'Thermostatically heated valve seals keep elastomers ductile and prevent residual propellant icing across coasts.',
  },
  'compressor-surge': {
    id: 'compressor-surge', name: 'Supersonic Inlet Compressor Surge',
    fixName: 'Variable Bleed Vanes', fixMassKg: 8, marginDelta: 0.06,
    regimeLabel: 'Supersonic inlet airflow (Mach >1.3, throttle >=70%)',
    symptom: 'Violent airflow-reversal bangs, turbine over-temperature spikes, and sudden thrust collapse past Mach 1.3.',
    rootCause: 'Supersonic oblique-shock inlet distortion stalls the aft stages of a high-pressure-ratio axial compressor.',
    fixPrinciple: 'Variable bleed vanes dump excess mid-stage air and re-match compressor incidence across supersonic speeds.',
  },
};

const clamp = (value: number, min: number, max: number): number => Math.max(min, Math.min(max, value));
const round2 = (value: number): number => Math.round(value * 100) / 100;
const round4 = (value: number): number => Math.round(value * 10_000) / 10_000;

function decayDispersionPct(baselinePct: number, totalBurnSec: number): number {
  const raw = MIN_DISPERSION_PCT
    + (baselinePct - MIN_DISPERSION_PCT) * Math.exp(-totalBurnSec / DISPERSION_DECAY_SCALE_SEC);
  return round2(clamp(raw, MIN_DISPERSION_PCT, baselinePct));
}

function computeDispersionBands(totalBurnSec: number) {
  return {
    thrustDispersionPct: decayDispersionPct(BASELINE_DISPERSION_PCT.thrust, totalBurnSec),
    ispDispersionPct: decayDispersionPct(BASELINE_DISPERSION_PCT.isp, totalBurnSec),
    thermalDispersionPct: decayDispersionPct(BASELINE_DISPERSION_PCT.thermal, totalBurnSec),
  };
}

function canonicalDesignKey(design: EngineDesign): string {
  if (design.kind === 'jet') {
    return JSON.stringify([
      design.kind, design.cycle, design.airFlowKgS,
      ...(design.cycle === 'ramjet' ? [design.combustorTempK] : [design.pressureRatio, design.turbineInletTempK]),
      design.cycle === 'turbofan' ? design.bypassRatio : 0,
    ]);
  }
  return JSON.stringify([
    design.kind, design.cycle, design.propellant, design.chamberPressureBar,
    design.throatDiameterM, design.expansionRatio, design.cooling, design.nozzleAlloy, design.gimbalDeg ?? 0,
    ...(design.cycle === 'solid' ? [] : [
      design.mixtureRatio ?? PROPELLANTS[design.propellant].mixtureRatio,
      design.minThrottle ?? 1, design.restarts ?? 0,
    ]),
  ]);
}

function isCryogenicPropellant(propellant: RocketDesign['propellant']): boolean {
  const chemistry = PROPELLANTS[propellant];
  if (chemistry.kind !== 'liquid') return false;
  return (chemistry.fuel.boilingPointK !== null && chemistry.fuel.boilingPointK < CRYOGENIC_BOILING_LIMIT_K)
    || (chemistry.oxidizer.boilingPointK !== null && chemistry.oxidizer.boilingPointK < CRYOGENIC_BOILING_LIMIT_K);
}

function estimateRocketThrustN(design: RocketDesign): number {
  const throatAreaM2 = Math.PI * (design.throatDiameterM / 2) ** 2;
  return design.chamberPressureBar * 1e5 * throatAreaM2 * 1.45;
}

/** Deterministically maps physical engine parameters to applicable latent failure modes. */
export function deriveLatentFaultIds(design: EngineDesign): readonly HardwareFaultId[] {
  const latent: HardwareFaultId[] = [];
  if (design.kind === 'rocket') {
    const isLiquid = design.cycle !== 'solid';
    const isCryogenic = isCryogenicPropellant(design.propellant);
    if (isLiquid && (design.chamberPressureBar >= 40 || design.cooling === 'film')) {
      latent.push('combustion-instability');
    }
    if (isLiquid && design.expansionRatio <= 35 && estimateRocketThrustN(design) >= BOOSTER_THRUST_THRESHOLD_N) {
      latent.push('pogo-oscillation');
    }
    if (PUMP_FED_CYCLES.has(design.cycle) && isCryogenic) latent.push('turbopump-cavitation');
    if (design.cooling === 'ablative' || design.cooling === 'film') latent.push('thermal-soakback');
    if (isLiquid && (isCryogenic || design.propellant === 'hypergolic')
      && (design.expansionRatio >= 20 || (design.restarts ?? 0) >= 1)) {
      latent.push('vacuum-valve-freeze');
    }
  } else if (design.cycle !== 'ramjet'
    && (design.pressureRatio >= 10 || (design.cycle === 'afterburner' && design.pressureRatio >= 8))) {
    latent.push('compressor-surge');
  }
  return latent;
}

function isFaultRegimeEntered(faultId: HardwareFaultId, ctx: BurnTelemetryContext): boolean {
  const inletMach = ctx.inletMach ?? 0;
  const gLoad = ctx.peakGLoad ?? (ctx.source === 'flight' ? 2.5 : 1);
  switch (faultId) {
    case 'combustion-instability': return ctx.throttle > 0.88 && ctx.burnDurationSec > 15;
    case 'pogo-oscillation':
      return (ctx.source === 'flight' || gLoad >= 2.2) && ctx.throttle > 0.8 && ctx.burnDurationSec > 18;
    case 'turbopump-cavitation': return ctx.throttle >= 0.82 && ctx.burnDurationSec >= 8;
    case 'thermal-soakback': return ctx.burnDurationSec > 25 && ctx.throttle >= 0.6;
    case 'vacuum-valve-freeze': return ctx.environment === 'vacuum' && Boolean(ctx.isRestart) && ctx.burnDurationSec > 0;
    case 'compressor-surge': return inletMach > 1.3 && ctx.throttle >= 0.7 && ctx.burnDurationSec > 0;
  }
}

function validateBurnContext(ctx: BurnTelemetryContext): void {
  if (!Number.isFinite(ctx.burnDurationSec) || ctx.burnDurationSec < 0) throw new RangeError('Invalid burn duration');
  if (!Number.isFinite(ctx.throttle) || ctx.throttle < 0 || ctx.throttle > 2) throw new RangeError('Invalid throttle');
  if (ctx.inletMach !== undefined && (!Number.isFinite(ctx.inletMach) || ctx.inletMach < 0)) {
    throw new RangeError('Invalid inlet Mach');
  }
  if (ctx.peakGLoad !== undefined && (!Number.isFinite(ctx.peakGLoad) || ctx.peakGLoad < 0)) {
    throw new RangeError('Invalid peak g-load');
  }
}

function summarizeResolvedFixes(faults: readonly EngineFaultState[]) {
  let addedDryMassKg = 0;
  let marginBonus = 0;
  for (const fault of faults) {
    if (fault.status === 'resolved') {
      addedDryMassKg += fault.fixMassKg;
      marginBonus += fault.marginDelta;
    }
  }
  return { addedDryMassKg: round2(addedDryMassKg), marginBonus: round4(marginBonus) };
}

export function createEngineMaturity(design: EngineDesign): EngineMaturity {
  const faults: EngineFaultState[] = deriveLatentFaultIds(design).map((faultId) => ({
    ...HARDWARE_FAULT_CATALOG[faultId],
    status: 'hidden',
    discoveredAtBurnSec: null,
    resolvedAtBurnSec: null,
  }));
  return {
    designKey: canonicalDesignKey(design),
    design,
    totalBurnSec: 0,
    staticFireSec: 0,
    flightBurnSec: 0,
    burnCount: 0,
    ...computeDispersionBands(0),
    addedDryMassKg: 0,
    marginBonus: 0,
    faults,
  };
}

export function evaluateBurnTelemetry(
  maturity: EngineMaturity,
  burnContext: BurnTelemetryContext,
): BurnEvaluationResult {
  validateBurnContext(burnContext);
  const effectiveBurnSec = burnContext.throttle > 0 ? burnContext.burnDurationSec : 0;
  if (effectiveBurnSec === 0) {
    return {
      maturity, newlyDiscovered: [], activeFaults: [], effectiveBurnSec: 0,
      dispersionDelta: { thrustPct: 0, ispPct: 0, thermalPct: 0 },
    };
  }

  const nextTotalBurnSec = round2(maturity.totalBurnSec + effectiveBurnSec);
  const isFlight = burnContext.source === 'flight';
  const nextDispersion = computeDispersionBands(nextTotalBurnSec);
  const newlyDiscovered: EngineFaultState[] = [];
  const activeFaults: EngineFaultState[] = [];

  const nextFaults = maturity.faults.map((fault): EngineFaultState => {
    if (fault.status === 'resolved' || !isFaultRegimeEntered(fault.id, burnContext)) return fault;
    if (fault.status === 'hidden') {
      const discovered: EngineFaultState = { ...fault, status: 'discovered', discoveredAtBurnSec: nextTotalBurnSec };
      newlyDiscovered.push(discovered);
      activeFaults.push(discovered);
      return discovered;
    }
    activeFaults.push(fault);
    return fault;
  });

  const nextMaturity: EngineMaturity = {
    ...maturity,
    totalBurnSec: nextTotalBurnSec,
    staticFireSec: isFlight ? maturity.staticFireSec : round2(maturity.staticFireSec + effectiveBurnSec),
    flightBurnSec: isFlight ? round2(maturity.flightBurnSec + effectiveBurnSec) : maturity.flightBurnSec,
    burnCount: maturity.burnCount + 1,
    ...nextDispersion,
    faults: nextFaults,
  };

  return {
    maturity: nextMaturity,
    newlyDiscovered,
    activeFaults,
    effectiveBurnSec,
    dispersionDelta: {
      thrustPct: round2(maturity.thrustDispersionPct - nextDispersion.thrustDispersionPct),
      ispPct: round2(maturity.ispDispersionPct - nextDispersion.ispDispersionPct),
      thermalPct: round2(maturity.thermalDispersionPct - nextDispersion.thermalDispersionPct),
    },
  };
}

export function applyRootCauseFix(maturity: EngineMaturity, faultId: HardwareFaultId): EngineMaturity {
  const existing = maturity.faults.find((fault) => fault.id === faultId);
  if (!existing || existing.status !== 'discovered') return maturity;

  const nextFaults = maturity.faults.map((fault): EngineFaultState =>
    fault.id === faultId ? { ...fault, status: 'resolved', resolvedAtBurnSec: maturity.totalBurnSec } : fault,
  );
  return { ...maturity, ...summarizeResolvedFixes(nextFaults), faults: nextFaults };
}

export function getEngineSimUncertainty(maturity: EngineMaturity): EngineSimUncertainty {
  let openFaultCount = 0;
  let resolvedFaultCount = 0;
  for (const fault of maturity.faults) {
    if (fault.status === 'discovered') openFaultCount++;
    else if (fault.status === 'resolved') resolvedFaultCount++;
  }
  const maturityLabel: EngineMaturityLabel =
    maturity.thrustDispersionPct <= FLIGHT_PROVEN_THRUST_PCT && openFaultCount === 0
      ? 'FLIGHT-PROVEN'
      : maturity.totalBurnSec >= TESTED_MIN_BURN_SEC || openFaultCount > 0 || resolvedFaultCount > 0
        ? 'TESTED'
        : 'PROTOTYPE';

  return {
    thrustSpreadFrac: round4(maturity.thrustDispersionPct / 100),
    ispSpreadFrac: round4(maturity.ispDispersionPct / 100),
    thermalSpreadFrac: round4(maturity.thermalDispersionPct / 100),
    maturityLabel,
    openFaultCount,
  };
}
