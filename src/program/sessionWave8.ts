import { LAUNCH_SITES } from '../data/worlds.ts';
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
import type { ProgramState } from './progression.ts';
import { isObj, slugify, type FlightDebriefInput } from './sessionState.ts';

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
