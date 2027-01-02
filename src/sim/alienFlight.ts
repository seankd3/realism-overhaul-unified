import { partStage, stageCount, type EngineSpec, type PropulsionKind, type VesselBlueprint } from '../contracts/hardware.ts';
import type { EngineEvalInput, EngineEvalOutput } from '../contracts/sim.ts';
import type { AtmosphereSample, TerrainSample } from '../contracts/world.ts';
import { alienAtmosphereAt, alienElevationM, alienTerrainSample, getAlienWorldSpec, type AlienWorldId, type AlienWorldSpec } from '../data/alienWorlds.ts';
import { STANDARD_GRAVITY_MS2 } from '../data/worlds.ts';
import { FarAeroSolver } from './aero.ts';
import { compileAeroModel } from './geometry.ts';
import { evaluateEngine } from './propulsion.ts';
import { WorldQuery } from './worldQuery.ts';

const FIXED_DT_SEC = 0.01, DEG_TO_RAD = Math.PI / 180, TAU = Math.PI * 2, EARTH_RUNWAY_FRICTION = 0.04;
const EARTH_QUERY = new WorldQuery();
const EARTH_SL_DENSITY = EARTH_QUERY.sampleAtmosphere('earth', 0).densityKgM3;
const ALIEN_OXYGEN_FRACTION: Readonly<Record<AlienWorldId, number>> = { veridis: 0.21, kestrel: 0 };

const clamp = (v: number, lo: number, hi: number) => (!Number.isFinite(v) ? lo : v < lo ? lo : v > hi ? hi : v);
const wrapAngle = (rad: number) => { const w = (rad + Math.PI) % TAU; return (w < 0 ? w + TAU : w) - Math.PI; };

export type FlameoutReason = null | 'no-oxidizer' | 'air-too-thin' | 'above-ceiling' | 'fuel-exhausted';
export type AlienFlightPhase = 'ground' | 'takeoff-roll' | 'airborne' | 'landed';

export interface AlienAeroFlowSample { readonly atmosphere: AtmosphereSample; readonly dynamicPressurePa: number; readonly mach: number; readonly densityRatioToEarthSL: number; }
export interface JetIntakeAssessment { readonly combustible: boolean; readonly flameoutReason: FlameoutReason; readonly massFlowRatio: number; readonly thrustScaleFactor: number; readonly oxygenFraction: number; }
export interface AlienPropulsionOutput extends EngineEvalOutput { readonly flameoutReason: FlameoutReason; readonly massFlowBoostRatio: number; }
export interface PlanetaryFlightEnvironment {
  readonly worldId: AlienWorldId | 'earth'; readonly name: string; readonly spec: AlienWorldSpec | null;
  readonly datumElevationM: number; readonly gravityMS2: number; readonly hasAtmosphericOxygen: boolean; readonly oxygenFraction: number;
  elevationAt(eastM: number, northM: number): number;
  terrainAt(eastM: number, northM: number): TerrainSample;
  atmosphereAt(altM: number): AtmosphereSample;
  gravityAt(altM: number): number;
  sampleAeroFlow(altM: number, airspeedMS: number): AlienAeroFlowSample;
  evaluateJetIntake(altM: number, serviceCeilingM?: number): JetIntakeAssessment;
  evaluatePropulsion(spec: EngineSpec, input: EngineEvalInput): AlienPropulsionOutput;
}

const zeroProp = (flameoutReason: FlameoutReason): AlienPropulsionOutput => ({ thrustN: 0, massFlowKgS: 0, effectiveIspS: 0, afterburnerActive: false, flameoutReason, massFlowBoostRatio: 0 });
const blockedIntake = (flameoutReason: FlameoutReason, oxygenFraction: number): JetIntakeAssessment => ({ combustible: false, flameoutReason, massFlowRatio: 0, thrustScaleFactor: 0, oxygenFraction });

