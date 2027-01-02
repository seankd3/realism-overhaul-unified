import { describe, expect, it, vi } from 'vitest';
import { Mesh, Points, Scene } from 'three/webgpu';
import { stageCount } from '../../src/contracts/hardware.ts';
import { WORLD_PACKS, packBody, surfaceGravityMS2 } from '../../src/data/karmanSystem.ts';
import {
  CINDER_BODY,
  CINDER_CRATERS,
  CINDER_DESCENT_ENGINE,
  CINDER_LANDER_1,
  cinderElevationM,
  cinderTerrainNormal,
  computeLanderDeltaV,
} from '../../src/data/lunarCraft.ts';
import { EARTH_BODY, MOON_BODY } from '../../src/data/worlds.ts';
import { LunarDescentSim, planLunarTransfer } from '../../src/sim/lunarTransfer.ts';
import { CinderSurfaceScene, createCinderSurfaceScene } from '../../src/world/cinderSurface.ts';

describe('Cinder lunar craft, terrain, transfer planner & powered descent', () => {
  it('defines CINDER_BODY from Karman Uncharted and CINDER_LANDER_1 with > 3,800 m/s honest Delta-V', () => {
    const rawCinder = packBody(WORLD_PACKS['karman-uncharted'], 'cinder');
    expect(CINDER_BODY.radiusM).toBe(rawCinder.radiusM);
    expect(CINDER_BODY.muM3S2).toBe(rawCinder.muM3S2);
    expect(CINDER_BODY.atmosphereHeightM).toBe(0);
    expect(CINDER_BODY.surfaceGravityMS2).toBeCloseTo(surfaceGravityMS2(rawCinder), 9);
    expect(CINDER_BODY.referenceMoonRadiusM).toBe(MOON_BODY.radiusM);
    expect(CINDER_BODY.referenceMoonMuM3S2).toBe(MOON_BODY.muM3S2);

    expect(stageCount(CINDER_LANDER_1)).toBe(2);
    const dv = computeLanderDeltaV(CINDER_LANDER_1);
    expect(dv.wetMassKg).toBeGreaterThan(10_000);
    expect(dv.descentDeltaVMS).toBeGreaterThan(2_200);
    expect(dv.ascentDeltaVMS).toBeGreaterThan(2_000);
    expect(dv.totalDeltaVMS).toBeGreaterThan(3_800);
    expect(CINDER_DESCENT_ENGINE.minThrottle).toBeLessThanOrEqual(0.15);
    expect(dv.touchdownHoverThrottle).toBeGreaterThan(CINDER_DESCENT_ENGINE.minThrottle);
    expect(dv.initialCinderTwr).toBeGreaterThan(1.5);
  });

  it('produces a deterministic cratered heightfield with a gentle landing basin and raised rims', () => {
    const center = cinderElevationM(0, 0);
    expect(Number.isFinite(center)).toBe(true);
    expect(cinderElevationM(0, 0)).toBe(center);

    // Gentle slope inside the landing basin near (0, 0)
    const [ne, nn, nu] = cinderTerrainNormal(0, 0);
    expect(Math.hypot(ne, nn, nu)).toBeCloseTo(1, 6);
    expect(nu).toBeGreaterThan(0.998);

    // Major craters have deep bowls and raised ejecta rims
    const primaryCrater = CINDER_CRATERS[0]!;
    const bowlElev = cinderElevationM(primaryCrater.eastM, primaryCrater.northM);
    const rimElev = cinderElevationM(primaryCrater.eastM + primaryCrater.radiusM, primaryCrater.northM);
    expect(rimElev - bowlElev).toBeGreaterThan(primaryCrater.depthM * 0.7);
  });

  it('plans realistic 64-bit patched-conic Trans-Lunar Transfers for both Moon and Cinder', () => {
    const earthMoon = planLunarTransfer(
      200_000,
      100_000,
      EARTH_BODY.muM3S2,
      MOON_BODY.orbitRelativeToEarth!.semiMajorAxisM,
      MOON_BODY.muM3S2,
      MOON_BODY.radiusM,
    );
    expect(earthMoon.tliDeltaVMS).toBeGreaterThan(3_000);
    expect(earthMoon.tliDeltaVMS).toBeLessThan(3_200);
    expect(earthMoon.transferTimeDays).toBeGreaterThan(3.5);
    expect(earthMoon.transferTimeDays).toBeLessThan(5.2);
    expect(earthMoon.loiDeltaVMS).toBeGreaterThan(750);
    expect(earthMoon.loiDeltaVMS).toBeLessThan(950);
    expect(earthMoon.phaseAngleDeg).toBeGreaterThan(95);
    expect(earthMoon.phaseAngleDeg).toBeLessThan(135);
    expect(earthMoon.transferOrbit.apoapsisAltM).toBeCloseTo(
      MOON_BODY.orbitRelativeToEarth!.semiMajorAxisM - EARTH_BODY.radiusM,
      -2,
    );

    const aureliaCinder = planLunarTransfer(
      200_000,
      50_000,
      CINDER_BODY.homeworldMuM3S2,
      CINDER_BODY.orbitDistanceM,
      CINDER_BODY.muM3S2,
      CINDER_BODY.radiusM,
    );
    expect(aureliaCinder.tliDeltaVMS).toBeGreaterThan(3_000);
    expect(aureliaCinder.tliDeltaVMS).toBeLessThan(3_200);
    expect(aureliaCinder.transferTimeDays).toBeGreaterThan(3.0);
    expect(aureliaCinder.transferTimeDays).toBeLessThan(5.0);
    expect(aureliaCinder.loiDeltaVMS).toBeGreaterThan(750);
    expect(aureliaCinder.loiDeltaVMS).toBeLessThan(950);
    expect(aureliaCinder.arrivalOrbit.eccentricity).toBeGreaterThan(1);
  });

  it('flies CINDER_LANDER_1 at 100 Hz from 50 km Cinder orbit to a verified soft touchdown', () => {
    const sim = new LunarDescentSim({ initialOrbitAltM: 50_000 });
    const start = sim.getSnapshot();
    expect(start.altitudeM).toBeCloseTo(50_000, 3);
    expect(start.orbitalElements.eccentricity).toBeLessThan(1e-4);
    expect(start.orbitalSpeedMS).toBeGreaterThan(1_600);
    expect(start.orbitalSpeedMS).toBeLessThan(1_680);
    expect(start.ambientPressurePa).toBe(0);

    const final = sim.runToTouchdown(6_000, 0.01);
    const phases = sim.getPhaseHistory();

    expect(phases).toContain('deorbit');
    expect(phases).toContain('coast');
    expect(phases).toContain('braking');
    expect(phases).toContain('approach');
    expect(phases).toContain('terminal');
    expect(phases[phases.length - 1]).toBe('landed');

    expect(final.descentPhase).toBe('landed');
    expect(final.phase).toBe('landed');
    expect(final.onGround).toBe(true);
    expect(final.touchdownVerticalSpeedMS).not.toBeNull();
    expect(final.touchdownHorizontalSpeedMS).not.toBeNull();
    expect(Math.abs(final.touchdownVerticalSpeedMS!)).toBeLessThan(3.0);
    expect(final.touchdownHorizontalSpeedMS!).toBeLessThan(1.5);
    expect(final.aglM).toBe(0);
    expect(final.altitudeM).toBeCloseTo(cinderElevationM(final.eastM, final.northM), 9);
    expect(final.altitudeM - cinderElevationM(final.eastM, final.northM)).toBe(0);
    expect(final.propellantKg).toBeGreaterThan(500);
    expect(final.deltaVUsedMS).toBeGreaterThan(1_600);
    expect(final.deltaVUsedMS).toBeLessThan(2_400);

    // Every numeric telemetry channel must remain finite
    expect(Number.isFinite(final.simTimeSec)).toBe(true);
    expect(Array.from(final.posEciM).every(Number.isFinite)).toBe(true);
    expect(Array.from(final.velEciMS).every(Number.isFinite)).toBe(true);
    expect(Array.from(final.quatEci).every(Number.isFinite)).toBe(true);
    expect(Array.from(final.quatLocalEnu).every(Number.isFinite)).toBe(true);
  });

  it('also lands softly from 50 km orbit around MOON_BODY (1.62 m/s² gravity)', () => {
    const sim = new LunarDescentSim({ initialOrbitAltM: 50_000, body: MOON_BODY });
    const start = sim.getSnapshot();
    expect(start.orbitalSpeedMS).toBeCloseTo(1_656.54, 1);

    const final = sim.runToTouchdown(6_500, 0.01);
    expect(final.descentPhase).toBe('landed');
    expect(Math.abs(final.touchdownVerticalSpeedMS!)).toBeLessThan(3.0);
    expect(final.touchdownHorizontalSpeedMS!).toBeLessThan(1.5);
    expect(final.aglM).toBe(0);
    expect(final.propellantKg).toBeGreaterThan(500);
  });

  it('builds a zero-NaN 3D CinderSurfaceScene matching cinderElevationM and disposes cleanly', () => {
    const parent = new Scene();
    const surface = createCinderSurfaceScene({ halfExtentM: 1_200, gridSegments: 64 });
    expect(surface).toBeInstanceOf(CinderSurfaceScene);
    parent.add(surface);
    surface.update(12, -8);

    // Verify zero NaNs across every mesh & starfield geometry and WebGPU/WebGL2 material compatibility
    let meshCount = 0;
    surface.traverse(obj => {
      if (obj instanceof Mesh || obj instanceof Points) {
        meshCount++;
        const pos = obj.geometry.getAttribute('position');
        expect(pos.count).toBeGreaterThan(0);
        for (let i = 0; i < pos.array.length; i++) {
          expect(Number.isFinite(pos.array[i]!)).toBe(true);
        }
        expect('isNodeMaterial' in obj.material).toBe(false);
      }
    });
    expect(meshCount).toBeGreaterThanOrEqual(5);

    // Verify crater terrain vertices match cinderElevationM(eastM, northM) across sampled points
    const posAttr = surface.terrain.geometry.getAttribute('position');
    const step = Math.max(1, Math.floor(posAttr.count / 120));
    for (let i = 0; i < posAttr.count; i += step) {
      const eastM = posAttr.getX(i);
      const yM = posAttr.getY(i);
      const northM = -posAttr.getZ(i);
      expect(yM).toBeCloseTo(cinderElevationM(eastM, northM), 4);
    }

    // Low-angle harsh sunlight and Aurelia above the lunar horizon
    expect(surface.sunDirection.y).toBeGreaterThan(0.05);
    expect(surface.sunDirection.y).toBeLessThan(0.35);
    expect(surface.aurelia.position.y).toBeGreaterThan(500);

    // Clean disposal of owned geometries, materials, and textures
    const terrainGeoSpy = vi.spyOn(surface.terrain.geometry, 'dispose');
    const terrainMatSpy = vi.spyOn(surface.terrain.material, 'dispose');
    const starGeoSpy = vi.spyOn(surface.starfield.geometry, 'dispose');
    const mapTexSpy = vi.spyOn(surface.terrain.material.map!, 'dispose');

    surface.dispose();
    expect(surface.parent).toBeNull();
    expect(surface.children).toHaveLength(0);
    expect(terrainGeoSpy).toHaveBeenCalledOnce();
    expect(terrainMatSpy).toHaveBeenCalledOnce();
    expect(starGeoSpy).toHaveBeenCalledOnce();
    expect(mapTexSpy).toHaveBeenCalledOnce();
  });
});
