import type { EngineAnalysis, EngineDesign, JetCycle } from '../contracts/engine.ts';
import type { EngineSpec } from '../contracts/hardware.ts';
import type { TechDisciplineId } from '../contracts/program.ts';
import type {
  EngineQualification, PayloadDeliverySummary, SavedComponentEntry,
} from '../contracts/session.ts';
import type { FlightTelemetrySample } from '../contracts/sim.ts';
import type { WorkbenchDesign } from '../contracts/workbench.ts';
import type { SiteId } from '../contracts/world.ts';
import type { ScienceRegimeId } from '../data/science.ts';
import { DISCIPLINES, TECH_TREE, type Discipline } from '../data/tech.ts';
import { EARTH_BODY, STANDARD_GRAVITY_MS2 } from '../data/worlds.ts';
import { analyzeEngine } from './engineArchitect.ts';
import { getEngineMaturityMetrics, type EngineMaturity } from './hardwareFaults.ts';
import {
  createInitialHeritageState, deserializeHeritageState, recordCrewFlightOutcome,
  type HeritageState,
} from './crew.ts';
import {
  masteryPoints, recordDiscovery, recordFlight, scientificDiscovery,
  type Anomaly, type ProgramState,
} from './progression.ts';
import {
  createInitialKnowledgeState, migrateKnowledgeState, recordFlightExposure, recordFlightKnowledge,
  type KnowledgeState,
} from './simFidelity.ts';
import {
  evaluatePayloadDelivery, getPayloadContract, type AchievedOrbit,
} from './payloads.ts';
import { type SpaceportState } from './spaceport.ts';

export const START_EPOCH_MS = Date.UTC(1951, 0, 1);
export const DAY_SEC = 86_400;
export const LAB_COST = 50_000;
export const SCHEMA_VERSION = 1;

export interface StarterEnginePreset { readonly id: string; readonly name: string; readonly design: EngineDesign; }
export type TestStandOutcome = 'completed' | 'aborted' | 'failed';
export interface TestStandRunResult {
  readonly name: string; readonly outcome: TestStandOutcome; readonly burnSec: number;
  readonly anomaly: Anomaly | null; readonly analysis: EngineAnalysis;
  readonly startupReliability: number; readonly burnReliability120S: number; readonly failureProbability120S: number;
  readonly masteryEarned: Readonly<Partial<Record<TechDisciplineId, number>>>;
}
export type FlightOutcome = 'recovered' | 'anomaly-survived' | 'lost';
export interface FlightDebriefInput {
  readonly craftName: string; readonly craftId?: string; readonly siteId: SiteId; readonly durationSec: number;
  readonly peakAltitudeM: number; readonly peakMach: number;
  readonly peakDynamicPressurePa: number; readonly peakGLoad: number;
  readonly telemetrySamples?: readonly FlightTelemetrySample[]; readonly anomalyCause?: string;
  readonly crewed?: boolean; readonly outcome?: FlightOutcome;
  readonly regimeExposureSec?: Partial<Record<ScienceRegimeId, number>>;
  readonly regimeSampleCount?: number;
  readonly achievedOrbit?: AchievedOrbit;
  readonly carriesPayload?: boolean;
  readonly launched?: boolean;
}
export interface TechUnlockResult { readonly ok: boolean; readonly reason?: string; }

export const isAirborneSample = (s: FlightTelemetrySample) =>
  !s.onGround && !s.clampsAttached && s.phase !== 'pad-clamped' && s.phase !== 'runway' && s.phase !== 'landed';
export const hitAtmoMach = (samples: readonly FlightTelemetrySample[], mach: number) => samples.some(
  (s) => isAirborneSample(s) && s.altitudeM < EARTH_BODY.atmosphereHeightM && s.dynamicPressurePa >= 1000 && s.mach >= mach,
);

export const MILESTONES: readonly {
  readonly label: string; readonly prestige: number; readonly grantFunds: number;
  readonly check: (samples: readonly FlightTelemetrySample[]) => boolean;
}[] = [
  { label: 'Sound Barrier Mach 1', prestige: 15, grantFunds: 250_000, check: (s) => hitAtmoMach(s, 1) },
  { label: 'Mach 2', prestige: 25, grantFunds: 400_000, check: (s) => hitAtmoMach(s, 2) },
  { label: 'Karman Line 100 km', prestige: 50, grantFunds: 750_000, check: (s) => s.some((x) => isAirborneSample(x) && x.altitudeM >= 100_000) },
];

