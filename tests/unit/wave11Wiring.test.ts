import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatSceneRoute, parseSceneRoute } from '../../src/contracts/scenes.ts';
import { SOUNDING_0, XPLANE_0 } from '../../src/data/craft.ts';
import { createHeritageWorkspace, type FleetPadCommandPort } from '../../src/facilities/heritage/index.ts';
import { SpaceCenterHud } from '../../src/facilities/spacecenter/spaceCenterHud.ts';
import { getFleetVehicle } from '../../src/program/fleetContinuity.ts';
import { computePadIntegrationDays, computePadRepairQuote } from '../../src/program/padInfrastructure.ts';
import { GameSession } from '../../src/program/session.ts';
import { RETRIEVAL_ASSET_SPECS } from '../../src/program/sessionWave11.ts';

class StubElement extends EventTarget {
  className = '';
  textContent = '';
  innerHTML = '';
  dataset: Record<string, string> = {};
  style: Record<string, string> = {};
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
  getAttribute(name: string): string | null { return this.attrs.get(name) ?? null; }
  append(...nodes: StubElement[]): void {
    for (const n of nodes) { n.parent = this; this.children.push(n); }
  }
  remove(): void {
    if (!this.parent) return;
    const idx = this.parent.children.indexOf(this);
    if (idx >= 0) this.parent.children.splice(idx, 1);
    this.parent = null;
  }
  closest(selector: string): StubElement | null {
    if (selector.includes('button') && this.tagName.toLowerCase() === 'button') return this;
    return this.parent ? this.parent.closest(selector) : null;
  }
  querySelector(selector: string): StubElement {
    let el = this.subEls.get(selector);
    if (!el) { el = new StubElement('button'); this.subEls.set(selector, el); }
    return el;
  }
}

const originalDocument = globalThis.document;
const originalHTMLElement = globalThis.HTMLElement;
const originalHTMLButtonElement = globalThis.HTMLButtonElement;
const originalHTMLAnchorElement = globalThis.HTMLAnchorElement;

