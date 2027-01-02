import { AmbientLight, Color, DirectionalLight, Group, MeshPhongMaterial, Vector3 } from 'three/webgpu';
import { formatSceneRoute, type SceneId } from '../contracts/scenes.ts';
import { FRONTIER_AIRFIELD_LIST } from '../data/frontierNetwork.ts';
import { DEFAULT_WORLD_PACK_ID, WORLD_PACKS, packBody } from '../data/karmanSystem.ts';
import { EARTH_BODY, LAUNCH_SITES } from '../data/worlds.ts';
import {
  createLaunchSiteGroundStations, createOccludingBodyFromPack, siteToPositionEci, solveCommsRoute,
  type CommsRelayNode, type CommsRouteResult,
} from '../program/commsNetwork.ts';
import {
  computeSeamlessZoomBand, EXPLORATION_WORLD_IDS, getControlCenterCapabilities, getDiscoveredAirfields,
  getWorldCoverageFraction, type ControlCenterLevel, type ExplorationFogState,
  type ExplorationWorldId, type SatelliteRole,
} from '../program/explorationFog.ts';
import type { ControlCenterUpgradeResult } from '../program/session.ts';
import { CONTROL_CENTER_UPGRADE_COSTS } from '../program/sessionWave8.ts';
import {
  evaluateLaunchGoNoGo, forecastWeatherWindow, LaunchCountdownMachine, resolveWeatherIntelTier, sampleWorldWeather,
  type LaunchCountdownState, type LaunchWeatherLimits, type WeatherForecastReport, type WeatherIntelTier, type WorldWeatherSample,
} from '../program/weatherAndCountdown.ts';
import { createGlobeOverlayRig, globeRadiusUnitsForWorld, type GlobeStormCell } from '../world/globeOverlay.ts';
import { OrbitMapScene } from '../world/orbitMap.ts';
import { buildAureliaStormCells, formatCoveragePercent } from './flightMap.ts';
import type { MountedScene, SceneMountContext } from './scenes.ts';
import { navigate, routeForScene, saveSession } from './sessionHost.ts';
import { createStageOrbitCamera } from './stageUtils.ts';
import './opsGlobeScene.css';

const WORLD_STYLES: Readonly<Record<ExplorationWorldId, { readonly label: string; readonly color: number; readonly emissive: number; readonly yaw: number; readonly elevation: number; readonly linkTargetLabel: string }>> = {
  aurelia: { label: 'Aurelia', color: 0x1b4f8a, emissive: 0x071422, yaw: -0.15, elevation: 0.48, linkTargetLabel: 'Aurelia LEO' },
  cinder: { label: 'Cinder', color: 0x7d828c, emissive: 0x181a1f, yaw: 0.42, elevation: 0.34, linkTargetLabel: 'Cinder Relay' },
  veridis: { label: 'Veridis', color: 0x1d6b59, emissive: 0x09241e, yaw: 0.32, elevation: 0.38, linkTargetLabel: 'Veridis Deep-Space' },
  kestrel: { label: 'Kestrel', color: 0xa44d31, emissive: 0x26110a, yaw: -0.42, elevation: 0.32, linkTargetLabel: 'Kestrel Deep-Space' },
};
const DEFAULT_PACK = WORLD_PACKS[DEFAULT_WORLD_PACK_ID];
const AURELIA_ORBIT_M = packBody(DEFAULT_PACK, 'aurelia').orbit!.semiMajorAxisM;
const AURELIA_LEO_ALT_M = 400_000, AURELIA_R_UNITS = globeRadiusUnitsForWorld('aurelia');
const NAV_ITEMS: readonly (readonly [string, SceneId])[] = [
  ['Space Center', 'spacecenter'], ['Ops Globe', 'ops'], ['Orbital Docking', 'docking'], ['Frontier', 'frontier'], ['Reentry', 'reentry'],
];
const SAT_ROLES: readonly SatelliteRole[] = ['mapping', 'weather', 'gps', 'comms'];
const RECON_POINTS: readonly (readonly [number, number])[] = [
  [35.42, -117.06], [27.59, -80.29], [30.30, -81.54], [35.05, -116.08], [26.44, -79.05],
];
const NOMINAL_HOLD_DOWN = { chamberPressureRatio: 0.98, thrustRatio: 0.99, turbopumpNominal: true } as const;

