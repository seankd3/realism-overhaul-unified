import { afterEach, describe, expect, it, vi } from 'vitest';
import { PerspectiveCamera, Scene } from 'three/webgpu';
import { formatSceneRoute, parseSceneRoute } from '../../src/contracts/scenes.ts';
import type { SavedComponentEntry } from '../../src/contracts/session.ts';
import { kestrelElevationM, veridisElevationM } from '../../src/data/alienWorlds.ts';
import { MATERIAL_IDS } from '../../src/data/materials.ts';
import { resolveCockpitPanelEra } from '../../src/experience/index.ts';
import { FlightInputController } from '../../src/experience/input.ts';
import { resolveSlice2Route } from '../../src/facilities/spacecenter/catalog.ts';
import { getMaterial } from '../../src/hardware/materials.ts';
import { GameSession } from '../../src/program/session.ts';
import { mountAlienScene, type AlienWorkspaceHandle } from '../../src/app/alienScene.ts';
import { mountReentryScene, type ReentryWorkspaceHandle } from '../../src/app/reentryScene.ts';

class StubElement extends EventTarget {
  className = '';
  textContent = '';
  innerHTML = '';
  hidden = false;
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
    if (selector === '[data-reentry-warp]') {
      return ['1', '10', '50'].map(w => {
        const b = new StubElement('button');
        b.dataset.reentryWarp = w;
        return b;
      });
    }
    if (selector === '[data-reentry-bank]') {
      return ['0', '-90', '90', '180'].map(d => {
        const b = new StubElement('button');
        b.dataset.reentryBank = d;
        return b;
      });
    }
    if (selector === '[data-alien-world]') {
      return ['veridis', 'kestrel'].map(w => {
        const b = new StubElement('button');
        b.dataset.alienWorld = w;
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

function makeSavedComponent(
  kind: 'cockpit' | 'capsule' | 'probe-bus',
  panel: 'none' | 'analog' | 'digital' | 'glass',
): SavedComponentEntry {
  return {
    id: `comp-${kind}-${panel}`,
    name: `${kind}-${panel}`,
    design: {
      id: `comp-${kind}-${panel}`,
      name: `${kind}-${panel}`,
      templateId: kind === 'probe-bus' ? 'probe-bus' : kind === 'capsule' ? 'mercury-capsule' : 'xplane-cockpit',
      spec: {
        kind,
        shape: 'conical',
        diameterM: 2.0,
        lengthM: 2.4,
        alloy: 'al-bare',
        heatshieldMm: 40,
        maxWetMassKg: 2500,
        seats: kind === 'probe-bus' ? 0 : 1,
        eclss: 'expendable',
        oxygenKg: 10,
        waterKg: 10,
        foodKg: 5,
        liOHKg: 5,
        computers: 1,
        batteryKg: 20,
        fuelCellReactantsKg: 0,
        rcsPropellantKg: 10,
        radiationShieldKg: 0,
        whippleKg: 0,
        instrumentKg: 10,
        panel,
      },
      railBase: {
        seats: 1, oxygenKg: 10, waterKg: 10, batteryKg: 20, fuelCellReactantsKg: 0,
        rcsPropellantKg: 10, radiationShieldKg: 0, instrumentKg: 10, computers: 1,
      },
      slots: [],
      buses: { powerRedundant: false, coolantLoop: false, backupAvionics: false },
      rules: [],
    },
  };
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

describe('Wave 7 routing, Cockpit IVA tier gating & live scene wiring', () => {
  it('parses and formats reentry and alien routes while preserving empty Slice 0 default', () => {
    expect(parseSceneRoute('')).toEqual({
      scene: 'flight',
      site: 'desert',
      craft: 'xplane-0',
      time: 'day',
      autostart: false,
    });

    const reentryRoute = parseSceneRoute('?scene=reentry&time=twilight');
    expect(reentryRoute.scene).toBe('reentry');
    expect(reentryRoute.world).toBeUndefined();
    expect(formatSceneRoute(reentryRoute)).toBe('?scene=reentry&time=twilight');

    const alienDefault = parseSceneRoute('?scene=alien');
    expect(alienDefault.scene).toBe('alien');
    expect(alienDefault.world).toBe('veridis');
    expect(formatSceneRoute(alienDefault)).toBe('?scene=alien&world=veridis&time=day');

    const alienVeridis = parseSceneRoute('?scene=alien&world=veridis');
    expect(alienVeridis.world).toBe('veridis');

    const alienKestrel = parseSceneRoute('?scene=alien&world=kestrel&time=twilight');
    expect(alienKestrel.scene).toBe('alien');
    expect(alienKestrel.world).toBe('kestrel');
    expect(formatSceneRoute(alienKestrel)).toBe('?scene=alien&world=kestrel&time=twilight');

    const alienInvalid = parseSceneRoute('?scene=alien&world=unknown');
    expect(alienInvalid.world).toBe('veridis');

    expect(resolveSlice2Route('reentry', 'day').scene).toBe('reentry');
    expect(resolveSlice2Route('alien', 'twilight')).toMatchObject({
      scene: 'alien',
      world: 'veridis',
      time: 'twilight',
    });
  });

  it('strictly limits Cockpit IVA panel era by avionicsTier and tier-permitted Workbench components', () => {
    expect(resolveCockpitPanelEra(1)).toBe('analog');
    expect(resolveCockpitPanelEra(2)).toBe('analog');
    expect(resolveCockpitPanelEra(3)).toBe('digital');
    expect(resolveCockpitPanelEra(4)).toBe('glass');
    expect(resolveCockpitPanelEra(5)).toBe('glass');

    // Tier-locked saved glass cockpit cannot bypass Tier 1/2/3 limits
    const glassCockpit = [makeSavedComponent('cockpit', 'glass')];
    expect(resolveCockpitPanelEra(1, glassCockpit)).toBe('analog');
    expect(resolveCockpitPanelEra(2, glassCockpit)).toBe('analog');
    expect(resolveCockpitPanelEra(3, glassCockpit)).toBe('digital');
    expect(resolveCockpitPanelEra(4, glassCockpit)).toBe('glass');

    // Tier-permitted Workbench capsule panel is honored cleanly
    const analogCapsule = [makeSavedComponent('capsule', 'analog')];
    expect(resolveCockpitPanelEra(4, analogCapsule)).toBe('analog');
    const digitalCapsule = [makeSavedComponent('capsule', 'digital')];
    expect(resolveCockpitPanelEra(4, digitalCapsule)).toBe('digital');
    expect(resolveCockpitPanelEra(2, digitalCapsule)).toBe('analog');

    // Probe buses and panel='none' are ignored
    expect(resolveCockpitPanelEra(4, [makeSavedComponent('probe-bus', 'analog')])).toBe('glass');
    expect(resolveCockpitPanelEra(3, [makeSavedComponent('cockpit', 'none')])).toBe('digital');
  });

  it('toggles IVA on KeyC without setting pilotActive and ignores repeats', () => {
    const target = Object.assign(new EventTarget(), { document: new EventTarget() });
    const onToggleMap = vi.fn();
    const onToggleIva = vi.fn();
    const input = new FlightInputController(target as unknown as Window, onToggleMap, onToggleIva);

    const press = (code: string, repeat = false) =>
      target.dispatchEvent(Object.assign(new Event('keydown'), { code, repeat }));

    press('KeyC');
    expect(onToggleIva).toHaveBeenCalledTimes(1);
    expect(input.pilotActive).toBe(false);

    // Repeat keydown does not flicker IVA
    press('KeyC', true);
    expect(onToggleIva).toHaveBeenCalledTimes(1);
    expect(input.pilotActive).toBe(false);

    // Map key still works without setting pilotActive
    press('KeyM');
    expect(onToggleMap).toHaveBeenCalledTimes(1);
    expect(input.pilotActive).toBe(false);

    input.dispose();
    press('KeyC');
    expect(onToggleIva).toHaveBeenCalledTimes(1);
  });

  it('mounts ?scene=reentry with ReentrySim, plasma blackout, bank steering, splashdown, and clean disposal', () => {
    const { root, canvas } = installStubDocument();
    const scene = new Scene();
    const camera = new PerspectiveCamera(48, 16 / 9, 0.15, 60_000);
    const session = new GameSession();

    const mounted = mountReentryScene({
      route: parseSceneRoute('?scene=reentry'),
      backend: 'webgpu',
      root: root as unknown as HTMLElement,
      canvas: canvas as unknown as HTMLCanvasElement,
      scene,
      camera,
      getSession: () => session,
      setSession: () => {},
    });

    expect(mounted.render3d).toBe(true);
    expect(scene.children).toHaveLength(1);
    const workspace = mounted.workspace as ReentryWorkspaceHandle;
    expect(workspace.getSnapshot().altitudeM).toBeCloseTo(220_000, -2);
    expect(workspace.getSnapshot().heatshieldRemainingMm).toBeCloseTo(60, 1);

    // Bank angle steering shifts bankAngleRad immediately
    workspace.setBankAngleDeg(90);
    expect(workspace.getSnapshot().bankAngleRad).toBeCloseTo(Math.PI / 2, 4);
    workspace.setBankAngleDeg(0);

    // Step to Plasma hits > 1.0 MW/m² and comms blackout
    const plasma = workspace.stepToPlasma();
    expect(plasma.heatFluxWM2).toBeGreaterThan(1_000_000);
    expect(plasma.commsBlackout).toBe(true);

    // Step to Splashdown completes safely under tri-canopy mains (< 7 m/s)
    const landed = workspace.stepToTouchdown();
    expect(landed.outcome).toBe('safe-touchdown');
    expect(landed.touchdownSpeedMS).toBeLessThan(7.0);
    expect(landed.chuteState).toBe('main');

    // Dive 180° exceeds structural maxGLoad and surfaces OVER-G FAILURE in crimson HUD pill/phase
    workspace.setBankAngleDeg(180);
    workspace.reset();
    const overG = workspace.stepToTouchdown();
    expect(overG.outcome).toBe('over-g');
    expect(overG.phase).toBe('failed');
    const hudEl = root.children[0]!;
    expect(hudEl.querySelector('[data-reentry="blackout"]')!.hidden).toBe(false);
    expect(hudEl.querySelector('[data-reentry="blackout"]')!.textContent).toBe('OVER-G FAILURE');
    expect(hudEl.querySelector('[data-reentry="phase"]')!.textContent).toBe('OVER-G');
    expect(hudEl.querySelector('[data-reentry="phase"]')!.dataset.phase).toBe('failed');

    mounted.dispose();
    expect(scene.children).toHaveLength(0);
    expect(root.children).toHaveLength(0);
    expect(() => mounted.dispose()).not.toThrow();
  });

  it('mounts ?scene=alien for Veridis & Kestrel, grounds vessels, switches worlds, and preserves shared materials on dispose', () => {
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

    expect(mounted.render3d).toBe(true);
    const workspace = mounted.workspace as AlienWorkspaceHandle;
    expect(workspace.getWorldId()).toBe('veridis');
    expect(workspace.getSiteElevationM()).toBe(veridisElevationM(0, 0));
    expect(workspace.getAtmosphere().pressurePa / 101_325).toBeCloseTo(2.4, 1);

    const craftFrame = scene.getObjectByName('AlienSurfaceCraftFrame')!;
    expect(craftFrame.position.y).toBeGreaterThan(veridisElevationM(0, 0));
    expect(mounted.minimumClearanceM()).toBeCloseTo(0, 3);
    expect(Math.abs(mounted.minimumClearanceM())).toBeLessThan(1e-3);

    // Live switch to Kestrel
    workspace.setWorld('kestrel');
    expect(workspace.getWorldId()).toBe('kestrel');
    expect(workspace.getSiteElevationM()).toBe(kestrelElevationM(0, 0));
    expect(workspace.getAtmosphere().pressurePa / 101_325).toBeLessThan(0.05);
    expect(craftFrame.position.y).toBeGreaterThan(kestrelElevationM(0, 0));
    expect(mounted.minimumClearanceM()).toBeCloseTo(0, 3);
    expect(Math.abs(mounted.minimumClearanceM())).toBeLessThan(1e-3);

    mounted.dispose();
    expect(scene.children).toHaveLength(0);
    expect(root.children).toHaveLength(0);
    for (const spy of sharedMatSpies) expect(spy).not.toHaveBeenCalled();
    expect(() => mounted.dispose()).not.toThrow();
  });
});
