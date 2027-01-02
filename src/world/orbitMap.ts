import {
  AdditiveBlending, BackSide, BufferGeometry, DoubleSide, Float32BufferAttribute,
  Group, Line, LineBasicMaterial, LineSegments, Mesh, MeshBasicMaterial,
  MeshPhongMaterial, PerspectiveCamera, RingGeometry, SphereGeometry, Vector3,
  type Camera, type Object3D,
} from 'three/webgpu';
import type { Vec3Tuple } from '../contracts/world.ts';
import { computeOsculatingOrbit, perifocalToEci, type OsculatingOrbit } from '../data/orbital.ts';
import { EARTH_BODY } from '../data/worlds.ts';

export { computeOsculatingOrbit, type OsculatingOrbit } from '../data/orbital.ts';

export const MAP_METERS_PER_UNIT = 1_000_000;
const TAU = Math.PI * 2;
const KARMAN_M = 100_000;
const CIRC_EPS = 1e-8;

export interface ProjectedMapMarker {
  readonly id: 'apoapsis' | 'periapsis' | 'vessel' | 'impact';
  readonly x: number;
  readonly y: number;
  readonly visible: boolean;
}

export interface ManeuverPreviewData {
  readonly postBurnPointsEci: readonly Vec3Tuple[];
  readonly nodePosEci: Vec3Tuple;
  readonly encounterPointEci?: Vec3Tuple | null;
}

const finite = (x: number, fallback = 0) => (Number.isFinite(x) ? x : fallback);

function eciToMap(p: ArrayLike<number>, out = new Vector3()) {
  return out.set(p[0]! / MAP_METERS_PER_UNIT, p[2]! / MAP_METERS_PER_UNIT, -p[1]! / MAP_METERS_PER_UNIT);
}

