import { describe, expect, it } from 'vitest';
import simFidelityRaw from '../../src/program/simFidelity.ts?raw';
import { SOUNDING_0, XPLANE_0 } from '../../src/data/craft.ts';
import {
  computeSimPerturbations,
  createInitialKnowledgeState,
  createVerifiedKnowledgeState,
  getRegimeSummary,
  MIN_UNCERTAINTY_PCT,
  recordFlightKnowledge,
  SCIENCE_REGIME_IDS,
  type KnowledgeTelemetrySample,
} from '../../src/program/simFidelity.ts';
import { runBlueprintSim } from '../../src/facilities/simulator/index.ts';
import { scenarioCommand, SimWorld } from '../../src/sim/index.ts';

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

    expect(initial.regimes['earth-lower-atmo'].uncertaintyPct).toBe(6);
    expect(initial.regimes['transonic-aero'].uncertaintyPct).toBe(30);
    expect(initial.regimes['earth-upper-atmo'].uncertaintyPct).toBe(48);
    expect(initial.regimes['hypersonic-heating'].uncertaintyPct).toBe(60);
    expect(initial.regimes['orbital-environment'].uncertaintyPct).toBe(40);
    expect(initial.regimes['lunar-surface'].uncertaintyPct).toBe(55);
    expect(initial.regimes['mars-entry-atmo'].uncertaintyPct).toBe(75);
    expect(initial.regimes['deep-space-rad'].uncertaintyPct).toBe(65);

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
    expect(initial.regimes['earth-upper-atmo'].uncertaintyPct).toBe(48);

    // Real flight telemetry tightens Upper Atmosphere & Transonic Aero
    const drop1Upper = initial.regimes['earth-upper-atmo'].uncertaintyPct - after1.regimes['earth-upper-atmo'].uncertaintyPct;
    const drop2Upper = after1.regimes['earth-upper-atmo'].uncertaintyPct - after2.regimes['earth-upper-atmo'].uncertaintyPct;
    const drop3Upper = after2.regimes['earth-upper-atmo'].uncertaintyPct - after3.regimes['earth-upper-atmo'].uncertaintyPct;

    expect(drop1Upper).toBeGreaterThan(10);
    expect(drop2Upper).toBeGreaterThan(0);
    expect(drop1Upper).toBeGreaterThan(drop2Upper);
    expect(drop2Upper).toBeGreaterThan(drop3Upper);

    expect(after1.regimes['transonic-aero'].uncertaintyPct).toBeLessThan(initial.regimes['transonic-aero'].uncertaintyPct);
    expect(after1.regimes['earth-upper-atmo'].confidence).toBeGreaterThan(initial.regimes['earth-upper-atmo'].confidence);

    // Many repeated flights converge toward ±1% VERIFIED without ever dropping below floor
    let converged = after3;
    for (let i = 0; i < 12; i++) {
      converged = recordFlightKnowledge(converged, soundingSamples);
    }
    expect(converged.regimes['earth-upper-atmo'].uncertaintyPct).toBeGreaterThanOrEqual(MIN_UNCERTAINTY_PCT);
    expect(converged.regimes['earth-upper-atmo'].uncertaintyPct).toBeLessThanOrEqual(2.5);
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

  it('keeps src/program/simFidelity.ts strictly headless with zero DOM or Three.js references', () => {
    expect(simFidelityRaw).not.toMatch(/from\s+['"]three(?:\/[^'"]*)?['"]/);
    expect(simFidelityRaw).not.toMatch(/import\(\s*['"]three(?:\/[^'"]*)?['"]\s*\)/);
    expect(simFidelityRaw).not.toMatch(/\bwindow\b/);
    expect(simFidelityRaw).not.toMatch(/\bdocument\b/);
    expect(simFidelityRaw.split('\n').length).toBeLessThan(400);
  });
});
