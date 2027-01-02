import { afterEach, describe, expect, it, vi } from 'vitest';
import { Mesh, PerspectiveCamera, Scene } from 'three/webgpu';
import { formatSceneRoute, parseSceneRoute } from '../../src/contracts/scenes.ts';
import { ORBITER_1, SOUNDING_0, XPLANE_0 } from '../../src/data/craft.ts';
import { MATERIAL_IDS } from '../../src/data/materials.ts';
import { resolveSlice2Route } from '../../src/facilities/spacecenter/catalog.ts';
import { DEFAULT_ROCKET_DESIGN } from '../../src/facilities/teststand/testStandConfig.ts';
import { runBlueprintSim } from '../../src/facilities/simulator/index.ts';
import { getMaterial } from '../../src/hardware/materials.ts';
import { analyzeEngine, designKey } from '../../src/program/engineArchitect.ts';
import {
  evaluateBurnTelemetry,
  getEngineMaturityMetrics,
  HARDWARE_FAULT_CATALOG,
} from '../../src/program/hardwareFaults.ts';
import { GameSession, STARTER_ENGINES } from '../../src/program/session.ts';
import { deriveAircraftPerformanceSpec } from '../../src/program/sessionWave6.ts';
import { createVerifiedKnowledgeState } from '../../src/program/simFidelity.ts';
import { mountLunarScene, type LunarWorkspaceHandle } from '../../src/app/lunarScene.ts';
import { saveVabCraft } from '../../src/app/sessionHost.ts';

