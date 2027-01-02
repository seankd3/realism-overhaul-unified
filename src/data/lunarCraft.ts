import { partStage, stageCount, type EngineSpec, type PartBlueprint, type VesselBlueprint } from '../contracts/hardware.ts';
import { summarizeBlueprintMass } from './craft.ts';
import { orbitalPeriodSec, packBody, surfaceGravityMS2, WORLD_PACKS, type BodyPhysics } from './karmanSystem.ts';
import { MOON_BODY, STANDARD_GRAVITY_MS2 } from './worlds.ts';

type PartInput = Omit<PartBlueprint, 'propellantCapacityKg' | 'propellantType'>
  & Partial<Pick<PartBlueprint, 'propellantCapacityKg' | 'propellantType'>>;

function part({ propellantCapacityKg = 0, propellantType = 'none', ...rest }: PartInput): PartBlueprint {
  const { id, name, kind, materialId, dryMassKg, lengthM, radiusM, offsetBodyM, ...extra } = rest;
  return {
    id, name, kind, materialId, dryMassKg, propellantCapacityKg, propellantType, lengthM, radiusM, offsetBodyM,
    ...extra,
  };
}

const UNCHARTED_PACK = WORLD_PACKS['karman-uncharted'];
const AURELIA_PACK_BODY = packBody(UNCHARTED_PACK, 'aurelia');
const CINDER_PACK_BODY = packBody(UNCHARTED_PACK, 'cinder');

export interface CinderBodyProfile extends BodyPhysics {
  readonly id: 'cinder';
  readonly name: string;
  readonly signature: string;
  readonly surfaceGravityMS2: number;
  readonly orbitDistanceM: number;
  readonly orbitalPeriodSec: number;
  readonly homeworldId: 'aurelia';
  readonly homeworldName: string;
  readonly homeworldRadiusM: number;
  readonly homeworldMuM3S2: number;
  readonly referenceMoonRadiusM: number;
  readonly referenceMoonMuM3S2: number;
  readonly referenceMoonDistanceM: number;
  readonly landingBasinRadiusM: number;
  readonly regolithFrictionCoeff: number;
}

/** Twin inner moon Cinder physics & terrain profile derived from Karman Uncharted and MOON_BODY. */
export const CINDER_BODY: CinderBodyProfile = {
  id: 'cinder',
  name: CINDER_PACK_BODY.name,
  signature: CINDER_PACK_BODY.signature,
  radiusM: CINDER_PACK_BODY.radiusM,
  muM3S2: CINDER_PACK_BODY.muM3S2,
  j2: CINDER_PACK_BODY.j2,
  rotationRateRadS: CINDER_PACK_BODY.rotationRateRadS,
  atmosphereHeightM: CINDER_PACK_BODY.atmosphereHeightM,
  seaLevelPressurePa: CINDER_PACK_BODY.seaLevelPressurePa,
  seaLevelTempK: CINDER_PACK_BODY.seaLevelTempK,
  molarMassKgMol: CINDER_PACK_BODY.molarMassKgMol,
  surfaceGravityMS2: surfaceGravityMS2(CINDER_PACK_BODY),
  orbitDistanceM: CINDER_PACK_BODY.orbit!.semiMajorAxisM,
  orbitalPeriodSec: orbitalPeriodSec(UNCHARTED_PACK, CINDER_PACK_BODY),
  homeworldId: 'aurelia',
  homeworldName: AURELIA_PACK_BODY.name,
  homeworldRadiusM: AURELIA_PACK_BODY.radiusM,
  homeworldMuM3S2: AURELIA_PACK_BODY.muM3S2,
  referenceMoonRadiusM: MOON_BODY.radiusM,
  referenceMoonMuM3S2: MOON_BODY.muM3S2,
  referenceMoonDistanceM: MOON_BODY.orbitRelativeToEarth!.semiMajorAxisM,
  landingBasinRadiusM: 120,
  regolithFrictionCoeff: 0.72,
};

