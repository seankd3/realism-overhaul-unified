import { afterEach, describe, expect, it } from 'vitest';
import type { EngineSpec, PartBlueprint, VesselBlueprint } from '../../src/contracts/hardware.ts';
import { ORBITER_1, SOUNDING_0 } from '../../src/data/craft.ts';
import {
  evaluateSequencerAtTime,
  SHUTTLE_MAX_Q_BUCKET_PROGRAM,
  sweepBurnEnvelope,
} from '../../src/sim/mechanicalPrimitives.ts';
import { VabEditor } from '../../src/facilities/vab/vabEditor.ts';
import {
  computeComShiftFromWetM,
  ENVELOPE_SAMPLE_COUNT,
  evaluateSequencerPreview,
  fmtSignedTorque,
  renderEnvelopeChartSvg,
  selectEnvelopeSample,
  VabEnvelopePanel,
} from '../../src/facilities/vab/vabEnvelopePanel.ts';
import { VabUi } from '../../src/facilities/vab/vabUi.ts';
import { evaluateWindTunnel } from '../../src/facilities/vab/windTunnel.ts';

class StubClassList {
  private readonly set = new Set<string>();
  toggle(cls: string, force?: boolean): boolean {
    if (force === undefined) {
      if (this.set.has(cls)) { this.set.delete(cls); return false; }
      this.set.add(cls); return true;
    }
    if (force) this.set.add(cls);
    else this.set.delete(cls);
    return force;
  }
  contains(cls: string): boolean { return this.set.has(cls); }
}

class StubElement extends EventTarget {
  readonly tagName: string;
  className = '';
  textContent = '';
  innerHTML = '';
  title = '';
  type = '';
  value = '';
  min = '';
  max = '';
  step = '';
  hidden = false;
  disabled = false;
  selected = false;
  ariaLabel = '';
  dataset: Record<string, string> = {};
  style: Record<string, string> = {};
  readonly classList = new StubClassList();
  readonly attrs = new Map<string, string>();
  readonly children: StubElement[] = [];
  parent: StubElement | null = null;

  constructor(tag: string) {
    super();
    this.tagName = tag.toUpperCase();
  }

  setAttribute(name: string, val: string): void {
    this.attrs.set(name, val);
    if (name.startsWith('data-')) this.dataset[name.slice(5)] = val;
  }

  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null;
  }

  append(...nodes: (StubElement | string)[]): void {
    for (const n of nodes) {
      if (typeof n === 'string') {
        this.textContent += n;
      } else {
        n.parent = this;
        this.children.push(n);
      }
    }
  }

  replaceChildren(...nodes: (StubElement | string)[]): void {
    for (const c of this.children) c.parent = null;
    this.children.length = 0;
    this.textContent = '';
    this.append(...nodes);
  }

  remove(): void {
    if (!this.parent) return;
    const idx = this.parent.children.indexOf(this);
    if (idx >= 0) this.parent.children.splice(idx, 1);
    this.parent = null;
  }

  contains(other: unknown): boolean {
    if (other === this) return true;
    return this.children.some((c) => c.contains(other));
  }

  closest(selector: string): StubElement | null {
    if (selector === 'button') {
      let cur: StubElement | null = this;
      while (cur) {
        if (cur.tagName === 'BUTTON') return cur;
        cur = cur.parent;
      }
    }
    return null;
  }

  find(pred: (el: StubElement) => boolean): StubElement | null {
    if (pred(this)) return this;
    for (const c of this.children) {
      const hit = c.find(pred);
      if (hit) return hit;
    }
    return null;
  }
}

const originalDocument = globalThis.document;
const originalWindow = globalThis.window;
const originalHtmlInput = globalThis.HTMLInputElement;

