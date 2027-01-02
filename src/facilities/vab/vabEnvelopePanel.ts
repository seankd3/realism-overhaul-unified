import { stageCount, type VesselBlueprint } from '../../contracts/hardware.ts';
import {
  createMechanicalJointState, evaluateSequencerAtTime, SHUTTLE_MAX_Q_BUCKET_PROGRAM,
  stepMechanicalJoint, sweepBurnEnvelope,
  type BurnEnvelopeReport, type BurnEnvelopeSample, type MechanicalJointSpec,
  type MechanicalJointState, type SequencerEvaluation, type SequencerEvent, type SequencerProgram,
} from '../../sim/mechanicalPrimitives.ts';

export const ENVELOPE_SAMPLE_COUNT = 21;

export const PAYLOAD_BAY_DOOR_SPEC: MechanicalJointSpec = {
  id: 'cargo-bay-port', name: 'Payload Bay Door Hinge', kind: 'hinge',
  minValue: 0, maxValue: 175, maxRate: 5, maxAccel: 10, maxLoad: 400,
};

export interface SequencerPreviewSnapshot {
  readonly timeSec: number; readonly evaluation: SequencerEvaluation;
  readonly throttlePct: number; readonly inMaxQBucket: boolean; readonly gimbalTrimDeg: number;
  readonly doorJoint: MechanicalJointState; readonly doorTargetDeg: number;
  readonly events: readonly { readonly event: SequencerEvent; readonly elapsed: boolean }[];
}

const SEQ_PRESETS: readonly [number, string][] = [
  [0, 'T+0s Liftoff'], [46, 'T+46s Max-Q'], [126, 'T+126s SRB Sep'],
  [160, 'T+160s Ascent'], [540, 'T+540s Bay Doors'], [580, 'T+580s Orbit'],
];
const CHART_W = 560, CHART_H = 186, PAD_L = 44, PAD_R = 16, PAD_T = 16, PAD_B = 28;
const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
const esc = (t: string) => t.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const fmtSigned = (v: number, d = 2) => (Math.abs(v) < 1e-4 ? (0).toFixed(d) : `${v > 0 ? '+' : ''}${v.toFixed(d)}`);

export function fmtSignedTorque(nm: number): string {
  if (Math.abs(nm) < 1e-2) return '0 N·m';
  const sign = nm > 0 ? '+' : '-', abs = Math.abs(nm);
  if (abs >= 1_000_000) return `${sign}${(abs / 1_000_000).toFixed(2)} MN·m`;
  if (abs >= 1_000) return `${sign}${(abs / 1_000).toFixed(1)} kN·m`;
  return `${sign}${abs.toFixed(0)} N·m`;
}

export function selectEnvelopeSample(report: BurnEnvelopeReport, fillFraction: number): BurnEnvelopeSample {
  const target = clamp(fillFraction, 0, 1);
  let best = report.samples[0]!, bestDist = Math.abs(best.fillFraction - target);
  for (const s of report.samples) {
    const d = Math.abs(s.fillFraction - target);
    if (d < bestDist) { best = s; bestDist = d; }
  }
  return best;
}

export function computeComShiftFromWetM(report: BurnEnvelopeReport, sample: BurnEnvelopeSample): number {
  const wet = report.samples[0]!.comBodyM;
  return Math.hypot(sample.comBodyM[0] - wet[0], sample.comBodyM[1] - wet[1], sample.comBodyM[2] - wet[2]);
}

