import type { PilotAction, PilotInput } from '../contracts/pilot.ts';
import type { GuidanceMode, GuidanceTarget } from '../contracts/sim.ts';

const actions: Partial<Record<string, PilotAction>> = {
  KeyG: 'gear', KeyZ: 'full', KeyX: 'cut', Space: 'stage', KeyR: 'reset',
};

const stickKeys = new Set(['KeyW', 'KeyS', 'KeyA', 'KeyD', 'KeyQ', 'KeyE']);

const bindings = new Set([
  'BracketLeft', 'BracketRight', ...stickKeys, 'ShiftLeft', 'ShiftRight',
  'ControlLeft', 'ControlRight', 'KeyB', ...Object.keys(actions),
]);

export function sampleKeys(keys: ReadonlySet<string>, actions: readonly PilotAction[] = []): PilotInput {
  const down = (...codes: string[]) => Number(codes.some(code => keys.has(code)));
  return {
    actions,
    throttleRate: (down('ShiftLeft', 'ShiftRight') - down('ControlLeft', 'ControlRight')) * 0.6,
    trimRate: (down('BracketRight') - down('BracketLeft')) * 0.2,
    pitch: down('KeyS') - down('KeyW'),
    yaw: down('KeyD') - down('KeyA'),
    roll: down('KeyE') - down('KeyQ'),
    brakes: keys.has('KeyB'),
  };
}

export class FlightInputController {
  private readonly events = new AbortController();
  private readonly keys = new Set<string>();
  private readonly pending: PilotAction[] = [];
  private pendingGuidance?: { readonly mode: GuidanceMode; readonly target?: GuidanceTarget };
  pilotActive = false;

  constructor(
    target: Window = window,
    onToggleMap?: () => void,
    onToggleIva?: () => void,
    onToggleWarp?: () => void,
  ) {
    const { signal } = this.events;
    target.addEventListener('keydown', event => {
      const { code } = event;
      if (event.defaultPrevented || event.metaKey || event.altKey ||
          event.isComposing || (event.ctrlKey && !code.startsWith('Control'))) return;
      if (event.target !== target && event.target instanceof Element && event.target.closest(
        'input, textarea, select, [contenteditable], button, summary, a',
      )) return;
      if (code === 'KeyM' && onToggleMap) {
        event.preventDefault();
        if (!event.repeat) onToggleMap();
        return;
      }
      if (code === 'KeyC' && onToggleIva) {
        event.preventDefault();
        if (!event.repeat) onToggleIva();
        return;
      }
      if (code === 'Period' && onToggleWarp) {
        event.preventDefault();
        if (!event.repeat) onToggleWarp();
        return;
      }
      if (!bindings.has(code)) return;
      event.preventDefault();
      if (event.repeat || this.keys.has(code)) return;
      if (code === 'KeyR') this.keys.clear();
      if (stickKeys.has(code)) this.pendingGuidance = undefined;
      this.pilotActive = true;
      this.keys.add(code);
      const action = actions[code];
      if (action) this.pending.push(action);
    }, { signal });
    target.addEventListener('keyup', event => this.keys.delete(event.code), { signal });
    target.addEventListener('blur', () => this.keys.clear(), { signal });
    target.document.addEventListener('visibilitychange', () => {
      if (target.document.hidden) this.keys.clear();
    }, { signal });
  }

  requestGuidanceMode(mode: GuidanceMode, target?: GuidanceTarget): void {
    this.pilotActive = true;
    this.pendingGuidance = { mode, target };
  }

  sample(): PilotInput {
    const base = sampleKeys(this.keys, this.pending.splice(0));
    if (!this.pendingGuidance) return base;
    const { mode, target } = this.pendingGuidance;
    this.pendingGuidance = undefined;
    return {
      ...base,
      guidanceMode: mode,
      ...(target ? { guidanceTarget: target } : {}),
    };
  }

  dispose(): void {
    this.events.abort();
    this.keys.clear();
  }
}
