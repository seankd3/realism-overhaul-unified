import {
  Color, Group, MathUtils, Mesh, Raycaster, Vector2, Vector3,
  type Material, type PerspectiveCamera, type Scene,
} from 'three/webgpu';
import type { TimeOfDay } from '../../contracts/scenes.ts';
import { Atmosphere, sunDirection } from '../../world/atmosphere.ts';
import { adaptAtmosphereWebGL } from '../../world/webgl.ts';
import {
  FACILITIES, FACILITY_IDS, resolveFacilityIdFromObject, type SpaceCenterFacilityId,
} from './catalog.ts';
import {
  buildSpaceCenterComplex, type AnimatedRig, type FacilityRig,
} from './complexBuildings.ts';

export interface SpaceCenterSceneOptions {
  readonly scene: Scene;
  readonly camera: PerspectiveCamera;
  readonly time: TimeOfDay;
  readonly backend?: 'webgpu' | 'webgl';
  readonly canvas?: HTMLElement | null;
  readonly onHoverChange?: (facilityId: SpaceCenterFacilityId | null) => void;
  readonly onSelectFacility?: (facilityId: SpaceCenterFacilityId) => void;
}

export interface ProjectedTooltipPoint {
  readonly x: number;
  readonly y: number;
  readonly visible: boolean;
}

const COMPLEX_TARGET = new Vector3(2, 3, -10);
const DEFAULT_ORBIT = { yaw: 0.28, elevation: 0.46, distance: 118 };
const DRAG_THRESHOLD_PX = 5;

interface DragState {
  readonly pointerId: number;
  readonly startX: number;
  readonly startY: number;
  lastX: number;
  lastY: number;
  moved: boolean;
}

export class SpaceCenterScene {
  readonly root = new Group();
  readonly atmosphere: Atmosphere;
  readonly facilities: ReadonlyMap<SpaceCenterFacilityId, FacilityRig>;
  private readonly facilityGroups: Group[];
  private readonly animated: AnimatedRig;
  private readonly ownedMaterials: ReadonlySet<Material>;
  private readonly camera: PerspectiveCamera;
  private readonly canvas: HTMLElement | null;
  private readonly onHoverChange?: (facilityId: SpaceCenterFacilityId | null) => void;
  private readonly onSelectFacility?: (facilityId: SpaceCenterFacilityId) => void;
  private readonly raycaster = new Raycaster();
  private readonly ndc = new Vector2();
  private readonly scratch = new Vector3();
  private readonly beaconBase = new Color(0xff3c1e);
  private readonly events = new AbortController();
  private readonly desired = { ...DEFAULT_ORBIT };
  private readonly orbit = { ...DEFAULT_ORBIT };
  private readonly hoverLevel = new Map<SpaceCenterFacilityId, number>();
  private previousTouchAction = '';
  private previousCursor = '';
  private drag: DragState | null = null;
  private pointerHoverId: SpaceCenterFacilityId | null = null;
  private externalHoverId: SpaceCenterFacilityId | null = null;
  private activeHoverId: SpaceCenterFacilityId | null = null;
  private clockSec = 0;
  private started = false;
  private disposed = false;

  constructor(options: SpaceCenterSceneOptions) {
    this.camera = options.camera;
    this.canvas = options.canvas ?? null;
    this.onHoverChange = options.onHoverChange;
    this.onSelectFacility = options.onSelectFacility;
    this.root.name = 'SpaceCenterComplex';

    this.atmosphere = new Atmosphere(options.time);
    if (options.backend === 'webgl') {
      adaptAtmosphereWebGL(this.atmosphere, options.time, options.camera.far);
    }
    this.atmosphere.sun.position.copy(sunDirection(options.time)).multiplyScalar(130);
    Object.assign(this.atmosphere.sun.shadow.camera, {
      left: -85, right: 85, bottom: -75, top: 75, near: 5, far: 260,
    });
    this.atmosphere.sun.shadow.camera.updateProjectionMatrix();
    this.root.add(this.atmosphere);

    const built = buildSpaceCenterComplex(this.root, options.time);
    this.facilities = built.facilities;
    this.animated = built.animated;
    this.ownedMaterials = built.ownedMaterials;
    this.facilityGroups = FACILITY_IDS.map(id => this.facilities.get(id)!.group);
    for (const id of FACILITY_IDS) this.hoverLevel.set(id, 0);

    options.scene.add(this.root);
    this.bindCanvasEvents();
    this.update(0);
  }

  get hoveredFacilityId(): SpaceCenterFacilityId | null {
    return this.activeHoverId;
  }

