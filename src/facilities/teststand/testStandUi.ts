import type { EngineAnalysis, EngineDesign, LiquidPropellantId } from '../../contracts/engine.ts';
import type { TechDisciplineId } from '../../contracts/program.ts';
import type { SceneId, TimeOfDay } from '../../contracts/scenes.ts';
import type { ProgramCapabilities } from '../../data/tech.ts';
import type { TestStandInstrumentLevel } from '../../program/factoryAndTooling.ts';
import type { EngineFaultState, EngineMaturity, HardwareFaultId } from '../../program/hardwareFaults.ts';
import { GIMBAL_ACTUATOR_SPECS, IGNITER_SPECS, INJECTOR_SPECS } from '../../program/propulsionDesign.ts';
import {
  TestStandArchitecturePanel,
  type TestStandArchitectureSelection,
  type TestStandArchitectureViewModel,
} from './testStandArchitectureUi.ts';
import { TestStandStripCharts } from './testStandCharts.ts';
import { DEFAULT_JET_DESIGN, DEFAULT_ROCKET_DESIGN } from './testStandConfig.ts';
import { renderJetFields, renderRocketFields, renderSpecGrid } from './testStandDeck.ts';
import { TestStandFaultPanel } from './testStandFaultUi.ts';
import type { TestStandRunnerSnapshot } from './testStandRunner.ts';
import './testStand.css';

export interface TestStandBannerData {
  readonly tone: 'completed' | 'aborted' | 'failed';
  readonly title: string;
  readonly detail: string;
  readonly mastery: Readonly<Partial<Record<TechDisciplineId, number>>>;
  readonly burnSec: number;
}

export interface TestStandUiCallbacks {
  readonly onDesignChange: (design: EngineDesign, name: string) => void;
  readonly onNameChange: (name: string) => void;
  readonly onIgnite: () => void;
  readonly onAbort: () => void;
  readonly onThrottle: (throttle01: number) => void;
  readonly onToggleSpeed: () => void;
  readonly onCertify: () => void;
  readonly onApplyFaultFix?: (faultId: HardwareFaultId) => void;
  readonly onArchitectureChange?: (selection: TestStandArchitectureSelection, vm: TestStandArchitectureViewModel) => void;
  readonly onInstrumentationChange?: (level: TestStandInstrumentLevel) => TestStandInstrumentLevel | boolean | string | void;
  readonly getFunds?: () => number;
  readonly onToggleMute: () => boolean;
  readonly onNavigate?: (scene: SceneId) => void;
}

const NAV_ITEMS: readonly [string, SceneId][] = [
  ['Space Center', 'spacecenter'], ['Test Stand', 'teststand'], ['Hangar / VAB', 'vab'],
  ['Engineering Lab', 'lab'], ['Launchpad', 'flight'],
];

const STATE_LABELS: Readonly<Record<TestStandRunnerSnapshot['state'], string>> = {
  idle: 'STANDBY', igniting: 'IGNITION RAMP', firing: 'FIRING',
  aborted: 'ABORTED · SAFE', completed: 'BURN COMPLETE', failed: 'ANOMALY',
};

