import { partStage, stageCount, type VesselBlueprint } from '../contracts/hardware.ts';
import type { CustomCraftEntry, FleetPadReadinessSummary } from '../contracts/session.ts';
import { CRAFT_BLUEPRINTS } from '../data/craft.ts';
import type { PropellantId } from '../data/propellants.ts';
import { LAUNCH_SITES } from '../data/worlds.ts';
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
  type PadSurfaceType, type PadUpgradeKind, type PadUpgradeResult, type PadUpgradeTierMap,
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

const finiteNonNeg = (v: number): number => (Number.isFinite(v) ? Math.max(0, v) : 0);

function isPadOccupiedByOther(fleet: FleetContinuityState, padId: string, excludeSerialId?: string): boolean {
  return fleet.vehicles.some(
    v => v.serialId !== excludeSerialId
      && ((v.status === 'on-pad' && v.locationId === padId) || (v.status === 'rolling-out' && v.targetLocationId === padId)),
  );
}

function matchFleetVehicleForDebrief(
  fleet: FleetContinuityState, pads: PadNetworkState, input: FlightDebriefInput,
): FleetVehicleRecord | undefined {
  const onPadAtSite = fleet.vehicles.filter(v => v.status === 'on-pad' && pads.pads[v.locationId]?.siteId === input.siteId);
  const hangarReady = fleet.vehicles.filter(v => v.status === 'hangar-ready');
  const craftId = input.craftId?.trim().toLowerCase() ?? '';
  const craftName = input.craftName.toLowerCase();
  const preferredSerial = input.siteId === 'desert' || craftName.includes('x-0') || craftName.includes('dart')
    ? 'X-001'
    : craftName.includes('orbit') || craftName.includes('booster') || craftId.includes('orbit') ? 'B-101' : 'SR-001';
  const classMatches = (v: FleetVehicleRecord) =>
    input.siteId === 'desert' ? v.vehicleClass === 'aircraft' : v.vehicleClass !== 'aircraft';

  if (craftId) {
    const onPadByBp = onPadAtSite.find(v => v.blueprintId.toLowerCase() === craftId);
    if (onPadByBp) return onPadByBp;
  }
  const onPadPreferred = onPadAtSite.find(v => v.serialId === preferredSerial);
  if (onPadPreferred) return onPadPreferred;
  if (craftId) {
    const readyByBp = hangarReady.find(v => v.blueprintId.toLowerCase() === craftId);
    if (readyByBp) return readyByBp;
  }
  const onPadFallback = onPadAtSite.find(classMatches) ?? onPadAtSite[0];
  if (onPadFallback) return onPadFallback;
  return hangarReady.find(v => v.serialId === preferredSerial) ?? hangarReady.find(classMatches);
}

function resolveDebriefPadId(
  fleet: FleetContinuityState, pads: PadNetworkState, siteId: FlightDebriefInput['siteId'], vehicle: FleetVehicleRecord | undefined,
): string | undefined {
  if (vehicle?.status === 'on-pad' && pads.pads[vehicle.locationId]?.siteId === siteId) return vehicle.locationId;
  const surfaceType: PadSurfaceType = vehicle
    ? (vehicle.vehicleClass === 'aircraft' ? 'runway' : 'launch-pad')
    : (siteId === 'desert' ? 'runway' : 'launch-pad');
  const defaultPadId = surfaceType === 'runway' ? `${siteId}-runway-1` : `${siteId}-pad-1`;
  const sitePads = Object.values(pads.pads).filter(p => p.siteId === siteId);
  const matching = sitePads.filter(p => p.surfaceType === surfaceType);
  const ordered = [
    ...matching.filter(p => p.padId === defaultPadId),
    ...matching.filter(p => p.padId !== defaultPadId),
  ];
  const free = (padId: string) => !isPadOccupiedByOther(fleet, padId, vehicle?.serialId);
  const readyFree = ordered.find(p => p.status === 'ready' && free(p.padId));
  if (readyFree) return readyFree.padId;
  const operationalFree = ordered.find(p => p.status !== 'damaged' && p.status !== 'repairing' && free(p.padId));
  if (operationalFree) return operationalFree.padId;
  const siteDefault = siteId === 'desert' ? 'desert-runway-1' : 'cape-pad-1';
  return ordered[0]?.padId ?? (pads.pads[siteDefault] ? siteDefault : sitePads[0]?.padId);
}

function resolveDebriefBlueprint(
  input: FlightDebriefInput, savedCraft: readonly CustomCraftEntry[],
): VesselBlueprint | undefined {
  const craftId = input.craftId?.trim();
  if (!craftId) return undefined;
  const lower = craftId.toLowerCase();
  const saved = savedCraft.find(
    c => c.id === craftId || c.id.toLowerCase() === lower
      || c.blueprint.customId?.toLowerCase() === lower || c.blueprint.id.toLowerCase() === lower,
  );
  if (saved) return saved.blueprint;
  return Object.hasOwn(CRAFT_BLUEPRINTS, lower)
    ? CRAFT_BLUEPRINTS[lower as keyof typeof CRAFT_BLUEPRINTS]
    : undefined;
}

