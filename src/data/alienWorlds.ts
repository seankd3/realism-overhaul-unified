import type { AtmosphereSample, TerrainSample, TerrainSurfaceKind } from '../contracts/world.ts';
import { WORLD_PACKS, packBody, surfaceGravityMS2, type PackBody } from './karmanSystem.ts';
import { GAMMA_AIR } from './worlds.ts';

export type AlienWorldId = 'veridis' | 'kestrel';

export const ALIEN_WORLD_IDS: readonly AlienWorldId[] = ['veridis', 'kestrel'];

export const UNIVERSAL_GAS_CONSTANT_J_MOL_K = 8.314462618;
const GAMMA_CO2 = 1.29;
const MIN_ATMOSPHERE_ALT_M = -15_000;

export const VERIDIS_ATOLL_ELEVATION_M = 6;
export const KESTREL_CANYON_FLOOR_M = -1_800;

export interface AlienWorldSpec {
  readonly id: AlienWorldId;
  readonly body: PackBody;
  readonly surfaceGravityMS2: number;
  readonly specificGasConstantJKgK: number;
  readonly gamma: number;
  readonly lapseRateKPerM: number;
  readonly tropopauseAltM: number;
  readonly surfaceScaleHeightM: number;
  readonly upperScaleHeightM: number;
  readonly datumElevationM: number;
  readonly oceanLevelM: number | null;
  readonly compositionSummary: string;
}

interface WorldThermoConfig {
  readonly gamma: number;
  readonly lapseRateKPerM: number;
  readonly tropopauseAltM: number;
  readonly datumElevationM: number;
  readonly oceanLevelM: number | null;
  readonly compositionSummary: string;
}

const THERMO_CONFIG: Readonly<Record<AlienWorldId, WorldThermoConfig>> = {
  veridis: {
    gamma: GAMMA_AIR,
    lapseRateKPerM: -0.0058,
    tropopauseAltM: 16_000,
    datumElevationM: VERIDIS_ATOLL_ELEVATION_M,
    oceanLevelM: 0,
    compositionSummary: 'Dense O2/N2 maritime atmosphere (2.4 bar)',
  },
  kestrel: {
    gamma: GAMMA_CO2,
    lapseRateKPerM: -0.0025,
    tropopauseAltM: 20_000,
    datumElevationM: KESTREL_CANYON_FLOOR_M,
    oceanLevelM: null,
    compositionSummary: 'Thin CO2 rift-canyon atmosphere (0.03 bar datum)',
  },
};

function buildWorldSpec(worldId: AlienWorldId): AlienWorldSpec {
  const body = packBody(WORLD_PACKS['karman-uncharted'], worldId);
  const cfg = THERMO_CONFIG[worldId];
  const g0 = surfaceGravityMS2(body);
  const specificGasConstantJKgK = UNIVERSAL_GAS_CONSTANT_J_MOL_K / body.molarMassKgMol;
  const surfaceScaleHeightM = (specificGasConstantJKgK * body.seaLevelTempK) / g0;
  const upperScaleHeightM = body.hidden.air?.upperScaleHeightM ?? surfaceScaleHeightM;
  return {
    id: worldId,
    body,
    surfaceGravityMS2: g0,
    specificGasConstantJKgK,
    gamma: cfg.gamma,
    lapseRateKPerM: cfg.lapseRateKPerM,
    tropopauseAltM: cfg.tropopauseAltM,
    surfaceScaleHeightM,
    upperScaleHeightM,
    datumElevationM: cfg.datumElevationM,
    oceanLevelM: cfg.oceanLevelM,
    compositionSummary: cfg.compositionSummary,
  };
}

export const ALIEN_WORLD_SPECS: Readonly<Record<AlienWorldId, AlienWorldSpec>> = {
  veridis: buildWorldSpec('veridis'),
  kestrel: buildWorldSpec('kestrel'),
};

export function getAlienWorldSpec(worldId: AlienWorldId): AlienWorldSpec {
  return ALIEN_WORLD_SPECS[worldId];
}

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge0 === edge1) return x < edge0 ? 0 : 1;
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function finiteOrZero(value: number): number {
  return Number.isFinite(value) ? value : 0;
}

