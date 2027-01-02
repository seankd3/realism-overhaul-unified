import type { VesselBlueprint } from '../../contracts/hardware.ts';
import { formatSceneRoute, type SceneId, type SceneRoute } from '../../contracts/scenes.ts';
import type { SiteId } from '../../contracts/world.ts';
import { LAUNCH_SITES } from '../../data/worlds.ts';
import type { EngineMaturity } from '../../program/hardwareFaults.ts';
import {
  getRegimeSummary,
  type KnowledgeState,
  type RegimeStatus,
  type RegimeSummary,
} from '../../program/simFidelity.ts';
import {
  runBlueprintSim,
  type BlueprintSimReport,
  type SimOutcomeVerdict,
  type SimTrackSample,
} from './simulatorRunner.ts';
import './simulator.css';

export interface SimulatorWorkspaceOptions {
  readonly root: HTMLElement;
  readonly blueprint: VesselBlueprint;
  readonly siteId: SiteId;
  readonly knowledge: KnowledgeState;
  readonly engineMaturity?: EngineMaturity;
  readonly onClose?: () => void;
  readonly onNavigate?: (scene: SceneId, route: SceneRoute) => void;
  readonly onRunComplete?: (report: BlueprintSimReport) => void;
  readonly autoRun?: boolean;
}

export interface SimulatorWorkspaceHandle {
  update(next: Partial<Pick<SimulatorWorkspaceOptions, 'blueprint' | 'siteId' | 'knowledge' | 'engineMaturity'>>): void;
  runSimulation(): BlueprintSimReport;
  getReport(): BlueprintSimReport | null;
  dispose(): void;
}

const KARMAN_M = 100_000;
const CHART_W = 640;
const CHART_H = 260;
const PAD_L = 54;
const PAD_R = 18;
const PAD_T = 20;
const PAD_B = 34;

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function fmtKm(meters: number): string {
  return meters >= 1000 ? `${(meters / 1000).toFixed(1)} km` : `${Math.round(meters)} m`;
}

function fmtKpa(pa: number): string {
  return `${(pa / 1000).toFixed(1)} kPa`;
}

function fmtKwM2(wm2: number): string {
  return `${(wm2 / 1000).toFixed(1)} kW/m²`;
}

function verdictClass(verdict: SimOutcomeVerdict): string {
  if (verdict === 'NOMINAL') return 'is-nominal';
  if (verdict === 'MARGINAL') return 'is-marginal';
  if (verdict === 'HIGH UNCERTAINTY') return 'is-uncertain';
  return 'is-failure';
}

function statusClass(status: RegimeStatus): string {
  if (status === 'VERIFIED') return 'is-verified';
  if (status === 'MEASURED') return 'is-measured';
  if (status === 'PARTIAL') return 'is-partial';
  return 'is-unmeasured';
}

function sampleAltAt(samples: readonly SimTrackSample[], t: number): number {
  if (samples.length === 0) return 0;
  if (t <= samples[0]!.timeSec) return samples[0]!.altitudeM;
  const last = samples[samples.length - 1]!;
  if (t >= last.timeSec) return last.altitudeM;
  for (let i = 1; i < samples.length; i++) {
    const b = samples[i]!;
    if (b.timeSec >= t) {
      const a = samples[i - 1]!;
      const span = Math.max(1e-6, b.timeSec - a.timeSec);
      const frac = (t - a.timeSec) / span;
      return a.altitudeM + (b.altitudeM - a.altitudeM) * frac;
    }
  }
  return last.altitudeM;
}

