import { FRONTIER_AIRFIELDS, getFrontierAirfield, type FrontierAirfieldId } from '../data/frontierNetwork.ts';

const DEG = Math.PI / 180;
const HOUR_SEC = 3600;
const T_CHILLDOWN_SEC = 10;
const T_IGNITION_SEC = 3;

export const DEFAULT_WEATHER_SEED = 'aurelia-1951';
export type StormFrontIntensity = 'clear' | 'breezy' | 'storm' | 'severe-squall';
export type WeatherIntelTier = 'windsock' | 'weather-station' | 'weather-satellite';
export interface WeatherIntelSpec {
  readonly tier: WeatherIntelTier; readonly label: string; readonly forecastHorizonHours: number;
  readonly uncertaintyFrac: number; readonly visibleJetShearKm: readonly (10 | 20 | 35)[]; readonly greenRecommendationsEnabled: boolean;
}
export const WEATHER_INTEL_SPECS: Readonly<Record<WeatherIntelTier, WeatherIntelSpec>> = {
  windsock: { tier: 'windsock', label: 'Local Windsock (1951 Baseline)', forecastHorizonHours: 0, uncertaintyFrac: 0.65, visibleJetShearKm: [], greenRecommendationsEnabled: false },
  'weather-station': { tier: 'weather-station', label: 'Frontier Weather Station (24 h Regional)', forecastHorizonHours: 24, uncertaintyFrac: 0.22, visibleJetShearKm: [10], greenRecommendationsEnabled: false },
  'weather-satellite': { tier: 'weather-satellite', label: 'Orbital Weather Satellite Network (72 h Global)', forecastHorizonHours: 72, uncertaintyFrac: 0.06, visibleJetShearKm: [10, 20, 35], greenRecommendationsEnabled: true },
};

export interface WeatherIntelInputs { readonly hasWeatherStation: boolean; readonly weatherSatCount: number; }
export interface RunwayWindComponents { readonly crosswindMS: number; readonly headwindMS: number; }
export interface JetStreamShearSlices { readonly alt10kmMS: number; readonly alt20kmMS: number; readonly alt35kmMS: number; }
export interface ObservedJetStreamShear { readonly alt10kmMS: number | null; readonly alt20kmMS: number | null; readonly alt35kmMS: number | null; }
export interface WeatherSampleOptions { readonly seed?: string; readonly runwayHeadingDeg?: number; }
export interface SurfaceWeatherSnapshot {
  readonly runwayHeadingDeg: number; readonly surfaceWindMS: number; readonly windFromDeg: number;
  readonly crosswindMS: number; readonly headwindMS: number; readonly gustFactor: number; readonly peakGustMS: number;
  readonly cloudCeilingM: number; readonly stormIntensity: StormFrontIntensity; readonly lightningActive: boolean;
}
export interface WorldWeatherSample extends SurfaceWeatherSnapshot {
  readonly siteId: FrontierAirfieldId; readonly epochSec: number; readonly seed: string;
  readonly stormIndex: number; readonly jetStreamShear: JetStreamShearSlices;
}
export interface ObservedWeatherReport extends SurfaceWeatherSnapshot {
  readonly siteId: FrontierAirfieldId; readonly epochSec: number; readonly intelTier: WeatherIntelTier;
  readonly uncertaintyFrac: number; readonly forecastHorizonHours: number; readonly jetStreamShear: ObservedJetStreamShear;
}
export interface LaunchWeatherLimits {
  readonly maxCrosswindMS: number; readonly maxSurfaceWindMS: number; readonly allowStormLaunch?: boolean;
  readonly maxJetShear10kmMS: number; readonly maxJetShear20kmMS: number; readonly maxJetShear35kmMS: number;
}
export const DEFAULT_LAUNCH_WEATHER_LIMITS: LaunchWeatherLimits = {
  maxCrosswindMS: 12.0, maxSurfaceWindMS: 18.0, maxJetShear10kmMS: 45.0, maxJetShear20kmMS: 38.0, maxJetShear35kmMS: 42.0, allowStormLaunch: false,
};
export interface WeatherForecastOptions extends WeatherSampleOptions {
  readonly intelTier: WeatherIntelTier; readonly weatherSatCount?: number;
  readonly stepHours?: number; readonly horizonHours?: number; readonly limits?: Partial<LaunchWeatherLimits>;
}
export interface WeatherForecastSlot extends SurfaceWeatherSnapshot {
  readonly epochSec: number; readonly leadHours: number; readonly uncertaintyFrac: number;
  readonly surfaceWindMinMS: number; readonly surfaceWindMaxMS: number;
  readonly jetStreamShear: ObservedJetStreamShear; readonly greenLaunch: boolean;
}
export interface GreenLaunchSlot {
  readonly startEpochSec: number; readonly endEpochSec: number; readonly durationHours: number;
  readonly maxCrosswindMS: number; readonly maxJetShearMS: number;
}
export interface WeatherForecastReport {
  readonly siteId: FrontierAirfieldId; readonly startEpochSec: number; readonly intelTier: WeatherIntelTier;
  readonly horizonHours: number; readonly uncertaintyFrac: number; readonly current: ObservedWeatherReport;
  readonly slots: readonly WeatherForecastSlot[]; readonly greenLaunchSlots: readonly GreenLaunchSlot[];
}

