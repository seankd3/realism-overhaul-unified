import type { EngineAnalysis, EngineDesign } from '../../contracts/engine.ts';
import type { ProgramCapabilities } from '../../data/tech.ts';
import {
  evaluateTestStandCapability, type TestStandInstrumentLevel,
} from '../../program/factoryAndTooling.ts';
import {
  applyRootCauseFix, createEngineMaturity, evaluateBurnTelemetry,
  type BurnEvaluationResult, type BurnTelemetryContext,
  type EngineFaultState, type EngineMaturity, type HardwareFaultId,
} from '../../program/hardwareFaults.ts';
import type { ReferenceEnvironmentId } from '../../program/propulsionDesign.ts';
import type { StaticFireRecord } from '../../program/progression.ts';
import { jetIspS, tempLimitForDesign } from './testStandConfig.ts';

export type TestStandState = 'idle' | 'igniting' | 'firing' | 'aborted' | 'completed' | 'failed';
export type TestStandOutcome = 'idle' | 'running' | 'completed' | 'aborted' | 'failed';
export type StandFailureKind = NonNullable<StaticFireRecord['failure']>;

export interface TelemetrySample {
  readonly tSec: number; readonly pressureBar: number; readonly tempK: number;
  readonly thrustN: number; readonly throttle: number;
}

export interface TestStandRunnerSnapshot {
  readonly state: TestStandState; readonly burnSec: number; readonly targetBurnSec: number;
  readonly throttle: number; readonly speedMultiplier: 1 | 4;
  readonly chamberPressureBar: number; readonly pressureLimitBar: number;
  readonly throatTempK: number; readonly tempLimitK: number;
  readonly throatHeat01: number; readonly thermalZone: 'nominal' | 'amber' | 'crimson';
  readonly thrustN: number; readonly maxThrustN: number; readonly ispS: number;
  readonly vibration01: number; readonly thermalDamage01: number;
  readonly peakPressureBar: number; readonly peakTempK: number; readonly peakThrustN: number;
  readonly propellantUsedKg: number; readonly history: readonly TelemetrySample[];
  readonly maturity: EngineMaturity;
  readonly activeFaults: readonly EngineFaultState[];
  readonly newlyDiscoveredFaults: readonly EngineFaultState[];
  readonly anomalyCause?: string; readonly failureKind?: StandFailureKind;
}

export interface TestStandStepResult {
  readonly finished: boolean; readonly outcome: TestStandOutcome;
  readonly anomalyCause?: string; readonly burnEvaluation?: BurnEvaluationResult;
}

const AMBIENT_TEMP_K = 293;
const IGNITION_RAMP_SEC = 1.2;
const MAX_HISTORY_SAMPLES = 240;
const SAMPLE_INTERVAL_SEC = 0.25;
const SUBSTEP_MAX_SEC = 0.1;
const clamp = (value: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, value));

export class TestStandRunner {
  private design: EngineDesign;
  private analysis: EngineAnalysis;
  private capabilities: ProgramCapabilities;
  private maturity: EngineMaturity;
  private burnStartMaturity: EngineMaturity;
  private lastEvaluation: BurnEvaluationResult | null = null;
  private state: TestStandState = 'idle';
  private burnSec = 0; private ignitionSec = 0; private targetBurnSec: number;
  private throttle = 1; private maxThrottle = 0; private speedMultiplier: 1 | 4 = 1;
  private chamberPressureBar = 0; private throatTempK = AMBIENT_TEMP_K;
  private thrustN = 0; private ispS = 0; private vibration01 = 0;
  private thermalDamage01 = 0; private overPressureSec = 0;
  private peakPressureBar = 0; private peakTempK = AMBIENT_TEMP_K; private peakThrustN = 0;
  private propellantUsedKg = 0; private sampleClockSec = 0;
  private history: TelemetrySample[] = [];
  private anomalyCause?: string; private failureKind?: StandFailureKind;
  private finishedEmitted = false;
  private instrumentLevel: TestStandInstrumentLevel;
  private environment: ReferenceEnvironmentId;

  constructor(
    design: EngineDesign, analysis: EngineAnalysis, capabilities: ProgramCapabilities,
    targetBurnSec = 30, maturity?: EngineMaturity,
    instrumentLevel: TestStandInstrumentLevel = 1, environment: ReferenceEnvironmentId = 'aurelia',
  ) {
    this.design = design; this.analysis = analysis; this.capabilities = capabilities;
    this.targetBurnSec = Math.max(5, targetBurnSec);
    this.maturity = maturity ?? createEngineMaturity(design);
    this.burnStartMaturity = this.maturity;
    this.instrumentLevel = instrumentLevel; this.environment = environment;
  }

