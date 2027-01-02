import { describe, expect, it } from 'vitest';
import { formatSceneRoute, parseSceneRoute } from '../../src/contracts/scenes.ts';
import {
  SOUNDING_0,
  SOUNDING_ROCKET_ENGINE,
  summarizeBlueprintMass,
  XPLANE_JET_ENGINE,
} from '../../src/data/craft.ts';
import { STANDARD_GRAVITY_MS2 } from '../../src/data/worlds.ts';
import { evaluateEngine, SimWorld, WorldQuery } from '../../src/sim/index.ts';

describe('Propulsion, Headless Flight & SceneRoute', () => {
  it('matches Tsiolkovsky ideal rocket equation delta-V within 1% in vacuum', () => {
    const { dryMassKg, propellantCapacityKg, wetMassKg } = summarizeBlueprintMass(SOUNDING_0);
    const expectedDeltaV =
      SOUNDING_ROCKET_ENGINE.ispVacS * STANDARD_GRAVITY_MS2 * Math.log(wetMassKg / dryMassKg);

    let propKg = propellantCapacityKg;
    let velocityMS = 0;
    const dt = 0.01;

    while (propKg > 1e-6) {
      const out = evaluateEngine(SOUNDING_ROCKET_ENGINE, {
        throttle: 1.0,
        ambientPressurePa: 0,
        airDensityKgM3: 0,
        mach: 0,
        altitudeM: 200_000,
        propellantAvailableKg: propKg,
      });
      const stepDt = Math.min(dt, propKg / out.massFlowKgS);
      const midMass = dryMassKg + propKg - 0.5 * out.massFlowKgS * stepDt;
      velocityMS += (out.thrustN / midMass) * stepDt;
      propKg -= out.massFlowKgS * stepDt;
    }

    const relErr = Math.abs(velocityMS - expectedDeltaV) / expectedDeltaV;
    expect(relErr).toBeLessThan(0.01);
  });

  it('models sea-level ambient pressure thrust and ISP loss accurately for rockets', () => {
    const vac = evaluateEngine(SOUNDING_ROCKET_ENGINE, {
      throttle: 1.0,
      ambientPressurePa: 0,
      airDensityKgM3: 0,
      mach: 0,
      altitudeM: 200_000,
      propellantAvailableKg: 1000,
    });
    const sl = evaluateEngine(SOUNDING_ROCKET_ENGINE, {
      throttle: 1.0,
      ambientPressurePa: 101_325,
      airDensityKgM3: 1.225,
      mach: 0,
      altitudeM: 0,
      propellantAvailableKg: 1000,
    });

    expect(sl.thrustN).toBeCloseTo(SOUNDING_ROCKET_ENGINE.maxThrustSLN, 1);
    expect(sl.thrustN).toBeLessThan(vac.thrustN);
    expect(sl.massFlowKgS).toBeCloseTo(vac.massFlowKgS, 6);
    expect(sl.effectiveIspS).toBeLessThan(vac.effectiveIspS);
    expect(sl.effectiveIspS).toBeCloseTo(SOUNDING_ROCKET_ENGINE.ispSLS, 1);
  });

  it('scales jet thrust with altitude density, Mach ram recovery, and afterburner', () => {
    const world = new WorldQuery();
    const slAtmo = world.sampleAtmosphere('earth', 0);
    const hiAtmo = world.sampleAtmosphere('earth', 12_000);

    const drySL = evaluateEngine(XPLANE_JET_ENGINE, {
      throttle: 0.8,
      ambientPressurePa: slAtmo.pressurePa,
      airDensityKgM3: slAtmo.densityKgM3,
      mach: 0.3,
      altitudeM: 0,
      propellantAvailableKg: 1000,
    });
    const abSL = evaluateEngine(XPLANE_JET_ENGINE, {
      throttle: 1.0,
      ambientPressurePa: slAtmo.pressurePa,
      airDensityKgM3: slAtmo.densityKgM3,
      mach: 0.3,
      altitudeM: 0,
      propellantAvailableKg: 1000,
    });
    const abHigh = evaluateEngine(XPLANE_JET_ENGINE, {
      throttle: 1.0,
      ambientPressurePa: hiAtmo.pressurePa,
      airDensityKgM3: hiAtmo.densityKgM3,
      mach: 1.2,
      altitudeM: 12_000,
      propellantAvailableKg: 1000,
    });

    expect(abSL.afterburnerActive).toBe(true);
    expect(drySL.afterburnerActive).toBe(false);
    expect(abSL.thrustN).toBeGreaterThan(drySL.thrustN * 1.4);
    expect(abHigh.thrustN).toBeGreaterThan(0);
    expect(abHigh.thrustN).toBeLessThan(abSL.thrustN);
  });

  it('flies sounding-0 past the 100 km Karman line apogee in headless flight', () => {
    const sim = new SimWorld({ craftId: 'sounding-0', siteId: 'cape' });
    const padSnap = sim.getSnapshot();
    expect(padSnap.clampsAttached).toBe(true);
    expect(padSnap.phase).toBe('pad-clamped');

    sim.applyCommand({ throttle: 1.0, ignite: true, releaseClamps: true });

    // Simulate 260 s of powered ascent + ballistic coast
    let peakAltM = 0;
    let peakMach = 0;
    for (let i = 0; i < 2600; i++) {
      sim.step(0.1);
      const snap = sim.getSnapshot();
      if (snap.altitudeM > peakAltM) {
        peakAltM = snap.altitudeM;
      }
      if (snap.mach > peakMach) {
        peakMach = snap.mach;
      }
      if (i > 100 && snap.verticalSpeedMS < 0) {
        break;
      }
    }

    const finalSnap = sim.getSnapshot();
    expect(finalSnap.clampsAttached).toBe(false);
    expect(peakMach).toBeGreaterThan(3.0);
    expect(peakAltM).toBeGreaterThan(100_000);
  });

  it('rolls xplane-0 cleanly down the desert runway, generates net positive lift, and climbs', () => {
    const sim = new SimWorld({ craftId: 'xplane-0', siteId: 'desert' });
    const startSnap = sim.getSnapshot();
    expect(startSnap.onGround).toBe(true);
    expect(startSnap.phase).toBe('runway');

    // Accelerate down runway with afterburner
    sim.applyCommand({ throttle: 1.0, pitch: 0, gearDown: true, brakes: false });

    let minAglM = Number.POSITIVE_INFINITY;
    let maxNetPositiveLiftN = 0;
    let rotated = false;

    for (let i = 0; i < 600; i++) {
      const snap = sim.getSnapshot();
      if (snap.aglM < minAglM) {
        minAglM = snap.aglM;
      }

      // Rotate smoothly once above 105 m/s takeoff speed
      if (!rotated && snap.surfaceSpeedMS >= 105) {
        sim.applyCommand({ pitch: 0.45 });
        rotated = true;
      } else if (rotated && snap.aglM > 80) {
        sim.applyCommand({ pitch: 0.2, gearDown: false });
      }

      const weightN = snap.massKg * STANDARD_GRAVITY_MS2;
      if (snap.liftN - weightN > maxNetPositiveLiftN) {
        maxNetPositiveLiftN = snap.liftN - weightN;
      }

      sim.step(0.05);
    }

    const endSnap = sim.getSnapshot();
    expect(minAglM).toBeGreaterThanOrEqual(0);
    expect(rotated).toBe(true);
    expect(maxNetPositiveLiftN).toBeGreaterThan(0);
    expect(endSnap.onGround).toBe(false);
    expect(endSnap.aglM).toBeGreaterThan(500);
  });

  it('parses and formats SceneRoute URLs deterministically', () => {
    expect(parseSceneRoute('')).toEqual({
      scene: 'flight',
      site: 'desert',
      craft: 'xplane-0',
      time: 'day',
      autostart: false,
    });

    const capeRoute = parseSceneRoute('?scene=flight&craft=sounding-0&autostart=1&time=twilight');
    expect(capeRoute).toEqual({
      scene: 'flight',
      site: 'cape',
      craft: 'sounding-0',
      time: 'twilight',
      autostart: true,
    });

    expect(parseSceneRoute(formatSceneRoute(capeRoute))).toEqual(capeRoute);

    const galleryRoute = parseSceneRoute('?scene=gallery&time=twilight');
    expect(galleryRoute.scene).toBe('gallery');
    expect(galleryRoute.time).toBe('twilight');

    // Invalid params safely fall back to valid defaults
    expect(parseSceneRoute('?scene=bogus&site=mars&craft=ufo&time=midnight&autostart=nope')).toEqual({
      scene: 'flight',
      site: 'desert',
      craft: 'xplane-0',
      time: 'day',
      autostart: false,
    });
  });

  it('evaluates US1976 atmosphere accurately from sea level to 140 km', () => {
    const world = new WorldQuery();
    const sl = world.sampleAtmosphere('earth', 0);
    const strat = world.sampleAtmosphere('earth', 20_000);
    const below86 = world.sampleAtmosphere('earth', 85_999);
    const above86 = world.sampleAtmosphere('earth', 86_001);
    const karman = world.sampleAtmosphere('earth', 100_000);
    const space = world.sampleAtmosphere('earth', 140_000);

    expect(sl.pressurePa).toBeCloseTo(101_325, 0);
    expect(sl.densityKgM3).toBeCloseTo(1.225, 2);
    expect(sl.speedOfSoundMS).toBeCloseTo(340.3, 1);
    expect(strat.pressurePa).toBeLessThan(sl.pressurePa * 0.1);
    expect(Math.abs(above86.pressurePa - below86.pressurePa) / below86.pressurePa).toBeLessThan(0.02);
    expect(karman.densityKgM3).toBeGreaterThan(1e-7);
    expect(karman.densityKgM3).toBeLessThan(1e-5);
    expect(space.densityKgM3).toBe(0);
    expect(space.pressurePa).toBe(0);
  });
});
