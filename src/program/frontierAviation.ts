import {
  AURELIA_SPHERE_RADIUS_KM, FRONTIER_AIRFIELD_IDS, FRONTIER_AIRFIELDS, RUNWAY_SURFACE_FACTORS,
  getFrontierAirfield, type FrontierAirfieldId, type OutpostMilestone,
} from '../data/frontierNetwork.ts';
import { GAS_CONSTANT_AIR_J_KG_K, STANDARD_GRAVITY_MS2, US1976_STANDARD_LAYERS } from '../data/worlds.ts';

const DEG = Math.PI / 180;
const RAD = 180 / Math.PI;
const TROPO = US1976_STANDARD_LAYERS[0]!;
const SEA_LEVEL_DENSITY_KG_M3 = TROPO.basePressurePa / (GAS_CONSTANT_AIR_J_KG_K * TROPO.baseTempK);
const BAROMETRIC_EXP = STANDARD_GRAVITY_MS2 / (GAS_CONSTANT_AIR_J_KG_K * Math.abs(TROPO.lapseRateKPerM));
const TAKEOFF_DENSITY_EXP = -1.8;
const LANDING_DENSITY_EXP = -1.0;

export const CRUISE_WARP_FACTOR = 8;
export const CRUISE_WARP_MIN_AVIONICS_TIER = 1;
export const CRUISE_WARP_MIN_AGL_M = 600;
export const CRUISE_WARP_TERMINAL_BUBBLE_KM = 8;
export const CRUISE_WARP_MAX_PITCH_DEG = 10;
export const CRUISE_WARP_MAX_BANK_DEG = 12;
export const CRUISE_WARP_MAX_CLIMB_RATE_MS = 4;

export interface RouteLeg {
  readonly fromId: FrontierAirfieldId; readonly toId: FrontierAirfieldId;
  readonly distanceKm: number; readonly initialBearingDeg: number; readonly reverseBearingDeg: number;
}

export interface AircraftPerformanceSpec {
  readonly blueprintId?: string;
  readonly takeoffRollSeaLevelM: number; readonly landingRollSeaLevelM: number; readonly maxCrosswindMS: number;
}

export interface AirfieldWeatherOverride {
  readonly windSpeedMS: number; readonly windFromDeg: number; readonly isaTempDeltaC?: number;
}

export interface DensityAltitudeSample {
  readonly elevationM: number; readonly densityAltitudeM: number;
  readonly airDensityRatio: number; readonly airDensityKgM3: number;
}

export interface AirfieldFitEvaluation {
  readonly airfieldId: FrontierAirfieldId;
  readonly feasible: boolean; readonly takeoffFeasible: boolean; readonly landingFeasible: boolean; readonly crosswindFeasible: boolean;
  readonly elevationM: number; readonly densityAltitudeM: number; readonly airDensityRatio: number;
  readonly runwayLengthM: number; readonly requiredTakeoffRollM: number; readonly requiredLandingRollM: number;
  readonly takeoffMarginM: number; readonly landingMarginM: number;
  readonly crosswindMS: number; readonly headwindMS: number; readonly crosswindMarginMS: number;
  readonly reasons: readonly string[];
}

export interface CruiseFlightState {
  readonly latDeg: number; readonly lonDeg: number; readonly airborne: boolean;
  readonly altitudeAglM: number; readonly pitchDeg: number; readonly bankDeg: number;
  readonly climbRateMS: number; readonly airspeedMS?: number;
}

export type CruiseWarpBlocker =
  | 'avionics-locked' | 'no-active-leg' | 'invalid-flight-state' | 'not-airborne'
  | 'below-min-agl' | 'unsteady-pitch' | 'unsteady-bank' | 'unsteady-climb'
  | 'inside-departure-bubble' | 'inside-approach-bubble';

export interface CruiseWarpEvaluation {
  readonly eligible: boolean; readonly maxWarpFactor: 1 | 8;
  readonly distanceFromOriginKm: number; readonly distanceToDestinationKm: number;
  readonly blockers: readonly CruiseWarpBlocker[];
}

export type FrontierRouteRole = 'cargo' | 'tanker';

