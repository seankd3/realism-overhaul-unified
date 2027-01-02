import type { GuidanceMode, SimSnapshot } from '../contracts/sim.ts';
import type { WorkbenchComponentSpec, WorkbenchSafetyRule } from '../contracts/workbench.ts';
import { projectAttitude, projectVelocity } from './navball.ts';
import './cockpitIva.css';

export type CockpitPanelEra = Exclude<WorkbenchComponentSpec['panel'], 'none'>;
export type SafetyRuleStatus = 'armed' | 'triggered' | 'standby' | 'fault';

export interface CockpitSafetyRuleStatus {
  readonly id: string; readonly conditionLabel: string; readonly actionLabel: string;
  readonly status: SafetyRuleStatus; readonly category?: WorkbenchSafetyRule['category'];
}
export interface CockpitIvaExtra {
  readonly safetyRules?: readonly (CockpitSafetyRuleStatus | WorkbenchSafetyRule)[];
  readonly abortArmed?: boolean; readonly abortActive?: boolean;
  readonly masterAlarm?: boolean; readonly stageReady?: boolean; readonly stallWarning?: boolean;
}
export interface CockpitIvaOptions {
  readonly root: HTMLElement; readonly panelEra?: CockpitPanelEra;
  readonly craftName?: string; readonly onClose?: () => void; readonly visible?: boolean;
}

const ERA_TITLES: Readonly<Record<CockpitPanelEra, string>> = { analog: '1950s ANALOG BAY', digital: '1960s APOLLO DSKY', glass: 'MODERN GLASS MFD' };
const GUIDANCE_LABELS: Readonly<Record<GuidanceMode, string>> = { manual: 'MANUAL', 'attitude-hold': 'ATT-HOLD', prograde: 'PROGRADE', 'pitch-program': 'PITCH-PRG', 'orbital-pvg': 'ORB-PVG' };
const PHASE_PROG: Readonly<Record<SimSnapshot['phase'], string>> = { 'pad-clamped': 'P01', runway: 'P02', flight: 'P11', suborbital: 'P21', orbit: 'P40', landed: 'P68' };

let nextClipId = 0;

const finite = (v: number | undefined, fb = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : fb);
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const esc = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const fmtKm = (m: number) => (Number.isFinite(m) ? `${(m / 1000).toFixed(1)} KM` : 'ESC');
const fmtAlt = (m: number) => (Math.abs(m) >= 10_000 ? `${(m / 1000).toFixed(1)} KM` : `${Math.round(m)} M`);
const fmtHdg = (deg: number) => `${String(((Math.round(deg) % 360) + 360) % 360).padStart(3, '0')}°`;
const setText = (el: Element | null | undefined, v: string) => { if (el && el.textContent !== v) el.textContent = v; };
const setAttr = (el: Element | null | undefined, k: string, v: string) => { if (el && el.getAttribute(k) !== v) el.setAttribute(k, v); };
const setVar = (el: HTMLElement, k: string, v: string) => { if (el.style.getPropertyValue(k) !== v) el.style.setProperty(k, v); };

function normalizeSafetyCards(
  s: SimSnapshot, dynQPa: number, heatFluxWM2: number, extra?: CockpitIvaExtra,
): readonly CockpitSafetyRuleStatus[] {
  if (extra?.safetyRules && extra.safetyRules.length > 0) {
    return extra.safetyRules.map(r => ('status' in r ? r : {
      id: r.id, category: r.category, conditionLabel: r.conditionLabel,
      actionLabel: r.actionLabel, status: r.enabled ? 'armed' : 'standby',
    }));
  }
  return [
    { id: 'auto-maxq', conditionLabel: 'Q > 30 kPa', actionLabel: 'THROTTLE LIMIT', status: dynQPa > 30_000 ? 'triggered' : 'armed' },
    { id: 'auto-thermal', conditionLabel: 'FLUX > 350 kW/m²', actionLabel: 'HEATSHIELD ALERT', status: heatFluxWM2 >= 350_000 ? 'triggered' : 'armed' },
    { id: 'auto-chute', conditionLabel: 'ALT < 2.2 km DESC', actionLabel: 'DEPLOY CHUTES', status: !s.onGround && s.altitudeM < 2200 && s.verticalSpeedMS < -12 ? 'triggered' : 'armed' },
  ];
}

