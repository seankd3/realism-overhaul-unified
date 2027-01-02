import type { FlightTelemetrySample } from '../contracts/sim.ts';
import type { BodyId } from '../contracts/world.ts';
import { EARTH_BODY } from '../data/worlds.ts';

export type ScienceRegimeId =
  | 'earth-lower-atmo'
  | 'transonic-aero'
  | 'earth-upper-atmo'
  | 'hypersonic-heating'
  | 'orbital-environment'
  | 'lunar-surface'
  | 'mars-entry-atmo'
  | 'deep-space-rad';

export type RegimeStatus = 'UNMEASURED' | 'PARTIAL' | 'MEASURED' | 'VERIFIED';

export interface ScienceRegimeMeta {
  readonly id: ScienceRegimeId;
  readonly name: string;
  readonly shortName: string;
  readonly baselineUncertaintyPct: number;
  readonly minUncertaintyPct: number;
  readonly exposureScale: number;
  readonly sensorAdvice: string;
}

export interface RegimeKnowledge {
  readonly regimeId: ScienceRegimeId;
  readonly confidence: number;
  readonly uncertaintyPct: number;
  readonly exposure: number;
  readonly sampleCount: number;
}

export interface KnowledgeState {
  readonly regimes: Readonly<Record<ScienceRegimeId, RegimeKnowledge>>;
  readonly totalSamplesRecorded: number;
}

export interface KnowledgeTelemetrySample extends FlightTelemetrySample {
  readonly dtSec?: number;
  readonly bodyId?: BodyId | 'mars' | 'deep-space';
  readonly radiationFlux?: number;
}

export interface RegimeSummary {
  readonly regimeId: ScienceRegimeId;
  readonly name: string;
  readonly shortName: string;
  readonly status: RegimeStatus;
  readonly confidence: number;
  readonly uncertaintyPct: number;
  readonly baselineUncertaintyPct: number;
  readonly sampleCount: number;
  readonly advice: string;
}

export interface SimPerturbationEnvelope {
  readonly lowerAtmoDensityScale: number;
  readonly upperAtmoDensityScale: number;
  readonly atmosphereDensityScale: number;
  readonly dragScale: number;
  readonly waveDragScale: number;
  readonly heatingScale: number;
  readonly thrustScale: number;
}

export interface RegimeContribution {
  readonly regimeId: ScienceRegimeId;
  readonly weight: number;
  readonly uncertaintyPct: number;
  readonly contributionPct: number;
}

export interface SimPerturbationSet {
  readonly nominal: SimPerturbationEnvelope;
  readonly optimistic: SimPerturbationEnvelope;
  readonly pessimistic: SimPerturbationEnvelope;
  readonly activeRegimes: readonly RegimeContribution[];
}

export const MIN_UNCERTAINTY_PCT = 1;
const MAX_BASELINE_UNCERTAINTY_PCT = 75;

export const SCIENCE_REGIME_IDS: readonly ScienceRegimeId[] = [
  'earth-lower-atmo',
  'transonic-aero',
  'earth-upper-atmo',
  'hypersonic-heating',
  'orbital-environment',
  'lunar-surface',
  'mars-entry-atmo',
  'deep-space-rad',
];

