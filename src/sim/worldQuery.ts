import type {
  AtmosphereSample,
  BodyId,
  CelestialBodyDef,
  IWorldQuery,
  LaunchSiteDef,
  SiteId,
  TerrainSample,
} from '../contracts/world.ts';
import {
  CELESTIAL_BODIES,
  EARTH_BODY,
  GAMMA_AIR,
  GAS_CONSTANT_AIR_J_KG_K,
  LAUNCH_SITES,
  MOON_BODY,
  STANDARD_GRAVITY_MS2,
  SUN_BODY,
  US1976_STANDARD_LAYERS,
  US1976_UPPER_KNOTS,
} from '../data/worlds.ts';
import { DEG_TO_RAD } from './coords.ts';

export interface WorldQueryOptions {
  readonly includeJ2?: boolean;
  readonly includeThirdBodies?: boolean;
}

const TWO_PI = 2 * Math.PI;
const EARTH_GEOPOTENTIAL_RADIUS_M = 6_356_766;

export class WorldQuery implements IWorldQuery {
  private readonly includeJ2: boolean;
  private readonly includeThirdBodies: boolean;

  constructor(options: WorldQueryOptions = {}) {
    this.includeJ2 = options.includeJ2 ?? true;
    this.includeThirdBodies = options.includeThirdBodies ?? true;
  }

  getBody(bodyId: BodyId): CelestialBodyDef {
    return CELESTIAL_BODIES[bodyId];
  }

  getLaunchSite(siteId: SiteId): LaunchSiteDef {
    return LAUNCH_SITES[siteId];
  }

  sampleTerrain(bodyId: BodyId, latRad: number, lonRad: number): TerrainSample {
    if (bodyId !== 'earth') {
      return { elevationM: 0, surfaceType: 'land', frictionCoeff: 0.5 };
    }

    const cape = LAUNCH_SITES.cape;
    const desert = LAUNCH_SITES.desert;

    const capeDistM = greatCircleDistanceM(
      latRad,
      lonRad,
      cape.latDeg * DEG_TO_RAD,
      cape.lonDeg * DEG_TO_RAD,
      EARTH_BODY.radiusM,
    );
    if (capeDistM <= 2500) {
      return {
        elevationM: cape.elevationM,
        surfaceType: 'coastal',
        frictionCoeff: 0.75,
      };
    }

    const desertDistM = greatCircleDistanceM(
      latRad,
      lonRad,
      desert.latDeg * DEG_TO_RAD,
      desert.lonDeg * DEG_TO_RAD,
      EARTH_BODY.radiusM,
    );
    if (desertDistM <= 6500) {
      return {
        elevationM: desert.elevationM,
        surfaceType: 'runway',
        frictionCoeff: 0.035,
      };
    }

    if (capeDistM < 80_000) {
      const lonDeltaDeg = (lonRad / DEG_TO_RAD) - cape.lonDeg;
      if (lonDeltaDeg > 0.03) {
        return { elevationM: 0, surfaceType: 'ocean', frictionCoeff: 0.2 };
      }
      const dune = Math.max(0, 3 + 4 * Math.sin(latRad * 900) * Math.cos(lonRad * 900));
      return { elevationM: dune, surfaceType: 'coastal', frictionCoeff: 0.6 };
    }

    if (desertDistM < 120_000) {
      const blend = Math.min(1, Math.max(0, (desertDistM - 6500) / 35_000));
      const ridge =
        blend *
        (160 * Math.abs(Math.sin(latRad * 210 + lonRad * 140)) +
          45 * Math.cos(latRad * 480 - lonRad * 310));
      return {
        elevationM: desert.elevationM + Math.max(0, ridge),
        surfaceType: 'desert',
        frictionCoeff: 0.55,
      };
    }

    const macroRelief = 200 * Math.sin(latRad * 18) * Math.cos(lonRad * 18);
    if (macroRelief < 0) {
      return { elevationM: 0, surfaceType: 'ocean', frictionCoeff: 0.2 };
    }
    return { elevationM: macroRelief, surfaceType: 'land', frictionCoeff: 0.6 };
  }

