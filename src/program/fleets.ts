import type { LiquidPropellantId } from '../contracts/engine.ts';
import { PROPELLANTS } from '../data/propellants.ts';
import { EARTH_BODY, MOON_BODY } from '../data/worlds.ts';
import {
  advanceSpaceport, CLASS_RANK, connections, freeCapacityKg, fuelFacility, PRICE_PER_KG, storePropellant,
  type FacilityClass, type GroundFluid, type Inventory, type SpaceportState,
} from './spaceport.ts';

type Profile =
  | { readonly kind: 'aircraft' | 'helicopter'; readonly propellant: 'jet-a' }
  | { readonly kind: 'orbital-shuttle' | 'propellant-tanker' | 'lunar-ferry';
      readonly propellant: LiquidPropellantId; readonly originId: string;
      readonly destinationId: string; readonly deltaVMS: number };

export type FleetFlightTest = Profile & {
  readonly blueprintId: string;
  readonly landedSafely: boolean;
  readonly payloadKg: number;
  readonly distanceKm: number;
  readonly flightDurationSec: number;
  readonly fuelBurnKg: number;
  readonly surface: 'runway' | 'launch-pad';
  readonly requiredClass: FacilityClass;
  readonly turnaroundDays: number;
  readonly successfulFlights: number;
  readonly attemptedFlights: number;
};

export type CertifiedFleetVehicle = Profile & {
  readonly blueprintId: string;
  readonly maxPayloadKg: number;
  readonly rangeKm: number;
  readonly cruiseSpeedMS: number;
  readonly fuelBurnKg: number;
  readonly surface: FleetFlightTest['surface'];
  readonly requiredClass: FacilityClass;
  readonly turnaroundDays: number;
  readonly reliability: number;
};

export interface Airframe {
  readonly vehicle: CertifiedFleetVehicle;
  readonly siteId: string;
  readonly cycles: number;
  readonly wear: number;
  readonly readyDay: number;
}

export interface RouteOrder {
  readonly destinationId: string;
  readonly payloadKg: number;
  /** Omit for packaged cargo. Bulk shipments must be loaded from the departure line. */
  readonly fluid?: GroundFluid;
  /** Required for spaceflight. Supplied by the trajectory planner. */
  readonly deltaVMS?: number;
}

const positive = (n: number) => Number.isFinite(n) && n > 0;

/** Certify one demonstrated operating point. Never combine the payload from
 * a short sortie with the range of a different, lightly loaded flight. */
export function certifyFleetVehicle(test: FleetFlightTest): CertifiedFleetVehicle {
  const { landedSafely, successfulFlights, attemptedFlights, payloadKg, distanceKm,
    flightDurationSec, ...profile } = test;
  if (!landedSafely || !test.blueprintId.trim() || !Number.isSafeInteger(successfulFlights)
    || !Number.isSafeInteger(attemptedFlights) || successfulFlights < 1 || successfulFlights > attemptedFlights
    || ![payloadKg, distanceKm, flightDurationSec, test.fuelBurnKg].every(positive)
    || !Number.isFinite(test.turnaroundDays) || test.turnaroundDays < 0
    || (test.kind === 'aircraft' && test.surface !== 'runway')
    || ('deltaVMS' in test && (!positive(test.deltaVMS) || !test.originId || !test.destinationId
      || test.originId === test.destinationId))) throw new RangeError('Unproven flight envelope');
  return { ...profile, maxPayloadKg: payloadKg, rangeKm: distanceKm,
    cruiseSpeedMS: distanceKm * 1000 / flightDurationSec, reliability: successfulFlights / attemptedFlights };
}

const RADIUS_KM = { earth: EARTH_BODY.radiusM / 1000, moon: MOON_BODY.radiusM / 1000, mars: 3389.5 };

function arcKm(a: SpaceportState, b: SpaceportState) {
  const rad = Math.PI / 180;
  const h = Math.sin((b.latDeg - a.latDeg) * rad / 2) ** 2
    + Math.cos(a.latDeg * rad) * Math.cos(b.latDeg * rad) * Math.sin((b.lonDeg - a.lonDeg) * rad / 2) ** 2;
  return 2 * RADIUS_KM[a.bodyId] * Math.asin(Math.sqrt(Math.min(1, h)));
}

