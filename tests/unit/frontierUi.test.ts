import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  FRONTIER_AIRFIELD_IDS,
  FRONTIER_AIRFIELD_LIST,
  getFrontierAirfield,
} from '../../src/data/frontierNetwork.ts';
import {
  computeRouteLeg,
  createInitialFrontierState,
  evaluateAirfieldFit,
  proveFrontierRoute,
  runAutomatedFrontierSortie,
  type AircraftPerformanceSpec,
  type FrontierNetworkState,
} from '../../src/program/frontierAviation.ts';
import {
  classifyAirfieldFit,
  createFrontierWorkspace,
  evaluateLegCruiseWarpPreview,
  projectFrontierAirfields,
  renderFrontierMapSvg,
  type FrontierWorkspaceState,
} from '../../src/facilities/frontier/index.ts';

const STOL_BUSH_PLANE: AircraftPerformanceSpec = {
  blueprintId: 'caribou-stol-mk1',
  takeoffRollSeaLevelM: 310,
  landingRollSeaLevelM: 280,
  maxCrosswindMS: 12.5,
};

const REGIONAL_JET_CARGO: AircraftPerformanceSpec = {
  blueprintId: 'heron-cargo-jet',
  takeoffRollSeaLevelM: 840,
  landingRollSeaLevelM: 710,
  maxCrosswindMS: 8.0,
};

class MockElement extends EventTarget {
  readonly tagName: string;
  className = '';
  innerHTML = '';
  parent: MockElement | null = null;
  readonly children: MockElement[] = [];
  readonly attrs = new Map<string, string>();

  constructor(tagName: string) {
    super();
    this.tagName = tagName.toUpperCase();
  }

  setAttribute(name: string, value: string): void {
    this.attrs.set(name, value);
  }

  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null;
  }

  hasAttribute(name: string): boolean {
    return this.attrs.has(name);
  }

  append(...nodes: MockElement[]): void {
    for (const node of nodes) {
      node.parent = this;
      this.children.push(node);
    }
  }

  remove(): void {
    if (!this.parent) return;
    const idx = this.parent.children.indexOf(this);
    if (idx >= 0) this.parent.children.splice(idx, 1);
    this.parent = null;
  }

  closest(selector: string): MockElement | null {
    const attrNames = [...selector.matchAll(/\[([a-z0-9-]+)\]/gi)].map(m => m[1]!);
    if (attrNames.some(name => this.attrs.has(name))) return this;
    return null;
  }
}

function parseTagAttrs(rawAttrs: string): Map<string, string> {
  const attrs = new Map<string, string>();
  const re = /([a-zA-Z0-9:-]+)(?:\s*=\s*"([^"]*)")?/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(rawAttrs)) !== null) {
    attrs.set(match[1]!, match[2] ?? '');
  }
  return attrs;
}

function queryRenderedElement(
  container: MockElement,
  attrName: string,
  attrValue: string,
  tagFilter?: string,
): MockElement | null {
  const tagPattern = tagFilter ? tagFilter : '[a-zA-Z0-9]+';
  const re = new RegExp(`<(${tagPattern})\\b([^>]*)>`, 'g');
  let match: RegExpExecArray | null;
  while ((match = re.exec(container.innerHTML)) !== null) {
    const attrs = parseTagAttrs(match[2] ?? '');
    if (attrs.get(attrName) === attrValue) {
      const el = new MockElement(match[1]!);
      for (const [k, v] of attrs) el.setAttribute(k, v);
      return el;
    }
  }
  return null;
}

function dispatchClick(container: MockElement, target: MockElement): void {
  const event = new Event('click', { cancelable: true });
  Object.defineProperty(event, 'target', { value: target, configurable: true });
  container.dispatchEvent(event);
}

const originalDocument = globalThis.document;