export type LaunchScrubCode =
  | 'crosswind-limit' | 'surface-wind-limit' | 'lightning-squall-hold' | 'storm-front-hold'
  | 'jet-shear-10km' | 'jet-shear-20km' | 'jet-shear-35km';
export interface LaunchScrubReason { readonly code: LaunchScrubCode; readonly message: string; readonly measured: number; readonly limit: number; }
export interface UnwarnedWeatherRisk { readonly code: 'jet-shear-10km' | 'jet-shear-20km' | 'jet-shear-35km'; readonly actualMS: number; readonly limitMS: number; readonly requiredTier: WeatherIntelTier; }
export interface LaunchGoNoGoEvaluation {
  readonly go: boolean; readonly intelTier: WeatherIntelTier; readonly knownHolds: readonly LaunchScrubReason[];
  readonly unwarnedRisks: readonly UnwarnedWeatherRisk[]; readonly observedShear: ObservedJetStreamShear;
}

export type CountdownPhase =
  | 'idle' | 'rollout' | 'propellant-load' | 'terminal-chilldown'
  | 'hold-down-ignition' | 'clamp-release' | 'liftoff' | 'hold' | 'pad-abort';
export interface HoldDownLimits { readonly minChamberPressureRatio: number; readonly minThrustRatio: number; }
export const DEFAULT_HOLD_DOWN_LIMITS: HoldDownLimits = { minChamberPressureRatio: 0.9, minThrustRatio: 0.92 };
export interface HoldDownTelemetry { readonly chamberPressureRatio: number; readonly thrustRatio: number; readonly turbopumpNominal?: boolean; readonly anomalyCode?: string; }
export interface LaunchCountdownConfig {
  readonly vehicleFamilyId: string; readonly siteId: FrontierAirfieldId; readonly epochSec: number;
  readonly intelTier: WeatherIntelTier; readonly provenLaunchCount: number; readonly seed?: string;
  readonly runwayHeadingDeg?: number; readonly weather?: WorldWeatherSample;
  readonly limits?: Partial<LaunchWeatherLimits>; readonly holdDownLimits?: Partial<HoldDownLimits>;
}
export interface LaunchCountdownState {
  readonly vehicleFamilyId: string; readonly siteId: FrontierAirfieldId; readonly epochSec: number;
  readonly intelTier: WeatherIntelTier; readonly provenLaunchCount: number; readonly quickLaunchUnlocked: boolean;
  readonly phase: CountdownPhase; readonly resumePhase: CountdownPhase | null; readonly tMinusSec: number;
  readonly weather: WorldWeatherSample; readonly limits: LaunchWeatherLimits; readonly holdDownLimits: HoldDownLimits;
  readonly goNoGo: LaunchGoNoGoEvaluation; readonly clampsReleased: boolean; readonly enginesIgnited: boolean;
  readonly enginesCutoff: boolean; readonly holdDownChecksPassed: boolean; readonly vehicleLost: boolean;
  readonly crewLost: boolean; readonly abortReason: string | null; readonly lastRejection: string | null;
  readonly completedPhases: readonly CountdownPhase[];
}
export type LaunchCountdownAction =
  | { readonly type: 'BEGIN_ROLLOUT' }
  | { readonly type: 'COMPLETE_ROLLOUT' }
  | { readonly type: 'COMPLETE_PROPELLANT_LOAD'; readonly weather?: WorldWeatherSample }
  | { readonly type: 'TICK'; readonly dtSec: number; readonly weather?: WorldWeatherSample; readonly holdDown?: HoldDownTelemetry }
  | { readonly type: 'EVALUATE_WEATHER'; readonly weather: WorldWeatherSample }
  | { readonly type: 'RESUME_FROM_HOLD'; readonly weather?: WorldWeatherSample }
  | { readonly type: 'SCRUB'; readonly reason?: string }
  | { readonly type: 'FAST_FORWARD'; readonly target?: 't-3' | 'liftoff'; readonly weather?: WorldWeatherSample; readonly holdDown?: HoldDownTelemetry };

function seededRng(key: string): () => number {
  let s = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) s = Math.imul(s ^ key.charCodeAt(i), 0x01000193);
  s >>>= 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const normDeg = (deg: number): number => ((deg % 360) + 360) % 360;
