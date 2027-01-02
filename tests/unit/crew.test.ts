import { describe, expect, it } from 'vitest';
import type { SimSnapshot } from '../../src/contracts/sim.ts';
import {
  evaluateCrewMood,
  renderCrewPortraitSvg,
  type CrewMood,
} from '../../src/experience/crewPortrait.ts';
import { renderMissionPatchSvg } from '../../src/experience/missionPatch.ts';
import {
  assignCrewToMission,
  createInitialHeritageState,
  deserializeHeritageState,
  PATCH_PALETTES,
  recordCrewFlightOutcome,
  retireCraftToHall,
  serializeHeritageState,
  type MissionPatchSpec,
  type PatchMotif,
} from '../../src/program/crew.ts';
import { isCrewedBlueprint } from '../../src/contracts/hardware.ts';
import { SOUNDING_0, XPLANE_0 } from '../../src/data/craft.ts';
import { FlightRecordTracker } from '../../src/experience/debrief.ts';
import { GameSession } from '../../src/program/session.ts';
import { SimWorld } from '../../src/sim/index.ts';

function makeSnapshot(base: SimSnapshot, overrides: Partial<SimSnapshot>): SimSnapshot {
  return { ...base, ...overrides };
}

describe('Astronaut Corps & Heritage State (headless)', () => {
  it('pre-seeds the 4 starter astronauts with distinct callsigns, roles, and seeds', () => {
    const state = createInitialHeritageState();
    expect(state.roster).toHaveLength(4);
    expect(state.roster.map(a => ({ name: a.name, callsign: a.callsign, role: a.role }))).toEqual([
      { name: 'Elena Vance', callsign: 'Sparrow', role: 'commander' },
      { name: 'Marcus Cole', callsign: 'Valkyrie', role: 'pilot' },
      { name: 'Mei-Ling Zhou', callsign: 'Vector', role: 'flight-engineer' },
      { name: 'Tomas Herrera', callsign: 'Mach', role: 'pilot' },
    ]);
    expect(new Set(state.roster.map(a => a.portraitSeed)).size).toBe(4);
    expect(state.assignedCrewIds).toEqual(['vance']);
    expect(state.patches).toEqual([]);
    expect(state.retiredCraft).toEqual([]);
  });

  it('assigns active crew cleanly and swaps previous assignments back to active', () => {
    let state = createInitialHeritageState();
    state = assignCrewToMission(state, ['cole', 'zhou']);
    expect(state.assignedCrewIds).toEqual(['cole', 'zhou']);
    expect(state.roster.find(a => a.id === 'vance')!.status).toBe('active');
    expect(state.roster.find(a => a.id === 'cole')!.status).toBe('assigned');
    expect(state.roster.find(a => a.id === 'zhou')!.status).toBe('assigned');
    expect(state.roster.find(a => a.id === 'herrera')!.status).toBe('active');
  });

  it('accumulates flight hours, peak Mach/alt, badges, and mints mission patches on milestones', () => {
    let state = createInitialHeritageState();

    // Flight 1: Mach 1.4 X-Plane test with anomaly recovery
    state = recordCrewFlightOutcome(state, {
      missionTitle: 'Lakebed Supersonic I',
      craftName: 'X-1 Sparrowhawk',
      date: '1951-04-12',
      durationSec: 1800,
      peakMach: 1.42,
      peakAltitudeM: 16_200,
      peakGLoad: 6.4,
      milestones: ['Sound Barrier Mach 1'],
      anomalySurvived: true,
    });

    const vance1 = state.roster.find(a => a.id === 'vance')!;
    expect(vance1.flights).toBe(1);
    expect(vance1.flightHours).toBeCloseTo(0.5, 3);
    expect(vance1.peakMach).toBeCloseTo(1.42, 2);
    expect(vance1.peakAltitudeM).toBe(16_200);
    expect(vance1.badges).toEqual(
      expect.arrayContaining(['First Flight', 'Mach 1 Club', 'Stratosphere Pilot', 'High-G Veteran', 'Test Stand Survivor']),
    );
    expect(state.patches).toHaveLength(1);
    expect(state.patches[0]).toMatchObject({
      missionNumber: 1,
      title: 'Lakebed Supersonic I',
      craftName: 'X-1 Sparrowhawk',
      crewCallsigns: ['Sparrow'],
      motif: 'xplane',
    });

    // Flight 2: Karman Line 112 km spaceflight
    state = assignCrewToMission(state, ['vance', 'zhou']);
    state = recordCrewFlightOutcome(state, {
      missionTitle: 'Karman Dawn',
      craftName: 'Ares Capsule Mk1',
      date: '1952-09-03',
      durationSec: 900,
      peakMach: 5.2,
      peakAltitudeM: 112_500,
      milestones: ['Karman Line 100 km'],
    });

    const vance2 = state.roster.find(a => a.id === 'vance')!;
    expect(vance2.flights).toBe(2);
    expect(vance2.flightHours).toBeCloseTo(0.75, 3);
    expect(vance2.peakMach).toBeCloseTo(5.2, 2);
    expect(vance2.peakAltitudeM).toBe(112_500);
    expect(vance2.badges).toEqual(
      expect.arrayContaining(['Mach 1 Club', 'Mach 2 Ace', 'Hypersonic Pioneer', 'Karman Wings']),
    );
    expect(state.patches).toHaveLength(2);
    expect(state.patches[1]).toMatchObject({
      missionNumber: 2,
      motif: 'karman',
      crewCallsigns: ['Sparrow', 'Vector'],
    });
  });

  it('records fatal loss as a permanent memorial that cannot be re-assigned', () => {
    let state = assignCrewToMission(createInitialHeritageState(), ['herrera']);
    state = recordCrewFlightOutcome(state, {
      missionTitle: 'High-Q Test 4',
      craftName: 'X-2 Dart',
      date: '1953-02-19',
      durationSec: 240,
      peakMach: 2.3,
      peakAltitudeM: 28_000,
      fatalLoss: true,
      fatalCause: 'Inertial roll coupling breakup',
    });

    const herrera = state.roster.find(a => a.id === 'herrera')!;
    expect(herrera.status).toBe('memorial');
    expect(herrera.flights).toBe(1);
    expect(herrera.memorialDate).toBe('1953-02-19');
    expect(herrera.memorialNote).toContain('Inertial roll coupling breakup');
    expect(state.assignedCrewIds).toEqual([]);
    expect(state.patches).toHaveLength(0);

    // Attempting to re-assign a memorialized astronaut is strictly rejected
    const retry = assignCrewToMission(state, ['herrera', 'cole']);
    expect(retry.assignedCrewIds).toEqual(['cole']);
    expect(retry.roster.find(a => a.id === 'herrera')!.status).toBe('memorial');
  });

  it('archives retired craft to the Heritage Hall and clamps scorch level', () => {
    let state = createInitialHeritageState();
    state = retireCraftToHall(state, {
      craftName: 'Mercury-7 Scorched',
      missionTitle: 'Karman Dawn',
      retiredDate: '1953-06-10',
      flights: 3,
      peakMach: 5.4,
      peakAltitudeM: 118_000,
      scorchLevel01: 1.4,
      crewNames: ['Elena Vance', 'Mei-Ling Zhou'],
      plaqueNote: 'First crewed capsule returned from above the Karman Line.',
    });

    expect(state.retiredCraft).toHaveLength(1);
    expect(state.retiredCraft[0]!.scorchLevel01).toBe(1);
    expect(state.retiredCraft[0]!.craftName).toBe('Mercury-7 Scorched');
    expect(state.retiredCraft[0]!.crewNames).toEqual(['Elena Vance', 'Mei-Ling Zhou']);

    // JSON round-trip preserves everything faithfully
    const restored = deserializeHeritageState(serializeHeritageState(state));
    expect(restored).toEqual(state);

    // Corrupt JSON gracefully falls back to initial state
    const fallback = deserializeHeritageState('{not-valid-json');
    expect(fallback.roster).toHaveLength(4);
  });
});