function buildEnvironment(cfg: {
  worldId: AlienWorldId | 'earth'; name: string; spec: AlienWorldSpec | null; datumElevationM: number;
  gravityMS2: number; radiusM: number; muM3S2: number; oxygenFraction: number;
  elevationAt: (e: number, n: number) => number; terrainAt: (e: number, n: number) => TerrainSample; atmosphereAt: (altM: number) => AtmosphereSample;
}): PlanetaryFlightEnvironment {
  const hasAtmosphericOxygen = cfg.oxygenFraction > 0;
  const evaluateJetIntake = (altM: number, ceilingM = 20_000): JetIntakeAssessment => {
    if (!hasAtmosphericOxygen) return blockedIntake('no-oxidizer', 0);
    const ratio = Math.max(0, cfg.atmosphereAt(altM).densityKgM3 / EARTH_SL_DENSITY);
    if (ratio <= 1e-4) return blockedIntake('air-too-thin', cfg.oxygenFraction);
    if (altM > ceilingM * 1.25 && ratio < 0.06) return blockedIntake('above-ceiling', cfg.oxygenFraction);
    return { combustible: true, flameoutReason: null, massFlowRatio: ratio, thrustScaleFactor: Math.pow(ratio, 0.78), oxygenFraction: cfg.oxygenFraction };
  };
  return {
    ...cfg, hasAtmosphericOxygen, evaluateJetIntake,
    gravityAt: (altM) => cfg.muM3S2 / Math.max(1, cfg.radiusM + (Number.isFinite(altM) ? altM : 0)) ** 2,
    sampleAeroFlow: (altM, airspeedMS) => {
      const atmosphere = cfg.atmosphereAt(altM), v = Math.max(0, Number.isFinite(airspeedMS) ? airspeedMS : 0);
      return { atmosphere, dynamicPressurePa: 0.5 * atmosphere.densityKgM3 * v * v, mach: atmosphere.speedOfSoundMS > 1e-6 ? v / atmosphere.speedOfSoundMS : 0, densityRatioToEarthSL: atmosphere.densityKgM3 / EARTH_SL_DENSITY };
    },
    evaluatePropulsion: (spec, input) => {
      if (input.propellantAvailableKg <= 1e-9) return zeroProp(input.throttle > 1e-4 ? 'fuel-exhausted' : null);
      if (!Number.isFinite(input.throttle) || input.throttle <= 1e-4) return zeroProp(null);
      if (spec.kind === 'rocket') return { ...evaluateEngine(spec, input), flameoutReason: null, massFlowBoostRatio: 1 };
      const intake = evaluateJetIntake(input.altitudeM, spec.serviceCeilingM ?? 20_000);
      if (!intake.combustible) return zeroProp(intake.flameoutReason);
      const base = evaluateEngine(spec, { ...input, airDensityKgM3: EARTH_SL_DENSITY, altitudeM: 0 });
      return { thrustN: base.thrustN * intake.thrustScaleFactor, massFlowKgS: base.massFlowKgS * intake.thrustScaleFactor, effectiveIspS: base.effectiveIspS, afterburnerActive: base.afterburnerActive, flameoutReason: null, massFlowBoostRatio: intake.massFlowRatio };
    },
  };
}

/** Single-source-of-truth alien planetary environment bridge backed directly by alienWorlds.ts. */
export function createAlienWorldEnvironment(worldId: AlienWorldId): PlanetaryFlightEnvironment {
  const spec = getAlienWorldSpec(worldId);
  return buildEnvironment({
    worldId, name: spec.body.name, spec, datumElevationM: spec.datumElevationM, gravityMS2: spec.surfaceGravityMS2,
    radiusM: spec.body.radiusM, muM3S2: spec.body.muM3S2, oxygenFraction: ALIEN_OXYGEN_FRACTION[worldId],
    elevationAt: (e, n) => alienElevationM(worldId, e, n), terrainAt: (e, n) => alienTerrainSample(worldId, e, n),
    atmosphereAt: (altM) => alienAtmosphereAt(worldId, altM),
  });
}

/** Earth sea-level reference environment derived from WorldQuery for apples-to-apples takeoff comparisons. */
export function createEarthReferenceEnvironment(): PlanetaryFlightEnvironment {
  const body = EARTH_QUERY.getBody('earth');
  return buildEnvironment({
    worldId: 'earth', name: body.name, spec: null, datumElevationM: 0, gravityMS2: STANDARD_GRAVITY_MS2,
    radiusM: body.radiusM, muM3S2: body.muM3S2, oxygenFraction: 0.21, elevationAt: () => 0,
    terrainAt: () => ({ elevationM: 0, surfaceType: 'runway', frictionCoeff: EARTH_RUNWAY_FRICTION }),
    atmosphereAt: (altM) => EARTH_QUERY.sampleAtmosphere('earth', altM),
  });
}

interface ActiveStageSummary { readonly engines: readonly EngineSpec[]; readonly propulsionKind: PropulsionKind | 'none'; readonly burnoutMassKg: number; readonly stagePropellantCapacityKg: number; }

function summarizeActiveStage(blueprint: VesselBlueprint): ActiveStageSummary {
  const totalStages = stageCount(blueprint), engines: EngineSpec[] = [];
  let dryMassKg = 0, upperPropKg = 0, stagePropellantCapacityKg = 0;
  for (const p of blueprint.parts) {
    dryMassKg += p.dryMassKg;
    if (partStage(p, totalStages) === 1) { stagePropellantCapacityKg += p.propellantCapacityKg; if (p.engine) engines.push(p.engine); }
    else upperPropKg += p.propellantCapacityKg;
  }
  const propulsionKind: PropulsionKind | 'none' = engines.some((e) => e.kind === 'rocket') ? 'rocket' : engines.some((e) => e.kind === 'jet') ? 'jet' : 'none';
  return { engines, propulsionKind, burnoutMassKg: dryMassKg + upperPropKg, stagePropellantCapacityKg };
}

