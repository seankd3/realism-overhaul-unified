import type { SiteFacilityPlacement, SiteLayout } from '../contracts/program.ts';
import { PROPELLANTS } from '../data/propellants.ts';
import type { ProgramCapabilities } from '../data/tech.ts';
import { LAUNCH_SITES } from '../data/worlds.ts';

export const GROUND_FLUIDS = {
  lox: PROPELLANTS.kerolox.oxidizer,
  lh2: PROPELLANTS.hydrolox.fuel,
  methane: PROPELLANTS.methalox.fuel,
  'rp-1': PROPELLANTS.kerolox.fuel,
  'jet-a': PROPELLANTS['jet-a'].fuel,
  ethanol: PROPELLANTS['alcohol-lox'].fuel,
  udmh: PROPELLANTS.hypergolic.fuel,
  nto: PROPELLANTS.hypergolic.oxidizer,
} as const;
export type GroundFluid = keyof typeof GROUND_FLUIDS;
export type Inventory = Readonly<Partial<Record<GroundFluid, number>>>;
export const PRICE_PER_KG: Readonly<Record<GroundFluid, number>> = {
  lox: 0.25, lh2: 6, methane: 0.7, 'rp-1': 1.8, 'jet-a': 1, ethanol: 1.2, udmh: 12, nto: 8,
};

export type FacilityClass = 'light' | 'medium' | 'heavy' | 'super-heavy';
export const CLASS_RANK = { light: 1, medium: 2, heavy: 3, 'super-heavy': 4 } as const;
export type SiteLocation = Pick<SiteLayout, 'latDeg' | 'lonDeg'> & {
  readonly siteId: string;
  readonly bodyId: 'earth' | 'moon' | 'mars';
};

type Placement = Pick<SiteFacilityPlacement, 'id' | 'xM' | 'zM'>;
export type Facility = Placement & (
  | { readonly type: 'vab' | 'hangar' | 'dsn-dish' | 'habitat' | 'power-tower' }
  | { readonly type: 'tank-farm'; readonly capacityKg: Inventory }
  | { readonly type: 'crawlerway'; readonly assemblyId: string; readonly padId: string }
  | { readonly type: 'liquefaction-plant' | 'isru-refinery'; readonly farmId: string }
  | { readonly type: 'launch-pad' | 'runway' | 'test-stand'; readonly class: FacilityClass;
      /** Direct pipeline to a specific farm. Dry strips may receive flights. */
      readonly farmId?: string }
);

export interface SpaceportState extends SiteLocation {
  readonly day: number;
  readonly facilities: readonly Facility[];
  readonly construction: readonly { readonly facility: Facility; readonly completionDay: number }[];
  readonly farms: Readonly<Record<string, Inventory>>;
  readonly cargoKg: number;
  readonly isruKgPerKWh: number;
}

// Scenario dimensions in metres. Standoffs are measured from the facility
// centre to the nearest protected edge. Hazard scales with vehicle class.
export const FACILITIES = {
  vab: { days: 90, radius: 60, blast: 0, acoustic: 0, costFunds: 420_000 },
  hangar: { days: 35, radius: 40, blast: 0, acoustic: 0, costFunds: 190_000 },
  'test-stand': { days: 45, radius: 30, blast: 150, acoustic: 230, costFunds: 140_000 },
  'launch-pad': { days: 60, radius: 40, blast: 200, acoustic: 300, costFunds: 180_000 },
  runway: { days: 40, radius: 75, blast: 0, acoustic: 0, costFunds: 220_000 },
  'tank-farm': { days: 20, radius: 30, blast: 70, acoustic: 0, costFunds: 160_000 },
  'liquefaction-plant': { days: 30, radius: 20, blast: 0, acoustic: 0, costFunds: 210_000 },
  'isru-refinery': { days: 30, radius: 20, blast: 0, acoustic: 0, costFunds: 210_000 },
  'dsn-dish': { days: 15, radius: 15, blast: 0, acoustic: 0, costFunds: 110_000 },
  habitat: { days: 25, radius: 20, blast: 0, acoustic: 0, costFunds: 130_000 },
  'power-tower': { days: 10, radius: 10, blast: 0, acoustic: 0, costFunds: 75_000 },
  crawlerway: { days: 8, radius: 0, blast: 0, acoustic: 0, costFunds: 0 },
} as const satisfies Record<Facility['type'], Record<'days' | 'radius' | 'blast' | 'acoustic' | 'costFunds', number>>;

export function facilityCostFunds(type: Facility['type'], facilityClass?: FacilityClass): number {
  const base = FACILITIES[type].costFunds;
  return facilityClass ? base * CLASS_RANK[facilityClass] : base;
}