export function worldLinkRangeM(worldId: ExplorationWorldId): number {
  if (worldId === 'aurelia') return AURELIA_LEO_ALT_M;
  const body = packBody(DEFAULT_PACK, worldId);
  return body.parentId === 'aurelia' ? body.orbit!.semiMajorAxisM : Math.abs(body.orbit!.semiMajorAxisM - AURELIA_ORBIT_M);
}

function worldCameraBounds(worldId: ExplorationWorldId) {
  const r = globeRadiusUnitsForWorld(worldId);
  return { minDistance: r * 1.15, maxDistance: r * 14, distance: r * 2.65 };
}

export interface OpsGlobeWorkspaceHandle {
  readonly scene: 'ops';
  getWorldId(): ExplorationWorldId;
  setWorld(worldId: ExplorationWorldId): void;
  getExploration(): ExplorationFogState;
  upgradeControlCenter(targetLevel: ControlCenterLevel): ControlCenterUpgradeResult;
  stepCountdownToLiftoff(): LaunchCountdownState;
  getCountdownState(): LaunchCountdownState;
  getWeatherReport(): WeatherForecastReport;
}

const formatFunds = (amount: number) =>
  amount >= 1_000_000 ? `$${(amount / 1_000_000).toFixed(2)}M` : `$${Math.round(amount / 1_000)}k`;
const formatShear = (v: number | null) => (v === null ? '—' : `${v.toFixed(0)} m/s`);
const formatDelay = (sec: number) => (!Number.isFinite(sec) ? '∞' : sec >= 60 ? `${(sec / 60).toFixed(1)} min` : `${sec.toFixed(2)} s`);

function evaluateOpsComms(worldId: ExplorationWorldId, exploration: ExplorationFogState): CommsRouteResult {
  const cape = LAUNCH_SITES.cape, rangeM = worldLinkRangeM(worldId);
  const relays: CommsRelayNode[] = Array.from({ length: Math.min(4, exploration.satellites.commsSats) }, (_, i) => ({
    id: `ops-relay-${i + 1}`,
    positionM: siteToPositionEci(cape.latDeg + (i - 1) * 14, cape.lonDeg + i * 18, 2_200_000, EARTH_BODY.radiusM),
    antennaClass: 'xband-dish',
    active: true,
  }));
  return solveCommsRoute({
    vesselId: `${worldId}-link`, vesselPositionM: siteToPositionEci(cape.latDeg, cape.lonDeg, rangeM, EARTH_BODY.radiusM),
    vesselAntenna: rangeM > 1e9 ? 'deep-space-ka' : rangeM > 1e7 ? 'xband-dish' : 'sband-medium',
    isCrewed: false, avionicsTier: 4, groundStations: createLaunchSiteGroundStations(exploration.controlCenterLevel),
    relays, occluders: [createOccludingBodyFromPack('aurelia')],
  });
}

function findNextGoWeather(startEpochSec: number, intelTier: WeatherIntelTier, limits?: Partial<LaunchWeatherLimits>): WorldWeatherSample {
  for (let h = 0; h <= 72; h++) {
    const sample = sampleWorldWeather('cape', startEpochSec + h * 3_600);
    if (evaluateLaunchGoNoGo(sample, intelTier, limits).go) return sample;
  }
  return sampleWorldWeather('cape', startEpochSec);
}

function buildCountdownMachine(session: ReturnType<SceneMountContext['getSession']>, weatherReport: WeatherForecastReport): LaunchCountdownMachine {
  const epochSec = session.getProgramState().epochSec;
  return new LaunchCountdownMachine({
    vehicleFamilyId: 'orbiter-1', siteId: 'cape', epochSec, intelTier: weatherReport.intelTier,
    provenLaunchCount: session.getProvenLaunchCount('orbiter-1'), weather: sampleWorldWeather('cape', epochSec),
  });
}

