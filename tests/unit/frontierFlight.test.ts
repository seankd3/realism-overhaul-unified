import { describe, expect, it } from 'vitest';
import {
  FRONTIER_AIRFIELDS,
  type FrontierAirfieldId,
} from '../../src/data/frontierNetwork.ts';
import {
  createInitialExplorationState,
  getDiscoveredAirfields,
  getWorldCoverageFraction,
  isPointExplored,
} from '../../src/program/explorationFog.ts';
import {
  CRUISE_WARP_FACTOR,
  CRUISE_WARP_MAX_BANK_DEG,
  CRUISE_WARP_MAX_CLIMB_RATE_MS,
  CRUISE_WARP_MAX_PITCH_DEG,
  CRUISE_WARP_MIN_AGL_M,
  CRUISE_WARP_TERMINAL_BUBBLE_KM,
  computeRouteLeg,
  greatCircleDistanceKm,
  initialBearingDeg,
  type AircraftPerformanceSpec,
} from '../../src/program/frontierAviation.ts';
import {
  FOG_REVEAL_CORRIDOR_STEP_KM,
  PROVEN_ARRIVAL_RADIUS_KM,
  PROVEN_MAX_TOUCHDOWN_VS_MS,
  FrontierFlightTracker,
  applyFrontierFogTrack,
  formatFrontierLegHud,
  normalizeHeadingErrorDeg,
  type FrontierFlightConfig,
  type FrontierFlightSample,
} from '../../src/program/frontierFlight.ts';
import { GameSession } from '../../src/program/session.ts';

const STOL_SPEC: AircraftPerformanceSpec = {
  blueprintId: 'caribou-stol-mk1',
  takeoffRollSeaLevelM: 310,
  landingRollSeaLevelM: 280,
  maxCrosswindMS: 12.5,
};

function lerpAirfields(originId: FrontierAirfieldId, destinationId: FrontierAirfieldId, fraction: number) {
  const a = FRONTIER_AIRFIELDS[originId];
  const b = FRONTIER_AIRFIELDS[destinationId];
  return {
    latDeg: a.latDeg + (b.latDeg - a.latDeg) * fraction,
    lonDeg: a.lonDeg + (b.lonDeg - a.lonDeg) * fraction,
  };
}

function makeConfig(overrides: Partial<FrontierFlightConfig> = {}): FrontierFlightConfig {
  return {
    originId: 'desert',
    destinationId: 'red-mesa-radar',
    aircraftName: 'Caribou STOL Mk1',
    aircraftBlueprintId: 'caribou-stol-mk1',
    avionicsTier: 1,
    payloadKg: 1200,
    departedAtSec: 10_000,
    ...overrides,
  };
}

function makeSample(
  originId: FrontierAirfieldId,
  destinationId: FrontierAirfieldId,
  fraction: number,
  overrides: Partial<FrontierFlightSample> = {},
): FrontierFlightSample {
  const pos = lerpAirfields(originId, destinationId, fraction);
  const dest = FRONTIER_AIRFIELDS[destinationId];
  const bearing = initialBearingDeg(pos.latDeg, pos.lonDeg, dest.latDeg, dest.lonDeg);
  return {
    latDeg: pos.latDeg,
    lonDeg: pos.lonDeg,
    aglM: 1400,
    airspeedMS: 80,
    verticalSpeedMS: 0.2,
    pitchDeg: 2,
    bankDeg: 0,
    headingDeg: bearing,
    onGround: false,
    warpRequested: false,
    ...overrides,
  };
}

