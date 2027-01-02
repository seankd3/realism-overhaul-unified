import { describe, expect, it } from 'vitest';
import { FRONTIER_AIRFIELD_IDS, FRONTIER_AIRFIELDS } from '../../src/data/frontierNetwork.ts';
import { evaluateAirfieldFit } from '../../src/program/frontierAviation.ts';
import {
  DEFAULT_HOLD_DOWN_LIMITS,
  DEFAULT_LAUNCH_WEATHER_LIMITS,
  LaunchCountdownMachine,
  WEATHER_INTEL_SPECS,
  createLaunchCountdownState,
  decomposeRunwayWind,
  effectiveIntelUncertainty,
  evaluateLaunchGoNoGo,
  forecastWeatherWindow,
  observeWeatherForIntel,
  reduceLaunchCountdown,
  resolveWeatherIntelTier,
  sampleWorldWeather,
  type StormFrontIntensity,
  type WorldWeatherSample,
} from '../../src/program/weatherAndCountdown.ts';

function calmWeatherFixture(overrides: Partial<WorldWeatherSample> = {}): WorldWeatherSample {
  const base = sampleWorldWeather('cape', 0);
  return {
    ...base,
    surfaceWindMS: 4.0,
    windFromDeg: 90,
    runwayHeadingDeg: 90,
    crosswindMS: 0,
    headwindMS: 4.0,
    gustFactor: 1.08,
    peakGustMS: 4.32,
    cloudCeilingM: 6500,
    stormIndex: 0.15,
    stormIntensity: 'clear',
    lightningActive: false,
    jetStreamShear: { alt10kmMS: 22, alt20kmMS: 16, alt35kmMS: 18 },
    ...overrides,
  };
}