export interface FrontierFlightReport {
  readonly aircraftBlueprintId: string;
  readonly originId: FrontierAirfieldId; readonly destinationId: FrontierAirfieldId;
  readonly manualTakeoff: boolean; readonly reachedCruise: boolean;
  readonly manualLanding: boolean; readonly landedSafely: boolean;
  readonly payloadKg: number; readonly fuelBurnKg: number;
  readonly flightDurationSec: number; readonly epochSec: number;
  readonly routeRole?: FrontierRouteRole; readonly distanceFlownKm?: number;
}

export interface ProvenFrontierRoute {
  readonly id: string; readonly aircraftBlueprintId: string;
  readonly originId: FrontierAirfieldId; readonly destinationId: FrontierAirfieldId;
  readonly routeRole: FrontierRouteRole;
  readonly distanceKm: number; readonly initialBearingDeg: number;
  readonly maxPayloadKg: number; readonly fuelBurnKg: number; readonly flightDurationSec: number;
  readonly certifiedEpochSec: number; readonly lastProvenEpochSec: number;
  readonly provenFlights: number; readonly automatedSorties: number;
}

export interface FrontierNetworkState {
  readonly provenRoutes: readonly ProvenFrontierRoute[];
  readonly cargoDeliveredKg: Readonly<Partial<Record<FrontierAirfieldId, number>>>;
  readonly unlockedMilestoneIds: readonly string[];
}

export interface ProveFrontierRouteResult {
  readonly qualified: boolean; readonly newlyCertified: boolean;
  readonly state: FrontierNetworkState; readonly route?: ProvenFrontierRoute;
  readonly newlyUnlockedMilestones: readonly OutpostMilestone[];
  readonly rejectionReasons: readonly string[];
}

export interface AutomatedSortieResult {
  readonly state: FrontierNetworkState; readonly deliveredKg: number; readonly fuelBurnKg: number;
  readonly newlyUnlockedMilestones: readonly OutpostMilestone[];
}

export interface OutpostMilestoneProgress {
  readonly milestone: OutpostMilestone; readonly deliveredKg: number; readonly remainingKg: number;
  readonly progressRatio: number; readonly unlocked: boolean;
}

const isPositive = (n: number): boolean => Number.isFinite(n) && n > 0;

/** Great-circle arc distance on Aurelia's 6,371 km sphere. */
export function greatCircleDistanceKm(lat1Deg: number, lon1Deg: number, lat2Deg: number, lon2Deg: number): number {
  const phi1 = lat1Deg * DEG;
  const phi2 = lat2Deg * DEG;
  const h = Math.sin(((lat2Deg - lat1Deg) * DEG) / 2) ** 2
    + Math.cos(phi1) * Math.cos(phi2) * Math.sin(((lon2Deg - lon1Deg) * DEG) / 2) ** 2;
  return 2 * AURELIA_SPHERE_RADIUS_KM * Math.asin(Math.sqrt(Math.min(1, Math.max(0, h))));
}

/** Initial true bearing in [0, 360) along the great-circle track from point 1 to point 2. */
export function initialBearingDeg(lat1Deg: number, lon1Deg: number, lat2Deg: number, lon2Deg: number): number {
  if (lat1Deg === lat2Deg && lon1Deg === lon2Deg) return 0;
  const phi1 = lat1Deg * DEG;
  const phi2 = lat2Deg * DEG;
  const dLon = (lon2Deg - lon1Deg) * DEG;
  const brg = Math.atan2(
    Math.sin(dLon) * Math.cos(phi2),
    Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLon),
  ) * RAD;
  return ((brg % 360) + 360) % 360;
}

/** Compute great-circle distance and initial bearings between two Aurelia frontier airfields. */
export function computeRouteLeg(fromId: FrontierAirfieldId, toId: FrontierAirfieldId): RouteLeg {
  const a = getFrontierAirfield(fromId);
  const b = getFrontierAirfield(toId);
  return {
    fromId,
    toId,
    distanceKm: greatCircleDistanceKm(a.latDeg, a.lonDeg, b.latDeg, b.lonDeg),
    initialBearingDeg: initialBearingDeg(a.latDeg, a.lonDeg, b.latDeg, b.lonDeg),
    reverseBearingDeg: initialBearingDeg(b.latDeg, b.lonDeg, a.latDeg, a.lonDeg),
  };
}

