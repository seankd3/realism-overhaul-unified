import type { EngineAnalysis, EngineDesign, JetAnalysis, JetDesign, RocketAnalysis, RocketDesign } from '../contracts/engine.ts';
import { PROPELLANTS } from '../data/propellants.ts';
import type { ProgramCapabilities } from '../data/tech.ts';
import { jetPoint } from './jet.ts';
import { rocketPoint } from './rocket.ts';
import {
  masteryPoints, recordStaticFire, resolveCapabilities,
  type ProgramState, type StaticFireRecord,
} from './progression.ts';

export type { JetDesign, RocketDesign, EngineDesign } from '../contracts/engine.ts';

/** Qualification removes infant mortality, never the hazard of exceeding physical limits. */
function reliability(margin: number, qualifiedSeconds: number) {
  if (!Number.isFinite(qualifiedSeconds) || qualifiedSeconds < 0) throw new RangeError('Invalid heritage');
  const infant = Math.exp(-qualifiedSeconds / 240);
  const stress = Math.max(0, 0.2 - margin);
  const startupReliability = Math.exp(-(0.002 + 0.06 * infant + 0.12 * stress ** 2));
  const hazardPerSec = 0.00002 + 0.0007 * infant + 0.012 * stress ** 2;
  const burnReliability120S = Math.exp(-120 * hazardPerSec);
  return { startupReliability, hazardPerSec, burnReliability120S,
    failureProbability120S: 1 - startupReliability * burnReliability120S };
}

export function analyzeRocket(
  design: RocketDesign,
  caps: ProgramCapabilities,
  qualifiedSeconds = 0,
  ambientPressurePa?: number,
): RocketAnalysis {
  const point = rocketPoint(design, caps, ambientPressurePa);
  return { ...point, ...reliability(point.designMargin, qualifiedSeconds) };
}

export function analyzeJet(design: JetDesign, caps: ProgramCapabilities, qualifiedSeconds = 0): JetAnalysis {
  const point = jetPoint(design, caps);
  const ratings = reliability(point.designMargin, qualifiedSeconds);
  return { ...point, ...ratings, ...(!point.operable && {
    startupReliability: 0, failureProbability120S: 1, burnReliability120S: 0,
  }) };
}

// Only physical settings distinguish designs. Names, property order and omitted defaults
// cannot reset or transfer qualification. Inlet Mach is a test condition.
export function designKey(d: EngineDesign): string {
  if (d.kind === 'jet') {
    return JSON.stringify([d.cycle, d.airFlowKgS,
      ...(d.cycle === 'ramjet' ? [d.combustorTempK] : [d.pressureRatio, d.turbineInletTempK]),
      d.cycle === 'turbofan' ? d.bypassRatio : 0]);
  }
  return JSON.stringify([d.cycle, d.propellant, d.chamberPressureBar, d.throatDiameterM,
    d.expansionRatio, d.cooling, d.nozzleAlloy, d.gimbalDeg ?? 0,
    ...(d.cycle === 'solid' ? [] : [d.mixtureRatio ?? PROPELLANTS[d.propellant].mixtureRatio,
      d.minThrottle ?? 1, d.restarts ?? 0])]);
}

export function analyzeEngine(state: ProgramState, design: EngineDesign): EngineAnalysis {
  const caps = resolveCapabilities(state);
  const seconds = state.qualifiedSeconds[designKey(design)] ?? 0;
  return design.kind === 'rocket' ? analyzeRocket(design, caps, seconds) : analyzeJet(design, caps, seconds);
}

export interface StaticFireTrial {
  readonly durationSec: number;
  /** Independent uniform draws in [0,1) from the caller's replayable simulation stream. */
  readonly startupRoll: number;
  readonly burnRoll: number;
}

/** Full-power ground test. The caller supplies the propellant and owns inventory accounting. */
export function runStaticFire(state: ProgramState, design: EngineDesign, trial: StaticFireTrial) {
  const { durationSec, startupRoll, burnRoll } = trial;
  if (!(Number.isFinite(durationSec) && durationSec > 0 && startupRoll >= 0 && startupRoll < 1
    && burnRoll >= 0 && burnRoll < 1)) throw new RangeError('Invalid static-fire trial');
  const engine = analyzeEngine(state, design);
  if (!engine.unlocked) throw new RangeError('Engine hardware not unlocked');
  if (engine.kind === 'jet' && !engine.operable) throw new RangeError('Jet cannot run at this inlet condition');

  // Inverse survival function. A high draw gives an early shutdown.
  const started = startupRoll < engine.startupReliability;
  const cutoffSec = started ? -Math.log(burnRoll) / engine.hazardPerSec : 0;
  const actualSec = Math.min(durationSec, cutoffSec);
  let failure: StaticFireRecord['failure'];
  if (!started) failure = 'ignition';
  else if (actualSec < durationSec) {
    if (engine.kind === 'jet') failure = design.cycle === 'ramjet' ? 'pressure-loss' : 'turbine';
    else failure = engine.thermalMargin < engine.pressureMargin ? 'burn-through' : 'pressure-loss';
  }

  const operatingPoint: StaticFireRecord['operatingPoint'] = engine.kind === 'rocket'
    ? { kind: 'rocket', chamberPressureBar: engine.chamberPressureBar }
    : { kind: 'jet', turbineInletTempK: engine.turbineInletTempK };
  const record: StaticFireRecord = { durationSec: actualSec, operatingPoint, failure };
  const measured = recordStaticFire(state, record);
  const key = designKey(design);
  const seconds = state.qualifiedSeconds[key] ?? 0;
  const next = failure ? measured : { ...measured,
    qualifiedSeconds: { ...state.qualifiedSeconds, [key]: seconds + actualSec } };
  const gained = (discipline: 'metallurgy' | 'propulsion' | 'production') =>
    masteryPoints(next, discipline) - masteryPoints(state, discipline);
  return {
    state: next, engine, record, success: !failure, propellantUsedKg: actualSec * engine.massFlowKgS,
    masteryEarned: { propulsion: gained('propulsion'), metallurgy: gained('metallurgy'),
      production: gained('production') },
  };
}
