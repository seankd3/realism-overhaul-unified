import { describe, expect, it } from 'vitest';
import type { JetDesign, RocketDesign } from '../../src/contracts/engine.ts';
import { designKey } from '../../src/program/engineArchitect.ts';
import {
  applyRootCauseFix,
  BASELINE_DISPERSION_PCT,
  createEngineMaturity,
  deriveLatentFaultIds,
  evaluateBurnTelemetry,
  getEngineMaturityMetrics,
  getEngineSimUncertainty,
  HARDWARE_FAULT_CATALOG,
  HARDWARE_FAULT_IDS,
  MIN_DISPERSION_PCT,
} from '../../src/program/hardwareFaults.ts';

const EARLY_SOUNDING_ROCKET: RocketDesign = {
  kind: 'rocket',
  propellant: 'alcohol-lox',
  cycle: 'pressure-fed',
  chamberPressureBar: 24,
  throatDiameterM: 0.12,
  expansionRatio: 8,
  cooling: 'film',
  nozzleAlloy: 'stainless',
};

const KEROLOX_BOOSTER: RocketDesign = {
  kind: 'rocket',
  propellant: 'kerolox',
  cycle: 'gas-generator',
  chamberPressureBar: 95,
  throatDiameterM: 0.28,
  expansionRatio: 16,
  cooling: 'regenerative',
  nozzleAlloy: 'nozzle-alloy',
  minThrottle: 0.6,
};

const HYDROLOX_UPPER_STAGE: RocketDesign = {
  kind: 'rocket',
  propellant: 'hydrolox',
  cycle: 'expander',
  chamberPressureBar: 55,
  throatDiameterM: 0.11,
  expansionRatio: 60,
  cooling: 'regenerative',
  nozzleAlloy: 'nozzle-alloy',
  minThrottle: 0.4,
  restarts: 3,
};

const HYPERGOLIC_UPPER_STAGE: RocketDesign = {
  kind: 'rocket',
  propellant: 'hypergolic',
  cycle: 'pressure-fed',
  chamberPressureBar: 18,
  throatDiameterM: 0.11,
  expansionRatio: 45,
  cooling: 'ablative',
  nozzleAlloy: 'stainless',
  restarts: 4,
};

const SUPERSONIC_AFTERBURNER: JetDesign = {
  kind: 'jet',
  cycle: 'afterburner',
  airFlowKgS: 72,
  pressureRatio: 12,
  turbineInletTempK: 1320,
};

const SUBSONIC_TURBOJET: JetDesign = {
  kind: 'jet',
  cycle: 'turbojet',
  airFlowKgS: 45,
  pressureRatio: 6.5,
  turbineInletTempK: 1050,
};

const RAMJET: JetDesign = {
  kind: 'jet',
  cycle: 'ramjet',
  airFlowKgS: 60,
  combustorTempK: 2100,
  inletMach: 2.4,
};

