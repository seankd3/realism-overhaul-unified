import type { SimSnapshot } from '../contracts/sim.ts';
import type { FrontierAirfieldId } from '../contracts/world.ts';
import { projectAttitude } from '../experience/navball.ts';
import {
  formatFrontierLegHud,
  FrontierFlightTracker,
  type FrontierFlightSample,
  type FrontierFlightSnapshot,
  type FrontierFogRevealPoint,
  type FrontierTimeWarpFactor,
  type ProvingFlightReport,
} from '../program/frontierFlight.ts';
import './frontierFlightHud.css';

const RAD_TO_DEG = 180 / Math.PI;

export interface FrontierFlightHudOptions {
  readonly root: HTMLElement;
  readonly originId: FrontierAirfieldId;
  readonly destinationId: FrontierAirfieldId;
  readonly aircraftName: string;
  readonly aircraftBlueprintId?: string;
  readonly avionicsTier: number;
  readonly payloadKg: number;
  readonly departedAtSec: number;
  readonly onCommitProven?: (
    report: ProvingFlightReport,
    fogTrack: readonly FrontierFogRevealPoint[],
  ) => void;
  readonly keyTarget?: EventTarget;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!target || typeof (target as Element).closest !== 'function') return false;
  return Boolean((target as Element).closest('input, textarea, select, [contenteditable]'));
}

export class FrontierFlightHud {
  readonly element: HTMLElement;
  private readonly tracker: FrontierFlightTracker;
  private readonly events = new AbortController();
  private readonly routeEl: HTMLElement;
  private readonly phaseEl: HTMLElement;
  private readonly navEl: HTMLElement;
  private readonly warpBtn: HTMLButtonElement;
  private readonly warpStateEl: HTMLElement;
  private readonly provenEl: HTMLElement;
  private readonly onCommitProven?: FrontierFlightHudOptions['onCommitProven'];
  private snapshot: FrontierFlightSnapshot;
  private warpRequested = false;
  private provenCommitted = false;

  constructor(options: FrontierFlightHudOptions) {
    this.onCommitProven = options.onCommitProven;
    this.tracker = new FrontierFlightTracker({
      originId: options.originId,
      destinationId: options.destinationId,
      aircraftName: options.aircraftName,
      aircraftBlueprintId: options.aircraftBlueprintId ?? options.aircraftName,
      avionicsTier: options.avionicsTier,
      payloadKg: options.payloadKg,
      departedAtSec: options.departedAtSec,
    });
    this.snapshot = this.tracker.getSnapshot();

    this.element = document.createElement('aside');
    this.element.className = 'km-frontier-hud';
    this.element.dataset.frontierHud = 'true';
    this.element.setAttribute('aria-label', 'Frontier Flight Leg Guidance');
    this.element.innerHTML = `
      <div class="km-fh-info">
        <div class="km-fh-top">
          <span class="km-fh-route" data-frontier="route"></span>
          <span class="km-fh-phase" data-frontier="phase"></span>
        </div>
        <span class="km-fh-nav" data-frontier="nav"></span>
      </div>
      <div class="km-fh-controls">
        <button type="button" class="km-fh-warp" data-frontier-action="toggle-warp" aria-pressed="false">
          8× Cruise Warp <kbd>W</kbd>
        </button>
        <span class="km-fh-warp-state" data-frontier="warp-badge"></span>
        <span class="km-fh-proven" data-frontier="proven-badge" hidden>CORRIDOR PROVEN · FOG REVEALED</span>
      </div>
    `;

    const q = (k: string) => this.element.querySelector<HTMLElement>(`[data-frontier="${k}"]`)!;
    this.routeEl = q('route');
    this.phaseEl = q('phase');
    this.navEl = q('nav');
    this.warpBtn = this.element.querySelector<HTMLButtonElement>('[data-frontier-action="toggle-warp"]')!;
    this.warpStateEl = q('warp-badge');
    this.provenEl = q('proven-badge');

    const { signal } = this.events;
    this.warpBtn.addEventListener('click', event => {
      if (event.detail) this.warpBtn.blur();
      this.toggleWarpRequested();
    }, { signal });

    const keyTarget = options.keyTarget ?? (typeof window !== 'undefined' ? window : undefined);
    keyTarget?.addEventListener('keydown', rawEvent => {
      const event = rawEvent as KeyboardEvent;
      if (event.metaKey || event.altKey || event.ctrlKey || event.isComposing || event.repeat) return;
      if (isEditableTarget(event.target)) return;
      if (event.code !== 'KeyW' && event.key !== 'w' && event.key !== 'W') return;
      const shouldCaptureKey = this.warpRequested || this.snapshot.warpEligible;
      this.toggleWarpRequested();
      if (shouldCaptureKey) event.preventDefault();
    }, { signal, capture: true });

    this.render();
    options.root.append(this.element);
  }

