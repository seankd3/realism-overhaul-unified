import {
  formatSceneRoute,
  parseSceneRoute,
  stageCount,
  type CraftId,
  type SceneId,
  type SceneRoute,
  type SiteId,
  type VabMode,
  type VesselBlueprint,
} from '../contracts/index.ts';
import { CRAFT_BLUEPRINTS } from '../data/craft.ts';
import { getBlueprintFlightIssues } from '../facilities/vab/vabParts.ts';
import { GameSession } from '../program/session.ts';

export const SESSION_STORAGE_KEY = 'karman.session.v1';

const STOCK_CRAFT_IDS = new Set<string>(['xplane-0', 'sounding-0', 'orbiter-1']);

function slugify(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

function readStorage(): string | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(SESSION_STORAGE_KEY) : null;
  } catch {
    return null;
  }
}

export function saveSession(session: GameSession): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(SESSION_STORAGE_KEY, session.toJSON());
    }
  } catch {
    // Ignore storage quota or private-mode failures; in-memory session remains active.
  }
}

/** Opening Karman with no query string lands on the Living 1950s Space Center. */
export function resolveAppRoute(search: string): SceneRoute {
  const parsed = parseSceneRoute(search);
  if (!search || search === '?') {
    return { ...parsed, scene: 'spacecenter' };
  }
  return parsed;
}

export function loadSession(route: SceneRoute): GameSession {
  if (route.fresh) {
    const fresh = new GameSession();
    saveSession(fresh);
    return fresh;
  }
  const raw = readStorage();
  return raw ? GameSession.fromJSON(raw) : new GameSession();
}

export function resetSession(): GameSession {
  const fresh = new GameSession();
  saveSession(fresh);
  return fresh;
}

export function navigate(route: SceneRoute): void {
  window.location.assign(formatSceneRoute(route));
}

export function routeForScene(scene: SceneId, current: SceneRoute, session: GameSession): SceneRoute {
  const base: SceneRoute = {
    scene,
    site: current.site,
    craft: current.craft,
    time: current.time,
    autostart: false,
  };
  if (scene === 'vab') {
    return { ...base, mode: session.getActiveCraft().mode };
  }
  if (scene === 'alien') {
    return { ...base, world: current.world ?? 'veridis' };
  }
  if (scene === 'flight') {
    const active = session.getActiveCraft();
    const isOrbiter = active.id === 'orbiter-1' || active.blueprint.id === 'orbiter-1' || stageCount(active.blueprint) > 1;
    const isVab = isOrbiter || active.mode === 'vab' || active.blueprint.initialOrientation === 'vertical-pad';
    return {
      scene: 'flight',
      site: isVab ? 'cape' : 'desert',
      craft: isOrbiter ? 'orbiter-1' : isVab ? 'sounding-0' : 'xplane-0',
      time: current.time,
      autostart: false,
      customCraftId: active.id,
    };
  }
  return base;
}

export function resolveFlightBlueprint(route: SceneRoute, session: GameSession): VesselBlueprint {
  if (route.customCraftId) {
    const candidate = route.customCraftId === 'active'
      ? session.getActiveCraft().blueprint
      : session.getSnapshot().savedCraft.find(c => c.id === route.customCraftId)?.blueprint;
    if (candidate && getBlueprintFlightIssues(candidate).length === 0) {
      return candidate;
    }
  }
  return CRAFT_BLUEPRINTS[route.craft];
}

export interface SavedVabCraft {
  readonly id: string;
  readonly craft: CraftId;
  readonly site: SiteId;
  readonly blueprint: VesselBlueprint;
}

export function saveVabCraft(
  session: GameSession,
  blueprint: VesselBlueprint,
  mode: VabMode,
): SavedVabCraft {
  const craft: CraftId = mode === 'vab'
    ? (stageCount(blueprint) > 1 ? 'orbiter-1' : 'sounding-0')
    : 'xplane-0';
  const site: SiteId = mode === 'vab' ? 'cape' : 'desert';
  const existingCustom = blueprint.customId && !STOCK_CRAFT_IDS.has(blueprint.customId)
    ? blueprint.customId
    : undefined;
  const slug = slugify(blueprint.name);
  const id = existingCustom
    ?? (slug && !STOCK_CRAFT_IDS.has(slug) ? `custom-${slug}` : `custom-${mode}-1`);
  const normalized: VesselBlueprint = {
    ...blueprint,
    id: craft,
    customId: id,
    defaultSite: site,
    initialOrientation: mode === 'vab' ? 'vertical-pad' : 'horizontal-runway',
  };
  session.saveCraft({ id, name: normalized.name, mode, blueprint: normalized });
  session.setActiveCraft(id);
  saveSession(session);
  return { id, craft, site, blueprint: normalized };
}
