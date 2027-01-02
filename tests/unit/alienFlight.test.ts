import { describe, expect, it } from 'vitest';
import {
  KESTREL_CANYON_FLOOR_M,
  VERIDIS_ATOLL_ELEVATION_M,
  alienAtmosphereAt,
  alienElevationM,
  getAlienWorldSpec,
  kestrelElevationM,
  veridisElevationM,
} from '../../src/data/alienWorlds.ts';
import { SOUNDING_0, XPLANE_0, XPLANE_JET_ENGINE } from '../../src/data/craft.ts';
import { CINDER_DESCENT_ENGINE, CINDER_LANDER_1 } from '../../src/data/lunarCraft.ts';
import {
  AlienFlightSim,
  createAlienWorldEnvironment,
  createEarthReferenceEnvironment,
  evaluateAlienAircraftSuitability,
} from '../../src/sim/alienFlight.ts';

function assertFiniteSnapshot(snap: ReturnType<AlienFlightSim['getSnapshot']>) {
  expect(Number.isFinite(snap.simTimeSec)).toBe(true);
  expect(Number.isFinite(snap.altitudeM)).toBe(true);
  expect(Number.isFinite(snap.airspeedMS)).toBe(true);
  expect(Number.isFinite(snap.mach)).toBe(true);
  expect(Number.isFinite(snap.dynamicPressurePa)).toBe(true);
  expect(Number.isFinite(snap.liftN)).toBe(true);
  expect(Number.isFinite(snap.dragN)).toBe(true);
  expect(Number.isFinite(snap.thrustN)).toBe(true);
  expect(Number.isFinite(snap.massKg)).toBe(true);
  expect(Number.isFinite(snap.gLoad)).toBe(true);
  expect(Array.from(snap.posEnuM).every(Number.isFinite)).toBe(true);
  expect(Array.from(snap.velEnuMS).every(Number.isFinite)).toBe(true);
}

