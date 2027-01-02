import { LAUNCH_SITES } from '../../data/worlds.ts';
import {
  advanceSpaceport, CLASS_RANK, connections, createSpaceport, FACILITIES, freeCapacityKg,
  GROUND_FLUIDS, placeFacility, PRICE_PER_KG, purchasePropellant, storePropellant,
  type Facility, type FacilityClass, type GroundFluid, type Inventory, type SpaceportState,
} from '../../program/spaceport.ts';

export type BuildCategory = 'pads' | 'testing' | 'propellant' | 'assembly' | 'infrastructure';
export type BuildableType = Exclude<Facility['type'], 'crawlerway' | 'isru-refinery'>;

export interface BuildCatalogEntry {
  readonly key: string; readonly category: BuildCategory; readonly type: BuildableType;
  readonly facilityClass?: FacilityClass; readonly name: string; readonly shortName: string;
  readonly costFunds: number; readonly days: number; readonly footprintRadiusM: number;
  readonly blastRadiusM: number; readonly acousticRadiusM: number; readonly description: string;
}

export interface PlacementPreview {
  readonly valid: boolean; readonly reason: string | null; readonly requiredRadiusM: number;
  readonly blastRadiusM: number; readonly acousticRadiusM: number;
  readonly autoLinkFarmId: string | null; readonly autoLinkHallId: string | null;
  readonly resolvedFacility: Facility;
}

export interface CommitPlacementResult {
  readonly site: SpaceportState; readonly funds: number;
  readonly facility: Facility; readonly crawlerway: Facility | null;
}

export interface SpaceportPipelineLink {
  readonly fromId: string; readonly toId: string;
  readonly fromX: number; readonly fromZ: number; readonly toX: number; readonly toZ: number;
  readonly operational: boolean;
}

export interface SpaceportCrawlerwayLink {
  readonly id: string; readonly hallId: string; readonly padId: string;
  readonly fromX: number; readonly fromZ: number; readonly toX: number; readonly toZ: number;
  readonly operational: boolean;
}

export interface FluidUiSpec {
  readonly id: GroundFluid; readonly label: string; readonly batchKg: number;
  readonly pricePerKg: number; readonly boiloffPctPerDay: number;
}

export const DEFAULT_TANK_FARM_CAPACITY: Inventory = {
  lox: 120_000, 'rp-1': 60_000, lh2: 20_000, methane: 40_000, 'jet-a': 50_000, ethanol: 30_000,
};

export const PRIMARY_FLUIDS: readonly FluidUiSpec[] = (
  [
    ['lox', 'LOX', 10_000], ['rp-1', 'RP-1', 5_000], ['lh2', 'LH2', 2_000],
    ['methane', 'CH4', 5_000], ['jet-a', 'Jet-A', 5_000], ['ethanol', 'Ethanol', 5_000],
  ] as const
).map(([id, label, batchKg]) => ({
  id, label, batchKg, pricePerKg: PRICE_PER_KG[id],
  boiloffPctPerDay: GROUND_FLUIDS[id].boiloffFractionPerDay * 100,
}));

export const BUILD_CATEGORIES: readonly { readonly id: BuildCategory; readonly label: string }[] = [
  { id: 'pads', label: 'Pads' },
  { id: 'testing', label: 'Test Stands' },
  { id: 'propellant', label: 'Tank Farms' },
  { id: 'assembly', label: 'VAB / Hangar' },
  { id: 'infrastructure', label: 'Infrastructure' },
];

type CatalogTuple = readonly [
  string, BuildCategory, BuildableType, string, string, number, string, FacilityClass?,
];

