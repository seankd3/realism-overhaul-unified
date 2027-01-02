import type { PerspectiveCamera, Scene } from 'three/webgpu';
import type { EngineAnalysis, EngineDesign } from '../../contracts/engine.ts';
import type { EngineSpec } from '../../contracts/hardware.ts';
import type { TechDisciplineId } from '../../contracts/program.ts';
import type { SceneId, TimeOfDay } from '../../contracts/scenes.ts';
import type { CertifiedEngineEntry } from '../../contracts/session.ts';
import type { ProgramCapabilities } from '../../data/tech.ts';
import { EARTH_BODY } from '../../data/worlds.ts';
import { KarmanAudioEngine } from '../../experience/audio.ts';
import { designKey } from '../../program/engineArchitect.ts';
import type { TestStandInstrumentLevel } from '../../program/factoryAndTooling.ts';
import {
  createEngineMaturity,
  type BurnEvaluationResult,
  type EngineMaturity,
  type HardwareFaultId,
} from '../../program/hardwareFaults.ts';
import {
  REFERENCE_AMBIENT_PRESSURES_PA,
  type EngineArchitectureProfile,
  type ReferenceEnvironmentId,
} from '../../program/propulsionDesign.ts';
import type { StaticFireRecord } from '../../program/progression.ts';
import { engineDesignToSpec } from '../../program/session.ts';
import { applyMaturityToAnalysis } from '../../program/sessionWave6.ts';
import {
  DEFAULT_TEST_STAND_ARCHITECTURE,
  type TestStandArchitectureSelection,
  type TestStandArchitectureViewModel,
} from './testStandArchitectureUi.ts';
import { DEFAULT_ROCKET_DESIGN, analyzeForStand } from './testStandConfig.ts';
import { TestStandRunner, type TestStandRunnerSnapshot } from './testStandRunner.ts';
import { TestStandScene } from './testStandScene.ts';
import { TestStandUi } from './testStandUi.ts';

export { DEFAULT_JET_DESIGN, DEFAULT_ROCKET_DESIGN, analyzeForStand } from './testStandConfig.ts';
export {
  DEFAULT_TEST_STAND_ARCHITECTURE, TEST_ENVIRONMENT_OPTIONS, TestStandArchitecturePanel,
  evaluateTestStandArchitectureView, renderTestStandArchitectureHtml,
  type TestStandArchitectureSelection, type TestStandArchitectureViewModel,
} from './testStandArchitectureUi.ts';
export { formatMaturityBadgeText, TestStandFaultPanel } from './testStandFaultUi.ts';
export {
  TestStandRunner, type StandFailureKind, type TelemetrySample, type TestStandOutcome,
  type TestStandRunnerSnapshot, type TestStandState, type TestStandStepResult,
} from './testStandRunner.ts';
export { TestStandScene } from './testStandScene.ts';

export interface TestStandBurnResult {
  readonly engineName: string; readonly design: EngineDesign; readonly analysis: EngineAnalysis;
  readonly record: StaticFireRecord; readonly outcome: 'completed' | 'aborted' | 'failed';
  readonly burnSec: number; readonly peakTempK: number; readonly peakPressureBar: number;
  readonly anomalyCause?: string; readonly maturity?: EngineMaturity; readonly burnEvaluation?: BurnEvaluationResult;
}

export interface TestStandBurnFeedback {
  readonly masteryEarned?: Readonly<Partial<Record<TechDisciplineId, number>>>;
  readonly qualifiedSeconds?: number; readonly capabilities?: ProgramCapabilities;
}

export interface TestStandCertifyPayload {
  readonly name: string; readonly design: EngineDesign; readonly analysis: EngineAnalysis;
  readonly spec: EngineSpec; readonly totalTestBurnSec: number; readonly testRuns: number;
}

