import { describe, expect, it, vi } from 'vitest';
import { BoxGeometry, Mesh, MeshBasicMaterial, PerspectiveCamera, Scene, Sprite, Vector3 } from 'three/webgpu';
import { parseSceneRoute } from '../../src/contracts/scenes.ts';
import { EARTH_BODY, LAUNCH_SITES } from '../../src/data/worlds.ts';
import { SimWorld, WorldQuery } from '../../src/sim/index.ts';
import { enableWebGL } from '../../src/world/webgl.ts';
import { createWorldScene } from '../../src/world/index.ts';
import { atmosphereAt, sunDirection } from '../../src/world/atmosphere.ts';
import { relativePosition, siteTransform } from '../../src/world/earth.ts';
import { plumeExpansionRatio } from '../../src/world/plume.ts';
import { CapePadSite, DesertRunwaySite, PAD_DECK_M } from '../../src/world/sites.ts';

describe('Curved Earth and camera-relative coordinates', () => {
  it.each([100_000, 400_000])('preserves millimetres after GPU packing at %i m', altitude => {
    const base = EARTH_BODY.radiusM + altitude;
    const offset = [0.001, -0.007, 0.013];
    let reference: Float32Array | undefined;
    for (let step = 0; step < 64; step++) {
      const origin = new Float64Array([base + step / 32, -base + step / 16, base + step / 8]);
      const point = origin.map((v, i) => v + offset[i]!);
      const packed = new Float32Array(relativePosition(point, origin).toArray());
      // Initial ECI encoding rounds at ~1 nm. Changing the origin must introduce
      // exactly zero additional variation, even across a global f32 rounding boundary.
      reference ??= packed;
      expect(packed).toEqual(reference);
      expect(packed[0]).toBeCloseTo(0.001, 9);
      expect(packed[1]).toBeCloseTo(0.013, 9);
      expect(packed[2]).toBeCloseTo(0.007, 9);
    }
  });

  it('keeps the site and local tangent surface on the same sphere downrange', () => {
    const sim = new SimWorld({ craftId: 'xplane-0' });
    sim.applyCommand({ throttle: 1 });
    sim.step(24);
    const snap = sim.getSnapshot();
    const site = LAUNCH_SITES.desert;
    const { rotation, position } = siteTransform(site, snap);
    expect(position.x).toBeLessThan(-2000);
    const center = new Vector3(0, -EARTH_BODY.radiusM - site.elevationM, 0)
      .applyQuaternion(rotation).add(position);
    expect(center.x).toBeCloseTo(0, 6);
    expect(center.z).toBeCloseTo(0, 6);
    expect(center.y).toBeCloseTo(-EARTH_BODY.radiusM - snap.altitudeM, 6);
  });

  it.each(['desert', 'cape'] as const)('matches terrain vertices at fixed stations around %s', siteId => {
    const site = LAUNCH_SITES[siteId], R = EARTH_BODY.radiusM;
    const phi = site.latDeg * Math.PI / 180, lambda = site.lonDeg * Math.PI / 180;
    const route = parseSceneRoute('?site=' + siteId);
    const world = createWorldScene(new Scene(), route);
    const sim = new SimWorld({ craftId: route.craft });
    const query = new WorldQuery();
    const mesh = world.earth!.mesh;
    const vertices = mesh.geometry.getAttribute('position');
    const indices = [0];
    for (const range of [5000, 13000]) {
      const east = Math.sin(range / R);
      const index = Array.from({ length: vertices.count }, (_, i) => i)
        .find(i => Math.abs(vertices.getX(i) - east) < 1e-9 && vertices.getZ(i) === 0);
      expect(index).toBeDefined();
      indices.push(index!, index! + 48);
    }
    for (const seconds of [0, 20]) {
      sim.applyCommand({ stage: true });
      sim.step(seconds);
      const snap = sim.getSnapshot();
      world.updateWorld(snap, seconds);
      mesh.updateMatrixWorld();
      for (const i of indices) {
        const v = new Vector3().fromBufferAttribute(vertices, i);
        const radial = v.clone().add(new Vector3(0, 1, 0));
        const lat = Math.asin(radial.y * Math.sin(phi) - radial.z * Math.cos(phi));
        const lon = lambda + Math.atan2(radial.x, radial.y * Math.cos(phi) + radial.z * Math.sin(phi));
        const expected = query.sampleTerrain('earth', lat, lon).elevationM;
        const point = v.multiplyScalar(R + site.elevationM)
          .addScaledVector(radial, mesh.geometry.getAttribute('terrain').getX(i)).applyMatrix4(mesh.matrixWorld);
        point.y += R + snap.altitudeM;
        expect(point.length() - R).toBeCloseTo(expected, 3);
      }
    }
    world.dispose();
  });

  it('stores a continuous spherical cap with detail within one metre of the origin', () => {
    const world = createWorldScene(new Scene(), parseSceneRoute('?site=cape'));
    const geometry = world.earth!.mesh.geometry;
    const vertices = geometry.getAttribute('position');
    const delta = new Vector3().fromBufferAttribute(vertices, 1);
    expect(delta.x * EARTH_BODY.radiusM).toBeCloseTo(0.5, 6);
    expect(delta.y).toBeLessThan(0);
    for (let i = 0; i < vertices.count; i += 301) {
      delta.fromBufferAttribute(vertices, i);
      delta.y += 1;
      expect(delta.length()).toBeCloseTo(1, 6);
    }
    expect(vertices.getY(vertices.count - 1)).toBeCloseTo(-1);
    world.dispose();
  });
});