export const STARTER_TANK_CAPACITY = {
  lox: 120_000, 'rp-1': 60_000, lh2: 20_000, methane: 40_000, 'jet-a': 50_000, ethanol: 30_000,
} as const;

export function createSpaceport(location: SiteLocation, caps?: Pick<ProgramCapabilities, 'isruKgPerKWh'>): SpaceportState {
  const isruKgPerKWh = caps?.isruKgPerKWh ?? 0;
  if (!location.siteId.trim() || !(Math.abs(location.latDeg) <= 90 && Math.abs(location.lonDeg) <= 180)
    || !Number.isFinite(isruKgPerKWh) || isruKgPerKWh < 0) throw new RangeError('Invalid site');
  return { ...location, day: 0, facilities: [], construction: [], farms: {}, cargoKg: 0, isruKgPerKWh };
}

function setback(source: Facility, target: Facility) {
  const { radius, blast, acoustic } = FACILITIES[source.type];
  const scale = 'class' in source ? CLASS_RANK[source.class] : 1;
  const occupied = ['vab', 'habitat', 'hangar', 'dsn-dish'].includes(target.type);
  return Math.max(radius, scale * blast, occupied ? scale * acoustic : 0) + FACILITIES[target.type].radius;
}

function checkAmount(kg: number) {
  if (!Number.isFinite(kg) || kg <= 0) throw new RangeError('Expected positive finite mass');
}

/** Construction reserves its footprint immediately. Independent crews work in parallel. */
export function placeFacility(site: SpaceportState, f: Facility): SpaceportState {
  const reserved = [...site.facilities, ...site.construction.map(job => job.facility)];
  if (!f.id.trim() || reserved.some(p => p.id === f.id) || !Number.isFinite(f.xM)
    || !Number.isFinite(f.zM)) throw new RangeError('Invalid placement or duplicate facility');
  if (f.type === 'tank-farm') {
    if (!Object.keys(f.capacityKg).length) throw new RangeError('No tanks');
    Object.values(f.capacityKg).forEach(checkAmount);
  }
  if ('farmId' in f && f.farmId !== undefined
    && !reserved.some(p => p.type === 'tank-farm' && p.id === f.farmId)) {
    throw new RangeError('Pipeline must terminate at a tank farm');
  }
  if (f.type === 'crawlerway') {
    if (!reserved.some(p => p.id === f.assemblyId && (p.type === 'vab' || p.type === 'hangar'))
      || !reserved.some(p => p.id === f.padId && p.type === 'launch-pad')) {
      throw new RangeError('Crawlerway requires assembly hall and pad');
    }
  } else {
    for (const other of reserved) {
      if (other.type === 'crawlerway') continue;
      const requiredM = Math.max(setback(f, other), setback(other, f));
      if (Math.hypot(f.xM - other.xM, f.zM - other.zM) < requiredM) {
        throw new RangeError(`Blast, acoustic or footprint setback from ${other.id}: ${requiredM} m`);
      }
    }
  }
  const job = { facility: f, completionDay: site.day + FACILITIES[f.type].days };
  return { ...site, construction: [...site.construction, job].sort((a, b) => a.completionDay - b.completionDay) };
}

export function connections(site: SpaceportState, id: string) {
  const facility = site.facilities.find(f => f.id === id);
  if (!facility || !('class' in facility)) throw new RangeError('Service facility unavailable');
  const farmId = facility.farmId;
  const pipeline = farmId !== undefined && Object.hasOwn(site.farms, farmId);
  const crawlerway = site.facilities.some(f => f.type === 'crawlerway' && f.padId === id
    && site.facilities.some(hall => hall.id === f.assemblyId));
  return { pipeline, crawlerway, farmId: pipeline ? farmId : undefined };
}

export function freeCapacityKg(site: SpaceportState, farmId: string, fluid: GroundFluid): number {
  const farm = site.facilities.find(f => f.id === farmId);
  if (farm?.type !== 'tank-farm') throw new RangeError('Tank farm unavailable');
  return (farm.capacityKg[fluid] ?? 0) - (site.farms[farmId]![fluid] ?? 0);
}

export function storePropellant(site: SpaceportState, farmId: string, fluid: GroundFluid, kg: number): SpaceportState {
  checkAmount(kg);
  if (kg > freeCapacityKg(site, farmId, fluid)) throw new RangeError('Insufficient tank capacity');
  const stock = site.farms[farmId]!;
  const total = (stock[fluid] ?? 0) + kg;
  return { ...site, farms: { ...site.farms, [farmId]: { ...stock, [fluid]: total } } };
}