function deriveIvaState(s: SimSnapshot, peakG: number, extra?: CockpitIvaExtra) {
  const att = projectAttitude(s.quatLocalEnu), velMarker = projectVelocity(s);
  const mach = finite(s.mach), speedMS = finite(s.surfaceSpeedMS), altM = finite(s.altitudeM);
  const vsiMS = finite(s.verticalSpeedMS), gLoad = finite(s.gLoad, 1);
  const dynQPa = finite(s.dynamicPressurePa), heatFluxWM2 = finite(s.stagnationHeatFluxWM2);
  const fuelPct = s.propellantCapacityKg > 0 ? clamp((100 * s.propellantKg) / s.propellantCapacityKg, 0, 100) : 0;
  const apM = s.orbitalElements.apoapsisAltM, peM = s.orbitalElements.periapsisAltM;
  const guidance: GuidanceMode = s.guidanceMode ?? 'manual';
  const curStage = s.currentStage ?? 1, totStages = s.totalStages ?? 1;

  const maxq = dynQPa > 30_000, gear = Boolean(s.gearDown);
  const stall = extra?.stallWarning ?? (!s.onGround && dynQPa > 200 && Math.abs(finite(s.alphaRad)) > 0.24 && mach < 0.9);
  const stage = extra?.stageReady ?? (s.clampsAttached || (totStages > curStage && fuelPct <= 5 && !s.onGround));
  const abort = extra?.abortActive ?? (gLoad >= 9 || heatFluxWM2 >= 350_000);
  const safetyCards = normalizeSafetyCards(s, dynQPa, heatFluxWM2, extra);
  const lesArm = extra?.abortArmed ?? (altM < 90_000 && s.phase !== 'orbit' && s.phase !== 'landed');
  const masterAlarm = extra?.masterAlarm ?? (abort || stall || dynQPa > 65_000 || safetyCards.some(c => c.status === 'fault' || c.status === 'triggered'));
  const transonic = clamp(1 - Math.abs(mach - 1.0) / 0.35, 0, 1) * clamp((dynQPa - 3000) / 25_000, 0, 1);
  const amp = clamp(transonic * 2.2 + clamp((Math.abs(gLoad) - 2.5) / 6.5, 0, 1) * 1.8, 0, 3.6);
  const t = finite(s.simTimeSec);
  const tremorX = amp > 0.05 ? Math.round(Math.sin(t * 53.1) * amp * 10) / 10 : 0;
  const tremorY = amp > 0.05 ? Math.round(Math.cos(t * 67.3) * amp * 10) / 10 : 0;
  return {
    pitchDeg: finite(att.pitch), rollDeg: finite(att.roll), headingDeg: finite(att.heading), velMarker,
    mach, speedMS, altM, vsiMS, gLoad, peakG, dynQPa, heatFluxWM2, fuelPct, apM, peM,
    guidance, phase: s.phase, stageLabel: `S${curStage}/${totStages}`, safetyCards, tremorX, tremorY,
    lamps: { maxq, stall, gear, stage, abort, 'master-alarm': masterAlarm, 'les-arm': lesArm, 'comp-acty': t > 0 || guidance !== 'manual' } as Record<string, boolean>,
  };
}
type DerivedIvaState = ReturnType<typeof deriveIvaState>;

const lampHtml = (id: string, tone: 'amber' | 'crimson' | 'green', label: string) =>
  `<span class="km-iva-lamp" data-lamp="${id}" data-tone="${tone}" data-lit="false">${label}</span>`;
const FIVE_LAMPS = lampHtml('maxq', 'amber', 'MAX-Q') + lampHtml('stall', 'crimson', 'STALL')
  + lampHtml('gear', 'green', 'GEAR') + lampHtml('stage', 'amber', 'STAGE') + lampHtml('abort', 'crimson', 'ABORT');
const dskyCell = (key: string, label: string, init: string) =>
  `<div class="km-iva-dsky-cell"><span>${label}</span><b data-dsky="${key}">${init}</b></div>`;
const glassBar = (key: string, label: string, init: string) =>
  `<div class="km-iva-bar-row"><div class="km-iva-bar-head"><span>${label}</span><b data-mfd="${key}">${init}</b></div>`
  + `<div class="km-iva-bar-track"><div class="km-iva-bar-fill" data-bar="${key}" data-tone="normal"></div></div></div>`;
