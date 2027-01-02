import {
  FRONTIER_AIRFIELDS, getFrontierAirfield,
  type FrontierAirfieldDef, type FrontierAirfieldId,
} from '../data/frontierNetwork.ts';
import {
  revealRegionByFlight, type ExplorationFogState, type ExplorationWorldId,
} from './explorationFog.ts';
import {
  CRUISE_WARP_FACTOR, CRUISE_WARP_TERMINAL_BUBBLE_KM, computeRouteLeg,
  evaluateCruiseWarp, greatCircleDistanceKm, initialBearingDeg,
  type CruiseWarpBlocker, type CruiseWarpEvaluation, type FrontierFlightReport,
  type FrontierRouteRole, type RouteLeg,
} from './frontierAviation.ts';

export const PROVEN_ARRIVAL_RADIUS_KM = 6;
export const PROVEN_MAX_TOUCHDOWN_VS_MS = 4.5;
export const FOG_REVEAL_CORRIDOR_STEP_KM = 25;
export const FOG_REVEAL_RADIUS_KM = 45;

const MIN_CRUISE_TRACK_AGL_M = 100;
const GO_AROUND_CLEAR_AGL_M = 20;
const MIN_ETA_AIRSPEED_MS = 0.5;
const MAX_CORRIDOR_SUBDIVISIONS = 32;

export type FrontierLegPhase =
  | 'pre-departure' | 'departed' | 'cruise'
  | 'terminal-approach' | 'arrived-proven' | 'hard-landing';

export type FrontierTimeWarpFactor = 1 | typeof CRUISE_WARP_FACTOR;
export type ProvingFlightReport = FrontierFlightReport;

export interface FrontierFogRevealPoint {
  readonly worldId: ExplorationWorldId; readonly latDeg: number;
  readonly lonDeg: number; readonly radiusKm: number;
}

export interface FrontierFlightConfig {
  readonly originId: FrontierAirfieldId; readonly destinationId: FrontierAirfieldId;
  readonly aircraftName: string; readonly aircraftBlueprintId?: string;
  readonly avionicsTier: number; readonly payloadKg: number; readonly departedAtSec: number;
  readonly routeRole?: FrontierRouteRole; readonly fogRevealRadiusKm?: number;
}

export interface FrontierFlightSample {
  readonly latDeg: number; readonly lonDeg: number; readonly aglM: number;
  readonly airspeedMS: number; readonly verticalSpeedMS: number;
  readonly pitchDeg: number; readonly bankDeg: number; readonly headingDeg: number;
  readonly onGround: boolean; readonly warpRequested: boolean;
  readonly timeSec?: number; readonly dtSec?: number;
  readonly fuelBurnedKg?: number; readonly fuelRemainingKg?: number;
}

export interface FrontierFlightSnapshot {
  readonly originId: FrontierAirfieldId; readonly destinationId: FrontierAirfieldId;
  readonly originName: string; readonly destinationName: string;
  readonly aircraftName: string; readonly aircraftBlueprintId: string;
  readonly avionicsTier: number; readonly payloadKg: number; readonly departedAtSec: number;
  readonly phase: FrontierLegPhase; readonly leg: RouteLeg;
  readonly distanceRemainingKm: number; readonly distanceFromOriginKm: number; readonly distanceFlownKm: number;
  readonly bearingToDestDeg: number; readonly headingErrorDeg: number;
  readonly etaSec: number | null; readonly progressFraction: number;
  readonly timeWarpFactor: FrontierTimeWarpFactor; readonly warpEligible: boolean;
  readonly warpAutoDisengaged: boolean; readonly warpBlockers: readonly CruiseWarpBlocker[];
  readonly warpEvaluation: CruiseWarpEvaluation;
  readonly provingReport: ProvingFlightReport | null;
  readonly fogRevealTrack: readonly FrontierFogRevealPoint[];
}

export interface FrontierLegHudDisplay {
  readonly routeLabel: string; readonly navSummary: string;
  readonly warpBadge: string; readonly phaseLabel: string;
}

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

/** Shortest signed turn angle in (-180, 180] from current heading to target bearing (+ right, - left). */
export function normalizeHeadingErrorDeg(bearingDeg: number, headingDeg: number): number {
  if (!Number.isFinite(bearingDeg) || !Number.isFinite(headingDeg)) return 0;
  const wrapped = (((bearingDeg - headingDeg) % 360) + 540) % 360 - 180;
  if (wrapped === -180) return 180;
  return wrapped === 0 ? 0 : wrapped;
}

