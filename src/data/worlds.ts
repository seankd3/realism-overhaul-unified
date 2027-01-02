import type { BodyId, CelestialBodyDef, LaunchSiteDef, SiteId } from '../contracts/world.ts';

const DEG_TO_RAD = Math.PI / 180;

export const STANDARD_GRAVITY_MS2 = 9.80665;
export const GAS_CONSTANT_AIR_J_KG_K = 287.05287;
export const GAMMA_AIR = 1.4;

export const EARTH_BODY: CelestialBodyDef = {
  id: 'earth',
  name: 'Earth',
  radiusM: 6_371_000,
  muM3S2: 3.986004418e14,
  j2: 1.08262668e-3,
  rotationRateRadS: 7.2921150e-5,
  atmosphereHeightM: 140_000,
  seaLevelPressurePa: 101_325,
  seaLevelTempK: 288.15,
  molarMassKgMol: 0.0289644,
};

export const MOON_BODY: CelestialBodyDef = {
  id: 'moon',
  name: 'Moon',
  radiusM: 1_737_400,
  muM3S2: 4.9048695e12,
  j2: 2.027e-4,
  rotationRateRadS: 2.6617e-6,
  atmosphereHeightM: 0,
  seaLevelPressurePa: 0,
  seaLevelTempK: 220,
  molarMassKgMol: 0,
  orbitRelativeToEarth: {
    semiMajorAxisM: 384_400_000,
    orbitalPeriodSec: 2_360_591.5,
    inclinationRad: 5.145 * DEG_TO_RAD,
    initialPhaseRad: 0.42,
  },
};

export const SUN_BODY: CelestialBodyDef = {
  id: 'sun',
  name: 'Sun',
  radiusM: 696_340_000,
  muM3S2: 1.32712440018e20,
  j2: 2.2e-7,
  rotationRateRadS: 2.865e-6,
  atmosphereHeightM: 0,
  seaLevelPressurePa: 0,
  seaLevelTempK: 5778,
  molarMassKgMol: 0,
  orbitRelativeToEarth: {
    semiMajorAxisM: 149_597_870_700,
    orbitalPeriodSec: 31_558_149.8,
    inclinationRad: 23.439 * DEG_TO_RAD,
    initialPhaseRad: 1.18,
  },
};

export const CELESTIAL_BODIES: Readonly<Record<BodyId, CelestialBodyDef>> = {
  earth: EARTH_BODY,
  moon: MOON_BODY,
  sun: SUN_BODY,
};

export const PAD_DECK_M = 1.2;
export const CLAMP_CLEARANCE_M = 0.15;

export const LAUNCH_SITES: Readonly<Record<SiteId, LaunchSiteDef>> = {
  cape: {
    id: 'cape',
    name: 'Cape Canaveral Launch Complex',
    bodyId: 'earth',
    latDeg: 28.5729,
    lonDeg: -80.6490,
    elevationM: 3,
    headingDeg: 90,
    surfaceType: 'pad',
  },
  desert: {
    id: 'desert',
    name: 'Mojave Dry Lakebed Flight Range',
    bodyId: 'earth',
    latDeg: 34.9054,
    lonDeg: -117.8839,
    elevationM: 702,
    headingDeg: 90,
    surfaceType: 'runway',
    runwayLengthM: 4500,
  },
};

export interface Us1976StandardLayer {
  readonly baseGeopotentialM: number;
  readonly baseTempK: number;
  readonly lapseRateKPerM: number;
  readonly basePressurePa: number;
}

/**
 * US Standard Atmosphere 1976 barometric layers from 0 to 84,852 m geopotential
 * (~86,000 m geometric altitude).
 */
export const US1976_STANDARD_LAYERS: readonly Us1976StandardLayer[] = [
  { baseGeopotentialM: 0, baseTempK: 288.15, lapseRateKPerM: -0.0065, basePressurePa: 101_325.0 },
  { baseGeopotentialM: 11_000, baseTempK: 216.65, lapseRateKPerM: 0.0, basePressurePa: 22_632.06 },
  { baseGeopotentialM: 20_000, baseTempK: 216.65, lapseRateKPerM: 0.001, basePressurePa: 5_474.889 },
  { baseGeopotentialM: 32_000, baseTempK: 228.65, lapseRateKPerM: 0.0028, basePressurePa: 868.0187 },
  { baseGeopotentialM: 47_000, baseTempK: 270.65, lapseRateKPerM: 0.0, basePressurePa: 110.9063 },
  { baseGeopotentialM: 51_000, baseTempK: 270.65, lapseRateKPerM: -0.0028, basePressurePa: 66.93887 },
  { baseGeopotentialM: 71_000, baseTempK: 214.65, lapseRateKPerM: -0.002, basePressurePa: 3.95642 },
  { baseGeopotentialM: 84_852, baseTempK: 186.946, lapseRateKPerM: 0.0, basePressurePa: 0.37338 },
];

export interface Us1976UpperKnot {
  readonly geometricAltM: number;
  readonly temperatureK: number;
  readonly pressurePa: number;
  readonly densityKgM3: number;
}

/**
 * US1976 upper atmosphere knots from 86 km to 140 km geometric altitude
 * (thermopause transition through the 100 km Karman line).
 */
export const US1976_UPPER_KNOTS: readonly Us1976UpperKnot[] = [
  { geometricAltM: 86_000, temperatureK: 186.87, pressurePa: 3.7338e-1, densityKgM3: 6.9579e-6 },
  { geometricAltM: 90_000, temperatureK: 186.87, pressurePa: 1.8359e-1, densityKgM3: 3.416e-6 },
  { geometricAltM: 100_000, temperatureK: 195.08, pressurePa: 3.2011e-2, densityKgM3: 5.604e-7 },
  { geometricAltM: 110_000, temperatureK: 240.0, pressurePa: 7.1042e-3, densityKgM3: 9.708e-8 },
  { geometricAltM: 120_000, temperatureK: 360.0, pressurePa: 2.5382e-3, densityKgM3: 2.222e-8 },
  { geometricAltM: 130_000, temperatureK: 469.27, pressurePa: 1.2505e-3, densityKgM3: 8.152e-9 },
  { geometricAltM: 140_000, temperatureK: 559.63, pressurePa: 7.2028e-4, densityKgM3: 3.831e-9 },
];
