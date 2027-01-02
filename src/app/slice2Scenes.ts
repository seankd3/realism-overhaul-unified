import type { SceneMountContext, MountedScene } from './scenes.ts';
import { summarizeBlueprintMass, XPLANE_0 } from '../data/craft.ts';
import { getFrontierAirfield } from '../data/frontierNetwork.ts';
import {
  createContractsWorkspace,
  ORBITER_FAIRING_DIAMETER_M,
  ORBITER_FAIRING_LENGTH_M,
} from '../facilities/contracts/index.ts';
import { createFrontierWorkspace } from '../facilities/frontier/index.ts';
import { createHeritageWorkspace } from '../facilities/heritage/index.ts';
import {
  createSpaceportBuilderWorkspace, planPlacement,
} from '../facilities/spaceportBuilder/index.ts';
import { createWorkbenchWorkspace } from '../facilities/workbench/index.ts';
import { checkFairingFit, getPayloadContract } from '../program/payloads.ts';
import { deriveAircraftPerformanceSpec } from '../program/sessionWave6.ts';
import { mountAlienScene } from './alienScene.ts';
import { mountDockingScene } from './dockingScene.ts';
import { mountLunarScene } from './lunarScene.ts';
import { mountOpsGlobeScene } from './opsGlobeScene.ts';
import { mountRecoveryScene } from './recoveryScene.ts';
import { mountReentryScene } from './reentryScene.ts';
import { navigate, routeForScene, saveSession } from './sessionHost.ts';

const noFlight = {
  getSnapshot: () => null,
  getWorkerFrame: () => null,
  minimumClearanceM: () => NaN,
};

