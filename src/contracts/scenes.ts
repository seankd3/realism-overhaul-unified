import type { CraftId } from './hardware.ts';
import type { SiteId } from './world.ts';

export type SceneId = 'gallery' | 'flight';

export type TimeOfDay = 'day' | 'twilight';

export interface SceneRoute {
  readonly scene: SceneId;
  readonly site: SiteId;
  readonly craft: CraftId;
  readonly time: TimeOfDay;
  readonly autostart: boolean;
}

function isSceneId(value: string | null): value is SceneId {
  return value === 'gallery' || value === 'flight';
}

function isSiteId(value: string | null): value is SiteId {
  return value === 'cape' || value === 'desert';
}

function isCraftId(value: string | null): value is CraftId {
  return value === 'xplane-0' || value === 'sounding-0';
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

  const scene: SceneId = isSceneId(rawScene) ? rawScene : 'flight';

  let site: SiteId;
  let craft: CraftId;

  if (isSiteId(rawSite) && isCraftId(rawCraft)) {
    site = rawSite;
    craft = rawCraft;
  } else if (isCraftId(rawCraft)) {
    craft = rawCraft;
    site = craft === 'sounding-0' ? 'cape' : 'desert';
  } else if (isSiteId(rawSite)) {
    site = rawSite;
    craft = site === 'cape' ? 'sounding-0' : 'xplane-0';
  } else {
    site = 'desert';
    craft = 'xplane-0';
  }

  const time: TimeOfDay = isTimeOfDay(rawTime) ? rawTime : 'day';
  const autostart = parseBoolFlag(rawAutostart);

  return { scene, site, craft, time, autostart };
}

export function formatSceneRoute(route: SceneRoute): string {
  const params = new URLSearchParams();
  params.set('scene', route.scene);
  if (route.scene === 'flight') {
    params.set('site', route.site);
    params.set('craft', route.craft);
  }
  params.set('time', route.time);
  if (route.autostart) {
    params.set('autostart', '1');
  }
  return `?${params.toString()}`;
}
