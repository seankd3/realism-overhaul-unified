import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatSceneRoute, parseSceneRoute } from '../../src/contracts/scenes.ts';
import { ORBITER_1, SOUNDING_0, XPLANE_0 } from '../../src/data/craft.ts';
import { createHeritageWorkspace, type FleetPadCommandPort } from '../../src/facilities/heritage/index.ts';
import { SpaceCenterHud } from '../../src/facilities/spacecenter/spaceCenterHud.ts';
import { getFleetVehicle, registerManufacturedVehicle, beginVehicleRollout, markVehicleLaunched, recordVehicleTouchdown } from '../../src/program/fleetContinuity.ts';
import { computePadIntegrationDays, computePadRepairQuote } from '../../src/program/padInfrastructure.ts';
import { GameSession } from '../../src/program/session.ts';
import { applyDebriefWave11Updates, RETRIEVAL_ASSET_SPECS } from '../../src/program/sessionWave11.ts';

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

  it('pairs multi-pad debriefs to the exact on-pad vehicle location and falls back to ready cape-pad-2 in UI (B2/N2/N3)', () => {
    const session = new GameSession();
    // Build a second Cape launch pad (cape-pad-2) and complete construction
    session.buildSpaceportFacility({ id: 'pad-2', type: 'launch-pad', class: 'heavy', xM: 1200, zM: 300, farmId: 'farm-1' }, 0);
    session.waitDays(60);
    expect(session.getPads().pads['cape-pad-2']).toBeDefined();

    // Roll out B-101 to cape-pad-2 and wait until on-pad
    const rolloutB = session.rolloutFleetVehicle('B-101', 'cape-pad-2');
    expect(rolloutB.ok).toBe(true);
    session.waitDays(rolloutB.rolloutDays);
    expect(getFleetVehicle(session.getFleet(), 'B-101')?.status).toBe('on-pad');
    expect(getFleetVehicle(session.getFleet(), 'B-101')?.locationId).toBe('cape-pad-2');

    // Launch B-101 -> wear applies strictly to cape-pad-2, leaving cape-pad-1 untouched
    session.recordFlightDebrief({
      craftName: 'Orbital Booster', craftId: 'orbital-booster-1', siteId: 'cape',
      durationSec: 400, peakAltitudeM: 180_000, peakMach: 6.5, peakDynamicPressurePa: 32_000, peakGLoad: 4.5,
      outcome: 'recovered',
    });
    expect(session.getPads().pads['cape-pad-2']!.cumulativeLaunches).toBe(1);
    expect(session.getPads().pads['cape-pad-2']!.integrity).toBeLessThan(1);
    expect(session.getPads().pads['cape-pad-1']!.cumulativeLaunches).toBe(0);
    expect(session.getPads().pads['cape-pad-1']!.integrity).toBe(1);
    expect(getFleetVehicle(session.getFleet(), 'B-101')?.flightLog[0]?.launchSiteId).toBe('cape-pad-2');

    // UI fallback: occupy cape-pad-1 with B-101 after retrieval -> SR-001 rollout button targets ready cape-pad-2
    session.dispatchFleetRetrieval('B-101', 'recovery-ship', false);
    session.waitDays(30);
    expect(session.rolloutFleetVehicle('B-101', 'cape-pad-1').ok).toBe(true);
    session.waitDays(10);

    const root = installStubDom();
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
    expect(herEl.innerHTML).toContain('data-fleet-action="rollout" data-serial-id="SR-001" data-pad-id="cape-pad-2"');

    // Retire X-001 -> Fleet Ready denominator uses activeVehicles (2), not total vehicles (3)
    expect(session.retireFleetVehicle('X-001').ok).toBe(true);
    ws.refresh();
    expect(herEl.innerHTML).toContain('Fleet Ready</span><strong class="is-green">2/2</strong>');
    expect(herEl.innerHTML).toContain('Fleet Ready: <strong class="is-amber">2/2</strong>');

    // Orbiter awaiting retrieval offers carrier-aircraft retrieval option (N2)
    let orbFleet = registerManufacturedVehicle(session.getFleet(), { vehicleClass: 'orbiter', blueprintId: 'orbiter-1', name: 'OV Test' }).state;
    orbFleet = beginVehicleRollout(orbFleet, 'OV-101', 'cape-pad-2', 0);
    orbFleet = markVehicleLaunched(orbFleet, 'OV-101', 100, 'OV Maiden');
    orbFleet = recordVehicleTouchdown(orbFleet, 'OV-101', {
      locationId: 'mojave-divert', outcome: 'nominal', wearDelta: 0.2, scorchDelta: 0.2, epochSec: 900,
    });
    const orbPort: FleetPadCommandPort = { ...port, getFleet: () => orbFleet };
    ws.dispose();
    const wsOrb = createHeritageWorkspace({
      root: root as unknown as HTMLElement,
      heritageState: session.getHeritage(),
      fleetOps: orbPort,
      onAssignCrew: vi.fn(),
      onNavigate: vi.fn(),
    });
    wsOrb.setActiveWing('fleet');
    expect(root.children[0]!.innerHTML).toContain('data-serial-id="OV-101" data-asset="carrier-aircraft"');
    wsOrb.dispose();

    // Disabled tooltip distinguishes 'Pad occupied' vs 'Pad damaged/repairing'
    const singlePadSession = new GameSession();
    singlePadSession.rolloutFleetVehicle('B-101', 'cape-pad-1');
    const occPort: FleetPadCommandPort = {
      ...port,
      getFleet: () => singlePadSession.getFleet(),
      getPads: () => singlePadSession.getPads(),
    };
    const wsOcc = createHeritageWorkspace({
      root: root as unknown as HTMLElement,
      heritageState: singlePadSession.getHeritage(),
      fleetOps: occPort,
      onAssignCrew: vi.fn(),
      onNavigate: vi.fn(),
    });
    wsOcc.setActiveWing('fleet');
    expect(root.children[0]!.innerHTML).toContain('title="Pad occupied (cape-pad-1)"');
    wsOcc.dispose();

    const dmgSession = new GameSession();
    dmgSession.recordFlightDebrief({
      craftName: 'Orbital Booster', craftId: 'orbital-booster-1', siteId: 'cape',
      durationSec: 10, peakAltitudeM: 20, peakMach: 0.1, peakDynamicPressurePa: 500, peakGLoad: 2,
      outcome: 'lost',
    });
    const dmgPort: FleetPadCommandPort = {
      ...port, getFleet: () => dmgSession.getFleet(), getPads: () => dmgSession.getPads(),
    };
    const wsDmg = createHeritageWorkspace({
      root: root as unknown as HTMLElement,
      heritageState: dmgSession.getHeritage(),
      fleetOps: dmgPort,
      onAssignCrew: vi.fn(),
      onNavigate: vi.fn(),
    });
    wsDmg.setActiveWing('fleet');
    expect(root.children[0]!.innerHTML).toContain('title="Pad damaged/repairing (damaged)"');
    wsDmg.dispose();
  });

  it('uses AGL altitude for Mojave runway blast damage and sanitizes non-finite debrief values (B3)', () => {
    const session = new GameSession();
    // Mojave elevation is 702 m MSL -> 760 m MSL is 58 m AGL (< 150 m blast limit)
    session.recordFlightDebrief({
      craftName: XPLANE_0.name, craftId: 'xplane-0', siteId: 'desert',
      durationSec: 18, peakAltitudeM: 760, peakMach: 0.28, peakDynamicPressurePa: 5_000, peakGLoad: 3.2,
      outcome: 'lost', anomalyCause: 'Takeoff pitch-up crash',
    });
    const desertRunway = session.getPads().pads['desert-runway-1']!;
    expect(desertRunway.status).toBe('damaged');
    expect(desertRunway.integrity).toBeLessThan(1);

    // Non-finite debrief values (NaN / Infinity) must never throw RangeError
    expect(() => session.recordFlightDebrief({
      craftName: SOUNDING_0.name, craftId: 'sounding-0', siteId: 'cape',
      durationSec: Number.NaN, peakAltitudeM: Number.POSITIVE_INFINITY,
      peakMach: Number.NaN, peakDynamicPressurePa: Number.POSITIVE_INFINITY, peakGLoad: Number.NaN,
      launched: true, outcome: 'recovered',
    })).not.toThrow();
    expect(session.getPads().pads['cape-pad-1']!.cumulativeLaunches).toBe(1);
    expect(getFleetVehicle(session.getFleet(), 'SR-001')?.flightCount).toBe(1);
  });

  it('derives real ~0.78 MN liftoff thrust for stock ORBITER_1 without falsely overloading starter 2.0 MN pad (N4)', () => {
    const session = new GameSession();
    const out = applyDebriefWave11Updates(session.getFleet(), session.getPads(), {
      craftName: ORBITER_1.name, craftId: 'orbiter-1', siteId: 'cape',
      durationSec: 540, peakAltitudeM: 210_000, peakMach: 24, peakDynamicPressurePa: 34_000, peakGLoad: 4.1,
      achievedOrbit: { periapsisAltM: 185_000, apoapsisAltM: 210_000, inclinationRad: 0.5 },
      outcome: 'recovered',
    }, 10_000, session.getSnapshot().savedCraft);

    expect(out.padImpact).not.toBeNull();
    expect(out.padImpact!.liftoffThrustMN).toBeCloseTo(0.78, 2);
    expect(out.padImpact!.overloaded).toBe(false);
    expect(out.padImpact!.statusAfter).toBe('refurbishing');
    expect(out.pads.pads['cape-pad-1']!.integrity).toBeGreaterThan(0.95);
  });
});