describe('Mission Patch & Crew Portrait SVG rendering', () => {
  it('renders valid SVG embroidery patches across all 5 motifs with proper escaping', () => {
    const motifs: readonly PatchMotif[] = ['xplane', 'karman', 'orbit', 'lunar', 'mars'];
    for (const [idx, motif] of motifs.entries()) {
      const spec: MissionPatchSpec = {
        id: `test-${motif}`,
        missionNumber: idx + 1,
        title: `Test <${motif}> & Sky`,
        craftName: 'X-Craft',
        date: '1954-01-01',
        crewCallsigns: ['Sparrow', 'Vector'],
        milestone: `${motif} milestone`,
        motif,
        palette: PATCH_PALETTES[motif],
      };
      const svg = renderMissionPatchSvg(spec, 160);
      expect(svg.startsWith('<svg ')).toBe(true);
      expect(svg.trimEnd().endsWith('</svg>')).toBe(true);
      expect(svg).toContain('width="160"');
      expect(svg).toContain('viewBox="0 0 240 240"');
      expect(svg).toContain('&lt;');
      expect(svg).toContain('&amp;');
      expect(svg).toContain('SPARROW · VECTOR');
      expect(svg).not.toContain('NaN');
      expect(svg).not.toContain('undefined');
    }
  });

  it('renders expressive stylized portrait SVGs across every crew mood', () => {
    const [sparrow] = createInitialHeritageState().roster;
    const moods: readonly CrewMood[] = ['calm', 'focused', 'thrilled', 'strained', 'awe', 'alarm'];
    const outputs = new Set<string>();
    for (const mood of moods) {
      const svg = renderCrewPortraitSvg(sparrow!, mood, 72);
      expect(svg.startsWith('<svg ')).toBe(true);
      expect(svg.trimEnd().endsWith('</svg>')).toBe(true);
      expect(svg).toContain('SPARROW');
      expect(svg).not.toContain('NaN');
      outputs.add(svg);
    }
    // Every mood renders a distinct visual expression
    expect(outputs.size).toBe(moods.length);
  });
});

