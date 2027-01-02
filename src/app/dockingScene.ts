import { Color, Vector3 } from 'three/webgpu';
import { formatSceneRoute, type SceneId } from '../contracts/scenes.ts';
import { EARTH_BODY, LAUNCH_SITES } from '../data/worlds.ts';
import {
  createLaunchSiteGroundStations,
  createOccludingBodyFromPack,
  siteToPositionEci,
  solveCommsRoute,
} from '../program/commsNetwork.ts';
import {
  createOrbitalDockingSim,
  type AvionicsTier,
  type DockingMode,
  type DockingPilotInput,
  type DockingSnapshot,
  type OrbitalDockingSim,
} from '../sim/docking.ts';
import { createDockingVisualRig, lvlhToWorld } from '../world/dockingRig.ts';
import type { MountedScene, SceneMountContext } from './scenes.ts';
import { navigate, routeForScene, saveSession } from './sessionHost.ts';
import { createStageOrbitCamera } from './stageUtils.ts';
import './dockingScene.css';

const NAV_ITEMS: readonly { readonly label: string; readonly scene: SceneId }[] = [
  { label: 'Space Center', scene: 'spacecenter' },
  { label: 'Ops Globe', scene: 'ops' },
  { label: 'Orbital Docking', scene: 'docking' },
  { label: 'Reentry', scene: 'reentry' },
];

const INITIAL_CAMERA = { yaw: -2.45, elevation: 0.22, distance: 26 } as const;

export interface DockingWorkspaceHandle {
  readonly scene: 'docking';
  getSnapshot(): DockingSnapshot;
  setMode(mode: DockingMode): DockingMode;
  stepAutoDock(): DockingSnapshot;
  reset(): DockingSnapshot;
}

function formatCaptureLabel(state: DockingSnapshot['captureState']): string {
  switch (state) {
    case 'hard-docked': return 'HARD DOCKED';
    case 'soft-capture': return 'SOFT CAPTURE';
    case 'corridor-aligned': return 'CORRIDOR ALIGNED';
    case 'collision-bounce': return 'COLLISION BOUNCE';
    default: return 'APPROACH';
  }
}

