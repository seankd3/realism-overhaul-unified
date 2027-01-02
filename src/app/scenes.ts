import type { PerspectiveCamera, Scene } from 'three/webgpu';
import type {
  FlightReply,
  SceneRoute,
  SimSnapshot,
  VabMode,
  VesselBlueprint,
} from '../contracts/index.ts';
import { createLabWorkspace } from '../facilities/lab/index.ts';
import { createSpaceCenterWorkspace } from '../facilities/spacecenter/index.ts';
import { createTestStandWorkspace } from '../facilities/teststand/index.ts';
import { createVabWorkspace } from '../facilities/vab/index.ts';
import type { GameSession } from '../program/session.ts';
import { mountFlightOrGallery } from './flightScene.ts';
import {
  navigate,
  resetSession,
  routeForScene,
  saveSession,
  saveVabCraft,
} from './sessionHost.ts';
import { mountSlice2Scene } from './slice2Scenes.ts';

export interface SceneMountContext {
  readonly route: SceneRoute;
  readonly backend: 'webgpu' | 'webgl';
  readonly root: HTMLElement;
  readonly canvas: HTMLCanvasElement;
  readonly scene: Scene;
  readonly camera: PerspectiveCamera;
  readonly getSession: () => GameSession;
  readonly setSession: (session: GameSession) => void;
}

export interface MountedScene {
  readonly render3d: boolean;
  readonly workspace: unknown;
  update(dtSec: number): boolean;
  getSnapshot(): SimSnapshot | null;
  getWorkerFrame(): FlightReply | null;
  minimumClearanceM(): number;
  stepAutostart?: (seconds: number) => Promise<SimSnapshot>;
  dispose(): void;
}

const noFlight = {
  getSnapshot: () => null,
  getWorkerFrame: () => null,
  minimumClearanceM: () => NaN,
};

function selectInitialVabCraft(session: GameSession, route: SceneRoute): { mode: VabMode; blueprint: VesselBlueprint } {
  const snap = session.getSnapshot();
  const active = session.getActiveCraft();
  if (!route.mode || active.mode === route.mode) {
    return { mode: active.mode, blueprint: active.blueprint };
  }
  const matching = [...snap.savedCraft].reverse().find(c => c.mode === route.mode);
  return { mode: route.mode, blueprint: matching ? matching.blueprint : active.blueprint };
}

