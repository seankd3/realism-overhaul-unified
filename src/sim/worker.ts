import type { FlightRequest, FlightReply } from '../contracts/pilot.ts';
import type { FlightSession } from './scenario.ts';

// Register the listener synchronously. Messages arriving during WASM startup
// await the same module promise and resume in posting order.
const ready = import('./scenario.ts');

let session: FlightSession;
const host: {
  onmessage: ((event: MessageEvent<FlightRequest>) => void) | null;
  postMessage: (snapshot: FlightReply) => void;
} = self;

host.onmessage = async ({ data }) => {
  const { FlightSession } = await ready;
  if (data.type === 'start') session = new FlightSession(data);
  else session.runTicks(data.ticks, data.input);
  const { snapshot, ticks, groundTransitions } = session;
  host.postMessage({ snapshot, ticks, groundTransitions });
};
