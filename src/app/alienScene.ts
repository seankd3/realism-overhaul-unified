import {
  Group, InstancedMesh, Material, MathUtils, Mesh, Quaternion, Vector3,
} from 'three/webgpu';
import { formatSceneRoute, type SceneId } from '../contracts/scenes.ts';
import type { AtmosphereSample } from '../contracts/world.ts';
import {
  alienAtmosphereAt, alienElevationM, getAlienWorldSpec, kestrelElevationM,
  veridisElevationM, type AlienWorldId,
} from '../data/alienWorlds.ts';
import { XPLANE_0 } from '../data/craft.ts';
import { CINDER_LANDER_1 } from '../data/lunarCraft.ts';
import { MATERIAL_IDS } from '../data/materials.ts';
import { getMaterial } from '../hardware/materials.ts';
import { buildVesselMesh } from '../hardware/vesselBuilder.ts';
import { createAlienSurfaceScene, type AlienSurfaceScene } from '../world/alienSurface.ts';
import type { MountedScene, SceneMountContext } from './scenes.ts';
import { navigate, routeForScene } from './sessionHost.ts';
import './alienScene.css';

const ENU_TO_VIEW = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -Math.PI / 2);
const RUNWAY_EAST = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI / 2);

const NAV_ITEMS: readonly { readonly label: string; readonly scene: SceneId }[] = [
  { label: 'Space Center', scene: 'spacecenter' },
  { label: 'Reentry', scene: 'reentry' },
  { label: 'Cinder Moon', scene: 'lunar' },
  { label: 'Alien Worlds', scene: 'alien' },
];

const CAMERA_PRESETS: Readonly<Record<AlienWorldId, { readonly yaw: number; readonly elevation: number; readonly distance: number }>> = {
  veridis: { yaw: 0.72, elevation: 0.14, distance: 25 },
  kestrel: { yaw: 0.36, elevation: 0.11, distance: 23 },
};

export interface AlienWorkspaceHandle {
  readonly scene: 'alien';
  getWorldId(): AlienWorldId;
  setWorld(worldId: AlienWorldId): void;
  getAtmosphere(): AtmosphereSample;
  getSiteElevationM(): number;
}

function sharedMaterialSet(): Set<Material> {
  const set = new Set<Material>();
  for (const id of MATERIAL_IDS) set.add(getMaterial(id));
  return set;
}

