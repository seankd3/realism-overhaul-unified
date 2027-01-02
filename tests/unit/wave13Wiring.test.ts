import { afterEach, describe, expect, it, vi } from 'vitest';
import { Line, LineSegments, Mesh, PerspectiveCamera, Scene } from 'three/webgpu';
import { formatSceneRoute, parseSceneRoute } from '../../src/contracts/scenes.ts';
import type { SimSnapshot } from '../../src/contracts/sim.ts';
import { FRONTIER_AIRFIELDS } from '../../src/data/frontierNetwork.ts';
import { EARTH_BODY } from '../../src/data/worlds.ts';
import { ExperienceController, ExperienceLayer } from '../../src/experience/index.ts';
import { FlightInputController } from '../../src/experience/input.ts';
import { KarmanAudioEngine } from '../../src/experience/audio.ts';
import { FlightMapController } from '../../src/app/flightMap.ts';
import { FrontierFlightHud } from '../../src/app/frontierFlightHud.ts';
import { ManeuverUi } from '../../src/app/maneuverUi.ts';
import { getWorldCoverageFraction } from '../../src/program/explorationFog.ts';
import { GameSession } from '../../src/program/session.ts';
import { SimWorld } from '../../src/sim/index.ts';
import { OrbitMapScene } from '../../src/world/orbitMap.ts';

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
    if (name.startsWith('data-')) {
      const camel = name.slice(5).replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
      this.dataset[camel] = value;
    }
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

  blur(): void {}

  closest(selector: string): StubElement | null {
    if (selector.includes('input') && this.tagName.toLowerCase() === 'input') return this;
    if (selector.includes('[data-maneuver-preset]') && this.dataset.maneuverPreset) return this;
    if (selector.includes('[data-maneuver-field]') && this.dataset.maneuverField) return this;
    return this.parent?.closest(selector) ?? null;
  }

  querySelector(selector: string): StubElement | null {
    let el = this.subEls.get(selector);
    if (!el) {
      el = new StubElement('span');
      this.subEls.set(selector, el);
    }
    return el;
  }

  querySelectorAll(_selector: string): StubElement[] {
    return [];
  }
}

function installStubDom() {
  const root = new StubElement('div');
  const winTarget = new EventTarget();
  const docTarget = Object.assign(new EventTarget(), {
    hidden: false,
    createElement: (tag: string) => new StubElement(tag),
    createElementNS: (_ns: string, tag: string) => new StubElement(tag),
  });
  Object.assign(winTarget, { document: docTarget });
  vi.stubGlobal('document', docTarget);
  vi.stubGlobal('window', winTarget);
  vi.stubGlobal('Element', StubElement);
  vi.stubGlobal('HTMLElement', StubElement);
  return { root, winTarget };
}

