import type { VesselBlueprint } from '../../contracts/hardware.ts';
import type { AeroForcesResult, AeroStateInput, FlightPhase, IAeroSolver } from '../../contracts/sim.ts';
import type {
  AtmosphereSample, BodyId, CelestialBodyDef, IWorldQuery, LaunchSiteDef, SiteId, TerrainSample,
} from '../../contracts/world.ts';
import {
  classifyRegimeStatus, computeSimPerturbations, SCIENCE_REGIME_META,
  type KnowledgeState, type RegimeStatus, type ScienceRegimeId,
  type SimPerturbationEnvelope, type SimPerturbationSet,
} from '../../program/simFidelity.ts';
import { compileAeroModel, FarAeroSolver, scenarioCommand, SimWorld, WorldQuery } from '../../sim/index.ts';

export interface SimTrackSample {
  readonly timeSec: number;
  readonly altitudeM: number;
  readonly velocityMS: number;
  readonly mach: number;
  readonly dynamicPressurePa: number;
  readonly heatingWM2: number;
}

export interface SimEnvelopeTrack {
  readonly label: 'nominal' | 'optimistic' | 'pessimistic';
  readonly samples: readonly SimTrackSample[];
  readonly apogeeM: number;
  readonly peakVelocityMS: number;
  readonly peakMach: number;
  readonly peakDynamicPressurePa: number;
  readonly peakHeatingWM2: number;
  readonly reachedKarmanLine: boolean;
  readonly finalPhase: FlightPhase;
  readonly durationSec: number;
}

export interface ConfidenceBand {
  readonly min: number;
  readonly nominal: number;
  readonly max: number;
  readonly spread: number;
  readonly spreadPct: number;
}

export type SimOutcomeVerdict = 'NOMINAL' | 'MARGINAL' | 'HIGH UNCERTAINTY' | 'LIKELY FAILURE';

export interface DominantUncertaintySource {
  readonly regimeId: ScienceRegimeId;
  readonly name: string;
  readonly uncertaintyPct: number;
  readonly contributionPct: number;
  readonly status: RegimeStatus;
  readonly advice: string;
}

export interface BlueprintSimReport {
  readonly blueprintId: VesselBlueprint['id'];
  readonly blueprintName: string;
  readonly siteId: SiteId;
  readonly nominal: SimEnvelopeTrack;
  readonly optimistic: SimEnvelopeTrack;
  readonly pessimistic: SimEnvelopeTrack;
  readonly perturbations: SimPerturbationSet;
  readonly apogeeBand: ConfidenceBand;
  readonly minApogeeM: number;
  readonly maxApogeeM: number;
  readonly peakQBand: ConfidenceBand;
  readonly peakHeatingBand: ConfidenceBand;
  readonly dominantUncertaintySources: readonly DominantUncertaintySource[];
  readonly verdict: SimOutcomeVerdict;
  readonly recommendation: string;
}

export interface BlueprintSimOptions {
  readonly maxDurationSec?: number;
  readonly controlDtSec?: number;
  readonly sampleIntervalSec?: number;
}

const KARMAN_LINE_M = 100_000;

function smoothstep(lo: number, hi: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - lo) / (hi - lo)));
  return t * t * (3 - 2 * t);
}

/** Wraps WorldQuery to apply altitude-regime atmosphere uncertainty cleanly inside SimWorld. */
export class PerturbedWorldQuery implements IWorldQuery {
  private readonly base: IWorldQuery;
  private readonly lowerScale: number;
  private readonly upperScale: number;

  constructor(
    envelope: Pick<SimPerturbationEnvelope, 'lowerAtmoDensityScale' | 'upperAtmoDensityScale'>,
    base: IWorldQuery = new WorldQuery(),
  ) {
    this.base = base;
    this.lowerScale = envelope.lowerAtmoDensityScale;
    this.upperScale = envelope.upperAtmoDensityScale;
  }

  getBody(bodyId: BodyId): CelestialBodyDef { return this.base.getBody(bodyId); }
  getLaunchSite(siteId: SiteId): LaunchSiteDef { return this.base.getLaunchSite(siteId); }
  sampleTerrain(bodyId: BodyId, latRad: number, lonRad: number): TerrainSample {
    return this.base.sampleTerrain(bodyId, latRad, lonRad);
  }

  sampleAtmosphere(bodyId: BodyId, altM: number): AtmosphereSample {
    const sample = this.base.sampleAtmosphere(bodyId, altM);
    if (bodyId !== 'earth' || sample.densityKgM3 <= 0) return sample;
    const blend = smoothstep(28_000, 42_000, altM);
    const scale = this.lowerScale + (this.upperScale - this.lowerScale) * blend;
    return { ...sample, densityKgM3: sample.densityKgM3 * scale, pressurePa: sample.pressurePa * scale };
  }

