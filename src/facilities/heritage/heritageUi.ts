import { formatSceneRoute, type SceneId, type SceneRoute } from '../../contracts/scenes.ts';
import { renderCrewPortraitSvg } from '../../experience/crewPortrait.ts';
import { renderMissionPatchSvg } from '../../experience/missionPatch.ts';
import type {
  AstronautRecord,
  HeritageState,
  MissionPatchSpec,
  RetiredCraftRecord,
} from '../../program/crew.ts';
import {
  handleFleetPadAction,
  renderFleetAndPadsWing,
  type FleetPadCommandPort,
} from './fleetPadPanel.ts';
import { summarizeFleetPadReadiness } from '../../program/sessionWave11.ts';
import './heritage.css';

export type HeritageWingId = 'corps' | 'fleet' | 'patches' | 'gallery';

export interface HeritageWorkspaceOptions {
  readonly root: HTMLElement;
  readonly heritageState: HeritageState;
  readonly onAssignCrew: (crewIds: readonly string[]) => void;
  readonly onNavigate: (scene: SceneId, route: SceneRoute) => void;
  readonly fleetOps?: FleetPadCommandPort;
  readonly agencyName?: string;
  readonly calendarDate?: string;
  readonly activeSite?: SceneRoute['site'];
  readonly activeCraft?: SceneRoute['craft'];
}

export interface HeritageWorkspaceHandle {
  setHeritageState(state: HeritageState): void;
  setActiveWing(wing: HeritageWingId): void;
  refresh(): void;
  dispose(): void;
}

function navDestinations(site: SceneRoute['site'], craft: SceneRoute['craft']): readonly { readonly label: string; readonly route: SceneRoute }[] {
  return [
    { label: 'Space Center', route: { scene: 'spacecenter', site, craft, time: 'day', autostart: false } },
    { label: 'Test Stand', route: { scene: 'teststand', site, craft, time: 'day', autostart: false } },
    { label: 'Hangar / VAB', route: { scene: 'vab', site, craft, time: 'day', autostart: false } },
    { label: 'Engineering Lab', route: { scene: 'lab', site, craft, time: 'day', autostart: false } },
    { label: 'Launchpad / Flight', route: { scene: 'flight', site, craft, time: 'day', autostart: false } },
  ];
}

const ROLE_LABELS: Readonly<Record<AstronautRecord['role'], string>> = {
  commander: 'CDR · Flight Commander',
  pilot: 'PLT · Test Pilot',
  'flight-engineer': 'ENG · Flight Engineer',
};

const STATUS_LABELS: Readonly<Record<AstronautRecord['status'], string>> = {
  active: 'Flight Ready',
  assigned: 'Assigned · Next Flight',
  retired: 'Retired · Hall of Honor',
  memorial: 'In Memoriam',
};

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function formatAltitude(m: number): string {
  if (m >= 10_000) return `${(m / 1000).toFixed(1)} km`;
  return `${Math.round(m).toLocaleString('en-US')} m`;
}

function formatHours(hours: number): string {
  return hours >= 10 ? `${hours.toFixed(1)} h` : `${hours.toFixed(2)} h`;
}

function scorchLabel(level01: number): string {
  if (level01 >= 0.78) return 'Heavy Reentry Char';
  if (level01 >= 0.48) return 'Thermal Patina';
  if (level01 >= 0.2) return 'Supersonic Heat Tint';
  return 'Clean Test Finish';
}

function renderMemorialWall(memorialCrew: readonly AstronautRecord[], heading: string): string {
  if (memorialCrew.length === 0) return '';
  return `<section class="km-her-panel km-her-memorial-wall" aria-label="Memorial wall">
    <h2>${escapeHtml(heading)}</h2>
    <div class="km-her-memorial-list">
      ${memorialCrew.map(crew => `<article class="km-her-memorial-plaque">
        <strong>${escapeHtml(crew.name)} “${escapeHtml(crew.callsign)}”</strong>
        <span>${crew.flights} flights · Peak M ${crew.peakMach.toFixed(2)} · ${formatAltitude(crew.peakAltitudeM)}${crew.memorialDate ? ` · ${escapeHtml(crew.memorialDate)}` : ''}</span>
        <p>${escapeHtml(crew.memorialNote ?? 'Per Aspera Ad Astra — Forever on flight roster.')}</p>
      </article>`).join('')}
    </div>
  </section>`;
}