function evalStagePropulsion(env: PlanetaryFlightEnvironment, stage: ActiveStageSummary, atmo: AtmosphereSample, altitudeM: number, propellantKg: number, throttle: number, mach: number): AlienPropulsionOutput {
  let thrustN = 0, massFlowKgS = 0, afterburnerActive = false, massFlowBoostRatio = 0, flameoutReason: FlameoutReason = null;
  for (const eng of stage.engines) {
    const r = env.evaluatePropulsion(eng, { throttle, ambientPressurePa: atmo.pressurePa, airDensityKgM3: atmo.densityKgM3, mach, altitudeM, propellantAvailableKg: Math.max(0, propellantKg) });
    thrustN += r.thrustN; massFlowKgS += r.massFlowKgS; afterburnerActive ||= r.afterburnerActive;
    massFlowBoostRatio = Math.max(massFlowBoostRatio, r.massFlowBoostRatio);
    if (r.flameoutReason && !flameoutReason) flameoutReason = r.flameoutReason;
  }
  return { thrustN, massFlowKgS, effectiveIspS: massFlowKgS > 1e-9 ? thrustN / (massFlowKgS * STANDARD_GRAVITY_MS2) : 0, afterburnerActive, flameoutReason, massFlowBoostRatio };
}

const sampleAero = (s: FarAeroSolver, v: number, alpha: number, mach: number, rho: number, a: number) =>
  s.computeAero({ airspeedMS: v, alphaRad: alpha, betaRad: 0, mach, densityKgM3: rho, speedOfSoundMS: a, pitchCmd: 0, rollCmd: 0, yawCmd: 0, centerOfMassBodyM: [0, 0, 0], omegaBodyRadS: [0, 0, 0] });

function computeBenchmarks(env: PlanetaryFlightEnvironment, bp: VesselBlueprint, stage: ActiveStageSummary, solver: FarAeroSolver, altM: number, massKg: number, mu: number) {
  const atmo = env.atmosphereAt(altM), g = env.gravityAt(altM), w = massKg * g;
  const crit = bp.criticalAlphaDeg * DEG_TO_RAD, rot = Math.min(12 * DEG_TO_RAD, crit * 0.78);
  const a0 = sampleAero(solver, 100, 0, 0.25, EARTH_SL_DENSITY, 340), aMax = sampleAero(solver, 100, crit * 0.96, 0.25, EARTH_SL_DENSITY, 340), aRot = sampleAero(solver, 100, rot, 0.25, EARTH_SL_DENSITY, 340);
  const prop = evalStagePropulsion(env, stage, atmo, altM, Math.max(1, stage.stagePropellantCapacityKg), 1, 0);
  const winged = bp.parts.some((p) => p.kind === 'wing') && aMax.cl > 0.1, rhoS = atmo.densityKgM3 * bp.referenceAreaM2;
  const stallSpeedMS = winged && rhoS > 1e-6 ? Math.sqrt((2 * w) / (rhoS * aMax.cl)) : Infinity;
  const liftoffSpeedMS = winged && rhoS > 1e-6 ? Math.sqrt((2 * Math.max(0, w - prop.thrustN * Math.sin(rot))) / (rhoS * Math.max(0.1, aRot.cl))) : Infinity;
  let takeoffRollM = Infinity;
  if (winged && prop.thrustN > 0 && Number.isFinite(liftoffSpeedMS)) {
    const qMid = 0.25 * atmo.densityKgM3 * liftoffSpeedMS * liftoffSpeedMS;
    const accel = (prop.thrustN - qMid * bp.referenceAreaM2 * a0.cd - mu * Math.max(0, w - qMid * bp.referenceAreaM2 * Math.max(0, a0.cl))) / massKg;
    if (accel > 0.05) takeoffRollM = (liftoffSpeedMS * liftoffSpeedMS) / (2 * accel);
  }
  return { atmo, g, prop, maxCl: aMax.cl, stallSpeedMS, liftoffSpeedMS, takeoffRollM };
}

export interface AlienAircraftSuitability {
  readonly worldId: AlienWorldId; readonly craftId: string; readonly altitudeM: number;
  readonly gravityMS2: number; readonly airDensityKgM3: number; readonly pressureBar: number; readonly speedOfSoundMS: number;
  readonly massKg: number; readonly propulsionKind: PropulsionKind | 'none';
  readonly jetCombustionCapable: boolean; readonly flameoutReason: FlameoutReason; readonly maxThrustN: number;
  readonly maxCl: number; readonly stallSpeedMS: number; readonly liftoffSpeedMS: number; readonly takeoffRollM: number;
  readonly earthStallSpeedMS: number; readonly earthTakeoffRollM: number;
  readonly takeoffSpeedRatioToEarth: number; readonly takeoffRollRatioToEarth: number;
  readonly hoverTwr: number; readonly burnoutHoverTwr: number; readonly maxHoverPropellantFraction: number;
  readonly flightCapable: boolean; readonly verdict: string;
}

