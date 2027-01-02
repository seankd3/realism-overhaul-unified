import { Vector3 } from 'three/webgpu';
import type {
  AvionicsTier, FlightDebriefSummary, FlightReply, SimSnapshot,
} from '../contracts/index.ts';
import { isCrewedBlueprint, partStage, stageCount } from '../contracts/hardware.ts';
import { summarizeBlueprintMass } from '../data/craft.ts';
import { FlightDebriefOverlay, FlightRecordTracker } from '../experience/debrief.ts';
import {
  createCockpitIvaOverlay,
  ExperienceController,
  resolveCockpitPanelEra,
  type FlightCommsDisplay,
} from '../experience/index.ts';
import { EARTH_BODY } from '../data/worlds.ts';
import { buildGalleryStage, buildVesselMesh } from '../hardware/index.ts';
import {
  createLaunchSiteGroundStations,
  createOccludingBodyFromPack,
  solveCommsRoute,
  type AntennaClass,
  type CommsRelayNode,
} from '../program/commsNetwork.ts';
import { getPayloadContract, withActivePayload } from '../program/payloads.ts';
import { deriveAircraftPerformanceSpec } from '../program/sessionWave6.ts';
import { createWorldScene } from '../world/index.ts';
import { createFlight } from './flight.ts';
import { FlightMapController } from './flightMap.ts';
import { FrontierFlightHud } from './frontierFlightHud.ts';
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
    if (ivaActive) setIvaActive(false);
    if (!recordedDebrief) {
      const rec = tracker.getRecord();
      const activeSession = getSession();
      recordedDebrief = activeSession.recordFlightDebrief({
        craftName: blueprint.name,
        craftId: blueprint.customId ?? blueprint.id,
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
      cachedExploration = activeSession.getExploration();
    }
    debrief.show(recordedDebrief);
  };

  const mapController = isFlight ? new FlightMapController(scene, root, canvas, {
    getExploration: () => getSession().getExploration(),
    getProvenRouteIds: () => getSession().getFrontier().provenRoutes.map(r => r.id),
    getEpochSec: () => getSession().getProgramState().epochSec,
  }) : null;
  const aureliaOccluder = createOccludingBodyFromPack('aurelia');
  const vesselAntenna: AntennaClass = avionicsTier >= 4 ? 'xband-dish' : avionicsTier >= 2 ? 'sband-medium' : 'vhf-omni';
  const heritage = session.getHeritage();
  const assigned = heritage.roster.find(a => heritage.assignedCrewIds.includes(a.id));
  const crewed = Boolean(isFlight && flightBlueprint && isCrewedBlueprint(flightBlueprint));
  const showCrew = Boolean(crewed && assigned);
  let cachedExploration = session.getExploration();
  let commsAccumSec = 0;
  let commsInitialized = false;
  let lastBlackout = false;

  const evaluateFlightComms = (snap: SimSnapshot): FlightCommsDisplay => {
    const exploration = cachedExploration;
    const rotRad = snap.epochSec * EARTH_BODY.rotationRateRadS;
    const stations = createLaunchSiteGroundStations(exploration.controlCenterLevel, rotRad);
    const relayCount = Math.min(6, exploration.satellites.commsSats);
    const relays: CommsRelayNode[] = [];
    const relayR = EARTH_BODY.radiusM + 1_200_000;
    for (let i = 0; i < relayCount; i++) {
      const lon = (Math.PI * 2 * i) / relayCount + rotRad * 0.25;
      relays.push({
        id: `comms-relay-${i + 1}`,
        positionM: [relayR * Math.cos(lon), relayR * Math.sin(lon), 0],
        antennaClass: 'sband-medium',
        active: true,
      });
    }
    const routeRes = solveCommsRoute({
      vesselPositionM: [snap.posEciM[0] ?? 0, snap.posEciM[1] ?? 0, snap.posEciM[2] ?? 0],
      vesselAntenna,
      isCrewed: crewed,
      avionicsTier,
      groundStations: stations,
      relays,
      occluders: [aureliaOccluder],
      inPlasmaBlackout: snap.stagnationHeatFluxWM2 > 350_000,
    });
    if (routeRes.controlMode === 'local-crew') {
      return { label: 'LOCAL CREW', detail: 'Onboard pilot control (0 ms delay)', tone: 'crew' };
    }
    if (routeRes.connected) {
      const pct = Math.round(routeRes.signalStrength * 100);
      const delay = routeRes.oneWayDelaySec < 0.05
        ? `${Math.round(routeRes.oneWayDelaySec * 1000)}ms`
        : `${routeRes.oneWayDelaySec.toFixed(2)}s`;
      const kind = routeRes.routeKind === 'relay' ? 'RELAY' : 'DIRECT';
      return {
        label: `${kind} ${pct}% · ${delay}`,
        detail: `${kind} via ${routeRes.groundStationId ?? 'DSN'} (${Math.round(routeRes.dataRateKbps)} kbps)`,
        tone: routeRes.controlMode === 'remote-delayed' ? 'delayed' : 'ok',
      };
    }
    const lostLabel = routeRes.reason === 'plasma-blackout' ? 'BLACKOUT'
      : routeRes.reason === 'occluded' ? 'OCCLUDED' : 'NO SIGNAL';
    return { label: lostLabel, detail: `Comms lost (${routeRes.reason})`, tone: 'lost' };
  };
  const savedComponents = isFlight ? session.getSavedComponents() : [];
  const ivaEra = crewed ? resolveCockpitPanelEra(avionicsTier, savedComponents) : null;
  const ivaSafetyRules = crewed
    ? [...savedComponents].reverse().find(c => c.design.spec.kind === 'cockpit' || c.design.spec.kind === 'capsule')?.design.rules
    : undefined;
  const cockpitPart = flightBlueprint?.parts.find(p => p.kind === 'cockpit' || p.kind === 'capsule');
  const ivaEyeLocal = cockpitPart
    ? new Vector3(cockpitPart.offsetBodyM[0], cockpitPart.offsetBodyM[1] + 0.38, cockpitPart.offsetBodyM[2] + 0.5)
    : new Vector3(0, 0.45, 3.4);
  const ivaEyeWorld = new Vector3();
  const ivaForwardWorld = new Vector3();
  const ivaLookTarget = new Vector3();
  const ivaUpWorld = new Vector3();
  let ivaActive = false;

  const syncIvaCamera = () => {
    const q = world.craftFrame.quaternion;
    ivaEyeWorld.copy(ivaEyeLocal).applyQuaternion(q);
    ivaForwardWorld.set(0, 0, 1).applyQuaternion(q);
    ivaUpWorld.set(0, 1, 0).applyQuaternion(q);
    ivaLookTarget.copy(ivaEyeWorld).addScaledVector(ivaForwardWorld, 100);
    camera.position.copy(ivaEyeWorld);
    camera.up.copy(ivaUpWorld);
    camera.lookAt(ivaLookTarget);
  };

  const setIvaActive = (next: boolean): boolean => {
    if (!crewed || !ivaOverlay) return false;
    if (next && mapController?.isActive()) {
      mapController.setActive(false);
      world.root.visible = true;
      experience.setMapActive(false);
    }
    ivaActive = next;
    ivaOverlay.setVisible(ivaActive);
    experience.setIvaActive(ivaActive);
    frontierHud?.setHidden(ivaActive || (mapController?.isActive() ?? false));
    if (vessel) vessel.visible = !ivaActive;
    experience.setCameraEnabled(!ivaActive && !(mapController?.isActive() ?? false));
    if (ivaActive) {
      if (rendered?.snapshot) {
        ivaOverlay.update(rendered.snapshot, ivaSafetyRules ? { safetyRules: ivaSafetyRules } : undefined);
      }
      syncIvaCamera();
    } else if (rendered?.snapshot) {
      experience.update(rendered.snapshot, 0);
    }
    return ivaActive;
  };

  const toggleIva = (): boolean => setIvaActive(!ivaActive);

  const ivaOverlay = crewed && ivaEra
    ? createCockpitIvaOverlay({
        root,
        panelEra: ivaEra,
        craftName: flightBlueprint?.name,
        visible: false,
        onClose: () => { setIvaActive(false); },
      })
    : null;

  const toggleMap = () => {
    if (!mapController) return;
    if (ivaActive) setIvaActive(false);
    const active = mapController.toggle();
    world.root.visible = !active;
    experience.setCameraEnabled(!active);
    experience.setMapActive(active);
    frontierHud?.setHidden(active || ivaActive);
  };

  const frontierHud = isFlight && route.frontierFrom && route.frontierTo && route.frontierFrom !== route.frontierTo
    ? new FrontierFlightHud({
        root,
        originId: route.frontierFrom,
        destinationId: route.frontierTo,
        aircraftName: blueprint?.name ?? 'X-Plane',
        aircraftBlueprintId: blueprint?.customId ?? blueprint?.id ?? route.craft,
        avionicsTier,
        payloadKg: blueprint ? Math.max(500, Math.round(summarizeBlueprintMass(blueprint).wetMassKg * 0.15)) : 600,
        departedAtSec: session.getProgramState().epochSec,
        onCommitProven: (report, fogTrack) => {
          const active = getSession();
          const spec = blueprint ? deriveAircraftPerformanceSpec(blueprint) : undefined;
          const result = active.proveFrontierRoute(report, spec);
          active.revealFrontierFogTrack(fogTrack);
          saveSession(active);
          cachedExploration = active.getExploration();
          return result;
        },
      })
    : null;

  const experience = new ExperienceController({
    root, canvas, camera, route, avionicsTier,
    ...(isFlight ? { onRecover: recover, onToggleMap: toggleMap } : {}),
    ...(crewed ? { onToggleIva: toggleIva } : {}),
    ...(frontierHud ? { onToggleWarp: () => { frontierHud.toggleWarpRequested(); } } : {}),
    ...(showCrew && assigned ? {
      crew: {
        name: assigned.name, callsign: assigned.callsign, role: assigned.role,
        status: assigned.status, portraitSeed: assigned.portraitSeed,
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
          isGlobeOverlayAttached: () => Boolean(mapController?.getGlobeOverlay().parent),
          toggleMap,
          isIvaActive: () => ivaActive,
          toggleIva,
          getIvaEra: () => ivaEra,
          getFrontierSnapshot: () => frontierHud?.getSnapshot() ?? null,
          getManeuverEvaluation: () => mapController?.getManeuverEvaluation() ?? null,
        }
      : { scene: 'gallery' },
    update(dtSec: number) {
      const warpFactor = frontierHud ? frontierHud.getTimeWarpFactor() : 1;
      flight?.advance(warpFactor > 1 ? Math.min(0.05, dtSec) * warpFactor : dtSec);
      rendered = flight?.reply ?? null;
      const snapshot = rendered?.snapshot ?? null;
      if (snapshot && vessel) {
        if (snapshot.simTimeSec < lastSimTime) {
          tracker?.reset();
          recordedDebrief = null;
          lastVisualStage = 1;
          frontierHud?.reset(getSession().getProgramState().epochSec);
          mapController?.clearManeuverNode();
        }
        const elapsed = Math.max(0, snapshot.simTimeSec - lastSimTime);
        lastSimTime = snapshot.simTimeSec;
        tracker?.record(snapshot);
        frontierHud?.update(snapshot, elapsed);
        const stage = snapshot.currentStage ?? 1;
        if (stage !== lastVisualStage) {
          if (stage > lastVisualStage) experience.triggerStageClunk();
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
        if (snapshot && isFlight) {
          commsAccumSec += Math.max(0, dtSec);
          const inBlackout = snapshot.stagnationHeatFluxWM2 > 350_000;
          if (!commsInitialized || commsAccumSec >= 0.25 || inBlackout !== lastBlackout) {
            commsInitialized = true;
            commsAccumSec = 0;
            lastBlackout = inBlackout;
            experience.setCommsStatus(evaluateFlightComms(snapshot));
          }
        }
        experience.update(snapshot, dtSec);
        if (ivaActive && snapshot && ivaOverlay) {
          ivaOverlay.update(snapshot, ivaSafetyRules ? { safetyRules: ivaSafetyRules } : undefined);
          syncIvaCamera();
        }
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
      frontierHud?.dispose();
      debrief?.dispose();
      ivaOverlay?.dispose();
      mapController?.dispose();
      experience.dispose();
      world.dispose();
    },
  };
}
