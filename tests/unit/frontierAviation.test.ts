import { describe, expect, it } from 'vitest';
import { LAUNCH_SITES } from '../../src/data/worlds.ts';
import { WORLD_PACKS, packBody } from '../../src/data/karmanSystem.ts';
import {
  AURELIA_SPHERE_RADIUS_KM,
  FRONTIER_AIRFIELD_IDS,
  FRONTIER_AIRFIELD_LIST,
  FRONTIER_AIRFIELDS,
  getFrontierAirfield,
  type FrontierAirfieldId,
} from '../../src/data/frontierNetwork.ts';
import {
  CRUISE_WARP_FACTOR,
  CRUISE_WARP_MIN_AGL_M,
  CRUISE_WARP_TERMINAL_BUBBLE_KM,
  computeDensityAltitude,
  computeRouteLeg,
  createInitialFrontierState,
  evaluateAirfieldFit,
  evaluateCruiseWarp,
  getOutpostMilestoneProgress,
  greatCircleDistanceKm,
  initialBearingDeg,
  listOutpostMilestones,
  proveFrontierRoute,
  runAutomatedFrontierSortie,
  type AircraftPerformanceSpec,
  type CruiseFlightState,
  type FrontierFlightReport,
} from '../../src/program/frontierAviation.ts';

const STOL_BUSH_PLANE: AircraftPerformanceSpec = {
  blueprintId: 'caribou-stol-mk1',
  takeoffRollSeaLevelM: 310,
  landingRollSeaLevelM: 280,
  maxCrosswindMS: 12.5,
};

const REGIONAL_JET_CARGO: AircraftPerformanceSpec = {
  blueprintId: 'heron-cargo-jet',
  takeoffRollSeaLevelM: 840,
  landingRollSeaLevelM: 710,
  maxCrosswindMS: 8.0,
};

const BORDERLINE_HIGH_ALT_CRAFT: AircraftPerformanceSpec = {
  blueprintId: 'mesa-runner-proto',
  takeoffRollSeaLevelM: 520,
  landingRollSeaLevelM: 450,
  maxCrosswindMS: 12.0,
};

function interpolateCoord(fromId: FrontierAirfieldId, toId: FrontierAirfieldId, fraction: number) {
  const a = FRONTIER_AIRFIELDS[fromId];
  const b = FRONTIER_AIRFIELDS[toId];
  return {
    latDeg: a.latDeg + (b.latDeg - a.latDeg) * fraction,
    lonDeg: a.lonDeg + (b.lonDeg - a.lonDeg) * fraction,
  };
}

function steadyMidLegState(fromId: FrontierAirfieldId, toId: FrontierAirfieldId): CruiseFlightState {
  const pos = interpolateCoord(fromId, toId, 0.5);
  return {
    latDeg: pos.latDeg,
    lonDeg: pos.lonDeg,
    airborne: true,
    altitudeAglM: 1800,
    pitchDeg: 2.0,
    bankDeg: -1.5,
    climbRateMS: 0.4,
    airspeedMS: 85,
  };
}

function baseFlightReport(overrides: Partial<FrontierFlightReport> = {}): FrontierFlightReport {
  return {
    aircraftBlueprintId: 'caribou-stol-mk1',
    originId: 'desert',
    destinationId: 'red-mesa-radar',
    manualTakeoff: true,
    reachedCruise: true,
    manualLanding: true,
    landedSafely: true,
    payloadKg: 1200,
    fuelBurnKg: 185,
    flightDurationSec: 1520,
    epochSec: 10_000,
    routeRole: 'cargo',
    ...overrides,
  };
}

