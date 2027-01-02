import {
  partStage, stageCount,
  type CraftId, type MaterialId, type PartBlueprint, type VesselBlueprint,
} from '../../contracts/hardware.ts';
import type { SceneId, VabMode } from '../../contracts/scenes.ts';
import type { CertifiedEngineEntry } from '../../contracts/session.ts';
import { MATERIALS } from '../../data/materials.ts';
import {
  maxTankPropellantKg, STAGE_FINISHES,
  type StageFinishId, type VabEditor, type VabPartPresetKind,
} from './vabEditor.ts';
import { VabEnvelopePanel } from './vabEnvelopePanel.ts';
import {
  createStageSelectorDom, getEffectivePartStage, renderAssemblyTreeDom, renderStageSummaryDom,
} from './vabStaging.ts';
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

const TEMPLATES: readonly [CraftId, string][] = [
  ['xplane-0', 'X-0 Dart Jet'],
  ['sounding-0', 'Karman-0 Sounding'],
  ['orbiter-1', 'Karman-1 Orbital (2-Stage)'],
];
const PART_PRESETS: readonly [VabPartPresetKind, string][] = [
  ['nose', '+ Nose Cone'], ['cockpit', '+ Cockpit'], ['tank', '+ Tank / Body'],
  ['interstage', '+ Interstage'], ['wing', '+ Wing Pair'], ['fin', '+ Tail / Fin'], ['gear', '+ Landing Gear'],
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

function cardSection(title: string, ...body: Node[]): HTMLElement {
  const card = el('section', 'km-vab-card');
  card.append(el('h3', '', title), ...body);
  return card;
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
  private readonly envelopeBtn: HTMLButtonElement;
  private readonly envelopePanel: VabEnvelopePanel;
  private readonly saveToast: HTMLSpanElement;
  private readonly treeList: HTMLDivElement;
  private readonly statsGrid: HTMLDivElement;
  private readonly orbitBadge: HTMLDivElement;
  private readonly stageStackBox: HTMLDivElement;
  private readonly mismatchWarn: HTMLDivElement;
  private readonly installEngBtns: HTMLButtonElement[] = [];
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
    this.nameInput = Object.assign(el('input', 'km-vab-name'), { type: 'text', ariaLabel: 'Craft Name' });
    this.nameInput.addEventListener('change', () => this.editor.setCraftName(this.nameInput.value), sig);

    const modeSeg = el('div', 'km-vab-seg');
    this.hangarBtn = mkBtn('Hangar (Plane)', () => this.editor.setMode('hangar'));
    this.vabBtn = mkBtn('VAB (Rocket)', () => this.editor.setMode('vab'));
    modeSeg.append(this.hangarBtn, this.vabBtn);

    const templateSel = Object.assign(el('select'), { ariaLabel: 'Starter Template' });
    templateSel.append(Object.assign(el('option', '', 'Load Template…'), { value: '' }));
    for (const [val, text] of TEMPLATES) templateSel.append(Object.assign(el('option', '', text), { value: val }));
    templateSel.addEventListener('change', () => {
      if (TEMPLATES.some(([id]) => id === templateSel.value)) this.editor.loadTemplate(templateSel.value as CraftId);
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
      if (this.editor.getFlightIssues().length === 0) this.callbacks.onLaunchCraft?.(this.editor.getBlueprint(), this.editor.getMode());
    }, 'km-vab-launch');
    this.envelopeBtn = mkBtn('CoM/CoT Sweep', () => this.envelopePanel.toggle(), 'km-vab-env-trigger');
    this.envelopeBtn.dataset.action = 'com-cot-sweep';
    this.simBtn = mkBtn('Blueprint Sim', () => {
      if (this.editor.getFlightIssues().length === 0) this.callbacks.onBlueprintSim?.();
    });
    this.simBtn.dataset.action = 'blueprint-sim';
    top.append(
      mkBtn('← Space Center', () => this.callbacks.onNavigate?.('spacecenter')),
      this.nameInput, modeSeg, templateSel, this.undoBtn, this.redoBtn, saveBtn, this.saveToast, this.envelopeBtn, this.simBtn, this.launchBtn,
    );

    const partGrid = el('div', 'km-vab-part-grid');
    for (const [kind, label] of PART_PRESETS) partGrid.append(mkBtn(label, () => this.editor.addPart(kind)));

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
        const installBtn = mkBtn('Install Engine', () => this.editor.swapEngine(entry));
        this.installEngBtns.push(installBtn);
        card.append(head, meta, installBtn);
        engList.append(card);
      }
    }

    this.treeList = el('div', 'km-vab-tree');
    const left = el('aside', 'km-vab-left');
    left.append(
      cardSection('Snap-On Parts', partGrid),
      cardSection('Certified Engines', engList),
      cardSection('Assembly Stack', this.treeList),
    );

    this.statsGrid = el('div', 'km-vab-stats');
    this.orbitBadge = Object.assign(el('div', 'km-vab-orbit-badge'), { hidden: true });
    this.stageStackBox = Object.assign(el('div', 'km-vab-stage-stack'), { hidden: true });
    this.mismatchWarn = el('div', 'km-vab-warn');

    const wtHeader = el('h3', '', 'Visual Wind Tunnel');
    this.wtToggleBtn = mkBtn('Markers: ON', () => {
      this.callbacks.onWindTunnelChange({ showWindTunnel: this.wtToggleBtn.dataset.on !== '1' });
    });
    wtHeader.append(this.wtToggleBtn);

    const machField = el('div', 'km-vab-field');
    const machLabel = el('label');
    this.machValue = el('b', '', 'M 0.60');
    machLabel.append(el('span', '', 'Mach Scrubber'), this.machValue);
    this.machSlider = Object.assign(el('input'), { type: 'range', min: '0.2', max: '3.0', step: '0.05', value: '0.6' });
    this.machSlider.dataset.windtunnel = 'mach';
    this.machSlider.addEventListener('input', () => this.callbacks.onWindTunnelChange({ mach: Number(this.machSlider.value) }), sig);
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
    for (const [cls, txt] of [['km-vab-dot-com', 'CoM'], ['km-vab-dot-cop', 'CoP']] as const) {
      const item = el('span'); item.append(el('i', `km-vab-dot ${cls}`), txt); legend.append(item);
    }
    const wtCard = el('section', 'km-vab-card');
    wtCard.append(wtHeader, machField, fuelSeg, this.wtBadge, this.wtAero, this.wtAdvice, legend);

    const swatches = el('div', 'km-vab-swatches');
    const caps = this.editor.getCapabilities();
    for (const fin of STAGE_FINISHES) {
      const unlocked = caps.materials.includes(fin.id);
      const b = mkBtn('', () => this.editor.applyStageFinish(fin.id as StageFinishId), 'km-vab-swatch');
      b.disabled = !unlocked; b.dataset.material = fin.id;
      b.title = unlocked
        ? `Apply ${MATERIALS[fin.id].name} to structural/tank parts (protects glass & nozzles)`
        : `${MATERIALS[fin.id].name} — Locked (unlock in Engineering Lab)`;
      const chip = el('i'); chip.style.background = MATERIALS[fin.id].pbr.albedoHex;
      b.append(chip, unlocked ? fin.label : `${fin.label} 🔒`);
      swatches.append(b);
    }

    this.inspectorBody = el('div');
    const right = el('aside', 'km-vab-right');
    right.append(
      cardSection('Vehicle Summary', this.statsGrid, this.orbitBadge, this.stageStackBox, this.mismatchWarn),
      wtCard,
      cardSection('Stage-Wide Finish', swatches),
      cardSection('Part Inspector', this.inspectorBody),
    );
    this.host.append(top, left, right);
    this.envelopePanel = new VabEnvelopePanel(this.host, open => this.envelopeBtn.classList.toggle('is-active', open));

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
    const blocked = flightIssues.length > 0;
    this.launchBtn.disabled = blocked;
    this.launchBtn.title = blocked ? flightIssues.join(' ') : 'Launch vehicle to pad or runway';
    this.simBtn.disabled = blocked;
    this.simBtn.title = blocked ? flightIssues.join(' ') : 'Run Blueprint Flight Simulator';

    const totalStages = stageCount(bp);
    const activeStage = getEffectivePartStage(bp, selected?.id ?? null);
    for (const btn of this.installEngBtns) btn.textContent = totalStages > 1 ? `Install on S${activeStage}` : 'Install Engine';

    renderAssemblyTreeDom(this.treeList, bp, selected?.id ?? null, {
      onCycleStage: (idx, nextStage) => this.editor.setPartStage(idx, nextStage),
      onSelect: id => this.editor.selectPart(id),
      onRemove: id => this.editor.removePart(id),
    });

    renderStageSummaryDom(this.statsGrid, this.stageStackBox, this.orbitBadge, summary);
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
    this.envelopePanel.update(bp);
    this.renderInspector(selected);
  }

  private renderInspector(part: PartBlueprint | null): void {
    const bp = this.editor.getBlueprint();
    const currentStage = part ? partStage(part, stageCount(bp)) : 0;
    const key = part ? `${part.id}:${part.kind}:${part.materialId}:${part.propellantType}:s${currentStage}` : 'none';
    const editingRange = document.activeElement instanceof HTMLInputElement && this.inspectorBody.contains(document.activeElement);
    if (key === this.renderedPartKey && part && this.inspectorMeta && editingRange) {
      this.inspectorMeta.textContent = `${part.name} · S${currentStage} · ${Math.round(part.dryMassKg)} kg dry`;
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
    const partIdx = bp.parts.findIndex(p => p.id === part.id);
    this.inspectorMeta = el('div', 'km-vab-eng-meta', `${part.name} · S${currentStage} · ${Math.round(part.dryMassKg)} kg dry`);
    this.inspectorBody.append(
      this.inspectorMeta,
      createStageSelectorDom(currentStage, stg => this.editor.setPartStage(partIdx, stg)),
    );

    const addSlider = (label: string, min: number, max: number, step: number, value: number, unit: string, onVal: (n: number) => void) => {
      const f = el('div', 'km-vab-field'), l = el('label'), valNode = el('b', '', `${value.toFixed(step >= 1 ? 0 : 2)} ${unit}`);
      l.append(el('span', '', label), valNode);
      const inp = Object.assign(el('input'), { type: 'range', min: String(min), max: String(max), step: String(step), value: String(value) });
      inp.addEventListener('input', () => {
        const n = Number(inp.value); valNode.textContent = `${n.toFixed(step >= 1 ? 0 : 2)} ${unit}`; onVal(n);
      });
      f.append(l, inp); this.inspectorBody.append(f);
    };

    const zMin = Math.min(-18, Math.floor(part.offsetBodyM[2] - 4));
    const zMax = Math.max(18, Math.ceil(part.offsetBodyM[2] + 4));
    addSlider('Axial Position (Z)', zMin, zMax, 0.1, part.offsetBodyM[2], 'm', z => {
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
        const opt = Object.assign(el('option', '', unlocked ? MATERIALS[id].name : `${MATERIALS[id].name} (Locked)`), {
          value: id, disabled: !unlocked, selected: id === part.materialId,
        });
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
      const matchBtn = Object.assign(el('button', '', '1-Click Match Attached Engine'), { type: 'button' });
      matchBtn.addEventListener('click', () => this.editor.matchTankToEngine(part.id));
      this.inspectorBody.append(matchBtn);
    }
  }

  dispose(): void {
    this.envelopePanel.dispose();
    this.events.abort();
    this.host.remove();
  }
}
