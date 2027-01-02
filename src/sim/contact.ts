import type { VesselBlueprint } from '../contracts/hardware.ts';
import type { SimCommand } from '../contracts/sim.ts';
import type { IWorldQuery, TerrainSample, Vec3Tuple } from '../contracts/world.ts';
import { EARTH_BODY } from '../data/worlds.ts';
import { contactRig, SUSPENSION_TRAVEL_M } from './colliders.ts';
import {
  computeEnuBasisInEci, ecefToEci, ecefToGeodetic, eciToEcef, eciToEnuVector,
  enuToEciVector, geodeticToEcef, composeQuat, cross3, dot3, integrateQuatBodyRates,
  normalize3, rotateVecByQuat, rotateVecByQuatInverse, type EnuBasis, type Quat,
} from './coords.ts';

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
  readonly surfaceM: number;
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
    surfaceM: terrain.elevationM + (terrain.deckM ?? 0),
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

type Vector = [number, number, number];

export function stepAttitude(
  quatEci: Quat, omega: Vector, inertia: Vec3Tuple, torque: Vec3Tuple, dt: number,
): Quat {
  const [x, y, z] = omega, [ix, iy, iz] = inertia;
  omega[0] += dt * (torque[0] + (iy - iz) * y * z) / ix;
  omega[1] += dt * (torque[1] + (iz - ix) * z * x) / iy;
  omega[2] += dt * (torque[2] + (ix - iy) * x * y) / iz;
  return integrateQuatBodyRates(quatEci, omega, dt);
}

function add(v: Vector, direction: Vec3Tuple, scale: number) {
  v[0] += scale * direction[0];
  v[1] += scale * direction[1];
  v[2] += scale * direction[2];
  return v;
}

/** A velocity constraint at one body-space contact, including the rotational
 * contribution to effective mass. Accumulate impulses, never tensile loads. */
function constraint(arm: Vec3Tuple, axis: Vec3Tuple, mass: number, inertia: Vec3Tuple) {
  const j = cross3(arm, axis);
  const spin: Vec3Tuple = [j[0] / inertia[0], j[1] / inertia[1], j[2] / inertia[2]];
  const inverse = 1 / mass + dot3(j, spin);
  let impulse = 0;
  return (v: Vector, omega: Vector, lo: number, hi: number, bias = 0, compliance = 0) => {
    const speed = dot3(axis, v) + dot3(j, omega);
    const delta = -(speed + bias + compliance * impulse) / (inverse + compliance);
    const next = Math.max(lo, Math.min(hi, impulse + delta));
    add(v, axis, (next - impulse) / mass);
    add(omega, spin, next - impulse);
    impulse = next;
    return impulse;
  };
}

export function resolveGroundContact(
  craft: VesselBlueprint, cmd: SimCommand, frame: LocalSurfaceFrame, local: Quat,
  gravity: Vec3Tuple, force: Vec3Tuple, mass: number, center: Vec3Tuple, inertia: Vec3Tuple,
  omega: Vector, dt: number,
) {
  const accel = add([0, 0, 0], force, 1 / mass);
  const gap = frame.altM - frame.surfaceM;
  const free = { accelEnu: rotateVecByQuat(accel, local), supported: false };
  const rig = contactRig(craft);
  if (gap > rig.radiusM + Math.abs(frame.velSurfEnu[2]) * dt) return free;
  const { points, up } = rig.supports(local, cmd);
  const v = rotateVecByQuatInverse(frame.velSurfEnu, local);
  add(v, rotateVecByQuatInverse(gravity, local), dt);
  add(v, accel, dt);
  const incoming: Vector = [...v];
  const contacts = [];
  for (const { point, depth, wheel } of points) {
    const distance = gap - depth;
    const arm = add([...point], center, -1);
    if (distance > dt * (Math.abs(dot3(v, up)) + Math.hypot(...omega) * Math.hypot(...arm)) + 0.001) continue;
    const steer = wheel === 'nose' ? -cmd.yaw * 0.32 : 0;
    const lateral = normalize3(cross3(up, [Math.sin(steer), 0, Math.cos(steer)]));
    const forward = cross3(lateral, up);
    // Implicit spring and damper at each tyre, with a hard compression stop.
    const stiffness = 6e6, damping = 240000;
    const soft = wheel && distance > -SUSPENSION_TRAVEL_M;
    const compliance = soft ? 1 / (dt * (damping + dt * stiffness)) : 0;
    const bias = distance > 0 ? distance / dt : soft ? distance / (dt + damping / stiffness) : 0;
    contacts.push({
      normal: constraint(arm, up, mass, inertia), bias, compliance,
      lateral: constraint(arm, lateral, mass, inertia),
      forward: constraint(arm, forward, mass, inertia),
      rolling: wheel && !cmd.brakes ? frame.terrain.frictionCoeff : 0.6,
      grip: wheel ? 0.85 : 0.6,
    });
  }
  if (!contacts.length) return free;
  let load = 0;
  for (let iteration = 0; iteration < 20; iteration++) {
    load = 0;
    for (const c of contacts) {
      const normal = c.normal(v, omega, 0, Infinity, c.bias, c.compliance);
      load += normal;
      c.lateral(v, omega, -c.grip * normal, c.grip * normal);
      c.forward(v, omega, -c.rolling * normal, c.rolling * normal);
    }
  }
  if (!load) return free;
  add(accel, add(v, incoming, -1), 1 / dt);
  return { accelEnu: rotateVecByQuat(accel, local), supported: true };
}

/** Propagate the reference point about its mass center. Parallel transport
 * along the ground keeps a straight wheel track on a spherical runway. */
export function supportedAttitude(local: Quat, omega: Vector, frame: LocalSurfaceFrame, dt: number) {
  const angle = -frame.velSurfEnu[0] * Math.tan(frame.latRad) * dt / (EARTH_BODY.radiusM + frame.altM);
  return composeQuat([0, 0, Math.sin(angle / 2), Math.cos(angle / 2)], integrateQuatBodyRates(local, omega, dt));
}

export function enforceSurfaceBoundary(
  state: Float64Array, frame: LocalSurfaceFrame, height: number, hardStop: number, predictedAltitude: number,
) {
  const minimum = frame.surfaceM + height;
  const altM = Math.max(frame.surfaceM + hardStop, predictedAltitude);
  const pos = ecefToEci(geodeticToEcef(frame.latRad, frame.lonRad, altM, EARTH_BODY.radiusM), frame.theta);
  const velocity = enuToEciVector(frame.velSurfEnu, frame.basis);
  state.set([...pos, ...add(velocity, atmosphereVelocityEci(pos), 1)]);
  return { altM, touchedGround: altM - minimum <= 0.001 };
}
