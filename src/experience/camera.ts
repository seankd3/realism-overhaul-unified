import { MathUtils, Matrix4, Quaternion, Vector3, type PerspectiveCamera } from 'three/webgpu';
import type { SceneRoute } from '../contracts/scenes.ts';
import type { SimSnapshot } from '../contracts/sim.ts';
import { projectAttitude } from './navball.ts';

type CameraState = Pick<SimSnapshot, 'quatLocalEnu' | 'posEciM' | 'altitudeM' | 'aglM'>;
const origin = new Vector3();
const galleryCenter = new Vector3(0, 2.4, 0);

export function inertialBlend(altitudeM: number): number {
  return MathUtils.smoothstep(altitudeM, 40_000, 80_000);
}

export function clampOrbit(elevation: number, distance: number) {
  return {
    elevation: MathUtils.clamp(elevation, -1.45, 1.45),
    distance: MathUtils.clamp(distance, 3, 180),
  };
}

/** East/up/south renderer axes expressed in ECI, including Earth's rotation. */
function localFrame(posEciM: Float64Array): Quaternion {
  const up = new Vector3().fromArray(posEciM).normalize();
  if (!up.lengthSq()) return new Quaternion();
  const east = new Vector3(-up.y, up.x, 0).normalize();
  if (!east.lengthSq()) east.set(0, 1, 0);
  const south = new Vector3().crossVectors(east, up);
  return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(east, up, south));
}

const views = {
  gallery: { yaw: -0.22, elevation: 0.32, distance: 23 },
  'xplane-0': { yaw: 0.43, elevation: 0.23, distance: 21 },
  'sounding-0': { yaw: -0.55, elevation: 0.10, distance: 26 },
  'orbiter-1': { yaw: -0.55, elevation: 0.14, distance: 38 },
};

export class FlightCameraController {
  private readonly events = new AbortController();
  private readonly preset;
  private readonly chase: boolean;
  private readonly center: Vector3;
  private desired;
  private orbit;
  private started = false;
  private inertialFrame?: Quaternion;
  private inertialHeading = 0;
  private drag?: { pointerId: number; x: number; y: number };
  private readonly previousTouchAction: string;
  private enabled = true;

  constructor(
    private readonly camera: PerspectiveCamera,
    private readonly canvas: HTMLElement,
    route: SceneRoute,
  ) {
    this.center = route.scene === 'gallery' ? galleryCenter : origin;
    this.chase = route.scene === 'flight' && route.craft === 'xplane-0';
    this.preset = views[route.scene === 'gallery' ? 'gallery' : route.craft];
    this.desired = { ...this.preset };
    this.orbit = { ...this.preset };
    this.previousTouchAction = canvas.style.touchAction;
    canvas.style.touchAction = 'none';
    const { signal } = this.events;
    canvas.addEventListener('pointerdown', event => {
      if (!this.enabled || event.button !== 0 || this.drag) return;
      canvas.setPointerCapture(event.pointerId);
      this.drag = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
    }, { signal });
    canvas.addEventListener('pointermove', event => {
      if (!this.enabled || this.drag?.pointerId !== event.pointerId) return;
      this.desired.yaw -= (event.clientX - this.drag.x) * 0.006;
      const elevation = this.desired.elevation + (event.clientY - this.drag.y) * 0.006;
      this.desired.elevation = clampOrbit(elevation, this.desired.distance).elevation;
      this.drag.x = event.clientX;
      this.drag.y = event.clientY;
    }, { signal });
    canvas.addEventListener('lostpointercapture', event => {
      if (event.pointerId === this.drag?.pointerId) this.drag = undefined;
    }, { signal });
    canvas.addEventListener('wheel', event => {
      if (!this.enabled) return;
      event.preventDefault();
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? canvas.clientHeight : 1;
      const scale = Math.exp(MathUtils.clamp(event.deltaY * unit * 0.001, -1, 1));
      this.desired.distance = clampOrbit(this.desired.elevation, this.desired.distance * scale).distance;
    }, { signal, passive: false });
    canvas.addEventListener('contextmenu', event => {
      if (!this.enabled) return;
      event.preventDefault();
      this.recenter();
    }, { signal });
    canvas.addEventListener('dblclick', () => { if (this.enabled) this.recenter(); }, { signal });
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled && this.drag) {
      if (this.canvas.hasPointerCapture?.(this.drag.pointerId)) {
        this.canvas.releasePointerCapture(this.drag.pointerId);
      }
      this.drag = undefined;
    }
  }

  recenter(): void {
    this.desired = { ...this.preset };
  }

  /** Target is the rendered craft center in metres, after floating-origin subtraction. */
  update(snapshot: CameraState | null, dtSec: number, target = this.center): void {
    if (!this.enabled) return;
    const blend = snapshot ? inertialBlend(snapshot.altitudeM) : 0;
    const rotation = new Quaternion();
    let heading = this.chase && snapshot ? MathUtils.degToRad(projectAttitude(snapshot.quatLocalEnu).heading) : 0;
    if (snapshot && blend > 0) {
      const frame = localFrame(snapshot.posEciM);
      if (!this.inertialFrame) {
        this.inertialFrame = frame.clone();
        this.inertialHeading = heading;
      }
      const delta = this.inertialHeading - heading;
      heading += Math.atan2(Math.sin(delta), Math.cos(delta)) * blend;
      rotation.slerp(frame.invert().multiply(this.inertialFrame), blend);
    } else {
      this.inertialFrame = undefined;
    }

    const response = this.started ? 1 - Math.exp(-9 * Math.max(0, dtSec)) : 1;
    const delta = this.desired.yaw - heading - this.orbit.yaw;
    this.orbit.yaw += Math.atan2(Math.sin(delta), Math.cos(delta)) * response;
    this.orbit.distance = MathUtils.lerp(this.orbit.distance, this.desired.distance, response);
    this.orbit.elevation = MathUtils.lerp(this.orbit.elevation, this.desired.elevation, response);
    this.started = true;

    const { yaw, elevation } = this.orbit;
    let distance = this.orbit.distance;
    if (this.preset === views.gallery) {
      // Clear the near edge and fit the 20 × 13 m plinth even after a portrait resize.
      const halfFov = MathUtils.degToRad(this.camera.getEffectiveFOV() / 2);
      const fit = 8 + Math.max(11.5 / this.camera.aspect, 6.2) / Math.tan(halfFov);
      distance = clampOrbit(elevation, distance * fit / this.preset.distance).distance;
    }
    // Clamp angle rather than shortening the orbit into the fuselage near the ground.
    const floor = snapshot ? Math.asin(Math.max(-1, (0.6 - snapshot.aglM) / distance)) : -Math.PI / 2;
    const offset = new Vector3().setFromSphericalCoords(distance, Math.PI / 2 - Math.max(elevation, floor), yaw);
    offset.applyQuaternion(rotation);
    this.camera.position.copy(target).add(offset);
    this.camera.up.set(0, 1, 0).applyQuaternion(rotation);
    this.camera.lookAt(target);
  }

  dispose(): void {
    this.events.abort();
    if (this.drag && this.canvas.hasPointerCapture(this.drag.pointerId)) {
      this.canvas.releasePointerCapture(this.drag.pointerId);
    }
    this.canvas.style.touchAction = this.previousTouchAction;
  }
}
