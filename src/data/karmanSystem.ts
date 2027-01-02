import type { CelestialBodyDef, LaunchSiteDef } from '../contracts/world.ts';
import { EARTH_BODY, LAUNCH_SITES, MOON_BODY, SUN_BODY } from './worlds.ts';

const DEG = Math.PI / 180;

export const GRAVITATIONAL_CONSTANT_M3_KG_S2 = 6.6743e-11;

export type WorldPackId = 'karman-uncharted' | 'real-solar-system';

export const DEFAULT_WORLD_PACK_ID: WorldPackId = 'karman-uncharted';

/** Keplerian elements relative to the parent body, in the parent's reference plane. */
export interface PackOrbit {
  readonly semiMajorAxisM: number;
  readonly eccentricity: number;
  readonly inclinationRad: number;
  readonly initialPhaseRad: number;
}

export interface WindShearProfile {
  readonly surfaceWindMS: number;
  readonly jetPeakMS: number;
  readonly jetAltitudeM: number;
}

/** Atmosphere truths the Blueprint Simulator only learns once probes measure them. */
export interface HiddenAir {
  readonly upperScaleHeightM: number;
  readonly windShear: WindShearProfile;
  readonly thermalHeatingFactor: number;
}

export interface HiddenPhysics {
  readonly air?: HiddenAir;
  readonly iceRichness: number;
  readonly oreRichness: number;
}

export type BodyPhysics = Omit<CelestialBodyDef, 'id' | 'name' | 'orbitRelativeToEarth'>;

export type PackSite = Omit<LaunchSiteDef, 'id' | 'bodyId'> & { readonly id: string };

export interface PackRings {
  readonly innerRadiusM: number;
  readonly outerRadiusM: number;
}

export interface PackBody extends BodyPhysics {
  readonly id: string;
  readonly name: string;
  readonly signature: string;
  readonly parentId?: string;
  readonly orbit?: PackOrbit;
  readonly rings?: PackRings;
  readonly sites?: readonly PackSite[];
  readonly hidden: HiddenPhysics;
}

export interface WorldPack {
  readonly id: WorldPackId;
  readonly name: string;
  readonly homeworldId: string;
  readonly seededHiddenPhysics: boolean;
  readonly bodies: readonly PackBody[];
}

export interface SeededWorldPack extends WorldPack {
  readonly seed: string;
}

function physicsOf(def: CelestialBodyDef): BodyPhysics {
  return {
    radiusM: def.radiusM, muM3S2: def.muM3S2, j2: def.j2, rotationRateRadS: def.rotationRateRadS,
    atmosphereHeightM: def.atmosphereHeightM, seaLevelPressurePa: def.seaLevelPressurePa,
    seaLevelTempK: def.seaLevelTempK, molarMassKgMol: def.molarMassKgMol,
  };
}

function airless(radiusM: number, muM3S2: number, j2: number, rotationRateRadS: number, seaLevelTempK: number): BodyPhysics {
  return {
    radiusM, muM3S2, j2, rotationRateRadS, seaLevelTempK,
    atmosphereHeightM: 0, seaLevelPressurePa: 0, molarMassKgMol: 0,
  };
}

function siteFrom(def: LaunchSiteDef, id: string, name: string): PackSite {
  return {
    id, name, latDeg: def.latDeg, lonDeg: def.lonDeg, elevationM: def.elevationM,
    headingDeg: def.headingDeg, surfaceType: def.surfaceType, runwayLengthM: def.runwayLengthM,
  };
}

function air(upperScaleHeightM: number, surfaceWindMS: number, jetPeakMS: number, jetAltitudeM: number,
  thermalHeatingFactor = 1): HiddenAir {
  return { upperScaleHeightM, windShear: { surfaceWindMS, jetPeakMS, jetAltitudeM }, thermalHeatingFactor };
}

const EARTHLIKE_HIDDEN: HiddenPhysics = { air: air(7_200, 6, 55, 11_000), iceRichness: 0.3, oreRichness: 0.5 };