function renderDossierCard(crew: AstronautRecord): string {
  const mood = crew.status === 'assigned' ? 'focused' : 'calm';
  const portraitSvg = renderCrewPortraitSvg(crew, mood, 76);
  const badgesHtml = crew.badges.length > 0
    ? crew.badges.map(b => `<span class="km-her-badge">${escapeHtml(b)}</span>`).join('')
    : '<span class="km-her-badge is-empty">Awaiting First Flight Wings</span>';

  let footerHtml = '';
  if (crew.status === 'active') {
    footerHtml = `<div class="km-her-actions">
      <button type="button" class="km-her-btn" data-action="assign" data-crew-id="${escapeHtml(crew.id)}">Assign to Next Flight</button>
    </div>`;
  } else if (crew.status === 'assigned') {
    footerHtml = `<div class="km-her-actions">
      <button type="button" class="km-her-btn is-secondary" data-action="unassign" data-crew-id="${escapeHtml(crew.id)}">Stand Down</button>
    </div>`;
  } else if (crew.status === 'memorial') {
    footerHtml = `<div class="km-her-memorial-note">
      <strong>In Memoriam · Ad Astra</strong>${crew.memorialDate ? ` (${escapeHtml(crew.memorialDate)})` : ''}:
      ${escapeHtml(crew.memorialNote ?? 'Lost in the line of flight test.')}
    </div>`;
  }

  return `<article class="km-her-panel km-her-dossier" data-status="${crew.status}" data-crew-id="${escapeHtml(crew.id)}">
    <div class="km-her-dossier-head">
      <div class="km-her-portrait">${portraitSvg}</div>
      <div class="km-her-identity">
        <span class="km-her-rank">${ROLE_LABELS[crew.role]}</span>
        <h3>${escapeHtml(crew.name)}</h3>
        <span class="km-her-callsign">Callsign “${escapeHtml(crew.callsign)}”</span>
        <span class="km-her-status is-${crew.status}">${STATUS_LABELS[crew.status]}</span>
      </div>
    </div>
    <p class="km-her-bio">${escapeHtml(crew.bio)}</p>
    <dl class="km-her-stats">
      <div><dt>Flights</dt><dd>${crew.flights}</dd></div>
      <div><dt>Hours</dt><dd>${formatHours(crew.flightHours)}</dd></div>
      <div><dt>Peak Mach</dt><dd>M ${crew.peakMach.toFixed(2)}</dd></div>
      <div><dt>Peak Alt</dt><dd>${formatAltitude(crew.peakAltitudeM)}</dd></div>
    </dl>
    <div class="km-her-badges">${badgesHtml}</div>
    ${footerHtml}
  </article>`;
}

function renderPatchCard(patch: MissionPatchSpec): string {
  return `<article class="km-her-panel km-her-patch-card" data-patch-id="${escapeHtml(patch.id)}">
    <div class="km-her-patch-art">${renderMissionPatchSvg(patch, 152)}</div>
    <div class="km-her-patch-meta">
      <span>MISSION #${String(patch.missionNumber).padStart(2, '0')} · ${escapeHtml(patch.date)}</span>
      <strong>${escapeHtml(patch.title)}</strong>
      <small>${escapeHtml(patch.craftName)} · ${escapeHtml(patch.milestone)}</small>
      <small>Crew: ${escapeHtml(patch.crewCallsigns.join(', '))}</small>
    </div>
  </article>`;
}