const dialDrum = (key: string, init: string, fill: string, w = 50, y = 14) =>
  `<rect x="${-w / 2}" y="${y}" width="${w}" height="14" rx="2" fill="#090b0d" stroke="#534c3f"/>`
  + `<text data-readout="${key}" y="${y + 10}" text-anchor="middle" fill="${fill}" font-size="8.5" font-family="monospace">${init}</text>`;
const dialTicks = (count: number, startDeg: number, sweepDeg: number) =>
  Array.from({ length: count + 1 }, (_, i) => {
    const a = startDeg + (sweepDeg * i) / count;
    const major = i % 2 === 0;
    return `<line x1="0" y1="-48" x2="0" y2="${major ? -39 : -43}" stroke="#e9ddc0" stroke-width="${major ? 1.8 : 1}" transform="rotate(${a})"/>`;
  }).join('');
const dialCard = (gauge: string, label: string, aria: string, body: string) =>
  `<div class="km-iva-dial-card" data-gauge="${gauge}"><svg viewBox="-60 -60 120 120" role="img" aria-label="${aria}">`
  + `<circle r="54" fill="#121518" stroke="#857b66" stroke-width="2.4"/>${body}</svg><span class="km-iva-dial-label">${label}</span></div>`;
const attSphere = (clipId: string, sky: string, gnd: string, line: string, extra = '') =>
  `<defs><clipPath id="${clipId}"><circle r="44"/></clipPath></defs><g clip-path="url(#${clipId})"><g data-att-roll transform="rotate(0)">`
  + `<g data-att-pitch transform="translate(0 0)"><rect x="-70" y="-120" width="140" height="120" fill="${sky}"/>`
  + `<rect x="-70" y="0" width="140" height="120" fill="${gnd}"/><line x1="-60" y1="0" x2="60" y2="0" stroke="${line}" stroke-width="2"/>${extra}</g></g></g>`;

const CANOPY_SVG = `<svg class="km-iva-canopy" viewBox="0 0 1600 900" preserveAspectRatio="none" aria-hidden="true">`
  + `<path d="M0 0H1600V24C1220 10 380 10 0 24Z" fill="#101316" fill-opacity="0.9"/>`
  + `<path d="M0 0H86L158 588H0ZM1600 0H1514L1442 588H1600Z" fill="#0f1215" fill-opacity="0.82"/>`
  + `<path d="M86 0L158 588M1514 0L1442 588" stroke="#cfc5ae" stroke-opacity="0.28" stroke-width="2.5"/>`
  + `<path d="M150 588C540 562 1060 562 1450 588" fill="none" stroke="#d8ccb2" stroke-opacity="0.28" stroke-width="2.5"/></svg>`;

function buildAnalogMarkup(clipId: string): string {
  const lbl = (t: string) => `<text y="-22" text-anchor="middle" fill="#b7ad96" font-size="8" font-family="monospace">${t}</text>`;
  const bars = '<line x1="-18" y1="-15" x2="18" y2="-15" stroke="#fff3d4" stroke-width="1.2"/><line x1="-18" y1="15" x2="18" y2="15" stroke="#fff3d4" stroke-width="1.2" stroke-dasharray="3 2"/>';
  return `<div class="km-iva-analog" data-bay="analog">`
    + dialCard('airspeed', 'Airspeed / Mach', 'Airspeed and Mach dial', `${dialTicks(16, -150, 300)}${lbl('MACH')}${dialDrum('mach', 'M 0.00', '#ffc477', 48)}`
      + `<text data-readout="ias" y="38" text-anchor="middle" fill="#9fb0b8" font-size="7.5" font-family="monospace">0 m/s</text>`
      + `<g data-needle="mach" transform="rotate(-150)"><path d="M-2 8L0 -43L2 8Z" fill="#fff2d2"/><circle r="4.5" fill="#d9a452"/></g>`)
    + dialCard('attitude', 'Attitude Ball', 'Attitude indicator ball', attSphere(clipId, '#2c5e7d', '#7c4b30', '#fff3d4', bars)
      + `<path d="M-26 0H-9L-4 5H4L9 0H26" fill="none" stroke="#ffbd52" stroke-width="2.8" stroke-linejoin="round"/>${dialDrum('hdg', '090°', '#ffe1a3', 36, 33)}`)
    + dialCard('altimeter', 'Baro Altimeter', 'Barometric altimeter', `${dialTicks(20, 0, 360)}${lbl('ALT')}${dialDrum('alt', '0 M', '#fff2d2', 52)}`
      + `<g data-needle="alt-coarse" transform="rotate(0)"><path d="M-3 6L0 -27L3 6Z" fill="#d9a452"/></g>`
      + `<g data-needle="alt-fine" transform="rotate(0)"><path d="M-1.8 8L0 -43L1.8 8Z" fill="#fff6e3"/><circle r="4" fill="#8f856f"/></g>`)
    + dialCard('vsi', 'Vertical Speed', 'Vertical speed indicator', `${dialTicks(12, -160, 320)}${lbl('VSI')}${dialDrum('vsi', '0.0 m/s', '#89e8bc', 52)}`
      + `<g data-needle="vsi" transform="rotate(-90)"><path d="M-2 7L0 -42L2 7Z" fill="#fff6e3"/><circle r="4" fill="#d9a452"/></g>`)
    + dialCard('gmeter', 'G-Meter / Peak', 'G-meter with peak telltale needle',
      `<path d="M35 -28 A45 45 0 0 1 42 16" fill="none" stroke="#ff6b68" stroke-width="4" stroke-opacity="0.75"/>`
      + `${dialTicks(13, -135, 270)}${lbl('G-LOAD')}${dialDrum('gload', '1.00 G', '#ffc477', 44)}`
      + `<g data-needle="gpeak" transform="rotate(-52)"><path d="M-1.5 5L0 -42L1.5 5Z" fill="#ff5a54"/></g>`
      + `<g data-needle="gload" transform="rotate(-52)"><path d="M-2 7L0 -40L2 7Z" fill="#fff6e3"/><circle r="4" fill="#d9a452"/></g>`)
    + `<div class="km-iva-analog-side"><div class="km-iva-annunciators">${FIVE_LAMPS}</div>`
    + `<div class="km-iva-analog-meta"><span>FUEL</span><b data-readout="fuel">0%</b></div></div></div>`;
}

