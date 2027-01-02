import { formatSceneRoute, type SceneRoute } from '../contracts/scenes.ts';
import type { SimSnapshot } from '../contracts/sim.ts';
import { CrewPortraitWidget, type CrewPortraitProfile } from './crewPortrait.ts';
import { Navball } from './navball.ts';
import './hud.css';

const fields: readonly [string, string, (s: SimSnapshot) => string][] = [
  ['Altitude', 'm', s => s.altitudeM.toFixed(0)],
  ['Vertical', 'm/s', s => s.verticalSpeedMS.toFixed(1).replace(/^-0\.0$/, '0.0')],
  ['Mach', '', s => s.mach.toFixed(2)],
  ['Surface', 'm/s', s => s.surfaceSpeedMS.toFixed(1)],
  ['Orbital', 'm/s', s => s.orbitalSpeedMS.toFixed(1)],
  ['Q', 'kPa', s => (s.dynamicPressurePa / 1000).toFixed(1)],
  ['Load', 'g', s => s.gLoad.toFixed(2)],
  ['Propellant', '%', s => propellantPercent(s).toFixed(1)],
  ['Status', '', status],
];

function propellantPercent(s: SimSnapshot): number {
  return s.propellantCapacityKg > 0 ? 100 * s.propellantKg / s.propellantCapacityKg : 0;
}

function routes(route: SceneRoute): string {
  const { time } = route;
  const otherTime = time === 'day' ? 'twilight' : 'day';
  const links: [string, SceneRoute][] = [
    ['Space Center', { scene: 'spacecenter', site: route.site, craft: route.craft, time, autostart: false }],
    ['Gallery', { ...route, scene: 'gallery', autostart: false }],
    ['Desert X-Plane', { scene: 'flight', site: 'desert', craft: 'xplane-0', time, autostart: false }],
    ['Cape Sounding', { scene: 'flight', site: 'cape', craft: 'sounding-0', time, autostart: false }],
  ];
  return links.map(([label, jump]) => {
    const selected = route.scene === jump.scene && (
      route.scene !== 'flight' || (!route.customCraftId && route.craft === jump.craft && route.site === jump.site)
    );
    return `<a href="${formatSceneRoute(jump)}" ${selected ? 'aria-current="page"' : ''}>${label}</a>`;
  }).join('') + `<a class="km-light" href="${formatSceneRoute({ ...route, time: otherTime })}"
    aria-label="Switch to ${otherTime}">${otherTime === 'day' ? '☀ Day' : '◒ Twilight'}</a>`;
}

const cameraHelp = [['Drag', 'Orbit'], ['Scroll', 'Zoom'], ['Right / double click', 'Recenter']];
const flightHelp = [
  ['W / S', 'Pitch down / up'], ['A / D', 'Yaw left / right'], ['Q / E', 'Roll left / right'],
  ['Shift / Ctrl', 'Throttle up / down'], ['Z / X', 'Full / cutoff'], ['Space', 'Ignite & launch'],
  ['[ / ]', 'Pitch trim down / up'], ['G', 'Toggle gear'], ['B', 'Hold brakes'], ['R', 'Reset flight'],
];

function instruments(): string {
  return `<div class="km-instruments">
    <div class="km-throttle km-panel">
      <span>THR</span><div class="km-track"><i></i></div><b>0%</b>
    </div>
    <div class="km-ball"></div>
    <dl class="km-strip km-panel">
      ${fields.map(([label, unit]) => `<div>
        <dt>${label} <small>${unit}</small></dt><dd>—</dd>
      </div>`).join('')}
    </dl>
  </div>`;
}

function status(s: SimSnapshot): string {
  if (s.clampsAttached) return 'Clamped';
  if (s.phase === 'landed') return 'Landed';
  if (s.craftId === 'sounding-0') return s.thrustN > 0 ? 'S1 Burn' : 'S1 Coast';
  return s.gearDown ? 'Gear ↓' : 'Gear ↑';
}

export class FlightHud {
  private readonly element = document.createElement('section');
  private readonly navball?: Navball;
  private readonly readouts: NodeListOf<HTMLElement>;
  private readonly lever: HTMLElement | null;
  private readonly throttle: HTMLElement | null;
  private readonly mute: HTMLButtonElement | null;
  private readonly crew?: CrewPortraitWidget;

  constructor(
    root: HTMLElement,
    route: SceneRoute,
    onMute: (muted: boolean) => void,
    onRecover?: () => void,
    crew?: CrewPortraitProfile,
  ) {
    const flight = route.scene === 'flight';
    const keys = flight ? [...flightHelp, ...cameraHelp] : cameraHelp;
    this.element.className = 'km-hud';
    this.element.innerHTML = `
      <nav class="km-panel" aria-label="Scenes and lighting">${routes(route)}</nav>
      <div class="km-tools km-panel">
        <details><summary>Controls</summary>
          <dl class="km-panel">${keys.map(([key, action]) =>
            `<div><dt><kbd>${key}</kbd></dt><dd>${action}</dd></div>`).join('')}</dl>
        </details>
        ${flight ? '<button type="button" data-action="mute" aria-pressed="false">Mute</button>' : ''}
        ${flight && onRecover ? '<button type="button" class="km-recover" data-action="recover">Recover / Debrief</button>' : ''}
      </div>
      ${flight ? instruments() : ''}`;
    this.readouts = this.element.querySelectorAll('.km-strip dd');
    this.lever = this.element.querySelector('.km-track i');
    this.throttle = this.element.querySelector('.km-throttle b');
    this.mute = this.element.querySelector('button[data-action="mute"]');
    this.mute?.addEventListener('click', () => {
      const muted = this.mute?.getAttribute('aria-pressed') !== 'true';
      onMute(muted);
      this.setMuted(muted);
    });
    this.element.querySelector('button[data-action="recover"]')?.addEventListener('click', () => onRecover?.());
    this.element.addEventListener('click', event => {
      // A pointer interaction should hand Space back to flight. Retain keyboard focus for Tab users.
      if (event.detail && event.target instanceof HTMLElement) event.target.blur();
    });
    if (flight) {
      this.navball = new Navball();
      this.element.querySelector('.km-ball')!.append(this.navball.element);
      if (crew) {
        const slot = document.createElement('div');
        slot.className = 'km-crew-slot';
        this.crew = new CrewPortraitWidget({ crew, sizePx: 52 });
        slot.append(this.crew.element);
        this.element.append(slot);
      }
    }
    root.append(this.element);
  }

  setMuted(muted: boolean): void {
    if (!this.mute) return;
    this.mute.setAttribute('aria-pressed', String(muted));
    this.mute.textContent = muted ? 'Unmute' : 'Mute';
  }

  update(s: SimSnapshot, throttle = s.throttle): void {
    if (!this.navball || !this.lever || !this.throttle) return;
    this.navball.update(s);
    this.readouts.forEach((cell, index) => {
      const [name, , read] = fields[index]!;
      const value = read(s);
      if (cell.textContent !== value) cell.textContent = value;
      if (name === 'Propellant') {
        const percent = propellantPercent(s);
        const tone = percent <= 5 ? 'critical' : percent <= 15 ? 'caution' : 'normal';
        if (cell.dataset.tone !== tone) cell.dataset.tone = tone;
      }
    });
    const label = Math.round(throttle * 100) + '%';
    if (this.throttle.textContent !== label) {
      this.throttle.textContent = label;
      this.lever.style.height = label;
    }
    this.crew?.update(s);
  }

  dispose(): void {
    this.crew?.dispose();
    this.element.remove();
  }
}
