import {
  Group, InstancedMesh, Material, MathUtils, Mesh, Quaternion, Vector3,
} from 'three/webgpu';
import { formatSceneRoute, type SceneId } from '../contracts/scenes.ts';
import {
  CINDER_BODY, CINDER_DESCENT_ENGINE, CINDER_LANDER_1, cinderElevationM, computeLanderDeltaV,
} from '../data/lunarCraft.ts';
import { MATERIAL_IDS } from '../data/materials.ts';
import { getMaterial } from '../hardware/materials.ts';
import { buildVesselMesh } from '../hardware/vesselBuilder.ts';
import {
  LunarDescentSim, planLunarTransfer, type LunarDescentSnapshot, type LunarTransferPlan,
} from '../sim/lunarTransfer.ts';
import { createCinderSurfaceScene } from '../world/cinderSurface.ts';
import { ExhaustPlume } from '../world/plume.ts';
import { adaptPlumeWebGL } from '../world/webgl.ts';
import type { MountedScene, SceneMountContext } from './scenes.ts';
import { navigate, routeForScene } from './sessionHost.ts';
import './lunarScene.css';

const ENU_TO_VIEW = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -Math.PI / 2);
const LOCAL_PATCH_RADIUS_M = 1_450;
const NAV_ITEMS: readonly { readonly label: string; readonly scene: SceneId }[] = [
  { label: 'Space Center', scene: 'spacecenter' },
  { label: 'Frontier', scene: 'frontier' },
  { label: 'VAB', scene: 'vab' },
  { label: 'Contracts', scene: 'contracts' },
  { label: 'Cinder Moon', scene: 'lunar' },
];

export interface LunarWorkspaceHandle {
  readonly scene: 'lunar';
  stepToTouchdown(): LunarDescentSnapshot;
  getSnapshot(): LunarDescentSnapshot;
  setTimeWarp(warp: 1 | 10 | 50): void;
  reset(): LunarDescentSnapshot;
  getTransferPlan(): LunarTransferPlan;
}

function formatAltitude(aglM: number): string {
  if (aglM >= 10_000) return `${(aglM / 1000).toFixed(2)} km`;
  if (aglM >= 1_000) return `${(aglM / 1000).toFixed(2)} km`;
  return `${aglM.toFixed(1)} m`;
}

function sharedMaterialSet(): Set<Material> {
  const set = new Set<Material>();
  for (const id of MATERIAL_IDS) set.add(getMaterial(id));
  return set;
}

function disposeOwnedTree(root: Group, keepMaterials: Set<Material>): void {
  const toDispose = new Set<Material>();
  root.traverse((node) => {
    if (node instanceof InstancedMesh) node.dispose();
    if (node instanceof Mesh) {
      node.geometry.dispose();
      for (const mat of [node.material].flat()) {
        if (mat && !keepMaterials.has(mat)) toDispose.add(mat);
      }
    }
  });
  for (const mat of toDispose) mat.dispose();
}

