import type { EngineAnalysis, EngineDesign, JetCycle } from '../contracts/engine.ts';
import type { EngineSpec, VesselBlueprint } from '../contracts/hardware.ts';
import type { CertifiedComponent, TechDisciplineId } from '../contracts/program.ts';
import type {
  CertifiedEngineEntry, CustomCraftEntry, EngineQualification,
  FlightDebriefSummary, GameSessionSnapshot,
} from '../contracts/session.ts';
import type { FlightTelemetrySample } from '../contracts/sim.ts';
import type { SiteId } from '../contracts/world.ts';
import { SOUNDING_0, XPLANE_0 } from '../data/craft.ts';
import { DISCIPLINES, TECH_TREE, type Discipline, type ProgramCapabilities } from '../data/tech.ts';
import { EARTH_BODY, STANDARD_GRAVITY_MS2 } from '../data/worlds.ts';
import { analyzeEngine, designKey, runStaticFire } from './engineArchitect.ts';
import {
  createInitialProgramState, investigateAnomaly, masteryPoints, recordDiscovery, recordFlight,
  recordStaticFire, research, resolveCapabilities, scientificDiscovery,
  type Anomaly, type ProgramState, type StaticFireRecord,
} from './progression.ts';

const START_EPOCH_MS = Date.UTC(1951, 0, 1);
const DAY_SEC = 86_400;
const LAB_COST = 50_000;
const SCHEMA_VERSION = 1;

export interface StarterEnginePreset { readonly id: string; readonly name: string; readonly design: EngineDesign; }
export type TestStandOutcome = 'completed' | 'aborted' | 'failed';
export interface TestStandRunResult {
  readonly name: string; readonly outcome: TestStandOutcome; readonly burnSec: number;
  readonly anomaly: Anomaly | null; readonly analysis: EngineAnalysis;
  readonly startupReliability: number; readonly burnReliability120S: number; readonly failureProbability120S: number;
  readonly masteryEarned: Readonly<Partial<Record<TechDisciplineId, number>>>;
}
export interface FlightDebriefInput {
  readonly craftName: string; readonly siteId: SiteId; readonly durationSec: number;
  readonly peakAltitudeM: number; readonly peakMach: number;
  readonly peakDynamicPressurePa: number; readonly peakGLoad: number;
  readonly telemetrySamples?: readonly FlightTelemetrySample[]; readonly anomalyCause?: string;
}
export interface TechUnlockResult { readonly ok: boolean; readonly reason?: string; }

const isAirborneSample = (s: FlightTelemetrySample) =>
  !s.onGround && !s.clampsAttached && s.phase !== 'pad-clamped' && s.phase !== 'runway' && s.phase !== 'landed';
const hitAtmoMach = (samples: readonly FlightTelemetrySample[], mach: number) => samples.some(
  (s) => isAirborneSample(s) && s.altitudeM < EARTH_BODY.atmosphereHeightM && s.dynamicPressurePa >= 1000 && s.mach >= mach,
);

