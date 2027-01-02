import { describe, expect, it } from 'vitest';
import { PROPELLANTS } from '../../src/data/propellants.ts';
import { BASE_CAPABILITIES } from '../../src/data/tech.ts';
import { createInitialProgramState, recordFlight, resolveCapabilities } from '../../src/program/progression.ts';
import {
  evaluateWorkbenchComponent, recordWorkbenchTest, type WorkbenchComponentSpec,
} from '../../src/program/workbench.ts';
import {
  advanceSpaceport, connections, createSpaceport, fuelFacility, placeFacility, purchasePropellant,
  type Facility, type SiteLocation, type SpaceportState,
} from '../../src/program/spaceport.ts';
import {
  certifyFleetVehicle, planAndStepAutomatedRoute, type Airframe, type FleetFlightTest,
} from '../../src/program/fleets.ts';

const capsule: WorkbenchComponentSpec = {
  kind: 'capsule', shape: 'conical', diameterM: 3, lengthM: 3, seats: 2,
  alloy: 'stainless', maxWetMassKg: 5000, heatshieldMm: 45, panel: 'analog',
  computers: 3, batteryKg: 250, fuelCellReactantsKg: 10, instrumentKg: 3,
  oxygenKg: 20, liOHKg: 4.8, waterKg: 70, foodKg: 20, eclss: 'expendable',
  radiationShieldKg: 30, whippleKg: 10, rcsPropellantKg: 20,
};
const base = BASE_CAPABILITIES;
const advanced = resolveCapabilities(recordFlight(createInitialProgramState(), {
  phase: 'orbit', altitudeM: 400000, maxAltitudeM: 400000, perigeeAltM: 300000,
  onGround: false, clampsAttached: false, dynamicPressurePa: 0, mach: 0,
  verticalSpeedMS: 0, stagnationHeatFluxWM2: 0,
}));

