import type { Object3D } from 'three/webgpu';
import type { SceneRoute, TimeOfDay } from '../../contracts/scenes.ts';
import type { GameSessionSnapshot } from '../../contracts/session.ts';

export type SpaceCenterFacilityId = 'teststand' | 'vab' | 'lab' | 'runway' | 'pad';

export interface FacilityDescriptor {
  readonly id: SpaceCenterFacilityId;
  readonly name: string;
  readonly shortLabel: string;
  readonly tag: string;
  readonly description: string;
  readonly actionLabel: string;
  readonly anchor: readonly [number, number, number];
  readonly labelHeightM: number;
  readonly footprint: readonly [number, number];
  readonly accentHex: string;
}

export const FACILITY_IDS: readonly SpaceCenterFacilityId[] = [
  'teststand',
  'vab',
  'lab',
  'runway',
  'pad',
];

export const FACILITIES: Readonly<Record<SpaceCenterFacilityId, FacilityDescriptor>> = {
  teststand: {
    id: 'teststand',
    name: 'Static-Fire Test Stand',
    shortLabel: 'Test Stand',
    tag: 'PROPULSION',
    description: 'Bolt custom engines into the flame trench, run hot-fire telemetry, and certify hardware for flight.',
    actionLabel: 'Enter Test Stand',
    anchor: [-38, 0, 14],
    labelHeightM: 18.5,
    footprint: [23, 21],
    accentHex: '#ff964f',
  },
  vab: {
    id: 'vab',
    name: 'Hangar & Vehicle Assembly Bay',
    shortLabel: 'Hangar & VAB',
    tag: 'ASSEMBLY',
    description: 'Assemble X-planes and sounding rockets, install certified engines, and test stability in the wind tunnel.',
    actionLabel: 'Enter Hangar / VAB',
    anchor: [-18, 0, -10],
    labelHeightM: 16.5,
    footprint: [26, 22],
    accentHex: '#ffc477',
  },
  lab: {
    id: 'lab',
    name: 'Engineering & Materials Lab',
    shortLabel: 'Engineering Lab',
    tag: 'R&D',
    description: 'Turn test-stand burns and flight telemetry into stronger alloys, regenerative cooling, and aero breakthroughs.',
    actionLabel: 'Enter Lab',
    anchor: [10, 0, 16],
    labelHeightM: 13.5,
    footprint: [22, 16],
    accentHex: '#89e8bc',
  },
  runway: {
    id: 'runway',
    name: 'Dry-Lakebed Flight Strip',
    shortLabel: 'Desert Runway',
    tag: 'DESERT FLIGHT',
    description: 'Roll out onto the painted lakebed runway for supersonic X-plane test flights and high-altitude runs.',
    actionLabel: 'Launch from Runway',
    anchor: [-2, 0, -48],
    labelHeightM: 9.5,
    footprint: [92, 18],
    accentHex: '#f0d28b',
  },
  pad: {
    id: 'pad',
    name: 'Coastal Launch Complex',
    shortLabel: 'Cape Pad',
    tag: 'VERTICAL LAUNCH',
    description: 'Fuel at the coastal umbilical tower and launch sounding rockets across the 100 km Karman line.',
    actionLabel: 'Launch from Pad',
    anchor: [46, 0, -6],
    labelHeightM: 22.5,
    footprint: [25, 22],
    accentHex: '#8ec9ff',
  },
};

export function isSpaceCenterFacilityId(value: unknown): value is SpaceCenterFacilityId {
  return (
    value === 'teststand' ||
    value === 'vab' ||
    value === 'lab' ||
    value === 'runway' ||
    value === 'pad'
  );
}

export function resolveFacilityIdFromObject(object: Object3D | null): SpaceCenterFacilityId | null {
  let cursor: Object3D | null = object;
  while (cursor) {
    if (isSpaceCenterFacilityId(cursor.userData?.facilityId)) {
      return cursor.userData.facilityId;
    }
    cursor = cursor.parent;
  }
  return null;
}

function activeCustomCraftForMode(
  snapshot: GameSessionSnapshot | undefined,
  mode: 'hangar' | 'vab',
): string | undefined {
  if (!snapshot) return undefined;
  const entry = snapshot.savedCraft.find(
    craft => craft.id === snapshot.activeCraftId && craft.mode === mode,
  );
  return entry?.id;
}

export function resolveFacilityRoute(
  facilityId: SpaceCenterFacilityId,
  time: TimeOfDay,
  snapshot?: GameSessionSnapshot,
): SceneRoute {
  switch (facilityId) {
    case 'teststand':
      return { scene: 'teststand', site: 'desert', craft: 'xplane-0', time, autostart: false };
    case 'vab':
      return { scene: 'vab', site: 'desert', craft: 'xplane-0', time, autostart: false };
    case 'lab':
      return { scene: 'lab', site: 'desert', craft: 'xplane-0', time, autostart: false };
    case 'runway': {
      const customCraftId = activeCustomCraftForMode(snapshot, 'hangar');
      return {
        scene: 'flight',
        site: 'desert',
        craft: 'xplane-0',
        time,
        autostart: false,
        ...(customCraftId ? { customCraftId } : {}),
      };
    }
    case 'pad': {
      const customCraftId = activeCustomCraftForMode(snapshot, 'vab');
      return {
        scene: 'flight',
        site: 'cape',
        craft: 'sounding-0',
        time,
        autostart: false,
        ...(customCraftId ? { customCraftId } : {}),
      };
    }
  }
}

export function resolveShowroomRoute(time: TimeOfDay): SceneRoute {
  return { scene: 'gallery', site: 'desert', craft: 'xplane-0', time, autostart: false };
}

export function resolveOrbitalPadRoute(time: TimeOfDay): SceneRoute {
  return { scene: 'flight', site: 'cape', craft: 'orbiter-1', time, autostart: false };
}

export type SpaceCenterSlice2Scene =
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

export function resolveSlice2Route(scene: SpaceCenterSlice2Scene, time: TimeOfDay): SceneRoute {
  if (scene === 'contracts' || scene === 'lunar' || scene === 'reentry' || scene === 'ops' || scene === 'docking' || scene === 'recovery') {
    return { scene, site: 'cape', craft: 'orbiter-1', time, autostart: false };
  }
  if (scene === 'alien') {
    return { scene, site: 'desert', craft: 'xplane-0', time, autostart: false, world: 'veridis' };
  }
  return {
    scene,
    site: scene === 'spaceport' ? 'cape' : 'desert',
    craft: scene === 'spaceport' ? 'sounding-0' : 'xplane-0',
    time,
    autostart: false,
  };
}
