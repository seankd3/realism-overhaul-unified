import type { EngineAnalysis, EngineDesign, JetCycle } from '../contracts/engine.ts';
import type { EngineSpec } from '../contracts/hardware.ts';
import type { TechDisciplineId } from '../contracts/program.ts';
import type { EngineQualification, SavedComponentEntry } from '../contracts/session.ts';
import type { FlightTelemetrySample } from '../contracts/sim.ts';
import type { SiteId } from '../contracts/world.ts';
import { DISCIPLINES, TECH_TREE, type Discipline } from '../data/tech.ts';
import { EARTH_BODY, LAUNCH_SITES, STANDARD_GRAVITY_MS2 } from '../data/worlds.ts';
import { analyzeEngine } from './engineArchitect.ts';
import {
  assignCrewToMission, createInitialHeritageState, deserializeHeritageState,
  recordCrewFlightOutcome, retireCraftToHall,
  type HeritageState, type RetireCraftInput,
} from './crew.ts';
import { masteryPoints, type Anomaly, type ProgramState } from './progression.ts';
import {
  createInitialKnowledgeState, recordFlightKnowledge, SCIENCE_REGIME_IDS, type KnowledgeState,
} from './simFidelity.ts';
import {
  advanceSpaceport, createSpaceport, placeFacility, storePropellant,
  type Facility, type SpaceportState,
} from './spaceport.ts';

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
export interface FlightDebriefInput {
  readonly craftName: string; readonly siteId: SiteId; readonly durationSec: number;
  readonly peakAltitudeM: number; readonly peakMach: number;
  readonly peakDynamicPressurePa: number; readonly peakGLoad: number;
  readonly telemetrySamples?: readonly FlightTelemetrySample[]; readonly anomalyCause?: string;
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

const STARTER_TANK_CAPACITY = {
  lox: 120_000, 'rp-1': 60_000, lh2: 20_000, methane: 40_000, 'jet-a': 50_000, ethanol: 30_000,
} as const;

export function createStarterCapeSpaceport(): SpaceportState {
  const def = LAUNCH_SITES.cape;
  const base = createSpaceport({ siteId: def.id, bodyId: 'earth', latDeg: def.latDeg, lonDeg: def.lonDeg });
  const starter: readonly Facility[] = [
    { id: 'vab-1', type: 'vab', xM: -260, zM: 0 },
    { id: 'hangar-1', type: 'hangar', xM: -260, zM: 140 },
    { id: 'habitat-1', type: 'habitat', xM: -400, zM: 70 },
    { id: 'dsn-1', type: 'dsn-dish', xM: -380, zM: -130 },
    { id: 'power-1', type: 'power-tower', xM: -140, zM: -120 },
    { id: 'farm-1', type: 'tank-farm', xM: -40, zM: 0, capacityKg: STARTER_TANK_CAPACITY },
    { id: 'pad-1', type: 'launch-pad', class: 'light', xM: 260, zM: 0, farmId: 'farm-1' },
    { id: 'stand-1', type: 'test-stand', class: 'light', xM: 120, zM: -240, farmId: 'farm-1' },
    { id: 'runway-1', type: 'runway', class: 'medium', xM: -120, zM: 320, farmId: 'farm-1' },
    { id: 'crawler-1', type: 'crawlerway', assemblyId: 'vab-1', padId: 'pad-1', xM: 0, zM: 0 },
  ];
  let site = advanceSpaceport(starter.reduce(placeFacility, base), 90);
  site = storePropellant(site, 'farm-1', 'lox', 45_000);
  site = storePropellant(site, 'farm-1', 'rp-1', 22_000);
  site = storePropellant(site, 'farm-1', 'jet-a', 18_000);
  site = storePropellant(site, 'farm-1', 'ethanol', 9_000);
  return site;
}

export function isValidSpaceportState(v: unknown): v is SpaceportState {
  return isObj(v) && typeof v.siteId === 'string' && v.siteId.trim().length > 0
    && (v.bodyId === 'earth' || v.bodyId === 'moon' || v.bodyId === 'mars')
    && Number.isFinite(v.latDeg) && Number.isFinite(v.lonDeg) && Number.isFinite(v.day)
    && Array.isArray(v.facilities) && Array.isArray(v.construction) && isObj(v.farms)
    && Number.isFinite(v.cargoKg) && Number.isFinite(v.isruKgPerKWh);
}

export function isValidKnowledgeState(v: unknown): v is KnowledgeState {
  if (!isObj(v) || !isObj(v.regimes) || !Number.isFinite(v.totalSamplesRecorded)) return false;
  return SCIENCE_REGIME_IDS.every((id) => {
    const regime = (v.regimes as Record<string, unknown>)[id];
    return isObj(regime) && regime.regimeId === id && Number.isFinite(regime.uncertaintyPct)
      && Number.isFinite(regime.exposure) && Number.isFinite(regime.sampleCount);
  });
}

export function migrateHeritageState(raw: unknown): HeritageState {
  if (!isObj(raw)) return createInitialHeritageState();
  return deserializeHeritageState(JSON.stringify({ version: 1, ...raw }));
}

export function migrateSavedComponents(raw: unknown): SavedComponentEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item) => {
    if (!isObj(item) || typeof item.id !== 'string' || typeof item.name !== 'string') return [];
    return [{ id: item.id, name: item.name, spec: item.spec ?? null, design: item.design ?? item }];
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
  return {
    knowledge: recordFlightKnowledge(knowledge, samples),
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
      anomalySurvived: Boolean(input.anomalyCause?.trim()),
    }),
  };
}

export function assignSessionCrew(heritage: HeritageState, crewIds: readonly string[]): HeritageState {
  return assignCrewToMission(heritage, crewIds);
}

export function retireSessionCraft(heritage: HeritageState, input: RetireCraftInput): HeritageState {
  return retireCraftToHall(heritage, input);
}

export function normalizeSavedComponent(entry: {
  readonly id?: string; readonly name: string; readonly spec?: unknown; readonly design?: unknown;
}): SavedComponentEntry {
  const name = entry.name.trim();
  if (!name) throw new RangeError('Component name is required');
  const id = entry.id?.trim() || `comp-${slugify(name)}`;
  return { id, name, spec: entry.spec ?? null, design: structuredClone(entry.design ?? entry.spec ?? null) };
}

export {
  createInitialHeritageState, createInitialKnowledgeState,
};
