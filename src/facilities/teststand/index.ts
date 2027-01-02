import type { PerspectiveCamera, Scene } from 'three/webgpu';
import type { EngineAnalysis, EngineDesign } from '../../contracts/engine.ts';
import type { EngineSpec } from '../../contracts/hardware.ts';
import type { TechDisciplineId } from '../../contracts/program.ts';
import type { SceneId, TimeOfDay } from '../../contracts/scenes.ts';
import type { CertifiedEngineEntry } from '../../contracts/session.ts';
import type { ProgramCapabilities } from '../../data/tech.ts';
import { EARTH_BODY } from '../../data/worlds.ts';
import { KarmanAudioEngine } from '../../experience/audio.ts';
import type { StaticFireRecord } from '../../program/progression.ts';
import {
  DEFAULT_ROCKET_DESIGN, analyzeForStand, computeMasteryPreview, designToEngineSpec,
} from './testStandConfig.ts';
import { TestStandRunner, type TestStandRunnerSnapshot } from './testStandRunner.ts';
import { TestStandScene } from './testStandScene.ts';
import { TestStandUi } from './testStandUi.ts';

export {
  DEFAULT_JET_DESIGN, DEFAULT_ROCKET_DESIGN, analyzeForStand, designToEngineSpec,
} from './testStandConfig.ts';
export {
  TestStandRunner,
  type StandFailureKind,
  type TelemetrySample,
  type TestStandOutcome,
  type TestStandRunnerSnapshot,
  type TestStandState,
  type TestStandStepResult,
} from './testStandRunner.ts';
export { TestStandScene } from './testStandScene.ts';

export interface TestStandBurnResult {
  readonly engineName: string;
  readonly design: EngineDesign;
  readonly analysis: EngineAnalysis;
  readonly record: StaticFireRecord;
  readonly outcome: 'completed' | 'aborted' | 'failed';
  readonly burnSec: number;
  readonly peakTempK: number;
  readonly peakPressureBar: number;
  readonly anomalyCause?: string;
}

export interface TestStandBurnFeedback {
  readonly masteryEarned?: Readonly<Partial<Record<TechDisciplineId, number>>>;
  readonly qualifiedSeconds?: number;
}

export interface TestStandCertifyPayload {
  readonly name: string;
  readonly design: EngineDesign;
  readonly analysis: EngineAnalysis;
  readonly spec: EngineSpec;
  readonly totalTestBurnSec: number;
  readonly testRuns: number;
}

export interface TestStandWorkspaceOptions {
  readonly scene: Scene;
  readonly camera: PerspectiveCamera;
  readonly root: HTMLElement;
  readonly canvas: HTMLElement;
  readonly time: TimeOfDay;
  readonly capabilities: ProgramCapabilities;
  readonly certifiedEngines: readonly CertifiedEngineEntry[];
  readonly initialDesign?: EngineDesign;
  readonly onRecordBurn?: (event: TestStandBurnResult) => TestStandBurnFeedback | void;
  readonly onCertifyEngine?: (entry: TestStandCertifyPayload) => CertifiedEngineEntry | void;
  readonly onNavigate?: (scene: SceneId) => void;
}

export interface TestStandWorkspace {
  update(dtSec: number): void;
  getRunnerState(): TestStandRunnerSnapshot;
  dispose(): void;
}

function designFingerprint(design: EngineDesign): string {
  return JSON.stringify(design);
}

