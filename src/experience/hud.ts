import { formatSceneRoute, type SceneRoute } from '../contracts/scenes.ts';
import {
  GUIDANCE_MIN_TIER,
  guidanceAvailable,
  type AvionicsTier,
  type GuidanceMode,
  type SimSnapshot,
} from '../contracts/sim.ts';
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

const GUIDANCE_BUTTONS: readonly {
  readonly mode: GuidanceMode;
  readonly label: string;
  readonly description: string;
}[] = [
  { mode: 'manual', label: 'MANUAL', description: 'Direct pilot stick & gimbal control' },
  { mode: 'attitude-hold', label: 'ATT', description: 'Hold current inertial attitude (Tier 1)' },
  { mode: 'prograde', label: 'PRO', description: 'Track velocity vector prograde (Tier 2)' },
  { mode: 'pitch-program', label: 'PITCH', description: 'Automated open-loop gravity turn (Tier 2)' },
  { mode: 'orbital-pvg', label: 'PVG', description: 'Closed-loop Powered Explicit Guidance to 220 km orbit (Tier 3)' },
];

function propellantPercent(s: SimSnapshot): number {
  return s.propellantCapacityKg > 0 ? 100 * s.propellantKg / s.propellantCapacityKg : 0;
}

function formatApsisKm(altM: number | undefined): string {
  if (altM === undefined || !Number.isFinite(altM)) return 'ESC';
  const km = altM / 1000;
  return `${km.toFixed(1)} km`;
}