export interface CinderCraterSpec {
  readonly eastM: number;
  readonly northM: number;
  readonly radiusM: number;
  readonly depthM: number;
  readonly rimHeightM: number;
}

/** Multi-scale impact craters framing the gentle mare landing basin around (0, 0). */
export const CINDER_CRATERS: readonly CinderCraterSpec[] = [
  // Distant horizon-framing impact basins
  { eastM: -860, northM: 740, radiusM: 420, depthM: 48, rimHeightM: 18 },
  { eastM: 940, northM: 680, radiusM: 480, depthM: 56, rimHeightM: 21 },
  { eastM: 160, northM: -1020, radiusM: 520, depthM: 60, rimHeightM: 22 },
  { eastM: -1040, northM: -520, radiusM: 390, depthM: 44, rimHeightM: 16 },
  { eastM: 1120, northM: -460, radiusM: 360, depthM: 40, rimHeightM: 15 },
  // Mid-range craters around the landing basin rim
  { eastM: -340, northM: 260, radiusM: 135, depthM: 19, rimHeightM: 7.2 },
  { eastM: 390, northM: 220, radiusM: 150, depthM: 21, rimHeightM: 8.0 },
  { eastM: -260, northM: -340, radiusM: 125, depthM: 17, rimHeightM: 6.4 },
  { eastM: 310, northM: -310, radiusM: 115, depthM: 15.5, rimHeightM: 5.8 },
  { eastM: 40, northM: 470, radiusM: 165, depthM: 23, rimHeightM: 8.6 },
  { eastM: -540, northM: -40, radiusM: 140, depthM: 19.5, rimHeightM: 7.0 },
  // Crisp near-field secondary craters outside the safe touchdown zone
  { eastM: -155, northM: 95, radiusM: 34, depthM: 5.4, rimHeightM: 2.1 },
  { eastM: 168, northM: -88, radiusM: 38, depthM: 6.0, rimHeightM: 2.3 },
  { eastM: 115, northM: 150, radiusM: 29, depthM: 4.5, rimHeightM: 1.8 },
  { eastM: -112, northM: -148, radiusM: 32, depthM: 4.9, rimHeightM: 1.9 },
  { eastM: 225, northM: 42, radiusM: 24, depthM: 3.6, rimHeightM: 1.4 },
  { eastM: -86, northM: 210, radiusM: 26, depthM: 3.9, rimHeightM: 1.5 },
];

export interface CinderBoulderSpec {
  readonly eastM: number;
  readonly northM: number;
  readonly radiusM: number;
  readonly yawRad: number;
  readonly flatten: number;
}

/** Deterministic basaltic ejecta boulders scattered outside the immediate landing pad. */
export const CINDER_BOULDERS: readonly CinderBoulderSpec[] = Array.from({ length: 64 }, (_, i) => {
  const angle = i * 2.399963229728653;
  const ring = 42 + Math.pow((i + 1) / 64, 1.35) * 620;
  const jitter = 0.85 + 0.3 * Math.abs(Math.sin(i * 12.9898));
  const radiusM = 0.45 + 2.6 * Math.pow(Math.abs(Math.sin(i * 78.233)), 2.2);
  return {
    eastM: Math.cos(angle) * ring * jitter,
    northM: Math.sin(angle) * ring * jitter,
    radiusM,
    yawRad: (i * 1.6180339) % (Math.PI * 2),
    flatten: 0.55 + 0.35 * Math.abs(Math.cos(i * 3.7)),
  };
});

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Single-source-of-truth deterministic Cinder surface heightfield in metres above mean radius.
 * Shared by headless landing touchdown physics and the 3D cratered terrain mesh.
 */
