import type { RocketAnalysis } from '../contracts/engine.ts';
import type { EngineSpec } from '../contracts/hardware.ts';
import type { IWorldQuery } from '../contracts/world.ts';
import { EARTH_BODY, STANDARD_GRAVITY_MS2 } from '../data/worlds.ts';
import { evaluateEngine, integrateBurn } from './propulsion.ts';
import { computeStagnationHeatFlux, DROGUE_MAX_ALT_M, DROGUE_MAX_MACH, MAIN_MAX_ALT_M, MAIN_MAX_Q_PA } from './reentry.ts';
import { WorldQuery } from './worldQuery.ts';

export const BOOSTER_FIXED_DT_SEC = 0.01, BARGE_DECK_RADIUS_M = 35, PAD_RADIUS_M = 50;
export const AUTO_RECOVERY_MIN_PROP_RESERVE = 0.03, AUTO_RECOVERY_MAX_TOUCHDOWN_MS = 4.5, DEFAULT_BOOSTER_DRY_MASS_KG = 22_500;
const ENTRY = { startAltM: 50_000, endSpeedMS: 1_050, qPa: 12_000, heatWM2: 55_000 };
const CHUTES = { drogueCdA: 120, mainCdA: 6_500, safeMS: 14.0 };
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const smooth01 = (x: number) => { const t = clamp(x, 0, 1); return t * t * (3 - 2 * t); };

export type RecoveryMode = 'chute-splashdown' | 'barge-propulsive' | 'rtls-pad';
export type RecoveryPhase = 'coast' | 'boostback' | 'entry-burn' | 'aero-descent' | 'chute-drogue' | 'chute-main' | 'landing-burn' | 'touchdown';
export type RecoveryOutcome = 'active' | 'recovered-ocean' | 'recovered-barge' | 'recovered-pad' | 'impact-destroyed';
export type RocketPerformance = Pick<RocketAnalysis, 'dryMassKg' | 'maxThrustVacN' | 'maxThrustSLN' | 'ispVacS' | 'ispSLS' | 'exitAreaM2' | 'chamberPressurePa' | 'minThrottle'>;

export interface BoosterHardwareConfig {
  readonly engineMinThrottle: number; readonly engineRestarts: number; readonly hasGridFins: boolean;
  readonly hasRadarAltimeter: boolean; readonly gpsSatCount: number; readonly hasChutes: boolean;
  readonly hasWings: boolean; readonly hasHumanPilot: boolean;
  readonly landingEngineMaxThrustSLN?: number; readonly dryMassKg?: number;
}

export interface BoosterCapabilities {
  readonly navPositionErrorM: number; readonly altimeterNoiseM: number;
  readonly effectiveAimErrorM: number; readonly effectiveAltimeterErrorM: number;
  readonly minThrustN: number; readonly dryLandingWeightN: number; readonly minLandingTwr: number;
  readonly canHover: boolean; readonly requiresHoverslam: boolean;
  readonly canRestart: boolean; readonly canEntryBurn: boolean; readonly maxBurns: number;
  readonly liftToDrag: number; readonly canChuteRecover: boolean; readonly canGlideFlyback: boolean;
  readonly autonomousNavCapable: boolean; readonly manualPilotAssist: boolean;
}

