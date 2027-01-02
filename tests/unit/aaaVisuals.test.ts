import { describe, expect, it, vi } from 'vitest';
import {
  Color, LinearFilter, LinearMipmapLinearFilter, Mesh, PerspectiveCamera, Points, PointsMaterial,
  Scene, ShaderMaterial,
} from 'three/webgpu';
import { parseSceneRoute } from '../../src/contracts/scenes.ts';
import { alienElevationM, kestrelElevationM, veridisElevationM } from '../../src/data/alienWorlds.ts';
import { CINDER_CRATERS, cinderElevationM } from '../../src/data/lunarCraft.ts';
import { HORIZON_HAZE_LINEAR, TERRAIN_SHADING, earthTerrain } from '../../src/data/terrain.ts';
import { EARTH_BODY, LAUNCH_SITES } from '../../src/data/worlds.ts';
import { SimWorld } from '../../src/sim/index.ts';
import { createAlienSurfaceScene } from '../../src/world/alienSurface.ts';
import { createCinderSurfaceScene } from '../../src/world/cinderSurface.ts';
import { macroCoastM, siteOffsetToLatLon } from '../../src/world/earth.ts';
import { createWorldScene } from '../../src/world/index.ts';
import { ReentryEffectsRig } from '../../src/world/reentryPlasma.ts';
import { enableWebGL } from '../../src/world/webgl.ts';

describe('Wave 12-1 AAA Planet Shaders (Earth TSL + WebGL2 parity)', () => {
  it('reconstructs exact spherical lat/lon and macro coastlines matching earthTerrain from 50 km to 2,000 km', () => {
    const site = LAUNCH_SITES.cape;
    const R = EARTH_BODY.radiusM;
    const phi = (site.latDeg * Math.PI) / 180;
    const lambda = (site.lonDeg * Math.PI) / 180;

    for (const arcM of [50_000, 140_000, 350_000, 900_000, 2_000_000]) {
      const angle = arcM / R;
      const radius = Math.sin(angle);
      const sag = -2 * Math.sin(angle / 2) ** 2;
      for (let k = 0; k < 8; k++) {
        const theta = (Math.PI * 2 * k) / 8;
        const sx = radius * Math.cos(theta);
        const sy = sag;
        const sz = -radius * Math.sin(theta);
        const { lat, lon } = siteOffsetToLatLon(site, sx, sy, sz);

        const expectedLat = Math.asin(Math.max(-1, Math.min(1, -sz * Math.cos(phi) + (1 + sy) * Math.sin(phi))));
        const expectedLon = lambda + Math.atan2(sx, (1 + sy) * Math.cos(phi) + sz * Math.sin(phi));
        expect(lat).toBeCloseTo(expectedLat, 10);
        expect(lon).toBeCloseTo(expectedLon, 10);

        const coast = macroCoastM(lat, lon);
        expect(Math.abs(coast)).toBeLessThanOrEqual(TERRAIN_SHADING.macroAmpM + 1e-9);
        if (arcM > TERRAIN_SHADING.siteFadeEndM && Math.abs(coast) > 1e-3) {
          const sample = earthTerrain(lat, lon);
          expect(coast > 0).toBe(sample.surfaceType === 'ocean');
        }
      }
    }
  });

  it.each(['?site=cape&time=day', '?site=cape&time=twilight', '?site=desert&time=twilight'])(
    'wires per-fragment coastlines, drifting clouds, sun glint & limb glow in WebGL2 parity for %s',
    search => {
      const route = parseSceneRoute(search);
      const world = createWorldScene(new Scene(), route);
      const updateWebGL = enableWebGL(world, route, new PerspectiveCamera());

      const mat = world.earth!.mesh.material;
      expect(mat).toBeInstanceOf(ShaderMaterial);
      const shader = mat as unknown as ShaderMaterial;
      expect(shader.fragmentShader).toContain('coastMacro');
      expect(shader.fragmentShader).toContain('cloudMask');
      expect(shader.fragmentShader).toContain('smoothstep(6000., 28000., d)');
      expect(shader.fragmentShader).toContain('glint');
      expect(shader.fragmentShader).toContain('limbBroad');
      expect(shader.fragmentShader).toContain('clamp(dot(viewer, normal), 0., 1.)');
      expect(shader.fragmentShader).toContain('pow(1. - ndotv, 4.)');
      expect(shader.uniforms.altitude).toBeDefined();
      expect(shader.uniforms.sunDir).toBeDefined();

      const hazeColor = shader.uniforms.haze!.value as Color;
      const [expR, expG, expB] = HORIZON_HAZE_LINEAR[route.time === 'twilight' ? 'twilight' : 'day'];
      expect(Math.abs(hazeColor.r - expR)).toBeLessThanOrEqual(1e-4);
      expect(Math.abs(hazeColor.g - expG)).toBeLessThanOrEqual(1e-4);
      expect(Math.abs(hazeColor.b - expB)).toBeLessThanOrEqual(1e-4);

      const snap = new SimWorld({ craftId: route.craft }).getSnapshot();
      const orbitalSnap = { ...snap, altitudeM: 320_000, simTimeSec: 420 };
      world.updateWorld(orbitalSnap, 0.05);
      updateWebGL(orbitalSnap);

      expect(shader.uniforms.altitude!.value).toBeGreaterThan(300_000);
      expect(shader.uniforms.air!.value).toBeLessThan(1e-6);
      expect(shader.uniforms.clock!.value).toBe(420);

      world.dispose();
    },
  );
});