describe('Component Workbench', () => {
  it('reports both packing violations and accounts for crew and expendables once', () => {
    const normal = evaluateWorkbenchComponent(capsule, base);
    expect(normal.valid).toBe(true);
    expect(normal.wetMassKg - normal.dryMassKg).toBeCloseTo(170 + 20 + 4.8 + 70 + 20 + 10 + 20);
    const tiny = evaluateWorkbenchComponent({ ...capsule, diameterM: 0.8, maxWetMassKg: 100 }, base);
    expect(tiny.valid).toBe(false);
    expect(tiny.freeVolumeM3).toBeLessThan(0);
    expect(tiny.issues).toEqual(expect.arrayContaining(['over-volume', 'over-mass']));
    expect(() => recordWorkbenchTest({ ...capsule, diameterM: 0.8 }, base, 'drop')).toThrow();
    expect(() => evaluateWorkbenchComponent({ ...capsule, waterKg: NaN }, base)).toThrow();
  });

  it('computes unrounded crew-days including scrubbers, regeneration and simultaneous limits', () => {
    const { endurance } = evaluateWorkbenchComponent(capsule, base);
    expect(endurance?.bottleneck).toBe('co2-scrubbers');
    expect(endurance?.durationDays).toBe(2);
    expect(endurance?.days.oxygen).toBeCloseTo(20 / (2 * 0.84));
    expect(endurance?.days.water).toBe(10);
    const regen = evaluateWorkbenchComponent({ ...capsule, eclss: 'regenerative', liOHKg: 0 }, advanced);
    expect(regen.endurance?.days['co2-scrubbers']).toBe(Infinity);
    expect(regen.endurance?.days.water).toBeCloseTo(100);
    expect(regen.endurance!.durationDays).toBeGreaterThan(2);
    const empty = evaluateWorkbenchComponent({ ...capsule, waterKg: 0, oxygenKg: 0 }, base);
    expect(empty.endurance?.bottlenecks).toEqual(['oxygen', 'water']);
    expect(empty.valid).toBe(false);
  });

  it.each([
    ['oxygen', { oxygenKg: 1 }],
    ['water', { waterKg: 2 }],
    ['food', { foodKg: 1 }],
    ['habitability', { lengthM: 1.2, diameterM: 2.4 }],
  ] as const)('identifies %s before the scrubber limit', (limit, changes) => {
    const result = evaluateWorkbenchComponent({ ...capsule, ...changes }, base);
    expect(result.valid).toBe(true);
    expect(result.endurance!.bottleneck).toBe(limit);
  });

  it('extends the radiation limit with shielding at a mass and volume cost', () => {
    const stores = { ...capsule, oxygenKg: 50, waterKg: 140, foodKg: 40, liOHKg: 60,
      fuelCellReactantsKg: 60, lengthM: 4 };
    const light = evaluateWorkbenchComponent(stores, base);
    const shielded = evaluateWorkbenchComponent({ ...stores, radiationShieldKg: 600 }, base);
    expect(light.endurance?.bottleneck).toBe('radiation');
    expect(shielded.endurance?.radiationTier).toBe('lunar');
    expect(shielded.endurance!.durationDays).toBeGreaterThan(light.endurance!.durationDays);
    expect(shielded.dryMassKg).toBeGreaterThan(light.dryMassKg);
    expect(shielded.freeVolumeM3).toBeLessThan(light.freeVolumeM3);
  });

  it('uses flight-earned shell and power improvements without inventing more stores', () => {
    const pack = { ...capsule, liOHKg: 36, batteryKg: 75, fuelCellReactantsKg: 0 };
    const before = evaluateWorkbenchComponent(pack, base);
    const after = evaluateWorkbenchComponent(pack, advanced);
    expect(before.endurance?.bottleneck).toBe('power');
    expect(after.endurance!.durationDays).toBeGreaterThan(before.endurance!.durationDays);
    expect(after.shellKg).toBeLessThan(before.shellKg);
    expect(after.dryMassKg).toBeLessThan(before.dryMassKg);
    expect(after.unitCost).toBeLessThan(before.unitCost);
    expect(after.leadTimeDays).toBeGreaterThan(0);
    expect(after.endurance?.days.food).toBe(before.endurance?.days.food);
  });

  it('binds qualification to flown hardware, abort evidence and TPS performance', () => {
    const caps = { ...advanced, shieldHeatFluxWM2: 6e6 };
    let spec = capsule;
    const evaluate = () => evaluateWorkbenchComponent(spec, caps);
    expect(evaluate().qualification).toBe('prototype');
    spec = recordWorkbenchTest(spec, caps, 'drop');
    expect(evaluate().qualification).toBe('drop-tested');
    spec = recordWorkbenchTest(spec, caps, 'uncrewed-reentry');
    expect(evaluate().qualification).toBe('orbital-tested');
    spec = recordWorkbenchTest(spec, caps, 'pad-abort');
    expect(evaluate().qualification).toBe('crew-rated');
    spec = { ...spec, heatshieldMm: 0 };
    expect(evaluate().qualification).toBe('prototype');
    expect(evaluate().reentrySurvivalSpeedMS).toBe(0);
  });

  it('keeps uncrewed power endurance separate and checks capability locks', () => {
    const bus = evaluateWorkbenchComponent({ ...capsule, kind: 'probe-bus', panel: 'none',
      seats: 0, shape: 'cylindrical', alloy: 'carbon' }, base);
    expect(bus.endurance).toBeNull();
    expect(bus.powerDays).toBeGreaterThan(0);
    expect(bus.issues).toEqual(['alloy-locked']);
  });
});

const location: SiteLocation = { siteId: 'cape', bodyId: 'earth', latDeg: 0, lonDeg: 0 };
const farm: Facility = { id: 'farm', type: 'tank-farm', xM: 0, zM: 0,
  capacityKg: { lox: 10000, lh2: 5000, methane: 5000, 'jet-a': 10000, 'rp-1': 5000 } };