function surfaces(site: SpaceportState, v: CertifiedFleetVehicle) {
  return site.facilities.filter(f => f.type === v.surface && CLASS_RANK[f.class] >= CLASS_RANK[v.requiredClass]);
}

const FUEL = { kerolox: 'rp-1', hydrolox: 'lh2', methalox: 'methane',
  hypergolic: 'udmh', 'alcohol-lox': 'ethanol' } as const;

function burn(v: CertifiedFleetVehicle, km: number): Inventory {
  // Ten percent of the demonstrated atmospheric burn covers takeoff and
  // approach on every hop. Space routes repeat the full proven burn.
  if (v.propellant === 'jet-a') return { 'jet-a': v.fuelBurnKg * (0.1 + 0.9 * km / v.rangeKm) };
  const fuel = v.fuelBurnKg / (1 + PROPELLANTS[v.propellant].mixtureRatio);
  return { [FUEL[v.propellant]]: fuel, [v.propellant === 'hypergolic' ? 'nto' : 'lox']: v.fuelBurnKg - fuel };
}

function departure(site: SpaceportState, v: CertifiedFleetVehicle, load: Inventory) {
  return surfaces(site, v).find(f => {
    const { farmId } = connections(site, f.id);
    return farmId !== undefined && (Object.keys(load) as GroundFluid[]).every(fluid =>
      (site.farms[farmId]![fluid] ?? 0) >= load[fluid]!);
  });
}

interface Leg {
  readonly from: string;
  readonly to: string;
  readonly distanceKm: number;
  readonly durationSec: number;
  readonly burnKg: Inventory;
  readonly departDay: number;
  readonly arrivalDay: number;
  readonly reliability: number;
  readonly anomaly: 'inspection-required' | null;
}

function leg(v: CertifiedFleetVehicle, from: SpaceportState, to: SpaceportState,
  km: number, day: number, wear: number): Leg {
  const durationSec = km * 1000 / v.cruiseSpeedMS;
  const reliability = v.reliability * (1 - wear);
  return { from: from.siteId, to: to.siteId, distanceKm: km, durationSec,
    burnKg: burn(v, km), departDay: day, arrivalDay: day + durationSec / 86400,
    reliability, anomaly: reliability < 0.95 ? 'inspection-required' : null };
}

function loadFor(l: Leg, order: RouteOrder, first: boolean): Inventory {
  const fluid = order.fluid;
  if (!fluid || !first) return l.burnKg;
  return { ...l.burnKg, [fluid]: (l.burnKg[fluid] ?? 0) + order.payloadKg };
}

function turnaround(l: Leg, v: CertifiedFleetVehicle) {
  return l.arrivalDay + v.turnaroundDays + (l.anomaly ? 1 : 0);
}

function wearAfter(l: Leg, v: CertifiedFleetVehicle) {
  return 0.001 + 0.002 * l.distanceKm / v.rangeKm;
}

interface Path {
  site: SpaceportState;
  day: number;
  wear: number;
  legs: Leg[];
}