describe('Deterministic Living Weather System (Aurelia)', () => {
  it('samples deterministic, valid weather for cape, desert, and every frontier airfield', () => {
    for (const siteId of FRONTIER_AIRFIELD_IDS) {
      const a = sampleWorldWeather(siteId, 86_400 * 3 + 7_200, { seed: 'seed-alpha' });
      const b = sampleWorldWeather(siteId, 86_400 * 3 + 7_200, { seed: 'seed-alpha' });
      const c = sampleWorldWeather(siteId, 86_400 * 3 + 7_200, { seed: 'seed-beta' });

      expect(a).toEqual(b);
      expect(a.runwayHeadingDeg).toBe(FRONTIER_AIRFIELDS[siteId].runwayHeadingDeg);
      expect(a.surfaceWindMS).toBeGreaterThan(0);
      expect(a.windFromDeg).toBeGreaterThanOrEqual(0);
      expect(a.windFromDeg).toBeLessThan(360);
      expect(a.gustFactor).toBeGreaterThanOrEqual(1);
      expect(a.peakGustMS).toBeCloseTo(a.surfaceWindMS * a.gustFactor, 6);
      expect(a.cloudCeilingM).toBeGreaterThanOrEqual(150);
      expect(a.cloudCeilingM).toBeLessThanOrEqual(9500);
      expect(a.jetStreamShear.alt10kmMS).toBeGreaterThan(0);
      expect(a.jetStreamShear.alt20kmMS).toBeGreaterThan(0);
      expect(a.jetStreamShear.alt35kmMS).toBeGreaterThan(0);
      expect(c.stormIndex).not.toBeCloseTo(a.stormIndex, 4);
    }

    expect(() => sampleWorldWeather('cape', -10)).toThrow(RangeError);
    expect(() => sampleWorldWeather('cape', Number.NaN)).toThrow(RangeError);
    expect(() => sampleWorldWeather('unknown-pad' as 'cape', 0)).toThrow(RangeError);
  });

  it('matches frontierAviation wind trigonometry and preserves signed crosswind/headwind conventions', () => {
    const head = decomposeRunwayWind(10, 90, 90);
    expect(head.headwindMS).toBeCloseTo(10, 9);
    expect(head.crosswindMS).toBeCloseTo(0, 9);

    const tail = decomposeRunwayWind(10, 270, 90);
    expect(tail.headwindMS).toBeCloseTo(-10, 9);
    expect(tail.crosswindMS).toBeCloseTo(0, 9);

    const fromRight = decomposeRunwayWind(10, 180, 90);
    expect(fromRight.crosswindMS).toBeCloseTo(10, 9);
    expect(fromRight.headwindMS).toBeCloseTo(0, 9);

    const fromLeft = decomposeRunwayWind(10, 0, 90);
    expect(fromLeft.crosswindMS).toBeCloseTo(-10, 9);
    expect(fromLeft.headwindMS).toBeCloseTo(0, 9);

    for (const siteId of FRONTIER_AIRFIELD_IDS) {
      const sample = sampleWorldWeather(siteId, 43_200, { seed: 'wind-check' });
      const fit = evaluateAirfieldFit(
        { takeoffRollSeaLevelM: 300, landingRollSeaLevelM: 280, maxCrosswindMS: 25 },
        siteId,
        { windSpeedMS: sample.surfaceWindMS, windFromDeg: sample.windFromDeg },
      );
      expect(Math.abs(sample.crosswindMS)).toBeCloseTo(fit.crosswindMS, 9);
      expect(sample.headwindMS).toBeCloseTo(fit.headwindMS, 9);
    }

    const rotated = sampleWorldWeather('cape', 10_000, { runwayHeadingDeg: 180 });
    expect(rotated.runwayHeadingDeg).toBe(180);
    const expected = decomposeRunwayWind(rotated.surfaceWindMS, rotated.windFromDeg, 180);
    expect(rotated.crosswindMS).toBeCloseTo(expected.crosswindMS, 9);
    expect(rotated.headwindMS).toBeCloseTo(expected.headwindMS, 9);
  });

  it('produces all four storm intensities over multi-day sweeps with physical ceiling/gust coupling and spatial coherence', () => {
    const seen = new Set<StormFrontIntensity>();
    let clearCeilingSum = 0;
    let clearCount = 0;
    let squallCeilingSum = 0;
    let squallGustSum = 0;
    let squallCount = 0;
    let capeSaltDiff = 0;
    let capeDesertDiff = 0;
    const hoursTotal = 24 * 30;

    for (let h = 0; h < hoursTotal; h += 2) {
      const epochSec = h * 3600;
      const cape = sampleWorldWeather('cape', epochSec);
      const salt = sampleWorldWeather('saltwater-dock', epochSec);
      const desert = sampleWorldWeather('desert', epochSec);
      seen.add(cape.stormIntensity);
      capeSaltDiff += Math.abs(cape.stormIndex - salt.stormIndex);
      capeDesertDiff += Math.abs(cape.stormIndex - desert.stormIndex);
      if (cape.stormIntensity === 'clear') {
        clearCeilingSum += cape.cloudCeilingM;
        clearCount++;
      }
      if (cape.stormIntensity === 'severe-squall') {
        expect(cape.lightningActive).toBe(true);
        squallCeilingSum += cape.cloudCeilingM;
        squallGustSum += cape.gustFactor;
        squallCount++;
      }
    }

    expect(seen).toEqual(new Set(['clear', 'breezy', 'storm', 'severe-squall']));
    expect(clearCount).toBeGreaterThan(0);
    expect(squallCount).toBeGreaterThan(0);
    expect(clearCeilingSum / clearCount).toBeGreaterThan(squallCeilingSum / squallCount + 2500);
    expect(squallGustSum / squallCount).toBeGreaterThan(1.55);
    expect(capeSaltDiff).toBeLessThan(capeDesertDiff * 0.5);
  });
});