describe('Alien Planetary Environment Bridge (Single Source of Truth)', () => {
  it('queries alienWorlds.ts directly with exact gravity, speed of sound, q, Mach, and jet intake physics', () => {
    const veridis = createAlienWorldEnvironment('veridis');
    const kestrel = createAlienWorldEnvironment('kestrel');

    expect(veridis.spec).toBe(getAlienWorldSpec('veridis'));
    expect(kestrel.spec).toBe(getAlienWorldSpec('kestrel'));
    expect(veridis.gravityMS2).toBeCloseTo(8.34, 2);
    expect(kestrel.gravityMS2).toBeCloseTo(4.12, 2);

    expect(veridis.elevationAt(0, 0)).toBe(alienElevationM('veridis', 0, 0));
    expect(veridis.elevationAt(2_600, 2_350)).toBe(veridisElevationM(2_600, 2_350));
    expect(kestrel.elevationAt(0, 0)).toBe(alienElevationM('kestrel', 0, 0));
    expect(kestrel.elevationAt(0, 6_000)).toBe(kestrelElevationM(0, 6_000));

    // Exact speed of sound & dynamic pressure q = 0.5 * rho * v^2
    const vFlow = veridis.sampleAeroFlow(VERIDIS_ATOLL_ELEVATION_M, 250);
    const kFlow = kestrel.sampleAeroFlow(KESTREL_CANYON_FLOOR_M, 250);
    const vAtmo = alienAtmosphereAt('veridis', VERIDIS_ATOLL_ELEVATION_M);
    const kAtmo = alienAtmosphereAt('kestrel', KESTREL_CANYON_FLOOR_M);

    expect(vFlow.atmosphere.speedOfSoundMS).toBeCloseTo(347, 0);
    expect(kFlow.atmosphere.speedOfSoundMS).toBeCloseTo(231, 0);
    expect(vFlow.dynamicPressurePa).toBeCloseTo(0.5 * vAtmo.densityKgM3 * 250 * 250, 6);
    expect(kFlow.dynamicPressurePa).toBeCloseTo(0.5 * kAtmo.densityKgM3 * 250 * 250, 6);

    // At 250 m/s, Veridis is subsonic (M ~0.72) while Kestrel CO2 is already supersonic (M ~1.08)
    expect(vFlow.mach).toBeLessThan(0.8);
    expect(kFlow.mach).toBeGreaterThan(1.05);

    // Jet intake feasibility: Veridis O2/N2 dense air gives ~2.3x mass-flow boost; Kestrel CO2 flames out
    const vIntake = veridis.evaluateJetIntake(VERIDIS_ATOLL_ELEVATION_M);
    const kIntake = kestrel.evaluateJetIntake(KESTREL_CANYON_FLOOR_M);
    expect(veridis.hasAtmosphericOxygen).toBe(true);
    expect(kestrel.hasAtmosphericOxygen).toBe(false);
    expect(vIntake.combustible).toBe(true);
    expect(vIntake.flameoutReason).toBeNull();
    expect(vIntake.massFlowRatio).toBeGreaterThan(2.2);
    expect(vIntake.massFlowRatio).toBeLessThan(2.4);
    expect(vIntake.thrustScaleFactor).toBeGreaterThan(1.85);

    expect(kIntake.combustible).toBe(false);
    expect(kIntake.flameoutReason).toBe('no-oxidizer');
    expect(kIntake.massFlowRatio).toBe(0);
    expect(kIntake.thrustScaleFactor).toBe(0);

    // Vacuum above Veridis atmosphere flames out from thin air
    const vVac = veridis.evaluateJetIntake(veridis.spec!.body.atmosphereHeightM + 1_000);
    expect(vVac.combustible).toBe(false);
    expect(vVac.flameoutReason).toBe('air-too-thin');

    // Rocket propulsion burns cleanly in Kestrel CO2 with exact nozzle back-pressure loss
    const rocketKestrel = kestrel.evaluatePropulsion(CINDER_DESCENT_ENGINE, {
      throttle: 1,
      ambientPressurePa: kAtmo.pressurePa,
      airDensityKgM3: kAtmo.densityKgM3,
      mach: 0,
      altitudeM: KESTREL_CANYON_FLOOR_M,
      propellantAvailableKg: 2_000,
    });
    expect(rocketKestrel.flameoutReason).toBeNull();
    expect(rocketKestrel.thrustN).toBeCloseTo(
      CINDER_DESCENT_ENGINE.maxThrustVacN - kAtmo.pressurePa * CINDER_DESCENT_ENGINE.exitAreaM2,
      6,
    );

    // Air-breathing jet on Kestrel flames out immediately
    const jetKestrel = kestrel.evaluatePropulsion(XPLANE_JET_ENGINE, {
      throttle: 1,
      ambientPressurePa: kAtmo.pressurePa,
      airDensityKgM3: kAtmo.densityKgM3,
      mach: 0,
      altitudeM: KESTREL_CANYON_FLOOR_M,
      propellantAvailableKg: 2_000,
    });
    expect(jetKestrel.thrustN).toBe(0);
    expect(jetKestrel.massFlowKgS).toBe(0);
    expect(jetKestrel.flameoutReason).toBe('no-oxidizer');
  });
});

describe('VAB & Alien Survey HUD Suitability Evaluator', () => {
  it('evaluates XPLANE_0 as flight-ready on Veridis with dramatically shorter stall & takeoff roll than Earth', () => {
    const suit = evaluateAlienAircraftSuitability('veridis', XPLANE_0);

    expect(suit.worldId).toBe('veridis');
    expect(suit.jetCombustionCapable).toBe(true);
    expect(suit.flameoutReason).toBeNull();
    expect(suit.flightCapable).toBe(true);
    expect(suit.pressureBar).toBeCloseTo(2.4, 1);
    expect(suit.airDensityKgM3).toBeGreaterThan(2.8);
    expect(suit.stallSpeedMS).toBeLessThan(suit.earthStallSpeedMS * 0.65);
    expect(suit.takeoffRollM).toBeLessThan(suit.earthTakeoffRollM * 0.55);
    expect(suit.takeoffSpeedRatioToEarth).toBeLessThan(0.65);
    expect(suit.takeoffRollRatioToEarth).toBeLessThan(0.55);
    expect(suit.hoverTwr).toBeGreaterThan(2.0);
    expect(suit.verdict.toLowerCase()).toContain('flight-ready');
  });

  it('warns plainly that XPLANE_0 flames out on Kestrel CO2 while rocket craft are operable', () => {
    const jetSuit = evaluateAlienAircraftSuitability('kestrel', XPLANE_0);
    expect(jetSuit.jetCombustionCapable).toBe(false);
    expect(jetSuit.flameoutReason).toBe('no-oxidizer');
    expect(jetSuit.flightCapable).toBe(false);
    expect(jetSuit.maxThrustN).toBe(0);
    expect(jetSuit.hoverTwr).toBe(0);
    expect(jetSuit.takeoffRollM).toBe(Infinity);
    expect(jetSuit.verdict.toLowerCase()).toContain('no oxidizer');

    // Full orbital fuel load on CINDER_LANDER_1 honestly reflects higher Kestrel gravity (4.12 m/s² vs 1.67 m/s²)
    const fullLander = evaluateAlienAircraftSuitability('kestrel', CINDER_LANDER_1);
    expect(fullLander.jetCombustionCapable).toBe(false);
    expect(fullLander.flameoutReason).toBeNull();
    expect(fullLander.hoverTwr).toBeGreaterThan(0.75);
    expect(fullLander.hoverTwr).toBeLessThan(0.85);
    expect(fullLander.burnoutHoverTwr).toBeGreaterThan(1.7);
    expect(fullLander.maxHoverPropellantFraction).toBeGreaterThan(0.55);
    expect(fullLander.flightCapable).toBe(true);
    expect(fullLander.verdict.toLowerCase()).toContain('propellant');

    // Surface-hop fuel load lifts off immediately on Kestrel
    const hopLander = evaluateAlienAircraftSuitability('kestrel', CINDER_LANDER_1, KESTREL_CANYON_FLOOR_M, 0.35);
    expect(hopLander.hoverTwr).toBeGreaterThan(1.2);
    expect(hopLander.flightCapable).toBe(true);
    expect(hopLander.verdict.toLowerCase()).toContain('flight-ready');

    // Single-stage kerolox rocket lifts off easily at full wet mass on Kestrel
    const soundingSuit = evaluateAlienAircraftSuitability('kestrel', SOUNDING_0);
    expect(soundingSuit.hoverTwr).toBeGreaterThan(5.0);
    expect(soundingSuit.flightCapable).toBe(true);
    expect(soundingSuit.flameoutReason).toBeNull();
  });
});

