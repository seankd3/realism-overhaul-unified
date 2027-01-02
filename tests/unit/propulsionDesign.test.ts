import { describe, expect, it } from 'vitest';
import type { RocketDesign } from '../../src/contracts/engine.ts';
import { PROPELLANTS } from '../../src/data/propellants.ts';
import { BASE_CAPABILITIES } from '../../src/data/tech.ts';
import { STANDARD_GRAVITY_MS2 as g0 } from '../../src/data/worlds.ts';
import { analyzeRocket } from '../../src/program/engineArchitect.ts';
import { HARDWARE_FAULT_CATALOG } from '../../src/program/hardwareFaults.ts';
import {
  evaluateEngineArchitecture,
  evaluateGimbalActuator,
  evaluateIgniter,
  evaluateInjector,
  evaluateNozzleSeparation,
  evaluatePropellantWear,
  GIMBAL_ACTUATOR_KINDS,
  IGNITER_KINDS,
  INJECTOR_KINDS,
  REFERENCE_AMBIENT_PRESSURES_PA,
  SUMMERFIELD_SEPARATION_RATIO,
} from '../../src/program/propulsionDesign.ts';

const KEROLOX_BOOSTER: RocketDesign = {
  kind: 'rocket',
  propellant: 'kerolox',
  cycle: 'gas-generator',
  chamberPressureBar: 95,
  throatDiameterM: 0.28,
  expansionRatio: 16,
  cooling: 'regenerative',
  nozzleAlloy: 'nozzle-alloy',
};

const METHALOX_BOOSTER: RocketDesign = {
  kind: 'rocket',
  propellant: 'methalox',
  cycle: 'full-flow',
  chamberPressureBar: 240,
  throatDiameterM: 0.26,
  expansionRatio: 22,
  cooling: 'regenerative',
  nozzleAlloy: 'nozzle-alloy',
};

const HYDROLOX_UPPER: RocketDesign = {
  kind: 'rocket',
  propellant: 'hydrolox',
  cycle: 'expander',
  chamberPressureBar: 95,
  throatDiameterM: 0.14,
  expansionRatio: 90,
  cooling: 'regenerative',
  nozzleAlloy: 'nozzle-alloy',
};

const HYPERGOLIC_OMS: RocketDesign = {
  kind: 'rocket',
  propellant: 'hypergolic',
  cycle: 'pressure-fed',
  chamberPressureBar: 25,
  throatDiameterM: 0.11,
  expansionRatio: 45,
  cooling: 'ablative',
  nozzleAlloy: 'stainless',
};

const SOLID_BOOSTER: RocketDesign = {
  kind: 'rocket',
  propellant: 'composite-solid',
  cycle: 'solid',
  chamberPressureBar: 60,
  throatDiameterM: 0.3,
  expansionRatio: 10,
  cooling: 'ablative',
  nozzleAlloy: 'stainless',
};

