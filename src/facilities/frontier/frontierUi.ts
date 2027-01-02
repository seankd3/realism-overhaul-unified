import { formatSceneRoute, type SceneId, type SceneRoute } from '../../contracts/scenes.ts';
import {
  FRONTIER_AIRFIELD_LIST, RUNWAY_SURFACE_FACTORS, getFrontierAirfield,
  type FrontierAirfieldId, type FrontierCargoKind,
} from '../../data/frontierNetwork.ts';
import {
  CRUISE_WARP_FACTOR, CRUISE_WARP_MIN_AGL_M, CRUISE_WARP_MIN_AVIONICS_TIER,
  CRUISE_WARP_TERMINAL_BUBBLE_KM, computeRouteLeg, evaluateAirfieldFit, evaluateCruiseWarp,
  getOutpostMilestoneProgress, listOutpostMilestones,
  type AircraftPerformanceSpec, type AirfieldFitEvaluation, type CruiseWarpEvaluation,
  type FrontierNetworkState, type OutpostMilestoneProgress, type ProvenFrontierRoute, type RouteLeg,
} from '../../program/frontierAviation.ts';
import { renderFrontierMapSvg, type MapAirfieldFit } from './frontierMapSvg.ts';
import './frontier.css';

export type AirfieldFitRating = MapAirfieldFit;

export interface FrontierWorkspaceState {
  readonly frontier: FrontierNetworkState;
  readonly funds: number;
  readonly calendarDate: string;
  readonly avionicsTier: number;
  readonly aircraftSpec: AircraftPerformanceSpec;
  readonly agencyName?: string;
}

export interface FrontierWorkspaceOptions {
  readonly root: HTMLElement;
  readonly getState: () => FrontierWorkspaceState;
  readonly onProveRoute?: (leg: RouteLeg) => void;
  readonly onDispatchSortie: (routeId: string, payloadKg: number, route: ProvenFrontierRoute) => void;
  readonly onFlyRoute: (leg: RouteLeg) => void;
  readonly onNavigate: (scene: SceneId, route: SceneRoute) => void;
}

export interface FrontierWorkspaceHandle {
  refresh(): void;
  selectRoute(originId: FrontierAirfieldId, destinationId: FrontierAirfieldId): void;
  getSelectedRoute(): { readonly originId: FrontierAirfieldId; readonly destinationId: FrontierAirfieldId };
  dispose(): void;
}

const NAV_DESTINATIONS: readonly { readonly label: string; readonly route: SceneRoute }[] = [
  { label: 'Space Center', route: { scene: 'spacecenter', site: 'desert', craft: 'xplane-0', time: 'day', autostart: false } },
  { label: 'Hangar / VAB', route: { scene: 'vab', site: 'desert', craft: 'xplane-0', time: 'day', autostart: false, mode: 'hangar' } },
  { label: 'Engineering Lab', route: { scene: 'lab', site: 'desert', craft: 'xplane-0', time: 'day', autostart: false } },
  { label: 'Spaceport', route: { scene: 'spaceport', site: 'cape', craft: 'sounding-0', time: 'day', autostart: false } },
  { label: 'Launchpad / Flight', route: { scene: 'flight', site: 'desert', craft: 'xplane-0', time: 'day', autostart: false } },
];

const CARGO_LABELS: Readonly<Record<FrontierCargoKind, string>> = {
  'radar-equipment': 'Radar Equipment', 'cryo-plumbing': 'Cryo Plumbing',
  'mining-rig': 'Mining Rig', 'weather-sensors': 'Weather Sensors', 'launch-hardware': 'Launch Hardware',
};

const RATING_LABELS: Readonly<Record<AirfieldFitRating, string>> = { clear: 'CLEAR', marginal: 'MARGINAL', overweight: 'OVERWEIGHT' };
const INTERACTIVE_SEL = '[data-nav-idx], [data-pick-mode], [data-action], [data-milestone-id], [data-airfield-id]';
const escapeHtml = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