  getBodyPositionEci(bodyId: BodyId, epochSec: number): [number, number, number] {
    return this.base.getBodyPositionEci(bodyId, epochSec);
  }

  computeGravityAccel(posEciM: readonly [number, number, number], epochSec: number): [number, number, number] {
    return this.base.computeGravityAccel(posEciM, epochSec);
  }
}

/** Wraps FarAeroSolver to apply drag, transonic wave-drag, and stagnation heating uncertainty. */
export class PerturbedAeroSolver implements IAeroSolver {
  private readonly base: IAeroSolver;
  private readonly dragScale: number;
  private readonly waveDragScale: number;
  private readonly heatingScale: number;

  constructor(blueprint: VesselBlueprint, envelope: SimPerturbationEnvelope) {
    this.base = new FarAeroSolver(compileAeroModel(blueprint));
    this.dragScale = envelope.dragScale;
    this.waveDragScale = envelope.waveDragScale;
    this.heatingScale = envelope.heatingScale;
  }

  computeAero(input: AeroStateInput): AeroForcesResult {
    const raw = this.base.computeAero(input);
    const cdParasitic = raw.cdParasitic * this.dragScale;
    const cdInduced = raw.cdInduced * this.dragScale;
    const cdWave = raw.cdWave * this.waveDragScale;
    const cd = cdParasitic + cdInduced + cdWave;
    const dragRatio = raw.cd > 1e-9 ? cd / raw.cd : this.dragScale;
    return {
      ...raw,
      dragN: raw.dragN * dragRatio,
      cd, cdParasitic, cdInduced, cdWave,
      stagnationHeatFluxWM2: raw.stagnationHeatFluxWM2 * this.heatingScale,
    };
  }
}

function perturbBlueprintPropulsion(blueprint: VesselBlueprint, thrustScale: number): VesselBlueprint {
  if (Math.abs(thrustScale - 1) < 1e-6) return blueprint;
  return {
    ...blueprint,
    parts: blueprint.parts.map((part) => (!part.engine ? part : {
      ...part,
      engine: {
        ...part.engine,
        maxThrustVacN: part.engine.maxThrustVacN * thrustScale,
        maxThrustSLN: part.engine.maxThrustSLN * thrustScale,
        ispVacS: part.engine.ispVacS * thrustScale,
        ispSLS: part.engine.ispSLS * thrustScale,
      },
    })),
  };
}

/** For air-breathing jets, denser cool air improves climb/thrust whereas thinner hot air degrades it. */
function alignAtmoEnvelopeForCraft(
  blueprint: VesselBlueprint,
  envelope: SimPerturbationEnvelope,
): SimPerturbationEnvelope {
  const isJet = blueprint.parts.some((p) => p.engine?.kind === 'jet');
  if (!isJet) return envelope;
  const invertedLower = Math.max(0.6, 2 - envelope.lowerAtmoDensityScale);
  return { ...envelope, lowerAtmoDensityScale: invertedLower };
}

