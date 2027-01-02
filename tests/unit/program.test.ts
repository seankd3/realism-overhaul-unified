import { describe, expect, it } from 'vitest';
import type { IProgramState } from '../../src/contracts/program.ts';
import { EARTH_BODY, STANDARD_GRAVITY_MS2 as g0 } from '../../src/data/worlds.ts';
import {
  analyzeEngine, analyzeJet, analyzeRocket, BASE_CAPABILITIES, createInitialProgramState,
  DISCIPLINES, investigateAnomaly, masteryPoints, PROPELLANTS, recordDiscovery, recordFlight,
  recordStaticFire, research, resolveCapabilities, runStaticFire, scientificDiscovery,
  tankDryMassKg, TECH_TREE, type JetDesign, type RocketDesign,
} from '../../src/program/index.ts';
import { SimWorld } from '../../src/sim/index.ts';

const rocket = {
  kind: 'rocket', cycle: 'pressure-fed', propellant: 'kerolox', chamberPressureBar: 20,
  throatDiameterM: 0.1, expansionRatio: 4, nozzleAlloy: 'stainless', cooling: 'film',
} as const satisfies RocketDesign;
const jet = {
  kind: 'jet', cycle: 'turbojet', airFlowKgS: 60, pressureRatio: 8, turbineInletTempK: 1100,
} as const satisfies JetDesign;
const flight = {
  onGround: false, clampsAttached: false, mach: 1.5, dynamicPressurePa: 12_000,
  altitudeM: 12_000, maxAltitudeM: 12_000, verticalSpeedMS: 120, stagnationHeatFluxWM2: 1000,
  phase: 'flight', perigeeAltM: -5_000_000,
} as const;
const trial = { durationSec: 30, startupRoll: 0.2, burnRoll: 0.1 };
const initial = createInitialProgramState();
const caps = resolveCapabilities(initial);

