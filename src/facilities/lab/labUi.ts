import { formatSceneRoute, type SceneId, type SceneRoute } from '../../contracts/scenes.ts';
import type { Discipline } from '../../data/tech.ts';
import type {
  AdvanceFactoryResult, AssignProductionLineInput, FactoryState, FactoryToolingId,
  FactoryUpgradeResult, MaterialRecipe, TestStandInstrumentLevel,
} from '../../program/factoryAndTooling.ts';
import type { Anomaly, ProgramState } from '../../program/progression.ts';
import {
  handleLabFactoryClick,
  LabFactoryController,
  renderLabFactoryPanel,
} from './labFactoryPanel.ts';
import {
  buildLabViewModel,
  LAB_RESEARCH_COST_FUNDS,
  type LabDisciplineModel,
  type LabNodeModel,
  type LabViewModel,
} from './labModel.ts';
import './lab.css';

export interface LabWorkspaceOptions {
  readonly root: HTMLElement;
  readonly programState: ProgramState;
  readonly onUnlockTech: (discipline: Discipline, nodeId: string) => void;
  readonly onNavigate: (scene: SceneId, route: SceneRoute) => void;
  readonly onInvestigateAnomaly?: (anomaly: Anomaly) => void;
  readonly calendarDate?: string;
  readonly getCalendarDate?: () => string;
  readonly factoryState?: FactoryState;
  readonly getFactory?: () => FactoryState;
  readonly getAvailableFunds?: () => number;
  readonly onSpendFunds?: (amountFunds: number, reason: string) => boolean | void;
  readonly onFactoryStateChange?: (state: FactoryState) => void;
  readonly onUnlockTooling?: (toolingId: FactoryToolingId) => FactoryUpgradeResult;
  readonly onUpgradeTestStand?: (targetLevel: TestStandInstrumentLevel) => FactoryUpgradeResult;
  readonly onDeliverMaterials?: (delivery: MaterialRecipe) => FactoryState;
  readonly onAssignLine?: (input: AssignProductionLineInput) => FactoryState;
  readonly onAdvanceFactoryDays?: (days: number) => AdvanceFactoryResult;
  readonly onTogglePauseLine?: (lineId: string, paused: boolean) => FactoryState;
  readonly onRemoveLine?: (lineId: string) => FactoryState;
}

export interface LabWorkspaceHandle {
  setProgramState(state: ProgramState): void;
  getFactoryState(): FactoryState;
  setFactoryState(state: FactoryState): void;
  dispose(): void;
}

