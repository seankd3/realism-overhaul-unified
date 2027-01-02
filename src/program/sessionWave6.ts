import type { EngineDesign } from '../contracts/engine.ts';
import type { VesselBlueprint } from '../contracts/hardware.ts';
import type { CertifiedEngineEntry, CustomCraftEntry } from '../contracts/session.ts';
import { summarizeBlueprintMass } from '../data/craft.ts';
import {
  FRONTIER_AIRFIELDS, type FrontierAirfieldId, type OutpostMilestone,
} from '../data/frontierNetwork.ts';
import { PROPELLANTS } from '../data/propellants.ts';
import { TECH_TREE } from '../data/tech.ts';
import { analyzeEngine, designKey, runStaticFire } from './engineArchitect.ts';
import {
  createInitialFrontierState, proveFrontierRoute, runAutomatedFrontierSortie,
  type AircraftPerformanceSpec, type AutomatedSortieResult, type FrontierFlightReport,
  type FrontierNetworkState, type ProveFrontierRouteResult, type ProvenFrontierRoute,
} from './frontierAviation.ts';
import {
  applyRootCauseFix, createEngineMaturity,
  type EngineFaultState, type EngineMaturity, type FaultStatus, type HardwareFaultId,
} from './hardwareFaults.ts';
import {
  recordStaticFire, research, type Anomaly, type ProgramState, type StaticFireRecord,
} from './progression.ts';
import {
  applyMaturityToAnalysis, assertRunnable, classifyAnomaly, engineDesignToSpec, isObj,
  isValidProgramState, LAB_COST, masteryDelta, parseTechTarget, qualificationFor, SCHEMA_VERSION,
  STARTER_ENGINES, type TechUnlockResult, type TestStandOutcome, type TestStandRunResult,
} from './sessionState.ts';

export { applyMaturityToAnalysis };

export const OUTPOST_UNLOCK_PRESTIGE = 20;
export const OUTPOST_UNLOCK_FUNDS_PER_KG = 60;

export function computeOutpostUnlockRewards(milestones: readonly OutpostMilestone[]): {
  readonly prestigeDelta: number;
  readonly fundsDelta: number;
} {
  let prestigeDelta = 0;
  let fundsDelta = 0;
  for (const m of milestones) {
    prestigeDelta += OUTPOST_UNLOCK_PRESTIGE;
    fundsDelta += Math.round(m.requiredCargoKg * OUTPOST_UNLOCK_FUNDS_PER_KG);
  }
  return { prestigeDelta, fundsDelta };
}

function applyOutpostRewards(state: ProgramState, milestones: readonly OutpostMilestone[]): ProgramState {
  if (milestones.length === 0) return state;
  const { prestigeDelta, fundsDelta } = computeOutpostUnlockRewards(milestones);
  return {
    ...state,
    funds: state.funds + fundsDelta,
    sciencePoints: state.sciencePoints + prestigeDelta,
  };
}

export function applyFrontierProve(
  frontier: FrontierNetworkState,
  programState: ProgramState,
  report: FrontierFlightReport,
  aircraftSpec?: AircraftPerformanceSpec,
): {
  readonly result: ProveFrontierRouteResult; readonly frontier: FrontierNetworkState;
  readonly programState: ProgramState; readonly advanceDays: number;
} {
  const result = proveFrontierRoute(frontier, report, aircraftSpec);
  if (!result.qualified) return { result, frontier, programState, advanceDays: 0 };
  return {
    result, frontier: result.state,
    programState: applyOutpostRewards(programState, result.newlyUnlockedMilestones), advanceDays: 1,
  };
}

export function applyFrontierSortie(
  frontier: FrontierNetworkState,
  programState: ProgramState,
  routeId: string,
  payloadKg: number,
): {
  readonly result: AutomatedSortieResult; readonly frontier: FrontierNetworkState;
  readonly programState: ProgramState; readonly advanceDays: number;
} {
  const result = runAutomatedFrontierSortie(frontier, routeId, payloadKg);
  return {
    result, frontier: result.state,
    programState: applyOutpostRewards(programState, result.newlyUnlockedMilestones), advanceDays: 1,
  };
}

