import {
  advanceFactoryDays, assignProductionLine, computeLearningCurveFactor, createInitialFactoryState,
  deliverMaterials, FACTORY_MATERIAL_KEYS, FACTORY_TOOLING_CATALOG, FACTORY_TOOLING_IDS,
  getFactoryCapabilities, removeProductionLine, setProductionLinePaused,
  TEST_STAND_INSTRUMENTATION, TEST_STAND_INSTRUMENT_LEVELS,
  unlockFactoryTooling, upgradeTestStandInstrumentation,
  type AdvanceFactoryResult, type AerospaceAlloyId, type AssignProductionLineInput, type FactoryMaterialKey,
  type FactoryState, type FactoryToolingId, type FactoryUpgradeResult, type MaterialRecipe,
  type ProductionItemKind, type TestStandInstrumentLevel,
} from '../../program/factoryAndTooling.ts';

export interface FactoryLineTemplate {
  readonly id: string; readonly designId: string; readonly designName: string; readonly kind: ProductionItemKind;
  readonly baseCostFunds: number; readonly baseBuildDays?: number;
  readonly materialsPerUnit: MaterialRecipe; readonly requiredAlloys: readonly AerospaceAlloyId[];
}
export interface LabFactoryActionResult {
  readonly ok: boolean; readonly message: string; readonly state: FactoryState; readonly advanceResult?: AdvanceFactoryResult;
}
export interface FactoryCommandPort {
  getState(): FactoryState;
  getFunds(): number;
  getCalendarDate?(): string;
  unlockTooling(toolingId: FactoryToolingId): FactoryUpgradeResult;
  upgradeTestStand(targetLevel: TestStandInstrumentLevel): FactoryUpgradeResult;
  deliver(delivery: MaterialRecipe): FactoryState;
  assignLine(input: AssignProductionLineInput): FactoryState;
  advanceDays(days: number): AdvanceFactoryResult;
  togglePause(lineId: string, paused: boolean): FactoryState;
  removeLine(lineId: string): FactoryState;
  onStateChange?(state: FactoryState): void;
}
export interface LocalFactoryPort extends FactoryCommandPort {
  setState(next: FactoryState): void;
  setFunds(funds: number): void;
}
export interface LabFactoryControllerOptions {
  readonly factoryPort?: FactoryCommandPort;
  readonly onStateChange?: (state: FactoryState) => void;
}

export function createLocalFactoryPort(
  initialFunds = 500_000,
  initialState: FactoryState = createInitialFactoryState(),
): LocalFactoryPort {
  let state = initialState;
  let funds = initialFunds;
  return {
    getState: () => state,
    getFunds: () => funds,
    setState: (next) => { state = next; },
    setFunds: (nextFunds) => { funds = Math.max(0, nextFunds); },
    unlockTooling(toolingId) {
      const res = unlockFactoryTooling(state, toolingId, funds);
      state = res.state; funds = res.remainingFunds;
      return res;
    },
    upgradeTestStand(targetLevel) {
      const res = upgradeTestStandInstrumentation(state, targetLevel, funds);
      state = res.state; funds = res.remainingFunds;
      return res;
    },
    deliver(delivery) { state = deliverMaterials(state, delivery); return state; },
    assignLine(input) { state = assignProductionLine(state, input); return state; },
    advanceDays(days) { const res = advanceFactoryDays(state, days); state = res.state; return res; },
    togglePause(lineId, paused) { state = setProductionLinePaused(state, lineId, paused); return state; },
    removeLine(lineId) { state = removeProductionLine(state, lineId); return state; },
  };
}