export function cinderElevationM(eastM: number, northM: number): number {
  if (!Number.isFinite(eastM) || !Number.isFinite(northM)) return 0;

  const rangeM = Math.hypot(eastM, northM);
  const basinMask = smoothstep(35, CINDER_BODY.landingBasinRadiusM, rangeM);

  // Broad lunar mare swells + highland ridge undulation
  const macro =
    14.0 * Math.sin(eastM * 0.0011 + 0.4) * Math.cos(northM * 0.0013 - 0.2)
    + 6.5 * Math.sin((eastM + northM) * 0.0029)
    + 2.2 * Math.cos(eastM * 0.0074 - northM * 0.0061);

  // Gentle micro-undulation preserved subtly inside the landing basin
  const gentleBasin = 0.35 * Math.sin(eastM * 0.018) * Math.cos(northM * 0.021);

  let cratersM = 0;
  for (let i = 0; i < CINDER_CRATERS.length; i++) {
    const c = CINDER_CRATERS[i]!;
    const dx = eastM - c.eastM;
    const dy = northM - c.northM;
    const maxReach = c.radiusM * 2.25;
    if (Math.abs(dx) > maxReach || Math.abs(dy) > maxReach) continue;
    const u = Math.hypot(dx, dy) / c.radiusM;
    if (u >= 2.25) continue;

    if (u < 1) {
      const t = 1 - u * u;
      cratersM -= c.depthM * t * t;
    }

    const rimDelta = (u - 1.0) / 0.32;
    const rimCore = Math.exp(-rimDelta * rimDelta);
    const centerSuppress = (u * u) / (u * u + 0.08);
    const outerFade = 1 - smoothstep(1.55, 2.25, u);
    cratersM += c.rimHeightM * rimCore * centerSuppress * outerFade;
  }

  // Deterministic procedural mid-scale pockmarks across the outer plains
  const cell = 110;
  const gx = Math.floor(eastM / cell);
  const gy = Math.floor(northM / cell);
  let pockM = 0;
  for (let ox = -1; ox <= 1; ox++) {
    for (let oy = -1; oy <= 1; oy++) {
      const cx = gx + ox;
      const cy = gy + oy;
      const h1 = Math.sin(cx * 127.1 + cy * 311.7) * 43758.5453;
      const f1 = h1 - Math.floor(h1);
      if (f1 < 0.58) continue;
      const h2 = Math.sin(cx * 269.5 + cy * 183.3) * 43758.5453;
      const f2 = h2 - Math.floor(h2);
      const h3 = Math.sin(cx * 419.2 + cy * 371.9) * 43758.5453;
      const f3 = h3 - Math.floor(h3);
      const px = (cx + 0.2 + 0.6 * f2) * cell;
      const py = (cy + 0.2 + 0.6 * f3) * cell;
      const pr = 8 + 16 * ((f1 - 0.58) / 0.42);
      const u = Math.hypot(eastM - px, northM - py) / pr;
      if (u >= 2.0) continue;
      if (u < 1) {
        const t = 1 - u * u;
        pockM -= pr * 0.14 * t * t;
      }
      const rd = (u - 1) / 0.34;
      pockM += pr * 0.048 * Math.exp(-rd * rd) * (1 - smoothstep(1.4, 2.0, u));
    }
  }

  return gentleBasin + basinMask * (macro + pockM) + cratersM;
}

/** Unit surface normal in ENU coordinates [east, north, up] derived from cinderElevationM. */
export function cinderTerrainNormal(eastM: number, northM: number, stepM = 1.5): readonly [number, number, number] {
  const h = Math.max(0.25, stepM);
  const dzDe = (cinderElevationM(eastM + h, northM) - cinderElevationM(eastM - h, northM)) / (2 * h);
  const dzDn = (cinderElevationM(eastM, northM + h) - cinderElevationM(eastM, northM - h)) / (2 * h);
  const len = Math.hypot(dzDe, dzDn, 1);
  return [-dzDe / len, -dzDn / len, 1 / len];
}

/** Deep-throttling vacuum lunar descent engine (10% to 100% throttle). */
export const CINDER_DESCENT_ENGINE: EngineSpec = {
  id: 'cinder-lmde',
  name: 'KD-52 Deep-Throttling Lunar Descent Engine',
  kind: 'rocket',
  dryMassKg: 250,
  maxThrustVacN: 52_000,
  maxThrustSLN: 34_000,
  ispVacS: 335,
  ispSLS: 219,
  exitAreaM2: 0.48,
  chamberPressurePa: 2_800_000,
  minThrottle: 0.1,
  gimbalRangeDeg: 6,
};