const CATALOG_ROWS: readonly CatalogTuple[] = [
  ['pad-light', 'pads', 'launch-pad', 'Light Launch Pad', 'Light Pad', 180_000,
    'Sounding and small orbital pad. Auto-links nearest tank farm pipeline and VAB crawlerway.', 'light'],
  ['pad-medium', 'pads', 'launch-pad', 'Medium Launch Pad', 'Med Pad', 360_000,
    'Medium-lift orbital complex with wider flame trench and doubled safety standoffs.', 'medium'],
  ['pad-heavy', 'pads', 'launch-pad', 'Heavy Launch Pad', 'Heavy Pad', 640_000,
    'Heavy-lift launch complex with twin service gantry and wide blast & acoustic clearance.', 'heavy'],
  ['test-stand-light', 'testing', 'test-stand', 'Light Test Stand', 'Light Stand', 140_000,
    'Static-fire engine stand with flame deflector and blockhouse. Auto-links nearest tank farm.', 'light'],
  ['test-stand-medium', 'testing', 'test-stand', 'Heavy Test Stand', 'Med Stand', 280_000,
    'High-thrust static-fire stand for orbital boosters with expanded safety zones.', 'medium'],
  ['tank-farm', 'propellant', 'tank-farm', 'Propellant Tank Farm', 'Tank Farm', 160_000,
    'Cryogenic spheres and hydrocarbon tanks storing LOX, RP-1, LH2, CH4, Jet-A, and Ethanol.'],
  ['liquefaction-plant', 'propellant', 'liquefaction-plant', 'LOX Liquefaction Plant', 'LOX Plant', 210_000,
    'Draws power from Power Towers to condense atmospheric oxygen into the nearest Tank Farm.'],
  ['vab', 'assembly', 'vab', 'Vehicle Assembly Building', 'VAB', 420_000,
    'High-bay vertical integration hall. Occupied structure requiring full acoustic standoff.'],
  ['hangar', 'assembly', 'hangar', 'Flight Hangar', 'Hangar', 190_000,
    'Horizontal integration and spaceplane hangar. Occupied facility with crawlerway support.'],
  ['runway', 'infrastructure', 'runway', 'Flight Runway', 'Runway', 220_000,
    'Heavy asphalt strip and control tower for jet prototypes and winged fleet routes.', 'medium'],
  ['dsn-dish', 'infrastructure', 'dsn-dish', 'DSN Tracking Dish', 'DSN Dish', 110_000,
    'Deep-space telemetry parabolic dish. Occupied station requiring acoustic clearance.'],
  ['power-tower', 'infrastructure', 'power-tower', 'Power Tower (100 kW)', 'Power Tower', 75_000,
    'Supplies 100 kW continuous electrical power to Liquefaction Plants and site utilities.'],
  ['habitat', 'infrastructure', 'habitat', 'Crew & Ops Habitat', 'Habitat', 130_000,
    'Mid-century campus wing for engineers and flight crews. Requires acoustic standoff.'],
];

export const BUILDER_CATALOG: readonly BuildCatalogEntry[] = CATALOG_ROWS.map(
  ([key, category, type, name, shortName, costFunds, description, facilityClass]) => {
    const spec = FACILITIES[type];
    const scale = facilityClass ? CLASS_RANK[facilityClass] : 1;
    return {
      key, category, type, facilityClass, name, shortName, costFunds, description,
      days: spec.days, footprintRadiusM: spec.radius,
      blastRadiusM: spec.blast * scale, acousticRadiusM: spec.acoustic * scale,
    };
  },
);

export const CATALOG_BY_KEY: ReadonlyMap<string, BuildCatalogEntry> = new Map(
  BUILDER_CATALOG.map(entry => [entry.key, entry]),
);

export function getAllSiteFacilities(site: SpaceportState): readonly Facility[] {
  return [...site.facilities, ...site.construction.map(job => job.facility)];
}

export function getFacilityRadii(
  facility: Pick<Facility, 'type'> & { readonly class?: FacilityClass },
) {
  const spec = FACILITIES[facility.type];
  const scale = facility.class ? CLASS_RANK[facility.class] : 1;
  return {
    footprintRadiusM: spec.radius,
    blastRadiusM: spec.blast * scale,
    acousticRadiusM: spec.acoustic * scale,
  };
}

export function isUnderConstruction(site: SpaceportState, facilityId: string) {
  const job = site.construction.find(item => item.facility.id === facilityId);
  if (!job) return null;
  return { completionDay: job.completionDay, remainingDays: Math.max(0, Math.ceil(job.completionDay - site.day)) };
}

export function createStarterSpaceport(siteId: 'cape' | 'desert' = 'cape'): SpaceportState {
  const def = LAUNCH_SITES[siteId];
  const base = createSpaceport({ siteId: def.id, bodyId: 'earth', latDeg: def.latDeg, lonDeg: def.lonDeg });
  const starter: readonly Facility[] = [
    { id: 'vab-1', type: 'vab', xM: -260, zM: 0 },
    { id: 'hangar-1', type: 'hangar', xM: -260, zM: 140 },
    { id: 'habitat-1', type: 'habitat', xM: -400, zM: 70 },
    { id: 'dsn-1', type: 'dsn-dish', xM: -380, zM: -130 },
    { id: 'power-1', type: 'power-tower', xM: -140, zM: -120 },
    { id: 'farm-1', type: 'tank-farm', xM: -40, zM: 0, capacityKg: DEFAULT_TANK_FARM_CAPACITY },
    { id: 'pad-1', type: 'launch-pad', class: 'light', xM: 260, zM: 0, farmId: 'farm-1' },
    { id: 'stand-1', type: 'test-stand', class: 'light', xM: 120, zM: -240, farmId: 'farm-1' },
    { id: 'runway-1', type: 'runway', class: 'medium', xM: -120, zM: 320, farmId: 'farm-1' },
    { id: 'crawler-1', type: 'crawlerway', assemblyId: 'vab-1', padId: 'pad-1', xM: 0, zM: 0 },
  ];
  let site = advanceSpaceport(starter.reduce(placeFacility, base), 90);
  site = storePropellant(site, 'farm-1', 'lox', 45_000);
  site = storePropellant(site, 'farm-1', 'rp-1', 22_000);
  site = storePropellant(site, 'farm-1', 'jet-a', 18_000);
  site = storePropellant(site, 'farm-1', 'ethanol', 9_000);
  return site;
}

