import { describe, expect, it } from 'vitest';
import type { EngineDesign, JetDesign, RocketDesign } from '../../src/contracts/engine.ts';
import type { CustomCraftEntry } from '../../src/contracts/session.ts';
import type { FlightTelemetrySample } from '../../src/contracts/sim.ts';
import { SOUNDING_0, XPLANE_0 } from '../../src/data/craft.ts';
import { parseSceneRoute } from '../../src/contracts/scenes.ts';
import { resolveAppRoute, resolveFlightBlueprint, saveVabCraft } from '../../src/app/sessionHost.ts';
import { FlightRecordTracker } from '../../src/experience/debrief.ts';
import { VabEditor } from '../../src/facilities/vab/vabEditor.ts';
import { ProceduralEngineMesh } from '../../src/hardware/engineMesh.ts';
import { buildVesselMesh } from '../../src/hardware/vesselBuilder.ts';
import { analyzeEngine, analyzeJet, analyzeRocket } from '../../src/program/engineArchitect.ts';
import { tankDryMassKg } from '../../src/program/progression.ts';
import { getRegimeMetrics } from '../../src/program/simFidelity.ts';
import { createWorkbenchDesign } from '../../src/facilities/workbench/workbenchModel.ts';
import {
  engineDesignToSpec,
  GameSession,
  STARTER_ENGINES,
} from '../../src/program/session.ts';
import { evaluateEngine } from '../../src/sim/propulsion.ts';
import { SimWorld } from '../../src/sim/simWorld.ts';

const CUSTOM_KEROLOX: RocketDesign = {
  kind: 'rocket',
  propellant: 'kerolox',
  cycle: 'pressure-fed',
  cooling: 'film',
  nozzleAlloy: 'stainless',
  chamberPressureBar: 25,
  throatDiameterM: 0.16,
  expansionRatio: 5.5,
  gimbalDeg: 6,
  minThrottle: 0.6,
};

function makeAirborneSample(overrides: Partial<FlightTelemetrySample> = {}): FlightTelemetrySample {
  return {
    onGround: false,
    clampsAttached: false,
    mach: 0.8,
    dynamicPressurePa: 12_000,
    altitudeM: 5_000,
    maxAltitudeM: 5_000,
    verticalSpeedMS: 40,
    stagnationHeatFluxWM2: 500,
    phase: 'flight',
    perigeeAltM: -5_000_000,
    ...overrides,
  };
}

const LOCKED_STAGED_ROCKET: RocketDesign = {
  kind: 'rocket',
  propellant: 'methalox',
  cycle: 'staged-combustion',
  cooling: 'regenerative',
  nozzleAlloy: 'nozzle-alloy',
  chamberPressureBar: 180,
  throatDiameterM: 0.2,
  expansionRatio: 18,
  minThrottle: 0.25,
  restarts: 3,
};

