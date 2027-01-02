import type { EngineDesign } from '../../contracts/engine.ts';
import type { ProgramCapabilities } from '../../data/tech.ts';
import {
  evaluateTestStandCapability, TEST_STAND_INSTRUMENTATION, TEST_STAND_INSTRUMENT_LEVELS,
  type TestStandCapabilityEval, type TestStandInstrumentLevel, type TestStandInstrumentSpec,
} from '../../program/factoryAndTooling.ts';
import {
  evaluateEngineArchitecture, GIMBAL_ACTUATOR_KINDS, GIMBAL_ACTUATOR_SPECS,
  IGNITER_KINDS, IGNITER_SPECS, INJECTOR_KINDS, INJECTOR_SPECS,
  REFERENCE_AMBIENT_PRESSURES_PA, SUMMERFIELD_SEPARATION_RATIO,
  type EngineArchitectureProfile, type GimbalActuatorKind, type IgniterKind,
  type InjectorKind, type ReferenceEnvironmentId, type SootLevel,
} from '../../program/propulsionDesign.ts';

export interface TestStandArchitectureSelection {
  readonly injector: InjectorKind;
  readonly igniter: IgniterKind;
  readonly gimbalActuator: GimbalActuatorKind;
  readonly environment: ReferenceEnvironmentId;
}
export interface TestEnvironmentOption {
  readonly id: ReferenceEnvironmentId; readonly shortLabel: string; readonly detail: string; readonly pressurePa: number;
}
export interface TestStandArchitectureViewModel {
  readonly isRocket: boolean; readonly isSolid: boolean;
  readonly selection: TestStandArchitectureSelection;
  readonly instrumentLevel: TestStandInstrumentLevel;
  readonly instrumentSpec: TestStandInstrumentSpec;
  readonly nextInstrumentSpec: TestStandInstrumentSpec | null;
  readonly standCapability: TestStandCapabilityEval;
  readonly availableFunds: number | null; readonly canAffordNextUpgrade: boolean;
  readonly upgradeStatus: string | null;
  readonly ambientPressurePa: number; readonly vacuumCellLocked: boolean;
  readonly profile: EngineArchitectureProfile | null;
}
export interface EvaluateArchitectureViewInput {
  readonly design: EngineDesign; readonly capabilities: ProgramCapabilities;
  readonly selection: TestStandArchitectureSelection; readonly instrumentLevel: TestStandInstrumentLevel;
  readonly availableFunds?: number; readonly upgradeStatus?: string | null;
  readonly throttle?: number; readonly burnSec?: number;
  readonly hasInjectorBaffles?: boolean; readonly qualifiedSeconds?: number;
}
export interface TestStandArchitectureCallbacks {
  readonly onSelectionChange: (selection: TestStandArchitectureSelection, vm: TestStandArchitectureViewModel, hardwareChanged: boolean) => void;
  readonly onInstrumentationChange: (level: TestStandInstrumentLevel) => TestStandInstrumentLevel | boolean | string | void;
}

export const DEFAULT_TEST_STAND_ARCHITECTURE: TestStandArchitectureSelection = {
  injector: 'impinging-plate', igniter: 'ground-torch', gimbalActuator: 'hydraulic-tvc', environment: 'aurelia',
};
export const TEST_ENVIRONMENT_OPTIONS: readonly TestEnvironmentOption[] = [
  { id: 'aurelia', shortLabel: 'Aurelia SL', detail: '1.01 bar', pressurePa: REFERENCE_AMBIENT_PRESSURES_PA.aurelia },
  { id: 'veridis', shortLabel: 'Veridis 2.4 bar', detail: '2.43 bar', pressurePa: REFERENCE_AMBIENT_PRESSURES_PA.veridis },
  { id: 'kestrel', shortLabel: 'Kestrel 0.036 bar', detail: '3.6 kPa', pressurePa: REFERENCE_AMBIENT_PRESSURES_PA.kestrel },
  { id: 'vacuum', shortLabel: 'Vacuum Cell', detail: '0 Pa', pressurePa: REFERENCE_AMBIENT_PRESSURES_PA.vacuum },
];