export function createTestStandWorkspace(options: TestStandWorkspaceOptions): TestStandWorkspace {
  let design: EngineDesign = options.initialDesign ?? DEFAULT_ROCKET_DESIGN;
  let engineName = design.kind === 'rocket' ? 'K-1A Ethanol Sustainer' : 'K-12 Axial Turbojet';
  const certifiedList: CertifiedEngineEntry[] = [...options.certifiedEngines];
  const testedRuns = new Map<string, { totalBurnSec: number; runs: number }>();
  const certifiedKeys = new Set<string>(certifiedList.map(e => designFingerprint(e.design)));

  let analysis: EngineAnalysis = analyzeForStand(design, options.capabilities);
  const runner = new TestStandRunner(design, analysis, options.capabilities, 30);
  const standScene = new TestStandScene(options.scene, options.time);
  standScene.attachCamera(options.camera, options.canvas);
  standScene.setDesign(design, analysis, engineName);

  const audio = typeof window !== 'undefined' ? new KarmanAudioEngine(window) : null;

  const currentStats = () => testedRuns.get(designFingerprint(design)) ?? { totalBurnSec: 0, runs: 0 };
  const canCertifyCurrent = () => analysis.unlocked && currentStats().totalBurnSec >= 1;
  const isAlreadyCertified = () => certifiedKeys.has(designFingerprint(design));

  const ui = new TestStandUi(
    options.root,
    options.time,
    options.capabilities,
    design,
    engineName,
    certifiedList.length,
    {
      onDesignChange(nextDesign, nextName) {
        design = nextDesign;
        engineName = nextName;
        const stats = currentStats();
        analysis = analyzeForStand(design, options.capabilities, stats.totalBurnSec);
        runner.configure(design, analysis, options.capabilities);
        standScene.setDesign(design, analysis, engineName);
        ui.showBanner(null);
        ui.updateAnalysis(analysis, canCertifyCurrent(), isAlreadyCertified(), certifiedList.length);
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
        const stats = currentStats();
        const spec = designToEngineSpec(engineName, design, analysis);
        const created = options.onCertifyEngine?.({
          name: engineName,
          design,
          analysis,
          spec,
          totalTestBurnSec: stats.totalBurnSec,
          testRuns: stats.runs,
        });
        const key = designFingerprint(design);
        certifiedKeys.add(key);
        if (created) {
          certifiedList.push(created);
        } else {
          certifiedList.push({
            id: spec.id,
            name: engineName,
            revision: 1,
            qualification: stats.totalBurnSec >= 30 ? 'flight-certified' : 'prototype',
            totalTestBurnSec: stats.totalBurnSec,
            testRuns: stats.runs,
            design,
            analysis,
            spec,
          });
        }
        ui.updateAnalysis(analysis, canCertifyCurrent(), true, certifiedList.length);
        ui.showBanner({
          tone: 'completed',
          title: `ENGINE CERTIFIED · ${engineName.toUpperCase()}`,
          detail: 'Registered in your Hangar / VAB engine catalog for immediate flight installation.',
          mastery: {},
          burnSec: stats.totalBurnSec,
        });
      },
      onToggleMute() {
        if (!audio) return true;
        audio.setMuted(!audio.muted);
        return audio.muted;
      },
      ...(options.onNavigate ? { onNavigate: options.onNavigate } : {}),
    },
  );

  function finalizeBurn(outcome: 'completed' | 'aborted' | 'failed'): void {
    const state = runner.getState();
    const record = runner.buildStaticFireRecord();
    const key = designFingerprint(design);
    const prev = testedRuns.get(key) ?? { totalBurnSec: 0, runs: 0 };
    const nextStats = {
      totalBurnSec: prev.totalBurnSec + (outcome === 'failed' ? 0 : state.burnSec),
      runs: prev.runs + 1,
    };
    testedRuns.set(key, nextStats);

    const feedback = options.onRecordBurn?.({
      engineName,
      design,
      analysis,
      record,
      outcome,
      burnSec: state.burnSec,
      peakTempK: state.peakTempK,
      peakPressureBar: state.peakPressureBar,
      ...(state.anomalyCause ? { anomalyCause: state.anomalyCause } : {}),
    });

    const mastery = feedback?.masteryEarned ?? computeMasteryPreview(record);
    const qualifiedSec = feedback?.qualifiedSeconds ?? nextStats.totalBurnSec;
    analysis = analyzeForStand(design, options.capabilities, qualifiedSec);
    ui.updateAnalysis(analysis, canCertifyCurrent(), isAlreadyCertified(), certifiedList.length);

    const title = outcome === 'completed'
      ? 'STATIC FIRE COMPLETE · QUALIFIED'
      : outcome === 'aborted'
        ? 'EMERGENCY CUTOFF · TEST ARTICLE SAVED'
        : 'TEST STAND ANOMALY · HARDWARE FAILURE';
    const detail = state.anomalyCause
      ?? `Sustained ${state.burnSec.toFixed(1)} s burn at ${state.peakPressureBar.toFixed(1)} bar peak (max throat ${Math.round(state.peakTempK)} K).`;
    ui.showBanner({ tone: outcome, title, detail, mastery, burnSec: state.burnSec });
  }

  ui.updateAnalysis(analysis, canCertifyCurrent(), isAlreadyCertified(), certifiedList.length);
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
    dispose() {
      audio?.dispose();
      ui.dispose();
      standScene.dispose();
    },
  };
}