function installStubDom(): StubElement {
  const root = new StubElement('div');
  Object.defineProperty(globalThis, 'document', {
    value: {
      activeElement: null,
      createElement: (tag: string) => new StubElement(tag),
    },
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'window', {
    value: new EventTarget(),
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'HTMLInputElement', {
    value: StubElement,
    configurable: true,
    writable: true,
  });
  return root;
}

function makeAsymmetricExceedingStack(): VesselBlueprint {
  const ssme: EngineSpec = {
    id: 'ssme-uncanted',
    name: 'Tri-SSME Uncanted',
    kind: 'rocket',
    dryMassKg: 9_600,
    maxThrustVacN: 6_600_000,
    maxThrustSLN: 5_250_000,
    ispVacS: 452,
    ispSLS: 366,
    exitAreaM2: 12.6,
    chamberPressurePa: 20_600_000,
    minThrottle: 0.67,
    gimbalRangeDeg: 8.5,
  };
  const parts: PartBlueprint[] = [
    {
      id: 'et-tank', name: 'External Cryo Tank', kind: 'tank', materialId: 'sofi-orange',
      dryMassKg: 26_500, propellantCapacityKg: 720_000, propellantType: 'kerolox',
      lengthM: 46, radiusM: 4.2, offsetBodyM: [0, -3.6, 2.0], stage: 1,
    },
    {
      id: 'orbiter-body', name: 'Orbiter Fuselage', kind: 'fuselage', materialId: 'paint-white',
      dryMassKg: 78_000, propellantCapacityKg: 0, propellantType: 'none',
      lengthM: 32, radiusM: 2.8, offsetBodyM: [0, 3.2, -2.0], stage: 1,
    },
    {
      id: 'orbiter-eng', name: 'Tri-SSME Cluster', kind: 'engine', materialId: 'nozzle-alloy',
      dryMassKg: ssme.dryMassKg, propellantCapacityKg: 0, propellantType: 'none',
      lengthM: 3.0, radiusM: 1.8, offsetBodyM: [0, 3.2, -19.5], attachTo: 'orbiter-body', engine: ssme, stage: 1,
    },
  ];
  return {
    id: 'orbiter-1',
    customId: 'asymmetric-exceed-test',
    name: 'Uncanted Shuttle Stack',
    description: 'Asymmetric side-mounted orbiter exceeding TVC authority.',
    defaultSite: 'cape',
    initialOrientation: 'vertical-pad',
    referenceAreaM2: 65,
    criticalAlphaDeg: 18,
    noseRadiusM: 0.7,
    gearHeightM: 0,
    parts,
  };
}

afterEach(() => {
  if (originalDocument === undefined) Reflect.deleteProperty(globalThis, 'document');
  else Object.defineProperty(globalThis, 'document', { value: originalDocument, configurable: true, writable: true });
  if (originalWindow === undefined) Reflect.deleteProperty(globalThis, 'window');
  else Object.defineProperty(globalThis, 'window', { value: originalWindow, configurable: true, writable: true });
  if (originalHtmlInput === undefined) Reflect.deleteProperty(globalThis, 'HTMLInputElement');
  else Object.defineProperty(globalThis, 'HTMLInputElement', { value: originalHtmlInput, configurable: true, writable: true });
});

describe('Karman Wave 10-A: VAB Burn Envelope Sweeper & Sequencer Panel', () => {
  it('reuses sweepBurnEnvelope directly and renders SVG chart with horizontal TVC limit dashed line', () => {
    const direct = sweepBurnEnvelope(ORBITER_1, { stage: 1, sampleCount: ENVELOPE_SAMPLE_COUNT });
    const wet = selectEnvelopeSample(direct, 1);
    const dry = selectEnvelopeSample(direct, 0);

    expect(wet.fillFraction).toBeCloseTo(1, 6);
    expect(dry.fillFraction).toBeCloseTo(0, 6);
    expect(computeComShiftFromWetM(direct, wet)).toBeCloseTo(0, 6);
    expect(computeComShiftFromWetM(direct, dry)).toBeCloseTo(direct.comShiftM, 6);

    const svg = renderEnvelopeChartSvg(direct, 0.5);
    expect(svg).toContain('<svg ');
    expect(svg).toContain('data-chart="gimbal-limit"');
    expect(svg).toContain('stroke-dasharray="6 4"');
    expect(svg).toContain(`TVC LIMIT ${direct.maxAvailableGimbalDeg.toFixed(1)}°`);
    expect(svg).toContain('data-chart="gimbal-curve"');
    expect(svg).toContain('data-chart="active-sample"');
    expect(svg).toContain('100%');
    expect(svg).toContain('0%');
    expect(svg).not.toContain('NaN');

    expect(fmtSignedTorque(0)).toBe('0 N·m');
    expect(fmtSignedTorque(12_500)).toBe('+12.5 kN·m');
    expect(fmtSignedTorque(-2_400_000)).toBe('-2.40 MN·m');
  });

  it('scrubs SHUTTLE_MAX_Q_BUCKET_PROGRAM across T+0..160s Max-Q & SRB sep and drives Payload Bay Door 0° -> 175° via mechanical joint', () => {
    const t0 = evaluateSequencerPreview(0);
    expect(t0.throttlePct).toBe(100);
    expect(t0.inMaxQBucket).toBe(false);
    expect(t0.doorJoint.locked).toBe(true);
    expect(t0.doorJoint.value).toBeCloseTo(0, 5);
    expect(t0.events.every((e) => !e.elapsed)).toBe(true);

    // Max-Q throttle bucket (T+35..58s) matches evaluateSequencerAtTime directly
    const t46 = evaluateSequencerPreview(46);
    const direct46 = evaluateSequencerAtTime(SHUTTLE_MAX_Q_BUCKET_PROGRAM, 46);
    expect(t46.throttlePct).toBe(Math.round(direct46.throttle! * 100));
    expect(t46.throttlePct).toBe(72);
    expect(t46.inMaxQBucket).toBe(true);
    expect(t46.doorJoint.locked).toBe(true);

    // Post-SRB separation inside T+0..160s ascent window
    const t160 = evaluateSequencerPreview(160);
    expect(t160.throttlePct).toBe(100);
    expect(t160.inMaxQBucket).toBe(false);
    expect(t160.events.find((e) => e.event.targetId === 'srb-pair')?.elapsed).toBe(true);
    expect(t160.events.find((e) => e.event.targetId === 'cargo-bay-latches')?.elapsed).toBe(false);
    expect(t160.doorJoint.locked).toBe(true);
    expect(t160.doorJoint.value).toBeCloseTo(0, 5);

    // Post-unlatch orbital bay door actuation via stepMechanicalJoint: 0° -> mid -> 175°
    const t540 = evaluateSequencerPreview(540);
    expect(t540.doorJoint.locked).toBe(false);
    expect(t540.doorJoint.value).toBeGreaterThan(40);
    expect(t540.doorJoint.value).toBeLessThan(150);

    const t580 = evaluateSequencerPreview(580);
    expect(t580.doorJoint.locked).toBe(false);
    expect(t580.doorJoint.value).toBeCloseTo(175, 1);
    expect(t580.events.every((e) => e.elapsed)).toBe(true);
  });

  it('shows CONTROLLABLE emerald badge on ORBITER_1, EXCEEDS GIMBAL AUTHORITY warning on asymmetric stack, and scrubs live sliders', () => {
    const root = installStubDom();
    const panel = new VabEnvelopePanel(root as unknown as HTMLElement);
    panel.update(ORBITER_1);
    panel.setOpen(true);

    const backdrop = root.children[0]!;
    expect(backdrop.hidden).toBe(false);

    const badge = backdrop.find((el) => el.className === 'km-vab-env-badge')!;
    const metrics = backdrop.find((el) => el.className === 'km-vab-env-metrics')!;
    const chart = backdrop.find((el) => el.className === 'km-vab-env-chart')!;
    const fillSlider = backdrop.find((el) => el.dataset.envelope === 'fill-slider')!;
    const seqSlider = backdrop.find((el) => el.dataset.envelope === 'seq-slider')!;
    const seqBody = backdrop.find((el) => el.className === 'km-vab-env-seq-body')!;

    expect(badge.dataset.status).toBe('controllable');
    expect(badge.textContent).toBe('CONTROLLABLE ACROSS FULL BURN');
    expect(metrics.innerHTML).toContain('0.00 m');
    expect(chart.innerHTML).toContain('TVC LIMIT 5.0°');

    // Scrub propellant slider from 100% Wet -> 0% Dry via DOM input event
    fillSlider.value = '100';
    fillSlider.dispatchEvent(new Event('input'));
    const orbiterReport = panel.getReport()!;
    expect(metrics.innerHTML).toContain(`${orbiterReport.comShiftM.toFixed(2)} m`);

    // Scrub sequencer slider to T+46s Max-Q bucket and T+580s Payload Bay Door 175°
    seqSlider.value = '46';
    seqSlider.dispatchEvent(new Event('input'));
    expect(seqBody.innerHTML).toContain('72%');
    expect(seqBody.innerHTML).toContain('MAX-Q BUCKET');

    seqSlider.value = '580';
    seqSlider.dispatchEvent(new Event('input'));
    expect(seqBody.innerHTML).toContain('175.0°');
    expect(seqBody.innerHTML).toContain('DEPLOYED');

    // Switch to asymmetric Shuttle stack exceeding TVC authority -> warning badge & negative torque margin
    panel.update(makeAsymmetricExceedingStack());
    const badReport = panel.getReport()!;
    expect(badReport.controllableAcrossFullBurn).toBe(false);
    expect(badge.dataset.status).toBe('exceeds');
    expect(badge.textContent).toBe('EXCEEDS GIMBAL AUTHORITY');
    expect(metrics.innerHTML).toContain('-');

    // Stage switching works cleanly on 2-stage ORBITER_1
    panel.update(ORBITER_1);
    panel.setStage(2);
    expect(panel.getReport()!.stage).toBe(2);
    panel.update(SOUNDING_0);
    expect(panel.getReport()!.stage).toBe(1);

    panel.dispose();
    expect(root.children).toHaveLength(0);
  });

  it('wires toggleable CoM/CoT Sweep top-bar button inside VabUi next to Blueprint Sim with clean disposal', () => {
    const root = installStubDom();
    const editor = new VabEditor({ initialCraft: ORBITER_1, mode: 'vab' });
    const ui = new VabUi(root as unknown as HTMLElement, editor, [], {
      onWindTunnelChange: () => {},
    });
    const wt = evaluateWindTunnel(editor.getBlueprint(), { mach: 0.6, fuelFraction: 1 });
    ui.render({ mach: 0.6, fuelFraction: 1, showWindTunnel: true, windTunnel: wt });

    const host = root.children[0]!;
    const topBar = host.find((el) => el.className === 'km-vab-top')!;
    const sweepBtn = topBar.find((el) => el.dataset.action === 'com-cot-sweep')!;
    const simBtn = topBar.find((el) => el.dataset.action === 'blueprint-sim')!;
    const backdrop = host.find((el) => el.className === 'km-vab-env-backdrop')!;

    expect(sweepBtn).not.toBeNull();
    expect(sweepBtn.textContent).toBe('CoM/CoT Sweep');
    // Placed right next to Blueprint Sim in the VAB top bar
    expect(topBar.children.indexOf(sweepBtn)).toBe(topBar.children.indexOf(simBtn) - 1);
    expect(backdrop.hidden).toBe(true);

    // Click toggles modal open and highlights top-bar button
    sweepBtn.dispatchEvent(new Event('click'));
    expect(backdrop.hidden).toBe(false);
    expect(sweepBtn.classList.contains('is-active')).toBe(true);
    expect(backdrop.find((el) => el.className === 'km-vab-env-badge')!.textContent).toBe('CONTROLLABLE ACROSS FULL BURN');

    // Escape closes modal cleanly
    const escEvent = Object.assign(new Event('keydown'), { key: 'Escape' });
    window.dispatchEvent(escEvent);
    expect(backdrop.hidden).toBe(true);
    expect(sweepBtn.classList.contains('is-active')).toBe(false);

    ui.dispose();
    expect(root.children).toHaveLength(0);
  });
});