describe('Two-axis progression', () => {
  it('preserves Slice 0 state, sites, initial levels and independent saves', () => {
    const agency: IProgramState = createInitialProgramState('Flight Lab');
    expect(agency.agencyName).toBe('Flight Lab');
    expect(agency.siteLayouts.map(site => site.siteId)).toEqual(['cape', 'desert']);
    expect(agency.funds).toBe(5_000_000);
    expect(Object.values(agency.masteryLevels).every(level => level === 1)).toBe(true);
    expect(agency.masteryLevels).not.toBe(initial.masteryLevels);
    expect(caps).toEqual(BASE_CAPABILITIES);
    expect(DISCIPLINES).toEqual(['materials', 'propulsion', 'structures', 'avionics',
      'aerothermodynamics', 'spacecraft-systems']);
    expect(Object.keys(agency.masteryLevels).sort()).toEqual([...DISCIPLINES].sort());
  });

  it('keeps prestige, future funding and regional knowledge separate from engineering', () => {
    let state = initial;
    for (const kind of ['atmosphere', 'radiation', 'mapping', 'sample-return'] as const) {
      state = recordDiscovery(state, 'moon', kind);
      expect(recordDiscovery(state, 'moon', kind)).toBe(state);
    }
    const moon = scientificDiscovery(state, 'moon');
    expect(moon.prestige).toBeGreaterThan(0);
    expect(moon.budgetMultiplier).toBeGreaterThan(1);
    expect(Object.values(moon.uncertainty).every(x => x < 1)).toBe(true);
    expect(scientificDiscovery(state, 'earth').uncertainty).toEqual({ atmosphere: 1, radiation: 1, surface: 1 });
    for (const discipline of DISCIPLINES) {
      expect(masteryPoints(state, discipline)).toBe(0);
      expect(research(state, discipline)).toBe(state);
    }
    expect(resolveCapabilities(state)).toEqual(caps);
  });

  it('caps repeat work by regime and lab work by usable field evidence', () => {
    const short = { ...trial, durationSec: 2 };
    const first = runStaticFire(initial, rocket, short);
    expect(first.masteryEarned).toEqual({ propulsion: 2, metallurgy: 1, production: 0 });
    let state = first.state;
    for (let i = 1; i <= 100; i++) {
      state = runStaticFire(state, { ...rocket, throatDiameterM: 0.1 + i / 1000 }, short).state;
      state = research(state, 'propulsion');
    }
    expect(masteryPoints(state, 'propulsion')).toBe(3);
    expect(state.funds).toBe(initial.funds - 50_000);
    expect(research(state, 'propulsion')).toBe(state);
    expect(resolveCapabilities(state)).toEqual(caps);
    const broke = { ...first.state, funds: 0 };
    expect(research(broke, 'propulsion')).toBe(broke);
    expect(masteryPoints(initial, 'propulsion')).toBe(0);
  });

  it('uses airborne SimWorld snapshots to earn Mach, altitude and control advances once', () => {
    const sim = new SimWorld({ craftId: 'sounding-0', siteId: 'cape' });
    expect(recordFlight(initial, sim.getSnapshot())).toBe(initial);
    sim.applyCommand({ throttle: 1, ignite: true, releaseClamps: true });
    let state = initial;
    for (let i = 0; i < 2600; i++) {
      sim.step(0.1);
      const snap = sim.getSnapshot();
      state = recordFlight(state, snap);
      if (snap.altitudeM >= 100_000) break;
    }
    expect(state.evidence).toEqual(expect.arrayContaining(['mach1', 'mach2', 'mach3', 'space']));
    expect(state.evidence).not.toContain('orbit');
    expect(recordFlight(state, flight)).toBe(state);
    expect(resolveCapabilities(state).flightComputerTier).toBe(3);
    expect(state.masteryLevels.aerothermodynamics).toBeGreaterThan(1);
  });

  it('discriminates orbital, atmospheric and descending hot regimes', () => {
    const coast = { ...flight, mach: 25, dynamicPressurePa: 0, altitudeM: 200_000, maxAltitudeM: 200_000 };
    const suborbital = recordFlight(initial, coast);
    expect(suborbital.evidence).toEqual(['stratosphere', 'space']);
    const orbital = recordFlight(suborbital, { ...coast, phase: 'orbit', perigeeAltM: 180_000 });
    expect(orbital.evidence).toContain('orbit');
    const hot = { ...coast, altitudeM: 60_000, stagnationHeatFluxWM2: 1e6 };
    expect(recordFlight(orbital, hot)).toBe(orbital);
    const reentry = recordFlight(orbital, { ...hot, verticalSpeedMS: -800 });
    expect(reentry.evidence).toContain('reentry');
    expect(reentry.evidence).not.toContain('mach6');
  });

  it('keeps advanced hardware flight-gated and makes all tiers reachable', () => {
    const endurance = { ...trial, durationSec: 120 };
    let state = runStaticFire(initial, rocket, endurance).state;
    state = runStaticFire(state, jet, endurance).state;
    expect(masteryPoints(state, 'propulsion')).toBeGreaterThan(10);
    expect(resolveCapabilities(state).cycles).not.toContain('turbofan');
    state = recordFlight(state, { ...flight, mach: 6 });
    state = recordFlight(state, { ...flight, phase: 'orbit', altitudeM: 250_000,
      maxAltitudeM: 250_000, perigeeAltM: 200_000, dynamicPressurePa: 0 });
    state = recordFlight(state, { ...flight, maxAltitudeM: 250_000, altitudeM: 60_000,
      verticalSpeedMS: -600, stagnationHeatFluxWM2: 2e6 });
    for (const discipline of DISCIPLINES) {
      expect(state.masteryLevels[discipline]).toBe(TECH_TREE[discipline].length + 1);
    }
    const mature = resolveCapabilities(state);
    expect(mature.cycles).toContain('full-flow');
    expect(mature.flightComputerTier).toBe(5);
    expect(mature.isruKgPerKWh).toBeGreaterThan(0);
    expect(mature.shieldHeatFluxWM2).toBeGreaterThan(caps.shieldHeatFluxWM2);
    expect(resolveCapabilities(JSON.parse(JSON.stringify(state)))).toEqual(mature);
  });

  it('a single metallurgy advance affects multiple tank materials, engines and turbines', () => {
    const state = runStaticFire(initial, rocket, trial).state;
    expect(state.masteryLevels.materials).toBe(2);
    expect(state.masteryLevels.structures).toBe(1);
    const improved = resolveCapabilities(state);
    for (const material of ['stainless', 'carbon', 'al-bare'] as const) {
      expect(tankDryMassKg(improved, material, 0.25)).toBeLessThan(tankDryMassKg(caps, material, 0.25));
    }
    for (const propellant of ['kerolox', 'alcohol-lox'] as const) {
      const design = { ...rocket, propellant };
      const before = analyzeRocket(design, caps);
      const after = analyzeRocket(design, improved);
      expect(after.pressureLimitBar).toBeGreaterThan(before.pressureLimitBar);
      expect(after.heatFluxLimitWM2).toBeGreaterThan(before.heatFluxLimitWM2);
    }
    expect(improved.maxTurbineInletTempK).toBeGreaterThan(caps.maxTurbineInletTempK);
    expect(improved.cooling).toContain('regenerative');
    expect(improved.cycles).toContain('afterburner');
  });
});