/** US 1976 troposphere density ratio and exact density altitude for an airfield elevation and ISA offset. */
export function computeDensityAltitude(elevationM: number, isaTempDeltaC = 0): DensityAltitudeSample {
  if (!Number.isFinite(elevationM) || !Number.isFinite(isaTempDeltaC) || elevationM < -500 || elevationM > 11_000) {
    throw new RangeError('Elevation or ISA temperature offset outside troposphere bounds');
  }
  const isaTempK = TROPO.baseTempK + TROPO.lapseRateKPerM * elevationM;
  const actualTempK = isaTempK + isaTempDeltaC;
  if (actualTempK <= 50) throw new RangeError('Non-physical ambient temperature');
  const pressurePa = TROPO.basePressurePa * (isaTempK / TROPO.baseTempK) ** BAROMETRIC_EXP;
  const airDensityKgM3 = pressurePa / (GAS_CONSTANT_AIR_J_KG_K * actualTempK);
  const airDensityRatio = airDensityKgM3 / SEA_LEVEL_DENSITY_KG_M3;
  const densityAltitudeM = (TROPO.baseTempK / Math.abs(TROPO.lapseRateKPerM))
    * (1 - airDensityRatio ** (1 / (BAROMETRIC_EXP - 1)));
  return { elevationM, densityAltitudeM, airDensityRatio, airDensityKgM3 };
}

/** Evaluate runway length, density-altitude penalty, surface drag, and crosswind margin at an airfield. */
export function evaluateAirfieldFit(
  aircraftSpec: AircraftPerformanceSpec,
  airfieldId: FrontierAirfieldId,
  weatherOverride?: AirfieldWeatherOverride,
): AirfieldFitEvaluation {
  if (!isPositive(aircraftSpec.takeoffRollSeaLevelM) || !isPositive(aircraftSpec.landingRollSeaLevelM)
    || !Number.isFinite(aircraftSpec.maxCrosswindMS) || aircraftSpec.maxCrosswindMS < 0) {
    throw new RangeError('Invalid aircraft runway performance specification');
  }
  const airfield = getFrontierAirfield(airfieldId);
  const windSpeedMS = weatherOverride?.windSpeedMS ?? airfield.prevailingWindMS;
  const windFromDeg = weatherOverride?.windFromDeg ?? airfield.prevailingWindFromDeg;
  const isaTempDeltaC = weatherOverride?.isaTempDeltaC ?? airfield.isaTempDeltaC;
  if (!Number.isFinite(windSpeedMS) || windSpeedMS < 0 || !Number.isFinite(windFromDeg)) {
    throw new RangeError('Invalid airfield weather override');
  }
  const density = computeDensityAltitude(airfield.elevationM, isaTempDeltaC);
  const surface = RUNWAY_SURFACE_FACTORS[airfield.surface];
  const relWindRad = (windFromDeg - airfield.runwayHeadingDeg) * DEG;
  const crosswindMS = Math.abs(windSpeedMS * Math.sin(relWindRad));
  const headwindMS = windSpeedMS * Math.cos(relWindRad);
  const tailwindMS = Math.max(0, -headwindMS);
  const takeoffWindFactor = 1 + 0.08 * tailwindMS;
  const landingWindFactor = 1 + 0.10 * tailwindMS;
  const requiredTakeoffRollM = aircraftSpec.takeoffRollSeaLevelM
    * density.airDensityRatio ** TAKEOFF_DENSITY_EXP * surface.takeoffRollFactor * takeoffWindFactor;
  const requiredLandingRollM = aircraftSpec.landingRollSeaLevelM
    * density.airDensityRatio ** LANDING_DENSITY_EXP * surface.landingRollFactor * landingWindFactor;
  const takeoffMarginM = airfield.runwayLengthM - requiredTakeoffRollM;
  const landingMarginM = airfield.runwayLengthM - requiredLandingRollM;
  const crosswindMarginMS = aircraftSpec.maxCrosswindMS - crosswindMS;
  const takeoffFeasible = takeoffMarginM >= 0;
  const landingFeasible = landingMarginM >= 0;
  const crosswindFeasible = crosswindMarginMS >= 0;
  const reasons: string[] = [];
  if (!takeoffFeasible) reasons.push(`Takeoff roll ${Math.round(requiredTakeoffRollM)} m exceeds ${airfield.runwayLengthM} m runway at ${Math.round(density.densityAltitudeM)} m DA${tailwindMS > 0.5 ? ` (${tailwindMS.toFixed(1)} m/s tailwind)` : ''}.`);
  if (!landingFeasible) reasons.push(`Landing roll ${Math.round(requiredLandingRollM)} m exceeds ${airfield.runwayLengthM} m runway on ${surface.label}${tailwindMS > 0.5 ? ` (${tailwindMS.toFixed(1)} m/s tailwind)` : ''}.`);
  if (!crosswindFeasible) reasons.push(`Crosswind ${crosswindMS.toFixed(1)} m/s exceeds aircraft limit ${aircraftSpec.maxCrosswindMS.toFixed(1)} m/s.`);
  return {
    airfieldId, feasible: takeoffFeasible && landingFeasible && crosswindFeasible,
    takeoffFeasible, landingFeasible, crosswindFeasible,
    elevationM: airfield.elevationM, densityAltitudeM: density.densityAltitudeM,
    airDensityRatio: density.airDensityRatio, runwayLengthM: airfield.runwayLengthM,
    requiredTakeoffRollM, requiredLandingRollM, takeoffMarginM, landingMarginM,
    crosswindMS, headwindMS, crosswindMarginMS, reasons,
  };
}

