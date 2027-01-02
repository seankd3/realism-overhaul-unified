import {
  AdditiveBlending, BackSide, BufferGeometry, Color, DoubleSide, Float32BufferAttribute,
  Group, Line, LineBasicMaterial, LineDashedMaterial, LineSegments, Mesh, MeshBasicMaterial,
  MeshPhongMaterial, PerspectiveCamera, RingGeometry, SphereGeometry, Vector3,
  type Camera, type Object3D,
} from 'three/webgpu';
import type { Vec3Tuple } from '../contracts/world.ts';
import { EARTH_BODY } from '../data/worlds.ts';

export const MAP_METERS_PER_UNIT = 1_000_000;
const TAU = Math.PI * 2;
const KARMAN_M = 100_000;
const CIRC_EPS = 1e-8;
const NODE_EPS = 1e-10;
const MAX_TRAIL = 384;

export interface OsculatingOrbit {
  readonly semiMajorAxisM: number;
  readonly eccentricity: number;
  readonly inclinationRad: number;
  readonly raanRad: number;
  readonly argPeriapsisRad: number;
  readonly trueAnomalyRad: number;
  readonly apoapsisAltM: number;
  readonly periapsisAltM: number;
  readonly periodSec: number;
  readonly timeToApoapsisSec: number;
  readonly timeToPeriapsisSec: number;
  readonly isHyperbolic: boolean;
  readonly isSuborbital: boolean;
  samplePointsEci(segments: number): readonly Vec3Tuple[];
}