function resolveDebriefPropulsion(
  input: FlightDebriefInput, savedCraft: readonly CustomCraftEntry[],
): { readonly liftoffThrustMN: number; readonly propellantMassKg: number; readonly propellantKind: PropellantId } {
  const isOrbital = Boolean(input.achievedOrbit) || /orbit|booster/i.test(`${input.craftId ?? ''} ${input.craftName}`);
  const fallbackThrustMN = input.siteId === 'desert' ? 0.16 : isOrbital ? 2.4 : 0.45;
  const fallbackPropKg = input.siteId === 'desert' ? 2_400 : isOrbital ? 65_000 : 4_500;
  const fallbackKind: PropellantId = input.siteId === 'desert' ? 'jet-a' : isOrbital ? 'kerolox' : 'alcohol-lox';
  const bp = resolveDebriefBlueprint(input, savedCraft);
  if (!bp) return { liftoffThrustMN: fallbackThrustMN, propellantMassKg: fallbackPropKg, propellantKind: fallbackKind };

  const stages = stageCount(bp);
  let stage1ThrustN = 0, allThrustN = 0, propellantMassKg = 0;
  let engineProp: PropellantId | undefined, tankProp: PropellantId | undefined;
  for (const part of bp.parts) {
    propellantMassKg += finiteNonNeg(part.propellantCapacityKg);
    if (!tankProp && part.propellantType !== 'none') tankProp = part.propellantType;
    if (part.engine) {
      const ab = part.engine.afterburnerMultiplier;
      const abMult = ab !== undefined && Number.isFinite(ab) && ab > 0 ? ab : 1;
      const thrustN = finiteNonNeg(part.engine.maxThrustSLN) * abMult;
      allThrustN += thrustN;
      if (partStage(part, stages) === 1) {
        stage1ThrustN += thrustN;
        if (!engineProp && part.engineDesign?.kind === 'rocket') engineProp = part.engineDesign.propellant;
      }
    }
  }
  const liftoffN = stage1ThrustN > 0 ? stage1ThrustN : allThrustN;
  return {
    liftoffThrustMN: liftoffN > 0 ? liftoffN / 1_000_000 : fallbackThrustMN,
    propellantMassKg: propellantMassKg > 0 ? propellantMassKg : fallbackPropKg,
    propellantKind: engineProp ?? tankProp ?? fallbackKind,
  };
}

export function applyDebriefWave11Updates(
  fleet: FleetContinuityState, pads: PadNetworkState, input: FlightDebriefInput, epochSec: number,
  savedCraft: readonly CustomCraftEntry[] = [],
): { readonly fleet: FleetContinuityState; readonly pads: PadNetworkState; readonly padImpact: PadLaunchImpactResult | null } {
  const durationSec = finiteNonNeg(input.durationSec);
  const peakAltitudeM = finiteNonNeg(input.peakAltitudeM);
  const peakGLoad = finiteNonNeg(input.peakGLoad);
  const peakMach = finiteNonNeg(input.peakMach);
  const safeEpochSec = finiteNonNeg(epochSec);
  const launched = input.launched ?? (durationSec > 0 || Boolean(input.achievedOrbit) || input.outcome === 'lost');
  if (!launched) return { fleet, pads, padImpact: null };

  const vehicle = matchFleetVehicleForDebrief(fleet, pads, input);
  const padId = resolveDebriefPadId(fleet, pads, input.siteId, vehicle);
  let nextPads = pads;
  let padImpact: PadLaunchImpactResult | null = null;
  if (padId && pads.pads[padId]) {
    const { liftoffThrustMN, propellantMassKg, propellantKind } = resolveDebriefPropulsion(input, savedCraft);
    const aglM = Math.max(0, peakAltitudeM - LAUNCH_SITES[input.siteId].elevationM);
    const isPadBlast = input.outcome === 'lost' && aglM < BLAST_PAD_ALTITUDE_LIMIT_M;
    const applied = applyPadLaunchImpact(pads, padId, isPadBlast
      ? { outcome: 'explosion', liftoffThrustMN, propellantMassKg, altM: aglM, propellantKind }
      : { outcome: 'nominal-liftoff', liftoffThrustMN });
    nextPads = applied.state;
    padImpact = applied.impact;
  }

  let nextFleet = fleet;
  const targetPad = padId ?? (input.siteId === 'desert' ? 'desert-runway-1' : 'cape-pad-1');
  if (vehicle) {
    if (vehicle.status === 'hangar-ready' && !isPadOccupiedByOther(nextFleet, targetPad, vehicle.serialId)) {
      nextFleet = beginVehicleRollout(nextFleet, vehicle.serialId, targetPad, 0);
    }
    const launchedVehicle = getFleetVehicle(nextFleet, vehicle.serialId);
    if (launchedVehicle?.status === 'on-pad') {
      const launchPadId = launchedVehicle.locationId;
      const launchEpoch = Math.max(0, safeEpochSec - durationSec);
      const touchdownEpoch = Math.max(launchEpoch, safeEpochSec);
      const outcome = input.outcome === 'lost' ? 'destroyed' : input.outcome === 'anomaly-survived' ? 'damaged' : 'nominal';
      const wearDelta = Math.min(0.65, Math.max(0.05, 0.05 + peakGLoad * 0.015 + (outcome === 'damaged' ? 0.15 : 0)));
      const scorchDelta = Math.min(0.5, Math.max(0.02, Math.max(0, peakMach - 0.8) * 0.08 + (peakAltitudeM >= 100_000 ? 0.15 : 0)));
      const touchdownLocationId: FleetLocationId = outcome === 'destroyed'
        ? launchPadId
        : vehicle.vehicleClass === 'aircraft'
          ? (outcome === 'damaged' ? 'mojave-divert' : vehicle.homeHangarId)
          : (vehicle.vehicleClass === 'booster' ? 'ocean-barge' : 'ocean-splashdown');
      nextFleet = markVehicleLaunched(nextFleet, vehicle.serialId, launchEpoch, `${input.craftName} Flight`);
      nextFleet = recordVehicleTouchdown(nextFleet, vehicle.serialId, { locationId: touchdownLocationId, outcome, wearDelta, scorchDelta, epochSec: touchdownEpoch });
    }
  }
  return { fleet: nextFleet, pads: nextPads, padImpact };
}