function makeOrbitSnapshot(altPeM: number, altApM: number, overrides: Partial<SimSnapshot> = {}): SimSnapshot {
  const base = new SimWorld({ craftId: 'orbiter-1', siteId: 'cape' }).getSnapshot();
  const rPe = EARTH_BODY.radiusM + altPeM;
  const rAp = EARTH_BODY.radiusM + altApM;
  const a = 0.5 * (rPe + rAp);
  const vPe = Math.sqrt(EARTH_BODY.muM3S2 * (2 / rPe - 1 / a));
  return {
    ...base,
    phase: 'orbit',
    onGround: false,
    clampsAttached: false,
    altitudeM: altPeM,
    aglM: altPeM,
    posEciM: new Float64Array([rPe, 0, 0]),
    velEciMS: new Float64Array([0, vPe, 0]),
    apogeeAltM: altApM,
    perigeeAltM: altPeM,
    orbitalSpeedMS: vPe,
    surfaceSpeedMS: vPe,
    ambientPressurePa: 0,
    massKg: 5_200,
    thrustN: 0,
    ispS: 0,
    ...overrides,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Wave 13 route parsing (frontierFrom / frontierTo)', () => {
  it('strictly preserves parseSceneRoute("") and parses canonical + alias frontier legs', () => {
    expect(parseSceneRoute('')).toEqual({
      scene: 'flight',
      site: 'desert',
      craft: 'xplane-0',
      time: 'day',
      autostart: false,
    });

    const aliasRoute = parseSceneRoute('?scene=flight&craft=xplane-0&site=desert&from=mojave-lake&to=red-mesa-radar');
    expect(aliasRoute.frontierFrom).toBe('desert');
    expect(aliasRoute.frontierTo).toBe('red-mesa-radar');

    const capeRoute = parseSceneRoute('?scene=flight&craft=xplane-0&site=cape&from=cape-main&to=saltwater-dock');
    expect(capeRoute.frontierFrom).toBe('cape');
    expect(capeRoute.frontierTo).toBe('saltwater-dock');

    const formatted = formatSceneRoute(aliasRoute);
    expect(formatted).toContain('from=desert');
    expect(formatted).toContain('to=red-mesa-radar');
    expect(parseSceneRoute(formatted)).toEqual(aliasRoute);

    // Invalid or identical endpoints are ignored gracefully
    const sameRoute = parseSceneRoute('?scene=flight&craft=xplane-0&from=desert&to=desert');
    expect(sameRoute.frontierFrom).toBeUndefined();
    expect(sameRoute.frontierTo).toBeUndefined();
  });
});

describe('Wave 13 OrbitMapScene maneuver preview', () => {
  it('creates, updates, clears, and disposes dashed LineSegments preview with zero LineDashedMaterial or NaNs', () => {
    const map = new OrbitMapScene();
    const trail = map.getObjectByName('maneuver-postburn-trail') as LineSegments;
    const nodeMark = map.getObjectByName('maneuver-node-marker') as Mesh;
    const encMark = map.getObjectByName('maneuver-encounter-marker')!;

    expect(trail).toBeInstanceOf(LineSegments);
    expect(trail.visible).toBe(false);
    expect(nodeMark.visible).toBe(false);
    expect(encMark.visible).toBe(false);

    const r = EARTH_BODY.radiusM + 220_000;
    map.setManeuverPreview({
      postBurnPointsEci: [
        [r, 0, 0],
        [0, r * 1.4, 0],
        [-r * 2.1, 0, 0],
        [0, -r * 1.4, 0],
      ],
      nodePosEci: [r, 0, 0],
      encounterPointEci: [-r * 2.1, 0, 0],
    });

    expect(trail.visible).toBe(true);
    expect(nodeMark.visible).toBe(true);
    expect(encMark.visible).toBe(true);

    const posAttr = trail.geometry.getAttribute('position');
    expect(posAttr.count).toBeGreaterThanOrEqual(4);
    for (let i = 0; i < posAttr.count; i++) {
      expect(Number.isFinite(posAttr.getX(i))).toBe(true);
      expect(Number.isFinite(posAttr.getY(i))).toBe(true);
      expect(Number.isFinite(posAttr.getZ(i))).toBe(true);
    }

    map.traverse(obj => {
      if (obj instanceof Mesh || obj instanceof Line || obj instanceof LineSegments) {
        for (const mat of [obj.material].flat()) {
          expect(mat.type).not.toBe('LineDashedMaterial');
        }
      }
    });

    // Camera-distance scaling & billboarding for maneuver and encounter markers (N1)
    const cam = new PerspectiveCamera(48, 16 / 9, 0.1, 2000);
    cam.position.set(0, 0, 320);
    cam.updateMatrixWorld();
    const vOrb = Math.sqrt(EARTH_BODY.muM3S2 / r);
    map.update([r, 0, 0], [0, vOrb, 0], EARTH_BODY.muM3S2, EARTH_BODY.radiusM, cam);
    expect(nodeMark.scale.x).toBeCloseTo(320 / 16, 4);
    expect(encMark.scale.x).toBeCloseTo(320 / 16, 4);

    // Clear encounter only
    map.setManeuverPreview({
      postBurnPointsEci: [[r, 0, 0], [0, r, 0]],
      nodePosEci: [r, 0, 0],
    });
    expect(trail.visible).toBe(true);
    expect(encMark.visible).toBe(false);

    // Clear entire preview
    map.setManeuverPreview(null);
    expect(trail.visible).toBe(false);
    expect(nodeMark.visible).toBe(false);
    expect(encMark.visible).toBe(false);

    expect(() => map.dispose()).not.toThrow();
  });
});

