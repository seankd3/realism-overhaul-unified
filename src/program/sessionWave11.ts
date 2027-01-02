import type { FleetPadReadinessSummary } from '../contracts/session.ts';
import type { PropellantId } from '../data/propellants.ts';
import { retireCraftToHall, type HeritageState } from './crew.ts';
import {
  beginVehicleRollout, createInitialFleetState, dispatchVehicleRetrieval, getFleetVehicle,
  markVehicleLaunched, migrateFleetState, recordVehicleTouchdown, retireVehicleToHeritage,
  type FleetContinuityState, type FleetLocationId, type FleetVehicleRecord, type RetrievalAssetKind,
} from './fleetContinuity.ts';
import {
  applyPadLaunchImpact, BLAST_PAD_ALTITUDE_LIMIT_M, computePadIntegrationDays,
  createInitialPadNetworkState, migratePadNetworkState, startPadRepair,
  syncPadNetworkWithSpaceport, upgradePadGse,
  type PadLaunchImpactResult, type PadNetworkState, type PadRepairStartResult,
  type PadUpgradeKind, type PadUpgradeResult, type PadUpgradeTierMap,
} from './padInfrastructure.ts';
import type { ProgramState } from './progression.ts';
import type { FlightDebriefInput } from './sessionState.ts';
import type { SpaceportState } from './spaceport.ts';

export interface RetrievalAssetSpec { readonly label: string; readonly costFunds: number; readonly transitDays: number; }
export const RETRIEVAL_ASSET_SPECS: Readonly<Record<RetrievalAssetKind, RetrievalAssetSpec>> = {
  'recovery-ship': { label: 'Recovery Ship', costFunds: 85_000, transitDays: 4 },
  'crane-rig': { label: 'Mobile Crane Rig', costFunds: 32_000, transitDays: 2 },
  'carrier-aircraft': { label: 'Carrier Aircraft', costFunds: 140_000, transitDays: 1 },
};

export interface FleetRolloutResult { readonly ok: boolean; readonly serialId: string; readonly padId: string; readonly rolloutDays: number; readonly reason?: string; }
export interface FleetRetrievalResult { readonly ok: boolean; readonly serialId: string; readonly assetKind: RetrievalAssetKind; readonly costFunds: number; readonly transitDays: number; readonly automated: boolean; readonly reason?: string; }
export interface FleetRetireResult { readonly ok: boolean; readonly serialId: string; readonly reason?: string; }

export function createInitialWave11State(spaceport: SpaceportState): { readonly fleet: FleetContinuityState; readonly pads: PadNetworkState } {
  return { fleet: createInitialFleetState(), pads: syncPadNetworkWithSpaceport(createInitialPadNetworkState(), spaceport) };
}

export function migrateWave11State(raw: Record<string, unknown>, spaceport: SpaceportState): { readonly fleet: FleetContinuityState; readonly pads: PadNetworkState } {
  return { fleet: migrateFleetState(raw.fleet), pads: syncPadNetworkWithSpaceport(migratePadNetworkState(raw.pads), spaceport) };
}

export function summarizeFleetPadReadiness(fleet: FleetContinuityState, pads: PadNetworkState): FleetPadReadinessSummary {
  const active = fleet.vehicles.filter(v => v.status !== 'retired' && v.status !== 'lost');
  const ready = active.filter(v => v.status === 'hangar-ready' || v.status === 'on-pad');
  const padList = Object.values(pads.pads);
  const minPadIntegrityPct = padList.length > 0 ? Math.round(Math.min(...padList.map(p => p.integrity)) * 100) : 100;
  return { readyVehicles: ready.length, activeVehicles: active.length, minPadIntegrityPct, damagedPads: padList.filter(p => p.status === 'damaged').length };
}

export function applyRolloutFleetVehicle(
  fleet: FleetContinuityState, pads: PadNetworkState, serialId: string, padId: string,
): { readonly fleet: FleetContinuityState; readonly result: FleetRolloutResult } {
  const pad = pads.pads[padId];
  if (!pad) return { fleet, result: { ok: false, serialId, padId, rolloutDays: 0, reason: `Unknown launch pad: ${padId}` } };
  if (pad.status === 'damaged' || pad.status === 'repairing') {
    return { fleet, result: { ok: false, serialId, padId, rolloutDays: 0, reason: `${pad.name} must be repaired before rollout.` } };
  }
  const rolloutDays = computePadIntegrationDays(pad);
  try {
    return { fleet: beginVehicleRollout(fleet, serialId, padId, rolloutDays), result: { ok: true, serialId, padId, rolloutDays } };
  } catch (err) {
    return { fleet, result: { ok: false, serialId, padId, rolloutDays: 0, reason: err instanceof Error ? err.message : String(err) } };
  }
}

