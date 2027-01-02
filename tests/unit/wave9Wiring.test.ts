import { afterEach, describe, expect, it, vi } from 'vitest';
import { PerspectiveCamera, Scene } from 'three/webgpu';
import { formatSceneRoute, parseSceneRoute } from '../../src/contracts/scenes.ts';
import { MATERIAL_IDS } from '../../src/data/materials.ts';
import { BASE_CAPABILITIES } from '../../src/data/tech.ts';
import { resolveSlice2Route } from '../../src/facilities/spacecenter/catalog.ts';
import { createWorkbenchWorkspace } from '../../src/facilities/workbench/index.ts';
import { getMaterial } from '../../src/hardware/materials.ts';
import { GameSession } from '../../src/program/session.ts';
import { BARGE_DECK_RADIUS_M, PAD_RADIUS_M } from '../../src/sim/boosterRecovery.ts';
import { mountAlienScene, type AlienWorkspaceHandle } from '../../src/app/alienScene.ts';
import { mountRecoveryScene, type RecoveryWorkspaceHandle } from '../../src/app/recoveryScene.ts';

class StubClassList {
  private readonly set = new Set<string>();
  toggle(cls: string, force?: boolean): boolean {
    if (force === undefined) {
      if (this.set.has(cls)) { this.set.delete(cls); return false; }
      this.set.add(cls); return true;
    }
    if (force) this.set.add(cls); else this.set.delete(cls);
    return force;
  }
  contains(cls: string): boolean { return this.set.has(cls); }
}

class StubElement extends EventTarget {
  className = '';
  textContent = '';
  innerHTML = '';
  value = '';
  type = '';
  ariaLabel = '';
  title = '';
  hidden = false;
  disabled = false;
  selected = false;
  clientWidth = 1600;
  clientHeight = 900;
  dataset: Record<string, string> = {};
  style: Record<string, string> = { touchAction: 'auto', setProperty: (() => {}) as unknown as string };
  readonly classList = new StubClassList();
  parent: StubElement | null = null;
  readonly children: StubElement[] = [];
  readonly attrs = new Map<string, string>();
  private readonly subEls = new Map<string, StubElement>();

  constructor(readonly tagName: string) {
    super();
    this.style = Object.assign({ touchAction: 'auto' }, { setProperty() {} }) as unknown as Record<string, string>;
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

  replaceChildren(...nodes: StubElement[]): void {
    for (const c of this.children) c.parent = null;
    this.children.length = 0;
    this.append(...nodes);
  }

  contains(node: unknown): boolean {
    if (node === this) return true;
    return this.children.some(c => c.contains(node));
  }

  focus(): void {
    (globalThis.document as unknown as { activeElement: unknown }).activeElement = this;
  }

  allText(): string {
    return [this.textContent, ...this.children.map(c => c.allText())].filter(Boolean).join(' ');
  }

  remove(): void {
    if (!this.parent) return;
    const idx = this.parent.children.indexOf(this);
    if (idx >= 0) this.parent.children.splice(idx, 1);
    this.parent = null;
  }

  getBoundingClientRect() {
    return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight };
  }

  findByData(key: string, value: string): StubElement | null {
    if (this.dataset[key] === value) return this;
    for (const c of this.children) {
      const hit = c.findByData(key, value);
      if (hit) return hit;
    }
    return null;
  }