export interface BoosterMecoState {
  readonly altitudeM: number; readonly downrangeM: number; readonly crossrangeM: number;
  readonly vxMS: number; readonly vyMS: number; readonly vzMS: number;
}
export interface BoosterRecoveryOptions {
  readonly mode: RecoveryMode; readonly hardware?: Partial<BoosterHardwareConfig>; readonly meco?: Partial<BoosterMecoState>;
  readonly dryMassKg?: number; readonly landingPropellantKg?: number; readonly engineSpec?: EngineSpec;
  readonly rocketAnalysis?: RocketPerformance; readonly targetDownrangeM?: number;
  readonly altimeterBiasM?: number; readonly navBiasM?: number; readonly worldQuery?: IWorldQuery;
}
export interface BoosterRecoveryState {
  readonly simTimeSec: number; readonly mode: RecoveryMode; readonly phase: RecoveryPhase; readonly outcome: RecoveryOutcome;
  readonly altitudeM: number; readonly downrangeM: number; readonly crossrangeM: number;
  readonly vxMS: number; readonly vyMS: number; readonly vzMS: number;
  readonly speedMS: number; readonly horizontalSpeedMS: number; readonly mach: number;
  readonly densityKgM3: number; readonly dynamicPressurePa: number; readonly heatFluxWM2: number;
  readonly peakHeatFluxWM2: number; readonly peakDynamicPressurePa: number; readonly peakGLoad: number;
  readonly massKg: number; readonly propellantRemainingKg: number; readonly initialPropellantKg: number;
  readonly propellantReserveFraction: number; readonly throttle: number; readonly thrustN: number;
  readonly restartsRemaining: number; readonly ignitionsUsed: number;
  readonly entryBurnExecuted: boolean; readonly boostbackExecuted: boolean; readonly landingBurnExecuted: boolean;
  readonly drogueDeploy01: number; readonly mainDeploy01: number;
  readonly targetDownrangeM: number; readonly missDistanceM: number;
  readonly touchdownSpeedMS: number; readonly touchdownHorizontalSpeedMS: number;
  readonly saltwaterExposure: boolean; readonly recoveredUpright: boolean;
}
export interface RefurbishmentInput {
  readonly outcome: RecoveryOutcome; readonly peakHeatFluxWM2: number; readonly touchdownSpeedMS: number;
  readonly saltwaterExposure: boolean; readonly propellantReserveFraction?: number; readonly recoveredUpright?: boolean;
}
export interface RefurbishmentReport {
  readonly recoverable: boolean; readonly refurbishmentCostFraction: number; readonly hardwareSavingsPercent: number;
  readonly turnaroundDays: number; readonly wearIncrement: number;
  readonly thermalStress: number; readonly impactStress: number; readonly qualifiesForAutoRecovery: boolean;
}
export const DEFAULT_LANDING_ENGINE: EngineSpec = {
  id: 'booster-center-kerolox', name: 'Booster Center Engine', kind: 'rocket',
  dryMassKg: 470, maxThrustVacN: 914_000, maxThrustSLN: 845_000,
  ispVacS: 311, ispSLS: 282, exitAreaM2: 0.68, chamberPressurePa: 9_700_000, minThrottle: 0.2, gimbalRangeDeg: 15,
};
export const DEFAULT_BOOSTER_HARDWARE: BoosterHardwareConfig = {
  engineMinThrottle: 0.2, engineRestarts: 3, hasGridFins: true, hasRadarAltimeter: true,
  gpsSatCount: 4, hasChutes: false, hasWings: false, hasHumanPilot: false,
  landingEngineMaxThrustSLN: DEFAULT_LANDING_ENGINE.maxThrustSLN, dryMassKg: DEFAULT_BOOSTER_DRY_MASS_KG,
};
export const DEFAULT_MECO_STATE: BoosterMecoState = { altitudeM: 58_000, downrangeM: 45_000, crossrangeM: 0, vxMS: 1_750, vyMS: 0, vzMS: 520 };

/** Bridges a Test Stand RocketAnalysis or rocketPoint result into an EngineSpec. */
export function engineSpecFromRocketAnalysis(a: RocketPerformance): EngineSpec {
  return {
    id: 'test-stand-rocket', name: 'Test Stand Rocket', kind: 'rocket',
    dryMassKg: a.dryMassKg, maxThrustVacN: a.maxThrustVacN, maxThrustSLN: a.maxThrustSLN,
    ispVacS: a.ispVacS, ispSLS: a.ispSLS, exitAreaM2: a.exitAreaM2,
    chamberPressurePa: a.chamberPressurePa, minThrottle: a.minThrottle, gimbalRangeDeg: 15,
  };
}