const INJECTOR_SHORT: Readonly<Record<InjectorKind, string>> = {
  'impinging-plate': `Impinging ${Math.round(INJECTOR_SPECS['impinging-plate'].minThrottle * 100)}%`,
  'coaxial-swirl': `Coaxial Swirl ${Math.round(INJECTOR_SPECS['coaxial-swirl'].minThrottle * 100)}%`,
  pintle: `Pintle ${Math.round(INJECTOR_SPECS.pintle.minThrottle * 100)}%`,
};
const IGNITER_SHORT: Readonly<Record<IgniterKind, string>> = {
  'ground-torch': `Ground ${IGNITER_SPECS['ground-torch'].restarts}`,
  pyrotechnic: `Pyro ${IGNITER_SPECS.pyrotechnic.restarts}`,
  'hypergolic-teateb': `TEA-TEB ${IGNITER_SPECS['hypergolic-teateb'].restarts}`,
  'spark-torch': 'Spark ∞',
};
const GIMBAL_SHORT: Readonly<Record<GimbalActuatorKind, string>> = {
  fixed: 'Fixed', 'hydraulic-tvc': 'Hydraulic', 'electromechanical-tvc': 'Electromech',
};
const STAND_LEVEL_SHORT: Readonly<Record<TestStandInstrumentLevel, string>> = {
  1: 'Lv 1 Bunker', 2: 'Lv 2 10 kHz DAQ', 3: 'Lv 3 Vacuum Cell',
};
const SOOT_TONE: Readonly<Record<SootLevel, 'normal' | 'caution' | 'critical'>> = {
  none: 'normal', trace: 'normal', low: 'normal', heavy: 'caution', slag: 'critical',
};

const esc = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const fmtFunds = (n: number) => (n >= 1_000_000 ? `$${(n / 1_000_000).toFixed(2)}M` : `$${Math.round(n / 1_000)}k`);

export function evaluateTestStandArchitectureView(input: EvaluateArchitectureViewInput): TestStandArchitectureViewModel {
  const { design, capabilities, selection, instrumentLevel } = input;
  const ambientPressurePa = REFERENCE_AMBIENT_PRESSURES_PA[selection.environment];
  const instrumentSpec = TEST_STAND_INSTRUMENTATION[instrumentLevel];
  const nextLevel = instrumentLevel === 1 ? 2 : instrumentLevel === 2 ? 3 : null;
  const nextInstrumentSpec = nextLevel ? TEST_STAND_INSTRUMENTATION[nextLevel] : null;
  const standCapability = evaluateTestStandCapability(instrumentLevel, Math.max(0, input.burnSec ?? 30));
  const availableFunds = input.availableFunds !== undefined && Number.isFinite(input.availableFunds)
    ? input.availableFunds : null;
  const canAffordNextUpgrade = nextInstrumentSpec !== null
    && (availableFunds === null || availableFunds >= nextInstrumentSpec.upgradeCostFunds);
  const upgradeStatus = input.upgradeStatus ?? null;
  const vacuumCellLocked = design.kind === 'rocket'
    && selection.environment === 'vacuum'
    && !standCapability.vacuumCellEnabled;

  if (design.kind !== 'rocket') {
    return {
      isRocket: false, isSolid: false, selection, instrumentLevel, instrumentSpec, nextInstrumentSpec,
      standCapability, availableFunds, canAffordNextUpgrade, upgradeStatus,
      ambientPressurePa, vacuumCellLocked, profile: null,
    };
  }
  const profile = evaluateEngineArchitecture({ ...design, gimbalDeg: undefined }, {
    injector: selection.injector, igniter: selection.igniter, gimbalActuator: selection.gimbalActuator,
    hasInjectorBaffles: input.hasInjectorBaffles, ambientPressurePa,
    throttle: Math.max(0.05, Math.min(1, input.throttle ?? 1)),
    capabilities, qualifiedSeconds: input.qualifiedSeconds ?? 0,
  });
  return {
    isRocket: true, isSolid: design.cycle === 'solid', selection, instrumentLevel, instrumentSpec,
    nextInstrumentSpec, standCapability, availableFunds, canAffordNextUpgrade, upgradeStatus,
    ambientPressurePa, vacuumCellLocked, profile,
  };
}

