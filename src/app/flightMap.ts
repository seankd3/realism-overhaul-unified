import {
  AmbientLight, Color, DirectionalLight, Group, MathUtils, Vector3,
  type PerspectiveCamera, type Scene,
} from 'three/webgpu';
import type { SimSnapshot } from '../contracts/sim.ts';
import { FRONTIER_AIRFIELD_LIST } from '../data/frontierNetwork.ts';
import { EARTH_BODY } from '../data/worlds.ts';
import {
  createInitialExplorationState,
  getControlCenterCapabilities,
  getDiscoveredAirfields,
  getWorldCoverageFraction,
  type ExplorationFogState,
} from '../program/explorationFog.ts';
import { sampleWorldWeather } from '../program/weatherAndCountdown.ts';
import { createGlobeOverlayRig, type GlobeOverlayRig, type GlobeStormCell } from '../world/globeOverlay.ts';
import { OrbitMapScene } from '../world/orbitMap.ts';
import type { ManeuverEvaluation, ManeuverNodeSpec } from '../sim/maneuverPlanner.ts';
import { ManeuverUi, type ManeuverPresetKind } from './maneuverUi.ts';

export interface KarmanManeuverHook {
  setNode(spec: ManeuverNodeSpec | null): ManeuverEvaluation | null;
  applyPreset(preset: ManeuverPresetKind): ManeuverEvaluation | null;
  getNode(): ManeuverNodeSpec | null;
  getEvaluation(): ManeuverEvaluation | null;
}

declare global {
  interface Window { __karmanManeuver?: KarmanManeuverHook }
}

export interface FlightMapOptions {
  readonly getExploration?: () => ExplorationFogState;
  readonly getProvenRouteIds?: () => readonly string[];
  readonly getEpochSec?: () => number;
}

function formatEta(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '—';
  const total = Math.round(sec);
  const mins = Math.floor(total / 60);
  const rem = total % 60;
  return `T-${mins}:${String(rem).padStart(2, '0')}`;
}

function formatAltKm(altM: number): string {
  if (!Number.isFinite(altM)) return 'ESC';
  return `${(altM / 1000).toFixed(1)} km`;
}

export function formatCoveragePercent(fraction: number): string {
  const pct = Math.max(0, Math.min(100, (Number.isFinite(fraction) ? fraction : 0) * 100));
  if (pct <= 0) return '0.0%';
  if (pct < 0.1) return `${Math.max(0.01, pct).toFixed(2)}%`;
  return `${pct.toFixed(1)}%`;
}

export function buildAureliaStormCells(epochSec: number): readonly GlobeStormCell[] {
  const safeEpoch = Number.isFinite(epochSec) && epochSec >= 0 ? epochSec : 0;
  const cells: GlobeStormCell[] = [];
  for (const field of FRONTIER_AIRFIELD_LIST) {
    const sample = sampleWorldWeather(field.id, safeEpoch);
    if (sample.stormIndex >= 0.55) {
      cells.push({
        id: field.id,
        latDeg: field.latDeg,
        lonDeg: field.lonDeg,
        radiusKm: 180 + Math.round(sample.stormIndex * 240),
        intensity: sample.stormIndex,
      });
    }
  }
  return cells;
}

export class FlightMapController {
  private readonly mapRoot = new Group();
  private readonly orbitMap = new OrbitMapScene();
  private readonly globeOverlay: GlobeOverlayRig = createGlobeOverlayRig();
  private readonly fallbackExploration = createInitialExplorationState();
  private readonly sunLight: DirectionalLight;
  private readonly ambientLight: AmbientLight;
  private readonly mapBackground = new Color(0x04070d);
  private readonly camOffset = new Vector3();
  private readonly overlay = document.createElement('div');
  private readonly bannerLine: HTMLElement;
  private readonly explorationLine: HTMLElement;
  private readonly apBadge: HTMLElement;
  private readonly peBadge: HTMLElement;
  private readonly maneuverUi: ManeuverUi;
  private readonly events = new AbortController();
  private active = false;
  private yaw = -0.18;
  private elevation = 0.46;
  private distance = 18.5;
  private desiredYaw = -0.18;
  private desiredElevation = 0.46;
  private desiredDistance = 18.5;
  private drag?: { pointerId: number; x: number; y: number };
  private readonly previousBackground: Scene['background'];
  private lastBannerText = '';
  private lastExplorationText = '';
  private lastApHtml = '';
  private lastPeHtml = '';
  private lastStormBucket = -1;
  private cachedStormCells: readonly GlobeStormCell[] = [];
  private cachedExploration: ExplorationFogState;
  private cachedProvenRouteIds: readonly string[] = [];
  private sessionSyncAccumSec = 0;
  private lastDistanceSent = -1;