describe('GameSession headless Slice 1 store', () => {
  it('initializes a fresh 1951-01-01 session with Day-1 starter engines and editable reference craft', () => {
    const session = new GameSession();
    const snap = session.getSnapshot();

    expect(snap.agencyName).toBe('Karman Aerospace');
    expect(snap.calendarDate).toBe('1951-01-01');
    expect(snap.funds).toBe(5_000_000);
    expect(snap.prestige).toBe(0);
    expect(snap.unlockedTechIds).toEqual([]);
    expect(snap.lastDebrief).toBeNull();
    expect(snap.activeCraftId).toBe('xplane-0');

    expect(STARTER_ENGINES).toHaveLength(3);
    expect(snap.certifiedEngines).toHaveLength(3);
    const kinds = snap.certifiedEngines.map((e) =>
      e.design.kind === 'rocket' ? e.design.propellant : e.design.cycle,
    );
    expect(kinds).toEqual(['alcohol-lox', 'kerolox', 'turbojet']);
    for (const entry of snap.certifiedEngines) {
      expect(entry.analysis.unlocked).toBe(true);
      expect(entry.analysis.designMargin).toBeGreaterThan(0);
      expect(entry.spec.maxThrustSLN).toBeGreaterThan(0);
      expect(entry.spec.ispSLS).toBeGreaterThan(0);
    }

    expect(snap.savedCraft.map((c) => c.id)).toEqual(['xplane-0', 'sounding-0']);
    const active = session.getActiveCraft();
    expect(active.id).toBe('xplane-0');
    expect(active.blueprint).not.toBe(XPLANE_0);
    expect(active.blueprint.parts).toEqual(XPLANE_0.parts);
  });

  it('converts rocket and jet engine designs to physically matching EngineSpecs', () => {
    const session = new GameSession();
    const caps = session.getCapabilities();

    const rocketAnalysis = analyzeRocket(CUSTOM_KEROLOX, caps);
    const rocketSpec = engineDesignToSpec('r-test', 'Test Rocket', CUSTOM_KEROLOX, rocketAnalysis);
    const vacEval = evaluateEngine(rocketSpec, {
      throttle: 1, ambientPressurePa: 0, airDensityKgM3: 0, mach: 0, altitudeM: 200_000, propellantAvailableKg: 5000,
    });
    expect(vacEval.thrustN).toBeCloseTo(rocketAnalysis.maxThrustVacN, 2);
    expect(vacEval.massFlowKgS).toBeCloseTo(rocketAnalysis.massFlowKgS, 4);

    const jetDesign: JetDesign = {
      kind: 'jet', cycle: 'afterburner', airFlowKgS: 80, pressureRatio: 9, turbineInletTempK: 1120,
    };
    const jetAnalysis = analyzeJet(jetDesign, { ...caps, cycles: [...caps.cycles, 'afterburner'] });
    const jetSpec = engineDesignToSpec('j-test', 'Test Afterburner', jetDesign, jetAnalysis);
    const fullAb = evaluateEngine(jetSpec, {
      throttle: 1, ambientPressurePa: 101_325, airDensityKgM3: 1.225, mach: 0, altitudeM: 0, propellantAvailableKg: 2000,
    });
    expect(fullAb.afterburnerActive).toBe(true);
    expect(fullAb.thrustN).toBeCloseTo(jetAnalysis.thrustN, 1);
    expect(fullAb.massFlowKgS).toBeCloseTo(jetAnalysis.massFlowKgS, 4);

    expect(() =>
      engineDesignToSpec('bad', 'Bad', CUSTOM_KEROLOX as EngineDesign, jetAnalysis),
    ).toThrow(TypeError);
  });

  it('completes the full Slice 1 player loop from Test Stand to VAB, flight debrief, Metallurgy unlock, and JSON persistence', () => {
    const session = new GameSession('Vanguard Flight Lab');
    const baseCaps = session.getCapabilities();
    const baseTankMass = tankDryMassKg(baseCaps, 'stainless', 0.3);
    const beforeAnalysis = analyzeEngine(session.getProgramState(), CUSTOM_KEROLOX);

    // 1. Static-fire custom engine on Test Stand (short burn + completed endurance burn)
    const run1 = session.recordTestStandRun('K-2 Atlas Proto', CUSTOM_KEROLOX, 25, 'completed');
    expect(run1.outcome).toBe('completed');
    expect(run1.anomaly).toBeNull();
    expect(run1.masteryEarned.propulsion).toBeGreaterThan(0);
    expect(run1.masteryEarned.materials).toBeGreaterThan(0);
    expect(run1.startupReliability).toBeGreaterThan(beforeAnalysis.startupReliability);
    expect(run1.burnReliability120S).toBeGreaterThan(beforeAnalysis.burnReliability120S);
    expect(run1.failureProbability120S).toBeLessThan(beforeAnalysis.failureProbability120S);

    const run2 = session.recordTestStandRun('K-2 Atlas Proto', CUSTOM_KEROLOX, 35, 'completed');
    expect(run2.burnReliability120S).toBeGreaterThan(run1.burnReliability120S);
    expect(session.getQualifiedSeconds(CUSTOM_KEROLOX)).toBe(60);

    // 2. Certify custom engine and verify revisioning + locked engine guard
    const certified = session.certifyEngine('K-2 Atlas', CUSTOM_KEROLOX, 60, 2);
    expect(certified.revision).toBe(1);
    expect(certified.qualification).toBe('flight-certified');
    expect(certified.analysis.kind).toBe('rocket');
    if (certified.analysis.kind === 'rocket') {
      expect(certified.spec.maxThrustVacN).toBeCloseTo(certified.analysis.maxThrustVacN, 2);
    }
    expect(session.getSnapshot().calendarDate).not.toBe('1951-01-01');

    const revised = session.certifyEngine('K-2 Atlas', CUSTOM_KEROLOX, 95, 3);
    expect(revised.id).toBe(certified.id);
    expect(revised.revision).toBe(2);

    expect(() => session.certifyEngine('Locked', LOCKED_STAGED_ROCKET, 30, 1)).toThrow(/not unlocked/);
    expect(() => session.recordTestStandRun('Locked', LOCKED_STAGED_ROCKET, 30, 'completed')).toThrow(/not unlocked/);

    // 3. Save custom craft using our newly certified engine and set it active
    const customCraft: CustomCraftEntry = {
      id: 'karman-1-custom',
      name: 'Karman-1 Atlas Sounder',
      mode: 'vab',
      blueprint: {
        ...structuredClone(SOUNDING_0),
        customId: 'karman-1-custom',
        name: 'Karman-1 Atlas Sounder',
        parts: SOUNDING_0.parts.map((part) =>
          part.kind === 'engine'
            ? { ...part, name: revised.name, dryMassKg: revised.spec.dryMassKg, engine: revised.spec, engineDesign: revised.design }
            : structuredClone(part),
        ),
      },
    };
    session.saveCraft(customCraft);
    session.setActiveCraft('karman-1-custom');
    expect(session.getActiveCraft().id).toBe('karman-1-custom');
    expect(session.getActiveCraft().blueprint.parts.find((p) => p.kind === 'engine')?.engine?.id).toBe(revised.id);

    // 4. Record Mach 1.5 and 100 km flight debriefs with real airborne telemetry snapshots
    const machFlight = session.recordFlightDebrief({
      craftName: 'X-0 Dart Supersonic Demonstrator',
      siteId: 'desert',
      durationSec: 420,
      peakAltitudeM: 14_500,
      peakMach: 1.5,
      peakDynamicPressurePa: 22_000,
      peakGLoad: 4.1,
      telemetrySamples: [makeAirborneSample({ altitudeM: 14_500, maxAltitudeM: 14_500, mach: 1.5, dynamicPressurePa: 22_000 })],
    });
    expect(machFlight.milestonesHit).toEqual(['Sound Barrier Mach 1']);
    expect(machFlight.prestigeGained).toBeGreaterThan(0);
    expect(machFlight.fundsDelta).toBeGreaterThan(0);
    expect(machFlight.masteryGained.aerothermodynamics).toBeGreaterThan(0);
    expect(session.getSnapshot().lastDebrief?.id).toBe(machFlight.id);

    const spaceFlight = session.recordFlightDebrief({
      craftName: 'Karman-1 Atlas Sounder',
      siteId: 'cape',
      durationSec: 340,
      peakAltitudeM: 112_000,
      peakMach: 2.8,
      peakDynamicPressurePa: 31_000,
      peakGLoad: 6.4,
      telemetrySamples: [
        makeAirborneSample({ altitudeM: 22_000, maxAltitudeM: 22_000, mach: 2.4, dynamicPressurePa: 31_000 }),
        makeAirborneSample({ altitudeM: 112_000, maxAltitudeM: 112_000, mach: 2.8, dynamicPressurePa: 0, phase: 'suborbital' }),
      ],
    });
    expect(spaceFlight.milestonesHit).toEqual(['Mach 2', 'Karman Line 100 km']);
    expect(spaceFlight.prestigeGained).toBeGreaterThan(0);
    expect(spaceFlight.fundsDelta).toBeGreaterThan(0);
    expect(session.getSnapshot().lastDebrief?.id).toBe(spaceFlight.id);

    // 5. Unlock Metallurgy tier 2 (materials:1 — Copper liners and Inconel, requires 10 mastery + mach1)
    const preUnlockCaps = session.getCapabilities();
    const preUnlockTankMass = tankDryMassKg(preUnlockCaps, 'stainless', 0.3);
    expect(preUnlockTankMass).toBeLessThan(baseTankMass);
    expect(preUnlockCaps.maxChamberPressureBar).toBeGreaterThan(baseCaps.maxChamberPressureBar);

    const labSession = new GameSession();
    labSession.recordTestStandRun('Short Burn', CUSTOM_KEROLOX, 10, 'completed'); // materials: 1
    labSession.recordFlightDebrief({
      craftName: 'X-0 Dart', siteId: 'desert', durationSec: 300,
      peakAltitudeM: 12_000, peakMach: 1.5, peakDynamicPressurePa: 18_000, peakGLoad: 3.5,
      telemetrySamples: [makeAirborneSample({ altitudeM: 12_000, maxAltitudeM: 12_000, mach: 1.5, dynamicPressurePa: 18_000 })],
    }); // materials: +2 => 3 field points (1 lab credit unlocks materials:0 at 4 mastery!)
    const beforeLabCaps = labSession.getCapabilities();
    expect(labSession.getSnapshot().unlockedTechIds).not.toContain('materials:0');
    const unlockRes = labSession.unlockTech('materials:0');
    expect(unlockRes).toEqual({ ok: true });
    const afterLabCaps = labSession.getCapabilities();
    expect(labSession.getSnapshot().unlockedTechIds).toContain('materials:0');
    expect(tankDryMassKg(afterLabCaps, 'stainless', 0.3)).toBeLessThan(tankDryMassKg(beforeLabCaps, 'stainless', 0.3));
    expect(afterLabCaps.maxChamberPressureBar).toBeGreaterThan(beforeLabCaps.maxChamberPressureBar);

    // 6. Verify JSON round-trip persistence & safe fallback on corrupted JSON
    const serialized = session.toJSON();
    const restored = GameSession.fromJSON(serialized);
    expect(restored.getSnapshot()).toEqual(session.getSnapshot());
    expect(restored.getCapabilities()).toEqual(session.getCapabilities());
    expect(restored.getActiveCraft()).toEqual(session.getActiveCraft());

    // Milestones stay claimed across reload
    const repeatFlight = restored.recordFlightDebrief({
      craftName: 'Karman-1 Atlas Sounder', siteId: 'cape', durationSec: 300,
      peakAltitudeM: 105_000, peakMach: 2.2, peakDynamicPressurePa: 20_000, peakGLoad: 5.0,
      telemetrySamples: [
        makeAirborneSample({ altitudeM: 18_000, maxAltitudeM: 18_000, mach: 2.2, dynamicPressurePa: 20_000 }),
        makeAirborneSample({ altitudeM: 105_000, maxAltitudeM: 105_000, mach: 2.2, dynamicPressurePa: 0, phase: 'suborbital' }),
      ],
    });
    expect(repeatFlight.milestonesHit).toEqual([]);
    expect(repeatFlight.fundsDelta).toBe(0);

    for (const bad of ['', '{broken json', 'null', '{}', '{"version":99}', '{"version":1,"programState":null}']) {
      const fallback = GameSession.fromJSON(bad);
      const snap = fallback.getSnapshot();
      expect(snap.calendarDate).toBe('1951-01-01');
      expect(snap.certifiedEngines).toHaveLength(3);
      expect(snap.savedCraft).toHaveLength(2);
    }
  });

  it('queues real anomalies in pendingAnomalies for Engineering Lab investigation and ignores ignition-ramp aborts (B3)', () => {
    const session = new GameSession();

    // Aborting during ignition ramp (burnSec <= 0) must NOT record a fake ignition failure or award free mastery.
    const rampAbort = session.recordTestStandRun('K-2 Proto', CUSTOM_KEROLOX, 0, 'aborted', 'Manual test cutoff at T+0.0 s');
    expect(rampAbort.outcome).toBe('aborted');
    expect(rampAbort.anomaly).toBeNull();
    expect(rampAbort.burnSec).toBe(0);
    expect(rampAbort.masteryEarned).toEqual({});
    expect(session.getProgramState().pendingAnomalies).toEqual([]);
    expect(session.getQualifiedSeconds(CUSTOM_KEROLOX)).toBe(0);

    // Aborting after positive mainstage burn banks qualification seconds cleanly with no fake anomaly.
    const midAbort = session.recordTestStandRun('K-2 Proto', CUSTOM_KEROLOX, 12, 'aborted', 'Manual emergency cutoff saved test article');
    expect(midAbort.anomaly).toBeNull();
    expect(midAbort.burnSec).toBe(12);
    expect(session.getQualifiedSeconds(CUSTOM_KEROLOX)).toBe(12);
    expect(session.getProgramState().pendingAnomalies).toEqual([]);

    // Real hardware failures stay pending until explicitly investigated in the Engineering Lab.
    const ignitionFail = session.recordTestStandRun('K-2 Proto', CUSTOM_KEROLOX, 0, 'failed', 'ignition hard-start', 'ignition');
    expect(ignitionFail.anomaly).toBe('ignition');
    expect(ignitionFail.burnSec).toBe(0);
    expect(ignitionFail.masteryEarned.propulsion).toBeUndefined();
    expect(session.getProgramState().pendingAnomalies).toContain('ignition');

    const beforeInvestigateProp = session.getSnapshot().masteryPoints.propulsion;
    expect(session.investigatePendingAnomaly('ignition')).toBe(true);
    expect(session.getProgramState().pendingAnomalies).not.toContain('ignition');
    expect(session.getSnapshot().masteryPoints.propulsion).toBe(beforeInvestigateProp + 2);

    const burnThrough = session.recordTestStandRun('K-2 Proto', CUSTOM_KEROLOX, 14, 'failed', 'throat burn-through', 'burn-through');
    expect(burnThrough.anomaly).toBe('burn-through');
    expect(session.getProgramState().pendingAnomalies).toContain('burn-through');
    expect(session.investigatePendingAnomaly('burn-through')).toBe(true);

    // Flight anomaly stays queued in pendingAnomalies until investigated in Lab.
    const flightFail = session.recordFlightDebrief({
      craftName: 'X-0 Dart', siteId: 'desert', durationSec: 95,
      peakAltitudeM: 4_000, peakMach: 0.75, peakDynamicPressurePa: 9_000, peakGLoad: 6.2,
      telemetrySamples: [makeAirborneSample({ altitudeM: 4_000, maxAltitudeM: 4_000, mach: 0.75, dynamicPressurePa: 9_000 })],
      anomalyCause: 'pitch guidance oscillation',
    });
    expect(flightFail.anomalyCause).toBe('pitch guidance oscillation');
    expect(flightFail.masteryGained.avionics).toBeUndefined();
    expect(session.getProgramState().pendingAnomalies).toContain('guidance');
    expect(session.investigatePendingAnomaly('guidance')).toBe(true);
    expect(session.getSnapshot().masteryPoints.avionics).toBe(2);

    expect(session.unlockTech('nonexistent:0').ok).toBe(false);
    expect(session.unlockTech('materials:3').ok).toBe(false);
    expect(session.unlockTech('aerothermodynamics').ok).toBe(false);
  });

  it('prevents synthetic pairing of vacuum Mach with subsonic sea-level Max-Q in recordFlightDebrief (B3)', () => {
    const session = new GameSession();
    const base = new SimWorld({ craftId: 'sounding-0', siteId: 'cape' }).getSnapshot();
    const tracker = new FlightRecordTracker();

    // Subsonic peak dynamic pressure in dense air (Mach 0.75 at 18 kPa, 6 km)
    tracker.record({
      ...base, simTimeSec: 12, phase: 'flight', onGround: false, clampsAttached: false,
      altitudeM: 6_000, maxAltitudeM: 6_000, mach: 0.75, dynamicPressurePa: 18_000, gLoad: 2.5,
    });
    // Later hits Mach 3.2 in near-vacuum above the atmosphere (0 Pa at 95 km)
    tracker.record({
      ...base, simTimeSec: 68, phase: 'suborbital', onGround: false, clampsAttached: false,
      altitudeM: 95_000, maxAltitudeM: 95_000, mach: 3.2, dynamicPressurePa: 0, gLoad: 0.1,
    });

    const rec = tracker.getRecord();
    const debrief = session.recordFlightDebrief({
      craftName: 'High-Altitude Probe',
      siteId: 'cape',
      durationSec: rec.durationSec,
      peakAltitudeM: rec.peakAltitudeM,
      peakMach: rec.peakMach,
      peakDynamicPressurePa: rec.peakDynamicPressurePa,
      peakGLoad: rec.peakGLoad,
      telemetrySamples: rec.regimeSamples,
    });

    expect(debrief.peakMach).toBeCloseTo(3.2, 2);
    expect(debrief.peakDynamicPressurePa).toBe(18_000);
    expect(debrief.milestonesHit).toEqual([]);
    expect(session.getProgramState().evidence).toContain('stratosphere');
    expect(session.getProgramState().evidence).not.toContain('mach1');
    expect(session.getProgramState().evidence).not.toContain('mach2');
    expect(session.getProgramState().evidence).not.toContain('mach3');
  });

  it('falls back safely to starter blueprint when custom craft is missing an engine (B1)', () => {
    const session = new GameSession();
    const engineLess = {
      ...structuredClone(SOUNDING_0),
      customId: 'custom-broken-glider',
      name: 'Broken No-Engine Hull',
      parts: SOUNDING_0.parts.filter(p => p.kind !== 'engine'),
    };
    session.saveCraft({ id: 'custom-broken-glider', name: engineLess.name, mode: 'vab', blueprint: engineLess });
    session.setActiveCraft('custom-broken-glider');

    const routeById = resolveAppRoute('?scene=flight&site=cape&craft=sounding-0&custom=custom-broken-glider');
    const resolvedById = resolveFlightBlueprint(routeById, session);
    expect(resolvedById.id).toBe('sounding-0');
    expect(resolvedById.parts.some(p => p.kind === 'engine' && Boolean(p.engine))).toBe(true);

    const routeActive = resolveAppRoute('?scene=flight&site=cape&craft=sounding-0&custom=active');
    const resolvedActive = resolveFlightBlueprint(routeActive, session);
    expect(resolvedActive.parts.some(p => p.kind === 'engine' && Boolean(p.engine))).toBe(true);
  });

  it('compiles a custom VAB blueprint with a Test-Stand-certified engineDesign in SimWorld and buildVesselMesh', () => {
    const session = new GameSession();
    const boosterDesign: RocketDesign = {
      kind: 'rocket',
      propellant: 'alcohol-lox',
      cycle: 'pressure-fed',
      cooling: 'film',
      nozzleAlloy: 'stainless',
      chamberPressureBar: 24,
      throatDiameterM: 0.28,
      expansionRatio: 8,
      gimbalDeg: 4,
      minThrottle: 0.6,
    };
    session.recordTestStandRun('K-2A Vanguard', boosterDesign, 30, 'completed');
    const certified = session.certifyEngine('K-2A Vanguard', boosterDesign, 30, 1);

    const editor = new VabEditor({
      initialCraft: SOUNDING_0,
      mode: 'vab',
      capabilities: session.getCapabilities(),
    });
    editor.setCraftName('Vanguard-1 Sounder');
    expect(editor.swapEngine(certified)).toBe(true);

    const saved = saveVabCraft(session, editor.getBlueprint(), editor.getMode());
    expect(saved.site).toBe('cape');
    expect(saved.craft).toBe('sounding-0');

    // Empty search defaults to Space Center; custom route resolves our saved blueprint.
    expect(resolveAppRoute('').scene).toBe('spacecenter');
    const customRoute = resolveAppRoute(`?scene=flight&site=${saved.site}&craft=${saved.craft}&custom=${saved.id}`);
    const resolved = resolveFlightBlueprint(customRoute, session);
    expect(resolved.name).toBe('Vanguard-1 Sounder');
    const enginePart = resolved.parts.find(p => p.kind === 'engine')!;
    expect(enginePart.engineDesign).toEqual(boosterDesign);

    // Build 3D hardware mesh using ProceduralEngineMesh and verify plume anchor alignment.
    const vessel = buildVesselMesh(resolved);
    expect(vessel.proceduralEngines).toHaveLength(1);
    const proc = vessel.proceduralEngines[0]!;
    expect(proc).toBeInstanceOf(ProceduralEngineMesh);
    const expectedPlumeZ = enginePart.offsetBodyM[2] + (enginePart.lengthM - proc.boundingLengthM) / 2 - proc.boundingLengthM / 2;
    expect(vessel.plumeAnchor.position.z).toBeCloseTo(expectedPlumeZ, 5);
    vessel.setEngineVisual(1, 0.8);

    // Compile and fly custom blueprint in SimWorld!
    const sim = new SimWorld({ craftId: saved.craft, blueprint: resolved, siteId: saved.site });
    const startSnap = sim.getSnapshot();
    expect(startSnap.clampsAttached).toBe(true);
    sim.applyCommand({ stage: true, throttle: 1, ignite: true, releaseClamps: true });
    for (let i = 0; i < 60; i++) sim.step(0.05);
    const flightSnap = sim.getSnapshot();
    expect(flightSnap.clampsAttached).toBe(false);
    expect(flightSnap.thrustN).toBeGreaterThan(150_000);
    expect(flightSnap.propellantKg).toBeLessThan(startSnap.propellantKg);
    expect(flightSnap.altitudeM).toBeGreaterThan(startSnap.altitudeM + 20);
  });
});