const resolveLimits = (partial?: Partial<LaunchWeatherLimits>): LaunchWeatherLimits => ({ ...DEFAULT_LAUNCH_WEATHER_LIMITS, ...partial });
const appendPhase = (history: readonly CountdownPhase[], phase: CountdownPhase): readonly CountdownPhase[] =>
  history[history.length - 1] === phase ? history : [...history, phase];

/** Decompose meteorological wind-from vector into signed crosswind (+right) and headwind (+nose). */
export function decomposeRunwayWind(windSpeedMS: number, windFromDeg: number, runwayHeadingDeg: number): RunwayWindComponents {
  if (!Number.isFinite(windSpeedMS) || windSpeedMS < 0 || !Number.isFinite(windFromDeg) || !Number.isFinite(runwayHeadingDeg)) {
    throw new RangeError('Invalid wind or runway heading parameters');
  }
  const relRad = (windFromDeg - runwayHeadingDeg) * DEG;
  return { crosswindMS: windSpeedMS * Math.sin(relRad), headwindMS: windSpeedMS * Math.cos(relRad) };
}

/** Resolve active weather intelligence tier from player-built ground and orbital infrastructure. */
export function resolveWeatherIntelTier(inputs: WeatherIntelInputs): WeatherIntelTier {
  if (Number.isFinite(inputs.weatherSatCount) && inputs.weatherSatCount >= 1) return 'weather-satellite';
  return inputs.hasWeatherStation ? 'weather-station' : 'windsock';
}

export function effectiveIntelUncertainty(tier: WeatherIntelTier, weatherSatCount = 1): number {
  const base = WEATHER_INTEL_SPECS[tier].uncertaintyFrac;
  if (tier !== 'weather-satellite') return base;
  return Math.max(0.025, base / Math.sqrt(Number.isFinite(weatherSatCount) ? Math.max(1, Math.floor(weatherSatCount)) : 1));
}

export function classifyStormIntensity(stormIndex: number): StormFrontIntensity {
  return stormIndex < 0.38 ? 'clear' : stormIndex < 0.65 ? 'breezy' : stormIndex < 0.84 ? 'storm' : 'severe-squall';
}

/** Sample deterministic physical surface weather and 10/20/35 km jet-stream shear for an Aurelia site. */
export function sampleWorldWeather(siteId: FrontierAirfieldId, epochSec: number, options: WeatherSampleOptions = {}): WorldWeatherSample {
  if (!Number.isFinite(epochSec) || epochSec < 0) throw new RangeError('epochSec must be finite and non-negative');
  const airfield = getFrontierAirfield(siteId);
  const runwayHeadingDeg = options.runwayHeadingDeg ?? airfield.runwayHeadingDeg;
  if (!Number.isFinite(runwayHeadingDeg)) throw new RangeError('runwayHeadingDeg must be finite');
  const seed = options.seed ?? DEFAULT_WEATHER_SEED;
  const rng = seededRng(`weather-field/${seed}`);
  const [p1, p2, p3, pj10, pj20, pj35, pv] = Array.from({ length: 7 }, () => rng() * Math.PI * 2) as [number, number, number, number, number, number, number];
  const hours = epochSec / HOUR_SEC, lonW = airfield.lonDeg * 0.095, latW = airfield.latDeg * 0.14;
  const synoptic =
    0.48 * Math.sin((2 * Math.PI * hours) / 53 + lonW - latW * 0.6 + p1) +
    0.34 * Math.sin((2 * Math.PI * hours) / 19.5 + lonW * 1.4 + latW * 0.5 + p2) +
    0.18 * Math.sin((2 * Math.PI * hours) / 127 - lonW * 0.5 + latW + p3);
  const arid = airfield.surface === 'hardpan' || airfield.surface === 'gravel';
  const stormIndex = clamp(0.5 + 0.5 * synoptic + (arid ? -0.04 : 0.025), 0, 1);
  const stormIntensity = classifyStormIntensity(stormIndex);
  const diurnal = Math.sin((2 * Math.PI * (hours + airfield.lonDeg / 15)) / 24);
  const surfaceWindMS = Math.max(0.5, airfield.prevailingWindMS * (0.35 + 1.15 * stormIndex + 0.95 * stormIndex * stormIndex + 0.12 * diurnal));
  const windFromDeg = normDeg(airfield.prevailingWindFromDeg + 55 * Math.sin((2 * Math.PI * hours) / 41 + lonW + pv) + 18 * diurnal + 24 * (stormIndex - 0.5));
  const { crosswindMS, headwindMS } = decomposeRunwayWind(surfaceWindMS, windFromDeg, runwayHeadingDeg);
  const gustFactor = Number((1.05 + 0.8 * stormIndex * stormIndex).toFixed(3));
  const cloudCeilingM = Math.round(clamp(8800 * Math.pow(1 - stormIndex, 1.55) + 160 + (arid ? 750 : 0) * (1 - stormIndex), 150, 9500));
  const latF = clamp(airfield.latDeg / 30, 0.8, 1.25);
  return {
    siteId, epochSec, seed, runwayHeadingDeg, surfaceWindMS, windFromDeg, crosswindMS, headwindMS,
    gustFactor, peakGustMS: surfaceWindMS * gustFactor, cloudCeilingM, stormIndex, stormIntensity,
    lightningActive: stormIntensity === 'severe-squall',
    jetStreamShear: {
      alt10kmMS: Math.max(6, (25 + 18 * stormIndex + 16 * Math.sin((2 * Math.PI * hours) / 37 + lonW * 0.7 + pj10)) * latF),
      alt20kmMS: Math.max(4, (16 + 10 * stormIndex + 16 * Math.sin((2 * Math.PI * hours) / 61 - lonW * 0.6 + pj20)) * latF),
      alt35kmMS: Math.max(5, (20 + 6 * stormIndex + 20 * Math.sin((2 * Math.PI * hours) / 89 + latW * 0.9 + pj35)) * latF),
    },
  };
}

