import { describe, expect, it, vi } from 'vitest';
import {
  DataTexture, Line, LineBasicMaterial, LineSegments, Mesh, MeshBasicMaterial,
  MeshStandardMaterial, PerspectiveCamera, Scene, Vector3,
} from 'three/webgpu';
import { FRONTIER_AIRFIELDS } from '../../src/data/frontierNetwork.ts';
import { DEFAULT_WORLD_PACK_ID, WORLD_PACKS, packBody } from '../../src/data/karmanSystem.ts';
import {
  EXPLORATION_FOG_SCHEMA_VERSION,
  EXPLORATION_WORLD_IDS,
  INITIAL_RADAR_RADIUS_KM,
  computeSeamlessZoomBand,
  createInitialExplorationState,
  deserializeExplorationState,
  getControlCenterCapabilities,
  getDiscoveredAirfields,
  getExplorationWorldRadiusKm,
  getWorldCoverageFraction,
  isPointExplored,
  migrateExplorationState,
  recordSatelliteScanPass,
  revealRegionByFlight,
  serializeExplorationState,
  setWeatherStationsOnline,
  upgradeControlCenter,
} from '../../src/program/explorationFog.ts';
import {
  GlobeOverlayRig,
  createGlobeOverlayRig,
  globeRadiusUnitsForWorld,
  latLonToGlobePosition,
} from '../../src/world/globeOverlay.ts';
import { MAP_METERS_PER_UNIT } from '../../src/world/orbitMap.ts';

