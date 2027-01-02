import type { PerspectiveCamera, Scene } from 'three/webgpu';
import type {
  FlightDebriefSummary,
  FlightReply,
  SceneRoute,
  SimSnapshot,
  VabMode,
  VesselBlueprint,
} from '../contracts/index.ts';
import { ExperienceController } from '../experience/index.ts';
import { isCrewedBlueprint } from '../contracts/hardware.ts';
import { FlightDebriefOverlay, FlightRecordTracker } from '../experience/debrief.ts';
import { createLabWorkspace } from '../facilities/lab/index.ts';
import { createSpaceCenterWorkspace } from '../facilities/spacecenter/index.ts';
import { createTestStandWorkspace } from '../facilities/teststand/index.ts';
import { createVabWorkspace } from '../facilities/vab/index.ts';
import { buildGalleryStage, buildVesselMesh } from '../hardware/index.ts';
import type { GameSession } from '../program/session.ts';
import { createWorldScene } from '../world/index.ts';
import { createFlight } from './flight.ts';
import {
  navigate,
  resetSession,
  resolveFlightBlueprint,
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

async function mountFlightOrGallery(ctx: SceneMountContext): Promise<MountedScene> {
  const { route, backend, root, canvas, scene, camera, getSession } = ctx;
  const isFlight = route.scene === 'flight';
  const session = getSession();
  const blueprint = isFlight ? resolveFlightBlueprint(route, session) : undefined;
  const world = createWorldScene(scene, route, blueprint);
  const tracker = isFlight ? new FlightRecordTracker() : null;
  let recordedDebrief: FlightDebriefSummary | null = null;

  const debrief = isFlight && blueprint ? new FlightDebriefOverlay({
    root,
    actions: {
      onOpenLab: () => navigate(routeForScene('lab', route, getSession())),
      onOpenVab: () => navigate(routeForScene('vab', route, getSession())),
      onOpenSpaceCenter: () => navigate(routeForScene('spacecenter', route, getSession())),
      onFlyAgain: () => navigate({ ...route, autostart: false }),
      onDismiss: () => { recordedDebrief = null; },
    },
  }) : null;

  const recover = () => {
    if (!tracker || !debrief || !blueprint) return;
    if (!recordedDebrief) {
      const rec = tracker.getRecord();
      const activeSession = getSession();
      recordedDebrief = activeSession.recordFlightDebrief({
        craftName: blueprint.name,
        siteId: route.site,
        durationSec: rec.durationSec,
        peakAltitudeM: rec.peakAltitudeM,
        peakMach: rec.peakMach,
        peakDynamicPressurePa: rec.peakDynamicPressurePa,
        peakGLoad: rec.peakGLoad,
        telemetrySamples: rec.regimeSamples,
        crewed: isCrewedBlueprint(blueprint),
        outcome: rec.outcome,
        regimeExposureSec: rec.regimeExposureSec,
        regimeSampleCount: rec.regimeSampleCount,
        ...(rec.anomalyCause ? { anomalyCause: rec.anomalyCause } : {}),
      });
      saveSession(activeSession);
    }
    debrief.show(recordedDebrief);
  };

  const heritage = session.getHeritage();
  const assigned = heritage.roster.find(a => heritage.assignedCrewIds.includes(a.id));
  const showCrew = Boolean(isFlight && blueprint && isCrewedBlueprint(blueprint) && assigned);
  const experience = new ExperienceController({
    root,
    canvas,
    camera,
    route,
    ...(isFlight ? { onRecover: recover } : {}),
    ...(showCrew && assigned ? {
      crew: {
        name: assigned.name,
        callsign: assigned.callsign,
        role: assigned.role,
        status: assigned.status,
        portraitSeed: assigned.portraitSeed,
      },
    } : {}),
  });

  const flight = isFlight ? createFlight(route, experience, route.customCraftId ? blueprint : undefined) : null;
  const vessel = blueprint ? buildVesselMesh(blueprint) : null;
  if (vessel) {
    world.craftFrame.add(vessel);
    if (world.plume) world.plume.position.copy(vessel.plumeAnchor.position);
  } else {
    scene.add(buildGalleryStage(route.time));
  }

  const updateFallback = backend === 'webgl'
    ? (await import('../world/webgl.ts')).enableWebGL(world, route, camera)
    : undefined;

  let rendered: FlightReply | null = null;
  let lastSimTime = 0;

  return {
    render3d: true,
    workspace: isFlight
      ? {
          scene: 'flight',
          craftName: blueprint?.name,
          getRecord: () => tracker?.getRecord() ?? null,
          recover,
          isDebriefVisible: () => debrief?.isVisible() ?? false,
        }
      : { scene: 'gallery' },
    update(dtSec: number) {
      flight?.advance(dtSec);
      rendered = flight?.reply ?? null;
      const snapshot = rendered?.snapshot ?? null;
      if (snapshot && vessel) {
        if (snapshot.simTimeSec < lastSimTime) {
          tracker?.reset();
          recordedDebrief = null;
        }
        const elapsed = Math.max(0, snapshot.simTimeSec - lastSimTime);
        lastSimTime = snapshot.simTimeSec;
        tracker?.record(snapshot);
        world.updateWorld(snapshot, elapsed);
        vessel.setControls(snapshot);
        vessel.setGearDeployment(snapshot.gearDown ? 1 : 0);
        const activeThrottle = snapshot.thrustN > 0 ? snapshot.throttle : 0;
        vessel.setEngineVisual(activeThrottle, Math.min(1, activeThrottle * 0.75));
      }
      if (!flight || snapshot) {
        experience.update(snapshot, dtSec);
        updateFallback?.(snapshot);
        return true;
      }
      return false;
    },
    getSnapshot: () => rendered?.snapshot ?? null,
    getWorkerFrame: () => rendered,
    minimumClearanceM: () => rendered && vessel ? rendered.snapshot.heightAboveSurfaceM + vessel.minimumWorldY() : NaN,
    ...(flight?.stepAutostart && { stepAutostart: flight.stepAutostart }),
    dispose() {
      flight?.dispose();
      debrief?.dispose();
      experience.dispose();
      world.dispose();
    },
  };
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
        workspace: { scene: 'lab', refresh: () => lab.setProgramState(getSession().getProgramState()) },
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
      return mountSlice2Scene(ctx);
  }
}
