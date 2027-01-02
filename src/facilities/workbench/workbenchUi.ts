import type { SceneId } from '../../contracts/scenes.ts';
import type { SavedComponentEntry } from '../../contracts/session.ts';
import type { ProgramCapabilities } from '../../data/tech.ts';
import type { WorkbenchComponentSpec } from '../../program/workbench.ts';
import {
  MODULE_CATALOG, RAIL_IDS, WORKBENCH_TEMPLATE_LIST,
  type HullViewMode, type InternalModuleKind, type RailId, type SafetyRuleCategory,
  type WorkbenchBuses, type WorkbenchDesign, type WorkbenchDesignEvaluation, type WorkbenchTemplateId,
} from './workbenchModel.ts';
import { QUALIFICATION_PROVEN_HOURS, type LaunchEscapeResult, type SpacecraftSystemsDesign } from '../../program/spacecraftSystems.ts';
import { renderWorkbenchSystemsTab, updateWorkbenchSystemsReadout } from './workbenchSystemsPanel.ts';
import './workbench.css';

export type WorkbenchTabId = 'hull' | 'buses' | 'rules' | 'systems';

export interface WorkbenchUiState {
  readonly design: WorkbenchDesign;
  readonly evaluation: WorkbenchDesignEvaluation;
  readonly viewMode: HullViewMode;
  readonly selectedSlotId: string | null;
  readonly activeRail: RailId;
  readonly capabilities: ProgramCapabilities;
  readonly savedComponents?: readonly SavedComponentEntry[];
  readonly lastAbortResult?: LaunchEscapeResult | null;
}

export interface WorkbenchUiCallbacks {
  readonly onRename: (name: string) => void;
  readonly onLoadTemplate: (templateId: WorkbenchTemplateId) => void;
  readonly onLoadSaved?: (id: string) => void;
  readonly onViewModeChange: (mode: HullViewMode) => void;
  readonly onUpdateSpec: (patch: Partial<WorkbenchComponentSpec>) => void;
  readonly onSelectSlot: (slotId: string | null) => void;
  readonly onSelectRail: (rail: RailId) => void;
  readonly onAddModule: (kind: InternalModuleKind, rail: RailId) => void;
  readonly onMoveSlot: (slotId: string, rail: RailId) => void;
  readonly onOffsetSlot: (slotId: string, offsetM: readonly [number, number, number]) => void;
  readonly onRemoveSlot: (slotId: string) => void;
  readonly onToggleBus: (bus: keyof WorkbenchBuses) => void;
  readonly onToggleRule: (ruleId: string) => void;
  readonly onAddRule: (category: SafetyRuleCategory, conditionLabel: string, actionLabel: string) => void;
  readonly onUpdateSystems?: (patch: Partial<SpacecraftSystemsDesign>) => void;
  readonly onTestPadAbort?: () => void;
  readonly onSaveComponent?: () => void;
  readonly onNavigate?: (scene: SceneId) => void;
}

const RULE_COLOR: Record<SafetyRuleCategory, string> = {
  abort: '#ff7a7a', reentry: '#4be3ff', avionics: '#6ee8a8', power: '#ffc477', thermal: '#7ec8e3',
};
const PANEL_TIERS = { none: 1, analog: 1, digital: 3, glass: 4 } as const;
const CUSTOM_CONDITIONS = ['Dynamic Pressure > 45 kPa', 'Cabin Pressure < 65 kPa', 'RCS Propellant < 10%', 'Heatshield Temp > 2200 K'];
const CUSTOM_ACTIONS = ['Arm Backup Parachute Mortar', 'Seal Inter-Cabin Bulkhead', 'Orient Heatshield Retrograde', 'Transmit Mayday Beacon'];

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function makeSelect(
  items: readonly { value: string; label: string; selected?: boolean; disabled?: boolean }[],
  onChange: (value: string) => void,
): HTMLSelectElement {
  const sel = el('select');
  for (const it of items) {
    const o = el('option', '', it.label);
    o.value = it.value; o.selected = Boolean(it.selected); o.disabled = Boolean(it.disabled);
    sel.append(o);
  }
  sel.addEventListener('change', () => onChange(sel.value));
  return sel;
}