describe('GameSession Slice 2 persistence and live systems', () => {
  it('parses Slice 2 scene routes while leaving the empty Slice 0 route unchanged', () => {
    expect(parseSceneRoute('')).toEqual({
      scene: 'flight', site: 'desert', craft: 'xplane-0', time: 'day', autostart: false,
    });
    expect(parseSceneRoute('?scene=spaceport').scene).toBe('spaceport');
    expect(parseSceneRoute('?scene=workbench').scene).toBe('workbench');
    expect(parseSceneRoute('?scene=heritage').scene).toBe('heritage');
    expect(resolveAppRoute('?scene=spaceport&fresh=1')).toMatchObject({ scene: 'spaceport', fresh: true });
  });

  it('boots starter Cape spaceport, knowledge, heritage, and saved-component stores', () => {
    const session = new GameSession();
    const spaceport = session.getSpaceport();
    expect(spaceport.siteId).toBe('cape');
    expect(spaceport.facilities.some((f) => f.id === 'pad-1')).toBe(true);
    expect(spaceport.facilities.some((f) => f.id === 'farm-1')).toBe(true);
    expect(session.getKnowledge().totalSamplesRecorded).toBe(0);
    expect(getRegimeMetrics(session.getKnowledge(), 'earth-upper-atmo').uncertaintyPct).toBeGreaterThan(30);
    expect(session.getHeritage().assignedCrewIds).toEqual(['vance']);
    expect(session.getHeritage().roster).toHaveLength(4);
    expect(session.getSavedComponents()).toEqual([]);
  });

  it('records flight knowledge and assigned-crew heritage from captured telemetry, then round-trips JSON', () => {
    const session = new GameSession('Slice 2 Flight Lab');
    session.assignCrew(['cole', 'zhou']);
    expect(session.getHeritage().assignedCrewIds).toEqual(['cole', 'zhou']);

    const beforeUpper = getRegimeMetrics(session.getKnowledge(), 'transonic-aero').uncertaintyPct;
    const debrief = session.recordFlightDebrief({
      craftName: 'X-0 Dart',
      siteId: 'desert',
      durationSec: 420,
      peakAltitudeM: 14_500,
      peakMach: 1.5,
      peakDynamicPressurePa: 22_000,
      peakGLoad: 4.1,
      telemetrySamples: [makeAirborneSample({
        altitudeM: 14_500, maxAltitudeM: 14_500, mach: 1.5, dynamicPressurePa: 22_000,
      })],
      crewed: true,
      outcome: 'recovered',
    });
    expect(debrief.milestonesHit).toEqual(['Sound Barrier Mach 1']);
    expect(session.getKnowledge().totalSamplesRecorded).toBeGreaterThan(0);
    expect(getRegimeMetrics(session.getKnowledge(), 'transonic-aero').uncertaintyPct).toBeLessThan(beforeUpper);
    expect(session.getHeritage().roster.find((a) => a.id === 'cole')?.flights).toBe(1);
    expect(session.getHeritage().roster.find((a) => a.id === 'zhou')?.flights).toBe(1);
    expect(session.getHeritage().roster.find((a) => a.id === 'vance')?.flights).toBe(0);
    expect(session.getHeritage().patches.length).toBeGreaterThan(0);

    const moved = {
      ...session.getSpaceport(),
      cargoKg: 12,
    };
    session.updateSpaceport(moved);
    const mercury = createWorkbenchDesign('mercury-capsule');
    session.saveComponent({
      id: 'capsule-mk1',
      name: 'Mercury Pack',
      design: { ...mercury, id: 'capsule-mk1', name: 'Mercury Pack' },
    });
    session.retireActiveCraft({ plaqueNote: 'Lakebed demonstrator, preserved.' });
    expect(session.getHeritage().retiredCraft).toHaveLength(1);

    const restored = GameSession.fromJSON(session.toJSON());
    expect(restored.getSpaceport().cargoKg).toBe(12);
    expect(restored.getSnapshot().funds).toBe(session.getSnapshot().funds);
    expect(restored.getKnowledge()).toEqual(session.getKnowledge());
    expect(restored.getHeritage()).toEqual(session.getHeritage());
    expect(restored.getSavedComponents()).toEqual(session.getSavedComponents());
    expect(restored.getHeritage().assignedCrewIds).toEqual(['cole', 'zhou']);
  });

  it('migrates older v1 snapshots that lack Slice 2 fields onto starter Slice 2 state', () => {
    const session = new GameSession();
    const parsed = JSON.parse(session.toJSON()) as Record<string, unknown>;
    delete parsed.spaceport;
    delete parsed.knowledge;
    delete parsed.heritage;
    delete parsed.savedComponents;
    const migrated = GameSession.fromJSON(JSON.stringify(parsed));
    expect(migrated.getSnapshot().calendarDate).toBe(session.getSnapshot().calendarDate);
    expect(migrated.getSpaceport().siteId).toBe('cape');
    expect(migrated.getSpaceport().facilities.length).toBeGreaterThan(0);
    expect(migrated.getKnowledge().totalSamplesRecorded).toBe(0);
    expect(migrated.getHeritage().assignedCrewIds).toEqual(['vance']);
    expect(migrated.getSavedComponents()).toEqual([]);
  });

  it('advances one living calendar for builder waits, static fires, and flights', () => {
    const session = new GameSession();
    const startDate = session.getSnapshot().calendarDate;
    const startDay = session.getSpaceport().day;
    const startFunds = session.getSnapshot().funds;

    session.buildSpaceportFacility({
      id: 'pad-2', type: 'launch-pad', class: 'light', xM: 760, zM: 240, farmId: 'farm-1',
    });
    expect(session.getSnapshot().funds).toBeLessThan(startFunds);
    expect(session.getSpaceport().construction.some((job) => job.facility.id === 'pad-2')).toBe(true);

    session.waitDays(15);
    expect(session.getSnapshot().calendarDate).not.toBe(startDate);
    expect(session.getSpaceport().day).toBe(startDay + 15);

    const afterWaitDay = session.getSpaceport().day;
    session.recordTestStandRun('K-1', STARTER_ENGINES[1]!.design, 12, 'completed');
    expect(session.getSpaceport().day).toBe(afterWaitDay + 1);

    const afterBurnDay = session.getSpaceport().day;
    session.recordFlightDebrief({
      craftName: 'X-0 Dart', siteId: 'desert', durationSec: 420,
      peakAltitudeM: 12_000, peakMach: 1.2, peakDynamicPressurePa: 18_000, peakGLoad: 3.2,
      telemetrySamples: [makeAirborneSample({ altitudeM: 12_000, maxAltitudeM: 12_000, mach: 1.2, dynamicPressurePa: 18_000 })],
    });
    expect(session.getSpaceport().day).toBeGreaterThan(afterBurnDay);
  });
});