  querySelector(selector: string): StubElement | null {
    const dataMatch = /^\[data-([a-z-]+)="([^"]+)"\]$/.exec(selector);
    if (dataMatch) {
      const camel = dataMatch[1]!.replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
      const found = this.findByData(camel, dataMatch[2]!);
      if (found) return found;
    }
    let el = this.subEls.get(selector);
    if (!el) {
      el = new StubElement('span');
      this.subEls.set(selector, el);
    }
    return el;
  }

  querySelectorAll(selector: string): StubElement[] {
    if (selector === '[data-alien-world]') {
      return ['veridis', 'kestrel'].map(w => {
        const b = new StubElement('button');
        b.dataset.alienWorld = w;
        return b;
      });
    }
    if (selector === '[data-rec-mode]') {
      return ['chute-splashdown', 'barge-propulsive', 'rtls-pad'].map(m => {
        const b = new StubElement('button');
        b.dataset.recMode = m;
        return b;
      });
    }
    if (selector === '[data-rec-warp]') {
      return ['1', '10'].map(w => {
        const b = new StubElement('button');
        b.dataset.recWarp = w;
        return b;
      });
    }
    if (selector === '[data-rec-hw]') {
      return ['injector', 'restarts', 'gps', 'radar'].map(h => {
        const b = new StubElement('button');
        b.dataset.recHw = h;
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
    value: {
      activeElement: null,
      createElement: (tag: string) => new StubElement(tag),
    },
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

describe('Wave 9 live wiring: Flyable Alien Worlds, Workbench Systems/ECLSS/LES & Booster Recovery', () => {
  it('parses/formats ?scene=recovery while preserving Slice 0 empty route and v1/v2 session saves', () => {
    expect(parseSceneRoute('')).toEqual({
      scene: 'flight',
      site: 'desert',
      craft: 'xplane-0',
      time: 'day',
      autostart: false,
    });

    const recRoute = parseSceneRoute('?scene=recovery&time=twilight');
    expect(recRoute.scene).toBe('recovery');
    expect(recRoute.time).toBe('twilight');
    expect(formatSceneRoute(recRoute)).toBe('?scene=recovery&time=twilight');

    expect(resolveSlice2Route('recovery', 'day')).toMatchObject({
      scene: 'recovery',
      site: 'cape',
      craft: 'orbiter-1',
    });

    // Legacy v1 save round-trips without error
    const session = new GameSession('Wave 9 Agency');
    const raw = JSON.parse(session.toJSON()) as Record<string, unknown>;
    raw.version = 1;
    delete raw.exploration;
    delete raw.provenLaunchFamilies;
    delete raw.provenManualDockings;
    const migrated = GameSession.fromJSON(JSON.stringify(raw));
    expect(migrated.getSnapshot().agencyName).toBe('Wave 9 Agency');
  });

  it('wires AlienFlightSim and evaluateAlienAircraftSuitability into ?scene=alien for Veridis jet takeoff and Kestrel rocket hop', () => {
    const { root, canvas } = installStubDocument();
    const scene = new Scene();
    const camera = new PerspectiveCamera(48, 16 / 9, 0.15, 60_000);
    const session = new GameSession();
    const sharedMatSpies = MATERIAL_IDS.map(id => vi.spyOn(getMaterial(id), 'dispose'));

    const mounted = mountAlienScene({
      route: parseSceneRoute('?scene=alien&world=veridis'),
      backend: 'webgpu',
      root: root as unknown as HTMLElement,
      canvas: canvas as unknown as HTMLCanvasElement,
      scene,
      camera,
      getSession: () => session,
      setSession: () => {},
    });

    const ws = mounted.workspace as AlienWorkspaceHandle;
    const veridisSuit = ws.getSuitability();
    expect(veridisSuit.worldId).toBe('veridis');
    expect(veridisSuit.jetCombustionCapable).toBe(true);
    expect(veridisSuit.takeoffRollRatioToEarth).toBeLessThan(0.55);
    expect(Math.abs(mounted.minimumClearanceM())).toBeLessThan(1e-3);

    // Fly Veridis takeoff & climb demo
    const veridisAirborne = ws.runFlightDemo();
    expect(veridisAirborne.phase).toBe('airborne');
    expect(veridisAirborne.onGround).toBe(false);
    expect(veridisAirborne.aglM).toBeGreaterThan(200);
    expect(veridisAirborne.airspeedMS).toBeGreaterThan(40);
    expect(ws.getFlightSnapshot().aglM).toBe(veridisAirborne.aglM);
    expect(mounted.update(0.05)).toBe(true);

    // Reset returns cleanly to surface with 0.00 m clearance
    const resetV = ws.resetFlight();
    expect(resetV.phase).toBe('ground');
    expect(resetV.aglM).toBe(0);
    expect(Math.abs(mounted.minimumClearanceM())).toBeLessThan(1e-3);

    // Switch to Kestrel: verifies jet flameout warning, runs canyon rocket hop, lands softly with 0.00 m clearance
    ws.setWorld('kestrel');
    const kestrelSuit = ws.getSuitability();
    expect(kestrelSuit.worldId).toBe('kestrel');
    expect(kestrelSuit.jetCombustionCapable).toBe(false);
    expect(kestrelSuit.flightCapable).toBe(true);
    const hudEl = root.children[0]!;
    expect(hudEl.querySelector('[data-alien="suit-badge"]')?.textContent).toContain('JET FLAMEOUT');

    const hopped = ws.runFlightDemo();
    expect(hopped.phase).toBe('landed');
    expect(hopped.onGround).toBe(true);
    expect(hopped.maxAglM).toBeGreaterThan(95);
    expect(Math.abs(hopped.touchdownVerticalSpeedMS ?? 99)).toBeLessThan(2.0);
    expect(Math.abs(mounted.minimumClearanceM())).toBeLessThan(1e-3);

    mounted.dispose();
    expect(scene.children).toHaveLength(0);
    expect(root.children).toHaveLength(0);
    for (const spy of sharedMatSpies) expect(spy).not.toHaveBeenCalled();
    expect(() => mounted.dispose()).not.toThrow();
  });

  it('wires 4. Systems & ECLSS tab, zero-RNG reliability badge, and Pad LES Abort into WorkbenchWorkspace', () => {
    const { root, canvas } = installStubDocument();
    const scene = new Scene();
    const camera = new PerspectiveCamera(45, 16 / 9, 0.1, 200);
    const sharedMatSpies = MATERIAL_IDS.map(id => vi.spyOn(getMaterial(id), 'dispose'));

    const ws = createWorkbenchWorkspace({
      scene,
      camera,
      root: root as unknown as HTMLElement,
      canvas: canvas as unknown as HTMLElement,
      capabilities: BASE_CAPABILITIES,
    });

    ws.setActiveTab('systems');
    const initial = ws.getSystemsEvaluation();
    // Default Mercury capsule starts as 0h prototype battery-only -> surfaces actionable risks
    expect(initial.evaluation.reliabilityVerdict.provenSafe).toBe(false);
    expect(initial.evaluation.reliabilityVerdict.riskCodes).toContain('unqualified-prototype');

    const host = root.children[0]!;
    const relInitial = host.findByData('wbSys', 'reliability');
    expect(relInitial?.textContent).not.toContain('PROVEN SAFE');

    // Upgrade to Solar + 24h Ground Qualification + 4.5 m² radiator -> PROVEN SAFE · 0 SINGLE-POINT FAILURES
    const proven = ws.updateSystems({
      powerSource: 'solar',
      busRedundancy: 'dual-bus',
      radiatorAreaM2: 4.5,
      coolantLoops: 2,
      eclssMode: 'regenerative-closed',
      eclssRedundancy: 'redundant',
      radioClass: 'sband-medium',
      abortSystem: 'launch-escape-tower',
      qualificationHours: 24,
    });
    expect(proven.evaluation.reliabilityVerdict.provenSafe).toBe(true);
    expect(proven.evaluation.reliabilityVerdict.zeroSinglePointFailures).toBe(true);
    expect(proven.evaluation.reliabilityVerdict.unplannedFailureRisk).toBe(0);

    const relProven = host.findByData('wbSys', 'reliability');
    expect(relProven?.children[0]?.textContent).toContain('PROVEN SAFE');

    // 1-click Pad LES Abort test reports real pull-away G-load & 2s separation clearance
    const abortOk = ws.testPadAbort();
    expect(abortOk.survived).toBe(true);
    expect(abortOk.peakPullAwayG).toBeGreaterThan(5);
    expect(abortOk.separationClearance2sM).toBeGreaterThan(100);
    expect(host.findByData('wbSys', 'les-result')?.textContent).toContain('CREW SURVIVED');

    // Removing abort system fails cleanly with no-abort-system
    ws.updateSystems({ abortSystem: 'none' });
    const abortNone = ws.testPadAbort();
    expect(abortNone.survived).toBe(false);
    expect(abortNone.outcome).toBe('no-abort-system');

    ws.dispose();
    expect(root.children).toHaveLength(0);
    for (const spy of sharedMatSpies) expect(spy).not.toHaveBeenCalled();
  });

  it('routes shared Tab 4 controls to WorkbenchDesign single source of truth, persists Tab 4 settings across save/reload, and updates live readouts while dragging Radiator Area slider', () => {
    const { root, canvas } = installStubDocument();
    const scene = new Scene();
    const camera = new PerspectiveCamera(45, 16 / 9, 0.1, 200);
    const session = new GameSession('Systems Persistence Agency');

    const ws = createWorkbenchWorkspace({
      scene,
      camera,
      root: root as unknown as HTMLElement,
      canvas: canvas as unknown as HTMLElement,
      capabilities: BASE_CAPABILITIES,
      onSaveComponent: d => { session.saveComponent({ id: d.id, name: d.name, design: d }); },
    });

    ws.setActiveTab('systems');
    const host = root.children[0]!;

    // Toggle Dual-Bus, Coolant Loops, and ECLSS Mode via Tab 4 controls -> mutates design.buses & design.spec.eclss directly
    const busBtn = host.findByData('wbSysCtrl', 'bus-redundancy')!;
    const loopsBtn = host.findByData('wbSysCtrl', 'coolant-loops')!;
    const eclssSel = host.findByData('wbSysCtrl', 'eclss-mode')!;
    expect(ws.getDesign().buses.powerRedundant).toBe(true);
    expect(ws.getDesign().buses.coolantLoop).toBe(true);
    expect(ws.getDesign().spec.eclss).toBe('expendable');

    busBtn.dispatchEvent(new Event('click'));
    expect(ws.getDesign().buses.powerRedundant).toBe(false);
    host.findByData('wbSysCtrl', 'coolant-loops')!.dispatchEvent(new Event('click'));
    expect(ws.getDesign().buses.coolantLoop).toBe(false);
    const eclssCtrl = host.findByData('wbSysCtrl', 'eclss-mode')!;
    eclssCtrl.value = 'regenerative-closed';
    eclssCtrl.dispatchEvent(new Event('change'));
    expect(ws.getDesign().spec.eclss).toBe('regenerative');
    expect(loopsBtn).toBeDefined();
    expect(eclssSel).toBeDefined();

    // Re-enable Dual-Bus & 2 Coolant Loops and configure all persisted Tab 4 settings
    ws.updateSystems({
      powerSource: 'solar',
      busRedundancy: 'dual-bus',
      radiatorAreaM2: 4.5,
      coolantLoops: 2,
      eclssMode: 'regenerative-closed',
      eclssRedundancy: 'redundant',
      radioClass: 'xband-dish',
      abortSystem: 'launch-escape-tower',
      qualificationHours: 24,
    });
    expect(ws.getDesign().buses.powerRedundant).toBe(true);
    expect(ws.getDesign().buses.coolantLoop).toBe(true);
    expect(ws.getDesign().spec.eclss).toBe('regenerative');

    // Bottom qualification strip stays in sync with Tab 4 Ground Qualification (no contradiction)
    const strip = host.children.find(c => c.className === 'km-wb-strip')!;
    expect(strip.allText()).toContain('QUALIFIED (24H)');

    // B3: Focus Radiator Area slider, drag to 0.2 m², verify live Thermal Bus & Reliability DOM update while slider keeps focus
    const radSlider = host.findByData('wbSysCtrl', 'radiator-area')!;
    radSlider.focus();
    expect(document.activeElement).toBe(radSlider);
    radSlider.value = '0.2';
    radSlider.dispatchEvent(new Event('input'));

    expect(document.activeElement).toBe(radSlider);
    expect(host.contains(radSlider)).toBe(true);
    const thermalText = host.findByData('wbSys', 'thermal')?.allText() ?? '';
    const relText = host.findByData('wbSys', 'reliability')?.allText() ?? '';
    expect(thermalText).toContain('OVERHEAT');
    expect(relText).not.toContain('PROVEN SAFE');
    expect(relText).toContain('ACTIONABLE RISK');

    // Restore 4.5 m² radiator, save to GameSession, serialize/deserialize, and reload into a fresh workspace
    (document as unknown as { activeElement: unknown }).activeElement = null;
    ws.updateSystems({ radiatorAreaM2: 4.5 });
    const savedEntry = session.saveComponent({ id: ws.getDesign().id, name: ws.getDesign().name, design: ws.getDesign() });
    const reloadedSession = GameSession.fromJSON(session.toJSON());
    const reloaded = reloadedSession.getSavedComponents().find(c => c.id === savedEntry.id)!;
    expect(reloaded).toBeDefined();
    expect(reloaded.design.systems).toEqual({
      powerSource: 'solar',
      radiatorAreaM2: 4.5,
      radioClass: 'xband-dish',
      abortSystem: 'launch-escape-tower',
      eclssRedundancy: 'redundant',
      qualificationHours: 24,
    });
    expect(reloaded.design.buses.powerRedundant).toBe(true);
    expect(reloaded.design.buses.coolantLoop).toBe(true);
    expect(reloaded.design.spec.eclss).toBe('regenerative');

    const root2 = new StubElement('div');
    const ws2 = createWorkbenchWorkspace({
      scene: new Scene(),
      camera: new PerspectiveCamera(45, 16 / 9, 0.1, 200),
      root: root2 as unknown as HTMLElement,
      canvas: canvas as unknown as HTMLElement,
      capabilities: BASE_CAPABILITIES,
      initialDesign: reloaded.design,
    });
    const eval2 = ws2.getSystemsEvaluation();
    expect(eval2.design.powerSource).toBe('solar');
    expect(eval2.design.radiatorAreaM2).toBe(4.5);
    expect(eval2.design.radioClass).toBe('xband-dish');
    expect(eval2.design.abortSystem).toBe('launch-escape-tower');
    expect(eval2.design.eclssRedundancy).toBe('redundant');
    expect(eval2.design.qualificationHours).toBe(24);
    expect(eval2.evaluation.reliabilityVerdict.provenSafe).toBe(true);

    ws.dispose();
    ws2.dispose();
  });

  it('mounts ?scene=recovery with BoosterRecoverySim, Ruling 21 toggles, barge/RTLS/chute recovery, exact grounding, and clean disposal', () => {
    const { root, canvas } = installStubDocument();
    const scene = new Scene();
    const camera = new PerspectiveCamera(48, 16 / 9, 0.15, 60_000);
    const session = new GameSession();
    const sharedMatSpies = MATERIAL_IDS.map(id => vi.spyOn(getMaterial(id), 'dispose'));

    const mounted = mountRecoveryScene({
      route: parseSceneRoute('?scene=recovery'),
      backend: 'webgpu',
      root: root as unknown as HTMLElement,
      canvas: canvas as unknown as HTMLCanvasElement,
      scene,
      camera,
      getSession: () => session,
      setSession: () => {},
    });

    expect(mounted.render3d).toBe(true);
    const ws = mounted.workspace as RecoveryWorkspaceHandle;

    // Default Barge Propulsive: Pintle 12% + TEA-TEB 3 + GPS 4 + Radar -> sticks upright barge landing
    expect(ws.getCapabilities().canHover).toBe(true);
    expect(ws.getCapabilities().navPositionErrorM).toBeLessThanOrEqual(4);
    const bargeLand = ws.stepToTouchdown();
    expect(bargeLand.outcome).toBe('recovered-barge');
    expect(bargeLand.recoveredUpright).toBe(true);
    expect(bargeLand.touchdownSpeedMS).toBeLessThan(3.5);
    expect(bargeLand.missDistanceM).toBeLessThanOrEqual(BARGE_DECK_RADIUS_M);
    expect(Math.abs(mounted.minimumClearanceM())).toBeLessThan(1e-3);

    const bargeRefurb = ws.getRefurbishment();
    expect(bargeRefurb.recoverable).toBe(true);
    expect(bargeRefurb.hardwareSavingsPercent).toBeGreaterThanOrEqual(74);
    expect(bargeRefurb.turnaroundDays).toBeGreaterThan(0);
    expect(bargeRefurb.qualifiesForAutoRecovery).toBe(true);

    // Ruling 21 emergent hardware toggles: Fixed 80% & 95% Hoverslam stick upright touchdowns, 0 restarts -> impact-destroyed
    const fixedCaps = ws.setHardware({ engineMinThrottle: 0.8 });
    expect(fixedCaps.canHover).toBe(false);
    expect(fixedCaps.requiresHoverslam).toBe(true);
    const fixed80Land = ws.stepToTouchdown();
    expect(fixed80Land.outcome).toBe('recovered-barge');
    expect(fixed80Land.recoveredUpright).toBe(true);
    expect(fixed80Land.touchdownSpeedMS).toBeLessThan(4.5);

    ws.setHardware({ engineMinThrottle: 0.95 });
    const fixed95Land = ws.stepToTouchdown();
    expect(fixed95Land.outcome).toBe('recovered-barge');
    expect(fixed95Land.recoveredUpright).toBe(true);
    expect(fixed95Land.touchdownSpeedMS).toBeLessThan(4.5);

    const noRestartCaps = ws.setHardware({ engineRestarts: 0 });
    expect(noRestartCaps.canRestart).toBe(false);
    expect(ws.stepToTouchdown().outcome).toBe('impact-destroyed');

    // Restore TEA-TEB + Pintle -> RTLS Pad recovery succeeds upright
    ws.setHardware({ engineMinThrottle: 0.12, engineRestarts: 3, gpsSatCount: 4, hasRadarAltimeter: true });
    ws.setMode('rtls-pad');
    const padLand = ws.stepToTouchdown();
    expect(padLand.outcome).toBe('recovered-pad');
    expect(padLand.missDistanceM).toBeLessThanOrEqual(PAD_RADIUS_M);
    expect(Math.abs(mounted.minimumClearanceM())).toBeLessThan(1e-3);

    // Chute Splashdown mode recovers in ocean with saltwater refurbishment penalty
    ws.setMode('chute-splashdown');
    const chuteLand = ws.stepToTouchdown();
    expect(chuteLand.outcome).toBe('recovered-ocean');
    expect(chuteLand.mainDeploy01).toBe(1);
    expect(ws.getRefurbishment().turnaroundDays).toBeGreaterThan(bargeRefurb.turnaroundDays);

    expect(mounted.update(0.05)).toBe(true);
    mounted.dispose();
    expect(scene.children).toHaveLength(0);
    expect(root.children).toHaveLength(0);
    for (const spy of sharedMatSpies) expect(spy).not.toHaveBeenCalled();
    expect(() => mounted.dispose()).not.toThrow();
  });
});
