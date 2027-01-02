import type { CraftId } from '../contracts/hardware.ts';
import { initialCommand, type SimCommand } from '../contracts/sim.ts';

const bindings = new Set([
  'BracketLeft', 'BracketRight', 'KeyW', 'KeyS', 'KeyA', 'KeyD', 'KeyQ', 'KeyE', 'ShiftLeft', 'ShiftRight',
  'ControlLeft', 'ControlRight', 'KeyX', 'KeyZ', 'Space', 'KeyG', 'KeyB', 'KeyR',
]);

export { initialCommand };

/** Edge-triggered controls. SimCore needs ignition and clamp release held through the burn. */
export function pressKey(command: SimCommand, code: string, craft: CraftId): SimCommand {
  switch (code) {
    case 'KeyG': return { ...command, gearDown: !command.gearDown };
    case 'KeyZ': return { ...command, throttle: 1 };
    case 'KeyX': return { ...command, stage: false, throttle: 0, ignite: false, releaseClamps: false };
    case 'Space': return { ...command, stage: true, throttle: command.throttle || 1, ignite: true, releaseClamps: true };
    case 'KeyR': return { ...initialCommand(craft), reset: true };
    default: return command;
  }
}

/** Held controls. Positive pitch raises the nose, positive roll banks right. */
export function sampleKeys(command: SimCommand, keys: ReadonlySet<string>, dtSec: number): SimCommand {
  const down = (...codes: string[]) => Number(codes.some(code => keys.has(code)));
  const rate = down('ShiftLeft', 'ShiftRight') - down('ControlLeft', 'ControlRight');
  return {
    ...command,
    throttle: Math.min(1, Math.max(0, command.throttle + rate * Math.max(0, dtSec) * 0.6)),
    trim: Math.min(1, Math.max(-1, command.trim + dtSec * (down('BracketRight') - down('BracketLeft')) * 0.2)),
    pitch: down('KeyS') - down('KeyW'),
    yaw: down('KeyD') - down('KeyA'),
    roll: down('KeyE') - down('KeyQ'),
    brakes: keys.has('KeyB'),
  };
}

export class FlightInputController {
  private readonly events = new AbortController();
  private readonly keys = new Set<string>();
  private state: SimCommand;
  pilotActive = false;

  constructor(private readonly craft: CraftId, autostart = false, target: Window = window) {
    this.state = initialCommand(craft, autostart);
    const { signal } = this.events;
    target.addEventListener('keydown', event => {
      const { code } = event;
      if (!bindings.has(code) || event.defaultPrevented || event.metaKey || event.altKey ||
          event.isComposing || (event.ctrlKey && !code.startsWith('Control'))) return;
      if (event.target !== target && event.target instanceof Element && event.target.closest(
        'input, textarea, select, [contenteditable], button, summary, a',
      )) return;
      event.preventDefault();
      if (event.repeat || this.keys.has(code)) return;
      if (code === 'KeyR') this.keys.clear();
      this.pilotActive = true;
      this.keys.add(code);
      this.state = pressKey(this.state, code, this.craft);
    }, { signal });
    target.addEventListener('keyup', event => this.keys.delete(event.code), { signal });
    target.addEventListener('blur', () => this.keys.clear(), { signal });
    target.document.addEventListener('visibilitychange', () => {
      if (target.document.hidden) this.keys.clear();
    }, { signal });
  }

  getCommand(dtSec: number): SimCommand {
    const result = sampleKeys(this.state, this.keys, dtSec);
    this.state = { ...result, reset: false, stage: false };
    return result;
  }

  dispose(): void {
    this.events.abort();
    this.keys.clear();
  }
}