/** Physics-derived VAB & Alien Survey HUD suitability evaluator for any craft on Veridis or Kestrel. */
export function evaluateAlienAircraftSuitability(
  worldId: AlienWorldId, blueprint: VesselBlueprint, altitudeM?: number, propellantFraction = 1,
): AlienAircraftSuitability {
  const env = createAlienWorldEnvironment(worldId), earth = createEarthReferenceEnvironment();
  const alt = altitudeM ?? env.datumElevationM, stage = summarizeActiveStage(blueprint);
  const massKg = stage.burnoutMassKg + stage.stagePropellantCapacityKg * clamp(propellantFraction, 0, 1);
  const solver = new FarAeroSolver(compileAeroModel(blueprint));
  const alien = computeBenchmarks(env, blueprint, stage, solver, alt, massKg, env.terrainAt(0, 0).frictionCoeff);
  const earthRef = computeBenchmarks(earth, blueprint, stage, solver, 0, massKg, EARTH_RUNWAY_FRICTION);
  const jetIntake = env.evaluateJetIntake(alt);
  const hoverTwr = alien.prop.thrustN / (massKg * alien.g), burnoutHoverTwr = alien.prop.thrustN / (stage.burnoutMassKg * alien.g);
  const maxHoverPropellantFraction = stage.stagePropellantCapacityKg > 0
    ? clamp((alien.prop.thrustN / alien.g - stage.burnoutMassKg) / stage.stagePropellantCapacityKg, 0, 1) : burnoutHoverTwr >= 1 ? 1 : 0;
  const takeoffSpeedRatioToEarth = Number.isFinite(alien.stallSpeedMS) && earthRef.stallSpeedMS > 0 ? alien.stallSpeedMS / earthRef.stallSpeedMS : Infinity;
  const takeoffRollRatioToEarth = Number.isFinite(alien.takeoffRollM) && earthRef.takeoffRollM > 0 ? alien.takeoffRollM / earthRef.takeoffRollM : Infinity;

  let flightCapable = false, verdict: string;
  if (stage.propulsionKind === 'jet' && !jetIntake.combustible) {
    verdict = `Incompatible on ${env.name}: ${env.spec!.compositionSummary} has 0% O2 — air-breathing jets flame out immediately (no oxidizer). Switch to rocket or electric propulsion.`;
  } else if (blueprint.initialOrientation === 'horizontal-runway' && Number.isFinite(alien.takeoffRollM)) {
    flightCapable = alien.takeoffRollM < 2_500;
    verdict = flightCapable
      ? `Flight-ready on ${env.name}: ${env.spec!.compositionSummary} cuts stall speed to ${alien.stallSpeedMS.toFixed(1)} m/s (${Math.round(takeoffSpeedRatioToEarth * 100)}% of Earth) with a ${Math.round(alien.takeoffRollM)} m takeoff roll.`
      : `Runway-limited on ${env.name}: required takeoff roll ${Math.round(alien.takeoffRollM)} m exceeds strip length (stall ${alien.stallSpeedMS.toFixed(1)} m/s).`;
  } else if (hoverTwr >= 1.02) {
    flightCapable = true;
    verdict = `Flight-ready on ${env.name}: self-oxidizing ${stage.propulsionKind} achieves hover TWR ${hoverTwr.toFixed(2)} for vertical liftoff, hops, and soft touchdown.`;
  } else if (burnoutHoverTwr >= 1.02) {
    flightCapable = true;
    verdict = `Fuel-limited on ${env.name}: propulsion works cleanly, but full load gives TWR ${hoverTwr.toFixed(2)}; trim stage-1 propellant below ${Math.floor(maxHoverPropellantFraction * 100)}% (burnout TWR ${burnoutHoverTwr.toFixed(2)}) for vertical liftoff.`;
  } else {
    verdict = `Underpowered on ${env.name}: max hover TWR ${hoverTwr.toFixed(2)} cannot lift vehicle weight (${((massKg * alien.g) / 1000).toFixed(1)} kN).`;
  }

  return {
    worldId, craftId: blueprint.customId ?? blueprint.id, altitudeM: alt, gravityMS2: alien.g,
    airDensityKgM3: alien.atmo.densityKgM3, pressureBar: alien.atmo.pressurePa / 101_325, speedOfSoundMS: alien.atmo.speedOfSoundMS,
    massKg, propulsionKind: stage.propulsionKind, jetCombustionCapable: jetIntake.combustible,
    flameoutReason: stage.propulsionKind === 'jet' ? alien.prop.flameoutReason : null,
    maxThrustN: alien.prop.thrustN, maxCl: alien.maxCl, stallSpeedMS: alien.stallSpeedMS, liftoffSpeedMS: alien.liftoffSpeedMS,
    takeoffRollM: alien.takeoffRollM, earthStallSpeedMS: earthRef.stallSpeedMS, earthTakeoffRollM: earthRef.takeoffRollM,
    takeoffSpeedRatioToEarth, takeoffRollRatioToEarth, hoverTwr, burnoutHoverTwr, maxHoverPropellantFraction, flightCapable, verdict,
  };
}