describe('Wave 12-1 AAA High-Resolution Smooth Reentry Plasma & Trailing Embers', () => {
  it('builds high-res smooth bow-shock shells and animated trailing ember particles with clean disposal', () => {
    const scene = new Scene();
    const rig = new ReentryEffectsRig({ capsuleRadiusM: 1.95, capsuleLengthM: 3.4 });
    scene.add(rig);

    const plasmaMeshes: Mesh[] = [];
    rig.plasmaGroup.traverse(obj => {
      if (obj instanceof Mesh) plasmaMeshes.push(obj);
    });
    expect(plasmaMeshes).toHaveLength(3);
    for (const mesh of plasmaMeshes) {
      const pos = mesh.geometry.getAttribute('position');
      const col = mesh.geometry.getAttribute('color');
      expect(pos.count).toBeGreaterThanOrEqual(1_000);
      expect(col.count).toBe(pos.count);
      expect('isNodeMaterial' in mesh.material).toBe(false);
      expect(mesh.material).not.toBeInstanceOf(ShaderMaterial);
    }

    expect(rig.emberParticles).toBeInstanceOf(Points);
    expect(rig.emberParticles.material).toBeInstanceOf(PointsMaterial);
    expect(rig.emberParticles.frustumCulled).toBe(false);
    const emberPos = rig.emberParticles.geometry.getAttribute('position');
    const emberCol = rig.emberParticles.geometry.getAttribute('color');
    expect(emberPos.count).toBeGreaterThanOrEqual(48);

    rig.update({ heatFluxWM2: 0, mach: 22 }, 0.016);
    expect((rig.emberParticles.material as PointsMaterial).opacity).toBe(0);

    rig.update({ heatFluxWM2: 1_900_000, mach: 25 }, 0.1);
    const zBefore = emberPos.getZ(0);
    const colBefore = [emberCol.getX(0), emberCol.getY(0), emberCol.getZ(0)] as const;
    // Advance through multiple full ember wrap cycles (> 4 s) and verify live temperature color tracks u
    for (let step = 0; step < 24; step++) {
      rig.update({ heatFluxWM2: 1_900_000, mach: 25 }, 0.17);
    }
    const zAfter = emberPos.getZ(0);
    expect(zAfter).not.toBe(zBefore);
    expect((rig.emberParticles.material as PointsMaterial).opacity).toBeGreaterThan(0.5);

    const zStart = -0.1 * 1.95;
    const machBoost = 1 + 0.035 * 25;
    const wakeSpan = 3.4 * (4.6 + 1.8 * rig.plasmaIntensity) * machBoost;
    let hotCount = 0;
    let tailCount = 0;
    for (let i = 0; i < emberPos.count; i++) {
      const u = (emberPos.getZ(i) - zStart) / wakeSpan;
      const r = emberCol.getX(i), g = emberCol.getY(i), b = emberCol.getZ(i);
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      if (u < 0.25) {
        hotCount++;
        expect(r).toBeGreaterThan(0.8);
        expect(r).toBeGreaterThan(b);
        expect(lum).toBeGreaterThan(0.35);
      } else if (u > 0.85) {
        tailCount++;
        expect(b).toBeGreaterThanOrEqual(r);
        expect(lum).toBeLessThan(0.15);
        if (u > 0.95) expect(Math.max(r, g, b)).toBeLessThan(0.25);
      }
    }
    expect(hotCount).toBeGreaterThan(0);
    expect(tailCount).toBeGreaterThan(0);
    const colDelta = Math.hypot(
      emberCol.getX(0) - colBefore[0],
      emberCol.getY(0) - colBefore[1],
      emberCol.getZ(0) - colBefore[2],
    );
    expect(colDelta).toBeGreaterThan(0.05);

    const emberGeoSpy = vi.spyOn(rig.emberParticles.geometry, 'dispose');
    const emberMatSpy = vi.spyOn(rig.emberParticles.material as PointsMaterial, 'dispose');
    rig.dispose();
    expect(emberGeoSpy).toHaveBeenCalledOnce();
    expect(emberMatSpy).toHaveBeenCalledOnce();
  });
});

