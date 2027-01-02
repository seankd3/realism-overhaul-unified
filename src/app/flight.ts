import type {
  AvionicsTier, FlightReply, FlightRequest, PilotInput, SceneRoute, SimSnapshot, VesselBlueprint,
} from '../contracts/index.ts';
import { FixedClock } from '../sim/clock.ts';

interface Controls {
  readonly pilotActive: boolean;
  sample(): PilotInput;
}

export interface Flight {
  readonly reply: FlightReply | null;
  advance(seconds: number): void;
  stepAutostart?: (seconds: number) => Promise<SimSnapshot>;
  dispose(): void;
}

export function createFlight(
  route: SceneRoute,
  controls: Controls,
  blueprint?: VesselBlueprint,
  avionicsTier?: AvionicsTier,
): Flight {
  const worker = new Worker(new URL('../sim/worker.ts', import.meta.url), { type: 'module' });
  const clock = new FixedClock();
  let reply: FlightReply | null = null;
  // A dedicated Worker processes requests in FIFO order. Inspection awaits
  // its own batch even when normal display ticks are already in flight.
  const pending: Array<((snapshot: SimSnapshot) => void) | undefined> = [];
  worker.onmessage = ({ data }: MessageEvent<FlightReply>) => {
    reply = data;
    pending.shift()?.(data.snapshot);
  };
  function send(request: FlightRequest, resolve?: (s: SimSnapshot) => void) {
    pending.push(resolve);
    worker.postMessage(request);
  }
  function advance(seconds: number, resolve?: (s: SimSnapshot) => void) {
    const ticks = clock.ticks(seconds);
    if (!ticks && !resolve) return;
    const input = ticks && (!route.autostart || controls.pilotActive) ? controls.sample() : undefined;
    send({ type: 'advance', ticks, input }, resolve);
  }
  send({
    type: 'start',
    site: route.site,
    craft: route.craft,
    ...(blueprint ? { blueprint } : {}),
    ...(avionicsTier ? { avionicsTier } : {}),
  });
  return {
    get reply() { return reply; },
    advance,
    stepAutostart: route.autostart ? seconds => new Promise(resolve => advance(seconds, resolve)) : undefined,
    dispose() { worker.terminate(); },
  };
}
