import type {
  AvionicsTier, FlightDebriefSummary, FlightReply,
} from '../contracts/index.ts';
import { isCrewedBlueprint, partStage, stageCount } from '../contracts/hardware.ts';
import { FlightDebriefOverlay, FlightRecordTracker } from '../experience/debrief.ts';
import { ExperienceController } from '../experience/index.ts';
import { buildGalleryStage, buildVesselMesh } from '../hardware/index.ts';
import { getPayloadContract, withActivePayload } from '../program/payloads.ts';
import { createWorldScene } from '../world/index.ts';
import { createFlight } from './flight.ts';
import { FlightMapController } from './flightMap.ts';
import type { MountedScene, SceneMountContext } from './scenes.ts';
import { navigate, resolveFlightBlueprint, routeForScene, saveSession } from './sessionHost.ts';

export async function mountFlightOrGallery(ctx: SceneMountContext): Promise<MountedScene> {
  const { route, backend, root, canvas, scene, camera, getSession } = ctx;
  const isFlight = route.scene === 'flight';
  const session = getSession();
  const blueprint = isFlight ? resolveFlightBlueprint(route, session) : undefined;
  const activeContractId = isFlight ? session.getActiveContractId() : null;
  const activeContract = activeContractId ? getPayloadContract(activeContractId) : undefined;
  const carriesPayload = Boolean(activeContract && blueprint?.initialOrientation === 'vertical-pad');
  const flightBlueprint = blueprint && carriesPayload && activeContract
    ? withActivePayload(blueprint, activeContract)
    : blueprint;
  const totalStages = flightBlueprint ? stageCount(flightBlueprint) : 1;
  const world = createWorldScene(scene, route, flightBlueprint);
  const tracker = isFlight ? new FlightRecordTracker() : null;
  let recordedDebrief: FlightDebriefSummary | null = null;

  const sessionTier = session.getCapabilities().flightComputerTier;
  const avionicsTier: AvionicsTier = route.craft === 'orbiter-1' && route.autostart
    ? (Math.max(3, sessionTier) as AvionicsTier)
    : sessionTier;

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
        carriesPayload,
        launched: rec.launched,
        outcome: rec.outcome,
        regimeExposureSec: rec.regimeExposureSec,
        regimeSampleCount: rec.regimeSampleCount,
        ...(rec.achievedOrbit ? { achievedOrbit: rec.achievedOrbit } : {}),
        ...(rec.anomalyCause ? { anomalyCause: rec.anomalyCause } : {}),
      });
      saveSession(activeSession);
    }
    debrief.show(recordedDebrief);
  };

  const mapController = isFlight ? new FlightMapController(scene, root, canvas) : null;
  const heritage = session.getHeritage();
  const assigned = heritage.roster.find(a => heritage.assignedCrewIds.includes(a.id));
  const showCrew = Boolean(isFlight && blueprint && isCrewedBlueprint(blueprint) && assigned);

  const toggleMap = () => {
    if (!mapController) return;
    const active = mapController.toggle();
    world.root.visible = !active;
    experience.setCameraEnabled(!active);
    experience.setMapActive(active);
  };

  const experience = new ExperienceController({
    root,
    canvas,
    camera,
    route,
    avionicsTier,
    ...(isFlight ? { onRecover: recover, onToggleMap: toggleMap } : {}),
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

  const flight = isFlight
    ? createFlight(
        route,
        experience,
        route.customCraftId || carriesPayload ? flightBlueprint : undefined,
        avionicsTier,
      )
    : null;

  const vesselOptions = carriesPayload && activeContract
    ? {
        activePayloadArchetype: activeContract.visualArchetype,
        payloadDiameterM: activeContract.diameterM,
        payloadLengthM: activeContract.lengthM,
      }
    : undefined;

  const vessel = flightBlueprint ? buildVesselMesh(flightBlueprint, vesselOptions) : null;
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
  let lastVisualStage = 1;

  return {
    render3d: true,
    workspace: isFlight
      ? {
          scene: 'flight',
          craftName: blueprint?.name,
          getRecord: () => tracker?.getRecord() ?? null,
          recover,
          isDebriefVisible: () => debrief?.isVisible() ?? false,
          isMapActive: () => mapController?.isActive() ?? false,
          toggleMap,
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
        const stage = snapshot.currentStage ?? 1;
        if (stage !== lastVisualStage) {
          lastVisualStage = stage;
          vessel.setActiveStage(stage);
          if (world.plume) {
            world.plume.position.copy(vessel.plumeAnchor.position);
            const stageEngine = flightBlueprint?.parts.find(
              p => p.engine && partStage(p, totalStages) === stage,
            )?.engine;
            if (stageEngine) world.plume.setEngine(stageEngine);
          }
        }
        world.updateWorld(snapshot, elapsed);
        vessel.setControls(snapshot);
        vessel.setGearDeployment(snapshot.gearDown ? 1 : 0);
        const activeThrottle = snapshot.thrustN > 0 ? snapshot.throttle : 0;
        vessel.setEngineVisual(activeThrottle, Math.min(1, activeThrottle * 0.75));
      }
      if (!flight || snapshot) {
        experience.update(snapshot, dtSec);
        if (mapController?.isActive()) {
          mapController.update(snapshot, dtSec, camera);
        }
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
      mapController?.dispose();
      experience.dispose();
      world.dispose();
    },
  };
}
