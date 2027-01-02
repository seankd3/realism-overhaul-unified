import type { EngineDesign } from '../contracts/engine.ts';
import type { CertifiedEngineEntry, CustomCraftEntry, FlightDebriefSummary } from '../contracts/session.ts';
import { LAUNCH_SITES } from '../data/worlds.ts';
import { retireCraftToHall, type HeritageState, type RetireCraftInput } from './crew.ts';
import {
  createInitialExplorationState,
  migrateExplorationState,
  recordSatelliteScanPass,
  revealRegionByFlight,
  setWeatherStationsOnline,
  upgradeControlCenter as upgradeExplorationControlCenter,
  type ControlCenterLevel,
  type ExplorationFogState,
  type ExplorationWorldId,
  type SatelliteRole,
} from './explorationFog.ts';
import type { FrontierNetworkState } from './frontierAviation.ts';
import {
  advanceFactoryDays as advanceFactoryStateDays,
  assignProductionLine,
  createInitialFactoryState,
  deliverMaterials,
  migrateFactoryState,
  removeProductionLine,
  setProductionLinePaused,
  unlockFactoryTooling,
  upgradeTestStandInstrumentation,
  type AdvanceFactoryResult,
  type AssignProductionLineInput,
  type FactoryState,
  type FactoryToolingId,
  type FactoryUpgradeResult,
  type MaterialRecipe,
  type TestStandInstrumentLevel,
} from './factoryAndTooling.ts';
import type { EngineMaturity } from './hardwareFaults.ts';
import { recordDiscovery, recordFlight, scientificDiscovery, type ProgramState } from './progression.ts';
import {
  applyMaturityToAnalysis, assertRunnable, classifyAnomaly, engineDesignToSpec,
  evaluateContractForDebrief, hitAtmoMach, isAirborneSample, isObj, MILESTONES,
  qualificationFor, slugify, type FlightDebriefInput,
} from './sessionState.ts';

export {
  createInitialFactoryState,
  migrateFactoryState,
  type AdvanceFactoryResult,
  type AssignProductionLineInput,
  type FactoryState,
  type FactoryToolingId,
  type FactoryUpgradeResult,
  type MaterialRecipe,
  type TestStandInstrumentLevel,
};

export const CONTROL_CENTER_UPGRADE_COSTS: Readonly<Record<2 | 3, number>> = {
  2: 120_000,
  3: 350_000,
};

const NORTH_RIDGE_WEATHER_MILESTONE_ID = 'north-ridge-weather-online';

export interface ControlCenterUpgradeResult {
  readonly ok: boolean;
  readonly level: ControlCenterLevel;
  readonly costFunds: number;
  readonly reason?: string;
}

export interface Wave8SessionState {
  readonly exploration: ExplorationFogState;
  readonly provenLaunchFamilies: Record<string, number>;
  readonly provenManualDockings: number;
}

export function createInitialWave8State(): Wave8SessionState {
  return {
    exploration: createInitialExplorationState(),
    provenLaunchFamilies: {},
    provenManualDockings: 0,
  };
}

export function syncWeatherStationsWithFrontier(
  exploration: ExplorationFogState,
  frontier: FrontierNetworkState,
): ExplorationFogState {
  const frontierWeatherStations = frontier.unlockedMilestoneIds.includes(NORTH_RIDGE_WEATHER_MILESTONE_ID) ? 1 : 0;
  const targetCount = Math.max(exploration.weatherStationsOnline, frontierWeatherStations);
  return setWeatherStationsOnline(exploration, targetCount);
}

export function applyControlCenterUpgrade(
  wave8: Wave8SessionState,
  programState: ProgramState,
  targetLevel: ControlCenterLevel,
): {
  readonly wave8: Wave8SessionState;
  readonly programState: ProgramState;
  readonly result: ControlCenterUpgradeResult;
} {
  const current = wave8.exploration.controlCenterLevel;
  if (targetLevel !== 2 && targetLevel !== 3) {
    return {
      wave8,
      programState,
      result: { ok: false, level: current, costFunds: 0, reason: `Invalid upgrade target level: ${targetLevel}` },
    };
  }
  if (targetLevel <= current) {
    return {
      wave8,
      programState,
      result: {
        ok: false,
        level: current,
        costFunds: 0,
        reason: `Control Center is already Level ${current}.`,
      },
    };
  }
  const costFunds = CONTROL_CENTER_UPGRADE_COSTS[targetLevel];
  if (programState.funds < costFunds) {
    return {
      wave8,
      programState,
      result: {
        ok: false,
        level: current,
        costFunds,
        reason: `Insufficient funds: Level ${targetLevel} requires $${costFunds.toLocaleString()}.`,
      },
    };
  }
  const nextExploration = upgradeExplorationControlCenter(wave8.exploration, targetLevel);
  return {
    wave8: { ...wave8, exploration: nextExploration },
    programState: { ...programState, funds: programState.funds - costFunds },
    result: { ok: true, level: nextExploration.controlCenterLevel, costFunds },
  };
}