export interface AlienFlightConfig {
  readonly worldId?: AlienWorldId; readonly environment?: PlanetaryFlightEnvironment; readonly blueprint: VesselBlueprint;
  readonly initialEastM?: number; readonly initialNorthM?: number; readonly initialHeadingRad?: number; readonly propellantFraction?: number;
}
export interface AlienFlightControl {
  readonly throttle: number; readonly pitchTargetRad?: number; readonly bankTargetRad?: number;
  readonly tiltEastRad?: number; readonly tiltNorthRad?: number; readonly brakes?: boolean;
}
export interface TakeoffRunOptions { readonly throttle?: number; readonly targetAglM?: number; readonly climbPitchDeg?: number; readonly bankTurnDeg?: number; readonly maxTimeSec?: number; }
export interface RocketHopOptions { readonly targetEastM?: number; readonly targetNorthM?: number; readonly apexAglM?: number; readonly maxTimeSec?: number; }
interface MutableFlightState {
  simTimeSec: number; phase: AlienFlightPhase; onGround: boolean; pitchRad: number; headingRad: number; bankRad: number;
  propellantKg: number; throttle: number; thrustN: number; ispS: number; afterburnerActive: boolean; flameoutReason: FlameoutReason;
  alphaRad: number; cl: number; cd: number; cdWave: number; liftN: number; dragN: number; dynamicPressurePa: number; mach: number; stalled: boolean; gLoad: number;
  liftoffSpeedMS: number | null; takeoffRollM: number | null; touchdownVerticalSpeedMS: number | null; touchdownHorizontalSpeedMS: number | null;
  maxAltitudeM: number; maxAglM: number; maxMach: number;
}
export interface AlienFlightSnapshot extends Readonly<MutableFlightState> {
  readonly worldId: AlienWorldId | 'earth'; readonly craftId: string; readonly posEnuM: Float64Array; readonly velEnuMS: Float64Array;
  readonly eastM: number; readonly northM: number; readonly altitudeM: number; readonly groundElevationM: number; readonly aglM: number;
  readonly horizontalSpeedMS: number; readonly verticalSpeedMS: number; readonly airspeedMS: number; readonly massKg: number;
}

/** 64-bit 100 Hz 3-DOF longitudinal + lateral alien planetary flight, takeoff & lander hop simulator. */
export class AlienFlightSim {
  readonly env: PlanetaryFlightEnvironment; readonly blueprint: VesselBlueprint;
  private readonly stage: ActiveStageSummary; private readonly aero: FarAeroSolver;
  private readonly startEastM: number; private readonly startNorthM: number;
  private readonly startHeadingRad: number; private readonly initPropFrac: number; private readonly isHorizontal: boolean;
  private readonly pos = new Float64Array(3); private readonly vel = new Float64Array(3);
  private s!: MutableFlightState;

  constructor(config: AlienFlightConfig) {
    this.env = config.environment ?? createAlienWorldEnvironment(config.worldId ?? 'veridis');
    this.blueprint = config.blueprint;
    this.stage = summarizeActiveStage(this.blueprint);
    this.aero = new FarAeroSolver(compileAeroModel(this.blueprint));
    this.startEastM = config.initialEastM ?? 0; this.startNorthM = config.initialNorthM ?? 0;
    this.startHeadingRad = config.initialHeadingRad ?? Math.PI / 2;
    this.initPropFrac = clamp(config.propellantFraction ?? 1, 0, 1);
    this.isHorizontal = this.blueprint.initialOrientation === 'horizontal-runway';
    this.reset();
  }

  private surfaceFloorAt(e: number, n: number): number {
    const elev = this.env.elevationAt(e, n);
    return this.env.worldId === 'veridis' ? Math.max(0, elev) : elev;
  }

