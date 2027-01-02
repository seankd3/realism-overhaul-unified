import type { TechDisciplineId } from '../contracts/program.ts';
import type { FlightDebriefSummary } from '../contracts/session.ts';
import type { FlightTelemetrySample, SimSnapshot } from '../contracts/sim.ts';
import type { SiteId } from '../contracts/world.ts';
import { DISCIPLINES } from '../data/tech.ts';
import { EARTH_BODY } from '../data/worlds.ts';

export const KARMAN_LINE_M = 100_000;

export interface FlightRecord {
  readonly peakAltitudeM: number; readonly peakMach: number;
  readonly peakDynamicPressurePa: number; readonly peakGLoad: number;
  readonly durationSec: number; readonly anomalyCause: string | null;
  readonly milestonesHit: readonly string[]; readonly regimeSamples: readonly FlightTelemetrySample[];
}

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

function finiteNonNeg(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function pickTelemetry(s: SimSnapshot): FlightTelemetrySample {
  return {
    onGround: s.onGround, clampsAttached: s.clampsAttached, mach: s.mach,
    dynamicPressurePa: s.dynamicPressurePa, altitudeM: s.altitudeM, maxAltitudeM: s.maxAltitudeM,
    verticalSpeedMS: s.verticalSpeedMS, stagnationHeatFluxWM2: s.stagnationHeatFluxWM2,
    phase: s.phase, perigeeAltM: s.perigeeAltM,
  };
}

/** Pure headless flight-telemetry accumulator driven directly from live SimSnapshot ticks. */
export class FlightRecordTracker {
  private _peakAltitudeM = 0; private _peakMach = 0;
  private _peakDynamicPressurePa = 0; private _peakGLoad = 0;
  private _durationSec = 0; private _anomalyCause: string | null = null;
  private readonly _milestones = new Set<string>();
  private peakAtmoMachSample: FlightTelemetrySample | null = null;
  private peakAltitudeSample: FlightTelemetrySample | null = null;
  private reentrySample: FlightTelemetrySample | null = null;
  private orbitSample: FlightTelemetrySample | null = null;
  private startTimeSec: number | null = null;
  private launched = false; private wasAirborne = false; private prevVerticalSpeedMS = 0;

  get peakAltitudeM(): number { return this._peakAltitudeM; }
  get peakMach(): number { return this._peakMach; }
  get peakDynamicPressurePa(): number { return this._peakDynamicPressurePa; }
  get peakGLoad(): number { return this._peakGLoad; }
  get durationSec(): number { return this._durationSec; }
  get anomalyCause(): string | null { return this._anomalyCause; }
  get milestonesHit(): readonly string[] { return [...this._milestones]; }

  record(snapshot: SimSnapshot): void {
    const t = Number.isFinite(snapshot.simTimeSec) ? snapshot.simTimeSec : 0;
    const clamped = snapshot.clampsAttached || snapshot.phase === 'pad-clamped';
    if (!this.launched && clamped) {
      this.startTimeSec = t;
    } else {
      if (this.startTimeSec === null) this.startTimeSec = t;
      this.launched = true;
      this._durationSec = Math.max(this._durationSec, Math.max(0, t - this.startTimeSec));
    }

    const alt = Math.max(finiteNonNeg(snapshot.altitudeM), finiteNonNeg(snapshot.maxAltitudeM));
    this._peakAltitudeM = Math.max(this._peakAltitudeM, alt);
    this._peakMach = Math.max(this._peakMach, finiteNonNeg(snapshot.mach));
    this._peakDynamicPressurePa = Math.max(this._peakDynamicPressurePa, finiteNonNeg(snapshot.dynamicPressurePa));
    this._peakGLoad = Math.max(this._peakGLoad, finiteNonNeg(snapshot.gLoad));

    const airborne = !snapshot.onGround && !clamped && snapshot.phase !== 'runway' && snapshot.phase !== 'landed';
    if (airborne) {
      this.wasAirborne = true;
      if (!this.peakAltitudeSample || (Number.isFinite(snapshot.altitudeM) && snapshot.altitudeM >= this.peakAltitudeSample.altitudeM)) {
        this.peakAltitudeSample = pickTelemetry(snapshot);
      }
      const inAtmo = snapshot.altitudeM < EARTH_BODY.atmosphereHeightM
        && Number.isFinite(snapshot.dynamicPressurePa)
        && snapshot.dynamicPressurePa >= 1000
        && Number.isFinite(snapshot.mach);
      if (inAtmo) {
        if (!this.peakAtmoMachSample || snapshot.mach > this.peakAtmoMachSample.mach) {
          this.peakAtmoMachSample = pickTelemetry(snapshot);
        }
        if (snapshot.mach >= 1) this._milestones.add('Mach 1');
        if (snapshot.mach >= 2) this._milestones.add('Mach 2');
        if (snapshot.mach >= 3) this._milestones.add('Mach 3');
        if (snapshot.mach >= 6) this._milestones.add('Mach 6');
      }
      if (snapshot.altitudeM >= 15_000) this._milestones.add('Stratosphere (15 km)');
      if (snapshot.altitudeM >= KARMAN_LINE_M) this._milestones.add('Karman Line (100 km)');
      if (snapshot.phase === 'orbit' && snapshot.perigeeAltM > EARTH_BODY.atmosphereHeightM && snapshot.perigeeAltM <= snapshot.altitudeM + 1) {
        this._milestones.add('Earth Orbit');
        if (!this.orbitSample || snapshot.perigeeAltM > this.orbitSample.perigeeAltM) this.orbitSample = pickTelemetry(snapshot);
      }
      if (
        snapshot.maxAltitudeM >= KARMAN_LINE_M && snapshot.altitudeM < KARMAN_LINE_M
        && snapshot.verticalSpeedMS < 0 && snapshot.stagnationHeatFluxWM2 >= 50_000
      ) {
        this._milestones.add('Atmospheric Reentry');
        if (!this.reentrySample || snapshot.stagnationHeatFluxWM2 > this.reentrySample.stagnationHeatFluxWM2) {
          this.reentrySample = pickTelemetry(snapshot);
        }
      }
    } else if (this.wasAirborne && snapshot.onGround && !this._anomalyCause && this.prevVerticalSpeedMS < -25) {
      this._anomalyCause = `Hard surface impact (${Math.abs(this.prevVerticalSpeedMS).toFixed(1)} m/s descent)`;
    }

    if (Number.isFinite(snapshot.verticalSpeedMS)) this.prevVerticalSpeedMS = snapshot.verticalSpeedMS;
  }

  recordAnomaly(cause: string): void {
    const trimmed = cause.trim();
    if (trimmed) this._anomalyCause = trimmed;
  }

  getRecord(): FlightRecord {
    const regimeSamples = [
      this.peakAtmoMachSample, this.peakAltitudeSample, this.reentrySample, this.orbitSample,
    ].filter((s): s is FlightTelemetrySample => s !== null);
    return {
      peakAltitudeM: this._peakAltitudeM, peakMach: this._peakMach,
      peakDynamicPressurePa: this._peakDynamicPressurePa, peakGLoad: this._peakGLoad,
      durationSec: this._durationSec, anomalyCause: this._anomalyCause,
      milestonesHit: this.milestonesHit, regimeSamples,
    };
  }

  toSummary(options: DebriefSummaryOptions): FlightDebriefSummary {
    return {
      id: options.id ?? `flight-${Date.now()}`,
      craftName: options.craftName, siteId: options.siteId,
      durationSec: this._durationSec, peakAltitudeM: this._peakAltitudeM, peakMach: this._peakMach,
      peakDynamicPressurePa: this._peakDynamicPressurePa, peakGLoad: this._peakGLoad,
      milestonesHit: options.milestonesHit ?? this.milestonesHit,
      anomalyCause: options.anomalyCause !== undefined ? options.anomalyCause : this._anomalyCause,
      masteryGained: options.masteryGained ?? {},
      prestigeGained: options.prestigeGained ?? 0, fundsDelta: options.fundsDelta ?? 0,
    };
  }

  reset(): void {
    this._peakAltitudeM = 0; this._peakMach = 0; this._peakDynamicPressurePa = 0;
    this._peakGLoad = 0; this._durationSec = 0; this._anomalyCause = null;
    this._milestones.clear();
    this.peakAtmoMachSample = null; this.peakAltitudeSample = null;
    this.reentrySample = null; this.orbitSample = null;
    this.startTimeSec = null; this.launched = false; this.wasAirborne = false; this.prevVerticalSpeedMS = 0;
  }
}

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

    const milestonesBlock = summary.milestonesHit.length > 0
      ? summary.milestonesHit.map(m => `<span class="km-debrief-badge is-mile">${escapeHtml(m)}</span>`).join('')
      : `<span class="km-debrief-badge">Flight Telemetry Archived</span>`;

    this.element.innerHTML = `<article class="km-debrief-card">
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
        <div><span>Prestige</span><strong class="is-prestige">+${summary.prestigeGained}</strong></div>
      </div>
      <footer class="km-debrief-actions">
        <button type="button" class="is-primary" data-action="lab">Open Engineering Lab</button>
        <button type="button" data-action="vab">Return to Hangar / VAB</button>
        <button type="button" data-action="spacecenter">Return to Space Center</button>
        <button type="button" data-action="fly">Fly Again</button>
      </footer>
    </article>`;
    this.element.hidden = false;
  }

  hide(): void { this.element.hidden = true; }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    this.element.remove();
  }
}