  constructor(
    private readonly scene: Scene,
    private readonly root: HTMLElement,
    private readonly canvas: HTMLElement,
    private readonly options?: FlightMapOptions,
  ) {
    this.previousBackground = scene.background;
    this.mapRoot.name = 'orbital-map-root';
    this.mapRoot.visible = false;

    this.orbitMap.add(this.globeOverlay);

    this.sunLight = new DirectionalLight(0xfff4e0, 2.3);
    this.sunLight.position.set(22, 14, 18);
    this.ambientLight = new AmbientLight(0x527399, 0.75);
    this.mapRoot.add(this.ambientLight, this.sunLight, this.orbitMap);
    scene.add(this.mapRoot);

    this.overlay.className = 'km-map-overlay';
    this.overlay.dataset.active = 'false';
    this.overlay.setAttribute('aria-label', 'Orbital Map View');
    this.overlay.innerHTML = `
      <div class="km-map-banner" data-map="banner">
        <div data-map="orbit">ORBITAL MAP</div>
        <div class="km-map-banner-sub" data-map="exploration"></div>
      </div>
      <div class="km-map-badge" data-marker="apoapsis" hidden></div>
      <div class="km-map-badge" data-marker="periapsis" hidden></div>
    `;
    this.bannerLine = this.overlay.querySelector('[data-map="orbit"]')!;
    this.explorationLine = this.overlay.querySelector('[data-map="exploration"]')!;
    this.apBadge = this.overlay.querySelector('[data-marker="apoapsis"]')!;
    this.peBadge = this.overlay.querySelector('[data-marker="periapsis"]')!;
    this.maneuverUi = new ManeuverUi({
      container: this.overlay,
      onPreviewChange: preview => this.orbitMap.setManeuverPreview(preview),
    });
    root.append(this.overlay);
    if (typeof window !== 'undefined') {
      window.__karmanManeuver = {
        setNode: spec => this.maneuverUi.setNode(spec),
        applyPreset: preset => this.maneuverUi.applyPreset(preset),
        getNode: () => this.maneuverUi.getNode(),
        getEvaluation: () => this.maneuverUi.getEvaluation(),
      };
    }

    const { signal } = this.events;
    canvas.addEventListener('pointerdown', e => {
      if (!this.active || e.button !== 0 || this.drag) return;
      canvas.setPointerCapture?.(e.pointerId);
      this.drag = { pointerId: e.pointerId, x: e.clientX, y: e.clientY };
    }, { signal });
    canvas.addEventListener('pointermove', e => {
      if (!this.active || this.drag?.pointerId !== e.pointerId) return;
      this.desiredYaw -= (e.clientX - this.drag.x) * 0.006;
      this.desiredElevation = MathUtils.clamp(this.desiredElevation + (e.clientY - this.drag.y) * 0.006, -1.42, 1.42);
      this.drag.x = e.clientX;
      this.drag.y = e.clientY;
    }, { signal });
    canvas.addEventListener('lostpointercapture', e => {
      if (this.drag?.pointerId === e.pointerId) this.drag = undefined;
    }, { signal });
    canvas.addEventListener('wheel', e => {
      if (!this.active) return;
      e.preventDefault();
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? canvas.clientHeight : 1;
      const scale = Math.exp(MathUtils.clamp(e.deltaY * unit * 0.001, -1, 1));
      this.desiredDistance = MathUtils.clamp(this.desiredDistance * scale, 8.5, 420);
    }, { signal, passive: false });

    this.cachedExploration = this.fallbackExploration;
    this.syncExplorationOverlay();
  }