function installStubDom(): StubElement {
  const root = new StubElement('div');
  Object.defineProperty(globalThis, 'HTMLElement', { value: StubElement, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'HTMLButtonElement', { value: StubElement, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'HTMLAnchorElement', { value: class StubAnchor extends StubElement {}, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'document', {
    value: { createElement: (tag: string) => new StubElement(tag) },
    configurable: true,
    writable: true,
  });
  return root;
}

afterEach(() => {
  if (originalDocument === undefined) Reflect.deleteProperty(globalThis, 'document');
  else Object.defineProperty(globalThis, 'document', { value: originalDocument, configurable: true, writable: true });
  if (originalHTMLElement === undefined) Reflect.deleteProperty(globalThis, 'HTMLElement');
  else Object.defineProperty(globalThis, 'HTMLElement', { value: originalHTMLElement, configurable: true, writable: true });
  if (originalHTMLButtonElement === undefined) Reflect.deleteProperty(globalThis, 'HTMLButtonElement');
  else Object.defineProperty(globalThis, 'HTMLButtonElement', { value: originalHTMLButtonElement, configurable: true, writable: true });
  if (originalHTMLAnchorElement === undefined) Reflect.deleteProperty(globalThis, 'HTMLAnchorElement');
  else Object.defineProperty(globalThis, 'HTMLAnchorElement', { value: originalHTMLAnchorElement, configurable: true, writable: true });
});

describe('Wave 11 wiring: GameSession Fleet Continuity, Pad GSE & Unified Calendar', () => {
  it('initializes starter fleet & pads, preserves Slice 0-7 routes, and migrates v1/v2 saves cleanly', () => {
    expect(parseSceneRoute('')).toEqual({
      scene: 'flight', site: 'desert', craft: 'xplane-0', time: 'day', autostart: false,
    });
    expect(formatSceneRoute(parseSceneRoute('?scene=heritage&time=day'))).toBe('?scene=heritage&time=day');
    expect(formatSceneRoute(parseSceneRoute('?scene=spacecenter&time=twilight'))).toBe('?scene=spacecenter&time=twilight');

    const session = new GameSession('Wave 11 Program');
    const fleet = session.getFleet();
    const pads = session.getPads();
    expect(fleet.vehicles.map(v => v.serialId)).toEqual(['X-001', 'SR-001', 'B-101']);
    expect(Object.keys(pads.pads)).toEqual(expect.arrayContaining(['cape-pad-1', 'desert-runway-1']));
    expect(session.getSnapshot().fleetReadiness).toEqual({
      readyVehicles: 3, activeVehicles: 3, minPadIntegrityPct: 100, damagedPads: 0,
    });

    // Backward-compatible migration of legacy v1/v2 JSON missing fleet & pads fields
    const raw = JSON.parse(session.toJSON()) as Record<string, unknown>;
    delete raw.fleet;
    delete raw.pads;
    const migrated = GameSession.fromJSON(JSON.stringify(raw));
    expect(migrated.getSnapshot().agencyName).toBe('Wave 11 Program');
    expect(migrated.getFleet().vehicles.map(v => v.serialId)).toEqual(['X-001', 'SR-001', 'B-101']);
    expect(migrated.getPads().pads['cape-pad-1']?.integrity).toBe(1);
  });

  it('runs rollout, pad GSE upgrades, unified calendar ticks, and JSON persistence end-to-end', () => {
    const session = new GameSession();
    const startFunds = session.getSnapshot().funds;

    // Upgrade cape-pad-1 strongback (tilting-erector: $280k, reduces integration 10d -> 5d) & water deluge ($150k, 2.0 -> 2.8 MN)
    const sbRes = session.upgradePadGse('cape-pad-1', 'strongback', 'tilting-erector');
    expect(sbRes.ok).toBe(true);
    expect(sbRes.costFunds).toBe(280_000);
    const wdRes = session.upgradePadGse('cape-pad-1', 'waterDeluge', 'basic-spray');
    expect(wdRes.ok).toBe(true);
    expect(wdRes.costFunds).toBe(150_000);
    expect(session.getSnapshot().funds).toBe(startFunds - 430_000);
    expect(session.getPads().pads['cape-pad-1']!.maxRatedThrustMN).toBeCloseTo(2.8, 2);

    // Roll out B-101 to cape-pad-1 -> uses strongback integration cadence (5 days)
    const rollout = session.rolloutFleetVehicle('B-101', 'cape-pad-1');
    expect(rollout.ok).toBe(true);
    expect(rollout.rolloutDays).toBe(computePadIntegrationDays(session.getPads().pads['cape-pad-1']!));
    expect(rollout.rolloutDays).toBe(5);
    expect(getFleetVehicle(session.getFleet(), 'B-101')?.status).toBe('rolling-out');

    const startSpaceportDay = session.getSpaceport().day;
    // Unified calendar advance ticks program date, spaceport, fleet rollout, and pad refurbishing together
    session.waitDays(3);
    expect(session.getSnapshot().calendarDate).toBe('1951-01-04');
    expect(session.getSpaceport().day).toBe(startSpaceportDay + 3);
    expect(getFleetVehicle(session.getFleet(), 'B-101')?.daysRemainingInStep).toBe(2);
    expect(session.getPads().day).toBe(3);

    // Round-trip JSON mid-rollout preserves exact fleet & pad state
    const restored = GameSession.fromJSON(session.toJSON());
    expect(restored.getFleet()).toEqual(session.getFleet());
    expect(restored.getPads()).toEqual(session.getPads());

    // Finish rollout -> B-101 is ON PAD
    restored.waitDays(2);
    expect(getFleetVehicle(restored.getFleet(), 'B-101')?.status).toBe('on-pad');
    expect(getFleetVehicle(restored.getFleet(), 'B-101')?.locationId).toBe('cape-pad-1');
  });

  it('applies nominal pad wear & fleet retrieval lifecycle (Ruling 12 manual-first -> automated) on flight debrief', () => {
    const session = new GameSession();

    // Nominal sounding rocket flight from Cape -> pad wears & enters refurbishing; SR-001 splashes down awaiting retrieval
    session.recordFlightDebrief({
      craftName: SOUNDING_0.name, craftId: 'sounding-0', siteId: 'cape',
      durationSec: 320, peakAltitudeM: 110_000, peakMach: 3.1, peakDynamicPressurePa: 24_000, peakGLoad: 6.0,
      outcome: 'recovered',
    });

    const capePad = session.getPads().pads['cape-pad-1']!;
    expect(capePad.cumulativeLaunches).toBe(1);
    expect(capePad.integrity).toBeLessThan(1);
    expect(capePad.status).toBe('refurbishing');

    const sr = getFleetVehicle(session.getFleet(), 'SR-001')!;
    expect(sr.flightCount).toBe(1);
    expect(sr.status).toBe('awaiting-retrieval');
    expect(sr.locationId).toBe('ocean-splashdown');
    expect(sr.scorchLevel).toBeGreaterThan(0);

    // Ruling 12: automated recovery-ship is blocked before first proven hands-on retrieval
    const blockedAuto = session.dispatchFleetRetrieval('SR-001', 'recovery-ship', true);
    expect(blockedAuto.ok).toBe(false);
    expect(blockedAuto.reason).toMatch(/proven hands-on retrieval/i);

    // Dispatch hands-on recovery ship -> deducts real cost & transitions to in-transit
    const beforeFunds = session.getSnapshot().funds;
    const manualDisp = session.dispatchFleetRetrieval('SR-001', 'recovery-ship', false);
    expect(manualDisp.ok).toBe(true);
    expect(session.getSnapshot().funds).toBe(beforeFunds - RETRIEVAL_ASSET_SPECS['recovery-ship'].costFunds);
    expect(getFleetVehicle(session.getFleet(), 'SR-001')?.status).toBe('in-transit');

    // Advance transit + refurbishment -> SR-001 returns hangar-ready and unlocks automated recovery-ship
    session.waitDays(10);
    expect(getFleetVehicle(session.getFleet(), 'SR-001')?.status).toBe('hangar-ready');
    expect(session.getFleet().provenRetrievalModes['recovery-ship']).toBe(1);

    // Retire SR-001 into Heritage Hall
    const retire = session.retireFleetVehicle('SR-001');
    expect(retire.ok).toBe(true);
    expect(getFleetVehicle(session.getFleet(), 'SR-001')?.status).toBe('retired');
    expect(session.getHeritage().retiredCraft.some(c => c.craftName.includes('SR-001'))).toBe(true);
  });

  it('inflicts real pad blast damage on low-altitude fatal crash and restores integrity via repairPad', () => {
    const session = new GameSession();

    // Unlaunched scrub/abort leaves pads & fleet untouched
    session.recordFlightDebrief({
      craftName: XPLANE_0.name, craftId: 'xplane-0', siteId: 'desert',
      durationSec: 0, peakAltitudeM: 0, peakMach: 0, peakDynamicPressurePa: 0, peakGLoad: 1,
      launched: false, outcome: 'recovered',
    });
    expect(session.getPads().pads['desert-runway-1']!.integrity).toBe(1);
    expect(getFleetVehicle(session.getFleet(), 'X-001')?.flightCount).toBe(0);

    // Fatal low-altitude explosion (< 150 m) on cape-pad-1 inflicts real blast damage & locks out rollout/upgrade
    session.recordFlightDebrief({
      craftName: 'Orbital Booster', craftId: 'orbital-booster-1', siteId: 'cape',
      durationSec: 12, peakAltitudeM: 25, peakMach: 0.2, peakDynamicPressurePa: 800, peakGLoad: 2.1,
      outcome: 'lost', anomalyCause: 'Booster pad explosion at T+12s',
    });

    const damagedPad = session.getPads().pads['cape-pad-1']!;
    expect(damagedPad.status).toBe('damaged');
    expect(damagedPad.integrity).toBeLessThan(0.5);
    expect(session.getSnapshot().fleetReadiness?.damagedPads).toBe(1);
    expect(getFleetVehicle(session.getFleet(), 'B-101')?.status).toBe('lost');

    // Rollout and GSE upgrades are blocked while pad is damaged
    expect(session.rolloutFleetVehicle('SR-001', 'cape-pad-1').ok).toBe(false);
    expect(session.upgradePadGse('cape-pad-1', 'waterDeluge', 'basic-spray').ok).toBe(false);

    // Repair pad deducts exact quote and restores 100% integrity after calendar advance
    const quote = computePadRepairQuote(damagedPad);
    expect(quote.needed).toBe(true);
    const fundsBefore = session.getSnapshot().funds;
    const repairRes = session.repairPad('cape-pad-1');
    expect(repairRes.ok).toBe(true);
    expect(repairRes.costFunds).toBe(quote.costFunds);
    expect(session.getSnapshot().funds).toBe(fundsBefore - quote.costFunds);
    expect(session.getPads().pads['cape-pad-1']!.status).toBe('repairing');

    session.waitDays(quote.repairDays);
    expect(session.getPads().pads['cape-pad-1']!.status).toBe('ready');
    expect(session.getPads().pads['cape-pad-1']!.integrity).toBe(1);
  });

  it('wires Space Center categorized dock (3 groups, 18 hooks, readiness pill) and Heritage Fleet & Pads tab', () => {
    const root = installStubDom();
    const session = new GameSession();

    const hud = new SpaceCenterHud({
      root: root as unknown as HTMLElement,
      time: 'day',
      snapshot: session.getSnapshot(),
      onSelectFacility: vi.fn(),
      onOpenShowroom: vi.fn(),
      onNavigate: vi.fn(),
      onToggleTime: vi.fn(),
      onReset: vi.fn(),
    });

    const scEl = root.children[0]!;
    expect(scEl.innerHTML).toContain('data-dock-group="build"');
    expect(scEl.innerHTML).toContain('data-dock-group="operations"');
    expect(scEl.innerHTML).toContain('data-dock-group="missions"');
    for (const id of [
      'teststand', 'vab', 'lab', 'runway', 'pad', 'orbital-pad', 'gallery',
      'spaceport', 'workbench', 'heritage', 'contracts', 'frontier',
      'lunar', 'reentry', 'recovery', 'alien', 'ops', 'docking',
    ]) {
      expect(scEl.innerHTML).toContain(`data-facility="${id}"`);
    }
    expect(scEl.querySelector('[data-field="fleet-pad"]').textContent).toBe('Fleet: 3 Ready · Pad 100%');
    hud.dispose();

    // Heritage Hall Fleet & Launch Pads tab executes live GameSession commands
    const port: FleetPadCommandPort = {
      getFleet: () => session.getFleet(),
      getPads: () => session.getPads(),
      getFunds: () => session.getSnapshot().funds,
      getCalendarDate: () => session.getSnapshot().calendarDate,
      rolloutVehicle: (s, p) => session.rolloutFleetVehicle(s, p),
      dispatchRetrieval: (s, a, auto) => session.dispatchFleetRetrieval(s, a, auto),
      retireVehicle: s => session.retireFleetVehicle(s),
      upgradePadGse: (p, k, t) => session.upgradePadGse(p, k, t),
      repairPad: p => session.repairPad(p),
      advanceDays: d => { session.waitDays(d); },
    };
    const ws = createHeritageWorkspace({
      root: root as unknown as HTMLElement,
      heritageState: session.getHeritage(),
      fleetOps: port,
      onAssignCrew: vi.fn(),
      onNavigate: vi.fn(),
    });
    ws.setActiveWing('fleet');
    const herEl = root.children[0]!;
    expect(herEl.innerHTML).toContain('data-serial-id="B-101"');
    expect(herEl.innerHTML).toContain('data-pad-id="cape-pad-1"');

    const clickWithTarget = (target: StubElement) => {
      const evt = new Event('click');
      Object.defineProperty(evt, 'target', { value: target, configurable: true });
      herEl.dispatchEvent(evt);
    };

    // Simulate click on Roll Out B-101 button
    const rolloutBtn = new StubElement('button');
    rolloutBtn.dataset = { fleetAction: 'rollout', serialId: 'B-101', padId: 'cape-pad-1' };
    clickWithTarget(rolloutBtn);
    expect(getFleetVehicle(session.getFleet(), 'B-101')?.status).toBe('rolling-out');

    // Simulate click on Upgrade Water Deluge on cape-pad-1
    const upgradeBtn = new StubElement('button');
    upgradeBtn.dataset = { padAction: 'upgrade', padId: 'cape-pad-1', upgradeKind: 'waterDeluge', targetTier: 'basic-spray' };
    clickWithTarget(upgradeBtn);
    expect(session.getPads().pads['cape-pad-1']!.waterDeluge).toBe('basic-spray');
    expect(herEl.innerHTML).toContain('2.8 MN');

    ws.dispose();
  });
});
