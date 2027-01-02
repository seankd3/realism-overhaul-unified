import type { SiteId } from '../contracts/world.ts';
import { EARTH_BODY, LAUNCH_SITES } from './worlds.ts';

export const AURELIA_SPHERE_RADIUS_KM = EARTH_BODY.radiusM / 1000;

export const FRONTIER_AIRFIELD_IDS = [
  'cape',
  'desert',
  'red-mesa-radar',
  'saltwater-dock',
  'canyon-ore',
  'north-ridge',
  'atoll-pad',
] as const;

export type FrontierAirfieldId = (typeof FRONTIER_AIRFIELD_IDS)[number];

export type FrontierHubId = SiteId;

export type FrontierRunwaySurface =
  | 'paved'
  | 'hardpan'
  | 'gravel'
  | 'coastal-seaplane'
  | 'dirt-snow'
  | 'coral';

export type FrontierCargoKind =
  | 'radar-equipment'
  | 'cryo-plumbing'
  | 'mining-rig'
  | 'weather-sensors'
  | 'launch-hardware';

export type OutpostUnlockEffectKind =
  | 'downrange-orbital-telemetry'
  | 'cryo-fuel-cost-reduction'
  | 'alloy-feedstock-supply'
  | 'blueprint-weather-calibration'
  | 'equatorial-launch-pad';

export interface SurfaceRunwayFactors {
  readonly label: string;
  readonly takeoffRollFactor: number;
  readonly landingRollFactor: number;
}

export const RUNWAY_SURFACE_FACTORS: Readonly<Record<FrontierRunwaySurface, SurfaceRunwayFactors>> = {
  paved: { label: 'Paved Asphalt/Concrete', takeoffRollFactor: 1.0, landingRollFactor: 1.0 },
  hardpan: { label: 'Compacted Salt Hardpan', takeoffRollFactor: 1.04, landingRollFactor: 1.06 },
  'coastal-seaplane': { label: 'Coastal Strip & Seaplane Cove', takeoffRollFactor: 1.06, landingRollFactor: 1.08 },
  coral: { label: 'Crushed Coral Runway', takeoffRollFactor: 1.08, landingRollFactor: 1.12 },
  gravel: { label: 'Compacted Gravel Strip', takeoffRollFactor: 1.15, landingRollFactor: 1.2 },
  'dirt-snow': { label: 'Packed Dirt & Snow Strip', takeoffRollFactor: 1.22, landingRollFactor: 1.3 },
};

export interface OutpostMilestone {
  readonly id: string;
  readonly name: string;
  readonly airfieldId: FrontierAirfieldId;
  readonly cargoKind: FrontierCargoKind;
  readonly requiredCargoKg: number;
  readonly effectKind: OutpostUnlockEffectKind;
  readonly summary: string;
}

export interface FrontierAirfieldDef {
  readonly id: FrontierAirfieldId;
  readonly name: string;
  readonly role: 'hub' | 'outpost';
  readonly hubId?: FrontierHubId;
  readonly latDeg: number;
  readonly lonDeg: number;
  readonly elevationM: number;
  readonly runwayLengthM: number;
  readonly runwayHeadingDeg: number;
  readonly surface: FrontierRunwaySurface;
  readonly seaplaneCove: boolean;
  readonly prevailingWindMS: number;
  readonly prevailingWindFromDeg: number;
  readonly isaTempDeltaC: number;
  readonly description: string;
  readonly milestone?: OutpostMilestone;
}

