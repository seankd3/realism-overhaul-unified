import type { SceneRoute, SimCommand, SimSnapshot } from '../contracts/index.ts';
import { SimWorld } from './simWorld.ts';

export const STEP_SECONDS = 0.01;

/** The scripted pilot uses the same controls and sensors as manual flight. */
export function scenarioCommand(s: SimSnapshot): Partial<SimCommand> {
  if (s.craftId === 'sounding-0') {
    return { throttle: 1, ignite: true, releaseClamps: true };
  }
  const rotating = s.surfaceSpeedMS >= 105;
  // Hold a climb gradient once clear of the runway instead of continuing to loop.
  const climb = 0.09 + 1.4 * (0.2 - s.verticalSpeedMS / Math.max(1, s.surfaceSpeedMS));
  return { throttle: 1, pitch: !rotating ? 0 : s.aglM < 80 ? 0.45 : climb, gearDown: s.aglM < 80 };
}

/** Accumulate fractional ticks across display frames, replay calls and input batches. */
export class FixedClock {
  private remainder = 0;

  ticks(seconds: number) {
    if (!Number.isFinite(seconds) || seconds < 0) throw new RangeError('Invalid elapsed time');
    this.remainder += seconds;
    const count = Math.floor((this.remainder + 1e-10) / STEP_SECONDS);
    this.remainder -= count * STEP_SECONDS;
    return count;
  }
}

export class FlightSession {
  readonly sim: SimWorld;
  snapshot: SimSnapshot;
  private readonly clock = new FixedClock();

  constructor(route: Pick<SceneRoute, 'site' | 'craft'>) {
    this.sim = new SimWorld({ siteId: route.site, craftId: route.craft });
    this.snapshot = this.sim.getSnapshot();
  }

  advance(seconds: number, input?: (dt: number) => SimCommand) {
    const count = this.clock.ticks(seconds);
    for (let i = 0; i < count; i++) {
      const command = input ? input(STEP_SECONDS) : scenarioCommand(this.snapshot);
      this.tick(command);
    }
    return this.snapshot;
  }

  tick(command: Partial<SimCommand>) {
    this.sim.applyCommand(command);
    if (!command.reset) this.sim.step(STEP_SECONDS);
    this.snapshot = this.sim.getSnapshot();
  }
}
