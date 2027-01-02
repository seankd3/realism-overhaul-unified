import type { SceneMountContext, MountedScene } from './scenes.ts';
import { createHeritageWorkspace } from '../facilities/heritage/index.ts';
import { createSpaceportBuilderWorkspace } from '../facilities/spaceportBuilder/index.ts';
import { createWorkbenchWorkspace } from '../facilities/workbench/index.ts';
import { navigate, routeForScene, saveSession } from './sessionHost.ts';

const noFlight = {
  getSnapshot: () => null,
  getWorkerFrame: () => null,
  minimumClearanceM: () => NaN,
};

export function mountSlice2Scene(ctx: SceneMountContext): MountedScene | null {
  const { route, root, canvas, scene, camera, getSession } = ctx;

  if (route.scene === 'spaceport') {
    const session = getSession();
    const workspace = createSpaceportBuilderWorkspace({
      scene,
      camera,
      root,
      canvas,
      time: route.time,
      backend: ctx.backend,
      initialSite: session.getSpaceport(),
      funds: session.getSnapshot().funds,
      onSiteChange(site) {
        const active = getSession();
        active.updateSpaceport(site);
        saveSession(active);
      },
      onFundsChange(funds) {
        const active = getSession();
        active.updateSpaceport(active.getSpaceport(), funds - active.getSnapshot().funds);
        saveSession(active);
      },
      onNavigate(next) {
        navigate({ ...next, time: route.time });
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

  if (route.scene === 'workbench') {
    const session = getSession();
    const workspace = createWorkbenchWorkspace({
      scene,
      camera,
      root,
      canvas,
      capabilities: session.getCapabilities(),
      onSaveComponent(design, evaluation) {
        const active = getSession();
        active.saveWorkbenchComponent({
          id: design.id,
          name: design.name,
          spec: design.spec,
          design: { ...design, evaluation },
        });
        saveSession(active);
      },
      onNavigate(sceneId) {
        navigate(routeForScene(sceneId, route, getSession()));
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

  if (route.scene === 'heritage') {
    const session = getSession();
    const snap = session.getSnapshot();
    const workspace = createHeritageWorkspace({
      root,
      heritageState: session.getHeritage(),
      agencyName: snap.agencyName,
      calendarDate: snap.calendarDate,
      onAssignCrew(crewIds) {
        const active = getSession();
        active.assignCrew(crewIds);
        saveSession(active);
        workspace.setHeritageState(active.getHeritage());
      },
      onNavigate(_sceneId, targetRoute) {
        navigate({ ...targetRoute, time: route.time });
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

  return null;
}