export interface TestStandWorkspaceOptions {
  readonly scene: Scene;
  readonly camera: PerspectiveCamera;
  readonly root: HTMLElement;
  readonly canvas: HTMLElement;
  readonly time: TimeOfDay;
  readonly backend?: 'webgpu' | 'webgl';
  readonly capabilities: ProgramCapabilities;
  readonly certifiedEngines: readonly CertifiedEngineEntry[];
  readonly qualifiedSeconds?: Readonly<Record<string, number>>;
  readonly initialDesign?: EngineDesign;
  readonly testStandLevel?: TestStandInstrumentLevel;
  readonly availableFunds?: number;
  readonly getFunds?: () => number;
  readonly getEngineMaturity?: (design: EngineDesign) => EngineMaturity | undefined;
  readonly onMaturityChange?: (maturity: EngineMaturity) => void;
  readonly onArchitectureChange?: (selection: TestStandArchitectureSelection, profile: EngineArchitectureProfile | null) => void;
  readonly onUpgradeTestStand?: (targetLevel: TestStandInstrumentLevel) => TestStandInstrumentLevel | boolean | string | void;
  readonly onRecordBurn?: (event: TestStandBurnResult) => TestStandBurnFeedback | void;
  readonly onCertifyEngine?: (entry: TestStandCertifyPayload) => CertifiedEngineEntry | void;
  readonly onNavigate?: (scene: SceneId) => void;
}

export interface TestStandWorkspace {
  update(dtSec: number): void;
  getRunnerState(): TestStandRunnerSnapshot;
  getEngineMaturity(): EngineMaturity;
  getArchitectureView(): TestStandArchitectureViewModel;
  setInstrumentationLevel(level: TestStandInstrumentLevel): void;
  applyFaultFix(faultId: HardwareFaultId): EngineMaturity | null;
  dispose(): void;
}

function slugify(name: string): string {
  return name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'engine';
}