export function applyDispatchFleetRetrieval(
  fleet: FleetContinuityState, programState: ProgramState, serialId: string, assetKind: RetrievalAssetKind, automated = false,
): { readonly fleet: FleetContinuityState; readonly programState: ProgramState; readonly result: FleetRetrievalResult } {
  const spec = RETRIEVAL_ASSET_SPECS[assetKind];
  if (!spec) {
    return { fleet, programState, result: { ok: false, serialId, assetKind, costFunds: 0, transitDays: 0, automated, reason: `Unknown retrieval asset: ${String(assetKind)}` } };
  }
  if (programState.funds < spec.costFunds) {
    return {
      fleet, programState,
      result: { ok: false, serialId, assetKind, costFunds: spec.costFunds, transitDays: spec.transitDays, automated, reason: `Insufficient funds: ${spec.label} requires $${spec.costFunds.toLocaleString()}.` },
    };
  }
  try {
    const nextFleet = dispatchVehicleRetrieval(fleet, serialId, { assetKind, transitDays: spec.transitDays, costFunds: spec.costFunds, automated });
    return {
      fleet: nextFleet, programState: { ...programState, funds: programState.funds - spec.costFunds },
      result: { ok: true, serialId, assetKind, costFunds: spec.costFunds, transitDays: spec.transitDays, automated },
    };
  } catch (err) {
    return {
      fleet, programState,
      result: { ok: false, serialId, assetKind, costFunds: spec.costFunds, transitDays: spec.transitDays, automated, reason: err instanceof Error ? err.message : String(err) },
    };
  }
}

export function applyRetireFleetVehicle(
  fleet: FleetContinuityState, heritage: HeritageState, serialId: string, calendarDate: string,
): { readonly fleet: FleetContinuityState; readonly heritage: HeritageState; readonly result: FleetRetireResult } {
  const vehicle = getFleetVehicle(fleet, serialId);
  if (!vehicle) return { fleet, heritage, result: { ok: false, serialId, reason: `Unknown fleet vehicle serial: ${serialId}` } };
  try {
    const nextFleet = retireVehicleToHeritage(fleet, serialId);
    const nextHeritage = retireCraftToHall(heritage, {
      id: `fleet-${vehicle.serialId.toLowerCase()}`,
      craftName: `${vehicle.serialId} ${vehicle.name}`,
      missionTitle: `${vehicle.serialId} Fleet Retirement (${vehicle.flightCount} flights)`,
      retiredDate: calendarDate,
      flights: vehicle.flightCount, peakMach: 0, peakAltitudeM: 0, scorchLevel01: vehicle.scorchLevel,
      crewNames: [], plaqueNote: `Serial airframe ${vehicle.serialId} preserved after ${vehicle.flightCount} logged flight(s).`,
    });
    return { fleet: nextFleet, heritage: nextHeritage, result: { ok: true, serialId } };
  } catch (err) {
    return { fleet, heritage, result: { ok: false, serialId, reason: err instanceof Error ? err.message : String(err) } };
  }
}

export function applySessionPadUpgrade<K extends PadUpgradeKind>(
  pads: PadNetworkState, programState: ProgramState, padId: string, upgradeKind: K, targetTier: PadUpgradeTierMap[K],
): { readonly pads: PadNetworkState; readonly programState: ProgramState; readonly result: PadUpgradeResult } {
  const result = upgradePadGse(pads, padId, upgradeKind, targetTier, programState.funds);
  return { pads: result.state, programState: result.ok ? { ...programState, funds: result.remainingFunds } : programState, result };
}

export function applySessionPadRepair(
  pads: PadNetworkState, programState: ProgramState, padId: string,
): { readonly pads: PadNetworkState; readonly programState: ProgramState; readonly result: PadRepairStartResult } {
  const result = startPadRepair(pads, padId, programState.funds);
  return { pads: result.state, programState: result.ok ? { ...programState, funds: result.remainingFunds } : programState, result };
}

function matchFleetVehicleForDebrief(fleet: FleetContinuityState, input: FlightDebriefInput, padId: string): FleetVehicleRecord | undefined {
  const launchable = (v: FleetVehicleRecord) => v.status === 'on-pad' || v.status === 'hangar-ready';
  const onPad = fleet.vehicles.find(v => v.status === 'on-pad' && v.locationId === padId);
  if (onPad) return onPad;
  const craftId = input.craftId?.trim().toLowerCase() ?? '';
  if (craftId) {
    const byBp = fleet.vehicles.find(v => launchable(v) && v.blueprintId.toLowerCase() === craftId);
    if (byBp) return byBp;
  }
  const craftName = input.craftName.toLowerCase();
  const preferredSerial = input.siteId === 'desert' || craftName.includes('x-0') || craftName.includes('dart')
    ? 'X-001'
    : craftName.includes('orbit') || craftName.includes('booster') || craftId.includes('orbit') ? 'B-101' : 'SR-001';
  return fleet.vehicles.find(v => launchable(v) && v.serialId === preferredSerial)
    ?? fleet.vehicles.find(v => launchable(v) && (input.siteId === 'desert' ? v.vehicleClass === 'aircraft' : v.vehicleClass !== 'aircraft'));
}