export function renderTestStandArchitectureHtml(vm: TestStandArchitectureViewModel, lockedControls = false): string {
  const dis = lockedControls ? ' disabled' : '';
  const standTiers = TEST_STAND_INSTRUMENT_LEVELS.map(lvl =>
    `<span class="ts-arch-tier" data-stand-tier="${lvl}" data-active="${vm.instrumentLevel === lvl}" data-unlocked="${vm.instrumentLevel >= lvl}">${STAND_LEVEL_SHORT[lvl]}</span>`,
  ).join('');
  const upgradeDisabled = lockedControls || !vm.canAffordNextUpgrade ? ' disabled' : '';
  const upgradeBtn = vm.nextInstrumentSpec
    ? `<button type="button" class="ts-arch-upgrade" data-stand-upgrade="${vm.nextInstrumentSpec.level}"${upgradeDisabled}>Upgrade → ${STAND_LEVEL_SHORT[vm.nextInstrumentSpec.level]} (${fmtFunds(vm.nextInstrumentSpec.upgradeCostFunds)})</button>`
    : '<span class="ts-arch-maxed">MAX INSTRUMENTATION ✓</span>';
  const statusMsg = vm.upgradeStatus
    ?? (vm.nextInstrumentSpec && !vm.canAffordNextUpgrade && vm.availableFunds !== null
      ? `Insufficient funds: need ${fmtFunds(vm.nextInstrumentSpec.upgradeCostFunds)} (have ${fmtFunds(vm.availableFunds)}).`
      : null);
  const statusHtml = statusMsg
    ? `<div class="ts-arch-warn" data-stand-status data-tone="caution">${esc(statusMsg)}</div>`
    : '';
  const standBadges = [
    `${vm.standCapability.faultDiscoverySpeedMultiplier.toFixed(1)}× DAQ`,
    `${vm.standCapability.effectiveFaultDiscoveryBurnSec.toFixed(0)}s eff.`,
    vm.standCapability.acousticFftEnabled ? '10 kHz FFT' : `${vm.standCapability.firesToIsolateComplexFault} fires/fault`,
    vm.standCapability.vacuumCellEnabled ? 'Vac Cell Ready' : 'SL Only',
  ].map(b => `<span class="ts-arch-pill">${esc(b)}</span>`).join('');

  const standHtml = `<div class="ts-arch-block" data-stand-block>
    <div class="ts-arch-head"><span>Test Stand Instrumentation</span><strong>Lv ${vm.instrumentLevel}</strong></div>
    <div class="ts-arch-seg ts-arch-seg-3">${standTiers}</div>
    <div class="ts-arch-meta">${esc(vm.instrumentSpec.name)}</div>
    <div class="ts-arch-pills">${standBadges}</div>
    <div class="ts-arch-upgrade-row">${upgradeBtn}</div>
    ${statusHtml}
  </div>`;

  if (!vm.isRocket || !vm.profile) {
    return `${standHtml}<div class="ts-arch-note">Rocket injector, igniter, and nozzle separation controls appear for rocket engines.</div>`;
  }

  const p = vm.profile;
  const sep = p.nozzleSeparation;
  const injBtns = INJECTOR_KINDS.map(k =>
    `<button type="button" data-arch-injector="${k}" aria-pressed="${vm.selection.injector === k}"${dis || vm.isSolid ? ' disabled' : ''}>${INJECTOR_SHORT[k]}</button>`,
  ).join('');
  const ignBtns = IGNITER_KINDS.map(k =>
    `<button type="button" data-arch-igniter="${k}" aria-pressed="${vm.selection.igniter === k}"${dis || vm.isSolid ? ' disabled' : ''}>${IGNITER_SHORT[k]}</button>`,
  ).join('');
  const gimBtns = GIMBAL_ACTUATOR_KINDS.map(k =>
    `<button type="button" data-arch-gimbal="${k}" aria-pressed="${vm.selection.gimbalActuator === k}"${dis}>${GIMBAL_SHORT[k]}</button>`,
  ).join('');
  const envBtns = TEST_ENVIRONMENT_OPTIONS.map(e =>
    `<button type="button" data-arch-env="${e.id}" aria-pressed="${vm.selection.environment === e.id}"${dis}>${e.shortLabel}</button>`,
  ).join('');

  const restartsText = p.restarts >= 99 ? '∞' : String(p.restarts);
  const sepTone = sep.separated ? 'critical' : sep.regime === 'over-expanded' ? 'caution' : 'normal';
  const ratioStr = Number.isFinite(sep.pressureRatio) ? `Pe/Pa ${sep.pressureRatio.toFixed(2)}` : 'Vacuum';
  const sepText = sep.separated ? `SEPARATED (${ratioStr})` : `${sep.regime.toUpperCase()} (${ratioStr})`;
  const sootText = `${p.refurbishment.sootLevel.toUpperCase()} · ${(p.refurbishment.wearPerFlight * 100).toFixed(1)}%/flt`;
  const alerts: string[] = [];
  if (sep.separated && sep.warning) alerts.push(`<div class="ts-arch-warn" data-tone="critical">${esc(sep.warning)}</div>`);
  if (vm.vacuumCellLocked) alerts.push('<div class="ts-arch-warn" data-tone="caution">Vacuum Cell preview active — upgrade stand to Lv 3 Vacuum Cell to qualify vacuum bells.</div>');

  return `<div class="ts-arch-block" data-propulsion-arch>
    <div class="ts-arch-head"><span>Propulsion Architecture</span><strong>+${p.dryMassDeltaKg.toFixed(1)} kg · ${p.totalPowerBusWatts} W</strong></div>
    <div class="ts-arch-subhead"><span>Injector</span><small>${esc(INJECTOR_SPECS[vm.selection.injector].label)}</small></div>
    <div class="ts-arch-seg ts-arch-seg-3">${injBtns}</div>
    <div class="ts-arch-subhead"><span>Igniter</span><small>${esc(IGNITER_SPECS[vm.selection.igniter].label)}${p.requiresUllageSettling ? ' · Ullage' : ''}</small></div>
    <div class="ts-arch-seg ts-arch-seg-2">${ignBtns}</div>
    <div class="ts-arch-subhead"><span>TVC Gimbal</span><small>${esc(GIMBAL_ACTUATOR_SPECS[vm.selection.gimbalActuator].label)} (${p.gimbalDeg}°)</small></div>
    <div class="ts-arch-seg ts-arch-seg-3">${gimBtns}</div>
    <div class="ts-arch-subhead"><span>Test Environment</span><small>${(vm.ambientPressurePa / 1000).toFixed(1)} kPa · limit ≥${SUMMERFIELD_SEPARATION_RATIO}</small></div>
    <div class="ts-arch-seg ts-arch-seg-2">${envBtns}</div>
    <div class="ts-arch-readouts">
      <div class="ts-arch-stat"><span>Min Throttle</span><strong data-tone="${p.minThrottle <= 0.25 ? 'normal' : 'ink'}">${Math.round(p.minThrottle * 100)}%</strong></div>
      <div class="ts-arch-stat"><span>Restarts</span><strong>${restartsText}${p.requiresUllageSettling ? ' (Ullage)' : ''}</strong></div>
      <div class="ts-arch-stat ts-arch-span2"><span>Summerfield Flow</span><strong data-tone="${sepTone}">${esc(sepText)}</strong></div>
      <div class="ts-arch-stat ts-arch-span2"><span>Soot / Refurb Wear</span><strong data-tone="${SOOT_TONE[p.refurbishment.sootLevel]}">${esc(sootText)} · ${p.refurbishment.turnaroundHours}h (${p.refurbishment.flightsBeforeOverhaul} flts)</strong></div>
    </div>
    ${alerts.join('')}
  </div>${standHtml}`;
}