export function applyRevealExplorationByFlight(
  wave8: Wave8SessionState,
  worldId: ExplorationWorldId,
  latDeg: number,
  lonDeg: number,
  radiusKm: number,
): Wave8SessionState {
  const nextExploration = revealRegionByFlight(wave8.exploration, worldId, latDeg, lonDeg, radiusKm);
  return nextExploration === wave8.exploration ? wave8 : { ...wave8, exploration: nextExploration };
}

export function applySatelliteScanWithFrontier(
  wave8: Wave8SessionState,
  frontier: FrontierNetworkState,
  worldId: ExplorationWorldId,
  inclinationDeg: number,
  swathWidthKm: number,
  role: SatelliteRole,
): Wave8SessionState {
  const scanned = recordSatelliteScanPass(wave8.exploration, worldId, inclinationDeg, swathWidthKm, role);
  const synced = syncWeatherStationsWithFrontier(scanned, frontier);
  return { ...wave8, exploration: synced };
}

export function normalizeLaunchFamilyId(familyId: string): string {
  const trimmed = familyId.trim();
  return trimmed ? trimmed : 'unknown-family';
}

export function getProvenLaunchFamilyCount(
  families: Readonly<Record<string, number>>,
  familyId: string,
): number {
  const key = normalizeLaunchFamilyId(familyId);
  return families[key] ?? 0;
}

export function applyRecordProvenLaunch(
  wave8: Wave8SessionState,
  familyId: string,
): { readonly wave8: Wave8SessionState; readonly count: number } {
  const key = normalizeLaunchFamilyId(familyId);
  const count = (wave8.provenLaunchFamilies[key] ?? 0) + 1;
  return {
    wave8: {
      ...wave8,
      provenLaunchFamilies: { ...wave8.provenLaunchFamilies, [key]: count },
    },
    count,
  };
}

export function applyRecordManualDocking(
  wave8: Wave8SessionState,
): { readonly wave8: Wave8SessionState; readonly count: number } {
  const count = wave8.provenManualDockings + 1;
  return {
    wave8: { ...wave8, provenManualDockings: count },
    count,
  };
}

export function applyDebriefWave8Updates(
  wave8: Wave8SessionState,
  input: FlightDebriefInput,
): Wave8SessionState {
  const launched = input.launched ?? (input.durationSec > 0 || Boolean(input.achievedOrbit) || input.outcome === 'lost');
  if (!launched) return wave8;

  const site = LAUNCH_SITES[input.siteId];
  const peakAltKm = Math.max(0, Number.isFinite(input.peakAltitudeM) ? input.peakAltitudeM / 1000 : 0);
  const radiusKm = Math.min(260, 75 + Math.round(peakAltKm * 1.5));
  let next = applyRevealExplorationByFlight(wave8, 'aurelia', site.latDeg, site.lonDeg, radiusKm);

  const safeRecoveryOrOrbit = input.outcome !== 'lost'
    && (!input.anomalyCause?.trim() || Boolean(input.achievedOrbit));
  if (safeRecoveryOrOrbit) {
    const familyId = input.craftId?.trim() || slugify(input.craftName);
    next = applyRecordProvenLaunch(next, familyId).wave8;
  }
  return next;
}

export function migrateProvenLaunchFamilies(raw: unknown): Record<string, number> {
  if (!isObj(raw)) return {};
  const out: Record<string, number> = {};
  for (const [key, value] of Object.entries(raw)) {
    const cleanKey = key.trim();
    if (cleanKey && typeof value === 'number' && Number.isFinite(value) && value > 0) {
      out[cleanKey] = Math.floor(value);
    }
  }
  return out;
}

export function migrateProvenManualDockings(raw: unknown): number {
  return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0;
}

export function migrateWave8State(
  raw: Record<string, unknown>,
  frontier: FrontierNetworkState,
): Wave8SessionState {
  const exploration = syncWeatherStationsWithFrontier(migrateExplorationState(raw.exploration), frontier);
  return {
    exploration,
    provenLaunchFamilies: migrateProvenLaunchFamilies(raw.provenLaunchFamilies),
    provenManualDockings: migrateProvenManualDockings(raw.provenManualDockings),
  };
}

export function applyFactoryToolingUnlock(
  factory: FactoryState,
  programState: ProgramState,
  toolingId: FactoryToolingId,
): { readonly factory: FactoryState; readonly programState: ProgramState; readonly result: FactoryUpgradeResult } {
  const result = unlockFactoryTooling(factory, toolingId, programState.funds);
  return {
    factory: result.state,
    programState: { ...programState, funds: result.remainingFunds },
    result,
  };
}