export function evaluateSequencerPreview(
  timeSec: number, program: SequencerProgram = SHUTTLE_MAX_Q_BUCKET_PROGRAM,
): SequencerPreviewSnapshot {
  const t = clamp(timeSec, 0, program.durationSec);
  const evaluation = evaluateSequencerAtTime(program, t);
  let door = createMechanicalJointState(PAYLOAD_BAY_DOOR_SPEC, 0, true);
  for (let cur = 0; cur < t - 1e-9;) {
    const next = Math.min(t, cur + 2);
    const stepEval = evaluateSequencerAtTime(program, next, cur);
    const unlocked = stepEval.elapsedEvents.some(e => e.kind === 'unlatch' && e.targetId === 'cargo-bay-latches');
    door = stepMechanicalJoint(PAYLOAD_BAY_DOOR_SPEC, door, {
      externalLoad: 30, availablePowerW: 500, locked: !unlocked,
      targetValue: stepEval.jointTargets[PAYLOAD_BAY_DOOR_SPEC.id] ?? 0,
    }, next - cur);
    cur = next;
  }
  const throttle = evaluation.throttle ?? 0;
  const elapsedSet = new Set(evaluation.elapsedEvents);
  return {
    timeSec: t, evaluation, throttlePct: Math.round(throttle * 100),
    inMaxQBucket: throttle > 0.05 && throttle < 0.99,
    gimbalTrimDeg: evaluation.gimbalTrimDeg ?? 0,
    doorJoint: door, doorTargetDeg: evaluation.jointTargets[PAYLOAD_BAY_DOOR_SPEC.id] ?? 0,
    events: [...program.events].sort((a, b) => a.timeSec - b.timeSec).map(event => ({ event, elapsed: elapsedSet.has(event) })),
  };
}

export function renderEnvelopeChartSvg(report: BurnEnvelopeReport, activeFillFraction: number): string {
  const plotW = CHART_W - PAD_L - PAD_R, plotH = CHART_H - PAD_T - PAD_B;
  const avail = report.maxAvailableGimbalDeg;
  const maxDeg = Math.max(5, report.maxRequiredGimbalDeg, avail) * 1.18;
  const toX = (fill: number) => PAD_L + (1 - clamp(fill, 0, 1)) * plotW;
  const toY = (deg: number) => PAD_T + plotH * (1 - clamp(deg / maxDeg, 0, 1));
  const grid: string[] = [];
  for (let i = 0; i <= 4; i++) {
    const deg = (maxDeg * i) / 4, y = toY(deg).toFixed(1);
    grid.push(
      `<line x1="${PAD_L}" x2="${CHART_W - PAD_R}" y1="${y}" y2="${y}" stroke="rgba(238,225,187,0.12)" stroke-width="1"/>` +
      `<text x="${PAD_L - 6}" y="${(Number(y) + 3).toFixed(1)}" text-anchor="end" fill="#8f9089" font-size="9.5" font-family="ui-monospace,monospace">${deg.toFixed(1)}°</text>`,
    );
  }
  for (const pct of [100, 75, 50, 25, 0]) {
    const x = toX(pct / 100).toFixed(1);
    grid.push(
      `<line x1="${x}" x2="${x}" y1="${PAD_T}" y2="${CHART_H - PAD_B}" stroke="rgba(238,225,187,0.08)" stroke-width="1"/>` +
      `<text x="${x}" y="${CHART_H - 9}" text-anchor="middle" fill="#8f9089" font-size="9.5" font-family="ui-monospace,monospace">${pct}%</text>`,
    );
  }
  const pts = report.samples.map(s => `${toX(s.fillFraction).toFixed(1)},${toY(s.requiredGimbalDeg).toFixed(1)}`);
  const limitY = toY(avail), dangerH = Math.max(0, limitY - PAD_T);
  const active = selectEnvelopeSample(report, activeFillFraction);
  const ax = toX(active.fillFraction).toFixed(1), ay = toY(active.requiredGimbalDeg).toFixed(1);
  const stroke = report.controllableAcrossFullBurn ? '#6ee8a8' : '#ff7a7a';
  const dotFill = active.controllable ? '#6ee8a8' : '#ff7a7a';
  return `<svg class="km-vab-env-svg" viewBox="0 0 ${CHART_W} ${CHART_H}" role="img" aria-label="Required gimbal angle vs propellant fill">
    <rect x="${PAD_L}" y="${PAD_T}" width="${plotW}" height="${dangerH.toFixed(1)}" fill="rgba(255,122,122,0.08)"/>${grid.join('')}
    <line data-chart="gimbal-limit" x1="${PAD_L}" x2="${CHART_W - PAD_R}" y1="${limitY.toFixed(1)}" y2="${limitY.toFixed(1)}" stroke="#ffc477" stroke-width="1.5" stroke-dasharray="6 4"/>
    <text x="${CHART_W - PAD_R - 4}" y="${Math.max(PAD_T + 10, limitY - 4).toFixed(1)}" text-anchor="end" fill="#ffc477" font-size="9.5" font-weight="700" font-family="ui-monospace,monospace">TVC LIMIT ${avail.toFixed(1)}°</text>
    <polyline data-chart="gimbal-curve" points="${pts.join(' ')}" fill="none" stroke="${stroke}" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"/>
    <line x1="${ax}" x2="${ax}" y1="${PAD_T}" y2="${CHART_H - PAD_B}" stroke="rgba(75,227,255,0.45)" stroke-width="1" stroke-dasharray="3 3"/>
    <circle data-chart="active-sample" cx="${ax}" cy="${ay}" r="4.5" fill="${dotFill}" stroke="#141719" stroke-width="1.5"/>
    <line x1="${PAD_L}" x2="${CHART_W - PAD_R}" y1="${CHART_H - PAD_B}" y2="${CHART_H - PAD_B}" stroke="rgba(238,225,187,0.32)" stroke-width="1"/>
  </svg>`;
}