describe('Frontier Aviation Regional Network (Aurelia)', () => {
  it('defines all 7 handcrafted airfields and remote outposts within 40-300 km of their hubs', () => {
    expect(FRONTIER_AIRFIELD_IDS).toEqual([
      'cape',
      'desert',
      'red-mesa-radar',
      'saltwater-dock',
      'canyon-ore',
      'north-ridge',
      'atoll-pad',
    ]);
    expect(FRONTIER_AIRFIELD_LIST).toHaveLength(7);
    expect(AURELIA_SPHERE_RADIUS_KM).toBe(6371);

    expect(FRONTIER_AIRFIELDS.cape.runwayLengthM).toBe(2800);
    expect(FRONTIER_AIRFIELDS.cape.elevationM).toBe(LAUNCH_SITES.cape.elevationM);
    expect(FRONTIER_AIRFIELDS.desert.runwayLengthM).toBe(4500);
    expect(FRONTIER_AIRFIELDS.desert.elevationM).toBe(LAUNCH_SITES.desert.elevationM);
    const aureliaSites = packBody(WORLD_PACKS['karman-uncharted'], 'aurelia').sites!.map(s => s.id);
    expect(aureliaSites).toContain('cape');
    expect(aureliaSites).toContain('desert');
    expect(FRONTIER_AIRFIELDS['red-mesa-radar'].runwayLengthM).toBe(680);
    expect(FRONTIER_AIRFIELDS['red-mesa-radar'].elevationM).toBe(1850);
    expect(FRONTIER_AIRFIELDS['saltwater-dock'].runwayLengthM).toBe(1100);
    expect(FRONTIER_AIRFIELDS['saltwater-dock'].seaplaneCove).toBe(true);
    expect(FRONTIER_AIRFIELDS['canyon-ore'].runwayLengthM).toBe(520);
    expect(FRONTIER_AIRFIELDS['canyon-ore'].elevationM).toBe(420);
    expect(FRONTIER_AIRFIELDS['north-ridge'].runwayLengthM).toBe(750);
    expect(FRONTIER_AIRFIELDS['north-ridge'].elevationM).toBe(1240);
    expect(FRONTIER_AIRFIELDS['atoll-pad'].runwayLengthM).toBe(1600);
    expect(FRONTIER_AIRFIELDS['atoll-pad'].elevationM).toBe(0);

    const expectedHubDistances: readonly [FrontierAirfieldId, FrontierAirfieldId, number][] = [
      ['desert', 'red-mesa-radar', 95],
      ['cape', 'saltwater-dock', 115],
      ['desert', 'canyon-ore', 165],
      ['cape', 'north-ridge', 210],
      ['cape', 'atoll-pad', 285],
    ];
    for (const [hubId, outpostId, targetKm] of expectedHubDistances) {
      const leg = computeRouteLeg(hubId, outpostId);
      expect(leg.distanceKm).toBeGreaterThanOrEqual(40);
      expect(leg.distanceKm).toBeLessThanOrEqual(300);
      expect(leg.distanceKm).toBeCloseTo(targetKm, 1);
      expect(FRONTIER_AIRFIELDS[outpostId].milestone).toBeDefined();
    }
  });
});

describe('Great-circle distance & initial bearing on Aurelia', () => {
  it('computes accurate great-circle distances and cardinal bearings on the 6,371 km sphere', () => {
    const oneDegEquatorKm = (Math.PI / 180) * AURELIA_SPHERE_RADIUS_KM;
    expect(greatCircleDistanceKm(0, 0, 0, 1)).toBeCloseTo(oneDegEquatorKm, 6);
    expect(greatCircleDistanceKm(0, 0, 1, 0)).toBeCloseTo(oneDegEquatorKm, 6);
    expect(initialBearingDeg(0, 0, 1, 0)).toBeCloseTo(0, 6);
    expect(initialBearingDeg(0, 0, 0, 1)).toBeCloseTo(90, 6);
    expect(initialBearingDeg(1, 0, 0, 0)).toBeCloseTo(180, 6);
    expect(initialBearingDeg(0, 1, 0, 0)).toBeCloseTo(270, 6);

    const forward = computeRouteLeg('desert', 'red-mesa-radar');
    const back = computeRouteLeg('red-mesa-radar', 'desert');
    expect(forward.distanceKm).toBeCloseTo(back.distanceKm, 6);
    expect(forward.initialBearingDeg).toBeCloseTo(52, 0);
    expect(forward.reverseBearingDeg).toBeCloseTo(back.initialBearingDeg, 6);
    const reverseDelta = Math.abs((((forward.reverseBearingDeg - forward.initialBearingDeg) + 360) % 360) - 180);
    expect(reverseDelta).toBeLessThan(1.5);

    const same = computeRouteLeg('cape', 'cape');
    expect(same.distanceKm).toBe(0);
    expect(same.initialBearingDeg).toBe(0);
    expect(() => getFrontierAirfield('unknown-strip' as FrontierAirfieldId)).toThrow(RangeError);
  });
});

