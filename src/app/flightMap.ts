import {
  AmbientLight, Color, DirectionalLight, Group, MathUtils, Vector3,
  type PerspectiveCamera, type Scene,
} from 'three/webgpu';
import type { SimSnapshot } from '../contracts/sim.ts';
import { EARTH_BODY } from '../data/worlds.ts';
import { computeOsculatingOrbit, OrbitMapScene } from '../world/orbitMap.ts';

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

export class FlightMapController {
  private readonly mapRoot = new Group();
  private readonly orbitMap = new OrbitMapScene();
  private readonly overlay = document.createElement('div');
  private readonly banner: HTMLElement;
  private readonly apBadge: HTMLElement;
  private readonly peBadge: HTMLElement;
  private readonly events = new AbortController();
  private active = false;
  private yaw = 0.65;
  private elevation = 0.42;
  private distance = 18.5;
  private desiredYaw = 0.65;
  private desiredElevation = 0.42;
  private desiredDistance = 18.5;
  private drag?: { pointerId: number; x: number; y: number };
  private readonly previousBackground: Scene['background'];

  constructor(
    private readonly scene: Scene,
    private readonly root: HTMLElement,
    private readonly canvas: HTMLElement,
  ) {
    this.previousBackground = scene.background;
    this.mapRoot.name = 'orbital-map-root';
    this.mapRoot.visible = false;

    const sun = new DirectionalLight(0xfff4e0, 2.3);
    sun.position.set(22, 14, 18);
    const ambient = new AmbientLight(0x527399, 0.75);
    this.mapRoot.add(ambient, sun, this.orbitMap);
    scene.add(this.mapRoot);

    this.overlay.className = 'km-map-overlay';
    this.overlay.dataset.active = 'false';
    this.overlay.setAttribute('aria-label', 'Orbital Map View');
    this.overlay.innerHTML = `
      <div class="km-map-banner" data-map="banner">ORBITAL MAP</div>
      <div class="km-map-badge" data-marker="apoapsis" hidden></div>
      <div class="km-map-badge" data-marker="periapsis" hidden></div>
    `;
    this.banner = this.overlay.querySelector('[data-map="banner"]')!;
    this.apBadge = this.overlay.querySelector('[data-marker="apoapsis"]')!;
    this.peBadge = this.overlay.querySelector('[data-marker="periapsis"]')!;
    root.append(this.overlay);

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
      this.desiredDistance = MathUtils.clamp(this.desiredDistance * scale, 8.5, 160);
    }, { signal, passive: false });
  }

  isActive(): boolean {
    return this.active;
  }

  setActive(next: boolean): void {
    if (this.active === next) return;
    this.active = next;
    this.mapRoot.visible = next;
    this.overlay.dataset.active = String(next);
    this.scene.background = next ? new Color(0x04070d) : this.previousBackground;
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

  update(snapshot: SimSnapshot | null, dtSec: number, camera: PerspectiveCamera): void {
    if (!this.active) return;
    const response = 1 - Math.exp(-10 * Math.max(0.016, dtSec));
    this.yaw = MathUtils.lerp(this.yaw, this.desiredYaw, response);
    this.elevation = MathUtils.lerp(this.elevation, this.desiredElevation, response);
    this.distance = MathUtils.lerp(this.distance, this.desiredDistance, response);

    const offset = new Vector3().setFromSphericalCoords(
      this.distance,
      Math.PI / 2 - this.elevation,
      this.yaw,
    );
    camera.position.copy(offset);
    camera.up.set(0, 1, 0);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();

    if (!snapshot) return;
    this.orbitMap.update(snapshot.posEciM, snapshot.velEciMS, EARTH_BODY.muM3S2, EARTH_BODY.radiusM);
    const orbit = computeOsculatingOrbit(
      snapshot.posEciM,
      snapshot.velEciMS,
      EARTH_BODY.muM3S2,
      EARTH_BODY.radiusM,
    );
    const incDeg = (orbit.inclinationRad * 180 / Math.PI).toFixed(1);
    const ecc = orbit.eccentricity.toFixed(4);
    const period = Number.isFinite(orbit.periodSec) ? `${(orbit.periodSec / 60).toFixed(1)} min` : 'OPEN';
    this.banner.textContent = `ORBITAL MAP · INC ${incDeg}° · ECC ${ecc} · PERIOD ${period}`;

    const width = Math.max(1, this.root.clientWidth);
    const height = Math.max(1, this.root.clientHeight);
    const markers = this.orbitMap.getProjectedMarkers(camera, width, height);
    const ap = markers.find(m => m.id === 'apoapsis');
    const pe = markers.find(m => m.id === 'periapsis');

    if (ap && ap.visible && !orbit.isHyperbolic) {
      this.apBadge.hidden = false;
      this.apBadge.style.left = `${MathUtils.clamp(ap.x, 68, width - 68).toFixed(1)}px`;
      this.apBadge.style.top = `${MathUtils.clamp(ap.y, 48, height - 110).toFixed(1)}px`;
      this.apBadge.innerHTML = `<strong>AP</strong> ${formatAltKm(orbit.apoapsisAltM)}<span>${formatEta(orbit.timeToApoapsisSec)}</span>`;
    } else {
      this.apBadge.hidden = true;
    }

    if (pe && pe.visible) {
      this.peBadge.hidden = false;
      this.peBadge.style.left = `${MathUtils.clamp(pe.x, 68, width - 68).toFixed(1)}px`;
      this.peBadge.style.top = `${MathUtils.clamp(pe.y, 48, height - 110).toFixed(1)}px`;
      this.peBadge.innerHTML = `<strong>PE</strong> ${formatAltKm(orbit.periapsisAltM)}<span>${formatEta(orbit.timeToPeriapsisSec)}</span>`;
    } else {
      this.peBadge.hidden = true;
    }
  }

  dispose(): void {
    this.events.abort();
    this.setActive(false);
    this.orbitMap.dispose();
    this.mapRoot.removeFromParent();
    this.overlay.remove();
  }
}
