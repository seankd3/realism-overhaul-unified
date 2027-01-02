import type { ProgramCapabilities } from '../../data/tech.ts';
import {
  deriveSpacecraftSystemsFromWorkbench,
  evaluateLaunchEscape,
  evaluateSpacecraftSystems,
  QUALIFICATION_PROVEN_HOURS,
  RADIO_CLASS_SPECS,
  type AbortSystemKind,
  type EclssMode,
  type LaunchEscapeResult,
  type PowerSourceKind,
  type RadioClass,
  type SpacecraftSystemsDesign,
  type SpacecraftSystemsEvaluation,
} from '../../program/spacecraftSystems.ts';
import type { WorkbenchDesign, WorkbenchDesignEvaluation } from './workbenchModel.ts';

export interface WorkbenchSystemsPanelState {
  readonly design: WorkbenchDesign;
  readonly evaluation: WorkbenchDesignEvaluation;
  readonly capabilities: ProgramCapabilities;
  readonly overrides: Partial<SpacecraftSystemsDesign>;
  readonly lastAbortResult: LaunchEscapeResult | null;
}

export interface WorkbenchSystemsPanelCallbacks {
  readonly onUpdateSystems: (patch: Partial<SpacecraftSystemsDesign>) => void;
  readonly onTestPadAbort: () => void;
}

export interface ComputedWorkbenchSystems {
  readonly design: SpacecraftSystemsDesign;
  readonly evaluation: SpacecraftSystemsEvaluation;
}

const POWER_OPTIONS: readonly [PowerSourceKind, string][] = [
  ['solar', 'Power: Solar Array'], ['fuel-cell', 'Power: Fuel Cell'],
  ['rtg', 'Power: RTG Isotope'], ['battery-only', 'Power: Battery Only'],
];
const ECLSS_OPTIONS: readonly [EclssMode, string][] = [
  ['lioh-open', 'ECLSS: LiOH Open'], ['regenerative-closed', 'ECLSS: Regen Closed'], ['none', 'ECLSS: Uncrewed'],
];
const RADIO_OPTIONS: readonly [RadioClass, string][] = (
  ['vhf-omni', 'sband-medium', 'xband-dish', 'deep-space-ka'] as const
).map(v => [v, `Radio: ${RADIO_CLASS_SPECS[v].band}`]);
const ABORT_OPTIONS: readonly [AbortSystemKind, string][] = [
  ['none', 'Abort: None'], ['ejection-seat', 'Abort: Ejection Seat'], ['launch-escape-tower', 'Abort: Launch Escape Tower'],
];

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function makeSelect(
  items: readonly (readonly [string, string])[],
  selectedValue: string,
  onChange: (value: string) => void,
  ariaLabel: string,
): HTMLSelectElement {
  const sel = el('select');
  sel.ariaLabel = ariaLabel;
  for (const [value, label] of items) {
    const o = el('option', '', label);
    o.value = value;
    o.selected = value === selectedValue;
    sel.append(o);
  }
  sel.addEventListener('change', () => onChange(sel.value));
  return sel;
}

/** Single-source-of-truth derivation & evaluation backed by spacecraftSystems.ts. */
export function computeWorkbenchSystems(
  design: WorkbenchDesign,
  capabilities: ProgramCapabilities,
  overrides: Partial<SpacecraftSystemsDesign> = {},
): ComputedWorkbenchSystems {
  const { design: sysDesign, workbench } = deriveSpacecraftSystemsFromWorkbench(
    design.spec,
    capabilities,
    { buses: design.buses, overrides },
  );
  const evaluation = evaluateSpacecraftSystems(sysDesign, {}, workbench);
  return { design: sysDesign, evaluation };
}

/** Applies sensible default generator capacity when the player switches power sources. */
export function normalizeSystemsPatch(
  current: SpacecraftSystemsDesign,
  patch: Partial<SpacecraftSystemsDesign>,
): Partial<SpacecraftSystemsDesign> {
  const next: Partial<SpacecraftSystemsDesign> = { ...patch };
  if (patch.powerSource === 'solar' && current.solarWatts <= 0 && patch.solarWatts === undefined) {
    return { ...next, solarWatts: 1_800, batteryKwh: Math.max(current.batteryKwh, 2.4) };
  }
  if (patch.powerSource === 'fuel-cell' && current.fuelCellWatts <= 0 && patch.fuelCellWatts === undefined) {
    return { ...next, fuelCellWatts: 1_200 };
  }
  if (patch.powerSource === 'rtg' && current.rtgWatts <= 0 && patch.rtgWatts === undefined) {
    return { ...next, rtgWatts: 650 };
  }
  return next;
}

/** Evaluates pad launch escape dynamics directly from current capsule wet mass & abort hardware. */
export function runWorkbenchPadAbortTest(
  abortSystem: AbortSystemKind,
  capsuleMassKg: number,
): LaunchEscapeResult {
  const sizedLesThrustN = abortSystem === 'launch-escape-tower'
    ? Math.min(900_000, Math.max(40_000, Math.round(capsuleMassKg * 11.5 * 9.80665)))
    : undefined;
  return evaluateLaunchEscape({
    abortSystem,
    capsuleMassKg,
    boosterAccelG: 0,
    dynamicPressureKpa: 0,
    altitudeM: 0,
    ...(sizedLesThrustN !== undefined ? { escapeThrustN: sizedLesThrustN } : {}),
  });
}

