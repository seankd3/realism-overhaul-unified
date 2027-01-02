import { Color, MathUtils, Vector3 } from 'three/webgpu';
import { formatSceneRoute, type SceneId } from '../contracts/scenes.ts';
import { PLASMA_BLACKOUT_FLUX_WM2, ReentrySim, type ReentryState } from '../sim/reentry.ts';
import { createReentryStage } from './reentryStage.ts';
import type { MountedScene, SceneMountContext } from './scenes.ts';
import { navigate, routeForScene } from './sessionHost.ts';
import './reentryScene.css';

const NAV_ITEMS: readonly { readonly label: string; readonly scene: SceneId }[] = [
  { label: 'Space Center', scene: 'spacecenter' },
  { label: 'Reentry', scene: 'reentry' },
  { label: 'Cinder Moon', scene: 'lunar' },
  { label: 'Alien Worlds', scene: 'alien' },
];

const BANK_PRESETS: readonly { readonly label: string; readonly deg: number }[] = [
  { label: 'Loft 0°', deg: 0 },
  { label: 'Cross -90°', deg: -90 },
  { label: 'Cross +90°', deg: 90 },
  { label: 'Dive 180°', deg: 180 },
];

export interface ReentryWorkspaceHandle {
  readonly scene: 'reentry';
  stepToPlasma(): ReentryState;
  stepToTouchdown(): ReentryState;
  getSnapshot(): ReentryState;
  setBankAngleDeg(deg: number): void;
  setTimeWarp(warp: 1 | 10 | 50): void;
  reset(): ReentryState;
}

function createReentrySim(bankAngleRad = 0): ReentrySim {
  return new ReentrySim({
    spec: { liftToDrag: 0.35, heatshieldMm: 60 },
    deorbit: { apoapsisAltM: 220_000, periapsisAltM: 45_000 },
    bankAngleRad,
    autoChutes: true,
  });
}

function normalizeDeg(deg: number): number {
  let d = ((deg + 180) % 360 + 360) % 360 - 180;
  if (Math.abs(d + 180) < 1e-6) d = 180;
  return d;
}

