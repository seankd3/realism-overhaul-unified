import type { SimSnapshot } from '../contracts/sim.ts';
import type { Vec3Tuple } from '../contracts/world.ts';
import { EARTH_BODY } from '../data/worlds.ts';
import {
  createBodyTargetOrbit, evaluateManeuverNode, planCircularizeAtApoapsis, planHohmannTransferNode,
  type ManeuverEvaluation, type ManeuverNodeSpec, type ManeuverVehicleSpec,
} from '../sim/maneuverPlanner.ts';
import type { ManeuverPreviewData } from '../world/orbitMap.ts';
import './maneuverUi.css';

export type ManeuverPresetKind = 'add' | 'clear' | 'circularize-ap' | 'cinder-tli';

export const DEFAULT_MANEUVER_VEHICLE: ManeuverVehicleSpec = { massKg: 4_800, thrustN: 82_000, ispS: 345 };

interface ResolvedManeuverState {
  readonly posEciM: Vec3Tuple; readonly velEciMS: Vec3Tuple;
  readonly epochSec: number; readonly isReference: boolean; readonly isSuborbital: boolean;
}

export interface ManeuverUiOptions {
  readonly container: HTMLElement;
  readonly onPreviewChange?: (preview: ManeuverPreviewData | null, evaluation: ManeuverEvaluation | null) => void;
}

const STEPPER_ROWS: readonly {
  readonly label: string;
  readonly field: keyof ManeuverNodeSpec;
  readonly key: string;
  readonly dec: readonly number[];
  readonly inc: readonly number[];
  readonly unit: string;
  readonly init: string;
}[] = [
  { label: 'PRO', field: 'progradeMS', key: 'prograde', dec: [-100, -10], inc: [10, 100], unit: '', init: '0 m/s' },
  { label: 'NRM', field: 'normalMS', key: 'normal', dec: [-10], inc: [10], unit: '', init: '0 m/s' },
  { label: 'RAD', field: 'radialMS', key: 'radial', dec: [-10], inc: [10], unit: '', init: '0 m/s' },
  { label: 'LEAD', field: 'leadTimeSec', key: 'lead', dec: [-300, -30], inc: [30, 300], unit: 's', init: 'T+0:00' },
];

const finite = (v: number, fallback = 0): number => (Number.isFinite(v) ? v : fallback);

export function deriveManeuverVehicle(snapshot: SimSnapshot | null): ManeuverVehicleSpec {
  if (!snapshot) return DEFAULT_MANEUVER_VEHICLE;
  const massKg = snapshot.massKg > 250 && Number.isFinite(snapshot.massKg)
    ? snapshot.massKg
    : DEFAULT_MANEUVER_VEHICLE.massKg;
  const liveBurn = snapshot.thrustN > 100 && snapshot.ispS > 50;
  return {
    massKg,
    thrustN: liveBurn ? snapshot.thrustN : DEFAULT_MANEUVER_VEHICLE.thrustN,
    ispS: liveBurn ? snapshot.ispS : DEFAULT_MANEUVER_VEHICLE.ispS,
  };
}

function buildReferenceParkingState(snapshot: SimSnapshot): ResolvedManeuverState {
  const rx = finite(snapshot.posEciM[0]!, EARTH_BODY.radiusM);
  const ry = finite(snapshot.posEciM[1]!, 0);
  const lon = Math.atan2(ry, rx);
  const rPe = EARTH_BODY.radiusM + 180_000;
  const aRef = EARTH_BODY.radiusM + 200_000;
  const vPe = Math.sqrt(EARTH_BODY.muM3S2 * (2 / rPe - 1 / aRef));
  return {
    posEciM: [rPe * Math.cos(lon), rPe * Math.sin(lon), 0],
    velEciMS: [-vPe * Math.sin(lon), vPe * Math.cos(lon), 0],
    epochSec: finite(snapshot.epochSec, 0),
    isReference: true,
    isSuborbital: false,
  };
}

export function resolveManeuverState(snapshot: SimSnapshot | null): ResolvedManeuverState | null {
  if (!snapshot) return null;
  if (snapshot.onGround || snapshot.clampsAttached || snapshot.altitudeM <= 500) {
    return buildReferenceParkingState(snapshot);
  }
  return {
    posEciM: [
      finite(snapshot.posEciM[0]!, EARTH_BODY.radiusM),
      finite(snapshot.posEciM[1]!, 0),
      finite(snapshot.posEciM[2]!, 0),
    ],
    velEciMS: [
      finite(snapshot.velEciMS[0]!, 0),
      finite(snapshot.velEciMS[1]!, 0),
      finite(snapshot.velEciMS[2]!, 0),
    ],
    epochSec: finite(snapshot.epochSec, 0),
    isReference: false,
    isSuborbital: snapshot.perigeeAltM < 100_000,
  };
}