describe('Light and atmosphere', () => {
  it('lights the coast from the ocean with a low sun at twilight', () => {
    const day = sunDirection('day');
    const dusk = sunDirection('twilight');
    expect(day.length()).toBeCloseTo(1);
    expect(dusk.length()).toBeCloseTo(1);
    expect(day.x).toBeGreaterThan(0);
    expect(dusk.x).toBeGreaterThan(0);
    expect(day.y).toBeGreaterThan(0.5);
    expect(dusk.y).toBeGreaterThan(0);
    expect(dusk.y).toBeLessThan(0.1);
  });

  it('fades aerosols before blue sky, then reveals stars and a narrow tangent limb', () => {
    const low = atmosphereAt(6000);
    expect(low.mie).toBeLessThan(low.rayleigh);
    expect(atmosphereAt(35000).stars).toBe(0);
    const high = atmosphereAt(100000);
    expect(atmosphereAt(50000).stars).toBeGreaterThan(0);
    expect(atmosphereAt(50000).stars).toBeLessThan(high.stars);
    expect(high.stars).toBe(1);
    expect(high.rayleigh).toBeLessThan(0.00001);
    expect(high.limbWidth).toBeLessThan(low.limbWidth / 2);
    expect(Math.cos(Math.asin(high.horizonY))).toBeCloseTo(EARTH_BODY.radiusM / (EARTH_BODY.radiusM + 100000), 9);
  });
});