export interface ProjectedMapMarker {
  readonly id: 'apoapsis' | 'periapsis' | 'vessel' | 'impact';
  readonly x: number;
  readonly y: number;
  readonly visible: boolean;
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const finite = (x: number, fallback = 0) => Number.isFinite(x) ? x : fallback;
const wrapTau = (x: number) => {
  const t = x % TAU;
  return t < 0 ? t + TAU : t;
};

function hypot3(x: number, y: number, z: number) {
  return Math.hypot(x, y, z);
}

function perifocalToEci(
  radius: number, nu: number, raan: number, inc: number, argp: number,
): Vec3Tuple {
  const cO = Math.cos(raan), sO = Math.sin(raan);
  const ci = Math.cos(inc), si = Math.sin(inc);
  const cw = Math.cos(argp), sw = Math.sin(argp);
  const px = cO * cw - sO * sw * ci, py = sO * cw + cO * sw * ci, pz = sw * si;
  const qx = -cO * sw - sO * cw * ci, qy = -sO * sw + cO * cw * ci, qz = cw * si;
  const cn = Math.cos(nu), sn = Math.sin(nu);
  return [radius * (cn * px + sn * qx), radius * (cn * py + sn * qy), radius * (cn * pz + sn * qz)];
}

function radiusAt(p: number, e: number, nu: number) {
  return p / Math.max(1e-12, 1 + e * Math.cos(nu));
}

function meanMotion(mu: number, a: number) {
  return Math.sqrt(mu / Math.abs(a * a * a));
}

function timeSincePeriapsis(a: number, e: number, nu: number, mu: number) {
  if (e < 1) {
    const E = Math.atan2(Math.sqrt(Math.max(0, 1 - e * e)) * Math.sin(nu), e + Math.cos(nu));
    let M = E - e * Math.sin(E);
    if (M < 0) M += TAU;
    return M / meanMotion(mu, a);
  }
  const t = Math.tan(nu * 0.5);
  const F = 2 * Math.atanh(clamp(Math.sqrt((e - 1) / (e + 1)) * t, -0.999999, 0.999999));
  return (e * Math.sinh(F) - F) / meanMotion(mu, a);
}

/** Pure 64-bit Keplerian osculating elements from an ECI state. Never returns NaN. */
export function computeOsculatingOrbit(
  posEciM: ArrayLike<number>,
  velEciMS: ArrayLike<number>,
  muM3S2: number,
  bodyRadiusM: number,
): OsculatingOrbit {
  const rx = finite(posEciM[0]!), ry = finite(posEciM[1]!), rz = finite(posEciM[2]!);
  const vx = finite(velEciMS[0]!), vy = finite(velEciMS[1]!), vz = finite(velEciMS[2]!);
  const mu = Math.max(1, finite(muM3S2, EARTH_BODY.muM3S2));
  const bodyR = Math.max(1, finite(bodyRadiusM, EARTH_BODY.radiusM));
  const r = Math.max(1e-6, hypot3(rx, ry, rz));
  const v2 = vx * vx + vy * vy + vz * vz;
  const rdotv = rx * vx + ry * vy + rz * vz;
  const hx = ry * vz - rz * vy, hy = rz * vx - rx * vz, hz = rx * vy - ry * vx;
  const h = Math.max(1e-12, hypot3(hx, hy, hz));
  const nx = -hy, ny = hx, n = hypot3(nx, ny, 0);
  const c1 = v2 - mu / r;
  const ex = (c1 * rx - rdotv * vx) / mu;
  const ey = (c1 * ry - rdotv * vy) / mu;
  const ez = (c1 * rz - rdotv * vz) / mu;
  const e = hypot3(ex, ey, ez);
  const energy = 0.5 * v2 - mu / r;
  const parabolic = Math.abs(energy) < 1e-10 * mu / r || Math.abs(e - 1) < 1e-10;
  const isHyperbolic = e >= 1 || energy >= 0 || parabolic;
  const a = parabolic ? Number.POSITIVE_INFINITY : -mu / (2 * energy);
  const p = (h * h) / mu;
  const rp = p / (1 + e);
  const ra = e < 1 - 1e-12 ? p / (1 - e) : Number.POSITIVE_INFINITY;
  const inclinationRad = Math.acos(clamp(hz / h, -1, 1));
  const equatorial = n < NODE_EPS * h || inclinationRad < 1e-8 || Math.PI - inclinationRad < 1e-8;
  let raanRad = 0;
  if (!equatorial) {
    raanRad = Math.acos(clamp(nx / n, -1, 1));
    if (ny < 0) raanRad = TAU - raanRad;
  }
  let argPeriapsisRad = 0;
  if (e >= CIRC_EPS) {
    if (!equatorial) {
      argPeriapsisRad = Math.acos(clamp((nx * ex + ny * ey) / (n * e), -1, 1));
      if (ez < 0) argPeriapsisRad = TAU - argPeriapsisRad;
    } else {
      argPeriapsisRad = wrapTau(Math.atan2(ey, ex) * (hz >= 0 ? 1 : -1));
    }
  }
  let trueAnomalyRad = 0;
  if (e >= CIRC_EPS) {
    trueAnomalyRad = Math.acos(clamp((ex * rx + ey * ry + ez * rz) / (e * r), -1, 1));
    if (rdotv < 0) trueAnomalyRad = TAU - trueAnomalyRad;
  } else if (!equatorial) {
    trueAnomalyRad = Math.acos(clamp((nx * rx + ny * ry) / (n * r), -1, 1));
    if (rz < 0) trueAnomalyRad = TAU - trueAnomalyRad;
  } else {
    trueAnomalyRad = wrapTau(Math.atan2(ry, rx) * (hz >= 0 ? 1 : -1));
  }
  const periapsisAltM = rp - bodyR;
  const apoapsisAltM = Number.isFinite(ra) ? ra - bodyR : Number.POSITIVE_INFINITY;
  const periodSec = !isHyperbolic && a > 0 ? TAU / meanMotion(mu, a) : Number.POSITIVE_INFINITY;
  let timeToPeriapsisSec = 0, timeToApoapsisSec = 0;
  if (e < CIRC_EPS) {
    timeToPeriapsisSec = 0;
    timeToApoapsisSec = 0;
  } else if (!isHyperbolic) {
    const since = timeSincePeriapsis(a, e, trueAnomalyRad, mu);
    timeToPeriapsisSec = since < 1e-6 ? 0 : periodSec - since;
    const toApo = periodSec * 0.5 - since;
    timeToApoapsisSec = toApo < 0 ? toApo + periodSec : toApo;
  } else {
    const nu = trueAnomalyRad > Math.PI ? trueAnomalyRad - TAU : trueAnomalyRad;
    const since = timeSincePeriapsis(a, Math.max(e, 1 + 1e-12), nu, mu);
    timeToPeriapsisSec = since < 0 ? -since : 0;
    timeToApoapsisSec = Number.POSITIVE_INFINITY;
  }
  const isSuborbital = !isHyperbolic && periapsisAltM < KARMAN_M;
  const samplePointsEci = (segments: number): readonly Vec3Tuple[] => {
    const count = Math.max(2, Math.min(MAX_TRAIL, Math.floor(finite(segments, 64))));
    const pts: Vec3Tuple[] = [];
    const pushNu = (nu: number) => {
      const rad = radiusAt(p, e, nu);
      if (rad >= bodyR * 0.999) pts.push(perifocalToEci(rad, nu, raanRad, inclinationRad, argPeriapsisRad));
    };
    if (!isHyperbolic && periapsisAltM >= 0) {
      for (let i = 0; i <= count; i++) pushNu(TAU * i / count);
    } else if (!isHyperbolic) {
      const c = clamp((p / bodyR - 1) / Math.max(e, CIRC_EPS), -1, 1);
      const nuHit = Math.acos(c);
      const span = TAU - 2 * nuHit;
      for (let i = 0; i <= count; i++) pushNu(nuHit + span * i / count);
    } else {
      const nuInf = Math.acos(clamp(-1 / Math.max(e, 1 + 1e-9), -1, 1));
      let nu0 = -nuInf + 0.02, nu1 = nuInf - 0.02;
      if (rp < bodyR) {
        const c = clamp((p / bodyR - 1) / Math.max(e, CIRC_EPS), -1, 1);
        nu0 = Math.max(nu0, Math.acos(c));
      }
      for (let i = 0; i <= count; i++) pushNu(nu0 + (nu1 - nu0) * i / count);
    }
    if (pts.length < 2) pts.push([rx, ry, rz], [rx, ry, rz]);
    return pts;
  };
  return {
    semiMajorAxisM: finite(a, Number.POSITIVE_INFINITY),
    eccentricity: finite(e),
    inclinationRad: finite(inclinationRad),
    raanRad: finite(raanRad),
    argPeriapsisRad: finite(argPeriapsisRad),
    trueAnomalyRad: finite(trueAnomalyRad),
    apoapsisAltM: Number.isFinite(apoapsisAltM) ? apoapsisAltM : Number.POSITIVE_INFINITY,
    periapsisAltM: finite(periapsisAltM),
    periodSec: Number.isFinite(periodSec) ? periodSec : Number.POSITIVE_INFINITY,
    timeToApoapsisSec: Number.isFinite(timeToApoapsisSec) ? timeToApoapsisSec : Number.POSITIVE_INFINITY,
    timeToPeriapsisSec: finite(timeToPeriapsisSec),
    isHyperbolic, isSuborbital, samplePointsEci,
  };
}

function eciToMap(p: ArrayLike<number>, out = new Vector3()) {
  return out.set(p[0]! / MAP_METERS_PER_UNIT, p[2]! / MAP_METERS_PER_UNIT, -p[1]! / MAP_METERS_PER_UNIT);
}

function latLonGrid(radius: number) {
  const pts: number[] = [];
  const meridians = 12, parallels = 8, segs = 64;
  for (let m = 0; m < meridians; m++) {
    const lon = TAU * m / meridians;
    for (let i = 0; i < segs; i++) {
      for (const t of [i, i + 1]) {
        const lat = -Math.PI / 2 + Math.PI * t / segs;
        pts.push(radius * Math.cos(lat) * Math.cos(lon), radius * Math.sin(lat),
          -radius * Math.cos(lat) * Math.sin(lon));
      }
    }
  }
  for (let p = 1; p < parallels; p++) {
    const lat = -Math.PI / 2 + Math.PI * p / parallels;
    const rr = radius * Math.cos(lat), y = radius * Math.sin(lat);
    for (let i = 0; i < segs; i++) {
      for (const t of [i, i + 1]) {
        const lon = TAU * t / segs;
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
  if (line instanceof Line && 'computeLineDistances' in line) {
    (line as Line).computeLineDistances();
  }
}

/** Scaled 3D orbital map: 1 unit = 1000 km. ECI Z-up maps to Three Y-up. */
export class OrbitMapScene extends Group {
  readonly planet: Mesh;
  private readonly trail: Line;
  private readonly impact: Line;
  private readonly vessel: Mesh;
  private readonly prograde: Line;
  private readonly apoapsis: Mesh;
  private readonly periapsis: Mesh;
  private readonly impactMark: Mesh;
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
    this.impact = new Line(new BufferGeometry(), new LineDashedMaterial({
      color: 0xffb347, dashSize: 0.08, gapSize: 0.05,
    }));
    this.vessel = new Mesh(new SphereGeometry(0.045, 16, 12), new MeshPhongMaterial({
      color: 0xf2f4f7, emissive: 0x223044,
    }));
    this.prograde = new Line(new BufferGeometry(), new LineBasicMaterial({ color: 0x9dff7a }));
    this.apoapsis = new Mesh(new SphereGeometry(0.038, 12, 10), new MeshBasicMaterial({ color: 0xff6b4a }));
    this.periapsis = new Mesh(new SphereGeometry(0.038, 12, 10), new MeshBasicMaterial({ color: 0x6dffb0 }));
    this.impactMark = new Mesh(new SphereGeometry(0.03, 10, 8), new MeshBasicMaterial({ color: 0xffb347 }));
    this.vessel.name = 'vessel-marker';
    this.apoapsis.name = 'apoapsis-marker';
    this.periapsis.name = 'periapsis-marker';
    this.impactMark.name = 'impact-marker';
    this.add(this.planet, glow, rim, grid, equator, this.trail, this.impact, this.vessel,
      this.prograde, this.apoapsis, this.periapsis, this.impactMark);
    writeLine(this.trail, [new Vector3(), new Vector3(0.01, 0, 0)]);
    writeLine(this.prograde, [new Vector3(), new Vector3(0.08, 0, 0)]);
    writeLine(this.impact, [new Vector3(), new Vector3()]);
  }

  update(posEciM: ArrayLike<number>, velEciMS: ArrayLike<number>, muM3S2: number, bodyRadiusM: number) {
    const orbit = computeOsculatingOrbit(posEciM, velEciMS, muM3S2, bodyRadiusM);
    this.bodyRadiusM = bodyRadiusM;
    this.lastPos = [finite(posEciM[0]!), finite(posEciM[1]!), finite(posEciM[2]!)];
    const samples = orbit.samplePointsEci(192).map(p => eciToMap(p));
    writeLine(this.trail, samples);
    const closed = orbit.periapsisAltM > KARMAN_M && !orbit.isHyperbolic;
    (this.trail.material as LineBasicMaterial).color = new Color(closed ? 0x5ce1ff : 0xffb347);
    const vesselPos = eciToMap(this.lastPos);
    this.vessel.position.copy(vesselPos);
    const tick = new Vector3(
      finite(velEciMS[0]!), finite(velEciMS[2]!), -finite(velEciMS[1]!),
    );
    if (tick.lengthSq() > 0) tick.normalize().multiplyScalar(0.12);
    writeLine(this.prograde, [vesselPos, vesselPos.clone().add(tick)]);
    const peR = orbit.periapsisAltM + this.bodyRadiusM;
    const apR = orbit.isHyperbolic ? peR * 4 : orbit.apoapsisAltM + this.bodyRadiusM;
    const peEci = orbit.eccentricity < CIRC_EPS ? this.lastPos
      : perifocalToEci(peR, 0, orbit.raanRad, orbit.inclinationRad, orbit.argPeriapsisRad);
    const apEci = orbit.eccentricity < CIRC_EPS
      ? [-this.lastPos[0], -this.lastPos[1], -this.lastPos[2]] as Vec3Tuple
      : perifocalToEci(Number.isFinite(apR) ? apR : peR * 4, Math.PI, orbit.raanRad,
        orbit.inclinationRad, orbit.argPeriapsisRad);
    this.periapsis.position.copy(eciToMap(peEci));
    this.apoapsis.position.copy(eciToMap(apEci));
    this.apoapsis.visible = !orbit.isHyperbolic;
    const showImpact = orbit.isSuborbital && orbit.periapsisAltM < 0;
    this.impact.visible = this.impactMark.visible = showImpact;
    if (showImpact) {
      const hit = samples[samples.length - 1] ?? vesselPos;
      const surface = hit.clone().normalize().multiplyScalar(bodyRadiusM / MAP_METERS_PER_UNIT);
      this.impactMark.position.copy(surface);
      writeLine(this.impact, [hit, surface]);
    }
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
    const materials = new Set<LineBasicMaterial | MeshPhongMaterial | MeshBasicMaterial | LineDashedMaterial>();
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