describe('FrontierFlightTracker initialization & spherical guidance', () => {
  it('validates config and computes initial great-circle guidance from frontierNetwork & frontierAviation', () => {
    expect(() => new FrontierFlightTracker(makeConfig({ destinationId: 'desert' }))).toThrow(RangeError);
    expect(() => new FrontierFlightTracker(makeConfig({ aircraftName: '   ' }))).toThrow(RangeError);
    expect(() => new FrontierFlightTracker(makeConfig({ avionicsTier: -1 }))).toThrow(RangeError);
    expect(() => new FrontierFlightTracker(makeConfig({ payloadKg: 0 }))).toThrow(RangeError);
    expect(() => new FrontierFlightTracker(makeConfig({ departedAtSec: -5 }))).toThrow(RangeError);

    const tracker = new FrontierFlightTracker(makeConfig());
    const leg = computeRouteLeg('desert', 'red-mesa-radar');
    const init = tracker.getSnapshot();
    expect(init.phase).toBe('pre-departure');
    expect(init.distanceRemainingKm).toBeCloseTo(leg.distanceKm, 6);
    expect(init.bearingToDestDeg).toBeCloseTo(leg.initialBearingDeg, 6);
    expect(init.headingErrorDeg).toBe(0);
    expect(init.etaSec).toBeNull();
    expect(init.progressFraction).toBe(0);
    expect(init.timeWarpFactor).toBe(1);
    expect(init.provingReport).toBeNull();
    expect(init.fogRevealTrack).toEqual([]);
  });

  it('tracks exact remaining distance, bearing, signed heading error, ETA, and progress', () => {
    expect(normalizeHeadingErrorDeg(10, 350)).toBeCloseTo(20, 6);
    expect(normalizeHeadingErrorDeg(350, 10)).toBeCloseTo(-20, 6);
    expect(normalizeHeadingErrorDeg(180, 0)).toBeCloseTo(180, 6);
    expect(normalizeHeadingErrorDeg(90, 90)).toBe(0);

    const tracker = new FrontierFlightTracker(makeConfig());
    const dest = FRONTIER_AIRFIELDS['red-mesa-radar'];
    const pos = lerpAirfields('desert', 'red-mesa-radar', 0.4);
    const expectedDist = greatCircleDistanceKm(pos.latDeg, pos.lonDeg, dest.latDeg, dest.lonDeg);
    const expectedBrg = initialBearingDeg(pos.latDeg, pos.lonDeg, dest.latDeg, dest.lonDeg);

    const snap = tracker.update(
      makeSample('desert', 'red-mesa-radar', 0.4, {
        headingDeg: (expectedBrg - 15 + 360) % 360,
        airspeedMS: 100,
      }),
    );

    expect(snap.distanceRemainingKm).toBeCloseTo(expectedDist, 6);
    expect(snap.bearingToDestDeg).toBeCloseTo(expectedBrg, 6);
    expect(snap.headingErrorDeg).toBeCloseTo(15, 6);
    expect(snap.etaSec).toBeCloseTo((expectedDist * 1000) / 100, 4);
    expect(snap.progressFraction).toBeCloseTo(0.4, 2);

    // Zero airspeed yields null ETA rather than Infinity.
    const parked = new FrontierFlightTracker(makeConfig()).update(
      makeSample('desert', 'red-mesa-radar', 0, { onGround: true, aglM: 0, airspeedMS: 0 }),
    );
    expect(parked.etaSec).toBeNull();
    expect(parked.warpBlockers).toContain('not-airborne');
    expect(parked.warpBlockers).not.toContain('invalid-flight-state');
  });
});