const vab: Facility = { id: 'hall', type: 'vab', xM: 300, zM: 0 };
const pad: Facility = { id: 'pad', type: 'launch-pad', class: 'heavy', xM: 1500, zM: 0, farmId: 'farm' };
const road: Facility = { type: 'crawlerway', id: 'road', assemblyId: 'hall', padId: 'pad', xM: 800, zM: 0 };
const tower: Facility = { type: 'power-tower', id: 'power', xM: 200, zM: 0 };
const plant: Facility = { type: 'isru-refinery', id: 'ice', xM: 400, zM: 0, farmId: 'farm' };

function build(site: SpaceportState, ...facilities: Facility[]) {
  return facilities.reduce(placeFacility, site);
}

describe('Unified site construction and propellant supply', () => {
  it('reserves setbacks in both placement orders, including queued structures', () => {
    const site = createSpaceport(location);
    const nearby = { ...pad, xM: 1100 };
    expect(() => build(site, farm, vab, nearby)).toThrow(/setback/);
    expect(() => build(site, farm, nearby, vab)).toThrow(/setback/);
    expect(() => build(site, { ...vab, type: 'habitat' },
      { ...pad, xM: 500, type: 'test-stand', farmId: undefined })).toThrow(/setback/);
    expect(() => build(site, pad)).toThrow(/Pipeline/);
    expect(() => build(site, farm, pad, road)).toThrow(/Crawlerway/);
    expect(build(site, farm, pad, vab, road).construction).toHaveLength(4);
  });

  it('opens connections only at completion and deducts purchased and dispensed LOX', () => {
    const queue = build(createSpaceport(location), farm, pad, vab, road);
    expect(() => purchasePropellant(queue, 'farm', 'lox', 1000, 500)).toThrow(/unavailable/);
    const early = advanceSpaceport(queue, 60);
    expect(connections(early, 'pad')).toMatchObject({ pipeline: true, crawlerway: false });
    const open = advanceSpaceport(early, 30);
    expect(connections(open, 'pad').crawlerway).toBe(true);
    const purchase = purchasePropellant(open, 'farm', 'lox', 1000, 500);
    expect(purchase.funds).toBe(250);
    expect(open.farms.farm!.lox).toBe(0);
    const later = advanceSpaceport(purchase.site, 2);
    const remaining = 1000 * (1 - PROPELLANTS.kerolox.oxidizer.boiloffFractionPerDay) ** 2;
    expect(later.farms.farm!.lox).toBeCloseTo(remaining, 9);
    expect(fuelFacility(later, 'pad', 'lox', 100).farms.farm!.lox).toBeCloseTo(remaining - 100);
    expect(() => fuelFacility(later, 'pad', 'lox', 1000)).toThrow(/Insufficient/);
    expect(() => fuelFacility(later, 'pad', 'lox', -10)).toThrow();
    expect(() => purchasePropellant(open, 'farm', 'lox', 10001, 5000)).toThrow(/capacity/);
    expect(() => purchasePropellant(open, 'farm', 'lox', 100, 1)).toThrow(/funds/);
  });

  it('services stands through a specific pipeline and caps Earth liquefaction at capacity', () => {
    const stand: Facility = { ...pad, type: 'test-stand' };
    const air: Facility = { ...plant, type: 'liquefaction-plant' };
    const site = advanceSpaceport(build(createSpaceport(location), farm, tower, air, stand), 60);
    expect(fuelFacility(site, 'pad', 'lox', 20).farms.farm!.lox).toBe(9980);
    const dry = advanceSpaceport(build(createSpaceport(location), farm, { ...stand, farmId: undefined }), 60);
    expect(() => fuelFacility(dry, 'pad', 'lox', 1)).toThrow(/pipeline/);
  });

  it.each(['moon', 'mars'] as const)('integrates powered %s ISRU across completion events', bodyId => {
    const site = createSpaceport({ ...location, bodyId }, { isruKgPerKWh: 0.1 });
    const queue = build(site, farm, tower, plant);
    const justBuilt = advanceSpaceport(queue, 30);
    expect(justBuilt.farms.farm!.lox).toBe(0);
    expect(() => purchasePropellant(justBuilt, 'farm', 'lox', 10, 500)).toThrow(/Earth/);
    const fuel = bodyId === 'moon' ? 'lh2' : 'methane';
    const day = advanceSpaceport(queue, 31);
    expect(day.farms.farm![fuel]).toBeGreaterThan(0);
    expect(day.farms.farm!.lox).toBeGreaterThan(180);
    const half = advanceSpaceport(advanceSpaceport(justBuilt, 0.5), 0.5);
    expect(half.farms.farm!.lox).toBeCloseTo(day.farms.farm!.lox!, 10);
    expect(advanceSpaceport(build(site, farm, plant), 40).farms.farm!.lox).toBe(0);
  });
});

