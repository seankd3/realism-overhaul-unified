import type { SimSnapshot } from '../contracts/sim.ts';
import type { FrontierAirfieldId } from '../contracts/world.ts';
import { projectAttitude } from '../experience/navball.ts';
import type { ProveFrontierRouteResult } from '../program/frontierAviation.ts';
import {
  formatFrontierLegHud,
  FrontierFlightTracker,
  type FrontierFlightConfig,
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
  ) => ProveFrontierRouteResult | void;
}

export interface FrontierProofOutcome {
  readonly qualified: boolean;
  readonly reason?: string;
}

export class FrontierFlightHud {
  readonly element: HTMLElement;
  private readonly baseConfig: Omit<FrontierFlightConfig, 'departedAtSec'>;
  private departedAtSec: number;
  private tracker: FrontierFlightTracker;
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
  private lastOutcome: FrontierProofOutcome | null = null;

  constructor(options: FrontierFlightHudOptions) {
    this.onCommitProven = options.onCommitProven;
    this.baseConfig = {
      originId: options.originId,
      destinationId: options.destinationId,
      aircraftName: options.aircraftName,
      aircraftBlueprintId: options.aircraftBlueprintId ?? options.aircraftName,
      avionicsTier: options.avionicsTier,
      payloadKg: options.payloadKg,
    };
    this.departedAtSec = options.departedAtSec;
    this.tracker = new FrontierFlightTracker({
      ...this.baseConfig,
      departedAtSec: this.departedAtSec,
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
          8× Cruise Warp <kbd>.</kbd>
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

  getLastOutcome(): FrontierProofOutcome | null {
    return this.lastOutcome;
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
    if (this.element.hidden) return this.warpRequested;
    return this.setWarpRequested(!this.warpRequested);
  }

  reset(departedAtSec = this.departedAtSec): FrontierFlightSnapshot {
    this.departedAtSec = Number.isFinite(departedAtSec) && departedAtSec >= 0 ? departedAtSec : this.departedAtSec;
    this.tracker = new FrontierFlightTracker({
      ...this.baseConfig,
      departedAtSec: this.departedAtSec,
    });
    this.snapshot = this.tracker.getSnapshot();
    this.warpRequested = false;
    this.provenCommitted = false;
    this.lastOutcome = null;
    this.render();
    return this.snapshot;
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
        const result = this.onCommitProven?.(report, this.tracker.getFogRevealTrack());
        this.lastOutcome = result && !result.qualified
          ? { qualified: false, reason: result.rejectionReasons[0] ?? 'Route requirements not met' }
          : { qualified: true };
      }
    }
    this.render();
    return this.snapshot;
  }

  update(sim: SimSnapshot, dtSec = 0): FrontierFlightSnapshot {
    const attitude = sim.quatLocalEnu && sim.quatLocalEnu.length >= 4
      ? projectAttitude(sim.quatLocalEnu)
      : { pitch: 0, roll: 0, heading: 0 };
    const simTimeSec = Number.isFinite(sim.simTimeSec) ? Math.max(0, sim.simTimeSec) : 0;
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
      timeSec: this.departedAtSec + simTimeSec,
      dtSec,
      fuelRemainingKg: sim.propellantKg,
    });
  }

  private render(): void {
    const hud = formatFrontierLegHud(this.snapshot);
    this.routeEl.textContent = hud.routeLabel;
    this.navEl.textContent = hud.navSummary;
    const warping = this.snapshot.timeWarpFactor > 1;
    this.warpBtn.setAttribute('aria-pressed', String(this.warpRequested || warping));
    this.warpStateEl.textContent = this.snapshot.warpAutoDisengaged
      ? '1x · AUTO-DROP'
      : hud.warpBadge;
    this.warpStateEl.dataset.warping = String(warping);
    if (this.lastOutcome && !this.lastOutcome.qualified) {
      this.phaseEl.textContent = 'ARRIVED · NOT QUALIFIED';
      this.phaseEl.dataset.phase = 'arrived-unqualified';
      this.provenEl.hidden = false;
      this.provenEl.dataset.qualified = 'false';
      this.provenEl.textContent = `ARRIVED · NOT QUALIFIED (${this.lastOutcome.reason}) · FOG REVEALED`;
    } else if (this.lastOutcome?.qualified) {
      this.phaseEl.textContent = hud.phaseLabel;
      this.phaseEl.dataset.phase = this.snapshot.phase;
      this.provenEl.hidden = false;
      this.provenEl.dataset.qualified = 'true';
      this.provenEl.textContent = 'CORRIDOR PROVEN · FOG REVEALED';
    } else {
      this.phaseEl.textContent = hud.phaseLabel;
      this.phaseEl.dataset.phase = this.snapshot.phase;
      this.provenEl.hidden = true;
      delete this.provenEl.dataset.qualified;
    }
  }

  dispose(): void {
    this.events.abort();
    this.element.remove();
  }
}
