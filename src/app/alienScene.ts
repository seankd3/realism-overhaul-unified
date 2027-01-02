import { Euler, Group, Quaternion, Vector3 } from 'three/webgpu';
import { formatSceneRoute, type SceneId } from '../contracts/scenes.ts';
import type { SimSnapshot } from '../contracts/sim.ts';
import type { AtmosphereSample } from '../contracts/world.ts';
import { alienAtmosphereAt, alienElevationM, getAlienWorldSpec, type AlienWorldId } from '../data/alienWorlds.ts';
import { XPLANE_0, XPLANE_JET_ENGINE } from '../data/craft.ts';
import { CINDER_DESCENT_ENGINE, CINDER_LANDER_1 } from '../data/lunarCraft.ts';
import { buildVesselMesh, type VesselMesh } from '../hardware/vesselBuilder.ts';
import {
  AlienFlightSim, evaluateAlienAircraftSuitability,
  type AlienAircraftSuitability, type AlienFlightSnapshot,
} from '../sim/alienFlight.ts';
import { createAlienSurfaceScene, type AlienSurfaceScene } from '../world/alienSurface.ts';
import { ExhaustPlume } from '../world/plume.ts';
import { adaptPlumeWebGL } from '../world/webgl.ts';
import type { MountedScene, SceneMountContext } from './scenes.ts';
import { navigate, routeForScene } from './sessionHost.ts';
import { createStageOrbitCamera, disposeOwnedTree } from './stageUtils.ts';
import './alienScene.css';

const ENU_TO_VIEW = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -Math.PI / 2);
const RUNWAY_EAST = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI / 2);
const UP_AXIS = new Vector3(0, 1, 0);
const KESTREL_HOP_PROP_FRACTION = 0.35;

const NAV_ITEMS: readonly { readonly label: string; readonly scene: SceneId }[] = [
  { label: 'Space Center', scene: 'spacecenter' },
  { label: 'Reentry', scene: 'reentry' },
  { label: 'Recovery', scene: 'recovery' },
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
  runFlightDemo(): AlienFlightSnapshot;
  getFlightSnapshot(): AlienFlightSnapshot;
  getSuitability(): AlienAircraftSuitability;
  resetFlight(): AlienFlightSnapshot;
}

const setText = (el: HTMLElement, text: string) => { if (el.textContent !== text) el.textContent = text; };
const setData = (el: HTMLElement, key: string, value: string) => { if (el.dataset[key] !== value) el.dataset[key] = value; };