  getSnapshot(): FrontierFlightSnapshot {
    return this.snapshot;
  }

  getTimeWarpFactor(): FrontierTimeWarpFactor {
    return this.snapshot.timeWarpFactor;
  }

  isWarpRequested(): boolean {
    return this.warpRequested;
  }

  isProvenCommitted(): boolean {
    return this.provenCommitted;
  }

  setHidden(hidden: boolean): void {
    this.element.hidden = hidden;
  }

  setWarpRequested(next: boolean): boolean {
    this.warpRequested = next;
    this.render();
    return this.warpRequested;
  }

  toggleWarpRequested(): boolean {
    return this.setWarpRequested(!this.warpRequested);
  }

  updateSample(sample: Omit<FrontierFlightSample, 'warpRequested'>): FrontierFlightSnapshot {
    this.snapshot = this.tracker.update({
      ...sample,
      warpRequested: this.warpRequested,
    });
    if (this.snapshot.warpAutoDisengaged) {
      this.warpRequested = false;
    }
    if (this.snapshot.phase === 'arrived-proven' && !this.provenCommitted) {
      this.provenCommitted = true;
      this.warpRequested = false;
      const report = this.tracker.getProvingReport();
      if (report) {
        this.onCommitProven?.(report, this.tracker.getFogRevealTrack());
      }
    }
    this.render();
    return this.snapshot;
  }

  update(sim: SimSnapshot, dtSec = 0): FrontierFlightSnapshot {
    const attitude = sim.quatLocalEnu && sim.quatLocalEnu.length >= 4
      ? projectAttitude(sim.quatLocalEnu)
      : { pitch: 0, roll: 0, heading: 0 };
    return this.updateSample({
      latDeg: sim.latRad * RAD_TO_DEG,
      lonDeg: sim.lonRad * RAD_TO_DEG,
      aglM: sim.aglM,
      airspeedMS: sim.surfaceSpeedMS,
      verticalSpeedMS: sim.verticalSpeedMS,
      pitchDeg: attitude.pitch,
      bankDeg: attitude.roll,
      headingDeg: attitude.heading,
      onGround: sim.onGround,
      timeSec: sim.epochSec,
      dtSec,
      fuelRemainingKg: sim.propellantKg,
    });
  }

  private render(): void {
    const hud = formatFrontierLegHud(this.snapshot);
    this.routeEl.textContent = hud.routeLabel;
    this.phaseEl.textContent = hud.phaseLabel;
    this.phaseEl.dataset.phase = this.snapshot.phase;
    this.navEl.textContent = hud.navSummary;
    const warping = this.snapshot.timeWarpFactor > 1;
    this.warpBtn.setAttribute('aria-pressed', String(this.warpRequested || warping));
    this.warpStateEl.textContent = this.snapshot.warpAutoDisengaged
      ? '1x · AUTO-DROP'
      : hud.warpBadge;
    this.warpStateEl.dataset.warping = String(warping);
    this.provenEl.hidden = !this.provenCommitted;
  }

  dispose(): void {
    this.events.abort();
    this.element.remove();
  }
}