  sampleAtmosphere(bodyId: BodyId, altM: number): AtmosphereSample {
    const body = CELESTIAL_BODIES[bodyId];
    if (bodyId !== 'earth' || altM >= body.atmosphereHeightM) {
      return {
        altitudeM: altM,
        densityKgM3: 0,
        pressurePa: 0,
        temperatureK: 0,
        speedOfSoundMS: 0,
      };
    }

    const hGeom = Math.max(0, altM);

    if (hGeom <= 86_000) {
      const hGeopot =
        (EARTH_GEOPOTENTIAL_RADIUS_M * hGeom) / (EARTH_GEOPOTENTIAL_RADIUS_M + hGeom);
      let layerIndex = 0;
      for (let i = US1976_STANDARD_LAYERS.length - 1; i >= 0; i--) {
        const candidate = US1976_STANDARD_LAYERS[i];
        if (candidate && hGeopot >= candidate.baseGeopotentialM) {
          layerIndex = i;
          break;
        }
      }

      const layer = US1976_STANDARD_LAYERS[layerIndex]!;
      const dh = hGeopot - layer.baseGeopotentialM;
      const temperatureK = layer.baseTempK + layer.lapseRateKPerM * dh;

      let pressurePa: number;
      if (Math.abs(layer.lapseRateKPerM) < 1e-12) {
        pressurePa =
          layer.basePressurePa *
          Math.exp((-STANDARD_GRAVITY_MS2 * dh) / (GAS_CONSTANT_AIR_J_KG_K * layer.baseTempK));
      } else {
        const exponent = -STANDARD_GRAVITY_MS2 / (GAS_CONSTANT_AIR_J_KG_K * layer.lapseRateKPerM);
        pressurePa = layer.basePressurePa * Math.pow(temperatureK / layer.baseTempK, exponent);
      }

      const densityKgM3 = pressurePa / (GAS_CONSTANT_AIR_J_KG_K * temperatureK);
      const speedOfSoundMS = Math.sqrt(GAMMA_AIR * GAS_CONSTANT_AIR_J_KG_K * temperatureK);

      return {
        altitudeM: altM,
        densityKgM3,
        pressurePa,
        temperatureK,
        speedOfSoundMS,
      };
    }

    // Smooth log-linear scale-height interpolation from 86 km to 140 km
    let lowerIdx = 0;
    for (let i = US1976_UPPER_KNOTS.length - 2; i >= 0; i--) {
      const knot = US1976_UPPER_KNOTS[i];
      if (knot && hGeom >= knot.geometricAltM) {
        lowerIdx = i;
        break;
      }
    }

    const k0 = US1976_UPPER_KNOTS[lowerIdx]!;
    const k1 = US1976_UPPER_KNOTS[lowerIdx + 1]!;
    const t = (hGeom - k0.geometricAltM) / (k1.geometricAltM - k0.geometricAltM);

    const temperatureK = k0.temperatureK + t * (k1.temperatureK - k0.temperatureK);
    const pressurePa = Math.exp(
      Math.log(k0.pressurePa) + t * (Math.log(k1.pressurePa) - Math.log(k0.pressurePa)),
    );
    const densityKgM3 = Math.exp(
      Math.log(k0.densityKgM3) + t * (Math.log(k1.densityKgM3) - Math.log(k0.densityKgM3)),
    );
    const speedOfSoundMS = Math.sqrt(GAMMA_AIR * GAS_CONSTANT_AIR_J_KG_K * temperatureK);

    return {
      altitudeM: altM,
      densityKgM3,
      pressurePa,
      temperatureK,
      speedOfSoundMS,
    };
  }

