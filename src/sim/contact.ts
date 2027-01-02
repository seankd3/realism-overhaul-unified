import type { InitialOrientation } from '../contracts/hardware.ts';
import type { IWorldQuery, TerrainSample } from '../contracts/world.ts';
import { EARTH_BODY } from '../data/worlds.ts';
import {
  computeEnuBasisInEci,
  DEG_TO_RAD,
  ecefToEci,
  ecefToGeodetic,
  eciToEcef,
  eciToEnuVector,
  enuToEciVector,
  geodeticToEcef,
  integrateQuatBodyRates,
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

export interface GroundContactResult {
  readonly onGround: boolean;
  readonly accelEnu: [number, number, number];
}

/**
 * Resolves runway/pad ground normal force and rolling or brake friction in local ENU.
 */
export function resolveGroundContact(params: {
  readonly aglM: number;
  readonly gearContactM: number;
  readonly velSurfEnu: readonly [number, number, number];
  readonly nonGravEnu: readonly [number, number, number];
  readonly gravEnu: readonly [number, number, number];
  readonly massKg: number;
  readonly frictionCoeff: number;
  readonly brakes: boolean;
  readonly dtSec: number;
}): GroundContactResult {
  const {
    aglM,
    gearContactM,
    velSurfEnu,
    nonGravEnu,
    gravEnu,
    massKg,
    frictionCoeff,
    brakes,
    dtSec,
  } = params;

  const accelEnu: [number, number, number] = [
    nonGravEnu[0] / massKg,
    nonGravEnu[1] / massKg,
    nonGravEnu[2] / massKg,
  ];

  const netVerticalForceN = nonGravEnu[2] + massKg * gravEnu[2];
  const isTouchingGround = aglM <= gearContactM + 0.05 && velSurfEnu[2] <= 0.25;

  if (!isTouchingGround || netVerticalForceN > 0) {
    return { onGround: false, accelEnu };
  }

  const normalForceN = -netVerticalForceN;
  accelEnu[2] = -gravEnu[2];

  const horizSpeed = Math.hypot(velSurfEnu[0], velSurfEnu[1]);
  if (horizSpeed > 0.05) {
    const muFric = brakes ? 0.55 : frictionCoeff;
    const maxDecel = Math.min((muFric * normalForceN) / massKg, horizSpeed / dtSec);
    accelEnu[0] -= (velSurfEnu[0] / horizSpeed) * maxDecel;
    accelEnu[1] -= (velSurfEnu[1] / horizSpeed) * maxDecel;
  }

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
): { readonly altM: number; readonly touchedGround: boolean } {
  const theta = EARTH_BODY.rotationRateRadS * epochSec;
  const posEci: [number, number, number] = [stateEci[0]!, stateEci[1]!, stateEci[2]!];
  const posEcef = eciToEcef(posEci, theta);
  const geo = ecefToGeodetic(posEcef, EARTH_BODY.radiusM);
  const terrain = worldQuery.sampleTerrain('earth', geo.latRad, geo.lonRad);
  const minAltM = terrain.elevationM + gearContactM;

  if (geo.altM >= minAltM) {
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
  if (velEnu[2] < 0) {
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

/**
 * Integrates body angular rates and ENU attitude quaternion under aero, gimbal,
 * damping, and runway ground-attitude constraints.
 */
export function stepAttitude(params: {
  readonly quatEnu: readonly [number, number, number, number];
  readonly omegaBody: [number, number, number];
  readonly dtSec: number;
  readonly massKg: number;
  readonly aeroPitchNm: number;
  readonly aeroRollNm: number;
  readonly aeroYawNm: number;
  readonly dynamicPressurePa: number;
  readonly thrustN: number;
  readonly isRocket: boolean;
  readonly pitchCmd: number;
  readonly yawCmd: number;
  readonly onGround: boolean;
  readonly initialOrientation: InitialOrientation;
}): [number, number, number, number] {
  const {
    quatEnu,
    omegaBody,
    dtSec,
    massKg,
    aeroPitchNm,
    aeroRollNm,
    aeroYawNm,
    dynamicPressurePa,
    thrustN,
    isRocket,
    pitchCmd,
    yawCmd,
    onGround,
    initialOrientation,
  } = params;

  const iPitch = Math.max(1500, massKg * 11.5);
  const iYaw = Math.max(1500, massKg * 11.5);
  const iRoll = Math.max(600, massKg * 2.4);

  const gimbalArmM = isRocket ? 4.5 : 3.2;
  const pitchTorque = aeroPitchNm + thrustN * 0.04 * gimbalArmM * pitchCmd;
  const yawTorque = aeroYawNm + thrustN * 0.04 * gimbalArmM * yawCmd;
  const dampFactor = 1.6 + 0.00045 * dynamicPressurePa;

  omegaBody[0] = clamp(
    omegaBody[0] + (-pitchTorque / iPitch - dampFactor * omegaBody[0]) * dtSec,
    -2.5,
    2.5,
  );
  omegaBody[1] = clamp(
    omegaBody[1] + (-yawTorque / iYaw - dampFactor * omegaBody[1]) * dtSec,
    -2.5,
    2.5,
  );
  omegaBody[2] = clamp(
    omegaBody[2] + (aeroRollNm / iRoll - dampFactor * 1.4 * omegaBody[2]) * dtSec,
    -3.5,
    3.5,
  );

  if (onGround && initialOrientation === 'horizontal-runway') {
    omegaBody[1] = 0;
    omegaBody[2] = 0;
    const fwdEnu = rotateVecByQuat([0, 0, 1], quatEnu);
    const pitchAngleRad = Math.asin(clamp(fwdEnu[2], -1, 1));
    if (pitchAngleRad <= 0 && omegaBody[0] > 0) {
      omegaBody[0] = 0;
    }
    if (pitchAngleRad >= 15 * DEG_TO_RAD && omegaBody[0] < 0) {
      omegaBody[0] = 0;
    }
  }

  return integrateQuatBodyRates(quatEnu, omegaBody, dtSec);
}
