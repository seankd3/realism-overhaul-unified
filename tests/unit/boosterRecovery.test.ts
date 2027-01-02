import { describe, expect, it } from 'vitest';
import {
  BARGE_DECK_RADIUS_M,
  BOOSTER_FIXED_DT_SEC,
  BoosterRecoverySim,
  DEFAULT_BOOSTER_HARDWARE,
  DEFAULT_MECO_STATE,
  deriveBoosterCapabilities,
  engineSpecFromRocketAnalysis,
  evaluateRefurbishment,
  PAD_RADIUS_M,
} from '../../src/sim/boosterRecovery.ts';
import { rocketPoint } from '../../src/program/rocket.ts';
import { BASE_CAPABILITIES } from '../../src/data/tech.ts';
import { STANDARD_GRAVITY_MS2 } from '../../src/data/worlds.ts';

describe('deriveBoosterCapabilities (emergent Ruling 21 envelopes)', () => {
  it('derives navigation position error and altimeter noise strictly from GPS sats and radar', () => {
    const pureInertial = deriveBoosterCapabilities({
      ...DEFAULT_BOOSTER_HARDWARE,
      gpsSatCount: 0,
      hasRadarAltimeter: false,
    });
    expect(pureInertial.navPositionErrorM).toBeCloseTo(2_200, -1);
    expect(pureInertial.altimeterNoiseM).toBeCloseTo(120, 0);

    const twoNavSats = deriveBoosterCapabilities({
      ...DEFAULT_BOOSTER_HARDWARE,
      gpsSatCount: 2,
      hasRadarAltimeter: false,
    });
    expect(twoNavSats.navPositionErrorM).toBeCloseTo(350, -1);
    expect(twoNavSats.altimeterNoiseM).toBeCloseTo(120, 0);

    const gpsOnly = deriveBoosterCapabilities({
      ...DEFAULT_BOOSTER_HARDWARE,
      gpsSatCount: 4,
      hasRadarAltimeter: false,
    });
    expect(gpsOnly.navPositionErrorM).toBeCloseTo(12, 0);
    expect(gpsOnly.altimeterNoiseM).toBeCloseTo(120, 0);

    const gpsPlusRadar = deriveBoosterCapabilities({
      ...DEFAULT_BOOSTER_HARDWARE,
      gpsSatCount: 4,
      hasRadarAltimeter: true,
    });
    expect(gpsPlusRadar.navPositionErrorM).toBeCloseTo(4, 0);
    expect(gpsPlusRadar.altimeterNoiseM).toBeCloseTo(1.5, 1);
  });

  it('derives canHover physically from minThrustN / dryLandingWeightN <= 1.0 and restart capability', () => {
    const deepThrottle = deriveBoosterCapabilities({
      ...DEFAULT_BOOSTER_HARDWARE,
      engineMinThrottle: 0.2,
      engineRestarts: 3,
      landingEngineMaxThrustSLN: 845_000,
      dryMassKg: 22_500,
    });
    expect(deepThrottle.minThrustN).toBeCloseTo(169_000, 1);
    expect(deepThrottle.dryLandingWeightN).toBeCloseTo(22_500 * STANDARD_GRAVITY_MS2, 1);
    expect(deepThrottle.minLandingTwr).toBeLessThanOrEqual(1.0);
    expect(deepThrottle.canHover).toBe(true);
    expect(deepThrottle.requiresHoverslam).toBe(false);
    expect(deepThrottle.canRestart).toBe(true);
    expect(deepThrottle.canEntryBurn).toBe(true);

    const fixedInjector = deriveBoosterCapabilities({
      ...DEFAULT_BOOSTER_HARDWARE,
      engineMinThrottle: 0.85,
      engineRestarts: 0,
      landingEngineMaxThrustSLN: 845_000,
      dryMassKg: 22_500,
    });
    expect(fixedInjector.minLandingTwr).toBeGreaterThan(1.0);
    expect(fixedInjector.canHover).toBe(false);
    expect(fixedInjector.requiresHoverslam).toBe(true);
    expect(fixedInjector.canRestart).toBe(false);
    expect(fixedInjector.canEntryBurn).toBe(false);
  });

  it('reflects physical effects of grid fins, wings, chutes, and human pilot assist', () => {
    const bare = deriveBoosterCapabilities({
      ...DEFAULT_BOOSTER_HARDWARE,
      hasGridFins: false,
      hasWings: false,
      hasChutes: false,
      hasHumanPilot: false,
      gpsSatCount: 0,
      hasRadarAltimeter: false,
    });
    const gridFin = deriveBoosterCapabilities({ ...DEFAULT_BOOSTER_HARDWARE, hasGridFins: true, hasWings: false });
    const wingedPiloted = deriveBoosterCapabilities({
      ...DEFAULT_BOOSTER_HARDWARE,
      hasWings: true,
      hasChutes: true,
      hasHumanPilot: true,
      gpsSatCount: 0,
      hasRadarAltimeter: false,
    });

    expect(gridFin.liftToDrag).toBeGreaterThan(bare.liftToDrag);
    expect(wingedPiloted.liftToDrag).toBeGreaterThan(gridFin.liftToDrag);
    expect(wingedPiloted.canChuteRecover).toBe(true);
    expect(wingedPiloted.canGlideFlyback).toBe(true);
    expect(wingedPiloted.effectiveAimErrorM).toBeLessThan(bare.effectiveAimErrorM);
    expect(wingedPiloted.effectiveAltimeterErrorM).toBeLessThan(bare.effectiveAltimeterErrorM);
  });
});

