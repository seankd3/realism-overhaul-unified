import type { SceneRoute, TimeOfDay } from '../../contracts/scenes.ts';
import type { GameSessionSnapshot } from '../../contracts/session.ts';
import {
  FACILITIES, FACILITY_IDS, resolveOrbitalPadRoute, resolveSlice2Route,
  type SpaceCenterFacilityId, type SpaceCenterSlice2Scene,
} from './catalog.ts';
import './spaceCenter.css';

export interface SpaceCenterHudOptions {
  readonly root: HTMLElement;
  readonly time: TimeOfDay;
  readonly snapshot: GameSessionSnapshot;
  readonly onSelectFacility: (facilityId: SpaceCenterFacilityId) => void;
  readonly onOpenShowroom: () => void;
  readonly onNavigate: (route: SceneRoute) => void;
  readonly onToggleTime: () => void;
  readonly onReset: () => void;
  readonly onDockHover?: (facilityId: SpaceCenterFacilityId | null) => void;
}

function formatFunds(amount: number): string {
  const abs = Math.abs(amount);
  const sign = amount < 0 ? '-' : '';
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${sign}$${Math.round(abs / 1_000)}k`;
  return `${sign}$${Math.round(abs)}`;
}

export class SpaceCenterHud {
  private readonly element = document.createElement('section');
  private readonly events = new AbortController();
  private readonly agencyEl: HTMLElement;
  private readonly dateEl: HTMLElement;
  private readonly fundsEl: HTMLElement;
  private readonly prestigeEl: HTMLElement;
  private readonly enginesEl: HTMLElement;
  private readonly tooltipEl: HTMLElement;
  private readonly tooltipTagEl: HTMLElement;
  private readonly tooltipTitleEl: HTMLElement;
  private readonly tooltipDescEl: HTMLElement;
  private readonly tooltipBtnEl: HTMLButtonElement;
  private readonly dockButtons = new Map<SpaceCenterFacilityId, HTMLButtonElement>();
  private hoveredId: SpaceCenterFacilityId | null = null;
  private tooltipPointerOver = false;

  constructor(options: SpaceCenterHudOptions) {
    const otherTime = options.time === 'day' ? 'twilight' : 'day';
    const timeLabel = otherTime === 'day' ? '☀ Day' : '◒ Twilight';

    this.element.className = 'km-sc';
    this.element.setAttribute('aria-label', 'Space Center Operations');
    this.element.innerHTML = `
      <header class="km-sc-topbar km-sc-panel">
        <div class="km-sc-brand">
          <span class="km-sc-badge" data-field="agency">KARMAN</span>
          <span class="km-sc-date" data-field="date">1951-01-01</span>
        </div>
        <dl class="km-sc-metrics">
          <div class="km-sc-metric"><dt>Funds</dt><dd data-field="funds" data-tone="green">$0</dd></div>
          <div class="km-sc-metric"><dt>Prestige</dt><dd data-field="prestige">0</dd></div>
          <div class="km-sc-metric"><dt>Certified Engines</dt><dd data-field="engines">0</dd></div>
        </dl>
        <div class="km-sc-actions">
          <button type="button" data-action="toggle-time" aria-label="Switch lighting to ${otherTime}">${timeLabel}</button>
          <button type="button" class="km-sc-reset" data-action="reset-program">Reset Program</button>
        </div>
      </header>

      <aside class="km-sc-tooltip km-sc-panel" data-visible="false" aria-live="polite">
        <div class="km-sc-tooltip-tag" data-tooltip="tag"></div>
        <h2 data-tooltip="title"></h2>
        <p data-tooltip="desc"></p>
        <button type="button" class="km-sc-tooltip-enter" data-tooltip="enter">
          <span data-tooltip="action">Enter</span>
          <span aria-hidden="true">→</span>
        </button>
      </aside>

      <nav class="km-sc-dock km-sc-panel" aria-label="Space Center Facilities">
        ${FACILITY_IDS.map(id =>
          `<button type="button" data-facility="${id}">${FACILITIES[id].shortLabel}</button>`,
        ).join('')}
        <span class="km-sc-dock-sep" aria-hidden="true"></span>
        <button type="button" data-facility="ops">Ops Globe</button>
        <button type="button" data-facility="docking">Orbital Docking</button>
        <button type="button" data-facility="frontier">Frontier</button>
        <button type="button" data-facility="reentry">Reentry</button>
        <button type="button" data-facility="recovery">Booster Recovery</button>
        <button type="button" data-facility="lunar">Cinder Moon</button>
        <button type="button" data-facility="alien">Alien Worlds</button>
        <span class="km-sc-dock-sep" aria-hidden="true"></span>
        <button type="button" data-facility="orbital-pad">Orbital Pad</button>
        <button type="button" data-facility="contracts">Contracts</button>
        <span class="km-sc-dock-sep" aria-hidden="true"></span>
        <button type="button" data-facility="gallery">Showroom</button>
        <span class="km-sc-dock-sep" aria-hidden="true"></span>
        <button type="button" data-facility="spaceport">Spaceport</button>
        <button type="button" data-facility="workbench">Workbench</button>
        <button type="button" data-facility="heritage">Heritage</button>
      </nav>
    `;

    this.agencyEl = this.element.querySelector('[data-field="agency"]')!;
    this.dateEl = this.element.querySelector('[data-field="date"]')!;
    this.fundsEl = this.element.querySelector('[data-field="funds"]')!;
    this.prestigeEl = this.element.querySelector('[data-field="prestige"]')!;
    this.enginesEl = this.element.querySelector('[data-field="engines"]')!;
    this.tooltipEl = this.element.querySelector('.km-sc-tooltip')!;
    this.tooltipTagEl = this.element.querySelector('[data-tooltip="tag"]')!;
    this.tooltipTitleEl = this.element.querySelector('[data-tooltip="title"]')!;
    this.tooltipDescEl = this.element.querySelector('[data-tooltip="desc"]')!;
    this.tooltipBtnEl = this.element.querySelector('[data-tooltip="enter"]')!;

    const { signal } = this.events;
    this.element.querySelector('[data-action="toggle-time"]')!.addEventListener(
      'click',
      () => options.onToggleTime(),
      { signal },
    );
    this.element.querySelector('[data-action="reset-program"]')!.addEventListener(
      'click',
      () => options.onReset(),
      { signal },
    );
    this.tooltipBtnEl.addEventListener('click', () => {
      if (this.hoveredId) options.onSelectFacility(this.hoveredId);
    }, { signal });

    this.tooltipEl.addEventListener('pointerenter', () => {
      this.tooltipPointerOver = true;
    }, { signal });
    this.tooltipEl.addEventListener('pointerleave', () => {
      this.tooltipPointerOver = false;
      options.onDockHover?.(null);
    }, { signal });

    for (const id of FACILITY_IDS) {
      const btn = this.element.querySelector<HTMLButtonElement>(`button[data-facility="${id}"]`)!;
      this.dockButtons.set(id, btn);
      btn.addEventListener('click', () => options.onSelectFacility(id), { signal });
      btn.addEventListener('pointerenter', () => options.onDockHover?.(id), { signal });
      btn.addEventListener('pointerleave', () => options.onDockHover?.(null), { signal });
      btn.addEventListener('focus', () => options.onDockHover?.(id), { signal });
      btn.addEventListener('blur', () => options.onDockHover?.(null), { signal });
    }
    this.element.querySelector('button[data-facility="orbital-pad"]')!.addEventListener(
      'click',
      () => options.onNavigate(resolveOrbitalPadRoute(options.time)),
      { signal },
    );
    this.element.querySelector('button[data-facility="gallery"]')!.addEventListener(
      'click',
      () => options.onOpenShowroom(),
      { signal },
    );
    for (const scene of ['spaceport', 'workbench', 'heritage', 'contracts', 'frontier', 'lunar', 'reentry', 'recovery', 'alien', 'ops', 'docking'] as const satisfies readonly SpaceCenterSlice2Scene[]) {
      this.element.querySelector(`button[data-facility="${scene}"]`)!.addEventListener(
        'click',
        () => options.onNavigate(resolveSlice2Route(scene, options.time)),
        { signal },
      );
    }

    this.setSnapshot(options.snapshot);
    options.root.append(this.element);
  }

  get isPointerOverTooltip(): boolean {
    return this.tooltipPointerOver;
  }

  setSnapshot(snapshot: GameSessionSnapshot): void {
    this.agencyEl.textContent = snapshot.agencyName || 'KARMAN';
    this.dateEl.textContent = snapshot.calendarDate;
    this.fundsEl.textContent = formatFunds(snapshot.funds);
    this.prestigeEl.textContent = String(Math.round(snapshot.prestige));
    this.enginesEl.textContent = String(snapshot.certifiedEngines.length);
  }

  updateTooltip(
    facilityId: SpaceCenterFacilityId | null,
    x: number,
    y: number,
    visible: boolean,
    viewportWidth: number,
    viewportHeight: number,
  ): void {
    if (facilityId !== this.hoveredId) {
      this.hoveredId = facilityId;
      for (const [id, btn] of this.dockButtons) {
        btn.dataset.active = String(id === facilityId);
      }
      if (facilityId) {
        const desc = FACILITIES[facilityId];
        this.tooltipTagEl.textContent = desc.tag;
        this.tooltipTitleEl.textContent = desc.name;
        this.tooltipDescEl.textContent = desc.description;
        const actionSpan = this.tooltipBtnEl.querySelector('[data-tooltip="action"]');
        if (actionSpan) actionSpan.textContent = desc.actionLabel;
      }
    }

    const show = Boolean(facilityId && visible);
    this.tooltipEl.dataset.visible = String(show);
    if (!show) return;

    const clampedX = Math.max(148, Math.min(Math.max(148, viewportWidth - 148), x));
    const clampedY = Math.max(140, Math.min(Math.max(140, viewportHeight - 84), y - 10));
    this.tooltipEl.style.left = `${clampedX.toFixed(1)}px`;
    this.tooltipEl.style.top = `${clampedY.toFixed(1)}px`;
  }

  dispose(): void {
    this.events.abort();
    this.element.remove();
  }
}