/** Derives emergent physical recovery envelopes directly from real hardware attributes (Ruling 21). */
export function deriveBoosterCapabilities(hw: BoosterHardwareConfig): BoosterCapabilities {
  const minThrottle = clamp(hw.engineMinThrottle, 0.05, 1.0);
  const maxBurns = Math.max(0, Math.floor(hw.engineRestarts));
  const gps = Math.max(0, Math.floor(hw.gpsSatCount));
  const dryMassKg = Math.max(100, hw.dryMassKg ?? DEFAULT_BOOSTER_DRY_MASS_KG);
  const maxThrustSLN = Math.max(1, hw.landingEngineMaxThrustSLN ?? DEFAULT_LANDING_ENGINE.maxThrustSLN);
  const navPositionErrorM = gps >= 3 ? (hw.hasRadarAltimeter ? 4 : 12) : gps >= 1 ? 350 : 2_200;
  const altimeterNoiseM = hw.hasRadarAltimeter ? 1.5 : 120;
  const effectiveAimErrorM = hw.hasHumanPilot ? Math.min(navPositionErrorM, hw.hasWings ? 25 : 80) : navPositionErrorM;
  const effectiveAltimeterErrorM = hw.hasRadarAltimeter ? 1.5 : hw.hasHumanPilot ? 10 : 120;
  const minThrustN = maxThrustSLN * minThrottle;
  const dryLandingWeightN = dryMassKg * STANDARD_GRAVITY_MS2;
  const minLandingTwr = minThrustN / dryLandingWeightN;
  const canHover = minLandingTwr <= 1.0;
  return {
    navPositionErrorM, altimeterNoiseM, effectiveAimErrorM, effectiveAltimeterErrorM,
    minThrustN, dryLandingWeightN, minLandingTwr, canHover, requiresHoverslam: !canHover,
    canRestart: maxBurns >= 1, canEntryBurn: maxBurns >= 2, maxBurns,
    liftToDrag: hw.hasWings ? 2.2 : hw.hasGridFins ? 0.42 : 0.03,
    canChuteRecover: hw.hasChutes, canGlideFlyback: hw.hasWings,
    autonomousNavCapable: gps >= 3 && hw.hasRadarAltimeter, manualPilotAssist: hw.hasHumanPilot,
  };
}

type BurnKind = 'none' | 'boostback' | 'entry' | 'landing';

/** 64-bit 100 Hz headless Stage 1 booster return, entry burn, aero guidance & hoverslam simulator. */
export class BoosterRecoverySim {
  readonly mode: RecoveryMode;
  readonly hardware: BoosterHardwareConfig;
  readonly capabilities: BoosterCapabilities;
  private readonly engine: EngineSpec;
  private readonly worldQuery: IWorldQuery;
  private readonly cfg: { readonly dryMassKg: number; readonly initialPropKg: number; readonly targetX: number; readonly aimX: number; readonly altBiasM: number; readonly bodyCdA: number };
  private readonly state = new Float64Array(6);
  private simTimeSec = 0;
  private propKg: number;
  private outcome: RecoveryOutcome = 'active';
  private saltwaterExposure = false;
  private recoveredUpright = false;
  private burn = {
    kind: 'none' as BurnKind, restarts: 0, ignitions: 0, throttle: 0, thrustN: 0,
    done: { boostback: false, entry: false, landing: false }, exec: { boostback: false, entry: false, landing: false },
  };
  private chutes = { drogueCmd: false, mainCmd: false, drogue01: 0, main01: 0 };
  private peaks = { heat: 0, q: 0, g: 0, tdSpeed: 0, tdHoriz: 0 };
  private last = { mach: 0, rho: 0, q: 0, heat: 0 };