describe('Headless Exploration Fog & Satellite Flywheel', () => {
  it('seeds Aurelia with local Cape & Mojave bubbles and leaves alien worlds 100% unexplored', () => {
    const state = createInitialExplorationState();
    expect(state.schemaVersion).toBe(EXPLORATION_FOG_SCHEMA_VERSION);
    expect(state.controlCenterLevel).toBe(1);
    expect(state.satellites).toEqual({ mappingSats: 0, weatherSats: 0, gpsSats: 0, commsSats: 0 });

    expect(isPointExplored(state, 'aurelia', FRONTIER_AIRFIELDS.cape.latDeg, FRONTIER_AIRFIELDS.cape.lonDeg)).toBe(true);
    expect(isPointExplored(state, 'aurelia', FRONTIER_AIRFIELDS.desert.latDeg, FRONTIER_AIRFIELDS.desert.lonDeg)).toBe(true);
    expect(isPointExplored(state, 'aurelia', FRONTIER_AIRFIELDS['red-mesa-radar'].latDeg, FRONTIER_AIRFIELDS['red-mesa-radar'].lonDeg)).toBe(false);
    expect(isPointExplored(state, 'aurelia', -40, 120)).toBe(false);

    const discoveredIds = getDiscoveredAirfields(state).map(f => f.id);
    expect(discoveredIds).toEqual(['cape', 'desert']);

    const aureliaCov = getWorldCoverageFraction(state, 'aurelia');
    const expectedTwoCaps = 2 * (1 - Math.cos(INITIAL_RADAR_RADIUS_KM / getExplorationWorldRadiusKm('aurelia'))) * 0.5;
    expect(aureliaCov).toBeCloseTo(expectedTwoCaps, 6);

    for (const alien of ['cinder', 'veridis', 'kestrel'] as const) {
      expect(getWorldCoverageFraction(state, alien)).toBe(0);
      expect(isPointExplored(state, alien, 0, 0)).toBe(false);
    }
  });

  it('reveals regional fog via flights, discovers frontier airfields, and avoids coverage double-counting', () => {
    let state = createInitialExplorationState();
    const baseCov = getWorldCoverageFraction(state, 'aurelia');

    const redMesa = FRONTIER_AIRFIELDS['red-mesa-radar'];
    const dock = FRONTIER_AIRFIELDS['saltwater-dock'];

    state = revealRegionByFlight(state, 'aurelia', redMesa.latDeg, redMesa.lonDeg, 90);
    expect(getDiscoveredAirfields(state).map(f => f.id)).toContain('red-mesa-radar');
    expect(getDiscoveredAirfields(state).map(f => f.id)).not.toContain('saltwater-dock');

    const afterRedMesa = getWorldCoverageFraction(state, 'aurelia');
    expect(afterRedMesa).toBeGreaterThan(baseCov);

    const duplicate = revealRegionByFlight(state, 'aurelia', redMesa.latDeg, redMesa.lonDeg, 90);
    expect(duplicate).toBe(state);
    expect(getWorldCoverageFraction(duplicate, 'aurelia')).toBeCloseTo(afterRedMesa, 8);

    state = revealRegionByFlight(state, 'aurelia', dock.latDeg, dock.lonDeg, 100);
    expect(getDiscoveredAirfields(state).map(f => f.id)).toEqual(
      expect.arrayContaining(['cape', 'desert', 'red-mesa-radar', 'saltwater-dock']),
    );
    expect(getWorldCoverageFraction(state, 'aurelia')).toBeGreaterThan(afterRedMesa);

    expect(revealRegionByFlight(state, 'aurelia', Number.NaN, 0, 100)).toBe(state);
    expect(revealRegionByFlight(state, 'aurelia', 0, 0, -50)).toBe(state);
  });

  it('lifts planetary fog via polar mapping satellites and tracks non-mapping constellation roles', () => {
    let state = createInitialExplorationState();

    state = recordSatelliteScanPass(state, 'cinder', 30, 200, 'mapping');
    expect(state.satellites.mappingSats).toBe(1);
    const cinderMidCov = getWorldCoverageFraction(state, 'cinder');
    expect(cinderMidCov).toBeGreaterThan(0.5);
    expect(cinderMidCov).toBeLessThan(0.75);
    expect(isPointExplored(state, 'cinder', 25, 110)).toBe(true);
    expect(isPointExplored(state, 'cinder', 75, 110)).toBe(false);

    state = recordSatelliteScanPass(state, 'cinder', 92, 400, 'mapping');
    expect(state.satellites.mappingSats).toBe(2);
    expect(getWorldCoverageFraction(state, 'cinder')).toBe(1);
    expect(isPointExplored(state, 'cinder', -89.5, 45)).toBe(true);
    expect(getWorldCoverageFraction(state, 'veridis')).toBe(0);

    state = recordSatelliteScanPass(state, 'veridis', 85, 500, 'weather');
    state = recordSatelliteScanPass(state, 'veridis', 55, 500, 'gps');
    state = recordSatelliteScanPass(state, 'veridis', 0, 500, 'comms');
    expect(state.satellites).toEqual({ mappingSats: 2, weatherSats: 1, gpsSats: 1, commsSats: 1 });
    expect(getWorldCoverageFraction(state, 'veridis')).toBe(0);

    state = recordSatelliteScanPass(state, 'aurelia', 88, 600, 'mapping');
    expect(getDiscoveredAirfields(state).length).toBe(7);
    expect(getWorldCoverageFraction(state, 'aurelia')).toBe(1);
  });

  it('gates tactical capabilities cleanly across Control Center levels 1, 2, and 3', () => {
    let state = createInitialExplorationState();
    const lv1 = getControlCenterCapabilities(state);
    expect(lv1.label).toBe('1951 Tracking Hut');
    expect(lv1.localRadarRing).toBe(true);
    expect(lv1.basicBeaconPings).toBe(true);
    expect(lv1.manualDeadReckoning).toBe(true);
    expect(lv1.regionalCorridors).toBe(false);
    expect(lv1.weatherOverlay24h).toBe(false);
    expect(lv1.orbitalApPeMarkers).toBe(false);
    expect(lv1.maneuverNodeHandles).toBe(false);
    expect(lv1.multiFleetDispatch).toBe(false);

    state = upgradeControlCenter(state, 2);
    const lv2NoWeather = getControlCenterCapabilities(state);
    expect(lv2NoWeather.label).toBe('Flight Control');
    expect(lv2NoWeather.regionalCorridors).toBe(true);
    expect(lv2NoWeather.orbitalApPeMarkers).toBe(true);
    expect(lv2NoWeather.maneuverNodeHandles).toBe(true);
    expect(lv2NoWeather.weatherOverlay24h).toBe(false);
    expect(lv2NoWeather.transferWindowOverlays).toBe(false);
    expect(lv2NoWeather.multiFleetDispatch).toBe(false);

    const lv2WithStation = getControlCenterCapabilities(setWeatherStationsOnline(state, 1));
    expect(lv2WithStation.weatherOverlay24h).toBe(true);
    expect(lv2WithStation.globalStormTracks).toBe(false);

    state = recordSatelliteScanPass(state, 'aurelia', 88, 400, 'weather');
    expect(getControlCenterCapabilities(state).weatherOverlay24h).toBe(true);
    expect(getControlCenterCapabilities(state).globalStormTracks).toBe(true);

    state = upgradeControlCenter(state, 3);
    expect(upgradeControlCenter(state, 1)).toBe(state);
    const lv3LowGps = getControlCenterCapabilities(state);
    expect(lv3LowGps.label).toBe('Deep-Space Ops');
    expect(lv3LowGps.transferWindowOverlays).toBe(true);
    expect(lv3LowGps.multiFleetDispatch).toBe(true);
    expect(lv3LowGps.autoRendezvousApproval).toBe(true);
    expect(lv3LowGps.gpsLandingEllipses).toBe(false);

    state = recordSatelliteScanPass(state, 'aurelia', 55, 400, 'gps');
    state = recordSatelliteScanPass(state, 'aurelia', 55, 400, 'gps');
    expect(getControlCenterCapabilities(state).gpsOrbitRings).toBe(true);
    expect(getControlCenterCapabilities(state).gpsLandingEllipses).toBe(false);

    state = recordSatelliteScanPass(state, 'aurelia', 55, 400, 'gps');
    expect(getControlCenterCapabilities(state).gpsLandingEllipses).toBe(true);
  });

  it('computes continuous normalized zoom bands across vessel, regional, orbital, and system scales', () => {
    const r = globeRadiusUnitsForWorld('aurelia');
    const samples = [
      { dist: r * 1.005, expected: 'vessel' },
      { dist: r * 1.45, expected: 'regional' },
      { dist: r * 4.0, expected: 'orbital' },
      { dist: r * 16.0, expected: 'system' },
    ] as const;

    for (const { dist, expected } of samples) {
      const sample = computeSeamlessZoomBand(dist, r);
      expect(sample.band).toBe(expected);
      const sum = sample.weights.vessel + sample.weights.regional + sample.weights.orbital + sample.weights.system;
      expect(sum).toBeCloseTo(1, 10);
      expect(sample.weights[expected]).toBeGreaterThan(0.95);
    }

    const mid = computeSeamlessZoomBand(r * 1.07, r);
    expect(mid.weights.vessel).toBeGreaterThan(0.2);
    expect(mid.weights.regional).toBeGreaterThan(0.2);
    expect(mid.weights.vessel + mid.weights.regional).toBeCloseTo(1, 10);

    const cinderR = globeRadiusUnitsForWorld('cinder');
    expect(computeSeamlessZoomBand(cinderR * 1.4, cinderR).band).toBe('regional');
    expect(computeSeamlessZoomBand(cinderR * 15, cinderR).band).toBe('system');
  });

  it('serializes, deserializes, and migrates exploration state safely', () => {
    let state = createInitialExplorationState();
    state = revealRegionByFlight(state, 'aurelia', 35.4286, -117.0577, 120);
    state = recordSatelliteScanPass(state, 'kestrel', 72, 350, 'mapping');
    state = recordSatelliteScanPass(state, 'aurelia', 55, 300, 'gps');
    state = setWeatherStationsOnline(state, 2);
    state = upgradeControlCenter(state, 3);

    const roundtrip = deserializeExplorationState(serializeExplorationState(state));
    expect(roundtrip).toEqual(state);

    const fromBrokenJson = deserializeExplorationState('{not valid json');
    expect(fromBrokenJson).toEqual(createInitialExplorationState());

    const migrated = migrateExplorationState({
      controlCenterLevel: 2,
      mappingSats: 3,
      worlds: {
        cinder: {
          regions: [{ latDeg: 10, lonDeg: 20, radiusKm: 250 }, { latDeg: 'bad', lonDeg: 0, radiusKm: 10 }],
          swaths: [{ inclinationDeg: 100, swathWidthKm: 300 }],
        },
      },
    });
    expect(migrated.controlCenterLevel).toBe(2);
    expect(migrated.satellites.mappingSats).toBe(3);
    expect(migrated.worlds.aurelia.regions.length).toBe(2);
    expect(migrated.worlds.cinder.regions.length).toBe(1);
    expect(migrated.worlds.cinder.swaths[0]?.inclinationDeg).toBe(80);
    expect(EXPLORATION_WORLD_IDS.every(id => migrated.worlds[id].worldId === id)).toBe(true);
  });
});