function formatSignedMS(value: number): string {
  const n = Math.round(finite(value, 0));
  return `${n >= 0 ? '+' : ''}${n} m/s`;
}

function formatLeadTime(sec: number): string {
  const total = Math.max(0, Math.round(finite(sec, 0)));
  return `T+${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

function formatKm(altM: number): string {
  return Number.isFinite(altM) ? `${Math.round(altM / 1000).toLocaleString('en-US')} km` : 'ESC';
}

function formatEncounter(evaluation: ManeuverEvaluation | null): { readonly text: string; readonly tone: 'capture' | 'approach' | 'idle' } {
  if (!evaluation || evaluation.closestApproachM === null || !Number.isFinite(evaluation.closestApproachM)) {
    return { text: 'NO ENCOUNTER', tone: 'idle' };
  }
  const km = Math.round(evaluation.closestApproachM / 1000).toLocaleString('en-US');
  const name = (evaluation.targetName ?? 'CINDER').toUpperCase();
  return evaluation.encounterCaptured
    ? { text: `${name} SOI CAPTURE · ${km} km`, tone: 'capture' }
    : { text: `${name} CA · ${km} km`, tone: 'approach' };
}

function renderSteppersHtml(): string {
  const btn = (field: keyof ManeuverNodeSpec, d: number, unit: string) =>
    `<button type="button" class="km-mnv-step" data-maneuver-field="${field}" data-maneuver-delta="${d}">${d > 0 ? `+${d}` : d}${unit}</button>`;
  return STEPPER_ROWS.map(row => `<div class="km-mnv-row">
    <span class="km-mnv-row-label">${row.label}</span>
    <span class="km-mnv-step-grp">${row.dec.map(d => btn(row.field, d, row.unit)).join('')}</span>
    <span class="km-mnv-val" data-maneuver="${row.key}">${row.init}</span>
    <span class="km-mnv-step-grp">${row.inc.map(d => btn(row.field, d, row.unit)).join('')}</span>
  </div>`).join('');
}

export class ManeuverUi {
  readonly element: HTMLElement;
  private readonly events = new AbortController();
  private readonly pillEl: HTMLElement;
  private readonly statusEl: HTMLElement;
  private readonly proValEl: HTMLElement;
  private readonly nrmValEl: HTMLElement;
  private readonly radValEl: HTMLElement;
  private readonly leadValEl: HTMLElement;
  private readonly dvEl: HTMLElement;
  private readonly burnEl: HTMLElement;
  private readonly apsisEl: HTMLElement;
  private readonly encounterEl: HTMLElement;
  private readonly onPreviewChange?: ManeuverUiOptions['onPreviewChange'];
  private node: ManeuverNodeSpec | null = null;
  private burnEpochSec: number | null = null;
  private evaluation: ManeuverEvaluation | null = null;
  private lastPreview: ManeuverPreviewData | null = null;
  private lastSnapshot: SimSnapshot | null = null;
  private lastEvalEpochSec = Number.NaN;

  constructor(options: ManeuverUiOptions) {
    this.onPreviewChange = options.onPreviewChange;
    this.element = document.createElement('aside');
    this.element.className = 'km-maneuver-drawer';
    this.element.dataset.maneuverPanel = 'true';
    this.element.setAttribute('aria-label', 'Orbital Maneuver Planner');
    this.element.innerHTML = `
      <div class="km-mnv-head">
        <span class="km-mnv-title">MANEUVER PLANNER</span>
        <span class="km-mnv-pill" data-maneuver="pill" data-tone="idle">IDLE</span>
      </div>
      <div class="km-mnv-presets" role="group" aria-label="Maneuver presets">
        <button type="button" class="km-mnv-btn" data-maneuver-preset="add">Add Node</button>
        <button type="button" class="km-mnv-btn is-clear" data-maneuver-preset="clear">Clear</button>
        <button type="button" class="km-mnv-btn" data-maneuver-preset="circularize-ap">Circularize Ap</button>
        <button type="button" class="km-mnv-btn is-accent" data-maneuver-preset="cinder-tli">Cinder TLI</button>
      </div>
      <p class="km-mnv-status" data-maneuver="status">Establish flight trajectory to plan maneuver</p>
      <div class="km-mnv-steppers">${renderSteppersHtml()}</div>
      <dl class="km-mnv-readouts">
        <div class="km-mnv-cell"><dt>Total Δv</dt><dd data-maneuver="dv">—</dd></div>
        <div class="km-mnv-cell"><dt>Est. Burn</dt><dd data-maneuver="burn">—</dd></div>
        <div class="km-mnv-cell is-wide"><dt>Post-Burn Ap × Pe</dt><dd data-maneuver="apsis">—</dd></div>
      </dl>
      <div class="km-mnv-encounter" data-maneuver="encounter" data-tone="idle">NO ENCOUNTER</div>
    `;

    const q = (k: string) => this.element.querySelector<HTMLElement>(`[data-maneuver="${k}"]`)!;
    this.pillEl = q('pill');
    this.statusEl = q('status');
    this.proValEl = q('prograde');
    this.nrmValEl = q('normal');
    this.radValEl = q('radial');
    this.leadValEl = q('lead');
    this.dvEl = q('dv');
    this.burnEl = q('burn');
    this.apsisEl = q('apsis');
    this.encounterEl = q('encounter');

    this.element.addEventListener('click', event => {
      const target = (event.target as Element | null)?.closest?.('[data-maneuver-preset], [data-maneuver-field]') as HTMLElement | null;
      if (!target) return;
      if (event instanceof MouseEvent && event.detail) target.blur();
      const preset = target.dataset.maneuverPreset as ManeuverPresetKind | undefined;
      if (preset) { this.applyPreset(preset); return; }
      const field = target.dataset.maneuverField as keyof ManeuverNodeSpec | undefined;
      const delta = Number(target.dataset.maneuverDelta);
      if (field && Number.isFinite(delta)) this.adjust(field, delta);
    }, { signal: this.events.signal });

    options.container.append(this.element);
  }

  getNode(): ManeuverNodeSpec | null { return this.node ? { ...this.node } : null; }
  getBurnEpochSec(): number | null { return this.burnEpochSec; }
  getEvaluation(): ManeuverEvaluation | null { return this.evaluation; }
  clear(): void { this.setNode(null); }

  setNode(spec: ManeuverNodeSpec | null): ManeuverEvaluation | null {
    if (!spec) {
      this.node = null;
      this.burnEpochSec = null;
      this.lastEvalEpochSec = Number.NaN;
      this.recompute();
      return null;
    }
    const leadTimeSec = Math.max(0, finite(spec.leadTimeSec, 0));
    const state = resolveManeuverState(this.lastSnapshot);
    this.burnEpochSec = state && !state.isReference ? state.epochSec + leadTimeSec : null;
    this.node = {
      leadTimeSec,
      progradeMS: finite(spec.progradeMS, 0),
      normalMS: finite(spec.normalMS, 0),
      radialMS: finite(spec.radialMS, 0),
    };
    this.recompute();
    return this.evaluation;
  }

  adjust(field: keyof ManeuverNodeSpec, delta: number): ManeuverEvaluation | null {
    const base: ManeuverNodeSpec = this.node ?? { leadTimeSec: 120, progradeMS: 0, normalMS: 0, radialMS: 0 };
    if (field === 'leadTimeSec') {
      const state = resolveManeuverState(this.lastSnapshot);
      if (state && !state.isReference) {
        const anchor = this.burnEpochSec !== null
          ? Math.max(state.epochSec, this.burnEpochSec)
          : state.epochSec + base.leadTimeSec;
        const nextEpoch = Math.max(state.epochSec, anchor + delta);
        return this.setNode({ ...base, leadTimeSec: Math.max(0, nextEpoch - state.epochSec) });
      }
      return this.setNode({ ...base, leadTimeSec: Math.max(0, base.leadTimeSec + delta) });
    }
    return this.setNode({ ...base, [field]: base[field] + delta });
  }

  applyPreset(preset: ManeuverPresetKind): ManeuverEvaluation | null {
    if (preset === 'clear') { this.clear(); return null; }
    if (preset === 'add') return this.setNode({ leadTimeSec: 120, progradeMS: 200, normalMS: 0, radialMS: 0 });
    const state = resolveManeuverState(this.lastSnapshot);
    if (!state) { this.clear(); return null; }
    if (preset === 'circularize-ap') {
      return this.setNode(planCircularizeAtApoapsis(state.posEciM, state.velEciMS, EARTH_BODY.muM3S2, EARTH_BODY.radiusM));
    }
    const cinder = createBodyTargetOrbit('cinder', { epochSec: state.epochSec, includeInclination: false });
    return this.setNode(planHohmannTransferNode({
      posEciM: state.posEciM, velEciMS: state.velEciMS,
      muM3S2: EARTH_BODY.muM3S2, bodyRadiusM: EARTH_BODY.radiusM, targetOrbit: cinder,
    }));
  }

  update(snapshot: SimSnapshot | null): ManeuverPreviewData | null {
    const prevState = resolveManeuverState(this.lastSnapshot);
    this.lastSnapshot = snapshot;
    const state = resolveManeuverState(snapshot);
    if (!this.node || !state) {
      this.lastEvalEpochSec = Number.NaN;
      return this.recompute();
    }
    if (!state.isReference) {
      if (this.burnEpochSec === null) {
        this.burnEpochSec = state.epochSec + this.node.leadTimeSec;
      }
      this.node = { ...this.node, leadTimeSec: Math.max(0, this.burnEpochSec - state.epochSec) };
    }
    const modeChanged = prevState?.isReference !== state.isReference
      || prevState?.isSuborbital !== state.isSuborbital;
    if (
      !modeChanged
      && Number.isFinite(this.lastEvalEpochSec)
      && Math.abs(state.epochSec - this.lastEvalEpochSec) < 0.25
    ) {
      return this.lastPreview;
    }
    return this.recompute();
  }

  private recompute(): ManeuverPreviewData | null {
    const state = resolveManeuverState(this.lastSnapshot);
    if (!this.node || !state) {
      this.evaluation = null;
      this.lastPreview = null;
      this.render(state);
      this.onPreviewChange?.(null, null);
      return null;
    }
    const cinder = createBodyTargetOrbit('cinder', { epochSec: state.epochSec, includeInclination: false });
    const evaluation = evaluateManeuverNode({
      posEciM: state.posEciM, velEciMS: state.velEciMS,
      muM3S2: EARTH_BODY.muM3S2, bodyRadiusM: EARTH_BODY.radiusM,
      node: this.node, vehicle: deriveManeuverVehicle(this.lastSnapshot), targetOrbit: cinder,
    });
    this.evaluation = evaluation;
    this.lastEvalEpochSec = state.epochSec;
    const preview: ManeuverPreviewData = {
      postBurnPointsEci: evaluation.postBurnOrbit.samplePointsEci(192),
      nodePosEci: evaluation.nodePosEciM,
      encounterPointEci: evaluation.encounterCaptured ? evaluation.closestApproachPosEciM : null,
    };
    this.lastPreview = preview;
    this.render(state);
    this.onPreviewChange?.(preview, evaluation);
    return preview;
  }

  private render(state: ResolvedManeuverState | null): void {
    const n = this.node;
    const ev = this.evaluation;
    this.proValEl.textContent = formatSignedMS(n?.progradeMS ?? 0);
    this.nrmValEl.textContent = formatSignedMS(n?.normalMS ?? 0);
    this.radValEl.textContent = formatSignedMS(n?.radialMS ?? 0);
    this.leadValEl.textContent = formatLeadTime(n?.leadTimeSec ?? 0);

    if (!ev) {
      this.pillEl.textContent = 'IDLE';
      this.pillEl.dataset.tone = 'idle';
      this.statusEl.textContent = !state || state.isReference || state.isSuborbital
        ? 'Establish flight trajectory to plan maneuver'
        : 'Select a preset or Add Node to plan burn';
      this.dvEl.textContent = '—';
      this.burnEl.textContent = '—';
      this.apsisEl.textContent = '—';
      this.encounterEl.textContent = 'NO ENCOUNTER';
      this.encounterEl.dataset.tone = 'idle';
      return;
    }

    const enc = formatEncounter(ev);
    this.pillEl.textContent = ev.encounterCaptured ? 'CINDER SOI' : 'PLANNED';
    this.pillEl.dataset.tone = ev.encounterCaptured ? 'capture' : 'planned';
    this.statusEl.textContent = state?.isReference
      ? 'Pad preview (180×220 km ref) · Launch for live burn'
      : state?.isSuborbital
        ? 'Suborbital trajectory · Burn at Ap to circularize'
        : 'Live Keplerian transfer solution';
    this.dvEl.textContent = `${Math.round(ev.deltaVMS).toLocaleString('en-US')} m/s`;
    this.burnEl.textContent = `${ev.burnDurationSec.toFixed(1)}s · T-${Math.round(ev.burnDurationSec * 0.5)}s`;
    this.apsisEl.textContent = `${formatKm(ev.postBurnOrbit.apoapsisAltM)} × ${formatKm(ev.postBurnOrbit.periapsisAltM)}`;
    this.encounterEl.textContent = enc.text;
    this.encounterEl.dataset.tone = enc.tone;
  }

  dispose(): void {
    this.events.abort();
    this.element.remove();
  }
}