  setExternalHover(facilityId: SpaceCenterFacilityId | null): void {
    this.externalHoverId = facilityId;
    this.syncActiveHover();
  }

  recenter(): void {
    Object.assign(this.desired, DEFAULT_ORBIT);
  }

  raycastFacility(ndcX: number, ndcY: number): SpaceCenterFacilityId | null {
    if (this.disposed) return null;
    this.root.updateMatrixWorld(true);
    this.camera.updateMatrixWorld(true);
    this.ndc.set(ndcX, ndcY);
    this.raycaster.setFromCamera(this.ndc, this.camera);
    const hits = this.raycaster.intersectObjects(this.facilityGroups, true);
    for (const hit of hits) {
      const id = resolveFacilityIdFromObject(hit.object);
      if (id) return id;
    }
    return null;
  }

  projectFacilityTooltip(
    facilityId: SpaceCenterFacilityId,
    viewportWidth: number,
    viewportHeight: number,
  ): ProjectedTooltipPoint {
    const desc = FACILITIES[facilityId];
    this.scratch.set(desc.anchor[0], desc.anchor[1] + desc.labelHeightM, desc.anchor[2]);
    this.scratch.project(this.camera);
    const visible = this.scratch.z >= -1 && this.scratch.z <= 1;
    return {
      x: (this.scratch.x * 0.5 + 0.5) * viewportWidth,
      y: (-this.scratch.y * 0.5 + 0.5) * viewportHeight,
      visible,
    };
  }

  update(dtSec: number): void {
    if (this.disposed) return;
    const dt = Math.max(0, Math.min(0.25, dtSec));
    this.clockSec += dt;

    if (!this.drag && !this.activeHoverId) {
      this.desired.yaw += dt * 0.014;
    }

    const alpha = this.started ? 1 - Math.exp(-8 * dt) : 1;
    this.orbit.yaw = MathUtils.lerp(this.orbit.yaw, this.desired.yaw, alpha);
    this.orbit.elevation = MathUtils.lerp(this.orbit.elevation, this.desired.elevation, alpha);
    this.orbit.distance = MathUtils.lerp(this.orbit.distance, this.desired.distance, alpha);
    this.started = true;

    const offset = this.scratch.setFromSphericalCoords(
      this.orbit.distance,
      Math.PI / 2 - this.orbit.elevation,
      this.orbit.yaw,
    );
    this.camera.position.copy(COMPLEX_TARGET).add(offset);
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(COMPLEX_TARGET);
    this.camera.updateMatrixWorld();

    this.animateWorld(dt);
    this.animateHoverHighlights(dt);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.events.abort();
    if (this.canvas) {
      if (this.drag && this.canvas.hasPointerCapture?.(this.drag.pointerId)) {
        this.canvas.releasePointerCapture(this.drag.pointerId);
      }
      this.canvas.style.touchAction = this.previousTouchAction;
      this.canvas.style.cursor = this.previousCursor;
    }
    this.drag = null;

    this.root.removeFromParent();
    this.atmosphere.sun.dispose();
    const atmosphereMaterials = new Set<Material>();
    this.atmosphere.traverse(node => {
      if (node instanceof Mesh) {
        node.geometry.dispose();
        for (const mat of [node.material].flat()) atmosphereMaterials.add(mat);
      }
    });
    atmosphereMaterials.forEach(mat => mat.dispose());

    this.root.traverse(node => {
      if (node instanceof Mesh && node.parent !== this.atmosphere) {
        node.geometry.dispose();
      }
    });
    this.ownedMaterials.forEach(mat => mat.dispose());
  }

  private animateWorld(dt: number): void {
    const t = this.clockSec;
    this.animated.radarDish.rotation.y += dt * 0.55;
    this.animated.windsock.rotation.set(
      0,
      0.32 + 0.16 * Math.sin(t * 1.4),
      -0.18 + 0.06 * Math.sin(t * 3.6),
    );
    const pulse = 0.25 + 1.8 * Math.pow(Math.max(0, Math.cos(t * 2.8)), 8);
    this.animated.padBeacon.color.copy(this.beaconBase).multiplyScalar(pulse);
    const pulse2 = 0.25 + 1.8 * Math.pow(Math.max(0, Math.cos(t * 2.8 + 1.4)), 8);
    this.animated.towerBeacon.color.copy(this.beaconBase).multiplyScalar(pulse2);

    this.animated.vaporPuffs.forEach((puff, i) => {
      const age = (t * 0.35 + i / this.animated.vaporPuffs.length) % 1;
      puff.position.set(
        -0.4 + age * 2.8,
        12.4 + age * 1.8 + 0.3 * Math.sin(t + i),
        -1.0 + age * 1.6,
      );
      const scale = 0.35 + 1.35 * Math.sin(age * Math.PI);
      puff.scale.setScalar(scale);
    });
  }