export function applyDebriefWave11Updates(
  fleet: FleetContinuityState, pads: PadNetworkState, input: FlightDebriefInput, epochSec: number,
): { readonly fleet: FleetContinuityState; readonly pads: PadNetworkState; readonly padImpact: PadLaunchImpactResult | null } {
  const launched = input.launched ?? (input.durationSec > 0 || Boolean(input.achievedOrbit) || input.outcome === 'lost');
  if (!launched) return { fleet, pads, padImpact: null };

  const defaultPadId = input.siteId === 'desert' ? 'desert-runway-1' : 'cape-pad-1';
  const padId = pads.pads[defaultPadId] ? defaultPadId : Object.values(pads.pads).find(p => p.siteId === input.siteId)?.padId;
  let nextPads = pads;
  let padImpact: PadLaunchImpactResult | null = null;
  if (padId) {
    const isOrbital = Boolean(input.achievedOrbit) || /orbit|booster/i.test(`${input.craftId ?? ''} ${input.craftName}`);
    const liftoffThrustMN = input.siteId === 'desert' ? 0.16 : isOrbital ? 2.4 : 0.45;
    const propellantMassKg = input.siteId === 'desert' ? 2_400 : isOrbital ? 65_000 : 4_500;
    const propellantKind: PropellantId = input.siteId === 'desert' ? 'jet-a' : isOrbital ? 'kerolox' : 'alcohol-lox';
    const isPadBlast = input.outcome === 'lost' && Math.max(0, input.peakAltitudeM) < BLAST_PAD_ALTITUDE_LIMIT_M;
    const applied = applyPadLaunchImpact(pads, padId, isPadBlast
      ? { outcome: 'explosion', liftoffThrustMN, propellantMassKg, altM: Math.max(0, input.peakAltitudeM), propellantKind }
      : { outcome: 'nominal-liftoff', liftoffThrustMN });
    nextPads = applied.state;
    padImpact = applied.impact;
  }

  let nextFleet = fleet;
  const targetPad = padId ?? defaultPadId;
  const vehicle = matchFleetVehicleForDebrief(fleet, input, targetPad);
  if (vehicle) {
    const padOccupiedByOther = nextFleet.vehicles.some(
      v => v.serialId !== vehicle.serialId && ((v.status === 'on-pad' && v.locationId === targetPad) || (v.status === 'rolling-out' && v.targetLocationId === targetPad)),
    );
    if (vehicle.status === 'hangar-ready' && !padOccupiedByOther) nextFleet = beginVehicleRollout(nextFleet, vehicle.serialId, targetPad, 0);
    if (getFleetVehicle(nextFleet, vehicle.serialId)?.status === 'on-pad') {
      const launchEpoch = Math.max(0, epochSec - Math.max(0, input.durationSec));
      const touchdownEpoch = Math.max(launchEpoch, epochSec);
      const outcome = input.outcome === 'lost' ? 'destroyed' : input.outcome === 'anomaly-survived' ? 'damaged' : 'nominal';
      const wearDelta = Math.min(0.65, Math.max(0.05, 0.05 + Math.max(0, input.peakGLoad) * 0.015 + (outcome === 'damaged' ? 0.15 : 0)));
      const scorchDelta = Math.min(0.5, Math.max(0.02, Math.max(0, input.peakMach - 0.8) * 0.08 + (input.peakAltitudeM >= 100_000 ? 0.15 : 0)));
      const touchdownLocationId: FleetLocationId = outcome === 'destroyed'
        ? targetPad
        : vehicle.vehicleClass === 'aircraft'
          ? (outcome === 'damaged' ? 'mojave-divert' : vehicle.homeHangarId)
          : (vehicle.vehicleClass === 'booster' ? 'ocean-barge' : 'ocean-splashdown');
      nextFleet = markVehicleLaunched(nextFleet, vehicle.serialId, launchEpoch, `${input.craftName} Flight`);
      nextFleet = recordVehicleTouchdown(nextFleet, vehicle.serialId, { locationId: touchdownLocationId, outcome, wearDelta, scorchDelta, epochSec: touchdownEpoch });
    }
  }
  return { fleet: nextFleet, pads: nextPads, padImpact };
}
