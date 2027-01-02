export interface EnuBasis {
  readonly east: [number, number, number];
  readonly north: [number, number, number];
  readonly up: [number, number, number];
}

export const DEG_TO_RAD = Math.PI / 180;
export const RAD_TO_DEG = 180 / Math.PI;

export function geodeticToEcef(
  latRad: number,
  lonRad: number,
  altM: number,
  bodyRadiusM: number,
): [number, number, number] {
  const r = bodyRadiusM + altM;
  const cosLat = Math.cos(latRad);
  return [
    r * cosLat * Math.cos(lonRad),
    r * cosLat * Math.sin(lonRad),
    r * Math.sin(latRad),
  ];
}

export function ecefToEci(
  ecef: readonly [number, number, number],
  earthRotationAngleRad: number,
): [number, number, number] {
  const c = Math.cos(earthRotationAngleRad);
  const s = Math.sin(earthRotationAngleRad);
  return [
    ecef[0] * c - ecef[1] * s,
    ecef[0] * s + ecef[1] * c,
    ecef[2],
  ];
}

export function eciToEcef(
  eci: readonly [number, number, number],
  earthRotationAngleRad: number,
): [number, number, number] {
  const c = Math.cos(earthRotationAngleRad);
  const s = Math.sin(earthRotationAngleRad);
  return [
    eci[0] * c + eci[1] * s,
    -eci[0] * s + eci[1] * c,
    eci[2],
  ];
}

export function ecefToGeodetic(
  ecef: readonly [number, number, number],
  bodyRadiusM: number,
): { readonly latRad: number; readonly lonRad: number; readonly altM: number } {
  const [x, y, z] = ecef;
  const r = Math.hypot(x, y, z);
  const latRad = r > 0 ? Math.asin(Math.max(-1, Math.min(1, z / r))) : 0;
  const lonRad = Math.atan2(y, x);
  return { latRad, lonRad, altM: r - bodyRadiusM };
}

export function computeEnuBasisInEci(
  latRad: number,
  lonRad: number,
  earthRotationAngleRad: number,
): EnuBasis {
  const sinLat = Math.sin(latRad);
  const cosLat = Math.cos(latRad);
  const sinLon = Math.sin(lonRad);
  const cosLon = Math.cos(lonRad);

  const eastEcef: [number, number, number] = [-sinLon, cosLon, 0];
  const northEcef: [number, number, number] = [
    -sinLat * cosLon,
    -sinLat * sinLon,
    cosLat,
  ];
  const upEcef: [number, number, number] = [
    cosLat * cosLon,
    cosLat * sinLon,
    sinLat,
  ];

  return {
    east: ecefToEci(eastEcef, earthRotationAngleRad),
    north: ecefToEci(northEcef, earthRotationAngleRad),
    up: ecefToEci(upEcef, earthRotationAngleRad),
  };
}

export function enuToEciVector(
  enu: readonly [number, number, number],
  basis: EnuBasis,
): [number, number, number] {
  return [
    enu[0] * basis.east[0] + enu[1] * basis.north[0] + enu[2] * basis.up[0],
    enu[0] * basis.east[1] + enu[1] * basis.north[1] + enu[2] * basis.up[1],
    enu[0] * basis.east[2] + enu[1] * basis.north[2] + enu[2] * basis.up[2],
  ];
}

export function eciToEnuVector(
  eci: readonly [number, number, number],
  basis: EnuBasis,
): [number, number, number] {
  return [
    eci[0] * basis.east[0] + eci[1] * basis.east[1] + eci[2] * basis.east[2],
    eci[0] * basis.north[0] + eci[1] * basis.north[1] + eci[2] * basis.north[2],
    eci[0] * basis.up[0] + eci[1] * basis.up[1] + eci[2] * basis.up[2],
  ];
}