  constructor(options: BoosterRecoveryOptions) {
    this.mode = options.mode;
    const base = options.engineSpec
      ?? (options.rocketAnalysis ? engineSpecFromRocketAnalysis(options.rocketAnalysis) : DEFAULT_LANDING_ENGINE);
    const dryMassKg = Math.max(500, options.dryMassKg ?? options.hardware?.dryMassKg ?? DEFAULT_BOOSTER_DRY_MASS_KG);
    const hw: BoosterHardwareConfig = {
      ...DEFAULT_BOOSTER_HARDWARE, ...options.hardware,
      engineMinThrottle: options.hardware?.engineMinThrottle ?? base.minThrottle,
      landingEngineMaxThrustSLN: options.hardware?.landingEngineMaxThrustSLN ?? base.maxThrustSLN, dryMassKg,
    };
    this.hardware = hw;
    this.engine = { ...base, minThrottle: clamp(hw.engineMinThrottle, 0.05, 1.0) };
    this.capabilities = deriveBoosterCapabilities(hw);
    this.worldQuery = options.worldQuery ?? new WorldQuery({ includeJ2: false, includeThirdBodies: false });
    const defaultProp = options.mode === 'chute-splashdown' ? 0 : options.mode === 'rtls-pad' ? 38_000 : 14_000;
    const initialPropKg = Math.max(0, options.landingPropellantKg ?? defaultProp);
    this.propKg = initialPropKg;
    this.burn.restarts = this.capabilities.maxBurns;
    const nominalBargeX = this.capabilities.canEntryBurn && initialPropKg > 6_000 ? 322_000 : 345_000;
    const targetX = options.targetDownrangeM ?? (options.mode === 'rtls-pad' ? 0 : nominalBargeX);
    this.cfg = {
      dryMassKg, initialPropKg, targetX,
      aimX: targetX + (options.navBiasM ?? this.capabilities.effectiveAimErrorM),
      altBiasM: options.altimeterBiasM ?? (hw.hasRadarAltimeter ? 0.4 : hw.hasHumanPilot ? 6 : 65),
      bodyCdA: 24 + (hw.hasGridFins ? 8 : 0) + (hw.hasWings ? 14 : 0),
    };
    const m: BoosterMecoState = { ...DEFAULT_MECO_STATE, ...options.meco };
    this.state.set([m.downrangeM, m.crossrangeM, m.altitudeM, m.vxMS, m.vyMS, m.vzMS]);
  }

  private ignite(kind: Exclude<BurnKind, 'none'>): boolean {
    if (this.burn.kind === kind) return true;
    if (this.burn.kind !== 'none' || this.burn.restarts < 1 || this.propKg <= 0) return false;
    this.burn.restarts -= 1; this.burn.ignitions += 1; this.burn.kind = kind; this.burn.exec[kind] = true;
    return true;
  }

  private cutoff(): void { this.burn.kind = 'none'; this.burn.throttle = 0; this.burn.thrustN = 0; }

