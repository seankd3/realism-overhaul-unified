import { describe, expect, it } from 'vitest';
import type { RocketDesign } from '../../src/contracts/engine.ts';
import type { SimSnapshot } from '../../src/contracts/sim.ts';
import { DISCIPLINES, TECH_TREE } from '../../src/data/tech.ts';
import { FlightRecordTracker, KARMAN_LINE_M } from '../../src/experience/debrief.ts';
import {
  buildLabViewModel,
  LAB_RESEARCH_COST_FUNDS,
} from '../../src/facilities/lab/labModel.ts';
import {
  createInitialProgramState,
  investigateAnomaly,
  recordFlight,
  research,
  runStaticFire,
} from '../../src/program/index.ts';
import { GameSession } from '../../src/program/session.ts';
import { SimWorld } from '../../src/sim/index.ts';

const EARLY_ROCKET = {
  kind: 'rocket',
  cycle: 'pressure-fed',
  propellant: 'kerolox',
  chamberPressureBar: 20,
  throatDiameterM: 0.1,
  expansionRatio: 4,
  nozzleAlloy: 'stainless',
  cooling: 'film',
} as const satisfies RocketDesign;

const EARLY_JET = {
  kind: 'jet',
  cycle: 'turbojet',
  airFlowKgS: 60,
  pressureRatio: 8,
  turbineInletTempK: 1100,
} as const;

function makeSnapshot(base: SimSnapshot, overrides: Partial<SimSnapshot>): SimSnapshot {
  return { ...base, ...overrides };
}

