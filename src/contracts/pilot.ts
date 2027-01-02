import type { SiteId } from './world.ts';
import type { CraftId, VesselBlueprint } from './hardware.ts';
import {
  initialCommand,
  type AvionicsTier,
  type GuidanceMode,
  type GuidanceTarget,
  type SimCommand,
  type SimSnapshot,
} from './sim.ts';

export type PilotAction = 'gear' | 'full' | 'cut' | 'stage' | 'reset';

/** Input events cross the Worker boundary without carrying stale switch positions. */
export interface PilotInput {
  readonly actions: readonly PilotAction[];
  readonly throttleRate: number;
  readonly trimRate: number;
  readonly pitch: number;
  readonly yaw: number;
  readonly roll: number;
  readonly brakes: boolean;
  readonly guidanceMode?: GuidanceMode;
  readonly guidanceTarget?: GuidanceTarget;
}

export function pilotCommand(previous: SimCommand, craft: CraftId, input: PilotInput, dt: number): SimCommand {
  let command = previous;
  for (const action of input.actions) {
    switch (action) {
      case 'gear': command = { ...command, gearDown: !command.gearDown }; break;
      case 'full': command = { ...command, throttle: 1 }; break;
      case 'cut': command = { ...command, stage: false, throttle: 0, ignite: false, releaseClamps: false }; break;
      case 'stage':
        command = { ...command, stage: true, throttle: command.throttle || 1, ignite: true, releaseClamps: true };
        break;
      case 'reset': return { ...initialCommand(craft), reset: true };
    }
  }
  const { pitch, yaw, roll, brakes } = input;
  return {
    ...command, pitch, yaw, roll, brakes,
    throttle: Math.min(1, Math.max(0, command.throttle + input.throttleRate * dt)),
    trim: Math.min(1, Math.max(-1, command.trim + input.trimRate * dt)),
    ...(input.guidanceMode ? { guidanceMode: input.guidanceMode } : {}),
    ...(input.guidanceTarget ? { guidanceTarget: input.guidanceTarget } : {}),
  };
}

export type FlightRequest =
  | {
      readonly type: 'start';
      readonly site: SiteId;
      readonly craft: CraftId;
      readonly blueprint?: VesselBlueprint;
      readonly avionicsTier?: AvionicsTier;
    }
  | { readonly type: 'advance'; readonly ticks: number; readonly input?: PilotInput };

export interface FlightReply {
  readonly snapshot: SimSnapshot;
  readonly ticks: number;
  readonly groundTransitions: number;
}