export class WorkbenchUi {
  private readonly host: HTMLDivElement;
  private readonly events = new AbortController();
  private readonly nameInput: HTMLInputElement;
  private readonly viewBtns = new Map<HullViewMode, HTMLButtonElement>();
  private readonly tabBtns = new Map<WorkbenchTabId, HTMLButtonElement>();
  private readonly deckBody: HTMLDivElement;
  private readonly strip: HTMLElement;
  private readonly saveToast: HTMLSpanElement;
  private activeTab: WorkbenchTabId = 'hull';
  private sysReadout: HTMLDivElement | null = null;
  private lastState: WorkbenchUiState | null = null;
  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly savedSel: HTMLSelectElement;

  constructor(root: HTMLElement, private readonly cb: WorkbenchUiCallbacks) {
    this.host = el('div', 'km-wb');
    root.append(this.host);
    const sig = { signal: this.events.signal };
    const mkBtn = (text: string, onClick: () => void, cls = '') => {
      const b = el('button', cls, text); b.type = 'button'; b.addEventListener('click', onClick, sig); return b;
    };

    const top = el('header', 'km-wb-top');
    this.nameInput = el('input', 'km-wb-name');
    this.nameInput.type = 'text'; this.nameInput.ariaLabel = 'Component Name';
    this.nameInput.addEventListener('change', () => this.cb.onRename(this.nameInput.value), sig);

    const tplSel = makeSelect([
      { value: '', label: 'Load Template…' },
      ...WORKBENCH_TEMPLATE_LIST.map(t => ({ value: t.templateId, label: t.name })),
    ], v => { if (v) this.cb.onLoadTemplate(v as WorkbenchTemplateId); tplSel.value = ''; });
    tplSel.ariaLabel = 'Component Starter Template';

    this.savedSel = makeSelect([{ value: '', label: 'Load Saved…' }], v => {
      if (v) this.cb.onLoadSaved?.(v);
      this.savedSel.value = '';
    });
    this.savedSel.ariaLabel = 'Saved Components';

    const viewSeg = el('div', 'km-wb-seg');
    for (const [mode, label] of [['cutaway', 'Cutaway'], ['xray', 'X-Ray'], ['closed', 'Closed Shell']] as const) {
      const b = mkBtn(label, () => this.cb.onViewModeChange(mode));
      this.viewBtns.set(mode, b); viewSeg.append(b);
    }

    this.saveToast = el('span', 'km-wb-toast');
    const saveBtn = mkBtn('Save Component', () => {
      this.cb.onSaveComponent?.();
      this.saveToast.textContent = 'Saved';
      if (this.toastTimer) clearTimeout(this.toastTimer);
      this.toastTimer = setTimeout(() => { this.saveToast.textContent = ''; }, 1800);
    }, 'km-wb-save');

    top.append(mkBtn('← Space Center', () => this.cb.onNavigate?.('spacecenter')), this.nameInput, tplSel, this.savedSel, viewSeg, this.saveToast, saveBtn);

    const deck = el('aside', 'km-wb-deck');
    const tabs = el('div', 'km-wb-tabs');
    for (const [id, label] of [
      ['hull', '1. Hull & Rails'], ['buses', '2. Buses & Bay'],
      ['rules', '3. Safety Cards'], ['systems', '4. Systems & ECLSS'],
    ] as const) {
      const b = mkBtn(label, () => this.setActiveTab(id), 'km-wb-tab');
      b.dataset.wbTab = id;
      this.tabBtns.set(id, b); tabs.append(b);
    }
    this.deckBody = el('div');
    Object.assign(this.deckBody.style, { display: 'flex', flexDirection: 'column', gap: '8px' });
    deck.append(tabs, this.deckBody);

    this.strip = el('footer', 'km-wb-strip');
    this.host.append(top, deck, this.strip);
  }

  setActiveTab(tab: WorkbenchTabId): void {
    this.activeTab = tab;
    if (this.lastState) this.render(this.lastState);
  }

  getActiveTab(): WorkbenchTabId { return this.activeTab; }

