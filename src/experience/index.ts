import type { PerspectiveCamera, Vector3 } from 'three/webgpu';
import type { SceneRoute } from '../contracts/scenes.ts';
import type { SavedComponentEntry } from '../contracts/session.ts';
import type { AvionicsTier, GuidanceMode, SimSnapshot } from '../contracts/sim.ts';
import { KarmanAudioEngine } from './audio.ts';
import { FlightCameraController } from './camera.ts';
import {
  CockpitIvaOverlay,
  createCockpitIvaOverlay,
  type CockpitIvaExtra,
  type CockpitPanelEra,
} from './cockpitIva.ts';
import type { CrewPortraitProfile } from './crewPortrait.ts';
import { FlightHud, type FlightCommsDisplay } from './hud.ts';
import { FlightInputController } from './input.ts';

export {
  CockpitIvaOverlay,
  createCockpitIvaOverlay,
  type CockpitIvaExtra,
  type CockpitPanelEra,
  type FlightCommsDisplay,
};

const PANEL_MIN_TIER: Readonly<Record<CockpitPanelEra, number>> = {
  analog: 1,
  digital: 3,
  glass: 4,
};

/** Strictly hardware/tech-limited cockpit panel era resolution with Workbench component override when tier-permitted. */
export function resolveCockpitPanelEra(
  avionicsTier: number,
  savedComponents?: readonly SavedComponentEntry[],
): CockpitPanelEra {
  const tier = Number.isFinite(avionicsTier) ? avionicsTier : 1;
  if (savedComponents && savedComponents.length > 0) {
    for (let i = savedComponents.length - 1; i >= 0; i--) {
      const spec = savedComponents[i]!.design.spec;
      if (spec.kind !== 'cockpit' && spec.kind !== 'capsule') continue;
      const panel = spec.panel;
      if (panel !== 'none' && PANEL_MIN_TIER[panel] <= tier) return panel;
    }
  }
  if (tier >= 4) return 'glass';
  if (tier >= 3) return 'digital';
  return 'analog';
}

export interface ExperienceOptions {
  readonly root: HTMLElement;
  readonly canvas: HTMLCanvasElement;
  readonly camera: PerspectiveCamera;
  readonly route: SceneRoute;
  readonly onRecover?: () => void;
  readonly onToggleMap?: () => void;
  readonly onToggleIva?: () => void;
  readonly onToggleWarp?: () => void;
  readonly crew?: CrewPortraitProfile;
  readonly avionicsTier?: AvionicsTier;
  readonly audio?: KarmanAudioEngine;
}

const STALL_ALPHA_RAD = 0.28;
const HIGH_Q_CAUTION_PA = 55_000;
const OVER_G_CAUTION = 6.5;
const CAUTION_COOLDOWN_SEC = 3.0;

/** Sample commands before stepping SimCore, then update once per rendered frame. */
export class ExperienceController {
  private readonly input?: FlightInputController;
  private readonly audio?: KarmanAudioEngine;
  private readonly hud: FlightHud;
  private readonly camera: FlightCameraController;
  private ivaActive = false;
  private cautionActive = false;
  private cautionCooldownSec = 0;
  private lastSimTimeSec = -1;

  constructor(options: ExperienceOptions) {
    const { root, canvas, camera, route } = options;
    this.camera = new FlightCameraController(camera, canvas, route);
    if (route.scene === 'flight') {
      this.input = new FlightInputController(window, options.onToggleMap, options.onToggleIva, options.onToggleWarp);
      this.audio = options.audio ?? new KarmanAudioEngine();
    }
    this.hud = new FlightHud(
      root,
      route,
      {
        onMute: muted => this.audio?.setMuted(muted),
        onRecover: options.onRecover,
        onToggleMap: options.onToggleMap,
        onToggleIva: options.onToggleIva,
        onSelectGuidance: (mode: GuidanceMode) => {
          const target = mode === 'orbital-pvg' || mode === 'pitch-program'
            ? { orbitAltitudeM: 220_000, headingDeg: 90 }
            : undefined;
          this.input?.requestGuidanceMode(mode, target);
        },
      },
      options.crew,
      options.avionicsTier ?? 3,
    );
  }

  get pilotActive() { return this.input?.pilotActive ?? false; }

  sample() {
    if (!this.input) throw new Error('The gallery has no flight controls');
    const command = this.input.sample();
    if (command.actions.includes('reset')) this.camera.recenter();
    return command;
  }

  /** Pass null for gallery. Defaults to the plinth center or flight origin. */
  update(snapshot: SimSnapshot | null, dtSec: number, target?: Vector3): void {
    this.camera.update(snapshot, dtSec, target);
    if (!snapshot || !this.audio) return;
    this.hud.update(snapshot);
    this.audio.update(snapshot, snapshot.ambientPressurePa, this.ivaActive);
    if (snapshot.simTimeSec < this.lastSimTimeSec) {
      this.cautionActive = false;
      this.cautionCooldownSec = 0;
    }
    this.lastSimTimeSec = snapshot.simTimeSec;
    this.cautionCooldownSec = Math.max(0, this.cautionCooldownSec - Math.max(0, dtSec));
    const airborne = !snapshot.onGround && !snapshot.clampsAttached;
    const isStall = airborne && snapshot.surfaceSpeedMS > 20 && snapshot.dynamicPressurePa > 500
      && Math.abs(snapshot.alphaRad) > STALL_ALPHA_RAD;
    const inCaution = isStall
      || snapshot.dynamicPressurePa >= HIGH_Q_CAUTION_PA
      || (!snapshot.onGround && snapshot.gLoad >= OVER_G_CAUTION);
    if (inCaution && !this.cautionActive && this.cautionCooldownSec <= 0) {
      this.audio.triggerCautionChime();
      this.cautionCooldownSec = CAUTION_COOLDOWN_SEC;
    }
    this.cautionActive = inCaution;
  }

  setCameraEnabled(enabled: boolean): void {
    this.camera.setEnabled(enabled);
  }

  setMapActive(active: boolean): void {
    this.hud.setMapActive(active);
  }

  setIvaActive(active: boolean): void {
    this.ivaActive = active;
    this.hud.setIvaActive(active);
  }

  triggerStageClunk(): void {
    this.audio?.triggerStageClunk();
  }

  triggerRcsPuff(intensity = 1): void {
    this.audio?.triggerRcsPuff(intensity);
  }

  triggerCautionChime(): void {
    this.audio?.triggerCautionChime();
  }

  setCommsStatus(status: FlightCommsDisplay): void {
    this.hud.setCommsStatus(status);
  }

  recenter(): void {
    this.camera.recenter();
  }

  setMuted(muted: boolean): void {
    this.audio?.setMuted(muted);
    this.hud.setMuted(muted);
  }

  dispose(): void {
    this.camera.dispose();
    this.input?.dispose();
    this.audio?.dispose();
    this.hud.dispose();
  }
}

export { ExperienceController as ExperienceLayer };