describe('Rocket thermodynamics', () => {
  it('balances choked mass flow, ambient pressure force, impulse and weight', () => {
    const p = analyzeRocket(rocket, caps);
    expect(p.flowSeparation).toBe(false);
    expect(p.massFlowKgS * p.cStarMS).toBeCloseTo(p.chamberPressurePa * p.throatAreaM2);
    expect(p.maxThrustVacN - p.maxThrustSLN).toBeCloseTo(EARTH_BODY.seaLevelPressurePa * p.exitAreaM2);
    expect(p.ispSLS * p.massFlowKgS * g0).toBeCloseTo(p.maxThrustSLN);
    expect(p.ispVacS * p.massFlowKgS * g0).toBeCloseTo(p.maxThrustVacN);
    expect(p.thrustWeightRatio * p.dryMassKg * g0).toBeCloseTo(p.maxThrustSLN);
    const large = analyzeRocket({ ...rocket, throatDiameterM: 0.2 }, caps);
    expect(large.maxThrustSLN).toBeCloseTo(4 * p.maxThrustSLN);
    expect(large.dryMassKg).toBeGreaterThan(p.dryMassKg);
  });

  it('trades vacuum impulse against separation and ground thrust', () => {
    const small = analyzeRocket(rocket, caps);
    const big = analyzeRocket({ ...rocket, expansionRatio: 100 }, caps);
    const hydrogen = analyzeRocket({ ...rocket, expansionRatio: 100, propellant: 'hydrolox' }, caps);
    expect(hydrogen.ispVacS).toBeGreaterThan(big.ispVacS);
    expect(hydrogen.ispVacS).toBeGreaterThan(400);
    expect(big.ispVacS).toBeGreaterThan(small.ispVacS);
    expect(big.flowSeparation).toBe(true);
    expect(big.maxThrustSLN).toBeLessThan(small.maxThrustSLN);
    expect(big.maxThrustSLN).toBeGreaterThan(0);
    expect(big.massFlowKgS).toBe(small.massFlowKgS);
    expect(PROPELLANTS.hydrolox.fuel.boiloffFractionPerDay).toBeGreaterThan(0);
  });

  it('exposes thermal overload before reaching a pressure limit and responds to alloy choice', () => {
    const mild = analyzeRocket(rocket, caps);
    const hot = { ...rocket, chamberPressureBar: 33 };
    const stressed = analyzeRocket(hot, caps);
    expect(stressed.pressureMargin).toBeGreaterThan(0);
    expect(stressed.throatHeatFluxWM2).toBeGreaterThan(stressed.heatFluxLimitWM2);
    expect(stressed.designMargin).toBeLessThan(mild.designMargin);
    expect(stressed.failureProbability120S).toBeGreaterThan(mild.failureProbability120S);
    expect(analyzeRocket({ ...hot, nozzleAlloy: 'nozzle-alloy' }, caps).thermalMargin)
      .toBeGreaterThan(stressed.thermalMargin);
    expect(analyzeRocket({ ...hot, mixtureRatio: 2 }, caps).combustionTempK)
      .toBeLessThan(stressed.combustionTempK);
  });

  it('prices actuators, deep throttle and restart equipment and disallows locked trials', () => {
    const complex = { ...rocket, gimbalDeg: 8, minThrottle: 0.25, restarts: 2 };
    const point = analyzeRocket(complex, caps);
    expect(point.dryMassKg).toBeGreaterThan(analyzeRocket(rocket, caps).dryMassKg);
    expect(point.unlocked).toBe(true);
    const locked = { ...rocket, cycle: 'gas-generator' as const };
    expect(analyzeRocket(locked, caps).unlocked).toBe(false);
    expect(() => runStaticFire(initial, locked, trial)).toThrow(/unlocked/);
    expect(() => analyzeRocket({ ...rocket, expansionRatio: 0.9 }, caps)).toThrow();
    expect(() => analyzeRocket({ ...rocket, chamberPressureBar: NaN }, caps)).toThrow();
    expect(() => analyzeRocket({ ...rocket, cycle: 'expander' }, caps)).toThrow(/regenerative/);
    const solid = analyzeRocket({ ...rocket, cycle: 'solid', propellant: 'composite-solid', cooling: 'ablative' }, caps);
    expect(solid.minThrottle).toBe(1);
    expect(solid.mixtureRatio).toBeNull();
    expect(solid.maxThrustSLN).toBeGreaterThan(0);
  });
});