export const observeJetStreamShear = (shear: JetStreamShearSlices, intelTier: WeatherIntelTier): ObservedJetStreamShear => ({
  alt10kmMS: intelTier === 'windsock' ? null : shear.alt10kmMS,
  alt20kmMS: intelTier === 'weather-satellite' ? shear.alt20kmMS : null,
  alt35kmMS: intelTier === 'weather-satellite' ? shear.alt35kmMS : null,
});

export const observeWeatherForIntel = (sample: WorldWeatherSample, intelTier: WeatherIntelTier, weatherSatCount = 1): ObservedWeatherReport => ({
  siteId: sample.siteId, epochSec: sample.epochSec, intelTier, uncertaintyFrac: effectiveIntelUncertainty(intelTier, weatherSatCount),
  forecastHorizonHours: WEATHER_INTEL_SPECS[intelTier].forecastHorizonHours, runwayHeadingDeg: sample.runwayHeadingDeg,
  surfaceWindMS: sample.surfaceWindMS, windFromDeg: sample.windFromDeg, crosswindMS: sample.crosswindMS, headwindMS: sample.headwindMS,
  gustFactor: sample.gustFactor, peakGustMS: sample.peakGustMS, cloudCeilingM: sample.cloudCeilingM,
  stormIntensity: sample.stormIntensity, lightningActive: sample.lightningActive, jetStreamShear: observeJetStreamShear(sample.jetStreamShear, intelTier),
});