const JET_ENVELOPE: Readonly<Record<JetCycle, readonly [maxMach: number, serviceCeilingM: number]>> = {
  turbojet: [2.1, 20_000], afterburner: [2.6, 24_000], turbofan: [1.2, 16_000], ramjet: [4.5, 32_000],
};

export const STARTER_ENGINES: readonly StarterEnginePreset[] = [
  { id: 'starter-alox-1', name: 'A-1 Alcohol/LOX Thruster', design: {
    kind: 'rocket', propellant: 'alcohol-lox', cycle: 'pressure-fed', cooling: 'film',
    nozzleAlloy: 'stainless', chamberPressureBar: 20, throatDiameterM: 0.15, expansionRatio: 4.5, gimbalDeg: 4, minThrottle: 0.6 } },
  { id: 'starter-kerolox-1', name: 'K-1 Kerolox Sounding Engine', design: {
    kind: 'rocket', propellant: 'kerolox', cycle: 'pressure-fed', cooling: 'film',
    nozzleAlloy: 'stainless', chamberPressureBar: 22, throatDiameterM: 0.17, expansionRatio: 5, gimbalDeg: 5, minThrottle: 0.6 } },
  { id: 'starter-turbojet-1', name: 'J-51 Axial Turbojet', design: {
    kind: 'jet', cycle: 'turbojet', airFlowKgS: 78, pressureRatio: 7.5, turbineInletTempK: 1060 } },
];

export function applyMaturityToAnalysis(analysis: EngineAnalysis, maturity?: EngineMaturity): EngineAnalysis {
  if (!maturity) return analysis;
  const { addedDryMassKg, marginBonus } = getEngineMaturityMetrics(maturity);
  if (addedDryMassKg === 0 && marginBonus === 0) return analysis;
  const dryMassKg = analysis.dryMassKg + addedDryMassKg;
  const designMargin = analysis.designMargin + marginBonus;
  const weightN = dryMassKg * STANDARD_GRAVITY_MS2;
  if (analysis.kind === 'rocket') {
    return {
      ...analysis, dryMassKg, designMargin,
      thrustWeightRatio: weightN > 0 ? analysis.maxThrustSLN / weightN : 0,
      vacuumThrustWeightRatio: weightN > 0 ? analysis.maxThrustVacN / weightN : 0,
    };
  }
  return { ...analysis, dryMassKg, designMargin, thrustWeightRatio: weightN > 0 ? analysis.thrustN / weightN : 0 };
}

export function engineDesignToSpec(id: string, name: string, design: EngineDesign, analysis: EngineAnalysis): EngineSpec {
  if (design.kind !== analysis.kind) throw new TypeError('Engine design kind does not match analysis kind');
  if (analysis.kind === 'rocket') {
    const rocket = design as Extract<EngineDesign, { kind: 'rocket' }>;
    return {
      id, name, kind: 'rocket', dryMassKg: analysis.dryMassKg, maxThrustVacN: analysis.maxThrustVacN,
      maxThrustSLN: analysis.maxThrustSLN, ispVacS: analysis.ispVacS, ispSLS: analysis.ispSLS,
      exitAreaM2: analysis.exitAreaM2, chamberPressurePa: analysis.chamberPressurePa, minThrottle: analysis.minThrottle,
      gimbalRangeDeg: rocket.gimbalDeg ?? 0,
    };
  }
  const jet = design as Extract<EngineDesign, { kind: 'jet' }>;
  const hasAb = jet.cycle === 'afterburner';
  const abMult = 1.5;
  const maxThrustSLN = hasAb ? analysis.thrustN / abMult : analysis.thrustN;
  const rawIsp = analysis.massFlowKgS > 1e-9 ? analysis.thrustN / (analysis.massFlowKgS * STANDARD_GRAVITY_MS2) : 0;
  const ispS = hasAb ? rawIsp * 1.95 : rawIsp;
  const pr = jet.cycle === 'ramjet' ? (1 + 0.2 * jet.inletMach ** 2) ** 3.5 : jet.pressureRatio;
  const [maxMach, serviceCeilingM] = JET_ENVELOPE[jet.cycle];
  return {
    id, name, kind: 'jet', dryMassKg: analysis.dryMassKg, maxThrustVacN: maxThrustSLN, maxThrustSLN,
    ispVacS: ispS, ispSLS: ispS, exitAreaM2: Math.max(0.08, jet.airFlowKgS / 180),
    chamberPressurePa: EARTH_BODY.seaLevelPressurePa * pr, minThrottle: 0.05,
    ...(hasAb ? { afterburnerMultiplier: abMult } : {}), maxMach, serviceCeilingM,
  };
}