describe('Crew Mood Evaluator', () => {
  it('transitions across runway, powered climb, Mach 1+, high-G, Karman 100 km, and abort', () => {
    const base = new SimWorld({ craftId: 'xplane-0', siteId: 'desert' }).getSnapshot();

    expect(evaluateCrewMood(null).mood).toBe('calm');

    const runwayIdle = makeSnapshot(base, {
      phase: 'runway', onGround: true, surfaceSpeedMS: 0, thrustN: 0, mach: 0, altitudeM: 700, gLoad: 1,
    });
    expect(evaluateCrewMood(runwayIdle).mood).toBe('calm');

    const takeoffRoll = makeSnapshot(base, {
      phase: 'runway', onGround: true, surfaceSpeedMS: 45, thrustN: 50_000, mach: 0.14, altitudeM: 700, gLoad: 1.2,
    });
    expect(evaluateCrewMood(takeoffRoll).mood).toBe('focused');

    const machOne = makeSnapshot(base, {
      phase: 'flight', onGround: false, mach: 1.25, altitudeM: 11_000, gLoad: 1.8, thrustN: 60_000,
    });
    const machEval = evaluateCrewMood(machOne);
    expect(machEval.mood).toBe('thrilled');
    expect(machEval.callout).toContain('Mach');

    const highG = makeSnapshot(base, {
      phase: 'flight', onGround: false, mach: 1.8, altitudeM: 14_000, gLoad: 6.2,
    });
    const gEval = evaluateCrewMood(highG);
    expect(gEval.mood).toBe('strained');
    expect(gEval.gLoad).toBeCloseTo(6.2, 1);

    const karman = makeSnapshot(base, {
      phase: 'suborbital', onGround: false, mach: 3.4, altitudeM: 105_000, gLoad: 0.1,
    });
    const karmanEval = evaluateCrewMood(karman);
    expect(karmanEval.mood).toBe('awe');
    expect(karmanEval.callout).toContain('Karman');

    const abortEval = evaluateCrewMood(karman, true);
    expect(abortEval.mood).toBe('alarm');
    expect(abortEval.callout).toContain('ABORT');

    const thermalRedline = makeSnapshot(base, {
      phase: 'suborbital', onGround: false, altitudeM: 52_000, mach: 6.5, gLoad: 3.2, stagnationHeatFluxWM2: 420_000,
    });
    expect(evaluateCrewMood(thermalRedline).mood).toBe('alarm');
  });
});

