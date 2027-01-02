import type { TechDisciplineId } from '../contracts/program.ts';
import type { FlightDebriefSummary } from '../contracts/session.ts';
import type { SiteId } from '../contracts/world.ts';
import { DISCIPLINES } from '../data/tech.ts';
import { KARMAN_LINE_M } from './flightRecord.ts';

export { FlightRecordTracker, KARMAN_LINE_M, type FlightOutcome, type FlightRecord } from './flightRecord.ts';

export interface DebriefSummaryOptions {
  readonly id?: string; readonly craftName: string; readonly siteId: SiteId;
  readonly masteryGained?: Readonly<Partial<Record<TechDisciplineId, number>>>;
  readonly prestigeGained?: number; readonly fundsDelta?: number;
  readonly milestonesHit?: readonly string[]; readonly anomalyCause?: string | null;
}

export interface FlightDebriefActions {
  readonly onOpenLab: () => void; readonly onOpenVab: () => void;
  readonly onOpenSpaceCenter: () => void; readonly onFlyAgain: () => void;
  readonly onDismiss?: () => void;
}

export interface FlightDebriefOverlayOptions { readonly root: HTMLElement; readonly actions: FlightDebriefActions; }

const DISCIPLINE_STYLE: Readonly<Record<TechDisciplineId, { readonly label: string; readonly color: string }>> = {
  materials: { label: 'Materials & Metallurgy', color: '#e8a958' },
  propulsion: { label: 'Propulsion', color: '#ff8b66' },
  structures: { label: 'Structures', color: '#89e8bc' },
  avionics: { label: 'Avionics & Guidance', color: '#7ec8e3' },
  aerothermodynamics: { label: 'Aerothermodynamics', color: '#f4c96b' },
  'spacecraft-systems': { label: 'Spacecraft Systems', color: '#b7a2f0' },
};

const SITE_LABELS: Readonly<Record<SiteId, string>> = {
  cape: 'Cape Launch Complex',
  desert: 'Dry Lakebed Test Range',
};

const DEBRIEF_STYLE_ID = 'km-debrief-styles';