function routes(route: SceneRoute): string {
  const { time } = route;
  const otherTime = time === 'day' ? 'twilight' : 'day';
  const links: [string, SceneRoute][] = [
    ['Space Center', { scene: 'spacecenter', site: route.site, craft: route.craft, time, autostart: false }],
    ['Contracts', { scene: 'contracts', site: 'cape', craft: 'orbiter-1', time, autostart: false }],
    ['Gallery', { ...route, scene: 'gallery', autostart: false }],
    ['Desert X-Plane', { scene: 'flight', site: 'desert', craft: 'xplane-0', time, autostart: false }],
    ['Cape Sounding', { scene: 'flight', site: 'cape', craft: 'sounding-0', time, autostart: false }],
    ['Orbiter-1', { scene: 'flight', site: 'cape', craft: 'orbiter-1', time, autostart: false }],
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
  ['Shift / Ctrl', 'Throttle up / down'], ['Z / X', 'Full / cutoff'], ['Space', 'Ignite / stage'],
  ['[ / ]', 'Pitch trim down / up'], ['M', 'Toggle 3D orbital map'], ['.', 'Toggle 8× cruise warp'],
  ['G', 'Toggle gear'], ['B', 'Hold brakes'], ['R', 'Reset flight'],
];

function flightComputerStrip(avionicsTier: AvionicsTier): string {
  const buttons = GUIDANCE_BUTTONS.map(({ mode, label, description }) => {
    const minTier = GUIDANCE_MIN_TIER[mode];
    const unlocked = guidanceAvailable(mode, avionicsTier);
    const tip = unlocked
      ? description
      : `Locked — requires Avionics Tier ${minTier} (current Tier ${avionicsTier}). Unlock in Engineering Lab.`;
    return `<button type="button" class="km-fc-btn" data-guidance="${mode}"
      aria-pressed="${mode === 'manual'}" ${unlocked ? '' : 'disabled'}
      title="${tip}">${label}</button>`;
  }).join('');

  return `<div class="km-fc km-panel" aria-label="Flight computer and orbital telemetry">
    <div class="km-fc-group km-fc-orbit">
      <span class="km-fc-pill" data-fc="stage">STG 1/1</span>
      <span class="km-fc-readout"><small>AP</small><b data-fc="ap">—</b></span>
      <span class="km-fc-readout"><small>PE</small><b data-fc="pe">—</b></span>
      <span class="km-fc-comms" data-fc="comms" data-tone="crew" title="Onboard pilot control">LOCAL CREW</span>
    </div>
    <div class="km-fc-group km-fc-modes" role="group" aria-label="Guidance mode (Avionics Tier ${avionicsTier})">
      <span class="km-fc-tier" title="Active flight computer avionics tier">FC T${avionicsTier}</span>
      ${buttons}
    </div>
  </div>`;
}

function instruments(avionicsTier: AvionicsTier): string {
  return `<div class="km-instruments">
    <div class="km-throttle km-panel">
      <span>THR</span><div class="km-track"><i></i></div><b>0%</b>
    </div>
    <div class="km-ball"></div>
    <div class="km-telemetry-col">
      ${flightComputerStrip(avionicsTier)}
      <dl class="km-strip km-panel">
        ${fields.map(([label, unit]) => `<div>
          <dt>${label} <small>${unit}</small></dt><dd>—</dd>
        </div>`).join('')}
      </dl>
    </div>
  </div>`;
}

function status(s: SimSnapshot): string {
  if (s.clampsAttached) return 'Clamped';
  if (s.phase === 'landed') return 'Landed';
  if (s.craftId === 'xplane-0') return s.gearDown ? 'Gear ↓' : 'Gear ↑';
  const stg = s.currentStage ?? 1;
  if (s.phase === 'orbit' && s.thrustN <= 0) return `S${stg} Orbit`;
  return s.thrustN > 0 ? `S${stg} Burn` : `S${stg} Coast`;
}

export interface FlightCommsDisplay {
  readonly label: string;
  readonly detail: string;
  readonly tone: 'crew' | 'ok' | 'delayed' | 'lost';
}

export interface FlightHudCallbacks {
  readonly onMute: (muted: boolean) => void;
  readonly onRecover?: () => void;
  readonly onSelectGuidance?: (mode: GuidanceMode) => void;
  readonly onToggleMap?: () => void;
  readonly onToggleIva?: () => void;
}

export class FlightHud {
  private readonly element = document.createElement('section');
  private readonly navball?: Navball;
  private readonly readouts: NodeListOf<HTMLElement>;
  private readonly lever: HTMLElement | null;
  private readonly throttle: HTMLElement | null;
  private readonly mute: HTMLButtonElement | null;
  private readonly mapBtn: HTMLButtonElement | null;
  private readonly ivaBtn: HTMLButtonElement | null;
  private readonly stageEl: HTMLElement | null;
  private readonly apEl: HTMLElement | null;
  private readonly peEl: HTMLElement | null;
  private readonly commsEl: HTMLElement | null;
  private readonly guidanceBtns: NodeListOf<HTMLButtonElement>;
  private readonly crew?: CrewPortraitWidget;

  constructor(
    root: HTMLElement,
    route: SceneRoute,
    callbacks: FlightHudCallbacks,
    crew?: CrewPortraitProfile,
    avionicsTier: AvionicsTier = 3,
  ) {
    const flight = route.scene === 'flight';
    const keys = flight
      ? [...flightHelp, ...(callbacks.onToggleIva ? [['C', 'Toggle Cockpit IVA']] : []), ...cameraHelp]
      : cameraHelp;
    this.element.className = 'km-hud';
    this.element.innerHTML = `
      <nav class="km-panel" aria-label="Scenes and lighting">${routes(route)}</nav>
      <div class="km-tools km-panel">
        <details><summary>Controls</summary>
          <dl class="km-panel">${keys.map(([key, action]) =>
            `<div><dt><kbd>${key}</kbd></dt><dd>${action}</dd></div>`).join('')}</dl>
        </details>
        ${flight && callbacks.onToggleIva ? '<button type="button" class="km-iva-toggle" data-action="iva" aria-pressed="false" title="Toggle Cockpit IVA View (C)">Cockpit <kbd>C</kbd></button>' : ''}
        ${flight && callbacks.onToggleMap ? '<button type="button" class="km-map-toggle" data-action="map" aria-pressed="false" title="Toggle 3D Orbital Map View (M)">Map <kbd>M</kbd></button>' : ''}
        ${flight ? '<button type="button" data-action="mute" aria-pressed="false">Mute</button>' : ''}
        ${flight && callbacks.onRecover ? '<button type="button" class="km-recover" data-action="recover">Recover / Debrief</button>' : ''}
      </div>
      ${flight ? instruments(avionicsTier) : ''}`;
    this.readouts = this.element.querySelectorAll('.km-strip dd');
    this.lever = this.element.querySelector('.km-track i');
    this.throttle = this.element.querySelector('.km-throttle b');
    this.mute = this.element.querySelector('button[data-action="mute"]');
    this.mapBtn = this.element.querySelector('button[data-action="map"]');
    this.ivaBtn = this.element.querySelector('button[data-action="iva"]');
    this.stageEl = this.element.querySelector('[data-fc="stage"]');
    this.apEl = this.element.querySelector('[data-fc="ap"]');
    this.peEl = this.element.querySelector('[data-fc="pe"]');
    this.commsEl = this.element.querySelector('[data-fc="comms"]');
    this.guidanceBtns = this.element.querySelectorAll('button[data-guidance]');

    this.mute?.addEventListener('click', () => {
      const muted = this.mute?.getAttribute('aria-pressed') !== 'true';
      callbacks.onMute(muted);
      this.setMuted(muted);
    });
    this.ivaBtn?.addEventListener('click', () => callbacks.onToggleIva?.());
    this.mapBtn?.addEventListener('click', () => callbacks.onToggleMap?.());
    this.element.querySelector('button[data-action="recover"]')?.addEventListener('click', () => callbacks.onRecover?.());
    this.guidanceBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.guidance as GuidanceMode | undefined;
        if (mode && !btn.disabled) callbacks.onSelectGuidance?.(mode);
      });
    });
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

  setMapActive(active: boolean): void {
    if (!this.mapBtn) return;
    this.mapBtn.setAttribute('aria-pressed', String(active));
    this.mapBtn.innerHTML = active ? 'Vessel <kbd>M</kbd>' : 'Map <kbd>M</kbd>';
  }

  setIvaActive(active: boolean): void {
    this.element.dataset.iva = String(active);
    this.element.hidden = active;
    if (!this.ivaBtn) return;
    this.ivaBtn.setAttribute('aria-pressed', String(active));
    this.ivaBtn.innerHTML = active ? 'External <kbd>C</kbd>' : 'Cockpit <kbd>C</kbd>';
  }

  setCommsStatus(status: FlightCommsDisplay): void {
    if (!this.commsEl) return;
    if (this.commsEl.textContent !== status.label) this.commsEl.textContent = status.label;
    if (this.commsEl.dataset.tone !== status.tone) this.commsEl.dataset.tone = status.tone;
    if (this.commsEl.title !== status.detail) this.commsEl.title = status.detail;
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
    if (this.stageEl) {
      const stgText = `STG ${s.currentStage ?? 1}/${s.totalStages ?? 1}`;
      if (this.stageEl.textContent !== stgText) this.stageEl.textContent = stgText;
    }
    if (this.apEl) {
      const apText = formatApsisKm(s.apogeeAltM);
      if (this.apEl.textContent !== apText) this.apEl.textContent = apText;
    }
    if (this.peEl) {
      const peM = s.perigeeAltM;
      const peText = formatApsisKm(peM);
      if (this.peEl.textContent !== peText) this.peEl.textContent = peText;
      const peTone = peM > 100_000 ? 'orbit' : peM > 0 ? 'caution' : 'sub';
      if (this.peEl.dataset.tone !== peTone) this.peEl.dataset.tone = peTone;
    }
    const activeMode: GuidanceMode = s.guidanceMode ?? 'manual';
    this.guidanceBtns.forEach(btn => {
      const pressed = String(btn.dataset.guidance === activeMode);
      if (btn.getAttribute('aria-pressed') !== pressed) btn.setAttribute('aria-pressed', pressed);
    });
    this.crew?.update(s);
  }

  dispose(): void {
    this.crew?.dispose();
    this.element.remove();
  }
}
