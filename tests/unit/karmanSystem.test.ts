import { describe, expect, it } from 'vitest';
import { EARTH_BODY, STANDARD_GRAVITY_MS2 } from '../../src/data/worlds.ts';
import {
  HIDDEN_PHYSICS_BANDS, WORLD_PACKS, applySystemSeed, bodyMassKg, orbitalPeriodSec, packBody,
  surfaceGravityMS2, type HiddenPhysics, type PackBody, type WorldPack,
} from '../../src/data/karmanSystem.ts';

const PACKS = Object.values(WORLD_PACKS);
const UNCHARTED = WORLD_PACKS['karman-uncharted'];

function hillRadiusM(pack: WorldPack, body: PackBody): number {
  const parent = packBody(pack, body.parentId!);
  return body.orbit!.semiMajorAxisM * (body.muM3S2 / (3 * parent.muM3S2)) ** (1 / 3);
}

function hiddenValues(hidden: HiddenPhysics): number[] {
  const air = hidden.air;
  return [
    ...(air ? [air.upperScaleHeightM, air.windShear.surfaceWindMS, air.windShear.jetPeakMS,
      air.windShear.jetAltitudeM, air.thermalHeatingFactor] : []),
    hidden.iceRichness, hidden.oreRichness,
  ];
}

describe.each(PACKS.map(pack => [pack.id, pack] as const))('World pack %s', (_id, pack) => {
  it('declares one root star, then each body after its parent, with unique ids', () => {
    const ids = pack.bodies.map(body => body.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(pack.bodies.filter(body => !body.parentId)).toHaveLength(1);
    pack.bodies.forEach((body, index) => {
      if (body.parentId) expect(ids.slice(0, index)).toContain(body.parentId);
      expect(Boolean(body.orbit)).toBe(Boolean(body.parentId));
    });
    expect(packBody(pack, pack.homeworldId).sites?.length).toBeGreaterThan(0);
  });

  it('gives every body positive mass, radius, gravity and a bound, clear orbit', () => {
    for (const body of pack.bodies) {
      expect(bodyMassKg(body), body.id).toBeGreaterThan(0);
      expect(body.radiusM, body.id).toBeGreaterThan(0);
      expect(surfaceGravityMS2(body), body.id).toBeGreaterThan(0);
      expect(Boolean(body.hidden.air), body.id).toBe(body.seaLevelPressurePa > 0);
      if (!body.orbit || !body.parentId) continue;
      const parent = packBody(pack, body.parentId);
      const { semiMajorAxisM: a, eccentricity: e } = body.orbit;
      expect(a, body.id).toBeGreaterThan(0);
      expect(e, body.id).toBeGreaterThanOrEqual(0);
      expect(e, body.id).toBeLessThan(1);
      expect(a * (1 - e), body.id).toBeGreaterThan(Math.max(parent.radiusM, parent.rings?.outerRadiusM ?? 0) + body.radiusM);
      expect(orbitalPeriodSec(pack, body), body.id).toBeGreaterThan(0);
      if (parent.parentId) expect(a * (1 + e), body.id).toBeLessThan(0.5 * hillRadiusM(pack, parent));
    }
  });
});

describe('Uncharted Karman System', () => {
  it('holds the handcrafted gravity and air signatures of its signature worlds', () => {
    const g = (id: string) => surfaceGravityMS2(packBody(UNCHARTED, id)) / STANDARD_GRAVITY_MS2;
    expect(g('aurelia')).toBeCloseTo(1.0, 1);
    expect(g('veridis')).toBeCloseTo(0.85, 2);
    expect(g('kestrel')).toBeCloseTo(0.42, 2);
    expect(packBody(UNCHARTED, 'aurelia').radiusM).toBe(EARTH_BODY.radiusM);
    expect(packBody(UNCHARTED, 'veridis').seaLevelPressurePa / 101_325).toBeCloseTo(2.4, 2);
    expect(packBody(UNCHARTED, 'kestrel').seaLevelPressurePa / 101_325).toBeCloseTo(0.03, 3);
    expect(UNCHARTED.bodies.filter(body => body.parentId === 'boreas').map(body => body.name).sort())
      .toEqual(['Pyre', 'Thule', 'Vela']);
  });
});

describe('Seeded hidden physics', () => {
  it('reproduces a seed exactly without touching the handcrafted pack', () => {
    const before = structuredClone(UNCHARTED);
    expect(applySystemSeed(UNCHARTED, 'career-7')).toEqual(applySystemSeed(UNCHARTED, 'career-7'));
    expect(UNCHARTED).toEqual(before);
  });

  it('shifts only hidden values, each within its declared band, and differently per seed', () => {
    const bands = HIDDEN_PHYSICS_BANDS;
    const airBands = [bands.upperScaleHeight, bands.windSpeed, bands.windSpeed, bands.jetAltitude, bands.thermalHeating];
    const seeds = Array.from({ length: 24 }, (_, i) => `seed-${i}`);
    const systems = seeds.map(seed => applySystemSeed(UNCHARTED, seed));
    for (const system of systems) {
      system.bodies.forEach((body, index) => {
        const base = UNCHARTED.bodies[index]!;
        const { hidden: _seeded, ...seededRest } = body;
        const { hidden: _base, ...baseRest } = base;
        expect(seededRest).toEqual(baseRest);
        const values = hiddenValues(body.hidden);
        const baseValues = hiddenValues(base.hidden);
        const valueBands = [...(base.hidden.air ? airBands : []), bands.richness, bands.richness];
        values.forEach((value, i) => {
          expect(Math.abs(value - baseValues[i]!), body.id).toBeLessThanOrEqual(valueBands[i]! * baseValues[i]! + 1e-12);
        });
        expect(body.hidden.iceRichness).toBeLessThanOrEqual(1);
      });
    }
    const aureliaScaleHeights = systems.map(system => packBody(system, 'aurelia').hidden.air!.upperScaleHeightM);
    const spread = Math.max(...aureliaScaleHeights) / Math.min(...aureliaScaleHeights);
    expect(new Set(aureliaScaleHeights).size).toBe(seeds.length);
    expect(spread).toBeGreaterThan(1.15);
    const vela = systems.map(system => hiddenValues(packBody(system, 'vela').hidden).join());
    expect(new Set(vela).size).toBe(seeds.length);
  });

  it('leaves the historical Real Solar System as measured', () => {
    const seeded = applySystemSeed(WORLD_PACKS['real-solar-system'], 'career-7');
    expect(seeded.bodies).toEqual(WORLD_PACKS['real-solar-system'].bodies);
  });
});