  private stepSub(dt: number): void {
    const x = this.state[0]!, y = this.state[1]!, z = this.state[2]!;
    const vx = this.state[3]!, vy = this.state[4]!, vz = this.state[5]!;
    const r = EARTH_BODY.radiusM + Math.max(0, z), g = EARTH_BODY.muM3S2 / (r * r);
    const atmo = this.worldQuery.sampleAtmosphere('earth', Math.max(0, z));
    const speed = Math.hypot(vx, vy, vz), mach = atmo.speedOfSoundMS > 1 ? speed / atmo.speedOfSoundMS : 0;
    const qPa = 0.5 * atmo.densityKgM3 * speed * speed;
    const heat = computeStagnationHeatFlux(atmo.densityKgM3, speed, 0.55);
    this.last = { mach, rho: atmo.densityKgM3, q: qPa, heat: heat.totalWM2 };
    if (heat.totalWM2 > this.peaks.heat) this.peaks.heat = heat.totalWM2;
    if (qPa > this.peaks.q) this.peaks.q = qPa;

    const mass = this.cfg.dryMassKg + this.propKg;
    const waveDrag = 1 + 0.35 * Math.exp(-(((mach - 1.15) / 0.45) ** 2));
    const mainEff = smooth01(this.chutes.main01);
    const totalCdA = this.cfg.bodyCdA * waveDrag
      + CHUTES.drogueCdA * smooth01(this.chutes.drogue01) * (1 - mainEff) + CHUTES.mainCdA * mainEff;
    const dragN = qPa * totalCdA, dragF = speed > 1e-4 ? -(dragN / mass) / speed : 0;
    let axAero = dragF * vx, ayAero = dragF * vy, azAero = dragF * vz;

    if (this.mode === 'chute-splashdown' && this.hardware.hasChutes && vz < 0) {
      if (!this.chutes.drogueCmd && mach < DROGUE_MAX_MACH && z < DROGUE_MAX_ALT_M) this.chutes.drogueCmd = true;
      if (!this.chutes.mainCmd && z < MAIN_MAX_ALT_M && qPa < MAIN_MAX_Q_PA) this.chutes.mainCmd = true;
      if (this.chutes.drogueCmd) this.chutes.drogue01 = Math.min(1, this.chutes.drogue01 + dt / 3.2);
      if (this.chutes.mainCmd) this.chutes.main01 = Math.min(1, this.chutes.main01 + dt / 7.5);
    }

    let axT = 0, ayT = 0, azT = 0;
    if (this.mode !== 'chute-splashdown') {
      const reserveKg = 3_600;
      if (this.mode === 'rtls-pad' && !this.burn.done.boostback && this.simTimeSec >= 3.0) {
        const tFall = (vz + Math.sqrt(Math.max(0, vz * vz + 2 * g * Math.max(0, z - 12_000)))) / g;
        const vxDes = (this.cfg.aimX - x) / Math.max(15, tFall * 1.12);
        if (this.burn.kind === 'none' && this.burn.restarts >= 2 && this.propKg > reserveKg && vx > vxDes + 25) this.ignite('boostback');
        if (this.burn.kind === 'boostback' && (vx <= vxDes || this.propKg <= reserveKg)) { this.cutoff(); this.burn.done.boostback = true; }
      }
      if (!this.burn.done.entry && this.burn.kind === 'none' && vz < -50 && z < ENTRY.startAltM && z > 22_000
        && this.burn.restarts >= 2 && this.propKg > reserveKg && (qPa > ENTRY.qPa || heat.totalWM2 > ENTRY.heatWM2 || speed > 1_350)) {
        this.ignite('entry');
      }
      if (this.burn.kind === 'entry' && (speed <= ENTRY.endSpeedMS || z < 23_000 || this.propKg <= reserveKg)) {
        this.cutoff(); this.burn.done.entry = true;
      }
      if (this.burn.kind === 'none' && vz < -20 && z < 45_000 && z > 800) {
        const tFall = clamp(z / Math.max(40, -vz), 2, 110);
        const tau = mass / Math.max(1, 0.5 * atmo.densityKgM3 * totalCdA * Math.max(10, speed));
        const tauH = tau * (1 - Math.exp(-tFall / Math.max(1, tau))), aMax = (dragN * this.capabilities.liftToDrag) / mass;
        axAero += clamp((this.cfg.aimX - (x + vx * tauH)) / Math.max(12, tFall * 0.45), -aMax, aMax);
        ayAero += clamp(-(y + vy * tauH) / Math.max(12, tFall * 0.45), -aMax, aMax);
      }

      const zSensed = z + this.cfg.altBiasM;
      const minT = this.engine.minThrottle;
      const uNom = Math.max(0.82, minT + 0.5 * (1 - minT));
      const evalInput = (u: number) => ({
        throttle: u, ambientPressurePa: atmo.pressurePa, airDensityKgM3: atmo.densityKgM3,
        altitudeM: Math.max(0, z), mach, propellantAvailableKg: this.propKg,
      });
      if (!this.burn.done.landing && this.burn.kind === 'none' && vz < -12 && z < 12_000 && this.burn.restarts >= 1 && this.propKg > 0) {
        const engNom = evaluateEngine(this.engine, evalInput(uNom));
        const azAeroUp = Math.max(0, azAero);
        const aRough = Math.max(2, engNom.thrustN / mass + 0.5 * azAeroUp - g);
        const dmEst = Math.min(this.propKg, engNom.massFlowKgS * (speed / aRough));
        const mEff = Math.max(this.cfg.dryMassKg, mass - dmEst / 3);
        const thrustMid = Math.max(0, engNom.thrustN - 0.5 * Math.max(0, EARTH_BODY.seaLevelPressurePa - atmo.pressurePa) * this.engine.exitAreaM2);
        const aThrustNet = thrustMid / mEff - g;
        const zStop = aThrustNet > 0.5
          ? (azAeroUp > 0.05
            ? ((speed * speed) / (2 * azAeroUp)) * Math.log(1 + azAeroUp / aThrustNet)
            : (speed * speed) / (2 * aThrustNet))
          : 3_000;
        const zIgn = zStop + (this.capabilities.canHover ? 24 : 0);
        if (zSensed <= zIgn) this.ignite('landing');
      }

      if (this.burn.kind !== 'none' && this.propKg > 0) {
        let scale = 1, uCmd = 1.0, dx = 0, dy = 0, dz = 1;
        if (this.burn.kind === 'boostback') { scale = 3; dx = -1; dz = 0.08; }
        else if (this.burn.kind === 'entry') {
          scale = 2.5; uCmd = 0.9;
          const invS = 1 / Math.max(1, speed); dx = -vx * invS; dy = -vy * invS; dz = -vz * invS;
        } else {
          const vDown = Math.max(0, -vz), zFlare = this.capabilities.canHover ? 2.5 : 0.3;
          const hEff = Math.max(0.25, zSensed - zFlare), tGo = clamp(Math.max(0.3, zSensed) / Math.max(1.5, vDown), 0.15, 25);
          const vCap = clamp((zSensed - 40) * 0.12, 0, 35);
          const vxTgt = vCap > 0 ? clamp((this.cfg.aimX - x) / Math.max(4, tGo), -vCap, vCap) : 0;
          const vyTgt = vCap > 0 ? clamp(-y / Math.max(4, tGo), -vCap, vCap) : 0;
          const aLatMax = Math.max(g, evaluateEngine(this.engine, evalInput(uNom)).thrustN / mass) * Math.sin(zSensed > 35 ? 0.28 : 0.14);
          const axReq = clamp((vxTgt - vx) / Math.max(0.8, tGo * 0.3), -aLatMax, aLatMax);
          const ayReq = clamp((vyTgt - vy) / Math.max(0.8, tGo * 0.3), -aLatMax, aLatMax);
          const aVertReq = this.capabilities.canHover && (vDown <= 3.5 || zSensed <= zFlare + 2)
            ? (vDown - clamp(1.1 + 0.18 * Math.max(0, zSensed), 1.1, 3.5)) / 0.4
            : Math.max(0, vDown * vDown - 0.81) / (2 * hEff);
          if (!this.capabilities.canHover && (vz > 0.1 || (vDown <= 0.4 && zSensed <= 6))) {
            this.cutoff(); this.burn.done.landing = true; scale = 0;
          } else {
            const tzReq = Math.max(0, mass * (g + aVertReq - 0.5 * Math.max(0, azAero)));
            const txReq = mass * axReq, tyReq = mass * ayReq, tTot = Math.hypot(txReq, tyReq, tzReq);
            uCmd = clamp((tTot + Math.max(0, atmo.pressurePa) * this.engine.exitAreaM2) / this.engine.maxThrustVacN, minT, 1.0);
            const invT = tTot > 1 ? 1 / tTot : 0; dx = txReq * invT; dy = tyReq * invT; dz = tTot > 1 ? tzReq * invT : 1;
          }
        }
        if (scale > 0) {
          const eng: EngineSpec = scale === 1 ? this.engine : {
            ...this.engine, maxThrustVacN: this.engine.maxThrustVacN * scale,
            maxThrustSLN: this.engine.maxThrustSLN * scale, exitAreaM2: this.engine.exitAreaM2 * scale,
          };
          const b = integrateBurn(eng, evalInput(uCmd), this.cfg.dryMassKg, dt);
          this.propKg = Math.max(0, this.propKg - b.consumedKg);
          this.burn.throttle = uCmd; this.burn.thrustN = b.thrustN;
          const dLen = Math.hypot(dx, dy, dz) || 1, aT = b.thrustN / b.midpointMassKg;
          axT = aT * (dx / dLen); ayT = aT * (dy / dLen); azT = aT * (dz / dLen);
          if (this.propKg <= 1e-6) { this.propKg = 0; this.cutoff(); }
        }
      } else { this.burn.throttle = 0; this.burn.thrustN = 0; }
    }

    const ax = axAero + axT, ay = ayAero + ayT, az = azAero + azT - g + (vx * vx + vy * vy) / r;
    const gLoad = Math.hypot(ax, ay, azAero + azT) / STANDARD_GRAVITY_MS2;
    if (gLoad > this.peaks.g) this.peaks.g = gLoad;
    this.state[3] = vx + ax * dt; this.state[4] = vy + ay * dt; this.state[5] = vz + az * dt;
    this.state[0] = x + 0.5 * (vx + this.state[3]!) * dt;
    this.state[1] = y + 0.5 * (vy + this.state[4]!) * dt;
    this.state[2] = z + 0.5 * (vz + this.state[5]!) * dt;
    this.simTimeSec += dt;
    if (this.state[2]! <= 0) this.resolveTouchdown();
  }