describe('Engineering & Materials Lab view-model', () => {
  it('projects all 6 canonical disciplines, baseline capabilities, and concrete earn hints', () => {
    const state = createInitialProgramState('Test Agency');
    const vm = buildLabViewModel(state);

    expect(vm.agencyName).toBe('Test Agency');
    expect(vm.disciplines.map(d => d.id)).toEqual([
      'materials',
      'propulsion',
      'structures',
      'avionics',
      'aerothermodynamics',
      'spacecraft-systems',
    ]);
    expect(vm.disciplines.map(d => d.id)).toEqual([...DISCIPLINES]);

    for (const disc of vm.disciplines) {
      expect(disc.nodes).toHaveLength(TECH_TREE[disc.id].length);
      expect(disc.masteryPoints).toBe(0);
      expect(disc.unlockedCount).toBe(0);
      for (const [idx, node] of disc.nodes.entries()) {
        expect(node.status).toBe('locked');
        expect(node.tier).toBe(idx + 1);
        expect(node.prerequisites).toHaveLength(idx);
        expect(node.impactSummary.length).toBeGreaterThan(0);
        expect(node.earnHint.length).toBeGreaterThan(0);
      }
    }

    const mat0 = vm.disciplines.find(d => d.id === 'materials')!.nodes[0]!;
    expect(mat0.impactSummary.some(line => line.includes('-10% tank dry mass'))).toBe(true);
    expect(mat0.impactSummary.some(line => line.includes('+25 bar safe chamber pressure'))).toBe(true);
    expect(mat0.impactSummary.some(line => line.includes('+150 K turbine inlet limit'))).toBe(true);
    expect(mat0.earnHint).toContain('Test Stand');

    const prop0 = vm.disciplines.find(d => d.id === 'propulsion')!.nodes[0]!;
    expect(prop0.impactSummary.some(line => line.includes('Regen Cooling'))).toBe(true);
    expect(prop0.impactSummary.some(line => line.includes('Afterburner'))).toBe(true);

    expect(vm.capabilities.tankDryMassMultiplier).toBe(1);
    expect(vm.capabilities.tankDryMassReductionPct).toBe(0);
    expect(vm.capabilities.maxChamberPressureBar).toBe(35);
    expect(vm.capabilities.maxTurbineInletTempK).toBe(1150);
    expect(vm.capabilities.unlockedAlloys.map(a => a.id)).toContain('stainless');
    expect(vm.capabilities.unlockedCycles.map(c => c.id)).toEqual(['pressure-fed', 'solid', 'turbojet']);
  });

  it('accurately marks unlocked, available, and locked nodes and updates capabilities on research unlock', () => {
    const initial = createInitialProgramState();
    // 2s rocket fire (+1 mat, +2 prop) + 30s jet fire (+4 mat, +5 prop, +1 str) + Mach 1 (+2 mat, +2 prop, +3 aero, +2 avi, +1 str)
    // Materials field points = 1 + 1 + 3 + 2 = 7 -> Tier 1 (4) unlocked; Tier 2 (10, mach1) needs 3 credits, lab cap = floor(7/2) = 3 -> AVAILABLE!
    let state = runStaticFire(initial, EARLY_ROCKET, { durationSec: 2, startupRoll: 0.1, burnRoll: 0.1 }).state;
    state = runStaticFire(state, EARLY_JET, { durationSec: 30, startupRoll: 0.1, burnRoll: 0.1 }).state;
    state = recordFlight(state, {
      onGround: false,
      clampsAttached: false,
      mach: 1.4,
      dynamicPressurePa: 14_000,
      altitudeM: 11_000,
      maxAltitudeM: 11_000,
      verticalSpeedMS: 80,
      stagnationHeatFluxWM2: 1_200,
      phase: 'flight',
      perigeeAltM: -5_000_000,
    });

    const before = buildLabViewModel(state);
    const materials = before.disciplines.find(d => d.id === 'materials')!;
    expect(materials.masteryPoints).toBe(7);
    expect(materials.labCreditsAvailable).toBe(3);
    expect(materials.nodes[0]!.status).toBe('unlocked');
    expect(materials.nodes[1]!.status).toBe('available');
    expect(materials.nodes[1]!.masteryMissing).toBe(3);
    expect(materials.nodes[1]!.fundsCost).toBe(3 * LAB_RESEARCH_COST_FUNDS);
    expect(materials.nodes[1]!.flightMet).toBe(true);
    expect(materials.nodes[1]!.impactSummary.some(s => s.includes('Inconel-718'))).toBe(true);
    expect(materials.nodes[2]!.status).toBe('locked');
    expect(materials.nodes[2]!.prerequisites).toEqual([
      TECH_TREE.materials[0]!.name,
      TECH_TREE.materials[1]!.name,
    ]);

    expect(before.capabilities.maxChamberPressureBar).toBe(60);
    expect(before.capabilities.maxTurbineInletTempK).toBe(1300);
    expect(before.capabilities.unlockedCooling.map(c => c.id)).toContain('regenerative');
    expect(before.capabilities.unlockedAlloys.map(a => a.id)).not.toContain('nozzle-alloy');

    let unlockedState = state;
    for (let i = 0; i < 3; i++) unlockedState = research(unlockedState, 'materials');
    const after = buildLabViewModel(unlockedState);
    const materialsAfter = after.disciplines.find(d => d.id === 'materials')!;

    expect(materialsAfter.nodes[1]!.status).toBe('unlocked');
    expect(after.funds).toBe(state.funds - 3 * LAB_RESEARCH_COST_FUNDS);
    expect(after.capabilities.maxChamberPressureBar).toBe(105);
    expect(after.capabilities.maxTurbineInletTempK).toBe(1500);
    expect(after.capabilities.tankDryMassMultiplier).toBeLessThan(before.capabilities.tankDryMassMultiplier);
    expect(after.capabilities.unlockedAlloys.map(a => a.id)).toContain('nozzle-alloy');
  });

  it('surfaces pending hardware anomalies and clears them once investigated', () => {
    const initial = createInitialProgramState();
    const scrub = runStaticFire(initial, EARLY_ROCKET, { durationSec: 30, startupRoll: 0.999, burnRoll: 0.1 });
    const withAnomaly = buildLabViewModel(scrub.state);
    expect(withAnomaly.pendingAnomalies).toHaveLength(1);
    expect(withAnomaly.pendingAnomalies[0]!.id).toBe('ignition');

    const cleared = buildLabViewModel(investigateAnomaly(scrub.state, 'ignition'));
    expect(cleared.pendingAnomalies).toHaveLength(0);
    expect(cleared.disciplines.find(d => d.id === 'propulsion')!.masteryPoints).toBe(2);
  });

  it('surfaces real Test Stand failures from GameSession as Pending Anomaly Investigations until analyzed (B3)', () => {
    const session = new GameSession();
    session.recordTestStandRun('K-1 Overpress', EARLY_ROCKET, 12, 'failed', 'throat burn-through', 'burn-through');
    const vmBefore = buildLabViewModel(session.getProgramState());
    expect(vmBefore.pendingAnomalies.map(a => a.id)).toContain('burn-through');

    expect(session.investigatePendingAnomaly('burn-through')).toBe(true);
    const vmAfter = buildLabViewModel(session.getProgramState());
    expect(vmAfter.pendingAnomalies).toEqual([]);
    expect(vmAfter.disciplines.find(d => d.id === 'materials')!.masteryPoints).toBeGreaterThan(
      vmBefore.disciplines.find(d => d.id === 'materials')!.masteryPoints,
    );
  });
});