export const FACTORY_LINE_TEMPLATES: readonly FactoryLineTemplate[] = [
  { id: 'k1a-engine', designId: 'k1a-sustainer', designName: 'K-1A Sustainer Engine', kind: 'engine', baseCostFunds: 85_000, materialsPerUnit: { aluminumKg: 180, steelKg: 280 }, requiredAlloys: ['aluminum', 'steel'] },
  { id: 'ares-stage', designId: 'ares-core-stage', designName: 'Ares Core Tank Stage', kind: 'stage', baseCostFunds: 210_000, baseBuildDays: 22, materialsPerUnit: { aluminumKg: 600, steelKg: 180 }, requiredAlloys: ['aluminum', 'steel'] },
  { id: 'comms-bus', designId: 'aurelia-sat-bus', designName: 'Comms Satellite Bus', kind: 'satellite-bus', baseCostFunds: 110_000, baseBuildDays: 12, materialsPerUnit: { aluminumKg: 140, steelKg: 60 }, requiredAlloys: ['aluminum', 'steel'] },
  { id: 'vac-engine', designId: 'inconel-vac-bell', designName: 'Inconel Vacuum Engine', kind: 'engine', baseCostFunds: 165_000, materialsPerUnit: { superalloyKg: 220, titaniumKg: 80 }, requiredAlloys: ['inconel', 'titanium'] },
];

const MATERIAL_META: Readonly<Record<FactoryMaterialKey, { readonly label: string; readonly batchKg: number }>> = {
  aluminumKg: { label: 'Aluminum (Al)', batchKg: 500 }, steelKg: { label: 'Steel', batchKg: 500 },
  titaniumKg: { label: 'Titanium (Ti)', batchKg: 250 }, superalloyKg: { label: 'Superalloy', batchKg: 250 },
  compositeKg: { label: 'Composite', batchKg: 250 },
};
const ALLOY_LABELS: Readonly<Record<AerospaceAlloyId, string>> = {
  aluminum: 'Al', steel: 'Steel', 'al-li': 'Al-Li Isogrid', titanium: 'Ti',
  'carbon-composite': 'Carbon Composite', inconel: 'Inconel', niobium: 'Niobium',
};

const esc = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
function fmtFunds(n: number): string {
  const abs = Math.abs(n), sign = n < 0 ? '-' : '';
  return abs >= 1_000_000 ? `${sign}$${(abs / 1_000_000).toFixed(2)}M` : abs >= 1_000 ? `${sign}$${Math.round(abs / 1_000)}k` : `${sign}$${Math.round(abs)}`;
}

export class LabFactoryController {
  private readonly port: FactoryCommandPort;
  private readonly localPort: LocalFactoryPort | null;
  private lastNotice = '';
  private lineCounter = 1;

  constructor(private readonly options: LabFactoryControllerOptions = {}) {
    if (options.factoryPort) {
      this.port = options.factoryPort;
      this.localPort = null;
    } else {
      this.localPort = createLocalFactoryPort();
      this.port = this.localPort;
    }
  }

  getState(): FactoryState { return this.port.getState(); }
  getAvailableFunds(): number { return this.port.getFunds(); }
  getCalendarDate(): string | undefined { return this.port.getCalendarDate?.(); }
  getLastNotice(): string { return this.lastNotice; }
  setState(next: FactoryState): void { this.localPort?.setState(next); }
  syncExternalFunds(funds: number): void { this.localPort?.setFunds(funds); }

  private commit(next: FactoryState, message: string, advanceResult?: AdvanceFactoryResult): LabFactoryActionResult {
    this.lastNotice = message;
    this.port.onStateChange?.(next);
    this.options.onStateChange?.(next);
    return { ok: true, message, state: next, ...(advanceResult ? { advanceResult } : {}) };
  }

  private fail(err: unknown, fallback: string): LabFactoryActionResult {
    this.lastNotice = err instanceof Error ? err.message : fallback;
    return { ok: false, message: this.lastNotice, state: this.getState() };
  }

  unlockTooling(toolingId: FactoryToolingId): LabFactoryActionResult {
    try {
      const name = FACTORY_TOOLING_CATALOG[toolingId].name;
      const upgraded = this.port.unlockTooling(toolingId);
      return this.commit(upgraded.state, `Installed ${name} (-${fmtFunds(upgraded.costFunds)}).`);
    } catch (err) { return this.fail(err, 'Unable to unlock tooling.'); }
  }

  upgradeTestStand(targetLevel: TestStandInstrumentLevel): LabFactoryActionResult {
    try {
      const upgraded = this.port.upgradeTestStand(targetLevel);
      return this.commit(upgraded.state, `Upgraded Test Stand to Lv ${targetLevel}: ${TEST_STAND_INSTRUMENTATION[targetLevel].name}.`);
    } catch (err) { return this.fail(err, 'Unable to upgrade test stand.'); }
  }