const MILESTONES: readonly {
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

export function engineDesignToSpec(id: string, name: string, design: EngineDesign, analysis: EngineAnalysis): EngineSpec {
  if (design.kind !== analysis.kind) throw new TypeError('Engine design kind does not match analysis kind');
  if (analysis.kind === 'rocket') {
    return {
      id, name, kind: 'rocket', dryMassKg: analysis.dryMassKg, maxThrustVacN: analysis.maxThrustVacN,
      maxThrustSLN: analysis.maxThrustSLN, ispVacS: analysis.ispVacS, ispSLS: analysis.ispSLS,
      exitAreaM2: analysis.exitAreaM2, chamberPressurePa: analysis.chamberPressurePa, minThrottle: analysis.minThrottle,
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

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isDiscipline = (v: string): v is Discipline => (DISCIPLINES as readonly string[]).includes(v);
const slugify = (v: string) => v.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'engine';
const formatDate = (epochSec: number) => new Date(START_EPOCH_MS + Math.floor(epochSec) * 1000).toISOString().slice(0, 10);

function assertRunnable(state: ProgramState, design: EngineDesign): EngineAnalysis {
  const analysis = analyzeEngine(state, design);
  if (!analysis.unlocked) throw new RangeError('Engine hardware not unlocked');
  if (analysis.kind === 'jet' && !analysis.operable) throw new RangeError('Jet cannot run at this inlet condition');
  return analysis;
}

function parseTechTarget(nodeId: string): { readonly discipline: Discipline; readonly tierIndex?: number } | null {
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

function classifyAnomaly(cause: string | undefined, fallback: Anomaly, jetThermal = false): Anomaly {
  const t = cause?.toLowerCase().trim() ?? '';
  if (t.includes('ignit')) return 'ignition';
  if (t.includes('press') || t.includes('pump') || t.includes('feed')) return 'pressure-loss';
  if (t.includes('turbin') || t.includes('blade') || t.includes('compressor')) return 'turbine';
  if (t.includes('burn') || t.includes('throat') || t.includes('thermal') || t.includes('heat') || t.includes('hot')) {
    return jetThermal ? 'turbine' : 'burn-through';
  }
  return t.includes('guid') || t.includes('control') || t.includes('avion') ? 'guidance' : fallback;
}

function masteryDelta(before: ProgramState, after: ProgramState): Readonly<Partial<Record<TechDisciplineId, number>>> {
  const delta: Partial<Record<TechDisciplineId, number>> = {};
  for (const d of DISCIPLINES) {
    const diff = masteryPoints(after, d) - masteryPoints(before, d);
    if (diff > 0) delta[d] = diff;
  }
  return delta;
}

function qualificationFor(a: EngineAnalysis, burnSec: number, runs: number): EngineQualification {
  if (burnSec >= 180 && runs >= 3 && a.burnReliability120S >= 0.95 && a.designMargin >= 0.1) return 'crew-rated';
  return burnSec >= 10 && runs >= 1 && a.designMargin >= 0 ? 'flight-certified' : 'prototype';
}

function isValidProgramState(v: unknown): v is ProgramState {
  if (!isObj(v) || typeof v.agencyName !== 'string' || !Number.isFinite(v.funds) || !Number.isFinite(v.epochSec)) return false;
  if (!Number.isFinite(v.sciencePoints) || !isObj(v.masteryLevels) || !isObj(v.labCredits) || !isObj(v.qualifiedSeconds)) return false;
  if (![v.evidence, v.pendingAnomalies, v.discoveries, v.certifiedComponents, v.siteLayouts, v.certifiedRoutes].every(Array.isArray)) return false;
  const levels = v.masteryLevels;
  return DISCIPLINES.every((d) => typeof levels[d] === 'number' && Number.isInteger(levels[d]) && levels[d] >= 1);
}

export class GameSession {
  private programState: ProgramState;
  private certifiedEngines: CertifiedEngineEntry[];
  private savedCraft: CustomCraftEntry[];
  private activeCraftId = 'xplane-0';
  private lastDebrief: FlightDebriefSummary | null = null;
  private achievedMilestones = new Set<string>();
  private flightCount = 0;

  constructor(agencyName = 'Karman Aerospace') {
    this.programState = createInitialProgramState(agencyName);
    this.certifiedEngines = STARTER_ENGINES.map((p) => {
      const analysis = analyzeEngine(this.programState, p.design);
      return {
        id: p.id, name: p.name, revision: 1, qualification: 'flight-certified', totalTestBurnSec: 60, testRuns: 2,
        design: structuredClone(p.design), analysis, spec: engineDesignToSpec(p.id, p.name, p.design, analysis),
      };
    });
    this.savedCraft = [
      { id: 'xplane-0', name: XPLANE_0.name, mode: 'hangar', blueprint: structuredClone({ ...XPLANE_0, customId: 'xplane-0' } as VesselBlueprint) },
      { id: 'sounding-0', name: SOUNDING_0.name, mode: 'vab', blueprint: structuredClone({ ...SOUNDING_0, customId: 'sounding-0' } as VesselBlueprint) },
    ];
  }

  private advanceDays(days: number): void {
    this.programState = { ...this.programState, epochSec: this.programState.epochSec + days * DAY_SEC };
  }
  getProgramState(): ProgramState { return this.programState; }
  getCapabilities(): ProgramCapabilities { return resolveCapabilities(this.programState); }
  getQualifiedSeconds(design: EngineDesign): number { return this.programState.qualifiedSeconds[designKey(design)] ?? 0; }

  getSnapshot(): GameSessionSnapshot {
    const unlockedTechIds = DISCIPLINES.flatMap((d) =>
      Array.from({ length: Math.min(Math.max(0, this.programState.masteryLevels[d] - 1), TECH_TREE[d].length) }, (_, i) => `${d}:${i}`),
    );
    const points = Object.fromEntries(DISCIPLINES.map((d) => [d, masteryPoints(this.programState, d)])) as Record<TechDisciplineId, number>;
    return {
      agencyName: this.programState.agencyName, calendarDate: formatDate(this.programState.epochSec),
      funds: this.programState.funds, prestige: this.programState.sciencePoints, unlockedTechIds, masteryPoints: points,
      certifiedEngines: structuredClone(this.certifiedEngines), savedCraft: structuredClone(this.savedCraft),
      activeCraftId: this.activeCraftId, lastDebrief: this.lastDebrief ? structuredClone(this.lastDebrief) : null,
    };
  }

  recordTestStandRun(
    name: string, design: EngineDesign, burnSec: number, outcome: TestStandOutcome,
    anomalyCause?: string, failureKind?: NonNullable<StaticFireRecord['failure']>,
  ): TestStandRunResult {
    if (!Number.isFinite(burnSec) || burnSec < 0) throw new RangeError('Invalid static-fire burn duration');
    if (outcome === 'completed' && burnSec <= 0) throw new RangeError('Completed static-fire requires positive burn duration');
    const before = this.programState;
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
    this.programState = next;
    if (outcome !== 'aborted' || recordedBurnSec > 0) this.advanceDays(1);
    const analysis = analyzeEngine(this.programState, design);
    return {
      name: name.trim() || 'Test Article', outcome, burnSec: recordedBurnSec, anomaly, analysis,
      startupReliability: analysis.startupReliability, burnReliability120S: analysis.burnReliability120S,
      failureProbability120S: analysis.failureProbability120S, masteryEarned: masteryDelta(before, this.programState),
    };
  }

  certifyEngine(name: string, design: EngineDesign, totalBurnSec: number, testRuns: number): CertifiedEngineEntry {
    const trimmed = name.trim();
    if (!trimmed) throw new RangeError('Engine name is required');
    if (!Number.isFinite(totalBurnSec) || totalBurnSec < 0 || !Number.isFinite(testRuns) || testRuns < 0) {
      throw new RangeError('Invalid certification test totals');
    }
    const analysis = assertRunnable(this.programState, design);
    const slug = `eng-${slugify(trimmed)}`;
    const idx = this.certifiedEngines.findIndex((e) => e.id === slug || e.name.toLowerCase() === trimmed.toLowerCase());
    const existing = idx >= 0 ? this.certifiedEngines[idx] : undefined;
    const id = existing ? existing.id : slug;
    const revision = existing ? existing.revision + 1 : 1;
    const entry: CertifiedEngineEntry = {
      id, name: trimmed, revision, qualification: qualificationFor(analysis, totalBurnSec, testRuns),
      totalTestBurnSec: totalBurnSec, testRuns: Math.floor(testRuns),
      design: structuredClone(design), analysis, spec: engineDesignToSpec(id, trimmed, design, analysis),
    };
    if (idx >= 0) this.certifiedEngines[idx] = entry;
    else this.certifiedEngines.push(entry);
    this.advanceDays(3);
    const comp: CertifiedComponent = {
      id, kind: 'engine', name: trimmed, revision, certifiedEpochSec: this.programState.epochSec,
      reliabilityRating: analysis.startupReliability * analysis.burnReliability120S,
      unitCost: Math.round(15_000 + analysis.dryMassKg * 120),
    };
    this.programState = { ...this.programState, certifiedComponents: [...this.programState.certifiedComponents.filter((c) => c.id !== id), comp] };
    return structuredClone(entry);
  }

  saveCraft(entry: CustomCraftEntry): CustomCraftEntry {
    if (!entry.id.trim() || !entry.name.trim()) throw new RangeError('Craft id and name are required');
    const saved = structuredClone(entry);
    const idx = this.savedCraft.findIndex((c) => c.id === saved.id);
    if (idx >= 0) this.savedCraft[idx] = saved;
    else this.savedCraft.push(saved);
    return structuredClone(saved);
  }

  setActiveCraft(id: string): CustomCraftEntry {
    const found = this.savedCraft.find((c) => c.id === id);
    if (!found) throw new RangeError(`Unknown craft id: ${id}`);
    this.activeCraftId = found.id;
    return structuredClone(found);
  }

  getActiveCraft(): CustomCraftEntry {
    return structuredClone(this.savedCraft.find((c) => c.id === this.activeCraftId) ?? this.savedCraft[0]!);
  }

  recordFlightDebrief(input: FlightDebriefInput): FlightDebriefSummary {
    const before = this.programState;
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
      if (m.check(samples) && !this.achievedMilestones.has(m.label)) {
        this.achievedMilestones.add(m.label); milestonesHit.push(m.label);
        prestige += m.prestige; grant += m.grantFunds;
      }
    }
    if (prestige > 0) next = { ...next, sciencePoints: next.sciencePoints + prestige };
    const fundsDelta = Math.round(grant * scientificDiscovery(next, 'earth').budgetMultiplier);
    this.programState = { ...next, funds: next.funds + fundsDelta };
    this.advanceDays(Math.max(2, Math.ceil(Math.max(0, input.durationSec) / DAY_SEC)));
    this.flightCount += 1;
    this.lastDebrief = {
      id: `flight-${this.flightCount}`, craftName: input.craftName, siteId: input.siteId,
      durationSec: input.durationSec, peakAltitudeM: input.peakAltitudeM, peakMach: input.peakMach,
      peakDynamicPressurePa: input.peakDynamicPressurePa, peakGLoad: input.peakGLoad,
      milestonesHit, anomalyCause: input.anomalyCause?.trim() || null,
      masteryGained: masteryDelta(before, this.programState),
      prestigeGained: this.programState.sciencePoints - before.sciencePoints, fundsDelta,
    };
    return structuredClone(this.lastDebrief);
  }

  unlockTech(nodeId: string): TechUnlockResult {
    const target = parseTechTarget(nodeId);
    if (!target) return { ok: false, reason: `Unknown tech node: ${nodeId}` };
    const { discipline, tierIndex } = target;
    const failReason = (state: ProgramState, fallback: string) =>
      state.funds < LAB_COST ? `Insufficient funds ($${LAB_COST.toLocaleString()} required)` : fallback;
    if (tierIndex === undefined) {
      const next = research(this.programState, discipline);
      if (next === this.programState) return { ok: false, reason: failReason(this.programState, 'Need more hardware test or flight telemetry before further lab analysis') };
      this.programState = next; this.advanceDays(3);
      return { ok: true };
    }
    const unlockedCount = this.programState.masteryLevels[discipline] - 1;
    if (tierIndex < unlockedCount) return { ok: false, reason: 'Tech node already unlocked' };
    if (tierIndex > unlockedCount) return { ok: false, reason: 'Unlock prerequisite tier first' };
    const node = TECH_TREE[discipline][tierIndex]!;
    if (node.flight && !this.programState.evidence.includes(node.flight)) return { ok: false, reason: `Requires ${node.flight} flight telemetry` };
    let candidate = this.programState;
    while (candidate.masteryLevels[discipline] <= tierIndex + 1) {
      const stepped = research(candidate, discipline);
      if (stepped === candidate) break;
      candidate = stepped;
    }
    if (candidate.masteryLevels[discipline] > tierIndex + 1) {
      this.programState = candidate; this.advanceDays(5);
      return { ok: true };
    }
    return { ok: false, reason: failReason(candidate, `Need more hardware test or flight telemetry to reach ${node.mastery} ${discipline} mastery`) };
  }

  investigatePendingAnomaly(anomaly: Anomaly): boolean {
    const next = investigateAnomaly(this.programState, anomaly);
    if (next === this.programState) return false;
    this.programState = next; return true;
  }

  toJSON(): string {
    return JSON.stringify({
      version: SCHEMA_VERSION, programState: this.programState, certifiedEngines: this.certifiedEngines,
      savedCraft: this.savedCraft, activeCraftId: this.activeCraftId, lastDebrief: this.lastDebrief,
      achievedMilestones: [...this.achievedMilestones], flightCount: this.flightCount,
    });
  }

  static fromJSON(json: string): GameSession {
    try {
      const p: unknown = JSON.parse(json);
      if (!isObj(p) || p.version !== SCHEMA_VERSION || !isValidProgramState(p.programState)) return new GameSession();
      if (!Array.isArray(p.certifiedEngines) || !Array.isArray(p.savedCraft) || !p.savedCraft.length) return new GameSession();
      const okCraft = p.savedCraft.every((c) => isObj(c) && typeof c.id === 'string' && typeof c.name === 'string'
        && (c.mode === 'hangar' || c.mode === 'vab') && isObj(c.blueprint) && Array.isArray(c.blueprint.parts));
      const okEng = p.certifiedEngines.every((e) => isObj(e) && typeof e.id === 'string' && typeof e.name === 'string'
        && isObj(e.design) && (e.design.kind === 'rocket' || e.design.kind === 'jet') && isObj(e.analysis) && isObj(e.spec));
      if (!okCraft || !okEng) return new GameSession();
      const s = new GameSession(p.programState.agencyName);
      s.programState = structuredClone(p.programState);
      s.certifiedEngines = structuredClone(p.certifiedEngines as CertifiedEngineEntry[]);
      s.savedCraft = structuredClone(p.savedCraft as CustomCraftEntry[]);
      const rawActive = typeof p.activeCraftId === 'string' ? p.activeCraftId : '';
      s.activeCraftId = s.savedCraft.some((c) => c.id === rawActive) ? rawActive : s.savedCraft[0]!.id;
      s.lastDebrief = isObj(p.lastDebrief) && typeof p.lastDebrief.id === 'string'
        ? structuredClone(p.lastDebrief as unknown as FlightDebriefSummary) : null;
      s.achievedMilestones = new Set(Array.isArray(p.achievedMilestones) ? p.achievedMilestones.filter((m): m is string => typeof m === 'string') : []);
      s.flightCount = typeof p.flightCount === 'number' && Number.isInteger(p.flightCount) && p.flightCount >= 0 ? p.flightCount : 0;
      return s;
    } catch {
      return new GameSession();
    }
  }
}