  configure(design: EngineDesign, analysis: EngineAnalysis, capabilities: ProgramCapabilities, maturity?: EngineMaturity): void {
    this.design = design; this.analysis = analysis; this.capabilities = capabilities;
    this.maturity = maturity ?? createEngineMaturity(design);
    this.burnStartMaturity = this.maturity;
    this.reset();
  }

  updateCapabilities(analysis: EngineAnalysis, capabilities: ProgramCapabilities): void {
    this.analysis = analysis;
    this.capabilities = capabilities;
  }

  setMaturity(maturity: EngineMaturity): void {
    this.maturity = maturity;
    this.burnStartMaturity = maturity;
    this.lastEvaluation = null;
  }

  getMaturity(): EngineMaturity { return this.maturity; }
  getLastBurnEvaluation(): BurnEvaluationResult | null { return this.lastEvaluation; }
  setInstrumentLevel(level: TestStandInstrumentLevel): void { this.instrumentLevel = level; }
  setEnvironment(env: ReferenceEnvironmentId): void {
    if (this.state === 'igniting' || this.state === 'firing') return;
    this.environment = env;
  }
  setTargetBurnSec(seconds: number): void { this.targetBurnSec = clamp(seconds, 5, 180); }
  setSpeedMultiplier(multiplier: 1 | 4): void { this.speedMultiplier = multiplier; }
  setThrottle(value: number): void { this.throttle = clamp(Number.isFinite(value) ? value : 0, 0, 1); }

  applyFaultFix(faultId: HardwareFaultId): EngineMaturity | null {
    if (this.state === 'igniting' || this.state === 'firing') return null;
    const next = applyRootCauseFix(this.maturity, faultId);
    if (next === this.maturity) return null;
    this.maturity = next;
    this.burnStartMaturity = next;
    if (this.lastEvaluation) {
      this.lastEvaluation = {
        ...this.lastEvaluation,
        maturity: next,
        activeFaults: this.lastEvaluation.activeFaults.filter((f) => f.id !== faultId),
        newlyDiscovered: this.lastEvaluation.newlyDiscovered.filter((f) => f.id !== faultId),
      };
    }
    return next;
  }

  reset(): void {
    this.state = 'idle';
    this.burnSec = this.ignitionSec = this.maxThrottle = 0;
    this.chamberPressureBar = this.thrustN = this.ispS = this.vibration01 = 0;
    this.thermalDamage01 = this.overPressureSec = this.peakPressureBar = this.peakThrustN = 0;
    this.propellantUsedKg = this.sampleClockSec = 0;
    this.throatTempK = this.peakTempK = AMBIENT_TEMP_K;
    this.history = [];
    this.anomalyCause = this.failureKind = undefined;
    this.finishedEmitted = false;
    this.burnStartMaturity = this.maturity;
    this.lastEvaluation = null;
  }

  ignite(): boolean {
    if (this.state === 'igniting' || this.state === 'firing') return false;
    this.reset();
    if (!this.analysis.unlocked) {
      this.state = 'failed';
      this.failureKind = 'ignition';
      this.anomalyCause = 'Hardware locked: unlock required propulsion or materials tier first.';
      return false;
    }
    if (this.design.kind === 'rocket' && this.environment === 'vacuum' && !evaluateTestStandCapability(this.instrumentLevel, 0).vacuumCellEnabled) {
      this.state = 'failed';
      this.failureKind = 'ignition';
      this.anomalyCause = 'Upgrade to Lv 3 Vacuum Cell to fire vacuum tests';
      return false;
    }
    if (this.analysis.kind === 'jet' && !this.analysis.operable) {
      this.state = 'failed';
      this.failureKind = 'ignition';
      this.anomalyCause = this.design.kind === 'jet' && this.design.cycle === 'ramjet'
        ? 'Ramjet requires supersonic inlet airflow (Mach >= 1.5) to light.'
        : 'Combustor flameout: turbine inlet temperature or pressure ratio outside operable envelope.';
      return false;
    }
    this.state = 'igniting';
    if (this.throttle < 0.2) this.throttle = 1;
    this.pushSample();
    return true;
  }