function findNearestByType(
  facilities: readonly Facility[], xM: number, zM: number, types: readonly Facility['type'][],
): Facility | null {
  let best: Facility | null = null;
  let bestDist = Infinity;
  for (const item of facilities) {
    if (!types.includes(item.type)) continue;
    const dist = Math.hypot(item.xM - xM, item.zM - zM);
    if (dist < bestDist) { bestDist = dist; best = item; }
  }
  return best;
}

export function findAutoLinks(site: SpaceportState, type: Facility['type'], xM: number, zM: number) {
  const reserved = getAllSiteFacilities(site);
  const needsFarm = type === 'launch-pad' || type === 'test-stand' || type === 'runway'
    || type === 'liquefaction-plant' || type === 'isru-refinery';
  const farm = needsFarm ? findNearestByType(reserved, xM, zM, ['tank-farm']) : null;
  const hall = type === 'launch-pad' ? findNearestByType(reserved, xM, zM, ['vab', 'hangar']) : null;
  return { autoLinkFarmId: farm?.id ?? null, autoLinkHallId: hall?.id ?? null };
}

export function nextFacilityId(site: SpaceportState, prefix: string): string {
  const taken = new Set(getAllSiteFacilities(site).map(f => f.id));
  for (let i = 1; i < 10_000; i++) {
    const id = `${prefix}-${i}`;
    if (!taken.has(id)) return id;
  }
  return `${prefix}-${Date.now()}`;
}

export function buildCandidateFacility(
  site: SpaceportState, entry: BuildCatalogEntry, xM: number, zM: number, explicitId?: string,
): Facility {
  const id = explicitId ?? nextFacilityId(site, entry.type);
  const { autoLinkFarmId } = findAutoLinks(site, entry.type, xM, zM);
  if (entry.type === 'tank-farm') return { id, type: 'tank-farm', xM, zM, capacityKg: DEFAULT_TANK_FARM_CAPACITY };
  if (entry.type === 'liquefaction-plant') return { id, type: 'liquefaction-plant', xM, zM, farmId: autoLinkFarmId ?? '' };
  if (entry.type === 'launch-pad' || entry.type === 'test-stand' || entry.type === 'runway') {
    return { id, type: entry.type, class: entry.facilityClass ?? 'light', xM, zM, ...(autoLinkFarmId ? { farmId: autoLinkFarmId } : {}) };
  }
  return { id, type: entry.type, xM, zM };
}

export function previewPlacement(site: SpaceportState, candidate: Facility): PlacementPreview {
  const radii = getFacilityRadii(candidate);
  const auto = findAutoLinks(site, candidate.type, candidate.xM, candidate.zM);
  let resolved: Facility = candidate;
  let resolvedFarmId: string | null = auto.autoLinkFarmId;

  if (candidate.type === 'launch-pad' || candidate.type === 'test-stand' || candidate.type === 'runway') {
    if (candidate.farmId !== undefined) resolvedFarmId = candidate.farmId;
    else if (auto.autoLinkFarmId) resolved = { ...candidate, farmId: auto.autoLinkFarmId };
  } else if (candidate.type === 'liquefaction-plant' || candidate.type === 'isru-refinery') {
    if (candidate.farmId) resolvedFarmId = candidate.farmId;
    else if (auto.autoLinkFarmId) resolved = { ...candidate, farmId: auto.autoLinkFarmId };
  }

  try {
    placeFacility(site, resolved);
    return {
      valid: true, reason: null,
      requiredRadiusM: Math.max(radii.footprintRadiusM, radii.blastRadiusM, radii.acousticRadiusM),
      blastRadiusM: radii.blastRadiusM, acousticRadiusM: radii.acousticRadiusM,
      autoLinkFarmId: resolvedFarmId, autoLinkHallId: auto.autoLinkHallId, resolvedFacility: resolved,
    };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    const match = /:\s*(\d+(?:\.\d+)?)\s*m$/.exec(reason);
    return {
      valid: false, reason,
      requiredRadiusM: match ? Number(match[1]) : radii.footprintRadiusM,
      blastRadiusM: radii.blastRadiusM, acousticRadiusM: radii.acousticRadiusM,
      autoLinkFarmId: resolvedFarmId, autoLinkHallId: auto.autoLinkHallId, resolvedFacility: resolved,
    };
  }
}