export const SCIENCE_REGIME_META: Readonly<Record<ScienceRegimeId, ScienceRegimeMeta>> = {
  'earth-lower-atmo': {
    id: 'earth-lower-atmo', name: 'Earth Lower Atmosphere (0–35 km)', shortName: 'Lower Atmo',
    baselineUncertaintyPct: 6, minUncertaintyPct: MIN_UNCERTAINTY_PCT, exposureScale: 180,
    sensorAdvice: 'Fly instrumented climbs between 0.5–35 km to calibrate lower-atmosphere density and winds.',
  },
  'transonic-aero': {
    id: 'transonic-aero', name: 'Transonic & Supersonic Aero', shortName: 'Transonic Aero',
    baselineUncertaintyPct: 30, minUncertaintyPct: MIN_UNCERTAINTY_PCT, exposureScale: 55,
    sensorAdvice: 'Fly an X-plane or test probe through Mach 0.8–2.5 to narrow transonic drag and pitch-trim uncertainty.',
  },
  'earth-upper-atmo': {
    id: 'earth-upper-atmo', name: 'Earth Upper Atmosphere (>35 km)', shortName: 'Upper Atmo',
    baselineUncertaintyPct: 48, minUncertaintyPct: MIN_UNCERTAINTY_PCT, exposureScale: 85,
    sensorAdvice: 'Fly a sounding probe above 40 km to narrow Upper Atmosphere uncertainty.',
  },
  'hypersonic-heating': {
    id: 'hypersonic-heating', name: 'Hypersonic Heating & Entry', shortName: 'Hypersonic Heat',
    baselineUncertaintyPct: 60, minUncertaintyPct: MIN_UNCERTAINTY_PCT, exposureScale: 70,
    sensorAdvice: 'Collect Mach 3+ high-heat-flux telemetry on fast ascents or re-entries to narrow heating uncertainty.',
  },
  'orbital-environment': {
    id: 'orbital-environment', name: 'Orbital & Exosphere Environment', shortName: 'Orbital Env',
    baselineUncertaintyPct: 40, minUncertaintyPct: MIN_UNCERTAINTY_PCT, exposureScale: 130,
    sensorAdvice: 'Reach >100 km space and low-Earth orbit to characterize exospheric drag and vacuum thermal balance.',
  },
  'lunar-surface': {
    id: 'lunar-surface', name: 'Lunar Gravity & Surface', shortName: 'Lunar Surface',
    baselineUncertaintyPct: 55, minUncertaintyPct: MIN_UNCERTAINTY_PCT, exposureScale: 120,
    sensorAdvice: 'Dispatch a lunar flyby, impactor, or lander probe to measure lunar mascons and surface regolith.',
  },
  'mars-entry-atmo': {
    id: 'mars-entry-atmo', name: 'Mars Entry Atmosphere', shortName: 'Mars Entry',
    baselineUncertaintyPct: 75, minUncertaintyPct: MIN_UNCERTAINTY_PCT, exposureScale: 120,
    sensorAdvice: 'Send a Mars atmospheric entry probe to measure entry density scale height and shock-layer heating.',
  },
  'deep-space-rad': {
    id: 'deep-space-rad', name: 'Deep-Space Radiation', shortName: 'Deep-Space Rad',
    baselineUncertaintyPct: 65, minUncertaintyPct: MIN_UNCERTAINTY_PCT, exposureScale: 160,
    sensorAdvice: 'Fly a radiation dosimeter past the Van Allen belts to bound interplanetary electronics degradation.',
  },
};

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
const round2 = (v: number) => Math.round(v * 100) / 100;
const round4 = (v: number) => Math.round(v * 10_000) / 10_000;

export function uncertaintyToConfidence(uncertaintyPct: number): number {
  const span = MAX_BASELINE_UNCERTAINTY_PCT - MIN_UNCERTAINTY_PCT;
  return round2(clamp(1 - (uncertaintyPct - MIN_UNCERTAINTY_PCT) / span, 0, 1));
}

export function classifyRegimeStatus(uncertaintyPct: number): RegimeStatus {
  if (uncertaintyPct <= 2.5) return 'VERIFIED';
  if (uncertaintyPct <= 15) return 'MEASURED';
  if (uncertaintyPct <= 35) return 'PARTIAL';
  return 'UNMEASURED';
}