function buildDigitalMarkup(clipId: string): string {
  return `<div class="km-iva-dsky" data-bay="digital">`
    + `<div class="km-iva-dsky-panel"><div class="km-iva-dsky-lamps">`
    + lampHtml('master-alarm', 'crimson', 'MASTER ALARM') + lampHtml('les-arm', 'amber', 'LES ARM')
    + lampHtml('maxq', 'amber', 'MAX-Q') + lampHtml('gear', 'green', 'GEAR')
    + lampHtml('stage', 'amber', 'STAGE') + lampHtml('comp-acty', 'green', 'COMP ACTY')
    + `</div></div><div class="km-iva-dsky-panel"><div class="km-iva-dsky-head">`
    + dskyCell('prog', 'PROG', 'P01') + dskyCell('verb', 'VERB', 'V16')
    + dskyCell('noun', 'NOUN', 'N62') + dskyCell('guidance', 'GUIDANCE MODE', 'MANUAL')
    + `</div><div class="km-iva-dsky-grid">`
    + dskyCell('alt', 'ALT', '0 M') + dskyCell('vel', 'VEL', '0 M/S') + dskyCell('appe', 'AP / PE', '0.0 / 0.0 KM')
    + dskyCell('fuel', 'FUEL %', '0.0 %') + dskyCell('gload', 'G-LOAD', '1.00 G') + dskyCell('mach', 'MACH / Q', 'M 0.00 · 0.0 KPA')
    + `</div></div><div class="km-iva-dsky-panel km-iva-dsky-fdai">`
    + `<svg viewBox="-56 -56 112 112" role="img" aria-label="Apollo FDAI attitude sphere">`
    + `<circle r="52" fill="#060b08" stroke="#3c6650" stroke-width="2"/>${attSphere(clipId, '#133326', '#0a1612', '#4bff9a')}`
    + `<path d="M-24 0H-8M8 0H24M0 -8V8" stroke="#ffb84d" stroke-width="2"/></svg>`
    + `<div class="km-iva-dsky-att-row">${dskyCell('pitch', 'PIT', '0°')}${dskyCell('roll', 'ROL', '0°')}${dskyCell('hdg', 'HDG', '090°')}</div></div></div>`;
}

const svgTxt = (x: number, y: number, fill: string, sz: number, text: string, mfd?: string) =>
  `<text${mfd ? ` data-mfd="${mfd}"` : ''} x="${x}" y="${y}" text-anchor="middle" fill="${fill}" font-size="${sz}" font-family="monospace">${text}</text>`;