function renderRetiredCraftCard(craft: RetiredCraftRecord): string {
  const scorchPct = Math.round(Math.max(0, Math.min(1, craft.scorchLevel01)) * 100);
  const crewList = craft.crewNames.length > 0 ? craft.crewNames.join(', ') : 'Uncrewed Test Article';
  return `<article class="km-her-panel km-her-plaque" data-craft-id="${escapeHtml(craft.id)}">
    <header class="km-her-plaque-top">
      <div>
        <h3>${escapeHtml(craft.craftName)}</h3>
        <small style="color:var(--dim)">${escapeHtml(craft.missionTitle)} · Crew: ${escapeHtml(crewList)}</small>
      </div>
      <span class="km-her-plaque-date">Retired ${escapeHtml(craft.retiredDate)}</span>
    </header>
    <dl class="km-her-stats">
      <div><dt>Flights</dt><dd>${craft.flights}</dd></div>
      <div><dt>Peak Mach</dt><dd>M ${craft.peakMach.toFixed(2)}</dd></div>
      <div><dt>Peak Alt</dt><dd>${formatAltitude(craft.peakAltitudeM)}</dd></div>
      <div><dt>Scorch</dt><dd>${scorchPct}%</dd></div>
    </dl>
    <div class="km-her-scorch">
      <div class="km-her-scorch-head">
        <span>Thermal Skin Patina</span>
        <span>${scorchLabel(craft.scorchLevel01)}</span>
      </div>
      <div class="km-her-scorch-bar"><i style="width:${scorchPct}%"></i></div>
    </div>
    <p class="km-her-plaque-note">“${escapeHtml(craft.plaqueNote)}”</p>
  </article>`;
}