const isAirfieldId = (v: unknown): v is FrontierAirfieldId =>
  typeof v === 'string' && v in FRONTIER_AIRFIELDS;

const isFiniteNonNeg = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0;

const isFinitePos = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v > 0;

function isValidProvenRoute(v: unknown): v is ProvenFrontierRoute {
  return isObj(v)
    && typeof v.id === 'string' && v.id.trim().length > 0
    && typeof v.aircraftBlueprintId === 'string' && v.aircraftBlueprintId.trim().length > 0
    && isAirfieldId(v.originId) && isAirfieldId(v.destinationId) && v.originId !== v.destinationId
    && (v.routeRole === 'cargo' || v.routeRole === 'tanker')
    && isFinitePos(v.distanceKm) && isFiniteNonNeg(v.initialBearingDeg)
    && isFinitePos(v.maxPayloadKg) && isFinitePos(v.fuelBurnKg) && isFinitePos(v.flightDurationSec)
    && isFiniteNonNeg(v.certifiedEpochSec) && isFiniteNonNeg(v.lastProvenEpochSec)
    && typeof v.provenFlights === 'number' && Number.isInteger(v.provenFlights) && v.provenFlights >= 1
    && typeof v.automatedSorties === 'number' && Number.isInteger(v.automatedSorties) && v.automatedSorties >= 0;
}

export function migrateFrontierState(raw: unknown): FrontierNetworkState {
  if (!isObj(raw)) return createInitialFrontierState();
  const provenRoutes: ProvenFrontierRoute[] = Array.isArray(raw.provenRoutes)
    ? raw.provenRoutes.filter(isValidProvenRoute).map(r => structuredClone(r))
    : [];
  const cargoDeliveredKg: Partial<Record<FrontierAirfieldId, number>> = {};
  if (isObj(raw.cargoDeliveredKg)) {
    for (const [key, value] of Object.entries(raw.cargoDeliveredKg)) {
      if (isAirfieldId(key) && isFiniteNonNeg(value)) cargoDeliveredKg[key] = value;
    }
  }
  const unlockedMilestoneIds = Array.isArray(raw.unlockedMilestoneIds)
    ? [...new Set(raw.unlockedMilestoneIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0))]
    : [];
  return { provenRoutes, cargoDeliveredKg, unlockedMilestoneIds };
}

function isEngineDesign(v: unknown): v is EngineDesign {
  if (!isObj(v)) return false;
  if (v.kind === 'jet') {
    return (v.cycle === 'turbojet' || v.cycle === 'afterburner' || v.cycle === 'turbofan' || v.cycle === 'ramjet')
      && isFinitePos(v.airFlowKgS);
  }
  if (v.kind !== 'rocket' || typeof v.propellant !== 'string' || !(v.propellant in PROPELLANTS)) return false;
  const chem = PROPELLANTS[v.propellant as keyof typeof PROPELLANTS];
  const propOk = v.cycle === 'solid' ? v.propellant === 'composite-solid' : chem.kind === 'liquid';
  return propOk && typeof v.cycle === 'string' && typeof v.cooling === 'string'
    && (v.nozzleAlloy === 'stainless' || v.nozzleAlloy === 'nozzle-alloy')
    && isFinitePos(v.chamberPressureBar) && isFinitePos(v.throatDiameterM) && isFinitePos(v.expansionRatio);
}

const isFaultStatus = (v: unknown): v is FaultStatus =>
  v === 'hidden' || v === 'discovered' || v === 'resolved';