class StubElement extends EventTarget {
  className = '';
  textContent = '';
  innerHTML = '';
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
    if (selector === '[data-lunar-warp]') {
      return ['1', '10', '50'].map((w) => {
        const b = new StubElement('button');
        b.dataset.lunarWarp = w;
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

describe('Wave 6 live routing, GameSession persistence & Lunar scene wiring', () => {
  it('parses ?scene=frontier and ?scene=lunar without changing empty Slice 0 route or Space Center dock routes', () => {
    expect(parseSceneRoute('')).toEqual({
      scene: 'flight',
      site: 'desert',
      craft: 'xplane-0',
      time: 'day',
      autostart: false,
    });

    const frontierRoute = parseSceneRoute('?scene=frontier&time=twilight');
    expect(frontierRoute.scene).toBe('frontier');
    expect(formatSceneRoute(frontierRoute)).toBe('?scene=frontier&time=twilight');

    const lunarRoute = parseSceneRoute('?scene=lunar');
    expect(lunarRoute.scene).toBe('lunar');
    expect(formatSceneRoute(lunarRoute)).toBe('?scene=lunar&time=day');

    expect(resolveSlice2Route('frontier', 'day').scene).toBe('frontier');
    expect(resolveSlice2Route('lunar', 'twilight')).toMatchObject({
      scene: 'lunar',
      time: 'twilight',
    });
  });

  it('persists frontier routes, awards outpost unlock bonuses, advances calendar, and migrates older saves', () => {
    const session = new GameSession();
    expect(session.getFrontier().provenRoutes).toEqual([]);
    const startDate = session.getSnapshot().calendarDate;
    const startFunds = session.getSnapshot().funds;
    const startPrestige = session.getSnapshot().prestige;

    // Rejected report (non-manual takeoff) does not advance calendar or mutate frontier
    const bad = session.proveFrontierRoute({
      aircraftBlueprintId: 'xplane-0',
      originId: 'cape',
      destinationId: 'saltwater-dock',
      manualTakeoff: false,
      reachedCruise: true,
      manualLanding: true,
      landedSafely: true,
      payloadKg: 1500,
      fuelBurnKg: 180,
      flightDurationSec: 1200,
      epochSec: 100,
    });
    expect(bad.qualified).toBe(false);
    expect(session.getSnapshot().calendarDate).toBe(startDate);

    // OVERWEIGHT XPLANE_0 is rejected at unfeasible STOL strips (canyon-ore & red-mesa-radar)
    for (const dest of ['canyon-ore', 'red-mesa-radar'] as const) {
      const overweight = session.proveFrontierRoute({
        aircraftBlueprintId: 'xplane-0',
        originId: 'desert',
        destinationId: dest,
        manualTakeoff: true,
        reachedCruise: true,
        manualLanding: true,
        landedSafely: true,
        payloadKg: 1500,
        fuelBurnKg: 180,
        flightDurationSec: 1200,
        epochSec: 100,
      });
      expect(overweight.qualified).toBe(false);
      expect(overweight.rejectionReasons.length).toBeGreaterThan(0);
    }
    expect(session.getSnapshot().calendarDate).toBe(startDate);
    expect(session.getFrontier().provenRoutes).toEqual([]);

    // Feasible cape -> saltwater-dock route qualifies with XPLANE_0 and advances calendar by 1 day
    const proven = session.proveFrontierRoute({
      aircraftBlueprintId: 'xplane-0',
      originId: 'cape',
      destinationId: 'saltwater-dock',
      manualTakeoff: true,
      reachedCruise: true,
      manualLanding: true,
      landedSafely: true,
      payloadKg: 2500,
      fuelBurnKg: 180,
      flightDurationSec: 1200,
      epochSec: 100,
    });
    expect(proven.qualified).toBe(true);
    expect(proven.route).toBeDefined();
    expect(session.getSnapshot().calendarDate).toBe('1951-01-02');
    expect(session.getFrontier().provenRoutes).toHaveLength(1);

    // Automated sortie completes the 4,500 kg Saltwater Dock milestone -> awards prestige & funds!
    const sortie = session.dispatchFrontierSortie(proven.route!.id, 2000);
    expect(sortie.newlyUnlockedMilestones.map((m) => m.id)).toEqual(['saltwater-cryo-dock-active']);
    expect(session.getSnapshot().calendarDate).toBe('1951-01-03');
    expect(session.getSnapshot().funds).toBeGreaterThan(startFunds);
    expect(session.getSnapshot().prestige).toBeGreaterThan(startPrestige);

    // Round-trip persistence
    const restored = GameSession.fromJSON(session.toJSON());
    expect(restored.getFrontier()).toEqual(session.getFrontier());

    // Backward-compatible migration of legacy JSON lacking frontier & engineMaturities
    const legacy = JSON.parse(session.toJSON()) as Record<string, unknown>;
    delete legacy.frontier;
    delete legacy.engineMaturities;
    const migrated = GameSession.fromJSON(JSON.stringify(legacy));
    expect(migrated.getFrontier().provenRoutes).toEqual([]);
    expect(getEngineMaturityMetrics(migrated.getEngineMaturity(DEFAULT_ROCKET_DESIGN)).maturityLabel).toBe('PROTOTYPE');

    // Aircraft performance derivation produces valid positive STOL metrics for XPLANE_0
    const spec = deriveAircraftPerformanceSpec(XPLANE_0);
    expect(spec.blueprintId).toBe('xplane-0');
    expect(spec.takeoffRollSeaLevelM).toBeGreaterThan(200);
    expect(spec.landingRollSeaLevelM).toBeGreaterThan(150);
    expect(spec.maxCrosswindMS).toBeGreaterThan(7);
  });

  it('persists EngineMaturity and root-cause fixes keyed by designKey and tightens Blueprint Sim fan', () => {
    const session = new GameSession();
    const initial = session.getEngineMaturity(DEFAULT_ROCKET_DESIGN);
    expect(initial.designKey).toBe(designKey(DEFAULT_ROCKET_DESIGN));
    expect(getEngineMaturityMetrics(initial).maturityLabel).toBe('PROTOTYPE');

    // Simulate Test Stand burn revealing combustion-instability, persist via setEngineMaturity
    const burned = evaluateBurnTelemetry(initial, {
      burnDurationSec: 20,
      throttle: 1.0,
      environment: 'sea-level',
      source: 'test-stand',
    }).maturity;
    session.setEngineMaturity(burned);
    expect(session.getEngineMaturity(DEFAULT_ROCKET_DESIGN).totalBurnSec).toBe(20);

    // Apply root-cause fix via GameSession domain command
    const fixed = session.applyEngineFaultFix(DEFAULT_ROCKET_DESIGN, 'combustion-instability');
    expect(fixed.faults.find((f) => f.id === 'combustion-instability')?.status).toBe('resolved');

    // Reload from JSON and verify fix + accumulated burn survived
    const reloaded = GameSession.fromJSON(session.toJSON());
    const reloadedMaturity = reloaded.getEngineMaturity(DEFAULT_ROCKET_DESIGN);
    expect(reloadedMaturity.totalBurnSec).toBe(20);
    expect(reloadedMaturity.faults.find((f) => f.id === 'combustion-instability')?.status).toBe('resolved');

    // Verify Blueprint Simulator apogee uncertainty fan tightens from prototype -> tested
    const knowledge = createVerifiedKnowledgeState();
    const protoReport = runBlueprintSim(SOUNDING_0, 'cape', knowledge, { engineMaturity: initial });
    const testedReport = runBlueprintSim(SOUNDING_0, 'cape', knowledge, { engineMaturity: reloadedMaturity });
    expect(testedReport.apogeeBand.spread).toBeLessThan(protoReport.apogeeBand.spread);
  });

  it('applies fixMassKg and marginBonus cleanly in certifyEngine, re-syncs certified engines on later fixes, seeds starters as TESTED, and survives corrupt maturity JSON', () => {
    const session = new GameSession();

    // Starter engines are seeded as TESTED (60s / 2 runs) on Day 1
    for (const starter of STARTER_ENGINES) {
      const m = session.getEngineMaturity(starter.design);
      expect(m.totalBurnSec).toBe(60);
      expect(m.burnRuns).toBe(2);
      expect(getEngineMaturityMetrics(m).maturityLabel).toBe('TESTED');
    }

    // 1) Apply root-cause fix BEFORE certifyEngine -> cert.spec.dryMassKg preserves +fixMassKg
    const baseAnalysis = analyzeEngine(session.getProgramState(), DEFAULT_ROCKET_DESIGN);
    const burn1 = evaluateBurnTelemetry(session.getEngineMaturity(DEFAULT_ROCKET_DESIGN), {
      burnDurationSec: 20, throttle: 1.0, environment: 'sea-level', source: 'test-stand',
    }).maturity;
    session.setEngineMaturity(burn1);
    session.applyEngineFaultFix(DEFAULT_ROCKET_DESIGN, 'combustion-instability');

    const fix1Mass = HARDWARE_FAULT_CATALOG['combustion-instability'].fixMassKg;
    const fix1Margin = HARDWARE_FAULT_CATALOG['combustion-instability'].marginDelta;
    const cert1 = session.certifyEngine('K-1 Fixed', DEFAULT_ROCKET_DESIGN, 20, 1);
    expect(cert1.spec.dryMassKg).toBeCloseTo(baseAnalysis.dryMassKg + fix1Mass, 5);
    expect(cert1.analysis.dryMassKg).toBeCloseTo(baseAnalysis.dryMassKg + fix1Mass, 5);
    expect(cert1.analysis.designMargin).toBeCloseTo(baseAnalysis.designMargin + fix1Margin, 5);
    expect(cert1.analysis.thrustWeightRatio).toBeLessThan(baseAnalysis.thrustWeightRatio);

    // 2) Discover and fix a SECOND fault AFTER certification -> already-certified engine re-syncs automatically
    const burn2 = evaluateBurnTelemetry(session.getEngineMaturity(DEFAULT_ROCKET_DESIGN), {
      burnDurationSec: 30, throttle: 0.7, environment: 'sea-level', source: 'test-stand',
    }).maturity;
    session.setEngineMaturity(burn2);
    session.applyEngineFaultFix(DEFAULT_ROCKET_DESIGN, 'thermal-soakback');

    const fix2Mass = HARDWARE_FAULT_CATALOG['thermal-soakback'].fixMassKg;
    const fix2Margin = HARDWARE_FAULT_CATALOG['thermal-soakback'].marginDelta;
    const synced = session.getSnapshot().certifiedEngines.find(e => e.id === cert1.id)!;
    expect(synced.spec.dryMassKg).toBeCloseTo(baseAnalysis.dryMassKg + fix1Mass + fix2Mass, 5);
    expect(synced.analysis.designMargin).toBeCloseTo(baseAnalysis.designMargin + fix1Margin + fix2Margin, 5);

    // 3) Corrupt engineMaturities JSON entries (unknown propellant / invalid parameters) never throw
    const corrupt = JSON.parse(session.toJSON()) as Record<string, unknown>;
    corrupt.engineMaturities = {
      badProp: {
        design: { kind: 'rocket', propellant: 'unobtanium', cycle: 'pressure-fed', cooling: 'film', nozzleAlloy: 'stainless', chamberPressureBar: 20, throatDiameterM: 0.15, expansionRatio: 5 },
        totalBurnSec: 10,
      },
      badRange: {
        design: { kind: 'rocket', propellant: 'kerolox', cycle: 'expander', cooling: 'film', nozzleAlloy: 'stainless', chamberPressureBar: 9999, throatDiameterM: 0.15, expansionRatio: 5 },
        totalBurnSec: 10,
      },
    };
    expect(() => GameSession.fromJSON(JSON.stringify(corrupt))).not.toThrow();

    // 4) Multi-stage VAB craft preserves orbiter-1 launch framing in saveVabCraft
    const savedMulti = saveVabCraft(session, ORBITER_1, 'vab');
    expect(savedMulti.craft).toBe('orbiter-1');
  });

  it('mounts ?scene=lunar with CinderSurfaceScene, CINDER_LANDER_1, stepToTouchdown, WebGL fallback, and clean disposal', () => {
    const { root, canvas } = installStubDocument();
    const scene = new Scene();
    const camera = new PerspectiveCamera(48, 16 / 9, 0.15, 60_000);
    const session = new GameSession();
    const sharedMatSpies = MATERIAL_IDS.map((id) => vi.spyOn(getMaterial(id), 'dispose'));

    const mounted = mountLunarScene({
      route: parseSceneRoute('?scene=lunar'),
      backend: 'webgl',
      root: root as unknown as HTMLElement,
      canvas: canvas as unknown as HTMLCanvasElement,
      scene,
      camera,
      getSession: () => session,
      setSession: () => {},
    });

    expect(mounted.render3d).toBe(true);
    expect(scene.children).toHaveLength(1);
    // WebGL fallback replaces ExhaustPlume TSL NodeMaterial cleanly
    scene.traverse((node) => {
      if (node instanceof Mesh) {
        for (const mat of [node.material].flat()) {
          expect('isNodeMaterial' in mat && Boolean((mat as { isNodeMaterial?: unknown }).isNodeMaterial)).toBe(false);
        }
      }
    });

    const workspace = mounted.workspace as LunarWorkspaceHandle;
    const plan = workspace.getTransferPlan();
    expect(Math.round(plan.tliDeltaVMS)).toBe(3107);
    expect(Math.round(plan.loiDeltaVMS)).toBe(851);

    const landed = workspace.stepToTouchdown();
    expect(landed.descentPhase).toBe('landed');
    expect(landed.aglM).toBe(0);
    expect(landed.touchdownVerticalSpeedMS).not.toBeNull();
    expect(Math.abs(landed.touchdownVerticalSpeedMS!)).toBeLessThan(3);
    expect(workspace.getSnapshot().descentPhase).toBe('landed');
    expect(mounted.getSnapshot()?.phase).toBe('landed');

    mounted.dispose();
    expect(scene.children).toHaveLength(0);
    expect(root.children).toHaveLength(0);
    for (const spy of sharedMatSpies) expect(spy).not.toHaveBeenCalled();

    // Idempotent second dispose
    expect(() => mounted.dispose()).not.toThrow();
  });
});