function mk<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function mkSlider(labelText: string, initVal: string, key: string, max: string, step: string) {
  const field = mk('div', 'km-vab-field'), label = mk('label'), valueEl = mk('b', '', initVal);
  label.append(mk('span', '', labelText), valueEl);
  const input = Object.assign(mk('input'), { type: 'range', min: '0', max, step, value: '0' });
  input.dataset.envelope = key;
  field.append(label, input);
  return { field, valueEl, input };
}

export class VabEnvelopePanel {
  private readonly backdrop: HTMLDivElement;
  private readonly events = new AbortController();
  private readonly titleEl: HTMLElement;
  private readonly stageBar: HTMLDivElement;
  private readonly statusBadge: HTMLSpanElement;
  private readonly fillValEl: HTMLElement;
  private readonly fillSlider: HTMLInputElement;
  private readonly metricsEl: HTMLDivElement;
  private readonly chartEl: HTMLDivElement;
  private readonly noteEl: HTMLParagraphElement;
  private readonly seqValEl: HTMLElement;
  private readonly seqSlider: HTMLInputElement;
  private readonly seqBodyEl: HTMLDivElement;
  private open = false;
  private blueprint: VesselBlueprint | null = null;
  private stage = 1;
  private fillFraction = 1;
  private seqTimeSec = 0;
  private report: BurnEnvelopeReport | null = null;