describe('Wave 13 ManeuverUi presets, steppers, and encounter readout', () => {
  it('handles pad grace message, Circularize Ap, Cinder TLI capture, and RTN steppers', () => {
    const { root } = installStubDom();
    const previews: unknown[] = [];
    const ui = new ManeuverUi({
      container: root as unknown as HTMLElement,
      onPreviewChange: p => previews.push(p),
    });

    // Pad snapshot before adding a node shows graceful message
    const padSnap = new SimWorld({ craftId: 'orbiter-1', siteId: 'cape' }).getSnapshot();
    ui.update(padSnap);
    expect(ui.element.querySelector('[data-maneuver="status"]')?.textContent).toBe(
      'Establish flight trajectory to plan maneuver',
    );
    expect(ui.getEvaluation()).toBeNull();

    // Live elliptical orbit: Circularize Ap
    const ellipSnap = makeOrbitSnapshot(160_000, 460_000);
    ui.update(ellipSnap);
    const circEval = ui.applyPreset('circularize-ap');
    expect(circEval).not.toBeNull();
    expect(circEval!.deltaVMS).toBeGreaterThan(50);
    expect(circEval!.burnDurationSec).toBeGreaterThan(0);
    expect(circEval!.postBurnOrbit.eccentricity).toBeLessThan(0.01);

    // Cinder TLI from 220 km circular orbit yields SOI capture + encounter readout
    const leoSnap = makeOrbitSnapshot(220_000, 220_000);
    ui.update(leoSnap);
    const tliEval = ui.applyPreset('cinder-tli');
    expect(tliEval).not.toBeNull();
    expect(tliEval!.deltaVMS).toBeGreaterThan(2_500);
    expect(tliEval!.burnDurationSec).toBeGreaterThan(10);
    expect(tliEval!.encounterCaptured).toBe(true);
    expect(ui.element.querySelector('[data-maneuver="encounter"]')?.textContent).toContain('CINDER SOI CAPTURE');
    expect(previews[previews.length - 1]).not.toBeNull();

    // RTN & Lead Time steppers adjust node and re-evaluate cleanly
    const prevPro = ui.getNode()!.progradeMS;
    const prevLead = ui.getNode()!.leadTimeSec;
    ui.adjust('progradeMS', 100);
    ui.adjust('normalMS', 10);
    ui.adjust('radialMS', -10);
    ui.adjust('leadTimeSec', 300);
    expect(ui.getNode()!.progradeMS).toBeCloseTo(prevPro + 100, 6);
    expect(ui.getNode()!.normalMS).toBeCloseTo(10, 6);
    expect(ui.getNode()!.radialMS).toBeCloseTo(-10, 6);
    expect(ui.getNode()!.leadTimeSec).toBeCloseTo(prevLead + 300, 6);

    ui.clear();
    expect(ui.getNode()).toBeNull();
    expect(ui.getEvaluation()).toBeNull();
    ui.dispose();
  });

  it('anchors live burnEpochSec to count down as epoch advances and preserves node across Map View toggle (B2)', () => {
    const { root } = installStubDom();
    const previews: unknown[] = [];
    const ui = new ManeuverUi({
      container: root as unknown as HTMLElement,
      onPreviewChange: p => previews.push(p),
    });

    const t0 = 5_000;
    ui.update(makeOrbitSnapshot(220_000, 220_000, { epochSec: t0 }));
    ui.setNode({ leadTimeSec: 300, progradeMS: 450, normalMS: 0, radialMS: 0 });
    expect(ui.getBurnEpochSec()).toBeCloseTo(t0 + 300, 6);
    const evalsAfterSet = previews.length;

    // Small sub-0.25s step updates leadTime countdown without recomputing Kepler/encounter at 60 Hz
    ui.update(makeOrbitSnapshot(220_000, 220_000, { epochSec: t0 + 0.05 }));
    expect(previews.length).toBe(evalsAfterSet);
    expect(ui.getNode()!.leadTimeSec).toBeCloseTo(299.95, 4);

    // Advancing >= 0.25s recomputes with reduced leadTimeSec counting down toward T-0
    ui.update(makeOrbitSnapshot(220_000, 220_000, { epochSec: t0 + 45 }));
    expect(previews.length).toBe(evalsAfterSet + 1);
    expect(ui.getNode()!.leadTimeSec).toBeCloseTo(255, 4);

    // Stepping LEAD adjusts burnEpochSec clamped >= liveEpochSec
    ui.adjust('leadTimeSec', 30);
    expect(ui.getBurnEpochSec()).toBeCloseTo(t0 + 330, 6);
    ui.adjust('leadTimeSec', -900);
    expect(ui.getBurnEpochSec()).toBeCloseTo(t0 + 45, 6);
    expect(ui.getNode()!.leadTimeSec).toBeCloseTo(0, 6);
    ui.dispose();

    // Toggling FlightMapController.setActive(false) then setActive(true) preserves the planned node
    const scene = new Scene();
    const canvas = new StubElement('canvas') as unknown as HTMLElement;
    const camera = new PerspectiveCamera(48, 16 / 9, 0.1, 10_000);
    const mapCtrl = new FlightMapController(scene, root as unknown as HTMLElement, canvas);
    mapCtrl.setActive(true);
    mapCtrl.update(makeOrbitSnapshot(220_000, 220_000, { epochSec: 1_000 }), 0.016, camera);
    const planned = mapCtrl.applyManeuverPreset('cinder-tli');
    expect(planned?.encounterCaptured).toBe(true);
    const nodeBeforeHide = mapCtrl.getManeuverNode();
    expect(nodeBeforeHide).not.toBeNull();

    mapCtrl.setActive(false);
    expect(mapCtrl.getManeuverNode()).not.toBeNull();
    expect(mapCtrl.getManeuverEvaluation()).not.toBeNull();

    mapCtrl.setActive(true);
    mapCtrl.update(makeOrbitSnapshot(220_000, 220_000, { epochSec: 1_020 }), 0.016, camera);
    expect(mapCtrl.getManeuverNode()).not.toBeNull();
    expect(mapCtrl.getManeuverNode()!.leadTimeSec).toBeCloseTo(Math.max(0, nodeBeforeHide!.leadTimeSec - 20), 4);

    // Explicit clearManeuverNode clears it
    mapCtrl.clearManeuverNode();
    expect(mapCtrl.getManeuverNode()).toBeNull();
    expect(mapCtrl.getManeuverEvaluation()).toBeNull();
    mapCtrl.dispose();
  });
});