const DEBRIEF_CSS = `
.km-debrief-backdrop {
  --ink: #fff6e3; --dim: #c5c4ba; --muted: #93948d; --green: #89e8bc; --amber: #ffc477; --red: #ff8584;
  --mono: ui-monospace, 'SFMono-Regular', Consolas, 'Liberation Mono', monospace;
  position: fixed; inset: 0; z-index: 40; display: grid; place-items: center; padding: 18px;
  background: rgb(11 13 15 / 76%); backdrop-filter: blur(6px);
  color: var(--ink); font: 500 13px/1.4 system-ui, sans-serif; font-variant-numeric: tabular-nums;
}
.km-debrief-backdrop[hidden] { display: none; }
.km-debrief-backdrop *, .km-debrief-backdrop *::before { box-sizing: border-box; }
.km-debrief-card {
  width: min(740px, 100%); max-height: 92vh; overflow-y: auto; padding: 20px 22px; border-radius: 10px;
  background: linear-gradient(170deg, rgb(41 47 48 / 97%), rgb(22 24 25 / 97%));
  border: 1px solid #eee1bb4f; box-shadow: 0 16px 48px #070809b3, inset 0 1px #ffefd11a;
  display: flex; flex-direction: column; gap: 15px;
}
.km-debrief-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; flex-wrap: wrap; }
.km-debrief-eyebrow { font: 600 10px/1.2 var(--mono); letter-spacing: 0.13em; text-transform: uppercase; color: var(--amber); }
.km-debrief-head h2 { margin: 3px 0 0; font-size: 22px; font-weight: 700; }
.km-debrief-status { padding: 4px 10px; border-radius: 999px; font: 700 11px/1.2 var(--mono); letter-spacing: 0.06em; text-transform: uppercase; }
.km-debrief-status.is-nominal { background: rgb(137 232 188 / 18%); color: var(--green); border: 1px solid rgb(137 232 188 / 45%); }
.km-debrief-status.is-anomaly { background: rgb(255 133 132 / 18%); color: var(--red); border: 1px solid rgb(255 133 132 / 55%); }
.km-debrief-metrics { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; margin: 0; }
.km-debrief-metric { padding: 11px 12px; border-radius: 7px; background: rgb(14 17 18 / 72%); border: 1px solid #eee1bb24; }
.km-debrief-metric dt { font-size: 10px; text-transform: uppercase; letter-spacing: 0.06em; color: var(--dim); }
.km-debrief-metric dd { margin: 4px 0 0; font: 700 19px/1.15 var(--mono); color: var(--ink); }
.km-debrief-badges { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
.km-debrief-badge { padding: 2px 7px; border-radius: 999px; font: 700 10px/1.3 var(--mono); letter-spacing: 0.04em; text-transform: uppercase; }
.km-debrief-badge.is-karman { background: rgb(183 162 240 / 24%); color: #dfd4ff; border: 1px solid #b7a2f088; }
.km-debrief-badge.is-mach { background: rgb(255 196 119 / 22%); color: var(--amber); border: 1px solid #ffc47777; }
.km-debrief-badge.is-mile { background: rgb(137 232 188 / 16%); color: var(--green); border: 1px solid #89e8bc55; }
.km-debrief-sec-title { font: 700 10px/1.2 var(--mono); letter-spacing: 0.1em; text-transform: uppercase; color: var(--dim); margin: 0 0 7px; }
.km-debrief-anomaly { padding: 11px 13px; border-radius: 7px; border: 1px solid rgb(255 133 132 / 55%); background: rgb(62 29 29 / 68%); }
.km-debrief-anomaly strong { display: block; color: var(--red); font-size: 12px; margin-bottom: 3px; }
.km-debrief-anomaly p { margin: 0; font-size: 12.5px; color: var(--ink); }
.km-debrief-payload { padding: 11px 13px; border-radius: 7px; border: 1px solid #eee1bb38; background: rgb(14 17 18 / 72%); display: flex; flex-direction: column; gap: 6px; }
.km-debrief-payload.is-delivered { border-color: rgb(137 232 188 / 55%); background: rgb(22 48 39 / 58%); }
.km-debrief-payload.is-partial { border-color: rgb(255 196 119 / 55%); background: rgb(52 40 20 / 58%); }
.km-debrief-payload.is-failed { border-color: rgb(255 133 132 / 55%); background: rgb(62 29 29 / 64%); }
.km-debrief-payload-head { display: flex; justify-content: space-between; align-items: center; gap: 10px; }
.km-debrief-payload-head strong { font-size: 13px; color: var(--ink); }
.km-debrief-payload p { margin: 0; font-size: 12px; color: var(--dim); }
.km-debrief-payload-meta { display: flex; flex-wrap: wrap; gap: 14px; font-size: 11.5px; color: var(--dim); }
.km-debrief-payload-meta b { font-family: var(--mono); }
.km-debrief-payload-meta .is-pos { color: var(--green); }
.km-debrief-payload-meta .is-neg { color: var(--red); }
.km-debrief-payload-meta .is-prestige { color: var(--amber); }
.km-debrief-badge.is-payload-delivered { background: rgb(137 232 188 / 20%); color: var(--green); border: 1px solid rgb(137 232 188 / 55%); }
.km-debrief-badge.is-payload-partial { background: rgb(255 196 119 / 20%); color: var(--amber); border: 1px solid rgb(255 196 119 / 55%); }
.km-debrief-badge.is-payload-failed { background: rgb(255 133 132 / 20%); color: var(--red); border: 1px solid rgb(255 133 132 / 55%); }
.km-debrief-mastery { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 8px 14px; }
.km-debrief-bar-item { display: flex; flex-direction: column; gap: 4px; }
.km-debrief-bar-item.is-zero { opacity: 0.45; }
.km-debrief-bar-head { display: flex; justify-content: space-between; font-size: 12px; }
.km-debrief-bar-head b { font-family: var(--mono); }
.km-debrief-track { height: 6px; border-radius: 999px; background: rgb(255 246 227 / 10%); overflow: hidden; }
.km-debrief-track i { display: block; height: 100%; border-radius: 999px; }
.km-debrief-impact { display: flex; flex-wrap: wrap; gap: 18px; padding: 10px 13px; border-radius: 7px; background: rgb(14 17 18 / 60%); border: 1px solid #eee1bb1f; }
.km-debrief-impact span { font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: var(--dim); margin-right: 6px; }
.km-debrief-impact strong { font: 700 15px/1 var(--mono); }
.km-debrief-impact .is-pos { color: var(--green); }
.km-debrief-impact .is-neg { color: var(--red); }
.km-debrief-impact .is-prestige { color: var(--amber); }
.km-debrief-actions { display: flex; flex-wrap: wrap; gap: 9px; padding-top: 4px; }
.km-debrief-actions button { padding: 9px 14px; border-radius: 6px; border: 1px solid #eee1bb45; background: rgb(255 246 227 / 6%); color: var(--ink); font: 600 12.5px/1.2 system-ui, sans-serif; cursor: pointer; }
.km-debrief-actions button:hover { border-color: var(--amber); color: var(--amber); }
.km-debrief-actions button.is-primary { border-color: var(--amber); background: rgb(255 196 119 / 20%); color: var(--ink); }
.km-debrief-actions button.is-primary:hover { background: rgb(255 196 119 / 32%); }`;

