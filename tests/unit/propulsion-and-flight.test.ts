import { describe, expect, it } from 'vitest';
import { formatSceneRoute, parseSceneRoute } from '../../src/contracts/scenes.ts';
import {
  SOUNDING_0,
  SOUNDING_ROCKET_ENGINE,
  summarizeBlueprintMass,
  XPLANE_JET_ENGINE,
} from '../../src/data/craft.ts';
import { PAD_DECK_M, STANDARD_GRAVITY_MS2 } from '../../src/data/worlds.ts';
import { composeQuat, evaluateEngine, FlightSession, SimWorld, WorldQuery } from '../../src/sim/index.ts';

describe('Propulsion, Headless Flight & SceneRoute', () => {
  it('matches Tsiolkovsky ideal rocket equation delta-V within 1% in vacuum', () => {
    const { dryMassKg, propellantCapacityKg, wetMassKg } = summarizeBlueprintMass(SOUNDING_0);
    const expectedDeltaV =
      SOUNDING_ROCKET_ENGINE.ispVacS * STANDARD_GRAVITY_MS2 * Math.log(wetMassKg / dryMassKg);

    class Vacuum extends WorldQuery {
      override computeGravityAccel(): [number, number, number] { return [0, 0, 0]; }
      override sampleAtmosphere() { return super.sampleAtmosphere('earth', 200_000); }
    }
    const sim = new SimWorld({ craftId: 'sounding-0', worldQuery: new Vacuum() });
    const initial = sim.getSnapshot();
    sim.applyCommand({ stage: true });
    const flow = SOUNDING_ROCKET_ENGINE.maxThrustVacN / (SOUNDING_ROCKET_ENGINE.ispVacS * STANDARD_GRAVITY_MS2);
    const fullTicks = Math.floor(propellantCapacityKg / (0.02 * flow));
    for (let i = 0; i < fullTicks; i++) sim.step(0.02);
    const remaining = sim.getSnapshot().propellantKg;
    sim.step(0.02);
    const end = sim.getSnapshot();
    expect(end.propellantKg).toBe(0);
    expect(end.thrustN * 0.02).toBeCloseTo(remaining / flow * SOUNDING_ROCKET_ENGINE.maxThrustVacN, 6);
    const velocityMS = Math.hypot(...end.velEciMS.map((v, i) => v - initial.velEciMS[i]!));
    expect(Math.abs(velocityMS / expectedDeltaV - 1)).toBeLessThan(0.01);
    sim.step(0.02);
    expect(sim.getSnapshot().thrustN).toBe(0);

    sim.step(200 - sim.getSnapshot().simTimeSec);
    const coast = sim.getSnapshot();
    sim.step(100);
    const final = sim.getSnapshot();
    const chord = Math.hypot(...final.quatEci.map((v, i) => v - coast.quatEci[i]!));
    expect(4 * Math.asin(chord / 2) * 180 / Math.PI).toBeLessThan(1e-6);
    expect(final.quatLocalEnu).not.toEqual(coast.quatLocalEnu);
  });

  it('preserves the physical angular rate through the real 200–300 s vacuum coast', () => {
    const sim = new SimWorld({ craftId: 'sounding-0' });
    sim.applyCommand({ stage: true });
    sim.step(200);
    const coast = sim.getSnapshot();
    expect(coast.ambientPressurePa).toBe(0);
    // The axisymmetric rocket carries a small pitch/yaw rate out of the air.
    // Compare against torque-free rotation, separately from the zero-spin test.
    const q = coast.quatEci, w = coast.omegaBodyRadS;
    expect(Math.abs(w[2]!)).toBeLessThan(1e-9);
    const speed = Math.hypot(...w), halfAngle = speed * 100 / 2;
    const scale = Math.sin(halfAngle) / speed;
    const expected = composeQuat([q[0]!, q[1]!, q[2]!, q[3]!],
      [w[0]! * scale, w[1]! * scale, w[2]! * scale, Math.cos(halfAngle)]);
    sim.step(100);
    const final = sim.getSnapshot();
    const chord = Math.hypot(...final.quatEci.map((v, i) => v - expected[i]!));
    expect(4 * Math.asin(chord / 2) * 180 / Math.PI).toBeLessThan(1e-6);
  });

  it('holds the nozzle above the deck and consumes a single burn on release', () => {
    const sim = new SimWorld({ craftId: 'sounding-0' });
    const initial = sim.getSnapshot();
    const part = SOUNDING_0.parts.find(p => p.engine)!;
    expect(initial.aglM + part.offsetBodyM[2] - part.lengthM / 2).toBeGreaterThan(PAD_DECK_M);
    sim.applyCommand({ throttle: 1, ignite: true, releaseClamps: true });
    sim.step(0.02);
    const snap = sim.getSnapshot();
    const flow = SOUNDING_ROCKET_ENGINE.maxThrustVacN / (SOUNDING_ROCKET_ENGINE.ispVacS * STANDARD_GRAVITY_MS2);
    expect(snap.clampsAttached).toBe(false);
    expect(initial.propellantKg - snap.propellantKg).toBeCloseTo(0.02 * flow, 10);
    sim.applyCommand({ reset: true });
    expect(sim.getSnapshot()).toEqual(initial);
  });

  it.each([false, true])('stays parked for 60 seconds without hops (brakes %s)', brakes => {
    const sim = new SimWorld({ craftId: 'xplane-0' });
    sim.applyCommand({ brakes });
    let airborne = 0, drift = 0;
    for (let i = 0; i < 3000; i++) {
      sim.step(0.02);
      const s = sim.getSnapshot();
      if (!s.onGround || s.phase !== 'runway') airborne++;
      drift = Math.max(drift, Math.hypot(s.positionSiteEnuM[0]!, s.positionSiteEnuM[1]!));
    }
    expect(airborne).toBe(0);
    expect(drift).toBeLessThan(0.01);
  });

  it('runs identical scripted flights at different display rates', () => {
    for (const craft of ['xplane-0', 'sounding-0'] as const) {
      const route = parseSceneRoute('?craft=' + craft + '&autostart=1');
      const slow = new FlightSession(route), fast = new FlightSession(route);
      const duration = craft === 'xplane-0' ? 45 : 101;
      for (let i = 0; i < duration * 30; i++) slow.advance(1 / 30);
      for (let i = 0; i < duration * 144; i++) fast.advance(1 / 144);
      expect(slow.snapshot).toEqual(fast.snapshot);
      expect(slow.snapshot.aglM).toBeGreaterThan(craft === 'xplane-0' ? 500 : 100000);
      expect(slow.snapshot.verticalSpeedMS).toBeGreaterThan(0);
      if (craft === 'xplane-0') {
        expect(slow.snapshot.mach).toBeGreaterThan(1);
        expect(slow.snapshot.liftN).toBeGreaterThan(0);
      }
    }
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