describe('100 Hz Veridis Flight Simulation (XPLANE_0 vs Earth)', () => {
  it('proves XPLANE_0 lifts off on Veridis at < 65% Earth takeoff speed and < 55% Earth takeoff roll, climbing over the archipelago', () => {
    const earthSim = new AlienFlightSim({
      environment: createEarthReferenceEnvironment(),
      blueprint: XPLANE_0,
    });
    const veridisSim = new AlienFlightSim({
      worldId: 'veridis',
      blueprint: XPLANE_0,
    });

    const earthFinal = earthSim.runTakeoffAndClimb({
      throttle: 1.0,
      targetAglM: 300,
      climbPitchDeg: 12,
      maxTimeSec: 45,
    });
    const veridisFinal = veridisSim.runTakeoffAndClimb({
      throttle: 1.0,
      targetAglM: 300,
      climbPitchDeg: 12,
      bankTurnDeg: -22,
      maxTimeSec: 45,
    });

    assertFiniteSnapshot(earthFinal);
    assertFiniteSnapshot(veridisFinal);

    expect(earthFinal.onGround).toBe(false);
    expect(veridisFinal.onGround).toBe(false);
    expect(veridisFinal.phase).toBe('airborne');
    expect(veridisFinal.aglM).toBeGreaterThanOrEqual(300);
    expect(veridisFinal.altitudeM).toBeGreaterThan(VERIDIS_ATOLL_ELEVATION_M + 250);

    // Core Veridis flight physics proof: < 65% Earth liftoff speed & < 55% Earth takeoff roll
    expect(earthFinal.liftoffSpeedMS).not.toBeNull();
    expect(veridisFinal.liftoffSpeedMS).not.toBeNull();
    expect(earthFinal.takeoffRollM).not.toBeNull();
    expect(veridisFinal.takeoffRollM).not.toBeNull();
    expect(veridisFinal.liftoffSpeedMS!).toBeLessThan(earthFinal.liftoffSpeedMS! * 0.65);
    expect(veridisFinal.takeoffRollM!).toBeLessThan(earthFinal.takeoffRollM! * 0.55);

    // Lateral banked turn over the volcanic archipelago shifts heading & north displacement
    expect(veridisFinal.eastM).toBeGreaterThan(500);
    expect(veridisFinal.northM).toBeGreaterThan(30);
    expect(veridisFinal.liftN).toBeGreaterThan(0);
    expect(veridisFinal.cl).toBeGreaterThan(0);
    expect(veridisFinal.propellantKg).toBeLessThan(2_800);

    // Dry military power (no afterburner) also satisfies the Veridis vs Earth takeoff advantage
    const earthDry = new AlienFlightSim({
      environment: createEarthReferenceEnvironment(),
      blueprint: XPLANE_0,
    }).runTakeoffAndClimb({ throttle: 0.8, targetAglM: 150, climbPitchDeg: 12, maxTimeSec: 45 });
    const veridisDry = new AlienFlightSim({
      worldId: 'veridis',
      blueprint: XPLANE_0,
    }).runTakeoffAndClimb({ throttle: 0.8, targetAglM: 150, climbPitchDeg: 12, maxTimeSec: 45 });

    expect(veridisDry.afterburnerActive).toBe(false);
    expect(veridisDry.liftoffSpeedMS!).toBeLessThan(earthDry.liftoffSpeedMS! * 0.65);
    expect(veridisDry.takeoffRollM!).toBeLessThan(earthDry.takeoffRollM! * 0.55);
  });

  it('captures transonic Mach wave drag and wing stall above criticalAlphaDeg in Veridis dense air', () => {
    const sim = new AlienFlightSim({ worldId: 'veridis', blueprint: XPLANE_0 });
    sim.runTakeoffAndClimb({ throttle: 1.0, targetAglM: 500, climbPitchDeg: 10, maxTimeSec: 30 });

    // Level out at full afterburner to push through transonic Mach ~1.05 on Veridis
    let peakCdWave = 0;
    let subsonicCdWave = 0;
    for (let i = 0; i < 1_800; i++) {
      const snap = sim.step({ throttle: 1.0, pitchTargetRad: 0.04 }, 0.01);
      if (snap.mach > 0.45 && snap.mach < 0.65) subsonicCdWave = snap.cdWave;
      if (snap.cdWave > peakCdWave) peakCdWave = snap.cdWave;
      if (snap.mach > 1.15) break;
    }
    expect(sim.getSnapshot().maxMach).toBeGreaterThan(1.0);
    expect(peakCdWave).toBeGreaterThan(subsonicCdWave + 0.01);

    // Power-off steep nose-high deceleration into aerodynamic stall above criticalAlphaDeg (16°)
    const stallSim = new AlienFlightSim({ worldId: 'veridis', blueprint: XPLANE_0 });
    stallSim.runTakeoffAndClimb({ throttle: 0.8, targetAglM: 350, climbPitchDeg: 12, maxTimeSec: 30 });
    let sawStall = false;
    let peakAlphaDeg = 0;
    for (let i = 0; i < 3_500; i++) {
      const snap = stallSim.step({ throttle: 0, pitchTargetRad: 0.6 }, 0.01);
      peakAlphaDeg = Math.max(peakAlphaDeg, (snap.alphaRad * 180) / Math.PI);
      if (snap.stalled) {
        sawStall = true;
        break;
      }
    }
    expect(peakAlphaDeg).toBeGreaterThan(XPLANE_0.criticalAlphaDeg);
    expect(sawStall).toBe(true);
  });
});