describe('Runway, STOL & density-altitude feasibility', () => {
  it('penalizes high-altitude strips like Red Mesa (1,850 m) via real density altitude', () => {
    const seaLevel = computeDensityAltitude(0, 0);
    expect(seaLevel.densityAltitudeM).toBeCloseTo(0, 6);
    expect(seaLevel.airDensityRatio).toBeCloseTo(1, 6);

    const redMesa = computeDensityAltitude(1850, 6);
    expect(redMesa.densityAltitudeM).toBeGreaterThan(2000);
    expect(redMesa.airDensityRatio).toBeLessThan(0.83);

    const fit = evaluateAirfieldFit(BORDERLINE_HIGH_ALT_CRAFT, 'red-mesa-radar');
    expect(fit.densityAltitudeM).toBeGreaterThan(1850);
    expect(fit.requiredTakeoffRollM).toBeGreaterThan(680);
    expect(fit.takeoffFeasible).toBe(false);
    expect(fit.feasible).toBe(false);
    expect(fit.reasons.some(r => r.includes('Takeoff roll'))).toBe(true);
  });

  it('distinguishes STOL bush planes from heavy regional jets across short strips and crosswinds', () => {
    const stolRedMesa = evaluateAirfieldFit(STOL_BUSH_PLANE, 'red-mesa-radar');
    const stolCanyon = evaluateAirfieldFit(STOL_BUSH_PLANE, 'canyon-ore');
    expect(stolRedMesa.feasible).toBe(true);
    expect(stolCanyon.feasible).toBe(true);
    expect(stolCanyon.crosswindMS).toBeGreaterThan(9);

    const jetCape = evaluateAirfieldFit(REGIONAL_JET_CARGO, 'cape');
    const jetAtoll = evaluateAirfieldFit(REGIONAL_JET_CARGO, 'atoll-pad');
    const jetCanyon = evaluateAirfieldFit(REGIONAL_JET_CARGO, 'canyon-ore');
    expect(jetCape.feasible).toBe(true);
    expect(jetAtoll.feasible).toBe(true);
    expect(jetCanyon.feasible).toBe(false);
    expect(jetCanyon.takeoffFeasible).toBe(false);
    expect(jetCanyon.landingFeasible).toBe(false);
    expect(jetCanyon.crosswindFeasible).toBe(false);
    expect(jetCanyon.reasons).toHaveLength(3);

    // Pure tailwind reports negative headwindMS and increases required takeoff/landing rolls (B5)
    const headwindCheck = evaluateAirfieldFit(STOL_BUSH_PLANE, 'cape', {
      windSpeedMS: 15,
      windFromDeg: 90,
    });
    const tailwindCheck = evaluateAirfieldFit(STOL_BUSH_PLANE, 'cape', {
      windSpeedMS: 15,
      windFromDeg: 270,
    });
    expect(headwindCheck.headwindMS).toBeCloseTo(15, 4);
    expect(tailwindCheck.headwindMS).toBeCloseTo(-15, 4);
    expect(tailwindCheck.requiredTakeoffRollM).toBeGreaterThan(headwindCheck.requiredTakeoffRollM * 2);
    expect(tailwindCheck.requiredLandingRollM).toBeGreaterThan(headwindCheck.requiredLandingRollM * 2);

    const galeCheck = evaluateAirfieldFit(STOL_BUSH_PLANE, 'cape', {
      windSpeedMS: 18,
      windFromDeg: 180,
    });
    expect(galeCheck.crosswindFeasible).toBe(false);
    expect(galeCheck.crosswindMS).toBeCloseTo(18, 4);
    expect(galeCheck.headwindMS).toBeCloseTo(0, 4);

    expect(() =>
      evaluateAirfieldFit({ takeoffRollSeaLevelM: 0, landingRollSeaLevelM: 300, maxCrosswindMS: 10 }, 'cape'),
    ).toThrow(RangeError);
  });
});