function runEnvelope(
  label: SimEnvelopeTrack['label'],
  blueprint: VesselBlueprint,
  siteId: SiteId,
  rawEnvelope: SimPerturbationEnvelope,
  options: Required<BlueprintSimOptions>,
): SimEnvelopeTrack {
  const envelope = alignAtmoEnvelopeForCraft(blueprint, rawEnvelope);
  const perturbedBlueprint = perturbBlueprintPropulsion(blueprint, envelope.thrustScale);
  const sim = new SimWorld({
    craftId: blueprint.id,
    blueprint: perturbedBlueprint,
    siteId,
    worldQuery: new PerturbedWorldQuery(envelope),
    aeroSolver: new PerturbedAeroSolver(perturbedBlueprint, envelope),
  });

  const isRocket = blueprint.initialOrientation === 'vertical-pad';
  const samples: SimTrackSample[] = [];
  let apogeeM = 0;
  let peakVelocityMS = 0;
  let peakMach = 0;
  let peakDynamicPressurePa = 0;
  let peakHeatingWM2 = 0;
  let nextSampleSec = 0;
  let apogeeReachedAtSec: number | null = null;

  const recordPoint = (snap: ReturnType<SimWorld['getSnapshot']>) => {
    samples.push({
      timeSec: Math.round(snap.simTimeSec * 10) / 10,
      altitudeM: snap.altitudeM,
      velocityMS: snap.surfaceSpeedMS,
      mach: snap.mach,
      dynamicPressurePa: snap.dynamicPressurePa,
      heatingWM2: snap.stagnationHeatFluxWM2,
    });
  };

  let snap = sim.getSnapshot();
  recordPoint(snap);
  nextSampleSec = options.sampleIntervalSec;

  const totalSteps = Math.ceil(options.maxDurationSec / options.controlDtSec);
  for (let step = 0; step < totalSteps; step++) {
    sim.applyCommand(scenarioCommand(snap));
    sim.step(options.controlDtSec);
    snap = sim.getSnapshot();

    if (snap.altitudeM > apogeeM) apogeeM = snap.altitudeM;
    if (snap.surfaceSpeedMS > peakVelocityMS) peakVelocityMS = snap.surfaceSpeedMS;
    if (snap.mach > peakMach) peakMach = snap.mach;
    if (snap.dynamicPressurePa > peakDynamicPressurePa) peakDynamicPressurePa = snap.dynamicPressurePa;
    if (snap.stagnationHeatFluxWM2 > peakHeatingWM2) peakHeatingWM2 = snap.stagnationHeatFluxWM2;

    if (snap.simTimeSec + 1e-6 >= nextSampleSec) {
      recordPoint(snap);
      nextSampleSec += options.sampleIntervalSec;
    }
    if (isRocket && snap.simTimeSec > 15 && snap.verticalSpeedMS < 0 && apogeeReachedAtSec === null) {
      apogeeReachedAtSec = snap.simTimeSec;
    }
    if (isRocket && apogeeReachedAtSec !== null && snap.simTimeSec - apogeeReachedAtSec >= 40) break;
    if (snap.simTimeSec > 20 && snap.onGround && apogeeM > 200) break;
  }

  const last = samples[samples.length - 1];
  if (!last || Math.abs(last.timeSec - snap.simTimeSec) > 0.25) recordPoint(snap);

  return {
    label, samples, apogeeM, peakVelocityMS, peakMach, peakDynamicPressurePa, peakHeatingWM2,
    reachedKarmanLine: apogeeM >= KARMAN_LINE_M, finalPhase: snap.phase, durationSec: snap.simTimeSec,
  };
}

function buildBand(nominal: number, optimistic: number, pessimistic: number): ConfidenceBand {
  const min = Math.min(nominal, optimistic, pessimistic);
  const max = Math.max(nominal, optimistic, pessimistic);
  const spread = max - min;
  const spreadPct = nominal > 1e-6 ? Math.round((spread / nominal) * 1000) / 10 : 0;
  return { min, nominal, max, spread, spreadPct };
}

function evaluateVerdict(
  blueprint: VesselBlueprint,
  nominal: SimEnvelopeTrack,
  optimistic: SimEnvelopeTrack,
  pessimistic: SimEnvelopeTrack,
  apogeeBand: ConfidenceBand,
  peakQBand: ConfidenceBand,
  peakHeatingBand: ConfidenceBand,
  dominant: readonly DominantUncertaintySource[],
): { readonly verdict: SimOutcomeVerdict; readonly recommendation: string } {
  const isRocket = blueprint.initialOrientation === 'vertical-pad';
  const hasTps = blueprint.parts.some((p) => p.materialId === 'tps-ablative');
  const qLimitPa = isRocket ? 160_000 : 95_000;
  const heatLimitWM2 = hasTps ? 2_500_000 : 900_000;
  const topDriver = dominant[0];

  if (nominal.apogeeM < 150) {
    return {
      verdict: 'LIKELY FAILURE',
      recommendation: 'Vehicle fails to clear the launch site under nominal conditions. Increase thrust-to-weight ratio or reduce dry mass before risking real hardware.',
    };
  }
  if (peakQBand.max > qLimitPa) {
    return {
      verdict: 'LIKELY FAILURE',
      recommendation: `Pessimistic dynamic pressure reaches ${(peakQBand.max / 1000).toFixed(1)} kPa (above ${(qLimitPa / 1000).toFixed(0)} kPa structural margin). Throttle through Max-Q or add an aero fairing.`,
    };
  }
  if (peakHeatingBand.max > heatLimitWM2) {
    return {
      verdict: 'LIKELY FAILURE',
      recommendation: `Pessimistic stagnation heating reaches ${(peakHeatingBand.max / 1000).toFixed(0)} kW/m². Fit ablative TPS or fly a gentler ascent profile.`,
    };
  }
  if (apogeeBand.spreadPct >= 22 || (topDriver && topDriver.status === 'UNMEASURED' && topDriver.uncertaintyPct >= 38)) {
    const advice = topDriver
      ? `${topDriver.name} is ${topDriver.status} (±${topDriver.uncertaintyPct.toFixed(0)}%). ${topDriver.advice}`
      : 'Collect real flight telemetry to collapse simulator uncertainty before committing crewed hardware.';
    return {
      verdict: 'HIGH UNCERTAINTY',
      recommendation: `Wide trajectory spread (±${(apogeeBand.spreadPct / 2).toFixed(1)}% apogee band). ${advice}`,
    };
  }
  if (
    apogeeBand.spreadPct >= 10 ||
    (isRocket && optimistic.reachedKarmanLine && !pessimistic.reachedKarmanLine) ||
    (topDriver && topDriver.status === 'PARTIAL')
  ) {
    const karmanNote = isRocket && optimistic.reachedKarmanLine && !pessimistic.reachedKarmanLine
      ? 'Pessimistic trajectory falls short of the 100 km Kármán line. ' : '';
    const advice = topDriver ? topDriver.advice : 'Run an instrumented test flight to verify margins.';
    return {
      verdict: 'MARGINAL',
      recommendation: `${karmanNote}Moderate prediction band (±${(apogeeBand.spreadPct / 2).toFixed(1)}%). ${advice}`,
    };
  }
  return {
    verdict: 'NOMINAL',
    recommendation: `Verified flight envelope: apogee predicted at ${(nominal.apogeeM / 1000).toFixed(1)} km (±${(apogeeBand.spreadPct / 2).toFixed(1)}%) with safe aerodynamic and thermal margins.`,
  };
}