function buildGlassMarkup(clipId: string): string {
  const rungs = [-30, -20, -10, 10, 20, 30].map(deg =>
    `<g transform="translate(0 ${-deg * 1.8})"><path d="M-38 0H-14M14 0H38" stroke="#67e3ff" stroke-width="1.4" ${deg < 0 ? 'stroke-dasharray="4 3"' : ''}/>`
    + `<text x="44" y="3" fill="#67e3ff" font-size="8" font-family="monospace">${deg > 0 ? `+${deg}` : deg}</text></g>`).join('');
  const ticks = (x: number, d: number) =>
    Array.from({ length: 13 }, (_, i) => `<line x1="${x}" y1="${i * 14 - 40}" x2="${x + d * 7}" y2="${i * 14 - 40}" stroke="#3e7d9e" stroke-width="1.2"/>`).join('');
  return `<div class="km-iva-glass" data-bay="glass"><div class="km-iva-glass-card">`
    + `<svg class="km-iva-pfd-svg" viewBox="0 0 420 200" role="img" aria-label="Modern Glass Primary Flight Display">`
    + `<defs><clipPath id="${clipId}"><rect x="86" y="18" width="248" height="150" rx="4"/></clipPath>`
    + `<clipPath id="${clipId}-t"><rect x="8" y="36" width="404" height="128"/></clipPath></defs>`
    + `<rect x="1" y="1" width="418" height="198" rx="6" fill="#070d14" stroke="#244c63"/><g clip-path="url(#${clipId})">`
    + `<g data-mfd-ladder transform="translate(210 93) rotate(0) translate(0 0)">`
    + `<rect x="-240" y="-260" width="480" height="260" fill="#0d2438"/><rect x="-240" y="0" width="480" height="260" fill="#201815"/>`
    + `<line x1="-220" y1="0" x2="220" y2="0" stroke="#9ef0ff" stroke-width="1.8"/>${rungs}</g>`
    + `<g data-mfd-fpv visibility="hidden" transform="translate(210 93)" fill="none" stroke="#6dffb0" stroke-width="2">`
    + `<circle r="6"/><path d="M-15 0H-6M6 0H15M0 -6V-13"/><path data-mfd-retro d="M-4 -4L4 4M-4 4L4 -4" display="none"/></g></g>`
    + `<path d="M188 93H204L210 98L216 93H232" fill="none" stroke="#ffc477" stroke-width="2.2"/>`
    + `<rect x="8" y="18" width="72" height="150" rx="3" fill="#0a141f" stroke="#2a5772"/>`
    + `<rect x="340" y="18" width="72" height="150" rx="3" fill="#0a141f" stroke="#2a5772"/>`
    + `<g clip-path="url(#${clipId}-t)"><g data-tape="mach" transform="translate(0 0)">${ticks(78, -1)}</g><g data-tape="alt" transform="translate(0 0)">${ticks(342, 1)}</g></g>`
    + svgTxt(44, 32, '#67e3ff', 8.5, 'MACH') + svgTxt(42, 96, '#fff6e3', 14, '0.00', 'mach') + svgTxt(42, 116, '#89e8bc', 9, '0 m/s', 'vel')
    + svgTxt(376, 32, '#67e3ff', 8.5, 'ALT') + svgTxt(378, 96, '#fff6e3', 12.5, '0 M', 'alt') + svgTxt(378, 116, '#89e8bc', 9, '0.0 m/s', 'vsi')
    + svgTxt(210, 14, '#ffc477', 10, 'HDG 090°', 'hdg') + svgTxt(210, 186, '#8ad8ff', 9.5, 'AP 0.0 KM · PE 0.0 KM · MANUAL', 'orbit')
    + `</svg></div><div class="km-iva-glass-card"><div><div class="km-iva-glass-title">Systems Telemetry</div><div class="km-iva-bars">`
    + glassBar('prop', 'PROPELLANT', '0.0%') + glassBar('thermal', 'THERMAL FLUX', '0 kW/m²') + glassBar('dynq', 'DYN Q / G', '0.0 kPa · 1.0G')
    + `</div></div><div class="km-iva-glass-pills">${FIVE_LAMPS}</div></div>`
    + `<div class="km-iva-glass-card"><div class="km-iva-glass-title">IF → THEN Safety Bus</div><div class="km-iva-safety-grid" data-safety-list></div></div></div>`;
}