/** Check whether smooth 8x Autopilot Cruise Warp is permitted on an active frontier leg. */
export function evaluateCruiseWarp(
  flightState: CruiseFlightState,
  avionicsTier: number,
  activeLeg: Pick<RouteLeg, 'fromId' | 'toId'> | null,
): CruiseWarpEvaluation {
  const blockers: CruiseWarpBlocker[] = [];
  if (!Number.isFinite(avionicsTier) || avionicsTier < CRUISE_WARP_MIN_AVIONICS_TIER) blockers.push('avionics-locked');
  const valid = Number.isFinite(flightState.latDeg) && Number.isFinite(flightState.lonDeg)
    && Number.isFinite(flightState.altitudeAglM) && Number.isFinite(flightState.pitchDeg)
    && Number.isFinite(flightState.bankDeg) && Number.isFinite(flightState.climbRateMS)
    && (flightState.airspeedMS === undefined || isPositive(flightState.airspeedMS));
  if (!valid) blockers.push('invalid-flight-state');
  if (!flightState.airborne) blockers.push('not-airborne');
  if (valid && flightState.altitudeAglM < CRUISE_WARP_MIN_AGL_M) blockers.push('below-min-agl');
  if (valid && Math.abs(flightState.pitchDeg) > CRUISE_WARP_MAX_PITCH_DEG) blockers.push('unsteady-pitch');
  if (valid && Math.abs(flightState.bankDeg) > CRUISE_WARP_MAX_BANK_DEG) blockers.push('unsteady-bank');
  if (valid && Math.abs(flightState.climbRateMS) > CRUISE_WARP_MAX_CLIMB_RATE_MS) blockers.push('unsteady-climb');

  let distanceFromOriginKm = 0;
  let distanceToDestinationKm = 0;
  if (!activeLeg || activeLeg.fromId === activeLeg.toId
    || !FRONTIER_AIRFIELDS[activeLeg.fromId] || !FRONTIER_AIRFIELDS[activeLeg.toId]) {
    blockers.push('no-active-leg');
  } else if (valid) {
    const origin = FRONTIER_AIRFIELDS[activeLeg.fromId];
    const dest = FRONTIER_AIRFIELDS[activeLeg.toId];
    distanceFromOriginKm = greatCircleDistanceKm(flightState.latDeg, flightState.lonDeg, origin.latDeg, origin.lonDeg);
    distanceToDestinationKm = greatCircleDistanceKm(flightState.latDeg, flightState.lonDeg, dest.latDeg, dest.lonDeg);
    if (!(distanceFromOriginKm > CRUISE_WARP_TERMINAL_BUBBLE_KM)) blockers.push('inside-departure-bubble');
    if (!(distanceToDestinationKm > CRUISE_WARP_TERMINAL_BUBBLE_KM)) blockers.push('inside-approach-bubble');
  }
  const eligible = blockers.length === 0;
  return { eligible, maxWarpFactor: eligible ? CRUISE_WARP_FACTOR : 1, distanceFromOriginKm, distanceToDestinationKm, blockers };
}