export function purchasePropellant(site: SpaceportState, farmId: string, fluid: GroundFluid, kg: number, funds: number) {
  if (site.bodyId !== 'earth') throw new RangeError('Purchases require Earth suppliers');
  const cost = kg * PRICE_PER_KG[fluid];
  if (!Number.isFinite(funds) || funds < cost) throw new RangeError('Insufficient funds');
  return { site: storePropellant(site, farmId, fluid, kg), cost, funds: funds - cost };
}

export function fuelFacility(site: SpaceportState, id: string, fluid: GroundFluid, kg: number): SpaceportState {
  checkAmount(kg);
  const { farmId } = connections(site, id);
  if (farmId === undefined) throw new RangeError('No operational pipeline');
  const stock = site.farms[farmId]!;
  const remaining = (stock[fluid] ?? 0) - kg;
  if (remaining < 0) throw new RangeError(`Insufficient ${fluid} at ${site.siteId}`);
  return { ...site, farms: { ...site.farms, [farmId]: { ...stock, [fluid]: remaining } } };
}

function production(site: SpaceportState) {
  const towers = site.facilities.filter(f => f.type === 'power-tower').length;
  const plants = site.facilities.filter((f): f is Extract<Facility, { farmId: string }> =>
    (f.type === 'liquefaction-plant' || f.type === 'isru-refinery') && Object.hasOwn(site.farms, f.farmId)
    && (f.type === 'liquefaction-plant' ? site.bodyId === 'earth' : site.isruKgPerKWh > 0));
  // Each tower supplies 100 kW. Plants share power and saturate at 100 kW each.
  const kWh = 24 * 100 * Math.min(1, towers / Math.max(1, plants.length));
  const rates = new Map<string, Partial<Record<GroundFluid, number>>>();
  for (const plant of plants) {
    const rate = rates.get(plant.farmId) ?? {};
    if (plant.type === 'liquefaction-plant') {
      rate.lox = (rate.lox ?? 0) + kWh * 1.5;
    } else {
      // Ice electrolysis produces 8:1 oxygen to hydrogen by mass. On Mars
      // net Sabatier + electrolysis yields 4:1 oxygen to methane.
      const fuel = site.bodyId === 'mars' ? 'methane' : 'lh2';
      const total = kWh * site.isruKgPerKWh;
      const fuelKg = total / (fuel === 'methane' ? 5 : 9);
      rate[fuel] = (rate[fuel] ?? 0) + fuelKg;
      rate.lox = (rate.lox ?? 0) + (total - fuelKg);
    }
    rates.set(plant.farmId, rate);
  }
  return rates;
}

// Integrate dM/dt = production - loss * M between completion events. Full
// dedicated tanks vent excess. A long calendar jump equals many short ones.
function advanceStorage(site: SpaceportState, days: number) {
  const rates = production(site);
  const farms = { ...site.farms };
  for (const farm of site.facilities) {
    if (farm.type !== 'tank-farm') continue;
    const stock = { ...farms[farm.id] };
    for (const fluid of Object.keys(farm.capacityKg) as GroundFluid[]) {
      const loss = -Math.log1p(-GROUND_FLUIDS[fluid].boiloffFractionPerDay);
      const rate = rates.get(farm.id)?.[fluid] ?? 0;
      const retained = (stock[fluid] ?? 0) * Math.exp(-loss * days);
      const produced = rate * (loss ? -Math.expm1(-loss * days) / loss : days);
      stock[fluid] = Math.min(farm.capacityKg[fluid]!, retained + produced);
    }
    farms[farm.id] = stock;
  }
  return farms;
}

export function advanceSpaceport(site: SpaceportState, days: number): SpaceportState {
  const end = site.day + days;
  if (!Number.isFinite(end) || days < 0) throw new RangeError('Invalid calendar advance');
  let next = site;
  for (const { facility, completionDay } of site.construction) {
    if (completionDay > end) break;
    const stock = advanceStorage(next, completionDay - next.day);
    const farms = facility.type === 'tank-farm' ? { ...stock, [facility.id]: {} } : stock;
    next = { ...next, farms, day: completionDay, facilities: [...next.facilities, facility],
      construction: next.construction.slice(1) };
  }
  return { ...next, farms: advanceStorage(next, end - next.day), day: end };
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
    { id: 'farm-1', type: 'tank-farm', xM: -40, zM: 0, capacityKg: STARTER_TANK_CAPACITY },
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

export function createStarterCapeSpaceport(): SpaceportState {
  return createStarterSpaceport('cape');
}