  abort(): boolean {
    if (this.state !== 'igniting' && this.state !== 'firing') return false;
    const tempLimitK = tempLimitForDesign(this.design, this.analysis);
    const ratio = this.throatTempK / Math.max(1, tempLimitK);
    this.state = 'aborted';
    this.failureKind = undefined;
    this.anomalyCause = ratio >= 0.82
      ? `Manual emergency cutoff saved test article at ${Math.round(this.throatTempK)} K (${Math.round(ratio * 100)}% of ${Math.round(tempLimitK)} K redline).`
      : `Manual test cutoff at T+${this.burnSec.toFixed(1)} s — hardware intact and telemetry banked.`;
    this.haltBurn();
    return true;
  }

  step(dtSec: number): TestStandStepResult {
    const rawDt = Math.max(0, Number.isFinite(dtSec) ? dtSec : 0);
    if (this.state === 'igniting' || this.state === 'firing') {
      let remaining = rawDt * this.speedMultiplier;
      while (remaining > 1e-9 && (this.state === 'igniting' || this.state === 'firing')) {
        const dt = Math.min(SUBSTEP_MAX_SEC, remaining);
        remaining -= dt;
        this.stepActive(dt);
      }
    } else if (rawDt > 0 && this.throatTempK > AMBIENT_TEMP_K + 0.5) {
      this.throatTempK += (AMBIENT_TEMP_K - this.throatTempK) * (1 - Math.exp(-rawDt / 5.5));
      this.vibration01 = Math.max(0, this.vibration01 - rawDt * 2.5);
    }

    const terminal = this.state === 'completed' || this.state === 'aborted' || this.state === 'failed';
    const finished = terminal && !this.finishedEmitted;
    if (finished) this.finishedEmitted = true;
    const outcome: TestStandOutcome = this.state === 'idle'
      ? 'idle' : this.state === 'igniting' || this.state === 'firing' ? 'running' : this.state;
    return {
      finished, outcome,
      ...(this.anomalyCause ? { anomalyCause: this.anomalyCause } : {}),
      ...(finished && this.lastEvaluation ? { burnEvaluation: this.lastEvaluation } : {}),
    };
  }

  buildBurnTelemetryContext(): BurnTelemetryContext {
    const inletMach = this.design.kind === 'jet' && this.design.cycle === 'ramjet' ? this.design.inletMach : 0;
    const speedMult = evaluateTestStandCapability(this.instrumentLevel, this.burnSec).faultDiscoverySpeedMultiplier;
    const isVacuum = this.design.kind === 'rocket' && this.environment === 'vacuum';
    return {
      burnDurationSec: this.burnSec * speedMult,
      throttle: this.maxThrottle || this.effectiveThrottle(),
      environment: isVacuum ? 'vacuum' : 'sea-level',
      ...(isVacuum ? { isRestart: true } : {}),
      ...(inletMach > 0 ? { inletMach } : {}),
      source: 'test-stand',
    };
  }

  buildStaticFireRecord(): StaticFireRecord {
    const operatingPoint: StaticFireRecord['operatingPoint'] = this.analysis.kind === 'rocket'
      ? { kind: 'rocket', chamberPressureBar: Math.max(1, this.peakPressureBar || this.analysis.chamberPressureBar) }
      : { kind: 'jet', turbineInletTempK: this.analysis.turbineInletTempK };
    const durationSec = this.failureKind === 'ignition' ? 0 : Math.max(0.1, this.burnSec);
    return { durationSec, operatingPoint, ...(this.failureKind ? { failure: this.failureKind } : {}) };
  }

  getState(): TestStandRunnerSnapshot {
    const tempLimitK = tempLimitForDesign(this.design, this.analysis);
    const heatRatio = (this.throatTempK - AMBIENT_TEMP_K) / Math.max(1, tempLimitK - AMBIENT_TEMP_K);
    const limitFrac = this.throatTempK / Math.max(1, tempLimitK);
    const thermalZone = limitFrac >= 0.93 ? 'crimson' : limitFrac >= 0.80 ? 'amber' : 'nominal';
    const pressureLimitBar = this.analysis.kind === 'rocket'
      ? this.analysis.pressureLimitBar : Math.max(10, this.capabilities.maxChamberPressureBar * 0.6);
    const maxThrustN = this.analysis.kind === 'rocket'
      ? Math.max(1, this.environment === 'vacuum' ? this.analysis.maxThrustVacN : this.analysis.maxThrustSLN)
      : Math.max(1, this.analysis.thrustN);
    const maturity = this.state === 'firing' && this.lastEvaluation ? this.lastEvaluation.maturity : this.maturity;
    return {
      state: this.state, burnSec: this.burnSec, targetBurnSec: this.targetBurnSec,
      throttle: this.throttle, speedMultiplier: this.speedMultiplier,
      chamberPressureBar: this.chamberPressureBar, pressureLimitBar,
      throatTempK: this.throatTempK, tempLimitK, throatHeat01: clamp(heatRatio, 0, 1.2), thermalZone,
      thrustN: this.thrustN, maxThrustN, ispS: this.ispS,
      vibration01: this.vibration01, thermalDamage01: this.thermalDamage01,
      peakPressureBar: this.peakPressureBar, peakTempK: this.peakTempK, peakThrustN: this.peakThrustN,
      propellantUsedKg: this.propellantUsedKg, history: this.history, maturity,
      activeFaults: this.lastEvaluation?.activeFaults ?? [],
      newlyDiscoveredFaults: this.lastEvaluation?.newlyDiscovered ?? [],
      ...(this.anomalyCause ? { anomalyCause: this.anomalyCause } : {}),
      ...(this.failureKind ? { failureKind: this.failureKind } : {}),
    };
  }