  render(state: WorkbenchUiState): void {
    this.lastState = state;
    if (document.activeElement !== this.nameInput) this.nameInput.value = state.design.name;
    const saved = state.savedComponents ?? [];
    this.savedSel.replaceChildren(
      Object.assign(document.createElement('option'), { value: '', textContent: saved.length ? 'Load Saved…' : 'No Saved Components' }),
      ...saved.map(entry => Object.assign(document.createElement('option'), { value: entry.id, textContent: entry.name })),
    );
    for (const [m, b] of this.viewBtns) b.classList.toggle('is-active', m === state.viewMode);
    for (const [t, b] of this.tabBtns) b.classList.toggle('is-active', t === this.activeTab);

    this.renderStrip(state);
    const active = document.activeElement as HTMLElement | null;
    const editingRange = Boolean(active && active.tagName?.toLowerCase() === 'input'
      && (active as HTMLInputElement).type === 'range' && this.deckBody.contains(active));
    const sysState = {
      design: state.design, evaluation: state.evaluation,
      capabilities: state.capabilities, lastAbortResult: state.lastAbortResult ?? null,
    };
    if (editingRange) {
      if (this.activeTab === 'systems' && this.sysReadout) updateWorkbenchSystemsReadout(this.sysReadout, sysState);
      return;
    }

    this.deckBody.replaceChildren();
    this.sysReadout = null;
    if (this.activeTab === 'hull') this.renderHullTab(state);
    else if (this.activeTab === 'buses') this.renderBusesTab(state);
    else if (this.activeTab === 'rules') this.renderRulesTab(state);
    else this.sysReadout = renderWorkbenchSystemsTab(this.deckBody, sysState, {
      onUpdateSystems: p => this.cb.onUpdateSystems?.(p), onTestPadAbort: () => this.cb.onTestPadAbort?.(),
    });
  }

  private renderStrip(state: WorkbenchUiState): void {
    const { evaluation: ev, design } = state;
    const comp = ev.component;
    const endText = comp.endurance ? `${comp.endurance.durationDays.toFixed(1)} d` : `${comp.powerDays.toFixed(1)} d`;
    const endSub = comp.endurance
      ? `${comp.endurance.bottleneck} · Shelter ${ev.stormShelterCoveragePct}%`
      : `uncrewed power · ${Math.round(comp.powerW)} W`;
    const qualHrs = design.systems?.qualificationHours;
    const qualLabel = qualHrs !== undefined
      ? (qualHrs >= QUALIFICATION_PROVEN_HOURS ? `QUALIFIED (${qualHrs}H)` : `PROTOTYPE (${qualHrs}H)`)
      : ev.qualification.toUpperCase();
    const qualCls = !comp.valid ? 'is-bad' : qualHrs !== undefined && qualHrs < QUALIFICATION_PROVEN_HOURS ? '' : 'is-good';
    const metrics: readonly [string, string, string, string][] = [
      ['Dry / Wet Mass', `${Math.round(comp.dryMassKg)} / ${Math.round(comp.wetMassKg)} kg`,
        `Max ${design.spec.maxWetMassKg} kg · +${ev.bus.massKg} kg bus`, comp.wetMassKg > design.spec.maxWetMassKg ? 'is-bad' : ''],
      ['Free Volume', `${ev.freeVolumePct.toFixed(0)}% (${comp.freeVolumeM3.toFixed(2)} m³)`,
        `${comp.packedVolumeM3.toFixed(2)} / ${comp.usableVolumeM3.toFixed(2)} m³`, comp.freeVolumeM3 < 0 ? 'is-bad' : 'is-good'],
      ['Endurance & Limit', endText, endSub, comp.issues.includes('no-crew-endurance') ? 'is-bad' : ''],
      ['Offset CoM & L/D', `ΔR ${(ev.lateralComOffsetM * 100).toFixed(1)} cm · L/D ${ev.reentryLiftToDrag.toFixed(2)}`,
        `${ev.reentryMode} · α ${ev.trimAlphaDeg.toFixed(1)}°`, ev.reentryLiftToDrag >= 0.15 ? 'is-lift' : ''],
      ['Qualification', qualLabel,
        comp.valid ? `$${Math.round(comp.unitCost / 1000)}k · ${comp.leadTimeDays}d lead` : comp.issues.join(', '),
        qualCls],
    ];
    this.strip.replaceChildren(...metrics.map(([k, v, sub, cls]) => {
      const box = el('div', `km-wb-metric ${cls}`.trim());
      box.append(el('span', '', k), el('strong', '', v), el('small', '', sub));
      return box;
    }));
  }