function disposeOwnedTree(root: Group, keepMaterials: Set<Material>): void {
  const toDispose = new Set<Material>();
  root.traverse(node => {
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

export function mountAlienScene(ctx: SceneMountContext): MountedScene {
  const { route, root, canvas, scene, camera, getSession } = ctx;
  const sharedMaterials = sharedMaterialSet();
  let worldId: AlienWorldId = route.world ?? 'veridis';
  let surface: AlienSurfaceScene | null = null;
  let craftY = 0;
  let siteElevationM = 0;
  let atmo: AtmosphereSample = alienAtmosphereAt(worldId, 0);
  let disposed = false;

  const craftFrame = new Group();
  craftFrame.name = 'AlienSurfaceCraftFrame';
  scene.add(craftFrame);

  const prevCameraFar = camera.far;
  camera.far = 70_000;
  camera.updateProjectionMatrix();

  const orbit = { ...CAMERA_PRESETS[worldId] };
  const desired = { ...CAMERA_PRESETS[worldId] };
  const targetPos = new Vector3();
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
    desired.elevation = MathUtils.clamp(desired.elevation + (e.clientY - drag.y) * 0.005, -0.05, 1.15);
    drag.x = e.clientX;
    drag.y = e.clientY;
  }, sig);
  canvas.addEventListener('pointerup', e => { if (drag?.pointerId === e.pointerId) drag = undefined; }, sig);
  canvas.addEventListener('lostpointercapture', e => { if (drag?.pointerId === e.pointerId) drag = undefined; }, sig);
  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    desired.distance = MathUtils.clamp(desired.distance * Math.exp(MathUtils.clamp(e.deltaY * 0.001, -0.6, 0.6)), 10, 90);
  }, { ...sig, passive: false });
  canvas.addEventListener('dblclick', () => { Object.assign(desired, CAMERA_PRESETS[worldId]); }, sig);

  const hud = document.createElement('section');
  hud.className = 'km-alien';
  hud.setAttribute('aria-label', 'Uncharted Alien Worlds Atmospheric Survey');
  const navHtml = NAV_ITEMS.map(({ label, scene: target }) => {
    const href = formatSceneRoute(routeForScene(target, route, getSession()));
    const current = target === 'alien' ? ' aria-current="page"' : '';
    return `<a href="${href}" data-alien-nav="${target}"${current}>${label}</a>`;
  }).join('');

  hud.innerHTML = `
    <header class="km-alien-panel km-alien-topbar">
      <div class="km-alien-brand">
        <span class="km-alien-tag">Uncharted Worlds · Surface Survey</span>
        <span class="km-alien-sub" data-alien="world-badge">VERIDIS</span>
      </div>
      <nav class="km-alien-nav" aria-label="Mission navigation">${navHtml}</nav>
    </header>

    <aside class="km-alien-panel km-alien-switcher" aria-label="Alien World Switcher">
      <span class="km-alien-eyebrow">Karman Uncharted System</span>
      <h2 data-alien="world-title">Veridis</h2>
      <div class="km-alien-world-btns">
        <button type="button" data-alien-world="veridis" aria-pressed="true">Veridis · 2.4 bar Jet Sky</button>
        <button type="button" data-alien-world="kestrel" aria-pressed="false">Kestrel · 0.03 bar Rift Canyons</button>
      </div>
      <p class="km-alien-summary" data-alien="summary"></p>
      <p class="km-alien-craft" data-alien="craft"></p>
    </aside>

    <footer class="km-alien-panel km-alien-bottom" aria-label="Live atmospheric telemetry">
      <dl class="km-alien-telemetry">
        <div class="km-alien-cell"><dt>Gravity</dt><dd data-alien="gravity">—</dd></div>
        <div class="km-alien-cell"><dt>Surface Pressure</dt><dd data-alien="pressure">—</dd></div>
        <div class="km-alien-cell"><dt>Air Density</dt><dd data-alien="density">—</dd></div>
        <div class="km-alien-cell"><dt>Temp</dt><dd data-alien="temp">—</dd></div>
        <div class="km-alien-cell"><dt>Sound Speed</dt><dd data-alien="sound">—</dd></div>
        <div class="km-alien-cell"><dt>Site Elev</dt><dd data-alien="elev">—</dd></div>
      </dl>
      <span class="km-alien-hint">Drag to Orbit · Scroll to Zoom</span>
    </footer>`;
  root.append(hud);

  const qEl = (k: string) => hud.querySelector<HTMLElement>(`[data-alien="${k}"]`)!;
  const badgeEl = qEl('world-badge');
  const titleEl = qEl('world-title');
  const summaryEl = qEl('summary');
  const craftEl = qEl('craft');
  const gravityEl = qEl('gravity');
  const pressureEl = qEl('pressure');
  const densityEl = qEl('density');
  const tempEl = qEl('temp');
  const soundEl = qEl('sound');
  const elevEl = qEl('elev');
  const worldBtns = Array.from(hud.querySelectorAll<HTMLButtonElement>('[data-alien-world]'));

  const syncCamera = (dtSec: number) => {
    const response = dtSec > 0 ? 1 - Math.exp(-7 * dtSec) : 1;
    orbit.yaw = MathUtils.lerp(orbit.yaw, desired.yaw, response);
    orbit.elevation = MathUtils.lerp(orbit.elevation, desired.elevation, response);
    orbit.distance = MathUtils.lerp(orbit.distance, desired.distance, response);

    targetPos.set(0, craftY + 1.4, 0);
    camOffset.setFromSphericalCoords(orbit.distance, Math.PI / 2 - orbit.elevation, orbit.yaw);
    camera.position.copy(targetPos).add(camOffset);
    const camGround = alienElevationM(worldId, camera.position.x, -camera.position.z);
    if (camera.position.y < camGround + 1.5) camera.position.y = camGround + 1.5;
    camera.up.set(0, 1, 0);
    camera.lookAt(targetPos);
    surface?.update(camera.position, dtSec);
  };

  const syncHud = () => {
    const spec = getAlienWorldSpec(worldId);
    const datumBar = spec.body.seaLevelPressurePa / 101_325;
    const siteBar = atmo.pressurePa / 101_325;
    badgeEl.textContent = `${spec.body.name.toUpperCase()} · ${datumBar.toFixed(worldId === 'kestrel' ? 2 : 1)} BAR`;
    titleEl.textContent = `${spec.body.name} Surface Survey`;
    summaryEl.textContent = spec.compositionSummary;
    craftEl.textContent = worldId === 'veridis'
      ? `Deployed: ${XPLANE_0.name}`
      : `Deployed: ${CINDER_LANDER_1.name}`;
    gravityEl.textContent = `${spec.surfaceGravityMS2.toFixed(2)} m/s²`;
    pressureEl.textContent = `${siteBar.toFixed(worldId === 'kestrel' ? 3 : 2)} bar`;
    densityEl.textContent = `${atmo.densityKgM3.toFixed(3)} kg/m³`;
    tempEl.textContent = `${Math.round(atmo.temperatureK)} K`;
    soundEl.textContent = `${Math.round(atmo.speedOfSoundMS)} m/s`;
    elevEl.textContent = `${Math.round(siteElevationM)} m`;
    for (const btn of worldBtns) {
      btn.setAttribute('aria-pressed', String(btn.dataset.alienWorld === worldId));
    }
  };

  const mountWorld = (nextWorld: AlienWorldId) => {
    if (surface) {
      surface.dispose();
      surface = null;
    }
    disposeOwnedTree(craftFrame, sharedMaterials);
    craftFrame.clear();

    worldId = nextWorld;
    surface = createAlienSurfaceScene(scene, worldId);

    if (worldId === 'veridis') {
      const vessel = buildVesselMesh(XPLANE_0);
      vessel.setGearDeployment(1);
      craftFrame.add(vessel);
      craftFrame.quaternion.copy(RUNWAY_EAST);
      siteElevationM = veridisElevationM(0, 0);
      craftY = siteElevationM + XPLANE_0.gearHeightM;
    } else {
      const vessel = buildVesselMesh(CINDER_LANDER_1);
      craftFrame.add(vessel);
      craftFrame.quaternion.copy(ENU_TO_VIEW);
      siteElevationM = kestrelElevationM(0, 0);
      craftY = siteElevationM + CINDER_LANDER_1.gearHeightM;
    }
    craftFrame.position.set(0, craftY, 0);
    atmo = alienAtmosphereAt(worldId, siteElevationM);

    Object.assign(orbit, CAMERA_PRESETS[worldId]);
    Object.assign(desired, CAMERA_PRESETS[worldId]);
    syncCamera(0);
    syncHud();
  };

  const workspace: AlienWorkspaceHandle = {
    scene: 'alien',
    getWorldId: () => worldId,
    setWorld(nextWorld) {
      if (disposed || nextWorld === worldId) return;
      mountWorld(nextWorld);
      try {
        if (typeof window !== 'undefined' && window.history?.replaceState) {
          window.history.replaceState(null, '', formatSceneRoute({ ...route, scene: 'alien', world: nextWorld }));
        }
      } catch {
        // Ignore history restriction in non-browser/test environments.
      }
    },
    getAtmosphere: () => atmo,
    getSiteElevationM: () => siteElevationM,
  };

  hud.addEventListener('click', e => {
    const target = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-alien-nav], [data-alien-world]');
    if (!target) return;
    if (e.detail && target instanceof HTMLElement) target.blur();
    const navScene = target.dataset.alienNav as SceneId | undefined;
    if (navScene) {
      e.preventDefault();
      if (navScene !== 'alien') navigate(routeForScene(navScene, route, getSession()));
      return;
    }
    const nextWorld = target.dataset.alienWorld;
    if (nextWorld === 'veridis' || nextWorld === 'kestrel') {
      workspace.setWorld(nextWorld);
    }
  }, sig);

  mountWorld(worldId);

  return {
    render3d: true,
    workspace,
    update(dtSec: number) {
      if (disposed) return false;
      syncCamera(dtSec);
      return true;
    },
    getSnapshot: () => null,
    getWorkerFrame: () => null,
    minimumClearanceM: () => 0,
    dispose() {
      if (disposed) return;
      disposed = true;
      events.abort();
      canvas.style.touchAction = prevTouchAction;
      hud.remove();
      camera.far = prevCameraFar;
      camera.updateProjectionMatrix();
      surface?.dispose();
      surface = null;
      disposeOwnedTree(craftFrame, sharedMaterials);
      craftFrame.removeFromParent();
      craftFrame.clear();
    },
  };
}
