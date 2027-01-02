import type { FlightRequest, SimSnapshot } from '../contracts/sim.ts';
import { FlightSession } from './scenario.ts';

let session: FlightSession;
const host: {
  onmessage: ((event: MessageEvent<FlightRequest>) => void) | null;
  postMessage: (snapshot: SimSnapshot) => void;
} = self;

host.onmessage = ({ data }) => {
  if (data.type === 'start') session = new FlightSession(data);
  else for (const command of data.commands) session.tick(command);
  host.postMessage(session.snapshot);
};
