import {
  SCIENCE_REGIME_IDS,
  sampleRegimeExcitation,
  type KnowledgeTelemetrySample,
  type ScienceRegimeId,
} from '../data/science.ts';

export type { KnowledgeTelemetrySample, ScienceRegimeId };
export { SCIENCE_REGIME_IDS, sampleRegimeExcitation };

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

/** Raw measured facts only. Uncertainty and confidence are derived on read. */
export interface RegimeKnowledge {
  readonly regimeId: ScienceRegimeId;
  readonly exposureSec: number;
  readonly samples: number;
}

export interface RegimeMetrics {
  readonly uncertaintyPct: number;
  readonly confidence: number;
  readonly status: RegimeStatus;
}

export interface KnowledgeState {
  readonly regimes: Readonly<Record<ScienceRegimeId, RegimeKnowledge>>;
  readonly totalSamplesRecorded: number;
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

function rawExposure(entry: RegimeKnowledge | Record<string, unknown> | undefined): number {
  if (!entry) return 0;
  const rec = entry as Record<string, unknown>;
  const value = rec.exposureSec ?? rec.exposure;
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : 0;
}

function rawSamples(entry: RegimeKnowledge | Record<string, unknown> | undefined): number {
  if (!entry) return 0;
  const rec = entry as Record<string, unknown>;
  const value = rec.samples ?? rec.sampleCount;
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;
}

export function getRegimeMetrics(state: KnowledgeState, id: ScienceRegimeId): RegimeMetrics {
  const meta = SCIENCE_REGIME_META[id];
  const exposure = rawExposure(state.regimes[id]);
  const raw = meta.minUncertaintyPct
    + (meta.baselineUncertaintyPct - meta.minUncertaintyPct) * Math.exp(-exposure / meta.exposureScale);
  const uncertaintyPct = round2(clamp(raw, meta.minUncertaintyPct, meta.baselineUncertaintyPct));
  return { uncertaintyPct, confidence: uncertaintyToConfidence(uncertaintyPct), status: classifyRegimeStatus(uncertaintyPct) };
}

function makeRegimeKnowledge(id: ScienceRegimeId, exposureSec: number, samples: number): RegimeKnowledge {
  return { regimeId: id, exposureSec: round2(Math.max(0, exposureSec)), samples: Math.max(0, Math.round(samples)) };
}

export function createInitialKnowledgeState(): KnowledgeState {
  const regimes = {} as Record<ScienceRegimeId, RegimeKnowledge>;
  for (const id of SCIENCE_REGIME_IDS) regimes[id] = makeRegimeKnowledge(id, 0, 0);
  return { regimes, totalSamplesRecorded: 0 };
}

export function createVerifiedKnowledgeState(): KnowledgeState {
  const regimes = {} as Record<ScienceRegimeId, RegimeKnowledge>;
  for (const id of SCIENCE_REGIME_IDS) {
    regimes[id] = makeRegimeKnowledge(id, SCIENCE_REGIME_META[id].exposureScale * 10, 500);
  }
  return { regimes, totalSamplesRecorded: 4000 };
}

export function migrateKnowledgeState(raw: unknown): KnowledgeState {
  if (!raw || typeof raw !== 'object') return createInitialKnowledgeState();
  const rec = raw as Record<string, unknown>;
  if (!rec.regimes || typeof rec.regimes !== 'object') return createInitialKnowledgeState();
  const regimes = {} as Record<ScienceRegimeId, RegimeKnowledge>;
  const src = rec.regimes as Record<string, unknown>;
  for (const id of SCIENCE_REGIME_IDS) {
    const entry = src[id];
    if (!entry || typeof entry !== 'object') return createInitialKnowledgeState();
    regimes[id] = makeRegimeKnowledge(id, rawExposure(entry as RegimeKnowledge), rawSamples(entry as RegimeKnowledge));
  }
  const total = typeof rec.totalSamplesRecorded === 'number' && Number.isFinite(rec.totalSamplesRecorded)
    ? Math.max(0, rec.totalSamplesRecorded) : 0;
  return { regimes, totalSamplesRecorded: total };
}

export function recordFlightExposure(
  state: KnowledgeState,
  exposureByRegime: Partial<Record<ScienceRegimeId, number>>,
  sampleCount: number,
): KnowledgeState {
  const nextRegimes = { ...state.regimes } as Record<ScienceRegimeId, RegimeKnowledge>;
  let touched = false;
  for (const id of SCIENCE_REGIME_IDS) {
    const dExp = exposureByRegime[id];
    if (dExp === undefined || !Number.isFinite(dExp) || dExp <= 0) continue;
    const prev = state.regimes[id];
    nextRegimes[id] = makeRegimeKnowledge(id, rawExposure(prev) + dExp, rawSamples(prev) + Math.max(1, sampleCount));
    touched = true;
  }
  if (!touched) return state;
  return { regimes: nextRegimes, totalSamplesRecorded: state.totalSamplesRecorded + Math.max(0, sampleCount) };
}

export function recordFlightKnowledge(
  state: KnowledgeState,
  telemetrySamples: readonly KnowledgeTelemetrySample[],
): KnowledgeState {
  if (telemetrySamples.length === 0) return state;
  const exposureDelta: Partial<Record<ScienceRegimeId, number>> = {};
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
    }
  }
  if (validSamples === 0) return state;
  return recordFlightExposure(state, exposureDelta, validSamples);
}

export function getRegimeSummary(state: KnowledgeState): readonly RegimeSummary[] {
  return SCIENCE_REGIME_IDS.map((id) => {
    const meta = SCIENCE_REGIME_META[id];
    const metrics = getRegimeMetrics(state, id);
    const advice = metrics.status === 'VERIFIED'
      ? `Verified (±${metrics.uncertaintyPct.toFixed(1)}%): simulator matches flight telemetry in this regime.`
      : meta.sensorAdvice;
    return {
      regimeId: id, name: meta.name, shortName: meta.shortName, status: metrics.status,
      confidence: metrics.confidence, uncertaintyPct: metrics.uncertaintyPct,
      baselineUncertaintyPct: meta.baselineUncertaintyPct, sampleCount: rawSamples(state.regimes[id]), advice,
    };
  });
}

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

  const uLower = getRegimeMetrics(knowledge, 'earth-lower-atmo').uncertaintyPct / 100;
  const uTrans = getRegimeMetrics(knowledge, 'transonic-aero').uncertaintyPct / 100;
  const uUpper = getRegimeMetrics(knowledge, 'earth-upper-atmo').uncertaintyPct / 100;
  const uHyper = getRegimeMetrics(knowledge, 'hypersonic-heating').uncertaintyPct / 100;
  const uOrbit = getRegimeMetrics(knowledge, 'orbital-environment').uncertaintyPct / 100;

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
      const uncertaintyPct = getRegimeMetrics(knowledge, c.regimeId).uncertaintyPct;
      return {
        regimeId: c.regimeId, weight: round2(c.weight),
        uncertaintyPct, contributionPct: round2(c.weight * uncertaintyPct),
      };
    })
    .sort((a, b) => b.contributionPct - a.contributionPct);

  return { nominal, optimistic, pessimistic, activeRegimes };
}