export const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isDiscipline = (v: string): v is Discipline => (DISCIPLINES as readonly string[]).includes(v);
export const slugify = (v: string) => v.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'engine';
export const formatDate = (epochSec: number) => new Date(START_EPOCH_MS + Math.floor(epochSec) * 1000).toISOString().slice(0, 10);

export function assertRunnable(state: ProgramState, design: EngineDesign): EngineAnalysis {
  const analysis = analyzeEngine(state, design);
  if (!analysis.unlocked) throw new RangeError('Engine hardware not unlocked');
  if (analysis.kind === 'jet' && !analysis.operable) throw new RangeError('Jet cannot run at this inlet condition');
  return analysis;
}

export function parseTechTarget(nodeId: string): { readonly discipline: Discipline; readonly tierIndex?: number } | null {
  const s = nodeId.trim();
  if (!s) return null;
  if (isDiscipline(s)) return { discipline: s };
  if (s === 'metallurgy') return { discipline: 'materials' };
  if (s === 'production') return { discipline: 'structures' };
  const m = /^([a-z-]+)[:/-](\d+)$/.exec(s);
  if (m && isDiscipline(m[1]!)) {
    const idx = Number(m[2]);
    return Number.isInteger(idx) && idx >= 0 && idx < TECH_TREE[m[1]].length ? { discipline: m[1], tierIndex: idx } : null;
  }
  const lower = s.toLowerCase();
  for (const d of DISCIPLINES) {
    const idx = TECH_TREE[d].findIndex((n) => n.name.toLowerCase() === lower);
    if (idx >= 0) return { discipline: d, tierIndex: idx };
  }
  return null;
}

export function classifyAnomaly(cause: string | undefined, fallback: Anomaly, jetThermal = false): Anomaly {
  const t = cause?.toLowerCase().trim() ?? '';
  if (t.includes('ignit')) return 'ignition';
  if (t.includes('press') || t.includes('pump') || t.includes('feed')) return 'pressure-loss';
  if (t.includes('turbin') || t.includes('blade') || t.includes('compressor')) return 'turbine';
  if (t.includes('burn') || t.includes('throat') || t.includes('thermal') || t.includes('heat') || t.includes('hot')) {
    return jetThermal ? 'turbine' : 'burn-through';
  }
  return t.includes('guid') || t.includes('control') || t.includes('avion') ? 'guidance' : fallback;
}

export function unlockedTechIdsFor(state: ProgramState): string[] {
  return DISCIPLINES.flatMap((d) =>
    Array.from({ length: Math.min(Math.max(0, state.masteryLevels[d] - 1), TECH_TREE[d].length) }, (_, i) => `${d}:${i}`),
  );
}

export function masteryDelta(before: ProgramState, after: ProgramState): Readonly<Partial<Record<TechDisciplineId, number>>> {
  const delta: Partial<Record<TechDisciplineId, number>> = {};
  for (const d of DISCIPLINES) {
    const diff = masteryPoints(after, d) - masteryPoints(before, d);
    if (diff > 0) delta[d] = diff;
  }
  return delta;
}

export function qualificationFor(a: EngineAnalysis, burnSec: number, runs: number): EngineQualification {
  if (burnSec >= 180 && runs >= 3 && a.burnReliability120S >= 0.95 && a.designMargin >= 0.1) return 'crew-rated';
  return burnSec >= 10 && runs >= 1 && a.designMargin >= 0 ? 'flight-certified' : 'prototype';
}

export function isValidProgramState(v: unknown): v is ProgramState {
  if (!isObj(v) || typeof v.agencyName !== 'string' || !Number.isFinite(v.funds) || !Number.isFinite(v.epochSec)) return false;
  if (!Number.isFinite(v.sciencePoints) || !isObj(v.masteryLevels) || !isObj(v.labCredits) || !isObj(v.qualifiedSeconds)) return false;
  if (![v.evidence, v.pendingAnomalies, v.discoveries, v.certifiedComponents, v.siteLayouts, v.certifiedRoutes].every(Array.isArray)) return false;
  const levels = v.masteryLevels;
  return DISCIPLINES.every((d) => typeof levels[d] === 'number' && Number.isInteger(levels[d]) && levels[d] >= 1);
}

