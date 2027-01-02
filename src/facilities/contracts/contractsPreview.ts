import {
  AmbientLight, Color, CylinderGeometry, DirectionalLight, Group, HemisphereLight,
  MathUtils, Mesh, MeshBasicMaterial, MeshStandardMaterial, PerspectiveCamera,
  RingGeometry, Scene, Vector3,
} from 'three/webgpu';
import { buildPayloadMesh, type PayloadMeshArchetype } from '../../hardware/payloadMesh.ts';
import type { CustomerPayloadContract } from '../../program/payloads.ts';
import { checkFairingFit } from '../../program/payloads.ts';

export const ORBITER_FAIRING_DIAMETER_M = 2.4;
export const ORBITER_FAIRING_LENGTH_M = 4.0;

export class ContractsPreviewScene {
  readonly root = new Group();
  private readonly turntable = new Group();
  private readonly ownedMaterials = new Set<MeshStandardMaterial | MeshBasicMaterial>();
  private readonly ownedGeometries: (CylinderGeometry | RingGeometry)[] = [];
  private payloadGroup: Group | null = null;
  private envelopeMesh: Mesh | null = null;
  private readonly events = new AbortController();
  private yaw = 0.65;
  private pitch = 0.34;
  private distance = 4.2;
  private targetDistance = 4.2;
  private drag?: { pointerId: number; x: number; y: number };
  private readonly previousBackground: Scene['background'];

  constructor(
    private readonly scene: Scene,
    private readonly camera: PerspectiveCamera,
    canvas?: HTMLElement,
  ) {
    this.root.name = 'contracts-preview-stage';
    this.previousBackground = scene.background;
    scene.background = new Color(0x0d131a);

    const hemi = new HemisphereLight(0x9ecaff, 0x26201a, 0.85);
    const key = new DirectionalLight(0xfff1dc, 2.2);
    key.position.set(6, 9, 7);
    const rim = new DirectionalLight(0x74c6ff, 1.15);
    rim.position.set(-7, 4, -6);
    const amb = new AmbientLight(0x3a4d62, 0.55);

    const plinthGeo = new CylinderGeometry(2.15, 2.35, 0.24, 48);
    const plinthMat = new MeshStandardMaterial({ color: 0x1e252c, roughness: 0.58, metalness: 0.38 });
    const plinth = new Mesh(plinthGeo, plinthMat);
    plinth.position.y = -0.14;

    const ringGeo = new RingGeometry(1.92, 2.02, 64);
    const ringMat = new MeshBasicMaterial({ color: 0x5ce1ff, transparent: true, opacity: 0.48 });
    const ring = new Mesh(ringGeo, ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = -0.01;

    this.ownedGeometries.push(plinthGeo, ringGeo);
    this.ownedMaterials.add(plinthMat);
    this.ownedMaterials.add(ringMat);

    this.turntable.name = 'payload-turntable';
    this.root.add(hemi, key, rim, amb, plinth, ring, this.turntable);
    scene.add(this.root);

    if (canvas) {
      const { signal } = this.events;
      canvas.addEventListener('pointerdown', e => {
        if (e.button !== 0 || this.drag) return;
        canvas.setPointerCapture?.(e.pointerId);
        this.drag = { pointerId: e.pointerId, x: e.clientX, y: e.clientY };
      }, { signal });
      canvas.addEventListener('pointermove', e => {
        if (this.drag?.pointerId !== e.pointerId) return;
        this.yaw -= (e.clientX - this.drag.x) * 0.008;
        this.pitch = MathUtils.clamp(this.pitch + (e.clientY - this.drag.y) * 0.007, -0.35, 1.25);
        this.drag.x = e.clientX;
        this.drag.y = e.clientY;
      }, { signal });
      canvas.addEventListener('lostpointercapture', e => {
        if (this.drag?.pointerId === e.pointerId) this.drag = undefined;
      }, { signal });
      canvas.addEventListener('wheel', e => {
        e.preventDefault();
        this.targetDistance = MathUtils.clamp(this.targetDistance * Math.exp(e.deltaY * 0.001), 1.6, 14);
      }, { signal, passive: false });
    }
  }

  setContract(contract: CustomerPayloadContract): void {
    if (this.payloadGroup) {
      this.payloadGroup.removeFromParent();
      this.payloadGroup.traverse(obj => {
        if (obj instanceof Mesh) obj.geometry.dispose();
      });
      this.payloadGroup = null;
    }
    if (this.envelopeMesh) {
      this.envelopeMesh.removeFromParent();
      this.envelopeMesh.geometry.dispose();
      (this.envelopeMesh.material as MeshBasicMaterial).dispose();
      this.envelopeMesh = null;
    }

    const mesh = buildPayloadMesh(
      contract.visualArchetype as PayloadMeshArchetype,
      contract.diameterM,
      contract.lengthM,
    );
    // Rotate +Z long axis to stand vertically (+Y) on the cleanroom turntable.
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = contract.lengthM * 0.5 + 0.08;
    this.turntable.add(mesh);
    this.payloadGroup = mesh;

    const fit = checkFairingFit(contract, ORBITER_FAIRING_DIAMETER_M, ORBITER_FAIRING_LENGTH_M);
    const envGeo = new CylinderGeometry(
      ORBITER_FAIRING_DIAMETER_M * 0.5,
      ORBITER_FAIRING_DIAMETER_M * 0.5,
      ORBITER_FAIRING_LENGTH_M,
      32,
      1,
      true,
    );
    const envMat = new MeshBasicMaterial({
      color: fit.fits ? 0x89e8bc : 0xff8584,
      wireframe: true,
      transparent: true,
      opacity: 0.22,
    });
    this.envelopeMesh = new Mesh(envGeo, envMat);
    this.envelopeMesh.position.y = ORBITER_FAIRING_LENGTH_M * 0.5 + 0.02;
    this.turntable.add(this.envelopeMesh);

    const span = Math.max(contract.lengthM, contract.diameterM, 1.5);
    this.targetDistance = MathUtils.clamp(span * 2.15 + 1.4, 2.8, 11.5);
    this.distance = this.targetDistance;
  }

  update(dtSec: number): void {
    const dt = Math.min(0.1, Math.max(0, dtSec));
    if (!this.drag) {
      this.turntable.rotation.y += dt * 0.42;
    }
    this.distance = MathUtils.lerp(this.distance, this.targetDistance, 1 - Math.exp(-8 * dt));
    const focusY = this.payloadGroup ? this.payloadGroup.position.y : 1.2;
    const target = new Vector3(0, focusY, 0);
    const offset = new Vector3().setFromSphericalCoords(
      this.distance,
      Math.PI / 2 - this.pitch,
      this.yaw,
    );
    this.camera.position.copy(target).add(offset);
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(target);
  }

  dispose(): void {
    this.events.abort();
    if (this.payloadGroup) {
      this.payloadGroup.traverse(obj => {
        if (obj instanceof Mesh) obj.geometry.dispose();
      });
      this.payloadGroup.removeFromParent();
      this.payloadGroup = null;
    }
    if (this.envelopeMesh) {
      this.envelopeMesh.geometry.dispose();
      (this.envelopeMesh.material as MeshBasicMaterial).dispose();
      this.envelopeMesh.removeFromParent();
      this.envelopeMesh = null;
    }
    for (const geo of this.ownedGeometries) geo.dispose();
    for (const mat of this.ownedMaterials) mat.dispose();
    this.root.removeFromParent();
    this.scene.background = this.previousBackground;
  }
}