const trial: FleetFlightTest = {
  blueprintId: 'courier-a', kind: 'aircraft', landedSafely: true, propellant: 'jet-a',
  surface: 'runway', requiredClass: 'medium', payloadKg: 500, distanceKm: 600, flightDurationSec: 3000,
  fuelBurnKg: 1000, turnaroundDays: 0.25, successfulFlights: 10, attemptedFlights: 10,
};
const frame: Airframe = { vehicle: certifyFleetVehicle(trial), siteId: 'a', cycles: 0, wear: 0, readyDay: 0 };
const order = { destinationId: 'c', payloadKg: 250 };

function strip(siteId: string, lonDeg: number, kg = 3000, light = false) {
  const queued = build(createSpaceport({ ...location, siteId, lonDeg }), farm, {
    type: 'runway', id: 'strip', xM: 500, zM: 0, farmId: 'farm', class: light ? 'light' : 'heavy',
  });
  const site = advanceSpaceport(queued, 60);
  return kg ? purchasePropellant(site, 'farm', 'jet-a', kg, 5000).site : site;
}

describe('Proven automated fleet routes', () => {
  const a = strip('a', 0);
  const b = strip('b', 5);
  const c = strip('c', 10, 0);
  const network = [a, b, c];

  it('requires a safe measured flight, suitable endpoints and proven payload', () => {
    expect(() => certifyFleetVehicle({ ...trial, landedSafely: false })).toThrow(/Unproven/);
    expect(() => certifyFleetVehicle({ ...trial, flightDurationSec: 0 })).toThrow();
    expect(() => planAndStepAutomatedRoute(network, frame, { ...order, payloadKg: 501 })).toThrow(/Payload/);
    expect(() => planAndStepAutomatedRoute([a, b, strip('c', 10, 0, true)], frame, order)).toThrow(/runway/);
    expect(() => planAndStepAutomatedRoute([strip('a', 0, 500, true), b, c], frame, order)).toThrow(/runway/);
  });

  it('refuels on every hop and advances the network through flight and maintenance', () => {
    const route = planAndStepAutomatedRoute([a, strip('dry', 5, 0), b, c], frame, order);
    expect(route.legs.map(l => l.to)).toEqual(['b', 'c']);
    expect(route.legs[0]!.distanceKm).toBeCloseTo(555.975, 3);
    expect(route.elapsedSec).toBeCloseTo(2 * route.legs[0]!.distanceKm * 1000 / 200 + 21600);
    expect(route.sites.every(s => s.day === route.arrivalDay)).toBe(true);
    expect(route.sites[0]!.farms.farm!['jet-a']).toBeCloseTo(3000 - route.fuelBurnKg / 2);
    expect(route.sites[2]!.farms.farm!['jet-a']).toBeCloseTo(3000 - route.fuelBurnKg / 2);
    expect(route.sites[3]!.cargoKg).toBe(250);
    expect(route.airframe.cycles).toBe(2);
    expect(route.airframe.wear).toBeGreaterThan(0);
    expect(route.airframe.readyDay).toBeCloseTo(route.arrivalDay + 0.25);
    expect(a.farms.farm!['jet-a']).toBe(3000);
  });

  it('rejects dry departure, dry stop and impossible gaps atomically', () => {
    for (const sites of [[strip('a', 0, 0), b, c], [a, strip('b', 5, 0), c], [a, c]]) {
      expect(() => planAndStepAutomatedRoute(sites, frame, order)).toThrow(/range.*fuel/);
    }
    expect(a.farms.farm!['jet-a']).toBe(3000);
    expect(c.cargoKg).toBe(0);
  });

  it('rewards an actual faster and more efficient test with a direct flight', () => {
    const vehicle = certifyFleetVehicle({ ...trial, blueprintId: 'courier-b', distanceKm: 1200,
      flightDurationSec: 4000, fuelBurnKg: 1100 });
    const before = planAndStepAutomatedRoute(network, frame, order);
    const after = planAndStepAutomatedRoute(network, { ...frame, vehicle }, order);
    expect(after.legs).toHaveLength(1);
    expect(after.elapsedSec).toBeLessThan(before.elapsedSec);
    expect(after.fuelCost).toBeLessThan(before.fuelCost);
  });

  it('crosses the date line, flags poor heritage and separates delivered fuel from burn', () => {
    const sites = [strip('a', 179), strip('c', -179, 0)];
    const vehicle = certifyFleetVehicle({ ...trial, successfulFlights: 8 });
    const result = planAndStepAutomatedRoute(sites, { ...frame, vehicle }, { ...order, fluid: 'jet-a' });
    expect(result.legs[0]!.distanceKm).toBeCloseTo(222.39, 2);
    expect(result.legs[0]!.anomaly).toBe('inspection-required');
    expect(result.airframe.readyDay).toBeCloseTo(result.arrivalDay + 1.25);
    expect(result.sites[0]!.farms.farm!['jet-a']).toBeCloseTo(3000 - result.fuelBurnKg - 250);
    expect(result.sites[1]!.farms.farm!['jet-a']).toBe(250);
  });

  it('rejects a full receiving tank without charging the departure farm', () => {
    const full = purchasePropellant(c, 'farm', 'jet-a', 10000, 10000).site;
    expect(() => planAndStepAutomatedRoute([a, b, full], frame, { ...order, fluid: 'jet-a' }))
      .toThrow(/receiving tank/);
    expect(a.farms.farm!['jet-a']).toBe(3000);
    expect(full.farms.farm!['jet-a']).toBe(10000);
  });

  it('limits lunar flights to proven transfers and burns both constituents from real tanks', () => {
    const vehicle = certifyFleetVehicle({ ...trial, kind: 'lunar-ferry', originId: 'a', destinationId: 'c',
      deltaVMS: 6000, surface: 'launch-pad', propellant: 'kerolox', flightDurationSec: 86400 });
    const origin = advanceSpaceport(build(createSpaceport({ ...location, siteId: 'a' }), farm, pad), 60);
    const moon = advanceSpaceport(build(createSpaceport({ ...location, siteId: 'c', bodyId: 'moon' }), farm, pad), 60);
    const oxygen = purchasePropellant(origin, 'farm', 'lox', 3000, 5000).site;
    const full = purchasePropellant(oxygen, 'farm', 'rp-1', 1000, 5000).site;
    const fly = (deltaVMS: number) => planAndStepAutomatedRoute([full, moon], { ...frame, vehicle },
      { ...order, fluid: 'lox', deltaVMS });
    expect(() => fly(6001)).toThrow(/envelope/);
    const result = fly(5900);
    const fuel = 1000 / (1 + PROPELLANTS.kerolox.mixtureRatio);
    expect(result.sites[0]!.farms.farm!['rp-1']).toBeCloseTo(1000 - fuel);
    expect(result.sites[0]!.farms.farm!.lox).toBeCloseTo((3000 - 250 - (1000 - fuel)) * 0.997);
    expect(result.sites[1]!.farms.farm!.lox).toBe(250);
    expect(result.elapsedSec).toBeCloseTo(86400);
  });
});
