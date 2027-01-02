import { describe, expect, it, vi } from 'vitest';
import {
  BoxGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  Quaternion,
  Scene,
  ShaderMaterial,
  Vector3,
} from 'three/webgpu';
import { WORLD_PACKS, packBody, surfaceGravityMS2 } from '../../src/data/karmanSystem.ts';
import {
  ALIEN_WORLD_IDS,
  KESTREL_CANYON_FLOOR_M,
  VERIDIS_ATOLL_ELEVATION_M,
  alienAtmosphereAt,
  alienElevationM,
  alienTerrainSample,
  getAlienWorldSpec,
  kestrelElevationM,
  veridisElevationM,
  type AlienWorldId,
} from '../../src/data/alienWorlds.ts';
import {
  KESTREL_BOULDER_COUNT,
  KESTREL_BOULDER_EMBED_FRACTION,
  createAlienSurfaceScene,
} from '../../src/world/alienSurface.ts';

const UNCHARTED = WORLD_PACKS['karman-uncharted'];

function assertNoNaNGeometry(mesh: Mesh) {
  for (const [name, attr] of Object.entries(mesh.geometry.attributes)) {
    const array = attr.array;
    for (let i = 0; i < array.length; i++) {
      expect(Number.isFinite(array[i]), `${mesh.name}.${name}[${i}]`).toBe(true);
    }
  }
}

describe('Alien world specs & single-source-of-truth atmosphere', () => {
  it.each(ALIEN_WORLD_IDS)('derives %s planetary constants directly from karmanSystem.ts', worldId => {
    const body = packBody(UNCHARTED, worldId);
    const spec = getAlienWorldSpec(worldId);

    expect(spec.body).toBe(body);
    expect(spec.surfaceGravityMS2).toBeCloseTo(surfaceGravityMS2(body), 12);
    expect(spec.upperScaleHeightM).toBe(body.hidden.air!.upperScaleHeightM);

    const seaLevel = alienAtmosphereAt(worldId, 0);
    expect(seaLevel.pressurePa).toBeCloseTo(body.seaLevelPressurePa, 9);
    expect(seaLevel.temperatureK).toBeCloseTo(body.seaLevelTempK, 9);
    expect(seaLevel.densityKgM3).toBeGreaterThan(0);
    expect(seaLevel.speedOfSoundMS).toBeGreaterThan(150);
  });

  it('gives Veridis a ~2.4 bar dense sky ideal for supersonic jets', () => {
    const body = packBody(UNCHARTED, 'veridis');
    const atmo0 = alienAtmosphereAt('veridis', 0);
    const atmo10k = alienAtmosphereAt('veridis', 10_000);

    expect(atmo0.pressurePa).toBe(body.seaLevelPressurePa);
    expect(atmo0.pressurePa / 101_325).toBeCloseTo(2.4, 2);
    expect(atmo0.densityKgM3).toBeGreaterThan(2.5);
    expect(atmo0.speedOfSoundMS).toBeGreaterThan(330);
    expect(atmo10k.densityKgM3).toBeGreaterThan(1.0);
    expect(atmo10k.pressurePa).toBeLessThan(atmo0.pressurePa);
  });

  it('gives Kestrel a ~0.03 bar CO2 datum sky with denser air inside the deep canyon floor', () => {
    const body = packBody(UNCHARTED, 'kestrel');
    const datum = alienAtmosphereAt('kestrel', 0);
    const canyonFloorAlt = kestrelElevationM(0, 0);
    const canyonFloor = alienAtmosphereAt('kestrel', canyonFloorAlt);
    const deepRift = alienAtmosphereAt('kestrel', -10_000);

    expect(datum.pressurePa).toBe(body.seaLevelPressurePa);
    expect(datum.pressurePa / 101_325).toBeCloseTo(0.03, 3);
    expect(datum.densityKgM3).toBeLessThan(0.1);
    expect(canyonFloorAlt).toBeLessThan(0);
    expect(canyonFloor.pressurePa).toBeGreaterThan(datum.pressurePa);
    expect(canyonFloor.densityKgM3).toBeGreaterThan(datum.densityKgM3);
    expect(canyonFloor.temperatureK).toBeGreaterThan(datum.temperatureK);
    expect(deepRift.pressurePa).toBeGreaterThan(canyonFloor.pressurePa * 1.8);
    expect(deepRift.densityKgM3).toBeGreaterThan(canyonFloor.densityKgM3 * 1.7);
  });

  it.each(ALIEN_WORLD_IDS)('maintains continuous, monotonic atmosphere into vacuum on %s', worldId => {
    const spec = getAlienWorldSpec(worldId);
    const belowTrop = alienAtmosphereAt(worldId, spec.tropopauseAltM - 1e-3);
    const atTrop = alienAtmosphereAt(worldId, spec.tropopauseAltM);
    const aboveTrop = alienAtmosphereAt(worldId, spec.tropopauseAltM + 1e-3);

    expect(Math.abs(belowTrop.pressurePa - atTrop.pressurePa) / atTrop.pressurePa).toBeLessThan(1e-6);
    expect(Math.abs(aboveTrop.pressurePa - atTrop.pressurePa) / atTrop.pressurePa).toBeLessThan(1e-6);
    expect(Math.abs(aboveTrop.densityKgM3 - atTrop.densityKgM3) / atTrop.densityKgM3).toBeLessThan(1e-6);
    expect(aboveTrop.temperatureK).toBeCloseTo(atTrop.temperatureK, 4);

    let prev = alienAtmosphereAt(worldId, -6_000);
    for (const alt of [-2_000, 0, 5_000, 15_000, 40_000, 90_000]) {
      const next = alienAtmosphereAt(worldId, alt);
      expect(next.pressurePa).toBeLessThan(prev.pressurePa);
      expect(next.densityKgM3).toBeLessThan(prev.densityKgM3);
      prev = next;
    }

    const vacuum = alienAtmosphereAt(worldId, spec.body.atmosphereHeightM);
    expect(vacuum.pressurePa).toBe(0);
    expect(vacuum.densityKgM3).toBe(0);
    expect(vacuum.speedOfSoundMS).toBe(0);
    expect(alienAtmosphereAt(worldId, Number.NaN).pressurePa).toBe(0);
  });
});

