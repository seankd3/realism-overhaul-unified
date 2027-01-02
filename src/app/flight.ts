import type { FlightRequest, SceneRoute, SimCommand, SimSnapshot } from '../contracts/index.ts';
import { FixedClock, FlightSession, STEP_SECONDS } from '../sim/scenario.ts';

interface Controls {
  readonly pilotActive: boolean;
  getCommand(dtSec: number): SimCommand;
}

export interface Flight {
  readonly snapshot: SimSnapshot | null;
  advance(seconds: number): void;
  stepAutostart?: (seconds: number) => SimSnapshot;
  dispose(): void;
}

export function createFlight(route: SceneRoute, controls: Controls): Flight {
  // Scripted playback needs synchronous inspections between rendered frames.
  // Both hosts run the same fixed-tick simulation and command path.
  if (route.autostart) {
    const session = new FlightSession(route);
    const advance = (seconds: number) => session.advance(seconds,
      controls.pilotActive ? dt => controls.getCommand(dt) : undefined);
    return {
      get snapshot() { return session.snapshot; },
      advance, stepAutostart: advance, dispose() {},
    };
  }

  const worker = new Worker(new URL('../sim/worker.ts', import.meta.url), { type: 'module' });
  const clock = new FixedClock();
  let snapshot: SimSnapshot | null = null;
  worker.onmessage = (event: MessageEvent<SimSnapshot>) => { snapshot = event.data; };
  const send = (request: FlightRequest) => worker.postMessage(request);
  send({ type: 'start', site: route.site, craft: route.craft });
  return {
    get snapshot() { return snapshot; },
    advance(seconds) {
      const length = clock.ticks(seconds);
      if (length) send({ type: 'advance', commands: Array.from({ length }, () => controls.getCommand(STEP_SECONDS)) });
    },
    dispose() { worker.terminate(); },
  };
}