function escapeHtml(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

export class TestStandUi {
  readonly root: HTMLElement;
  private readonly charts = new TestStandStripCharts();
  private readonly deckBody: HTMLElement; private readonly specsEl: HTMLElement; private readonly lockNoteEl: HTMLElement;
  private readonly nameInput: HTMLInputElement; private readonly rocketBtn: HTMLButtonElement; private readonly jetBtn: HTMLButtonElement;
  private readonly lampEl: HTMLElement; private readonly clockEl: HTMLElement;
  private readonly throttleInput: HTMLInputElement; private readonly throttleVal: HTMLElement;
  private readonly igniteBtn: HTMLButtonElement; private readonly abortBtn: HTMLButtonElement;
  private readonly speedBtn: HTMLButtonElement; private readonly certifyBtn: HTMLButtonElement;
  private readonly certifiedPill: HTMLElement; private readonly bannerEl: HTMLElement; private readonly muteBtn: HTMLButtonElement;
  private readonly faultPanel: TestStandFaultPanel; private readonly archPanel: TestStandArchitecturePanel;

  private design: EngineDesign;
  private lastRocket: Extract<EngineDesign, { kind: 'rocket' }> = DEFAULT_ROCKET_DESIGN;
  private lastJet: Extract<EngineDesign, { kind: 'jet' }> = DEFAULT_JET_DESIGN;
  private lastLiquidProp: LiquidPropellantId = 'alcohol-lox';
  private engineName: string;
  private canCertify = false; private alreadyCertified = false; private firing = false; private unlocked = true;
  private throttle01 = 1; private targetBurnSec = 30;
  private instrumentLevel: TestStandInstrumentLevel;
  private hasInjectorBaffles = false;
  private lastActiveFaults: readonly EngineFaultState[] = [];

  constructor(
    container: HTMLElement,
    time: TimeOfDay,
    private capabilities: ProgramCapabilities,
    initialDesign: EngineDesign,
    initialName: string,
    certifiedCount: number,
    private readonly cb: TestStandUiCallbacks,
    initialInstrumentLevel: TestStandInstrumentLevel = 1,
  ) {
    this.instrumentLevel = initialInstrumentLevel;
    this.design = initialDesign;
    if (initialDesign.kind === 'rocket') {
      this.lastRocket = initialDesign;
      if (initialDesign.cycle !== 'solid') this.lastLiquidProp = initialDesign.propellant;
    } else {
      this.lastJet = initialDesign;
    }
    this.engineName = initialName;

    this.root = document.createElement('div');
    this.root.className = 'ts-shell';
    const navHtml = NAV_ITEMS.map(([label, scene]) =>
      `<a href="?scene=${scene}&time=${time}" data-scene="${scene}"${scene === 'teststand' ? ' aria-current="page"' : ''}>${label}</a>`,
    ).join('');

    this.root.innerHTML = `
      <header class="ts-topbar">
        <div class="ts-panel ts-brand">
          <span class="ts-brand-tag">Static Test Stand · Bay 01</span>
          <span class="ts-pill" data-certified-pill>Certified: ${certifiedCount}</span>
        </div>
        <nav class="ts-panel ts-nav">${navHtml}<button type="button" data-mute>Sound On</button></nav>
      </header>
      <aside class="ts-panel ts-deck">
        <div class="ts-deck-title"><span>Engine Architect</span><span data-kind-tag>ROCKET</span></div>
        <input class="ts-name-input" type="text" maxlength="36" aria-label="Engine Name" value="${escapeHtml(initialName)}">
        <div class="ts-seg">
          <button type="button" data-kind="rocket">ROCKET</button>
          <button type="button" data-kind="jet">JET</button>
        </div>
        <div class="ts-deck-fields"></div>
        <div class="ts-arch-panel" data-arch-panel></div>
        <div class="ts-lock-note" hidden></div>
        <div class="ts-maturity" data-maturity-badge></div>
        <div class="ts-specs"></div>
      </aside>
      <section class="ts-console-wrap">
        <div class="ts-panel ts-fault-alert" data-fault-alert hidden></div>
        <div class="ts-fault-cards" data-fault-cards hidden></div>
        <div class="ts-panel ts-banner" hidden></div>
        <div class="ts-panel ts-console">
          <div class="ts-console-top">
            <div class="ts-status-row">
              <span class="ts-lamp" data-state="idle">STANDBY</span>
              <span class="ts-clock">T+ 00.0 / 30.0 s</span>
            </div>
            <div class="ts-status-row">
              <button type="button" class="ts-btn ts-btn-speed" aria-pressed="false" data-speed>1x SPEED</button>
              <button type="button" class="ts-btn ts-btn-certify" disabled data-certify>CERTIFY ENGINE</button>
            </div>
          </div>
          <div data-charts-slot></div>
          <div class="ts-controls">
            <div class="ts-throttle">
              <div class="ts-field-head"><span>THROTTLE</span><strong data-throttle-val>100%</strong></div>
              <input type="range" min="0" max="100" step="1" value="100" aria-label="Throttle" data-throttle>
            </div>
            <button type="button" class="ts-btn ts-btn-ignite" data-ignite>IGNITE</button>
            <button type="button" class="ts-btn ts-btn-abort" data-abort data-armed="false">ABORT / CUTOFF</button>
          </div>
        </div>
      </section>`;

    const q = <T extends HTMLElement>(sel: string) => this.root.querySelector<T>(sel)!;
    q('[data-charts-slot]').replaceWith(this.charts.element);
    this.deckBody = q('.ts-deck-fields'); this.specsEl = q('.ts-specs'); this.lockNoteEl = q('.ts-lock-note');
    this.nameInput = q<HTMLInputElement>('.ts-name-input');
    this.rocketBtn = q<HTMLButtonElement>('[data-kind="rocket"]'); this.jetBtn = q<HTMLButtonElement>('[data-kind="jet"]');
    this.lampEl = q('.ts-lamp'); this.clockEl = q('.ts-clock');
    this.throttleInput = q<HTMLInputElement>('[data-throttle]'); this.throttleVal = q('[data-throttle-val]');
    this.igniteBtn = q<HTMLButtonElement>('[data-ignite]'); this.abortBtn = q<HTMLButtonElement>('[data-abort]');
    this.speedBtn = q<HTMLButtonElement>('[data-speed]'); this.certifyBtn = q<HTMLButtonElement>('[data-certify]');
    this.certifiedPill = q('[data-certified-pill]'); this.bannerEl = q('.ts-banner'); this.muteBtn = q<HTMLButtonElement>('[data-mute]');
    this.faultPanel = new TestStandFaultPanel(
      q('[data-maturity-badge]'), q('[data-fault-alert]'), q('[data-fault-cards]'),
      (faultId) => this.cb.onApplyFaultFix?.(faultId),
    );
    this.archPanel = new TestStandArchitecturePanel(q('[data-arch-panel]'), {
        onSelectionChange: (selection, vm, hardwareChanged) => {
          if (hardwareChanged && vm.profile) {
            this.design = vm.profile.effectiveDesign;
            this.lastRocket = vm.profile.effectiveDesign;
            this.cb.onDesignChange(this.design, this.engineName);
          }
          this.syncLockAndIgnite();
          this.cb.onArchitectureChange?.(selection, vm);
        },
        onInstrumentationChange: (level) => {
          if (this.cb.onInstrumentationChange) return this.cb.onInstrumentationChange(level);
          this.setInstrumentationLevel(level);
          return level;
        },
    });

    this.bindStaticEvents();
    this.rebuildDeckControls();
    this.syncArchitecture();
    container.append(this.root);
  }

  private bindStaticEvents(): void {
    this.root.querySelectorAll<HTMLAnchorElement>('.ts-nav a').forEach(link => {
      link.addEventListener('click', e => {
        const scene = link.dataset.scene as SceneId | undefined;
        if (scene && this.cb.onNavigate) {
          e.preventDefault();
          this.cb.onNavigate(scene);
        }
      });
    });
    this.muteBtn.addEventListener('click', () => {
      this.muteBtn.textContent = this.cb.onToggleMute() ? 'Sound Off' : 'Sound On';
    });
    this.nameInput.addEventListener('input', () => {
      this.engineName = this.nameInput.value.trim() || 'Test Engine';
      this.cb.onNameChange(this.engineName);
    });
    this.rocketBtn.addEventListener('click', () => this.switchKind('rocket'));
    this.jetBtn.addEventListener('click', () => this.switchKind('jet'));
    this.throttleInput.addEventListener('input', () => {
      const pct = Number(this.throttleInput.value);
      this.throttleVal.textContent = `${pct}%`;
      this.throttle01 = pct / 100;
      this.cb.onThrottle(this.throttle01);
      this.syncArchitecture();
    });
    this.igniteBtn.addEventListener('click', () => this.cb.onIgnite());
    this.abortBtn.addEventListener('click', () => this.cb.onAbort());
    this.speedBtn.addEventListener('click', () => this.cb.onToggleSpeed());
    this.certifyBtn.addEventListener('click', () => this.cb.onCertify());
  }

  private switchKind(kind: 'rocket' | 'jet'): void {
    if (this.design.kind === kind) return;
    this.design = kind === 'rocket' ? this.lastRocket : this.lastJet;
    this.engineName = kind === 'rocket' ? 'K-1A Ethanol Sustainer' : 'K-12 Axial Turbojet';
    this.nameInput.value = this.engineName;
    this.rebuildDeckControls();
    this.syncArchitecture();
    this.cb.onDesignChange(this.design, this.engineName);
  }

  private rebuildDeckControls(): void {
    const isRocket = this.design.kind === 'rocket';
    this.rocketBtn.setAttribute('aria-pressed', String(isRocket));
    this.jetBtn.setAttribute('aria-pressed', String(!isRocket));
    this.root.querySelector('[data-kind-tag]')!.textContent = isRocket ? 'ROCKET' : 'JET';
    this.deckBody.innerHTML = '';

    const ctx = {
      capabilities: this.capabilities,
      getDesign: () => this.design,
      getLastLiquidProp: () => this.lastLiquidProp,
      getArchitectureDefaults: () => {
        const s = this.archPanel.getSelection();
        return {
          minThrottle: INJECTOR_SPECS[s.injector].minThrottle,
          restarts: IGNITER_SPECS[s.igniter].restarts,
          gimbalDeg: GIMBAL_ACTUATOR_SPECS[s.gimbalActuator].defaultGimbalDeg,
        };
      },
      onCommit: (next: EngineDesign, rebuild: boolean) => {
        this.design = next;
        if (next.kind === 'rocket') {
          this.lastRocket = next;
          if (next.cycle !== 'solid') this.lastLiquidProp = next.propellant;
        } else {
          this.lastJet = next;
        }
        if (rebuild) this.rebuildDeckControls();
        this.syncArchitecture();
        this.cb.onDesignChange(next, this.engineName);
      },
    };
    if (this.design.kind === 'rocket') renderRocketFields(this.deckBody, this.design, ctx);
    else renderJetFields(this.deckBody, this.design, ctx);
  }

  setCapabilities(capabilities: ProgramCapabilities): void {
    this.capabilities = capabilities;
    this.rebuildDeckControls();
    this.syncArchitecture();
  }

  setInstrumentationLevel(level: TestStandInstrumentLevel): void {
    this.instrumentLevel = level;
    this.syncArchitecture();
    this.syncLockAndIgnite();
  }

  getArchitectureView(): TestStandArchitectureViewModel {
    return this.archPanel.getViewModel() ?? this.syncArchitecture();
  }

  private syncArchitecture(): TestStandArchitectureViewModel {
    return this.archPanel.update({
      design: this.design,
      capabilities: this.capabilities,
      instrumentLevel: this.instrumentLevel,
      availableFunds: this.cb.getFunds?.(),
      throttle: this.throttle01,
      burnSec: this.targetBurnSec,
      hasInjectorBaffles: this.hasInjectorBaffles,
    }, this.firing);
  }

  private syncLockAndIgnite(): void {
    const vacLocked = this.archPanel.getViewModel()?.vacuumCellLocked ?? false;
    this.igniteBtn.disabled = this.firing || !this.unlocked || vacLocked;
    this.lockNoteEl.hidden = this.unlocked && !vacLocked;
    if (!this.unlocked) {
      this.lockNoteEl.textContent = 'Design uses locked hardware — select unlocked options or research in Engineering Lab.';
    } else if (vacLocked) {
      this.lockNoteEl.textContent = 'Upgrade to Lv 3 Vacuum Cell to fire vacuum tests.';
    }
  }

  updateAnalysis(
    analysis: EngineAnalysis, canCertify: boolean, alreadyCertified: boolean,
    certifiedCount: number, maturity?: EngineMaturity,
  ): void {
    this.canCertify = canCertify;
    this.alreadyCertified = alreadyCertified;
    this.unlocked = analysis.unlocked;
    this.certifiedPill.textContent = `Certified: ${certifiedCount}`;
    renderSpecGrid(this.specsEl, analysis, maturity);
    if (maturity) {
      this.hasInjectorBaffles = maturity.faults.some(f => f.id === 'combustion-instability' && f.status === 'resolved');
      this.faultPanel.update(maturity, this.lastActiveFaults, this.firing);
    }
    this.syncArchitecture();
    this.syncLockAndIgnite();
    this.syncCertifyButton();
  }

  updateTelemetry(state: TestStandRunnerSnapshot, unlocked: boolean): void {
    const active = state.state === 'igniting' || state.state === 'firing';
    this.firing = active;
    this.unlocked = unlocked;
    this.throttle01 = state.throttle;
    this.targetBurnSec = state.targetBurnSec;
    this.hasInjectorBaffles = state.maturity.faults.some(f => f.id === 'combustion-instability' && f.status === 'resolved');
    this.lastActiveFaults = state.activeFaults;
    this.lampEl.textContent = STATE_LABELS[state.state];
    this.lampEl.dataset.state = state.state;
    this.clockEl.textContent = `T+ ${state.burnSec.toFixed(1).padStart(4, '0')} / ${state.targetBurnSec.toFixed(0)} s`;
    this.abortBtn.disabled = !active;
    this.abortBtn.dataset.armed = String(active);
    this.speedBtn.setAttribute('aria-pressed', String(state.speedMultiplier === 4));
    this.speedBtn.textContent = state.speedMultiplier === 4 ? '4x SPEED' : '1x SPEED';
    this.charts.update(state);
    this.faultPanel.update(state.maturity, state.activeFaults, active);
    this.syncArchitecture();
    this.syncLockAndIgnite();
    this.syncCertifyButton();
  }

  showBanner(data: TestStandBannerData | null): void {
    if (!data) {
      this.bannerEl.hidden = true;
      return;
    }
    this.bannerEl.hidden = false;
    this.bannerEl.dataset.tone = data.tone;
    const badges: string[] = [];
    if (data.mastery.propulsion) badges.push(`+${data.mastery.propulsion} Propulsion`);
    if (data.mastery.materials) badges.push(`+${data.mastery.materials} Metallurgy`);
    if (data.mastery.structures) badges.push(`+${data.mastery.structures} Structures`);
    badges.push(`${data.burnSec.toFixed(1)}s telemetry`);
    this.bannerEl.innerHTML = `
      <div>
        <div class="ts-banner-title">${escapeHtml(data.title)}</div>
        <div class="ts-banner-cause">${escapeHtml(data.detail)}</div>
      </div>
      <div class="ts-badges">${badges.map(b => `<span class="ts-badge">${escapeHtml(b)}</span>`).join('')}</div>`;
  }

  private syncCertifyButton(): void {
    this.certifyBtn.disabled = !this.canCertify || this.alreadyCertified;
    this.certifyBtn.textContent = this.alreadyCertified ? 'CERTIFIED ✓' : 'CERTIFY ENGINE';
  }

  dispose(): void {
    this.root.remove();
  }
}
