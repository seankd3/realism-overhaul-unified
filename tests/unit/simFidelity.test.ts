import { describe, expect, it } from 'vitest';
import { isCrewedBlueprint } from '../../src/contracts/hardware.ts';
import { SOUNDING_0, XPLANE_0 } from '../../src/data/craft.ts';
import { FlightRecordTracker } from '../../src/experience/debrief.ts';
import { runBlueprintSim } from '../../src/facilities/simulator/index.ts';
import { GameSession } from '../../src/program/session.ts';
import {
  computeSimPerturbations,
  createInitialKnowledgeState,
  createVerifiedKnowledgeState,
  getRegimeMetrics,
  getRegimeSummary,
  MIN_UNCERTAINTY_PCT,
  recordFlightKnowledge,
  SCIENCE_REGIME_IDS,
  type KnowledgeState,
  type KnowledgeTelemetrySample,
  type ScienceRegimeId,
} from '../../src/program/simFidelity.ts';
import { scenarioCommand, SimWorld } from '../../src/sim/index.ts';

const uncertaintyOf = (state: KnowledgeState, id: ScienceRegimeId) => getRegimeMetrics(state, id).uncertaintyPct;
const confidenceOf = (state: KnowledgeState, id: ScienceRegimeId) => getRegimeMetrics(state, id).confidence;

function captureRealFlightSamples(
  craftId: 'sounding-0' | 'xplane-0',
  durationSec: number,
  sampleEverySec = 1.0,
): KnowledgeTelemetrySample[] {
  const sim = new SimWorld({ craftId });
  const samples: KnowledgeTelemetrySample[] = [];
  const dt = 0.1;
  const steps = Math.ceil(durationSec / dt);
  let nextSample = 0;

  for (let i = 0; i < steps; i++) {
    const snap = sim.getSnapshot();
    sim.applyCommand(scenarioCommand(snap));
    sim.step(dt);
    const next = sim.getSnapshot();
    if (next.simTimeSec + 1e-6 >= nextSample) {
      samples.push({ ...next, dtSec: sampleEverySec });
      nextSample += sampleEverySec;
    }
    if (craftId === 'sounding-0' && next.simTimeSec > 20 && next.verticalSpeedMS < 0 && next.altitudeM < 30_000) {
      break;
    }
  }
  return samples;
}