describe('Self-Built Weather Infrastructure Flywheel', () => {
  it('resolves windsock -> weather-station -> weather-satellite cleanly from built assets', () => {
    expect(resolveWeatherIntelTier({ hasWeatherStation: false, weatherSatCount: 0 })).toBe('windsock');
    expect(resolveWeatherIntelTier({ hasWeatherStation: true, weatherSatCount: 0 })).toBe('weather-station');
    expect(resolveWeatherIntelTier({ hasWeatherStation: false, weatherSatCount: 1 })).toBe('weather-satellite');
    expect(resolveWeatherIntelTier({ hasWeatherStation: true, weatherSatCount: 4 })).toBe('weather-satellite');
  });

  it('enforces tier horizon, uncertainty, jet-shear visibility, and satellite green recommendations', () => {
    expect(WEATHER_INTEL_SPECS.windsock.uncertaintyFrac).toBe(0.65);
    expect(WEATHER_INTEL_SPECS['weather-station'].uncertaintyFrac).toBe(0.22);
    expect(WEATHER_INTEL_SPECS['weather-satellite'].uncertaintyFrac).toBe(0.06);

    const startEpoch = 86_400 * 2;
    const windsock = forecastWeatherWindow('cape', startEpoch, { intelTier: 'windsock' });
    expect(windsock.horizonHours).toBe(0);
    expect(windsock.uncertaintyFrac).toBe(0.65);
    expect(windsock.slots).toEqual([]);
    expect(windsock.greenLaunchSlots).toEqual([]);
    expect(windsock.current.jetStreamShear).toEqual({ alt10kmMS: null, alt20kmMS: null, alt35kmMS: null });

    const station = forecastWeatherWindow('cape', startEpoch, { intelTier: 'weather-station', stepHours: 3 });
    expect(station.horizonHours).toBe(24);
    expect(station.uncertaintyFrac).toBe(0.22);
    expect(station.slots.length).toBe(9);
    expect(station.slots.at(-1)?.leadHours).toBe(24);
    expect(station.greenLaunchSlots).toEqual([]);
    expect(station.current.jetStreamShear.alt10kmMS).toBeTypeOf('number');
    expect(station.current.jetStreamShear.alt20kmMS).toBeNull();
    expect(station.current.jetStreamShear.alt35kmMS).toBeNull();

    const sat1 = forecastWeatherWindow('cape', startEpoch, { intelTier: 'weather-satellite', weatherSatCount: 1, stepHours: 3 });
    expect(sat1.horizonHours).toBe(72);
    expect(sat1.uncertaintyFrac).toBe(0.06);
    expect(sat1.slots.length).toBe(25);
    expect(sat1.slots.at(-1)?.leadHours).toBe(72);
    expect(sat1.current.jetStreamShear.alt10kmMS).toBeTypeOf('number');
    expect(sat1.current.jetStreamShear.alt20kmMS).toBeTypeOf('number');
    expect(sat1.current.jetStreamShear.alt35kmMS).toBeTypeOf('number');
    expect(sat1.greenLaunchSlots.length).toBeGreaterThan(0);

    for (const slot of sat1.slots) {
      const truth = sampleWorldWeather('cape', slot.epochSec);
      expect(truth.surfaceWindMS).toBeGreaterThanOrEqual(slot.surfaceWindMinMS - 1e-6);
      expect(truth.surfaceWindMS).toBeLessThanOrEqual(slot.surfaceWindMaxMS + 1e-6);
    }

    const sat4 = forecastWeatherWindow('cape', startEpoch, { intelTier: 'weather-satellite', weatherSatCount: 4, stepHours: 3 });
    expect(sat4.uncertaintyFrac).toBeLessThan(sat1.uncertaintyFrac);
    expect(effectiveIntelUncertainty('weather-satellite', 9)).toBeLessThan(effectiveIntelUncertainty('weather-satellite', 2));

    const obs = observeWeatherForIntel(sampleWorldWeather('north-ridge', startEpoch), 'weather-station');
    expect(obs.jetStreamShear.alt10kmMS).not.toBeNull();
    expect(obs.jetStreamShear.alt20kmMS).toBeNull();
  });
});