  isActive(): boolean {
    return this.active;
  }

  getGlobeOverlay(): GlobeOverlayRig {
    return this.globeOverlay;
  }

  getOrbitMap(): OrbitMapScene {
    return this.orbitMap;
  }

  setManeuverNode(spec: ManeuverNodeSpec | null): ManeuverEvaluation | null {
    return this.maneuverUi.setNode(spec);
  }

  clearManeuverNode(): void {
    this.maneuverUi.clear();
  }

  getManeuverNode(): ManeuverNodeSpec | null {
    return this.maneuverUi.getNode();
  }

  applyManeuverPreset(preset: ManeuverPresetKind): ManeuverEvaluation | null {
    return this.maneuverUi.applyPreset(preset);
  }

  getManeuverEvaluation(): ManeuverEvaluation | null {
    return this.maneuverUi.getEvaluation();
  }

  setActive(next: boolean): void {
    if (this.active === next) return;
    this.active = next;
    this.mapRoot.visible = next;
    this.overlay.dataset.active = String(next);
    this.scene.background = next ? this.mapBackground : this.previousBackground;
    if (next) this.syncExplorationOverlay();
    if (!next && this.drag) {
      if (this.canvas.hasPointerCapture?.(this.drag.pointerId)) {
        this.canvas.releasePointerCapture(this.drag.pointerId);
      }
      this.drag = undefined;
    }
  }

  toggle(): boolean {
    this.setActive(!this.active);
    return this.active;
  }

  private syncExplorationOverlay(): void {
    this.cachedExploration = this.options?.getExploration?.() ?? this.fallbackExploration;
    this.cachedProvenRouteIds = this.options?.getProvenRouteIds?.() ?? [];
    const epochSec = this.options?.getEpochSec?.() ?? 0;
    const stormBucket = Math.floor(Math.max(0, epochSec) / 600);
    if (stormBucket !== this.lastStormBucket) {
      this.lastStormBucket = stormBucket;
      this.cachedStormCells = buildAureliaStormCells(epochSec);
    }
    this.sessionSyncAccumSec = 0;
    this.lastDistanceSent = this.distance;
    this.globeOverlay.update(this.cachedExploration, {
      worldId: 'aurelia',
      provenRouteIds: this.cachedProvenRouteIds,
      stormCells: this.cachedStormCells,
      cameraDistanceUnits: this.distance,
    });
    const caps = getControlCenterCapabilities(this.cachedExploration);
    const covPct = formatCoveragePercent(getWorldCoverageFraction(this.cachedExploration, 'aurelia'));
    const discoveredCount = getDiscoveredAirfields(this.cachedExploration).length;
    const expText = `LV${caps.level} ${caps.label.toUpperCase()} · AURELIA EXPLORED ${covPct} · ${discoveredCount}/${FRONTIER_AIRFIELD_LIST.length} AIRFIELDS`;
    if (expText !== this.lastExplorationText) {
      this.lastExplorationText = expText;
      this.explorationLine.textContent = expText;
    }
  }