export function mountOpsGlobeScene(ctx: SceneMountContext): MountedScene {
  const { route, root, canvas, scene, camera, getSession } = ctx;
  let worldId: ExplorationWorldId = 'aurelia';
  let satDeployIndex = 0, reconIndex = 0, disposed = false;

  const prevBackground = scene.background, prevCameraFar = camera.far;
  scene.background = new Color(0x040811); camera.far = 600; camera.updateProjectionMatrix();
  const globeRoot = new Group(), orbitMap = new OrbitMapScene(), globeOverlay = createGlobeOverlayRig();
  globeRoot.name = 'ops-globe-root';
  const sunLight = new DirectionalLight(0xfff4e0, 2.4), ambientLight = new AmbientLight(0x527399, 0.8);
  sunLight.position.set(24, 16, 20);
  globeRoot.add(ambientLight, sunLight, orbitMap, globeOverlay);
  scene.add(globeRoot);
  const origin = new Vector3(), events = new AbortController();
  const initBounds = worldCameraBounds('aurelia');
  const orbit = createStageOrbitCamera(canvas, camera, {
    initial: { yaw: WORLD_STYLES.aurelia.yaw, elevation: WORLD_STYLES.aurelia.elevation, distance: initBounds.distance },
    minElevation: -1.35, maxElevation: 1.35, minDistance: initBounds.minDistance, maxDistance: initBounds.maxDistance,
  });

  let cachedExp = getSession().getExploration(), cachedEpochSec = getSession().getProgramState().epochSec;
  let cachedProvenRouteIds: readonly string[] = getSession().getFrontier().provenRoutes.map(r => r.id);
  let cachedProvenCount = getSession().getProvenLaunchCount('orbiter-1');
  let cachedStormCells: readonly GlobeStormCell[] = buildAureliaStormCells(cachedEpochSec);
  let lastCamDist = -1, lastBandText = '', syncAccumSec = 0;

  const sampleCurrentWeatherReport = (exp = cachedExp, epochSec = cachedEpochSec): WeatherForecastReport => {
    const intelTier = resolveWeatherIntelTier({ hasWeatherStation: exp.weatherStationsOnline >= 1, weatherSatCount: exp.satellites.weatherSats });
    return forecastWeatherWindow('cape', epochSec, { intelTier, weatherSatCount: exp.satellites.weatherSats });
  };
  let weatherReport = sampleCurrentWeatherReport(), countdown = buildCountdownMachine(getSession(), weatherReport);

  const hud = document.createElement('section');
  hud.className = 'km-ops';
  hud.setAttribute('aria-label', 'Mission Control Seamless 3D Globe');
  const navHtml = NAV_ITEMS.map(([label, target]) =>
    `<a href="${formatSceneRoute(routeForScene(target, route, getSession()))}" data-ops-nav="${target}"${target === 'ops' ? ' aria-current="page"' : ''}>${label}</a>`,
  ).join('');
  const launchPadHref = formatSceneRoute({ scene: 'flight', site: 'cape', craft: 'orbiter-1', time: route.time, autostart: false });

  hud.innerHTML = `
    <header class="km-ops-panel km-ops-topbar">
      <div class="km-ops-brand">
        <span class="km-ops-tag">Mission Control · Seamless 3D Globe</span>
        <span class="km-ops-pill" data-ops="band">AURELIA · ORBITAL</span>
        <span class="km-ops-funds" data-ops="funds">$5.00M</span>
      </div>
      <nav class="km-ops-nav" aria-label="Mission navigation">${navHtml}</nav>
    </header>
    <aside class="km-ops-panel km-ops-deck" aria-label="Exploration, Weather and RO Comms">
      <div class="km-ops-worlds" role="group" aria-label="Target world">
        ${EXPLORATION_WORLD_IDS.map(id => `<button type="button" data-ops-world="${id}" aria-pressed="${id === 'aurelia'}">${WORLD_STYLES[id].label}</button>`).join('')}
      </div>
      <section class="km-ops-card">
        <div class="km-ops-eyebrow"><span>Exploration &amp; Control Center</span><span data-ops="cc-level">LV 1</span></div>
        <dl class="km-ops-kv">
          <div><dt>Coverage</dt><dd data-ops="coverage">0.0%</dd></div>
          <div><dt>Airfields</dt><dd data-ops="airfields">2 / ${FRONTIER_AIRFIELD_LIST.length}</dd></div>
        </dl>
        <div class="km-ops-sats" data-ops="sats">MAP 0 · WX 0 · GPS 0 · COM 0</div>
        <div class="km-ops-btn-row">
          <button type="button" class="km-ops-btn-primary" data-ops-action="upgrade">Upgrade Lv 2 ($120k)</button>
          <button type="button" data-ops-action="deploy-sat">Deploy Scan Sat</button>
          <button type="button" data-ops-action="recon">Recon Sweep</button>
        </div>
      </section>
      <section class="km-ops-card">
        <div class="km-ops-eyebrow"><span>Cape Living Weather &amp; RO Comms</span><span data-ops="wx-tier">WINDSOCK</span></div>
        <dl class="km-ops-kv">
          <div><dt>Surface / X-Wind</dt><dd data-ops="wx-wind">—</dd></div>
          <div><dt>Condition / Green</dt><dd data-ops="wx-cond">—</dd></div>
        </dl>
        <div class="km-ops-shear" data-ops="wx-shear">10k <b>—</b> · 20k <b>—</b> · 35k <b>—</b></div>
        <div class="km-ops-comms" data-ops="comms" data-tone="ok">—</div>
      </section>
    </aside>
    <footer class="km-ops-panel km-ops-bottom" aria-label="Launch Director Countdown">
      <div class="km-ops-cd-meta">
        <div class="km-ops-cd-cell"><span>Director Phase</span><strong data-ops="cd-phase">IDLE</strong></div>
        <div class="km-ops-cd-cell"><span>Clock</span><strong data-ops="cd-clock">T-10.0s</strong></div>
        <div class="km-ops-cd-cell"><span>Hold-Down</span><strong data-ops="cd-hold">STANDBY</strong></div>
        <span class="km-ops-go" data-ops="cd-go" data-go="true">WX GO</span>
      </div>
      <div class="km-ops-cd-actions">
        <button type="button" data-ops-cd="rollout">Rollout</button>
        <button type="button" data-ops-cd="propellant">Load Prop</button>
        <button type="button" class="km-ops-btn-primary" data-ops-cd="start">Start T-10s</button>
        <button type="button" data-ops-cd="quick" disabled>Quick Launch</button>
        <button type="button" data-ops-cd="reset">Reset</button>
        <a class="km-ops-launch-link" href="${launchPadHref}">Launch to Pad →</a>
      </div>
    </footer>`;
  root.append(hud);

  const qEl = (k: string) => hud.querySelector<HTMLElement>(`[data-ops="${k}"]`)!;
  const bandEl = qEl('band'), fundsEl = qEl('funds'), ccLevelEl = qEl('cc-level');
  const covEl = qEl('coverage'), airfieldsEl = qEl('airfields'), satsEl = qEl('sats');
  const wxTierEl = qEl('wx-tier'), wxWindEl = qEl('wx-wind'), wxCondEl = qEl('wx-cond');
  const wxShearEl = qEl('wx-shear'), commsEl = qEl('comms');
  const cdPhaseEl = qEl('cd-phase'), cdClockEl = qEl('cd-clock'), cdHoldEl = qEl('cd-hold'), cdGoEl = qEl('cd-go');
  const upgradeBtn = hud.querySelector<HTMLButtonElement>('[data-ops-action="upgrade"]')!;
  const quickBtn = hud.querySelector<HTMLButtonElement>('[data-ops-cd="quick"]')!;
  const worldBtns = Array.from(hud.querySelectorAll<HTMLButtonElement>('[data-ops-world]'));

  const updateCameraBandAndOverlay = (force = false) => {
    const camDist = camera.position.length();
    if (!force && Math.abs(camDist - lastCamDist) <= 1e-3) return;
    lastCamDist = camDist;
    globeOverlay.update(cachedExp, {
      worldId, provenRouteIds: cachedProvenRouteIds,
      stormCells: worldId === 'aurelia' ? cachedStormCells : [], cameraDistanceUnits: camDist,
    });
    const nextBand = `${WORLD_STYLES[worldId].label.toUpperCase()} · ${computeSeamlessZoomBand(camDist, globeRadiusUnitsForWorld(worldId)).band.toUpperCase()} BAND`;
    if (nextBand !== lastBandText) { lastBandText = nextBand; bandEl.textContent = nextBand; }
  };

  const syncGlobeVisuals = () => {
    const radiusUnits = globeRadiusUnitsForWorld(worldId), style = WORLD_STYLES[worldId];
    orbitMap.scale.setScalar(radiusUnits / AURELIA_R_UNITS);
    const mat = orbitMap.planet.material as MeshPhongMaterial;
    mat.color.setHex(style.color); mat.emissive.setHex(style.emissive);
    const orbitR = EARTH_BODY.radiusM + 220_000, orbitV = Math.sqrt(EARTH_BODY.muM3S2 / orbitR);
    orbitMap.update([orbitR, 0, 0], [0, orbitV * Math.cos(0.49), orbitV * Math.sin(0.49)], EARTH_BODY.muM3S2, EARTH_BODY.radiusM);
    updateCameraBandAndOverlay(true);
  };

  const refreshSessionCache = () => {
    const active = getSession();
    cachedExp = active.getExploration();
    cachedProvenRouteIds = active.getFrontier().provenRoutes.map(r => r.id);
    cachedEpochSec = active.getProgramState().epochSec;
    cachedProvenCount = active.getProvenLaunchCount('orbiter-1');
    cachedStormCells = buildAureliaStormCells(cachedEpochSec);
    weatherReport = sampleCurrentWeatherReport(cachedExp, cachedEpochSec);
    const cd = countdown.state;
    if (cd.phase === 'idle' && (cd.intelTier !== weatherReport.intelTier || cd.provenLaunchCount !== cachedProvenCount || cd.epochSec !== cachedEpochSec)) {
      countdown = buildCountdownMachine(active, weatherReport);
    }
    syncAccumSec = 0;
  };

  const syncHud = () => {
    const active = getSession(), funds = active.getProgramState().funds, exp = cachedExp;
    const caps = getControlCenterCapabilities(exp);

    fundsEl.textContent = formatFunds(funds);
    ccLevelEl.textContent = `LV ${caps.level} · ${caps.label.toUpperCase()}`;
    covEl.textContent = formatCoveragePercent(getWorldCoverageFraction(exp, worldId));
    airfieldsEl.textContent = worldId === 'aurelia' ? `${getDiscoveredAirfields(exp).length} / ${FRONTIER_AIRFIELD_LIST.length}` : 'ORBITAL SCAN';
    satsEl.textContent = `MAP ${exp.satellites.mappingSats} · WX ${exp.satellites.weatherSats} · GPS ${exp.satellites.gpsSats} · COM ${exp.satellites.commsSats}`;
    if (caps.level < 3) {
      const nextLv = (caps.level + 1) as 2 | 3, cost = CONTROL_CENTER_UPGRADE_COSTS[nextLv];
      upgradeBtn.disabled = funds < cost;
      upgradeBtn.textContent = `Upgrade Lv ${nextLv} ($${Math.round(cost / 1_000)}k)`;
    } else {
      upgradeBtn.disabled = true; upgradeBtn.textContent = 'Control Center Max (Lv 3)';
    }

    const cur = weatherReport.current;
    wxTierEl.textContent = weatherReport.intelTier.replace('-', ' ').toUpperCase();
    wxWindEl.textContent = `${cur.surfaceWindMS.toFixed(1)} / ${Math.abs(cur.crosswindMS).toFixed(1)} m/s`;
    wxCondEl.textContent = `${cur.stormIntensity.toUpperCase()} · ${weatherReport.greenLaunchSlots.length} GREEN`;
    wxShearEl.innerHTML = `10k <b>${formatShear(cur.jetStreamShear.alt10kmMS)}</b> · 20k <b>${formatShear(cur.jetStreamShear.alt20kmMS)}</b> · 35k <b>${formatShear(cur.jetStreamShear.alt35kmMS)}</b>`;

    const comms = evaluateOpsComms(worldId, exp), targetLabel = WORLD_STYLES[worldId].linkTargetLabel;
    if (comms.connected) {
      commsEl.textContent = `${targetLabel}: ${comms.routeKind.toUpperCase()} · ${Math.round(comms.totalDistanceM / 1_000).toLocaleString()} km · ${formatDelay(comms.oneWayDelaySec)}`;
      commsEl.dataset.tone = comms.oneWayDelaySec > 10 ? 'delayed' : 'ok';
    } else {
      commsEl.textContent = `${targetLabel}: ${comms.reason.toUpperCase()}`; commsEl.dataset.tone = 'lost';
    }

    const cd = countdown.state;
    cdPhaseEl.textContent = cd.phase.toUpperCase().replace(/-/g, ' ');
    cdClockEl.textContent = cd.phase === 'liftoff' ? 'T+0.0s' : `T-${cd.tMinusSec.toFixed(1)}s`;
    cdHoldEl.textContent = cd.clampsReleased ? 'CLAMPS FREE' : cd.enginesIgnited ? 'IGNITION CHECK' : cd.holdDownChecksPassed ? 'GO' : 'STANDBY';
    cdGoEl.dataset.go = String(cd.goNoGo.go);
    cdGoEl.textContent = cd.goNoGo.go ? 'WX GO' : `HOLD (${cd.goNoGo.knownHolds.length})`;
    quickBtn.disabled = !cd.quickLaunchUnlocked;
    quickBtn.title = cd.quickLaunchUnlocked ? 'Quick-Launch unlocked' : 'Ruling 12: Complete 1 proven Orbiter-1 launch to unlock';
    for (const btn of worldBtns) btn.setAttribute('aria-pressed', String(btn.dataset.opsWorld === worldId));
  };

  const selectWorld = (next: ExplorationWorldId) => {
    if (disposed) return;
    worldId = next;
    const style = WORLD_STYLES[next], bounds = worldCameraBounds(next);
    orbit.setBounds(bounds.minDistance, bounds.maxDistance);
    orbit.reset({ yaw: style.yaw, elevation: style.elevation, distance: bounds.distance }, true);
    orbit.update(0, origin);
    refreshSessionCache(); syncGlobeVisuals(); syncHud();
  };

  const workspace: OpsGlobeWorkspaceHandle = {
    scene: 'ops', getWorldId: () => worldId, setWorld: selectWorld, getExploration: () => getSession().getExploration(),
    upgradeControlCenter(targetLevel) {
      const active = getSession(), res = active.upgradeControlCenter(targetLevel);
      if (res.ok) saveSession(active);
      refreshSessionCache(); syncGlobeVisuals(); syncHud(); return res;
    },
    stepCountdownToLiftoff() {
      refreshSessionCache();
      if (countdown.state.phase === 'liftoff' || countdown.state.phase === 'pad-abort') countdown = buildCountdownMachine(getSession(), weatherReport);
      const wx = findNextGoWeather(cachedEpochSec, countdown.state.intelTier, countdown.state.limits);
      if (countdown.state.phase === 'idle') countdown.beginRollout();
      if (countdown.state.phase === 'rollout') countdown.completeRollout();
      if (countdown.state.phase === 'propellant-load') countdown.completePropellantLoad(wx);
      if (countdown.state.phase === 'hold') countdown.resumeFromHold(wx);
      if (countdown.state.phase === 'terminal-chilldown' || countdown.state.phase === 'hold-down-ignition' || countdown.state.phase === 'clamp-release') countdown.tick(12, wx, NOMINAL_HOLD_DOWN);
      syncHud(); return countdown.state;
    },
    getCountdownState: () => { refreshSessionCache(); syncHud(); return countdown.state; },
    getWeatherReport: () => { refreshSessionCache(); syncHud(); return weatherReport; },
  };

  hud.addEventListener('click', e => {
    const el = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-ops-nav], [data-ops-world], [data-ops-action], [data-ops-cd]');
    if (!el) return;
    if (e.detail) el.blur();
    const navScene = el.dataset.opsNav as SceneId | undefined;
    if (navScene) { e.preventDefault(); if (navScene !== 'ops') navigate(routeForScene(navScene, route, getSession())); return; }
    const w = el.dataset.opsWorld as ExplorationWorldId | undefined;
    if (w && w in WORLD_STYLES) { selectWorld(w); return; }
    if (el.dataset.opsAction === 'upgrade') {
      const cur = getSession().getExploration().controlCenterLevel;
      if (cur < 3) workspace.upgradeControlCenter((cur + 1) as ControlCenterLevel);
      return;
    }
    if (el.dataset.opsAction === 'deploy-sat') {
      const active = getSession();
      active.recordSatelliteScan(worldId, 48 + (satDeployIndex % 4) * 11, 640, SAT_ROLES[satDeployIndex % SAT_ROLES.length]!);
      satDeployIndex++; saveSession(active); refreshSessionCache(); syncGlobeVisuals(); syncHud(); return;
    }
    if (el.dataset.opsAction === 'recon') {
      const [lat, lon] = RECON_POINTS[reconIndex % RECON_POINTS.length]!, active = getSession();
      active.revealExplorationByFlight(worldId, lat, lon, 240);
      reconIndex++; saveSession(active); refreshSessionCache(); syncGlobeVisuals(); syncHud(); return;
    }
    const cdAction = el.dataset.opsCd;
    refreshSessionCache();
    if (cdAction === 'rollout') countdown.beginRollout();
    else if (cdAction === 'propellant') countdown.completeRollout();
    else if (cdAction === 'start') {
      const wx = sampleWorldWeather('cape', cachedEpochSec);
      if (countdown.state.phase === 'hold') countdown.resumeFromHold(wx); else countdown.completePropellantLoad(wx);
    } else if (cdAction === 'quick') {
      countdown.fastForward('liftoff', sampleWorldWeather('cape', cachedEpochSec), NOMINAL_HOLD_DOWN);
    } else if (cdAction === 'reset') countdown = buildCountdownMachine(getSession(), weatherReport);
    syncHud();
  }, { signal: events.signal });

  orbit.update(0, origin); refreshSessionCache(); syncGlobeVisuals(); syncHud();

  return {
    render3d: true, workspace,
    update(dtSec: number) {
      if (disposed) return false;
      orbit.update(dtSec, origin);
      const p = countdown.state.phase;
      if (dtSec > 0 && (p === 'terminal-chilldown' || p === 'hold-down-ignition' || p === 'clamp-release')) {
        countdown.tick(Math.min(0.1, dtSec), undefined, NOMINAL_HOLD_DOWN);
        syncHud();
      }
      syncAccumSec += Math.max(0, dtSec);
      if (syncAccumSec >= 0.5 || getSession().getProvenLaunchCount('orbiter-1') !== cachedProvenCount) {
        refreshSessionCache(); updateCameraBandAndOverlay(true); syncHud();
      } else {
        updateCameraBandAndOverlay(false);
      }
      return true;
    },
    getSnapshot: () => null, getWorkerFrame: () => null, minimumClearanceM: () => NaN,
    dispose() {
      if (disposed) return;
      disposed = true; events.abort(); orbit.dispose(); hud.remove();
      camera.far = prevCameraFar; camera.updateProjectionMatrix(); scene.background = prevBackground;
      globeOverlay.dispose(); orbitMap.dispose(); sunLight.dispose(); ambientLight.dispose(); globeRoot.removeFromParent();
    },
  };
}