function migrateMaturityEntry(raw: unknown): EngineMaturity | null {
  if (!isObj(raw) || !isEngineDesign(raw.design)) return null;
  const design = structuredClone(raw.design);
  let baseline: EngineMaturity;
  try {
    baseline = createEngineMaturity(design);
  } catch {
    return null;
  }
  const rawFaultById = new Map<string, Record<string, unknown>>();
  if (Array.isArray(raw.faults)) {
    for (const f of raw.faults) {
      if (isObj(f) && typeof f.id === 'string') rawFaultById.set(f.id, f);
    }
  }
  const faults: EngineFaultState[] = baseline.faults.map((baseFault) => {
    const saved = rawFaultById.get(baseFault.id);
    if (!saved || !isFaultStatus(saved.status)) return baseFault;
    return {
      ...baseFault,
      status: saved.status,
      discoveredAtBurnSec: isFiniteNonNeg(saved.discoveredAtBurnSec) ? saved.discoveredAtBurnSec : null,
      resolvedAtBurnSec: isFiniteNonNeg(saved.resolvedAtBurnSec) ? saved.resolvedAtBurnSec : null,
    };
  });
  return {
    designKey: baseline.designKey,
    design,
    totalBurnSec: isFiniteNonNeg(raw.totalBurnSec) ? raw.totalBurnSec : 0,
    staticFireSec: isFiniteNonNeg(raw.staticFireSec) ? raw.staticFireSec : 0,
    flightBurnSec: isFiniteNonNeg(raw.flightBurnSec) ? raw.flightBurnSec : 0,
    burnRuns: typeof raw.burnRuns === 'number' && Number.isInteger(raw.burnRuns) && raw.burnRuns >= 0 ? raw.burnRuns : 0,
    faults,
  };
}

export function migrateEngineMaturities(raw: unknown): Record<string, EngineMaturity> {
  if (!isObj(raw)) return {};
  const result: Record<string, EngineMaturity> = {};
  for (const entry of Object.values(raw)) {
    const migrated = migrateMaturityEntry(entry);
    if (migrated) result[migrated.designKey] = migrated;
  }
  return result;
}

export function seedStarterEngineMaturities(): Record<string, EngineMaturity> {
  const map: Record<string, EngineMaturity> = {};
  for (const preset of STARTER_ENGINES) {
    const base = createEngineMaturity(structuredClone(preset.design));
    map[base.designKey] = { ...base, totalBurnSec: 60, staticFireSec: 60, burnRuns: 2 };
  }
  return map;
}

export function syncCertifiedEnginesForMaturity(
  certifiedEngines: CertifiedEngineEntry[],
  programState: ProgramState,
  maturity: EngineMaturity,
): void {
  for (let i = 0; i < certifiedEngines.length; i++) {
    const entry = certifiedEngines[i]!;
    if (designKey(entry.design) !== maturity.designKey) continue;
    const analysis = applyMaturityToAnalysis(analyzeEngine(programState, entry.design), maturity);
    certifiedEngines[i] = {
      ...entry,
      analysis,
      spec: engineDesignToSpec(entry.id, entry.name, entry.design, analysis),
      qualification: qualificationFor(analysis, entry.totalTestBurnSec, entry.testRuns),
    };
  }
}

export function resolveCraftAircraftSpec(
  savedCraft: readonly CustomCraftEntry[],
  blueprintId: string,
): AircraftPerformanceSpec | undefined {
  const id = blueprintId.trim();
  const match = savedCraft.find(c => c.id === id || c.blueprint.customId === id || c.blueprint.id === id);
  return match ? deriveAircraftPerformanceSpec(match.blueprint) : undefined;
}

export function resolveEngineMaturity(
  map: Readonly<Record<string, EngineMaturity>>,
  design: EngineDesign,
): EngineMaturity {
  const key = designKey(design);
  const existing = map[key];
  return existing ? structuredClone(existing) : createEngineMaturity(structuredClone(design));
}

export function storeEngineMaturity(
  map: Record<string, EngineMaturity>,
  maturity: EngineMaturity,
): EngineMaturity {
  const key = designKey(maturity.design);
  const stored: EngineMaturity = { ...structuredClone(maturity), designKey: key };
  map[key] = stored;
  return structuredClone(stored);
}

export function fixEngineFault(
  map: Record<string, EngineMaturity>,
  design: EngineDesign,
  faultId: HardwareFaultId,
): EngineMaturity {
  const current = resolveEngineMaturity(map, design);
  const updated = applyRootCauseFix(current, faultId);
  return storeEngineMaturity(map, updated);
}

