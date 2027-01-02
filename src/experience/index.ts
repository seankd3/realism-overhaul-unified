import type { PerspectiveCamera, Vector3 } from 'three/webgpu';
import type { SceneRoute } from '../contracts/scenes.ts';
import type { SimSnapshot } from '../contracts/sim.ts';
import { KarmanAudioEngine } from './audio.ts';
import { FlightCameraController } from './camera.ts';
import type { CrewPortraitProfile } from './crewPortrait.ts';
import { FlightHud } from './hud.ts';
import { FlightInputController } from './input.ts';

export interface ExperienceOptions {
  readonly root: HTMLElement;
  readonly canvas: HTMLCanvasElement;
  readonly camera: PerspectiveCamera;
  readonly route: SceneRoute;
  readonly onRecover?: () => void;
  readonly crew?: CrewPortraitProfile;
}

/** Sample commands before stepping SimCore, then update once per rendered frame. */
export class ExperienceController {
  private readonly input?: FlightInputController;
  private readonly audio?: KarmanAudioEngine;
  private readonly hud: FlightHud;
  private readonly camera: FlightCameraController;

  constructor(options: ExperienceOptions) {
    const { root, canvas, camera, route } = options;
    this.camera = new FlightCameraController(camera, canvas, route);
    if (route.scene === 'flight') {
      this.input = new FlightInputController();
      this.audio = new KarmanAudioEngine();
    }
    this.hud = new FlightHud(root, route, muted => this.audio?.setMuted(muted), options.onRecover, options.crew);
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
    this.audio.update(snapshot, snapshot.ambientPressurePa);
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