export function mountLunarScene(ctx: SceneMountContext): MountedScene {
  const { route, root, canvas, scene, camera, getSession } = ctx;
  const sim = new LunarDescentSim({ initialOrbitAltM: 50_000 });
  const transferPlan = planLunarTransfer(200_000, 50_000);
  const landerBudget = computeLanderDeltaV(CINDER_LANDER_1);
  let snapshot: LunarDescentSnapshot = sim.getSnapshot();
  let timeWarp: 1 | 10 | 50 = 10;
  let disposed = false;

  const rootGroup = new Group();
  rootGroup.name = 'CinderLunarLandingRoot';
  const surface = createCinderSurfaceScene();
  const craftFrame = new Group();
  craftFrame.name = 'CinderLanderFrame';
  const vessel = buildVesselMesh(CINDER_LANDER_1);
  craftFrame.add(vessel);
  craftFrame.quaternion.copy(ENU_TO_VIEW);
  const footpadOffsetM = Math.max(0, -vessel.minimumWorldY());

  const plume = new ExhaustPlume(CINDER_DESCENT_ENGINE);
  const updatePlumeWebGL = ctx.backend === 'webgl' ? adaptPlumeWebGL(plume, 'rocket') : undefined;
  vessel.plumeAnchor.add(plume);

  rootGroup.add(surface, surface.sunLight.target, craftFrame);
  scene.add(rootGroup);

  const prevCameraFar = camera.far;
  camera.far = 120_000;
  camera.updateProjectionMatrix();

  const orbit = { yaw: 0.56, elevation: 0.08, distance: 20.5 };
  const desired = { yaw: 0.56, elevation: 0.08, distance: 20.5 };
  const targetPos = new Vector3();
  const camOffset = new Vector3();
  const sunAnchor = new Vector3();
  const events = new AbortController();
  let drag: { pointerId: number; x: number; y: number } | undefined;

  const prevTouchAction = canvas.style.touchAction;
  canvas.style.touchAction = 'none';
  const sig = { signal: events.signal };
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || drag) return;
    canvas.setPointerCapture?.(e.pointerId);
    drag = { pointerId: e.pointerId, x: e.clientX, y: e.clientY };
  }, sig);
  canvas.addEventListener('pointermove', (e) => {
    if (drag?.pointerId !== e.pointerId) return;
    desired.yaw -= (e.clientX - drag.x) * 0.005;
    desired.elevation = MathUtils.clamp(desired.elevation + (e.clientY - drag.y) * 0.005, -0.08, 1.15);
    drag.x = e.clientX;
    drag.y = e.clientY;
  }, sig);
  canvas.addEventListener('pointerup', (e) => {
    if (drag?.pointerId === e.pointerId) drag = undefined;
  }, sig);
  canvas.addEventListener('lostpointercapture', (e) => {
    if (drag?.pointerId === e.pointerId) drag = undefined;
  }, sig);
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const scale = Math.exp(MathUtils.clamp(e.deltaY * 0.001, -0.6, 0.6));
    desired.distance = MathUtils.clamp(desired.distance * scale, 10, 65);
  }, { ...sig, passive: false });
  canvas.addEventListener('dblclick', () => {
    desired.yaw = 0.56;
    desired.elevation = 0.08;
    desired.distance = 20.5;
  }, sig);

  const hud = document.createElement('section');
  hud.className = 'km-lunar';
  hud.setAttribute('aria-label', 'Cinder Moon Powered Landing Telemetry');
  const tliStr = Math.round(transferPlan.tliDeltaVMS).toLocaleString('en-US');
  const loiStr = Math.round(transferPlan.loiDeltaVMS).toLocaleString('en-US');
  const daysStr = transferPlan.transferTimeDays.toFixed(1);
  const navHtml = NAV_ITEMS.map(({ label, scene: target }) => {
    const href = formatSceneRoute(routeForScene(target, route, getSession()));
    const current = target === 'lunar' ? ' aria-current="page"' : '';
    return `<a href="${href}" data-lunar-nav="${target}"${current}>${label}</a>`;
  }).join('');

  hud.innerHTML = `
    <header class="km-lunar-panel km-lunar-topbar">
      <div class="km-lunar-brand">
        <span class="km-lunar-tag">Twin Moon Cinder · Powered Landing</span>
        <span class="km-lunar-sub">${CINDER_LANDER_1.name}</span>
      </div>
      <nav class="km-lunar-nav" aria-label="Mission navigation">${navHtml}</nav>
    </header>

    <aside class="km-lunar-panel km-lunar-brief" aria-label="Trans-Lunar Transfer Brief">
      <span class="km-lunar-eyebrow">Patched-Conic Transfer Brief</span>
      <h2>Aurelia → ${CINDER_BODY.name}</h2>
      <p class="km-lunar-summary" data-lunar="transfer-summary">TLI ${tliStr} m/s | LOI ${loiStr} m/s | ${daysStr} d</p>
      <dl class="km-lunar-brief-grid">
        <div><dt>Parking → LOI</dt><dd>200 km → 50 km</dd></div>
        <div><dt>Phase Angle</dt><dd>${transferPlan.phaseAngleDeg.toFixed(1)}°</dd></div>
        <div><dt>Cinder Gravity</dt><dd>${CINDER_BODY.surfaceGravityMS2.toFixed(2)} m/s²</dd></div>
        <div><dt>Lander Budget</dt><dd>${Math.round(landerBudget.totalDeltaVMS).toLocaleString('en-US')} m/s</dd></div>
      </dl>
    </aside>

    <footer class="km-lunar-panel km-lunar-bottom" aria-label="Descent telemetry and controls">
      <dl class="km-lunar-telemetry">
        <div class="km-lunar-cell"><dt>PHASE</dt><dd data-lunar="phase">ORBIT</dd></div>
        <div class="km-lunar-cell"><dt>ALT AGL</dt><dd data-lunar="agl">50.00 km</dd></div>
        <div class="km-lunar-cell"><dt>VERT m/s</dt><dd data-lunar="vvert">0.0 m/s</dd></div>
        <div class="km-lunar-cell"><dt>HORIZ m/s</dt><dd data-lunar="vhoriz">0.0 m/s</dd></div>
        <div class="km-lunar-cell"><dt>FUEL %</dt><dd data-lunar="fuel">100%</dd></div>
        <div class="km-lunar-cell"><dt>THR %</dt><dd data-lunar="throttle">0%</dd></div>
      </dl>
      <div class="km-lunar-controls">
        <button type="button" data-lunar-warp="1" aria-pressed="false">1x</button>
        <button type="button" data-lunar-warp="10" aria-pressed="true">10x</button>
        <button type="button" data-lunar-warp="50" aria-pressed="false">50x</button>
        <button type="button" data-lunar-action="touchdown">Step to Touchdown</button>
        <button type="button" data-lunar-action="reset">Reset</button>
      </div>
    </footer>`;
  root.append(hud);

  const phaseEl = hud.querySelector<HTMLElement>('[data-lunar="phase"]')!;
  const aglEl = hud.querySelector<HTMLElement>('[data-lunar="agl"]')!;
  const vVertEl = hud.querySelector<HTMLElement>('[data-lunar="vvert"]')!;
  const vHorizEl = hud.querySelector<HTMLElement>('[data-lunar="vhoriz"]')!;
  const fuelEl = hud.querySelector<HTMLElement>('[data-lunar="fuel"]')!;
  const thrEl = hud.querySelector<HTMLElement>('[data-lunar="throttle"]')!;
  const warpBtns = Array.from(hud.querySelectorAll<HTMLButtonElement>('[data-lunar-warp]'));

  const syncWarpUi = () => {
    for (const btn of warpBtns) {
      btn.setAttribute('aria-pressed', String(Number(btn.dataset.lunarWarp) === timeWarp));
    }
  };

  const syncHud = () => {
    phaseEl.textContent = snapshot.descentPhase.toUpperCase();
    phaseEl.dataset.phase = snapshot.descentPhase;
    aglEl.textContent = formatAltitude(snapshot.aglM);
    const vVert = snapshot.descentPhase === 'landed' && snapshot.touchdownVerticalSpeedMS !== null
      ? snapshot.touchdownVerticalSpeedMS
      : snapshot.verticalSpeedMS;
    const vHoriz = snapshot.descentPhase === 'landed' && snapshot.touchdownHorizontalSpeedMS !== null
      ? snapshot.touchdownHorizontalSpeedMS
      : snapshot.horizontalSpeedMS;
    vVertEl.textContent = `${vVert.toFixed(1)} m/s`;
    vHorizEl.textContent = `${vHoriz.toFixed(1)} m/s`;
    const fuelPct = snapshot.propellantCapacityKg > 0
      ? Math.round((snapshot.propellantKg / snapshot.propellantCapacityKg) * 100)
      : 0;
    fuelEl.textContent = `${fuelPct}%`;
    thrEl.textContent = `${Math.round(snapshot.throttle * 100)}%`;
  };

  const syncVisuals = (dtSec: number) => {
    const inPatch = Math.hypot(snapshot.eastM, snapshot.northM) <= LOCAL_PATCH_RADIUS_M;
    const visEast = inPatch ? snapshot.eastM : 0;
    const visNorth = inPatch ? snapshot.northM : 0;
    const groundY = cinderElevationM(visEast, visNorth);
    const visAgl = inPatch ? snapshot.aglM : Math.min(snapshot.aglM, 1_400);
    const landerY = groundY + visAgl + footpadOffsetM;

    craftFrame.position.set(visEast, landerY, -visNorth);
    craftFrame.quaternion.fromArray(snapshot.quatLocalEnu).premultiply(ENU_TO_VIEW);
    surface.update(visEast, visNorth);

    sunAnchor.set(visEast, groundY, -visNorth);
    surface.sunLight.target.position.copy(sunAnchor);
    surface.sunLight.target.updateMatrixWorld();
    surface.sunLight.position.copy(surface.sunDirection).multiplyScalar(320).add(sunAnchor);

    plume.update(snapshot, 0);
    updatePlumeWebGL?.(snapshot.simTimeSec);
    vessel.setEngineVisual(snapshot.thrustN > 0 ? snapshot.throttle : 0, snapshot.throttle * 0.65);

    const response = dtSec > 0 ? 1 - Math.exp(-7 * dtSec) : 1;
    orbit.yaw = MathUtils.lerp(orbit.yaw, desired.yaw, response);
    orbit.elevation = MathUtils.lerp(orbit.elevation, desired.elevation, response);
    orbit.distance = MathUtils.lerp(orbit.distance, desired.distance, response);

    targetPos.set(visEast, landerY + 0.9, -visNorth);
    camOffset.setFromSphericalCoords(orbit.distance, Math.PI / 2 - orbit.elevation, orbit.yaw);
    camera.position.copy(targetPos).add(camOffset);
    const camGround = cinderElevationM(camera.position.x, -camera.position.z);
    if (camera.position.y < camGround + 1.5) camera.position.y = camGround + 1.5;
    camera.lookAt(visEast, landerY + 1.5, -visNorth);
  };

  const workspace: LunarWorkspaceHandle = {
    scene: 'lunar',
    stepToTouchdown() {
      snapshot = sim.runToTouchdown(6_000, 0.01);
      syncVisuals(0);
      syncHud();
      return snapshot;
    },
    getSnapshot: () => snapshot,
    setTimeWarp(warp) {
      timeWarp = warp;
      syncWarpUi();
    },
    reset() {
      sim.reset();
      snapshot = sim.getSnapshot();
      syncVisuals(0);
      syncHud();
      return snapshot;
    },
    getTransferPlan: () => transferPlan,
  };

  hud.addEventListener('click', (e) => {
    const target = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-lunar-nav], [data-lunar-warp], [data-lunar-action]');
    if (!target) return;
    const navScene = target.dataset.lunarNav as SceneId | undefined;
    if (navScene) {
      e.preventDefault();
      if (navScene !== 'lunar') navigate(routeForScene(navScene, route, getSession()));
      return;
    }
    const warpVal = target.dataset.lunarWarp;
    if (warpVal === '1' || warpVal === '10' || warpVal === '50') {
      workspace.setTimeWarp(Number(warpVal) as 1 | 10 | 50);
      return;
    }
    if (target.dataset.lunarAction === 'touchdown') workspace.stepToTouchdown();
    else if (target.dataset.lunarAction === 'reset') workspace.reset();
  }, sig);

  syncWarpUi();
  syncVisuals(0);
  syncHud();

  return {
    render3d: true,
    workspace,
    update(dtSec: number) {
      if (disposed) return false;
      const stepDt = Math.min(0.05, Math.max(0, dtSec)) * timeWarp;
      if (stepDt > 0 && snapshot.descentPhase !== 'landed') {
        snapshot = sim.step(stepDt);
      }
      syncVisuals(dtSec);
      syncHud();
      return true;
    },
    getSnapshot: () => snapshot,
    getWorkerFrame: () => null,
    minimumClearanceM: () => snapshot.aglM,
    dispose() {
      if (disposed) return;
      disposed = true;
      events.abort();
      canvas.style.touchAction = prevTouchAction;
      hud.remove();
      camera.far = prevCameraFar;
      camera.updateProjectionMatrix();
      plume.removeFromParent();
      plume.geometry.dispose();
      plume.material.dispose();
      disposeOwnedTree(craftFrame, sharedMaterialSet());
      surface.dispose();
      rootGroup.removeFromParent();
      rootGroup.clear();
    },
  };
}
