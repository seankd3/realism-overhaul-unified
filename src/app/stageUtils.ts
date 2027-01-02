import {
  InstancedMesh, Line, LineSegments, Material, MathUtils, Mesh, Object3D, PerspectiveCamera, Vector3,
} from 'three/webgpu';
import { MATERIAL_IDS } from '../data/materials.ts';
import { getMaterial } from '../hardware/materials.ts';

export interface StageOrbitPreset {
  readonly yaw: number;
  readonly elevation: number;
  readonly distance: number;
}

export interface StageOrbitOptions {
  readonly initial: StageOrbitPreset;
  readonly minElevation: number;
  readonly maxElevation: number;
  readonly minDistance: number;
  readonly maxDistance: number;
  readonly damping?: number;
  readonly minYAt?: (x: number, z: number) => number;
}

export interface StageOrbitBounds {
  readonly minDistance?: number;
  readonly maxDistance?: number;
}

export interface StageOrbitCamera {
  update(dtSec: number, target: Vector3, lookAtTarget?: Vector3): void;
  reset(nextPreset?: StageOrbitPreset, snap?: boolean, nextBounds?: StageOrbitBounds): void;
  setBounds(minDistance: number, maxDistance: number): void;
  dispose(): void;
}

function sharedMaterials(): Set<Material> {
  const set = new Set<Material>();
  for (const id of MATERIAL_IDS) set.add(getMaterial(id));
  return set;
}

/** Disposes owned geometries, materials, and instanced meshes while preserving shared library materials. */
export function disposeOwnedTree(root: Object3D, extraKeep?: ReadonlySet<Material>): void {
  const keep = sharedMaterials();
  const toDispose = new Set<Material>();
  root.traverse((node) => {
    if (node instanceof InstancedMesh) node.dispose();
    if (node instanceof Mesh || node instanceof Line || node instanceof LineSegments) {
      node.geometry.dispose();
      for (const mat of [node.material].flat()) {
        if (mat && !keep.has(mat) && !extraKeep?.has(mat)) toDispose.add(mat);
      }
    }
  });
  for (const mat of toDispose) mat.dispose();
}

/** Shared damped pointer/wheel/dblclick orbit camera controller for standalone 3D stage scenes. */
export function createStageOrbitCamera(
  canvas: HTMLCanvasElement,
  camera: PerspectiveCamera,
  options: StageOrbitOptions,
): StageOrbitCamera {
  let minDistance = options.minDistance;
  let maxDistance = Math.max(minDistance, options.maxDistance);
  let preset: StageOrbitPreset = { ...options.initial, distance: MathUtils.clamp(options.initial.distance, minDistance, maxDistance) };
  const current = { ...preset };
  const desired = { ...preset };
  const offset = new Vector3();
  const damping = options.damping ?? 7;
  const events = new AbortController();
  const sig = { signal: events.signal };
  const prevTouchAction = canvas.style.touchAction;
  let drag: { pointerId: number; x: number; y: number } | undefined;
  let disposed = false;

  const clampDistances = () => {
    preset = { ...preset, distance: MathUtils.clamp(preset.distance, minDistance, maxDistance) };
    desired.distance = MathUtils.clamp(desired.distance, minDistance, maxDistance);
    current.distance = MathUtils.clamp(current.distance, minDistance, maxDistance);
  };

  canvas.style.touchAction = 'none';
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || drag) return;
    canvas.setPointerCapture?.(e.pointerId);
    drag = { pointerId: e.pointerId, x: e.clientX, y: e.clientY };
  }, sig);
  canvas.addEventListener('pointermove', (e) => {
    if (drag?.pointerId !== e.pointerId) return;
    desired.yaw -= (e.clientX - drag.x) * 0.005;
    desired.elevation = MathUtils.clamp(
      desired.elevation + (e.clientY - drag.y) * 0.005,
      options.minElevation,
      options.maxElevation,
    );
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
    desired.distance = MathUtils.clamp(desired.distance * scale, minDistance, maxDistance);
  }, { ...sig, passive: false });
  canvas.addEventListener('dblclick', () => {
    Object.assign(desired, preset);
  }, sig);

  return {
    update(dtSec: number, target: Vector3, lookAtTarget: Vector3 = target) {
      const response = dtSec > 0 ? 1 - Math.exp(-damping * dtSec) : 1;
      current.yaw = MathUtils.lerp(current.yaw, desired.yaw, response);
      current.elevation = MathUtils.lerp(current.elevation, desired.elevation, response);
      current.distance = MathUtils.clamp(MathUtils.lerp(current.distance, desired.distance, response), minDistance, maxDistance);

      offset.setFromSphericalCoords(current.distance, Math.PI / 2 - current.elevation, current.yaw);
      camera.position.copy(target).add(offset);
      if (options.minYAt) {
        const floorY = options.minYAt(camera.position.x, camera.position.z);
        if (camera.position.y < floorY) camera.position.y = floorY;
      }
      camera.up.set(0, 1, 0);
      camera.lookAt(lookAtTarget);
    },
    setBounds(nextMinDistance: number, nextMaxDistance: number) {
      if (Number.isFinite(nextMinDistance) && nextMinDistance > 0) minDistance = nextMinDistance;
      if (Number.isFinite(nextMaxDistance) && nextMaxDistance > 0) maxDistance = Math.max(minDistance, nextMaxDistance);
      else maxDistance = Math.max(minDistance, maxDistance);
      clampDistances();
    },
    reset(nextPreset?: StageOrbitPreset, snap = false, nextBounds?: StageOrbitBounds) {
      if (nextBounds) {
        if (nextBounds.minDistance !== undefined && Number.isFinite(nextBounds.minDistance) && nextBounds.minDistance > 0) {
          minDistance = nextBounds.minDistance;
        }
        if (nextBounds.maxDistance !== undefined && Number.isFinite(nextBounds.maxDistance) && nextBounds.maxDistance > 0) {
          maxDistance = Math.max(minDistance, nextBounds.maxDistance);
        } else {
          maxDistance = Math.max(minDistance, maxDistance);
        }
      }
      if (nextPreset) preset = { ...nextPreset };
      preset = { ...preset, distance: MathUtils.clamp(preset.distance, minDistance, maxDistance) };
      Object.assign(desired, preset);
      if (snap) Object.assign(current, preset);
      else current.distance = MathUtils.clamp(current.distance, minDistance, maxDistance);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      events.abort();
      canvas.style.touchAction = prevTouchAction;
    },
  };
}