describe('Test Stand', () => {
  it('matures a design through successful fires without duplicate mastery or transfer to revisions', () => {
    const first = runStaticFire(initial, rocket, trial);
    const second = runStaticFire(first.state, { ...rocket, minThrottle: 1, gimbalDeg: 0 }, trial);
    expect(first.success).toBe(true);
    expect(first.propellantUsedKg).toBeCloseTo(trial.durationSec * first.engine.massFlowKgS);
    expect(second.masteryEarned).toEqual({ propulsion: 0, metallurgy: 0, production: 0 });
    const fresh = analyzeRocket(rocket, resolveCapabilities(first.state));
    expect(second.engine.startupReliability).toBeGreaterThan(fresh.startupReliability);
    expect(second.engine.burnReliability120S).toBeGreaterThan(fresh.burnReliability120S);
    const changed = analyzeEngine(second.state, { ...rocket, gimbalDeg: 1 });
    expect(changed.startupReliability).toBe(fresh.startupReliability);
    expect(runStaticFire(initial, rocket, trial)).toEqual(first);
    expect(Object.keys(initial.qualifiedSeconds)).toHaveLength(0);
  });

  it('credits actual time and investigated failures only once, with no failed-run heritage', () => {
    expect(investigateAnomaly(initial, 'ignition')).toBe(initial);
    const scrub = runStaticFire(initial, rocket, { ...trial, startupRoll: 0.999 });
    expect(scrub.record.failure).toBe('ignition');
    expect(scrub.propellantUsedKg).toBe(0);
    expect(scrub.state.evidence).toEqual([]);
    const hot = { ...rocket, chamberPressureBar: 35 };
    const failure = runStaticFire(initial, hot, { ...trial, burnRoll: 0.98 });
    expect(failure.record.failure).toBe('burn-through');
    expect(failure.record.durationSec).toBeLessThan(30);
    expect(failure.state.qualifiedSeconds).toEqual({});
    expect(failure.state.evidence).toEqual(['rocket-light']);
    const investigated = investigateAnomaly(failure.state, 'burn-through');
    expect(masteryPoints(investigated, 'materials')).toBeGreaterThan(masteryPoints(failure.state, 'materials'));
    expect(recordStaticFire(investigated, failure.record)).toBe(investigated);
    expect(investigateAnomaly(investigated, 'burn-through')).toBe(investigated);
  });

  it('rejects impossible telemetry before it can earn hardware data', () => {
    const operatingPoint = { kind: 'rocket', chamberPressureBar: 20 } as const;
    expect(() => recordStaticFire(initial, { durationSec: 60, failure: 'ignition', operatingPoint })).toThrow();
    expect(() => recordStaticFire(initial, { durationSec: 60,
      operatingPoint: { ...operatingPoint, chamberPressureBar: Infinity } })).toThrow();
    expect(() => recordStaticFire(initial, { durationSec: 60,
      operatingPoint: { kind: 'jet', turbineInletTempK: -1 } })).toThrow();
    expect(recordFlight(initial, { ...flight, phase: 'runway' })).toBe(initial);
    expect(recordFlight(initial, { ...flight, dynamicPressurePa: Infinity })).toBe(initial);
  });

  it('trades jet thrust and fuel use against compression, reheat, bypass and metallurgy', () => {
    const dry = { ...jet, pressureRatio: 12, turbineInletTempK: 1500 };
    const core = analyzeJet(dry, caps);
    const reheat = analyzeJet({ ...dry, cycle: 'afterburner' }, caps);
    const fan = analyzeJet({ ...dry, cycle: 'turbofan', bypassRatio: 5 }, caps);
    expect(core.tsfcKgPerKNHour).toBeLessThan(analyzeJet({ ...dry, pressureRatio: 5 }, caps).tsfcKgPerKNHour!);
    expect(reheat.thrustN).toBeGreaterThan(core.thrustN);
    expect(reheat.tsfcKgPerKNHour).toBeGreaterThan(core.tsfcKgPerKNHour!);
    expect(fan.tsfcKgPerKNHour).toBeLessThan(core.tsfcKgPerKNHour!);
    expect(core.designMargin).toBeLessThan(0);
    const fired = runStaticFire(initial, jet, trial);
    expect(fired.success).toBe(true);
    expect(fired.masteryEarned.metallurgy).toBeGreaterThan(0);
    expect(analyzeEngine(fired.state, dry).designMargin).toBeGreaterThan(core.designMargin);
  });

  it('requires ram compression and rejects invalid operating conditions', () => {
    const ram = { kind: 'jet', cycle: 'ramjet', inletMach: 0, airFlowKgS: 50, combustorTempK: 2100 } as const;
    expect(analyzeJet(ram, caps).thrustN).toBe(0);
    expect(analyzeJet({ ...ram, inletMach: 2.5 }, caps).thrustN).toBeGreaterThan(0);
    expect(() => runStaticFire(initial, { ...jet, pressureRatio: 70, turbineInletTempK: 600 }, trial)).toThrow();
    expect(() => runStaticFire(initial, jet, { ...trial, burnRoll: 1 })).toThrow();
    expect(() => runStaticFire(initial, jet, { ...trial, durationSec: 0 })).toThrow();
  });
});