  private resolveTouchdown(): void {
    this.state[2] = 0; this.cutoff();
    const tdSpeed = Math.hypot(this.state[3]!, this.state[4]!, this.state[5]!), tdHoriz = Math.hypot(this.state[3]!, this.state[4]!);
    this.peaks.tdSpeed = tdSpeed; this.peaks.tdHoriz = tdHoriz;
    const missM = Math.hypot(this.state[0]! - this.cfg.targetX, this.state[1]!);
    if (this.mode === 'chute-splashdown') {
      this.saltwaterExposure = true; this.recoveredUpright = false;
      this.outcome = tdSpeed <= CHUTES.safeMS ? 'recovered-ocean' : 'impact-destroyed';
      return;
    }
    const soft = tdSpeed <= 5.5 && tdHoriz <= 3.5;
    const radius = this.mode === 'barge-propulsive' ? BARGE_DECK_RADIUS_M : PAD_RADIUS_M;
    const onTarget = soft && missM <= radius;
    const overOcean = this.mode === 'barge-propulsive' ? missM > radius : this.state[0]! > 5_000;
    this.recoveredUpright = onTarget; this.saltwaterExposure = !onTarget && overOcean;
    this.outcome = onTarget ? (this.mode === 'barge-propulsive' ? 'recovered-barge' : 'recovered-pad')
      : soft && overOcean ? 'recovered-ocean' : 'impact-destroyed';
  }