/** Apply a recorded Frontier corridor reveal track to an ExplorationFogState. */
export function applyFrontierFogTrack(
  state: ExplorationFogState,
  track: readonly FrontierFogRevealPoint[],
): ExplorationFogState {
  let next = state;
  for (const pt of track) next = revealRegionByFlight(next, pt.worldId, pt.latDeg, pt.lonDeg, pt.radiusKm);
  return next;
}

/** Tracks an active Frontier bush-plane leg, 8x autopilot cruise warp, proving report, and fog corridor. */
export class FrontierFlightTracker {
  private readonly origin: FrontierAirfieldDef;
  private readonly destination: FrontierAirfieldDef;
  private readonly leg: RouteLeg;
  private readonly aircraftName: string;
  private readonly aircraftBlueprintId: string;
  private readonly avionicsTier: number;
  private readonly payloadKg: number;
  private readonly departedAtSec: number;
  private readonly routeRole: FrontierRouteRole;
  private readonly fogRevealRadiusKm: number;

  private phase: FrontierLegPhase = 'pre-departure';
  private hasDeparted = false;
  private reachedCruise = false;
  private hardLandingLatched = false;
  private hasReceivedSample = false;
  private lastLatDeg: number;
  private lastLonDeg: number;
  private distanceFlownKm = 0;
  private elapsedSec = 0;
  private airspeedSumMS = 0;
  private airspeedSamples = 0;
  private initialFuelKg: number | null = null;
  private fuelBurnedKg = 0;
  private timeWarpFactor: FrontierTimeWarpFactor = 1;
  private provingReport: ProvingFlightReport | null = null;
  private readonly fogTrack: FrontierFogRevealPoint[] = [];
  private snapshot: FrontierFlightSnapshot;

  constructor(config: FrontierFlightConfig) {
    const origin = getFrontierAirfield(config.originId);
    const destination = getFrontierAirfield(config.destinationId);
    if (origin.id === destination.id) throw new RangeError('Origin and destination airfields must be distinct.');
    const aircraftName = config.aircraftName.trim();
    if (!aircraftName) throw new RangeError('Aircraft name is required.');
    const blueprintId = (config.aircraftBlueprintId ?? aircraftName).trim();
    if (!blueprintId) throw new RangeError('Aircraft blueprint ID is required.');
    if (!Number.isFinite(config.avionicsTier) || config.avionicsTier < 0) {
      throw new RangeError('Avionics tier must be a non-negative finite number.');
    }
    if (!Number.isFinite(config.payloadKg) || config.payloadKg <= 0) {
      throw new RangeError('Payload mass must be a positive finite number.');
    }
    if (!Number.isFinite(config.departedAtSec) || config.departedAtSec < 0) {
      throw new RangeError('Departure timestamp must be non-negative.');
    }
    const fogRadius = config.fogRevealRadiusKm ?? FOG_REVEAL_RADIUS_KM;
    if (!Number.isFinite(fogRadius) || fogRadius <= 0) {
      throw new RangeError('Fog reveal radius must be a positive finite number.');
    }

    this.origin = origin;
    this.destination = destination;
    this.leg = computeRouteLeg(origin.id, destination.id);
    this.aircraftName = aircraftName;
    this.aircraftBlueprintId = blueprintId;
    this.avionicsTier = config.avionicsTier;
    this.payloadKg = config.payloadKg;
    this.departedAtSec = config.departedAtSec;
    this.routeRole = config.routeRole ?? 'cargo';
    this.fogRevealRadiusKm = fogRadius;
    this.lastLatDeg = origin.latDeg;
    this.lastLonDeg = origin.lonDeg;

    const initialWarp = evaluateCruiseWarp(
      { latDeg: origin.latDeg, lonDeg: origin.lonDeg, airborne: false, altitudeAglM: 0, pitchDeg: 0, bankDeg: 0, climbRateMS: 0 },
      this.avionicsTier, this.leg,
    );
    this.snapshot = this.buildSnapshot(this.leg.distanceKm, 0, this.leg.initialBearingDeg, 0, null, 0, initialWarp, false);
  }

  getSnapshot(): FrontierFlightSnapshot { return this.snapshot; }
  getProvingReport(): ProvingFlightReport | null { return this.provingReport; }
  getFogRevealTrack(): readonly FrontierFogRevealPoint[] { return [...this.fogTrack]; }