export class CockpitIvaOverlay {
  private readonly element: HTMLElement;
  private readonly eraTagEl: HTMLElement | null;
  private readonly closeBtn: HTMLButtonElement | null;
  private readonly bayEl: HTMLElement;
  private readonly onCloseClick: () => void;
  private era: CockpitPanelEra;
  private visible: boolean;
  private disposed = false;
  private peakG = 1;
  private lastSimTimeSec = -1;
  private lastInput: { readonly snapshot: SimSnapshot; readonly extra?: CockpitIvaExtra } | null = null;
  private safetyKey = '';
  private refs: Record<string, Element> = {};
  private safetyEls = new Map<string, { readonly card: Element; readonly lamp: Element }>();

  constructor(options: CockpitIvaOptions) {
    this.era = options.panelEra ?? 'analog';
    this.visible = options.visible ?? false;
    this.element = document.createElement('section');
    this.element.className = 'km-iva';
    this.element.setAttribute('aria-label', 'Cockpit IVA Instrument Bay');
    this.element.setAttribute('data-era', this.era);
    this.element.setAttribute('data-visible', String(this.visible));
    this.element.hidden = !this.visible;
    this.element.innerHTML = `<div class="km-iva-rig">${CANOPY_SVG}<div class="km-iva-topbar">`
      + `<span class="km-iva-craft">${esc(options.craftName ?? 'KARMAN CRAFT')}</span>`
      + `<span class="km-iva-era-tag">${ERA_TITLES[this.era]}</span>`
      + `<button type="button" class="km-iva-close" data-action="close-iva">EXIT IVA <kbd>C</kbd></button>`
      + `</div><div class="km-iva-bay-wrap"><div class="km-iva-bay"></div></div></div>`;
    this.eraTagEl = this.element.querySelector('.km-iva-era-tag');
    this.closeBtn = this.element.querySelector('button[data-action="close-iva"]');
    this.bayEl = this.element.querySelector('.km-iva-bay')!;
    this.onCloseClick = () => { this.setVisible(false); options.onClose?.(); };
    this.closeBtn?.addEventListener('click', this.onCloseClick);
    this.mountEraBay(this.era);
    options.root.append(this.element);
  }

  isVisible(): boolean { return this.visible && !this.disposed; }

  setVisible(visible: boolean): void {
    if (this.disposed) return;
    this.visible = Boolean(visible);
    setAttr(this.element, 'data-visible', String(this.visible));
    this.element.hidden = !this.visible;
    if (this.visible && this.lastInput) this.update(this.lastInput.snapshot, this.lastInput.extra);
  }

  setPanelEra(era: CockpitPanelEra): void {
    if (this.disposed || era === this.era) return;
    this.era = era;
    setAttr(this.element, 'data-era', era);
    setText(this.eraTagEl, ERA_TITLES[era]);
    this.mountEraBay(era);
    if (this.lastInput) this.update(this.lastInput.snapshot, this.lastInput.extra);
  }

  update(snapshot: SimSnapshot, extra?: CockpitIvaExtra): void {
    if (this.disposed) return;
    const t = finite(snapshot.simTimeSec);
    if (t < this.lastSimTimeSec) this.peakG = 1;
    this.lastSimTimeSec = t;
    this.peakG = Math.max(this.peakG, Math.abs(finite(snapshot.gLoad, 1)));
    this.lastInput = { snapshot, extra };
    const st = deriveIvaState(snapshot, this.peakG, extra);
    setVar(this.element, '--iva-tx', `${st.tremorX}px`);
    setVar(this.element, '--iva-ty', `${st.tremorY}px`);
    for (const [key, lit] of Object.entries(st.lamps)) setAttr(this.refs[`lamp:${key}`], 'data-lit', String(lit));
    if (this.era === 'analog') this.updateAnalog(st);
    else if (this.era === 'digital') this.updateDigital(st);
    else this.updateGlass(st);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true; this.visible = false;
    this.closeBtn?.removeEventListener('click', this.onCloseClick);
    this.element.remove();
    this.refs = {}; this.safetyEls.clear(); this.lastInput = null;
  }