describe('Hardware Uncertainty & Permanent Root-Cause Fault Engineering Engine', () => {
  it('initializes prototype dispersion bands and hides all deterministic design faults', () => {
    const maturity = createEngineMaturity(KEROLOX_BOOSTER);
    expect(maturity.designKey).toBe(designKey(KEROLOX_BOOSTER));
    expect(maturity.totalBurnSec).toBe(0);
    expect(maturity.burnRuns).toBe(0);
    const metrics = getEngineMaturityMetrics(maturity);
    expect(metrics.thrustDispersionPct).toBe(BASELINE_DISPERSION_PCT.thrust);
    expect(metrics.ispDispersionPct).toBe(BASELINE_DISPERSION_PCT.isp);
    expect(metrics.thermalDispersionPct).toBe(BASELINE_DISPERSION_PCT.thermal);
    expect(metrics.addedDryMassKg).toBe(0);
    expect(metrics.marginBonus).toBe(0);
    expect(maturity.faults.every((fault) => fault.status === 'hidden')).toBe(true);

    const simUncertainty = getEngineSimUncertainty(maturity);
    expect(simUncertainty).toEqual({
      thrustSpreadFrac: 0.08,
      ispSpreadFrac: 0.05,
      thermalSpreadFrac: 0.18,
      maturityLabel: 'PROTOTYPE',
      openFaultCount: 0,
    });
  });

  it('deterministically maps physical engine parameters to all 6 curated failure modes', () => {
    expect(HARDWARE_FAULT_IDS).toHaveLength(6);
    expect(deriveLatentFaultIds(EARLY_SOUNDING_ROCKET)).toEqual([
      'combustion-instability',
      'thermal-soakback',
    ]);
    expect(deriveLatentFaultIds(KEROLOX_BOOSTER)).toEqual([
      'combustion-instability',
      'pogo-oscillation',
      'turbopump-cavitation',
    ]);
    expect(deriveLatentFaultIds(HYDROLOX_UPPER_STAGE)).toEqual([
      'combustion-instability',
      'turbopump-cavitation',
      'vacuum-valve-freeze',
    ]);
    expect(deriveLatentFaultIds(HYPERGOLIC_UPPER_STAGE)).toEqual([
      'thermal-soakback',
      'vacuum-valve-freeze',
    ]);
    expect(deriveLatentFaultIds(SUPERSONIC_AFTERBURNER)).toEqual(['compressor-surge']);
    expect(deriveLatentFaultIds(SUBSONIC_TURBOJET)).toEqual([]);
    expect(deriveLatentFaultIds(RAMJET)).toEqual([]);

    expect(HARDWARE_FAULT_CATALOG['combustion-instability'].fixMassKg).toBe(4);
    expect(HARDWARE_FAULT_CATALOG['pogo-oscillation'].fixMassKg).toBe(6);
    expect(HARDWARE_FAULT_CATALOG['turbopump-cavitation'].fixMassKg).toBe(5);
    expect(HARDWARE_FAULT_CATALOG['thermal-soakback'].fixMassKg).toBe(3);
    expect(HARDWARE_FAULT_CATALOG['vacuum-valve-freeze'].fixMassKg).toBe(2.5);
    expect(HARDWARE_FAULT_CATALOG['compressor-surge'].fixMassKg).toBe(8);
  });

  it('smoothly narrows dispersion bands toward ±0.5% Flight-Proven with diminishing returns', () => {
    let maturity = createEngineMaturity(SUBSONIC_TURBOJET);
    const prevDrops: number[] = [];

    for (let i = 0; i < 4; i++) {
      const res = evaluateBurnTelemetry(maturity, {
        burnDurationSec: 40,
        throttle: 0.85,
        environment: 'sea-level',
        source: 'test-stand',
      });
      expect(res.newlyDiscovered).toEqual([]);
      expect(res.dispersionDelta.thrustPct).toBeGreaterThan(0);
      expect(res.dispersionDelta.ispPct).toBeGreaterThan(0);
      expect(res.dispersionDelta.thermalPct).toBeGreaterThan(0);
      prevDrops.push(res.dispersionDelta.thrustPct);
      maturity = res.maturity;
    }

    expect(prevDrops[0]!).toBeGreaterThan(prevDrops[1]!);
    expect(prevDrops[1]!).toBeGreaterThan(prevDrops[2]!);
    expect(getEngineSimUncertainty(maturity).maturityLabel).toBe('TESTED');

    for (let i = 0; i < 20; i++) {
      maturity = evaluateBurnTelemetry(maturity, {
        burnDurationSec: 60,
        throttle: 0.9,
        environment: 'altitude',
        source: 'flight',
      }).maturity;
    }

    const finalMetrics = getEngineMaturityMetrics(maturity);
    expect(finalMetrics.thrustDispersionPct).toBeGreaterThanOrEqual(MIN_DISPERSION_PCT);
    expect(finalMetrics.thrustDispersionPct).toBeLessThanOrEqual(0.6);
    expect(finalMetrics.ispDispersionPct).toBeGreaterThanOrEqual(MIN_DISPERSION_PCT);
    expect(finalMetrics.thermalDispersionPct).toBeGreaterThanOrEqual(MIN_DISPERSION_PCT);
    expect(maturity.staticFireSec).toBe(160);
    expect(maturity.flightBurnSec).toBe(1200);

    const sim = getEngineSimUncertainty(maturity);
    expect(sim.maturityLabel).toBe('FLIGHT-PROVEN');
    expect(sim.thrustSpreadFrac).toBeCloseTo(0.005, 3);
    expect(sim.ispSpreadFrac).toBeCloseTo(0.005, 3);
    expect(sim.thermalSpreadFrac).toBeCloseTo(0.005, 3);
    expect(sim.openFaultCount).toBe(0);
  });

  it('reveals faults only when a real burn enters their physical regime and provides educational root-cause info', () => {
    const initial = createEngineMaturity(EARLY_SOUNDING_ROCKET);

    // Gentle short test stand burn narrows dispersion without crossing either fault threshold
    const gentle = evaluateBurnTelemetry(initial, {
      burnDurationSec: 12,
      throttle: 0.75,
      environment: 'sea-level',
      source: 'test-stand',
    });
    expect(gentle.newlyDiscovered).toEqual([]);
    expect(gentle.activeFaults).toEqual([]);
    expect(gentle.maturity.totalBurnSec).toBe(12);
    expect(getEngineMaturityMetrics(gentle.maturity).thrustDispersionPct).toBeLessThan(
      getEngineMaturityMetrics(initial).thrustDispersionPct,
    );
    // Pure update: initial object stays untouched
    expect(initial.totalBurnSec).toBe(0);

    // High throttle >88% for >15s reveals combustion-instability, but not thermal-soakback (<=25s)
    const highThrottle = evaluateBurnTelemetry(gentle.maturity, {
      burnDurationSec: 18,
      throttle: 0.92,
      environment: 'sea-level',
      source: 'test-stand',
    });
    expect(highThrottle.newlyDiscovered.map((f) => f.id)).toEqual(['combustion-instability']);
    const instability = highThrottle.newlyDiscovered[0]!;
    expect(instability.status).toBe('discovered');
    expect(instability.fixName).toBe('Injector Baffle Plate');
    expect(instability.symptom.length).toBeGreaterThan(20);
    expect(instability.rootCause.length).toBeGreaterThan(20);
    expect(instability.fixPrinciple.length).toBeGreaterThan(20);
    expect(getEngineSimUncertainty(highThrottle.maturity).openFaultCount).toBe(1);

    // Long >25s burn at moderate throttle reveals thermal-soakback without re-discovering instability
    const longBurn = evaluateBurnTelemetry(highThrottle.maturity, {
      burnDurationSec: 30,
      throttle: 0.7,
      environment: 'sea-level',
      source: 'test-stand',
    });
    expect(longBurn.newlyDiscovered.map((f) => f.id)).toEqual(['thermal-soakback']);
    expect(longBurn.newlyDiscovered[0]!.fixName).toBe('Post-Cutoff Purge Manifold');
    expect(getEngineSimUncertainty(longBurn.maturity).openFaultCount).toBe(2);
  });

  it('guarantees fix-once stays fixed forever while untouched regimes can still reveal remaining latent faults', () => {
    let maturity = createEngineMaturity(HYDROLOX_UPPER_STAGE);

    // Cannot fix a hidden fault before discovering it
    expect(applyRootCauseFix(maturity, 'vacuum-valve-freeze')).toBe(maturity);

    // Step 1: 10s high-flow test stand burn triggers turbopump cavitation only
    const stand1 = evaluateBurnTelemetry(maturity, {
      burnDurationSec: 10,
      throttle: 0.86,
      environment: 'sea-level',
      source: 'test-stand',
    });
    expect(stand1.newlyDiscovered.map((f) => f.id)).toEqual(['turbopump-cavitation']);
    maturity = applyRootCauseFix(stand1.maturity, 'turbopump-cavitation');
    expect(getEngineMaturityMetrics(maturity).addedDryMassKg).toBe(5);
    expect(getEngineMaturityMetrics(maturity).marginBonus).toBeCloseTo(0.04, 4);
    // Applying the same fix twice is a no-op
    expect(applyRootCauseFix(maturity, 'turbopump-cavitation')).toBe(maturity);

    // Step 2: 20s full-throttle burn triggers combustion-instability, cavitation NEVER recurs
    const stand2 = evaluateBurnTelemetry(maturity, {
      burnDurationSec: 20,
      throttle: 0.95,
      environment: 'sea-level',
      source: 'test-stand',
    });
    expect(stand2.newlyDiscovered.map((f) => f.id)).toEqual(['combustion-instability']);
    expect(stand2.activeFaults.map((f) => f.id)).toEqual(['combustion-instability']);
    maturity = applyRootCauseFix(stand2.maturity, 'combustion-instability');
    expect(getEngineMaturityMetrics(maturity).addedDryMassKg).toBe(9);

    // Step 3: Accumulate extensive sea-level static fires to reach Flight-Proven in ground regimes
    for (let i = 0; i < 10; i++) {
      const repeat = evaluateBurnTelemetry(maturity, {
        burnDurationSec: 60,
        throttle: 1.0,
        environment: 'sea-level',
        source: 'test-stand',
      });
      expect(repeat.newlyDiscovered).toEqual([]);
      expect(repeat.activeFaults).toEqual([]);
      maturity = repeat.maturity;
    }
    expect(getEngineSimUncertainty(maturity).maturityLabel).toBe('FLIGHT-PROVEN');

    // Step 4: First zero-G vacuum restart reveals the untouched vacuum-valve-freeze fault!
    const vacRestart = evaluateBurnTelemetry(maturity, {
      burnDurationSec: 25,
      throttle: 0.95,
      environment: 'vacuum',
      isRestart: true,
      source: 'flight',
    });
    expect(vacRestart.newlyDiscovered.map((f) => f.id)).toEqual(['vacuum-valve-freeze']);
    expect(vacRestart.activeFaults.map((f) => f.id)).toEqual(['vacuum-valve-freeze']);
    // Unresolved fault holds maturity back from FLIGHT-PROVEN
    expect(getEngineSimUncertainty(vacRestart.maturity).openFaultCount).toBe(1);
    expect(getEngineSimUncertainty(vacRestart.maturity).maturityLabel).toBe('TESTED');

    // Re-flying vacuum restart without fixing still flags the active fault (without re-discovering)
    const unfixedRetry = evaluateBurnTelemetry(vacRestart.maturity, {
      burnDurationSec: 20,
      throttle: 0.95,
      environment: 'vacuum',
      isRestart: true,
      source: 'flight',
    });
    expect(unfixedRetry.newlyDiscovered).toEqual([]);
    expect(unfixedRetry.activeFaults.map((f) => f.id)).toEqual(['vacuum-valve-freeze']);

    // Step 5: Permanent root-cause fix (+2.5 kg Heated Propellant Valve Seals) resolves it forever
    maturity = applyRootCauseFix(unfixedRetry.maturity, 'vacuum-valve-freeze');
    expect(getEngineMaturityMetrics(maturity).addedDryMassKg).toBe(11.5);
    expect(getEngineSimUncertainty(maturity).openFaultCount).toBe(0);
    expect(getEngineSimUncertainty(maturity).maturityLabel).toBe('FLIGHT-PROVEN');

    const postFixRestart = evaluateBurnTelemetry(maturity, {
      burnDurationSec: 30,
      throttle: 1.0,
      environment: 'vacuum',
      isRestart: true,
      source: 'flight',
    });
    expect(postFixRestart.newlyDiscovered).toEqual([]);
    expect(postFixRestart.activeFaults).toEqual([]);
  });

  it('catches pogo-oscillation on high-thrust booster ascent and compressor-surge on supersonic jet flight', () => {
    // High-thrust liquid booster: static test stand does not excite flight pogo, flight ascent does
    let booster = createEngineMaturity(KEROLOX_BOOSTER);
    const standBurn = evaluateBurnTelemetry(booster, {
      burnDurationSec: 25,
      throttle: 0.95,
      environment: 'sea-level',
      source: 'test-stand',
    });
    expect(standBurn.newlyDiscovered.map((f) => f.id)).toEqual([
      'combustion-instability',
      'turbopump-cavitation',
    ]);
    booster = applyRootCauseFix(applyRootCauseFix(standBurn.maturity, 'combustion-instability'), 'turbopump-cavitation');

    // Low-g flight burn (peakGLoad: 0.5) must NOT trigger pogo-oscillation (B5)
    const lowGFlight = evaluateBurnTelemetry(booster, {
      burnDurationSec: 30,
      throttle: 0.95,
      environment: 'altitude',
      peakGLoad: 0.5,
      source: 'flight',
    });
    expect(lowGFlight.newlyDiscovered).toEqual([]);
    expect(lowGFlight.activeFaults).toEqual([]);

    const flightAscent = evaluateBurnTelemetry(lowGFlight.maturity, {
      burnDurationSec: 30,
      throttle: 0.95,
      environment: 'altitude',
      peakGLoad: 3.4,
      source: 'flight',
    });
    expect(flightAscent.newlyDiscovered.map((f) => f.id)).toEqual(['pogo-oscillation']);
    expect(flightAscent.newlyDiscovered[0]!.fixName).toBe('Helium Pogo Accumulator');

    booster = applyRootCauseFix(flightAscent.maturity, 'pogo-oscillation');
    expect(getEngineMaturityMetrics(booster).addedDryMassKg).toBe(15); // 4 + 5 + 6
    const cleanAscent = evaluateBurnTelemetry(booster, {
      burnDurationSec: 45,
      throttle: 1.0,
      environment: 'altitude',
      peakGLoad: 4.0,
      source: 'flight',
    });
    expect(cleanAscent.newlyDiscovered).toEqual([]);
    expect(cleanAscent.activeFaults).toEqual([]);

    // Supersonic jet: subsonic flight stays clean; Mach > 1.3 triggers compressor-surge
    let jet = createEngineMaturity(SUPERSONIC_AFTERBURNER);
    const subsonic = evaluateBurnTelemetry(jet, {
      burnDurationSec: 40,
      throttle: 0.95,
      environment: 'altitude',
      inletMach: 0.95,
      source: 'flight',
    });
    expect(subsonic.newlyDiscovered).toEqual([]);

    const supersonic = evaluateBurnTelemetry(subsonic.maturity, {
      burnDurationSec: 20,
      throttle: 1.2,
      environment: 'altitude',
      inletMach: 1.65,
      source: 'flight',
    });
    expect(supersonic.newlyDiscovered.map((f) => f.id)).toEqual(['compressor-surge']);
    expect(supersonic.newlyDiscovered[0]!.fixName).toBe('Variable Bleed Vanes');

    jet = applyRootCauseFix(supersonic.maturity, 'compressor-surge');
    expect(getEngineMaturityMetrics(jet).addedDryMassKg).toBe(8);
    const supersonicFixed = evaluateBurnTelemetry(jet, {
      burnDurationSec: 30,
      throttle: 1.3,
      environment: 'altitude',
      inletMach: 2.1,
      source: 'flight',
    });
    expect(supersonicFixed.newlyDiscovered).toEqual([]);
    expect(supersonicFixed.activeFaults).toEqual([]);
  });

  it('rejects invalid telemetry inputs and treats zero-throttle or zero-duration burns as no-ops', () => {
    const maturity = createEngineMaturity(KEROLOX_BOOSTER);

    const zeroDuration = evaluateBurnTelemetry(maturity, {
      burnDurationSec: 0,
      throttle: 1,
      environment: 'sea-level',
    });
    expect(zeroDuration.maturity).toBe(maturity);
    expect(zeroDuration.effectiveBurnSec).toBe(0);

    const zeroThrottle = evaluateBurnTelemetry(maturity, {
      burnDurationSec: 60,
      throttle: 0,
      environment: 'sea-level',
    });
    expect(zeroThrottle.maturity).toBe(maturity);
    expect(zeroThrottle.effectiveBurnSec).toBe(0);

    expect(() =>
      evaluateBurnTelemetry(maturity, { burnDurationSec: -5, throttle: 1, environment: 'sea-level' }),
    ).toThrow(RangeError);
    expect(() =>
      evaluateBurnTelemetry(maturity, { burnDurationSec: 10, throttle: -0.1, environment: 'sea-level' }),
    ).toThrow(RangeError);
    expect(() =>
      evaluateBurnTelemetry(maturity, { burnDurationSec: 10, throttle: 1, environment: 'altitude', inletMach: -1 }),
    ).toThrow(RangeError);
    expect(() =>
      evaluateBurnTelemetry(maturity, { burnDurationSec: 10, throttle: 1, environment: 'altitude', peakGLoad: NaN }),
    ).toThrow(RangeError);
  });
});