describe('3D GlobeOverlayRig (WebGPU/WebGL2 compatible)', () => {
  it('matches OrbitMapScene sphere radius and lat/lon coordinate convention identically', () => {
    const aureliaBody = packBody(WORLD_PACKS[DEFAULT_WORLD_PACK_ID], 'aurelia');
    const radiusUnits = globeRadiusUnitsForWorld('aurelia');
    expect(radiusUnits).toBeCloseTo(aureliaBody.radiusM / MAP_METERS_PER_UNIT, 9);

    const eqPrime = latLonToGlobePosition(0, 0, radiusUnits);
    expect(eqPrime.x).toBeCloseTo(radiusUnits, 6);
    expect(eqPrime.y).toBeCloseTo(0, 6);
    expect(eqPrime.z).toBeCloseTo(0, 6);

    const northPole = latLonToGlobePosition(90, 0, radiusUnits);
    expect(northPole.y).toBeCloseTo(radiusUnits, 6);

    const eqEast90 = latLonToGlobePosition(0, 90, radiusUnits);
    expect(eqEast90.z).toBeCloseTo(-radiusUnits, 6);

    const rig = createGlobeOverlayRig();
    const posAttr = rig.fogMesh.geometry.getAttribute('position');
    const uvAttr = rig.fogMesh.geometry.getAttribute('uv');
    for (let i = 0; i < posAttr.count; i += 17) {
      const u = uvAttr.getX(i);
      const v = uvAttr.getY(i);
      const lonDeg = (u - 0.5) * 360;
      const latDeg = (v - 0.5) * 180;
      const expected = latLonToGlobePosition(latDeg, lonDeg, 1);
      expect(posAttr.getX(i)).toBeCloseTo(expected.x, 4);
      expect(posAttr.getY(i)).toBeCloseTo(expected.y, 4);
      expect(posAttr.getZ(i)).toBeCloseTo(expected.z, 4);
    }
    rig.dispose();
  });

  it('paints clear apertures in the fog DataTexture and gates corridors, storms, and GPS rings', () => {
    const rig: GlobeOverlayRig = createGlobeOverlayRig();
    const scene = new Scene();
    scene.add(rig);

    let state = createInitialExplorationState();
    rig.update(state, { worldId: 'aurelia', cameraDistanceUnits: 12 });

    expect(rig.fogTexture).toBeInstanceOf(DataTexture);
    const sampleAlpha = (latDeg: number, lonDeg: number): number => {
      const data = rig.fogTexture.image.data as Uint8Array;
      const w = rig.fogTexture.image.width as number;
      const h = rig.fogTexture.image.height as number;
      const x = Math.min(w - 1, Math.max(0, Math.floor(((lonDeg + 180) / 360) * w)));
      const y = Math.min(h - 1, Math.max(0, Math.floor(((latDeg + 90) / 180) * h)));
      return data[(y * w + x) * 4 + 3]!;
    };

    expect(sampleAlpha(FRONTIER_AIRFIELDS.cape.latDeg, FRONTIER_AIRFIELDS.cape.lonDeg)).toBe(0);
    expect(sampleAlpha(-45, 130)).toBeGreaterThan(200);
    expect(rig.corridorGroup.children.length).toBe(0);
    expect(rig.stormGroup.visible).toBe(false);
    expect(rig.gpsGroup.visible).toBe(false);

    const redMesa = FRONTIER_AIRFIELDS['red-mesa-radar'];
    state = revealRegionByFlight(state, 'aurelia', redMesa.latDeg, redMesa.lonDeg, 120);
    state = upgradeControlCenter(state, 2);
    state = recordSatelliteScanPass(state, 'aurelia', 88, 500, 'weather');
    state = recordSatelliteScanPass(state, 'aurelia', 55, 500, 'gps');

    rig.update(state, {
      worldId: 'aurelia',
      provenRouteIds: ['cargo-1:desert->red-mesa-radar'],
      stormCells: [{ id: 'storm-1', latDeg: 29, lonDeg: -79, radiusKm: 250 }],
      cameraDistanceUnits: 12,
    });

    const corridorNames = rig.corridorGroup.children.map(c => c.name);
    expect(corridorNames).toContain('corridor-desert-red-mesa-radar-proven');
    expect(corridorNames).toContain('corridor-cape-desert-unproven');
    const provenObj = rig.corridorGroup.children.find(c => c.name === 'corridor-desert-red-mesa-radar-proven');
    const unprovenObj = rig.corridorGroup.children.find(c => c.name === 'corridor-cape-desert-unproven');
    expect(provenObj).toBeInstanceOf(Line);
    expect(unprovenObj).toBeInstanceOf(LineSegments);
    expect(rig.stormGroup.visible).toBe(true);
    expect(rig.stormGroup.children.length).toBe(1);
    expect(rig.gpsGroup.visible).toBe(true);
    expect(rig.gpsGroup.children.length).toBe(1);

    state = upgradeControlCenter(state, 3);
    state = recordSatelliteScanPass(state, 'aurelia', 55, 500, 'gps');
    state = recordSatelliteScanPass(state, 'aurelia', 55, 500, 'gps');
    rig.update(state, {
      worldId: 'aurelia',
      provenRouteIds: ['cargo-1:desert->red-mesa-radar'],
      stormCells: [{ id: 'storm-1', latDeg: 29, lonDeg: -79, radiusKm: 250 }],
      cameraDistanceUnits: 12,
    });
    expect(rig.gpsGroup.children.map(c => c.name)).toContain('gps-landing-ellipse-cape');
    expect(rig.gpsGroup.children.map(c => c.name)).toContain('gps-landing-ellipse-desert');

    const camera = new PerspectiveCamera(50, 16 / 9, 0.1, 200);
    const capePos = latLonToGlobePosition(FRONTIER_AIRFIELDS.cape.latDeg, FRONTIER_AIRFIELDS.cape.lonDeg, 14);
    camera.position.copy(capePos);
    camera.lookAt(new Vector3(0, 0, 0));
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();

    const projected = rig.getProjectedAirfields(camera, 1280, 720);
    expect(projected.map(p => p.id)).toEqual(expect.arrayContaining(['cape', 'desert', 'red-mesa-radar']));
    expect(projected.find(p => p.id === 'cape')?.visible).toBe(true);

    rig.update(state, { worldId: 'cinder', cameraDistanceUnits: 5 });
    expect(sampleAlpha(0, 0)).toBeGreaterThan(200);
    state = recordSatelliteScanPass(state, 'cinder', 90, 400, 'mapping');
    rig.update(state, { worldId: 'cinder', cameraDistanceUnits: 5 });
    expect(sampleAlpha(0, 0)).toBe(0);

    rig.traverse(obj => {
      if (obj instanceof Mesh || obj instanceof Line || obj instanceof LineSegments) {
        const mats = [obj.material].flat();
        for (const mat of mats) {
          const valid = mat instanceof MeshStandardMaterial
            || mat instanceof MeshBasicMaterial
            || mat instanceof LineBasicMaterial;
          expect(valid).toBe(true);
        }
      }
    });

    const externalShared = new MeshBasicMaterial({ color: 0xffffff });
    externalShared.userData.shared = true;
    const sharedDisposeSpy = vi.spyOn(externalShared, 'dispose');
    const guest = new Mesh(undefined, externalShared);
    rig.add(guest);

    rig.dispose();
    rig.dispose();
    expect(sharedDisposeSpy).not.toHaveBeenCalled();
    expect(rig.parent).toBeNull();
    expect(rig.children.length).toBe(0);
    externalShared.dispose();
  });
});