describe('Wave 13 FrontierFlightHud tracker, 8x warp, auto-drop, and idempotent proving', () => {
  it('routes warp hotkey via FlightInputController Period (.) without hijacking KeyW pitch-down (B1)', () => {
    const { root, winTarget } = installStubDom();
    const hud = new FrontierFlightHud({
      root: root as unknown as HTMLElement,
      originId: 'desert',
      destinationId: 'red-mesa-radar',
      aircraftName: 'Caribou STOL Mk1',
      aircraftBlueprintId: 'caribou-stol-mk1',
      avionicsTier: 3,
      payloadKg: 800,
      departedAtSec: 1_000,
    });
    const input = new FlightInputController(
      winTarget as unknown as Window,
      undefined,
      undefined,
      () => { hud.toggleWarpRequested(); },
    );

    expect(hud.element.innerHTML).toContain('<kbd>.</kbd>');

    // KeyW MUST drive pitch-down (-1) and NEVER toggle cruise warp
    const wDown = Object.assign(new Event('keydown', { cancelable: true }), { code: 'KeyW', key: 'w' });
    Object.defineProperty(wDown, 'target', { value: winTarget, configurable: true });
    winTarget.dispatchEvent(wDown);
    expect(hud.isWarpRequested()).toBe(false);
    expect(input.sample().pitch).toBe(-1);

    // Period inside an input element does NOT toggle warp
    const inputEl = new StubElement('input');
    const dotInInput = Object.assign(new Event('keydown', { cancelable: true }), { code: 'Period', key: '.' });
    Object.defineProperty(dotInInput, 'target', { value: inputEl, configurable: true });
    winTarget.dispatchEvent(dotInInput);
    expect(hud.isWarpRequested()).toBe(false);

    // Period while HUD hidden (e.g. map/IVA) does NOT toggle warp
    hud.setHidden(true);
    const dotHidden = Object.assign(new Event('keydown', { cancelable: true }), { code: 'Period', key: '.' });
    Object.defineProperty(dotHidden, 'target', { value: winTarget, configurable: true });
    winTarget.dispatchEvent(dotHidden);
    expect(hud.isWarpRequested()).toBe(false);

    // Period while HUD visible toggles cruise warp via FlightInputController
    hud.setHidden(false);
    const dotVisible = Object.assign(new Event('keydown', { cancelable: true }), { code: 'Period', key: '.' });
    Object.defineProperty(dotVisible, 'target', { value: winTarget, configurable: true });
    winTarget.dispatchEvent(dotVisible);
    expect(hud.isWarpRequested()).toBe(true);

    input.dispose();
    hud.dispose();
  });

  it('toggles 8x warp via Period (.), drops on unsteady/terminal bubble, and commits route + fog once', () => {
    const { root, winTarget } = installStubDom();
    const session = new GameSession('Frontier Test Agency');
    const coverageBefore = getWorldCoverageFraction(session.getExploration(), 'aurelia');
    let commitCalls = 0;

    const origin = FRONTIER_AIRFIELDS.desert;
    const dest = FRONTIER_AIRFIELDS['red-mesa-radar'];
    const stolSpec = {
      blueprintId: 'caribou-stol-mk1',
      takeoffRollSeaLevelM: 310,
      landingRollSeaLevelM: 280,
      maxCrosswindMS: 12.5,
    };

    const hud = new FrontierFlightHud({
      root: root as unknown as HTMLElement,
      originId: 'desert',
      destinationId: 'red-mesa-radar',
      aircraftName: 'Caribou STOL Mk1',
      aircraftBlueprintId: 'caribou-stol-mk1',
      avionicsTier: 3,
      payloadKg: 800,
      departedAtSec: 1_000,
      onCommitProven: (report, fogTrack) => {
        commitCalls += 1;
        const result = session.proveFrontierRoute(report, stolSpec);
        session.revealFrontierFogTrack(fogTrack);
        return result;
      },
    });
    const input = new FlightInputController(
      winTarget as unknown as Window,
      undefined,
      undefined,
      () => { hud.toggleWarpRequested(); },
    );

    // Live SimSnapshot path (converts rad->deg and extracts Euler attitude from quatLocalEnu)
    const runwaySimSnap = new SimWorld({ craftId: 'xplane-0', siteId: 'desert' }).getSnapshot();
    const initFromSim = hud.update(runwaySimSnap, 0.016);
    expect(initFromSim.phase).toBe('pre-departure');
    expect(Number.isFinite(initFromSim.distanceRemainingKm)).toBe(true);

    expect(hud.element.querySelector('[data-frontier="route"]')?.textContent).toContain('Mojave Dry Lakebed');
    expect(hud.element.querySelector('[data-frontier="route"]')?.textContent).toContain('Red Mesa Radar Peak');

    // Pressing Period globally toggles warpRequested on
    const dotKey = Object.assign(new Event('keydown', { cancelable: true }), { code: 'Period', key: '.' });
    Object.defineProperty(dotKey, 'target', { value: root, configurable: true });
    winTarget.dispatchEvent(dotKey);
    expect(hud.isWarpRequested()).toBe(true);

    // Mid-leg steady level cruise outside 8 km bubbles engages 8x warp
    const midLat = (origin.latDeg + dest.latDeg) * 0.5;
    const midLon = (origin.lonDeg + dest.lonDeg) * 0.5;
    const cruiseSnap = hud.updateSample({
      latDeg: midLat,
      lonDeg: midLon,
      aglM: 1_500,
      airspeedMS: 95,
      verticalSpeedMS: 0.4,
      pitchDeg: 2,
      bankDeg: 1,
      headingDeg: 65,
      onGround: false,
      timeSec: 1_400,
      fuelRemainingKg: 1_200,
    });
    expect(cruiseSnap.timeWarpFactor).toBe(8);
    expect(hud.getTimeWarpFactor()).toBe(8);

    // Steep bank instantaneously drops warp to 1x and resets warpRequested
    const bankSnap = hud.updateSample({
      latDeg: midLat + 0.05,
      lonDeg: midLon + 0.05,
      aglM: 1_500,
      airspeedMS: 95,
      verticalSpeedMS: 0.2,
      pitchDeg: 2,
      bankDeg: 22,
      headingDeg: 65,
      onGround: false,
      timeSec: 1_420,
      fuelRemainingKg: 1_180,
    });
    expect(bankSnap.timeWarpFactor).toBe(1);
    expect(bankSnap.warpAutoDisengaged).toBe(true);
    expect(hud.getTimeWarpFactor()).toBe(1);
    expect(hud.isWarpRequested()).toBe(false);

    // Re-enable warp in cruise, then enter 8 km terminal approach bubble -> drops to 1x
    hud.setWarpRequested(true);
    hud.updateSample({
      latDeg: midLat + 0.08,
      lonDeg: midLon + 0.08,
      aglM: 1_400,
      airspeedMS: 90,
      verticalSpeedMS: 0,
      pitchDeg: 1,
      bankDeg: 0,
      headingDeg: 65,
      onGround: false,
      timeSec: 1_460,
      fuelRemainingKg: 1_140,
    });
    expect(hud.getTimeWarpFactor()).toBe(8);

    const terminalSnap = hud.updateSample({
      latDeg: dest.latDeg - 0.02,
      lonDeg: dest.lonDeg - 0.02,
      aglM: 600,
      airspeedMS: 75,
      verticalSpeedMS: -2,
      pitchDeg: -2,
      bankDeg: 0,
      headingDeg: 60,
      onGround: false,
      timeSec: 1_750,
      fuelRemainingKg: 1_000,
    });
    expect(terminalSnap.phase).toBe('terminal-approach');
    expect(terminalSnap.timeWarpFactor).toBe(1);

    // Safe touchdown at destination commits proven route + fog corridor EXACTLY ONCE
    const landed1 = hud.updateSample({
      latDeg: dest.latDeg,
      lonDeg: dest.lonDeg,
      aglM: 0,
      airspeedMS: 12,
      verticalSpeedMS: -1.5,
      pitchDeg: 0,
      bankDeg: 0,
      headingDeg: 60,
      onGround: true,
      timeSec: 1_900,
      fuelRemainingKg: 940,
    });
    expect(landed1.phase).toBe('arrived-proven');
    expect(commitCalls).toBe(1);
    expect(hud.isProvenCommitted()).toBe(true);
    expect(hud.element.querySelector<HTMLElement>('[data-frontier="proven-badge"]')?.hidden).toBe(false);
    expect(hud.element.querySelector<HTMLElement>('[data-frontier="proven-badge"]')?.textContent).toBe(
      'CORRIDOR PROVEN · FOG REVEALED',
    );

    // Subsequent grounded frames never double-credit
    hud.updateSample({
      latDeg: dest.latDeg,
      lonDeg: dest.lonDeg,
      aglM: 0,
      airspeedMS: 0,
      verticalSpeedMS: 0,
      pitchDeg: 0,
      bankDeg: 0,
      headingDeg: 60,
      onGround: true,
      timeSec: 1_905,
      fuelRemainingKg: 940,
    });
    expect(commitCalls).toBe(1);
    expect(session.getFrontier().provenRoutes.length).toBe(1);
    expect(getWorldCoverageFraction(session.getExploration(), 'aurelia')).toBeGreaterThan(coverageBefore);

    // reset() clears distance, latch, outcome, and warp state (B3)
    hud.setWarpRequested(true);
    const resetSnap = hud.reset(50_000);
    expect(resetSnap.phase).toBe('pre-departure');
    expect(resetSnap.distanceFlownKm).toBe(0);
    expect(hud.isProvenCommitted()).toBe(false);
    expect(hud.isWarpRequested()).toBe(false);
    expect(hud.getLastOutcome()).toBeNull();
    expect(hud.element.querySelector<HTMLElement>('[data-frontier="proven-badge"]')?.hidden).toBe(true);

    input.dispose();
    hud.dispose();
  });

  it('surfaces rejection reason without claiming CORRIDOR PROVEN when proveFrontierRoute rejects, and tracks Day 10 elapsedSec via simTimeSec (B3 & B4)', () => {
    const { root } = installStubDom();
    const session = new GameSession('Unqualified Craft Test');
    const coverageBefore = getWorldCoverageFraction(session.getExploration(), 'aurelia');
    const departedAtSec = 86_400 * 10;
    const heavyJetSpec = {
      blueprintId: 'xplane-0',
      takeoffRollSeaLevelM: 1_100,
      landingRollSeaLevelM: 950,
      maxCrosswindMS: 6,
    };

    const hud = new FrontierFlightHud({
      root: root as unknown as HTMLElement,
      originId: 'desert',
      destinationId: 'red-mesa-radar',
      aircraftName: 'X-0 Dart',
      aircraftBlueprintId: 'xplane-0',
      avionicsTier: 3,
      payloadKg: 600,
      departedAtSec,
      onCommitProven: (report, fogTrack) => {
        const result = session.proveFrontierRoute(report, heavyJetSpec);
        session.revealFrontierFogTrack(fogTrack);
        return result;
      },
    });

    const origin = FRONTIER_AIRFIELDS.desert;
    const dest = FRONTIER_AIRFIELDS['red-mesa-radar'];
    const baseSim = new SimWorld({ craftId: 'xplane-0', siteId: 'desert' }).getSnapshot();
    const DEG_TO_RAD = Math.PI / 180;

    // Day 10 sim snapshots have sim.epochSec starting near 0 while departedAtSec = 864000
    hud.update({ ...baseSim, epochSec: 0, simTimeSec: 0, onGround: true, aglM: 0, latRad: origin.latDeg * DEG_TO_RAD, lonRad: origin.lonDeg * DEG_TO_RAD }, 0);
    hud.update({
      ...baseSim,
      epochSec: 210,
      simTimeSec: 210,
      onGround: false,
      aglM: 1_500,
      surfaceSpeedMS: 110,
      verticalSpeedMS: 0,
      latRad: ((origin.latDeg + dest.latDeg) * 0.5) * DEG_TO_RAD,
      lonRad: ((origin.lonDeg + dest.lonDeg) * 0.5) * DEG_TO_RAD,
    }, 210);
    const arrival = hud.update({
      ...baseSim,
      epochSec: 420,
      simTimeSec: 420,
      onGround: true,
      aglM: 0,
      surfaceSpeedMS: 20,
      verticalSpeedMS: -1.2,
      latRad: dest.latDeg * DEG_TO_RAD,
      lonRad: dest.lonDeg * DEG_TO_RAD,
    }, 210);

    // Accurate elapsed duration from departedAtSec + simTimeSec (420s), not 0!
    expect(arrival.provingReport).not.toBeNull();
    expect(arrival.provingReport!.flightDurationSec).toBeCloseTo(420, 4);
    expect(arrival.provingReport!.epochSec).toBeCloseTo(departedAtSec + 420, 4);

    // Route was rejected -> HUD does NOT show CORRIDOR PROVEN and surfaces the rejection reason
    expect(session.getFrontier().provenRoutes).toHaveLength(0);
    expect(getWorldCoverageFraction(session.getExploration(), 'aurelia')).toBeGreaterThan(coverageBefore);
    expect(hud.getLastOutcome()?.qualified).toBe(false);
    const badge = hud.element.querySelector<HTMLElement>('[data-frontier="proven-badge"]')!;
    const phase = hud.element.querySelector<HTMLElement>('[data-frontier="phase"]')!;
    expect(badge.hidden).toBe(false);
    expect(badge.textContent).not.toContain('CORRIDOR PROVEN');
    expect(badge.textContent).toContain('ARRIVED · NOT QUALIFIED');
    expect(badge.textContent).toContain('Red Mesa Radar Peak');
    expect(phase.textContent).toBe('ARRIVED · NOT QUALIFIED');

    hud.dispose();
  });
});

