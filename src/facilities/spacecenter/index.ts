import type { PerspectiveCamera, Scene } from 'three/webgpu';
import type { SceneRoute, TimeOfDay } from '../../contracts/scenes.ts';
import type { GameSessionSnapshot } from '../../contracts/session.ts';
import {
  FACILITIES,
  FACILITY_IDS,
  resolveFacilityIdFromObject,
  resolveFacilityRoute,
  resolveShowroomRoute,
  type FacilityDescriptor,
  type SpaceCenterFacilityId,
} from './catalog.ts';
import { SpaceCenterHud } from './spaceCenterHud.ts';
import { SpaceCenterScene } from './spaceCenterScene.ts';

export {
  FACILITIES,
  FACILITY_IDS,
  SpaceCenterHud,
  SpaceCenterScene,
  resolveFacilityIdFromObject,
  resolveFacilityRoute,
  resolveShowroomRoute,
  type FacilityDescriptor,
  type SpaceCenterFacilityId,
};

export interface SpaceCenterWorkspaceOptions {
  readonly scene: Scene;
  readonly camera: PerspectiveCamera;
  readonly root: HTMLElement;
  readonly canvas: HTMLCanvasElement;
  readonly time: TimeOfDay;
  readonly backend?: 'webgpu' | 'webgl';
  readonly snapshot: GameSessionSnapshot;
  readonly onNavigate: (route: SceneRoute) => void;
  readonly onReset: () => void;
}

export interface SpaceCenterWorkspace {
  update(dtSec: number): void;
  setSnapshot(snapshot: GameSessionSnapshot): void;
  dispose(): void;
}

export function createSpaceCenterWorkspace(
  options: SpaceCenterWorkspaceOptions,
): SpaceCenterWorkspace {
  let currentSnapshot = options.snapshot;
  let stickyTooltipId: SpaceCenterFacilityId | null = null;
  let disposed = false;

  const navigateFacility = (facilityId: SpaceCenterFacilityId) => {
    options.onNavigate(resolveFacilityRoute(facilityId, options.time, currentSnapshot));
  };

  const spaceScene = new SpaceCenterScene({
    scene: options.scene,
    camera: options.camera,
    time: options.time,
    backend: options.backend,
    canvas: options.canvas,
    onSelectFacility: navigateFacility,
  });

  const hud = new SpaceCenterHud({
    root: options.root,
    time: options.time,
    snapshot: currentSnapshot,
    onSelectFacility: navigateFacility,
    onOpenShowroom: () => options.onNavigate(resolveShowroomRoute(options.time)),
    onNavigate: options.onNavigate,
    onToggleTime: () => {
      const nextTime: TimeOfDay = options.time === 'day' ? 'twilight' : 'day';
      options.onNavigate({
        scene: 'spacecenter',
        site: 'desert',
        craft: 'xplane-0',
        time: nextTime,
        autostart: false,
      });
    },
    onReset: options.onReset,
    onDockHover: id => spaceScene.setExternalHover(id),
  });

  return {
    update(dtSec: number) {
      if (disposed) return;
      spaceScene.update(dtSec);
      const activeId = spaceScene.hoveredFacilityId ?? (hud.isPointerOverTooltip ? stickyTooltipId : null);
      if (activeId) {
        stickyTooltipId = activeId;
        const width = options.root.clientWidth || options.canvas.clientWidth || 1280;
        const height = options.root.clientHeight || options.canvas.clientHeight || 720;
        const projected = spaceScene.projectFacilityTooltip(activeId, width, height);
        hud.updateTooltip(activeId, projected.x, projected.y, projected.visible, width, height);
      } else {
        stickyTooltipId = null;
        hud.updateTooltip(null, 0, 0, false, 0, 0);
      }
    },
    setSnapshot(snapshot: GameSessionSnapshot) {
      if (disposed) return;
      currentSnapshot = snapshot;
      hud.setSnapshot(snapshot);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      hud.dispose();
      spaceScene.dispose();
    },
  };
}