/** Derives runway STOL & crosswind performance directly from a blueprint's mass, wings, and thrust. */
export function deriveAircraftPerformanceSpec(blueprint: VesselBlueprint): AircraftPerformanceSpec {
  const { wetMassKg } = summarizeBlueprintMass(blueprint);
  let thrustSLN = 0;
  let wingAreaM2 = 0;
  for (const part of blueprint.parts) {
    if (part.kind === 'engine' && part.engine) thrustSLN += part.engine.maxThrustSLN;
    if (part.kind === 'wing' && part.aeroSurface) {
      wingAreaM2 += part.aeroSurface.spanM * (part.aeroSurface.rootChordM + part.aeroSurface.tipChordM) * 0.5;
    }
  }
  const refAreaM2 = Math.max(8, wingAreaM2 > 1 ? wingAreaM2 : blueprint.referenceAreaM2);
  const safeThrustN = Math.max(12_000, thrustSLN);
  const stallSpeedSq = (2 * wetMassKg * 9.80665) / (1.225 * refAreaM2 * 1.65);
  const accelMS2 = Math.max(1.2, (safeThrustN / Math.max(500, wetMassKg)) * 0.62);
  const takeoffRollSeaLevelM = Math.round(Math.max(180, Math.min(2_400, (1.44 * stallSpeedSq) / (2 * accelMS2))));
  const landingRollSeaLevelM = Math.round(Math.max(160, takeoffRollSeaLevelM * 0.86));
  const maxCrosswindMS = Math.round(Math.max(7.5, Math.min(13.5, 7.2 + refAreaM2 * 0.12)) * 10) / 10;
  return {
    blueprintId: blueprint.customId ?? blueprint.id,
    takeoffRollSeaLevelM,
    landingRollSeaLevelM,
    maxCrosswindMS,
  };
}

export interface ValidatedSessionPayload {
  readonly raw: Record<string, unknown>;
  readonly programState: ProgramState;
  readonly certifiedEngines: CertifiedEngineEntry[];
  readonly savedCraft: CustomCraftEntry[];
}

export function parseSessionJson(json: string): ValidatedSessionPayload | null {
  try {
    const p: unknown = JSON.parse(json);
    if (!isObj(p) || p.version !== SCHEMA_VERSION || !isValidProgramState(p.programState)) return null;
    if (!Array.isArray(p.certifiedEngines) || !Array.isArray(p.savedCraft) || !p.savedCraft.length) return null;
    const okCraft = p.savedCraft.every((c) => isObj(c) && typeof c.id === 'string' && typeof c.name === 'string'
      && (c.mode === 'hangar' || c.mode === 'vab') && isObj(c.blueprint) && Array.isArray(c.blueprint.parts));
    const okEng = p.certifiedEngines.every((e) => isObj(e) && typeof e.id === 'string' && typeof e.name === 'string'
      && isObj(e.design) && (e.design.kind === 'rocket' || e.design.kind === 'jet') && isObj(e.analysis) && isObj(e.spec));
    if (!okCraft || !okEng) return null;
    return {
      raw: p,
      programState: structuredClone(p.programState),
      certifiedEngines: structuredClone(p.certifiedEngines as CertifiedEngineEntry[]),
      savedCraft: structuredClone(p.savedCraft as CustomCraftEntry[]),
    };
  } catch {
    return null;
  }
}