export function createTestStandWorkspace(options: TestStandWorkspaceOptions): TestStandWorkspace {
  let design: EngineDesign = options.initialDesign ?? DEFAULT_ROCKET_DESIGN;
  let engineName = design.kind === 'rocket' ? 'K-1A Ethanol Sustainer' : 'K-12 Axial Turbojet';
  let capabilities: ProgramCapabilities = options.capabilities;
  let instrumentLevel: TestStandInstrumentLevel = options.testStandLevel ?? 1;
  let testEnv: ReferenceEnvironmentId = DEFAULT_TEST_STAND_ARCHITECTURE.environment;
  const ambientPa = () => REFERENCE_AMBIENT_PRESSURES_PA[testEnv];
  const certifiedList: CertifiedEngineEntry[] = [...options.certifiedEngines];
  const qualifiedMap = new Map<string, number>(Object.entries(options.qualifiedSeconds ?? {}));
  const maturityMap = new Map<string, EngineMaturity>();
  const runCounts = new Map<string, number>();
  for (const entry of certifiedList) {
    runCounts.set(designKey(entry.design), entry.testRuns);
  }

  const currentQualifiedSec = () => qualifiedMap.get(designKey(design)) ?? 0;
  const currentRuns = () => runCounts.get(designKey(design)) ?? (currentQualifiedSec() > 0 ? 1 : 0);
  const resolveMaturity = (target: EngineDesign): EngineMaturity => {
    const key = designKey(target);
    const external = options.getEngineMaturity?.(target);
    if (external) {
      maturityMap.set(key, external);
      return external;
    }
    const cached = maturityMap.get(key);
    if (cached) return cached;
    const fresh = createEngineMaturity(target);
    maturityMap.set(key, fresh);
    return fresh;
  };
  const commitMaturity = (next: EngineMaturity): void => {
    maturityMap.set(next.designKey, next);
    options.onMaturityChange?.(next);
  };

  let analysis: EngineAnalysis = analyzeForStand(design, capabilities, currentQualifiedSec(), ambientPa());
  const runner = new TestStandRunner(
    design, analysis, capabilities, 30, resolveMaturity(design), instrumentLevel, testEnv,
  );
  const standScene = new TestStandScene(options.scene, options.time, options.backend ?? 'webgpu', options.camera.far);
  standScene.attachCamera(options.camera, options.canvas);
  standScene.setDesign(design, analysis, engineName);

  const audio = typeof window !== 'undefined' ? new KarmanAudioEngine(window) : null;

  const canCertifyCurrent = () => analysis.unlocked && currentQualifiedSec() >= 1;
  const isAlreadyCertified = () => certifiedList.some(e => designKey(e.design) === designKey(design));

  const ui = new TestStandUi(
    options.root,
    options.time,
    capabilities,
    design,
    engineName,
    certifiedList.length,
    {
      onNameChange(nextName) {
        engineName = nextName;
      },
      onDesignChange(nextDesign, nextName) {
        design = nextDesign;
        engineName = nextName;
        analysis = analyzeForStand(design, capabilities, currentQualifiedSec(), ambientPa());
        const nextMaturity = resolveMaturity(design);
        runner.configure(design, analysis, capabilities, nextMaturity);
        standScene.setDesign(design, analysis, engineName);
        ui.showBanner(null);
        ui.updateAnalysis(analysis, canCertifyCurrent(), isAlreadyCertified(), certifiedList.length, nextMaturity);
        ui.updateTelemetry(runner.getState(), analysis.unlocked);
      },
      onIgnite() {
        ui.showBanner(null);
        const started = runner.ignite();
        const state = runner.getState();
        if (!started && state.state === 'failed') {
          ui.showBanner({
            tone: 'failed',
            title: 'IGNITION INHIBITED',
            detail: state.anomalyCause ?? 'Check hardware unlock and operability.',
            mastery: {},
            burnSec: 0,
          });
        }
        ui.updateTelemetry(state, analysis.unlocked);
      },
      onAbort() {
        if (!runner.abort()) return;
        const step = runner.step(0);
        if (step.finished) finalizeBurn(step.outcome as 'aborted');
        ui.updateTelemetry(runner.getState(), analysis.unlocked);
      },
      onThrottle(throttle01) {
        runner.setThrottle(throttle01);
      },
      onToggleSpeed() {
        const next = runner.getState().speedMultiplier === 4 ? 1 : 4;
        runner.setSpeedMultiplier(next);
        ui.updateTelemetry(runner.getState(), analysis.unlocked);
      },
      onCertify() {
        if (!canCertifyCurrent() || isAlreadyCertified()) return;
        const totalBurnSec = currentQualifiedSec();
        const runs = Math.max(1, currentRuns());
        const id = `eng-${slugify(engineName)}`;
        const adjusted = applyMaturityToAnalysis(analysis, runner.getMaturity());
        const spec = engineDesignToSpec(id, engineName, design, adjusted);
        const created = options.onCertifyEngine?.({
          name: engineName,
          design,
          analysis: adjusted,
          spec,
          totalTestBurnSec: totalBurnSec,
          testRuns: runs,
        });
        const entry: CertifiedEngineEntry = created ?? {
          id,
          name: engineName,
          revision: 1,
          qualification: totalBurnSec >= 10 && adjusted.designMargin >= 0 ? 'flight-certified' : 'prototype',
          totalTestBurnSec: totalBurnSec,
          testRuns: runs,
          design: structuredClone(design),
          analysis: adjusted,
          spec,
        };
        const idx = certifiedList.findIndex(e => e.id === entry.id);
        if (idx >= 0) certifiedList[idx] = entry;
        else certifiedList.push(entry);
        ui.updateAnalysis(analysis, canCertifyCurrent(), isAlreadyCertified(), certifiedList.length, runner.getMaturity());
        ui.showBanner({
          tone: 'completed',
          title: `ENGINE CERTIFIED · ${engineName.toUpperCase()}`,
          detail: 'Registered in your Hangar / VAB engine catalog for immediate flight installation.',
          mastery: {},
          burnSec: totalBurnSec,
        });
      },
      onApplyFaultFix(faultId) {
        applyFix(faultId);
      },
      onArchitectureChange(selection, vm) {
        if (selection.environment !== testEnv) {
          testEnv = selection.environment;
          runner.setEnvironment(testEnv);
          analysis = analyzeForStand(design, capabilities, currentQualifiedSec(), ambientPa());
          runner.updateCapabilities(analysis, capabilities);
          ui.updateAnalysis(analysis, canCertifyCurrent(), isAlreadyCertified(), certifiedList.length, runner.getMaturity());
          ui.updateTelemetry(runner.getState(), analysis.unlocked);
        }
        options.onArchitectureChange?.(selection, vm.profile);
      },
      onInstrumentationChange(targetLevel) {
        const res = options.onUpgradeTestStand?.(targetLevel);
        if (res === false || typeof res === 'string') return res;
        instrumentLevel = res === 1 || res === 2 || res === 3 ? res : targetLevel;
        runner.setInstrumentLevel(instrumentLevel);
        ui.setInstrumentationLevel(instrumentLevel);
        return instrumentLevel;
      },
      ...(options.getFunds
        ? { getFunds: options.getFunds }
        : options.availableFunds !== undefined
          ? { getFunds: () => options.availableFunds! }
          : {}),
      onToggleMute() {
        if (!audio) return true;
        audio.setMuted(!audio.muted);
        return audio.muted;
      },
      ...(options.onNavigate ? { onNavigate: options.onNavigate } : {}),
    },
    instrumentLevel,
  );

  function applyFix(faultId: HardwareFaultId): EngineMaturity | null {
    const updated = runner.applyFaultFix(faultId);
    if (!updated) return null;
    commitMaturity(updated);
    ui.updateAnalysis(analysis, canCertifyCurrent(), isAlreadyCertified(), certifiedList.length, updated);
    ui.updateTelemetry(runner.getState(), analysis.unlocked);
    return updated;
  }

  function finalizeBurn(outcome: 'completed' | 'aborted' | 'failed'): void {
    const state = runner.getState();
    const record = runner.buildStaticFireRecord();
    const key = designKey(design);
    const updatedMaturity = runner.getMaturity();
    const burnEvaluation = runner.getLastBurnEvaluation();
    commitMaturity(updatedMaturity);
    if (outcome !== 'aborted' || state.burnSec > 0) {
      runCounts.set(key, (runCounts.get(key) ?? 0) + 1);
    }

    const feedback = options.onRecordBurn?.({
      engineName,
      design,
      analysis,
      record,
      outcome,
      burnSec: state.burnSec,
      peakTempK: state.peakTempK,
      peakPressureBar: state.peakPressureBar,
      maturity: updatedMaturity,
      ...(burnEvaluation ? { burnEvaluation } : {}),
      ...(state.anomalyCause ? { anomalyCause: state.anomalyCause } : {}),
    });

    if (feedback?.capabilities) {
      capabilities = feedback.capabilities;
      ui.setCapabilities(capabilities);
    }
    const qualifiedSec = feedback?.qualifiedSeconds
      ?? ((qualifiedMap.get(key) ?? 0) + (outcome === 'failed' ? 0 : state.burnSec));
    qualifiedMap.set(key, qualifiedSec);

    analysis = analyzeForStand(design, capabilities, qualifiedSec, ambientPa());
    runner.updateCapabilities(analysis, capabilities);
    ui.updateAnalysis(analysis, canCertifyCurrent(), isAlreadyCertified(), certifiedList.length, updatedMaturity);

    const mastery = feedback?.masteryEarned ?? {};
    const title = outcome === 'completed'
      ? 'STATIC FIRE COMPLETE · QUALIFIED'
      : outcome === 'aborted'
        ? 'EMERGENCY CUTOFF · TEST ARTICLE SAVED'
        : 'TEST STAND ANOMALY · HARDWARE FAILURE';
    const faultNote = burnEvaluation && burnEvaluation.newlyDiscovered.length > 0
      ? ` Revealed fault${burnEvaluation.newlyDiscovered.length > 1 ? 's' : ''}: ${burnEvaluation.newlyDiscovered.map((f) => f.name).join(', ')}.`
      : '';
    const detail = (state.anomalyCause
      ?? `Sustained ${state.burnSec.toFixed(1)} s burn at ${state.peakPressureBar.toFixed(1)} bar peak (max throat ${Math.round(state.peakTempK)} K).`)
      + faultNote;
    ui.showBanner({ tone: outcome, title, detail, mastery, burnSec: state.burnSec });
  }

  ui.updateAnalysis(analysis, canCertifyCurrent(), isAlreadyCertified(), certifiedList.length, runner.getMaturity());
  ui.updateTelemetry(runner.getState(), analysis.unlocked);

  return {
    update(dtSec: number) {
      const step = runner.step(dtSec);
      const state = runner.getState();
      if (step.finished && (step.outcome === 'completed' || step.outcome === 'aborted' || step.outcome === 'failed')) {
        finalizeBurn(step.outcome);
      }
      standScene.update(dtSec, state);
      ui.updateTelemetry(state, analysis.unlocked);
      audio?.update({
        craftId: design.kind === 'rocket' ? 'sounding-0' : 'xplane-0',
        thrustN: state.thrustN,
        throttle: state.throttle,
        surfaceSpeedMS: 0,
        dynamicPressurePa: 0,
      }, EARTH_BODY.seaLevelPressurePa);
    },
    getRunnerState() {
      return runner.getState();
    },
    getEngineMaturity() {
      return runner.getMaturity();
    },
    getArchitectureView() {
      return ui.getArchitectureView();
    },
    setInstrumentationLevel(level: TestStandInstrumentLevel) {
      instrumentLevel = level;
      runner.setInstrumentLevel(level);
      ui.setInstrumentationLevel(level);
    },
    applyFaultFix(faultId: HardwareFaultId) {
      return applyFix(faultId);
    },
    dispose() {
      audio?.dispose();
      ui.dispose();
      standScene.dispose();
    },
  };
}