describe('8x Autopilot Cruise Warp eligibility', () => {
  const leg = computeRouteLeg('desert', 'red-mesa-radar');

  it('allows smooth 8x cruise warp when unlocked, airborne >= 600 m AGL, steady, and outside 8 km bubbles', () => {
    const res = evaluateCruiseWarp(steadyMidLegState('desert', 'red-mesa-radar'), 1, leg);
    expect(res.eligible).toBe(true);
    expect(res.maxWarpFactor).toBe(CRUISE_WARP_FACTOR);
    expect(res.blockers).toEqual([]);
    expect(res.distanceFromOriginKm).toBeGreaterThan(CRUISE_WARP_TERMINAL_BUBBLE_KM);
    expect(res.distanceToDestinationKm).toBeGreaterThan(CRUISE_WARP_TERMINAL_BUBBLE_KM);

    const exactAgl = evaluateCruiseWarp(
      { ...steadyMidLegState('desert', 'red-mesa-radar'), altitudeAglM: CRUISE_WARP_MIN_AGL_M },
      2,
      leg,
    );
    expect(exactAgl.eligible).toBe(true);
    expect(exactAgl.maxWarpFactor).toBe(8);
  });

  it('blocks warp when avionics locked, low AGL, unsteady attitude, or inside 8 km terminal bubbles', () => {
    const base = steadyMidLegState('desert', 'red-mesa-radar');

    const locked = evaluateCruiseWarp(base, 0, leg);
    expect(locked.eligible).toBe(false);
    expect(locked.maxWarpFactor).toBe(1);
    expect(locked.blockers).toContain('avionics-locked');

    const lowAgl = evaluateCruiseWarp({ ...base, altitudeAglM: 599 }, 1, leg);
    expect(lowAgl.eligible).toBe(false);
    expect(lowAgl.blockers).toContain('below-min-agl');

    const grounded = evaluateCruiseWarp({ ...base, airborne: false, altitudeAglM: 0 }, 1, leg);
    expect(grounded.blockers).toEqual(expect.arrayContaining(['not-airborne', 'below-min-agl']));

    const unsteady = evaluateCruiseWarp({ ...base, pitchDeg: 14, bankDeg: -22, climbRateMS: 6.5 }, 1, leg);
    expect(unsteady.blockers).toEqual(
      expect.arrayContaining(['unsteady-pitch', 'unsteady-bank', 'unsteady-climb']),
    );

    const nearOrigin = interpolateCoord('desert', 'red-mesa-radar', 5 / leg.distanceKm);
    const departureBubble = evaluateCruiseWarp({ ...base, ...nearOrigin }, 1, leg);
    expect(departureBubble.eligible).toBe(false);
    expect(departureBubble.blockers).toContain('inside-departure-bubble');

    const nearDest = interpolateCoord('desert', 'red-mesa-radar', 1 - 6 / leg.distanceKm);
    const approachBubble = evaluateCruiseWarp({ ...base, ...nearDest }, 1, leg);
    expect(approachBubble.eligible).toBe(false);
    expect(approachBubble.blockers).toContain('inside-approach-bubble');

    const noLeg = evaluateCruiseWarp(base, 1, null);
    expect(noLeg.eligible).toBe(false);
    expect(noLeg.blockers).toContain('no-active-leg');

    const nanState = evaluateCruiseWarp({ ...base, pitchDeg: Number.NaN }, 1, leg);
    expect(nanState.eligible).toBe(false);
    expect(nanState.blockers).toContain('invalid-flight-state');
  });
});

