import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SimSnapshot } from '../../src/contracts/sim.ts';
import type { WorkbenchSafetyRule } from '../../src/contracts/workbench.ts';
import {
  createCockpitIvaOverlay,
  type CockpitPanelEra,
  type CockpitSafetyRuleStatus,
} from '../../src/experience/cockpitIva.ts';
import { SimWorld } from '../../src/sim/index.ts';

/** Minimal HTML/SVG DOM node for headless Node unit tests with mutation counters. */
class TestEl extends EventTarget {
  readonly tagName: string;
  readonly attrs = new Map<string, string>();
  readonly children: TestEl[] = [];
  parent: TestEl | null = null;
  hidden = false;
  innerHtmlWrites = 0;
  attrWrites = 0;
  textWrites = 0;
  private _text = '';
  private readonly props = new Map<string, string>();
  readonly style: {
    width: string;
    setProperty: (k: string, v: string) => void;
    getPropertyValue: (k: string) => string;
  };

  constructor(tag: string) {
    super();
    this.tagName = tag.toLowerCase();
    const self = this;
    this.style = {
      get width() { return self.props.get('width') ?? ''; },
      set width(v: string) { self.props.set('width', v); },
      setProperty(k: string, v: string) { self.props.set(k, v); },
      getPropertyValue(k: string) { return self.props.get(k) ?? ''; },
    };
  }

  get className(): string { return this.attrs.get('class') ?? ''; }
  set className(v: string) { this.setAttribute('class', v); }
  get textContent(): string {
    return this.children.length === 0 ? this._text : this.children.map(c => c.textContent).join('');
  }
  set textContent(v: string) {
    this.textWrites++;
    this.children.length = 0;
    this._text = v;
  }

  getAttribute(k: string): string | null { return this.attrs.get(k) ?? null; }
  setAttribute(k: string, v: string): void {
    this.attrWrites++;
    this.attrs.set(k, String(v));
  }