  private mountEraBay(era: CockpitPanelEra): void {
    const clipId = `km-iva-clip-${nextClipId++}`;
    this.safetyKey = ''; this.safetyEls.clear(); this.refs = {};
    this.bayEl.innerHTML = era === 'analog' ? buildAnalogMarkup(clipId) : era === 'digital' ? buildDigitalMarkup(clipId) : buildGlassMarkup(clipId);
    for (const [attr, prefix] of [['data-lamp', 'lamp:'], ['data-needle', 'n:'], ['data-readout', 'r:'], ['data-dsky', 'd:'], ['data-mfd', 'm:'], ['data-bar', 'b:'], ['data-tape', 't:']] as const) {
      this.bayEl.querySelectorAll(`[${attr}]`).forEach(el => { const k = el.getAttribute(attr); if (k) this.refs[`${prefix}${k}`] = el; });
    }
    for (const [sel, key] of [['[data-att-roll]', 'attRoll'], ['[data-att-pitch]', 'attPitch'], ['[data-mfd-ladder]', 'ladder'], ['[data-mfd-fpv]', 'fpv'], ['[data-mfd-retro]', 'retro'], ['[data-safety-list]', 'safetyList']] as const) {
      const el = this.bayEl.querySelector(sel); if (el) this.refs[key] = el;
    }
  }

  private writeText(entries: readonly (readonly [string, string])[]): void { for (const [k, v] of entries) setText(this.refs[k], v); }
  private writeXform(entries: readonly (readonly [string, string])[]): void { for (const [k, v] of entries) setAttr(this.refs[k], 'transform', v); }

  private updateAnalog(st: DerivedIvaState): void {
    const gDeg = (g: number) => (-135 + (clamp(g + 3, 0, 13) / 13) * 270).toFixed(1);
    this.writeXform([
      ['n:mach', `rotate(${(-150 + clamp(st.mach / 4, 0, 1) * 300).toFixed(1)})`],
      ['n:alt-fine', `rotate(${(((st.altM % 1000) / 1000) * 360).toFixed(1)})`],
      ['n:alt-coarse', `rotate(${(((st.altM % 10_000) / 10_000) * 360).toFixed(1)})`],
      ['n:vsi', `rotate(${(-90 + (Math.atan(st.vsiMS / 40) / (Math.PI / 2)) * 155).toFixed(1)})`],
      ['n:gload', `rotate(${gDeg(st.gLoad)})`], ['n:gpeak', `rotate(${gDeg(st.peakG)})`],
      ['attRoll', `rotate(${(-st.rollDeg).toFixed(1)})`], ['attPitch', `translate(0 ${(clamp(st.pitchDeg, -60, 60) * 0.65).toFixed(1)})`],
    ]);
    this.writeText([
      ['r:mach', `M ${st.mach.toFixed(2)}`], ['r:ias', `${Math.round(st.speedMS)} m/s`], ['r:hdg', fmtHdg(st.headingDeg)],
      ['r:alt', fmtAlt(st.altM)], ['r:vsi', `${st.vsiMS >= 0 ? '+' : ''}${st.vsiMS.toFixed(1)} m/s`],
      ['r:gload', `${st.gLoad.toFixed(2)} G`], ['r:fuel', `${st.fuelPct.toFixed(0)}%`],
    ]);
  }

  private updateDigital(st: DerivedIvaState): void {
    this.writeText([
      ['d:prog', PHASE_PROG[st.phase]], ['d:verb', st.lamps['master-alarm'] ? 'V05' : 'V16'],
      ['d:noun', st.phase === 'orbit' ? 'N44' : 'N62'], ['d:guidance', GUIDANCE_LABELS[st.guidance]],
      ['d:alt', fmtAlt(st.altM)], ['d:vel', `${Math.round(st.speedMS)} M/S`],
      ['d:appe', `${fmtKm(st.apM)} / ${fmtKm(st.peM)}`], ['d:fuel', `${st.fuelPct.toFixed(1)} %`],
      ['d:gload', `${st.gLoad.toFixed(2)} G`], ['d:mach', `M ${st.mach.toFixed(2)} · ${(st.dynQPa / 1000).toFixed(1)} KPA`],
      ['d:pitch', `${Math.round(st.pitchDeg)}°`], ['d:roll', `${Math.round(st.rollDeg)}°`], ['d:hdg', fmtHdg(st.headingDeg)],
    ]);
    this.writeXform([
      ['attRoll', `rotate(${(-st.rollDeg).toFixed(1)})`], ['attPitch', `translate(0 ${(clamp(st.pitchDeg, -60, 60) * 0.6).toFixed(1)})`],
    ]);
  }