const NAV_DESTINATIONS: readonly { readonly label: string; readonly route: SceneRoute }[] = [
  { label: 'Space Center', route: { scene: 'spacecenter', site: 'desert', craft: 'xplane-0', time: 'day', autostart: false } },
  { label: 'Test Stand', route: { scene: 'teststand', site: 'desert', craft: 'xplane-0', time: 'day', autostart: false } },
  { label: 'Hangar / VAB', route: { scene: 'vab', site: 'desert', craft: 'xplane-0', time: 'day', autostart: false } },
  { label: 'Launchpad / Flight', route: { scene: 'flight', site: 'cape', craft: 'sounding-0', time: 'day', autostart: false } },
];

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function formatFunds(funds: number): string {
  const abs = Math.abs(funds);
  const sign = funds < 0 ? '-' : '';
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${sign}$${Math.round(abs / 1_000)}k`;
  return `${sign}$${Math.round(abs)}`;
}

function renderNode(node: LabNodeModel): string {
  const statusLabel = node.status === 'unlocked' ? 'Unlocked' : node.status === 'available' ? 'Available' : 'Locked';
  const masteryMet = node.masteryCurrent >= node.masteryRequired;
  const prereqText = node.prerequisites.length > 0
    ? `<span>Prereq: ${escapeHtml(node.prerequisites[node.prerequisites.length - 1]!)}</span>`
    : '';
  const flightBadge = node.flightRequiredLabel
    ? `<span class="${node.flightMet ? 'km-lab-req-met' : 'km-lab-req-miss'}">${node.flightMet ? '✓' : '○'} ${escapeHtml(node.flightRequiredLabel)}</span>`
    : '';
  const costBadge = node.status !== 'unlocked' && node.fundsCost > 0
    ? `<span>Lab Cost: ${formatFunds(node.fundsCost)}</span>`
    : '';
  const unlockButton = node.status === 'available'
    ? `<button type="button" class="km-lab-btn" data-action="unlock" data-discipline="${node.discipline}" data-node="${escapeHtml(node.id)}">Unlock Research${node.fundsCost > 0 ? ` (${formatFunds(node.fundsCost)})` : ''}</button>`
    : '';

  return `<article class="km-lab-node" data-status="${node.status}" data-node-id="${escapeHtml(node.id)}">
    <div class="km-lab-node-top">
      <div class="km-lab-node-name"><span class="km-lab-tier">T${node.tier}</span>${escapeHtml(node.name)}</div>
      <span class="km-lab-badge is-${node.status}">${statusLabel}</span>
    </div>
    <div class="km-lab-req-row">
      <span class="${masteryMet ? 'km-lab-req-met' : 'km-lab-req-miss'}">Mastery ${node.masteryCurrent}/${node.masteryRequired}</span>
      ${flightBadge}
      ${costBadge}
      ${prereqText}
    </div>
    <ul class="km-lab-impacts">
      ${node.impactSummary.map(line => `<li>${escapeHtml(line)}</li>`).join('')}
    </ul>
    <p class="km-lab-hint">${escapeHtml(node.earnHint)}</p>
    ${unlockButton}
  </article>`;
}

function renderDisciplineCard(disc: LabDisciplineModel): string {
  const pct = disc.nextMasteryTarget > 0
    ? Math.min(100, Math.round((disc.masteryPoints / disc.nextMasteryTarget) * 100))
    : 100;
  const hasAvailableNode = disc.nodes.some(n => n.status === 'available');
  const analysisBtn = disc.canRunLabAnalysis && !hasAvailableNode
    ? `<button type="button" class="km-lab-btn is-secondary" data-action="analyze" data-discipline="${disc.id}">Lab Analysis (${formatFunds(LAB_RESEARCH_COST_FUNDS)} → +1 Mastery)</button>`
    : '';

  return `<section class="km-lab-panel km-lab-disc" data-discipline="${disc.id}" style="--disc-accent: ${disc.accentColor}">
    <header class="km-lab-disc-head">
      <div>
        <div class="km-lab-disc-title">
          <span class="km-lab-code">${disc.shortCode}</span>
          <h3>${escapeHtml(disc.name)}</h3>
        </div>
        <p class="km-lab-disc-desc">${escapeHtml(disc.description)}</p>
      </div>
      <span class="km-lab-badge is-locked">${disc.unlockedCount}/${disc.totalCount}</span>
    </header>
    <div class="km-lab-mastery-box">
      <div class="km-lab-mastery-row">
        <span>Hardware Mastery</span>
        <b>${disc.masteryPoints} pts <small>(Field ${disc.fieldMasteryPoints} + Lab ${disc.labCreditsUsed})</small></b>
      </div>
      <div class="km-lab-bar"><i style="width: ${pct}%"></i></div>
      <div class="km-lab-analysis-row">
        <span>Lab analysis slots from hardware data: ${disc.labCreditsAvailable}</span>
        ${analysisBtn}
      </div>
    </div>
    <div class="km-lab-nodes">
      ${disc.nodes.map(renderNode).join('')}
    </div>
  </section>`;
}

function renderCapabilitiesStrip(vm: LabViewModel): string {
  const c = vm.capabilities;
  const tankLabel = `${c.tankDryMassMultiplier.toFixed(2)}×`;
  const tankSub = c.tankDryMassReductionPct > 0
    ? `-${c.tankDryMassReductionPct}% dry mass across all craft`
    : 'Baseline shell mass';

  return `<section class="km-lab-panel km-lab-caps" aria-label="Company-wide capabilities">
    <div class="km-lab-caps-top">
      <h2>Current Company-Wide Capabilities</h2>
      <p>Every breakthrough updates tanks, engines, and airframes across Test Stand &amp; Hangar/VAB.</p>
    </div>
    <dl class="km-lab-cap-metrics">
      <div class="km-lab-metric">
        <dt>Tank Dry-Mass Factor</dt>
        <dd>${tankLabel}</dd>
        <small>${tankSub}</small>
      </div>
      <div class="km-lab-metric">
        <dt>Max Safe Chamber Pressure</dt>
        <dd>${c.maxChamberPressureBar} bar</dd>
        <small>Throat flux ceiling ${c.maxHeatFluxMWM2} MW/m²</small>
      </div>
      <div class="km-lab-metric">
        <dt>Max Turbine Inlet Temp</dt>
        <dd>${c.maxTurbineInletTempK} K</dd>
        <small>Min throttle ${c.minThrottlePct}% · ${c.maxRestarts} restarts</small>
      </div>
      <div class="km-lab-metric">
        <dt>Airframe &amp; Guidance</dt>
        <dd>${c.maxTankDiameterM} m · T${c.flightComputerTier}</dd>
        <small>Max tank dia &amp; Flight Computer tier</small>
      </div>
    </dl>
    <div class="km-lab-pills-row">
      <div class="km-lab-pill-group">
        <span>Alloys</span>
        ${c.unlockedAlloys.map(a => `<em class="km-lab-pill">${escapeHtml(a.label)}</em>`).join('')}
      </div>
      <div class="km-lab-pill-group">
        <span>Cycles</span>
        ${c.unlockedCycles.map(cyc => `<em class="km-lab-pill">${escapeHtml(cyc.label)}</em>`).join('')}
      </div>
      <div class="km-lab-pill-group">
        <span>Cooling</span>
        ${c.unlockedCooling.map(cool => `<em class="km-lab-pill">${escapeHtml(cool.label)}</em>`).join('')}
      </div>
    </div>
  </section>`;
}

export function createLabWorkspace(options: LabWorkspaceOptions): LabWorkspaceHandle {
  const { root, onUnlockTech, onNavigate, onInvestigateAnomaly, calendarDate } = options;
  const container = document.createElement('main');
  container.className = 'km-lab';
  container.setAttribute('aria-label', 'Engineering and Materials Lab');

  let state = options.programState;
  let activeFilter: Discipline | 'all' | 'factory' = 'all';
  const factory = new LabFactoryController({
    initialState: options.factoryState,
    initialFunds: state.funds,
    getFactory: options.getFactory,
    getAvailableFunds: options.getAvailableFunds ?? (() => state.funds),
    onSpendFunds: options.onSpendFunds,
    onStateChange: options.onFactoryStateChange,
    onUnlockTooling: options.onUnlockTooling,
    onUpgradeTestStand: options.onUpgradeTestStand,
    onDeliverMaterials: options.onDeliverMaterials,
    onAssignLine: options.onAssignLine,
    onAdvanceFactoryDays: options.onAdvanceFactoryDays,
    onTogglePauseLine: options.onTogglePauseLine,
    onRemoveLine: options.onRemoveLine,
  });

  const render = () => {
    const vm = buildLabViewModel(state);
    const visibleDisciplines = activeFilter === 'all'
      ? vm.disciplines
      : activeFilter === 'factory'
        ? []
        : vm.disciplines.filter(d => d.id === activeFilter);
    const displayFunds = factory.getAvailableFunds();
    const factorySection = activeFilter === 'factory' || activeFilter === 'all'
      ? renderLabFactoryPanel(factory)
      : '';

    const anomalyBanner = vm.pendingAnomalies.length > 0
      ? `<section class="km-lab-panel km-lab-anomalies" aria-label="Pending anomaly investigations">
          <div>
            <strong>Pending Anomaly Investigations (${vm.pendingAnomalies.length})</strong>
            <p>Review failure telemetry to convert hardware failures into Engineering Mastery.</p>
          </div>
          <div class="km-lab-anomaly-list">
            ${vm.pendingAnomalies.map(a =>
              `<button type="button" class="km-lab-anomaly-btn" data-action="anomaly" data-anomaly="${a.id}" title="${escapeHtml(a.hint)}">Investigate: ${escapeHtml(a.label)}</button>`,
            ).join('')}
          </div>
        </section>`
      : '';

    const displayDate = options.getCalendarDate?.() ?? calendarDate;
    container.innerHTML = `<div class="km-lab-shell">
      <header class="km-lab-panel km-lab-header">
        <div class="km-lab-brand">
          <span class="km-lab-eyebrow">${escapeHtml(vm.agencyName)}${displayDate ? ` · ${escapeHtml(displayDate)}` : ''} · R&amp;D DIRECTORATE</span>
          <h1 class="km-lab-title">Engineering &amp; Materials Lab</h1>
        </div>
        <div class="km-lab-stats">
          <div class="km-lab-stat"><span>Funds</span><strong class="is-funds">${formatFunds(displayFunds)}</strong></div>
          <div class="km-lab-stat"><span>Prestige</span><strong class="is-prestige">${vm.prestige}</strong></div>
          <div class="km-lab-stat"><span>Breakthroughs</span><strong>${vm.totalUnlockedNodes} / ${vm.totalNodes}</strong></div>
        </div>
        <nav class="km-lab-nav" aria-label="Facility navigation">
          ${NAV_DESTINATIONS.map((dest, idx) =>
            `<a href="${formatSceneRoute(dest.route)}" data-nav-idx="${idx}">${escapeHtml(dest.label)}</a>`,
          ).join('')}
        </nav>
      </header>
      ${renderCapabilitiesStrip(vm)}
      ${anomalyBanner}
      <div class="km-lab-tabs" role="tablist" aria-label="Engineering disciplines">
        <button type="button" class="km-lab-tab" role="tab" data-tab="all" aria-selected="${activeFilter === 'all'}">
          <strong>ALL 6</strong> Disciplines
        </button>
        ${vm.disciplines.map(d =>
          `<button type="button" class="km-lab-tab" role="tab" data-tab="${d.id}" aria-selected="${activeFilter === d.id}">
            <strong style="color:${d.accentColor}">${d.shortCode}</strong> ${escapeHtml(d.name)} (${d.masteryPoints})
          </button>`,
        ).join('')}
        <button type="button" class="km-lab-tab" role="tab" data-tab="factory" aria-selected="${activeFilter === 'factory'}">
          <strong style="color:var(--green)">FAC</strong> Rocket Factory &amp; Tooling
        </button>
      </div>
      ${activeFilter === 'factory' ? factorySection : `<div class="km-lab-grid${activeFilter !== 'all' ? ' is-single' : ''}">
        ${visibleDisciplines.map(renderDisciplineCard).join('')}
      </div>${factorySection}`}
    </div>`;
  };

  const handleClick = (event: MouseEvent) => {
    const target = event.target instanceof HTMLElement ? event.target.closest('button, a') : null;
    if (!target) return;

    if (target instanceof HTMLAnchorElement && target.dataset.navIdx !== undefined) {
      event.preventDefault();
      const dest = NAV_DESTINATIONS[Number(target.dataset.navIdx)];
      if (dest) onNavigate(dest.route.scene, dest.route);
      return;
    }

    if (!(target instanceof HTMLButtonElement)) return;
    if (target.dataset.tab) {
      activeFilter = target.dataset.tab as Discipline | 'all' | 'factory';
      render();
      return;
    }
    if (handleLabFactoryClick(factory, target)) {
      render();
      return;
    }
    const action = target.dataset.action;
    if (action === 'unlock' && target.dataset.discipline && target.dataset.node) {
      onUnlockTech(target.dataset.discipline as Discipline, target.dataset.node);
    } else if (action === 'analyze' && target.dataset.discipline) {
      const disc = target.dataset.discipline as Discipline;
      onUnlockTech(disc, `${disc}:analysis`);
    } else if (action === 'anomaly' && target.dataset.anomaly) {
      onInvestigateAnomaly?.(target.dataset.anomaly as Anomaly);
    }
  };

  container.addEventListener('click', handleClick);
  render();
  root.append(container);

  return {
    setProgramState(nextState: ProgramState) {
      state = nextState;
      factory.syncExternalFunds(nextState.funds);
      render();
    },
    getFactoryState() {
      return factory.getState();
    },
    setFactoryState(nextFactory: FactoryState) {
      factory.setState(nextFactory);
      render();
    },
    dispose() {
      container.removeEventListener('click', handleClick);
      container.remove();
    },
  };
}