describe('Live 8x Autopilot Cruise Warp controller', () => {
  const leg = computeRouteLeg('desert', 'red-mesa-radar');

  it('engages 8x when requested & eligible and auto-drops to 1x on approach bubble or attitude excursions', () => {
    const tracker = new FrontierFlightTracker(makeConfig({ avionicsTier: 1 }));

    // Inside 8 km departure bubble -> blocked at 1x even if warp requested.
    const dep = tracker.update(
      makeSample('desert', 'red-mesa-radar', 4 / leg.distanceKm, { warpRequested: true }),
    );
    expect(dep.phase).toBe('departed');
    expect(dep.warpEligible).toBe(false);
    expect(dep.timeWarpFactor).toBe(1);
    expect(dep.warpBlockers).toContain('inside-departure-bubble');

    // Mid-leg steady cruise with warpRequested: false -> eligible, holds 1x.
    const ready = tracker.update(
      makeSample('desert', 'red-mesa-radar', 0.35, { warpRequested: false }),
    );
    expect(ready.phase).toBe('cruise');
    expect(ready.warpEligible).toBe(true);
    expect(ready.timeWarpFactor).toBe(1);
    expect(ready.warpAutoDisengaged).toBe(false);

    // Pilot engages 8x cruise warp.
    const warped = tracker.update(
      makeSample('desert', 'red-mesa-radar', 0.45, { warpRequested: true }),
    );
    expect(warped.timeWarpFactor).toBe(CRUISE_WARP_FACTOR);
    expect(warped.warpAutoDisengaged).toBe(false);

    // Exceeding pitch limit auto-drops back to 1x.
    const steepPitch = tracker.update(
      makeSample('desert', 'red-mesa-radar', 0.5, {
        pitchDeg: CRUISE_WARP_MAX_PITCH_DEG + 3,
        warpRequested: true,
      }),
    );
    expect(steepPitch.timeWarpFactor).toBe(1);
    expect(steepPitch.warpAutoDisengaged).toBe(true);
    expect(steepPitch.warpBlockers).toContain('unsteady-pitch');

    // Stabilizing re-engages 8x.
    expect(
      tracker.update(makeSample('desert', 'red-mesa-radar', 0.55, { warpRequested: true })).timeWarpFactor,
    ).toBe(8);

    // Exceeding bank limit auto-drops back to 1x.
    const steepBank = tracker.update(
      makeSample('desert', 'red-mesa-radar', 0.6, {
        bankDeg: -(CRUISE_WARP_MAX_BANK_DEG + 4),
        warpRequested: true,
      }),
    );
    expect(steepBank.timeWarpFactor).toBe(1);
    expect(steepBank.warpAutoDisengaged).toBe(true);
    expect(steepBank.warpBlockers).toContain('unsteady-bank');

    // Re-engage, then exceed climb rate limit -> auto-drop to 1x.
    expect(
      tracker.update(makeSample('desert', 'red-mesa-radar', 0.65, { warpRequested: true })).timeWarpFactor,
    ).toBe(8);
    const fastClimb = tracker.update(
      makeSample('desert', 'red-mesa-radar', 0.7, {
        verticalSpeedMS: CRUISE_WARP_MAX_CLIMB_RATE_MS + 2,
        warpRequested: true,
      }),
    );
    expect(fastClimb.timeWarpFactor).toBe(1);
    expect(fastClimb.warpAutoDisengaged).toBe(true);
    expect(fastClimb.warpBlockers).toContain('unsteady-climb');

    // Re-engage, then drop below min AGL -> auto-drop to 1x.
    expect(
      tracker.update(makeSample('desert', 'red-mesa-radar', 0.75, { warpRequested: true })).timeWarpFactor,
    ).toBe(8);
    const lowAgl = tracker.update(
      makeSample('desert', 'red-mesa-radar', 0.8, {
        aglM: CRUISE_WARP_MIN_AGL_M - 50,
        warpRequested: true,
      }),
    );
    expect(lowAgl.timeWarpFactor).toBe(1);
    expect(lowAgl.warpAutoDisengaged).toBe(true);
    expect(lowAgl.warpBlockers).toContain('below-min-agl');

    // Re-engage outside approach bubble, then cross inside 8 km terminal approach bubble -> instant 1x drop!
    expect(
      tracker.update(makeSample('desert', 'red-mesa-radar', 0.88, { warpRequested: true })).timeWarpFactor,
    ).toBe(8);
    const approachFraction = 1 - (CRUISE_WARP_TERMINAL_BUBBLE_KM - 1.2) / leg.distanceKm;
    const approach = tracker.update(
      makeSample('desert', 'red-mesa-radar', approachFraction, { warpRequested: true }),
    );
    expect(approach.phase).toBe('terminal-approach');
    expect(approach.distanceRemainingKm).toBeLessThanOrEqual(CRUISE_WARP_TERMINAL_BUBBLE_KM);
    expect(approach.timeWarpFactor).toBe(1);
    expect(approach.warpAutoDisengaged).toBe(true);
    expect(approach.warpBlockers).toContain('inside-approach-bubble');
  });

  it('keeps warp locked at 1x for Avionics Tier 0 and degrades safely on non-finite telemetry', () => {
    const tracker = new FrontierFlightTracker(makeConfig({ avionicsTier: 0 }));
    const snap = tracker.update(makeSample('desert', 'red-mesa-radar', 0.5, { warpRequested: true }));
    expect(snap.timeWarpFactor).toBe(1);
    expect(snap.warpEligible).toBe(false);
    expect(snap.warpBlockers).toContain('avionics-locked');

    const bad = tracker.update(
      makeSample('desert', 'red-mesa-radar', 0.5, { latDeg: Number.NaN, warpRequested: true }),
    );
    expect(bad.timeWarpFactor).toBe(1);
    expect(bad.warpBlockers).toContain('invalid-flight-state');
    expect(Number.isFinite(bad.distanceRemainingKm)).toBe(true);
  });
});