export function createHeritageWorkspace(options: HeritageWorkspaceOptions): HeritageWorkspaceHandle {
  const { root, onAssignCrew, onNavigate, fleetOps } = options;
  const agencyName = options.agencyName ?? 'Karman Aerospace';
  const destinations = navDestinations(options.activeSite ?? 'desert', options.activeCraft ?? 'xplane-0');

  const container = document.createElement('main');
  container.className = 'km-heritage';
  container.setAttribute('aria-label', 'Spaceport Heritage Hall');

  let state = options.heritageState;
  let activeWing: HeritageWingId = 'corps';
  let fleetNotice: string | null = null;

  const render = () => {
    const calendarDate = fleetOps?.getCalendarDate() ?? options.calendarDate;
    const activeCount = state.roster.filter(a => a.status === 'active' || a.status === 'assigned').length;
    const memorialCrew = state.roster.filter(a => a.status === 'memorial');
    const assignedCallsigns = state.roster
      .filter(a => state.assignedCrewIds.includes(a.id))
      .map(a => a.callsign);
    const fleetSnapshot = fleetOps?.getFleet();
    const fleetReadiness = fleetOps && fleetSnapshot ? summarizeFleetPadReadiness(fleetSnapshot, fleetOps.getPads()) : null;

    let wingBody = '';
    if (activeWing === 'corps') {
      wingBody = `${renderMemorialWall(memorialCrew, 'Hardcore Memorial Wall · Fallen Flight Crew')}
        <section class="km-her-crew-grid" aria-label="Astronaut Corps Dossiers">
          ${state.roster.map(renderDossierCard).join('')}
        </section>`;
    } else if (activeWing === 'fleet' && fleetOps) {
      wingBody = renderFleetAndPadsWing(fleetOps, fleetNotice);
    } else if (activeWing === 'patches') {
      wingBody = state.patches.length > 0
        ? `<section class="km-her-patch-grid" aria-label="Mission Patch Wall">
            ${[...state.patches].reverse().map(renderPatchCard).join('')}
          </section>`
        : `<section class="km-her-panel km-her-empty">
            <h3>Mission Patch Display Case — Ready for First Milestone</h3>
            <p>Break the sound barrier, pierce the 100 km Karman Line, or bring a bruised test article home to mint embroidered mission patches for your fleet and Heritage Wall.</p>
          </section>`;
    } else {
      wingBody = `${renderMemorialWall(memorialCrew, 'Hall Dedication · In Memory of Fallen Crew')}
        ${state.retiredCraft.length > 0
          ? `<section class="km-her-craft-grid" aria-label="Retired Hardware Gallery">
              ${[...state.retiredCraft].reverse().map(renderRetiredCraftCard).join('')}
            </section>`
          : `<section class="km-her-panel km-her-empty">
              <h3>Retired Hardware Bay — Open Floor</h3>
              <p>Retire record-setting X-planes and reentry-scorched capsules after historic flights to preserve them here with their thermal patina and crew plaques.</p>
            </section>`}`;
    }

    container.innerHTML = `<div class="km-her-shell">
      <header class="km-her-panel km-her-header">
        <div>
          <div class="km-her-eyebrow">${escapeHtml(agencyName)}${calendarDate ? ` · ${escapeHtml(calendarDate)}` : ''} · FLEET &amp; HERITAGE</div>
          <h1 class="km-her-title">Fleet Continuity, Pad GSE &amp; Heritage Hall</h1>
          <p class="km-her-sub">Next Flight Crew: ${assignedCallsigns.length > 0 ? escapeHtml(assignedCallsigns.join(' · ')) : 'Unassigned (Select from Corps)'}</p>
        </div>
        <div class="km-her-kpis">
          <div class="km-her-kpi"><span>Active Corps</span><strong class="is-green">${activeCount}</strong></div>
          ${fleetReadiness ? `<div class="km-her-kpi"><span>Fleet Ready</span><strong class="is-green">${fleetReadiness.readyVehicles}/${fleetReadiness.activeVehicles}</strong></div>` : ''}
          <div class="km-her-kpi"><span>Mission Patches</span><strong class="is-amber">${state.patches.length}</strong></div>
          <div class="km-her-kpi"><span>Retired Craft</span><strong>${state.retiredCraft.length}</strong></div>
          ${memorialCrew.length > 0 ? `<div class="km-her-kpi"><span>Memorialized</span><strong class="is-memorial">${memorialCrew.length}</strong></div>` : ''}
        </div>
        <nav class="km-her-nav" aria-label="Facility navigation">
          ${destinations.map((dest, idx) =>
            `<a href="${formatSceneRoute(dest.route)}" data-nav-idx="${idx}">${escapeHtml(dest.label)}</a>`,
          ).join('')}
        </nav>
      </header>

      <div class="km-her-tabs" role="tablist" aria-label="Heritage Hall wings">
        <button type="button" class="km-her-tab" role="tab" data-wing="corps" aria-selected="${activeWing === 'corps'}">
          Astronaut Corps Dossiers <b>${state.roster.length}</b>
        </button>
        ${fleetOps ? `<button type="button" class="km-her-tab" role="tab" data-wing="fleet" aria-selected="${activeWing === 'fleet'}">
          Fleet &amp; Launch Pads <b>${fleetSnapshot?.vehicles.length ?? 0}</b>
        </button>` : ''}
        <button type="button" class="km-her-tab" role="tab" data-wing="patches" aria-selected="${activeWing === 'patches'}">
          Mission Patch Wall <b>${state.patches.length}</b>
        </button>
        <button type="button" class="km-her-tab" role="tab" data-wing="gallery" aria-selected="${activeWing === 'gallery'}">
          Retired Hardware Gallery <b>${state.retiredCraft.length}</b>
        </button>
      </div>

      ${wingBody}
    </div>`;
  };

  const handleClick = (event: MouseEvent) => {
    const target = event.target instanceof HTMLElement ? event.target.closest('button, a') : null;
    if (!target) return;

    if (target instanceof HTMLAnchorElement && target.dataset.navIdx !== undefined) {
      event.preventDefault();
      const dest = destinations[Number(target.dataset.navIdx)];
      if (dest) onNavigate(dest.route.scene, dest.route);
      return;
    }

    if (!(target instanceof HTMLButtonElement)) return;
    if (target.dataset.wing) {
      activeWing = target.dataset.wing as HeritageWingId;
      render();
      return;
    }

    if (fleetOps) {
      const fleetOutcome = handleFleetPadAction(target, fleetOps);
      if (fleetOutcome.handled) {
        fleetNotice = fleetOutcome.notice;
        render();
        return;
      }
    }

    const crewId = target.dataset.crewId;
    if (!crewId) return;
    if (target.dataset.action === 'assign') {
      onAssignCrew([crewId]);
    } else if (target.dataset.action === 'unassign') {
      onAssignCrew(state.assignedCrewIds.filter(id => id !== crewId));
    }
  };

  container.addEventListener('click', handleClick);
  render();
  root.append(container);

  return {
    setHeritageState(nextState: HeritageState) {
      state = nextState;
      render();
    },
    setActiveWing(wing: HeritageWingId) {
      activeWing = wing;
      render();
    },
    refresh() {
      render();
    },
    dispose() {
      container.removeEventListener('click', handleClick);
      container.remove();
    },
  };
}