/** Forecast regional/global weather across the active intel horizon, recommending green slots when satellites exist. */
export function forecastWeatherWindow(siteId: FrontierAirfieldId, startEpochSec: number, options: WeatherForecastOptions): WeatherForecastReport {
  const spec = WEATHER_INTEL_SPECS[options.intelTier];
  const stepHours = options.stepHours ?? 3;
  if (!Number.isFinite(stepHours) || stepHours <= 0) throw new RangeError('stepHours must be positive');
  const horizonHours = options.horizonHours === undefined ? spec.forecastHorizonHours : clamp(options.horizonHours, 0, spec.forecastHorizonHours);
  const uncertaintyFrac = effectiveIntelUncertainty(options.intelTier, options.weatherSatCount ?? 1);
  const limits = resolveLimits(options.limits);
  const current = observeWeatherForIntel(sampleWorldWeather(siteId, startEpochSec, options), options.intelTier, options.weatherSatCount ?? 1);
  if (horizonHours <= 0) return { siteId, startEpochSec, intelTier: options.intelTier, horizonHours: 0, uncertaintyFrac, current, slots: [], greenLaunchSlots: [] };

  const slots: WeatherForecastSlot[] = [];
  for (let i = 0, stepCount = Math.floor(horizonHours / stepHours); i <= stepCount; i++) {
    const leadHours = i * stepHours, epochSec = startEpochSec + leadHours * HOUR_SEC;
    const truth = sampleWorldWeather(siteId, epochSec, options);
    const slotUnc = leadHours === 0 ? 0 : uncertaintyFrac * (0.25 + 0.75 * clamp(leadHours / horizonHours, 0, 1));
    const errRng = seededRng(`fcst/${truth.seed}/${siteId}/${Math.round(epochSec)}/${options.intelTier}`);
    const surfaceWindMS = Math.max(0, truth.surfaceWindMS * (1 + (errRng() - 0.5) * slotUnc));
    const windFromDeg = normDeg(truth.windFromDeg + (errRng() - 0.5) * 40 * slotUnc);
    const { crosswindMS, headwindMS } = decomposeRunwayWind(surfaceWindMS, windFromDeg, truth.runwayHeadingDeg);
    const jetStreamShear = observeJetStreamShear(truth.jetStreamShear, options.intelTier);
    const greenLaunch = spec.greenRecommendationsEnabled && !truth.lightningActive && (limits.allowStormLaunch || truth.stormIntensity !== 'storm')
      && Math.abs(crosswindMS) * (1 + slotUnc) <= limits.maxCrosswindMS && surfaceWindMS * (1 + slotUnc) <= limits.maxSurfaceWindMS
      && (jetStreamShear.alt10kmMS ?? 0) <= limits.maxJetShear10kmMS && (jetStreamShear.alt20kmMS ?? 0) <= limits.maxJetShear20kmMS && (jetStreamShear.alt35kmMS ?? 0) <= limits.maxJetShear35kmMS;
    slots.push({
      epochSec, leadHours, uncertaintyFrac: slotUnc, runwayHeadingDeg: truth.runwayHeadingDeg, surfaceWindMS,
      surfaceWindMinMS: Math.max(0, surfaceWindMS * (1 - slotUnc)), surfaceWindMaxMS: surfaceWindMS * (1 + slotUnc),
      windFromDeg, crosswindMS, headwindMS, gustFactor: truth.gustFactor, peakGustMS: surfaceWindMS * truth.gustFactor,
      cloudCeilingM: truth.cloudCeilingM, stormIntensity: truth.stormIntensity, lightningActive: truth.lightningActive, jetStreamShear, greenLaunch,
    });
  }

  const greenLaunchSlots: GreenLaunchSlot[] = [];
  if (spec.greenRecommendationsEnabled) {
    for (let i = 0; i < slots.length; ) {
      if (!slots[i]!.greenLaunch) { i++; continue; }
      const startSlot = slots[i]!;
      let endSlot = startSlot, maxXw = 0, maxShear = 0;
      while (i < slots.length && slots[i]!.greenLaunch) {
        endSlot = slots[i]!;
        maxXw = Math.max(maxXw, Math.abs(endSlot.crosswindMS));
        maxShear = Math.max(maxShear, endSlot.jetStreamShear.alt10kmMS ?? 0, endSlot.jetStreamShear.alt20kmMS ?? 0, endSlot.jetStreamShear.alt35kmMS ?? 0);
        i++;
      }
      greenLaunchSlots.push({ startEpochSec: startSlot.epochSec, endEpochSec: endSlot.epochSec + stepHours * HOUR_SEC, durationHours: (endSlot.epochSec - startSlot.epochSec) / HOUR_SEC + stepHours, maxCrosswindMS: maxXw, maxJetShearMS: maxShear });
    }
  }
  return { siteId, startEpochSec, intelTier: options.intelTier, horizonHours, uncertaintyFrac, current, slots, greenLaunchSlots };
}

/** Evaluate Launch Director Go / No-Go weather constraints, separating observable holds from unwarned upper-level risks. */
export function evaluateLaunchGoNoGo(weather: WorldWeatherSample, intelTier: WeatherIntelTier, limitsInput?: Partial<LaunchWeatherLimits>): LaunchGoNoGoEvaluation {
  const limits = resolveLimits(limitsInput), knownHolds: LaunchScrubReason[] = [], unwarnedRisks: UnwarnedWeatherRisk[] = [];
  const observedShear = observeJetStreamShear(weather.jetStreamShear, intelTier), absXw = Math.abs(weather.crosswindMS);
  if (absXw > limits.maxCrosswindMS) knownHolds.push({ code: 'crosswind-limit', message: `Surface crosswind ${absXw.toFixed(1)} m/s exceeds ${limits.maxCrosswindMS.toFixed(1)} m/s limit.`, measured: absXw, limit: limits.maxCrosswindMS });
  if (weather.surfaceWindMS > limits.maxSurfaceWindMS) knownHolds.push({ code: 'surface-wind-limit', message: `Surface wind ${weather.surfaceWindMS.toFixed(1)} m/s exceeds ${limits.maxSurfaceWindMS.toFixed(1)} m/s limit.`, measured: weather.surfaceWindMS, limit: limits.maxSurfaceWindMS });
  if (weather.lightningActive || weather.stormIntensity === 'severe-squall') knownHolds.push({ code: 'lightning-squall-hold', message: `Severe squall lightning hold active at ${FRONTIER_AIRFIELDS[weather.siteId].name}.`, measured: weather.stormIndex, limit: 0.84 });
  else if (!limits.allowStormLaunch && weather.stormIntensity === 'storm') knownHolds.push({ code: 'storm-front-hold', message: `Storm front hold active at ${FRONTIER_AIRFIELDS[weather.siteId].name}.`, measured: weather.stormIndex, limit: 0.65 });

  const checks: readonly [UnwarnedWeatherRisk['code'], number, number | null, number, WeatherIntelTier, string][] = [
    ['jet-shear-10km', weather.jetStreamShear.alt10kmMS, observedShear.alt10kmMS, limits.maxJetShear10kmMS, 'weather-station', '10 km'],
    ['jet-shear-20km', weather.jetStreamShear.alt20kmMS, observedShear.alt20kmMS, limits.maxJetShear20kmMS, 'weather-satellite', '20 km'],
    ['jet-shear-35km', weather.jetStreamShear.alt35kmMS, observedShear.alt35kmMS, limits.maxJetShear35kmMS, 'weather-satellite', '35 km'],
  ];
  for (const [code, actual, observed, limit, requiredTier, label] of checks) {
    if (actual <= limit) continue;
    if (observed !== null) knownHolds.push({ code, message: `${label} jet-stream shear ${actual.toFixed(1)} m/s exceeds ${limit.toFixed(1)} m/s limit.`, measured: actual, limit });
    else unwarnedRisks.push({ code, actualMS: actual, limitMS: limit, requiredTier });
  }
  return { go: knownHolds.length === 0, intelTier, knownHolds, unwarnedRisks, observedShear };
}