describe('Proving flight lifecycle, GameSession integration & Exploration Fog reveal', () => {
  it('detects takeoff, approach, safe arrival, proves route in GameSession, and reveals corridor fog', () => {
    const tracker = new FrontierFlightTracker(
      makeConfig({
        originId: 'desert',
        destinationId: 'red-mesa-radar',
        aircraftName: 'Caribou STOL Mk1',
        aircraftBlueprintId: 'caribou-stol-mk1',
        avionicsTier: 2,
        payloadKg: 1500,
        departedAtSec: 25_000,
      }),
    );

    // 1. Pre-departure runway roll.
    const pre = tracker.update(
      makeSample('desert', 'red-mesa-radar', 0, {
        onGround: true,
        aglM: 0,
        airspeedMS: 25,
        verticalSpeedMS: 0,
        timeSec: 25_010,
        fuelRemainingKg: 600,
      }),
    );
    expect(pre.phase).toBe('pre-departure');

    // 2. Clean takeoff.
    const dep = tracker.update(
      makeSample('desert', 'red-mesa-radar', 0.03, {
        onGround: false,
        aglM: 120,
        airspeedMS: 65,
        verticalSpeedMS: 3.5,
        timeSec: 25_060,
        fuelRemainingKg: 585,
      }),
    );
    expect(dep.phase).toBe('departed');

    // 3. Steady 8x cruise mid-leg.
    const mid = tracker.update(
      makeSample('desert', 'red-mesa-radar', 0.52, {
        onGround: false,
        aglM: 1650,
        airspeedMS: 85,
        verticalSpeedMS: 0.1,
        warpRequested: true,
        timeSec: 25_640,
        fuelRemainingKg: 495,
      }),
    );
    expect(mid.phase).toBe('cruise');
    expect(mid.timeWarpFactor).toBe(8);

    // 4. Terminal approach inside 8 km bubble -> auto-drop to 1x.
    const app = tracker.update(
      makeSample('desert', 'red-mesa-radar', 0.94, {
        onGround: false,
        aglM: 320,
        airspeedMS: 58,
        verticalSpeedMS: -2.4,
        warpRequested: true,
        timeSec: 26_120,
        fuelRemainingKg: 425,
      }),
    );
    expect(app.phase).toBe('terminal-approach');
    expect(app.timeWarpFactor).toBe(1);
    expect(app.warpAutoDisengaged).toBe(true);

    // 5. Safe destination touchdown within 6 km and |vs| < 4.5 m/s.
    const arrived = tracker.update(
      makeSample('desert', 'red-mesa-radar', 0.985, {
        onGround: true,
        aglM: 0,
        airspeedMS: 32,
        verticalSpeedMS: -1.8,
        warpRequested: true,
        timeSec: 26_240,
        fuelRemainingKg: 410,
      }),
    );
    expect(arrived.phase).toBe('arrived-proven');
    expect(arrived.distanceRemainingKm).toBeLessThanOrEqual(PROVEN_ARRIVAL_RADIUS_KM);
    expect(arrived.timeWarpFactor).toBe(1);
    expect(arrived.progressFraction).toBe(1);
    expect(arrived.etaSec).toBe(0);
    expect(arrived.provingReport).not.toBeNull();
    expect(arrived.provingReport!.flightDurationSec).toBe(1240);
    expect(arrived.provingReport!.fuelBurnKg).toBe(190);
    expect(arrived.provingReport!.epochSec).toBe(26_240);

    // Sticky terminal state during rollout on destination strip.
    const rollout = tracker.update(
      makeSample('desert', 'red-mesa-radar', 1, {
        onGround: true,
        aglM: 0,
        airspeedMS: 0,
        verticalSpeedMS: 0,
        warpRequested: true,
      }),
    );
    expect(rollout.phase).toBe('arrived-proven');
    expect(rollout.provingReport).toEqual(arrived.provingReport);

    // Directly compatible with GameSession.proveFrontierRoute(report).
    const session = new GameSession('Bush Wings Test');
    const proof = session.proveFrontierRoute(arrived.provingReport!, STOL_SPEC);
    expect(proof.qualified).toBe(true);
    expect(proof.newlyCertified).toBe(true);
    expect(proof.route?.id).toBe('caribou-stol-mk1:desert->red-mesa-radar');
    expect(session.getFrontier().provenRoutes).toHaveLength(1);
    expect(session.getFrontier().cargoDeliveredKg['red-mesa-radar']).toBe(1500);

    // Exploration Fog corridor reveal lifts fog continuously across the flown leg.
    const initialFog = createInitialExplorationState();
    const dest = FRONTIER_AIRFIELDS['red-mesa-radar'];
    expect(isPointExplored(initialFog, 'aurelia', dest.latDeg, dest.lonDeg)).toBe(false);
    expect(arrived.fogRevealTrack.length).toBeGreaterThanOrEqual(4);

    const revealedFog = applyFrontierFogTrack(initialFog, arrived.fogRevealTrack);
    expect(isPointExplored(revealedFog, 'aurelia', dest.latDeg, dest.lonDeg)).toBe(true);
    const midpoint = lerpAirfields('desert', 'red-mesa-radar', 0.5);
    expect(isPointExplored(revealedFog, 'aurelia', midpoint.latDeg, midpoint.lonDeg)).toBe(true);
    expect(getWorldCoverageFraction(revealedFog, 'aurelia')).toBeGreaterThan(
      getWorldCoverageFraction(initialFog, 'aurelia'),
    );
    expect(getDiscoveredAirfields(revealedFog).map(f => f.id)).toContain('red-mesa-radar');
  });

  it('subdivides long 285 km corridors cleanly and supplies valid fallback metrics when time/fuel omitted', () => {
    const tracker = new FrontierFlightTracker(
      makeConfig({
        originId: 'cape',
        destinationId: 'atoll-pad',
        aircraftName: 'Heron Floatplane',
        aircraftBlueprintId: 'heron-cargo',
        payloadKg: 2400,
        departedAtSec: 0,
      }),
    );

    tracker.update(makeSample('cape', 'atoll-pad', 0.01, { aglM: 150, airspeedMS: 90 }));
    tracker.update(makeSample('cape', 'atoll-pad', 0.5, { aglM: 2200, airspeedMS: 110, warpRequested: true }));
    const done = tracker.update(
      makeSample('cape', 'atoll-pad', 1, { onGround: true, aglM: 0, airspeedMS: 40, verticalSpeedMS: -1.5 }),
    );
    expect(done.phase).toBe('arrived-proven');
    expect(done.provingReport).not.toBeNull();
    expect(done.provingReport!.flightDurationSec).toBeGreaterThan(0);
    expect(done.provingReport!.fuelBurnKg).toBeGreaterThan(0);

    // Every quarter-point along the 285 km corridor is revealed without fog gaps.
    const leg = computeRouteLeg('cape', 'atoll-pad');
    expect(done.fogRevealTrack.length).toBeGreaterThanOrEqual(Math.ceil(leg.distanceKm / FOG_REVEAL_CORRIDOR_STEP_KM));
    const fog = applyFrontierFogTrack(createInitialExplorationState(), done.fogRevealTrack);
    for (const frac of [0.25, 0.5, 0.75, 1.0]) {
      const pt = lerpAirfields('cape', 'atoll-pad', frac);
      expect(isPointExplored(fog, 'aurelia', pt.latDeg, pt.lonDeg)).toBe(true);
    }

    // Submits cleanly to GameSession.proveFrontierRoute with no extra aircraftSpec needed.
    const session = new GameSession();
    const res = session.proveFrontierRoute(done.provingReport!);
    expect(res.qualified).toBe(true);
  });

  it('rejects hard landings (|vs| >= 4.5 m/s) and prevents crash-settling frames from certifying', () => {
    const tracker = new FrontierFlightTracker(makeConfig());
    tracker.update(makeSample('desert', 'red-mesa-radar', 0.02, { aglM: 100 }));
    tracker.update(makeSample('desert', 'red-mesa-radar', 0.5, { aglM: 1200 }));

    // Hard impact right at the 4.5 m/s boundary.
    const impact = tracker.update(
      makeSample('desert', 'red-mesa-radar', 0.99, {
        onGround: true,
        aglM: 0,
        airspeedMS: 35,
        verticalSpeedMS: -PROVEN_MAX_TOUCHDOWN_VS_MS,
      }),
    );
    expect(impact.phase).toBe('hard-landing');
    expect(impact.provingReport).toBeNull();

    // Next frame on the ground with verticalSpeedMS settled to 0 must NOT certify the crash!
    const settled = tracker.update(
      makeSample('desert', 'red-mesa-radar', 0.99, {
        onGround: true,
        aglM: 0,
        airspeedMS: 10,
        verticalSpeedMS: 0,
      }),
    );
    expect(settled.phase).toBe('hard-landing');
    expect(settled.provingReport).toBeNull();

    // Off-field landing > 6 km short of destination does not prove the route either.
    const offField = new FrontierFlightTracker(makeConfig());
    offField.update(makeSample('desert', 'red-mesa-radar', 0.02, { aglM: 120 }));
    const shortLand = offField.update(
      makeSample('desert', 'red-mesa-radar', 0.85, {
        onGround: true,
        aglM: 0,
        airspeedMS: 20,
        verticalSpeedMS: -1.0,
      }),
    );
    expect(shortLand.distanceRemainingKm).toBeGreaterThan(PROVEN_ARRIVAL_RADIUS_KM);
    expect(shortLand.phase).not.toBe('arrived-proven');
    expect(shortLand.provingReport).toBeNull();
  });

  it('rejects 1-second destination-runway hops lacking >= 95% flown distance or cruise phase', () => {
    // Hop directly at destination without flying the corridor or reaching cruise
    const hopTracker = new FrontierFlightTracker(makeConfig());
    hopTracker.update(makeSample('desert', 'red-mesa-radar', 0.99, {
      onGround: true, aglM: 0, airspeedMS: 0, verticalSpeedMS: 0, timeSec: 10_000,
    }));
    hopTracker.update(makeSample('desert', 'red-mesa-radar', 0.995, {
      onGround: false, aglM: 25, airspeedMS: 45, verticalSpeedMS: 2, timeSec: 10_001,
    }));
    const hopLanded = hopTracker.update(makeSample('desert', 'red-mesa-radar', 1.0, {
      onGround: true, aglM: 0, airspeedMS: 20, verticalSpeedMS: -1.0, timeSec: 10_002,
    }));
    expect(hopLanded.phase).not.toBe('arrived-proven');
    expect(hopLanded.phase).toBe('departed');
    expect(hopLanded.provingReport).toBeNull();

    // Even if cruise was reached, flying < 95% of corridor distance cannot prove the route
    const partialTracker = new FrontierFlightTracker(makeConfig());
    partialTracker.update(makeSample('desert', 'red-mesa-radar', 0.5, {
      onGround: false, aglM: 1500, airspeedMS: 90, verticalSpeedMS: 0, timeSec: 10_100,
    }));
    const partialLanded = partialTracker.update(makeSample('desert', 'red-mesa-radar', 0.99, {
      onGround: true, aglM: 0, airspeedMS: 20, verticalSpeedMS: -1.0, timeSec: 10_500,
    }));
    expect(partialLanded.distanceFlownKm).toBeLessThan(partialLanded.leg.distanceKm * 0.95);
    expect(partialLanded.phase).not.toBe('arrived-proven');
    expect(partialLanded.provingReport).toBeNull();
  });
});