export function mountAlienScene(ctx: SceneMountContext): MountedScene {
  const { route, root, canvas, scene, camera, getSession } = ctx;
  let worldId: AlienWorldId = route.world ?? 'veridis';
  let surface: AlienSurfaceScene | null = null;
  let activeVessel: VesselMesh | null = null;
  let activePlume: ExhaustPlume | null = null;
  let updatePlumeWebGL: ((clockSec: number) => void) | undefined;
  let groundOffsetM = 0;
  let siteElevationM = 0;
  let atmo: AtmosphereSample = alienAtmosphereAt(worldId, 0);
  let sim!: AlienFlightSim;
  let flightSnap!: AlienFlightSnapshot;
  let suitability!: AlienAircraftSuitability;
  let jetSuitability!: AlienAircraftSuitability;
  let demoCruiseActive = false;
  let disposed = false;

  const craftFrame = new Group();
  craftFrame.name = 'AlienSurfaceCraftFrame';
  scene.add(craftFrame);

  const prevCameraFar = camera.far;
  camera.far = 70_000;
  camera.updateProjectionMatrix();

  const targetPos = new Vector3();
  const thrustDir = new Vector3();
  const tiltQuat = new Quaternion();
  const planeEuler = new Euler(0, 0, 0, 'YXZ');
  const plumeProxy = { thrustN: 0, ispS: 0, simTimeSec: 0 };
  const events = new AbortController();
  const sig = { signal: events.signal };
  const orbit = createStageOrbitCamera(canvas, camera, {
    initial: CAMERA_PRESETS[worldId],
    minElevation: -0.05, maxElevation: 1.15, minDistance: 10, maxDistance: 120,
    minYAt: (x, z) => alienElevationM(worldId, x, -z) + 1.5,
  });

  const hud = document.createElement('section');
  hud.className = 'km-alien';
  hud.setAttribute('aria-label', 'Uncharted Alien Worlds Atmospheric Survey');
  const navHtml = NAV_ITEMS.map(({ label, scene: target }) => {
    const href = formatSceneRoute(routeForScene(target, route, getSession()));
    return `<a href="${href}" data-alien-nav="${target}"${target === 'alien' ? ' aria-current="page"' : ''}>${label}</a>`;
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
      <div class="km-alien-suitability" data-alien="suit-box" data-tone="good">
        <span class="km-alien-suit-badge" data-alien="suit-badge"></span>
        <p class="km-alien-suit-detail" data-alien="suit-detail"></p>
      </div>
      <div class="km-alien-flight-btns">
        <button type="button" class="km-alien-btn-fly" data-alien-action="demo" data-alien="demo-btn">Fly Takeoff &amp; Climb</button>
        <button type="button" data-alien-action="reset">Reset to Surface</button>
      </div>
      <p class="km-alien-flight-status" data-alien="flight-status"></p>
    </aside>
    <footer class="km-alien-panel km-alien-bottom" aria-label="Live atmospheric telemetry">
      <dl class="km-alien-telemetry">
        <div class="km-alien-cell"><dt>Gravity</dt><dd data-alien="gravity">—</dd></div>
        <div class="km-alien-cell"><dt>Pressure</dt><dd data-alien="pressure">—</dd></div>
        <div class="km-alien-cell"><dt>Air Density</dt><dd data-alien="density">—</dd></div>
        <div class="km-alien-cell"><dt>AGL / Elev</dt><dd data-alien="elev">—</dd></div>
        <div class="km-alien-cell"><dt>Airspeed</dt><dd data-alien="speed">—</dd></div>
        <div class="km-alien-cell"><dt>Phase</dt><dd data-alien="phase">—</dd></div>
      </dl>
      <span class="km-alien-hint">Drag to Orbit · Scroll to Zoom</span>
    </footer>`;
  root.append(hud);

  const qEl = (k: string) => hud.querySelector<HTMLElement>(`[data-alien="${k}"]`)!;
  const els = {
    badge: qEl('world-badge'), title: qEl('world-title'), summary: qEl('summary'), craft: qEl('craft'),
    suitBox: qEl('suit-box'), suitBadge: qEl('suit-badge'), suitDetail: qEl('suit-detail'),
    demoBtn: qEl('demo-btn'), flightStatus: qEl('flight-status'), gravity: qEl('gravity'),
    pressure: qEl('pressure'), density: qEl('density'), elev: qEl('elev'), speed: qEl('speed'), phase: qEl('phase'),
  };
  const worldBtns = Array.from(hud.querySelectorAll<HTMLButtonElement>('[data-alien-world]'));

  const disposePlume = () => {
    if (!activePlume) return;
    activePlume.removeFromParent();
    activePlume.geometry.dispose();
    activePlume.material.dispose();
    activePlume = null;
    updatePlumeWebGL = undefined;
  };

  const applyCraftTransform = (dtSec: number) => {
    const s = flightSnap;
    const isPlane = worldId === 'veridis';
    if (activeVessel && isPlane) activeVessel.setGearDeployment(s.onGround ? 1 : 0);
    if (isPlane) {
      planeEuler.set(s.onGround ? 0 : -s.pitchRad, Math.PI - s.headingRad, s.onGround ? 0 : s.bankRad, 'YXZ');
      craftFrame.quaternion.setFromEuler(planeEuler);
    } else if (s.onGround) {
      craftFrame.quaternion.copy(ENU_TO_VIEW);
    } else {
      const cp = Math.cos(s.pitchRad);
      thrustDir.set(Math.sin(s.headingRad) * cp, Math.sin(s.pitchRad), -Math.cos(s.headingRad) * cp).normalize();
      tiltQuat.setFromUnitVectors(UP_AXIS, thrustDir);
      craftFrame.quaternion.copy(tiltQuat).multiply(ENU_TO_VIEW);
    }

    const groundY = alienElevationM(worldId, s.eastM, s.northM);
    craftFrame.position.set(s.eastM, groundY + s.aglM + groundOffsetM, -s.northM);
    atmo = alienAtmosphereAt(worldId, s.altitudeM);

    const engineCutoff = s.phase === 'landed' || (s.phase === 'ground' && s.throttle <= 0);
    const activeThrustN = engineCutoff ? 0 : s.thrustN;
    const activeThrottle = engineCutoff ? 0 : s.throttle;
    if (activePlume) {
      plumeProxy.thrustN = activeThrustN;
      plumeProxy.ispS = s.ispS;
      plumeProxy.simTimeSec = s.simTimeSec;
      activePlume.update(plumeProxy as unknown as SimSnapshot, atmo.pressurePa);
      updatePlumeWebGL?.(s.simTimeSec);
    }
    activeVessel?.setEngineVisual(activeThrustN > 0 ? activeThrottle : 0, activeThrottle * 0.65);

    targetPos.set(craftFrame.position.x, craftFrame.position.y + 1.4, craftFrame.position.z);
    orbit.update(dtSec, targetPos);
    surface?.update(camera.position, dtSec);
  };

  const syncHud = () => {
    const spec = getAlienWorldSpec(worldId);
    const datumBar = spec.body.seaLevelPressurePa / 101_325;
    const siteBar = atmo.pressurePa / 101_325;
    setText(els.badge, `${spec.body.name.toUpperCase()} · ${datumBar.toFixed(worldId === 'kestrel' ? 2 : 1)} BAR`);
    setText(els.title, `${spec.body.name} Surface Survey`);
    setText(els.summary, spec.compositionSummary);
    setText(els.craft, worldId === 'veridis' ? `Deployed: ${XPLANE_0.name}` : `Deployed: ${CINDER_LANDER_1.name}`);

    if (worldId === 'veridis') {
      const rollPct = Math.round(suitability.takeoffRollRatioToEarth * 100);
      setData(els.suitBox, 'tone', suitability.flightCapable ? 'good' : 'warn');
      setText(els.suitBadge, `JET CAPABLE · Takeoff roll ${rollPct}% Earth (< 55%)`);
      setText(els.suitDetail, `Stall ${suitability.stallSpeedMS.toFixed(1)} m/s · Roll ${Math.round(suitability.takeoffRollM)} m · TWR ${suitability.hoverTwr.toFixed(2)}`);
      setText(els.demoBtn, 'Fly Takeoff & Climb');
    } else {
      const jetLabel = jetSuitability.flameoutReason === 'no-oxidizer' ? 'JET FLAMEOUT (NO O2)' : 'JET BLOCKED';
      setData(els.suitBox, 'tone', 'warn');
      setText(els.suitBadge, `${jetLabel} · ROCKET HOP READY`);
      setText(els.suitDetail, `Rocket Hover TWR ${suitability.hoverTwr.toFixed(2)} (${Math.round(KESTREL_HOP_PROP_FRACTION * 100)}% hop fuel) · Sound ${Math.round(suitability.speedOfSoundMS)} m/s`);
      setText(els.demoBtn, 'Run Canyon Rocket Hop');
    }

    const s = flightSnap;
    const statusText = s.phase === 'airborne'
      ? `AIRBORNE · AGL ${Math.round(s.aglM)} m · M ${s.mach.toFixed(2)} · Roll ${Math.round(s.takeoffRollM ?? 0)} m`
      : s.phase === 'landed'
        ? `TOUCHDOWN · |Vz| ${Math.abs(s.touchdownVerticalSpeedMS ?? 0).toFixed(2)} m/s · Apex ${Math.round(s.maxAglM)} m · Dist ${Math.round(Math.hypot(s.eastM, s.northM))} m`
        : `SURFACE STANDBY · Elev ${Math.round(s.groundElevationM)} m · Clearance 0.00 m`;
    setText(els.flightStatus, statusText);
    setText(els.gravity, `${spec.surfaceGravityMS2.toFixed(2)} m/s²`);
    setText(els.pressure, `${siteBar.toFixed(worldId === 'kestrel' ? 3 : 2)} bar`);
    setText(els.density, `${atmo.densityKgM3.toFixed(3)} kg/m³`);
    setText(els.elev, `${Math.round(s.aglM)} m / ${Math.round(s.groundElevationM)} m`);
    setText(els.speed, `${s.airspeedMS.toFixed(1)} m/s`);
    setText(els.phase, s.phase.toUpperCase());
    setData(els.phase, 'phase', s.phase);
    for (const btn of worldBtns) {
      const pressed = String(btn.dataset.alienWorld === worldId);
      if (btn.getAttribute('aria-pressed') !== pressed) btn.setAttribute('aria-pressed', pressed);
    }
  };

  const mountWorld = (nextWorld: AlienWorldId) => {
    disposePlume();
    surface?.dispose();
    surface = null;
    disposeOwnedTree(craftFrame);
    craftFrame.clear();
    activeVessel = null;
    demoCruiseActive = false;

    worldId = nextWorld;
    surface = createAlienSurfaceScene(scene, worldId);
    const isVeridis = worldId === 'veridis';
    const bp = isVeridis ? XPLANE_0 : CINDER_LANDER_1;
    const propFraction = isVeridis ? 1 : KESTREL_HOP_PROP_FRACTION;

    craftFrame.position.set(0, 0, 0);
    const vessel = buildVesselMesh(bp);
    if (isVeridis) { vessel.setGearDeployment(1); craftFrame.quaternion.copy(RUNWAY_EAST); }
    else craftFrame.quaternion.copy(ENU_TO_VIEW);
    craftFrame.add(vessel);
    activeVessel = vessel;
    groundOffsetM = Math.max(0, -vessel.minimumWorldY());

    const engine = isVeridis ? XPLANE_JET_ENGINE : CINDER_DESCENT_ENGINE;
    const plume = new ExhaustPlume(engine);
    updatePlumeWebGL = ctx.backend === 'webgl' ? adaptPlumeWebGL(plume, engine.kind) : undefined;
    vessel.plumeAnchor.add(plume);
    activePlume = plume;

    siteElevationM = alienElevationM(worldId, 0, 0);
    suitability = evaluateAlienAircraftSuitability(worldId, bp, siteElevationM, propFraction);
    jetSuitability = isVeridis ? suitability : evaluateAlienAircraftSuitability(worldId, XPLANE_0, siteElevationM, 1);
    sim = new AlienFlightSim({ worldId, blueprint: bp, propellantFraction: propFraction });
    flightSnap = sim.getSnapshot();

    orbit.reset(CAMERA_PRESETS[worldId], true);
    applyCraftTransform(0);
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
      } catch { /* ignore history restrictions */ }
    },
    getAtmosphere: () => atmo,
    getSiteElevationM: () => siteElevationM,
    runFlightDemo() {
      sim.reset();
      if (worldId === 'veridis') {
        flightSnap = sim.runTakeoffAndClimb({ throttle: 1.0, targetAglM: 280, climbPitchDeg: 12, bankTurnDeg: -18, maxTimeSec: 45 });
        demoCruiseActive = !flightSnap.onGround;
        orbit.reset({ yaw: 0.92, elevation: 0.16, distance: 32 }, true);
      } else {
        flightSnap = sim.runRocketHop({ targetEastM: 360, targetNorthM: 90, apexAglM: 110, maxTimeSec: 120 });
        demoCruiseActive = false;
        orbit.reset(CAMERA_PRESETS.kestrel, true);
      }
      applyCraftTransform(0);
      syncHud();
      return flightSnap;
    },
    getFlightSnapshot: () => flightSnap,
    getSuitability: () => suitability,
    resetFlight() {
      sim.reset();
      flightSnap = sim.getSnapshot();
      demoCruiseActive = false;
      orbit.reset(CAMERA_PRESETS[worldId], true);
      applyCraftTransform(0);
      syncHud();
      return flightSnap;
    },
  };

  hud.addEventListener('click', e => {
    const target = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-alien-nav], [data-alien-world], [data-alien-action]');
    if (!target) return;
    if (e.detail && target instanceof HTMLElement) target.blur();
    const navScene = target.dataset.alienNav as SceneId | undefined;
    if (navScene) { e.preventDefault(); if (navScene !== 'alien') navigate(routeForScene(navScene, route, getSession())); return; }
    const nextWorld = target.dataset.alienWorld;
    if (nextWorld === 'veridis' || nextWorld === 'kestrel') { workspace.setWorld(nextWorld); return; }
    if (target.dataset.alienAction === 'demo') workspace.runFlightDemo();
    else if (target.dataset.alienAction === 'reset') workspace.resetFlight();
  }, sig);

  mountWorld(worldId);

  return {
    render3d: true,
    workspace,
    update(dtSec: number) {
      if (disposed) return false;
      const stepDt = Math.min(0.05, Math.max(0, dtSec));
      if (demoCruiseActive && worldId === 'veridis' && stepDt > 0 && !flightSnap.onGround) {
        flightSnap = sim.step({ throttle: 0.78, pitchTargetRad: 0.04, bankTargetRad: -0.14 }, stepDt);
      }
      applyCraftTransform(dtSec);
      syncHud();
      return true;
    },
    getSnapshot: () => null,
    getWorkerFrame: () => null,
    minimumClearanceM: () => (activeVessel ? activeVessel.minimumWorldY() - flightSnap.groundElevationM : NaN),
    dispose() {
      if (disposed) return;
      disposed = true;
      events.abort();
      orbit.dispose();
      hud.remove();
      camera.far = prevCameraFar;
      camera.updateProjectionMatrix();
      disposePlume();
      surface?.dispose();
      surface = null;
      disposeOwnedTree(craftFrame);
      activeVessel = null;
      craftFrame.removeFromParent();
      craftFrame.clear();
    },
  };
}