/** Pressure-fed lunar ascent engine for return to Cinder orbit. */
export const CINDER_ASCENT_ENGINE: EngineSpec = {
  id: 'cinder-lmae',
  name: 'KA-18 Lunar Ascent Engine',
  kind: 'rocket',
  dryMassKg: 150,
  maxThrustVacN: 18_500,
  maxThrustSLN: 12_200,
  ispVacS: 325,
  ispSLS: 214,
  exitAreaM2: 0.22,
  chamberPressurePa: 1_900_000,
  minThrottle: 0.5,
  gimbalRangeDeg: 4,
};

/** Two-stage Apollo-class crewed lunar lander engineered for Cinder orbital descent and ascent. */
export const CINDER_LANDER_1: VesselBlueprint = {
  id: 'orbiter-1',
  customId: 'cinder-lander-1',
  name: 'Cinder-1 Lunar Excursion Module',
  description:
    'Two-stage vacuum lunar lander with a deep-throttling descent stage, wide crushable legs, and crewed ascent stage.',
  defaultSite: 'cape',
  initialOrientation: 'vertical-pad',
  referenceAreaM2: Math.PI * 1.9 ** 2,
  criticalAlphaDeg: 25,
  noseRadiusM: 1.1,
  gearHeightM: 2.3,
  stages: [
    { name: 'Descent Stage', ignitionDelaySec: 0 },
    { name: 'Ascent Stage', ignitionDelaySec: 0.5 },
  ],
  parts: [
    part({
      id: 'cl-ascent-cabin', name: 'Pressurized Lunar Crew Cabin', kind: 'capsule', materialId: 'al-bare',
      dryMassKg: 1_450, lengthM: 2.3, radiusM: 1.35, offsetBodyM: [0, 0, 2.35], stage: 2,
    }),
    part({
      id: 'cl-ascent-avionics', name: 'Optical Landing Radar & Guidance Bay', kind: 'interstage', materialId: 'mli-gold',
      dryMassKg: 260, lengthM: 0.7, radiusM: 1.25, offsetBodyM: [0, 0, 1.15], attachTo: 'cl-ascent-cabin', stage: 2,
    }),
    part({
      id: 'cl-ascent-tanks', name: 'Ascent Propellant Tanks', kind: 'tank', materialId: 'stainless',
      dryMassKg: 340, propellantCapacityKg: 2_550, propellantType: 'kerolox',
      lengthM: 1.1, radiusM: 1.25, offsetBodyM: [0, 0, 0.75], attachTo: 'cl-ascent-avionics', stage: 2,
    }),
    part({
      id: 'cl-ascent-engine', name: CINDER_ASCENT_ENGINE.name, kind: 'engine', materialId: 'nozzle-alloy',
      dryMassKg: CINDER_ASCENT_ENGINE.dryMassKg, lengthM: 0.95, radiusM: 0.34, offsetBodyM: [0, 0, 0.1],
      attachTo: 'cl-ascent-tanks', engine: CINDER_ASCENT_ENGINE, stage: 2,
    }),
    part({
      id: 'cl-descent-frame', name: 'Octagonal MLI Descent Stage Chassis', kind: 'interstage', materialId: 'mli-gold',
      dryMassKg: 920, lengthM: 1.6, radiusM: 1.85, offsetBodyM: [0, 0, -0.8], attachTo: 'cl-ascent-tanks', stage: 1,
    }),
    part({
      id: 'cl-descent-tanks', name: 'Descent Stage Deep-Space Propellant Tanks', kind: 'tank', materialId: 'mli-gold',
      dryMassKg: 680, propellantCapacityKg: 8_400, propellantType: 'kerolox',
      lengthM: 1.5, radiusM: 1.75, offsetBodyM: [0, 0, -0.85], attachTo: 'cl-descent-frame', stage: 1,
    }),
    part({
      id: 'cl-descent-gear', name: 'Wide-Stance Quad Crushable Landing Legs', kind: 'gear', materialId: 'carbon',
      dryMassKg: 350, lengthM: 2.2, radiusM: 2.8, offsetBodyM: [0, 0, -2.2], attachTo: 'cl-descent-frame', stage: 1,
    }),
    part({
      id: 'cl-descent-engine', name: CINDER_DESCENT_ENGINE.name, kind: 'engine', materialId: 'nozzle-alloy',
      dryMassKg: CINDER_DESCENT_ENGINE.dryMassKg, lengthM: 1.35, radiusM: 0.56, offsetBodyM: [0, 0, -2.0],
      attachTo: 'cl-descent-tanks', engine: CINDER_DESCENT_ENGINE, stage: 1,
    }),
  ],
};