  /** Advances the simulation by dtSec in fixed <= 10 ms (100 Hz) steps. */
  step(dtSec: number): BoosterRecoveryState {
    if (this.outcome !== 'active' || !Number.isFinite(dtSec) || dtSec <= 0) return this.getState();
    for (let rem = dtSec; rem > 1e-9 && this.outcome === 'active'; ) { const sub = Math.min(BOOSTER_FIXED_DT_SEC, rem); this.stepSub(sub); rem -= sub; }
    return this.getState();
  }
  /** Runs the booster descent until touchdown or maxTimeSec. */
  runUntilComplete(maxTimeSec = 1_200): BoosterRecoveryState {
    for (let t = 0; this.outcome === 'active' && t < maxTimeSec; t += 1) this.step(Math.min(1, maxTimeSec - t));
    return this.getState();
  }
  getState(): BoosterRecoveryState {
    const x = this.state[0]!, y = this.state[1]!, z = this.state[2]!;
    const vx = this.state[3]!, vy = this.state[4]!, vz = this.state[5]!;
    const phase: RecoveryPhase = this.outcome !== 'active' ? 'touchdown'
      : this.burn.kind === 'boostback' ? 'boostback' : this.burn.kind === 'entry' ? 'entry-burn'
      : this.burn.kind === 'landing' ? 'landing-burn' : this.chutes.mainCmd ? 'chute-main'
      : this.chutes.drogueCmd ? 'chute-drogue' : z < 45_000 && vz < 0 ? 'aero-descent' : 'coast';
    return {
      simTimeSec: this.simTimeSec, mode: this.mode, phase, outcome: this.outcome,
      altitudeM: Math.max(0, z), downrangeM: x, crossrangeM: y, vxMS: vx, vyMS: vy, vzMS: vz,
      speedMS: Math.hypot(vx, vy, vz), horizontalSpeedMS: Math.hypot(vx, vy),
      mach: this.last.mach, densityKgM3: this.last.rho, dynamicPressurePa: this.last.q,
      heatFluxWM2: this.last.heat, peakHeatFluxWM2: this.peaks.heat, peakDynamicPressurePa: this.peaks.q,
      peakGLoad: this.peaks.g, massKg: this.cfg.dryMassKg + this.propKg, propellantRemainingKg: this.propKg,
      initialPropellantKg: this.cfg.initialPropKg,
      propellantReserveFraction: this.cfg.initialPropKg > 0 ? this.propKg / this.cfg.initialPropKg : 0,
      throttle: this.burn.throttle, thrustN: this.burn.thrustN, restartsRemaining: this.burn.restarts,
      ignitionsUsed: this.burn.ignitions, entryBurnExecuted: this.burn.exec.entry,
      boostbackExecuted: this.burn.exec.boostback, landingBurnExecuted: this.burn.exec.landing,
      drogueDeploy01: this.chutes.drogue01, mainDeploy01: this.chutes.main01,
      targetDownrangeM: this.cfg.targetX, missDistanceM: Math.hypot(x - this.cfg.targetX, y),
      touchdownSpeedMS: this.peaks.tdSpeed, touchdownHorizontalSpeedMS: this.peaks.tdHoriz,
      saltwaterExposure: this.saltwaterExposure, recoveredUpright: this.recoveredUpright,
    };
  }
}

