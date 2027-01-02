import type { CraftId, MaterialId, PartBlueprint, VesselBlueprint } from '../../contracts/hardware.ts';
import type { SceneId, VabMode } from '../../contracts/scenes.ts';
import type { CertifiedEngineEntry } from '../../contracts/session.ts';
import { MATERIALS } from '../../data/materials.ts';
import {
  maxTankPropellantKg,
  STAGE_FINISHES,
  type StageFinishId,
  type VabEditor,
  type VabPartPresetKind,
} from './vabEditor.ts';
import type { WindTunnelResult } from './windTunnel.ts';
import './vab.css';

export interface VabUiState {
  readonly mach: number;
  readonly fuelFraction: number;
  readonly showWindTunnel: boolean;
  readonly windTunnel: WindTunnelResult;
}

export interface VabUiCallbacks {
  readonly onWindTunnelChange: (patch: { mach?: number; fuelFraction?: number; showWindTunnel?: boolean }) => void;
  readonly onSaveCraft?: (blueprint: VesselBlueprint, mode: VabMode) => void;
  readonly onLaunchCraft?: (blueprint: VesselBlueprint, mode: VabMode) => void;
  readonly onBlueprintSim?: () => void;
  readonly onNavigate?: (scene: SceneId) => void;
}

const PART_PRESETS: readonly [VabPartPresetKind, string][] = [
  ['nose', '+ Nose Cone'], ['cockpit', '+ Cockpit'], ['tank', '+ Tank / Body'],
  ['wing', '+ Wing Pair'], ['fin', '+ Tail / Fin'], ['gear', '+ Landing Gear'],
];
const INSPECTOR_MATERIALS: readonly MaterialId[] = [
  'paint-white', 'paint-black', 'al-bare', 'sofi-orange', 'stainless', 'carbon', 'tps-ablative', 'mli-gold',
];

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K, className?: string, text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export class VabUi {
  private readonly host: HTMLDivElement;
  private readonly events = new AbortController();
  private readonly nameInput: HTMLInputElement;
  private readonly hangarBtn: HTMLButtonElement;
  private readonly vabBtn: HTMLButtonElement;
  private readonly undoBtn: HTMLButtonElement;
  private readonly redoBtn: HTMLButtonElement;
  private readonly launchBtn: HTMLButtonElement;
  private readonly simBtn: HTMLButtonElement;
  private readonly saveToast: HTMLSpanElement;
  private readonly treeList: HTMLDivElement;
  private readonly statsGrid: HTMLDivElement;
  private readonly mismatchWarn: HTMLDivElement;
  private readonly wtToggleBtn: HTMLButtonElement;
  private readonly machSlider: HTMLInputElement;
  private readonly machValue: HTMLElement;
  private readonly fuelBtns: HTMLButtonElement[] = [];
  private readonly wtBadge: HTMLDivElement;
  private readonly wtMargin: HTMLSpanElement;
  private readonly wtStatus: HTMLSpanElement;
  private readonly wtAero: HTMLDivElement;
  private readonly wtAdvice: HTMLParagraphElement;
  private readonly inspectorBody: HTMLDivElement;
  private inspectorMeta: HTMLDivElement | null = null;
  private renderedPartKey = '';

  constructor(
    root: HTMLElement,
    private readonly editor: VabEditor,
    private readonly certifiedEngines: readonly CertifiedEngineEntry[],
    private readonly callbacks: VabUiCallbacks,
  ) {
    this.host = el('div', 'km-vab');
    root.append(this.host);
    const sig = { signal: this.events.signal };
    const mkBtn = (text: string, onClick: () => void, cls = '') => {
      const b = el('button', cls, text);
      b.type = 'button';
      b.addEventListener('click', onClick, sig);
      return b;
    };

    const top = el('header', 'km-vab-top');
    this.nameInput = el('input', 'km-vab-name');
    this.nameInput.type = 'text';
    this.nameInput.ariaLabel = 'Craft Name';
    this.nameInput.addEventListener('change', () => this.editor.setCraftName(this.nameInput.value), sig);

    const modeSeg = el('div', 'km-vab-seg');
    this.hangarBtn = mkBtn('Hangar (Plane)', () => this.editor.setMode('hangar'));
    this.vabBtn = mkBtn('VAB (Rocket)', () => this.editor.setMode('vab'));
    modeSeg.append(this.hangarBtn, this.vabBtn);

    const templateSel = el('select');
    templateSel.ariaLabel = 'Starter Template';
    for (const [val, text] of [['', 'Load Template…'], ['xplane-0', 'X-0 Dart Jet'], ['sounding-0', 'Karman-0 Rocket']] as const) {
      const opt = el('option', '', text); opt.value = val; templateSel.append(opt);
    }
    templateSel.addEventListener('change', () => {
      if (templateSel.value === 'xplane-0' || templateSel.value === 'sounding-0') {
        this.editor.loadTemplate(templateSel.value as CraftId);
      }
      templateSel.value = '';
    }, sig);

    this.undoBtn = mkBtn('Undo', () => this.editor.undo());
    this.redoBtn = mkBtn('Redo', () => this.editor.redo());
    this.saveToast = el('span', 'km-vab-toast');
    const saveBtn = mkBtn('Save Craft', () => {
      this.callbacks.onSaveCraft?.(this.editor.getBlueprint(), this.editor.getMode());
      this.saveToast.textContent = 'Saved';
      setTimeout(() => { this.saveToast.textContent = ''; }, 1800);
    });
    this.launchBtn = mkBtn('LAUNCH', () => {
      if (this.editor.getFlightIssues().length > 0) return;
      this.callbacks.onLaunchCraft?.(this.editor.getBlueprint(), this.editor.getMode());
    }, 'km-vab-launch');
    this.simBtn = mkBtn('Blueprint Sim', () => {
      if (this.editor.getFlightIssues().length > 0) return;
      this.callbacks.onBlueprintSim?.();
    });
    this.simBtn.dataset.action = 'blueprint-sim';

    top.append(
      mkBtn('← Space Center', () => this.callbacks.onNavigate?.('spacecenter')),
      this.nameInput, modeSeg, templateSel, this.undoBtn, this.redoBtn, saveBtn, this.saveToast, this.simBtn, this.launchBtn,
    );

    const left = el('aside', 'km-vab-left');
    const partsCard = el('section', 'km-vab-card');
    partsCard.append(el('h3', '', 'Snap-On Parts'));
    const partGrid = el('div', 'km-vab-part-grid');
    for (const [kind, label] of PART_PRESETS) partGrid.append(mkBtn(label, () => this.editor.addPart(kind)));
    partsCard.append(partGrid);

    const engCard = el('section', 'km-vab-card');
    engCard.append(el('h3', '', 'Certified Engines'));
    const engList = el('div', 'km-vab-eng-list');
    if (this.certifiedEngines.length === 0) {
      engList.append(
        el('div', 'km-vab-eng-meta', 'Certify custom engines on the Test Stand to install them here.'),
        mkBtn('Open Test Stand', () => this.callbacks.onNavigate?.('teststand')),
      );
    } else {
      for (const entry of this.certifiedEngines) {
        const card = el('div', 'km-vab-eng');
        const head = el('div', 'km-vab-eng-head');
        head.append(el('span', 'km-vab-eng-name', entry.name), el('span', 'km-vab-badge', entry.qualification));
        const meta = el('div', 'km-vab-eng-meta',
          `${entry.spec.kind.toUpperCase()} · ${(entry.spec.maxThrustSLN / 1000).toFixed(0)} kN · ${entry.spec.ispVacS.toFixed(0)} s`);
        card.append(head, meta, mkBtn('Install Engine', () => this.editor.swapEngine(entry)));
        engList.append(card);
      }
    }
    engCard.append(engList);

    const treeCard = el('section', 'km-vab-card');
    treeCard.append(el('h3', '', 'Assembly Stack'));
    this.treeList = el('div', 'km-vab-tree');
    treeCard.append(this.treeList);
    left.append(partsCard, engCard, treeCard);

    const right = el('aside', 'km-vab-right');
    const summaryCard = el('section', 'km-vab-card');
    summaryCard.append(el('h3', '', 'Vehicle Summary'));
    this.statsGrid = el('div', 'km-vab-stats');
    this.mismatchWarn = el('div', 'km-vab-warn');
    summaryCard.append(this.statsGrid, this.mismatchWarn);

    const wtCard = el('section', 'km-vab-card');
    const wtHeader = el('h3', '', 'Visual Wind Tunnel');
    this.wtToggleBtn = mkBtn('Markers: ON', () => {
      this.callbacks.onWindTunnelChange({ showWindTunnel: this.wtToggleBtn.dataset.on !== '1' });
    });
    wtHeader.append(this.wtToggleBtn);

    const machField = el('div', 'km-vab-field');
    const machLabel = el('label');
    this.machValue = el('b', '', 'M 0.60');
    machLabel.append(el('span', '', 'Mach Scrubber'), this.machValue);
    this.machSlider = el('input');
    this.machSlider.dataset.windtunnel = 'mach';
    Object.assign(this.machSlider, { type: 'range', min: '0.2', max: '3.0', step: '0.05', value: '0.6' });
    this.machSlider.addEventListener('input', () => {
      this.callbacks.onWindTunnelChange({ mach: Number(this.machSlider.value) });
    }, sig);
    machField.append(machLabel, this.machSlider);

    const fuelSeg = el('div', 'km-vab-seg');
    for (const [frac, label] of [[1, 'Wet 100%'], [0.5, 'Half 50%'], [0, 'Dry 0%']] as const) {
      const btn = mkBtn(label, () => this.callbacks.onWindTunnelChange({ fuelFraction: frac }));
      btn.dataset.frac = String(frac);
      this.fuelBtns.push(btn);
      fuelSeg.append(btn);
    }

    this.wtBadge = el('div', 'km-vab-wt-badge');
    this.wtStatus = el('span');
    this.wtMargin = el('span');
    this.wtBadge.append(this.wtStatus, this.wtMargin);
    this.wtAero = el('div', 'km-vab-eng-meta');
    this.wtAdvice = el('p', 'km-vab-advice');
    const legend = el('div', 'km-vab-legend');
    const l1 = el('span'); l1.append(el('i', 'km-vab-dot km-vab-dot-com'), 'CoM');
    const l2 = el('span'); l2.append(el('i', 'km-vab-dot km-vab-dot-cop'), 'CoP');
    legend.append(l1, l2);
    wtCard.append(wtHeader, machField, fuelSeg, this.wtBadge, this.wtAero, this.wtAdvice, legend);

    const finishCard = el('section', 'km-vab-card');
    finishCard.append(el('h3', '', 'Stage-Wide Finish'));
    const swatches = el('div', 'km-vab-swatches');
    const caps = this.editor.getCapabilities();
    for (const fin of STAGE_FINISHES) {
      const unlocked = caps.materials.includes(fin.id);
      const b = mkBtn('', () => this.editor.applyStageFinish(fin.id as StageFinishId), 'km-vab-swatch');
      b.disabled = !unlocked;
      b.dataset.material = fin.id;
      b.title = unlocked
        ? `Apply ${MATERIALS[fin.id].name} to structural/tank parts (protects glass & nozzles)`
        : `${MATERIALS[fin.id].name} — Locked (unlock in Engineering Lab)`;
      const chip = el('i'); chip.style.background = MATERIALS[fin.id].pbr.albedoHex;
      b.append(chip, unlocked ? fin.label : `${fin.label} 🔒`);
      swatches.append(b);
    }
    finishCard.append(swatches);

    const inspectCard = el('section', 'km-vab-card');
    inspectCard.append(el('h3', '', 'Part Inspector'));
    this.inspectorBody = el('div');
    inspectCard.append(this.inspectorBody);

    right.append(summaryCard, wtCard, finishCard, inspectCard);
    this.host.append(top, left, right);

    window.addEventListener('keydown', e => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const k = e.key.toLowerCase();
      if (k === 'z') { e.preventDefault(); if (e.shiftKey) this.editor.redo(); else this.editor.undo(); }
      else if (k === 'y') { e.preventDefault(); this.editor.redo(); }
    }, sig);
  }

  render(uiState: VabUiState): void {
    const bp = this.editor.getBlueprint();
    const mode = this.editor.getMode();
    const selected = this.editor.getSelectedPart();
    const summary = this.editor.getSummary();
    const flightIssues = this.editor.getFlightIssues();

    if (document.activeElement !== this.nameInput) this.nameInput.value = bp.name;
    this.hangarBtn.classList.toggle('is-active', mode === 'hangar');
    this.vabBtn.classList.toggle('is-active', mode === 'vab');
    this.undoBtn.disabled = !this.editor.canUndo();
    this.redoBtn.disabled = !this.editor.canRedo();
    this.launchBtn.disabled = flightIssues.length > 0;
    this.launchBtn.title = flightIssues.length > 0 ? flightIssues.join(' ') : 'Launch vehicle to pad or runway';
    this.simBtn.disabled = flightIssues.length > 0;
    this.simBtn.title = flightIssues.length > 0 ? flightIssues.join(' ') : 'Run Blueprint Flight Simulator';

    this.treeList.replaceChildren(...bp.parts.map(part => {
      const row = el('div', 'km-vab-tree-row');
      const btn = el('button', 'km-vab-tree-btn' + (part.id === selected?.id ? ' is-selected' : ''), part.name);
      btn.type = 'button';
      btn.addEventListener('click', () => this.editor.selectPart(part.id));
      const del = el('button', 'km-vab-del', '×');
      del.type = 'button'; del.title = 'Remove part';
      del.addEventListener('click', () => this.editor.removePart(part.id));
      row.append(btn, del);
      return row;
    }));

    const stats: [string, string][] = [
      ['Dry / Wet', `${Math.round(summary.dryMassKg)} / ${Math.round(summary.wetMassKg)} kg`],
      ['TWR (SL / Vac)', `${summary.twrSL.toFixed(2)} / ${summary.twrVac.toFixed(2)}`],
      summary.deltaVMS !== null
        ? ['Delta-V (Vac)', `${Math.round(summary.deltaVMS)} m/s`]
        : ['Wing Loading', summary.wingLoadingKgM2 ? `${summary.wingLoadingKgM2.toFixed(0)} kg/m²` : '—'],
      ['Thrust (SL)', `${(summary.thrustSLN / 1000).toFixed(0)} kN`],
    ];
    this.statsGrid.replaceChildren(...stats.map(([k, v]) => {
      const box = el('div', 'km-vab-stat'); box.append(el('span', '', k), el('b', '', v)); return box;
    }));
    const warnings = [...flightIssues, ...(summary.propellantMismatch ? ['Warning: Tank propellant does not match engine!'] : [])];
    this.mismatchWarn.textContent = warnings.join(' ');

    const wt = uiState.windTunnel;
    this.wtToggleBtn.dataset.on = uiState.showWindTunnel ? '1' : '0';
    this.wtToggleBtn.textContent = uiState.showWindTunnel ? 'Markers: ON' : 'Markers: OFF';
    this.machSlider.value = uiState.mach.toFixed(2);
    this.machValue.textContent = `M ${wt.mach.toFixed(2)} (${wt.regime})`;
    for (const b of this.fuelBtns) b.classList.toggle('is-active', Math.abs(Number(b.dataset.frac) - uiState.fuelFraction) < 0.01);
    this.wtBadge.dataset.status = wt.stability;
    this.wtStatus.textContent = wt.stability.toUpperCase();
    const s = wt.staticMarginM >= 0 ? '+' : '';
    this.wtMargin.textContent = `${s}${wt.staticMarginM.toFixed(2)} m (${s}${wt.staticMarginPercentMac.toFixed(0)}% MAC)`;
    this.wtAero.textContent = `Cl ${wt.cl.toFixed(2)} · Cd ${wt.cd.toFixed(3)} · L/D ${wt.liftToDrag.toFixed(1)}`;
    this.wtAdvice.textContent = wt.advice;
    this.renderInspector(selected);
  }

  private renderInspector(part: PartBlueprint | null): void {
    const key = part ? `${part.id}:${part.kind}:${part.materialId}:${part.propellantType}` : 'none';
    const editingRange = document.activeElement instanceof HTMLInputElement && this.inspectorBody.contains(document.activeElement);
    if (key === this.renderedPartKey && part && this.inspectorMeta && editingRange) {
      this.inspectorMeta.textContent = `${part.name} · ${part.kind.toUpperCase()} · ${Math.round(part.dryMassKg)} kg dry`;
      return;
    }
    this.renderedPartKey = key;
    this.inspectorBody.replaceChildren();
    if (!part) {
      this.inspectorMeta = null;
      this.inspectorBody.append(el('div', 'km-vab-eng-meta', 'Click any part on the craft or stack to inspect.'));
      return;
    }

    const caps = this.editor.getCapabilities();
    const maxR = Math.max(2.0, caps.maxTankDiameterM / 2);
    this.inspectorMeta = el('div', 'km-vab-eng-meta', `${part.name} · ${part.kind.toUpperCase()} · ${Math.round(part.dryMassKg)} kg dry`);
    this.inspectorBody.append(this.inspectorMeta);

    const addSlider = (label: string, min: number, max: number, step: number, value: number, unit: string, onVal: (n: number) => void) => {
      const f = el('div', 'km-vab-field');
      const l = el('label');
      const valNode = el('b', '', `${value.toFixed(step >= 1 ? 0 : 2)} ${unit}`);
      l.append(el('span', '', label), valNode);
      const inp = el('input');
      Object.assign(inp, { type: 'range', min: String(min), max: String(max), step: String(step), value: String(value) });
      inp.addEventListener('input', () => {
        const n = Number(inp.value);
        valNode.textContent = `${n.toFixed(step >= 1 ? 0 : 2)} ${unit}`;
        onVal(n);
      });
      f.append(l, inp);
      this.inspectorBody.append(f);
    };

    addSlider('Axial Position (Z)', -12, 12, 0.1, part.offsetBodyM[2], 'm', z => {
      this.editor.updatePart(part.id, { offsetBodyM: [part.offsetBodyM[0], part.offsetBodyM[1], z] });
    });

    if (part.aeroSurface) {
      const s = part.aeroSurface;
      addSlider('Span', 0.5, 10, 0.1, s.spanM, 'm', spanM => this.editor.updatePart(part.id, { aeroSurface: { spanM } }));
      addSlider('Root Chord', 0.4, 6, 0.1, s.rootChordM, 'm', rootChordM => this.editor.updatePart(part.id, { aeroSurface: { rootChordM } }));
      addSlider('Sweep Angle', -5, 62, 1, s.sweepDeg, '°', sweepDeg => this.editor.updatePart(part.id, { aeroSurface: { sweepDeg } }));
    } else if (part.kind !== 'engine' && part.kind !== 'gear') {
      addSlider('Length', 0.5, 16, 0.1, part.lengthM, 'm', lengthM => this.editor.updatePart(part.id, { lengthM }));
      addSlider('Radius', 0.2, maxR, 0.05, part.radiusM, 'm', radiusM => this.editor.updatePart(part.id, { radiusM }));
    }

    if (part.kind !== 'engine' && part.kind !== 'cockpit') {
      const matField = el('div', 'km-vab-field');
      matField.append(el('label', '', 'Alloy / Surface'));
      const sel = el('select');
      for (const id of INSPECTOR_MATERIALS) {
        const unlocked = caps.materials.includes(id) || id === part.materialId;
        const opt = el('option', '', unlocked ? MATERIALS[id].name : `${MATERIALS[id].name} (Locked)`);
        opt.value = id; opt.disabled = !unlocked; if (id === part.materialId) opt.selected = true;
        sel.append(opt);
      }
      sel.addEventListener('change', () => this.editor.updatePart(part.id, { materialId: sel.value as MaterialId }));
      matField.append(sel);
      this.inspectorBody.append(matField);
    }

    if (part.kind === 'tank' || part.kind === 'fuselage') {
      const capMax = maxTankPropellantKg(part.radiusM, part.lengthM, part.propellantType === 'none' ? 'kerolox' : part.propellantType);
      addSlider(`Propellant (${part.propellantType})`, 0, capMax, 50, part.propellantCapacityKg, 'kg', propellantCapacityKg => {
        this.editor.updatePart(part.id, { propellantCapacityKg });
      });
      const matchBtn = el('button', '', '1-Click Match Attached Engine');
      matchBtn.type = 'button';
      matchBtn.addEventListener('click', () => this.editor.matchTankToEngine(part.id));
      this.inspectorBody.append(matchBtn);
    }
  }

  dispose(): void {
    this.events.abort();
    this.host.remove();
  }
}