export interface LanderDeltaVSummary {
  readonly wetMassKg: number;
  readonly dryMassKg: number;
  readonly propellantCapacityKg: number;
  readonly descentDryMassKg: number;
  readonly descentPropellantKg: number;
  readonly ascentDryMassKg: number;
  readonly ascentPropellantKg: number;
  readonly descentDeltaVMS: number;
  readonly ascentDeltaVMS: number;
  readonly totalDeltaVMS: number;
  readonly initialCinderTwr: number;
  readonly touchdownHoverThrottle: number;
}

/** Exact Tsiolkovsky vacuum Delta-V budget for CINDER_LANDER_1. */
export function computeLanderDeltaV(blueprint: VesselBlueprint = CINDER_LANDER_1): LanderDeltaVSummary {
  const totals = summarizeBlueprintMass(blueprint);
  let descentDryMassKg = 0;
  let descentPropellantKg = 0;
  let ascentDryMassKg = 0;
  let ascentPropellantKg = 0;
  let descentEngine: EngineSpec | undefined;
  let ascentEngine: EngineSpec | undefined;

  const totalStages = stageCount(blueprint);
  for (const p of blueprint.parts) {
    if (partStage(p, totalStages) === 1) {
      descentDryMassKg += p.dryMassKg;
      descentPropellantKg += p.propellantCapacityKg;
      if (p.engine) descentEngine = p.engine;
    } else {
      ascentDryMassKg += p.dryMassKg;
      ascentPropellantKg += p.propellantCapacityKg;
      if (p.engine) ascentEngine = p.engine;
    }
  }

  const ascentWetMassKg = ascentDryMassKg + ascentPropellantKg;
  const descentBurnoutMassKg = descentDryMassKg + ascentWetMassKg;
  const descentIsp = descentEngine?.ispVacS ?? CINDER_DESCENT_ENGINE.ispVacS;
  const ascentIsp = ascentEngine?.ispVacS ?? CINDER_ASCENT_ENGINE.ispVacS;
  const descentMaxThrustN = descentEngine?.maxThrustVacN ?? CINDER_DESCENT_ENGINE.maxThrustVacN;

  const descentDeltaVMS =
    descentIsp * STANDARD_GRAVITY_MS2 * Math.log(totals.wetMassKg / Math.max(1, descentBurnoutMassKg));
  const ascentDeltaVMS =
    ascentIsp * STANDARD_GRAVITY_MS2 * Math.log(ascentWetMassKg / Math.max(1, ascentDryMassKg));
  const initialCinderTwr = descentMaxThrustN / (totals.wetMassKg * CINDER_BODY.surfaceGravityMS2);
  const touchdownHoverThrottle = (descentBurnoutMassKg * CINDER_BODY.surfaceGravityMS2) / descentMaxThrustN;

  return {
    wetMassKg: totals.wetMassKg,
    dryMassKg: totals.dryMassKg,
    propellantCapacityKg: totals.propellantCapacityKg,
    descentDryMassKg,
    descentPropellantKg,
    ascentDryMassKg,
    ascentPropellantKg,
    descentDeltaVMS,
    ascentDeltaVMS,
    totalDeltaVMS: descentDeltaVMS + ascentDeltaVMS,
    initialCinderTwr,
    touchdownHoverThrottle,
  };
}