  private effectiveThrottle(): number {
    return this.design.kind === 'rocket' && this.design.cycle === 'solid' ? 1 : clamp(this.throttle, 0.08, 1);
  }

  private haltBurn(): void {
    this.chamberPressureBar = this.thrustN = this.vibration01 = 0;
    const evalResult = evaluateBurnTelemetry(this.burnStartMaturity, this.buildBurnTelemetryContext());
    this.maturity = this.burnStartMaturity = evalResult.maturity;
    this.lastEvaluation = evalResult;
    this.pushSample();
  }

  private stepActive(dt: number): void {
    let ramp = 1;
    if (this.state === 'igniting') {
      this.ignitionSec += dt;
      ramp = clamp(this.ignitionSec / IGNITION_RAMP_SEC, 0, 1);
      if (this.ignitionSec >= IGNITION_RAMP_SEC) this.state = 'firing';
    } else {
      this.burnSec += dt;
      this.maxThrottle = Math.max(this.maxThrottle, this.effectiveThrottle());
    }

    const th = this.effectiveThrottle() * ramp;
    const tempLimitK = tempLimitForDesign(this.design, this.analysis);
    let targetPressureBar = 0, targetThrustN = 0, stressRatio = 0, pressureRatio = 0;

    if (this.design.kind === 'rocket' && this.analysis.kind === 'rocket') {
      const isVacuum = this.design.kind === 'rocket' && this.environment === 'vacuum';
      targetPressureBar = this.analysis.chamberPressureBar * th;
      targetThrustN = (isVacuum ? this.analysis.maxThrustVacN : this.analysis.maxThrustSLN) * th;
      this.ispS = isVacuum ? this.analysis.ispVacS : this.analysis.ispSLS;
      const fluxRatio = (this.analysis.throatHeatFluxWM2 / Math.max(1, this.analysis.heatFluxLimitWM2))
        * Math.pow(Math.max(0.05, th), 0.85);
      pressureRatio = targetPressureBar / Math.max(1, this.analysis.pressureLimitBar);
      stressRatio = Math.max(fluxRatio, pressureRatio) + (this.analysis.flowSeparation ? 0.08 * th : 0);
      this.propellantUsedKg += this.analysis.massFlowKgS * th * dt;
    } else if (this.design.kind === 'jet' && this.analysis.kind === 'jet') {
      const pr = this.design.cycle === 'ramjet' ? 4.5 : this.design.pressureRatio;
      targetPressureBar = 1.01325 * (1 + (pr - 1) * th);
      targetThrustN = this.analysis.thrustN * th;
      this.ispS = jetIspS(this.analysis);
      const hotK = this.design.cycle === 'ramjet' ? this.design.combustorTempK : this.design.turbineInletTempK;
      stressRatio = (hotK / Math.max(1, tempLimitK)) * (0.32 + 0.68 * th);
      this.propellantUsedKg += this.analysis.massFlowKgS * th * dt;
    }

    const response = 1 - Math.exp(-dt / 0.22);
    this.chamberPressureBar += (targetPressureBar - this.chamberPressureBar) * response;
    this.thrustN += (targetThrustN - this.thrustN) * response;

    const heatFrac = stressRatio <= 1 ? 0.16 + 0.82 * stressRatio : 1.04 + 0.9 * (stressRatio - 1);
    const eqTempK = AMBIENT_TEMP_K + (tempLimitK - AMBIENT_TEMP_K) * heatFrac;
    const tauHeat = stressRatio > 1 ? 4.4 : 6.4;
    this.throatTempK += (eqTempK - this.throatTempK) * (1 - Math.exp(-dt / (eqTempK >= this.throatTempK ? tauHeat : 5.2)));

    const ignitionSpike = this.state === 'igniting' ? 0.35 * Math.sin(ramp * Math.PI) : 0;
    const overStressVib = Math.max(0, stressRatio - 0.85) * 0.7;
    const sepVib = this.analysis.kind === 'rocket' && this.analysis.flowSeparation ? 0.18 : 0;
    const faultVib = (this.lastEvaluation?.activeFaults.length ?? 0) > 0 ? 0.18 : 0;
    this.vibration01 = clamp(0.14 * th + ignitionSpike + overStressVib + sepVib + faultVib, 0, 1);

    this.peakPressureBar = Math.max(this.peakPressureBar, this.chamberPressureBar);
    this.peakTempK = Math.max(this.peakTempK, this.throatTempK);
    this.peakThrustN = Math.max(this.peakThrustN, this.thrustN);

    if (this.throatTempK >= tempLimitK) {
      const overshoot = (this.throatTempK - tempLimitK) / Math.max(120, tempLimitK * 0.12);
      this.thermalDamage01 = clamp(this.thermalDamage01 + dt * (0.28 + 0.95 * overshoot), 0, 1);
    } else if (this.throatTempK < tempLimitK * 0.9) {
      this.thermalDamage01 = Math.max(0, this.thermalDamage01 - dt * 0.08);
    }
    this.overPressureSec = pressureRatio > 1.38
      ? this.overPressureSec + dt * (pressureRatio - 1.25)
      : Math.max(0, this.overPressureSec - dt * 0.3);

    this.sampleClockSec += dt;
    if (this.sampleClockSec >= SAMPLE_INTERVAL_SEC) {
      this.sampleClockSec = 0;
      if (this.state === 'firing') {
        this.lastEvaluation = evaluateBurnTelemetry(this.burnStartMaturity, this.buildBurnTelemetryContext());
      }
      this.pushSample();
    }

    if (this.thermalDamage01 >= 1 || this.overPressureSec >= 2.2) {
      this.triggerFailure(tempLimitK, pressureRatio);
      return;
    }

    if (this.state === 'firing' && this.burnSec >= this.targetBurnSec) {
      this.state = 'completed';
      this.burnSec = this.targetBurnSec;
      this.haltBurn();
    }
  }