function checkHoldDownFailure(t: HoldDownTelemetry | undefined, lim: HoldDownLimits): string | null {
  if (!t) return null;
  if (t.turbopumpNominal === false) return t.anomalyCode ?? 'Pad hold-down abort: turbopump off-nominal during startup.';
  if (!Number.isFinite(t.chamberPressureRatio) || t.chamberPressureRatio < lim.minChamberPressureRatio) return t.anomalyCode ?? `Pad hold-down abort: chamber pressure ${(t.chamberPressureRatio * 100).toFixed(0)}% below ${(lim.minChamberPressureRatio * 100).toFixed(0)}% threshold.`;
  if (!Number.isFinite(t.thrustRatio) || t.thrustRatio < lim.minThrustRatio) return t.anomalyCode ?? `Pad hold-down abort: startup thrust ${(t.thrustRatio * 100).toFixed(0)}% below ${(lim.minThrustRatio * 100).toFixed(0)}% threshold.`;
  return null;
}

const triggerPadAbort = (s: LaunchCountdownState, reason: string): LaunchCountdownState => ({
  ...s, phase: 'pad-abort', clampsReleased: false, enginesIgnited: false, enginesCutoff: true,
  holdDownChecksPassed: false, vehicleLost: false, crewLost: false, abortReason: reason, lastRejection: null, completedPhases: appendPhase(s.completedPhases, 'pad-abort'),
});
const enterWeatherHold = (s: LaunchCountdownState, weather: WorldWeatherSample, goNoGo: LaunchGoNoGoEvaluation, resumePhase: CountdownPhase, trail = s.completedPhases): LaunchCountdownState => ({
  ...s, weather, goNoGo, phase: 'hold', resumePhase, tMinusSec: T_CHILLDOWN_SEC, lastRejection: null, completedPhases: appendPhase(trail, 'hold'),
});
function finishFromIgnition(s: LaunchCountdownState, target: 't-3' | 'liftoff', holdDown: HoldDownTelemetry | undefined): LaunchCountdownState {
  const abortMsg = checkHoldDownFailure(holdDown, s.holdDownLimits);
  if (abortMsg) return triggerPadAbort(s, abortMsg);
  if (target === 't-3') return { ...s, phase: 'hold-down-ignition', tMinusSec: T_IGNITION_SEC, enginesIgnited: true, holdDownChecksPassed: true, lastRejection: null };
  return { ...s, phase: 'liftoff', tMinusSec: 0, clampsReleased: true, enginesIgnited: true, holdDownChecksPassed: true, lastRejection: null, completedPhases: appendPhase(appendPhase(s.completedPhases, 'clamp-release'), 'liftoff') };
}

export function createLaunchCountdownState(config: LaunchCountdownConfig): LaunchCountdownState {
  if (!config.vehicleFamilyId.trim()) throw new RangeError('vehicleFamilyId is required');
  if (!Number.isFinite(config.provenLaunchCount) || config.provenLaunchCount < 0) throw new RangeError('provenLaunchCount must be non-negative');
  const weather = config.weather ?? sampleWorldWeather(config.siteId, config.epochSec, { seed: config.seed, runwayHeadingDeg: config.runwayHeadingDeg });
  const limits = resolveLimits(config.limits), holdDownLimits: HoldDownLimits = { ...DEFAULT_HOLD_DOWN_LIMITS, ...config.holdDownLimits };
  return {
    vehicleFamilyId: config.vehicleFamilyId.trim(), siteId: config.siteId, epochSec: config.epochSec, intelTier: config.intelTier,
    provenLaunchCount: Math.floor(config.provenLaunchCount), quickLaunchUnlocked: config.provenLaunchCount >= 1, phase: 'idle',
    resumePhase: null, tMinusSec: T_CHILLDOWN_SEC, weather, limits, holdDownLimits, goNoGo: evaluateLaunchGoNoGo(weather, config.intelTier, limits),
    clampsReleased: false, enginesIgnited: false, enginesCutoff: false, holdDownChecksPassed: false,
    vehicleLost: false, crewLost: false, abortReason: null, lastRejection: null, completedPhases: ['idle'],
  };
}