export function isValidSpaceportState(v: unknown): v is SpaceportState {
  return isObj(v) && typeof v.siteId === 'string' && v.siteId.trim().length > 0
    && (v.bodyId === 'earth' || v.bodyId === 'moon' || v.bodyId === 'mars')
    && Number.isFinite(v.latDeg) && Number.isFinite(v.lonDeg) && Number.isFinite(v.day)
    && Array.isArray(v.facilities) && Array.isArray(v.construction) && isObj(v.farms)
    && Number.isFinite(v.cargoKg) && Number.isFinite(v.isruKgPerKWh);
}

export function migrateHeritageState(raw: unknown): HeritageState {
  if (!isObj(raw)) return createInitialHeritageState();
  return deserializeHeritageState(JSON.stringify({ version: 1, ...raw }));
}

function isWorkbenchDesign(v: unknown): v is WorkbenchDesign {
  return isObj(v) && typeof v.id === 'string' && typeof v.name === 'string'
    && typeof v.templateId === 'string' && isObj(v.spec) && Array.isArray(v.slots)
    && isObj(v.buses) && Array.isArray(v.rules);
}

export function migrateSavedComponents(raw: unknown): SavedComponentEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item) => {
    if (!isObj(item) || typeof item.id !== 'string' || typeof item.name !== 'string') return [];
    const design = isWorkbenchDesign(item.design) ? item.design : isWorkbenchDesign(item) ? item : null;
    if (!design) return [];
    const { evaluation: _evaluation, ...stored } = design as WorkbenchDesign & { evaluation?: unknown };
    return [{ id: item.id, name: item.name, design: stored }];
  });
}

export function applySlice2FlightUpdates(
  knowledge: KnowledgeState,
  heritage: HeritageState,
  input: FlightDebriefInput,
  milestonesHit: readonly string[],
  calendarDate: string,
): { knowledge: KnowledgeState; heritage: HeritageState } {
  const samples = input.telemetrySamples ?? [];
  const nextKnowledge = input.regimeExposureSec
    ? recordFlightExposure(knowledge, input.regimeExposureSec, input.regimeSampleCount ?? samples.length)
    : recordFlightKnowledge(knowledge, samples);
  if (!input.crewed) return { knowledge: nextKnowledge, heritage };
  const outcome = input.outcome ?? (input.anomalyCause?.trim() ? 'anomaly-survived' : 'recovered');
  return {
    knowledge: nextKnowledge,
    heritage: recordCrewFlightOutcome(heritage, {
      crewIds: heritage.assignedCrewIds,
      missionTitle: milestonesHit[0] ?? `${input.craftName} Flight`,
      craftName: input.craftName,
      date: calendarDate,
      durationSec: input.durationSec,
      peakMach: input.peakMach,
      peakAltitudeM: input.peakAltitudeM,
      peakGLoad: input.peakGLoad,
      milestones: milestonesHit,
      anomalySurvived: outcome === 'anomaly-survived',
      fatalLoss: outcome === 'lost',
      ...(outcome === 'lost' && input.anomalyCause ? { fatalCause: input.anomalyCause } : {}),
    }),
  };
}

export function normalizeSavedComponent(entry: {
  readonly id?: string; readonly name: string; readonly design: WorkbenchDesign;
}): SavedComponentEntry {
  const name = entry.name.trim();
  if (!name) throw new RangeError('Component name is required');
  const design = structuredClone(entry.design);
  const id = entry.id?.trim() || design.id.trim() || `comp-${Date.now()}-${slugify(name)}`;
  return { id, name, design: { ...design, id, name } };
}

export function migrateContractState(
  rawActive: unknown,
  rawCompleted: unknown,
): { activeContractId: string | null; completedContractIds: string[] } {
  const completedContractIds = Array.isArray(rawCompleted)
    ? [...new Set(rawCompleted.filter((id): id is string => typeof id === 'string' && Boolean(getPayloadContract(id))))]
    : [];
  const activeContractId = typeof rawActive === 'string'
    && Boolean(getPayloadContract(rawActive))
    && !completedContractIds.includes(rawActive)
    ? rawActive
    : null;
  return { activeContractId, completedContractIds };
}

