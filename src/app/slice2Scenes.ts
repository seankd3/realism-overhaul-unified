import type { SceneMountContext, MountedScene } from './scenes.ts';
import {
  createContractsWorkspace,
  ORBITER_FAIRING_DIAMETER_M,
  ORBITER_FAIRING_LENGTH_M,
} from '../facilities/contracts/index.ts';
import { createHeritageWorkspace } from '../facilities/heritage/index.ts';
import {
  createSpaceportBuilderWorkspace, planPlacement,
} from '../facilities/spaceportBuilder/index.ts';
import { createWorkbenchWorkspace } from '../facilities/workbench/index.ts';
import { checkFairingFit, getPayloadContract } from '../program/payloads.ts';
import { navigate, routeForScene, saveSession } from './sessionHost.ts';

const noFlight = {
  getSnapshot: () => null,
  getWorkerFrame: () => null,
  minimumClearanceM: () => NaN,
};

export function mountSlice2Scene(ctx: SceneMountContext): MountedScene {
  const { route, root, canvas, scene, camera, getSession } = ctx;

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