  private addSlider(
    parent: HTMLElement, label: string, min: number, max: number, step: number, value: number,
    unit: string, onVal: (n: number) => void, disabled = false,
  ): void {
    const f = el('div', 'km-wb-field'), l = el('label');
    const valNode = el('b', '', `${value.toFixed(step >= 1 ? 0 : 2)} ${unit}`);
    l.append(el('span', '', label), valNode);
    const inp = el('input');
    Object.assign(inp, { type: 'range', min: String(min), max: String(max), step: String(step), value: String(value), disabled });
    inp.addEventListener('input', () => {
      const n = Number(inp.value);
      valNode.textContent = `${n.toFixed(step >= 1 ? 0 : 2)} ${unit}`;
      onVal(n);
    });
    f.append(l, inp);
    parent.append(f);
  }

  private renderHullTab(state: WorkbenchUiState): void {
    const { design, evaluation: ev, capabilities: caps, selectedSlotId, activeRail } = state;
    const { spec } = design;

    const hullCard = el('section', 'km-wb-card');
    hullCard.append(el('h3', '', 'Pressure Hull Envelope'));
    const row1 = el('div', 'km-wb-grid2');
    row1.append(
      makeSelect(['capsule', 'cockpit', 'probe-bus', 'lander-core'].map(k => ({ value: k, label: k, selected: k === spec.kind })),
        v => this.cb.onUpdateSpec({ kind: v as WorkbenchComponentSpec['kind'], seats: v === 'probe-bus' ? 0 : Math.max(1, spec.seats) })),
      makeSelect(['conical', 'spherical', 'cylindrical', 'lifting-body'].map(sh => ({ value: sh, label: sh, selected: sh === spec.shape })),
        v => this.cb.onUpdateSpec({ shape: v as WorkbenchComponentSpec['shape'] })),
    );
    const row2 = el('div', 'km-wb-grid2');
    row2.append(
      makeSelect((['stainless', 'al-bare', 'carbon'] as const).map(a => {
        const ok = caps.materials.includes(a) || a === spec.alloy;
        return { value: a, label: ok ? a : `${a} (locked)`, selected: a === spec.alloy, disabled: !ok };
      }), v => this.cb.onUpdateSpec({ alloy: v as WorkbenchComponentSpec['alloy'] })),
      makeSelect(['expendable', 'regenerative'].map(ec => ({ value: ec, label: `ECLSS: ${ec}`, selected: ec === spec.eclss })),
        v => this.cb.onUpdateSpec({ eclss: v as WorkbenchComponentSpec['eclss'] })),
    );
    hullCard.append(row1, row2);
    this.addSlider(hullCard, 'Diameter', 1.2, 4.5, 0.1, spec.diameterM, 'm', d => this.cb.onUpdateSpec({ diameterM: d }));
    this.addSlider(hullCard, 'Length', 1.2, 5.0, 0.1, spec.lengthM, 'm', l => this.cb.onUpdateSpec({ lengthM: l }), spec.shape === 'spherical');
    this.addSlider(hullCard, 'Heatshield TPS', 0, 120, 5, spec.heatshieldMm, 'mm', t => this.cb.onUpdateSpec({ heatshieldMm: t }));
    if (spec.kind !== 'probe-bus') this.addSlider(hullCard, 'Crew Seats', 1, 6, 1, spec.seats, '', s => this.cb.onUpdateSpec({ seats: s }));
    if (ev.component.issues.length > 0) hullCard.append(el('div', 'km-wb-issues', `Issues: ${ev.component.issues.join(' · ')}`));
    this.deckBody.append(hullCard);

    const railCard = el('section', 'km-wb-card');
    const railHead = el('h3', '', 'Interior Rails & CoM Packing');
    railHead.append(el('span', `km-wb-badge ${ev.stormShelterActive ? 'is-good' : ''}`,
      `${ev.stormShelterActive ? 'Shelter' : 'Shield'} ${ev.stormShelterCoveragePct}%`));
    railCard.append(railHead);

    const railPicker = el('div', 'km-wb-grid3');
    for (const r of RAIL_IDS) {
      const b = el('button', '', r.toUpperCase()); b.type = 'button';
      if (r === activeRail) b.style.borderColor = 'var(--amber)';
      b.addEventListener('click', () => this.cb.onSelectRail(r));
      railPicker.append(b);
    }
    const addGrid = el('div', 'km-wb-grid2');
    for (const mod of MODULE_CATALOG) {
      const b = el('button', '', `+ ${mod.shortLabel} → ${activeRail}`); b.type = 'button';
      b.addEventListener('click', () => this.cb.onAddModule(mod.kind, activeRail));
      addGrid.append(b);
    }
    const slotList = el('div', 'km-wb-slot-list');
    for (const slot of design.slots) {
      const row = el('div', 'km-wb-slot-row');
      const btn = el('button', `km-wb-slot-btn${slot.slotId === selectedSlotId ? ' is-selected' : ''}`);
      btn.type = 'button';
      btn.append(el('span', '', slot.label), el('span', 'km-wb-rail-tag', slot.rail));
      btn.addEventListener('click', () => this.cb.onSelectSlot(slot.slotId));
      const del = el('button', 'km-wb-del', '×'); del.type = 'button';
      del.addEventListener('click', () => this.cb.onRemoveSlot(slot.slotId));
      row.append(btn, del);
      slotList.append(row);
    }
    railCard.append(railPicker, addGrid, slotList);

    const sel = design.slots.find(s => s.slotId === selectedSlotId);
    if (sel) {
      const moveRow = el('div', 'km-wb-grid3');
      for (const r of RAIL_IDS) {
        const b = el('button', '', `→ ${r}`); b.type = 'button'; b.disabled = r === sel.rail;
        b.addEventListener('click', () => this.cb.onMoveSlot(sel.slotId, r));
        moveRow.append(b);
      }
      const maxR = Number((spec.diameterM * 0.4).toFixed(2));
      railCard.append(el('div', 'km-wb-meta', `Selected: ${sel.label} (${sel.rail})`), moveRow);
      this.addSlider(railCard, 'Lateral X (Port/Stbd)', -maxR, maxR, 0.04, sel.offsetM[0], 'm',
        x => this.cb.onOffsetSlot(sel.slotId, [x, sel.offsetM[1], sel.offsetM[2]]));
      this.addSlider(railCard, 'Lateral Y (Ventral/Dorsal)', -maxR, maxR, 0.04, sel.offsetM[1], 'm',
        y => this.cb.onOffsetSlot(sel.slotId, [sel.offsetM[0], y, sel.offsetM[2]]));
      this.addSlider(railCard, 'Axial Z (Base → Nose)', 0.2, spec.lengthM - 0.2, 0.05, sel.offsetM[2], 'm',
        z => this.cb.onOffsetSlot(sel.slotId, [sel.offsetM[0], sel.offsetM[1], z]));
    }
    this.deckBody.append(railCard);
  }

