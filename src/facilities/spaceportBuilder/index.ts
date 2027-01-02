import type { PerspectiveCamera, Scene } from 'three/webgpu';
import type { SceneRoute, TimeOfDay } from '../../contracts/scenes.ts';
import type { Facility, GroundFluid, SpaceportState } from '../../program/spaceport.ts';
import { SpaceportBuilderScene, type SpaceportBuilderSceneOptions } from './builderScene.ts';
import {
  BUILD_CATEGORIES, BUILDER_CATALOG, buildCandidateFacility, CATALOG_BY_KEY,
  commitPlacement, createStarterSpaceport, fastForwardConstruction,
  findAutoLinks, getAllSiteFacilities, getFacilityRadii, getMaxPurchasableKg, getPadReadiness,
  getSpaceportLinks, isUnderConstruction, nextFacilityId, planPlacement, previewPlacement,
  PRIMARY_FLUIDS, STARTER_TANK_CAPACITY,
  type BuildCatalogEntry, type BuildCategory, type BuildableType, type CommitPlacementResult,
  type FluidUiSpec, type PlacementPreview, type PlannedPlacement,
  type SpaceportCrawlerwayLink, type SpaceportPipelineLink,
} from './builderState.ts';
import { SpaceportBuilderUi, type SpaceportBuilderUiOptions } from './builderUi.ts';

export {
  BUILD_CATEGORIES, BUILDER_CATALOG, buildCandidateFacility, CATALOG_BY_KEY,
  commitPlacement, createStarterSpaceport, fastForwardConstruction,
  findAutoLinks, getAllSiteFacilities, getFacilityRadii, getMaxPurchasableKg, getPadReadiness,
  getSpaceportLinks, isUnderConstruction, nextFacilityId, planPlacement, previewPlacement,
  PRIMARY_FLUIDS, STARTER_TANK_CAPACITY, SpaceportBuilderScene, SpaceportBuilderUi,
  type BuildCatalogEntry, type BuildCategory, type BuildableType, type CommitPlacementResult,
  type FluidUiSpec, type PlacementPreview, type PlannedPlacement, type SpaceportBuilderSceneOptions,
  type SpaceportBuilderUiOptions, type SpaceportCrawlerwayLink, type SpaceportPipelineLink,
};

export interface SpaceportBuilderState {
  readonly site: SpaceportState;
  readonly funds: number;
  readonly calendarDate?: string;
}

export interface SpaceportBuilderWorkspaceOptions {
  readonly scene: Scene;
  readonly camera: PerspectiveCamera;
  readonly root: HTMLElement;
  readonly canvas: HTMLCanvasElement;
  readonly time: TimeOfDay;
  readonly backend?: 'webgpu' | 'webgl';
  readonly getState: () => SpaceportBuilderState;
  readonly onBuildFacility: (entry: BuildCatalogEntry, xM: number, zM: number) => Facility;
  readonly onBuyPropellant: (farmId: string, fluid: GroundFluid, kg: number) => void;
  readonly onWaitDays: (days: number) => void;
  readonly onNavigate?: (route: SceneRoute) => void;
}

export interface SpaceportBuilderWorkspace {
  update(dtSec: number): void;
  getSite(): SpaceportState;
  sync(): void;
  dispose(): void;
}

export function createSpaceportBuilderWorkspace(
  options: SpaceportBuilderWorkspaceOptions,
): SpaceportBuilderWorkspace {
  let selectedId: string | null = null;
  let activeTool: BuildCatalogEntry | null = null;
  let disposed = false;

  const initial = options.getState();

  const syncAll = () => {
    const state = options.getState();
    builderScene.syncSite(state.site);
    builderScene.setSelectedFacility(selectedId);
    ui.setState(state.site, state.funds, selectedId, activeTool, state.calendarDate);
  };

  const setTool = (entry: BuildCatalogEntry | null) => {
    activeTool = entry;
    builderScene.setBuildTool(entry);
    const state = options.getState();
    ui.setState(state.site, state.funds, selectedId, activeTool, state.calendarDate);
  };

  const builderScene = new SpaceportBuilderScene({
    scene: options.scene,
    camera: options.camera,
    time: options.time,
    site: initial.site,
    backend: options.backend,
    canvas: options.canvas,
    onSelectFacility: id => {
      selectedId = id;
      const state = options.getState();
      ui.setState(state.site, state.funds, selectedId, activeTool, state.calendarDate);
    },
    onPreviewChange: (preview, pos) => {
      ui.setPlacementPreview(preview, pos);
    },
    onAttemptPlace: (entry, xM, zM) => {
      try {
        const facility = options.onBuildFacility(entry, xM, zM);
        selectedId = facility.id;
        activeTool = null;
        builderScene.setBuildTool(null);
        syncAll();
        ui.showNotice(`Queued ${entry.shortName} (${entry.days}d)`, 'ok');
      } catch (err) {
        ui.showNotice(err instanceof Error ? err.message : String(err), 'err');
      }
    },
    onCancelBuild: () => setTool(null),
  });

  const ui = new SpaceportBuilderUi({
    root: options.root,
    site: initial.site,
    funds: initial.funds,
    calendarDate: initial.calendarDate,
    onSelectTool: setTool,
    onBuyPropellant: (farmId, fluid, kg) => {
      try {
        options.onBuyPropellant(farmId, fluid, kg);
        syncAll();
        ui.showNotice(`Purchased ${Math.round(kg).toLocaleString()} kg ${fluid.toUpperCase()}`, 'ok');
      } catch (err) {
        ui.showNotice(err instanceof Error ? err.message : String(err), 'err');
      }
    },
    onFastForward: () => {
      const { site } = options.getState();
      const maxDay = site.construction.reduce((m, j) => Math.max(m, j.completionDay), site.day);
      const rem = Math.ceil(maxDay - site.day);
      const days = rem > 0 ? rem : 15;
      options.onWaitDays(days);
      syncAll();
      const next = options.getState();
      ui.showNotice(`Advanced ${days}d · Day ${Math.round(next.site.day)}`, 'ok');
    },
    onRecenter: () => builderScene.recenter(),
    onCloseInspector: () => {
      selectedId = null;
      builderScene.setSelectedFacility(null);
      const state = options.getState();
      ui.setState(state.site, state.funds, selectedId, activeTool, state.calendarDate);
    },
    onNavigateBack: () => {
      const { site } = options.getState();
      options.onNavigate?.({
        scene: 'spacecenter',
        site: site.siteId === 'desert' ? 'desert' : 'cape',
        craft: site.siteId === 'desert' ? 'xplane-0' : 'sounding-0',
        time: options.time,
        autostart: false,
      });
    },
  });

  return {
    update(dtSec: number) {
      if (disposed) return;
      builderScene.update(dtSec);
    },
    getSite() {
      return options.getState().site;
    },
    sync() {
      if (disposed) return;
      syncAll();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      ui.dispose();
      builderScene.dispose();
    },
  };
}
