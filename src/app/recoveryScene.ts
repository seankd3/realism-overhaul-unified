import { Color, Vector3 } from 'three/webgpu';
import { formatSceneRoute, type SceneId } from '../contracts/scenes.ts';
import {
  BoosterRecoverySim, DEFAULT_BOOSTER_HARDWARE, deriveBoosterCapabilities, evaluateRefurbishment,
  type BoosterCapabilities, type BoosterHardwareConfig, type BoosterRecoveryState,
  type RecoveryMode, type RefurbishmentReport,
} from '../sim/boosterRecovery.ts';
import { createRecoveryStage } from './recoveryStage.ts';
import type { MountedScene, SceneMountContext } from './scenes.ts';
import { navigate, routeForScene } from './sessionHost.ts';
import { createStageOrbitCamera } from './stageUtils.ts';
import './recoveryScene.css';

const NAV_ITEMS: readonly { readonly label: string; readonly scene: SceneId }[] = [
  { label: 'Space Center', scene: 'spacecenter' },
  { label: 'Reentry', scene: 'reentry' },
  { label: 'Recovery', scene: 'recovery' },
  { label: 'Alien Worlds', scene: 'alien' },
];

const INITIAL_CAMERA = { yaw: 0.66, elevation: 0.22, distance: 66 } as const;

export interface RecoveryWorkspaceHandle {
  readonly scene: 'recovery';
  setMode(mode: RecoveryMode): BoosterRecoveryState;
  setHardware(patch: Partial<BoosterHardwareConfig>): BoosterCapabilities;
  stepToTouchdown(): BoosterRecoveryState;
  reset(): BoosterRecoveryState;
  getSnapshot(): BoosterRecoveryState;
  getRefurbishment(): RefurbishmentReport;
  getCapabilities(): BoosterCapabilities;
}

const setText = (el: HTMLElement, text: string) => { if (el.textContent !== text) el.textContent = text; };
const setData = (el: HTMLElement, key: string, value: string) => { if (el.dataset[key] !== value) el.dataset[key] = value; };
const setPressed = (btn: HTMLButtonElement, pressed: boolean) => {
  const val = String(pressed);
  if (btn.getAttribute('aria-pressed') !== val) btn.setAttribute('aria-pressed', val);
};
const landingFuelForMode = (mode: RecoveryMode) => (mode === 'chute-splashdown' ? 0 : mode === 'rtls-pad' ? 42_000 : 16_000);

function formatOutcome(outcome: BoosterRecoveryState['outcome']): string {
  switch (outcome) {
    case 'recovered-barge': return 'BARGE RECOVERED';
    case 'recovered-pad': return 'PAD RECOVERED';
    case 'recovered-ocean': return 'OCEAN SPLASHDOWN';
    case 'impact-destroyed': return 'IMPACT LOST';
    default: return 'IN FLIGHT';
  }
}