export function mountReentryScene(ctx: SceneMountContext): MountedScene {
  const { route, root, canvas, scene, camera, getSession } = ctx;
  let sim = createReentrySim(0);
  let state: ReentryState = sim.getState();
  let bankDeg = 0;
  let timeWarp: 1 | 10 | 50 = 10;
  let disposed = false;

  const prevBackground = scene.background;
  scene.background = new Color(0x03060c);
  const prevCameraFar = camera.far;
  camera.far = 90_000;
  camera.updateProjectionMatrix();

  const stage = createReentryStage();
  scene.add(stage.root);

  const orbit = { yaw: 0.54, elevation: 0.14, distance: 17.5 };
  const desired = { yaw: 0.54, elevation: 0.14, distance: 17.5 };
  const camOffset = new Vector3();
  const events = new AbortController();
  const sig = { signal: events.signal };
  let drag: { pointerId: number; x: number; y: number } | undefined;

  const prevTouchAction = canvas.style.touchAction;
  canvas.style.touchAction = 'none';
  canvas.addEventListener('pointerdown', e => {
    if (e.button !== 0 || drag) return;
    canvas.setPointerCapture?.(e.pointerId);
    drag = { pointerId: e.pointerId, x: e.clientX, y: e.clientY };
  }, sig);
  canvas.addEventListener('pointermove', e => {
    if (drag?.pointerId !== e.pointerId) return;
    desired.yaw -= (e.clientX - drag.x) * 0.005;
    desired.elevation = MathUtils.clamp(desired.elevation + (e.clientY - drag.y) * 0.005, -0.8, 1.2);
    drag.x = e.clientX;
    drag.y = e.clientY;
  }, sig);
  canvas.addEventListener('pointerup', e => { if (drag?.pointerId === e.pointerId) drag = undefined; }, sig);
  canvas.addEventListener('lostpointercapture', e => { if (drag?.pointerId === e.pointerId) drag = undefined; }, sig);
  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    desired.distance = MathUtils.clamp(desired.distance * Math.exp(MathUtils.clamp(e.deltaY * 0.001, -0.6, 0.6)), 8, 52);
  }, { ...sig, passive: false });
  canvas.addEventListener('dblclick', () => { desired.yaw = 0.54; desired.elevation = 0.14; desired.distance = 17.5; }, sig);

  const hud = document.createElement('section');
  hud.className = 'km-reentry';
  hud.setAttribute('aria-label', 'Orbital Reentry and Recovery Telemetry');
  const navHtml = NAV_ITEMS.map(({ label, scene: target }) => {
    const href = formatSceneRoute(routeForScene(target, route, getSession()));
    const current = target === 'reentry' ? ' aria-current="page"' : '';
    return `<a href="${href}" data-reentry-nav="${target}"${current}>${label}</a>`;
  }).join('');
  const bankHtml = BANK_PRESETS.map(({ label, deg }) =>
    `<button type="button" data-reentry-bank="${deg}" aria-pressed="${deg === 0}">${label}</button>`,
  ).join('');

  hud.innerHTML = `
    <header class="km-reentry-panel km-reentry-topbar">
      <div class="km-reentry-brand">
        <span class="km-reentry-tag">Orbital Reentry · Recovery</span>
        <span class="km-reentry-sub">220 km → 45 km Pe · L/D 0.35 · 60 mm TPS</span>
      </div>
      <span class="km-reentry-blackout" data-reentry="blackout" hidden>COMMS BLACKOUT</span>
      <nav class="km-reentry-nav" aria-label="Mission navigation">${navHtml}</nav>
    </header>

    <aside class="km-reentry-panel km-reentry-bank" aria-label="Lift bank steering">
      <span class="km-reentry-eyebrow">Bank-Angle Corridor Steering (Q / E)</span>
      <h2>Lifting Capsule Roll</h2>
      <div class="km-reentry-bank-btns">${bankHtml}</div>
      <dl class="km-reentry-bank-meta">
        <div><dt>Bank</dt><dd data-reentry="bank">0°</dd></div>
        <div><dt>Cross-Rng</dt><dd data-reentry="cross">0.0 km</dd></div>
        <div><dt>Downrange</dt><dd data-reentry="down">0 km</dd></div>
      </dl>
    </aside>

    <footer class="km-reentry-panel km-reentry-bottom" aria-label="Reentry telemetry and controls">
      <dl class="km-reentry-telemetry">
        <div class="km-reentry-cell"><dt>PHASE</dt><dd data-reentry="phase">ORBIT</dd></div>
        <div class="km-reentry-cell"><dt>ALT km</dt><dd data-reentry="alt">220.0</dd></div>
        <div class="km-reentry-cell"><dt>MACH</dt><dd data-reentry="mach">0.0</dd></div>
        <div class="km-reentry-cell"><dt>FLUX MW/m²</dt><dd data-reentry="flux">0.00</dd></div>
        <div class="km-reentry-cell"><dt>SHIELD mm</dt><dd data-reentry="shield">60.0</dd></div>
        <div class="km-reentry-cell"><dt>LOAD g</dt><dd data-reentry="gload">0.00</dd></div>
        <div class="km-reentry-cell"><dt>CHUTE</dt><dd data-reentry="chute">STOWED</dd></div>
      </dl>
      <div class="km-reentry-controls">
        <button type="button" data-reentry-warp="1" aria-pressed="false">1x</button>
        <button type="button" data-reentry-warp="10" aria-pressed="true">10x</button>
        <button type="button" data-reentry-warp="50" aria-pressed="false">50x</button>
        <button type="button" data-reentry-action="plasma">Step to Plasma</button>
        <button type="button" data-reentry-action="touchdown">Step to Splashdown</button>
        <button type="button" data-reentry-action="reset">Reset</button>
      </div>
    </footer>`;
  root.append(hud);

  const qEl = (k: string) => hud.querySelector<HTMLElement>(`[data-reentry="${k}"]`)!;
  const phaseEl = qEl('phase');
  const altEl = qEl('alt');
  const machEl = qEl('mach');
  const fluxEl = qEl('flux');
  const shieldEl = qEl('shield');
  const gEl = qEl('gload');
  const chuteEl = qEl('chute');
  const blackoutEl = qEl('blackout');
  const bankValEl = qEl('bank');
  const crossEl = qEl('cross');
  const downEl = qEl('down');
  const warpBtns = Array.from(hud.querySelectorAll<HTMLButtonElement>('[data-reentry-warp]'));
  const bankBtns = Array.from(hud.querySelectorAll<HTMLButtonElement>('[data-reentry-bank]'));

  const syncControlUi = () => {
    for (const btn of warpBtns) btn.setAttribute('aria-pressed', String(Number(btn.dataset.reentryWarp) === timeWarp));
    for (const btn of bankBtns) btn.setAttribute('aria-pressed', String(Math.abs(Number(btn.dataset.reentryBank) - bankDeg) < 1));
  };

  const syncHud = () => {
    phaseEl.textContent = state.phase.toUpperCase();
    phaseEl.dataset.phase = state.phase;
    altEl.textContent = (state.altitudeM / 1000).toFixed(1);
    machEl.textContent = state.mach.toFixed(1);
    fluxEl.textContent = (state.heatFluxWM2 / 1_000_000).toFixed(2);
    shieldEl.textContent = state.heatshieldRemainingMm.toFixed(1);
    gEl.textContent = state.gLoad.toFixed(2);
    chuteEl.textContent = state.chuteState.toUpperCase();
    blackoutEl.hidden = !(state.commsBlackout || state.heatFluxWM2 > PLASMA_BLACKOUT_FLUX_WM2);
    bankValEl.textContent = `${Math.round(bankDeg)}°`;
    crossEl.textContent = `${(state.crossRangeM / 1000).toFixed(1)} km`;
    downEl.textContent = `${Math.round(state.downrangeM / 1000)} km`;
  };

  const syncVisuals = (dtSec: number) => {
    const chuteBlend = stage.update(state, dtSec);
    const response = dtSec > 0 ? 1 - Math.exp(-7 * dtSec) : 1;
    orbit.yaw = MathUtils.lerp(orbit.yaw, desired.yaw, response);
    orbit.elevation = MathUtils.lerp(orbit.elevation, desired.elevation, response);
    orbit.distance = MathUtils.lerp(orbit.distance, desired.distance, response);
    camOffset.setFromSphericalCoords(orbit.distance, Math.PI / 2 - orbit.elevation, orbit.yaw);
    camera.position.copy(camOffset);
    camera.up.set(0, 1, 0);
    camera.lookAt(0, chuteBlend * 2.5, 0);
  };

  const setBankAngleDeg = (deg: number) => {
    bankDeg = normalizeDeg(deg);
    sim.setBankAngle(MathUtils.degToRad(bankDeg));
    state = sim.getState();
    syncControlUi();
    syncVisuals(0);
    syncHud();
  };

  const workspace: ReentryWorkspaceHandle = {
    scene: 'reentry',
    stepToPlasma() {
      if (state.outcome !== 'active' || state.altitudeM < 50_000 || (state.hadCommsBlackout && !state.commsBlackout)) {
        sim = createReentrySim(MathUtils.degToRad(bankDeg));
        state = sim.getState();
      }
      let prevFlux = state.heatFluxWM2;
      for (let i = 0; i < 4_500 && state.outcome === 'active'; i++) {
        state = sim.step(1);
        if (state.commsBlackout && (state.heatFluxWM2 >= 1_450_000 || (state.peakHeatFluxWM2 >= 1_000_000 && state.heatFluxWM2 < prevFlux))) {
          break;
        }
        prevFlux = state.heatFluxWM2;
      }
      timeWarp = 1;
      syncControlUi();
      syncVisuals(0.05);
      syncHud();
      return state;
    },
    stepToTouchdown() {
      if (state.outcome === 'active') state = sim.runUntilComplete(4_500);
      syncVisuals(0.05);
      syncHud();
      return state;
    },
    getSnapshot: () => state,
    setBankAngleDeg,
    setTimeWarp(warp) {
      timeWarp = warp;
      syncControlUi();
    },
    reset() {
      sim = createReentrySim(MathUtils.degToRad(bankDeg));
      state = sim.getState();
      timeWarp = 10;
      syncControlUi();
      syncVisuals(0);
      syncHud();
      return state;
    },
  };

  hud.addEventListener('click', e => {
    const target = (e.target as HTMLElement | null)?.closest<HTMLElement>(
      '[data-reentry-nav], [data-reentry-bank], [data-reentry-warp], [data-reentry-action]',
    );
    if (!target) return;
    if (e.detail && target instanceof HTMLElement) target.blur();
    const navScene = target.dataset.reentryNav as SceneId | undefined;
    if (navScene) {
      e.preventDefault();
      if (navScene !== 'reentry') navigate(routeForScene(navScene, route, getSession()));
      return;
    }
    if (target.dataset.reentryBank !== undefined) {
      setBankAngleDeg(Number(target.dataset.reentryBank));
      return;
    }
    const warpVal = target.dataset.reentryWarp;
    if (warpVal === '1' || warpVal === '10' || warpVal === '50') {
      workspace.setTimeWarp(Number(warpVal) as 1 | 10 | 50);
      return;
    }
    if (target.dataset.reentryAction === 'plasma') workspace.stepToPlasma();
    else if (target.dataset.reentryAction === 'touchdown') workspace.stepToTouchdown();
    else if (target.dataset.reentryAction === 'reset') workspace.reset();
  }, sig);

  if (typeof window !== 'undefined') {
    window.addEventListener('keydown', e => {
      if (e.defaultPrevented || e.metaKey || e.altKey || e.ctrlKey || e.isComposing) return;
      if (typeof Element !== 'undefined' && e.target instanceof Element && e.target.closest('input, textarea, select, [contenteditable], button, summary, a')) return;
      if (e.code === 'KeyQ') { e.preventDefault(); setBankAngleDeg(bankDeg - 15); }
      else if (e.code === 'KeyE') { e.preventDefault(); setBankAngleDeg(bankDeg + 15); }
    }, sig);
  }

  syncControlUi();
  syncVisuals(0);
  syncHud();

  return {
    render3d: true,
    workspace,
    update(dtSec: number) {
      if (disposed) return false;
      const stepDt = Math.min(0.05, Math.max(0, dtSec)) * timeWarp;
      if (stepDt > 0 && state.outcome === 'active') state = sim.step(stepDt);
      syncVisuals(dtSec);
      syncHud();
      return true;
    },
    getSnapshot: () => null,
    getWorkerFrame: () => null,
    minimumClearanceM: () => state.altitudeM,
    dispose() {
      if (disposed) return;
      disposed = true;
      events.abort();
      canvas.style.touchAction = prevTouchAction;
      hud.remove();
      camera.far = prevCameraFar;
      camera.updateProjectionMatrix();
      scene.background = prevBackground;
      stage.dispose();
    },
  };
}
