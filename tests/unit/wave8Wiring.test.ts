import { afterEach, describe, expect, it, vi } from 'vitest';
import { PerspectiveCamera, Scene } from 'three/webgpu';
import { formatSceneRoute, parseSceneRoute } from '../../src/contracts/scenes.ts';
import { DEFAULT_WORLD_PACK_ID, WORLD_PACKS, packBody } from '../../src/data/karmanSystem.ts';
import { getFrontierAirfield } from '../../src/data/frontierNetwork.ts';
import { MATERIAL_IDS } from '../../src/data/materials.ts';
import { resolveSlice2Route } from '../../src/facilities/spacecenter/catalog.ts';
import { getMaterial } from '../../src/hardware/materials.ts';
import { getWorldCoverageFraction, isPointExplored } from '../../src/program/explorationFog.ts';
import { GameSession } from '../../src/program/session.ts';
import { globeRadiusUnitsForWorld } from '../../src/world/globeOverlay.ts';
import { mountDockingScene, type DockingWorkspaceHandle } from '../../src/app/dockingScene.ts';
import { FlightMapController, formatCoveragePercent } from '../../src/app/flightMap.ts';
import { mountOpsGlobeScene, worldLinkRangeM, type OpsGlobeWorkspaceHandle } from '../../src/app/opsGlobeScene.ts';

class StubElement extends EventTarget {
  className = '';
  textContent = '';
  innerHTML = '';
  title = '';
  hidden = false;
  disabled = false;
  clientWidth = 1600;
  clientHeight = 900;
  dataset: Record<string, string> = {};
  style: Record<string, string> = { touchAction: 'auto' };
  parent: StubElement | null = null;
  readonly children: StubElement[] = [];
  readonly attrs = new Map<string, string>();
  private readonly subEls = new Map<string, StubElement>();

  constructor(readonly tagName: string) {
    super();
  }

  setAttribute(name: string, value: string): void {
    this.attrs.set(name, value);
    if (name.startsWith('data-')) this.dataset[name.slice(5)] = value;
  }

  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null;
  }

  append(...nodes: StubElement[]): void {
    for (const n of nodes) {
      n.parent = this;
      this.children.push(n);
    }
  }

  remove(): void {
    if (!this.parent) return;
    const idx = this.parent.children.indexOf(this);
    if (idx >= 0) this.parent.children.splice(idx, 1);
    this.parent = null;
  }

  querySelector(selector: string): StubElement | null {
    let el = this.subEls.get(selector);
    if (!el) {
      el = new StubElement('span');
      this.subEls.set(selector, el);
    }
    return el;
  }

  querySelectorAll(selector: string): StubElement[] {
    if (selector === '[data-ops-world]') {
      return ['aurelia', 'cinder', 'veridis', 'kestrel'].map(w => {
        const b = new StubElement('button');
        b.dataset.opsWorld = w;
        return b;
      });
    }
    if (selector === '[data-dock-mode]') {
      return ['manual-optical', 'radar-corridor', 'auto-dock'].map(m => {
        const b = new StubElement('button');
        b.dataset.dockMode = m;
        return b;
      });
    }
    return [];
  }
}

const originalDocument = globalThis.document;

function installStubDocument(): { root: StubElement; canvas: StubElement } {
  const root = new StubElement('div');
  const canvas = new StubElement('canvas');
  Object.defineProperty(globalThis, 'document', {
    value: { createElement: (tag: string) => new StubElement(tag) },
    configurable: true,
    writable: true,
  });
  return { root, canvas };
}

afterEach(() => {
  if (originalDocument === undefined) {
    Reflect.deleteProperty(globalThis, 'document');
  } else {
    Object.defineProperty(globalThis, 'document', {
      value: originalDocument,
      configurable: true,
      writable: true,
    });
  }
});