export function commitPlacement(
  site: SpaceportState, entry: BuildCatalogEntry, xM: number, zM: number, funds: number,
): CommitPlacementResult {
  if (!Number.isFinite(funds) || funds < entry.costFunds) {
    throw new RangeError(`Insufficient funds: requires $${entry.costFunds.toLocaleString()}`);
  }
  const preview = previewPlacement(site, buildCandidateFacility(site, entry, xM, zM));
  if (!preview.valid) throw new RangeError(preview.reason ?? 'Invalid facility placement');
  let nextSite = placeFacility(site, preview.resolvedFacility);
  let crawlerway: Facility | null = null;
  if (preview.resolvedFacility.type === 'launch-pad' && preview.autoLinkHallId) {
    const hall = getAllSiteFacilities(nextSite).find(f => f.id === preview.autoLinkHallId);
    if (hall) {
      crawlerway = {
        id: nextFacilityId(nextSite, 'crawler'), type: 'crawlerway',
        assemblyId: hall.id, padId: preview.resolvedFacility.id,
        xM: (hall.xM + preview.resolvedFacility.xM) * 0.5,
        zM: (hall.zM + preview.resolvedFacility.zM) * 0.5,
      };
      nextSite = placeFacility(nextSite, crawlerway);
    }
  }
  return { site: nextSite, funds: funds - entry.costFunds, facility: preview.resolvedFacility, crawlerway };
}

export function buyPropellant(site: SpaceportState, farmId: string, fluid: GroundFluid, kg: number, funds: number) {
  return purchasePropellant(site, farmId, fluid, kg, funds);
}

export function getMaxPurchasableKg(site: SpaceportState, farmId: string, fluid: GroundFluid, funds: number): number {
  const free = freeCapacityKg(site, farmId, fluid);
  const affordable = Math.floor(Math.max(0, funds) / PRICE_PER_KG[fluid]);
  return Math.max(0, Math.floor(Math.min(free, affordable)));
}

export function fastForwardConstruction(site: SpaceportState, days?: number): SpaceportState {
  if (days !== undefined) return advanceSpaceport(site, days);
  const lastCompletion = site.construction.reduce((max, job) => Math.max(max, job.completionDay), site.day);
  return advanceSpaceport(site, lastCompletion > site.day ? lastCompletion - site.day : 15);
}

export function getPadReadiness(site: SpaceportState, facilityId: string) {
  const op = site.facilities.find(f => f.id === facilityId);
  if (op && 'class' in op) {
    const conn = connections(site, facilityId);
    const crawler = site.facilities.find(f => f.type === 'crawlerway' && f.padId === facilityId);
    return {
      operational: true, pipeline: conn.pipeline, crawlerway: conn.crawlerway,
      farmId: conn.farmId ?? null,
      hallId: crawler && crawler.type === 'crawlerway' ? crawler.assemblyId : null,
    };
  }
  const pending = site.construction.find(j => j.facility.id === facilityId)?.facility;
  const crawler = getAllSiteFacilities(site).find(f => f.type === 'crawlerway' && f.padId === facilityId);
  return {
    operational: false, pipeline: false, crawlerway: false,
    farmId: pending && 'farmId' in pending ? (pending.farmId ?? null) : null,
    hallId: crawler && crawler.type === 'crawlerway' ? crawler.assemblyId : null,
  };
}

export function getSpaceportLinks(site: SpaceportState): {
  readonly pipelines: readonly SpaceportPipelineLink[];
  readonly crawlerways: readonly SpaceportCrawlerwayLink[];
} {
  const all = getAllSiteFacilities(site);
  const byId = new Map(all.map(f => [f.id, f]));
  const opIds = new Set(site.facilities.map(f => f.id));
  const pipelines: SpaceportPipelineLink[] = [];
  const crawlerways: SpaceportCrawlerwayLink[] = [];
  for (const item of all) {
    if ('farmId' in item && item.farmId) {
      const farm = byId.get(item.farmId);
      if (farm) {
        pipelines.push({
          fromId: farm.id, toId: item.id, fromX: farm.xM, fromZ: farm.zM, toX: item.xM, toZ: item.zM,
          operational: opIds.has(farm.id) && opIds.has(item.id),
        });
      }
    }
    if (item.type === 'crawlerway') {
      const hall = byId.get(item.assemblyId);
      const pad = byId.get(item.padId);
      if (hall && pad) {
        crawlerways.push({
          id: item.id, hallId: hall.id, padId: pad.id, fromX: hall.xM, fromZ: hall.zM, toX: pad.xM, toZ: pad.zM,
          operational: opIds.has(item.id) && opIds.has(hall.id) && opIds.has(pad.id),
        });
      }
    }
  }
  return { pipelines, crawlerways };
}