export function mountRecoveryScene(ctx: SceneMountContext): MountedScene {
  const { route, root, canvas, scene, camera, getSession } = ctx;
  let mode: RecoveryMode = 'barge-propulsive';
  let hardware: BoosterHardwareConfig = {
    ...DEFAULT_BOOSTER_HARDWARE,
    engineMinThrottle: 0.12,
    engineRestarts: 3,
    hasGridFins: true,
    hasRadarAltimeter: true,
    gpsSatCount: 4,
    hasChutes: false,
  };
  let capabilities: BoosterCapabilities = deriveBoosterCapabilities(hardware);
  let timeWarp: 1 | 10 = 10;
  let disposed = false;

  const buildSim = () => new BoosterRecoverySim({
    mode,
    hardware: { ...hardware, hasChutes: mode === 'chute-splashdown' ? true : hardware.hasChutes },
    landingPropellantKg: landingFuelForMode(mode),
  });

  let sim = buildSim();
  let state: BoosterRecoveryState = sim.getState();
  let refurbishment: RefurbishmentReport = evaluateRefurbishment(state);

  const prevBackground = scene.background;
  scene.background = new Color(0x0b1626);
  const prevCameraFar = camera.far;
  camera.far = 60_000;
  camera.updateProjectionMatrix();

  const stage = createRecoveryStage();
  scene.add(stage.root);

  const focusPos = new Vector3();
  const lookTarget = new Vector3();
  const events = new AbortController();
  const sig = { signal: events.signal };
  const orbit = createStageOrbitCamera(canvas, camera, {
    initial: INITIAL_CAMERA,
    minElevation: 0.03,
    maxElevation: 1.25,
    minDistance: 24,
    maxDistance: 240,
    minYAt: () => 2.5,
  });

  const hud = document.createElement('section');
  hud.className = 'km-rec';
  hud.setAttribute('aria-label', 'Multi-Era Booster Recovery and Propulsive Hoverslam');
  const navHtml = NAV_ITEMS.map(({ label, scene: target }) => {
    const href = formatSceneRoute(routeForScene(target, route, getSession()));
    return `<a href="${href}" data-rec-nav="${target}"${target === 'recovery' ? ' aria-current="page"' : ''}>${label}</a>`;
  }).join('');

  hud.innerHTML = `
    <header class="km-rec-panel km-rec-topbar">
      <div class="km-rec-brand">
        <span class="km-rec-tag">Stage 1 Booster Recovery · Multi-Era</span>
        <span class="km-rec-sub" data-rec="mode-badge">BARGE PROPULSIVE · 35 m DECK</span>
      </div>
      <nav class="km-rec-nav" aria-label="Mission navigation">${navHtml}</nav>
    </header>

    <aside class="km-rec-panel km-rec-card" aria-label="Booster Recovery Engineering">
      <span class="km-rec-eyebrow">Emergent Recovery Envelope · Ruling 21</span>
      <h2>Recovery Mode &amp; Hardware</h2>

      <div class="km-rec-modes" role="group" aria-label="Recovery Mode">
        <button type="button" data-rec-mode="chute-splashdown" aria-pressed="false">Chute Splashdown</button>
        <button type="button" data-rec-mode="barge-propulsive" aria-pressed="true">Barge Propulsive</button>
        <button type="button" data-rec-mode="rtls-pad" aria-pressed="false">RTLS Pad</button>
      </div>

      <div class="km-rec-hw-grid">
        <button type="button" data-rec-hw="injector" aria-pressed="true">Injector: Pintle 12%</button>
        <button type="button" data-rec-hw="restarts" aria-pressed="true">Restarts: TEA-TEB 3</button>
        <button type="button" data-rec-hw="gps" aria-pressed="true">GPS: 4 Sats</button>
        <button type="button" data-rec-hw="radar" aria-pressed="true">Radar Alt: ON</button>
      </div>

      <dl class="km-rec-caps">
        <div><dt>Nav Error</dt><dd data-rec="cap-nav">4 m</dd></div>
        <div><dt>Hover / Slam</dt><dd data-rec="cap-hover">CAN HOVER</dd></div>
        <div><dt>Restarts</dt><dd data-rec="cap-restart">3 BURNS</dd></div>
      </dl>

      <div class="km-rec-actions">
        <button type="button" data-rec-warp="1" aria-pressed="false">1x</button>
        <button type="button" data-rec-warp="10" aria-pressed="true">10x</button>
        <button type="button" class="km-rec-btn-land" data-rec-action="touchdown">Step to Touchdown</button>
        <button type="button" data-rec-action="reset">Reset</button>
      </div>
    </aside>

    <footer class="km-rec-panel km-rec-bottom" aria-label="Booster telemetry and refurbishment report">
      <dl class="km-rec-telemetry">
        <div class="km-rec-cell"><dt>PHASE</dt><dd data-rec="phase">COAST</dd></div>
        <div class="km-rec-cell"><dt>ALT km</dt><dd data-rec="alt">58.0</dd></div>
        <div class="km-rec-cell"><dt>VEL m/s</dt><dd data-rec="vel">1826</dd></div>
        <div class="km-rec-cell"><dt>PROP %</dt><dd data-rec="prop">100%</dd></div>
        <div class="km-rec-cell"><dt>OUTCOME</dt><dd data-rec="outcome">IN FLIGHT</dd></div>
      </dl>
      <dl class="km-rec-refurb" aria-label="Refurbishment report">
        <div class="km-rec-cell"><dt>SAVINGS %</dt><dd data-rec="savings">—</dd></div>
        <div class="km-rec-cell"><dt>TURNAROUND</dt><dd data-rec="turnaround">—</dd></div>
        <div class="km-rec-cell"><dt>AUTO-RECOVERY</dt><dd data-rec="auto-qual">PENDING</dd></div>
      </dl>
    </footer>`;
  root.append(hud);

  const qEl = (k: string) => hud.querySelector<HTMLElement>(`[data-rec="${k}"]`)!;
  const els = {
    modeBadge: qEl('mode-badge'), capNav: qEl('cap-nav'), capHover: qEl('cap-hover'), capRestart: qEl('cap-restart'),
    phase: qEl('phase'), alt: qEl('alt'), vel: qEl('vel'), prop: qEl('prop'), outcome: qEl('outcome'),
    savings: qEl('savings'), turnaround: qEl('turnaround'), autoQual: qEl('auto-qual'),
  };

  const modeBtns = Array.from(hud.querySelectorAll<HTMLButtonElement>('[data-rec-mode]'));
  const warpBtns = Array.from(hud.querySelectorAll<HTMLButtonElement>('[data-rec-warp]'));
  const hwBtns = new Map<string, HTMLButtonElement>(
    Array.from(hud.querySelectorAll<HTMLButtonElement>('[data-rec-hw]')).map(b => [b.dataset.recHw!, b]),
  );

  const syncVisuals = (dtSec: number) => {
    stage.update(state, hardware, dtSec);
    const { x: bx, y: by, z: bz } = stage.boosterRoot.position;
    focusPos.set(bx * 0.65, Math.max(12, by + 11), bz * 0.65);
    lookTarget.set(bx * 0.75, Math.max(9, by + 10), bz * 0.75);
    orbit.update(dtSec, focusPos, lookTarget);
  };

  const syncHud = () => {
    const modeLabel = mode === 'barge-propulsive' ? 'BARGE PROPULSIVE · 35 m DECK'
      : mode === 'rtls-pad' ? 'CAPE RTLS PAD · 50 m RADIUS' : 'CHUTE SPLASHDOWN · OCEAN RECOVERY';
    setText(els.modeBadge, modeLabel);
    for (const btn of modeBtns) setPressed(btn, btn.dataset.recMode === mode);
    for (const btn of warpBtns) setPressed(btn, Number(btn.dataset.recWarp) === timeWarp);

    const hwStates: readonly [string, boolean, string][] = [
      ['injector', hardware.engineMinThrottle <= 0.25, hardware.engineMinThrottle <= 0.25 ? 'Injector: Pintle 12%' : 'Injector: Fixed 80%'],
      ['restarts', hardware.engineRestarts >= 1, hardware.engineRestarts >= 1 ? `Restarts: TEA-TEB ${hardware.engineRestarts}` : 'Restarts: Ground 0'],
      ['gps', hardware.gpsSatCount >= 3, hardware.gpsSatCount >= 3 ? `GPS: ${hardware.gpsSatCount} Sats` : 'GPS: 0 Sats'],
      ['radar', hardware.hasRadarAltimeter, hardware.hasRadarAltimeter ? 'Radar Alt: ON' : 'Radar Alt: OFF'],
    ];
    for (const [k, on, label] of hwStates) {
      const btn = hwBtns.get(k);
      if (btn) { setPressed(btn, on); setText(btn, label); }
    }

    setText(els.capNav, `±${capabilities.navPositionErrorM} m`);
    setData(els.capNav, 'tone', capabilities.navPositionErrorM <= 35 ? 'good' : 'warn');
    setText(els.capHover, capabilities.canHover ? 'CAN HOVER' : 'HOVERSLAM');
    setData(els.capHover, 'tone', capabilities.canHover ? 'good' : 'warn');
    setText(els.capRestart, capabilities.canRestart ? `${capabilities.maxBurns} BURNS` : 'NONE (0)');
    setData(els.capRestart, 'tone', capabilities.canRestart ? 'good' : 'bad');

    setText(els.phase, state.phase.toUpperCase());
    setData(els.phase, 'phase', state.phase);
    setText(els.alt, (state.altitudeM / 1000).toFixed(2));
    setText(els.vel, (state.outcome === 'active' ? state.speedMS : state.touchdownSpeedMS).toFixed(1));
    setText(els.prop, `${Math.round(state.propellantReserveFraction * 100)}%`);
    setText(els.outcome, formatOutcome(state.outcome));
    setData(els.outcome, 'outcome', state.outcome);

    const finished = state.outcome !== 'active';
    setText(els.savings, finished ? `${refurbishment.hardwareSavingsPercent.toFixed(1)}%` : '—');
    setData(els.savings, 'tone', finished ? (refurbishment.hardwareSavingsPercent >= 70 ? 'good' : refurbishment.recoverable ? 'warn' : 'bad') : '');
    setText(els.turnaround, finished ? (refurbishment.recoverable ? `${refurbishment.turnaroundDays.toFixed(1)} d` : 'LOST') : '—');
    setText(els.autoQual, !finished ? 'PENDING' : refurbishment.qualifiesForAutoRecovery ? 'QUALIFIED' : 'NOT QUALIFIED');
    setData(els.autoQual, 'tone', !finished ? '' : refurbishment.qualifiesForAutoRecovery ? 'good' : 'warn');
  };

  const rebuildAndSync = (resetCam = false) => {
    capabilities = deriveBoosterCapabilities(hardware);
    sim = buildSim();
    state = sim.getState();
    refurbishment = evaluateRefurbishment(state);
    if (resetCam) orbit.reset(INITIAL_CAMERA, true);
    syncVisuals(0);
    syncHud();
  };

  const workspace: RecoveryWorkspaceHandle = {
    scene: 'recovery',
    setMode(nextMode) {
      mode = nextMode;
      if (mode === 'chute-splashdown') hardware = { ...hardware, hasChutes: true };
      rebuildAndSync(true);
      return state;
    },
    setHardware(patch) {
      hardware = { ...hardware, ...patch };
      rebuildAndSync(false);
      return capabilities;
    },
    stepToTouchdown() {
      if (state.outcome === 'active') state = sim.runUntilComplete(1_200);
      refurbishment = evaluateRefurbishment(state);
      syncVisuals(0.05);
      syncHud();
      return state;
    },
    reset() {
      rebuildAndSync(true);
      return state;
    },
    getSnapshot: () => state,
    getRefurbishment: () => refurbishment,
    getCapabilities: () => capabilities,
  };

  hud.addEventListener('click', e => {
    const el = (e.target as HTMLElement | null)?.closest<HTMLElement>(
      '[data-rec-nav], [data-rec-mode], [data-rec-hw], [data-rec-warp], [data-rec-action]',
    );
    if (!el) return;
    if (e.detail) el.blur();
    const navScene = el.dataset.recNav as SceneId | undefined;
    if (navScene) {
      e.preventDefault();
      if (navScene !== 'recovery') navigate(routeForScene(navScene, route, getSession()));
      return;
    }
    const nextMode = el.dataset.recMode as RecoveryMode | undefined;
    if (nextMode) { workspace.setMode(nextMode); return; }
    const hwKey = el.dataset.recHw;
    if (hwKey === 'injector') {
      workspace.setHardware({ engineMinThrottle: hardware.engineMinThrottle <= 0.25 ? 0.8 : 0.12 });
      return;
    }
    if (hwKey === 'restarts') {
      workspace.setHardware({ engineRestarts: hardware.engineRestarts >= 1 ? 0 : 3 });
      return;
    }
    if (hwKey === 'gps') {
      workspace.setHardware({ gpsSatCount: hardware.gpsSatCount >= 3 ? 0 : 4 });
      return;
    }
    if (hwKey === 'radar') {
      workspace.setHardware({ hasRadarAltimeter: !hardware.hasRadarAltimeter });
      return;
    }
    const warpVal = el.dataset.recWarp;
    if (warpVal === '1' || warpVal === '10') {
      timeWarp = Number(warpVal) as 1 | 10;
      syncHud();
      return;
    }
    if (el.dataset.recAction === 'touchdown') workspace.stepToTouchdown();
    else if (el.dataset.recAction === 'reset') workspace.reset();
  }, sig);

  rebuildAndSync(true);

  return {
    render3d: true,
    workspace,
    update(dtSec: number) {
      if (disposed) return false;
      const stepDt = Math.min(0.05, Math.max(0, dtSec)) * timeWarp;
      if (stepDt > 0 && state.outcome === 'active') {
        state = sim.step(stepDt);
        if (state.outcome !== 'active') refurbishment = evaluateRefurbishment(state);
      }
      syncVisuals(dtSec);
      syncHud();
      return true;
    },
    getSnapshot: () => null,
    getWorkerFrame: () => null,
    minimumClearanceM: () => stage.minimumClearanceM(state),
    dispose() {
      if (disposed) return;
      disposed = true;
      events.abort();
      orbit.dispose();
      hud.remove();
      camera.far = prevCameraFar;
      camera.updateProjectionMatrix();
      scene.background = prevBackground;
      stage.dispose();
    },
  };
}