const KARMAN_UNCHARTED: WorldPack = {
  id: 'karman-uncharted',
  name: 'Uncharted Karman System',
  homeworldId: 'aurelia',
  seededHiddenPhysics: true,
  bodies: [
    {
      id: 'helios', name: 'Helios', signature: 'Warm yellow-white central star, slightly heavier than Sol.',
      ...airless(720_000_000, 1.3935e20, 2.0e-7, 2.7e-6, 5_900),
      hidden: { iceRichness: 0, oreRichness: 0 },
    },
    {
      id: 'veridis', name: 'Veridis', parentId: 'helios',
      signature: 'Dense-sky archipelago world: thick O2/N2 air over warm shallow seas, a supersonic jet and seaplane paradise.',
      radiusM: 6_050_000, muM3S2: 3.0511e14, j2: 8.0e-4, rotationRateRadS: 5.63e-5,
      atmosphereHeightM: 180_000, seaLevelPressurePa: 243_180, seaLevelTempK: 302, molarMassKgMol: 0.0292,
      orbit: { semiMajorAxisM: 1.08e11, eccentricity: 0.012, inclinationRad: 1.8 * DEG, initialPhaseRad: 4.1 },
      hidden: { air: air(9_800, 9, 85, 14_000, 1.08), iceRichness: 0.05, oreRichness: 0.45 },
    },
    {
      id: 'aurelia', name: 'Aurelia', parentId: 'helios',
      signature: '1:1 ocean homeworld with J2 oblateness, coastal capes, salt flats, high canyons and polar ice.',
      ...physicsOf(EARTH_BODY),
      orbit: { semiMajorAxisM: 1.53e11, eccentricity: 0.017, inclinationRad: 0, initialPhaseRad: 1.18 },
      sites: [
        siteFrom(LAUNCH_SITES.cape, LAUNCH_SITES.cape.id, 'Coastal Cape Launch Complex'),
        siteFrom(LAUNCH_SITES.desert, LAUNCH_SITES.desert.id, 'Mojave Salt Flats Flight Range'),
        { id: 'high-canyon', name: 'High Canyon Rim Pad', latDeg: 36.06, lonDeg: -112.14, elevationM: 2_100,
          headingDeg: 90, surfaceType: 'pad' },
        { id: 'polar', name: 'Polar Ice Shelf Launch Site', latDeg: 78.23, lonDeg: 15.65, elevationM: 40,
          headingDeg: 180, surfaceType: 'pad' },
      ],
      hidden: EARTHLIKE_HIDDEN,
    },
    {
      id: 'cinder', name: 'Cinder', parentId: 'aurelia',
      signature: 'Airless cratered inner moon: the Apollo-style landing lab, with ice in permanently shadowed polar craters.',
      ...airless(1_650_000, 4.5387e12, 2.0e-4, 3.864e-6, 215),
      orbit: { semiMajorAxisM: 3.0e8, eccentricity: 0.04, inclinationRad: 4.2 * DEG, initialPhaseRad: 0.42 },
      hidden: { iceRichness: 0.42, oreRichness: 0.55 },
    },
    {
      id: 'glacis', name: 'Glacis', parentId: 'aurelia',
      signature: 'Eccentric outer cryo-ice moon under a thin nitrogen frost haze: the low-g orbital fuel depot.',
      radiusM: 780_000, muM3S2: 2.122e11, j2: 5.0e-5, rotationRateRadS: 1.507e-6,
      atmosphereHeightM: 60_000, seaLevelPressurePa: 1.5, seaLevelTempK: 58, molarMassKgMol: 0.028,
      orbit: { semiMajorAxisM: 5.6e8, eccentricity: 0.2, inclinationRad: 11 * DEG, initialPhaseRad: 2.7 },
      hidden: { air: air(49_000, 1, 6, 8_000, 0.9), iceRichness: 0.74, oreRichness: 0.12 },
    },
    {
      id: 'kestrel', name: 'Kestrel', parentId: 'helios',
      signature: 'Thin-air Mars-class canyon world: 0.03 bar CO2 over 12 km deep rift valleys.',
      radiusM: 3_600_000, muM3S2: 5.338e13, j2: 1.9e-3, rotationRateRadS: 6.687e-5,
      atmosphereHeightM: 125_000, seaLevelPressurePa: 3_040, seaLevelTempK: 215, molarMassKgMol: 0.04401,
      orbit: { semiMajorAxisM: 2.35e11, eccentricity: 0.07, inclinationRad: 2.4 * DEG, initialPhaseRad: 5.3 },
      hidden: { air: air(11_100, 8, 40, 22_000, 1.12), iceRichness: 0.28, oreRichness: 0.6 },
    },
    {
      id: 'boreas', name: 'Boreas', parentId: 'helios',
      signature: 'Banded, ringed gas giant with a wild family of three moons.',
      radiusM: 66_000_000, muM3S2: 1.08e17, j2: 1.47e-2, rotationRateRadS: 1.711e-4,
      atmosphereHeightM: 1_000_000, seaLevelPressurePa: 100_000, seaLevelTempK: 140, molarMassKgMol: 0.00227,
      orbit: { semiMajorAxisM: 7.9e11, eccentricity: 0.045, inclinationRad: 1.1 * DEG, initialPhaseRad: 0.9 },
      rings: { innerRadiusM: 92_000_000, outerRadiusM: 140_000_000 },
      hidden: { air: air(27_000, 60, 150, 60_000, 1.2), iceRichness: 0, oreRichness: 0 },
    },
    {
      id: 'pyre', name: 'Pyre', parentId: 'boreas',
      signature: 'Tidally tortured volcanic moon: sulfur plains, lava lakes and ore-rich vents.',
      ...airless(1_820_000, 5.899e12, 1.8e-3, 3.686e-5, 110),
      orbit: { semiMajorAxisM: 4.3e8, eccentricity: 0.004, inclinationRad: 0.05 * DEG, initialPhaseRad: 3.3 },
      hidden: { iceRichness: 0, oreRichness: 0.72 },
    },
    {
      id: 'thule', name: 'Thule', parentId: 'boreas',
      signature: 'Cracked ice shell over a hidden ocean, deep inside the Boreas radiation belt.',
      ...airless(1_500_000, 2.83e12, 4.3e-4, 1.8132e-5, 102),
      orbit: { semiMajorAxisM: 6.9e8, eccentricity: 0.009, inclinationRad: 0.47 * DEG, initialPhaseRad: 1.6 },
      hidden: { iceRichness: 0.7, oreRichness: 0.1 },
    },
    {
      id: 'vela', name: 'Vela', parentId: 'boreas',
      signature: 'Hazy orange moon with hydrocarbon lakes and air thick enough for human-powered flight.',
      radiusM: 2_520_000, muM3S2: 8.3825e12, j2: 3.0e-5, rotationRateRadS: 7.7124e-6,
      atmosphereHeightM: 600_000, seaLevelPressurePa: 160_000, seaLevelTempK: 94, molarMassKgMol: 0.0276,
      orbit: { semiMajorAxisM: 1.22e9, eccentricity: 0.029, inclinationRad: 0.35 * DEG, initialPhaseRad: 4.8 },
      hidden: { air: air(21_000, 0.5, 100, 120_000, 0.95), iceRichness: 0.55, oreRichness: 0.15 },
    },
  ],
};