function latLonGrid(radius: number) {
  const pts: number[] = [];
  const meridians = 12, parallels = 8, segs = 64;
  for (let m = 0; m < meridians; m++) {
    const lon = (TAU * m) / meridians;
    for (let i = 0; i < segs; i++) {
      for (const t of [i, i + 1]) {
        const lat = -Math.PI / 2 + (Math.PI * t) / segs;
        pts.push(
          radius * Math.cos(lat) * Math.cos(lon),
          radius * Math.sin(lat),
          -radius * Math.cos(lat) * Math.sin(lon),
        );
      }
    }
  }
  for (let p = 1; p < parallels; p++) {
    const lat = -Math.PI / 2 + (Math.PI * p) / parallels;
    const rr = radius * Math.cos(lat), y = radius * Math.sin(lat);
    for (let i = 0; i < segs; i++) {
      for (const t of [i, i + 1]) {
        const lon = (TAU * t) / segs;
        pts.push(rr * Math.cos(lon), y, -rr * Math.sin(lon));
      }
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(pts, 3));
  return geometry;
}

function writeLine(line: Line, points: readonly Vector3[]) {
  const n = Math.max(2, points.length);
  let attr = line.geometry.getAttribute('position');
  if (!attr || attr.count !== n) {
    line.geometry.dispose();
    line.geometry = new BufferGeometry();
    line.geometry.setAttribute('position', new Float32BufferAttribute(n * 3, 3));
    attr = line.geometry.getAttribute('position');
  }
  for (let i = 0; i < n; i++) {
    const p = points[Math.min(i, points.length - 1)] ?? new Vector3();
    attr.setXYZ(i, finite(p.x), finite(p.y), finite(p.z));
  }
  attr.needsUpdate = true;
  line.geometry.computeBoundingSphere();
  if ('computeLineDistances' in line) {
    line.computeLineDistances();
  }
}

function writeDashedSegments(line: LineSegments, points: readonly Vector3[]) {
  const segs: Vector3[] = [];
  for (let i = 0; i + 1 < points.length; i += 2) {
    segs.push(points[i]!, points[i + 1]!);
  }
  if (segs.length < 2) {
    segs.push(points[0] ?? new Vector3(), points[points.length - 1] ?? new Vector3(0, 0.01, 0));
  }
  writeLine(line, segs);
}

/** Scaled 3D orbital map: 1 unit = 1000 km. ECI Z-up maps to Three Y-up. */
export class OrbitMapScene extends Group {
  readonly planet: Mesh;
  private readonly trail: Line;
  private readonly impact: LineSegments;
  private readonly vessel: Mesh;
  private readonly prograde: Line;
  private readonly apoapsis: Mesh;
  private readonly periapsis: Mesh;
  private readonly impactMark: Mesh;
  private readonly maneuverTrail: LineSegments;
  private readonly maneuverNodeMark: Mesh;
  private readonly encounterMark: Group;
  private readonly tmpCamPos = new Vector3();
  private lastPos: Vec3Tuple = [EARTH_BODY.radiusM, 0, 0];
  private bodyRadiusM = EARTH_BODY.radiusM;

  constructor() {
    super();
    this.name = 'orbit-map';
    const R = EARTH_BODY.radiusM / MAP_METERS_PER_UNIT;
    this.planet = new Mesh(new SphereGeometry(R, 64, 48), new MeshPhongMaterial({
      color: 0x1b4f8a, emissive: 0x071422, shininess: 18, specular: 0x88aacc,
    }));
    this.planet.name = 'map-planet';
    const glow = new Mesh(new SphereGeometry(R * 1.035, 48, 32), new MeshBasicMaterial({
      color: 0x4aa0ff, transparent: true, opacity: 0.12, blending: AdditiveBlending, depthWrite: false,
    }));
    const rim = new Mesh(new SphereGeometry(R * 1.06, 48, 32), new MeshBasicMaterial({
      color: 0x7ec8ff, transparent: true, opacity: 0.18, side: BackSide,
      blending: AdditiveBlending, depthWrite: false,
    }));
    const grid = new LineSegments(latLonGrid(R * 1.002), new LineBasicMaterial({
      color: 0x9ec4e8, transparent: true, opacity: 0.28,
    }));
    const equator = new Mesh(new RingGeometry(R * 1.08, R * 1.095, 96), new MeshBasicMaterial({
      color: 0xd8c27a, transparent: true, opacity: 0.35, side: DoubleSide, depthWrite: false,
    }));
    equator.rotation.x = Math.PI / 2;
    this.trail = new Line(new BufferGeometry(), new LineBasicMaterial({ color: 0x5ce1ff }));
    this.impact = new LineSegments(new BufferGeometry(), new LineBasicMaterial({
      color: 0xffb347, transparent: true, opacity: 0.9,
    }));
    this.vessel = new Mesh(new SphereGeometry(0.045, 16, 12), new MeshPhongMaterial({
      color: 0xf2f4f7, emissive: 0x223044,
    }));
    this.prograde = new Line(new BufferGeometry(), new LineBasicMaterial({ color: 0x9dff7a }));
    this.apoapsis = new Mesh(new SphereGeometry(0.038, 12, 10), new MeshBasicMaterial({ color: 0xff6b4a }));
    this.periapsis = new Mesh(new SphereGeometry(0.038, 12, 10), new MeshBasicMaterial({ color: 0x6dffb0 }));
    this.impactMark = new Mesh(new SphereGeometry(0.03, 10, 8), new MeshBasicMaterial({ color: 0xffb347 }));
    this.maneuverTrail = new LineSegments(new BufferGeometry(), new LineBasicMaterial({
      color: 0xffc652, transparent: true, opacity: 0.96,
    }));
    this.maneuverNodeMark = new Mesh(new SphereGeometry(0.075, 16, 12), new MeshBasicMaterial({ color: 0xffba38 }));
    const nodeHalo = new Mesh(new RingGeometry(0.11, 0.16, 32), new MeshBasicMaterial({
      color: 0xffe494, transparent: true, opacity: 0.85, side: DoubleSide, depthWrite: false,
    }));
    nodeHalo.name = 'maneuver-node-halo';
    this.maneuverNodeMark.add(nodeHalo);
    this.encounterMark = new Group();
    const encRing = new Mesh(new RingGeometry(0.13, 0.2, 32), new MeshBasicMaterial({
      color: 0x52f7ce, transparent: true, opacity: 0.92, side: DoubleSide, depthWrite: false,
    }));
    const encCore = new Mesh(new SphereGeometry(0.065, 14, 10), new MeshBasicMaterial({ color: 0x8cffdf }));
    this.encounterMark.add(encRing, encCore);

    this.vessel.name = 'vessel-marker';
    this.apoapsis.name = 'apoapsis-marker';
    this.periapsis.name = 'periapsis-marker';
    this.impactMark.name = 'impact-marker';
    this.maneuverTrail.name = 'maneuver-postburn-trail';
    this.maneuverNodeMark.name = 'maneuver-node-marker';
    this.encounterMark.name = 'maneuver-encounter-marker';
    this.impact.visible = false;
    this.impactMark.visible = false;
    this.maneuverTrail.visible = false;
    this.maneuverNodeMark.visible = false;
    this.encounterMark.visible = false;
    this.add(this.planet, glow, rim, grid, equator, this.trail, this.impact, this.vessel,
      this.prograde, this.apoapsis, this.periapsis, this.impactMark,
      this.maneuverTrail, this.maneuverNodeMark, this.encounterMark);
    writeLine(this.trail, [new Vector3(), new Vector3(0.01, 0, 0)]);
    writeLine(this.prograde, [new Vector3(), new Vector3(0.08, 0, 0)]);
    writeDashedSegments(this.impact, [new Vector3(), new Vector3(0, 0.01, 0)]);
    writeDashedSegments(this.maneuverTrail, [new Vector3(), new Vector3(0, 0.01, 0)]);
  }

  setManeuverPreview(preview: ManeuverPreviewData | null): void {
    if (!preview || preview.postBurnPointsEci.length < 2) {
      this.maneuverTrail.visible = false;
      this.maneuverNodeMark.visible = false;
      this.encounterMark.visible = false;
      return;
    }
    const mapped = preview.postBurnPointsEci.map(p => eciToMap(p));
    writeDashedSegments(this.maneuverTrail, mapped);
    this.maneuverTrail.visible = true;
    this.maneuverNodeMark.position.copy(eciToMap(preview.nodePosEci));
    this.maneuverNodeMark.visible = true;
    if (preview.encounterPointEci) {
      this.encounterMark.position.copy(eciToMap(preview.encounterPointEci));
      this.encounterMark.visible = true;
    } else {
      this.encounterMark.visible = false;
    }
  }

  update(
    posEciM: ArrayLike<number>,
    velEciMS: ArrayLike<number>,
    muM3S2: number,
    bodyRadiusM: number,
    camera?: Camera,
  ): OsculatingOrbit {
    const orbit = computeOsculatingOrbit(posEciM, velEciMS, muM3S2, bodyRadiusM);
    this.bodyRadiusM = bodyRadiusM;
    this.lastPos = [finite(posEciM[0]!), finite(posEciM[1]!), finite(posEciM[2]!)];
    const samples = orbit.samplePointsEci(192).map(p => eciToMap(p));
    writeLine(this.trail, samples);
    const closed = orbit.periapsisAltM > KARMAN_M && !orbit.isHyperbolic;
    (this.trail.material as LineBasicMaterial).color.setHex(closed ? 0x5ce1ff : 0xffb347);
    const vesselPos = eciToMap(this.lastPos);
    this.vessel.position.copy(vesselPos);
    const tick = new Vector3(
      finite(velEciMS[0]!), finite(velEciMS[2]!), -finite(velEciMS[1]!),
    );
    if (tick.lengthSq() > 0) tick.normalize().multiplyScalar(0.12);
    writeLine(this.prograde, [vesselPos, vesselPos.clone().add(tick)]);
    const peR = orbit.periapsisAltM + this.bodyRadiusM;
    const apR = orbit.isHyperbolic ? peR * 4 : orbit.apoapsisAltM + this.bodyRadiusM;
    const radialUnit = new Vector3(...this.lastPos);
    const isRadial = !orbit.isHyperbolic && orbit.eccentricity >= 1 - 1e-6 && radialUnit.lengthSq() > 0;
    const peEci: Vec3Tuple = orbit.eccentricity < CIRC_EPS
      ? this.lastPos
      : isRadial
        ? [0, 0, 0]
        : perifocalToEci(peR, 0, orbit.raanRad, orbit.inclinationRad, orbit.argPeriapsisRad);
    const apEci: Vec3Tuple = orbit.eccentricity < CIRC_EPS
      ? [-this.lastPos[0], -this.lastPos[1], -this.lastPos[2]]
      : isRadial
        ? radialUnit.normalize().multiplyScalar(apR).toArray() as Vec3Tuple
        : perifocalToEci(Number.isFinite(apR) ? apR : peR * 4, Math.PI, orbit.raanRad,
          orbit.inclinationRad, orbit.argPeriapsisRad);
    this.periapsis.position.copy(eciToMap(peEci));
    this.apoapsis.position.copy(eciToMap(apEci));
    this.apoapsis.visible = !orbit.isHyperbolic;
    const showImpact = orbit.isSuborbital && orbit.periapsisAltM < 0;
    this.impact.visible = this.impactMark.visible = showImpact;
    if (showImpact) {
      const last = samples[samples.length - 1] ?? vesselPos;
      const surface = last.lengthSq() > 1e-12
        ? last.clone().normalize().multiplyScalar(bodyRadiusM / MAP_METERS_PER_UNIT)
        : vesselPos.clone();
      this.impactMark.position.copy(surface);
      const tailIndex = Math.max(0, samples.length - Math.max(2, Math.floor(samples.length * 0.12)));
      const tailStart = samples[tailIndex] ?? vesselPos;
      const impactPoints = tailStart.distanceToSquared(surface) > 1e-10
        ? [...samples.slice(tailIndex), surface]
        : [surface.clone().multiplyScalar(1.02), surface];
      writeDashedSegments(this.impact, impactPoints);
    }
    if (camera) {
      const camPos = camera.getWorldPosition(this.tmpCamPos);
      const markerScale = Math.max(1, camPos.length() / 16);
      this.maneuverNodeMark.scale.setScalar(markerScale);
      this.maneuverNodeMark.lookAt(camPos);
      this.encounterMark.scale.setScalar(markerScale);
      this.encounterMark.lookAt(camPos);
    }
    return orbit;
  }

  getProjectedMarkers(camera: Camera, width: number, height: number): readonly ProjectedMapMarker[] {
    const cam = camera as PerspectiveCamera;
    cam.updateMatrixWorld();
    const project = (id: ProjectedMapMarker['id'], object: Object3D): ProjectedMapMarker => {
      const world = object.getWorldPosition(new Vector3());
      const ndc = world.clone().project(cam);
      const visible = object.visible && ndc.z >= -1 && ndc.z <= 1
        && Math.abs(ndc.x) <= 1.2 && Math.abs(ndc.y) <= 1.2;
      return {
        id,
        x: (ndc.x * 0.5 + 0.5) * width,
        y: (-ndc.y * 0.5 + 0.5) * height,
        visible: visible && Number.isFinite(ndc.x) && Number.isFinite(ndc.y),
      };
    };
    return [
      project('apoapsis', this.apoapsis),
      project('periapsis', this.periapsis),
      project('vessel', this.vessel),
      project('impact', this.impactMark),
    ];
  }

  dispose() {
    this.removeFromParent();
    const materials = new Set<LineBasicMaterial | MeshPhongMaterial | MeshBasicMaterial>();
    this.traverse(object => {
      if (object instanceof Mesh || object instanceof Line || object instanceof LineSegments) {
        object.geometry.dispose();
        for (const material of [object.material].flat()) materials.add(material);
      }
    });
    materials.forEach(material => material.dispose());
    this.clear();
  }
}

export function createOrbitMapScene() {
  return new OrbitMapScene();
}