function steppedRise(u: number, steps: number, steepness: number): number {
  const clamped = clamp(u, 0, 1);
  if (clamped >= 1) return 1;
  const scaled = clamped * steps;
  const band = Math.floor(scaled);
  const frac = scaled - band;
  const riser = smoothstep(0.06, 0.06 + 1 / steepness, frac);
  return (band + riser) / steps;
}

interface VolcanicPeak {
  readonly eastM: number;
  readonly northM: number;
  readonly radiusM: number;
  readonly heightM: number;
  readonly power: number;
  readonly calderaDepthM: number;
}

const VERIDIS_PEAKS: readonly VolcanicPeak[] = [
  { eastM: 2_600, northM: 2_350, radiusM: 1_550, heightM: 760, power: 1.55, calderaDepthM: 110 },
  { eastM: -2_900, northM: 2_600, radiusM: 1_850, heightM: 940, power: 1.45, calderaDepthM: 150 },
  { eastM: 3_400, northM: -2_500, radiusM: 1_300, heightM: 640, power: 1.7, calderaDepthM: 0 },
  { eastM: -2_200, northM: -2_100, radiusM: 920, heightM: 480, power: 2.1, calderaDepthM: 0 },
  { eastM: 600, northM: 3_150, radiusM: 640, heightM: 385, power: 2.4, calderaDepthM: 0 },
  { eastM: -550, northM: -2_950, radiusM: 720, heightM: 420, power: 2.25, calderaDepthM: 0 },
  { eastM: 6_800, northM: 3_900, radiusM: 2_400, heightM: 1_080, power: 1.5, calderaDepthM: 165 },
  { eastM: -7_100, northM: -4_200, radiusM: 2_250, heightM: 890, power: 1.55, calderaDepthM: 95 },
  { eastM: 7_400, northM: -5_100, radiusM: 1_700, heightM: 710, power: 1.75, calderaDepthM: 0 },
  { eastM: -6_400, northM: 5_600, radiusM: 1_900, heightM: 820, power: 1.6, calderaDepthM: 85 },
];

/**
 * Deterministic volcanic archipelago terrain for Veridis.
 * A flat coastal atoll landing strip sits at +6 m around (0, 0), surrounded by a
 * shallow turquoise ocean basin (y < 0 beneath the y = 0 sea surface) and towering
 * emerald/basalt volcanic islands and sea-stacks.
 */
export function veridisElevationM(eastM: number, northM: number): number {
  const e = finiteOrZero(eastM);
  const n = finiteOrZero(northM);

  const stripDx = Math.max(0, Math.abs(e) - 1_400);
  const stripDist = Math.hypot(stripDx, n);
  const shoreWobble = 65 * Math.sin(e / 430 + 0.4) * Math.cos(n / 370)
    + 28 * Math.sin((e + n) / 210);
  const effectiveStripDist = Math.max(0, stripDist + shoreWobble * smoothstep(180, 320, stripDist));

  const flatAtollMask = 1 - smoothstep(180, 490, effectiveStripDist);
  const lagoonFloor = -11 - 24 * smoothstep(1_800, 6_500, Math.hypot(e, n))
    + 2.5 * Math.sin(e / 900) * Math.cos(n / 850);

  const approachClearance = smoothstep(550, 1_150, Math.abs(n))
    + (1 - smoothstep(550, 1_150, Math.abs(n))) * smoothstep(4_600, 6_200, Math.abs(e));
  const archipelagoMask = smoothstep(1_050, 2_050, stripDist) * clamp(approachClearance, 0, 1);

  let peakHeight = 0;
  for (const peak of VERIDIS_PEAKS) {
    const dx = e - peak.eastM;
    const dy = n - peak.northM;
    const rNorm = Math.hypot(dx, dy) / peak.radiusM;
    if (rNorm >= 1.35) continue;
    const angle = Math.atan2(dy, dx);
    const fluted = 1 + 0.14 * Math.sin(angle * 5 + peak.eastM * 0.001)
      + 0.07 * Math.cos(angle * 9 - peak.northM * 0.001);
    const base = Math.max(0, 1 - Math.pow(rNorm / fluted, peak.power));
    let h = peak.heightM * base * base;
    if (peak.calderaDepthM > 0 && rNorm < 0.34) {
      const crater = 1 - smoothstep(0.08, 0.34, rNorm);
      h -= peak.calderaDepthM * crater;
    }
    if (h > peakHeight) peakHeight = h;
  }

  const ridgeWave = Math.abs(Math.sin(e / 2_100 + Math.cos(n / 1_850)) * Math.cos(n / 2_050));
  const stackWave = Math.max(0, Math.sin(e / 980 - 0.6) * Math.sin(n / 920 + 0.5) - 0.62) / 0.38;
  const proceduralIslands = (Math.pow(ridgeWave, 2.4) * 310 + Math.pow(stackWave, 1.6) * 260)
    * smoothstep(3_600, 7_500, Math.hypot(e, n));

  const volcanicRelief = (peakHeight + proceduralIslands) * archipelagoMask;
  const oceanAndIslands = lagoonFloor + volcanicRelief;

  return flatAtollMask * VERIDIS_ATOLL_ELEVATION_M + (1 - flatAtollMask) * oceanAndIslands;
}