export async function mountScene(ctx: SceneMountContext): Promise<MountedScene> {
  const { route, root, canvas, scene, camera, getSession, setSession } = ctx;

  switch (route.scene) {
    case 'spacecenter': {
      const workspace = createSpaceCenterWorkspace({
        scene,
        camera,
        root,
        canvas,
        time: route.time,
        backend: ctx.backend,
        snapshot: getSession().getSnapshot(),
        onNavigate: navigate,
        onReset: () => {
          const fresh = resetSession();
          setSession(fresh);
          workspace.setSnapshot(fresh.getSnapshot());
        },
      });
      return {
        ...noFlight,
        render3d: true,
        workspace,
        update(dtSec) { workspace.update(dtSec); return true; },
        dispose() { workspace.dispose(); },
      };
    }

    case 'teststand': {
      const session = getSession();
      const workspace = createTestStandWorkspace({
        scene,
        camera,
        root,
        canvas,
        time: route.time,
        backend: ctx.backend,
        capabilities: session.getCapabilities(),
        certifiedEngines: session.getSnapshot().certifiedEngines,
        qualifiedSeconds: session.getProgramState().qualifiedSeconds,
        testStandLevel: session.getFactory().testStandInstrumentLevel,
        getEngineMaturity: (design) => getSession().getEngineMaturity(design),
        onUpgradeTestStand(targetLevel) {
          const active = getSession();
          const current = active.getFactory().testStandInstrumentLevel;
          if (targetLevel <= current) return current;
          try {
            active.upgradeTestStandInstrumentation(targetLevel);
            saveSession(active);
            return active.getFactory().testStandInstrumentLevel;
          } catch {
            return false;
          }
        },
        onMaturityChange(maturity) {
          const active = getSession();
          active.setEngineMaturity(maturity);
          saveSession(active);
        },
        onRecordBurn(event) {
          const active = getSession();
          const result = active.recordTestStandRun(
            event.engineName,
            event.design,
            event.burnSec,
            event.outcome,
            event.anomalyCause,
            event.record.failure,
          );
          saveSession(active);
          return {
            masteryEarned: result.masteryEarned,
            qualifiedSeconds: active.getQualifiedSeconds(event.design),
            capabilities: active.getCapabilities(),
          };
        },
        onCertifyEngine(entry) {
          const active = getSession();
          const certified = active.certifyEngine(entry.name, entry.design, entry.totalTestBurnSec, entry.testRuns);
          saveSession(active);
          return certified;
        },
        onNavigate(target) {
          navigate(routeForScene(target, route, getSession()));
        },
      });
      return {
        ...noFlight,
        render3d: true,
        workspace,
        update(dtSec) { workspace.update(dtSec); return true; },
        dispose() { workspace.dispose(); },
      };
    }

    case 'vab': {
      const session = getSession();
      const initial = selectInitialVabCraft(session, route);
      const workspace = createVabWorkspace({
        scene,
        camera,
        root,
        canvas,
        mode: initial.mode,
        initialCraft: initial.blueprint,
        certifiedEngines: session.getSnapshot().certifiedEngines,
        capabilities: session.getCapabilities(),
        siteId: initial.mode === 'vab' ? 'cape' : 'desert',
        getKnowledge: () => getSession().getKnowledge(),
        getEngineMaturity: (design) => getSession().getEngineMaturity(design),
        onSaveCraft(bp, mode) {
          saveVabCraft(getSession(), bp, mode);
        },
        onLaunchCraft(bp, mode) {
          const saved = saveVabCraft(getSession(), bp, mode);
          navigate({
            scene: 'flight',
            site: saved.site,
            craft: saved.craft,
            time: route.time,
            autostart: false,
            customCraftId: saved.id,
          });
        },
        onNavigate(target) {
          navigate(routeForScene(target, route, getSession()));
        },
      });
      return {
        ...noFlight,
        render3d: true,
        workspace,
        update(dtSec) { workspace.update(dtSec); return true; },
        dispose() { workspace.dispose(); },
      };
    }

    case 'lab': {
      const session = getSession();
      const lab = createLabWorkspace({
        root,
        programState: session.getProgramState(),
        calendarDate: session.getSnapshot().calendarDate,
        getCalendarDate: () => getSession().getSnapshot().calendarDate,
        getFactory: () => getSession().getFactory(),
        getAvailableFunds: () => getSession().getProgramState().funds,
        onUnlockTooling(toolingId) {
          const active = getSession();
          const res = active.unlockFactoryTooling(toolingId);
          saveSession(active);
          return res;
        },
        onUpgradeTestStand(targetLevel) {
          const active = getSession();
          const res = active.upgradeTestStandInstrumentation(targetLevel);
          saveSession(active);
          return res;
        },
        onDeliverMaterials(delivery) {
          const active = getSession();
          const next = active.deliverFactoryMaterials(delivery);
          saveSession(active);
          return next;
        },
        onAssignLine(input) {
          const active = getSession();
          const next = active.assignFactoryProductionLine(input);
          saveSession(active);
          return next;
        },
        onAdvanceFactoryDays(days) {
          const active = getSession();
          const res = active.advanceFactoryDays(days);
          saveSession(active);
          return res;
        },
        onTogglePauseLine(lineId, paused) {
          const active = getSession();
          const next = active.setFactoryProductionLinePaused(lineId, paused);
          saveSession(active);
          return next;
        },
        onRemoveLine(lineId) {
          const active = getSession();
          const next = active.removeFactoryProductionLine(lineId);
          saveSession(active);
          return next;
        },
        onFactoryStateChange() {
          lab.setProgramState(getSession().getProgramState());
        },
        onUnlockTech(discipline, nodeId) {
          const active = getSession();
          const target = nodeId.endsWith(':analysis') ? discipline : nodeId;
          const result = active.unlockTech(target);
          if (result.ok) {
            saveSession(active);
            lab.setProgramState(active.getProgramState());
          }
        },
        onInvestigateAnomaly(anomaly) {
          const active = getSession();
          if (active.investigatePendingAnomaly(anomaly)) {
            saveSession(active);
            lab.setProgramState(active.getProgramState());
          }
        },
        onNavigate(sceneId, targetRoute) {
          navigate(sceneId === 'flight'
            ? routeForScene('flight', route, getSession())
            : { ...targetRoute, time: route.time });
        },
      });
      return {
        ...noFlight,
        render3d: false,
        workspace: {
          scene: 'lab',
          refresh: () => lab.setProgramState(getSession().getProgramState()),
          getFactory: () => getSession().getFactory(),
        },
        update() { return true; },
        dispose() { lab.dispose(); },
      };
    }

    case 'flight':
    case 'gallery':
      return mountFlightOrGallery(ctx);

    case 'spaceport':
    case 'workbench':
    case 'heritage':
    case 'contracts':
    case 'frontier':
    case 'lunar':
    case 'reentry':
    case 'alien':
    case 'ops':
    case 'docking':
    case 'recovery':
      return mountSlice2Scene(ctx);
  }
}