  update(sample: FrontierFlightSample): FrontierFlightSnapshot {
    const coordsValid = Number.isFinite(sample.latDeg) && Number.isFinite(sample.lonDeg);
    const latDeg = coordsValid ? clamp(sample.latDeg, -90, 90) : this.lastLatDeg;
    const lonDeg = coordsValid ? sample.lonDeg : this.lastLonDeg;

    if (coordsValid) {
      if (this.hasReceivedSample) {
        this.distanceFlownKm += greatCircleDistanceKm(this.lastLatDeg, this.lastLonDeg, latDeg, lonDeg);
      }
      this.lastLatDeg = latDeg;
      this.lastLonDeg = lonDeg;
      this.hasReceivedSample = true;
    }

    this.accumulateMetrics(sample);

    const distanceRemainingKm = greatCircleDistanceKm(latDeg, lonDeg, this.destination.latDeg, this.destination.lonDeg);
    const distanceFromOriginKm = greatCircleDistanceKm(latDeg, lonDeg, this.origin.latDeg, this.origin.lonDeg);
    const bearingToDestDeg = initialBearingDeg(latDeg, lonDeg, this.destination.latDeg, this.destination.lonDeg);
    const headingErrorDeg = normalizeHeadingErrorDeg(bearingToDestDeg, sample.headingDeg);

    const warpEvaluation = evaluateCruiseWarp(
      {
        latDeg: sample.latDeg, lonDeg: sample.lonDeg, airborne: !sample.onGround,
        altitudeAglM: sample.aglM, pitchDeg: sample.pitchDeg, bankDeg: sample.bankDeg,
        climbRateMS: sample.verticalSpeedMS,
        airspeedMS: sample.onGround && sample.airspeedMS === 0 ? undefined : sample.airspeedMS,
      },
      this.avionicsTier, this.leg,
    );

    const prevWarp = this.timeWarpFactor;
    if (this.phase !== 'arrived-proven') {
      this.advancePhase(sample, coordsValid, latDeg, lonDeg, distanceFromOriginKm, distanceRemainingKm, warpEvaluation);
    }

    const nextWarp: FrontierTimeWarpFactor =
      this.phase !== 'arrived-proven' && sample.warpRequested && warpEvaluation.eligible ? CRUISE_WARP_FACTOR : 1;
    const warpAutoDisengaged = prevWarp === CRUISE_WARP_FACTOR && nextWarp === 1 && sample.warpRequested;
    this.timeWarpFactor = nextWarp;

    const arrived = this.phase === 'arrived-proven';
    const progressFraction = arrived ? 1 : this.leg.distanceKm > 0 ? clamp(1 - distanceRemainingKm / this.leg.distanceKm, 0, 1) : 1;
    const etaSec = arrived || distanceRemainingKm <= 0
      ? 0
      : Number.isFinite(sample.airspeedMS) && sample.airspeedMS > MIN_ETA_AIRSPEED_MS
        ? (distanceRemainingKm * 1000) / sample.airspeedMS
        : null;

    this.snapshot = this.buildSnapshot(
      distanceRemainingKm, distanceFromOriginKm, bearingToDestDeg, headingErrorDeg,
      etaSec, progressFraction, warpEvaluation, warpAutoDisengaged,
    );
    return this.snapshot;
  }

  private accumulateMetrics(sample: FrontierFlightSample): void {
    if (sample.timeSec !== undefined && Number.isFinite(sample.timeSec)) {
      this.elapsedSec = Math.max(this.elapsedSec, sample.timeSec - this.departedAtSec);
    } else if (sample.dtSec !== undefined && Number.isFinite(sample.dtSec) && sample.dtSec > 0) {
      this.elapsedSec += sample.dtSec;
    }
    if (!sample.onGround && Number.isFinite(sample.airspeedMS) && sample.airspeedMS > MIN_ETA_AIRSPEED_MS) {
      this.airspeedSumMS += sample.airspeedMS;
      this.airspeedSamples += 1;
    }
    if (sample.fuelBurnedKg !== undefined && Number.isFinite(sample.fuelBurnedKg) && sample.fuelBurnedKg >= 0) {
      this.fuelBurnedKg = Math.max(this.fuelBurnedKg, sample.fuelBurnedKg);
    } else if (sample.fuelRemainingKg !== undefined && Number.isFinite(sample.fuelRemainingKg) && sample.fuelRemainingKg >= 0) {
      if (this.initialFuelKg === null) this.initialFuelKg = sample.fuelRemainingKg;
      else this.fuelBurnedKg = Math.max(this.fuelBurnedKg, this.initialFuelKg - sample.fuelRemainingKg);
    }
  }