describe('BoosterRecoverySim (64-bit 100 Hz descent, entry burn & hoverslam)', () => {
  it('initializes at realistic Stage 1 MECO state and steps cleanly at 100 Hz', () => {
    const sim = new BoosterRecoverySim({ mode: 'barge-propulsive' });
    const s0 = sim.getState();
    expect(s0.altitudeM).toBe(DEFAULT_MECO_STATE.altitudeM);
    expect(s0.downrangeM).toBe(DEFAULT_MECO_STATE.downrangeM);
    expect(s0.vxMS).toBe(DEFAULT_MECO_STATE.vxMS);
    expect(s0.vzMS).toBe(DEFAULT_MECO_STATE.vzMS);

    const s1 = sim.step(BOOSTER_FIXED_DT_SEC * 10);
    expect(s1.simTimeSec).toBeCloseTo(0.1, 6);
    expect(s1.altitudeM).toBeGreaterThan(s0.altitudeM);
  });

  it('sticks a soft < 3 m/s upright barge landing with deep-throttle restartable engine + GPS + radar', () => {
    const sim = new BoosterRecoverySim({
      mode: 'barge-propulsive',
      hardware: {
        engineMinThrottle: 0.2,
        engineRestarts: 3,
        hasGridFins: true,
        hasRadarAltimeter: true,
        gpsSatCount: 4,
      },
      landingPropellantKg: 16_000,
    });
    const final = sim.runUntilComplete();

    expect(final.outcome).toBe('recovered-barge');
    expect(final.entryBurnExecuted).toBe(true);
    expect(final.landingBurnExecuted).toBe(true);
    expect(final.recoveredUpright).toBe(true);
    expect(final.saltwaterExposure).toBe(false);
    expect(final.touchdownSpeedMS).toBeLessThan(3.0);
    expect(final.missDistanceM).toBeLessThanOrEqual(BARGE_DECK_RADIUS_M);
    expect(final.propellantReserveFraction).toBeGreaterThanOrEqual(0.03);

    const refurb = evaluateRefurbishment(final);
    expect(refurb.recoverable).toBe(true);
    expect(refurb.hardwareSavingsPercent).toBeGreaterThanOrEqual(74);
    expect(refurb.hardwareSavingsPercent).toBeLessThanOrEqual(84);
    expect(refurb.turnaroundDays).toBeGreaterThanOrEqual(4);
    expect(refurb.turnaroundDays).toBeLessThanOrEqual(7);
    expect(refurb.qualifiesForAutoRecovery).toBe(true);
  });

  it('executes a true timed hoverslam when minThrottle cannot hover (minLandingTwr > 1.0)', () => {
    const sim = new BoosterRecoverySim({
      mode: 'barge-propulsive',
      hardware: {
        engineMinThrottle: 0.45,
        engineRestarts: 3,
        hasGridFins: true,
        hasRadarAltimeter: true,
        gpsSatCount: 4,
      },
      landingPropellantKg: 16_000,
    });
    expect(sim.capabilities.canHover).toBe(false);
    expect(sim.capabilities.requiresHoverslam).toBe(true);

    const final = sim.runUntilComplete();
    expect(final.outcome).toBe('recovered-barge');
    expect(final.touchdownSpeedMS).toBeLessThan(3.0);
    expect(final.missDistanceM).toBeLessThanOrEqual(BARGE_DECK_RADIUS_M);
  });

  it('sticks upright soft hoverslam touchdowns (< 4.5 m/s) across high minThrottle (0.80, 0.95, 1.0) while failing cleanly without restarts or fuel', () => {
    for (const minThrottle of [0.80, 0.95, 1.0]) {
      const sim = new BoosterRecoverySim({
        mode: 'barge-propulsive',
        hardware: {
          engineMinThrottle: minThrottle,
          engineRestarts: 3,
          hasGridFins: true,
          hasRadarAltimeter: true,
          gpsSatCount: 4,
        },
        landingPropellantKg: 16_000,
      });
      expect(sim.capabilities.canHover).toBe(false);
      expect(sim.capabilities.requiresHoverslam).toBe(true);

      const landed = sim.runUntilComplete();
      expect(landed.outcome).toBe('recovered-barge');
      expect(landed.recoveredUpright).toBe(true);
      expect(landed.touchdownSpeedMS).toBeLessThan(4.5);
      expect(landed.missDistanceM).toBeLessThanOrEqual(BARGE_DECK_RADIUS_M);
    }

    const noRestartHighT = new BoosterRecoverySim({
      mode: 'barge-propulsive',
      hardware: { engineMinThrottle: 0.80, engineRestarts: 0, hasGridFins: true, hasRadarAltimeter: true, gpsSatCount: 4 },
      landingPropellantKg: 16_000,
    }).runUntilComplete();
    expect(noRestartHighT.outcome).toBe('impact-destroyed');

    const noFuelHighT = new BoosterRecoverySim({
      mode: 'barge-propulsive',
      hardware: { engineMinThrottle: 0.95, engineRestarts: 3, hasGridFins: true, hasRadarAltimeter: true, gpsSatCount: 4 },
      landingPropellantKg: 0,
    }).runUntilComplete();
    expect(noFuelHighT.outcome).toBe('impact-destroyed');
  });

  it('cuts peak entry heat flux and dynamic pressure when supersonic entry burn executes', () => {
    const withEntryBurn = new BoosterRecoverySim({
      mode: 'barge-propulsive',
      hardware: { engineMinThrottle: 0.2, engineRestarts: 2, hasGridFins: true, hasRadarAltimeter: true, gpsSatCount: 4 },
      landingPropellantKg: 16_000,
    }).runUntilComplete();

    const withoutEntryBurn = new BoosterRecoverySim({
      mode: 'barge-propulsive',
      hardware: { engineMinThrottle: 0.2, engineRestarts: 1, hasGridFins: true, hasRadarAltimeter: true, gpsSatCount: 4 },
      landingPropellantKg: 16_000,
    }).runUntilComplete();

    expect(withEntryBurn.entryBurnExecuted).toBe(true);
    expect(withoutEntryBurn.entryBurnExecuted).toBe(false);
    expect(withEntryBurn.peakHeatFluxWM2).toBeLessThan(withoutEntryBurn.peakHeatFluxWM2 * 0.6);
    expect(withEntryBurn.peakDynamicPressurePa).toBeLessThan(withoutEntryBurn.peakDynamicPressurePa * 0.75);

    const refurbCool = evaluateRefurbishment(withEntryBurn);
    const refurbHot = evaluateRefurbishment(withoutEntryBurn);
    expect(refurbCool.refurbishmentCostFraction).toBeLessThan(refurbHot.refurbishmentCostFraction);
    expect(refurbCool.turnaroundDays).toBeLessThan(refurbHot.turnaroundDays);
  });

  it('completes RTLS boostback and sticks a soft upright touchdown on the launch pad', () => {
    const sim = new BoosterRecoverySim({
      mode: 'rtls-pad',
      hardware: {
        engineMinThrottle: 0.2,
        engineRestarts: 3,
        hasGridFins: true,
        hasRadarAltimeter: true,
        gpsSatCount: 4,
      },
      landingPropellantKg: 42_000,
    });
    const final = sim.runUntilComplete();

    expect(final.outcome).toBe('recovered-pad');
    expect(final.boostbackExecuted).toBe(true);
    expect(final.landingBurnExecuted).toBe(true);
    expect(final.recoveredUpright).toBe(true);
    expect(final.touchdownSpeedMS).toBeLessThan(3.0);
    expect(final.missDistanceM).toBeLessThanOrEqual(PAD_RADIUS_M);

    const refurb = evaluateRefurbishment(final);
    expect(refurb.hardwareSavingsPercent).toBeGreaterThanOrEqual(77);
    expect(refurb.turnaroundDays).toBeLessThanOrEqual(6);
    expect(refurb.qualifiesForAutoRecovery).toBe(true);
  });

  it('fails propulsive recovery cleanly when engineRestarts === 0 or landing propellant is zero', () => {
    const noRestarts = new BoosterRecoverySim({
      mode: 'barge-propulsive',
      hardware: { engineRestarts: 0, engineMinThrottle: 0.2, hasGridFins: true, hasRadarAltimeter: true, gpsSatCount: 4 },
      landingPropellantKg: 16_000,
    }).runUntilComplete();
    expect(noRestarts.outcome).toBe('impact-destroyed');
    expect(noRestarts.ignitionsUsed).toBe(0);
    expect(noRestarts.touchdownSpeedMS).toBeGreaterThan(50);

    const noFuel = new BoosterRecoverySim({
      mode: 'barge-propulsive',
      hardware: { engineRestarts: 3, engineMinThrottle: 0.2, hasGridFins: true, hasRadarAltimeter: true, gpsSatCount: 4 },
      landingPropellantKg: 0,
    }).runUntilComplete();
    expect(noFuel.outcome).toBe('impact-destroyed');
    expect(noFuel.touchdownSpeedMS).toBeGreaterThan(50);
  });

  it('exposes real sensor failures: baro-only hoverslam impacts hard, poor GPS misses the barge deck', () => {
    const baroHoverslam = new BoosterRecoverySim({
      mode: 'barge-propulsive',
      hardware: {
        engineMinThrottle: 0.45,
        engineRestarts: 3,
        hasGridFins: true,
        hasRadarAltimeter: false,
        gpsSatCount: 4,
        hasHumanPilot: false,
      },
      landingPropellantKg: 16_000,
    }).runUntilComplete();
    expect(baroHoverslam.outcome).toBe('impact-destroyed');

    const poorGps = new BoosterRecoverySim({
      mode: 'barge-propulsive',
      hardware: {
        engineMinThrottle: 0.2,
        engineRestarts: 3,
        hasGridFins: true,
        hasRadarAltimeter: true,
        gpsSatCount: 1,
      },
      landingPropellantKg: 16_000,
    }).runUntilComplete();
    expect(poorGps.outcome).not.toBe('recovered-barge');
    expect(poorGps.missDistanceM).toBeGreaterThan(BARGE_DECK_RADIUS_M);
    expect(poorGps.saltwaterExposure).toBe(true);
    expect(evaluateRefurbishment(poorGps).qualifiesForAutoRecovery).toBe(false);
  });

  it('recovers cleanly in the ocean with chute-splashdown when chutes are installed, and fails without chutes', () => {
    const chuteOk = new BoosterRecoverySim({
      mode: 'chute-splashdown',
      hardware: { engineRestarts: 0, hasChutes: true, hasGridFins: false, hasRadarAltimeter: false, gpsSatCount: 0 },
      landingPropellantKg: 0,
    }).runUntilComplete();
    expect(chuteOk.outcome).toBe('recovered-ocean');
    expect(chuteOk.drogueDeploy01).toBe(1);
    expect(chuteOk.mainDeploy01).toBe(1);
    expect(chuteOk.touchdownSpeedMS).toBeLessThan(12);
    expect(chuteOk.saltwaterExposure).toBe(true);

    const oceanRefurb = evaluateRefurbishment(chuteOk);
    expect(oceanRefurb.recoverable).toBe(true);
    expect(oceanRefurb.hardwareSavingsPercent).toBeGreaterThanOrEqual(38);
    expect(oceanRefurb.hardwareSavingsPercent).toBeLessThanOrEqual(50);
    expect(oceanRefurb.turnaroundDays).toBeGreaterThanOrEqual(15);
    expect(oceanRefurb.turnaroundDays).toBeLessThanOrEqual(22);
    expect(oceanRefurb.qualifiesForAutoRecovery).toBe(false);

    const noChutes = new BoosterRecoverySim({
      mode: 'chute-splashdown',
      hardware: { engineRestarts: 0, hasChutes: false },
      landingPropellantKg: 0,
    }).runUntilComplete();
    expect(noChutes.outcome).toBe('impact-destroyed');
  });

  it('bridges Test Stand RocketAnalysis directly into BoosterRecoverySim', () => {
    const analysis = rocketPoint(
      {
        kind: 'rocket',
        propellant: 'kerolox',
        cycle: 'staged-combustion',
        cooling: 'regenerative',
        nozzleAlloy: 'nozzle-alloy',
        chamberPressureBar: 110,
        throatDiameterM: 0.31,
        expansionRatio: 16,
        minThrottle: 0.25,
        restarts: 3,
      },
      {
        ...BASE_CAPABILITIES,
        cycles: ['staged-combustion'],
        cooling: ['regenerative'],
        materials: ['nozzle-alloy'],
        maxChamberPressureBar: 250,
        maxHeatFluxWM2: 180e6,
        minThrottle: 0.2,
        maxRestarts: 5,
      },
    );
    const spec = engineSpecFromRocketAnalysis(analysis);
    expect(spec.maxThrustSLN).toBeCloseTo(analysis.maxThrustSLN, 3);
    expect(spec.ispVacS).toBeCloseTo(analysis.ispVacS, 3);

    const final = new BoosterRecoverySim({
      mode: 'barge-propulsive',
      rocketAnalysis: analysis,
      hardware: { engineRestarts: 3, hasGridFins: true, hasRadarAltimeter: true, gpsSatCount: 4 },
      landingPropellantKg: 18_000,
    }).runUntilComplete();
    expect(final.outcome).toBe('recovered-barge');
    expect(final.touchdownSpeedMS).toBeLessThan(3.5);
  });
});

