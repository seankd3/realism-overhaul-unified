import type { VesselBlueprint } from '../contracts/hardware.ts';
import type { IWorldQuery, TerrainSample, Vec3Tuple } from '../contracts/world.ts';
import { GEAR_STATIONS, GEAR_TRACK_HALF_M } from '../data/craft.ts';
import { EARTH_BODY, PAD_DECK_M } from '../data/worlds.ts';
import {
  computeEnuBasisInEci,
  DEG_TO_RAD,
  ecefToEci,
  ecefToGeodetic,
  eciToEcef,
  eciToEnuVector,
  enuToEciVector,
  geodeticToEcef,
  composeQuat, enuRotation, integrateQuatBodyRates, localAttitude, quatFromBasis, type Quat,
  rotateVecByQuat,
  type EnuBasis,
} from './coords.ts';

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function atmosphereVelocityEci(
  posEci: readonly [number, number, number],
): [number, number, number] {
  const w = EARTH_BODY.rotationRateRadS;
  return [-w * posEci[1], w * posEci[0], 0];
}

export interface LocalSurfaceFrame {
  readonly theta: number;
  readonly posEci: [number, number, number];
  readonly velEci: [number, number, number];
  readonly posEcef: [number, number, number];
  readonly latRad: number;
  readonly lonRad: number;
  readonly altM: number;
  readonly basis: EnuBasis;
  readonly terrain: TerrainSample;
  readonly velRelEci: [number, number, number];
  readonly velSurfEnu: [number, number, number];
}

export function computeLocalSurfaceFrame(
  stateEci: Float64Array,
  epochSec: number,
  worldQuery: IWorldQuery,
): LocalSurfaceFrame {
  const theta = EARTH_BODY.rotationRateRadS * epochSec;
  const posEci: [number, number, number] = [stateEci[0]!, stateEci[1]!, stateEci[2]!];
  const velEci: [number, number, number] = [stateEci[3]!, stateEci[4]!, stateEci[5]!];
  const posEcef = eciToEcef(posEci, theta);
  const { latRad, lonRad, altM } = ecefToGeodetic(posEcef, EARTH_BODY.radiusM);
  const basis = computeEnuBasisInEci(latRad, lonRad, theta);
  const terrain = worldQuery.sampleTerrain('earth', latRad, lonRad);
  const velAtm = atmosphereVelocityEci(posEci);
  const velRelEci: [number, number, number] = [
    velEci[0] - velAtm[0],
    velEci[1] - velAtm[1],
    velEci[2] - velAtm[2],
  ];
  const velSurfEnu = eciToEnuVector(velRelEci, basis);
  return {
    theta,
    posEci,
    velEci,
    posEcef,
    latRad,
    lonRad,
    altM,
    basis,
    terrain,
    velRelEci,
    velSurfEnu,
  };
}

/** Gravity in the moving tangent frame, subtracting the acceleration of
 * the co-rotating surface and accounting for Coriolis and path curvature. */
export function surfaceGravity(frame: LocalSurfaceFrame, gravity: Vec3Tuple) {
  const centripetal = atmosphereVelocityEci(atmosphereVelocityEci(frame.posEci));
  const coriolis = atmosphereVelocityEci(frame.velRelEci);
  const g = eciToEnuVector([
    gravity[0] - centripetal[0] - 2 * coriolis[0],
    gravity[1] - centripetal[1] - 2 * coriolis[1],
    gravity[2],
  ], frame.basis);
  const [e, n] = frame.velSurfEnu;
  g[2] += (e * e + n * n) / (EARTH_BODY.radiusM + frame.altM);
  return g;
}

/** Height of the blueprint origin above the surface at first contact. */
export function footprintHeight(craft: VesselBlueprint, gearDown: boolean, onPad: boolean, local: Quat) {
  const forward = rotateVecByQuat([0, 0, 1], local)[2];
  const up = rotateVecByQuat([0, 1, 0], local)[2];
  const port = rotateVecByQuat([1, 0, 0], local)[2];
  let height = 0;
  for (const part of craft.parts) {
    if (part.kind === 'gear') {
      if (!gearDown) continue;
      for (const { side, z, wheelScale } of GEAR_STATIONS) {
        const tyre = part.radiusM * wheelScale;
        const hub = port * GEAR_TRACK_HALF_M * side + up * (tyre - craft.gearHeightM) + forward * z;
        height = Math.max(height, tyre - hub);
      }
      continue;
    }
    const projection = rotateVecByQuat(part.offsetBodyM, local)[2];
    const radius = part.radiusM * Math.sqrt(Math.max(0, 1 - forward * forward));
    height = Math.max(height, -projection + radius + Math.abs(forward) * part.lengthM / 2);
  }
  return height + (onPad ? PAD_DECK_M : 0);
}