export function dot3(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function cross3(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
): [number, number, number] {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

export function normalize3(v: readonly [number, number, number]): [number, number, number] {
  const len = Math.hypot(v[0], v[1], v[2]);
  if (len <= 1e-15) {
    return [0, 0, 1];
  }
  return [v[0] / len, v[1] / len, v[2] / len];
}

/**
 * Constructs a unit quaternion [x, y, z, w] mapping body axes (+X left, +Y up, +Z forward)
 * into a target frame given orthonormal column vectors (xAxis, yAxis, zAxis).
 */
export function quatFromBasis(
  xAxis: readonly [number, number, number],
  yAxis: readonly [number, number, number],
  zAxis: readonly [number, number, number],
): [number, number, number, number] {
  const m00 = xAxis[0];
  const m01 = yAxis[0];
  const m02 = zAxis[0];
  const m10 = xAxis[1];
  const m11 = yAxis[1];
  const m12 = zAxis[1];
  const m20 = xAxis[2];
  const m21 = yAxis[2];
  const m22 = zAxis[2];

  const trace = m00 + m11 + m22;
  let qx: number;
  let qy: number;
  let qz: number;
  let qw: number;

  if (trace > 0) {
    const s = 0.5 / Math.sqrt(trace + 1.0);
    qw = 0.25 / s;
    qx = (m21 - m12) * s;
    qy = (m02 - m20) * s;
    qz = (m10 - m01) * s;
  } else if (m00 > m11 && m00 > m22) {
    const s = 2.0 * Math.sqrt(1.0 + m00 - m11 - m22);
    qw = (m21 - m12) / s;
    qx = 0.25 * s;
    qy = (m01 + m10) / s;
    qz = (m02 + m20) / s;
  } else if (m11 > m22) {
    const s = 2.0 * Math.sqrt(1.0 + m11 - m00 - m22);
    qw = (m02 - m20) / s;
    qx = (m01 + m10) / s;
    qy = 0.25 * s;
    qz = (m12 + m21) / s;
  } else {
    const s = 2.0 * Math.sqrt(1.0 + m22 - m00 - m11);
    qw = (m10 - m01) / s;
    qx = (m02 + m20) / s;
    qy = (m12 + m21) / s;
    qz = 0.25 * s;
  }

  return normalizeQuat([qx, qy, qz, qw]);
}

export function normalizeQuat(
  q: readonly [number, number, number, number],
): [number, number, number, number] {
  const len = Math.hypot(q[0], q[1], q[2], q[3]);
  if (len <= 1e-15) {
    return [0, 0, 0, 1];
  }
  return [q[0] / len, q[1] / len, q[2] / len, q[3] / len];
}

export function rotateVecByQuat(
  v: readonly [number, number, number],
  q: readonly [number, number, number, number],
): [number, number, number] {
  const [qx, qy, qz, qw] = q;
  const tx = 2 * (qy * v[2] - qz * v[1]);
  const ty = 2 * (qz * v[0] - qx * v[2]);
  const tz = 2 * (qx * v[1] - qy * v[0]);
  return [
    v[0] + qw * tx + (qy * tz - qz * ty),
    v[1] + qw * ty + (qz * tx - qx * tz),
    v[2] + qw * tz + (qx * ty - qy * tx),
  ];
}

export function rotateVecByQuatInverse(
  v: readonly [number, number, number],
  q: readonly [number, number, number, number],
): [number, number, number] {
  return rotateVecByQuat(v, [-q[0], -q[1], -q[2], q[3]]);
}

export function integrateQuatBodyRates(
  q: readonly [number, number, number, number],
  omegaBodyRadS: readonly [number, number, number],
  dtSec: number,
): [number, number, number, number] {
  const [qx, qy, qz, qw] = q;
  const [wx, wy, wz] = omegaBodyRadS;
  const halfDt = 0.5 * dtSec;
  const dqx = halfDt * (qw * wx + qy * wz - qz * wy);
  const dqy = halfDt * (qw * wy + qz * wx - qx * wz);
  const dqz = halfDt * (qw * wz + qx * wy - qy * wx);
  const dqw = halfDt * (-qx * wx - qy * wy - qz * wz);
  return normalizeQuat([qx + dqx, qy + dqy, qz + dqz, qw + dqw]);
}

export type Quat = readonly [number, number, number, number];

export function composeQuat(a: Quat, b: Quat): Quat {
  const [x, y, z, w] = a;
  const [i, j, k, l] = b;
  return normalizeQuat([
    w * i + x * l + y * k - z * j,
    w * j + y * l + z * i - x * k,
    w * k + z * l + x * j - y * i,
    w * l - x * i - y * j - z * k,
  ]);
}

export function enuRotation(basis: EnuBasis): Quat {
  return quatFromBasis(basis.east, basis.north, basis.up);
}

export function localAttitude(eci: Quat, basis: EnuBasis): Quat {
  const [x, y, z, w] = enuRotation(basis);
  return composeQuat([-x, -y, -z, w], eci);
}