describe('evaluateRefurbishment (turnaround economics & prove-it-once qualification)', () => {
  it('scales refurbishment cost, turnaround days, and wear cleanly with thermal and impact margins', () => {
    const cleanBarge = evaluateRefurbishment({
      outcome: 'recovered-barge',
      peakHeatFluxWM2: 50_000,
      touchdownSpeedMS: 1.8,
      saltwaterExposure: false,
      propellantReserveFraction: 0.12,
    });
    const hotHardBarge = evaluateRefurbishment({
      outcome: 'recovered-barge',
      peakHeatFluxWM2: 320_000,
      touchdownSpeedMS: 4.8,
      saltwaterExposure: false,
      propellantReserveFraction: 0.05,
    });
    const ocean = evaluateRefurbishment({
      outcome: 'recovered-ocean',
      peakHeatFluxWM2: 140_000,
      touchdownSpeedMS: 7.5,
      saltwaterExposure: true,
      propellantReserveFraction: 0,
    });
    const destroyed = evaluateRefurbishment({
      outcome: 'impact-destroyed',
      peakHeatFluxWM2: 200_000,
      touchdownSpeedMS: 95,
      saltwaterExposure: true,
      propellantReserveFraction: 0,
    });

    expect(cleanBarge.hardwareSavingsPercent).toBeGreaterThan(75);
    expect(cleanBarge.hardwareSavingsPercent).toBeLessThan(83);
    expect(cleanBarge.turnaroundDays).toBeGreaterThanOrEqual(4);
    expect(cleanBarge.turnaroundDays).toBeLessThanOrEqual(6);

    expect(hotHardBarge.refurbishmentCostFraction).toBeGreaterThan(cleanBarge.refurbishmentCostFraction);
    expect(hotHardBarge.turnaroundDays).toBeGreaterThan(cleanBarge.turnaroundDays);
    expect(hotHardBarge.wearIncrement).toBeGreaterThan(cleanBarge.wearIncrement);

    expect(ocean.hardwareSavingsPercent).toBeGreaterThan(40);
    expect(ocean.hardwareSavingsPercent).toBeLessThan(50);
    expect(ocean.turnaroundDays).toBeGreaterThan(16);
    expect(ocean.turnaroundDays).toBeLessThan(21);
    expect(ocean.wearIncrement).toBeGreaterThan(cleanBarge.wearIncrement);

    expect(destroyed.recoverable).toBe(false);
    expect(destroyed.refurbishmentCostFraction).toBe(1);
    expect(destroyed.hardwareSavingsPercent).toBe(0);
    expect(destroyed.qualifiesForAutoRecovery).toBe(false);
  });

  it('enforces exact prove-it-once qualification bounds (>= 3% reserve and < 4.5 m/s upright)', () => {
    const qualified = evaluateRefurbishment({
      outcome: 'recovered-pad',
      peakHeatFluxWM2: 60_000,
      touchdownSpeedMS: 4.4,
      saltwaterExposure: false,
      propellantReserveFraction: 0.03,
    });
    expect(qualified.qualifiesForAutoRecovery).toBe(true);

    const lowFuel = evaluateRefurbishment({
      outcome: 'recovered-pad',
      peakHeatFluxWM2: 60_000,
      touchdownSpeedMS: 2.0,
      saltwaterExposure: false,
      propellantReserveFraction: 0.029,
    });
    expect(lowFuel.qualifiesForAutoRecovery).toBe(false);

    const tooFast = evaluateRefurbishment({
      outcome: 'recovered-barge',
      peakHeatFluxWM2: 60_000,
      touchdownSpeedMS: 4.5,
      saltwaterExposure: false,
      propellantReserveFraction: 0.15,
    });
    expect(tooFast.qualifiesForAutoRecovery).toBe(false);
  });
});