export function resolveGroundContact(
  frame: LocalSurfaceFrame, height: number, grav: Vec3Tuple, force: Vec3Tuple,
  mass: number, brakes: boolean, dt: number,
) {
  const accelEnu: [number, number, number] = [force[0] / mass, force[1] / mass, force[2] / mass];
  const [east, north, vertical] = frame.velSurfEnu;
  const normal = -(accelEnu[2] + grav[2]);
  const gap = frame.altM - frame.terrain.elevationM - height;
  if (gap > 1e-5 || vertical > 1e-5 || normal < 0) return { onGround: false, accelEnu };
  accelEnu[2] += normal;
  // Apply the impulse required to stop exactly, limited by the friction cone.
  // At rest this cancels tangential gravity even without wheel brakes.
  const x = east / dt + grav[0] + accelEnu[0];
  const y = north / dt + grav[1] + accelEnu[1];
  const limit = normal * (brakes ? 0.55 : frame.terrain.frictionCoeff);
  const fraction = Math.min(1, limit / Math.max(1e-15, Math.hypot(x, y)));
  accelEnu[0] -= fraction * x;
  accelEnu[1] -= fraction * y;
  return { onGround: true, accelEnu };
}

/**
 * Enforces non-penetration of the local terrain height after ECI propagation.
 * Returns updated altitude and whether surface contact occurred.
 */
export function enforceSurfaceBoundary(
  stateEci: Float64Array,
  epochSec: number,
  gearContactM: number,
  worldQuery: IWorldQuery,
  supported = false,
): { readonly altM: number; readonly touchedGround: boolean } {
  const theta = EARTH_BODY.rotationRateRadS * epochSec;
  const posEci: [number, number, number] = [stateEci[0]!, stateEci[1]!, stateEci[2]!];
  const posEcef = eciToEcef(posEci, theta);
  const geo = ecefToGeodetic(posEcef, EARTH_BODY.radiusM);
  const terrain = worldQuery.sampleTerrain('earth', geo.latRad, geo.lonRad);
  const minAltM = terrain.elevationM + gearContactM;

  if (!supported && geo.altM >= minAltM) {
    return { altM: geo.altM, touchedGround: false };
  }

  const clampedEcef = geodeticToEcef(geo.latRad, geo.lonRad, minAltM, EARTH_BODY.radiusM);
  const clampedEci = ecefToEci(clampedEcef, theta);
  const basis = computeEnuBasisInEci(geo.latRad, geo.lonRad, theta);
  const atmVel = atmosphereVelocityEci(clampedEci);
  const velRelEci: [number, number, number] = [
    stateEci[3]! - atmVel[0],
    stateEci[4]! - atmVel[1],
    stateEci[5]! - atmVel[2],
  ];
  const velEnu = eciToEnuVector(velRelEci, basis);
  if (supported || velEnu[2] < 0) {
    velEnu[2] = 0;
  }
  const clampedVelRelEci = enuToEciVector(velEnu, basis);
  stateEci[0] = clampedEci[0];
  stateEci[1] = clampedEci[1];
  stateEci[2] = clampedEci[2];
  stateEci[3] = clampedVelRelEci[0] + atmVel[0];
  stateEci[4] = clampedVelRelEci[1] + atmVel[1];
  stateEci[5] = clampedVelRelEci[2] + atmVel[2];
  return { altM: minAltM, touchedGround: true };
}

/** Euler's rigid-body equations in body axes. Integrate orientation in ECI.
 * While supported, the wheel constraint follows the moving local horizon. */
export function stepAttitude(
  quatEci: Quat, omega: [number, number, number], inertia: Vec3Tuple, torque: Vec3Tuple,
  dt: number, runway?: { before: EnuBasis; after: EnuBasis },
): Quat {
  const [x, y, z] = omega, [ix, iy, iz] = inertia;
  omega[0] += dt * (torque[0] + (iy - iz) * y * z) / ix;
  omega[1] += dt * (torque[1] + (iz - ix) * z * x) / iy;
  omega[2] += dt * (torque[2] + (ix - iy) * x * y) / iz;
  if (!runway) return integrateQuatBodyRates(quatEci, omega, dt);

  const local = localAttitude(quatEci, runway.before);
  const nose = rotateVecByQuat([0, 0, 1], local);
  const heading = Math.atan2(nose[0], nose[1]);
  const desired = Math.asin(clamp(nose[2], -1, 1)) - omega[0] * dt;
  const pitch = clamp(desired, 0, 15 * DEG_TO_RAD);
  if (desired !== pitch) omega[0] = 0;
  omega[1] = omega[2] = 0;
  const s = Math.sin(heading), c = Math.cos(heading), a = Math.sin(pitch), b = Math.cos(pitch);
  return composeQuat(enuRotation(runway.after), quatFromBasis(
    [-c, s, 0], [-s * a, -c * a, b], [s * b, c * b, a],
  ));
}