  reset(): void {
    const groundM = this.surfaceFloorAt(this.startEastM, this.startNorthM);
    this.pos.set([this.startEastM, this.startNorthM, groundM]); this.vel.set([0, 0, 0]);
    this.s = {
      simTimeSec: 0, phase: 'ground', onGround: true, pitchRad: this.isHorizontal ? 0 : Math.PI / 2, headingRad: this.startHeadingRad, bankRad: 0,
      propellantKg: this.stage.stagePropellantCapacityKg * this.initPropFrac,
      throttle: 0, thrustN: 0, ispS: 0, afterburnerActive: false, flameoutReason: null,
      alphaRad: 0, cl: 0, cd: 0, cdWave: 0, liftN: 0, dragN: 0, dynamicPressurePa: 0, mach: 0, stalled: false,
      gLoad: this.env.gravityAt(groundM) / STANDARD_GRAVITY_MS2,
      liftoffSpeedMS: null, takeoffRollM: null, touchdownVerticalSpeedMS: null, touchdownHorizontalSpeedMS: null,
      maxAltitudeM: groundM, maxAglM: 0, maxMach: 0,
    };
  }

  private stepFixed(ctrl: AlienFlightControl, dt: number): void {
    const s = this.s, e = this.pos[0]!, n = this.pos[1]!, alt = this.pos[2]!;
    const vx = this.vel[0]!, vy = this.vel[1]!, vz = this.vel[2]!, vH = Math.hypot(vx, vy), v = Math.hypot(vH, vz);
    const g = this.env.gravityAt(alt), flow = this.env.sampleAeroFlow(alt, v), atmo = flow.atmosphere;
    let tx = 0, ty = 0, tz = 1;

    if (!this.isHorizontal && (ctrl.tiltEastRad !== undefined || ctrl.tiltNorthRad !== undefined)) {
      const sx = Math.sin(clamp(ctrl.tiltEastRad ?? 0, -0.78, 0.78)), sy = Math.sin(clamp(ctrl.tiltNorthRad ?? 0, -0.78, 0.78));
      const sz = Math.sqrt(Math.max(0.04, 1 - sx * sx - sy * sy)), len = Math.hypot(sx, sy, sz);
      tx = sx / len; ty = sy / len; tz = sz / len; s.pitchRad = Math.asin(clamp(tz, -1, 1)); s.bankRad = 0;
      if (Math.hypot(tx, ty) > 1e-5) s.headingRad = Math.atan2(tx, ty);
    } else {
      const maxRate = (this.isHorizontal ? 22 : 45) * DEG_TO_RAD;
      const pLo = s.onGround && this.isHorizontal ? 0 : -Math.PI / 2, pHi = s.onGround && this.isHorizontal ? 14 * DEG_TO_RAD : Math.PI / 2;
      s.pitchRad += clamp(clamp(ctrl.pitchTargetRad ?? s.pitchRad, pLo, pHi) - s.pitchRad, -maxRate * dt, maxRate * dt);
      s.bankRad += clamp((s.onGround ? 0 : clamp(ctrl.bankTargetRad ?? 0, -60 * DEG_TO_RAD, 60 * DEG_TO_RAD)) - s.bankRad, -40 * DEG_TO_RAD * dt, 40 * DEG_TO_RAD * dt);
      if (!s.onGround && this.isHorizontal && Math.abs(s.bankRad) > 1e-4) s.headingRad = wrapAngle(s.headingRad + (g * Math.tan(s.bankRad) * dt) / Math.max(20, vH));
      const cp = Math.cos(s.pitchRad); tx = Math.sin(s.headingRad) * cp; ty = Math.cos(s.headingRad) * cp; tz = Math.sin(s.pitchRad);
    }

    const thr = clamp(ctrl.throttle, 0, 1);
    const prop = evalStagePropulsion(this.env, this.stage, atmo, alt, s.propellantKg, thr, flow.mach);
    const burned = Math.min(s.propellantKg, prop.massFlowKgS * dt);
    const thrust = prop.thrustN * (prop.massFlowKgS > 1e-9 ? burned / (prop.massFlowKgS * dt) : 1);
    const mass = this.stage.burnoutMassKg + s.propellantKg - burned * 0.5;
    s.propellantKg = Math.max(0, s.propellantKg - burned);
    s.throttle = thr; s.thrustN = thrust; s.ispS = prop.effectiveIspS; s.afterburnerActive = prop.afterburnerActive; s.flameoutReason = prop.flameoutReason;

    const gamma = v > 0.5 ? Math.asin(clamp(vz / v, -1, 1)) : 0;
    const alpha = v <= 0.5 ? 0 : this.isHorizontal ? clamp(s.pitchRad - gamma, -0.65, 0.65) : Math.acos(clamp((tx * vx + ty * vy + tz * vz) / v, -1, 1));
    const aero = v > 0.25 && atmo.densityKgM3 > 1e-9
      ? sampleAero(this.aero, v, alpha, flow.mach, atmo.densityKgM3, atmo.speedOfSoundMS)
      : { liftN: 0, dragN: 0, cl: 0, cd: 0, cdWave: 0, stalled: false };
    s.alphaRad = alpha; s.cl = aero.cl; s.cd = aero.cd; s.cdWave = aero.cdWave; s.liftN = aero.liftN; s.dragN = aero.dragN;
    s.dynamicPressurePa = flow.dynamicPressurePa; s.mach = flow.mach; s.stalled = aero.stalled;
    if (flow.mach > s.maxMach) s.maxMach = flow.mach;

    let fx = thrust * tx, fy = thrust * ty, fz = thrust * tz - mass * g;
    if (v > 0.25) {
      fx -= aero.dragN * (vx / v); fy -= aero.dragN * (vy / v); fz -= aero.dragN * (vz / v);
      if (this.isHorizontal && Math.abs(aero.liftN) > 1e-9) {
        const hx = vH > 0.2 ? vx / vH : Math.sin(s.headingRad), hy = vH > 0.2 ? vy / vH : Math.cos(s.headingRad);
        const sG = Math.sin(gamma), cG = Math.cos(gamma), cB = Math.cos(s.bankRad), sB = Math.sin(s.bankRad);
        fx += aero.liftN * (-sG * hx * cB + hy * sB); fy += aero.liftN * (-sG * hy * cB - hx * sB); fz += aero.liftN * (cG * cB);
      }
    }
    if (s.onGround) {
      if (fz > 0) {
        s.onGround = false; s.phase = 'airborne';
        if (s.liftoffSpeedMS === null) { s.liftoffSpeedMS = v; s.takeoffRollM = Math.hypot(e - this.startEastM, n - this.startNorthM); }
      } else {
        const nForce = -fz, surfMu = this.env.terrainAt(e, n).frictionCoeff, mu = ctrl.brakes ? Math.max(0.55, surfMu) : surfMu;
        fz = 0;
        if (vH > 1e-4) { const f = Math.min(mu * nForce, (mass * vH) / dt); fx -= f * (vx / vH); fy -= f * (vy / vH); }
        else if (Math.hypot(fx, fy) <= mu * nForce) { fx = 0; fy = 0; }
        if (vH > 0.5 && s.phase === 'ground') s.phase = 'takeoff-roll';
      }
    }

    const ax = fx / mass, ay = fy / mass, az = fz / mass;
    const nvx = vx + ax * dt, nvy = vy + ay * dt, nvz = s.onGround ? 0 : vz + az * dt;
    const ne = e + (vx + nvx) * 0.5 * dt, nn = n + (vy + nvy) * 0.5 * dt, ng = this.surfaceFloorAt(ne, nn);
    let nAlt = s.onGround ? ng : alt + (vz + nvz) * 0.5 * dt;
    s.gLoad = Math.hypot(ax, ay, az + g) / STANDARD_GRAVITY_MS2;
    this.vel.set([nvx, nvy, nvz]);
    if (!s.onGround && nAlt <= ng) {
      s.touchdownVerticalSpeedMS = nvz; s.touchdownHorizontalSpeedMS = Math.hypot(nvx, nvy);
      nAlt = ng; this.vel[2] = 0;
      if (!this.isHorizontal) { this.vel[0] = 0; this.vel[1] = 0; s.throttle = 0; s.thrustN = 0; s.afterburnerActive = false; }
      s.onGround = true; s.phase = 'landed';
    } else if (s.onGround && this.isHorizontal && vH > 0.5) s.headingRad = Math.atan2(nvx, nvy);
    this.pos.set([ne, nn, nAlt]); s.simTimeSec += dt;
    if (nAlt > s.maxAltitudeM) s.maxAltitudeM = nAlt;
    const agl = Math.max(0, nAlt - ng); if (agl > s.maxAglM) s.maxAglM = agl;
  }