  update(snapshot: SimSnapshot | null, dtSec: number, camera: PerspectiveCamera): void {
    if (!this.active) return;
    const response = 1 - Math.exp(-10 * Math.max(0.016, dtSec));
    this.yaw = MathUtils.lerp(this.yaw, this.desiredYaw, response);
    this.elevation = MathUtils.lerp(this.elevation, this.desiredElevation, response);
    this.distance = MathUtils.lerp(this.distance, this.desiredDistance, response);

    this.camOffset.setFromSphericalCoords(
      this.distance,
      Math.PI / 2 - this.elevation,
      this.yaw,
    );
    camera.position.copy(this.camOffset);
    camera.up.set(0, 1, 0);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();

    this.sessionSyncAccumSec += Math.max(0, dtSec);
    if (this.sessionSyncAccumSec >= 0.5) {
      this.syncExplorationOverlay();
    } else if (Math.abs(this.distance - this.lastDistanceSent) > 1e-3) {
      this.lastDistanceSent = this.distance;
      this.globeOverlay.update(this.cachedExploration, {
        worldId: 'aurelia',
        provenRouteIds: this.cachedProvenRouteIds,
        stormCells: this.cachedStormCells,
        cameraDistanceUnits: this.distance,
      });
    }
    if (!snapshot) {
      this.maneuverUi.update(null);
      return;
    }

    this.maneuverUi.update(snapshot);
    const orbit = this.orbitMap.update(
      snapshot.posEciM,
      snapshot.velEciMS,
      EARTH_BODY.muM3S2,
      EARTH_BODY.radiusM,
      camera,
    );
    const incDeg = (orbit.inclinationRad * 180 / Math.PI).toFixed(1);
    const ecc = orbit.eccentricity.toFixed(4);
    const period = Number.isFinite(orbit.periodSec) ? `${(orbit.periodSec / 60).toFixed(1)} min` : 'OPEN';
    const bannerText = `ORBITAL MAP · INC ${incDeg}° · ECC ${ecc} · PERIOD ${period}`;
    if (bannerText !== this.lastBannerText) {
      this.lastBannerText = bannerText;
      this.bannerLine.textContent = bannerText;
    }

    const width = Math.max(1, this.root.clientWidth);
    const height = Math.max(1, this.root.clientHeight);
    const markers = this.orbitMap.getProjectedMarkers(camera, width, height);
    const ap = markers.find(m => m.id === 'apoapsis');
    const pe = markers.find(m => m.id === 'periapsis');

    const showAp = Boolean(ap && ap.visible && !orbit.isHyperbolic);
    const showPe = Boolean(pe && pe.visible);
    let apX = showAp ? MathUtils.clamp(ap!.x, 68, width - 68) : 0;
    let apY = showAp ? MathUtils.clamp(ap!.y, 118, height - 120) : 0;
    let peX = showPe ? MathUtils.clamp(pe!.x, 68, width - 68) : 0;
    let peY = showPe ? MathUtils.clamp(pe!.y, 118, height - 120) : 0;
    if (showAp && showPe && Math.abs(apX - peX) < 140 && Math.abs(apY - peY) < 36) {
      const midY = MathUtils.clamp((apY + peY) * 0.5, 136, height - 140);
      apY = midY - 20;
      peY = midY + 20;
    }

    if (showAp) {
      this.apBadge.hidden = false;
      this.apBadge.style.left = `${apX.toFixed(1)}px`;
      this.apBadge.style.top = `${apY.toFixed(1)}px`;
      const apHtml = `<strong>AP</strong> ${formatAltKm(orbit.apoapsisAltM)}<span>${formatEta(orbit.timeToApoapsisSec)}</span>`;
      if (apHtml !== this.lastApHtml) {
        this.lastApHtml = apHtml;
        this.apBadge.innerHTML = apHtml;
      }
    } else {
      this.apBadge.hidden = true;
    }

    if (showPe) {
      this.peBadge.hidden = false;
      this.peBadge.style.left = `${peX.toFixed(1)}px`;
      this.peBadge.style.top = `${peY.toFixed(1)}px`;
      const peHtml = `<strong>PE</strong> ${formatAltKm(orbit.periapsisAltM)}<span>${formatEta(orbit.timeToPeriapsisSec)}</span>`;
      if (peHtml !== this.lastPeHtml) {
        this.lastPeHtml = peHtml;
        this.peBadge.innerHTML = peHtml;
      }
    } else {
      this.peBadge.hidden = true;
    }
  }

  dispose(): void {
    this.events.abort();
    this.setActive(false);
    this.maneuverUi.clear();
    this.maneuverUi.dispose();
    if (typeof window !== 'undefined' && window.__karmanManeuver) {
      delete window.__karmanManeuver;
    }
    this.globeOverlay.dispose();
    this.orbitMap.dispose();
    this.sunLight.dispose();
    this.ambientLight.dispose();
    this.mapRoot.removeFromParent();
    this.overlay.remove();
  }
}