/** Pure Launch Director countdown reducer enforcing Ruling 12 (hands-on first, then quick-launch) and safe hold-down aborts. */
export function reduceLaunchCountdown(state: LaunchCountdownState, action: LaunchCountdownAction): LaunchCountdownState {
  if (state.phase === 'liftoff' || state.phase === 'pad-abort') return state;
  switch (action.type) {
    case 'BEGIN_ROLLOUT':
      return state.phase === 'idle' ? { ...state, phase: 'rollout', lastRejection: null, completedPhases: appendPhase(state.completedPhases, 'rollout') } : { ...state, lastRejection: 'Rollout can only begin from idle.' };
    case 'COMPLETE_ROLLOUT':
      return state.phase === 'rollout' ? { ...state, phase: 'propellant-load', lastRejection: null, completedPhases: appendPhase(state.completedPhases, 'propellant-load') } : { ...state, lastRejection: 'Must complete rollout from rollout phase.' };
    case 'COMPLETE_PROPELLANT_LOAD': {
      if (state.phase !== 'propellant-load') return { ...state, lastRejection: 'Propellant load must follow rollout.' };
      const weather = action.weather ?? state.weather, goNoGo = evaluateLaunchGoNoGo(weather, state.intelTier, state.limits);
      return goNoGo.go ? { ...state, weather, goNoGo, phase: 'terminal-chilldown', resumePhase: null, tMinusSec: T_CHILLDOWN_SEC, lastRejection: null, completedPhases: appendPhase(state.completedPhases, 'terminal-chilldown') } : enterWeatherHold(state, weather, goNoGo, 'terminal-chilldown');
    }
    case 'EVALUATE_WEATHER': {
      const goNoGo = evaluateLaunchGoNoGo(action.weather, state.intelTier, state.limits);
      return !goNoGo.go && (state.phase === 'terminal-chilldown' || state.phase === 'propellant-load') ? enterWeatherHold(state, action.weather, goNoGo, state.phase) : { ...state, weather: action.weather, goNoGo, lastRejection: null };
    }
    case 'RESUME_FROM_HOLD': {
      if (state.phase !== 'hold') return { ...state, lastRejection: 'Countdown is not currently in hold.' };
      const weather = action.weather ?? state.weather, goNoGo = evaluateLaunchGoNoGo(weather, state.intelTier, state.limits);
      if (!goNoGo.go) return { ...state, weather, goNoGo, lastRejection: 'Cannot resume while weather Go/No-Go holds remain active.' };
      const nextPhase = state.resumePhase ?? 'terminal-chilldown';
      return { ...state, weather, goNoGo, phase: nextPhase, resumePhase: null, tMinusSec: T_CHILLDOWN_SEC, lastRejection: null, completedPhases: appendPhase(state.completedPhases, nextPhase) };
    }
    case 'SCRUB': {
      if (state.clampsReleased) return state;
      const resumePhase: CountdownPhase | null = state.phase === 'hold'
        ? state.resumePhase
        : state.phase === 'idle' || state.phase === 'rollout' || state.phase === 'propellant-load'
          ? state.phase : 'terminal-chilldown';
      return { ...state, phase: 'hold', resumePhase, enginesIgnited: false, enginesCutoff: state.enginesIgnited ? true : state.enginesCutoff, tMinusSec: T_CHILLDOWN_SEC, abortReason: action.reason ?? 'Manual Launch Director scrub hold.', lastRejection: null, completedPhases: appendPhase(state.completedPhases, 'hold') };
    }
    case 'FAST_FORWARD': {
      if (!state.quickLaunchUnlocked) return { ...state, lastRejection: 'Automated Quick-Launch requires at least 1 proven launch of this vehicle family.' };
      const target = action.target ?? 't-3';
      if (state.clampsReleased || state.phase === 'clamp-release') {
        return target === 't-3' ? state : { ...state, phase: 'liftoff', tMinusSec: 0, clampsReleased: true, enginesIgnited: true, holdDownChecksPassed: true, lastRejection: null, completedPhases: appendPhase(state.completedPhases, 'liftoff') };
      }
      if (state.phase === 'hold-down-ignition') return finishFromIgnition(state, target, action.holdDown);
      const weather = action.weather ?? state.weather, goNoGo = evaluateLaunchGoNoGo(weather, state.intelTier, state.limits);
      const trail: CountdownPhase[] = [...state.completedPhases];
      for (const p of ['rollout', 'propellant-load'] as const) if (!trail.includes(p)) trail.push(p);
      if (!goNoGo.go) return enterWeatherHold(state, weather, goNoGo, 'terminal-chilldown', trail);
      if (!trail.includes('terminal-chilldown')) trail.push('terminal-chilldown');
      return finishFromIgnition({ ...state, weather, goNoGo, tMinusSec: T_IGNITION_SEC, completedPhases: appendPhase(trail, 'hold-down-ignition') }, target, action.holdDown);
    }
    case 'TICK': {
      if (!Number.isFinite(action.dtSec) || action.dtSec < 0) throw new RangeError('dtSec must be finite and non-negative');
      const next = action.weather ? { ...state, weather: action.weather, goNoGo: evaluateLaunchGoNoGo(action.weather, state.intelTier, state.limits) } : state;
      if (next.phase === 'terminal-chilldown') {
        if (!next.goNoGo.go) return enterWeatherHold(next, next.weather, next.goNoGo, 'terminal-chilldown');
        const rem = next.tMinusSec - action.dtSec;
        if (rem > T_IGNITION_SEC) return { ...next, tMinusSec: rem, epochSec: next.epochSec + action.dtSec, lastRejection: null };
        const ignited: LaunchCountdownState = { ...next, phase: 'hold-down-ignition', tMinusSec: T_IGNITION_SEC, epochSec: next.epochSec + (next.tMinusSec - T_IGNITION_SEC), enginesIgnited: true, completedPhases: appendPhase(next.completedPhases, 'hold-down-ignition') };
        const abortMsg = checkHoldDownFailure(action.holdDown, ignited.holdDownLimits);
        if (abortMsg) return triggerPadAbort(ignited, abortMsg);
        const overshoot = T_IGNITION_SEC - rem;
        return overshoot > 0 ? reduceLaunchCountdown({ ...ignited, holdDownChecksPassed: true }, { type: 'TICK', dtSec: overshoot, holdDown: action.holdDown }) : { ...ignited, holdDownChecksPassed: true };
      }
      if (next.phase === 'hold-down-ignition') {
        const abortMsg = checkHoldDownFailure(action.holdDown, next.holdDownLimits);
        if (abortMsg) return triggerPadAbort(next, abortMsg);
        const rem = next.tMinusSec - action.dtSec;
        if (rem > 0) return { ...next, tMinusSec: rem, epochSec: next.epochSec + action.dtSec, holdDownChecksPassed: true, lastRejection: null };
        const clamped: LaunchCountdownState = { ...next, phase: 'clamp-release', tMinusSec: 0, epochSec: next.epochSec + next.tMinusSec, clampsReleased: true, holdDownChecksPassed: true, completedPhases: appendPhase(next.completedPhases, 'clamp-release') };
        return rem < 0 ? { ...clamped, phase: 'liftoff', epochSec: next.epochSec + action.dtSec, completedPhases: appendPhase(clamped.completedPhases, 'liftoff') } : clamped;
      }
      return next.phase === 'clamp-release' && action.dtSec > 0 ? { ...next, phase: 'liftoff', epochSec: next.epochSec + action.dtSec, completedPhases: appendPhase(next.completedPhases, 'liftoff') } : next;
    }
  }
}