  private advancePhase(
    sample: FrontierFlightSample, coordsValid: boolean, latDeg: number, lonDeg: number,
    distanceFromOriginKm: number, distanceRemainingKm: number, warpEvaluation: CruiseWarpEvaluation,
  ): void {
    if (!sample.onGround) {
      this.hasDeparted = true;
      if (Number.isFinite(sample.aglM) && sample.aglM >= GO_AROUND_CLEAR_AGL_M) this.hardLandingLatched = false;
      if (
        warpEvaluation.eligible
        || (distanceFromOriginKm > CRUISE_WARP_TERMINAL_BUBBLE_KM && Number.isFinite(sample.aglM) && sample.aglM >= MIN_CRUISE_TRACK_AGL_M)
      ) {
        this.reachedCruise = true;
      }
      if (coordsValid) this.recordFogCorridorPoint(latDeg, lonDeg, false);
      this.phase = distanceRemainingKm <= CRUISE_WARP_TERMINAL_BUBBLE_KM
        ? 'terminal-approach'
        : this.reachedCruise || distanceFromOriginKm > CRUISE_WARP_TERMINAL_BUBBLE_KM ? 'cruise' : 'departed';
      return;
    }

    if (!this.hasDeparted) { this.phase = 'pre-departure'; return; }

    if (coordsValid && distanceRemainingKm <= PROVEN_ARRIVAL_RADIUS_KM) {
      const safeTouchdown = !this.hardLandingLatched
        && Number.isFinite(sample.verticalSpeedMS)
        && Math.abs(sample.verticalSpeedMS) < PROVEN_MAX_TOUCHDOWN_VS_MS;
      if (!safeTouchdown) {
        this.hardLandingLatched = true;
        this.phase = 'hard-landing';
      } else if (this.reachedCruise && this.distanceFlownKm >= this.leg.distanceKm * 0.95) {
        this.phase = 'arrived-proven';
        this.recordFogCorridorPoint(latDeg, lonDeg, true);
        this.provingReport = this.buildProvingReport();
      } else {
        this.phase = 'departed';
      }
      return;
    }

    this.phase = distanceRemainingKm <= CRUISE_WARP_TERMINAL_BUBBLE_KM ? 'terminal-approach' : 'departed';
  }

  private recordFogCorridorPoint(latDeg: number, lonDeg: number, forceFinal: boolean): void {
    const prev = this.fogTrack[this.fogTrack.length - 1];
    if (!prev) {
      this.fogTrack.push({ worldId: 'aurelia', latDeg, lonDeg, radiusKm: this.fogRevealRadiusKm });
      return;
    }
    const segKm = greatCircleDistanceKm(prev.latDeg, prev.lonDeg, latDeg, lonDeg);
    if (segKm >= FOG_REVEAL_CORRIDOR_STEP_KM) {
      const steps = Math.min(MAX_CORRIDOR_SUBDIVISIONS, Math.ceil(segKm / FOG_REVEAL_CORRIDOR_STEP_KM));
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        this.fogTrack.push({
          worldId: 'aurelia',
          latDeg: prev.latDeg + (latDeg - prev.latDeg) * t,
          lonDeg: prev.lonDeg + (lonDeg - prev.lonDeg) * t,
          radiusKm: this.fogRevealRadiusKm,
        });
      }
    } else if (forceFinal && segKm > 2) {
      this.fogTrack.push({ worldId: 'aurelia', latDeg, lonDeg, radiusKm: this.fogRevealRadiusKm });
    }
  }

  private buildProvingReport(): ProvingFlightReport {
    const distanceFlownKm = this.distanceFlownKm;
    const avgAirspeedMS = this.airspeedSamples > 0 ? this.airspeedSumMS / this.airspeedSamples : 75;
    const flightDurationSec = this.elapsedSec > 0
      ? this.elapsedSec
      : Math.max(60, Math.round((distanceFlownKm * 1000) / Math.max(30, avgAirspeedMS)));
    const fuelBurnKg = this.fuelBurnedKg > 0 ? this.fuelBurnedKg : Math.max(40, Math.round(distanceFlownKm * 1.8));
    return {
      aircraftBlueprintId: this.aircraftBlueprintId, originId: this.origin.id, destinationId: this.destination.id,
      manualTakeoff: true, reachedCruise: this.reachedCruise, manualLanding: true, landedSafely: true,
      payloadKg: this.payloadKg, fuelBurnKg, flightDurationSec,
      epochSec: this.departedAtSec + flightDurationSec, routeRole: this.routeRole, distanceFlownKm,
    };
  }

  private buildSnapshot(
    distanceRemainingKm: number, distanceFromOriginKm: number, bearingToDestDeg: number,
    headingErrorDeg: number, etaSec: number | null, progressFraction: number,
    warpEvaluation: CruiseWarpEvaluation, warpAutoDisengaged: boolean,
  ): FrontierFlightSnapshot {
    return {
      originId: this.origin.id, destinationId: this.destination.id,
      originName: this.origin.name, destinationName: this.destination.name,
      aircraftName: this.aircraftName, aircraftBlueprintId: this.aircraftBlueprintId,
      avionicsTier: this.avionicsTier, payloadKg: this.payloadKg, departedAtSec: this.departedAtSec,
      phase: this.phase, leg: this.leg, distanceRemainingKm, distanceFromOriginKm,
      distanceFlownKm: this.distanceFlownKm, bearingToDestDeg, headingErrorDeg, etaSec, progressFraction,
      timeWarpFactor: this.timeWarpFactor, warpEligible: warpEvaluation.eligible,
      warpAutoDisengaged, warpBlockers: warpEvaluation.blockers, warpEvaluation,
      provingReport: this.provingReport, fogRevealTrack: [...this.fogTrack],
    };
  }
}