function ensureDebriefStyles(): void {
  if (typeof document === 'undefined' || document.getElementById(DEBRIEF_STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = DEBRIEF_STYLE_ID;
  style.textContent = DEBRIEF_CSS;
  document.head.append(style);
}

function escapeHtml(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

function formatAltitude(m: number): string {
  return m >= 10_000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m).toLocaleString('en-US')} m`;
}

function formatDuration(sec: number): string {
  const whole = Math.max(0, sec);
  const mins = Math.floor(whole / 60);
  const rem = (whole - mins * 60).toFixed(1).padStart(4, '0');
  return mins > 0 ? `${mins}m ${rem}s` : `${whole.toFixed(1)}s`;
}

function formatSignedFunds(delta: number): string {
  const sign = delta >= 0 ? '+' : '-';
  const abs = Math.abs(delta);
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${sign}$${Math.round(abs / 1_000)}k`;
  return `${sign}$${Math.round(abs)}`;
}

function formatSignedInt(delta: number): string {
  const rounded = Math.round(delta);
  return rounded >= 0 ? `+${rounded}` : `${rounded}`;
}

export function renderDebriefCardHtml(summary: FlightDebriefSummary): string {
  const crossedKarman = summary.peakAltitudeM >= KARMAN_LINE_M;
  const machBadges: string[] = [];
  if (summary.peakMach >= 1) machBadges.push('Mach 1');
  if (summary.peakMach >= 2) machBadges.push('Mach 2');
  if (summary.peakMach >= 3) machBadges.push('Mach 3+');

  const maxGain = Math.max(4, ...DISCIPLINES.map(d => summary.masteryGained[d] ?? 0));
  const totalMastery = DISCIPLINES.reduce((sum, d) => sum + (summary.masteryGained[d] ?? 0), 0);

  const anomalyBlock = summary.anomalyCause
    ? `<section class="km-debrief-anomaly" aria-label="Anomaly investigation">
          <strong>Anomaly Investigation Logged</strong>
          <p>${escapeHtml(summary.anomalyCause)} — Flight telemetry archived for Engineering Lab review.</p>
        </section>`
    : '';

  const pd = summary.payloadDelivery;
  const payloadBlock = pd
    ? `<section class="km-debrief-payload is-${pd.status}" aria-label="Customer payload contract result">
          <div class="km-debrief-payload-head">
            <strong>${escapeHtml(pd.contractName)}</strong>
            <span class="km-debrief-badge is-payload-${pd.status}">${pd.status.toUpperCase()}</span>
          </div>
          <p>${escapeHtml(pd.reason)}</p>
          <div class="km-debrief-payload-meta">
            <span>Settlement: <b class="${pd.payoutFunds >= 0 ? 'is-pos' : 'is-neg'}">${formatSignedFunds(pd.payoutFunds)}</b></span>
            <span>Prestige: <b class="${pd.prestigeDelta >= 0 ? 'is-prestige' : 'is-neg'}">${formatSignedInt(pd.prestigeDelta)}</b></span>
          </div>
        </section>`
    : '';

  const milestonesBlock = summary.milestonesHit.length > 0
    ? summary.milestonesHit.map(m => `<span class="km-debrief-badge is-mile">${escapeHtml(m)}</span>`).join('')
    : `<span class="km-debrief-badge">Flight Telemetry Archived</span>`;

  return `<article class="km-debrief-card">
      <header class="km-debrief-head">
        <div>
          <div class="km-debrief-eyebrow">Post-Flight Debrief · ${escapeHtml(SITE_LABELS[summary.siteId])} · ${formatDuration(summary.durationSec)}</div>
          <h2>${escapeHtml(summary.craftName)}</h2>
        </div>
        <span class="km-debrief-status ${summary.anomalyCause ? 'is-anomaly' : 'is-nominal'}">
          ${summary.anomalyCause ? 'Anomaly Logged' : 'Flight Recovered'}
        </span>
      </header>
      <dl class="km-debrief-metrics">
        <div class="km-debrief-metric">
          <dt>Peak Altitude</dt><dd>${formatAltitude(summary.peakAltitudeM)}</dd>
          ${crossedKarman ? '<div class="km-debrief-badges"><span class="km-debrief-badge is-karman">Karman Line · 100 km</span></div>' : ''}
        </div>
        <div class="km-debrief-metric">
          <dt>Peak Mach</dt><dd>M ${summary.peakMach.toFixed(2)}</dd>
          ${machBadges.length ? `<div class="km-debrief-badges">${machBadges.map(b => `<span class="km-debrief-badge is-mach">${b}</span>`).join('')}</div>` : ''}
        </div>
        <div class="km-debrief-metric"><dt>Max-Q</dt><dd>${(summary.peakDynamicPressurePa / 1000).toFixed(1)} kPa</dd></div>
        <div class="km-debrief-metric"><dt>Peak Load</dt><dd>${summary.peakGLoad.toFixed(2)} g</dd></div>
      </dl>
      <section>
        <h3 class="km-debrief-sec-title">Milestones Achieved</h3>
        <div class="km-debrief-badges">${milestonesBlock}</div>
      </section>
      ${payloadBlock}
      ${anomalyBlock}
      <section>
        <h3 class="km-debrief-sec-title">Hardware Mastery Earned by Discipline (${totalMastery > 0 ? `+${totalMastery} pts` : 'No new regimes'})</h3>
        <div class="km-debrief-mastery">
          ${DISCIPLINES.map(d => {
            const gain = summary.masteryGained[d] ?? 0;
            const meta = DISCIPLINE_STYLE[d];
            const width = gain > 0 ? Math.min(100, Math.round((gain / maxGain) * 100)) : 0;
            return `<div class="km-debrief-bar-item${gain === 0 ? ' is-zero' : ''}" data-discipline="${d}">
              <div class="km-debrief-bar-head">
                <span>${meta.label}</span>
                <b style="color:${gain > 0 ? meta.color : 'var(--muted)'}">+${gain}</b>
              </div>
              <div class="km-debrief-track"><i style="width:${width}%; background:${meta.color}"></i></div>
            </div>`;
          }).join('')}
        </div>
      </section>
      <div class="km-debrief-impact">
        <div><span>Funds</span><strong class="${summary.fundsDelta >= 0 ? 'is-pos' : 'is-neg'}">${formatSignedFunds(summary.fundsDelta)}</strong></div>
        <div><span>Prestige</span><strong class="${summary.prestigeGained >= 0 ? 'is-prestige' : 'is-neg'}">${formatSignedInt(summary.prestigeGained)}</strong></div>
      </div>
      <footer class="km-debrief-actions">
        <button type="button" class="is-primary" data-action="lab">Open Engineering Lab</button>
        <button type="button" data-action="vab">Return to Hangar / VAB</button>
        <button type="button" data-action="spacecenter">Return to Space Center</button>
        <button type="button" data-action="fly">Fly Again</button>
      </footer>
    </article>`;
}

export class FlightDebriefOverlay {
  private readonly element: HTMLDivElement;
  private readonly actions: FlightDebriefActions;
  private readonly onKeyDown: (event: KeyboardEvent) => void;

  constructor(options: FlightDebriefOverlayOptions) {
    ensureDebriefStyles();
    this.actions = options.actions;
    this.element = document.createElement('div');
    this.element.className = 'km-debrief-backdrop';
    this.element.setAttribute('role', 'dialog');
    this.element.setAttribute('aria-modal', 'true');
    this.element.setAttribute('aria-label', 'Post-Flight Debrief');
    this.element.hidden = true;

    this.element.addEventListener('click', event => {
      const btn = event.target instanceof HTMLElement ? event.target.closest('button') : null;
      if (!btn) return;
      if (btn.dataset.action === 'lab') this.actions.onOpenLab();
      else if (btn.dataset.action === 'vab') this.actions.onOpenVab();
      else if (btn.dataset.action === 'spacecenter') this.actions.onOpenSpaceCenter();
      else if (btn.dataset.action === 'fly') this.actions.onFlyAgain();
    });

    this.onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !this.element.hidden && this.actions.onDismiss) {
        this.hide();
        this.actions.onDismiss();
      }
    };
    window.addEventListener('keydown', this.onKeyDown);
    options.root.append(this.element);
  }

  isVisible(): boolean { return !this.element.hidden; }

  show(summary: FlightDebriefSummary): void {
    this.element.innerHTML = renderDebriefCardHtml(summary);
    this.element.hidden = false;
  }

  hide(): void { this.element.hidden = true; }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    this.element.remove();
  }
}