export const FRONTIER_AIRFIELDS: Readonly<Record<FrontierAirfieldId, FrontierAirfieldDef>> = {
  cape: {
    id: 'cape',
    name: 'Cape Main Airstrip',
    role: 'hub',
    latDeg: LAUNCH_SITES.cape.latDeg,
    lonDeg: LAUNCH_SITES.cape.lonDeg,
    elevationM: LAUNCH_SITES.cape.elevationM,
    runwayLengthM: 2800,
    runwayHeadingDeg: LAUNCH_SITES.cape.headingDeg,
    surface: 'paved',
    seaplaneCove: false,
    prevailingWindMS: 4.5,
    prevailingWindFromDeg: 115,
    isaTempDeltaC: 4,
    description: 'Primary sea-level paved launch hub serving coastal and equatorial frontier routes.',
  },
  desert: {
    id: 'desert',
    name: 'Mojave Dry Lakebed',
    role: 'hub',
    latDeg: LAUNCH_SITES.desert.latDeg,
    lonDeg: LAUNCH_SITES.desert.lonDeg,
    elevationM: LAUNCH_SITES.desert.elevationM,
    runwayLengthM: LAUNCH_SITES.desert.runwayLengthM ?? 4500,
    runwayHeadingDeg: LAUNCH_SITES.desert.headingDeg,
    surface: 'hardpan',
    seaplaneCove: false,
    prevailingWindMS: 5.5,
    prevailingWindFromDeg: 250,
    isaTempDeltaC: 10,
    description: 'Expansive 4,500 m hardpan salt flat and X-plane flight-test range at Mojave elevation.',
  },
  'red-mesa-radar': {
    id: 'red-mesa-radar',
    name: 'Red Mesa Radar Peak',
    role: 'outpost',
    hubId: 'desert',
    latDeg: 35.4286,
    lonDeg: -117.0577,
    elevationM: 1850,
    runwayLengthM: 680,
    runwayHeadingDeg: 60,
    surface: 'gravel',
    seaplaneCove: false,
    prevailingWindMS: 7.0,
    prevailingWindFromDeg: 30,
    isaTempDeltaC: 6,
    description: 'High-altitude 1,850 m desert plateau gravel strip 95 km northeast of Mojave.',
    milestone: {
      id: 'red-mesa-radar-online',
      name: 'Red Mesa Radar Online',
      airfieldId: 'red-mesa-radar',
      cargoKind: 'radar-equipment',
      requiredCargoKg: 3000,
      effectKind: 'downrange-orbital-telemetry',
      summary: 'Unlocks downrange orbital telemetry tracking for high-altitude and orbital launches.',
    },
  },
  'saltwater-dock': {
    id: 'saltwater-dock',
    name: 'Saltwater Cryo Fuel Dock',
    role: 'outpost',
    hubId: 'cape',
    latDeg: 27.5888,
    lonDeg: -80.2884,
    elevationM: 0,
    runwayLengthM: 1100,
    runwayHeadingDeg: 150,
    surface: 'coastal-seaplane',
    seaplaneCove: true,
    prevailingWindMS: 6.0,
    prevailingWindFromDeg: 120,
    isaTempDeltaC: 5,
    description: 'Coastal strip with sheltered seaplane cove 115 km downrange from Cape Main.',
    milestone: {
      id: 'saltwater-cryo-dock-active',
      name: 'Saltwater Cryo Dock Active',
      airfieldId: 'saltwater-dock',
      cargoKind: 'cryo-plumbing',
      requiredCargoKg: 4500,
      effectKind: 'cryo-fuel-cost-reduction',
      summary: 'Lowers bulk LOX and RP-1 propellant delivery cost across agency tank farms.',
    },
  },
  'canyon-ore': {
    id: 'canyon-ore',
    name: 'Canyon Ore Outpost',
    role: 'outpost',
    hubId: 'desert',
    latDeg: 35.0472,
    lonDeg: -116.0812,
    elevationM: 420,
    runwayLengthM: 520,
    runwayHeadingDeg: 10,
    surface: 'gravel',
    seaplaneCove: false,
    prevailingWindMS: 10.5,
    prevailingWindFromDeg: 295,
    isaTempDeltaC: 8,
    description: 'Tight 520 m STOL canyon gravel strip 165 km east of Mojave with steady crosswind.',
    milestone: {
      id: 'canyon-ore-supply-online',
      name: 'Canyon Ore Supply Online',
      airfieldId: 'canyon-ore',
      cargoKind: 'mining-rig',
      requiredCargoKg: 3500,
      effectKind: 'alloy-feedstock-supply',
      summary: 'Supplies specialty titanium and aluminum alloy feedstock for aerospace fabrication.',
    },
  },
  'north-ridge': {
    id: 'north-ridge',
    name: 'North Ridge Weather Station',
    role: 'outpost',
    hubId: 'cape',
    latDeg: 30.2953,
    lonDeg: -81.5385,
    elevationM: 1240,
    runwayLengthM: 750,
    runwayHeadingDeg: 340,
    surface: 'dirt-snow',
    seaplaneCove: false,
    prevailingWindMS: 8.5,
    prevailingWindFromDeg: 290,
    isaTempDeltaC: -8,
    description: 'Highland 1,240 m dirt and snow weather outpost 210 km north-northwest of Cape Main.',
    milestone: {
      id: 'north-ridge-weather-online',
      name: 'North Ridge Weather Online',
      airfieldId: 'north-ridge',
      cargoKind: 'weather-sensors',
      requiredCargoKg: 2500,
      effectKind: 'blueprint-weather-calibration',
      summary: 'Feeds persistent atmospheric weather calibration into the Blueprint Simulator.',
    },
  },
  'atoll-pad': {
    id: 'atoll-pad',
    name: 'Equatorial Atoll Launch Site',
    role: 'outpost',
    hubId: 'cape',
    latDeg: 26.4387,
    lonDeg: -79.0487,
    elevationM: 0,
    runwayLengthM: 1600,
    runwayHeadingDeg: 110,
    surface: 'coral',
    seaplaneCove: false,
    prevailingWindMS: 7.5,
    prevailingWindFromDeg: 85,
    isaTempDeltaC: 8,
    description: 'Sea-level 1,600 m coral airstrip 285 km southeast of Cape Main built for equatorial pads.',
    milestone: {
      id: 'equatorial-atoll-active',
      name: 'Equatorial Atoll Active',
      airfieldId: 'atoll-pad',
      cargoKind: 'launch-hardware',
      requiredCargoKg: 8000,
      effectKind: 'equatorial-launch-pad',
      summary: 'Unlocks low-inclination equatorial orbital launches once initial hardware is delivered.',
    },
  },
};

export const FRONTIER_AIRFIELD_LIST: readonly FrontierAirfieldDef[] = FRONTIER_AIRFIELD_IDS.map(
  id => FRONTIER_AIRFIELDS[id],
);

export function getFrontierAirfield(id: FrontierAirfieldId): FrontierAirfieldDef {
  const airfield = FRONTIER_AIRFIELDS[id];
  if (!airfield) {
    throw new RangeError(`Unknown frontier airfield: ${String(id)}`);
  }
  return airfield;
}