  append(...nodes: TestEl[]): void {
    for (const node of nodes) {
      node.remove();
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

  set innerHTML(html: string) {
    this.innerHtmlWrites++;
    this.children.length = 0;
    this._text = '';
    parseHtmlInto(this, html);
  }

  matches(selector: string): boolean {
    const trimmed = selector.trim();
    if (trimmed.startsWith('.')) {
      return this.className.split(/\s+/).includes(trimmed.slice(1));
    }
    const m = /^([a-z0-9-]*)?\[([a-z0-9-]+)(?:="([^"]*)")?\]$/i.exec(trimmed);
    if (m) {
      const [, tag, attr, val] = m;
      if (tag && this.tagName !== tag.toLowerCase()) return false;
      if (!attr || !this.attrs.has(attr)) return false;
      return val === undefined ? true : this.attrs.get(attr) === val;
    }
    return this.tagName === trimmed.toLowerCase();
  }

  querySelectorAll(selector: string): TestEl[] {
    const out: TestEl[] = [];
    const walk = (node: TestEl) => {
      for (const child of node.children) {
        if (child.matches(selector)) out.push(child);
        walk(child);
      }
    };
    walk(this);
    return out;
  }

  querySelector(selector: string): TestEl | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  totalMutationCount(): number {
    let sum = this.innerHtmlWrites + this.attrWrites + this.textWrites;
    for (const c of this.children) sum += c.totalMutationCount();
    return sum;
  }
}

function parseHtmlInto(root: TestEl, html: string): void {
  const stack: TestEl[] = [root];
  const tokenRe = /<(\/?)([a-zA-Z0-9-]+)([^>]*?)(\/?)>|([^<]+)/g;
  let match: RegExpExecArray | null;
  while ((match = tokenRe.exec(html)) !== null) {
    const [, closing, tag, rawAttrs, selfClose, text] = match;
    const parent = stack[stack.length - 1]!;
    if (text !== undefined) {
      if (text.trim().length > 0) parent.textContent = (parent.textContent ? `${parent.textContent}${text}` : text);
      continue;
    }
    if (!tag) continue;
    if (closing) {
      if (stack.length > 1) stack.pop();
      continue;
    }
    const el = new TestEl(tag);
    const attrRe = /([a-zA-Z0-9:-]+)(?:="([^"]*)")?/g;
    let am: RegExpExecArray | null;
    while ((am = attrRe.exec(rawAttrs ?? '')) !== null) {
      el.attrs.set(am[1]!, am[2] ?? '');
    }
    el.parent = parent;
    parent.children.push(el);
    if (!selfClose) stack.push(el);
  }
}

function makeSnapshot(overrides: Partial<SimSnapshot> = {}): SimSnapshot {
  const base = new SimWorld({ craftId: 'xplane-0' }).getSnapshot();
  return {
    ...base,
    ...overrides,
    orbitalElements: {
      ...base.orbitalElements,
      ...(overrides.orbitalElements ?? {}),
    },
  };
}

describe('Cockpit IVA Instrument Bay', () => {
  let root: TestEl;
  const origDocument = globalThis.document;

  beforeEach(() => {
    root = new TestEl('div');
    (globalThis as unknown as { document: unknown }).document = {
      createElement: (tag: string) => new TestEl(tag),
    };
  });

  afterEach(() => {
    (globalThis as unknown as { document: unknown }).document = origDocument;
  });

  it('mounts all 3 panel eras cleanly with canopy frame and switches eras preserving telemetry', () => {
    const iva = createCockpitIvaOverlay({
      root: root as unknown as HTMLElement,
      panelEra: 'analog',
      craftName: 'X-15A Sparrow',
    });

    const section = root.children[0]!;
    expect(root.children).toHaveLength(1);
    expect(section.getAttribute('data-era')).toBe('analog');
    expect(section.querySelector('.km-iva-canopy')).not.toBeNull();
    expect(section.querySelector('[data-bay="analog"]')).not.toBeNull();
    expect(section.querySelector('[data-gauge="airspeed"]')).not.toBeNull();
    expect(section.querySelector('[data-gauge="attitude"]')).not.toBeNull();
    expect(section.querySelector('[data-gauge="altimeter"]')).not.toBeNull();
    expect(section.querySelector('[data-gauge="vsi"]')).not.toBeNull();
    expect(section.querySelector('[data-gauge="gmeter"]')).not.toBeNull();

    const snap = makeSnapshot({
      simTimeSec: 42,
      mach: 2.35,
      altitudeM: 28_400,
      surfaceSpeedMS: 710,
      verticalSpeedMS: 85.4,
      gLoad: 4.2,
      propellantKg: 600,
      propellantCapacityKg: 1000,
      guidanceMode: 'prograde',
      orbitalElements: {
        ...makeSnapshot().orbitalElements,
        apoapsisAltM: 224_500,
        periapsisAltM: 188_200,
      },
    });
    iva.update(snap);

    const eras: CockpitPanelEra[] = ['digital', 'glass', 'analog'];
    for (const era of eras) {
      iva.setPanelEra(era);
      expect(section.getAttribute('data-era')).toBe(era);
      expect(section.querySelector(`[data-bay="${era}"]`)).not.toBeNull();
    }

    iva.setPanelEra('digital');
    expect(section.querySelector('[data-dsky="guidance"]')?.textContent).toBe('PROGRADE');
    expect(section.querySelector('[data-dsky="appe"]')?.textContent).toBe('224.5 KM / 188.2 KM');

    iva.setPanelEra('glass');
    expect(section.querySelector('[data-mfd="mach"]')?.textContent).toBe('2.35');
    expect(section.querySelector('[data-mfd="orbit"]')?.textContent).toContain('AP 224.5 KM · PE 188.2 KM');

    iva.dispose();
  });

  it('drives analog steam gauges, peak G telltale needle, annunciators, and tremor strictly from SimSnapshot', () => {
    const iva = createCockpitIvaOverlay({
      root: root as unknown as HTMLElement,
      panelEra: 'analog',
      craftName: 'X-1 Prototype',
    });
    iva.setVisible(true);
    const section = root.children[0]!;

    // Below 30 kPa -> MAX-Q off, gear down -> GEAR lit
    iva.update(makeSnapshot({
      simTimeSec: 5,
      mach: 0.45,
      altitudeM: 1250,
      verticalSpeedMS: 18.5,
      dynamicPressurePa: 29_500,
      gLoad: 1.2,
      gearDown: true,
      onGround: false,
    }));
    expect(section.querySelector('[data-lamp="maxq"]')?.getAttribute('data-lit')).toBe('false');
    expect(section.querySelector('[data-lamp="gear"]')?.getAttribute('data-lit')).toBe('true');
    expect(section.querySelector('[data-readout="mach"]')?.textContent).toBe('M 0.45');
    expect(section.querySelector('[data-readout="alt"]')?.textContent).toBe('1250 M');
    expect(section.querySelector('[data-needle="alt-fine"]')?.getAttribute('transform')).toBe('rotate(90.0)');
    expect(section.style.getPropertyValue('--iva-tx')).toBe('0px');

    // Above 30 kPa + transonic + 6.5G spike + gear retracted
    iva.update(makeSnapshot({
      simTimeSec: 12.1,
      mach: 1.02,
      altitudeM: 14_500,
      verticalSpeedMS: 140,
      dynamicPressurePa: 38_400,
      gLoad: 6.5,
      gearDown: false,
      onGround: false,
    }));
    expect(section.querySelector('[data-lamp="maxq"]')?.getAttribute('data-lit')).toBe('true');
    expect(section.querySelector('[data-lamp="gear"]')?.getAttribute('data-lit')).toBe('false');
    const peakAtSixFive = section.querySelector('[data-needle="gpeak"]')?.getAttribute('transform');
    expect(peakAtSixFive).toBe(section.querySelector('[data-needle="gload"]')?.getAttribute('transform'));
    expect(section.style.getPropertyValue('--iva-tx')).not.toBe('0px');

    // G relaxes to 1.5G -> live needle drops while peak telltale holds 6.5G
    iva.update(makeSnapshot({
      simTimeSec: 18,
      mach: 1.6,
      altitudeM: 22_000,
      dynamicPressurePa: 12_000,
      gLoad: 1.5,
      gearDown: false,
    }));
    expect(section.querySelector('[data-needle="gpeak"]')?.getAttribute('transform')).toBe(peakAtSixFive);
    expect(section.querySelector('[data-needle="gload"]')?.getAttribute('transform')).not.toBe(peakAtSixFive);

    // Sim reset (simTimeSec moves backward) resets peak G telltale cleanly
    iva.update(makeSnapshot({ simTimeSec: 0, gLoad: 1.0, dynamicPressurePa: 0 }));
    expect(section.querySelector('[data-needle="gpeak"]')?.getAttribute('transform')).not.toBe(peakAtSixFive);

    iva.dispose();
  });

  it('reads Apollo DSKY AP/PE from snapshot.orbitalElements and updates Master Alarm & LES ARM', () => {
    const iva = createCockpitIvaOverlay({
      root: root as unknown as HTMLElement,
      panelEra: 'digital',
      craftName: 'Ares CSM-3',
    });
    const section = root.children[0]!;

    // Intentionally set different apogeeAltM/perigeeAltM vs orbitalElements to prove orbitalElements is authoritative
    const base = makeSnapshot();
    iva.update(makeSnapshot({
      simTimeSec: 180,
      phase: 'orbit',
      altitudeM: 210_000,
      surfaceSpeedMS: 7420,
      gLoad: 0.02,
      propellantKg: 420,
      propellantCapacityKg: 1000,
      guidanceMode: 'orbital-pvg',
      apogeeAltM: 999_000,
      perigeeAltM: 888_000,
      orbitalElements: {
        ...base.orbitalElements,
        apoapsisAltM: 235_400,
        periapsisAltM: 204_800,
      },
    }));

    expect(section.querySelector('[data-dsky="prog"]')?.textContent).toBe('P40');
    expect(section.querySelector('[data-dsky="noun"]')?.textContent).toBe('N44');
    expect(section.querySelector('[data-dsky="appe"]')?.textContent).toBe('235.4 KM / 204.8 KM');
    expect(section.querySelector('[data-dsky="fuel"]')?.textContent).toBe('42.0 %');
    expect(section.querySelector('[data-dsky="guidance"]')?.textContent).toBe('ORB-PVG');
    expect(section.querySelector('[data-lamp="les-arm"]')?.getAttribute('data-lit')).toBe('false');
    expect(section.querySelector('[data-lamp="master-alarm"]')?.getAttribute('data-lit')).toBe('false');

    // Escape trajectory + abort active lights Master Alarm & switches Verb to V05
    iva.update(makeSnapshot({
      simTimeSec: 190,
      phase: 'flight',
      altitudeM: 18_000,
      orbitalElements: {
        ...base.orbitalElements,
        apoapsisAltM: Number.POSITIVE_INFINITY,
        periapsisAltM: 15_000,
      },
    }), { abortArmed: true, abortActive: true });

    expect(section.querySelector('[data-dsky="appe"]')?.textContent).toBe('ESC / 15.0 KM');
    expect(section.querySelector('[data-dsky="verb"]')?.textContent).toBe('V05');
    expect(section.querySelector('[data-lamp="les-arm"]')?.getAttribute('data-lit')).toBe('true');
    expect(section.querySelector('[data-lamp="master-alarm"]')?.getAttribute('data-lit')).toBe('true');

    iva.dispose();
  });

  it('updates Modern Glass MFD pitch ladder, velocity vector reticle, bars, and IF->THEN safety lamps without DOM churn', () => {
    const iva = createCockpitIvaOverlay({
      root: root as unknown as HTMLElement,
      panelEra: 'glass',
      craftName: 'Valkyrie Orbiter',
    });
    const section = root.children[0]!;

    const rules: readonly (CockpitSafetyRuleStatus | WorkbenchSafetyRule)[] = [
      { id: 'abort-chamber', category: 'abort', conditionLabel: 'Chamber P < 60%', actionLabel: 'Fire LES', enabled: true },
      { id: 'thermal-purge', category: 'thermal', conditionLabel: 'Flux > 350 kW/m²', actionLabel: 'Coolant Purge', status: 'triggered' },
    ];
    const snap = makeSnapshot({
      simTimeSec: 95,
      mach: 3.8,
      altitudeM: 48_000,
      surfaceSpeedMS: 1210,
      verticalSpeedMS: 240,
      velocityLocalEnuMS: new Float64Array([1200, 10, 180]),
      propellantKg: 150,
      propellantCapacityKg: 1000,
      stagnationHeatFluxWM2: 410_000,
      dynamicPressurePa: 34_000,
      gLoad: 3.4,
    });

    iva.update(snap, { safetyRules: rules });

    expect(section.querySelector('[data-mfd-fpv]')?.getAttribute('visibility')).toBe('visible');
    expect(section.querySelector('[data-bar="prop"]')?.getAttribute('data-tone')).toBe('caution');
    expect(section.querySelector('[data-bar="thermal"]')?.getAttribute('data-tone')).toBe('critical');
    expect(section.querySelector('[data-safety-rule="abort-chamber"]')?.getAttribute('data-status')).toBe('armed');
    expect(section.querySelector('[data-safety-rule="thermal-purge"]')?.getAttribute('data-status')).toBe('triggered');

    // Memoization proof: repeating identical 60 FPS frame performs ZERO DOM writes and ZERO innerHTML rewrites
    const bayEl = section.querySelector('.km-iva-bay')!;
    const safetyList = section.querySelector('[data-safety-list]')!;
    const bayInnerBefore = bayEl.innerHtmlWrites;
    const safetyInnerBefore = safetyList.innerHtmlWrites;
    const mutationsBefore = section.totalMutationCount();

    iva.update(snap, { safetyRules: rules });
    iva.update(snap, { safetyRules: rules });

    expect(bayEl.innerHtmlWrites).toBe(bayInnerBefore);
    expect(safetyList.innerHtmlWrites).toBe(safetyInnerBefore);
    expect(section.totalMutationCount()).toBe(mutationsBefore);

    iva.dispose();
  });

  it('handles visibility toggling, close callback, and clean dispose with zero leftover DOM nodes', () => {
    const onClose = vi.fn();
    const iva = createCockpitIvaOverlay({
      root: root as unknown as HTMLElement,
      panelEra: 'analog',
      craftName: 'Test Craft',
      onClose,
    });
    const section = root.children[0]!;
    const closeBtn = section.querySelector('button[data-action="close-iva"]')!;

    expect(iva.isVisible()).toBe(false);
    expect(section.hidden).toBe(true);

    iva.setVisible(true);
    expect(iva.isVisible()).toBe(true);
    expect(section.hidden).toBe(false);
    expect(section.getAttribute('data-visible')).toBe('true');

    // Clicking EXIT IVA hides overlay and notifies caller
    closeBtn.dispatchEvent(new Event('click'));
    expect(iva.isVisible()).toBe(false);
    expect(onClose).toHaveBeenCalledTimes(1);

    // Dispose removes DOM nodes and detaches listeners cleanly
    iva.dispose();
    expect(root.children).toHaveLength(0);
    expect(iva.isVisible()).toBe(false);

    // Post-dispose interactions are safe no-ops
    closeBtn.dispatchEvent(new Event('click'));
    expect(onClose).toHaveBeenCalledTimes(1);
    iva.setVisible(true);
    iva.setPanelEra('glass');
    iva.update(makeSnapshot());
    expect(root.children).toHaveLength(0);
  });
});