describe('Flight scene lifecycle', () => {
  it('widens continuously from sea level to vacuum and clamps outside physical pressure', () => {
    const ratios = [101325, 50000, 10000, 100, 0.1, 0].map(plumeExpansionRatio);
    expect(ratios[0]).toBe(1);
    for (let i = 1; i < ratios.length; i++) expect(ratios[i]).toBeGreaterThan(ratios[i - 1]!);
    expect(plumeExpansionRatio(200000)).toBe(1);
    expect(plumeExpansionRatio(-1)).toBe(plumeExpansionRatio(0));
    expect(plumeExpansionRatio(0)).toBeGreaterThan(6);
  });

  it('places the rocket over the trench, vents, releases the arm and expands under power', () => {
    const route = parseSceneRoute('?site=cape&time=twilight');
    const query = new WorldQuery();
    const sim = new SimWorld({ craftId: route.craft, worldQuery: query });
    const world = createWorldScene(new Scene(), route);
    const site = world.site;
    if (!(site instanceof CapePadSite)) throw new Error('Cape pad missing');
    world.updateWorld(sim.getSnapshot(), 0);
    const plume = world.plume!;
    expect(plume.visible).toBe(false);
    const nozzle = plume.getWorldPosition(new Vector3());
    expect(nozzle.y - site.position.y).toBeGreaterThan(PAD_DECK_M);
    expect(nozzle.x).toBeCloseTo(0);
    expect(nozzle.z).toBeCloseTo(0);
    const arm = site.umbilical.rotation.y;
    sim.applyCommand({ throttle: 1, ignite: true, releaseClamps: true });
    sim.step(0.5);
    world.updateWorld(sim.getSnapshot(), 0.5);
    expect(plume.visible).toBe(true);
    expect(site.umbilical.rotation.y).toBeGreaterThan(arm);
    expect(site.clamps.every(clamp => Math.abs(clamp.rotation.x) > 1)).toBe(true);
    const width = plume.scale.x;
    sim.step(55);
    world.updateWorld(sim.getSnapshot(), 0.1);
    expect(plume.scale.x).toBeGreaterThan(width * 2);
    sim.reset();
    world.updateWorld(sim.getSnapshot(), 0);
    expect(plume.visible).toBe(false);
    expect(site.umbilical.rotation.y).toBe(arm);
    world.dispose();
  });

  it('aligns gear to the desert runway and points the afterburner aft', () => {
    const route = parseSceneRoute('?site=desert');
    const world = createWorldScene(new Scene(), route);
    const sim = new SimWorld({ craftId: route.craft });
    world.updateWorld(sim.getSnapshot(), 0);
    expect(world.site).toBeInstanceOf(DesertRunwaySite);
    expect(world.site!.position.y).toBeCloseTo(-sim.getBlueprint().gearHeightM);
    expect(world.craftFrame.getWorldDirection(new Vector3()).x).toBeCloseTo(1);
    expect(world.plume!.getWorldPosition(new Vector3()).x).toBeLessThan(-6);
    sim.applyCommand({ throttle: 0.8 });
    sim.step(0.1);
    world.updateWorld(sim.getSnapshot(), 0.1);
    const dryLength = world.plume!.scale.z;
    sim.applyCommand({ throttle: 1 });
    sim.step(0.1);
    world.updateWorld(sim.getSnapshot(), 0.1);
    expect(world.plume!.scale.z).toBeGreaterThan(dryLength * 2);
    world.dispose();
  });

  it.each(['?site=desert', '?site=cape', '?scene=gallery'])('replaces TSL-only effects for WebGL2 %s', search => {
    const route = parseSceneRoute(search);
    const world = createWorldScene(new Scene(), route);
    const update = enableWebGL(world, route, new PerspectiveCamera());
    const snapshot = route.scene === 'gallery' ? null : new SimWorld({ craftId: route.craft }).getSnapshot();
    if (snapshot) world.updateWorld(snapshot, 0);
    update(snapshot);
    world.root.traverse(node => {
      if (node instanceof Mesh || node instanceof Sprite) {
        expect('isNodeMaterial' in node.material).toBe(false);
      }
    });
    world.dispose();
  });

  it('keeps gallery lighting free of terrain and releases only world-owned resources', () => {
    const scene = new Scene();
    const gallery = createWorldScene(scene, parseSceneRoute('?scene=gallery'));
    expect(gallery.atmosphere.sun.intensity).toBeGreaterThan(0);
    expect(gallery.earth).toBeUndefined();
    gallery.dispose();
    const world = createWorldScene(scene, parseSceneRoute('?site=cape'));
    const craft = new Mesh(new BoxGeometry(), new MeshBasicMaterial());
    world.craftFrame.add(craft);
    const disposeCraft = vi.spyOn(craft.geometry, 'dispose');
    const disposeEarth = vi.spyOn(world.earth!.mesh.geometry, 'dispose');
    world.dispose();
    expect(scene.children).toHaveLength(0);
    expect(disposeEarth).toHaveBeenCalledOnce();
    expect(disposeCraft).not.toHaveBeenCalled();
    expect(craft.parent).toBeNull();
  });
});