  step(control: AlienFlightControl, dtSec = FIXED_DT_SEC): AlienFlightSnapshot {
    if (dtSec > 0) {
      const wasAirborne = !this.s.onGround;
      for (let i = 0, n = Math.max(1, Math.round(dtSec / FIXED_DT_SEC)), dt = dtSec / n; i < n; i++) {
        this.stepFixed(control, dt);
        if (wasAirborne && !this.isHorizontal && this.s.phase === 'landed') break;
      }
    }
    return this.getSnapshot();
  }

  /** Autonomous takeoff roll, rotation, liftoff, climb, and optional banked turn for winged craft. */
  runTakeoffAndClimb(opts: TakeoffRunOptions = {}): AlienFlightSnapshot {
    const thr = opts.throttle ?? 1, targetAgl = opts.targetAglM ?? 250, climbPitch = (opts.climbPitchDeg ?? 12) * DEG_TO_RAD, bankRad = (opts.bankTurnDeg ?? 0) * DEG_TO_RAD;
    const bench = computeBenchmarks(this.env, this.blueprint, this.stage, this.aero, this.pos[2]!, this.stage.burnoutMassKg + this.s.propellantKg, this.env.terrainAt(this.pos[0]!, this.pos[1]!).frictionCoeff);
    const vRot = Number.isFinite(bench.liftoffSpeedMS) ? bench.liftoffSpeedMS * 0.86 : 60;
    for (let i = 0, n = Math.ceil((opts.maxTimeSec ?? 45) / FIXED_DT_SEC); i < n; i++) {
      const agl = Math.max(0, this.pos[2]! - this.surfaceFloorAt(this.pos[0]!, this.pos[1]!));
      if (!this.s.onGround && agl >= targetAgl) break;
      const pitchTargetRad = this.s.onGround ? (Math.hypot(this.vel[0]!, this.vel[1]!) >= vRot ? climbPitch : 0) : climbPitch;
      this.stepFixed({ throttle: thr, pitchTargetRad, bankTargetRad: !this.s.onGround && agl > 60 ? bankRad : 0 }, FIXED_DT_SEC);
      if (this.s.flameoutReason === 'no-oxidizer') break;
    }
    return this.getSnapshot();
  }