export function createInitialFrontierState(): FrontierNetworkState {
  return { provenRoutes: [], cargoDeliveredKg: {}, unlockedMilestoneIds: [] };
}

function applyCargoDelivery(state: FrontierNetworkState, destinationId: FrontierAirfieldId, payloadKg: number) {
  const totalDelivered = (state.cargoDeliveredKg[destinationId] ?? 0) + payloadKg;
  const cargoDeliveredKg: Readonly<Partial<Record<FrontierAirfieldId, number>>> = {
    ...state.cargoDeliveredKg,
    [destinationId]: totalDelivered,
  };
  const milestone = FRONTIER_AIRFIELDS[destinationId].milestone;
  const unlockedNow = milestone && totalDelivered >= milestone.requiredCargoKg
    && !state.unlockedMilestoneIds.includes(milestone.id);
  return {
    cargoDeliveredKg,
    unlockedMilestoneIds: unlockedNow ? [...state.unlockedMilestoneIds, milestone.id] : state.unlockedMilestoneIds,
    newlyUnlockedMilestones: unlockedNow ? [milestone] : [],
  };
}

/** Validate a manual takeoff -> cruise -> safe landing flight and certify the automated corridor. */
export function proveFrontierRoute(
  state: FrontierNetworkState,
  report: FrontierFlightReport,
  aircraftSpec?: AircraftPerformanceSpec,
): ProveFrontierRouteResult {
  const rejectionReasons: string[] = [];
  const blueprintId = report.aircraftBlueprintId.trim();
  if (!blueprintId) rejectionReasons.push('Aircraft blueprint ID is required.');
  const origin = FRONTIER_AIRFIELDS[report.originId];
  const dest = FRONTIER_AIRFIELDS[report.destinationId];
  if (!origin) rejectionReasons.push('Unknown origin airfield.');
  if (!dest) rejectionReasons.push('Unknown destination airfield.');
  if (origin && dest && origin.id === dest.id) rejectionReasons.push('Origin and destination must be distinct.');
  if (!report.manualTakeoff) rejectionReasons.push('Takeoff must be flown manually.');
  if (!report.reachedCruise) rejectionReasons.push('Flight must reach stable cruise.');
  if (!report.manualLanding) rejectionReasons.push('Landing must be flown manually.');
  if (!report.landedSafely) rejectionReasons.push('Aircraft must land safely.');
  if (!isPositive(report.payloadKg)) rejectionReasons.push('Real positive cargo payload is required.');
  if (!isPositive(report.fuelBurnKg)) rejectionReasons.push('Fuel burn must be positive.');
  if (!isPositive(report.flightDurationSec)) rejectionReasons.push('Flight duration must be positive.');
  if (!Number.isFinite(report.epochSec) || report.epochSec < 0) rejectionReasons.push('Epoch must be non-negative.');

  const leg = origin && dest && origin.id !== dest.id ? computeRouteLeg(origin.id, dest.id) : null;
  if (leg && report.distanceFlownKm !== undefined
    && (!Number.isFinite(report.distanceFlownKm) || report.distanceFlownKm < leg.distanceKm * 0.95)) {
    rejectionReasons.push('Flown distance is shorter than the corridor great-circle arc.');
  }
  if (aircraftSpec && origin && dest) {
    const originFit = evaluateAirfieldFit(aircraftSpec, origin.id);
    if (!originFit.feasible) rejectionReasons.push(...originFit.reasons.map(r => `Origin (${origin.name}): ${r}`));
    const destFit = evaluateAirfieldFit(aircraftSpec, dest.id);
    if (!destFit.feasible) rejectionReasons.push(...destFit.reasons.map(r => `Destination (${dest.name}): ${r}`));
  }
  if (rejectionReasons.length > 0 || !leg) {
    return { qualified: false, newlyCertified: false, state, newlyUnlockedMilestones: [], rejectionReasons };
  }

  const routeId = `${blueprintId}:${leg.fromId}->${leg.toId}`;
  const idx = state.provenRoutes.findIndex(r => r.id === routeId);
  const prev = idx >= 0 ? state.provenRoutes[idx] : undefined;
  const routeRole: FrontierRouteRole = report.routeRole ?? prev?.routeRole ?? 'cargo';
  const upgrade = !prev || report.payloadKg >= prev.maxPayloadKg;
  const route: ProvenFrontierRoute = prev
    ? {
        ...prev, routeRole,
        maxPayloadKg: upgrade ? report.payloadKg : prev.maxPayloadKg,
        fuelBurnKg: upgrade ? report.fuelBurnKg : prev.fuelBurnKg,
        flightDurationSec: upgrade ? report.flightDurationSec : prev.flightDurationSec,
        lastProvenEpochSec: Math.max(prev.lastProvenEpochSec, report.epochSec),
        provenFlights: prev.provenFlights + 1,
      }
    : {
        id: routeId, aircraftBlueprintId: blueprintId, originId: leg.fromId, destinationId: leg.toId,
        routeRole, distanceKm: leg.distanceKm, initialBearingDeg: leg.initialBearingDeg,
        maxPayloadKg: report.payloadKg, fuelBurnKg: report.fuelBurnKg,
        flightDurationSec: report.flightDurationSec, certifiedEpochSec: report.epochSec,
        lastProvenEpochSec: report.epochSec, provenFlights: 1, automatedSorties: 0,
      };
  const provenRoutes = prev ? state.provenRoutes.map((r, i) => (i === idx ? route : r)) : [...state.provenRoutes, route];
  const delivery = applyCargoDelivery(state, leg.toId, report.payloadKg);
  return {
    qualified: true, newlyCertified: !prev, route,
    state: { provenRoutes, cargoDeliveredKg: delivery.cargoDeliveredKg, unlockedMilestoneIds: delivery.unlockedMilestoneIds },
    newlyUnlockedMilestones: delivery.newlyUnlockedMilestones, rejectionReasons: [],
  };
}