  constructor(host: HTMLElement, private readonly onOpenChange?: (open: boolean) => void) {
    this.backdrop = mk('div', 'km-vab-env-backdrop');
    this.backdrop.hidden = true;
    this.backdrop.setAttribute('role', 'dialog');
    this.backdrop.setAttribute('aria-modal', 'true');
    this.backdrop.setAttribute('aria-label', 'CoM/CoT Full-Burn Envelope Sweeper');

    const head = mk('header', 'km-vab-env-head'), titleWrap = mk('div'), headRight = mk('div', 'km-vab-env-head-right');
    this.titleEl = mk('h2', '', 'CoM / CoT Full-Burn Envelope');
    titleWrap.append(mk('span', 'km-vab-env-eyebrow', 'FULL-BURN TVC AUTHORITY & SEQUENCER'), this.titleEl);
    this.stageBar = mk('div', 'km-vab-seg');
    this.statusBadge = mk('span', 'km-vab-env-badge');
    const closeBtn = Object.assign(mk('button', 'km-vab-env-close', '✕ Close'), { type: 'button' });
    closeBtn.dataset.action = 'close-envelope';
    headRight.append(this.stageBar, this.statusBadge, closeBtn);
    head.append(titleWrap, headRight);

    const fillCtl = mkSlider('Propellant Fill (100% → 0%)', '100% Wet', 'fill-slider', '100', '5');
    this.fillValEl = fillCtl.valueEl;
    this.fillSlider = fillCtl.input;
    this.metricsEl = mk('div', 'km-vab-env-metrics');
    this.chartEl = mk('div', 'km-vab-env-chart');
    this.noteEl = mk('p', 'km-vab-advice');
    const sweepSec = mk('section', 'km-vab-env-section');
    sweepSec.append(fillCtl.field, this.metricsEl, this.chartEl, this.noteEl);

    const seqHead = mk('div', 'km-vab-env-seq-head'), presetBar = mk('div', 'km-vab-env-presets');
    seqHead.append(mk('h3', '', `Timeline Sequencer · ${SHUTTLE_MAX_Q_BUCKET_PROGRAM.name}`), presetBar);
    for (const [sec, label] of SEQ_PRESETS) {
      const b = Object.assign(mk('button', 'km-vab-env-preset', label), { type: 'button' });
      b.dataset.seqPreset = String(sec);
      presetBar.append(b);
    }
    const seqCtl = mkSlider(
      'Timeline Scrubber (T+0s..T+160s Ascent · T+580s Orbit)', 'T+0s', 'seq-slider',
      String(SHUTTLE_MAX_Q_BUCKET_PROGRAM.durationSec), '1',
    );
    this.seqValEl = seqCtl.valueEl;
    this.seqSlider = seqCtl.input;
    this.seqBodyEl = mk('div', 'km-vab-env-seq-body');
    const seqSec = mk('section', 'km-vab-env-section');
    seqSec.append(seqHead, seqCtl.field, this.seqBodyEl);

    const modal = mk('div', 'km-vab-env-modal');
    modal.append(head, sweepSec, seqSec);
    this.backdrop.append(modal);
    host.append(this.backdrop);

    const sig = { signal: this.events.signal };
    this.backdrop.addEventListener('click', (e) => {
      if (e.target === this.backdrop) { this.setOpen(false); return; }
      const btn = (e.target as { closest?: (s: string) => HTMLElement | null } | null)?.closest?.('button');
      if (!btn) return;
      if (btn.dataset.action === 'close-envelope') this.setOpen(false);
      else if (btn.dataset.envStage) this.setStage(Number(btn.dataset.envStage));
      else if (btn.dataset.seqPreset) this.setSequencerTime(Number(btn.dataset.seqPreset));
    }, sig);
    this.fillSlider.addEventListener('input', () => this.setFillFraction(1 - Number(this.fillSlider.value) / 100), sig);
    this.seqSlider.addEventListener('input', () => this.setSequencerTime(Number(this.seqSlider.value)), sig);
    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', (e) => { if (this.open && e.key === 'Escape') this.setOpen(false); }, sig);
    }
  }

  isOpen(): boolean { return this.open; }
  toggle(): void { this.setOpen(!this.open); }

  setOpen(open: boolean): void {
    if (this.open === open) return;
    this.open = open;
    this.backdrop.hidden = !open;
    this.onOpenChange?.(open);
    if (open) this.render();
  }

  setStage(stage: number): void {
    const clamped = clamp(Math.round(stage), 1, this.blueprint ? stageCount(this.blueprint) : 1);
    if (clamped === this.stage && this.report) return;
    this.stage = clamped;
    this.report = null;
    if (this.open) this.render();
  }

  setFillFraction(fillFraction: number): void {
    this.fillFraction = clamp(fillFraction, 0, 1);
    this.fillSlider.value = String(Math.round((1 - this.fillFraction) * 100));
    if (this.open) this.renderSweep();
  }

  setSequencerTime(timeSec: number): void {
    this.seqTimeSec = clamp(timeSec, 0, SHUTTLE_MAX_Q_BUCKET_PROGRAM.durationSec);
    this.seqSlider.value = String(Math.round(this.seqTimeSec));
    if (this.open) this.renderSequencer();
  }

  getReport(): BurnEnvelopeReport | null {
    if (!this.blueprint) return null;
    if (!this.report) this.report = sweepBurnEnvelope(this.blueprint, { stage: this.stage, sampleCount: ENVELOPE_SAMPLE_COUNT });
    return this.report;
  }

  getSequencerPreview(): SequencerPreviewSnapshot { return evaluateSequencerPreview(this.seqTimeSec); }

  update(blueprint: VesselBlueprint): void {
    if (blueprint === this.blueprint) return;
    this.blueprint = blueprint;
    this.stage = clamp(this.stage, 1, stageCount(blueprint));
    this.report = null;
    if (this.open) this.render();
  }

  private render(): void {
    if (!this.blueprint) return;
    this.titleEl.textContent = `CoM / CoT Sweep · ${this.blueprint.name}`;
    const total = stageCount(this.blueprint);
    this.stageBar.hidden = total <= 1;
    this.stageBar.innerHTML = total > 1
      ? Array.from({ length: total }, (_, i) => `<button type="button" data-env-stage="${i + 1}" class="${i + 1 === this.stage ? 'is-active' : ''}">S${i + 1}</button>`).join('')
      : '';
    this.renderSweep();
    this.renderSequencer();
  }

  private renderSweep(): void {
    const report = this.getReport();
    if (!report) return;
    const sample = selectEnvelopeSample(report, this.fillFraction);
    const shiftNowM = computeComShiftFromWetM(report, sample);
    const torqueMarginNm = Math.min(sample.pitchTorqueMarginNm, sample.yawTorqueMarginNm);
    const ok = report.controllableAcrossFullBurn, pct = Math.round(sample.fillFraction * 100);
    this.statusBadge.dataset.status = ok ? 'controllable' : 'exceeds';
    this.statusBadge.textContent = ok ? 'CONTROLLABLE ACROSS FULL BURN' : 'EXCEEDS GIMBAL AUTHORITY';
    this.fillValEl.textContent = `${pct}% ${pct >= 98 ? 'Wet' : pct <= 2 ? 'Dry' : 'Fill'}`;
    this.metricsEl.innerHTML = [
      ['CoM Shift', `${shiftNowM.toFixed(2)} m`, `Full burn ${report.comShiftM.toFixed(2)} m · Lat ${sample.comCotLateralOffsetM.toFixed(2)} m`],
      ['Req. TVC Gimbal', `${sample.requiredGimbalDeg.toFixed(2)}°`, `P ${sample.requiredPitchGimbalDeg.toFixed(1)}° / Y ${sample.requiredYawGimbalDeg.toFixed(1)}° · Peak ${report.maxRequiredGimbalDeg.toFixed(2)}°`],
      ['Gimbal Authority', `${sample.availableGimbalDeg.toFixed(2)}°`, `Margin ${fmtSigned(sample.gimbalMarginDeg, 2)}°`],
      ['Signed Torque Margin', fmtSignedTorque(torqueMarginNm), `P ${fmtSignedTorque(sample.pitchTorqueMarginNm)} · Y ${fmtSignedTorque(sample.yawTorqueMarginNm)}`],
    ].map(([k, v, sub]) => `<div class="km-vab-stat"><span>${esc(k!)}</span><b>${esc(v!)}</b><small>${esc(sub!)}</small></div>`).join('');
    this.chartEl.innerHTML = renderEnvelopeChartSvg(report, this.fillFraction);
    this.noteEl.textContent = report.dryStaticMarginNote;
  }

  private renderSequencer(): void {
    const seq = evaluateSequencerPreview(this.seqTimeSec);
    this.seqValEl.textContent = `T+${Math.round(seq.timeSec)}s`;
    const doorStatus = seq.doorJoint.locked ? 'LOCKED' : seq.doorJoint.atTarget && seq.doorJoint.value > 1 ? 'DEPLOYED' : 'ACTUATING';
    const doorPct = Math.round((seq.doorJoint.value / PAYLOAD_BAY_DOOR_SPEC.maxValue) * 100);
    const eventsHtml = seq.events.map(({ event, elapsed }) =>
      `<span class="km-vab-env-event ${elapsed ? 'is-elapsed' : ''}" data-seq-event="${esc(event.targetId ?? event.kind)}">T+${event.timeSec}s ${esc(event.label ?? event.kind)}</span>`,
    ).join('');
    this.seqBodyEl.innerHTML = `<div class="km-vab-env-seq-grid">
      <div class="km-vab-stat"><span>Throttle ${seq.inMaxQBucket ? '<em class="km-vab-env-bucket">MAX-Q BUCKET</em>' : ''}</span><b>${seq.throttlePct}%</b><div class="km-vab-env-bar"><i class="${seq.inMaxQBucket ? 'is-amber' : 'is-green'}" style="width:${seq.throttlePct}%"></i></div></div>
      <div class="km-vab-stat"><span>Gimbal Trim</span><b>${fmtSigned(seq.gimbalTrimDeg, 1)}°</b><small>Scheduled pitch trim</small></div>
      <div class="km-vab-stat"><span>Payload Bay Door (${doorStatus})</span><b>${seq.doorJoint.value.toFixed(1)}°</b><div class="km-vab-env-bar"><i class="is-cyan" style="width:${doorPct}%"></i></div></div>
    </div><div class="km-vab-env-events">${eventsHtml}</div>`;
  }

  dispose(): void { this.events.abort(); this.backdrop.remove(); }
}