  private animateHoverHighlights(dt: number): void {
    const step = dt > 0 ? 1 - Math.exp(-12 * dt) : 1;
    for (const id of FACILITY_IDS) {
      const rig = this.facilities.get(id)!;
      const target = this.activeHoverId === id ? 1 : 0;
      const next = MathUtils.lerp(this.hoverLevel.get(id) ?? 0, target, step);
      this.hoverLevel.set(id, next);
      for (const mat of rig.haloMaterials) {
        mat.opacity = 0.12 + 0.78 * next;
      }
      rig.hoverLight.intensity = 180 * next;
    }
  }

  private syncActiveHover(): void {
    const next = this.drag?.moved ? null : (this.externalHoverId ?? this.pointerHoverId);
    if (next !== this.activeHoverId) {
      this.activeHoverId = next;
      this.onHoverChange?.(next);
    }
    if (this.canvas) {
      this.canvas.style.cursor = this.drag?.moved
        ? 'grabbing'
        : next
          ? 'pointer'
          : 'grab';
    }
  }

  private pointerToNdc(clientX: number, clientY: number): [number, number] | null {
    if (!this.canvas) return null;
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const x = ((clientX - rect.left) / rect.width) * 2 - 1;
    const y = -((clientY - rect.top) / rect.height) * 2 + 1;
    return [x, y];
  }

  private bindCanvasEvents(): void {
    const canvas = this.canvas;
    if (!canvas) return;
    this.previousTouchAction = canvas.style.touchAction;
    this.previousCursor = canvas.style.cursor;
    canvas.style.touchAction = 'none';
    canvas.style.cursor = 'grab';
    const { signal } = this.events;

    canvas.addEventListener('pointerdown', event => {
      if (event.button !== 0 || this.drag) return;
      canvas.setPointerCapture?.(event.pointerId);
      this.drag = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        lastX: event.clientX,
        lastY: event.clientY,
        moved: false,
      };
    }, { signal });

    canvas.addEventListener('pointermove', event => {
      if (this.drag && this.drag.pointerId === event.pointerId) {
        const dx = event.clientX - this.drag.lastX;
        const dy = event.clientY - this.drag.lastY;
        if (!this.drag.moved) {
          const total = Math.hypot(event.clientX - this.drag.startX, event.clientY - this.drag.startY);
          if (total > DRAG_THRESHOLD_PX) this.drag.moved = true;
        }
        if (this.drag.moved) {
          this.desired.yaw -= dx * 0.0055;
          this.desired.elevation = MathUtils.clamp(this.desired.elevation + dy * 0.0045, 0.18, 1.05);
          this.syncActiveHover();
        }
        this.drag.lastX = event.clientX;
        this.drag.lastY = event.clientY;
        return;
      }
      const ndc = this.pointerToNdc(event.clientX, event.clientY);
      this.pointerHoverId = ndc ? this.raycastFacility(ndc[0], ndc[1]) : null;
      this.syncActiveHover();
    }, { signal });

    canvas.addEventListener('pointerup', event => {
      if (!this.drag || this.drag.pointerId !== event.pointerId) return;
      const wasClick = !this.drag.moved;
      this.drag = null;
      if (canvas.hasPointerCapture?.(event.pointerId)) {
        canvas.releasePointerCapture(event.pointerId);
      }
      if (wasClick) {
        const ndc = this.pointerToNdc(event.clientX, event.clientY);
        const hit = ndc ? this.raycastFacility(ndc[0], ndc[1]) : null;
        if (hit) this.onSelectFacility?.(hit);
      }
      this.syncActiveHover();
    }, { signal });

    canvas.addEventListener('lostpointercapture', event => {
      if (this.drag?.pointerId === event.pointerId) {
        this.drag = null;
        this.syncActiveHover();
      }
    }, { signal });

    canvas.addEventListener('pointerleave', () => {
      this.pointerHoverId = null;
      this.syncActiveHover();
    }, { signal });

    canvas.addEventListener('wheel', event => {
      event.preventDefault();
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? canvas.clientHeight : 1;
      const factor = Math.exp(MathUtils.clamp(event.deltaY * unit * 0.001, -0.8, 0.8));
      this.desired.distance = MathUtils.clamp(this.desired.distance * factor, 58, 175);
    }, { signal, passive: false });

    canvas.addEventListener('dblclick', () => this.recenter(), { signal });
    canvas.addEventListener('contextmenu', event => {
      event.preventDefault();
      this.recenter();
    }, { signal });
  }
}