function formatFunds(funds: number): string {
  const abs = Math.abs(funds), sign = funds < 0 ? '-' : '';
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2)}M`;
  return abs >= 1_000 ? `${sign}$${Math.round(abs / 1_000)}k` : `${sign}$${Math.round(abs)}`;
}

const signedMeters = (v: number): string => `${Math.round(v) >= 0 ? '+' : ''}${Math.round(v)} m`;
const signedWind = (v: number): string => `${v >= 0 ? '+' : ''}${v.toFixed(1)} m/s`;
const runwayNumber = (deg: number): string => String(Math.round((((deg % 360) + 360) % 360) / 10) || 36).padStart(2, '0');

export function classifyAirfieldFit(fit: AirfieldFitEvaluation, aircraftSpec: AircraftPerformanceSpec): AirfieldFitRating {
  if (!fit.feasible) return 'overweight';
  const tightRoll = fit.takeoffMarginM < fit.runwayLengthM * 0.2 || fit.landingMarginM < fit.runwayLengthM * 0.2;
  const tightCrosswind = aircraftSpec.maxCrosswindMS > 0 && fit.crosswindMarginMS < aircraftSpec.maxCrosswindMS * 0.2;
  return tightRoll || tightCrosswind ? 'marginal' : 'clear';
}

export function evaluateLegCruiseWarpPreview(leg: RouteLeg, avionicsTier: number): CruiseWarpEvaluation {
  const origin = getFrontierAirfield(leg.fromId), dest = getFrontierAirfield(leg.toId);
  return evaluateCruiseWarp({
    latDeg: (origin.latDeg + dest.latDeg) * 0.5, lonDeg: (origin.lonDeg + dest.lonDeg) * 0.5,
    airborne: true, altitudeAglM: 1800, pitchDeg: 0, bankDeg: 0, climbRateMS: 0,
  }, avionicsTier, leg.fromId === leg.toId ? null : leg);
}

function findMatchingProvenRoute(
  routes: readonly ProvenFrontierRoute[], originId: FrontierAirfieldId, destinationId: FrontierAirfieldId, blueprintId?: string,
): ProvenFrontierRoute | null {
  const matching = routes.filter(r => r.originId === originId && r.destinationId === destinationId);
  if (matching.length === 0) return null;
  if (blueprintId) {
    const exact = matching.find(r => r.aircraftBlueprintId === blueprintId);
    if (exact) return exact;
  }
  return [...matching].sort((a, b) => b.maxPayloadKg - a.maxPayloadKg)[0] ?? null;
}

function renderRollRow(label: string, requiredM: number, runwayM: number, marginM: number): string {
  const pct = Math.min(100, Math.round((requiredM / Math.max(1, runwayM)) * 100));
  const cls = marginM < 0 ? 'is-overweight' : marginM < runwayM * 0.2 ? 'is-marginal' : 'is-clear';
  return `<div class="km-fr-roll">
    <div class="km-fr-roll-head"><span>${label}</span><strong>${Math.round(requiredM)} m / ${runwayM} m <em class="${cls}">(${signedMeters(marginM)})</em></strong></div>
    <div class="km-fr-bar"><i class="${cls}" style="width: ${pct}%"></i></div>
  </div>`;
}

function renderMilestoneCard(entry: OutpostMilestoneProgress, selectedDestId: FrontierAirfieldId): string {
  const af = getFrontierAirfield(entry.milestone.airfieldId);
  const pct = Math.round(entry.progressRatio * 100);
  const cls = entry.unlocked ? 'is-clear' : 'is-marginal';
  return `<button type="button" class="km-fr-milestone${entry.unlocked ? ' is-unlocked' : ''}${af.id === selectedDestId ? ' is-selected' : ''}" data-milestone-id="${escapeHtml(entry.milestone.id)}" data-airfield-id="${af.id}" data-unlocked="${entry.unlocked}">
    <div class="km-fr-milestone-top">
      <div><strong>${escapeHtml(entry.milestone.name)}</strong><span class="km-fr-milestone-site">${escapeHtml(af.name)} · ${escapeHtml(CARGO_LABELS[entry.milestone.cargoKind])}</span></div>
      <span class="km-fr-badge ${cls}">${entry.unlocked ? 'ONLINE' : `${pct}%`}</span>
    </div>
    <div class="km-fr-bar"><i class="${cls}" style="width: ${pct}%"></i></div>
    <div class="km-fr-milestone-meta">
      <span>${entry.deliveredKg.toLocaleString('en-US')} / ${entry.milestone.requiredCargoKg.toLocaleString('en-US')} kg</span>
      <span>${entry.unlocked ? 'Effect Active' : `${entry.remainingKg.toLocaleString('en-US')} kg remaining`}</span>
    </div>
    <p class="km-fr-milestone-summary">${escapeHtml(entry.milestone.summary)}</p>
  </button>`;
}

export function createFrontierWorkspace(options: FrontierWorkspaceOptions): FrontierWorkspaceHandle {
  const { root, getState, onProveRoute, onDispatchSortie, onFlyRoute, onNavigate } = options;
  const container = document.createElement('main');
  container.className = 'km-frontier';
  container.setAttribute('aria-label', 'Frontier Aviation Operations Dispatch Desk');

  const events = new AbortController();
  let originId: FrontierAirfieldId = 'desert';
  let destinationId: FrontierAirfieldId = 'red-mesa-radar';
  let pickMode: 'origin' | 'destination' = 'destination';
  let customOriginPinned = false;
  let disposed = false;

  const selectAirfield = (id: FrontierAirfieldId, fromMilestone = false) => {
    const clicked = getFrontierAirfield(id);
    if (fromMilestone) {
      originId = clicked.hubId ?? (clicked.id === 'cape' ? 'desert' : 'cape');
      destinationId = clicked.id;
      customOriginPinned = false;
      pickMode = 'destination';
    } else if (pickMode === 'origin') {
      if (id === destinationId) destinationId = originId;
      originId = id;
      customOriginPinned = true;
      pickMode = 'destination';
    } else if (clicked.role === 'hub') {
      originId = clicked.id;
      customOriginPinned = false;
      if (destinationId === clicked.id) {
        const firstOutpost = FRONTIER_AIRFIELD_LIST.find(af => af.hubId === clicked.id);
        if (firstOutpost) destinationId = firstOutpost.id;
      }
    } else {
      if (!customOriginPinned && clicked.hubId) originId = clicked.hubId;
      if (id !== originId) destinationId = id;
    }
    render();
  };

  const render = () => {
    if (disposed) return;
    const state = getState();
    const { frontier, funds, calendarDate, avionicsTier, aircraftSpec } = state;
    const origin = getFrontierAirfield(originId);
    const dest = getFrontierAirfield(destinationId);
    const leg = computeRouteLeg(originId, destinationId);
    const destFit = evaluateAirfieldFit(aircraftSpec, destinationId);
    const originFit = evaluateAirfieldFit(aircraftSpec, originId);
    const destRating = classifyAirfieldFit(destFit, aircraftSpec);
    const originRating = classifyAirfieldFit(originFit, aircraftSpec);
    const warp = evaluateLegCruiseWarpPreview(leg, avionicsTier);
    const provenRoute = findMatchingProvenRoute(frontier.provenRoutes, originId, destinationId, aircraftSpec.blueprintId);
    const milestones = listOutpostMilestones(frontier);
    const unlockedCount = milestones.filter(m => m.unlocked).length;
    const destMilestone = getOutpostMilestoneProgress(frontier, destinationId);

    const fitByAirfield: Partial<Record<FrontierAirfieldId, AirfieldFitRating>> = {};
    for (const af of FRONTIER_AIRFIELD_LIST) {
      fitByAirfield[af.id] = classifyAirfieldFit(evaluateAirfieldFit(aircraftSpec, af.id), aircraftSpec);
    }

    const distinctEndpoints = originId !== destinationId;
    const canFly = distinctEndpoints && origin.role === 'hub';
    const canProve = distinctEndpoints && originFit.feasible && destFit.feasible;
    const canDispatch = distinctEndpoints && provenRoute !== null;
    const flyDisabledReason = !distinctEndpoints
      ? 'Select distinct origin and destination airfields'
      : 'Swap direction to depart from a hub runway (Mojave or Cape)';
    const proveDisabledReason = !distinctEndpoints
      ? 'Select distinct origin and destination airfields'
      : 'Aircraft exceeds runway length or crosswind limit';
    const warpText = warp.eligible
      ? `${CRUISE_WARP_FACTOR}× Cruise Warp Ready`
      : warp.blockers.includes('avionics-locked')
        ? `${CRUISE_WARP_FACTOR}× Warp Locked (Avionics T${CRUISE_WARP_MIN_AVIONICS_TIER} req.)`
        : `${CRUISE_WARP_FACTOR}× Warp Unavailable`;
    const warpSub = warp.eligible
      ? `Avionics T${avionicsTier} · ≥${CRUISE_WARP_MIN_AGL_M} m AGL outside ${CRUISE_WARP_TERMINAL_BUBBLE_KM} km terminal bubbles`
      : `Current Avionics T${avionicsTier} · Unlock Avionics Tier ${CRUISE_WARP_MIN_AVIONICS_TIER} for ${CRUISE_WARP_FACTOR}× cruise warp`;
    const warnings = [
      ...destFit.reasons,
      ...(!originFit.feasible ? originFit.reasons.map(r => `Departure (${origin.name}): ${r}`) : []),
    ];
    const mapSvg = renderFrontierMapSvg({ frontier, originId, destinationId, pickMode, fitByAirfield });

    container.innerHTML = `<div class="km-fr-shell">
      <header class="km-fr-panel km-fr-header">
        <div>
          <span class="km-fr-eyebrow">${escapeHtml(state.agencyName ?? 'Karman Aerospace')} · ${escapeHtml(calendarDate)} · FRONTIER AVIATION</span>
          <h1 class="km-fr-title">Aurelia Operations Map &amp; Dispatch Desk</h1>
        </div>
        <div class="km-fr-kpis">
          <div class="km-fr-kpi"><span>Funds</span><strong class="is-green">${formatFunds(funds)}</strong></div>
          <div class="km-fr-kpi"><span>Proven Routes</span><strong class="is-cyan">${frontier.provenRoutes.length}</strong></div>
          <div class="km-fr-kpi"><span>Outposts Online</span><strong class="is-amber">${unlockedCount} / ${milestones.length}</strong></div>
          <div class="km-fr-kpi"><span>Avionics</span><strong>Tier ${avionicsTier}</strong></div>
        </div>
        <nav class="km-fr-nav" aria-label="Facility navigation">
          ${NAV_DESTINATIONS.map((d, i) => `<a href="${formatSceneRoute(d.route)}" data-nav-idx="${i}">${escapeHtml(d.label)}</a>`).join('')}
        </nav>
      </header>

      <div class="km-fr-main">
        <section class="km-fr-panel km-fr-map-panel" aria-label="Aurelia regional airfields map">
          <div class="km-fr-map-toolbar">
            <div class="km-fr-craft-chip">
              <strong>${escapeHtml(aircraftSpec.blueprintId ?? 'Active Airframe')}</strong>
              <span>SL TO ${Math.round(aircraftSpec.takeoffRollSeaLevelM)} m · LDG ${Math.round(aircraftSpec.landingRollSeaLevelM)} m · Max XW ${aircraftSpec.maxCrosswindMS.toFixed(1)} m/s</span>
            </div>
            <div class="km-fr-pick-controls" role="group" aria-label="Route selection mode">
              <button type="button" class="km-fr-chip-btn" data-pick-mode="origin" aria-pressed="${pickMode === 'origin'}">Pick Origin</button>
              <button type="button" class="km-fr-chip-btn" data-pick-mode="destination" aria-pressed="${pickMode === 'destination'}">Pick Destination</button>
              <button type="button" class="km-fr-chip-btn" data-action="swap-route">Swap ⇄</button>
            </div>
          </div>
          <div class="km-fr-map-stage">${mapSvg}</div>
          <div class="km-fr-airfield-bar" aria-label="Airfield quick select">
            ${FRONTIER_AIRFIELD_LIST.map(af => `<button type="button" class="km-fr-af-btn" data-airfield-id="${af.id}" data-selected="${af.id === originId ? 'origin' : af.id === destinationId ? 'destination' : 'none'}">${escapeHtml(af.name)}</button>`).join('')}
          </div>
        </section>

        <aside class="km-fr-panel km-fr-inspector" aria-label="Route and STOL briefing">
          <div class="km-fr-route-head">
            <span class="km-fr-sec-title">ACTIVE FLIGHT CORRIDOR</span>
            <h2>${escapeHtml(origin.name)} <span class="km-fr-arrow">→</span> ${escapeHtml(dest.name)}</h2>
            <p class="km-fr-route-desc">${escapeHtml(dest.description)}</p>
          </div>
          <dl class="km-fr-metrics">
            <div class="km-fr-metric"><dt>Great-Circle Leg</dt><dd>${leg.distanceKm.toFixed(1)} km</dd></div>
            <div class="km-fr-metric"><dt>Initial Bearing</dt><dd>${Math.round(leg.initialBearingDeg).toString().padStart(3, '0')}° <small>/ ${Math.round(leg.reverseBearingDeg).toString().padStart(3, '0')}°</small></dd></div>
            <div class="km-fr-metric"><dt>Dest. Elevation</dt><dd>${destFit.elevationM} m</dd></div>
            <div class="km-fr-metric"><dt>Density Altitude</dt><dd data-field="density-altitude">${Math.round(destFit.densityAltitudeM)} m <small>${Math.round(destFit.airDensityRatio * 100)}% ρ₀</small></dd></div>
          </dl>
          <div class="km-fr-warp-badge is-${warp.eligible ? 'ready' : 'locked'}" data-warp-eligible="${warp.eligible}">
            <strong>${escapeHtml(warpText)}</strong><span>${escapeHtml(warpSub)}</span>
          </div>
          <div class="km-fr-stol-box" data-fit-rating="${destRating}" data-origin-fit-rating="${originRating}">
            <div class="km-fr-stol-top">
              <div><span class="km-fr-sec-title">STOL &amp; RUNWAY FIT · RWY ${runwayNumber(dest.runwayHeadingDeg)}</span><small>${escapeHtml(RUNWAY_SURFACE_FACTORS[dest.surface].label)}${dest.seaplaneCove ? ' · Seaplane Cove' : ''}</small></div>
              <span class="km-fr-badge is-${destRating}" data-field="fit-rating">${RATING_LABELS[destRating]}</span>
            </div>
            ${renderRollRow('Takeoff Roll', destFit.requiredTakeoffRollM, destFit.runwayLengthM, destFit.takeoffMarginM)}
            ${renderRollRow('Landing Roll', destFit.requiredLandingRollM, destFit.runwayLengthM, destFit.landingMarginM)}
            <div class="km-fr-wind-row">
              <span>${destFit.headwindMS >= 0 ? 'Headwind' : 'Tailwind'}: <b>${signedWind(destFit.headwindMS)}</b></span>
              <span>Crosswind: <b class="${destFit.crosswindFeasible ? '' : 'is-overweight'}">${destFit.crosswindMS.toFixed(1)} / ${aircraftSpec.maxCrosswindMS.toFixed(1)} m/s</b></span>
            </div>
            ${warnings.length > 0 ? `<ul class="km-fr-warnings">${warnings.map(w => `<li>${escapeHtml(w)}</li>`).join('')}</ul>` : ''}
          </div>
          <div class="km-fr-corridor-status" data-corridor-proven="${Boolean(provenRoute)}">
            ${provenRoute
              ? `<div class="km-fr-proven-info"><span class="km-fr-badge is-clear">PROVEN CORRIDOR</span><strong>${escapeHtml(provenRoute.aircraftBlueprintId)} · Max ${provenRoute.maxPayloadKg.toLocaleString('en-US')} kg</strong><small>${provenRoute.provenFlights} manual proof · ${provenRoute.automatedSorties} automated sorties · ${Math.round(provenRoute.fuelBurnKg)} kg fuel/sortie</small></div>`
              : `<div class="km-fr-proven-info"><span class="km-fr-badge is-unproven">UNPROVEN CORRIDOR</span><small>Fly this leg manually once with cargo (takeoff, cruise, safe landing) to unlock automated sorties.</small></div>`}
            ${destMilestone ? `<div class="km-fr-dest-milestone"><span>${escapeHtml(destMilestone.milestone.name)}</span><b>${destMilestone.deliveredKg.toLocaleString('en-US')} / ${destMilestone.milestone.requiredCargoKg.toLocaleString('en-US')} kg</b></div>` : ''}
          </div>
          <div class="km-fr-actions">
            <button type="button" class="km-fr-btn is-primary" data-action="fly-route"${canFly ? '' : ` disabled title="${escapeHtml(flyDisabledReason)}"`}>Fly Route Manually (Prove It Once)</button>
            ${onProveRoute ? `<button type="button" class="km-fr-btn is-secondary" data-action="prove-route"${canProve ? '' : ` disabled title="${escapeHtml(proveDisabledReason)}"`}>Log Proving Flight</button>` : ''}
            <button type="button" class="km-fr-btn is-auto" data-action="dispatch-sortie" ${canDispatch ? '' : 'disabled'}>Dispatch Automated Cargo Sortie${provenRoute ? ` (${provenRoute.maxPayloadKg.toLocaleString('en-US')} kg)` : ''}</button>
          </div>
        </aside>
      </div>

      <section class="km-fr-panel km-fr-milestones-panel" aria-label="Outpost strategic milestones">
        <div class="km-fr-milestones-head"><h2>Outpost Strategic Milestones</h2><p>Deliver cargo via proven corridors to bring all 5 frontier outposts online.</p></div>
        <div class="km-fr-milestones-grid">${milestones.map(m => renderMilestoneCard(m, destinationId)).join('')}</div>
      </section>
    </div>`;
  };

  const handleInteraction = (target: EventTarget | null, event: Event) => {
    if (!target || typeof (target as Element).closest !== 'function') return;
    const el = (target as Element).closest(INTERACTIVE_SEL);
    if (!el) return;

    const navIdx = el.getAttribute('data-nav-idx');
    if (navIdx !== null) {
      event.preventDefault();
      const dest = NAV_DESTINATIONS[Number(navIdx)];
      if (dest) onNavigate(dest.route.scene, dest.route);
      return;
    }
    if (el.hasAttribute('disabled')) return;

    const modeAttr = el.getAttribute('data-pick-mode');
    if (modeAttr === 'origin' || modeAttr === 'destination') {
      pickMode = modeAttr;
      render();
      return;
    }

    const action = el.getAttribute('data-action');
    if (action === 'swap-route') {
      [originId, destinationId] = [destinationId, originId];
      customOriginPinned = true;
      render();
      return;
    }
    if (action === 'fly-route' && originId !== destinationId && getFrontierAirfield(originId).role === 'hub') {
      onFlyRoute(computeRouteLeg(originId, destinationId));
      return;
    }
    if (action === 'prove-route' && onProveRoute && originId !== destinationId) {
      const { aircraftSpec } = getState();
      if (!evaluateAirfieldFit(aircraftSpec, originId).feasible || !evaluateAirfieldFit(aircraftSpec, destinationId).feasible) return;
      onProveRoute(computeRouteLeg(originId, destinationId));
      render();
      return;
    }
    if (action === 'dispatch-sortie') {
      const current = getState();
      const route = findMatchingProvenRoute(current.frontier.provenRoutes, originId, destinationId, current.aircraftSpec.blueprintId);
      if (!route) return;
      onDispatchSortie(route.id, route.maxPayloadKg, route);
      render();
      return;
    }

    const airfieldAttr = el.getAttribute('data-airfield-id') as FrontierAirfieldId | null;
    if (airfieldAttr) selectAirfield(airfieldAttr, el.hasAttribute('data-milestone-id'));
  };

  container.addEventListener('click', event => handleInteraction(event.target, event), { signal: events.signal });
  container.addEventListener('keydown', event => {
    const key = (event as KeyboardEvent).key;
    if (key !== 'Enter' && key !== ' ') return;
    const target = event.target as Element | null;
    const el = target && typeof target.closest === 'function' ? target.closest(INTERACTIVE_SEL) : null;
    if (!el) return;
    const tag = el.tagName.toUpperCase();
    if (tag === 'BUTTON' || tag === 'A') return;
    event.preventDefault();
    handleInteraction(el, event);
  }, { signal: events.signal });

  render();
  root.append(container);

  return {
    refresh() { render(); },
    selectRoute(nextOriginId: FrontierAirfieldId, nextDestinationId: FrontierAirfieldId) {
      getFrontierAirfield(nextOriginId);
      getFrontierAirfield(nextDestinationId);
      originId = nextOriginId;
      destinationId = nextDestinationId;
      customOriginPinned = true;
      render();
    },
    getSelectedRoute() { return { originId, destinationId }; },
    dispose() {
      if (disposed) return;
      disposed = true;
      events.abort();
      container.remove();
    },
  };
}