describe('"Prove It Once" route qualification & outpost milestones', () => {
  it('rejects incomplete or unsafe manual flights without mutating state', () => {
    const initial = createInitialFrontierState();
    const bad = proveFrontierRoute(
      initial,
      baseFlightReport({
        manualTakeoff: false,
        manualLanding: false,
        landedSafely: false,
        payloadKg: 0,
        distanceFlownKm: 12,
      }),
    );
    expect(bad.qualified).toBe(false);
    expect(bad.newlyCertified).toBe(false);
    expect(bad.state).toBe(initial);
    expect(bad.rejectionReasons.length).toBeGreaterThanOrEqual(5);
    expect(initial.provenRoutes).toHaveLength(0);
  });

  it('certifies proven corridors and unlocks outpost milestones via cumulative cargo', () => {
    const s0 = createInitialFrontierState();
    const first = proveFrontierRoute(s0, baseFlightReport({ payloadKg: 1200, epochSec: 1000 }));
    expect(first.qualified).toBe(true);
    expect(first.newlyCertified).toBe(true);
    expect(first.route?.id).toBe('caribou-stol-mk1:desert->red-mesa-radar');
    expect(first.route?.maxPayloadKg).toBe(1200);
    expect(first.newlyUnlockedMilestones).toEqual([]);
    expect(s0.provenRoutes).toHaveLength(0);

    const midProgress = getOutpostMilestoneProgress(first.state, 'red-mesa-radar');
    expect(midProgress?.deliveredKg).toBe(1200);
    expect(midProgress?.remainingKg).toBe(1800);
    expect(midProgress?.unlocked).toBe(false);

    const auto1 = runAutomatedFrontierSortie(first.state, first.route!.id, 1200);
    expect(auto1.newlyUnlockedMilestones).toEqual([]);
    expect(auto1.state.provenRoutes[0]?.automatedSorties).toBe(1);

    const auto2 = runAutomatedFrontierSortie(auto1.state, first.route!.id, 800);
    expect(auto2.newlyUnlockedMilestones.map(m => m.name)).toEqual(['Red Mesa Radar Online']);
    expect(getOutpostMilestoneProgress(auto2.state, 'red-mesa-radar')?.unlocked).toBe(true);

    // Further deliveries do not re-emit already unlocked milestones.
    const repeat = proveFrontierRoute(auto2.state, baseFlightReport({ payloadKg: 1500, fuelBurnKg: 210, epochSec: 5000 }));
    expect(repeat.qualified).toBe(true);
    expect(repeat.newlyCertified).toBe(false);
    expect(repeat.route?.provenFlights).toBe(2);
    expect(repeat.route?.maxPayloadKg).toBe(1500);
    expect(repeat.route?.fuelBurnKg).toBe(210);
    expect(repeat.newlyUnlockedMilestones).toEqual([]);

    // Oversized automated sortie or unproven corridor is rejected.
    expect(() => runAutomatedFrontierSortie(repeat.state, first.route!.id, 1600)).toThrow(RangeError);
    expect(() => runAutomatedFrontierSortie(repeat.state, 'unknown:route', 100)).toThrow(RangeError);

    // Equatorial Atoll Active unlock via Cape -> Atoll tanker/cargo corridor.
    const atollProof = proveFrontierRoute(
      repeat.state,
      baseFlightReport({
        aircraftBlueprintId: 'heron-cargo-jet',
        originId: 'cape',
        destinationId: 'atoll-pad',
        payloadKg: 4000,
        fuelBurnKg: 720,
        flightDurationSec: 2100,
        routeRole: 'tanker',
      }),
    );
    expect(atollProof.qualified).toBe(true);
    expect(atollProof.route?.routeRole).toBe('tanker');
    const atollUnlock = runAutomatedFrontierSortie(atollProof.state, atollProof.route!.id, 4000);
    expect(atollUnlock.newlyUnlockedMilestones.map(m => m.name)).toEqual(['Equatorial Atoll Active']);
    expect(listOutpostMilestones(atollUnlock.state)).toHaveLength(5);
    expect(listOutpostMilestones(atollUnlock.state).filter(m => m.unlocked)).toHaveLength(2);
  });
});