describe('Wave 12-1 AAA Planetary Surface Micro-Detail (Veridis, Kestrel, Cinder)', () => {
  it('adds Veridis shoreline reef/foam & ridge haze while preserving exact veridisElevationM parity', () => {
    const scene = new Scene();
    const veridis = createAlienSurfaceScene(scene, 'veridis');
    const pos = veridis.terrainMesh.geometry.getAttribute('position');
    const col = veridis.terrainMesh.geometry.getAttribute('color');

    let sawShoreFoam = false;
    let sawHighRidge = false;
    for (let i = 0; i < pos.count; i++) {
      const eastM = pos.getX(i);
      const yM = pos.getY(i);
      const northM = -pos.getZ(i);
      if (i % 41 === 0) {
        expect(Math.abs(yM - veridisElevationM(eastM, northM))).toBeLessThan(1e-3);
        expect(Math.abs(yM - alienElevationM('veridis', eastM, northM))).toBeLessThan(1e-3);
      }
      if (yM >= -0.5 && yM <= 2.5 && (Math.abs(eastM) > 1_450 || Math.abs(northM) > 200)) {
        if (col.getY(i) > 0.65 && col.getZ(i) > 0.55) sawShoreFoam = true;
      }
      if (yM > 450 && col.getX(i) > 0.25) sawHighRidge = true;
    }
    expect(sawShoreFoam).toBe(true);
    expect(sawHighRidge).toBe(true);
    veridis.dispose();
  });

  it('adds Kestrel geological sedimentary strata & twilight rim lighting while preserving shadow frustum and elevation parity', () => {
    const scene = new Scene();
    const kestrel = createAlienSurfaceScene(scene, 'kestrel');
    const pos = kestrel.terrainMesh.geometry.getAttribute('position');
    const col = kestrel.terrainMesh.geometry.getAttribute('color');

    let minWallR = 1;
    let maxWallR = 0;
    for (let i = 0; i < pos.count; i++) {
      const eastM = pos.getX(i);
      const yM = pos.getY(i);
      const northM = -pos.getZ(i);
      if (i % 41 === 0) {
        expect(Math.abs(yM - kestrelElevationM(eastM, northM))).toBeLessThan(1e-3);
      }
      if (yM > -2_200 && yM < 1_000) {
        const r = col.getX(i);
        if (r < minWallR) minWallR = r;
        if (r > maxWallR) maxWallR = r;
      }
    }
    // Distinct ochre / terracotta / dark iron-oxide strata bands along canyon walls.
    expect(maxWallR - minWallR).toBeGreaterThan(0.25);
    expect(kestrel.root.getObjectByName('kestrel-twilight-rim-light')).toBeDefined();

    const cam = kestrel.sunLight.shadow.camera;
    expect(cam.left).toBe(-160);
    expect(cam.right).toBe(160);
    expect(cam.top).toBe(160);
    expect(cam.bottom).toBe(-160);
    expect(cam.near).toBe(10);
    expect(cam.far).toBe(900);

    kestrel.dispose();
  });

  it('enhances Cinder crater-rim ejecta contrast & regolith bump grain with exact cinderElevationM parity', () => {
    const cinder = createCinderSurfaceScene({ halfExtentM: 1_200, gridSegments: 96 });
    const mat = cinder.terrain.material;
    expect(mat.bumpScale).toBeGreaterThan(0.45);
    expect(mat.map!.image.width).toBeGreaterThanOrEqual(256);
    expect(mat.bumpMap!.image.width).toBeGreaterThanOrEqual(256);
    for (const tex of [mat.map!, mat.bumpMap!]) {
      expect(tex.generateMipmaps).toBe(true);
      expect(tex.minFilter).toBe(LinearMipmapLinearFilter);
      expect(tex.magFilter).toBe(LinearFilter);
    }

    const pos = cinder.terrain.geometry.getAttribute('position');
    const col = cinder.terrain.geometry.getAttribute('color');
    const cr = CINDER_CRATERS[5]!; // Mid-range crater well inside 1,200 m half-extent

    let bowlSum = 0, bowlN = 0;
    let rimSum = 0, rimN = 0;
    for (let i = 0; i < pos.count; i++) {
      const eastM = pos.getX(i);
      const yM = pos.getY(i);
      const northM = -pos.getZ(i);
      if (i % 37 === 0) {
        expect(yM).toBeCloseTo(cinderElevationM(eastM, northM), 4);
      }
      const u = Math.hypot(eastM - cr.eastM, northM - cr.northM) / cr.radiusM;
      if (u < 0.45) { bowlSum += col.getX(i); bowlN++; }
      else if (u > 0.88 && u < 1.15) { rimSum += col.getX(i); rimN++; }
    }
    expect(bowlN).toBeGreaterThan(0);
    expect(rimN).toBeGreaterThan(0);
    expect(rimSum / rimN - bowlSum / bowlN).toBeGreaterThan(0.28);

    cinder.dispose();
  });
});