/** Computes refurbishment cost, hardware savings, calendar turnaround, wear & prove-it-once qualification. */
export function evaluateRefurbishment(input: RefurbishmentInput): RefurbishmentReport {
  const recoverable = input.outcome === 'recovered-ocean' || input.outcome === 'recovered-barge' || input.outcome === 'recovered-pad';
  const thermalStress = clamp((input.peakHeatFluxWM2 - 60_000) / 340_000, 0, 1);
  if (!recoverable) return { recoverable: false, refurbishmentCostFraction: 1, hardwareSavingsPercent: 0, turnaroundDays: 0, wearIncrement: 1, thermalStress, impactStress: 1, qualifiesForAutoRecovery: false };
  const salty = input.saltwaterExposure || input.outcome === 'recovered-ocean';
  const impactStress = clamp((input.touchdownSpeedMS - (salty ? 5.0 : 2.0)) / (salty ? 10.0 : 6.0), 0, 1);
  const isPad = input.outcome === 'recovered-pad';
  const refurbishmentCostFraction = salty
    ? clamp(0.52 + 0.14 * thermalStress + 0.10 * impactStress, 0.45, 0.9)
    : clamp((isPad ? 0.175 : 0.215) + 0.16 * thermalStress + 0.12 * impactStress, 0.15, 0.65);
  const turnaroundDays = (salty ? 16.0 : isPad ? 4.0 : 5.0) + (salty ? 6.0 : 4.5) * thermalStress + (salty ? 4.0 : 3.0) * impactStress;
  const wearIncrement = (salty ? 0.18 : 0.04) + (salty ? 0.10 : 0.07) * thermalStress + (salty ? 0.08 : 0.06) * impactStress;
  const upright = input.recoveredUpright ?? (input.outcome === 'recovered-barge' || input.outcome === 'recovered-pad');
  const qualifiesForAutoRecovery = upright && !salty && (input.propellantReserveFraction ?? 0) >= AUTO_RECOVERY_MIN_PROP_RESERVE && input.touchdownSpeedMS < AUTO_RECOVERY_MAX_TOUCHDOWN_MS;
  return { recoverable: true, refurbishmentCostFraction, hardwareSavingsPercent: (1 - refurbishmentCostFraction) * 100, turnaroundDays, wearIncrement, thermalStress, impactStress, qualifiesForAutoRecovery };
}