function installMockDocument(): MockElement {
  const root = new MockElement('div');
  Object.defineProperty(globalThis, 'document', {
    value: {
      createElement(tag: string) {
        return new MockElement(tag);
      },
    },
    configurable: true,
    writable: true,
  });
  return root;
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

describe('Frontier Aviation Regional Relief Map SVG', () => {
  it('projects and renders all 7 Aurelia airfields with real elevation, runway, distance, and proven corridor status', () => {
    const projected = projectFrontierAirfields();
    expect(projected).toHaveLength(7);
    expect(projected.map(p => p.airfield.id).sort()).toEqual([...FRONTIER_AIRFIELD_IDS].sort());
    for (const p of projected) {
      expect(Number.isFinite(p.x)).toBe(true);
      expect(Number.isFinite(p.y)).toBe(true);
    }

    const unprovenSvg = renderFrontierMapSvg({
      frontier: createInitialFrontierState(),
      originId: 'desert',
      destinationId: 'red-mesa-radar',
    });

    for (const af of FRONTIER_AIRFIELD_LIST) {
      expect(unprovenSvg).toContain(`data-airfield-id="${af.id}"`);
      expect(unprovenSvg).toContain(af.name);
      expect(unprovenSvg).toContain(`${af.elevationM}m · RWY ${af.runwayLengthM}m`);
    }
    expect(unprovenSvg).toContain('data-corridor="desert->red-mesa-radar" data-proven="false"');
    expect(unprovenSvg).toContain('95 km');
    expect(unprovenSvg).toContain('285 km');

    const proven = proveFrontierRoute(createInitialFrontierState(), {
      aircraftBlueprintId: 'caribou-stol-mk1',
      originId: 'desert',
      destinationId: 'red-mesa-radar',
      manualTakeoff: true,
      reachedCruise: true,
      manualLanding: true,
      landedSafely: true,
      payloadKg: 1200,
      fuelBurnKg: 185,
      flightDurationSec: 1500,
      epochSec: 1000,
    });

    const provenSvg = renderFrontierMapSvg({
      frontier: proven.state,
      originId: 'desert',
      destinationId: 'red-mesa-radar',
    });
    expect(provenSvg).toContain('data-corridor="desert->red-mesa-radar" data-proven="true"');
    expect(provenSvg).toContain('km-fr-corridor is-proven is-selected');
  });
});

describe('Frontier Aviation Dispatch Workspace UI', () => {
  it('shows accurate density-altitude, STOL fit warnings on canyon-ore and red-mesa-radar, and 8x warp status', () => {
    const root = installMockDocument();
    let state: FrontierWorkspaceState = {
      frontier: createInitialFrontierState(),
      funds: 1_250_000,
      calendarDate: '1954-06-14',
      avionicsTier: 0,
      aircraftSpec: REGIONAL_JET_CARGO,
    };

    const workspace = createFrontierWorkspace({
      root: root as unknown as HTMLElement,
      getState: () => state,
      onDispatchSortie: vi.fn(),
      onFlyRoute: vi.fn(),
      onNavigate: vi.fn(),
    });

    const main = root.children[0]!;
    expect(main.className).toBe('km-frontier');

    // Default route is desert -> red-mesa-radar (1,850 m high-altitude plateau strip)
    const redMesaFit = evaluateAirfieldFit(REGIONAL_JET_CARGO, 'red-mesa-radar');
    expect(classifyAirfieldFit(redMesaFit, REGIONAL_JET_CARGO)).toBe('overweight');
    expect(main.innerHTML).toContain('data-fit-rating="overweight"');
    expect(main.innerHTML).toContain(`${Math.round(redMesaFit.densityAltitudeM)} m`);
    expect(main.innerHTML).toContain('OVERWEIGHT');
    for (const reason of redMesaFit.reasons) {
      expect(main.innerHTML).toContain(reason);
    }
    expect(main.innerHTML).toContain('data-warp-eligible="false"');

    // Click canyon-ore on the map -> short 520 m strip + strong crosswind warnings
    const canyonNode = queryRenderedElement(main, 'data-airfield-id', 'canyon-ore', 'g');
    expect(canyonNode).not.toBeNull();
    dispatchClick(main, canyonNode!);
    expect(workspace.getSelectedRoute()).toEqual({ originId: 'desert', destinationId: 'canyon-ore' });

    const canyonFit = evaluateAirfieldFit(REGIONAL_JET_CARGO, 'canyon-ore');
    expect(canyonFit.reasons).toHaveLength(3);
    expect(main.innerHTML).toContain('data-fit-rating="overweight"');
    for (const reason of canyonFit.reasons) {
      expect(main.innerHTML).toContain(reason);
    }

    // Switch to STOL bush plane & Avionics Tier 1 via external getState + refresh (no private copy)
    state = { ...state, aircraftSpec: STOL_BUSH_PLANE, avionicsTier: 1 };
    workspace.refresh();
    expect(classifyAirfieldFit(evaluateAirfieldFit(STOL_BUSH_PLANE, 'canyon-ore'), STOL_BUSH_PLANE)).toBe('marginal');
    expect(main.innerHTML).toContain('data-fit-rating="marginal"');
    expect(main.innerHTML).toContain('data-warp-eligible="true"');
    expect(
      evaluateLegCruiseWarpPreview(computeRouteLeg('desert', 'canyon-ore'), 1).eligible,
    ).toBe(true);

    // Switch back to red-mesa-radar with STOL plane -> CLEAR
    const redMesaNode = queryRenderedElement(main, 'data-airfield-id', 'red-mesa-radar', 'g');
    dispatchClick(main, redMesaNode!);
    expect(main.innerHTML).toContain('data-fit-rating="clear"');
    expect(main.innerHTML).toContain('CLEAR');

    workspace.dispose();
  });

  it('keeps automated sortie disabled until route is proven, increments milestone progress once proven, and disposes cleanly', () => {
    const root = installMockDocument();
    let frontier: FrontierNetworkState = createInitialFrontierState();
    const onFlyRoute = vi.fn();
    const onNavigate = vi.fn();
    const onDispatchSortie = vi.fn((routeId: string, payloadKg: number) => {
      frontier = runAutomatedFrontierSortie(frontier, routeId, payloadKg).state;
    });

    const workspace = createFrontierWorkspace({
      root: root as unknown as HTMLElement,
      getState: () => ({
        frontier,
        funds: 900_000,
        calendarDate: '1954-07-02',
        avionicsTier: 1,
        aircraftSpec: STOL_BUSH_PLANE,
      }),
      onDispatchSortie,
      onFlyRoute,
      onNavigate,
    });

    const main = root.children[0]!;

    // Unproven leg: automated dispatch button is disabled and ignores clicks
    const disabledAutoBtn = queryRenderedElement(main, 'data-action', 'dispatch-sortie', 'button');
    expect(disabledAutoBtn).not.toBeNull();
    expect(disabledAutoBtn!.hasAttribute('disabled')).toBe(true);
    dispatchClick(main, disabledAutoBtn!);
    expect(onDispatchSortie).not.toHaveBeenCalled();

    // Fly Route Manually emits exact computeRouteLeg('desert', 'red-mesa-radar')
    const flyBtn = queryRenderedElement(main, 'data-action', 'fly-route', 'button');
    expect(flyBtn).not.toBeNull();
    expect(flyBtn!.hasAttribute('disabled')).toBe(false);
    dispatchClick(main, flyBtn!);
    expect(onFlyRoute).toHaveBeenCalledTimes(1);
    expect(onFlyRoute).toHaveBeenCalledWith(computeRouteLeg('desert', 'red-mesa-radar'));

    // Certify corridor via proveFrontierRoute -> automated button unlocks
    frontier = proveFrontierRoute(frontier, {
      aircraftBlueprintId: 'caribou-stol-mk1',
      originId: 'desert',
      destinationId: 'red-mesa-radar',
      manualTakeoff: true,
      reachedCruise: true,
      manualLanding: true,
      landedSafely: true,
      payloadKg: 1200,
      fuelBurnKg: 185,
      flightDurationSec: 1520,
      epochSec: 2000,
    }).state;
    workspace.refresh();

    const enabledAutoBtn = queryRenderedElement(main, 'data-action', 'dispatch-sortie', 'button');
    expect(enabledAutoBtn).not.toBeNull();
    expect(enabledAutoBtn!.hasAttribute('disabled')).toBe(false);
    expect(main.innerHTML).toContain('1,200 / 3,000 kg');

    // First automated sortie -> 2,400 / 3,000 kg
    dispatchClick(main, enabledAutoBtn!);
    expect(onDispatchSortie).toHaveBeenCalledTimes(1);
    expect(frontier.cargoDeliveredKg['red-mesa-radar']).toBe(2400);
    expect(main.innerHTML).toContain('2,400 / 3,000 kg');

    // Second automated sortie -> 3,600 kg >= 3,000 kg -> Red Mesa Radar Online unlocked!
    const nextAutoBtn = queryRenderedElement(main, 'data-action', 'dispatch-sortie', 'button')!;
    dispatchClick(main, nextAutoBtn);
    expect(onDispatchSortie).toHaveBeenCalledTimes(2);
    expect(frontier.unlockedMilestoneIds).toContain('red-mesa-radar-online');
    const unlockedCard = queryRenderedElement(main, 'data-milestone-id', 'red-mesa-radar-online', 'button');
    expect(unlockedCard?.getAttribute('data-unlocked')).toBe('true');

    // Clicking an east-sector milestone card switches route to cape -> atoll-pad in 1 click
    const atollCard = queryRenderedElement(main, 'data-milestone-id', 'equatorial-atoll-active', 'button');
    expect(atollCard).not.toBeNull();
    dispatchClick(main, atollCard!);
    expect(workspace.getSelectedRoute()).toEqual({ originId: 'cape', destinationId: 'atoll-pad' });
    expect(main.innerHTML).toContain(getFrontierAirfield('atoll-pad').name);

    // Header navigation emits valid SceneRoute
    const navLink = queryRenderedElement(main, 'data-nav-idx', '0', 'a');
    expect(navLink).not.toBeNull();
    dispatchClick(main, navLink!);
    expect(onNavigate).toHaveBeenCalledWith(
      'spacecenter',
      expect.objectContaining({ scene: 'spacecenter' }),
    );

    // Clean dispose removes DOM container and detaches all listeners
    workspace.dispose();
    expect(root.children).toHaveLength(0);

    const detachedFly = queryRenderedElement(main, 'data-action', 'fly-route', 'button')!;
    dispatchClick(main, detachedFly);
    expect(onFlyRoute).toHaveBeenCalledTimes(1);

    // Repeated refresh/dispose after disposal are safe no-ops
    workspace.refresh();
    workspace.dispose();
    expect(root.children).toHaveLength(0);
  });

  it('disables Log Proving Flight on OVERWEIGHT strips and avoids keyboard double-fire on native buttons while activating SVG nodes with preventDefault', () => {
    const root = installMockDocument();
    const onProveRoute = vi.fn();
    const onFlyRoute = vi.fn();
    let state: FrontierWorkspaceState = {
      frontier: createInitialFrontierState(),
      funds: 1_000_000,
      calendarDate: '1954-08-10',
      avionicsTier: 1,
      aircraftSpec: REGIONAL_JET_CARGO,
    };

    const workspace = createFrontierWorkspace({
      root: root as unknown as HTMLElement,
      getState: () => state,
      onProveRoute,
      onDispatchSortie: vi.fn(),
      onFlyRoute,
      onNavigate: vi.fn(),
    });

    const main = root.children[0]!;

    // Default desert -> red-mesa-radar is OVERWEIGHT for REGIONAL_JET_CARGO -> prove-route disabled
    const disabledProve = queryRenderedElement(main, 'data-action', 'prove-route', 'button');
    expect(disabledProve).not.toBeNull();
    expect(disabledProve!.hasAttribute('disabled')).toBe(true);
    expect(disabledProve!.getAttribute('title')).toContain('runway length or crosswind');
    dispatchClick(main, disabledProve!);
    expect(onProveRoute).not.toHaveBeenCalled();

    // Selecting feasible cape -> saltwater-dock enables Log Proving Flight
    workspace.selectRoute('cape', 'saltwater-dock');
    const enabledProve = queryRenderedElement(main, 'data-action', 'prove-route', 'button')!;
    expect(enabledProve.hasAttribute('disabled')).toBe(false);

    // Native <button> keydown Enter/Space does NOT synthetically invoke onProveRoute (native click fires once)
    for (const key of ['Enter', ' ']) {
      const kd = new Event('keydown', { cancelable: true });
      Object.defineProperty(kd, 'key', { value: key });
      Object.defineProperty(kd, 'target', { value: enabledProve, configurable: true });
      main.dispatchEvent(kd);
      expect(kd.defaultPrevented).toBe(false);
    }
    expect(onProveRoute).not.toHaveBeenCalled();
    dispatchClick(main, enabledProve);
    expect(onProveRoute).toHaveBeenCalledTimes(1);

    // Non-native SVG <g role="button"> activates on Space/Enter AND calls preventDefault()
    const canyonSvgNode = queryRenderedElement(main, 'data-airfield-id', 'canyon-ore', 'g')!;
    const svgKey = new Event('keydown', { cancelable: true });
    Object.defineProperty(svgKey, 'key', { value: ' ' });
    Object.defineProperty(svgKey, 'target', { value: canyonSvgNode, configurable: true });
    main.dispatchEvent(svgKey);
    expect(svgKey.defaultPrevented).toBe(true);
    expect(workspace.getSelectedRoute().destinationId).toBe('canyon-ore');

    // Swapping to an outpost origin disables Fly Route Manually with clear hub tooltip (B4)
    const swapBtn = queryRenderedElement(main, 'data-action', 'swap-route', 'button')!;
    dispatchClick(main, swapBtn);
    expect(workspace.getSelectedRoute()).toEqual({ originId: 'canyon-ore', destinationId: 'cape' });
    const disabledFly = queryRenderedElement(main, 'data-action', 'fly-route', 'button')!;
    expect(disabledFly.hasAttribute('disabled')).toBe(true);
    expect(disabledFly.getAttribute('title')).toContain('Swap direction to depart from a hub runway (Mojave or Cape)');
    dispatchClick(main, disabledFly);
    expect(onFlyRoute).not.toHaveBeenCalled();

    workspace.dispose();
  });
});
