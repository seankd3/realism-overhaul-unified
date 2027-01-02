import type { CraftId } from './hardware.ts';
import type { SiteId } from './world.ts';

export type SceneId =
  | 'spacecenter'
  | 'teststand'
  | 'vab'
  | 'lab'
  | 'gallery'
  | 'flight'
  | 'spaceport'
  | 'workbench'
  | 'heritage'
  | 'contracts'
  | 'frontier'
  | 'lunar'
  | 'reentry'
  | 'alien'
  | 'ops'
  | 'docking'
  | 'recovery';

export type VabMode = 'hangar' | 'vab';

export type TimeOfDay = 'day' | 'twilight';

export type AlienWorldRouteId = 'veridis' | 'kestrel';

export interface SceneRoute {
  readonly scene: SceneId;
  readonly site: SiteId;
  readonly craft: CraftId;
  readonly time: TimeOfDay;
  readonly autostart: boolean;
  readonly mode?: VabMode;
  readonly customCraftId?: string;
  readonly fresh?: boolean;
  readonly world?: AlienWorldRouteId;
}

function isSceneId(value: string | null): value is SceneId {
  return (
    value === 'spacecenter' ||
    value === 'teststand' ||
    value === 'vab' ||
    value === 'lab' ||
    value === 'gallery' ||
    value === 'flight' ||
    value === 'spaceport' ||
    value === 'workbench' ||
    value === 'heritage' ||
    value === 'contracts' ||
    value === 'frontier' ||
    value === 'lunar' ||
    value === 'reentry' ||
    value === 'alien' ||
    value === 'ops' ||
    value === 'docking' ||
    value === 'recovery'
  );
}

function isAlienWorldRouteId(value: string | null): value is AlienWorldRouteId {
  return value === 'veridis' || value === 'kestrel';
}

function isVabMode(value: string | null): value is VabMode {
  return value === 'hangar' || value === 'vab';
}

function isSiteId(value: string | null): value is SiteId {
  return value === 'cape' || value === 'desert';
}

function isCraftId(value: string | null): value is CraftId {
  return value === 'xplane-0' || value === 'sounding-0' || value === 'orbiter-1';
}

function isTimeOfDay(value: string | null): value is TimeOfDay {
  return value === 'day' || value === 'twilight';
}

function parseBoolFlag(value: string | null): boolean {
  return value === '1' || value === 'true';
}

export function parseSceneRoute(search: string): SceneRoute {
  const params = new URLSearchParams(search);
  const rawScene = params.get('scene');
  const rawSite = params.get('site');
  const rawCraft = params.get('craft');
  const rawTime = params.get('time');
  const rawAutostart = params.get('autostart');
  const rawMode = params.get('mode');
  const rawCustom = params.get('custom');
  const rawFresh = params.get('fresh');
  const rawWorld = params.get('world');

  const scene: SceneId = isSceneId(rawScene) ? rawScene : 'flight';

  let site: SiteId;
  let craft: CraftId;

  if (isSiteId(rawSite) && isCraftId(rawCraft)) {
    site = rawSite;
    craft = rawCraft;
  } else if (isCraftId(rawCraft)) {
    craft = rawCraft;
    site = craft === 'xplane-0' ? 'desert' : 'cape';
  } else if (isSiteId(rawSite)) {
    site = rawSite;
    craft = site === 'cape' ? 'sounding-0' : 'xplane-0';
  } else {
    site = 'desert';
    craft = 'xplane-0';
  }

  const time: TimeOfDay = isTimeOfDay(rawTime) ? rawTime : 'day';
  const autostart = parseBoolFlag(rawAutostart);
  const mode = isVabMode(rawMode) ? rawMode : undefined;
  const customCraftId = rawCustom ? rawCustom.trim() || undefined : undefined;
  const fresh = parseBoolFlag(rawFresh) ? true : undefined;
  const world: AlienWorldRouteId | undefined = scene === 'alien'
    ? (isAlienWorldRouteId(rawWorld) ? rawWorld : 'veridis')
    : undefined;

  return {
    scene,
    site,
    craft,
    time,
    autostart,
    ...(mode ? { mode } : {}),
    ...(customCraftId ? { customCraftId } : {}),
    ...(fresh ? { fresh } : {}),
    ...(world ? { world } : {}),
  };
}

export function formatSceneRoute(route: SceneRoute): string {
  const params = new URLSearchParams();
  params.set('scene', route.scene);
  if (route.scene === 'flight') {
    params.set('site', route.site);
    params.set('craft', route.craft);
    if (route.customCraftId) params.set('custom', route.customCraftId);
  }
  if (route.scene === 'vab' && route.mode) {
    params.set('mode', route.mode);
  }
  if (route.scene === 'alien') {
    params.set('world', route.world ?? 'veridis');
  }
  params.set('time', route.time);
  if (route.autostart) {
    params.set('autostart', '1');
  }
  if (route.fresh) {
    params.set('fresh', '1');
  }
  return `?${params.toString()}`;
}
