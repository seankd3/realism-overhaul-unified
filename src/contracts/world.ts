export type BodyId = 'earth' | 'moon' | 'sun';

export type SiteId = 'cape' | 'desert';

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

export type Vec3Tuple = readonly [number, number, number];

export interface EphemerisOrbitDef {
  readonly semiMajorAxisM: number;
  readonly orbitalPeriodSec: number;
  readonly inclinationRad: number;
  readonly initialPhaseRad: number;
}

export interface CelestialBodyDef {
  readonly id: BodyId;
  readonly name: string;
  readonly radiusM: number;
  readonly muM3S2: number;
  readonly j2: number;
  readonly rotationRateRadS: number;
  readonly atmosphereHeightM: number;
  readonly seaLevelPressurePa: number;
  readonly seaLevelTempK: number;
  readonly molarMassKgMol: number;
  readonly orbitRelativeToEarth?: EphemerisOrbitDef;
}

export type LaunchSurfaceType = 'pad' | 'runway';

export interface LaunchSiteDef {
  readonly id: SiteId;
  readonly name: string;
  readonly bodyId: BodyId;
  readonly latDeg: number;
  readonly lonDeg: number;
  readonly elevationM: number;
  readonly headingDeg: number;
  readonly surfaceType: LaunchSurfaceType;
  readonly runwayLengthM?: number;
}

export interface AtmosphereSample {
  readonly altitudeM: number;
  readonly densityKgM3: number;
  readonly pressurePa: number;
  readonly temperatureK: number;
  readonly speedOfSoundMS: number;
}

export type TerrainSurfaceKind = 'ocean' | 'coastal' | 'runway' | 'desert' | 'land';

export interface TerrainSample {
  readonly elevationM: number;
  readonly surfaceType: TerrainSurfaceKind;
  /** Signed distance to the local shoreline, positive offshore. */
  readonly coastM?: number;
  /** Launch structure above natural terrain, when inside the pad footprint. */
  readonly deckM?: number;
  readonly frictionCoeff: number;
}

export interface IWorldQuery {
  getBody(bodyId: BodyId): CelestialBodyDef;
  getLaunchSite(siteId: SiteId): LaunchSiteDef;
  sampleTerrain(bodyId: BodyId, latRad: number, lonRad: number): TerrainSample;
  sampleAtmosphere(bodyId: BodyId, altM: number): AtmosphereSample;
  getBodyPositionEci(bodyId: BodyId, epochSec: number): [number, number, number];
  computeGravityAccel(
    posEciM: readonly [number, number, number],
    epochSec: number,
  ): [number, number, number];
}