function renderFanChartSvg(report: BlueprintSimReport, isRocket: boolean): string {
  const plotW = CHART_W - PAD_L - PAD_R;
  const plotH = CHART_H - PAD_T - PAD_B;
  const maxTime = Math.max(
    10,
    report.nominal.durationSec,
    report.optimistic.durationSec,
    report.pessimistic.durationSec,
  );
  const rawMaxAlt = Math.max(report.maxApogeeM, isRocket ? KARMAN_M * 1.08 : 1_500);
  const maxAlt = rawMaxAlt * 1.1;

  const toX = (t: number) => PAD_L + (t / maxTime) * plotW;
  const toY = (alt: number) => PAD_T + plotH * (1 - Math.max(0, Math.min(1, alt / maxAlt)));

  const gridCount = 4;
  const gridLines: string[] = [];
  for (let i = 0; i <= gridCount; i++) {
    const alt = (maxAlt * i) / gridCount;
    const y = toY(alt).toFixed(1);
    gridLines.push(
      `<line x1="${PAD_L}" x2="${CHART_W - PAD_R}" y1="${y}" y2="${y}" stroke="rgba(238,225,187,0.12)" stroke-width="1"/>` +
        `<text x="${PAD_L - 8}" y="${(Number(y) + 3.5).toFixed(1)}" text-anchor="end" fill="#8f9089" font-size="10" font-family="ui-monospace,monospace">${escapeHtml(fmtKm(alt))}</text>`,
    );
  }
  for (let i = 0; i <= 4; i++) {
    const t = (maxTime * i) / 4;
    const x = toX(t).toFixed(1);
    gridLines.push(
      `<line x1="${x}" x2="${x}" y1="${PAD_T}" y2="${CHART_H - PAD_B}" stroke="rgba(238,225,187,0.08)" stroke-width="1"/>` +
        `<text x="${x}" y="${CHART_H - 12}" text-anchor="middle" fill="#8f9089" font-size="10" font-family="ui-monospace,monospace">T+${Math.round(t)}s</text>`,
    );
  }

  const samples = 72;
  const upperPts: string[] = [];
  const lowerPts: string[] = [];
  const nominalPts: string[] = [];
  for (let i = 0; i <= samples; i++) {
    const t = (maxTime * i) / samples;
    const x = toX(t).toFixed(1);
    const optAlt = sampleAltAt(report.optimistic.samples, t);
    const pessAlt = sampleAltAt(report.pessimistic.samples, t);
    const nomAlt = sampleAltAt(report.nominal.samples, t);
    upperPts.push(`${x},${toY(Math.max(optAlt, pessAlt)).toFixed(1)}`);
    lowerPts.push(`${x},${toY(Math.min(optAlt, pessAlt)).toFixed(1)}`);
    nominalPts.push(`${x},${toY(nomAlt).toFixed(1)}`);
  }

  const fanPoly = [...upperPts, ...lowerPts.slice().reverse()].join(' ');
  const showKarman = maxAlt >= KARMAN_M * 0.95;
  const karmanY = toY(KARMAN_M).toFixed(1);
  const karmanMarkup = showKarman
    ? `<line x1="${PAD_L}" x2="${CHART_W - PAD_R}" y1="${karmanY}" y2="${karmanY}" stroke="#89e8bc" stroke-width="1.4" stroke-dasharray="6 4"/>` +
      `<text x="${CHART_W - PAD_R - 4}" y="${(Number(karmanY) - 5).toFixed(1)}" text-anchor="end" fill="#89e8bc" font-size="10" font-weight="700" font-family="ui-monospace,monospace">100 km KÁRMÁN LINE</text>`
    : '';

  return `<svg class="km-sim-svg" viewBox="0 0 ${CHART_W} ${CHART_H}" role="img" aria-label="Altitude vs time uncertainty fan chart">
    ${gridLines.join('')}
    ${karmanMarkup}
    <polygon points="${fanPoly}" fill="rgba(255, 196, 119, 0.24)" stroke="none"/>
    <polyline points="${upperPts.join(' ')}" fill="none" stroke="#ffc477" stroke-width="1.3" stroke-dasharray="4 3"/>
    <polyline points="${lowerPts.join(' ')}" fill="none" stroke="#ffc477" stroke-width="1.3" stroke-dasharray="4 3"/>
    <polyline points="${nominalPts.join(' ')}" fill="none" stroke="#7ec8e3" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>
    <line x1="${PAD_L}" x2="${CHART_W - PAD_R}" y1="${CHART_H - PAD_B}" y2="${CHART_H - PAD_B}" stroke="rgba(238,225,187,0.32)" stroke-width="1"/>
  </svg>`;
}

function renderRegimeRow(regime: RegimeSummary, activeIds: ReadonlySet<string>): string {
  const pct = Math.round(regime.confidence * 100);
  const activeTag = activeIds.has(regime.regimeId)
    ? '<span class="km-sim-active-tag">IN ENVELOPE</span>'
    : '';
  return `<div class="km-sim-regime" data-regime="${regime.regimeId}" title="${escapeHtml(regime.advice)}">
    <div class="km-sim-regime-top">
      <span class="km-sim-regime-name">${escapeHtml(regime.shortName)} ${activeTag}</span>
      <span class="km-sim-regime-meta">
        <b>±${regime.uncertaintyPct.toFixed(regime.uncertaintyPct < 10 ? 1 : 0)}%</b>
        <em class="km-sim-status ${statusClass(regime.status)}">${regime.status}</em>
      </span>
    </div>
    <div class="km-sim-bar"><i class="${statusClass(regime.status)}" style="width:${pct}%"></i></div>
    <p class="km-sim-regime-advice">${escapeHtml(regime.advice)}</p>
  </div>`;
}