export class LaunchCountdownMachine {
  private currentState: LaunchCountdownState;
  constructor(config: LaunchCountdownConfig) { this.currentState = createLaunchCountdownState(config); }
  get state(): LaunchCountdownState { return this.currentState; }
  dispatch(action: LaunchCountdownAction): LaunchCountdownState { return (this.currentState = reduceLaunchCountdown(this.currentState, action)); }
  beginRollout(): LaunchCountdownState { return this.dispatch({ type: 'BEGIN_ROLLOUT' }); }
  completeRollout(): LaunchCountdownState { return this.dispatch({ type: 'COMPLETE_ROLLOUT' }); }
  completePropellantLoad(weather?: WorldWeatherSample): LaunchCountdownState { return this.dispatch({ type: 'COMPLETE_PROPELLANT_LOAD', weather }); }
  tick(dtSec: number, weather?: WorldWeatherSample, holdDown?: HoldDownTelemetry): LaunchCountdownState { return this.dispatch({ type: 'TICK', dtSec, weather, holdDown }); }
  resumeFromHold(weather?: WorldWeatherSample): LaunchCountdownState { return this.dispatch({ type: 'RESUME_FROM_HOLD', weather }); }
  scrub(reason?: string): LaunchCountdownState { return this.dispatch({ type: 'SCRUB', reason }); }
  fastForward(target: 't-3' | 'liftoff' = 't-3', weather?: WorldWeatherSample, holdDown?: HoldDownTelemetry): LaunchCountdownState { return this.dispatch({ type: 'FAST_FORWARD', target, weather, holdDown }); }
}