  private triggerFailure(tempLimitK: number, pressureRatio: number): void {
    this.state = 'failed';
    const peakP = this.peakPressureBar.toFixed(1);
    const peakT = Math.round(this.throatTempK);
    const limT = Math.round(tempLimitK);
    if (this.design.kind === 'jet') {
      this.failureKind = this.design.cycle === 'ramjet' ? 'pressure-loss' : 'turbine';
      this.anomalyCause = this.design.cycle === 'ramjet'
        ? `Combustor unstart at ${peakT} K (exceeded ${limT} K thermal ceiling).`
        : `Turbine blade creep failure: hot section hit ${peakT} K (alloy limit ${limT} K).`;
    } else if (this.overPressureSec >= 2.2 && this.thermalDamage01 < 1) {
      this.failureKind = 'pressure-loss';
      const pLim = this.analysis.kind === 'rocket' ? this.analysis.pressureLimitBar.toFixed(0) : '35';
      this.anomalyCause = `Chamber over-pressure rupture at ${peakP} bar (exceeded ${pLim} bar metallurgy limit).`;
    } else {
      this.failureKind = pressureRatio > 1.25 && this.analysis.kind === 'rocket'
        && this.analysis.pressureMargin < this.analysis.thermalMargin ? 'pressure-loss' : 'burn-through';
      const alloy = this.design.nozzleAlloy === 'nozzle-alloy' ? 'Inconel-718' : '301 stainless';
      this.anomalyCause = `Throat burn-through at T+${this.burnSec.toFixed(1)} s: wall reached ${peakT} K (exceeded ${limT} K ${alloy} ceiling at ${peakP} bar).`;
    }
    this.haltBurn();
  }

  private pushSample(): void {
    this.history.push({
      tSec: this.burnSec, pressureBar: this.chamberPressureBar,
      tempK: this.throatTempK, thrustN: this.thrustN, throttle: this.throttle,
    });
    if (this.history.length > MAX_HISTORY_SAMPLES) {
      this.history.splice(0, this.history.length - MAX_HISTORY_SAMPLES);
    }
  }
}