describe('Launch Director Go / No-Go Rules & Hold-Down Countdown Engine', () => {
  it('separates observable weather holds from unwarned upper-level jet-stream shear risks by intel tier', () => {
    const highCrosswind = calmWeatherFixture({ crosswindMS: 14.2, surfaceWindMS: 14.5 });
    const xwEval = evaluateLaunchGoNoGo(highCrosswind, 'windsock');
    expect(xwEval.go).toBe(false);
    expect(xwEval.knownHolds.map(h => h.code)).toContain('crosswind-limit');

    const squall = calmWeatherFixture({ stormIntensity: 'severe-squall', stormIndex: 0.91, lightningActive: true });
    expect(evaluateLaunchGoNoGo(squall, 'windsock').knownHolds.map(h => h.code)).toContain('lightning-squall-hold');

    const stormFront = calmWeatherFixture({ stormIntensity: 'storm', stormIndex: 0.72, lightningActive: false });
    const stormHold = evaluateLaunchGoNoGo(stormFront, 'windsock');
    expect(stormHold.go).toBe(false);
    expect(stormHold.knownHolds.map(h => h.code)).toContain('storm-front-hold');
    expect(evaluateLaunchGoNoGo(stormFront, 'windsock', { allowStormLaunch: true }).go).toBe(true);

    const hiddenShear10 = calmWeatherFixture({ jetStreamShear: { alt10kmMS: 54, alt20kmMS: 20, alt35kmMS: 20 } });
    const windsockEval = evaluateLaunchGoNoGo(hiddenShear10, 'windsock');
    expect(windsockEval.go).toBe(true);
    expect(windsockEval.unwarnedRisks).toEqual([
      { code: 'jet-shear-10km', actualMS: 54, limitMS: DEFAULT_LAUNCH_WEATHER_LIMITS.maxJetShear10kmMS, requiredTier: 'weather-station' },
    ]);
    const stationEval = evaluateLaunchGoNoGo(hiddenShear10, 'weather-station');
    expect(stationEval.go).toBe(false);
    expect(stationEval.knownHolds.map(h => h.code)).toContain('jet-shear-10km');
    expect(stationEval.unwarnedRisks).toEqual([]);

    const highStratShear = calmWeatherFixture({ jetStreamShear: { alt10kmMS: 30, alt20kmMS: 44, alt35kmMS: 50 } });
    const stationBlind = evaluateLaunchGoNoGo(highStratShear, 'weather-station');
    expect(stationBlind.go).toBe(true);
    expect(stationBlind.unwarnedRisks.map(r => r.code)).toEqual(['jet-shear-20km', 'jet-shear-35km']);

    const satAware = evaluateLaunchGoNoGo(highStratShear, 'weather-satellite');
    expect(satAware.go).toBe(false);
    expect(satAware.knownHolds.map(h => h.code)).toEqual(['jet-shear-20km', 'jet-shear-35km']);
    expect(satAware.unwarnedRisks).toEqual([]);
  });

  it('requires hands-on Launch Director procedure on first launch (Ruling 12) and completes full nominal sequence', () => {
    const machine = new LaunchCountdownMachine({
      vehicleFamilyId: 'kestrel-1',
      siteId: 'cape',
      epochSec: 12_000,
      intelTier: 'weather-satellite',
      provenLaunchCount: 0,
      weather: calmWeatherFixture(),
    });

    expect(machine.state.quickLaunchUnlocked).toBe(false);
    machine.fastForward('liftoff');
    expect(machine.state.phase).toBe('idle');
    expect(machine.state.lastRejection).toContain('at least 1 proven launch');

    machine.beginRollout();
    expect(machine.state.phase).toBe('rollout');
    machine.completeRollout();
    expect(machine.state.phase).toBe('propellant-load');
    machine.completePropellantLoad();
    expect(machine.state.phase).toBe('terminal-chilldown');
    expect(machine.state.tMinusSec).toBe(10);

    machine.tick(7);
    expect(machine.state.phase).toBe('hold-down-ignition');
    expect(machine.state.tMinusSec).toBe(3);
    expect(machine.state.enginesIgnited).toBe(true);
    expect(machine.state.clampsReleased).toBe(false);

    machine.tick(3, undefined, { chamberPressureRatio: 0.99, thrustRatio: 1.0, turbopumpNominal: true });
    expect(machine.state.phase).toBe('clamp-release');
    expect(machine.state.tMinusSec).toBe(0);
    expect(machine.state.clampsReleased).toBe(true);
    expect(machine.state.holdDownChecksPassed).toBe(true);

    machine.tick(0.5);
    expect(machine.state.phase).toBe('liftoff');
    expect(machine.state.completedPhases).toEqual([
      'idle', 'rollout', 'propellant-load', 'terminal-chilldown',
      'hold-down-ignition', 'clamp-release', 'liftoff',
    ]);
  });

  it('holds for weather scrubs, prevents premature resume, and executes automatic safe Pad Hold-Down Abort with zero loss', () => {
    const squall = calmWeatherFixture({ stormIntensity: 'severe-squall', stormIndex: 0.9, lightningActive: true });
    const clear = calmWeatherFixture();

    let state = createLaunchCountdownState({
      vehicleFamilyId: 'atlas-alpha',
      siteId: 'cape',
      epochSec: 20_000,
      intelTier: 'weather-station',
      provenLaunchCount: 0,
      weather: squall,
    });
    state = reduceLaunchCountdown(state, { type: 'BEGIN_ROLLOUT' });
    state = reduceLaunchCountdown(state, { type: 'COMPLETE_ROLLOUT' });
    state = reduceLaunchCountdown(state, { type: 'COMPLETE_PROPELLANT_LOAD' });
    expect(state.phase).toBe('hold');
    expect(state.enginesIgnited).toBe(false);

    state = reduceLaunchCountdown(state, { type: 'RESUME_FROM_HOLD', weather: squall });
    expect(state.phase).toBe('hold');
    expect(state.lastRejection).toContain('Go/No-Go');

    state = reduceLaunchCountdown(state, { type: 'RESUME_FROM_HOLD', weather: clear });
    expect(state.phase).toBe('terminal-chilldown');
    expect(state.tMinusSec).toBe(10);

    state = reduceLaunchCountdown(state, {
      type: 'TICK',
      dtSec: 7.5,
      holdDown: {
        chamberPressureRatio: DEFAULT_HOLD_DOWN_LIMITS.minChamberPressureRatio - 0.15,
        thrustRatio: 0.78,
        turbopumpNominal: true,
      },
    });
    expect(state.phase).toBe('pad-abort');
    expect(state.clampsReleased).toBe(false);
    expect(state.enginesCutoff).toBe(true);
    expect(state.vehicleLost).toBe(false);
    expect(state.crewLost).toBe(false);
    expect(state.abortReason).toContain('chamber pressure');

    const afterAbort = reduceLaunchCountdown(state, { type: 'TICK', dtSec: 5 });
    expect(afterAbort).toBe(state);
  });

  it('unlocks Automated Quick-Launch after 1 proven launch while still honoring real weather holds and pad aborts', () => {
    const clear = calmWeatherFixture();
    const fastToT3 = new LaunchCountdownMachine({
      vehicleFamilyId: 'kestrel-1',
      siteId: 'desert',
      epochSec: 50_000,
      intelTier: 'weather-satellite',
      provenLaunchCount: 1,
      weather: clear,
    });
    expect(fastToT3.state.quickLaunchUnlocked).toBe(true);
    fastToT3.fastForward('t-3', clear, { chamberPressureRatio: 1.0, thrustRatio: 1.0 });
    expect(fastToT3.state.phase).toBe('hold-down-ignition');
    expect(fastToT3.state.tMinusSec).toBe(3);
    fastToT3.tick(3.5, clear, { chamberPressureRatio: 1.0, thrustRatio: 1.0 });
    expect(fastToT3.state.phase).toBe('liftoff');

    const fastToLiftoff = new LaunchCountdownMachine({
      vehicleFamilyId: 'kestrel-1',
      siteId: 'cape',
      epochSec: 60_000,
      intelTier: 'weather-satellite',
      provenLaunchCount: 4,
      weather: clear,
    });
    fastToLiftoff.fastForward('liftoff', clear, { chamberPressureRatio: 0.98, thrustRatio: 0.99 });
    expect(fastToLiftoff.state.phase).toBe('liftoff');
    expect(fastToLiftoff.state.clampsReleased).toBe(true);

    const highXw = calmWeatherFixture({ crosswindMS: -15.5, surfaceWindMS: 16 });
    const heldFast = new LaunchCountdownMachine({
      vehicleFamilyId: 'kestrel-1',
      siteId: 'cape',
      epochSec: 60_000,
      intelTier: 'weather-satellite',
      provenLaunchCount: 2,
      weather: highXw,
    });
    heldFast.fastForward('liftoff');
    expect(heldFast.state.phase).toBe('hold');
    expect(heldFast.state.goNoGo.knownHolds.map(h => h.code)).toContain('crosswind-limit');

    const abortedFast = new LaunchCountdownMachine({
      vehicleFamilyId: 'kestrel-1',
      siteId: 'cape',
      epochSec: 60_000,
      intelTier: 'weather-satellite',
      provenLaunchCount: 3,
      weather: clear,
    });
    abortedFast.fastForward('liftoff', clear, { chamberPressureRatio: 0.96, thrustRatio: 0.95, turbopumpNominal: false });
    expect(abortedFast.state.phase).toBe('pad-abort');
    expect(abortedFast.state.clampsReleased).toBe(false);
    expect(abortedFast.state.vehicleLost).toBe(false);
    expect(abortedFast.state.crewLost).toBe(false);
  });

  it('preserves pre-terminal phase on SCRUB and prevents FAST_FORWARD t-3 from rewinding clamp-release', () => {
    const clear = calmWeatherFixture();
    // SCRUB in idle, rollout, and propellant-load must resume to that exact phase (never skip hands-on prep)
    for (const startPhase of ['idle', 'rollout', 'propellant-load'] as const) {
      const m = new LaunchCountdownMachine({
        vehicleFamilyId: 'kestrel-1',
        siteId: 'cape',
        epochSec: 10_000,
        intelTier: 'windsock',
        provenLaunchCount: 0,
        weather: clear,
      });
      if (startPhase === 'rollout' || startPhase === 'propellant-load') m.beginRollout();
      if (startPhase === 'propellant-load') m.completeRollout();
      expect(m.state.phase).toBe(startPhase);
      m.scrub('Range hold');
      expect(m.state.phase).toBe('hold');
      expect(m.state.resumePhase).toBe(startPhase);
      m.resumeFromHold(clear);
      expect(m.state.phase).toBe(startPhase);
    }

    // Once clampsReleased is true (clamp-release), FAST_FORWARD target='t-3' must NOT rewind back to hold-down-ignition
    const clamped = new LaunchCountdownMachine({
      vehicleFamilyId: 'kestrel-1',
      siteId: 'cape',
      epochSec: 10_000,
      intelTier: 'weather-satellite',
      provenLaunchCount: 2,
      weather: clear,
    });
    clamped.fastForward('t-3', clear, { chamberPressureRatio: 0.99, thrustRatio: 0.99 });
    clamped.tick(3, clear, { chamberPressureRatio: 0.99, thrustRatio: 0.99 });
    expect(clamped.state.phase).toBe('clamp-release');
    expect(clamped.state.clampsReleased).toBe(true);
    expect(clamped.state.tMinusSec).toBe(0);

    clamped.fastForward('t-3', clear, { chamberPressureRatio: 0.99, thrustRatio: 0.99 });
    expect(clamped.state.phase).toBe('clamp-release');
    expect(clamped.state.clampsReleased).toBe(true);
    expect(clamped.state.tMinusSec).toBe(0);

    clamped.fastForward('liftoff', clear, { chamberPressureRatio: 0.5, thrustRatio: 0.5 });
    expect(clamped.state.phase).toBe('liftoff');
    expect(clamped.state.clampsReleased).toBe(true);
  });
});
