import type { PerspectiveCamera, Vector3 } from 'three/webgpu';
import type { SceneRoute } from '../contracts/scenes.ts';
import type { SimCommand, SimSnapshot } from '../contracts/sim.ts';
import type { IWorldQuery } from '../contracts/world.ts';
import { KarmanAudioEngine } from './audio.ts';
import { FlightCameraController } from './camera.ts';
import { FlightHud } from './hud.ts';
import { FlightInputController } from './input.ts';

export interface ExperienceOptions {
  readonly root: HTMLElement;
  readonly canvas: HTMLCanvasElement;
  readonly camera: PerspectiveCamera;
  readonly route: SceneRoute;
  readonly worldQuery: Pick<IWorldQuery, 'sampleAtmosphere'>;
}

/** Sample commands before stepping SimCore, then update once per rendered frame. */
export class ExperienceController {
  private readonly input?: FlightInputController;
  private readonly audio?: KarmanAudioEngine;
  private readonly hud: FlightHud;
  private readonly camera: FlightCameraController;
  private commandedThrottle?: number;

  constructor(private readonly options: ExperienceOptions) {
    const { root, canvas, camera, route } = options;
    this.camera = new FlightCameraController(camera, canvas, route);
    if (route.scene === 'flight') {
      this.input = new FlightInputController(route.craft, route.autostart);
      this.audio = new KarmanAudioEngine();
    }
    this.hud = new FlightHud(root, route, muted => this.audio?.setMuted(muted));
  }

  getCommand(dtSec: number): SimCommand {
    if (!this.input) throw new Error('The gallery has no flight controls');
    const command = this.input.getCommand(dtSec);
    if (command.reset) this.camera.recenter();
    this.commandedThrottle = command.throttle;
    return command;
  }

  /** Pass null for gallery. Defaults to the plinth center or flight origin. */
  update(snapshot: SimSnapshot | null, dtSec: number, target?: Vector3): void {
    this.camera.update(snapshot, dtSec, target);
    if (!snapshot || !this.audio) return;
    this.hud.update(snapshot, this.commandedThrottle);
    const { pressurePa } = this.options.worldQuery.sampleAtmosphere('earth', snapshot.altitudeM);
    this.audio.update(snapshot, pressurePa);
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
