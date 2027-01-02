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
import {
  deriveRailBase,
  sanitizeWorkbenchSpec,
  syncSpecFromSlots,
  type WorkbenchDesign,
  type WorkbenchDesignEvaluation,
  type WorkbenchSystemsConfig,
} from './workbenchModel.ts';

export interface WorkbenchSystemsPanelState {
  readonly design: WorkbenchDesign;
  readonly evaluation: WorkbenchDesignEvaluation;
  readonly capabilities: ProgramCapabilities;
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
const CREWED_ECLSS_OPTIONS: readonly [EclssMode, string][] = [
  ['lioh-open', 'ECLSS: LiOH Open'], ['regenerative-closed', 'ECLSS: Regen Closed'],
];
const UNCREWED_ECLSS_OPTIONS: readonly [EclssMode, string][] = [
  ['none', 'ECLSS: Uncrewed'],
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

/** Single-source-of-truth derivation & evaluation backed directly by WorkbenchDesign + spacecraftSystems.ts. */
export function computeWorkbenchSystems(
  design: WorkbenchDesign,
  capabilities: ProgramCapabilities,
): ComputedWorkbenchSystems {
  const { design: sysDesign, workbench } = deriveSpacecraftSystemsFromWorkbench(
    design.spec,
    capabilities,
    { buses: design.buses, ...(design.systems ? { systems: design.systems } : {}) },
  );
  const evaluation = evaluateSpacecraftSystems(sysDesign, {}, workbench);
  return { design: sysDesign, evaluation };
}

/** Routes shared Tab 4 controls to WorkbenchDesign.buses/spec and persists new fields on WorkbenchDesign.systems. */
export function applyWorkbenchSystemsPatch(
  design: WorkbenchDesign,
  patch: Partial<SpacecraftSystemsDesign>,
): WorkbenchDesign {
  const buses = {
    ...design.buses,
    ...(patch.busRedundancy !== undefined ? { powerRedundant: patch.busRedundancy === 'dual-bus' } : {}),
    ...(patch.coolantLoops !== undefined ? { coolantLoop: patch.coolantLoops >= 2 } : {}),
  };

  let spec = design.spec;
  let specChanged = false;
  if (patch.eclssMode === 'lioh-open' && spec.eclss !== 'expendable') {
    spec = sanitizeWorkbenchSpec({ ...spec, eclss: 'expendable' });
    specChanged = true;
  } else if (patch.eclssMode === 'regenerative-closed' && spec.eclss !== 'regenerative') {
    spec = sanitizeWorkbenchSpec({ ...spec, eclss: 'regenerative' });
    specChanged = true;
  }

  const nextSystems: Partial<WorkbenchSystemsConfig> = {
    ...design.systems,
    ...(patch.powerSource !== undefined ? { powerSource: patch.powerSource } : {}),
    ...(patch.radiatorAreaM2 !== undefined ? { radiatorAreaM2: patch.radiatorAreaM2 } : {}),
    ...(patch.radioClass !== undefined ? { radioClass: patch.radioClass } : {}),
    ...(patch.abortSystem !== undefined ? { abortSystem: patch.abortSystem } : {}),
    ...(patch.eclssRedundancy !== undefined ? { eclssRedundancy: patch.eclssRedundancy } : {}),
    ...(patch.qualificationHours !== undefined ? { qualificationHours: patch.qualificationHours } : {}),
  };

  const updated: WorkbenchDesign = {
    ...design,
    spec,
    buses,
    ...(Object.keys(nextSystems).length > 0 ? { systems: nextSystems } : {}),
  };
  return specChanged ? syncSpecFromSlots({ ...updated, railBase: deriveRailBase(spec, design.slots) }) : updated;
}

/** Evaluates pad launch escape dynamics directly from current capsule wet mass & abort hardware. */
export function runWorkbenchPadAbortTest(
  abortSystem: AbortSystemKind,
  capsuleMassKg: number,
): LaunchEscapeResult {
  return evaluateLaunchEscape({
    abortSystem,
    capsuleMassKg,
    boosterAccelG: 0,
    dynamicPressureKpa: 0,
    altitudeM: 0,
  });
}

/** Updates only the live Tab 4 reliability + 4-metric readout card in place without touching controls. */
export function updateWorkbenchSystemsReadout(
  readoutHost: HTMLElement,
  state: WorkbenchSystemsPanelState,
): void {
  const { evaluation: ev } = computeWorkbenchSystems(state.design, state.capabilities);
  const { power, thermal, eclss, comms, reliabilityVerdict: rel } = ev;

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
  readoutHost.replaceChildren(summaryCard);
}

/** Renders Tab 4 ("4. Systems & ECLSS") with separated live readout and interactive controls containers. */
export function renderWorkbenchSystemsTab(
  container: HTMLElement,
  state: WorkbenchSystemsPanelState,
  cb: WorkbenchSystemsPanelCallbacks,
): HTMLDivElement {
  const { design: sys } = computeWorkbenchSystems(state.design, state.capabilities);

  // 1. Live Readout Container (updated in place while dragging range sliders)
  const readoutHost = el('div', 'km-wb-sys-readout');
  readoutHost.dataset.wbSysReadout = 'live';
  updateWorkbenchSystemsReadout(readoutHost, state);

  // 2. Interactive Controls Container (never torn down while dragging a focused slider)
  const controlsHost = el('div', 'km-wb-sys-controls');
  controlsHost.dataset.wbSysControls = 'live';

  const ctrlCard = el('section', 'km-wb-card');
  ctrlCard.append(el('h3', '', 'Power · Thermal · ECLSS · Comms'));

  const rowPower = el('div', 'km-wb-grid2');
  const powerSel = makeSelect(POWER_OPTIONS, sys.powerSource, v => cb.onUpdateSystems({ powerSource: v as PowerSourceKind }), 'Power Source');
  powerSel.dataset.wbSysCtrl = 'power-source';
  const busBtn = el('button', `km-wb-toggle ${sys.busRedundancy === 'dual-bus' ? 'is-on' : 'is-off'}`,
    sys.busRedundancy === 'dual-bus' ? 'Dual-Bus' : 'Single-String');
  busBtn.type = 'button'; busBtn.dataset.wbSysCtrl = 'bus-redundancy';
  busBtn.addEventListener('click', () => cb.onUpdateSystems({ busRedundancy: sys.busRedundancy === 'dual-bus' ? 'single-string' : 'dual-bus' }));
  rowPower.append(powerSel, busBtn);

  const rowEclss = el('div', 'km-wb-grid2');
  const crewed = state.design.spec.seats > 0;
  const eclssSel = makeSelect(
    crewed ? CREWED_ECLSS_OPTIONS : UNCREWED_ECLSS_OPTIONS,
    sys.eclssMode,
    v => cb.onUpdateSystems({ eclssMode: v as EclssMode }),
    'ECLSS Mode',
  );
  eclssSel.disabled = !crewed;
  eclssSel.dataset.wbSysCtrl = 'eclss-mode';
  const eclssRedBtn = el('button', `km-wb-toggle ${sys.eclssRedundancy === 'redundant' ? 'is-on' : 'is-off'}`,
    sys.eclssRedundancy === 'redundant' ? 'ECLSS Redundant' : 'ECLSS Single');
  eclssRedBtn.type = 'button'; eclssRedBtn.dataset.wbSysCtrl = 'eclss-redundancy';
  eclssRedBtn.addEventListener('click', () => cb.onUpdateSystems({ eclssRedundancy: sys.eclssRedundancy === 'redundant' ? 'single' : 'redundant' }));
  rowEclss.append(eclssSel, eclssRedBtn);

  const rowComms = el('div', 'km-wb-grid2');
  const radioSel = makeSelect(RADIO_OPTIONS, sys.radioClass, v => cb.onUpdateSystems({ radioClass: v as RadioClass }), 'Radio Class');
  radioSel.dataset.wbSysCtrl = 'radio-class';
  const loopsBtn = el('button', `km-wb-toggle ${sys.coolantLoops === 2 ? 'is-on' : 'is-off'}`,
    sys.coolantLoops === 2 ? '2 Coolant Loops' : '1 Coolant Loop');
  loopsBtn.type = 'button'; loopsBtn.dataset.wbSysCtrl = 'coolant-loops';
  loopsBtn.addEventListener('click', () => cb.onUpdateSystems({ coolantLoops: sys.coolantLoops === 2 ? 1 : 2 }));
  rowComms.append(radioSel, loopsBtn);

  const radField = el('div', 'km-wb-field');
  const radLabel = el('label');
  const radVal = el('b', '', `${sys.radiatorAreaM2.toFixed(1)} m²`);
  radLabel.append(el('span', '', 'Radiator Area'), radVal);
  const radInp = el('input');
  Object.assign(radInp, { type: 'range', min: '0.2', max: '10.0', step: '0.1', value: String(sys.radiatorAreaM2) });
  radInp.dataset.wbSysCtrl = 'radiator-area';
  radInp.addEventListener('input', () => {
    const area = Number(radInp.value);
    radVal.textContent = `${area.toFixed(1)} m²`;
    cb.onUpdateSystems({ radiatorAreaM2: area });
  });
  radField.append(radLabel, radInp);

  const isQual = sys.qualificationHours >= QUALIFICATION_PROVEN_HOURS;
  const qualBtn = el('button', `km-wb-toggle ${isQual ? 'is-on' : 'is-off'}`,
    isQual ? 'Ground Qual: 24h Qualified' : 'Ground Qual: 0h Prototype');
  qualBtn.type = 'button';
  qualBtn.dataset.wbSysCtrl = 'qualification';
  qualBtn.addEventListener('click', () =>
    cb.onUpdateSystems({ qualificationHours: isQual ? 0 : QUALIFICATION_PROVEN_HOURS }));

  ctrlCard.append(rowPower, radField, rowEclss, rowComms, qualBtn);
  controlsHost.append(ctrlCard);

  // 3. Launch Escape System (LES) Pad Abort Card
  const lesCard = el('section', 'km-wb-card');
  lesCard.append(el('h3', '', 'Launch Escape System (LES)'));
  const rowLes = el('div', 'km-wb-grid2');
  const abortSel = makeSelect(ABORT_OPTIONS, sys.abortSystem, v => cb.onUpdateSystems({ abortSystem: v as AbortSystemKind }), 'Abort System');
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
  controlsHost.append(lesCard);

  container.append(readoutHost, controlsHost);
  return readoutHost;
}
