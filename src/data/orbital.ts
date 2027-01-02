import type { OrbitalElements } from '../contracts/sim.ts';
import type { Vec3Tuple } from '../contracts/world.ts';
import { EARTH_BODY } from './worlds.ts';

const TAU = Math.PI * 2;
const KARMAN_M = 100_000;
const CIRC_EPS = 1e-8;
const NODE_EPS = 1e-10;
const MAX_TRAIL = 384;

export interface OsculatingOrbit extends OrbitalElements {
  readonly timeToApoapsisSec: number;
  readonly timeToPeriapsisSec: number;
  readonly isHyperbolic: boolean;
  readonly isSuborbital: boolean;
  samplePointsEci(segments: number): readonly Vec3Tuple[];
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const finite = (x: number, fallback = 0) => (Number.isFinite(x) ? x : fallback);
const wrapTau = (x: number) => {
  const t = x % TAU;
  return t < 0 ? t + TAU : t;
};

export function perifocalToEci(
  radius: number,
  nu: number,
  raan: number,
  inc: number,
  argp: number,
): Vec3Tuple {
  const cO = Math.cos(raan), sO = Math.sin(raan);
  const ci = Math.cos(inc), si = Math.sin(inc);
  const cw = Math.cos(argp), sw = Math.sin(argp);
  const px = cO * cw - sO * sw * ci, py = sO * cw + cO * sw * ci, pz = sw * si;
  const qx = -cO * sw - sO * cw * ci, qy = -sO * sw + cO * cw * ci, qz = cw * si;
  const cn = Math.cos(nu), sn = Math.sin(nu);
  return [
    radius * (cn * px + sn * qx),
    radius * (cn * py + sn * qy),
    radius * (cn * pz + sn * qz),
  ];
}

function radiusAt(p: number, e: number, nu: number) {
  return p / Math.max(1e-12, 1 + e * Math.cos(nu));
}

function meanMotion(mu: number, a: number) {
  return Math.sqrt(mu / Math.abs(a * a * a));
}

function timeSincePeriapsis(
  a: number,
  e: number,
  nu: number,
  r: number,
  rdotv: number,
  mu: number,
  isBound: boolean,
): number {
  if (isBound) {
    let E: number;
    if (e >= 1 - 1e-9) {
      const cosE = clamp(1 - r / Math.max(1e-6, a), -1, 1);
      E = rdotv >= 0 ? Math.acos(cosE) : TAU - Math.acos(cosE);
    } else {
      E = Math.atan2(Math.sqrt(Math.max(0, 1 - e * e)) * Math.sin(nu), e + Math.cos(nu));
    }
    let M = E - Math.min(e, 1) * Math.sin(E);
    if (M < 0) M += TAU;
    return M / meanMotion(mu, a);
  }
  const t = Math.tan(nu * 0.5);
  const F = 2 * Math.atanh(clamp(Math.sqrt((e - 1) / (e + 1)) * t, -0.999999, 0.999999));
  return (e * Math.sinh(F) - F) / meanMotion(mu, a);
}

/** Pure 64-bit Keplerian osculating elements from ECI position and velocity. Never returns NaN. */
export function computeOrbitalElements(
  posEciM: ArrayLike<number>,
  velEciMS: ArrayLike<number>,
  muM3S2: number = EARTH_BODY.muM3S2,
  bodyRadiusM: number = EARTH_BODY.radiusM,
): OrbitalElements {
  const rx = finite(posEciM[0]!), ry = finite(posEciM[1]!), rz = finite(posEciM[2]!);
  const vx = finite(velEciMS[0]!), vy = finite(velEciMS[1]!), vz = finite(velEciMS[2]!);
  const mu = Math.max(1, finite(muM3S2, EARTH_BODY.muM3S2));
  const bodyR = Math.max(1, finite(bodyRadiusM, EARTH_BODY.radiusM));
  const r = Math.max(1e-6, Math.hypot(rx, ry, rz));
  const v2 = vx * vx + vy * vy + vz * vz;
  const rdotv = rx * vx + ry * vy + rz * vz;

  const hx = ry * vz - rz * vy;
  const hy = rz * vx - rx * vz;
  const hz = rx * vy - ry * vx;
  const h = Math.hypot(hx, hy, hz);

  const nx = -hy;
  const ny = hx;
  const n = Math.hypot(nx, ny);

  const c1 = v2 - mu / r;
  const ex = (c1 * rx - rdotv * vx) / mu;
  const ey = (c1 * ry - rdotv * vy) / mu;
  const ez = (c1 * rz - rdotv * vz) / mu;
  const eccentricity = Math.hypot(ex, ey, ez);

  const specificEnergyJPerKg = 0.5 * v2 - mu / r;
  const energyEps = 1e-10 * mu / r;
  const isBound = specificEnergyJPerKg < -energyEps;
  const parabolic = Math.abs(specificEnergyJPerKg) <= energyEps;
  const semiMajorAxisM = parabolic ? Number.POSITIVE_INFINITY : -mu / (2 * specificEnergyJPerKg);

  const inclinationRad = h > 1e-12 ? Math.acos(clamp(hz / h, -1, 1)) : 0;
  const equatorial = h <= 1e-12 || n <= NODE_EPS * h || inclinationRad < 1e-8 || Math.PI - inclinationRad < 1e-8;

  let raanRad = 0;
  if (!equatorial) {
    raanRad = wrapTau(Math.atan2(ny, nx));
  }

  let argPeriapsisRad = 0;
  if (eccentricity >= CIRC_EPS) {
    if (!equatorial) {
      argPeriapsisRad = Math.acos(clamp((nx * ex + ny * ey) / (n * eccentricity), -1, 1));
      if (ez < 0) argPeriapsisRad = TAU - argPeriapsisRad;
    } else {
      argPeriapsisRad = wrapTau(Math.atan2(ey, ex) * (hz >= 0 ? 1 : -1));
    }
  }

  let trueAnomalyRad = 0;
  if (eccentricity >= CIRC_EPS) {
    trueAnomalyRad = Math.acos(clamp((ex * rx + ey * ry + ez * rz) / (eccentricity * r), -1, 1));
    if (rdotv < 0) trueAnomalyRad = TAU - trueAnomalyRad;
  } else if (!equatorial) {
    trueAnomalyRad = Math.acos(clamp((nx * rx + ny * ry) / (n * r), -1, 1));
    if (rz < 0) trueAnomalyRad = TAU - trueAnomalyRad;
  } else {
    trueAnomalyRad = wrapTau(Math.atan2(ry, rx) * (hz >= 0 ? 1 : -1));
  }

  let apoapsisAltM: number;
  let periapsisAltM: number;
  let periodSec: number;

  if (isBound) {
    const eBound = Math.min(eccentricity, 1);
    apoapsisAltM = semiMajorAxisM * (1 + eBound) - bodyR;
    periapsisAltM = semiMajorAxisM * (1 - eBound) - bodyR;
    periodSec = TAU / meanMotion(mu, semiMajorAxisM);
  } else {
    const p = (h * h) / mu;
    periapsisAltM = p / (1 + eccentricity) - bodyR;
    apoapsisAltM = Number.POSITIVE_INFINITY;
    periodSec = Number.POSITIVE_INFINITY;
  }

  return {
    semiMajorAxisM: Number.isFinite(semiMajorAxisM) ? semiMajorAxisM : Number.POSITIVE_INFINITY,
    eccentricity: finite(eccentricity),
    inclinationRad: finite(inclinationRad),
    raanRad: finite(raanRad),
    argPeriapsisRad: finite(argPeriapsisRad),
    trueAnomalyRad: finite(trueAnomalyRad),
    apoapsisAltM: Number.isFinite(apoapsisAltM) ? apoapsisAltM : Number.POSITIVE_INFINITY,
    periapsisAltM: finite(periapsisAltM),
    specificEnergyJPerKg: finite(specificEnergyJPerKg),
    periodSec: Number.isFinite(periodSec) ? periodSec : Number.POSITIVE_INFINITY,
  };
}

/** Full osculating orbit view including apsis ETAs and finite ECI polyline sampling. */
export function computeOsculatingOrbit(
  posEciM: ArrayLike<number>,
  velEciMS: ArrayLike<number>,
  muM3S2: number = EARTH_BODY.muM3S2,
  bodyRadiusM: number = EARTH_BODY.radiusM,
): OsculatingOrbit {
  const rx = finite(posEciM[0]!), ry = finite(posEciM[1]!), rz = finite(posEciM[2]!);
  const vx = finite(velEciMS[0]!), vy = finite(velEciMS[1]!), vz = finite(velEciMS[2]!);
  const mu = Math.max(1, finite(muM3S2, EARTH_BODY.muM3S2));
  const bodyR = Math.max(1, finite(bodyRadiusM, EARTH_BODY.radiusM));
  const r = Math.max(1e-6, Math.hypot(rx, ry, rz));
  const rdotv = rx * vx + ry * vy + rz * vz;
  const h = Math.hypot(ry * vz - rz * vy, rz * vx - rx * vz, rx * vy - ry * vx);
  const p = (h * h) / mu;

  const el = computeOrbitalElements(posEciM, velEciMS, mu, bodyR);
  const isBound = Number.isFinite(el.periodSec) && el.semiMajorAxisM > 0;
  const isHyperbolic = !isBound;
  const isSuborbital = isBound && el.periapsisAltM < KARMAN_M;

  let timeToPeriapsisSec = 0;
  let timeToApoapsisSec = 0;
  if (el.eccentricity < CIRC_EPS) {
    timeToPeriapsisSec = 0;
    timeToApoapsisSec = 0;
  } else if (isBound) {
    const since = timeSincePeriapsis(el.semiMajorAxisM, el.eccentricity, el.trueAnomalyRad, r, rdotv, mu, true);
    timeToPeriapsisSec = since < 1e-6 ? 0 : Math.max(0, el.periodSec - since);
    const toApo = el.periodSec * 0.5 - since;
    timeToApoapsisSec = toApo < 0 ? toApo + el.periodSec : toApo;
  } else if (Number.isFinite(el.semiMajorAxisM) && el.semiMajorAxisM < 0) {
    const nu = el.trueAnomalyRad > Math.PI ? el.trueAnomalyRad - TAU : el.trueAnomalyRad;
    const since = timeSincePeriapsis(el.semiMajorAxisM, Math.max(el.eccentricity, 1 + 1e-12), nu, r, rdotv, mu, false);
    timeToPeriapsisSec = since < 0 ? -since : 0;
    timeToApoapsisSec = Number.POSITIVE_INFINITY;
  } else {
    timeToPeriapsisSec = 0;
    timeToApoapsisSec = Number.POSITIVE_INFINITY;
  }

  const samplePointsEci = (segments: number): readonly Vec3Tuple[] => {
    const count = Math.max(2, Math.min(MAX_TRAIL, Math.floor(finite(segments, 64))));
    const pts: Vec3Tuple[] = [];
    if (isBound && p < 1e-3 * bodyR) {
      const ux = rx / r, uy = ry / r, uz = rz / r;
      const topR = Math.max(bodyR, el.apoapsisAltM + bodyR);
      const half = Math.max(1, Math.floor(count / 2));
      for (let i = 0; i <= half; i++) {
        const rad = bodyR + (topR - bodyR) * (i / half);
        pts.push([ux * rad, uy * rad, uz * rad]);
      }
      for (let i = half - 1; i >= 0; i--) {
        const rad = bodyR + (topR - bodyR) * (i / half);
        pts.push([ux * rad, uy * rad, uz * rad]);
      }
      return pts;
    }
    const pushNu = (nu: number) => {
      const rad = radiusAt(p, el.eccentricity, nu);
      if (rad >= bodyR * 0.999) {
        pts.push(perifocalToEci(rad, nu, el.raanRad, el.inclinationRad, el.argPeriapsisRad));
      }
    };
    if (isBound && el.periapsisAltM >= 0) {
      for (let i = 0; i <= count; i++) pushNu((TAU * i) / count);
    } else if (isBound) {
      const c = clamp((p / bodyR - 1) / Math.max(el.eccentricity, CIRC_EPS), -1, 1);
      const nuHit = Math.acos(c);
      const span = TAU - 2 * nuHit;
      for (let i = 0; i <= count; i++) pushNu(nuHit + (span * i) / count);
    } else {
      const nuInf = Math.acos(clamp(-1 / Math.max(el.eccentricity, 1 + 1e-9), -1, 1));
      let nu0 = -nuInf + 0.02;
      const nu1 = nuInf - 0.02;
      if (el.periapsisAltM < 0) {
        const c = clamp((p / bodyR - 1) / Math.max(el.eccentricity, CIRC_EPS), -1, 1);
        nu0 = Math.max(nu0, Math.acos(c));
      }
      for (let i = 0; i <= count; i++) pushNu(nu0 + ((nu1 - nu0) * i) / count);
    }
    if (pts.length < 2) pts.push([rx, ry, rz], [rx, ry, rz]);
    return pts;
  };

  return {
    ...el,
    timeToApoapsisSec: Number.isFinite(timeToApoapsisSec) ? timeToApoapsisSec : Number.POSITIVE_INFINITY,
    timeToPeriapsisSec: finite(timeToPeriapsisSec),
    isHyperbolic,
    isSuborbital,
    samplePointsEci,
  };
}