describe('100 Hz Kestrel Canyon Flight Simulation (Jet Flameout vs Rocket Hop)', () => {
  it('flames out XPLANE_0 immediately on Kestrel 0.036 bar CO2 canyon floor', () => {
    const sim = new AlienFlightSim({ worldId: 'kestrel', blueprint: XPLANE_0 });
    const start = sim.getSnapshot();
    expect(start.altitudeM).toBe(KESTREL_CANYON_FLOOR_M);
    expect(start.groundElevationM).toBe(KESTREL_CANYON_FLOOR_M);
    expect(start.onGround).toBe(true);

    const afterAttempt = sim.runTakeoffAndClimb({ throttle: 1.0, targetAglM: 100, maxTimeSec: 5 });
    assertFiniteSnapshot(afterAttempt);
    expect(afterAttempt.flameoutReason).toBe('no-oxidizer');
    expect(afterAttempt.thrustN).toBe(0);
    expect(afterAttempt.onGround).toBe(true);
    expect(afterAttempt.airspeedMS).toBe(0);
    expect(afterAttempt.altitudeM).toBe(KESTREL_CANYON_FLOOR_M);
    expect(afterAttempt.liftoffSpeedMS).toBeNull();
  });

  it('flies rocket-powered CINDER_LANDER_1 across Kestrel canyon floor and touches down softly (< 2 m/s) on kestrelElevationM', () => {
    const sim = new AlienFlightSim({
      worldId: 'kestrel',
      blueprint: CINDER_LANDER_1,
      propellantFraction: 0.35,
    });

    const start = sim.getSnapshot();
    expect(start.altitudeM).toBe(KESTREL_CANYON_FLOOR_M);
    expect(start.onGround).toBe(true);
    expect(start.propellantKg).toBeCloseTo(8_400 * 0.35, 6);

    const landed = sim.runRocketHop({
      targetEastM: 420,
      targetNorthM: 120,
      apexAglM: 110,
      maxTimeSec: 120,
    });

    assertFiniteSnapshot(landed);
    expect(landed.phase).toBe('landed');
    expect(landed.onGround).toBe(true);
    expect(landed.flameoutReason).toBeNull();
    expect(landed.maxAglM).toBeGreaterThan(95);
    expect(landed.eastM).toBeGreaterThan(360);
    expect(landed.northM).toBeGreaterThan(80);
    expect(landed.aglM).toBe(0);
    expect(landed.altitudeM).toBeCloseTo(kestrelElevationM(landed.eastM, landed.northM), 9);
    expect(landed.throttle).toBe(0);
    expect(landed.thrustN).toBe(0);
    expect(landed.afterburnerActive).toBe(false);
    expect(landed.touchdownVerticalSpeedMS).not.toBeNull();
    expect(landed.touchdownHorizontalSpeedMS).not.toBeNull();
    expect(Math.abs(landed.touchdownVerticalSpeedMS!)).toBeLessThan(2.0);
    expect(landed.touchdownHorizontalSpeedMS!).toBeLessThan(1.5);
    expect(landed.propellantKg).toBeGreaterThan(500);

    // Verify deterministic reset returns cleanly to origin on canyon floor
    sim.reset();
    const resetSnap = sim.getSnapshot();
    expect(resetSnap.simTimeSec).toBe(0);
    expect(resetSnap.phase).toBe('ground');
    expect(resetSnap.eastM).toBe(0);
    expect(resetSnap.northM).toBe(0);
    expect(resetSnap.altitudeM).toBe(KESTREL_CANYON_FLOOR_M);
  });

  it('tracks non-flat Kestrel canyon terrain elevation accurately during a long lateral hop', () => {
    const sim = new AlienFlightSim({
      worldId: 'kestrel',
      blueprint: CINDER_LANDER_1,
      initialEastM: 1_700,
      initialNorthM: 0,
      propellantFraction: 0.35,
    });

    const landed = sim.runRocketHop({
      targetEastM: 2_150,
      targetNorthM: 350,
      apexAglM: 120,
      maxTimeSec: 120,
    });

    assertFiniteSnapshot(landed);
    expect(landed.phase).toBe('landed');
    expect(landed.onGround).toBe(true);
    expect(landed.aglM).toBe(0);
    const expectedGround = kestrelElevationM(landed.eastM, landed.northM);
    expect(expectedGround).not.toBe(KESTREL_CANYON_FLOOR_M);
    expect(landed.altitudeM).toBeCloseTo(expectedGround, 9);
    expect(Math.abs(landed.touchdownVerticalSpeedMS!)).toBeLessThan(2.0);
  });

  it('clamps Veridis ocean contact floor to 0 m and catches rising Kestrel canyon slope contact', () => {
    const oceanEast = 0;
    const oceanNorth = 1_200;
    expect(veridisElevationM(oceanEast, oceanNorth)).toBeLessThan(0);
    const veridisOceanSim = new AlienFlightSim({
      worldId: 'veridis',
      blueprint: XPLANE_0,
      initialEastM: oceanEast,
      initialNorthM: oceanNorth,
    });
    const startOcean = veridisOceanSim.getSnapshot();
    expect(startOcean.groundElevationM).toBe(0);
    expect(startOcean.altitudeM).toBe(0);

    // Fly low into Kestrel's rising northern canyon wall: contacts terrain cleanly even with vz >= 0
    const slopeSim = new AlienFlightSim({
      worldId: 'kestrel',
      blueprint: CINDER_LANDER_1,
      initialEastM: 0,
      initialNorthM: 1_900,
      propellantFraction: 0.35,
    });
    slopeSim.step({ throttle: 1, tiltNorthRad: 0.25 }, 1.2);
    let contacted = false;
    for (let i = 0; i < 600; i++) {
      const snap = slopeSim.step({ throttle: 0.45, tiltNorthRad: 0.45 }, 0.05);
      if (snap.phase === 'landed') {
        contacted = true;
        expect(snap.altitudeM).toBeCloseTo(snap.groundElevationM, 6);
        expect(snap.throttle).toBe(0);
        expect(snap.thrustN).toBe(0);
        break;
      }
    }
    expect(contacted).toBe(true);
  });
});