function makeRegimeKnowledge(id: ScienceRegimeId, exposure: number, sampleCount: number): RegimeKnowledge {
  const meta = SCIENCE_REGIME_META[id];
  const safeExposure = Math.max(0, exposure);
  const raw =
    meta.minUncertaintyPct +
    (meta.baselineUncertaintyPct - meta.minUncertaintyPct) * Math.exp(-safeExposure / meta.exposureScale);
  const uncertaintyPct = round2(clamp(raw, meta.minUncertaintyPct, meta.baselineUncertaintyPct));
  return {
    regimeId: id,
    confidence: uncertaintyToConfidence(uncertaintyPct),
    uncertaintyPct,
    exposure: round2(safeExposure),
    sampleCount,
  };
}

/** 1951 program baseline: lower atmosphere measured, upper/supersonic/space regimes highly uncertain. */
export function createInitialKnowledgeState(): KnowledgeState {
  const regimes = {} as Record<ScienceRegimeId, RegimeKnowledge>;
  for (const id of SCIENCE_REGIME_IDS) regimes[id] = makeRegimeKnowledge(id, 0, 0);
  return { regimes, totalSamplesRecorded: 0 };
}

/** Fully verified (±1%) science baseline across all 8 aerospace regimes. */
export function createVerifiedKnowledgeState(): KnowledgeState {
  const regimes = {} as Record<ScienceRegimeId, RegimeKnowledge>;
  for (const id of SCIENCE_REGIME_IDS) {
    const meta = SCIENCE_REGIME_META[id];
    regimes[id] = {
      regimeId: id, confidence: 1, uncertaintyPct: meta.minUncertaintyPct,
      exposure: meta.exposureScale * 10, sampleCount: 500,
    };
  }
  return { regimes, totalSamplesRecorded: 4000 };
}

function sampleRegimeExcitation(sample: KnowledgeTelemetrySample): Partial<Record<ScienceRegimeId, number>> {
  const out: Partial<Record<ScienceRegimeId, number>> = {};
  const body = sample.bodyId ?? 'earth';
  if (body === 'moon') { out['lunar-surface'] = 1.0; return out; }
  if (body === 'mars') { out['mars-entry-atmo'] = 1.0; return out; }
  if (body === 'deep-space') { out['deep-space-rad'] = 1.0; return out; }

  if (
    sample.onGround || sample.clampsAttached ||
    sample.phase === 'pad-clamped' || sample.phase === 'runway' || sample.phase === 'landed'
  ) return out;

  const alt = Number.isFinite(sample.altitudeM) ? sample.altitudeM : 0;
  const mach = Number.isFinite(sample.mach) ? sample.mach : 0;
  const q = Number.isFinite(sample.dynamicPressurePa) ? sample.dynamicPressurePa : 0;
  const heat = Number.isFinite(sample.stagnationHeatFluxWM2) ? sample.stagnationHeatFluxWM2 : 0;

  if (alt >= 200 && alt <= 35_000 && q >= 250) {
    out['earth-lower-atmo'] = 0.5 + 0.5 * clamp(alt / 25_000, 0, 1);
  }
  if (alt > 35_000 && alt <= EARTH_BODY.atmosphereHeightM) {
    out['earth-upper-atmo'] = alt <= 105_000 ? 1.0 : 0.45;
  }
  if (alt < 85_000 && q >= 500 && mach >= 0.75 && mach <= 3.5) {
    out['transonic-aero'] = mach >= 0.85 && mach <= 2.2 ? 1.0 : 0.65;
  }
  if ((mach >= 3.0 && q >= 150) || heat >= 15_000) {
    out['hypersonic-heating'] = clamp(Math.max((mach - 2.5) / 2.5, heat / 80_000), 0.35, 1.4);
  }
  if (alt >= 100_000 || sample.phase === 'orbit') {
    out['orbital-environment'] = sample.phase === 'orbit' ? 1.4 : 0.55;
  }
  if (sample.radiationFlux !== undefined && Number.isFinite(sample.radiationFlux) && sample.radiationFlux > 0) {
    out['deep-space-rad'] = clamp(sample.radiationFlux, 0.2, 1.5);
  }
  return out;
}