export function evaluateContractForDebrief(
  activeContractId: string | null,
  completedContractIds: readonly string[],
  input: FlightDebriefInput,
): {
  readonly delivery: PayloadDeliverySummary | null;
  readonly activeContractId: string | null;
  readonly completedContractIds: string[];
  readonly milestone: string | null;
} {
  const completed = [...completedContractIds];
  if (!activeContractId) {
    return { delivery: null, activeContractId: null, completedContractIds: completed, milestone: null };
  }
  const contract = getPayloadContract(activeContractId);
  if (!contract) {
    return { delivery: null, activeContractId: null, completedContractIds: completed, milestone: null };
  }
  if (input.carriesPayload === false) {
    return { delivery: null, activeContractId, completedContractIds: completed, milestone: null };
  }
  const launched = input.launched ?? (input.durationSec > 0 || Boolean(input.achievedOrbit) || input.outcome === 'lost');
  if (!launched) {
    return { delivery: null, activeContractId, completedContractIds: completed, milestone: null };
  }
  if (input.outcome === 'lost') {
    const delivery: PayloadDeliverySummary = {
      contractId: contract.id,
      contractName: contract.name,
      status: 'failed',
      payoutFunds: -contract.penaltyOnLossFunds,
      prestigeDelta: -Math.max(1, Math.round(contract.prestigeReward * 0.35)),
      reason: input.anomalyCause?.trim()
        ? `${contract.name} lost in flight: ${input.anomalyCause.trim()}.`
        : `${contract.name} lost before delivery.`,
    };
    return { delivery, activeContractId: null, completedContractIds: completed, milestone: null };
  }
  const isSounding = contract.targetOrbit.minPeriapsisKm < 0;
  const orbit: AchievedOrbit = isSounding
    ? { periapsisAltM: -EARTH_BODY.radiusM * 0.5, apoapsisAltM: input.peakAltitudeM, inclinationRad: 0 }
    : (input.achievedOrbit ?? { periapsisAltM: -EARTH_BODY.radiusM, apoapsisAltM: input.peakAltitudeM, inclinationRad: 0 });
  const res = evaluatePayloadDelivery(contract, orbit, input.peakGLoad, input.peakDynamicPressurePa);
  const delivery: PayloadDeliverySummary = {
    contractId: contract.id,
    contractName: contract.name,
    status: res.status,
    payoutFunds: res.payoutFunds,
    prestigeDelta: res.prestigeDelta,
    reason: res.reason,
  };
  if (res.status === 'delivered' || res.status === 'partial') {
    if (!completed.includes(contract.id)) completed.push(contract.id);
    const tag = res.status === 'delivered' ? 'Payload Delivered' : 'Payload Partial';
    return {
      delivery,
      activeContractId: null,
      completedContractIds: completed,
      milestone: `${tag}: ${contract.name}`,
    };
  }
  return { delivery, activeContractId: null, completedContractIds: completed, milestone: null };
}

export function applyFlightTelemetryAndMilestones(
  before: ProgramState,
  achievedMilestones: Set<string>,
  input: FlightDebriefInput,
): { readonly nextState: ProgramState; readonly milestonesHit: string[]; readonly prestige: number; readonly grant: number } {
  let next = before;
  const anomaly = input.anomalyCause?.trim() ? classifyAnomaly(input.anomalyCause, 'recovery') : undefined;
  const samples = input.telemetrySamples ?? [];
  let attached = false;
  for (const s of samples) {
    const fail = anomaly && !attached && isAirborneSample(s) ? anomaly : undefined;
    if (fail) attached = true;
    next = recordFlight(next, s, fail);
  }
  if (samples.some((s) => isAirborneSample(s) && s.altitudeM >= 15_000) || hitAtmoMach(samples, 1)) next = recordDiscovery(next, 'earth', 'atmosphere');
  if (samples.some((s) => isAirborneSample(s) && s.altitudeM >= 100_000)) next = recordDiscovery(next, 'earth', 'radiation');
  const milestonesHit: string[] = [];
  let prestige = 0, grant = 0;
  for (const m of MILESTONES) {
    if (m.check(samples) && !achievedMilestones.has(m.label)) {
      achievedMilestones.add(m.label); milestonesHit.push(m.label);
      prestige += m.prestige; grant += m.grantFunds;
    }
  }
  return { nextState: next, milestonesHit, prestige, grant: Math.round(grant * scientificDiscovery(next, 'earth').budgetMultiplier) };
}

export {
  createInitialHeritageState, createInitialKnowledgeState, migrateKnowledgeState,
};