export function mountSlice2Scene(ctx: SceneMountContext): MountedScene {
  const { route, root, canvas, scene, camera, getSession } = ctx;

  if (route.scene === 'lunar') {
    return mountLunarScene(ctx);
  }

  if (route.scene === 'reentry') {
    return mountReentryScene(ctx);
  }

  if (route.scene === 'alien') {
    return mountAlienScene(ctx);
  }

  if (route.scene === 'ops') {
    return mountOpsGlobeScene(ctx);
  }

  if (route.scene === 'docking') {
    return mountDockingScene(ctx);
  }

  if (route.scene === 'recovery') {
    return mountRecoveryScene(ctx);
  }

  if (route.scene === 'frontier') {
    const resolveAircraftBlueprint = () => {
      const active = getSession();
      const current = active.getActiveCraft();
      if (current.mode === 'hangar' || current.blueprint.initialOrientation === 'horizontal-runway') {
        return current.blueprint;
      }
      const hangar = [...active.getSnapshot().savedCraft].reverse().find(c => c.mode === 'hangar');
      return hangar?.blueprint ?? XPLANE_0;
    };
    const workspace = createFrontierWorkspace({
      root,
      getState() {
        const active = getSession();
        const snap = active.getSnapshot();
        const aircraft = resolveAircraftBlueprint();
        return {
          frontier: active.getFrontier(),
          funds: snap.funds,
          calendarDate: snap.calendarDate,
          avionicsTier: active.getCapabilities().flightComputerTier,
          aircraftSpec: deriveAircraftPerformanceSpec(aircraft),
          agencyName: snap.agencyName,
        };
      },
      onProveRoute(leg) {
        const active = getSession();
        const aircraft = resolveAircraftBlueprint();
        const aircraftSpec = deriveAircraftPerformanceSpec(aircraft);
        const { wetMassKg } = summarizeBlueprintMass(aircraft);
        const result = active.proveFrontierRoute({
          aircraftBlueprintId: aircraft.customId ?? aircraft.id,
          originId: leg.fromId,
          destinationId: leg.toId,
          manualTakeoff: true,
          reachedCruise: true,
          manualLanding: true,
          landedSafely: true,
          payloadKg: Math.max(500, Math.round(wetMassKg * 0.15)),
          fuelBurnKg: Math.max(40, Math.round(leg.distanceKm * 1.8)),
          flightDurationSec: Math.max(600, Math.round(leg.distanceKm * 14)),
          epochSec: active.getProgramState().epochSec,
          distanceFlownKm: leg.distanceKm,
        }, aircraftSpec);
        if (result.qualified) saveSession(active);
      },
      onDispatchSortie(routeId, payloadKg) {
        const active = getSession();
        active.dispatchFrontierSortie(routeId, payloadKg);
        saveSession(active);
      },
      onFlyRoute(leg) {
        const aircraft = resolveAircraftBlueprint();
        const origin = getFrontierAirfield(leg.fromId);
        const site = origin.role === 'hub' ? (origin.id === 'cape' ? 'cape' : 'desert') : (origin.hubId ?? 'desert');
        navigate({
          scene: 'flight',
          site,
          craft: 'xplane-0',
          time: route.time,
          autostart: false,
          frontierFrom: leg.fromId,
          frontierTo: leg.toId,
          ...(aircraft.customId ? { customCraftId: aircraft.customId } : {}),
        });
      },
      onNavigate(_scene, nextRoute) {
        navigate({ ...nextRoute, time: route.time });
      },
    });
    return {
      ...noFlight,
      render3d: false,
      workspace,
      update() { return true; },
      dispose() { workspace.dispose(); },
    };
  }

  if (route.scene === 'spaceport') {
    const workspace = createSpaceportBuilderWorkspace({
      scene, camera, root, canvas, time: route.time, backend: ctx.backend,
      getState() {
        const active = getSession();
        const snap = active.getSnapshot();
        return { site: active.getSpaceport(), funds: snap.funds, calendarDate: snap.calendarDate };
      },
      onBuildFacility(entry, xM, zM) {
        const active = getSession();
        const { facility, crawlerway } = planPlacement(active.getSpaceport(), entry, xM, zM);
        active.buildSpaceportFacility(facility, entry.costFunds);
        if (crawlerway) active.buildSpaceportFacility(crawlerway, 0);
        saveSession(active);
        return facility;
      },
      onBuyPropellant(farmId, fluid, kg) {
        const active = getSession();
        active.buySpaceportPropellant(farmId, fluid, kg);
        saveSession(active);
      },
      onWaitDays(days) {
        const active = getSession();
        active.waitDays(days);
        saveSession(active);
      },
      onNavigate(next) { navigate({ ...next, time: route.time }); },
    });
    return {
      ...noFlight, render3d: true, workspace,
      update(dtSec) { workspace.update(dtSec); return true; },
      dispose() { workspace.dispose(); },
    };
  }

  if (route.scene === 'workbench') {
    const session = getSession();
    const workspace = createWorkbenchWorkspace({
      scene, camera, root, canvas,
      capabilities: session.getCapabilities(),
      savedComponents: session.getSavedComponents(),
      onSaveComponent(design) {
        const active = getSession();
        active.saveComponent({ id: design.id, name: design.name, design });
        saveSession(active);
        workspace.setSavedComponents(active.getSavedComponents());
      },
      onNavigate(sceneId) { navigate(routeForScene(sceneId, route, getSession())); },
    });
    return {
      ...noFlight, render3d: true, workspace,
      update(dtSec) { workspace.update(dtSec); return true; },
      dispose() { workspace.dispose(); },
    };
  }

  if (route.scene === 'contracts') {
    const session = getSession();
    const workspace = createContractsWorkspace({
      scene,
      camera,
      root,
      canvas,
      time: route.time,
      snapshot: session.getSnapshot(),
      onAcceptContract(contractId) {
        const active = getSession();
        if (active.acceptContract(contractId)) {
          saveSession(active);
          workspace.setSnapshot(active.getSnapshot());
        }
      },
      onLaunchOrbital(contractId) {
        const active = getSession();
        const contract = getPayloadContract(contractId);
        if (!contract) return;
        if (!checkFairingFit(contract, ORBITER_FAIRING_DIAMETER_M, ORBITER_FAIRING_LENGTH_M).fits) return;
        if (active.getActiveContractId() !== contractId) {
          if (!active.acceptContract(contractId)) return;
          saveSession(active);
        }
        navigate({
          scene: 'flight',
          site: 'cape',
          craft: 'orbiter-1',
          time: route.time,
          autostart: false,
        });
      },
      onNavigate(next) { navigate({ ...next, time: route.time }); },
    });
    return {
      ...noFlight,
      render3d: true,
      workspace,
      update(dtSec) { workspace.update(dtSec); return true; },
      dispose() { workspace.dispose(); },
    };
  }

  const session = getSession();
  const snap = session.getSnapshot();
  const workspace = createHeritageWorkspace({
    root,
    heritageState: session.getHeritage(),
    agencyName: snap.agencyName,
    calendarDate: snap.calendarDate,
    activeSite: route.site,
    activeCraft: route.craft,
    fleetOps: {
      getFleet: () => getSession().getFleet(),
      getPads: () => getSession().getPads(),
      getFunds: () => getSession().getSnapshot().funds,
      getCalendarDate: () => getSession().getSnapshot().calendarDate,
      rolloutVehicle(serialId, padId) {
        const active = getSession();
        const res = active.rolloutFleetVehicle(serialId, padId);
        if (res.ok) saveSession(active);
        return res;
      },
      dispatchRetrieval(serialId, assetKind, automated) {
        const active = getSession();
        const res = active.dispatchFleetRetrieval(serialId, assetKind, automated);
        if (res.ok) saveSession(active);
        return res;
      },
      retireVehicle(serialId) {
        const active = getSession();
        const res = active.retireFleetVehicle(serialId);
        if (res.ok) {
          saveSession(active);
          workspace.setHeritageState(active.getHeritage());
        }
        return res;
      },
      upgradePadGse(padId, kind, targetTier) {
        const active = getSession();
        const res = active.upgradePadGse(padId, kind, targetTier);
        if (res.ok) saveSession(active);
        return res;
      },
      repairPad(padId) {
        const active = getSession();
        const res = active.repairPad(padId);
        if (res.ok) saveSession(active);
        return res;
      },
      advanceDays(days) {
        const active = getSession();
        active.waitDays(days);
        saveSession(active);
      },
    },
    onAssignCrew(crewIds) {
      const active = getSession();
      active.assignCrew(crewIds);
      saveSession(active);
      workspace.setHeritageState(active.getHeritage());
    },
    onNavigate(_sceneId, targetRoute) { navigate({ ...targetRoute, time: route.time }); },
  });
  return {
    ...noFlight, render3d: false, workspace,
    update() { return true; },
    dispose() { workspace.dispose(); },
  };
}