  /** Closed-loop vertical liftoff, lateral canyon hop, and soft touchdown (< 2 m/s) for rocket landers. */
  runRocketHop(opts: RocketHopOptions = {}): AlienFlightSnapshot {
    const tE = opts.targetEastM ?? 350, tN = opts.targetNorthM ?? 80, apex = opts.apexAglM ?? 110, minThr = this.stage.engines[0]?.minThrottle ?? 0.1;
    let reachedApex = false, descending = false;
    for (let i = 0, n = Math.ceil((opts.maxTimeSec ?? 120) / FIXED_DT_SEC); i < n && this.s.phase !== 'landed'; i++) {
      const e = this.pos[0]!, no = this.pos[1]!, alt = this.pos[2]!, agl = Math.max(0, alt - this.surfaceFloorAt(e, no));
      const dx = tE - e, dy = tN - no, dist = Math.hypot(dx, dy);
      if (agl >= apex * 0.9) reachedApex = true;
      if (reachedApex && dist < 45) descending = true;
      const g = this.env.gravityAt(alt), mass = this.stage.burnoutMassKg + this.s.propellantKg;
      const aMax = evalStagePropulsion(this.env, this.stage, this.env.atmosphereAt(alt), alt, this.s.propellantKg, 1, 0).thrustN / Math.max(1, mass);
      if (aMax <= 1e-3) break;
      const vDes = !reachedApex ? clamp(0.45 * (apex - agl) + 6, 3, 18) : !descending ? clamp(0.35 * (apex - agl), -8, 8) : agl > 8 ? -clamp(0.85 + 0.085 * agl, 0.9, 12) : -0.85;
      const aUp = clamp(g + 1.8 * (vDes - this.vel[2]!), 0.15 * g, aMax * 0.94);
      const maxLat = Math.min(aUp * 0.35, Math.sqrt(Math.max(0, aMax * aMax - aUp * aUp))), spd = agl < 15 && descending ? 0 : Math.min(26, dist * 0.28);
      const aE = clamp(0.75 * ((dist > 1 ? (dx / dist) * spd : 0) - this.vel[0]!), -maxLat, maxLat);
      const aN = clamp(0.75 * ((dist > 1 ? (dy / dist) * spd : 0) - this.vel[1]!), -maxLat, maxLat);
      const aTot = Math.hypot(aE, aN, aUp);
      this.stepFixed({ throttle: clamp(aTot / aMax, minThr, 1), tiltEastRad: Math.asin(clamp(aE / Math.max(1e-6, aTot), -0.6, 0.6)), tiltNorthRad: Math.asin(clamp(aN / Math.max(1e-6, aTot), -0.6, 0.6)) }, FIXED_DT_SEC);
      if (this.s.flameoutReason === 'no-oxidizer' || this.s.flameoutReason === 'fuel-exhausted') break;
    }
    return this.getSnapshot();
  }

  getSnapshot(): AlienFlightSnapshot {
    const eastM = this.pos[0]!, northM = this.pos[1]!, altitudeM = this.pos[2]!, groundElevationM = this.surfaceFloorAt(eastM, northM);
    const horizontalSpeedMS = Math.hypot(this.vel[0]!, this.vel[1]!), verticalSpeedMS = this.vel[2]!;
    return {
      ...this.s, worldId: this.env.worldId, craftId: this.blueprint.customId ?? this.blueprint.id,
      posEnuM: new Float64Array(this.pos), velEnuMS: new Float64Array(this.vel),
      eastM, northM, altitudeM, groundElevationM, aglM: this.s.onGround ? 0 : Math.max(0, altitudeM - groundElevationM),
      horizontalSpeedMS, verticalSpeedMS, airspeedMS: Math.hypot(horizontalSpeedMS, verticalSpeedMS),
      massKg: this.stage.burnoutMassKg + this.s.propellantKg,
    };
  }
}