describe('Wave 13 ExperienceController AAA audio cue wiring', () => {
  it('forwards ivaActive to KarmanAudioEngine and edge-triggers stage clunk, RCS puff, and caution chime', () => {
    const { root, winTarget } = installStubDom();
    const audio = new KarmanAudioEngine(winTarget as unknown as Window);
    const updateSpy = vi.spyOn(audio, 'update');
    const clunkSpy = vi.spyOn(audio, 'triggerStageClunk');
    const rcsSpy = vi.spyOn(audio, 'triggerRcsPuff');
    const chimeSpy = vi.spyOn(audio, 'triggerCautionChime');

    const canvas = new StubElement('canvas') as unknown as HTMLCanvasElement;
    const camera = new PerspectiveCamera(48, 16 / 9, 0.1, 10_000);
    const route = parseSceneRoute('?scene=flight&craft=orbiter-1&site=cape');

    expect(ExperienceLayer).toBe(ExperienceController);
    const exp = new ExperienceController({
      root: root as unknown as HTMLElement,
      canvas,
      camera,
      route,
      audio,
    });

    const nominal = makeOrbitSnapshot(220_000, 220_000, {
      simTimeSec: 10,
      ambientPressurePa: 0,
      dynamicPressurePa: 0,
      gLoad: 0.1,
      alphaRad: 0.01,
    });

    // External view forwards ivaActive = false
    exp.update(nominal, 0.05);
    expect(updateSpy).toHaveBeenLastCalledWith(nominal, 0, false);

    // IVA view forwards ivaActive = true
    exp.setIvaActive(true);
    exp.update({ ...nominal, simTimeSec: 10.05 }, 0.05);
    expect(updateSpy).toHaveBeenLastCalledWith(expect.objectContaining({ simTimeSec: 10.05 }), 0, true);

    // Discrete cue delegates
    exp.triggerStageClunk();
    exp.triggerRcsPuff(0.7);
    expect(clunkSpy).toHaveBeenCalledTimes(1);
    expect(rcsSpy).toHaveBeenCalledWith(0.7);

    // Edge-triggered caution chime fires once on high-Q entry and does not spam
    const highQ = { ...nominal, simTimeSec: 11, dynamicPressurePa: 62_000 };
    exp.update(highQ, 0.05);
    exp.update({ ...highQ, simTimeSec: 11.1 }, 0.1);
    exp.update({ ...highQ, simTimeSec: 11.2 }, 0.1);
    expect(chimeSpy).toHaveBeenCalledTimes(1);

    // Clearing caution + cooldown re-arms for stall entry
    exp.update({ ...nominal, simTimeSec: 14.5 }, 3.3);
    const stall = {
      ...nominal,
      simTimeSec: 15,
      surfaceSpeedMS: 90,
      dynamicPressurePa: 4_500,
      alphaRad: 0.35,
    };
    exp.update(stall, 0.05);
    expect(chimeSpy).toHaveBeenCalledTimes(2);

    exp.dispose();
  });
});