/** Deterministic pure update: flight telemetry narrows uncertainty with diminishing returns toward ±1%. */
export function recordFlightKnowledge(
  state: KnowledgeState,
  telemetrySamples: readonly KnowledgeTelemetrySample[],
): KnowledgeState {
  if (telemetrySamples.length === 0) return state;

  const exposureDelta: Partial<Record<ScienceRegimeId, number>> = {};
  const countDelta: Partial<Record<ScienceRegimeId, number>> = {};
  let validSamples = 0;

  for (const sample of telemetrySamples) {
    const excitation = sampleRegimeExcitation(sample);
    const keys = Object.keys(excitation) as ScienceRegimeId[];
    if (keys.length === 0) continue;

    validSamples++;
    const dt = clamp(sample.dtSec ?? 1.0, 0.02, 5.0);
    for (const id of keys) {
      const weight = excitation[id] ?? 0;
      if (weight <= 0) continue;
      exposureDelta[id] = (exposureDelta[id] ?? 0) + dt * weight;
      countDelta[id] = (countDelta[id] ?? 0) + 1;
    }
  }

  if (validSamples === 0) return state;

  const nextRegimes = { ...state.regimes } as Record<ScienceRegimeId, RegimeKnowledge>;
  for (const id of SCIENCE_REGIME_IDS) {
    const dExp = exposureDelta[id];
    const dCnt = countDelta[id];
    if (!dExp || !dCnt) continue;
    const prev = state.regimes[id];
    nextRegimes[id] = makeRegimeKnowledge(id, prev.exposure + dExp, prev.sampleCount + dCnt);
  }

  return { regimes: nextRegimes, totalSamplesRecorded: state.totalSamplesRecorded + validSamples };
}

export function getRegimeSummary(state: KnowledgeState): readonly RegimeSummary[] {
  return SCIENCE_REGIME_IDS.map((id) => {
    const meta = SCIENCE_REGIME_META[id];
    const entry = state.regimes[id];
    const status = classifyRegimeStatus(entry.uncertaintyPct);
    const advice = status === 'VERIFIED'
      ? `Verified (±${entry.uncertaintyPct.toFixed(1)}%): simulator matches flight telemetry in this regime.`
      : meta.sensorAdvice;
    return {
      regimeId: id, name: meta.name, shortName: meta.shortName, status,
      confidence: entry.confidence, uncertaintyPct: entry.uncertaintyPct,
      baselineUncertaintyPct: meta.baselineUncertaintyPct, sampleCount: entry.sampleCount, advice,
    };
  });
}