  private updateGlass(st: DerivedIvaState): void {
    this.writeXform([
      ['ladder', `translate(210 93) rotate(${(-st.rollDeg).toFixed(1)}) translate(0 ${(clamp(st.pitchDeg, -45, 45) * 1.8).toFixed(1)})`],
      ['t:mach', `translate(0 ${((st.mach * 28) % 14).toFixed(1)})`], ['t:alt', `translate(0 ${(((st.altM / 250) * 14) % 14).toFixed(1)})`],
    ]);
    if (st.velMarker) {
      setAttr(this.refs.fpv, 'visibility', 'visible');
      setAttr(this.refs.fpv, 'transform', `translate(${(210 + clamp(st.velMarker.x * 1.15, -108, 108)).toFixed(1)} ${(93 + clamp(st.velMarker.y * 0.85, -62, 62)).toFixed(1)})`);
      setAttr(this.refs.fpv, 'stroke', st.velMarker.retrograde ? '#ff9c8a' : '#6dffb0');
      setAttr(this.refs.retro, 'display', st.velMarker.retrograde ? 'inline' : 'none');
    } else {
      setAttr(this.refs.fpv, 'visibility', 'hidden');
    }
    const heatKw = st.heatFluxWM2 / 1000, dynQKpa = st.dynQPa / 1000;
    this.writeText([
      ['m:mach', st.mach.toFixed(2)], ['m:vel', `${Math.round(st.speedMS)} m/s`], ['m:alt', fmtAlt(st.altM)],
      ['m:vsi', `${st.vsiMS >= 0 ? '+' : ''}${st.vsiMS.toFixed(1)} m/s`],
      ['m:hdg', `HDG ${fmtHdg(st.headingDeg)} · ${st.stageLabel}`],
      ['m:orbit', `AP ${fmtKm(st.apM)} · PE ${fmtKm(st.peM)} · ${GUIDANCE_LABELS[st.guidance]}`],
      ['m:prop', `${st.fuelPct.toFixed(1)}%`], ['m:thermal', `${Math.round(heatKw)} kW/m²`],
      ['m:dynq', `${dynQKpa.toFixed(1)} kPa · ${st.gLoad.toFixed(1)}G`],
    ]);
    this.setBar('prop', st.fuelPct, st.fuelPct <= 8 ? 'critical' : st.fuelPct <= 20 ? 'caution' : 'normal');
    this.setBar('thermal', (heatKw / 500) * 100, heatKw >= 350 ? 'critical' : heatKw >= 150 ? 'caution' : 'normal');
    this.setBar('dynq', (dynQKpa / 60) * 100, dynQKpa >= 45 ? 'critical' : dynQKpa > 30 ? 'caution' : 'normal');
    this.syncSafetyCards(st.safetyCards);
  }

  private setBar(key: string, pct: number, tone: 'normal' | 'caution' | 'critical'): void {
    const el = this.refs[`b:${key}`] as HTMLElement | undefined;
    if (!el) return;
    const width = `${clamp(pct, 0, 100).toFixed(1)}%`;
    if (el.style.width !== width) el.style.width = width;
    setAttr(el, 'data-tone', tone);
  }

  private syncSafetyCards(cards: readonly CockpitSafetyRuleStatus[]): void {
    const listEl = this.refs.safetyList;
    if (!listEl) return;
    const key = cards.map(c => `${c.id}|${c.conditionLabel}|${c.actionLabel}`).join('\n');
    if (key !== this.safetyKey) {
      this.safetyKey = key;
      this.safetyEls.clear();
      listEl.innerHTML = cards.map(c => `<div class="km-iva-safety-card" data-safety-rule="${esc(c.id)}" data-status="${c.status}">`
        + `<span class="km-iva-safety-rule"><em>IF</em> ${esc(c.conditionLabel)} → <em>THEN</em> ${esc(c.actionLabel)}</span>`
        + `<span class="km-iva-safety-lamp">${c.status.toUpperCase()}</span></div>`).join('');
      for (let i = 0; i < cards.length; i++) {
        const card = listEl.children[i], lamp = card?.querySelector('.km-iva-safety-lamp') ?? null;
        if (card && lamp) this.safetyEls.set(cards[i]!.id, { card, lamp });
      }
    }
    for (const c of cards) {
      const entry = this.safetyEls.get(c.id);
      if (entry) { setAttr(entry.card, 'data-status', c.status); setText(entry.lamp, c.status.toUpperCase()); }
    }
  }
}

export const createCockpitIvaOverlay = (options: CockpitIvaOptions): CockpitIvaOverlay => new CockpitIvaOverlay(options);