/** Runs real headless SimWorld trajectories across nominal, optimistic, and pessimistic uncertainty envelopes. */
export function runBlueprintSim(
  blueprint: VesselBlueprint,
  siteId: SiteId,
  knowledge: KnowledgeState,
  options: BlueprintSimOptions = {},
): BlueprintSimReport {
  const isRocket = blueprint.initialOrientation === 'vertical-pad';
  const resolved: Required<BlueprintSimOptions> = {
    maxDurationSec: options.maxDurationSec ?? (isRocket ? 260 : 90),
    controlDtSec: options.controlDtSec ?? 0.1,
    sampleIntervalSec: options.sampleIntervalSec ?? 1.0,
  };
  const identity: SimPerturbationEnvelope = {
    lowerAtmoDensityScale: 1, upperAtmoDensityScale: 1, atmosphereDensityScale: 1,
    dragScale: 1, waveDragScale: 1, heatingScale: 1, thrustScale: 1,
  };

  const nominal = runEnvelope('nominal', blueprint, siteId, identity, resolved);
  const perturbations = computeSimPerturbations(knowledge, nominal.apogeeM, nominal.peakMach);
  const optimistic = runEnvelope('optimistic', blueprint, siteId, perturbations.optimistic, resolved);
  const pessimistic = runEnvelope('pessimistic', blueprint, siteId, perturbations.pessimistic, resolved);

  const apogeeBand = buildBand(nominal.apogeeM, optimistic.apogeeM, pessimistic.apogeeM);
  const peakQBand = buildBand(
    nominal.peakDynamicPressurePa, optimistic.peakDynamicPressurePa, pessimistic.peakDynamicPressurePa,
  );
  const peakHeatingBand = buildBand(
    nominal.peakHeatingWM2, optimistic.peakHeatingWM2, pessimistic.peakHeatingWM2,
  );

  const dominantUncertaintySources: DominantUncertaintySource[] = perturbations.activeRegimes.map((r) => {
    const meta = SCIENCE_REGIME_META[r.regimeId];
    const status = classifyRegimeStatus(r.uncertaintyPct);
    return {
      regimeId: r.regimeId, name: meta.name, uncertaintyPct: r.uncertaintyPct,
      contributionPct: r.contributionPct, status,
      advice: status === 'VERIFIED'
        ? `Verified (±${r.uncertaintyPct.toFixed(1)}%): flight-calibrated model.`
        : meta.sensorAdvice,
    };
  });

  const { verdict, recommendation } = evaluateVerdict(
    blueprint, nominal, optimistic, pessimistic, apogeeBand, peakQBand, peakHeatingBand, dominantUncertaintySources,
  );

  return {
    blueprintId: blueprint.id, blueprintName: blueprint.name, siteId,
    nominal, optimistic, pessimistic, perturbations, apogeeBand,
    minApogeeM: apogeeBand.min, maxApogeeM: apogeeBand.max,
    peakQBand, peakHeatingBand, dominantUncertaintySources, verdict, recommendation,
  };
}