  getBodyPositionEci(bodyId: BodyId, epochSec: number): [number, number, number] {
    if (bodyId === 'earth') {
      return [0, 0, 0];
    }
    const body = CELESTIAL_BODIES[bodyId];
    const orbit = body.orbitRelativeToEarth;
    if (!orbit) {
      return [0, 0, 0];
    }
    const meanMotion = TWO_PI / orbit.orbitalPeriodSec;
    const phase = orbit.initialPhaseRad + meanMotion * epochSec;
    const xOrb = orbit.semiMajorAxisM * Math.cos(phase);
    const yOrb = orbit.semiMajorAxisM * Math.sin(phase);
    const cosInc = Math.cos(orbit.inclinationRad);
    const sinInc = Math.sin(orbit.inclinationRad);
    return [xOrb, yOrb * cosInc, yOrb * sinInc];
  }

  computeGravityAccel(
    posEciM: readonly [number, number, number],
    epochSec: number,
    out?: Float64Array,
    outOffset = 0,
  ): [number, number, number] {
    const x = posEciM[0];
    const y = posEciM[1];
    const z = posEciM[2];

    const r2 = x * x + y * y + z * z;
    const r = Math.sqrt(r2);
    if (r <= 1.0) {
      if (out) {
        out[outOffset] = 0;
        out[outOffset + 1] = 0;
        out[outOffset + 2] = 0;
      }
      return [0, 0, 0];
    }

    const invR3 = 1.0 / (r2 * r);
    const centralFactor = -EARTH_BODY.muM3S2 * invR3;
    let ax = centralFactor * x;
    let ay = centralFactor * y;
    let az = centralFactor * z;

    if (this.includeJ2) {
      const z2OverR2 = (z * z) / r2;
      const re2 = EARTH_BODY.radiusM * EARTH_BODY.radiusM;
      const j2Factor = (-1.5 * EARTH_BODY.j2 * EARTH_BODY.muM3S2 * re2) / (r2 * r2 * r);
      const xyTerm = 1.0 - 5.0 * z2OverR2;
      const zTerm = 3.0 - 5.0 * z2OverR2;
      ax += j2Factor * x * xyTerm;
      ay += j2Factor * y * xyTerm;
      az += j2Factor * z * zTerm;
    }

    if (this.includeThirdBodies) {
      const [mx, my, mz] = this.getBodyPositionEci('moon', epochSec);
      const [max, may, maz] = thirdBodyTidalAccel(x, y, z, mx, my, mz, MOON_BODY.muM3S2);
      ax += max;
      ay += may;
      az += maz;

      const [sx, sy, sz] = this.getBodyPositionEci('sun', epochSec);
      const [sax, say, saz] = thirdBodyTidalAccel(x, y, z, sx, sy, sz, SUN_BODY.muM3S2);
      ax += sax;
      ay += say;
      az += saz;
    }

    if (out) {
      out[outOffset] = ax;
      out[outOffset + 1] = ay;
      out[outOffset + 2] = az;
    }
    return [ax, ay, az];
  }
}

function thirdBodyTidalAccel(
  rx: number,
  ry: number,
  rz: number,
  bx: number,
  by: number,
  bz: number,
  muBody: number,
): [number, number, number] {
  const dx = bx - rx;
  const dy = by - ry;
  const dz = bz - rz;
  const d2 = dx * dx + dy * dy + dz * dz;
  const b2 = bx * bx + by * by + bz * bz;
  const invD3 = d2 > 1.0 ? 1.0 / (d2 * Math.sqrt(d2)) : 0;
  const invB3 = b2 > 1.0 ? 1.0 / (b2 * Math.sqrt(b2)) : 0;
  return [
    muBody * (dx * invD3 - bx * invB3),
    muBody * (dy * invD3 - by * invB3),
    muBody * (dz * invD3 - bz * invB3),
  ];
}

function greatCircleDistanceM(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
  radiusM: number,
): number {
  const dLat = lat2 - lat1;
  const dLon = lon2 - lon1;
  const sinDLat = Math.sin(0.5 * dLat);
  const sinDLon = Math.sin(0.5 * dLon);
  const a = sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLon * sinDLon;
  return 2 * radiusM * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
}