  deliver(delivery: MaterialRecipe): LabFactoryActionResult {
    try {
      const next = this.port.deliver(delivery);
      const msg = FACTORY_MATERIAL_KEYS.filter(k => (delivery[k] ?? 0) > 0).map(k => `+${delivery[k]} kg ${MATERIAL_META[k].label}`).join(', ');
      return this.commit(next, msg ? `Delivered ${msg}.` : 'No materials delivered.');
    } catch (err) { return this.fail(err, 'Unable to deliver materials.'); }
  }

  assignTemplateLine(templateId: string): LabFactoryActionResult {
    const tpl = FACTORY_LINE_TEMPLATES.find(t => t.id === templateId);
    if (!tpl) return this.fail(null, `Unknown production template: ${templateId}`);
    try {
      const existingIds = new Set(this.getState().productionLines.map(l => l.id));
      let id = `line-${tpl.id}-${this.lineCounter++}`;
      while (existingIds.has(id)) id = `line-${tpl.id}-${this.lineCounter++}`;
      const next = this.port.assignLine({
        id, designId: tpl.designId, designName: tpl.designName,
        kind: tpl.kind, proven: true, baseCostFunds: tpl.baseCostFunds, baseBuildDays: tpl.baseBuildDays,
        materialsPerUnit: tpl.materialsPerUnit, requiredAlloys: tpl.requiredAlloys,
      });
      return this.commit(next, `Assigned serial line for ${tpl.designName}.`);
    } catch (err) { return this.fail(err, 'Unable to assign production line.'); }
  }

  advanceDays(days: number): LabFactoryActionResult {
    try {
      const res = this.port.advanceDays(days);
      const n = res.completedUnits.length;
      return this.commit(res.state, n > 0 ? `Advanced +${days}d: completed ${n} serial unit${n > 1 ? 's' : ''}.` : `Advanced +${days}d (Day ${res.state.day}).`, res);
    } catch (err) { return this.fail(err, 'Unable to advance factory clock.'); }
  }

  togglePauseLine(lineId: string): LabFactoryActionResult {
    const line = this.getState().productionLines.find(l => l.id === lineId);
    if (!line) return this.fail(null, `Unknown line: ${lineId}`);
    if (line.status === 'completed') return this.fail(null, `${line.designName} is already completed.`);
    const paused = line.status !== 'paused';
    const next = this.port.togglePause(lineId, paused);
    return this.commit(next, `${paused ? 'Paused' : 'Resumed'} ${line.designName}.`);
  }

  removeLine(lineId: string): LabFactoryActionResult {
    const next = this.port.removeLine(lineId);
    return this.commit(next, `Removed production line ${lineId}.`);
  }
}