describe('Crewed vs uncrewed flight heritage', () => {
  it('does not credit Vance for an uncrewed SOUNDING_0 flight', () => {
    expect(isCrewedBlueprint(SOUNDING_0)).toBe(false);
    const session = new GameSession();
    session.recordFlightDebrief({
      craftName: SOUNDING_0.name, siteId: 'cape', durationSec: 180,
      peakAltitudeM: 80_000, peakMach: 3.1, peakDynamicPressurePa: 22_000, peakGLoad: 5,
      crewed: false, outcome: 'recovered',
    });
    const vance = session.getHeritage().roster.find(a => a.id === 'vance')!;
    expect(vance.flights).toBe(0);
    expect(vance.badges).toEqual([]);
    expect(session.getHeritage().patches).toEqual([]);
  });

  it('credits Vance for a crewed XPLANE_0 Mach 1 flight', () => {
    expect(isCrewedBlueprint(XPLANE_0)).toBe(true);
    const session = new GameSession();
    session.recordFlightDebrief({
      craftName: XPLANE_0.name, siteId: 'desert', durationSec: 240,
      peakAltitudeM: 12_000, peakMach: 1.2, peakDynamicPressurePa: 18_000, peakGLoad: 3.4,
      telemetrySamples: [{
        onGround: false, clampsAttached: false, mach: 1.2, dynamicPressurePa: 18_000,
        altitudeM: 12_000, maxAltitudeM: 12_000, verticalSpeedMS: 20,
        stagnationHeatFluxWM2: 800, phase: 'flight', perigeeAltM: -5_000_000,
      }],
      crewed: true, outcome: 'recovered',
    });
    const vance = session.getHeritage().roster.find(a => a.id === 'vance')!;
    expect(vance.flights).toBe(1);
    expect(vance.badges).toContain('Mach 1 Club');
  });

  it('moves Vance to memorial after a crewed fatal loss and keeps her alive on a normal runway landing', () => {
    const base = new SimWorld({ craftId: 'xplane-0', siteId: 'desert' }).getSnapshot();

    // Normal X-plane runway landing at 75 m/s forward speed with -2.5 m/s sink rate and gear down
    const safeTracker = new FlightRecordTracker();
    safeTracker.record(makeSnapshot(base, {
      simTimeSec: 10, phase: 'flight', onGround: false, clampsAttached: false, gearDown: true,
      altitudeM: 900, maxAltitudeM: 1200, surfaceSpeedMS: 80, verticalSpeedMS: -2.5, gLoad: 1.1,
    }));
    safeTracker.record(makeSnapshot(base, {
      simTimeSec: 11, phase: 'landed', onGround: true, clampsAttached: false, gearDown: true,
      altitudeM: 700, maxAltitudeM: 1200, surfaceSpeedMS: 75, verticalSpeedMS: 0, gLoad: 1.4,
    }));
    const safeRec = safeTracker.getRecord();
    expect(safeRec.outcome).toBe('recovered');
    expect(safeRec.anomalyCause).toBeNull();

    const safeSession = new GameSession();
    safeSession.recordFlightDebrief({
      craftName: XPLANE_0.name, siteId: 'desert', durationSec: safeRec.durationSec,
      peakAltitudeM: safeRec.peakAltitudeM, peakMach: safeRec.peakMach,
      peakDynamicPressurePa: safeRec.peakDynamicPressurePa, peakGLoad: safeRec.peakGLoad,
      crewed: true, outcome: safeRec.outcome,
    });
    expect(safeSession.getHeritage().roster.find(a => a.id === 'vance')!.status).toBe('assigned');

    // Fatal vertical impact (> 22 m/s descent) moves Vance permanently to memorial
    const crashTracker = new FlightRecordTracker();
    crashTracker.record(makeSnapshot(base, {
      simTimeSec: 10, phase: 'flight', onGround: false, clampsAttached: false, gearDown: false,
      altitudeM: 900, maxAltitudeM: 1200, surfaceSpeedMS: 90, verticalSpeedMS: -36, gLoad: 2.0,
    }));
    crashTracker.record(makeSnapshot(base, {
      simTimeSec: 11, phase: 'landed', onGround: true, clampsAttached: false, gearDown: false,
      altitudeM: 700, maxAltitudeM: 1200, surfaceSpeedMS: 48, verticalSpeedMS: 0, gLoad: 18,
    }));
    const crashRec = crashTracker.getRecord();
    expect(crashRec.outcome).toBe('lost');
    expect(crashRec.anomalyCause).toMatch(/impact/i);

    const session = new GameSession();
    session.recordFlightDebrief({
      craftName: XPLANE_0.name, siteId: 'desert', durationSec: crashRec.durationSec,
      peakAltitudeM: crashRec.peakAltitudeM, peakMach: crashRec.peakMach,
      peakDynamicPressurePa: crashRec.peakDynamicPressurePa, peakGLoad: crashRec.peakGLoad,
      crewed: true, outcome: crashRec.outcome,
      ...(crashRec.anomalyCause ? { anomalyCause: crashRec.anomalyCause } : {}),
    });
    const vance = session.getHeritage().roster.find(a => a.id === 'vance')!;
    expect(vance.status).toBe('memorial');
    expect(session.getHeritage().assignedCrewIds).toEqual([]);
  });
});