/** Derives nominal/optimistic/pessimistic physical perturbation envelopes from measured science knowledge. */
export function computeSimPerturbations(
  knowledge: KnowledgeState,
  maxAltitudeHintM: number,
  maxMachHint: number,
): SimPerturbationSet {
  const alt = Math.max(0, Number.isFinite(maxAltitudeHintM) ? maxAltitudeHintM : 0);
  const mach = Math.max(0, Number.isFinite(maxMachHint) ? maxMachHint : 0);

  const wLower = alt > 40_000 ? 0.55 : 1.0;
  const wTrans = mach >= 0.65 ? clamp((mach - 0.5) / 0.8, 0.25, 1.0) : 0.15;
  const wUpper = alt > 22_000 ? clamp((alt - 22_000) / 38_000, 0, 1.0) : 0;
  const wHyper = mach >= 2.2 || alt >= 60_000
    ? clamp(Math.max((mach - 2.0) / 2.2, (alt - 55_000) / 70_000), 0, 1.0) : 0;
  const wOrbit = alt >= 90_000 ? clamp((alt - 85_000) / 95_000, 0, 0.85) : 0;

  const uLower = knowledge.regimes['earth-lower-atmo'].uncertaintyPct / 100;
  const uTrans = knowledge.regimes['transonic-aero'].uncertaintyPct / 100;
  const uUpper = knowledge.regimes['earth-upper-atmo'].uncertaintyPct / 100;
  const uHyper = knowledge.regimes['hypersonic-heating'].uncertaintyPct / 100;
  const uOrbit = knowledge.regimes['orbital-environment'].uncertaintyPct / 100;

  const lowerAtmoDelta = clamp(0.65 * uLower, 0.005, 0.35);
  const upperAtmoDelta = clamp(0.95 * uUpper, 0.008, 0.60);
  const blendedAtmoDelta = wUpper > 0
    ? (wLower * lowerAtmoDelta + wUpper * upperAtmoDelta) / (wLower + wUpper) : lowerAtmoDelta;

  const dragDelta = clamp(0.45 * uLower + 0.55 * wTrans * uTrans + 0.20 * wUpper * uUpper, 0.005, 0.45);
  const waveDragDelta = clamp(0.95 * Math.max(0.25, wTrans) * uTrans, 0.005, 0.55);
  const heatingDelta = clamp(
    0.95 * (wHyper * uHyper + (1 - wHyper) * (0.4 * uTrans + 0.6 * uUpper)), 0.008, 0.65,
  );

  const weightSum = wLower + wTrans + wUpper + 0.5 * wHyper + 0.4 * wOrbit;
  const weightedUncertainty =
    (wLower * uLower + wTrans * uTrans + wUpper * uUpper + 0.5 * wHyper * uHyper + 0.4 * wOrbit * uOrbit) /
    Math.max(1e-6, weightSum);
  const thrustDelta = clamp(0.18 * weightedUncertainty, 0.001, 0.14);

  const nominal: SimPerturbationEnvelope = {
    lowerAtmoDensityScale: 1, upperAtmoDensityScale: 1, atmosphereDensityScale: 1,
    dragScale: 1, waveDragScale: 1, heatingScale: 1, thrustScale: 1,
  };
  const optimistic: SimPerturbationEnvelope = {
    lowerAtmoDensityScale: round4(Math.max(0.6, 1 - lowerAtmoDelta)),
    upperAtmoDensityScale: round4(Math.max(0.35, 1 - upperAtmoDelta)),
    atmosphereDensityScale: round4(Math.max(0.4, 1 - blendedAtmoDelta)),
    dragScale: round4(Math.max(0.45, 1 - dragDelta)),
    waveDragScale: round4(Math.max(0.35, 1 - waveDragDelta)),
    heatingScale: round4(Math.max(0.35, 1 - heatingDelta)),
    thrustScale: round4(1 + thrustDelta),
  };
  const pessimistic: SimPerturbationEnvelope = {
    lowerAtmoDensityScale: round4(1 + lowerAtmoDelta),
    upperAtmoDensityScale: round4(1 + upperAtmoDelta),
    atmosphereDensityScale: round4(1 + blendedAtmoDelta),
    dragScale: round4(1 + dragDelta),
    waveDragScale: round4(1 + waveDragDelta),
    heatingScale: round4(1 + heatingDelta),
    thrustScale: round4(Math.max(0.7, 1 - thrustDelta)),
  };

  const candidates: readonly { readonly regimeId: ScienceRegimeId; readonly weight: number }[] = [
    { regimeId: 'earth-lower-atmo', weight: wLower },
    { regimeId: 'transonic-aero', weight: wTrans },
    { regimeId: 'earth-upper-atmo', weight: wUpper },
    { regimeId: 'hypersonic-heating', weight: wHyper },
    { regimeId: 'orbital-environment', weight: wOrbit },
  ];
  const activeRegimes: RegimeContribution[] = candidates
    .filter((c) => c.weight > 0.05)
    .map((c) => {
      const uncertaintyPct = knowledge.regimes[c.regimeId].uncertaintyPct;
      return {
        regimeId: c.regimeId, weight: round2(c.weight),
        uncertaintyPct, contributionPct: round2(c.weight * uncertaintyPct),
      };
    })
    .sort((a, b) => b.contributionPct - a.contributionPct);

  return { nominal, optimistic, pessimistic, activeRegimes };
}