const SUN_EARTH_ORBIT = SUN_BODY.orbitRelativeToEarth!;
const EARTH_MOON_ORBIT = MOON_BODY.orbitRelativeToEarth!;

const REAL_SOLAR_SYSTEM: WorldPack = {
  id: 'real-solar-system',
  name: 'Real Solar System (Historical)',
  homeworldId: 'earth',
  seededHiddenPhysics: false,
  bodies: [
    {
      id: 'sun', name: SUN_BODY.name, signature: 'Sol.', ...physicsOf(SUN_BODY),
      hidden: { iceRichness: 0, oreRichness: 0 },
    },
    {
      id: 'earth', name: EARTH_BODY.name, parentId: 'sun', signature: 'Home.', ...physicsOf(EARTH_BODY),
      orbit: { semiMajorAxisM: SUN_EARTH_ORBIT.semiMajorAxisM, eccentricity: 0.0167, inclinationRad: 0,
        initialPhaseRad: SUN_EARTH_ORBIT.initialPhaseRad + Math.PI },
      sites: [
        siteFrom(LAUNCH_SITES.cape, LAUNCH_SITES.cape.id, LAUNCH_SITES.cape.name),
        siteFrom(LAUNCH_SITES.desert, LAUNCH_SITES.desert.id, LAUNCH_SITES.desert.name),
      ],
      hidden: EARTHLIKE_HIDDEN,
    },
    {
      id: 'moon', name: MOON_BODY.name, parentId: 'earth', signature: 'Luna.', ...physicsOf(MOON_BODY),
      orbit: { semiMajorAxisM: EARTH_MOON_ORBIT.semiMajorAxisM, eccentricity: 0.0549,
        inclinationRad: EARTH_MOON_ORBIT.inclinationRad, initialPhaseRad: EARTH_MOON_ORBIT.initialPhaseRad },
      hidden: { iceRichness: 0.35, oreRichness: 0.5 },
    },
    {
      id: 'mars', name: 'Mars', parentId: 'sun', signature: 'The red planet.',
      radiusM: 3_389_500, muM3S2: 4.282837e13, j2: 1.96045e-3, rotationRateRadS: 7.088218e-5,
      atmosphereHeightM: 125_000, seaLevelPressurePa: 610, seaLevelTempK: 210, molarMassKgMol: 0.04334,
      orbit: { semiMajorAxisM: 2.279392e11, eccentricity: 0.0934, inclinationRad: 1.85 * DEG, initialPhaseRad: 2.1 },
      hidden: { air: air(11_100, 7, 35, 20_000), iceRichness: 0.3, oreRichness: 0.55 },
    },
    {
      id: 'saturn', name: 'Saturn', parentId: 'sun', signature: 'The ringed giant.',
      radiusM: 58_232_000, muM3S2: 3.7931187e16, j2: 1.6298e-2, rotationRateRadS: 1.6378e-4,
      atmosphereHeightM: 1_000_000, seaLevelPressurePa: 100_000, seaLevelTempK: 134, molarMassKgMol: 0.0022,
      orbit: { semiMajorAxisM: 1.43353e12, eccentricity: 0.0565, inclinationRad: 2.485 * DEG, initialPhaseRad: 5.6 },
      rings: { innerRadiusM: 74_500_000, outerRadiusM: 140_220_000 },
      hidden: { air: air(27_000, 50, 450, 50_000), iceRichness: 0, oreRichness: 0 },
    },
    {
      id: 'titan', name: 'Titan', parentId: 'saturn', signature: 'Hazy methane-lake moon.',
      radiusM: 2_574_730, muM3S2: 8.978138e12, j2: 3.15e-5, rotationRateRadS: 4.5608e-6,
      atmosphereHeightM: 600_000, seaLevelPressurePa: 146_700, seaLevelTempK: 93.7, molarMassKgMol: 0.028,
      orbit: { semiMajorAxisM: 1.22187e9, eccentricity: 0.0288, inclinationRad: 0.35 * DEG, initialPhaseRad: 0.6 },
      hidden: { air: air(21_000, 0.5, 100, 120_000), iceRichness: 0.55, oreRichness: 0.15 },
    },
  ],
};