// Earliest serviceable path. Check stocks at departure, after any cryogenic
// losses and production. A dry strip can be a destination, never a fuel stop.
function itinerary(sites: readonly SpaceportState[], frame: Airframe, order: RouteOrder,
  start: SpaceportState, end: SpaceportState): Path {
  const v = frame.vehicle;
  const day = Math.max(frame.readyDay, start.day);
  if (!surfaces(start, v).length || !surfaces(end, v).length) throw new RangeError('Incompatible runway or pad');
  if ('deltaVMS' in v) {
    if (v.originId !== start.siteId || v.destinationId !== end.siteId || !positive(order.deltaVMS ?? 0)
      || order.deltaVMS! > v.deltaVMS) throw new RangeError('Outside proven transfer envelope');
  } else if (start.bodyId !== end.bodyId || start.bodyId === 'moon' || order.deltaVMS !== undefined) {
    throw new RangeError('Invalid atmospheric route');
  }
  const pending = new Map<string, Path>();
  pending.set(start.siteId, { site: start, day, wear: frame.wear, legs: [] });
  const visited = new Set<string>();
  while (pending.size) {
    const current = [...pending.values()].reduce((a, b) => a.day <= b.day ? a : b);
    const { site, legs, wear } = current;
    if (site === end) return current;
    pending.delete(site.siteId);
    visited.add(site.siteId);
    if (wear >= 1) continue;
    const origin = advanceSpaceport(site, current.day - site.day);
    for (const dest of sites) {
      if (visited.has(dest.siteId) || !surfaces(dest, v).length) continue;
      if ('deltaVMS' in v ? dest !== end : dest.bodyId !== site.bodyId) continue;
      const km = 'deltaVMS' in v ? v.rangeKm : arcKm(site, dest);
      if (km <= 0 || km > v.rangeKm) continue;
      const hop = leg(v, site, dest, km, current.day, wear);
      if (!departure(origin, v, loadFor(hop, order, !legs.length))) continue;
      const ready = turnaround(hop, v);
      if (ready >= (pending.get(dest.siteId)?.day ?? Infinity)) continue;
      pending.set(dest.siteId, { site: dest, day: ready, wear: wear + wearAfter(hop, v), legs: [...legs, hop] });
    }
  }
  throw new RangeError('No route within range and available tank-farm fuel');
}

/** One event step through final arrival. All supplied sites advance together.
 * The next departure waits for maintenance. Rejection leaves every input intact. */
export function planAndStepAutomatedRoute(sites: readonly SpaceportState[], frame: Airframe, order: RouteOrder) {
  const start = sites.find(s => s.siteId === frame.siteId);
  const end = sites.find(s => s.siteId === order.destinationId);
  const v = frame.vehicle;
  if (!start || !end || start === end || new Set(sites.map(s => s.siteId)).size !== sites.length
    || sites.some(s => s.day !== start.day)) throw new RangeError('Invalid sites or unsynchronized calendar');
  if (!positive(order.payloadKg) || order.payloadKg > v.maxPayloadKg) throw new RangeError('Payload outside envelope');
  if (!(frame.wear >= 0 && frame.wear < 1) || !Number.isSafeInteger(frame.cycles) || frame.cycles < 0
    || !Number.isFinite(frame.readyDay) || frame.readyDay < 0) throw new RangeError('Airframe unavailable');

  const path = itinerary(sites, frame, order, start, end);
  const arrivalDay = path.legs.at(-1)!.arrivalDay;
  let fuelBurnKg = 0;
  let fuelCost = 0;
  const updated = sites.map(site => {
    const hop = path.legs.find(l => l.from === site.siteId);
    let next = site;
    if (hop) {
      next = advanceSpaceport(site, hop.departDay - site.day);
      const load = loadFor(hop, order, site === start);
      const port = departure(next, v, load)!;
      for (const fluid of Object.keys(load) as GroundFluid[]) {
        next = fuelFacility(next, port.id, fluid, load[fluid]!);
        const kg = hop.burnKg[fluid] ?? 0;
        fuelBurnKg += kg;
        fuelCost += kg * PRICE_PER_KG[fluid];
      }
    }
    next = advanceSpaceport(next, arrivalDay - next.day);
    if (site !== end) return next;
    if (!order.fluid) return { ...next, cargoKg: next.cargoKg + order.payloadKg };
    const fluid = order.fluid;
    for (const port of surfaces(next, v)) {
      const { farmId } = connections(next, port.id);
      if (farmId !== undefined && freeCapacityKg(next, farmId, fluid) >= order.payloadKg) {
        return storePropellant(next, farmId, fluid, order.payloadKg);
      }
    }
    throw new RangeError('No receiving tank capacity');
  });
  const airframe: Airframe = { vehicle: v, siteId: end.siteId, cycles: frame.cycles + path.legs.length,
    wear: Math.min(1, path.wear), readyDay: path.day };
  return { sites: updated, airframe, legs: path.legs, fuelBurnKg, fuelCost, arrivalDay,
    elapsedSec: (arrivalDay - start.day) * 86400, deliveredKg: order.payloadKg };
}