export class TestStandArchitecturePanel {
  private selection: TestStandArchitectureSelection = { ...DEFAULT_TEST_STAND_ARCHITECTURE };
  private lastInput: Omit<EvaluateArchitectureViewInput, 'selection'> | null = null;
  private lastVm: TestStandArchitectureViewModel | null = null;
  private lastRenderKey = '';
  private firing = false;
  private upgradeStatus: string | null = null;

  constructor(
    private readonly hostEl: HTMLElement,
    private readonly cb: TestStandArchitectureCallbacks,
    initialSelection?: Partial<TestStandArchitectureSelection>,
  ) {
    if (initialSelection) this.selection = { ...DEFAULT_TEST_STAND_ARCHITECTURE, ...initialSelection };
    this.hostEl.addEventListener('click', (event) => this.handleClick(event));
  }

  getSelection(): TestStandArchitectureSelection { return this.selection; }
  getViewModel(): TestStandArchitectureViewModel | null { return this.lastVm; }

  update(input: Omit<EvaluateArchitectureViewInput, 'selection'>, firing = false): TestStandArchitectureViewModel {
    this.lastInput = input;
    this.firing = firing;
    const vm = evaluateTestStandArchitectureView({
      ...input,
      selection: this.selection,
      upgradeStatus: input.upgradeStatus !== undefined ? input.upgradeStatus : this.upgradeStatus,
    });
    this.lastVm = vm;
    const p = vm.profile;
    const key = [
      vm.isRocket, vm.isSolid, firing, vm.instrumentLevel, Math.round(input.burnSec ?? 30),
      vm.availableFunds ?? 'na', vm.canAffordNextUpgrade, vm.upgradeStatus ?? '',
      this.selection.injector, this.selection.igniter, this.selection.gimbalActuator, this.selection.environment,
      p ? `${p.minThrottle}|${p.restarts}|${p.gimbalDeg}|${p.dryMassDeltaKg}|${p.nozzleSeparation.pressureRatio.toFixed(2)}|${p.nozzleSeparation.separated}|${p.refurbishment.sootLevel}|${p.refurbishment.turnaroundHours}` : 'jet',
    ].join('#');
    if (key !== this.lastRenderKey) {
      this.lastRenderKey = key;
      this.hostEl.innerHTML = renderTestStandArchitectureHtml(vm, firing);
    }
    return vm;
  }