export function applyTestStandInstrumentationUpgrade(
  factory: FactoryState,
  programState: ProgramState,
  targetLevel: TestStandInstrumentLevel,
): { readonly factory: FactoryState; readonly programState: ProgramState; readonly result: FactoryUpgradeResult } {
  const result = upgradeTestStandInstrumentation(factory, targetLevel, programState.funds);
  return {
    factory: result.state,
    programState: { ...programState, funds: result.remainingFunds },
    result,
  };
}

export const applyFactoryDeliverMaterials = (factory: FactoryState, delivery: MaterialRecipe): FactoryState =>
  deliverMaterials(factory, delivery);

export const applyFactoryAssignLine = (factory: FactoryState, input: AssignProductionLineInput): FactoryState =>
  assignProductionLine(factory, input);

export const applyFactoryTogglePause = (factory: FactoryState, lineId: string, paused: boolean): FactoryState =>
  setProductionLinePaused(factory, lineId, paused);

export const applyFactoryRemoveLine = (factory: FactoryState, lineId: string): FactoryState =>
  removeProductionLine(factory, lineId);

export const applyFactoryAdvance = (factory: FactoryState, days: number): AdvanceFactoryResult =>
  advanceFactoryStateDays(factory, days);

export function applyRetireActiveCraft(
  heritage: HeritageState, craft: CustomCraftEntry, debrief: FlightDebriefSummary | null,
  calendarDate: string, overrides: Partial<RetireCraftInput> = {},
): HeritageState {
  const assigned = heritage.roster.filter((a) => heritage.assignedCrewIds.includes(a.id));
  return retireCraftToHall(heritage, {
    craftName: overrides.craftName ?? craft.name,
    missionTitle: overrides.missionTitle ?? debrief?.craftName ?? `${craft.name} Record Flight`,
    retiredDate: overrides.retiredDate ?? calendarDate,
    flights: overrides.flights ?? Math.max(1, assigned[0]?.flights ?? 1),
    peakMach: overrides.peakMach ?? debrief?.peakMach ?? 0,
    peakAltitudeM: overrides.peakAltitudeM ?? debrief?.peakAltitudeM ?? 0,
    scorchLevel01: overrides.scorchLevel01 ?? Math.min(1, (debrief?.peakMach ?? 0) / 5),
    crewNames: overrides.crewNames ?? assigned.map((a) => a.name),
    plaqueNote: overrides.plaqueNote ?? 'Preserved in flight-flown condition.',
    ...(overrides.id ? { id: overrides.id } : {}),
  });
}

export function buildCertifiedEngineEntry(
  existingEngines: readonly CertifiedEngineEntry[], programState: ProgramState, maturity: EngineMaturity,
  name: string, design: EngineDesign, totalBurnSec: number, testRuns: number,
): { readonly entry: CertifiedEngineEntry; readonly idx: number } {
  const trimmed = name.trim();
  if (!trimmed) throw new RangeError('Engine name is required');
  if (!Number.isFinite(totalBurnSec) || totalBurnSec < 0 || !Number.isFinite(testRuns) || testRuns < 0) {
    throw new RangeError('Invalid certification test totals');
  }
  const analysis = applyMaturityToAnalysis(assertRunnable(programState, design), maturity);
  const slug = `eng-${slugify(trimmed)}`;
  const idx = existingEngines.findIndex((e) => e.id === slug || e.name.toLowerCase() === trimmed.toLowerCase());
  const existing = idx >= 0 ? existingEngines[idx] : undefined;
  const id = existing ? existing.id : slug;
  const revision = existing ? existing.revision + 1 : 1;
  return {
    entry: {
      id, name: trimmed, revision, qualification: qualificationFor(analysis, totalBurnSec, testRuns),
      totalTestBurnSec: totalBurnSec, testRuns: Math.floor(testRuns),
      design: structuredClone(design), analysis, spec: engineDesignToSpec(id, trimmed, design, analysis),
    },
    idx,
  };
}

export function evaluateDebriefProgramState(
  before: ProgramState, achievedMilestones: Set<string>,
  activeContractId: string | null, completedContractIds: readonly string[], input: FlightDebriefInput,
) {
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
  const contractOutcome = evaluateContractForDebrief(activeContractId, completedContractIds, input);
  if (contractOutcome.milestone) milestonesHit.push(contractOutcome.milestone);
  const totalPrestige = prestige + (contractOutcome.delivery?.prestigeDelta ?? 0);
  if (totalPrestige !== 0) next = { ...next, sciencePoints: Math.max(0, next.sciencePoints + totalPrestige) };
  const fundsDelta = Math.round(grant * scientificDiscovery(next, 'earth').budgetMultiplier)
    + (contractOutcome.delivery?.payoutFunds ?? 0);
  return {
    programState: { ...next, funds: next.funds + fundsDelta },
    milestonesHit, fundsDelta, contractOutcome,
  };
}