describe('Wave 8 routes, GameSession persistence, and live 3D scene wiring', () => {
  it('parses and formats ops and docking routes while preserving Slice 0 empty route', () => {
    expect(parseSceneRoute('')).toEqual({
      scene: 'flight',
      site: 'desert',
      craft: 'xplane-0',
      time: 'day',
      autostart: false,
    });

    const opsRoute = parseSceneRoute('?scene=ops&fresh=1');
    expect(opsRoute.scene).toBe('ops');
    expect(opsRoute.fresh).toBe(true);
    expect(formatSceneRoute(opsRoute)).toBe('?scene=ops&time=day&fresh=1');

    const dockingRoute = parseSceneRoute('?scene=docking&time=twilight');
    expect(dockingRoute.scene).toBe('docking');
    expect(dockingRoute.time).toBe('twilight');
    expect(formatSceneRoute(dockingRoute)).toBe('?scene=docking&time=twilight');

    expect(resolveSlice2Route('ops', 'day')).toMatchObject({ scene: 'ops', site: 'cape', craft: 'orbiter-1' });
    expect(resolveSlice2Route('docking', 'twilight')).toMatchObject({ scene: 'docking', site: 'cape', craft: 'orbiter-1', time: 'twilight' });
  });

  it('persists Wave 8 GameSession state and migrates legacy v1/v2 saves cleanly', () => {
    const session = new GameSession('Wave 8 Agency');
    expect(session.getExploration().controlCenterLevel).toBe(1);
    expect(session.getProvenLaunchCount('orbiter-1')).toBe(0);
    expect(session.getProvenManualDockings()).toBe(0);

    const startFunds = session.getSnapshot().funds;
    const up2 = session.upgradeControlCenter(2);
    expect(up2).toEqual({ ok: true, level: 2, costFunds: 120_000 });
    expect(session.getSnapshot().funds).toBe(startFunds - 120_000);

    // Rejects non-upgrade cleanly without deducting funds
    const repeat2 = session.upgradeControlCenter(2);
    expect(repeat2.ok).toBe(false);
    expect(session.getSnapshot().funds).toBe(startFunds - 120_000);

    const up3 = session.upgradeControlCenter(3);
    expect(up3).toEqual({ ok: true, level: 3, costFunds: 350_000 });
    expect(session.getSnapshot().funds).toBe(startFunds - 470_000);

    // Rejects upgrade with insufficient funds
    const broke = new GameSession('Low Budget');
    const rawBroke = JSON.parse(broke.toJSON()) as Record<string, unknown>;
    (rawBroke.programState as Record<string, unknown>).funds = 50_000;
    const loadedBroke = GameSession.fromJSON(JSON.stringify(rawBroke));
    const failedUp = loadedBroke.upgradeControlCenter(2);
    expect(failedUp.ok).toBe(false);
    expect(loadedBroke.getExploration().controlCenterLevel).toBe(1);
    expect(loadedBroke.getSnapshot().funds).toBe(50_000);

    // Flight reveal, satellite scan, proven launches & manual dockings
    const beforeCov = getWorldCoverageFraction(session.getExploration(), 'aurelia');
    session.revealExplorationByFlight('aurelia', 35.42, -117.06, 220);
    expect(getWorldCoverageFraction(session.getExploration(), 'aurelia')).toBeGreaterThan(beforeCov);

    session.recordSatelliteScan('cinder', 65, 500, 'mapping');
    session.recordSatelliteScan('aurelia', 52, 400, 'weather');
    expect(session.getExploration().satellites.mappingSats).toBe(1);
    expect(session.getExploration().satellites.weatherSats).toBe(1);
    expect(getWorldCoverageFraction(session.getExploration(), 'cinder')).toBeGreaterThan(0.5);

    expect(session.recordProvenLaunch('orbiter-1')).toBe(1);
    expect(session.recordManualDocking()).toBe(1);

    // Round-trip persistence
    const restored = GameSession.fromJSON(session.toJSON());
    expect(restored.getExploration()).toEqual(session.getExploration());
    expect(restored.getProvenLaunchCount('orbiter-1')).toBe(1);
    expect(restored.getProvenManualDockings()).toBe(1);

    // Backward-compatible migration of legacy save lacking Wave 8 fields
    const legacy = JSON.parse(session.toJSON()) as Record<string, unknown>;
    delete legacy.exploration;
    delete legacy.provenLaunchFamilies;
    delete legacy.provenManualDockings;
    const migrated = GameSession.fromJSON(JSON.stringify(legacy));
    expect(migrated.getExploration().controlCenterLevel).toBe(1);
    expect(migrated.getExploration().worlds.aurelia.regions.length).toBeGreaterThanOrEqual(2);
    expect(migrated.getProvenLaunchCount('orbiter-1')).toBe(0);
    expect(migrated.getProvenManualDockings()).toBe(0);
  });

  it('auto-reveals Aurelia exploration and records proven launch families on launched debriefs, and syncs north-ridge weather station', () => {
    const session = new GameSession();
    const initialCov = getWorldCoverageFraction(session.getExploration(), 'aurelia');

    // Launched high-altitude recovery reveals larger Aurelia disc and increments proven launch family
    session.recordFlightDebrief({
      craftName: 'Orbiter-1 Launch Vehicle',
      craftId: 'orbiter-1',
      siteId: 'cape',
      durationSec: 420,
      peakAltitudeM: 120_000,
      peakMach: 6.5,
      peakDynamicPressurePa: 28_000,
      peakGLoad: 4.5,
      outcome: 'recovered',
      launched: true,
    });
    expect(getWorldCoverageFraction(session.getExploration(), 'aurelia')).toBeGreaterThan(initialCov);
    expect(session.getProvenLaunchCount('orbiter-1')).toBe(1);

    // Lost flight does NOT increment proven launch family
    session.recordFlightDebrief({
      craftName: 'Sounding-0',
      craftId: 'sounding-0',
      siteId: 'cape',
      durationSec: 40,
      peakAltitudeM: 12_000,
      peakMach: 1.4,
      peakDynamicPressurePa: 20_000,
      peakGLoad: 8.0,
      outcome: 'lost',
      anomalyCause: 'booster loss',
      launched: true,
    });
    expect(session.getProvenLaunchCount('sounding-0')).toBe(0);

    // Syncs north-ridge frontier weather station count via recordSatelliteScan
    const raw = JSON.parse(session.toJSON()) as Record<string, unknown>;
    (raw.frontier as { unlockedMilestoneIds: string[] }).unlockedMilestoneIds = ['north-ridge-weather-online'];
    const withStation = GameSession.fromJSON(JSON.stringify(raw));
    expect(withStation.getExploration().weatherStationsOnline).toBe(1);
    const afterScan = withStation.recordSatelliteScan('aurelia', 45, 500, 'comms');
    expect(afterScan.weatherStationsOnline).toBe(1);
    expect(afterScan.satellites.commsSats).toBe(1);
  });

  it('mounts ?scene=ops with seamless 3D globe, world switcher, upgrade, weather & countdown hooks, and clean disposal', () => {
    const { root, canvas } = installStubDocument();
    const scene = new Scene();
    const camera = new PerspectiveCamera(48, 16 / 9, 0.15, 60_000);
    const session = new GameSession();
    const sharedMatSpies = MATERIAL_IDS.map(id => vi.spyOn(getMaterial(id), 'dispose'));

    const mounted = mountOpsGlobeScene({
      route: parseSceneRoute('?scene=ops&fresh=1'),
      backend: 'webgpu',
      root: root as unknown as HTMLElement,
      canvas: canvas as unknown as HTMLCanvasElement,
      scene,
      camera,
      getSession: () => session,
      setSession: () => {},
    });

    expect(mounted.render3d).toBe(true);
    const ws = mounted.workspace as OpsGlobeWorkspaceHandle;
    expect(ws.getWorldId()).toBe('aurelia');
    expect(getWorldCoverageFraction(ws.getExploration(), 'aurelia')).toBeGreaterThan(0);
    expect(ws.getWeatherReport().siteId).toBe('cape');

    // Switch world to Cinder and back to Aurelia
    ws.setWorld('cinder');
    expect(ws.getWorldId()).toBe('cinder');
    ws.setWorld('veridis');
    expect(ws.getWorldId()).toBe('veridis');
    ws.setWorld('kestrel');
    expect(ws.getWorldId()).toBe('kestrel');
    ws.setWorld('aurelia');

    // Upgrade Control Center through workspace hook
    const up = ws.upgradeControlCenter(2);
    expect(up.ok).toBe(true);
    expect(session.getExploration().controlCenterLevel).toBe(2);

    // Launch Director countdown steps cleanly to liftoff
    const liftoff = ws.stepCountdownToLiftoff();
    expect(liftoff.phase).toBe('liftoff');
    expect(liftoff.clampsReleased).toBe(true);
    expect(ws.getCountdownState().phase).toBe('liftoff');

    expect(mounted.update(0.05)).toBe(true);
    mounted.dispose();
    expect(scene.children).toHaveLength(0);
    expect(root.children).toHaveLength(0);
    for (const spy of sharedMatSpies) expect(spy).not.toHaveBeenCalled();
    expect(() => mounted.dispose()).not.toThrow();
  });

  it('mounts ?scene=docking with 6-DOF sim, Radar Corridor, Auto-Dock capture, and clean disposal', () => {
    const { root, canvas } = installStubDocument();
    const scene = new Scene();
    const camera = new PerspectiveCamera(48, 16 / 9, 0.15, 60_000);
    const session = new GameSession();
    const sharedMatSpies = MATERIAL_IDS.map(id => vi.spyOn(getMaterial(id), 'dispose'));

    const mounted = mountDockingScene({
      route: parseSceneRoute('?scene=docking'),
      backend: 'webgpu',
      root: root as unknown as HTMLElement,
      canvas: canvas as unknown as HTMLCanvasElement,
      scene,
      camera,
      getSession: () => session,
      setSession: () => {},
    });

    expect(mounted.render3d).toBe(true);
    const ws = mounted.workspace as DockingWorkspaceHandle;
    const initial = ws.getSnapshot();
    expect(initial.radarCorridorVisible).toBe(true);
    expect(initial.mode).toBe('radar-corridor');

    // Ruling 12: auto-dock mode button stays gated when provenManualDockings === 0
    expect(ws.setMode('auto-dock')).toBe('radar-corridor');
    expect(ws.setMode('manual-optical')).toBe('manual-optical');
    expect(ws.setMode('radar-corridor')).toBe('radar-corridor');

    // Step to Capture completes hard-docked and consumes monopropellant
    const docked = ws.stepAutoDock();
    expect(docked.captureState).toBe('hard-docked');
    expect(docked.rcsPropellantKg).toBeLessThan(docked.rcsPropellantCapacityKg);

    // Reset restores approach state cleanly
    const resetSnap = ws.reset();
    expect(resetSnap.captureState).not.toBe('hard-docked');
    expect(resetSnap.rcsPropellantKg).toBeCloseTo(resetSnap.rcsPropellantCapacityKg, 4);

    expect(mounted.update(0.05)).toBe(true);
    mounted.dispose();
    expect(scene.children).toHaveLength(0);
    expect(root.children).toHaveLength(0);
    for (const spy of sharedMatSpies) expect(spy).not.toHaveBeenCalled();
    expect(() => mounted.dispose()).not.toThrow();
  });

  it('mounts GlobeOverlayRig inside FlightMapController and disposes cleanly without leaking', () => {
    const { root, canvas } = installStubDocument();
    const scene = new Scene();
    const camera = new PerspectiveCamera(48, 16 / 9, 0.15, 60_000);
    const session = new GameSession();

    const controller = new FlightMapController(
      scene,
      root as unknown as HTMLElement,
      canvas as unknown as HTMLElement,
      {
        getExploration: () => session.getExploration(),
        getProvenRouteIds: () => session.getFrontier().provenRoutes.map(r => r.id),
        getEpochSec: () => session.getProgramState().epochSec,
      },
    );

    const overlay = controller.getGlobeOverlay();
    expect(overlay.parent?.name).toBe('orbit-map');
    controller.setActive(true);
    expect(controller.isActive()).toBe(true);
    controller.update(null, 0.016, camera);

    controller.dispose();
    expect(scene.children).toHaveLength(0);
    expect(root.children).toHaveLength(0);
    expect(overlay.parent).toBeNull();
  });

  it('enforces per-world Ops Globe camera minDistance, karmanSystem link ranges, coverage formatting, and live countdown sync (B2/B3/B5)', () => {
    const pack = WORLD_PACKS[DEFAULT_WORLD_PACK_ID];
    const aureliaOrbit = packBody(pack, 'aurelia').orbit!.semiMajorAxisM;
    expect(worldLinkRangeM('aurelia')).toBe(400_000);
    expect(worldLinkRangeM('cinder')).toBe(packBody(pack, 'cinder').orbit!.semiMajorAxisM);
    expect(worldLinkRangeM('veridis')).toBe(Math.abs(packBody(pack, 'veridis').orbit!.semiMajorAxisM - aureliaOrbit));
    expect(worldLinkRangeM('kestrel')).toBe(Math.abs(packBody(pack, 'kestrel').orbit!.semiMajorAxisM - aureliaOrbit));

    expect(formatCoveragePercent(0)).toBe('0.0%');
    expect(formatCoveragePercent(0.000069)).toBe('0.01%');
    expect(formatCoveragePercent(0.1234)).toBe('12.3%');

    const { root, canvas } = installStubDocument();
    const scene = new Scene();
    const camera = new PerspectiveCamera(48, 16 / 9, 0.15, 60_000);
    const session = new GameSession();

    const mounted = mountOpsGlobeScene({
      route: parseSceneRoute('?scene=ops&fresh=1'),
      backend: 'webgpu',
      root: root as unknown as HTMLElement,
      canvas: canvas as unknown as HTMLCanvasElement,
      scene,
      camera,
      getSession: () => session,
      setSession: () => {},
    });

    const ws = mounted.workspace as OpsGlobeWorkspaceHandle;
    const hudEl = root.children[0]!;
    const covText = hudEl.querySelector('[data-ops="coverage"]')?.textContent ?? '';
    expect(covText).not.toBe('0.0%');
    expect(covText).not.toBe('0.00%');
    expect(Number.parseFloat(covText)).toBeGreaterThan(0);

    // B2: Zooming hard in on Aurelia/Veridis/Kestrel/Cinder never drops camera below radiusUnits * 1.15
    for (const w of ['aurelia', 'veridis', 'kestrel', 'cinder'] as const) {
      ws.setWorld(w);
      const minExpected = globeRadiusUnitsForWorld(w) * 1.15;
      for (let i = 0; i < 20; i++) {
        const wheelEv = Object.assign(new Event('wheel', { cancelable: true }), { deltaY: -10_000 });
        canvas.dispatchEvent(wheelEv);
      }
      for (let i = 0; i < 10; i++) mounted.update(0.25);
      expect(camera.position.length()).toBeGreaterThanOrEqual(minExpected - 1e-6);
    }

    // B3: Live intelTier and provenLaunchCount sync into idle countdown automatically
    ws.setWorld('aurelia');
    expect(ws.getCountdownState().intelTier).toBe('windsock');
    expect(ws.getCountdownState().quickLaunchUnlocked).toBe(false);
    session.recordSatelliteScan('aurelia', 52, 400, 'weather');
    session.recordProvenLaunch('orbiter-1');
    const syncedCd = ws.getCountdownState();
    expect(syncedCd.intelTier).toBe('weather-satellite');
    expect(syncedCd.quickLaunchUnlocked).toBe(true);

    mounted.dispose();
  });

  it('reveals both airfields in exploration fog on qualified frontier route proof and keeps docking override & comms clean (B4/B5)', () => {
    const session = new GameSession();
    const northRidge = getFrontierAirfield('north-ridge');
    expect(isPointExplored(session.getExploration(), 'aurelia', northRidge.latDeg, northRidge.lonDeg)).toBe(false);

    const proveRes = session.proveFrontierRoute(
      {
        originId: 'desert',
        destinationId: 'north-ridge',
        aircraftBlueprintId: 'xplane-0',
        manualTakeoff: true,
        reachedCruise: true,
        manualLanding: true,
        landedSafely: true,
        payloadKg: 1200,
        fuelBurnKg: 420,
        flightDurationSec: 3600,
        epochSec: 10_000,
      },
      {
        takeoffRollSeaLevelM: 320,
        landingRollSeaLevelM: 300,
        maxCrosswindMS: 18,
      },
    );
    expect(proveRes.qualified).toBe(true);
    expect(isPointExplored(session.getExploration(), 'aurelia', northRidge.latDeg, northRidge.lonDeg)).toBe(true);

    // B4 + B5: Docking stepAutoDock does not leak allowAutoDockOverride; comms reports LOCAL CREW + real ground link
    const { root, canvas } = installStubDocument();
    const scene = new Scene();
    const camera = new PerspectiveCamera(48, 16 / 9, 0.15, 60_000);
    const mounted = mountDockingScene({
      route: parseSceneRoute('?scene=docking'),
      backend: 'webgpu',
      root: root as unknown as HTMLElement,
      canvas: canvas as unknown as HTMLCanvasElement,
      scene,
      camera,
      getSession: () => session,
      setSession: () => {},
    });

    const ws = mounted.workspace as DockingWorkspaceHandle;
    const hudEl = root.children[0]!;
    const commsText = hudEl.querySelector('[data-dock="comms"]')?.textContent ?? '';
    expect(commsText).toContain('LOCAL CREW');
    expect(commsText).toContain('DIRECT');

    const docked = ws.stepAutoDock();
    expect(docked.captureState).toBe('hard-docked');
    expect(docked.autoDockUnlocked).toBe(false);
    expect(ws.setMode('auto-dock')).toBe('radar-corridor');

    mounted.dispose();
  });
});