describe('First-Principles Propulsion Design Analyzer (Wave 10-3)', () => {
  it('derives minThrottle, combustion efficiency, acoustic damping, and mass delta from injector architecture', () => {
    expect(INJECTOR_KINDS).toEqual(['impinging-plate', 'coaxial-swirl', 'pintle']);

    const impinging = evaluateInjector('impinging-plate', 250);
    const swirl = evaluateInjector('coaxial-swirl', 250);
    const pintle = evaluateInjector('pintle', 250);
    const pintleBaffled = evaluateInjector('pintle', 250, { hasBaffles: true });

    expect(impinging.minThrottle).toBe(0.8);
    expect(swirl.minThrottle).toBe(0.5);
    expect(pintle.minThrottle).toBe(0.12);

    expect(impinging.combustionEfficiency).toBe(0.96);
    expect(swirl.combustionEfficiency).toBe(0.995);
    expect(pintle.combustionEfficiency).toBe(0.975);

    // Pintle + baffles strongly damp low-throttle combustion screech and reuse HARDWARE_FAULT_CATALOG
    const baffleFix = HARDWARE_FAULT_CATALOG['combustion-instability'];
    expect(impinging.lowThrottleScreechDamped).toBe(false);
    expect(pintle.acousticDampingBonus).toBeGreaterThan(swirl.acousticDampingBonus);
    expect(pintle.lowThrottleScreechDamped).toBe(true);
    expect(pintleBaffled.baffleDampingBonus).toBe(baffleFix.marginDelta);
    expect(pintleBaffled.baffleDryMassDeltaKg).toBe(baffleFix.fixMassKg);
    expect(pintleBaffled.totalAcousticDamping).toBeCloseTo(pintle.acousticDampingBonus + baffleFix.marginDelta, 6);

    // Real injector dry mass scales with complexity and flow rate
    expect(impinging.dryMassDeltaKg).toBeLessThan(swirl.dryMassDeltaKg);
    expect(swirl.dryMassDeltaKg).toBeLessThan(pintle.dryMassDeltaKg);
    expect(pintle.dryMassDeltaKg).toBeLessThan(pintleBaffled.dryMassDeltaKg);
    expect(evaluateInjector('pintle', 500).dryMassDeltaKg).toBeGreaterThan(pintle.dryMassDeltaKg);
  });

  it('derives restarts, zero-G ullage settling, mass delta, and bus Watts from igniter architecture', () => {
    expect(IGNITER_KINDS).toEqual(['ground-torch', 'pyrotechnic', 'hypergolic-teateb', 'spark-torch']);

    const ground = evaluateIgniter('ground-torch', 'kerolox');
    const pyro = evaluateIgniter('pyrotechnic', 'kerolox');
    const teateb = evaluateIgniter('hypergolic-teateb', 'kerolox');
    const spark = evaluateIgniter('spark-torch', 'methalox');
    const hypergolicRestart = evaluateIgniter('pyrotechnic', 'hypergolic');

    expect(ground.restarts).toBe(0);
    expect(pyro.restarts).toBe(2);
    expect(teateb.restarts).toBe(5);
    expect(spark.restarts).toBe(99);

    // Cryogenic / non-hypergolic in-flight relights require ullage settling; pad-only and hypergolic do not
    expect(ground.requiresUllageSettling).toBe(false);
    expect(pyro.requiresUllageSettling).toBe(true);
    expect(teateb.requiresUllageSettling).toBe(true);
    expect(spark.requiresUllageSettling).toBe(true);
    expect(hypergolicRestart.requiresUllageSettling).toBe(false);

    // Spark-torch draws real electrical bus Watts; ground torch adds zero flight mass or power
    expect(ground.dryMassDeltaKg).toBe(0);
    expect(ground.powerBusWatts).toBe(0);
    expect(spark.powerBusWatts).toBeGreaterThan(200);
    expect(ground.dryMassDeltaKg).toBeLessThan(pyro.dryMassDeltaKg);
    expect(pyro.dryMassDeltaKg).toBeLessThan(teateb.dryMassDeltaKg);
    expect(teateb.dryMassDeltaKg).toBeLessThan(spark.dryMassDeltaKg);
  });

  it('evaluates Summerfield nozzle flow separation across Aurelia, Veridis, Kestrel, and Vacuum', () => {
    // Reference pressures sourced from Karman System data
    expect(REFERENCE_AMBIENT_PRESSURES_PA.aurelia).toBeCloseTo(101_325, 0);
    expect(REFERENCE_AMBIENT_PRESSURES_PA.veridis).toBeCloseTo(243_180, 0);
    expect(REFERENCE_AMBIENT_PRESSURES_PA.kestrel).toBeGreaterThan(3_000);
    expect(REFERENCE_AMBIENT_PRESSURES_PA.kestrel).toBeLessThan(4_000);
    expect(REFERENCE_AMBIENT_PRESSURES_PA.vacuum).toBe(0);

    // 90:1 vacuum bell matches analyzeRocket exit pressure and triggers separation at sea level
    const gamma = PROPELLANTS[HYDROLOX_UPPER.propellant].gamma;
    const baseVac = analyzeRocket(HYDROLOX_UPPER, BASE_CAPABILITIES);
    const atAurelia = evaluateNozzleSeparation({
      chamberPressureBar: HYDROLOX_UPPER.chamberPressureBar,
      expansionRatio: HYDROLOX_UPPER.expansionRatio,
      ambientPressurePa: REFERENCE_AMBIENT_PRESSURES_PA.aurelia,
      gamma,
    });
    expect(atAurelia.exitPressurePa).toBeCloseTo(baseVac.exitPressurePa, 0);
    expect(atAurelia.pressureRatio).toBeLessThan(SUMMERFIELD_SEPARATION_RATIO);
    expect(atAurelia.separated).toBe(true);
    expect(atAurelia.regime).toBe('separated');
    expect(atAurelia.sideLoadSeverity).toBeGreaterThan(0.75);
    expect(atAurelia.requiresVacuumTestCell).toBe(true);
    expect(atAurelia.warning).toContain('Vacuum Test Cell');

    // Veridis (243 kPa) worsens separation; Kestrel (~3.6 kPa) and Vacuum (0 Pa) run clean
    const atVeridis = evaluateNozzleSeparation({
      chamberPressureBar: HYDROLOX_UPPER.chamberPressureBar,
      expansionRatio: HYDROLOX_UPPER.expansionRatio,
      ambientPressurePa: REFERENCE_AMBIENT_PRESSURES_PA.veridis,
      gamma,
    });
    const atKestrel = evaluateNozzleSeparation({
      chamberPressureBar: HYDROLOX_UPPER.chamberPressureBar,
      expansionRatio: HYDROLOX_UPPER.expansionRatio,
      ambientPressurePa: REFERENCE_AMBIENT_PRESSURES_PA.kestrel,
      gamma,
    });
    const atVacuum = evaluateNozzleSeparation({
      chamberPressureBar: HYDROLOX_UPPER.chamberPressureBar,
      expansionRatio: HYDROLOX_UPPER.expansionRatio,
      ambientPressurePa: REFERENCE_AMBIENT_PRESSURES_PA.vacuum,
      gamma,
    });

    expect(atVeridis.separated).toBe(true);
    expect(atVeridis.sideLoadSeverity).toBeGreaterThan(atAurelia.sideLoadSeverity);
    expect(atKestrel.separated).toBe(false);
    expect(atKestrel.requiresVacuumTestCell).toBe(false);
    expect(atKestrel.warning).toBeNull();
    expect(atVacuum.separated).toBe(false);
    expect(atVacuum.regime).toBe('vacuum');
    expect(atVacuum.pressureRatio).toBe(Infinity);
    expect(atVacuum.minAttachedThrottle).toBe(0);

    // Sea-level 16:1 booster stays attached at full throttle on Aurelia, but separates under deep throttle or Veridis air
    const boosterSL = evaluateNozzleSeparation({
      chamberPressureBar: KEROLOX_BOOSTER.chamberPressureBar,
      expansionRatio: KEROLOX_BOOSTER.expansionRatio,
      ambientPressurePa: REFERENCE_AMBIENT_PRESSURES_PA.aurelia,
      gamma: PROPELLANTS.kerolox.gamma,
      throttle: 1.0,
    });
    const boosterDeepThrottle = evaluateNozzleSeparation({
      chamberPressureBar: KEROLOX_BOOSTER.chamberPressureBar,
      expansionRatio: KEROLOX_BOOSTER.expansionRatio,
      ambientPressurePa: REFERENCE_AMBIENT_PRESSURES_PA.aurelia,
      gamma: PROPELLANTS.kerolox.gamma,
      throttle: 0.35,
    });
    const boosterVeridis = evaluateNozzleSeparation({
      chamberPressureBar: KEROLOX_BOOSTER.chamberPressureBar,
      expansionRatio: KEROLOX_BOOSTER.expansionRatio,
      ambientPressurePa: REFERENCE_AMBIENT_PRESSURES_PA.veridis,
      gamma: PROPELLANTS.kerolox.gamma,
    });
    expect(boosterSL.separated).toBe(false);
    expect(boosterDeepThrottle.separated).toBe(true);
    expect(boosterVeridis.separated).toBe(true);
  });

  it('orders propellant coking and refurbishment wear: kerolox soot > methalox clean > hydrolox ultra-clean', () => {
    const keroWear = evaluatePropellantWear(KEROLOX_BOOSTER, 0.3, 'hypergolic-teateb', 'hydraulic-tvc');
    const methaWear = evaluatePropellantWear(METHALOX_BOOSTER, 0.3, 'spark-torch', 'electromechanical-tvc');
    const hydroWear = evaluatePropellantWear(HYDROLOX_UPPER, 0.3, 'spark-torch', 'electromechanical-tvc');

    expect(keroWear.cokingFactor).toBeGreaterThan(methaWear.cokingFactor);
    expect(methaWear.cokingFactor).toBeGreaterThan(hydroWear.cokingFactor);
    expect(keroWear.sootLevel).toBe('heavy');
    expect(methaWear.sootLevel).toBe('trace');
    expect(hydroWear.sootLevel).toBe('none');

    expect(keroWear.wearPerFlight).toBeGreaterThan(methaWear.wearPerFlight);
    expect(methaWear.wearPerFlight).toBeGreaterThan(hydroWear.wearPerFlight);
    expect(keroWear.turnaroundHours).toBeGreaterThan(methaWear.turnaroundHours);
    expect(methaWear.turnaroundHours).toBeGreaterThan(hydroWear.turnaroundHours);
    expect(hydroWear.flightsBeforeOverhaul).toBeGreaterThan(methaWear.flightsBeforeOverhaul);
    expect(methaWear.flightsBeforeOverhaul).toBeGreaterThan(keroWear.flightsBeforeOverhaul);
  });

  it('evaluates gimbal actuators and combines everything into a complete EngineArchitectureProfile', () => {
    expect(GIMBAL_ACTUATOR_KINDS).toEqual(['fixed', 'hydraulic-tvc', 'electromechanical-tvc']);

    const fixed = evaluateGimbalActuator('fixed', 10, 1_000_000);
    const hydraulic = evaluateGimbalActuator('hydraulic-tvc', undefined, 1_000_000);
    const em = evaluateGimbalActuator('electromechanical-tvc', 20, 1_000_000);

    expect(fixed.gimbalDeg).toBe(0);
    expect(fixed.powerBusWatts).toBe(0);
    expect(hydraulic.gimbalDeg).toBe(8);
    expect(em.gimbalDeg).toBe(15); // clamped to actuator physical limit
    expect(em.dryMassDeltaKg).toBeLessThan(hydraulic.dryMassDeltaKg);
    expect(em.powerBusWatts).toBeGreaterThan(hydraulic.powerBusWatts);
    expect(em.refurbTurnaroundHours).toBeLessThan(hydraulic.refurbTurnaroundHours);

    const reusableBooster = evaluateEngineArchitecture(METHALOX_BOOSTER, {
      injector: 'pintle',
      igniter: 'spark-torch',
      gimbalActuator: 'electromechanical-tvc',
      hasInjectorBaffles: true,
      ambientPressurePa: REFERENCE_AMBIENT_PRESSURES_PA.aurelia,
    });

    // Additive mass accounting and consistent T = mdot * Isp * g0
    expect(reusableBooster.dryMassKg).toBeCloseTo(
      reusableBooster.coreDryMassKg + reusableBooster.dryMassDeltaKg,
      2,
    );
    expect(reusableBooster.maxThrustVacN / (reusableBooster.massFlowKgS * g0)).toBeCloseTo(
      reusableBooster.ispVacS,
      6,
    );
    expect(reusableBooster.thrustWeightRatio).toBeCloseTo(
      reusableBooster.maxThrustSLN / (reusableBooster.dryMassKg * g0),
      6,
    );
    expect(reusableBooster.totalPowerBusWatts).toBe(
      reusableBooster.igniter.powerBusWatts + reusableBooster.gimbal.powerBusWatts,
    );
    expect(reusableBooster.minThrottle).toBe(0.12);
    expect(reusableBooster.restarts).toBe(99);
    expect(reusableBooster.requiresUllageSettling).toBe(true);
    expect(reusableBooster.effectiveDesign.kind).toBe('rocket');
    if (reusableBooster.effectiveDesign.cycle !== 'solid') {
      expect(reusableBooster.effectiveDesign.minThrottle).toBe(0.12);
      expect(reusableBooster.effectiveDesign.restarts).toBe(99);
    }
    expect(reusableBooster.recoveryCapabilities).toEqual({
      canRelightInFlight: true,
      supportsMultiBurnRecovery: true,
      deepThrottleCapable: true,
      hasTvcAuthority: true,
      requiresUllageSettling: true,
      ambientSeparationSafe: true,
    });

    // Early expendable booster has emerging hardware limits without fake tech flags
    const earlyBooster = evaluateEngineArchitecture(KEROLOX_BOOSTER, {
      injector: 'impinging-plate',
      igniter: 'ground-torch',
      gimbalActuator: 'fixed',
    });
    expect(earlyBooster.recoveryCapabilities.canRelightInFlight).toBe(false);
    expect(earlyBooster.recoveryCapabilities.deepThrottleCapable).toBe(false);
    expect(earlyBooster.recoveryCapabilities.hasTvcAuthority).toBe(false);
    expect(earlyBooster.totalPowerBusWatts).toBe(0);

    // Vacuum bell tested at SL vs Vacuum Test Cell shifts separation margin cleanly
    const vacAtSL = evaluateEngineArchitecture(HYDROLOX_UPPER, {
      injector: 'coaxial-swirl',
      igniter: 'spark-torch',
      gimbalActuator: 'electromechanical-tvc',
      ambientPressurePa: REFERENCE_AMBIENT_PRESSURES_PA.aurelia,
    });
    const vacInCell = evaluateEngineArchitecture(HYDROLOX_UPPER, {
      injector: 'coaxial-swirl',
      igniter: 'spark-torch',
      gimbalActuator: 'electromechanical-tvc',
      ambientPressurePa: REFERENCE_AMBIENT_PRESSURES_PA.vacuum,
    });
    expect(vacAtSL.nozzleSeparation.requiresVacuumTestCell).toBe(true);
    expect(vacInCell.nozzleSeparation.requiresVacuumTestCell).toBe(false);
    expect(vacInCell.effectiveDesignMargin).toBeGreaterThan(vacAtSL.effectiveDesignMargin);
    expect(vacInCell.ispVacS).toBeGreaterThan(earlyBooster.ispVacS);

    // Hypergolic orbital engine needs no ullage settling for restarts
    const oms = evaluateEngineArchitecture(HYPERGOLIC_OMS, {
      injector: 'impinging-plate',
      igniter: 'hypergolic-teateb',
      gimbalActuator: 'electromechanical-tvc',
      ambientPressurePa: 0,
    });
    expect(oms.restarts).toBe(5);
    expect(oms.requiresUllageSettling).toBe(false);
  });

  it('enforces solid motor physical invariants and rejects invalid operating points', () => {
    const srb = evaluateEngineArchitecture(SOLID_BOOSTER, {
      injector: 'pintle',
      igniter: 'spark-torch',
      gimbalActuator: 'hydraulic-tvc',
      hasInjectorBaffles: true,
    });
    expect(srb.minThrottle).toBe(1);
    expect(srb.restarts).toBe(0);
    expect(srb.requiresUllageSettling).toBe(false);
    expect(srb.injector.dryMassDeltaKg).toBe(0);
    expect(srb.igniter.dryMassDeltaKg).toBe(0);
    expect(srb.gimbalDeg).toBe(8); // solid flex-seal hydraulic TVC still works
    expect(srb.refurbishment.wearPerFlight).toBe(1);
    expect(srb.refurbishment.flightsBeforeOverhaul).toBe(1);

    expect(() => evaluateInjector('pintle', -5)).toThrow(RangeError);
    expect(() => evaluateGimbalActuator('hydraulic-tvc', 45, 1000)).toThrow(RangeError);
    expect(() => evaluateNozzleSeparation({
      chamberPressureBar: 0,
      expansionRatio: 16,
      ambientPressurePa: 101_325,
    })).toThrow(RangeError);
    expect(() => evaluateNozzleSeparation({
      chamberPressureBar: 100,
      expansionRatio: 0.5,
      ambientPressurePa: 101_325,
    })).toThrow(RangeError);
    expect(() => evaluateNozzleSeparation({
      chamberPressureBar: 100,
      expansionRatio: 16,
      ambientPressurePa: 101_325,
      throttle: 0,
    })).toThrow(RangeError);
  });
});
