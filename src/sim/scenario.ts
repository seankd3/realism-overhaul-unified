import type { AvionicsTier, SceneRoute, SimCommand, SimSnapshot, VesselBlueprint } from '../contracts/index.ts';
import { FixedClock, STEP_SECONDS } from './clock.ts';
import { pilotCommand, type PilotInput } from '../contracts/pilot.ts';
import { SimWorld } from './simWorld.ts';

export { FixedClock, STEP_SECONDS };

/** The scripted pilot uses the same controls and sensors as manual flight. */
export function scenarioCommand(s: SimSnapshot): Partial<SimCommand> {
  if (s.craftId === 'orbiter-1' || (s.totalStages ?? 1) > 1) {
    return {
      throttle: 1,
      ignite: true,
      releaseClamps: true,
      guidanceMode: 'orbital-pvg',
      guidanceTarget: { orbitAltitudeM: 220_000, headingDeg: 90 },
    };
  }
  if (s.craftId === 'sounding-0') {
    return { throttle: 1, ignite: true, releaseClamps: true };
  }
  const rotating = s.surfaceSpeedMS >= 105;
  // Hold a climb gradient once clear of the runway instead of continuing to loop.
  const climb = 0.09 + 1.4 * (0.2 - s.verticalSpeedMS / Math.max(1, s.surfaceSpeedMS));
  return { throttle: 1, pitch: !rotating ? 0 : s.aglM < 80 ? 0.45 : climb, gearDown: s.aglM < 80 };
}

export class FlightSession {
  readonly sim: SimWorld;
  snapshot: SimSnapshot;
  ticks = 0;
  groundTransitions = 0;
  private readonly clock = new FixedClock();

  constructor(
    route: Pick<SceneRoute, 'site' | 'craft'> & {
      readonly blueprint?: VesselBlueprint;
      readonly avionicsTier?: AvionicsTier;
    },
  ) {
    this.sim = new SimWorld({
      siteId: route.site,
      craftId: route.craft,
      blueprint: route.blueprint,
      ...(route.avionicsTier ? { avionicsTier: route.avionicsTier } : {}),
    });
    this.snapshot = this.sim.getSnapshot();
  }

  advance(seconds: number) {
    return this.runTicks(this.clock.ticks(seconds));
  }

  runTicks(count: number, input?: PilotInput) {
    for (let i = 0; i < count; i++) {
      this.tick(input ? pilotCommand(this.sim.currentCommand, this.snapshot.craftId, input, STEP_SECONDS)
        : scenarioCommand(this.snapshot));
      if (input && (input.actions.length || input.guidanceMode)) {
        const { guidanceMode: _gm, guidanceTarget: _gt, ...rest } = input;
        input = { ...rest, actions: [] };
      }
    }
    return this.snapshot;
  }

  tick(command: Partial<SimCommand>) {
    this.sim.applyCommand(command);
    if (!command.reset) this.sim.step(STEP_SECONDS);
    const next = this.sim.getSnapshot();
    if (next.onGround !== this.snapshot.onGround) this.groundTransitions++;
    this.ticks++;
    this.snapshot = next;
  }
}