  private handleClick(event: Event): void {
    const btn = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>('button');
    if (!btn || btn.disabled) return;
    const standTarget = btn.dataset.standUpgrade;
    if (standTarget) {
      const level = Number(standTarget) as TestStandInstrumentLevel;
      if (level === 2 || level === 3) {
        const res = this.cb.onInstrumentationChange(level);
        if (res === false || typeof res === 'string') {
          this.upgradeStatus = typeof res === 'string' && res.trim()
            ? res : `Unable to upgrade to Test Stand Lv ${level}: insufficient funds.`;
        } else {
          this.upgradeStatus = null;
        }
        if (this.lastInput) this.update(this.lastInput, this.firing);
      }
      return;
    }
    let next: TestStandArchitectureSelection | null = null;
    let hardwareChanged = false;
    if (btn.dataset.archInjector && !this.firing) {
      next = { ...this.selection, injector: btn.dataset.archInjector as InjectorKind };
      hardwareChanged = next.injector !== this.selection.injector;
    } else if (btn.dataset.archIgniter && !this.firing) {
      next = { ...this.selection, igniter: btn.dataset.archIgniter as IgniterKind };
      hardwareChanged = next.igniter !== this.selection.igniter;
    } else if (btn.dataset.archGimbal && !this.firing) {
      next = { ...this.selection, gimbalActuator: btn.dataset.archGimbal as GimbalActuatorKind };
      hardwareChanged = next.gimbalActuator !== this.selection.gimbalActuator;
    } else if (btn.dataset.archEnv && !this.firing) {
      next = { ...this.selection, environment: btn.dataset.archEnv as ReferenceEnvironmentId };
    }
    if (!next || !this.lastInput) return;
    this.selection = next;
    const vm = this.update(this.lastInput, this.firing);
    this.cb.onSelectionChange(next, vm, hardwareChanged);
  }
}