export const WORLD_PACKS: Readonly<Record<WorldPackId, WorldPack>> = {
  'karman-uncharted': KARMAN_UNCHARTED,
  'real-solar-system': REAL_SOLAR_SYSTEM,
};

export function packBody(pack: WorldPack, bodyId: string): PackBody {
  const body = pack.bodies.find(candidate => candidate.id === bodyId);
  if (!body) throw new Error(`World pack ${pack.id} has no body ${bodyId}`);
  return body;
}

export function bodyMassKg(body: BodyPhysics): number {
  return body.muM3S2 / GRAVITATIONAL_CONSTANT_M3_KG_S2;
}

export function surfaceGravityMS2(body: BodyPhysics): number {
  return body.muM3S2 / (body.radiusM * body.radiusM);
}

export function orbitalPeriodSec(pack: WorldPack, body: PackBody): number {
  if (!body.orbit || !body.parentId) return Infinity;
  const parent = packBody(pack, body.parentId);
  return 2 * Math.PI * Math.sqrt(body.orbit.semiMajorAxisM ** 3 / (parent.muM3S2 + body.muM3S2));
}

/** Half-width of the uniform band each seed may shift a hidden value by, as a fraction of its handcrafted value. */
export const HIDDEN_PHYSICS_BANDS = {
  upperScaleHeight: 0.18,
  windSpeed: 0.3,
  jetAltitude: 0.12,
  thermalHeating: 0.15,
  richness: 0.35,
} as const;

function hashSeed(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function mulberry32(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function perturbHidden(hidden: HiddenPhysics, random: () => number): HiddenPhysics {
  const scale = (value: number, band: number) => value * (1 + band * (2 * random() - 1));
  const bands = HIDDEN_PHYSICS_BANDS;
  const base = hidden.air;
  const seededAir: HiddenAir | undefined = base && {
    upperScaleHeightM: scale(base.upperScaleHeightM, bands.upperScaleHeight),
    windShear: {
      surfaceWindMS: scale(base.windShear.surfaceWindMS, bands.windSpeed),
      jetPeakMS: scale(base.windShear.jetPeakMS, bands.windSpeed),
      jetAltitudeM: scale(base.windShear.jetAltitudeM, bands.jetAltitude),
    },
    thermalHeatingFactor: scale(base.thermalHeatingFactor, bands.thermalHeating),
  };
  return {
    ...(seededAir && { air: seededAir }),
    iceRichness: Math.min(1, scale(hidden.iceRichness, bands.richness)),
    oreRichness: Math.min(1, scale(hidden.oreRichness, bands.richness)),
  };
}

/**
 * Shifts each body's hidden physics within HIDDEN_PHYSICS_BANDS. Each body draws from its own
 * stream keyed by seed and body id, so adding a body never reshuffles the others. Mass, radius,
 * rotation, orbits and sea-level air stay exactly as handcrafted.
 */
export function applySystemSeed(pack: WorldPack & { readonly seed?: never }, seed: string): SeededWorldPack {
  if (!pack.seededHiddenPhysics) return { ...pack, seed };
  return {
    ...pack,
    seed,
    bodies: pack.bodies.map(body => ({
      ...body,
      hidden: perturbHidden(body.hidden, mulberry32(hashSeed(`${seed}/${body.id}`))),
    })),
  };
}
