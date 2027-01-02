import type { PerspectiveCamera, Scene } from 'three/webgpu';
import type { SceneRoute, TimeOfDay } from '../../contracts/scenes.ts';
import type { SpaceportState } from '../../program/spaceport.ts';
import { SpaceportBuilderScene, type SpaceportBuilderSceneOptions } from './builderScene.ts';
import {
  BUILD_CATEGORIES, BUILDER_CATALOG, buildCandidateFacility, buyPropellant, CATALOG_BY_KEY,
  commitPlacement, createStarterSpaceport, DEFAULT_TANK_FARM_CAPACITY, fastForwardConstruction,
  findAutoLinks, getAllSiteFacilities, getFacilityRadii, getMaxPurchasableKg, getPadReadiness,
  getSpaceportLinks, isUnderConstruction, nextFacilityId, previewPlacement, PRIMARY_FLUIDS,
  type BuildCatalogEntry, type BuildCategory, type BuildableType, type CommitPlacementResult,
  type FluidUiSpec, type PlacementPreview, type SpaceportCrawlerwayLink, type SpaceportPipelineLink,
} from './builderState.ts';
import { SpaceportBuilderUi, type SpaceportBuilderUiOptions } from './builderUi.ts';

export {
  BUILD_CATEGORIES, BUILDER_CATALOG, buildCandidateFacility, buyPropellant, CATALOG_BY_KEY,
  commitPlacement, createStarterSpaceport, DEFAULT_TANK_FARM_CAPACITY, fastForwardConstruction,
  findAutoLinks, getAllSiteFacilities, getFacilityRadii, getMaxPurchasableKg, getPadReadiness,
  getSpaceportLinks, isUnderConstruction, nextFacilityId, previewPlacement, PRIMARY_FLUIDS,
  SpaceportBuilderScene, SpaceportBuilderUi,
  type BuildCatalogEntry, type BuildCategory, type BuildableType, type CommitPlacementResult,
  type FluidUiSpec, type PlacementPreview, type SpaceportBuilderSceneOptions,
  type SpaceportBuilderUiOptions, type SpaceportCrawlerwayLink, type SpaceportPipelineLink,
};

export interface SpaceportBuilderWorkspaceOptions {
  readonly scene: Scene;
  readonly camera: PerspectiveCamera;
  readonly root: HTMLElement;
  readonly canvas: HTMLCanvasElement;
  readonly time: TimeOfDay;
  readonly backend?: 'webgpu' | 'webgl';
  readonly initialSite?: SpaceportState;
  readonly funds?: number;
  readonly onSiteChange?: (site: SpaceportState) => void;
  readonly onFundsChange?: (funds: number) => void;
  readonly onNavigate?: (route: SceneRoute) => void;
}

export interface SpaceportBuilderWorkspace {
  update(dtSec: number): void;
  getSite(): SpaceportState;
  setSite(site: SpaceportState): void;
  dispose(): void;
}

export function createSpaceportBuilderWorkspace(
  options: SpaceportBuilderWorkspaceOptions,
): SpaceportBuilderWorkspace {
  let site = options.initialSite ?? createStarterSpaceport('cape');
  let funds = options.funds ?? 2_500_000;
  let selectedId: string | null = null;
  let activeTool: BuildCatalogEntry | null = null;
  let disposed = false;

  const syncAll = () => {
    builderScene.syncSite(site);
    builderScene.setSelectedFacility(selectedId);
    ui.setState(site, funds, selectedId, activeTool);
  };

  const applySite = (nextSite: SpaceportState, nextFunds?: number) => {
    site = nextSite;
    options.onSiteChange?.(site);
    if (nextFunds !== undefined && nextFunds !== funds) {
      funds = nextFunds;
      options.onFundsChange?.(funds);
    }
    syncAll();
  };

  const setTool = (entry: BuildCatalogEntry | null) => {
    activeTool = entry;
    builderScene.setBuildTool(entry);
    ui.setState(site, funds, selectedId, activeTool);
  };

  const builderScene = new SpaceportBuilderScene({
    scene: options.scene,
    camera: options.camera,
    time: options.time,
    site,
    backend: options.backend,
    canvas: options.canvas,
    onSelectFacility: id => {
      selectedId = id;
      ui.setState(site, funds, selectedId, activeTool);
    },
    onPreviewChange: (preview, pos) => {
      ui.setPlacementPreview(preview, pos);
    },
    onAttemptPlace: (entry, xM, zM) => {
      try {
        const result = commitPlacement(site, entry, xM, zM, funds);
        selectedId = result.facility.id;
        activeTool = null;
        builderScene.setBuildTool(null);
        applySite(result.site, result.funds);
        ui.showNotice(
          `Queued ${result.facility.id} (${entry.days}d)${result.crawlerway ? ' + crawlerway' : ''}`,
          'ok',
        );
      } catch (err) {
        ui.showNotice(err instanceof Error ? err.message : String(err), 'err');
      }
    },
    onCancelBuild: () => setTool(null),
  });

  const ui = new SpaceportBuilderUi({
    root: options.root,
    site,
    funds,
    onSelectTool: setTool,
    onBuyPropellant: (farmId, fluid, kg) => {
      try {
        const res = buyPropellant(site, farmId, fluid, kg, funds);
        applySite(res.site, res.funds);
        ui.showNotice(`Purchased ${Math.round(kg).toLocaleString()} kg ${fluid.toUpperCase()}`, 'ok');
      } catch (err) {
        ui.showNotice(err instanceof Error ? err.message : String(err), 'err');
      }
    },
    onFastForward: () => {
      const next = fastForwardConstruction(site);
      applySite(next);
      ui.showNotice(`Advanced calendar to Day ${Math.round(next.day)}`, 'ok');
    },
    onRecenter: () => builderScene.recenter(),
    onCloseInspector: () => {
      selectedId = null;
      builderScene.setSelectedFacility(null);
      ui.setState(site, funds, selectedId, activeTool);
    },
    onNavigateBack: () => {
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
      return site;
    },
    setSite(nextSite: SpaceportState) {
      if (disposed) return;
      site = nextSite;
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