interface KestrelMesa {
  readonly eastM: number;
  readonly northM: number;
  readonly radiusEastM: number;
  readonly radiusNorthM: number;
  readonly heightM: number;
}

const KESTREL_MESAS: readonly KestrelMesa[] = [
  { eastM: 3_600, northM: 6_800, radiusEastM: 1_900, radiusNorthM: 1_250, heightM: 420 },
  { eastM: -4_200, northM: -6_400, radiusEastM: 2_100, radiusNorthM: 1_400, heightM: 460 },
  { eastM: -3_100, northM: 7_200, radiusEastM: 1_650, radiusNorthM: 1_150, heightM: 380 },
  { eastM: 4_800, northM: -7_100, radiusEastM: 1_800, radiusNorthM: 1_300, heightM: 410 },
  { eastM: 6_200, northM: 2_350, radiusEastM: 950, radiusNorthM: 650, heightM: 520 },
  { eastM: -5_900, northM: -2_250, radiusEastM: 1_050, radiusNorthM: 700, heightM: 490 },
];

export function kestrelCanyonCenterNorthM(eastM: number): number {
  const e = finiteOrZero(eastM);
  return 480 * Math.sin(e / 6_200) + 190 * Math.sin(e / 2_700);
}

/**
 * Deterministic Mars-class rift canyon terrain for Kestrel.
 * A broad level canyon floor basin sits at -1,800 m around (0, 0), flanked on both
 * sides by sheer stratified red-ochre canyon walls rising > 3,200 m above the floor
 * (to > +1,400 m above datum) with stepped mesas.
 */
export function kestrelElevationM(eastM: number, northM: number): number {
  const e = finiteOrZero(eastM);
  const n = finiteOrZero(northM);

  const centerN = kestrelCanyonCenterNorthM(e);
  const lateralM = Math.abs(n - centerN);
  const spurWobble = 260 * Math.sin(e / 1_450 + Math.sign(n - centerN) * 0.8)
    + 110 * Math.cos(e / 590 - n / 720);
  const halfWidthM = 1_650 + 240 * Math.cos(e / 3_800) + spurWobble * smoothstep(1_100, 1_900, lateralM);

  const basinFlatMask = 1 - smoothstep(950, 1_550, Math.hypot(e * 0.65, n - centerN));
  const floorRipples = (1 - basinFlatMask)
    * (14 * Math.sin(e / 780) * Math.cos((n - centerN) / 520) + 6 * Math.sin((e - n) / 290));

  const wallProgress = clamp((lateralM - halfWidthM) / 3_400, 0, 1);
  const stratifiedWallM = 3_250 * steppedRise(wallProgress, 4, 2.75);

  const rimMask = smoothstep(0.88, 1.0, wallProgress);
  const rimPlateauNoise = rimMask * (
    140 * Math.sin(e / 2_800) * Math.cos(n / 2_600)
    + 65 * Math.sin((e + n) / 1_150)
  );

  let mesaHeight = 0;
  for (const mesa of KESTREL_MESAS) {
    const de = (e - mesa.eastM) / mesa.radiusEastM;
    const dn = (n - mesa.northM) / mesa.radiusNorthM;
    const r = Math.hypot(de, dn);
    if (r >= 1.35) continue;
    const cap = 1 - steppedRise(clamp((r - 0.52) / 0.72, 0, 1), 2, 3.0);
    const h = mesa.heightM * cap;
    if (h > mesaHeight) mesaHeight = h;
  }

  const landingMask = 1 - smoothstep(1_200, 1_750, Math.hypot(e * 0.68, n));
  const rawElevationM = KESTREL_CANYON_FLOOR_M + floorRipples + stratifiedWallM + rimPlateauNoise + mesaHeight;
  return landingMask * KESTREL_CANYON_FLOOR_M + (1 - landingMask) * rawElevationM;
}