const PHASE_LABELS: Readonly<Record<FrontierLegPhase, string>> = {
  'pre-departure': 'PRE-DEPARTURE', departed: 'DEPARTED', cruise: 'CRUISE',
  'terminal-approach': 'TERMINAL APPROACH', 'arrived-proven': 'ARRIVED · PROVEN', 'hard-landing': 'HARD LANDING',
};

function formatEta(etaSec: number | null): string {
  if (etaSec === null || !Number.isFinite(etaSec) || etaSec < 0) return '--:--';
  const totalSec = Math.round(etaSec);
  if (totalSec >= 3600) {
    return `${Math.floor(totalSec / 3600)}h${String(Math.floor((totalSec % 3600) / 60)).padStart(2, '0')}m`;
  }
  return `${String(Math.floor(totalSec / 60)).padStart(2, '0')}:${String(totalSec % 60).padStart(2, '0')}`;
}

function formatWarpBadge(snapshot: FrontierFlightSnapshot): string {
  if (snapshot.timeWarpFactor === CRUISE_WARP_FACTOR) return `${CRUISE_WARP_FACTOR}x CRUISE`;
  if (snapshot.phase === 'arrived-proven') return '1x ARRIVED';
  if (snapshot.warpEligible) return `1x · ${CRUISE_WARP_FACTOR}x RDY`;
  const b = snapshot.warpBlockers;
  if (b.includes('avionics-locked')) return '1x · LOCKED T1';
  if (b.includes('not-airborne')) return '1x · GROUND';
  if (b.includes('inside-approach-bubble')) return '1x · APPROACH';
  if (b.includes('inside-departure-bubble')) return '1x · DEPARTURE';
  if (b.includes('below-min-agl')) return '1x · LOW AGL';
  if (b.includes('unsteady-pitch') || b.includes('unsteady-bank') || b.includes('unsteady-climb')) return '1x · UNSTEADY';
  return '1x · HOLD';
}

/** Pure HUD formatter producing crisp non-verbose Frontier leg guidance readouts for FlightHud. */
export function formatFrontierLegHud(snapshot: FrontierFlightSnapshot): FrontierLegHudDisplay {
  const origin = FRONTIER_AIRFIELDS[snapshot.originId];
  const destination = FRONTIER_AIRFIELDS[snapshot.destinationId];
  const brgDeg = ((Math.round(snapshot.bearingToDestDeg) % 360) + 360) % 360;
  const errDeg = Math.round(snapshot.headingErrorDeg);
  const errStr = errDeg === 0 ? 'ON CRS' : errDeg > 0 ? `+${errDeg}°` : `${errDeg}°`;
  return {
    routeLabel: `${origin.name} → ${destination.name}`,
    navSummary: `${snapshot.distanceRemainingKm.toFixed(1)} km · BRG ${String(brgDeg).padStart(3, '0')}° (${errStr}) · ETA ${formatEta(snapshot.etaSec)}`,
    warpBadge: formatWarpBadge(snapshot),
    phaseLabel: PHASE_LABELS[snapshot.phase],
  };
}