/** Renders Tab 4 ("4. Systems & ECLSS") inside the Workbench deck. */
export function renderWorkbenchSystemsTab(
  container: HTMLElement,
  state: WorkbenchSystemsPanelState,
  cb: WorkbenchSystemsPanelCallbacks,
): void {
  const { design: sys, evaluation: ev } = computeWorkbenchSystems(
    state.design,
    state.capabilities,
    state.overrides,
  );
  const { power, thermal, eclss, comms, reliabilityVerdict: rel } = ev;

  const update = (patch: Partial<SpacecraftSystemsDesign>) => {
    cb.onUpdateSystems(normalizeSystemsPatch(sys, patch));
  };

  // 1. Fair Zero-RNG Reliability Card + Live 4-Metric Systems Readout
  const summaryCard = el('section', 'km-wb-card');
  const head = el('h3', '', 'Deep Spacecraft Systems · Zero-RNG');
  head.append(el('span', `km-wb-badge ${rel.provenSafe ? 'is-good' : ''}`,
    rel.provenSafe ? '0% RNG' : `${Math.round(rel.unplannedFailureRisk * 100)}% RISK`));
  summaryCard.append(head);

  const relBox = el('div', `km-wb-rel ${rel.provenSafe ? 'is-proven' : 'is-risk'}`);
  relBox.dataset.wbSys = 'reliability';
  relBox.append(el('strong', '', rel.provenSafe
    ? 'PROVEN SAFE · 0 SINGLE-POINT FAILURES'
    : `${rel.risks.length} ACTIONABLE RISK${rel.risks.length === 1 ? '' : 'S'} · NOT YET PROVEN`));
  if (!rel.provenSafe && rel.risks.length > 0) {
    const list = el('ul', 'km-wb-risk-list');
    for (const r of rel.risks) {
      list.append(el('li', r.severity === 'critical' ? 'is-crit' : '', r.detail));
    }
    relBox.append(list);
  }
  summaryCard.append(relBox);

  const statGrid = el('div', 'km-wb-sys-grid');
  const eclipseVal = !Number.isFinite(power.eclipseSurvivalMin)
    ? 'CONT'
    : `${Math.round(power.eclipseSurvivalMin)} min`;
  const eclssVal = Number.isFinite(eclss.enduranceDays)
    ? `${eclss.enduranceDays.toFixed(1)} d`
    : 'UNCREWED';
  const stats: readonly [string, string, string, string, string][] = [
    ['eclipse', 'Eclipse Margin', eclipseVal, `Sun ${power.sunlitMarginW >= 0 ? '+' : ''}${Math.round(power.sunlitMarginW)} W`, power.eclipseSafe ? 'is-good' : 'is-bad'],
    ['thermal', 'Thermal Bus', `${Math.round(thermal.equilibriumTempK)} K`, `${thermal.status.toUpperCase()} · ${thermal.thermalMarginW >= 0 ? '+' : ''}${Math.round(thermal.thermalMarginW)} W`, thermal.status === 'nominal' ? 'is-good' : thermal.status === 'overheat' ? 'is-bad' : ''],
    ['eclss', 'ECLSS Endurance', eclssVal, eclss.waterRecyclePct > 0 ? `${eclss.waterRecyclePct}% H2O recycle` : eclss.limitingResource, eclss.eclssAdequate ? 'is-good' : 'is-bad'],
    ['shelter', 'Storm Shelter', `${Math.round(eclss.radiationAttenuationPct)}%`, `${eclss.stormShelterReady ? 'SHELTER READY' : 'LOW SHIELD'} · ${comms.band}`, eclss.stormShelterReady ? 'is-good' : ''],
  ];
  for (const [key, label, value, sub, cls] of stats) {
    const cell = el('div', `km-wb-sys-cell ${cls}`.trim());
    cell.dataset.wbSys = key;
    cell.append(el('span', '', label), el('strong', '', value), el('small', '', sub));
    statGrid.append(cell);
  }
  summaryCard.append(statGrid);
  container.append(summaryCard);

  // 2. Power, Radiators, ECLSS, Radio & Qualification Controls
  const ctrlCard = el('section', 'km-wb-card');
  ctrlCard.append(el('h3', '', 'Power · Thermal · ECLSS · Comms'));

  const rowPower = el('div', 'km-wb-grid2');
  const powerSel = makeSelect(POWER_OPTIONS, sys.powerSource, v => update({ powerSource: v as PowerSourceKind }), 'Power Source');
  powerSel.dataset.wbSysCtrl = 'power-source';
  const busBtn = el('button', `km-wb-toggle ${sys.busRedundancy === 'dual-bus' ? 'is-on' : 'is-off'}`,
    sys.busRedundancy === 'dual-bus' ? 'Dual-Bus' : 'Single-String');
  busBtn.type = 'button'; busBtn.dataset.wbSysCtrl = 'bus-redundancy';
  busBtn.addEventListener('click', () => update({ busRedundancy: sys.busRedundancy === 'dual-bus' ? 'single-string' : 'dual-bus' }));
  rowPower.append(powerSel, busBtn);

  const rowEclss = el('div', 'km-wb-grid2');
  const eclssSel = makeSelect(ECLSS_OPTIONS, sys.eclssMode, v => update({ eclssMode: v as EclssMode }), 'ECLSS Mode');
  eclssSel.dataset.wbSysCtrl = 'eclss-mode';
  const eclssRedBtn = el('button', `km-wb-toggle ${sys.eclssRedundancy === 'redundant' ? 'is-on' : 'is-off'}`,
    sys.eclssRedundancy === 'redundant' ? 'ECLSS Redundant' : 'ECLSS Single');
  eclssRedBtn.type = 'button'; eclssRedBtn.dataset.wbSysCtrl = 'eclss-redundancy';
  eclssRedBtn.addEventListener('click', () => update({ eclssRedundancy: sys.eclssRedundancy === 'redundant' ? 'single' : 'redundant' }));
  rowEclss.append(eclssSel, eclssRedBtn);

  const rowComms = el('div', 'km-wb-grid2');
  const radioSel = makeSelect(RADIO_OPTIONS, sys.radioClass, v => update({ radioClass: v as RadioClass }), 'Radio Class');
  radioSel.dataset.wbSysCtrl = 'radio-class';
  const loopsBtn = el('button', `km-wb-toggle ${sys.coolantLoops === 2 ? 'is-on' : 'is-off'}`,
    sys.coolantLoops === 2 ? '2 Coolant Loops' : '1 Coolant Loop');
  loopsBtn.type = 'button'; loopsBtn.dataset.wbSysCtrl = 'coolant-loops';
  loopsBtn.addEventListener('click', () => update({ coolantLoops: sys.coolantLoops === 2 ? 1 : 2 }));
  rowComms.append(radioSel, loopsBtn);

  const radField = el('div', 'km-wb-field');
  const radLabel = el('label');
  const radVal = el('b', '', `${sys.radiatorAreaM2.toFixed(1)} m²`);
  radLabel.append(el('span', '', 'Radiator Area'), radVal);
  const radInp = el('input');
  Object.assign(radInp, { type: 'range', min: '0.5', max: '10.0', step: '0.5', value: String(sys.radiatorAreaM2) });
  radInp.dataset.wbSysCtrl = 'radiator-area';
  radInp.addEventListener('input', () => {
    const area = Number(radInp.value);
    radVal.textContent = `${area.toFixed(1)} m²`;
    update({ radiatorAreaM2: area });
  });
  radField.append(radLabel, radInp);

  const isQual = sys.qualificationHours >= QUALIFICATION_PROVEN_HOURS;
  const qualBtn = el('button', `km-wb-toggle ${isQual ? 'is-on' : 'is-off'}`,
    isQual ? 'Ground Qual: 24h Qualified' : 'Ground Qual: 0h Prototype');
  qualBtn.type = 'button';
  qualBtn.dataset.wbSysCtrl = 'qualification';
  qualBtn.addEventListener('click', () =>
    update({ qualificationHours: isQual ? 0 : QUALIFICATION_PROVEN_HOURS }));

  ctrlCard.append(rowPower, radField, rowEclss, rowComms, qualBtn);
  container.append(ctrlCard);

  // 3. Launch Escape System (LES) Pad Abort Card
  const lesCard = el('section', 'km-wb-card');
  lesCard.append(el('h3', '', 'Launch Escape System (LES)'));
  const rowLes = el('div', 'km-wb-grid2');
  const abortSel = makeSelect(ABORT_OPTIONS, sys.abortSystem, v => update({ abortSystem: v as AbortSystemKind }), 'Abort System');
  abortSel.dataset.wbSysCtrl = 'abort-system';
  const testBtn = el('button', 'km-wb-les-btn', 'Test Pad LES Abort');
  testBtn.type = 'button'; testBtn.dataset.wbSysAction = 'test-les';
  testBtn.addEventListener('click', () => cb.onTestPadAbort());
  rowLes.append(abortSel, testBtn);
  lesCard.append(rowLes);

  const res = state.lastAbortResult;
  const lesOut = el('div', `km-wb-les-out ${res ? (res.survived ? 'is-good' : 'is-bad') : ''}`.trim());
  lesOut.dataset.wbSys = 'les-result';
  lesOut.textContent = res
    ? `${res.survived ? 'CREW SURVIVED' : res.outcome.toUpperCase()} · Pull-Away ${res.peakPullAwayG.toFixed(1)} g · 2s Clear ${Math.round(res.separationClearance2sM)} m`
    : `Capsule ${Math.round(state.evaluation.totalWetMassKg)} kg · Click Test Pad LES Abort to check separation.`;
  lesCard.append(lesOut);
  container.append(lesCard);
}