export function renderLabFactoryPanel(controller: LabFactoryController): string {
  const state = controller.getState();
  const caps = getFactoryCapabilities(state);
  const funds = controller.getAvailableFunds();
  const tankPct = Math.round((1 - caps.tankDryMassFactor) * 100);
  const fairingPct = Math.round((1 - caps.fairingWingMassFactor) * 100);
  const unlockedAlloys = new Set(caps.unlockedAlloys);

  const toolingCards = FACTORY_TOOLING_IDS.map(id => {
    const s = FACTORY_TOOLING_CATALOG[id];
    const has = state.unlockedTooling.includes(id);
    const act = has ? '<span class="km-lab-badge is-unlocked">INSTALLED</span>'
      : `<button type="button" class="km-lab-btn" data-factory-unlock="${id}"${funds >= s.costFunds ? '' : ' disabled'}>Install (${fmtFunds(s.costFunds)})</button>`;
    return `<article class="km-fac-card" data-installed="${has}" data-tooling-id="${id}"><div class="km-fac-card-top"><strong>${esc(s.name)}</strong>${act}</div><p>${esc(s.description)}</p></article>`;
  }).join('');

  const standCards = TEST_STAND_INSTRUMENT_LEVELS.map(lvl => {
    const s = TEST_STAND_INSTRUMENTATION[lvl];
    const has = state.testStandInstrumentLevel >= lvl;
    const cost = TEST_STAND_INSTRUMENT_LEVELS.filter(l => l > state.testStandInstrumentLevel && l <= lvl).reduce((acc, l) => acc + TEST_STAND_INSTRUMENTATION[l].upgradeCostFunds, 0);
    const btn = has ? `<span class="km-lab-badge is-unlocked">${state.testStandInstrumentLevel === lvl ? 'ACTIVE' : 'INSTALLED'}</span>`
      : `<button type="button" class="km-lab-btn" data-factory-stand="${lvl}"${funds >= cost ? '' : ' disabled'}>Upgrade Lv ${lvl} (${fmtFunds(cost)})</button>`;
    return `<article class="km-fac-card" data-installed="${has}" data-stand-lvl="${lvl}"><div class="km-fac-card-top"><strong>Lv ${lvl} · ${esc(s.name)}</strong>${btn}</div><p>${s.faultDiscoverySpeedMultiplier.toFixed(1)}× fault discovery · ${s.vacuumCellEnabled ? 'Vacuum Cell' : s.acousticFftEnabled ? '10 kHz Acoustic FFT' : 'Load Cell & Dial'}</p></article>`;
  }).join('');

  const materialCards = FACTORY_MATERIAL_KEYS.map(key => {
    const m = MATERIAL_META[key];
    return `<div class="km-fac-mat" data-material="${key}"><span>${m.label}</span><strong>${state.materials[key].toFixed(0)} kg</strong><button type="button" class="km-lab-btn is-secondary" data-factory-deliver="${key}">+${m.batchKg} kg</button></div>`;
  }).join('');

  const templateBtns = FACTORY_LINE_TEMPLATES.map(tpl => {
    const locked = tpl.requiredAlloys.some(a => !unlockedAlloys.has(a));
    return `<button type="button" class="km-lab-btn is-secondary" data-factory-assign="${tpl.id}"${locked ? ' disabled' : ''}>+ ${esc(tpl.designName)}${locked ? ' [Locked Alloy]' : ''}</button>`;
  }).join('');

  const lineCards = state.productionLines.length === 0
    ? '<p class="km-fac-empty">No active serial lines. Deliver raw stock and assign a proven design to begin Wright\'s Law serial production.</p>'
    : state.productionLines.map(line => {
      const nextUnit = (state.cumulativeUnitsProduced[line.designId] ?? 0) + 1;
      const wrightPct = Math.round(computeLearningCurveFactor(nextUnit) * 100);
      const pct = Math.min(100, Math.round((line.progressDays / Math.max(0.5, line.currentUnitBuildDays)) * 100));
      const ready = state.inventory[line.designId]?.unitsReady ?? 0;
      const miss = line.missingMaterials.length > 0 ? `<span class="km-fac-miss">Needs: ${line.missingMaterials.map(k => MATERIAL_META[k].label).join(', ')}</span>` : '';
      const pauseBtn = line.status === 'completed'
        ? ''
        : `<button type="button" class="km-lab-btn is-secondary" data-factory-pause="${esc(line.id)}">${line.status === 'paused' ? 'Resume' : 'Pause'}</button>`;
      return `<article class="km-fac-line" data-line-id="${esc(line.id)}" data-status="${line.status}">
        <div class="km-fac-line-top"><div><strong>${esc(line.designName)}</strong> <em class="km-lab-pill">${line.kind.toUpperCase()}</em></div><span class="km-lab-badge is-${line.status === 'active' || line.status === 'completed' ? 'unlocked' : 'available'}">${line.status.toUpperCase()}</span></div>
        <div class="km-fac-line-metrics">
          <span>Unit #${nextUnit} · Wright's Law <strong>${wrightPct}%</strong></span>
          <span>Cost <strong>${fmtFunds(line.currentUnitCostFunds)}</strong></span>
          <span>Cycle <strong>${line.progressDays.toFixed(1)} / ${line.currentUnitBuildDays.toFixed(1)} d</strong></span>
          <span>QA <strong>±${line.currentUnitTolerancePct.toFixed(2)}%</strong></span>
          <span>Ready <strong>${ready}</strong> (${line.unitsCompleted} built)</span>
        </div>
        <div class="km-lab-bar"><i style="width:${pct}%"></i></div>
        <div class="km-fac-line-actions">${miss}<div>${pauseBtn}<button type="button" class="km-lab-btn is-secondary" data-factory-remove="${esc(line.id)}">Remove</button></div></div>
      </article>`;
    }).join('');

  const notice = controller.getLastNotice() ? `<div class="km-fac-notice" data-factory-notice>${esc(controller.getLastNotice())}</div>` : '';
  return `<section class="km-lab-panel km-factory" data-factory-panel aria-label="Rocket Factory and Tooling">
    <div class="km-fac-header">
      <div><h2>Rocket Factory &amp; Aerospace Tooling</h2><p>Factory Day ${state.day.toFixed(0)} · Available Funds ${fmtFunds(funds)} · Unlocked Alloys: ${caps.unlockedAlloys.map(a => ALLOY_LABELS[a]).join(', ')}</p></div>
      <div class="km-fac-clock-btns">
        <button type="button" class="km-lab-btn is-secondary" data-factory-advance="1">+1d</button>
        <button type="button" class="km-lab-btn is-secondary" data-factory-advance="7">+7d</button>
        <button type="button" class="km-lab-btn" data-factory-advance="30">+30d Production</button>
      </div>
    </div>
    ${notice}
    <dl class="km-lab-cap-metrics">
      <div class="km-lab-metric"><dt>Tank / Fairing Mass</dt><dd>${tankPct > 0 ? `-${tankPct}%` : '0%'}${fairingPct > 0 ? ` / -${fairingPct}%` : ''}</dd><small>${caps.isogridTanksUnlocked ? 'Al-Li Isogrid active' : 'Manual riveted baseline'}</small></div>
      <div class="km-lab-metric"><dt>Manufacturing QA</dt><dd>±${caps.toleranceDispersionPct.toFixed(1)}%</dd><small>Tightens with Wright's Law</small></div>
      <div class="km-lab-metric"><dt>Engine Build Speed</dt><dd>${caps.engineBuildDays}d</dd><small>${caps.buildSpeedMultiplier.toFixed(1)}× bay throughput</small></div>
      <div class="km-lab-metric"><dt>Test Stand Bay</dt><dd>Lv ${state.testStandInstrumentLevel}</dd><small>${TEST_STAND_INSTRUMENTATION[state.testStandInstrumentLevel].faultDiscoverySpeedMultiplier.toFixed(1)}× fault isolation</small></div>
    </dl>
    <div class="km-fac-grid">
      <div><h3 class="km-fac-sub">Factory Tooling Bays</h3><div class="km-fac-stack">${toolingCards}</div></div>
      <div><h3 class="km-fac-sub">Test Stand Instrumentation</h3><div class="km-fac-stack">${standCards}</div></div>
    </div>
    <div><h3 class="km-fac-sub">Raw Material Stocks</h3><div class="km-fac-materials">${materialCards}</div></div>
    <div><div class="km-fac-lines-head"><h3 class="km-fac-sub">Serial Production Lines (Wright's Law)</h3><div class="km-fac-assign-row">${templateBtns}</div></div><div class="km-fac-stack">${lineCards}</div></div>
  </section>`;
}

export function handleLabFactoryClick(controller: LabFactoryController, button: HTMLButtonElement): boolean {
  const d = button.dataset;
  if (d.factoryUnlock) { controller.unlockTooling(d.factoryUnlock as FactoryToolingId); return true; }
  if (d.factoryStand) { const l = Number(d.factoryStand) as TestStandInstrumentLevel; if (l === 2 || l === 3) controller.upgradeTestStand(l); return true; }
  if (d.factoryDeliver) { const k = d.factoryDeliver as FactoryMaterialKey; controller.deliver({ [k]: MATERIAL_META[k].batchKg }); return true; }
  if (d.factoryAssign) { controller.assignTemplateLine(d.factoryAssign); return true; }
  if (d.factoryAdvance) { controller.advanceDays(Number(d.factoryAdvance)); return true; }
  if (d.factoryPause) { controller.togglePauseLine(d.factoryPause); return true; }
  if (d.factoryRemove) { controller.removeLine(d.factoryRemove); return true; }
  return false;
}