describe('FlightRecordTracker', () => {
  it('tracks peak altitude, Mach, Max-Q, peak G, duration, and milestones across live SimWorld ticks', () => {
    const sim = new SimWorld({ craftId: 'sounding-0', siteId: 'cape' });
    const tracker = new FlightRecordTracker();

    // Hold on pad clamped for 2 seconds — should not inflate flight duration.
    for (let i = 0; i < 20; i++) {
      sim.step(0.1);
      tracker.record(sim.getSnapshot());
    }
    expect(tracker.durationSec).toBe(0);

    sim.applyCommand({ throttle: 1, ignite: true, releaseClamps: true });
    for (let i = 0; i < 2600; i++) {
      sim.step(0.1);
      const snap = sim.getSnapshot();
      tracker.record(snap);
      if (snap.altitudeM >= KARMAN_LINE_M) break;
    }

    expect(tracker.peakAltitudeM).toBeGreaterThanOrEqual(KARMAN_LINE_M);
    expect(tracker.peakMach).toBeGreaterThanOrEqual(2);
    expect(tracker.peakDynamicPressurePa).toBeGreaterThan(5_000);
    expect(tracker.peakGLoad).toBeGreaterThan(1.5);
    expect(tracker.durationSec).toBeGreaterThan(30);
    expect(tracker.milestonesHit).toEqual(expect.arrayContaining(['Mach 1', 'Mach 2', 'Karman Line (100 km)']));
    expect(tracker.anomalyCause).toBeNull();

    const summary = tracker.toSummary({
      id: 'flight-test-1',
      craftName: 'Ares Sounding I',
      siteId: 'cape',
      masteryGained: { aerothermodynamics: 3, materials: 2 },
      prestigeGained: 15,
      fundsDelta: 120_000,
    });
    expect(summary.craftName).toBe('Ares Sounding I');
    expect(summary.peakAltitudeM).toBe(tracker.peakAltitudeM);
    expect(summary.peakMach).toBe(tracker.peakMach);
    expect(summary.masteryGained).toEqual({ aerothermodynamics: 3, materials: 2 });
    expect(summary.prestigeGained).toBe(15);
    expect(summary.fundsDelta).toBe(120_000);
  });

  it('tracks anomalies and resets cleanly between flights', () => {
    const base = new SimWorld({ craftId: 'xplane-0', siteId: 'desert' }).getSnapshot();
    const tracker = new FlightRecordTracker();

    tracker.record(makeSnapshot(base, {
      simTimeSec: 0, phase: 'runway', onGround: true, clampsAttached: false, altitudeM: 700, maxAltitudeM: 700,
    }));
    tracker.record(makeSnapshot(base, {
      simTimeSec: 18, phase: 'flight', onGround: false, clampsAttached: false,
      altitudeM: 16_500, maxAltitudeM: 16_500, mach: 2.15, dynamicPressurePa: 42_500, gLoad: 4.8, verticalSpeedMS: 45,
    }));
    tracker.record(makeSnapshot(base, {
      simTimeSec: 32, phase: 'flight', onGround: false, clampsAttached: false,
      altitudeM: 1_200, maxAltitudeM: 16_500, mach: 0.4, dynamicPressurePa: 6_000, gLoad: 1.2, verticalSpeedMS: -40,
    }));
    tracker.record(makeSnapshot(base, {
      simTimeSec: 34, phase: 'landed', onGround: true, clampsAttached: false,
      altitudeM: 700, maxAltitudeM: 16_500, mach: 0, dynamicPressurePa: 0, gLoad: 9.5, verticalSpeedMS: 0,
    }));

    expect(tracker.peakAltitudeM).toBe(16_500);
    expect(tracker.peakMach).toBeCloseTo(2.15);
    expect(tracker.peakDynamicPressurePa).toBe(42_500);
    expect(tracker.peakGLoad).toBe(9.5);
    expect(tracker.durationSec).toBe(34);
    expect(tracker.milestonesHit).toEqual(expect.arrayContaining(['Mach 1', 'Mach 2', 'Stratosphere (15 km)']));
    expect(tracker.anomalyCause).toContain('Hard surface impact');

    tracker.recordAnomaly('Turbine over-temperature shutdown');
    expect(tracker.anomalyCause).toBe('Turbine over-temperature shutdown');

    tracker.reset();
    expect(tracker.getRecord()).toEqual({
      peakAltitudeM: 0,
      peakMach: 0,
      peakDynamicPressurePa: 0,
      peakGLoad: 0,
      durationSec: 0,
      anomalyCause: null,
      milestonesHit: [],
      regimeSamples: [],
      regimeExposureSec: {},
      regimeSampleCount: 0,
      launched: false,
      outcome: 'recovered',
    });
  });
});