export function alienElevationM(worldId: AlienWorldId, eastM: number, northM: number): number {
  return worldId === 'veridis' ? veridisElevationM(eastM, northM) : kestrelElevationM(eastM, northM);
}

export function alienTerrainSample(worldId: AlienWorldId, eastM: number, northM: number): TerrainSample {
  const elevationM = alienElevationM(worldId, eastM, northM);
  if (worldId === 'veridis') {
    const e = finiteOrZero(eastM);
    const n = finiteOrZero(northM);
    const onStrip = Math.abs(e) <= 1_400 && Math.abs(n) <= 180;
    const surfaceType: TerrainSurfaceKind = elevationM <= 0
      ? 'ocean'
      : onStrip
        ? 'runway'
        : elevationM < 12
          ? 'coastal'
          : 'land';
    return {
      elevationM,
      surfaceType,
      coastM: -elevationM,
      frictionCoeff: surfaceType === 'ocean' ? 0.18 : surfaceType === 'runway' ? 0.04 : 0.72,
    };
  }
  const onBasin = Math.abs(elevationM - KESTREL_CANYON_FLOOR_M) < 25;
  return {
    elevationM,
    surfaceType: onBasin ? 'desert' : 'land',
    frictionCoeff: onBasin ? 0.45 : 0.68,
  };
}

/**
 * Continuous hydrostatic atmosphere profile derived directly from karmanSystem.ts.
 * Negative altitudes (such as Kestrel's deep rift canyon floor) compress continuously
 * along the tropospheric lapse rate, producing denser canyon-floor air.
 */
export function alienAtmosphereAt(worldId: AlienWorldId, altM: number): AtmosphereSample {
  const spec = ALIEN_WORLD_SPECS[worldId];
  const { body, surfaceGravityMS2: g0, specificGasConstantJKgK: rs, gamma, lapseRateKPerM, tropopauseAltM, upperScaleHeightM } = spec;

  if (!Number.isFinite(altM) || altM >= body.atmosphereHeightM) {
    return {
      altitudeM: altM,
      densityKgM3: 0,
      pressurePa: 0,
      temperatureK: 0,
      speedOfSoundMS: 0,
    };
  }

  const h = Math.max(MIN_ATMOSPHERE_ALT_M, altM);
  const t0 = body.seaLevelTempK;
  const p0 = body.seaLevelPressurePa;
  const exponent = -g0 / (rs * lapseRateKPerM);

  let temperatureK: number;
  let pressurePa: number;

  if (h <= tropopauseAltM) {
    temperatureK = t0 + lapseRateKPerM * h;
    pressurePa = p0 * Math.pow(temperatureK / t0, exponent);
  } else {
    const tropTempK = t0 + lapseRateKPerM * tropopauseAltM;
    const tropPressurePa = p0 * Math.pow(tropTempK / t0, exponent);
    temperatureK = tropTempK;
    pressurePa = tropPressurePa * Math.exp(-(h - tropopauseAltM) / upperScaleHeightM);
  }

  const densityKgM3 = pressurePa / (rs * temperatureK);
  const speedOfSoundMS = Math.sqrt(gamma * rs * temperatureK);

  return {
    altitudeM: altM,
    densityKgM3,
    pressurePa,
    temperatureK,
    speedOfSoundMS,
  };
}