  private renderBusesTab(state: WorkbenchUiState): void {
    const { design, evaluation: ev, capabilities: caps } = state;
    const busCard = el('section', 'km-wb-card');
    const head = el('h3', '', '3-Bus Conduit Routing');
    head.append(el('span', `km-wb-badge ${ev.bus.faultToleranceScore === 100 ? 'is-good' : 'is-bad'}`, `FT ${ev.bus.faultToleranceScore}%`));
    busCard.append(head);
    for (const [key, title, desc, color] of [
      ['powerRedundant', 'Power Bus (Amber)', 'Dual redundant rail vs. single string', '#ffb74d'],
      ['coolantLoop', 'Coolant Loop (Cyan)', 'Active thermal circulation loop (+18 kg)', '#4be3ff'],
      ['backupAvionics', 'Backup Avionics (Emerald)', 'Independent failover guidance string', '#6ee8a8'],
    ] as const) {
      const on = design.buses[key], item = el('div', 'km-wb-bus-item'), info = el('div', 'km-wb-bus-info');
      item.style.setProperty('--bus-color', color);
      info.append(el('strong', '', title), el('small', '', desc));
      const toggle = el('button', `km-wb-toggle ${on ? 'is-on' : 'is-off'}`, on ? 'REDUNDANT' : 'SPF / OFF');
      toggle.type = 'button'; toggle.addEventListener('click', () => this.cb.onToggleBus(key));
      item.append(info, toggle); busCard.append(item);
    }
    busCard.append(el('div', ev.bus.singlePointFailures.length > 0 ? 'km-wb-issues' : 'km-wb-meta',
      ev.bus.singlePointFailures.length > 0 ? `SPF: ${ev.bus.singlePointFailures.join(' · ')}`
        : `Zero Single-Point Failures · Bus +${ev.bus.massKg} kg / ${ev.bus.powerW} W`));
    this.deckBody.append(busCard);

    const bayCard = el('section', 'km-wb-card'), row = el('div', 'km-wb-grid2'), s = design.spec;
    bayCard.append(el('h3', '', 'Instrument Bay & Expendables'), row);
    row.append(
      makeSelect((['none', 'analog', 'digital', 'glass'] as const).map(p => {
        const ok = PANEL_TIERS[p] <= caps.flightComputerTier || p === s.panel;
        return { value: p, label: ok ? `Panel: ${p}` : `${p} (T${PANEL_TIERS[p]})`, selected: p === s.panel, disabled: !ok || (s.kind === 'probe-bus' && p !== 'none') };
      }), v => this.cb.onUpdateSpec({ panel: v as WorkbenchComponentSpec['panel'] })),
      makeSelect(([1, 2, 3] as const).map(n => ({ value: String(n), label: `${n}× Flight Computer`, selected: n === s.computers })),
        v => this.cb.onUpdateSpec({ computers: Number(v) as 1 | 2 | 3 })),
    );
    for (const [label, max, step, val, key] of [
      ['Battery Pack', 320, 5, s.batteryKg, 'batteryKg'], ['Fuel Cell Reactants', 80, 2, s.fuelCellReactantsKg, 'fuelCellReactantsKg'],
      ['O2 Breathing Stock', 80, 2, s.oxygenKg, 'oxygenKg'], ['Water & Storm Wall', 200, 5, s.waterKg, 'waterKg'],
      ['Radiation Shielding', 400, 10, s.radiationShieldKg, 'radiationShieldKg'], ['RCS Propellant', 120, 2, s.rcsPropellantKg, 'rcsPropellantKg'],
    ] as const) this.addSlider(bayCard, label, 0, max, step, val, 'kg', v => this.cb.onUpdateSpec({ [key]: v }));
    this.deckBody.append(bayCard);
  }