export function applySessionTestStandRun(
  before: ProgramState,
  name: string,
  design: EngineDesign,
  burnSec: number,
  outcome: TestStandOutcome,
  anomalyCause?: string,
  failureKind?: NonNullable<StaticFireRecord['failure']>,
): { readonly programState: ProgramState; readonly result: TestStandRunResult; readonly advanceDays: number } {
  if (!Number.isFinite(burnSec) || burnSec < 0) throw new RangeError('Invalid static-fire burn duration');
  if (outcome === 'completed' && burnSec <= 0) throw new RangeError('Completed static-fire requires positive burn duration');
  const pre = assertRunnable(before, design);
  let next = before;
  let recordedBurnSec = burnSec;
  let anomaly: Anomaly | null = null;
  if (outcome === 'completed' || (outcome === 'aborted' && burnSec > 0)) {
    next = runStaticFire(before, design, { durationSec: burnSec, startupRoll: 0, burnRoll: 0 }).state;
  } else if (outcome === 'aborted') {
    recordedBurnSec = 0;
  } else {
    const fallback: NonNullable<StaticFireRecord['failure']> = burnSec <= 0 ? 'ignition'
      : pre.kind === 'jet' ? (design.kind === 'jet' && design.cycle === 'ramjet' ? 'pressure-loss' : 'turbine')
      : pre.thermalMargin < pre.pressureMargin ? 'burn-through' : 'pressure-loss';
    const raw = failureKind ?? classifyAnomaly(anomalyCause, fallback, design.kind === 'jet');
    const failure: NonNullable<StaticFireRecord['failure']> = raw === 'guidance' || raw === 'recovery' ? fallback : raw;
    anomaly = failure;
    recordedBurnSec = failure === 'ignition' ? 0 : Math.max(0.1, burnSec);
    const operatingPoint: StaticFireRecord['operatingPoint'] = pre.kind === 'rocket'
      ? { kind: 'rocket', chamberPressureBar: pre.chamberPressureBar }
      : { kind: 'jet', turbineInletTempK: pre.turbineInletTempK };
    next = recordStaticFire(before, { durationSec: recordedBurnSec, operatingPoint, failure });
  }
  const analysis = analyzeEngine(next, design);
  return {
    programState: next,
    advanceDays: outcome !== 'aborted' || recordedBurnSec > 0 ? 1 : 0,
    result: {
      name: name.trim() || 'Test Article', outcome, burnSec: recordedBurnSec, anomaly, analysis,
      startupReliability: analysis.startupReliability, burnReliability120S: analysis.burnReliability120S,
      failureProbability120S: analysis.failureProbability120S, masteryEarned: masteryDelta(before, next),
    },
  };
}

export function evaluateSessionTechUnlock(
  state: ProgramState,
  nodeId: string,
): { readonly programState: ProgramState; readonly result: TechUnlockResult; readonly advanceDays: number } {
  const target = parseTechTarget(nodeId);
  if (!target) return { programState: state, result: { ok: false, reason: `Unknown tech node: ${nodeId}` }, advanceDays: 0 };
  const { discipline, tierIndex } = target;
  const failReason = (s: ProgramState, fallback: string) =>
    s.funds < LAB_COST ? `Insufficient funds ($${LAB_COST.toLocaleString()} required)` : fallback;
  if (tierIndex === undefined) {
    const next = research(state, discipline);
    if (next === state) {
      return { programState: state, result: { ok: false, reason: failReason(state, 'Need more hardware test or flight telemetry before further lab analysis') }, advanceDays: 0 };
    }
    return { programState: next, result: { ok: true }, advanceDays: 3 };
  }
  const unlockedCount = state.masteryLevels[discipline] - 1;
  if (tierIndex < unlockedCount) return { programState: state, result: { ok: false, reason: 'Tech node already unlocked' }, advanceDays: 0 };
  if (tierIndex > unlockedCount) return { programState: state, result: { ok: false, reason: 'Unlock prerequisite tier first' }, advanceDays: 0 };
  const node = TECH_TREE[discipline][tierIndex]!;
  if (node.flight && !state.evidence.includes(node.flight)) {
    return { programState: state, result: { ok: false, reason: `Requires ${node.flight} flight telemetry` }, advanceDays: 0 };
  }
  let candidate = state;
  while (candidate.masteryLevels[discipline] <= tierIndex + 1) {
    const stepped = research(candidate, discipline);
    if (stepped === candidate) break;
    candidate = stepped;
  }
  if (candidate.masteryLevels[discipline] > tierIndex + 1) {
    return { programState: candidate, result: { ok: true }, advanceDays: 5 };
  }
  return { programState: state, result: { ok: false, reason: failReason(candidate, `Need more hardware test or flight telemetry to reach ${node.mastery} ${discipline} mastery`) }, advanceDays: 0 };
}