describe('Science-Fidelity Knowledge Engine & Blueprint Simulator', () => {
  it('initializes 1951 baseline uncertainty bands across all 8 regimes with actionable advice', () => {
    const initial = createInitialKnowledgeState();
    expect(Object.keys(initial.regimes).sort()).toEqual([...SCIENCE_REGIME_IDS].sort());

    expect(uncertaintyOf(initial, 'earth-lower-atmo')).toBe(6);
    expect(uncertaintyOf(initial, 'transonic-aero')).toBe(30);
    expect(uncertaintyOf(initial, 'earth-upper-atmo')).toBe(48);
    expect(uncertaintyOf(initial, 'hypersonic-heating')).toBe(60);
    expect(uncertaintyOf(initial, 'orbital-environment')).toBe(40);
    expect(uncertaintyOf(initial, 'lunar-surface')).toBe(55);
    expect(uncertaintyOf(initial, 'mars-entry-atmo')).toBe(75);
    expect(uncertaintyOf(initial, 'deep-space-rad')).toBe(65);

    const summary = getRegimeSummary(initial);
    expect(summary).toHaveLength(8);
    const byId = Object.fromEntries(summary.map((s) => [s.regimeId, s]));
    expect(byId['earth-lower-atmo']!.status).toBe('MEASURED');
    expect(byId['transonic-aero']!.status).toBe('PARTIAL');
    expect(byId['earth-upper-atmo']!.status).toBe('UNMEASURED');
    expect(byId['hypersonic-heating']!.status).toBe('UNMEASURED');
    expect(byId['mars-entry-atmo']!.status).toBe('UNMEASURED');
    expect(byId['earth-upper-atmo']!.advice).toMatch(/40 km|sounding probe/i);
  });

  it('tightens Upper Atmo and Transonic uncertainty with diminishing returns toward ±1% VERIFIED', () => {
    const initial = createInitialKnowledgeState();
    const padSamples: KnowledgeTelemetrySample[] = [
      {
        onGround: true,
        clampsAttached: true,
        mach: 0,
        dynamicPressurePa: 0,
        altitudeM: 5,
        maxAltitudeM: 5,
        verticalSpeedMS: 0,
        stagnationHeatFluxWM2: 0,
        phase: 'pad-clamped',
        perigeeAltM: -6_371_000,
      },
    ];
    expect(recordFlightKnowledge(initial, padSamples)).toBe(initial);

    const soundingSamples = captureRealFlightSamples('sounding-0', 220, 1.0);
    const after1 = recordFlightKnowledge(initial, soundingSamples);
    const after2 = recordFlightKnowledge(after1, soundingSamples);
    const after3 = recordFlightKnowledge(after2, soundingSamples);

    // Original state must remain untouched (pure update)
    expect(uncertaintyOf(initial, 'earth-upper-atmo')).toBe(48);

    // Real flight telemetry tightens Upper Atmosphere & Transonic Aero
    const drop1Upper = uncertaintyOf(initial, 'earth-upper-atmo') - uncertaintyOf(after1, 'earth-upper-atmo');
    const drop2Upper = uncertaintyOf(after1, 'earth-upper-atmo') - uncertaintyOf(after2, 'earth-upper-atmo');
    const drop3Upper = uncertaintyOf(after2, 'earth-upper-atmo') - uncertaintyOf(after3, 'earth-upper-atmo');

    expect(drop1Upper).toBeGreaterThan(10);
    expect(drop2Upper).toBeGreaterThan(0);
    expect(drop1Upper).toBeGreaterThan(drop2Upper);
    expect(drop2Upper).toBeGreaterThan(drop3Upper);

    expect(uncertaintyOf(after1, 'transonic-aero')).toBeLessThan(uncertaintyOf(initial, 'transonic-aero'));
    expect(confidenceOf(after1, 'earth-upper-atmo')).toBeGreaterThan(confidenceOf(initial, 'earth-upper-atmo'));

    // Many repeated flights converge toward ±1% VERIFIED without ever dropping below floor
    let converged = after3;
    for (let i = 0; i < 12; i++) {
      converged = recordFlightKnowledge(converged, soundingSamples);
    }
    expect(uncertaintyOf(converged, 'earth-upper-atmo')).toBeGreaterThanOrEqual(MIN_UNCERTAINTY_PCT);
    expect(uncertaintyOf(converged, 'earth-upper-atmo')).toBeLessThanOrEqual(2.5);
    const convergedSummary = getRegimeSummary(converged).find((s) => s.regimeId === 'earth-upper-atmo')!;
    expect(convergedSummary.status).toBe('VERIFIED');
  });

  it('produces symmetric, strictly shrinking perturbations as KnowledgeState improves', () => {
    const k0 = createInitialKnowledgeState();
    const kVerified = createVerifiedKnowledgeState();

    const p0 = computeSimPerturbations(k0, 120_000, 3.8);
    const pV = computeSimPerturbations(kVerified, 120_000, 3.8);

    expect(p0.nominal.dragScale).toBe(1);
    expect(p0.nominal.thrustScale).toBe(1);
    expect(p0.optimistic.dragScale).toBeLessThan(1);
    expect(p0.pessimistic.dragScale).toBeGreaterThan(1);
    expect(p0.optimistic.thrustScale).toBeGreaterThan(1);
    expect(p0.pessimistic.thrustScale).toBeLessThan(1);

    expect(pV.pessimistic.dragScale - pV.optimistic.dragScale)
      .toBeLessThan(p0.pessimistic.dragScale - p0.optimistic.dragScale);
    expect(pV.pessimistic.upperAtmoDensityScale - pV.optimistic.upperAtmoDensityScale)
      .toBeLessThan(p0.pessimistic.upperAtmoDensityScale - p0.optimistic.upperAtmoDensityScale);
    expect(pV.pessimistic.heatingScale - pV.optimistic.heatingScale)
      .toBeLessThan(p0.pessimistic.heatingScale - p0.optimistic.heatingScale);
  });

  it('monotonically shrinks SOUNDING_0 apogee spread from 1951 baseline to verified', () => {
    const k0 = createInitialKnowledgeState();
    const flightSamples = captureRealFlightSamples('sounding-0', 220, 1.0);
    const k1 = recordFlightKnowledge(k0, flightSamples);
    let k4 = k1;
    for (let i = 0; i < 3; i++) k4 = recordFlightKnowledge(k4, flightSamples);
    const kVerified = createVerifiedKnowledgeState();

    const r0 = runBlueprintSim(SOUNDING_0, 'cape', k0);
    const r1 = runBlueprintSim(SOUNDING_0, 'cape', k1);
    const r4 = runBlueprintSim(SOUNDING_0, 'cape', k4);
    const rV = runBlueprintSim(SOUNDING_0, 'cape', kVerified);

    expect(r0.nominal.apogeeM).toBeGreaterThan(100_000);
    expect(r0.optimistic.apogeeM).toBeGreaterThan(r0.nominal.apogeeM);
    expect(r0.pessimistic.apogeeM).toBeLessThan(r0.nominal.apogeeM);
    expect(r0.verdict).toBe('HIGH UNCERTAINTY');
    expect(r0.dominantUncertaintySources.length).toBeGreaterThan(0);

    expect(r0.apogeeBand.spread).toBeGreaterThan(r1.apogeeBand.spread);
    expect(r1.apogeeBand.spread).toBeGreaterThan(r4.apogeeBand.spread);
    expect(r4.apogeeBand.spread).toBeGreaterThan(rV.apogeeBand.spread);
    expect(rV.apogeeBand.spreadPct).toBeLessThan(5);
    expect(rV.verdict).toBe('NOMINAL');
  });

  it('monotonically shrinks XPLANE_0 altitude spread from 1951 baseline to verified', () => {
    const k0 = createInitialKnowledgeState();
    const xplaneSamples = captureRealFlightSamples('xplane-0', 75, 1.0);
    const k1 = recordFlightKnowledge(k0, xplaneSamples);
    let k4 = k1;
    for (let i = 0; i < 3; i++) k4 = recordFlightKnowledge(k4, xplaneSamples);
    const kVerified = createVerifiedKnowledgeState();

    const r0 = runBlueprintSim(XPLANE_0, 'desert', k0, { maxDurationSec: 70 });
    const r1 = runBlueprintSim(XPLANE_0, 'desert', k1, { maxDurationSec: 70 });
    const r4 = runBlueprintSim(XPLANE_0, 'desert', k4, { maxDurationSec: 70 });
    const rV = runBlueprintSim(XPLANE_0, 'desert', kVerified, { maxDurationSec: 70 });

    expect(r0.nominal.apogeeM).toBeGreaterThan(1_000);
    expect(r0.nominal.peakMach).toBeGreaterThan(1.0);
    expect(r0.optimistic.apogeeM).toBeGreaterThan(r0.nominal.apogeeM);
    expect(r0.pessimistic.apogeeM).toBeLessThan(r0.nominal.apogeeM);

    expect(r0.apogeeBand.spread).toBeGreaterThan(r1.apogeeBand.spread);
    expect(r1.apogeeBand.spread).toBeGreaterThan(r4.apogeeBand.spread);
    expect(r4.apogeeBand.spread).toBeGreaterThan(rV.apogeeBand.spread);
    expect(rV.apogeeBand.spreadPct).toBeLessThan(5);
  });

  it('drops Upper Atmo and Transonic uncertainty from one real tracked flight debrief', () => {
    const fly = (craftId: 'sounding-0' | 'xplane-0', durationSec: number) => {
      const sim = new SimWorld({ craftId });
      const tracker = new FlightRecordTracker();
      const dt = 0.05;
      for (let i = 0; i < Math.ceil(durationSec / dt); i++) {
        const snap = sim.getSnapshot();
        tracker.record(snap);
        sim.applyCommand(scenarioCommand(snap));
        sim.step(dt);
        const next = sim.getSnapshot();
        if (craftId === 'sounding-0' && next.simTimeSec > 20 && next.verticalSpeedMS < 0 && next.altitudeM < 30_000) break;
      }
      tracker.record(sim.getSnapshot());
      return tracker.getRecord();
    };

    const soundingSession = new GameSession();
    const beforeUpper = getRegimeMetrics(soundingSession.getKnowledge(), 'earth-upper-atmo').uncertaintyPct;
    const sounding = fly('sounding-0', 220);
    expect(sounding.regimeExposureSec['earth-upper-atmo'] ?? 0).toBeGreaterThan(5);
    soundingSession.recordFlightDebrief({
      craftName: SOUNDING_0.name, siteId: 'cape', durationSec: sounding.durationSec,
      peakAltitudeM: sounding.peakAltitudeM, peakMach: sounding.peakMach,
      peakDynamicPressurePa: sounding.peakDynamicPressurePa, peakGLoad: sounding.peakGLoad,
      telemetrySamples: sounding.regimeSamples, crewed: isCrewedBlueprint(SOUNDING_0),
      outcome: sounding.outcome, regimeExposureSec: sounding.regimeExposureSec,
      regimeSampleCount: sounding.regimeSampleCount,
    });
    const afterUpper = getRegimeMetrics(soundingSession.getKnowledge(), 'earth-upper-atmo').uncertaintyPct;
    expect(beforeUpper - afterUpper).toBeGreaterThan(3);

    const xplaneSession = new GameSession();
    const beforeTrans = getRegimeMetrics(xplaneSession.getKnowledge(), 'transonic-aero').uncertaintyPct;
    const xplane = fly('xplane-0', 75);
    expect(xplane.peakMach).toBeGreaterThan(1);
    expect(xplane.regimeExposureSec['transonic-aero'] ?? 0).toBeGreaterThan(2);
    xplaneSession.recordFlightDebrief({
      craftName: XPLANE_0.name, siteId: 'desert', durationSec: xplane.durationSec,
      peakAltitudeM: xplane.peakAltitudeM, peakMach: xplane.peakMach,
      peakDynamicPressurePa: xplane.peakDynamicPressurePa, peakGLoad: xplane.peakGLoad,
      telemetrySamples: xplane.regimeSamples, crewed: isCrewedBlueprint(XPLANE_0),
      outcome: xplane.outcome, regimeExposureSec: xplane.regimeExposureSec,
      regimeSampleCount: xplane.regimeSampleCount,
    });
    const afterTrans = getRegimeMetrics(xplaneSession.getKnowledge(), 'transonic-aero').uncertaintyPct;
    expect(beforeTrans - afterTrans).toBeGreaterThan(3);
  });
});