describe('Deterministic terrain elevation profiles', () => {
  it('sculpts a flat coastal atoll strip on Veridis surrounded by turquoise ocean and towering volcanic peaks', () => {
    expect(veridisElevationM(0, 0)).toBe(VERIDIS_ATOLL_ELEVATION_M);
    expect(veridisElevationM(1_200, 0)).toBe(VERIDIS_ATOLL_ELEVATION_M);
    expect(veridisElevationM(-1_200, 120)).toBe(VERIDIS_ATOLL_ELEVATION_M);
    expect(alienTerrainSample('veridis', 0, 0).surfaceType).toBe('runway');

    // Lagoon around the atoll drops beneath ocean surface y = 0.
    expect(veridisElevationM(0, 1_100)).toBeLessThan(0);
    expect(alienTerrainSample('veridis', 0, 1_100).surfaceType).toBe('ocean');

    // Towering volcanic islands / sea-stacks rise dramatically out of the sea.
    const peakNorthWest = veridisElevationM(-2_900, 2_600);
    const peakNorthEast = veridisElevationM(2_600, 2_350);
    const seaStackSouth = veridisElevationM(-550, -2_950);
    expect(peakNorthWest).toBeGreaterThan(700);
    expect(peakNorthEast).toBeGreaterThan(550);
    expect(seaStackSouth).toBeGreaterThan(350);
  });

  it('sculpts a broad level Kestrel canyon floor flanked by > 1,200 m stratified walls on both sides', () => {
    expect(kestrelElevationM(0, 0)).toBe(KESTREL_CANYON_FLOOR_M);
    expect(kestrelElevationM(900, 0)).toBe(KESTREL_CANYON_FLOOR_M);
    expect(kestrelElevationM(-900, 400)).toBe(KESTREL_CANYON_FLOOR_M);
    expect(alienTerrainSample('kestrel', 0, 0).surfaceType).toBe('desert');

    const floorY = kestrelElevationM(0, 0);
    const northWallY = kestrelElevationM(0, 6_000);
    const southWallY = kestrelElevationM(0, -6_000);
    const northMesaY = kestrelElevationM(3_600, 6_800);
    const southMesaY = kestrelElevationM(-4_200, -6_400);

    expect(northWallY - floorY).toBeGreaterThan(2_500);
    expect(southWallY - floorY).toBeGreaterThan(2_500);
    expect(northWallY).toBeGreaterThan(1_200);
    expect(southWallY).toBeGreaterThan(1_200);
    expect(northMesaY).toBeGreaterThan(northWallY + 200);
    expect(southMesaY).toBeGreaterThan(southWallY + 200);
  });
});