function mountSimulator(
  options: SimulatorWorkspaceOptions,
  mode: 'workspace' | 'modal',
): SimulatorWorkspaceHandle {
  const wrapper: HTMLElement = document.createElement(mode === 'modal' ? 'div' : 'section');
  wrapper.className = mode === 'modal' ? 'km-sim km-sim-modal-backdrop' : 'km-sim';
  wrapper.setAttribute('role', mode === 'modal' ? 'dialog' : 'region');
  wrapper.setAttribute('aria-label', 'Blueprint Flight Simulator');
  if (mode === 'modal') wrapper.setAttribute('aria-modal', 'true');

  let blueprint = options.blueprint;
  let siteId = options.siteId;
  let knowledge = options.knowledge;
  let engineMaturity = options.engineMaturity;
  let report: BlueprintSimReport | null = null;

  const getNavTargets = (): readonly { readonly label: string; readonly route: SceneRoute }[] => [
    { label: 'Hangar / VAB', route: { scene: 'vab', site: siteId, craft: blueprint.id, time: 'day', autostart: false } },
    { label: 'Launchpad / Flight', route: { scene: 'flight', site: siteId, craft: blueprint.id, time: 'day', autostart: false } },
    { label: 'R&D Lab', route: { scene: 'lab', site: siteId, craft: blueprint.id, time: 'day', autostart: false } },
  ];

  const render = () => {
    const siteName = LAUNCH_SITES[siteId].name;
    const summaries = getRegimeSummary(knowledge);
    const activeIds = new Set(
      (report?.dominantUncertaintySources ?? []).map((d) => d.regimeId),
    );
    const isRocket = blueprint.initialOrientation === 'vertical-pad';

    const verdictBadge = report
      ? `<span class="km-sim-verdict ${verdictClass(report.verdict)}">${report.verdict}</span>`
      : '<span class="km-sim-verdict is-idle">STANDBY</span>';

    const navHtml = options.onNavigate
      ? `<nav class="km-sim-nav" aria-label="Facility links">${getNavTargets()
          .map(
            (n, i) =>
              `<a href="${formatSceneRoute(n.route)}" data-nav-idx="${i}">${escapeHtml(n.label)}</a>`,
          )
          .join('')}</nav>`
      : '';

    const closeBtn = options.onClose
      ? '<button type="button" class="km-sim-btn is-ghost" data-action="close" aria-label="Close simulator">✕ Close</button>'
      : '';

    const chartBody = report
      ? `${renderFanChartSvg(report, isRocket)}
         <div class="km-sim-legend">
           <span><i class="is-cyan"></i>Nominal (${fmtKm(report.nominal.apogeeM)})</span>
           <span><i class="is-amber"></i>Uncertainty Fan (${fmtKm(report.minApogeeM)} – ${fmtKm(report.maxApogeeM)})</span>
           <span><i class="is-green"></i>100 km Kármán Line</span>
         </div>`
      : '<div class="km-sim-empty">Click <strong>Run Blueprint Sim</strong> to propagate nominal, optimistic, and pessimistic trajectories using live physics and current science fidelity.</div>';

    const metricsHtml = report
      ? `<dl class="km-sim-metrics">
          <div class="km-sim-metric">
            <dt>Apogee Band</dt>
            <dd>${fmtKm(report.minApogeeM)} – ${fmtKm(report.maxApogeeM)}</dd>
            <small>Nominal ${fmtKm(report.nominal.apogeeM)} · Spread ±${(report.apogeeBand.spreadPct / 2).toFixed(1)}%</small>
          </div>
          <div class="km-sim-metric">
            <dt>Peak Dynamic Pressure</dt>
            <dd>${fmtKpa(report.peakQBand.min)} – ${fmtKpa(report.peakQBand.max)}</dd>
            <small>Nominal Max-Q ${fmtKpa(report.peakQBand.nominal)}</small>
          </div>
          <div class="km-sim-metric">
            <dt>Peak Stagnation Heating</dt>
            <dd>${fmtKwM2(report.peakHeatingBand.min)} – ${fmtKwM2(report.peakHeatingBand.max)}</dd>
            <small>Nominal ${fmtKwM2(report.peakHeatingBand.nominal)}</small>
          </div>
          <div class="km-sim-metric">
            <dt>Peak Mach</dt>
            <dd>M ${report.nominal.peakMach.toFixed(2)}</dd>
            <small>Range M ${report.pessimistic.peakMach.toFixed(2)} – M ${report.optimistic.peakMach.toFixed(2)}</small>
          </div>
        </dl>`
      : '';

    const calloutHtml = report
      ? `<div class="km-sim-callout ${verdictClass(report.verdict)}">
          <div class="km-sim-callout-head">
            <strong>MISSION CONTROL ASSESSMENT · ${report.verdict}</strong>
            ${
              report.dominantUncertaintySources[0]
                ? `<span>Primary Spread Driver: ${escapeHtml(report.dominantUncertaintySources[0].name)} (±${report.dominantUncertaintySources[0].uncertaintyPct.toFixed(0)}%)</span>`
                : ''
            }
          </div>
          <p>${escapeHtml(report.recommendation)}</p>
        </div>`
      : '';

    wrapper.innerHTML = `<div class="km-sim-shell${mode === 'modal' ? ' is-modal' : ''}">
      <header class="km-sim-panel km-sim-header">
        <div>
          <span class="km-sim-eyebrow">SCIENCE-FIDELITY BLUEPRINT SIMULATOR · ZERO HARDWARE RISK</span>
          <div class="km-sim-title-row">
            <h1>${escapeHtml(blueprint.name)}</h1>
            <span class="km-sim-site">${escapeHtml(siteName)}</span>
            ${report?.engineUncertainty ? `<span class="km-sim-site" data-field="engine-maturity">Engine: ${report.engineUncertainty.maturityLabel} ±${(report.engineUncertainty.thrustSpreadFrac * 100).toFixed(1)}%</span>` : ''}
            ${verdictBadge}
          </div>
        </div>
        <div class="km-sim-actions">
          <button type="button" class="km-sim-btn is-primary" data-action="run">▶ Run Blueprint Sim (Zero Hardware Risk)</button>
          ${navHtml}
          ${closeBtn}
        </div>
      </header>
      <div class="km-sim-body">
        <section class="km-sim-panel km-sim-chart-panel">
          <div class="km-sim-section-head">
            <h2>Altitude vs. Time · Uncertainty Fan</h2>
            <span>Real 6-DOF SimWorld · 3 Science Envelopes</span>
          </div>
          ${chartBody}
          ${metricsHtml}
          ${calloutHtml}
        </section>
        <aside class="km-sim-panel km-sim-knowledge-panel">
          <div class="km-sim-section-head">
            <h2>Science Knowledge Fidelity</h2>
            <span>${knowledge.totalSamplesRecorded} telemetry samples</span>
          </div>
          <div class="km-sim-regime-list">
            ${summaries.map((s) => renderRegimeRow(s, activeIds)).join('')}
          </div>
        </aside>
      </div>
    </div>`;
  };

  const runSimulation = (): BlueprintSimReport => {
    report = runBlueprintSim(blueprint, siteId, knowledge, engineMaturity ? { engineMaturity } : {});
    render();
    options.onRunComplete?.(report);
    return report;
  };

  const handleClick = (event: MouseEvent) => {
    if (mode === 'modal' && event.target === wrapper) {
      options.onClose?.();
      return;
    }
    const target = event.target instanceof HTMLElement ? event.target.closest('button, a') : null;
    if (!target) return;

    if (target instanceof HTMLAnchorElement && target.dataset.navIdx !== undefined) {
      event.preventDefault();
      const dest = getNavTargets()[Number(target.dataset.navIdx)];
      if (dest) options.onNavigate?.(dest.route.scene, dest.route);
      return;
    }
    if (!(target instanceof HTMLButtonElement)) return;
    if (target.dataset.action === 'run') runSimulation();
    else if (target.dataset.action === 'close') options.onClose?.();
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    if (mode === 'modal' && event.key === 'Escape') options.onClose?.();
  };

  wrapper.addEventListener('click', handleClick);
  if (mode === 'modal') window.addEventListener('keydown', handleKeyDown);

  if (options.autoRun ?? true) {
    runSimulation();
  } else {
    render();
  }
  options.root.append(wrapper);

  return {
    update(next) {
      if (next.blueprint) blueprint = next.blueprint;
      if (next.siteId) siteId = next.siteId;
      if (next.knowledge) knowledge = next.knowledge;
      if ('engineMaturity' in next) engineMaturity = next.engineMaturity;
      if (report) runSimulation();
      else render();
    },
    runSimulation,
    getReport: () => report,
    dispose() {
      wrapper.removeEventListener('click', handleClick);
      if (mode === 'modal') window.removeEventListener('keydown', handleKeyDown);
      wrapper.remove();
    },
  };
}

export function createSimulatorWorkspace(options: SimulatorWorkspaceOptions): SimulatorWorkspaceHandle {
  return mountSimulator(options, 'workspace');
}

export function createSimulatorModal(options: SimulatorWorkspaceOptions): SimulatorWorkspaceHandle {
  return mountSimulator(options, 'modal');
}
