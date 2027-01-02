import type { FlightTelemetrySample } from '../contracts/sim.ts';
import type { BodyId } from '../contracts/world.ts';
import { EARTH_BODY } from './worlds.ts';

export const SCIENCE_REGIME_IDS = [
  'earth-lower-atmo',
  'transonic-aero',
  'earth-upper-atmo',
  'hypersonic-heating',
  'orbital-environment',
  'lunar-surface',
  'mars-entry-atmo',
  'deep-space-rad',
] as const;

export type ScienceRegimeId = (typeof SCIENCE_REGIME_IDS)[number];

export interface KnowledgeTelemetrySample extends FlightTelemetrySample {
  readonly dtSec?: number;
  readonly bodyId?: BodyId | 'mars' | 'deep-space';
  readonly radiationFlux?: number;
}

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

/** Weight 0..1 (occasionally above 1 for peak regimes) for one telemetry sample. */
export function sampleRegimeExcitation(sample: KnowledgeTelemetrySample): Partial<Record<ScienceRegimeId, number>> {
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