/** Dispatch one automated sortie along a previously proven frontier corridor. */
export function runAutomatedFrontierSortie(
  state: FrontierNetworkState,
  routeId: string,
  payloadKg: number,
): AutomatedSortieResult {
  const idx = state.provenRoutes.findIndex(r => r.id === routeId);
  if (idx < 0) throw new RangeError(`Frontier route is not proven: ${routeId}`);
  const route = state.provenRoutes[idx]!;
  if (!isPositive(payloadKg) || payloadKg > route.maxPayloadKg) {
    throw new RangeError(`Payload ${payloadKg} kg exceeds proven route limit ${route.maxPayloadKg} kg`);
  }
  const updated: ProvenFrontierRoute = { ...route, automatedSorties: route.automatedSorties + 1 };
  const provenRoutes = state.provenRoutes.map((r, i) => (i === idx ? updated : r));
  const delivery = applyCargoDelivery(state, route.destinationId, payloadKg);
  return {
    state: { provenRoutes, cargoDeliveredKg: delivery.cargoDeliveredKg, unlockedMilestoneIds: delivery.unlockedMilestoneIds },
    deliveredKg: payloadKg, fuelBurnKg: route.fuelBurnKg, newlyUnlockedMilestones: delivery.newlyUnlockedMilestones,
  };
}

export function getOutpostMilestoneProgress(state: FrontierNetworkState, airfieldId: FrontierAirfieldId): OutpostMilestoneProgress | null {
  const airfield = getFrontierAirfield(airfieldId);
  if (!airfield.milestone) return null;
  const deliveredKg = state.cargoDeliveredKg[airfieldId] ?? 0;
  return {
    milestone: airfield.milestone,
    deliveredKg,
    remainingKg: Math.max(0, airfield.milestone.requiredCargoKg - deliveredKg),
    progressRatio: Math.min(1, deliveredKg / airfield.milestone.requiredCargoKg),
    unlocked: state.unlockedMilestoneIds.includes(airfield.milestone.id),
  };
}

export function listOutpostMilestones(state: FrontierNetworkState): readonly OutpostMilestoneProgress[] {
  return FRONTIER_AIRFIELD_IDS
    .map(id => getOutpostMilestoneProgress(state, id))
    .filter((entry): entry is OutpostMilestoneProgress => entry !== null);
}