  private renderRulesTab(state: WorkbenchUiState): void {
    const { design, evaluation: ev } = state, card = el('section', 'km-wb-card');
    const head = el('h3', '', 'IF → THEN Flight Safety Cards');
    head.append(el('span', `km-wb-badge ${ev.safety.status === 'nominal' ? 'is-good' : 'is-bad'}`, `${ev.safety.armedCount}/${ev.safety.totalCount} ARMED`));
    card.append(head);
    for (const rule of design.rules) {
      const blocked = ev.safety.blockedRuleIds.includes(rule.id);
      const box = el('div', `km-wb-rule${rule.enabled ? '' : ' is-off'}${blocked ? ' is-blocked' : ''}`);
      box.style.setProperty('--rule-color', RULE_COLOR[rule.category]);
      const top = el('div', 'km-wb-rule-top');
      top.append(el('span', 'km-wb-rule-if', `IF ${rule.conditionLabel}`),
        el('span', `km-wb-badge ${rule.enabled && !blocked ? 'is-good' : blocked ? 'is-bad' : ''}`, blocked ? 'NO BUS' : rule.enabled ? 'ARMED' : 'OFF'));
      box.append(top, el('div', 'km-wb-rule-then', `→ ${rule.actionLabel}`));
      if (blocked && rule.requiresBus) box.append(el('div', 'km-wb-rule-warn', `Requires ${rule.requiresBus} enabled in Tab 2`));
      box.addEventListener('click', () => this.cb.onToggleRule(rule.id));
      card.append(box);
    }
    const condSel = makeSelect(CUSTOM_CONDITIONS.map(c => ({ value: c, label: `IF ${c}` })), () => {});
    const actSel = makeSelect(CUSTOM_ACTIONS.map(a => ({ value: a, label: `→ ${a}` })), () => {});
    const addBtn = el('button', '', '+ Add Safety Card'); addBtn.type = 'button';
    addBtn.addEventListener('click', () => this.cb.onAddRule('abort', condSel.value, actSel.value));
    card.append(condSel, actSel, addBtn);
    this.deckBody.append(card);
  }

  dispose(): void {
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.events.abort();
    this.host.remove();
  }
}