describe('AlienSurfaceScene (WebGPU & WebGL2 compatible)', () => {
  it.each(ALIEN_WORLD_IDS)('matches %s elevation function to the millimetre with zero NaN vertices', worldId => {
    const scene = new Scene();
    const surface = createAlienSurfaceScene(scene, worldId);
    expect(surface.worldId).toBe(worldId);
    expect(scene.children).toContain(surface.root);

    const pos = surface.terrainMesh.geometry.getAttribute('position');
    expect(pos.count).toBeGreaterThan(10_000);

    for (let i = 0; i < pos.count; i += 29) {
      const eastM = pos.getX(i);
      const yM = pos.getY(i);
      const northM = -pos.getZ(i);
      const expectedY = alienElevationM(worldId, eastM, northM);
      expect(yM).toBeCloseTo(expectedY, 2);
      expect(Math.abs(yM - expectedY)).toBeLessThan(1e-3);
    }

    surface.root.traverse(obj => {
      if (obj instanceof Mesh) {
        assertNoNaNGeometry(obj);
        for (const mat of [obj.material].flat()) {
          expect('isNodeMaterial' in mat).toBe(false);
          expect(mat).not.toBeInstanceOf(ShaderMaterial);
        }
      }
    });

    surface.dispose();
  });

  it('includes a turquoise ocean plane on Veridis and grounded red basalt boulders on Kestrel', () => {
    const veridisScene = new Scene();
    const veridis = createAlienSurfaceScene(veridisScene, 'veridis');
    expect(veridis.oceanMesh).toBeDefined();
    expect(veridis.oceanMesh!.position.y).toBe(0);
    expect(veridis.bouldersMesh).toBeUndefined();
    veridis.dispose();

    const kestrelScene = new Scene();
    const kestrel = createAlienSurfaceScene(kestrelScene, 'kestrel');
    expect(kestrel.oceanMesh).toBeUndefined();
    expect(kestrel.bouldersMesh).toBeInstanceOf(InstancedMesh);
    expect(kestrel.bouldersMesh!.count).toBe(KESTREL_BOULDER_COUNT);

    const mat = new Matrix4();
    const pos = new Vector3();
    const quat = new Quaternion();
    const scale = new Vector3();
    for (let i = 0; i < kestrel.bouldersMesh!.count; i++) {
      kestrel.bouldersMesh!.getMatrixAt(i, mat);
      mat.decompose(pos, quat, scale);
      expect(Number.isFinite(pos.x) && Number.isFinite(pos.y) && Number.isFinite(pos.z)).toBe(true);
      const groundY = kestrelElevationM(pos.x, -pos.z);
      const expectedY = groundY + scale.y * KESTREL_BOULDER_EMBED_FRACTION;
      expect(Math.abs(pos.y - expectedY)).toBeLessThan(1e-3);
    }
    kestrel.dispose();
  });

  it.each(ALIEN_WORLD_IDS)('updates sky/lighting with camera altitude and disposes cleanly without touching external meshes on %s', (worldId: AlienWorldId) => {
    const scene = new Scene();
    const surface = createAlienSurfaceScene(scene, worldId);
    const spec = getAlienWorldSpec(worldId);

    surface.update(new Vector3(500, spec.datumElevationM + 20, -300), 0.5);
    const sunDist = surface.sunLight.position.distanceTo(surface.sunLight.target.position);
    const shadowCam = surface.sunLight.shadow.camera;
    expect(shadowCam.near).toBeLessThan(sunDist);
    expect(shadowCam.far).toBeGreaterThan(sunDist + 100);
    expect(shadowCam.right - shadowCam.left).toBeGreaterThanOrEqual(200);
    expect(shadowCam.top - shadowCam.bottom).toBeGreaterThanOrEqual(200);
    expect(surface.sunLight.shadow.normalBias).toBeGreaterThan(0);

    const lowAmbient = surface.ambientLight.intensity;
    surface.update(new Vector3(500, spec.body.atmosphereHeightM + 5_000, -300), 0.5);
    expect(surface.ambientLight.intensity).toBeLessThan(lowAmbient);

    // Attach an external caller-owned mesh to ensure dispose() never disposes unowned resources.
    const externalGeom = new BoxGeometry();
    const externalMat = new MeshBasicMaterial();
    const externalMesh = new Mesh(externalGeom, externalMat);
    surface.root.add(externalMesh);

    const disposeExternalGeom = vi.spyOn(externalGeom, 'dispose');
    const disposeExternalMat = vi.spyOn(externalMat, 'dispose');
    const disposeTerrainGeom = vi.spyOn(surface.terrainMesh.geometry, 'dispose');
    const disposeSun = vi.spyOn(surface.sunLight, 'dispose');
    const disposeAmbient = vi.spyOn(surface.ambientLight, 'dispose');
    const disposeBoulders = surface.bouldersMesh ? vi.spyOn(surface.bouldersMesh, 'dispose') : undefined;
    const disposeOcean = surface.oceanMesh ? vi.spyOn(surface.oceanMesh.geometry, 'dispose') : undefined;

    surface.dispose();
    surface.dispose(); // Idempotent second call.
    surface.update(new Vector3(0, 100, 0), 1); // Safe no-op after disposal.

    expect(scene.children).toHaveLength(0);
    expect(disposeTerrainGeom).toHaveBeenCalledOnce();
    expect(disposeSun).toHaveBeenCalledOnce();
    expect(disposeAmbient).toHaveBeenCalledOnce();
    if (disposeBoulders) expect(disposeBoulders).toHaveBeenCalledOnce();
    if (disposeOcean) expect(disposeOcean).toHaveBeenCalledOnce();
    expect(disposeExternalGeom).not.toHaveBeenCalled();
    expect(disposeExternalMat).not.toHaveBeenCalled();

    externalGeom.dispose();
    externalMat.dispose();
  });
});