describe('formatFrontierLegHud pure HUD formatter', () => {
  it('produces crisp non-verbose routeLabel, navSummary, warpBadge, and phaseLabel across flight states', () => {
    const tracker = new FrontierFlightTracker(makeConfig({ avionicsTier: 1 }));

    const preHud = formatFrontierLegHud(tracker.getSnapshot());
    expect(preHud.routeLabel).toBe('Mojave Dry Lakebed → Red Mesa Radar Peak');
    expect(preHud.phaseLabel).toBe('PRE-DEPARTURE');
    expect(preHud.warpBadge).toBe('1x · GROUND');
    expect(preHud.navSummary).toContain('km');
    expect(preHud.navSummary).toContain('ETA --:--');

    // Climbing out inside departure bubble.
    const depHud = formatFrontierLegHud(
      tracker.update(makeSample('desert', 'red-mesa-radar', 0.03, { aglM: 800, warpRequested: true })),
    );
    expect(depHud.phaseLabel).toBe('DEPARTED');
    expect(depHud.warpBadge).toBe('1x · DEPARTURE');

    // Ready for 8x cruise warp (not yet requested).
    const rdySnap = tracker.update(makeSample('desert', 'red-mesa-radar', 0.4, { warpRequested: false }));
    const rdyHud = formatFrontierLegHud(rdySnap);
    expect(rdyHud.phaseLabel).toBe('CRUISE');
    expect(rdyHud.warpBadge).toBe('1x · 8x RDY');
    expect(rdyHud.navSummary).toContain('ON CRS');

    // Active 8x cruise warp.
    const cruiseSnap = tracker.update(
      makeSample('desert', 'red-mesa-radar', 0.5, {
        warpRequested: true,
        headingDeg: (rdySnap.bearingToDestDeg + 12) % 360,
      }),
    );
    const cruiseHud = formatFrontierLegHud(cruiseSnap);
    expect(cruiseHud.warpBadge).toBe('8x CRUISE');
    expect(cruiseHud.navSummary).toContain('-12°');

    // Unsteady attitude auto-drop badge.
    const unsteadyHud = formatFrontierLegHud(
      tracker.update(makeSample('desert', 'red-mesa-radar', 0.55, { bankDeg: 20, warpRequested: true })),
    );
    expect(unsteadyHud.warpBadge).toBe('1x · UNSTEADY');

    // Terminal approach badge.
    const appHud = formatFrontierLegHud(
      tracker.update(makeSample('desert', 'red-mesa-radar', 0.95, { warpRequested: true })),
    );
    expect(appHud.phaseLabel).toBe('TERMINAL APPROACH');
    expect(appHud.warpBadge).toBe('1x · APPROACH');

    // Proven arrival badge.
    const provenHud = formatFrontierLegHud(
      tracker.update(
        makeSample('desert', 'red-mesa-radar', 1, { onGround: true, aglM: 0, airspeedMS: 20, verticalSpeedMS: -1.2 }),
      ),
    );
    expect(provenHud.phaseLabel).toBe('ARRIVED · PROVEN');
    expect(provenHud.warpBadge).toBe('1x ARRIVED');
    expect(provenHud.navSummary).toContain('ETA 00:00');

    // Avionics locked badge & >= 1h ETA formatting.
    const lockedTracker = new FrontierFlightTracker(
      makeConfig({ originId: 'cape', destinationId: 'atoll-pad', avionicsTier: 0 }),
    );
    const lockedHud = formatFrontierLegHud(
      lockedTracker.update(makeSample('cape', 'atoll-pad', 0.1, { airspeedMS: 45, warpRequested: true })),
    );
    expect(lockedHud.warpBadge).toBe('1x · LOCKED T1');
    expect(lockedHud.navSummary).toMatch(/ETA \d+h\d{2}m/);
  });
});