export function mountDockingScene(ctx: SceneMountContext): MountedScene {
  const { route, root, canvas, scene, camera, getSession } = ctx;
  let disposed = false;

  const prevBackground = scene.background;
  scene.background = new Color(0x02050b);
  const prevCameraFar = camera.far;
  camera.far = 12_000;
  camera.updateProjectionMatrix();

  const resolveEffectiveTier = (): AvionicsTier =>
    Math.max(3, getSession().getCapabilities().flightComputerTier) as AvionicsTier;

  const createSim = (): OrbitalDockingSim => createOrbitalDockingSim({
    orbitAltM: 400_000,
    portAxisSign: -1,
    initialPosM: [2.4, -28, -2.2],
    initialVelMS: [0, 0.14, 0],
    initialAttitudeErrDeg: [3.5, -2.5, 1.5],
    corridorLengthM: 120,
    corridorHalfAngleDeg: 12,
    avionicsTier: resolveEffectiveTier(),
    provenManualDockings: getSession().getProvenManualDockings(),
    initialMode: 'radar-corridor',
    allowAutoDockOverride: false,
  });

  let sim = createSim();
  let snap: DockingSnapshot = sim.getSnapshot();
  let recordedCurrentDocking = false;

  const rig = createDockingVisualRig({ corridorLengthM: 120, corridorHalfAngleDeg: 12, portAxisSign: -1 });
  scene.add(rig);

  const chaserWorld = new Vector3();
  const focusPos = new Vector3();
  const lookTarget = new Vector3();
  const events = new AbortController();
  const sig = { signal: events.signal };
  const heldKeys = new Set<string>();
  const orbit = createStageOrbitCamera(canvas, camera, {
    initial: INITIAL_CAMERA,
    minElevation: -1.1,
    maxElevation: 1.2,
    minDistance: 8,
    maxDistance: 140,
  });

  const hud = document.createElement('section');
  hud.className = 'km-dock';
  hud.setAttribute('aria-label', '6-DOF Orbital Rendezvous and Magnetic Docking');
  const navHtml = NAV_ITEMS.map(({ label, scene: target }) => {
    const href = formatSceneRoute(routeForScene(target, route, getSession()));
    return `<a href="${href}" data-dock-nav="${target}"${target === 'docking' ? ' aria-current="page"' : ''}>${label}</a>`;
  }).join('');

  hud.innerHTML = `
    <header class="km-dock-card km-dock-topbar">
      <div class="km-dock-brand">
        <span class="km-dock-tag">6-DOF Orbital Rendezvous &amp; Docking</span>
        <span class="km-dock-badge" data-dock="status-badge" data-state="corridor-aligned">CORRIDOR ALIGNED</span>
      </div>
      <nav class="km-dock-nav" aria-label="Mission navigation">${navHtml}</nav>
    </header>

    <aside class="km-dock-card km-dock-panel" aria-label="Guidance Mode, COAS Optical Reticle and RCS Controls">
      <span class="km-dock-eyebrow">Guidance Mode &amp; COAS Optical Sight</span>
      <div class="km-dock-modes" role="group" aria-label="Docking guidance mode">
        <button type="button" data-dock-mode="manual-optical" aria-pressed="false">Manual Optical (COAS)</button>
        <button type="button" data-dock-mode="radar-corridor" aria-pressed="true">Radar Corridor (Tier 3)</button>
        <button type="button" data-dock-mode="auto-dock" aria-pressed="false">Auto-Dock (Tier 4 + Proven)</button>
      </div>

      <div class="km-dock-coas">
        <svg viewBox="-100 -100 200 200" aria-label="COAS Optical Reticle">
          <circle cx="0" cy="0" r="88" fill="none" stroke="#35556e" stroke-width="1.5" />
          <circle cx="0" cy="0" r="46" fill="none" stroke="#35556e" stroke-width="1" />
          <circle cx="0" cy="0" r="16" fill="none" stroke="#7cefb9" stroke-width="1.5" />
          <line x1="-92" y1="0" x2="92" y2="0" stroke="#457191" stroke-width="1" />
          <line x1="0" y1="-92" x2="0" y2="92" stroke="#457191" stroke-width="1" />
          <g data-dock="reticle-pip" transform="translate(0 0)">
            <circle cx="0" cy="0" r="7" fill="none" stroke="#ffc477" stroke-width="2" />
            <circle cx="0" cy="0" r="2.2" fill="#ffc477" />
          </g>
        </svg>
        <span class="km-dock-coas-caption" data-dock="coas-readout">COAS ALIGN · ATT 0.0°</span>
      </div>

      <p class="km-dock-keys">
        <kbd>I/K</kbd> Radial · <kbd>J/L</kbd> Cross-Track · <kbd>H/N</kbd> V-Bar Fore/Aft
      </p>

      <div class="km-dock-actions">
        <button type="button" class="km-dock-btn-capture" data-dock-action="autodock">Step to Capture</button>
        <button type="button" data-dock-action="reset">Reset</button>
      </div>
    </aside>

    <footer class="km-dock-card km-dock-bottom" aria-label="Docking telemetry">
      <dl class="km-dock-telemetry">
        <div class="km-dock-cell"><dt>RANGE m</dt><dd data-dock="range">28.2</dd></div>
        <div class="km-dock-cell"><dt>CLOSING m/s</dt><dd data-dock="closing">0.14</dd></div>
        <div class="km-dock-cell"><dt>CORRIDOR</dt><dd data-dock="corridor" data-tone="good">ALIGNED</dd></div>
        <div class="km-dock-cell"><dt>MONO kg</dt><dd data-dock="mono">120.0</dd></div>
        <div class="km-dock-cell"><dt>STATUS</dt><dd data-dock="status" data-tone="good">CORRIDOR</dd></div>
        <div class="km-dock-cell"><dt>COMMS</dt><dd data-dock="comms" data-tone="good">LOCAL CREW</dd></div>
      </dl>
    </footer>`;
  root.append(hud);

  const qEl = (k: string) => hud.querySelector<HTMLElement>(`[data-dock="${k}"]`)!;
  const badgeEl = qEl('status-badge'), coasReadoutEl = qEl('coas-readout');
  const rangeEl = qEl('range'), closingEl = qEl('closing'), corridorEl = qEl('corridor');
  const monoEl = qEl('mono'), statusEl = qEl('status'), commsEl = qEl('comms');
  const reticlePipEl = hud.querySelector<Element>('[data-dock="reticle-pip"]');
  const modeBtns = Array.from(hud.querySelectorAll<HTMLButtonElement>('[data-dock-mode]'));
  const aureliaOccluder = createOccludingBodyFromPack('aurelia');

  const sampleCommsLabel = (): string => {
    const exp = getSession().getExploration();
    const stations = createLaunchSiteGroundStations(exp.controlCenterLevel);
    const cape = LAUNCH_SITES.cape;
    const orbitalPos = siteToPositionEci(cape.latDeg, cape.lonDeg, 400_000, EARTH_BODY.radiusM);
    const res = solveCommsRoute({
      vesselId: 'docking-chaser',
      vesselPositionM: orbitalPos,
      vesselAntenna: 'sband-medium',
      isCrewed: false,
      avionicsTier: resolveEffectiveTier(),
      groundStations: stations,
      occluders: [aureliaOccluder],
    });
    if (!res.connected) return 'LOCAL CREW';
    return `${res.routeKind.toUpperCase()} ${Math.round(res.signalStrength * 100)}%`;
  };

  const syncVisuals = (dtSec: number) => {
    rig.update(snap, dtSec);
    lvlhToWorld(snap.relPosM, chaserWorld);
    focusPos.copy(chaserWorld).multiplyScalar(0.5);
    lookTarget.copy(chaserWorld).multiplyScalar(0.35);
    orbit.update(dtSec, focusPos, lookTarget);
  };

  const syncHud = () => {
    const label = formatCaptureLabel(snap.captureState);
    badgeEl.textContent = label;
    badgeEl.dataset.state = snap.captureState;
    rangeEl.textContent = snap.rangeM.toFixed(1);
    closingEl.textContent = snap.axialClosingRateMS.toFixed(2);
    corridorEl.textContent = snap.inCorridor ? `IN (${snap.corridorAngleDeg.toFixed(1)}°)` : `OUT (${snap.corridorAngleDeg.toFixed(1)}°)`;
    corridorEl.dataset.tone = snap.inCorridor ? 'good' : 'warn';
    monoEl.textContent = `${snap.rcsPropellantKg.toFixed(1)} / ${snap.rcsPropellantCapacityKg.toFixed(0)}`;
    statusEl.textContent = label;
    statusEl.dataset.tone = snap.captureState === 'hard-docked' ? 'docked'
      : snap.captureState === 'collision-bounce' ? 'warn' : 'good';
    commsEl.textContent = sampleCommsLabel();

    const px = (snap.reticleX * 76).toFixed(1);
    const py = (-snap.reticleY * 76).toFixed(1);
    reticlePipEl?.setAttribute('transform', `translate(${px} ${py})`);
    coasReadoutEl.textContent = `COAS ${snap.reticleInView ? 'LOCKED' : 'OFF-AXIS'} · ATT ${snap.totalAttitudeErrDeg.toFixed(1)}°`;

    for (const btn of modeBtns) {
      const m = btn.dataset.dockMode as DockingMode;
      btn.setAttribute('aria-pressed', String(snap.mode === m));
      if (m === 'auto-dock') {
        btn.disabled = !snap.autoDockUnlocked;
        btn.title = snap.autoDockUnlocked
          ? 'Automated LVLH glide-slope docking'
          : `Requires Avionics Tier 4 + 1 proven manual docking (proven: ${snap.provenManualDockings})`;
      }
    }
  };

  const readPilotInput = (): DockingPilotInput => ({
    tx: (heldKeys.has('KeyI') ? 1 : 0) - (heldKeys.has('KeyK') ? 1 : 0),
    ty: (heldKeys.has('KeyH') ? 1 : 0) - (heldKeys.has('KeyN') ? 1 : 0),
    tz: (heldKeys.has('KeyL') ? 1 : 0) - (heldKeys.has('KeyJ') ? 1 : 0),
    attitudeDamping: true,
  });

  const recordManualCaptureIfNeeded = (prevState: DockingSnapshot['captureState']) => {
    if (recordedCurrentDocking || prevState === 'hard-docked' || snap.captureState !== 'hard-docked') return;
    recordedCurrentDocking = true;
    if (snap.mode !== 'auto-dock') {
      const active = getSession();
      const proven = active.recordManualDocking();
      saveSession(active);
      sim.setAvionicsProgress(resolveEffectiveTier(), proven, false);
      snap = sim.getSnapshot();
    }
  };

  const workspace: DockingWorkspaceHandle = {
    scene: 'docking',
    getSnapshot: () => snap,
    setMode(mode) {
      const activeMode = sim.setMode(mode);
      snap = sim.getSnapshot();
      syncVisuals(0);
      syncHud();
      return activeMode;
    },
    stepAutoDock() {
      sim.setAvionicsProgress(resolveEffectiveTier(), getSession().getProvenManualDockings(), true);
      snap = sim.runAutoDock(360, 0.01);
      recordedCurrentDocking = snap.captureState === 'hard-docked';
      syncVisuals(0.05);
      syncHud();
      return snap;
    },
    reset() {
      sim = createSim();
      snap = sim.getSnapshot();
      recordedCurrentDocking = false;
      orbit.reset(INITIAL_CAMERA, true);
      syncVisuals(0);
      syncHud();
      return snap;
    },
  };

  hud.addEventListener('click', e => {
    const el = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-dock-nav], [data-dock-mode], [data-dock-action]');
    if (!el) return;
    if (e.detail) el.blur();
    const navScene = el.dataset.dockNav as SceneId | undefined;
    if (navScene) {
      e.preventDefault();
      if (navScene !== 'docking') navigate(routeForScene(navScene, route, getSession()));
      return;
    }
    const mode = el.dataset.dockMode as DockingMode | undefined;
    if (mode) { workspace.setMode(mode); return; }
    if (el.dataset.dockAction === 'autodock') workspace.stepAutoDock();
    else if (el.dataset.dockAction === 'reset') workspace.reset();
  }, sig);

  if (typeof window !== 'undefined') {
    const isRcsKey = (code: string) =>
      code === 'KeyI' || code === 'KeyK' || code === 'KeyJ' || code === 'KeyL' || code === 'KeyH' || code === 'KeyN';
    window.addEventListener('keydown', e => {
      if (e.defaultPrevented || e.metaKey || e.altKey || e.ctrlKey || e.isComposing || !isRcsKey(e.code)) return;
      if (typeof Element !== 'undefined' && e.target instanceof Element && e.target.closest('input, textarea, select, [contenteditable]')) return;
      e.preventDefault();
      heldKeys.add(e.code);
    }, sig);
    window.addEventListener('keyup', e => { heldKeys.delete(e.code); }, sig);
    window.addEventListener('blur', () => { heldKeys.clear(); }, sig);
  }

  syncVisuals(0);
  syncHud();

  return {
    render3d: true,
    workspace,
    update(dtSec: number) {
      if (disposed) return false;
      const stepDt = Math.min(0.05, Math.max(0, dtSec));
      if (stepDt > 0) {
        const prevState = snap.captureState;
        snap = sim.step(stepDt, readPilotInput());
        recordManualCaptureIfNeeded(prevState);
      }
      syncVisuals(dtSec);
      syncHud();
      return true;
    },
    getSnapshot: () => null,
    getWorkerFrame: () => null,
    minimumClearanceM: () => snap.rangeM,
    dispose() {
      if (disposed) return;
      disposed = true;
      heldKeys.clear();
      events.abort();
      orbit.dispose();
      hud.remove();
      camera.far = prevCameraFar;
      camera.updateProjectionMatrix();
      scene.background = prevBackground;
      rig.dispose();
    },
  };
}
