import { contactRig } from './colliders.ts';
import type { CraftId, EngineSpec, VesselBlueprint } from '../contracts/hardware.ts';
import type {
  FlightPhase,
  IAeroSolver,
  IOrbitalPropagator,
  SimCommand,
  SimSnapshot,
} from '../contracts/sim.ts';
import { initialCommand } from '../contracts/sim.ts';
import type { IWorldQuery, SiteId } from '../contracts/world.ts';
import { CRAFT_BLUEPRINTS, summarizeBlueprintMass } from '../data/craft.ts';
import { CLAMP_CLEARANCE_M, EARTH_BODY, STANDARD_GRAVITY_MS2 } from '../data/worlds.ts';
import { aeroForcesToBodyVector, FarAeroSolver, windFrame } from './aero.ts';
import {
  atmosphereVelocityEci, supportedAttitude, surfaceGravity,
  computeLocalSurfaceFrame,
  enforceSurfaceBoundary,
  resolveGroundContact,
  stepAttitude,
} from './contact.ts';
import {
  computeEnuBasisInEci,
  composeQuat, cross3, enuRotation, localAttitude, type Quat,
  DEG_TO_RAD,
  dot3,
  ecefToEci,
  eciToEnuVector,
  enuToEciVector,
  geodeticToEcef,
  normalize3,
  quatFromBasis,
  rotateVecByQuat,
  rotateVecByQuatInverse,
} from './coords.ts';
import { OrbitalPropagator } from './nbody.ts';
import { compileAeroModel, massProperties } from './geometry.ts';
import { integrateBurn } from './propulsion.ts';
import { WorldQuery } from './worldQuery.ts';

export interface SimWorldConfig {
  readonly craftId: CraftId;
  readonly blueprint?: VesselBlueprint;
  readonly siteId?: SiteId;
  readonly epochSec?: number;
  readonly worldQuery?: IWorldQuery;
  readonly propagator?: IOrbitalPropagator;
  readonly aeroSolver?: IAeroSolver;
}

interface TelemetryCache {
  mach: number;
  alphaRad: number;
  liftN: number;
  dragN: number;
  dynamicPressurePa: number;
  stagnationHeatFluxWM2: number;
  gLoad: number;
  thrustN: number;
  ispS: number;
}

const MAX_SUBSTEP_SEC = 0.02;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function emptyTelemetry(): TelemetryCache {
  return {
    mach: 0,
    alphaRad: 0,
    liftN: 0,
    dragN: 0,
    dynamicPressurePa: 0,
    stagnationHeatFluxWM2: 0,
    gLoad: 1,
    thrustN: 0,
    ispS: 0,
  };
}

export class SimWorld {
  private readonly blueprint: VesselBlueprint;
  private readonly engineSpec: EngineSpec;
  private readonly siteId: SiteId;
  private readonly worldQuery: IWorldQuery;
  private readonly propagator: IOrbitalPropagator;
  private readonly aeroSolver: IAeroSolver;

  private readonly dryMassKg: number;
  private readonly propellantCapacityKg: number;
  private readonly initialEpochSec: number;

  private readonly stateEci = new Float64Array(6);
  private readonly siteOriginEcef: [number, number, number] = [0, 0, 0];
  private quatEci: Quat = [0, 0, 0, 1];
  private omegaBody: [number, number, number] = [0, 0, 0];

  private simTimeSec = 0;
  private epochSec = 0;
  private propellantKg = 0;
  private clampsAttached = false;
  private onGround = true;
  private maxAltitudeM = 0;
  private command: SimCommand;
  private telemetry: TelemetryCache = emptyTelemetry();

  constructor(config: SimWorldConfig) {
    this.blueprint = config.blueprint ?? CRAFT_BLUEPRINTS[config.craftId];
    const engine = this.blueprint.parts.find((p) => p.engine !== undefined)?.engine;
    if (!engine) {
      throw new Error(`Blueprint ${this.blueprint.id} has no engine part`);
    }
    this.engineSpec = engine;
    this.siteId = config.siteId ?? this.blueprint.defaultSite;
    this.worldQuery = config.worldQuery ?? new WorldQuery();
    this.propagator = config.propagator ?? new OrbitalPropagator(this.worldQuery);
    this.aeroSolver = config.aeroSolver ?? new FarAeroSolver(compileAeroModel(this.blueprint));

    const mass = summarizeBlueprintMass(this.blueprint);
    this.dryMassKg = mass.dryMassKg;
    this.propellantCapacityKg = mass.propellantCapacityKg;
    this.initialEpochSec = config.epochSec ?? 0;

    this.command = initialCommand(this.blueprint.initialOrientation === 'vertical-pad' ? 'sounding-0' : 'xplane-0');
    this.reset();
  }

  getBlueprint(): VesselBlueprint {
    return this.blueprint;
  }

  get currentCommand() { return this.command; }

  applyCommand(partial: Partial<SimCommand>): void {
    if (partial.reset) return this.reset();
    this.command = {
      ...this.command,
      ...partial,
      stage: false,
      ...(partial.stage && { ignite: true, releaseClamps: true }),
      trim: clamp(partial.trim ?? this.command.trim, -1, 1),
      throttle: clamp(partial.throttle ?? (partial.stage ? 1 : this.command.throttle), 0, 1),
      pitch: clamp(partial.pitch ?? this.command.pitch, -1, 1),
      yaw: clamp(partial.yaw ?? this.command.yaw, -1, 1),
      roll: clamp(partial.roll ?? this.command.roll, -1, 1),
      timeWarp: Math.max(1, partial.timeWarp ?? this.command.timeWarp),
    };
  }

  reset(): void {
    const site = this.worldQuery.getLaunchSite(this.siteId);
    const latRad = site.latDeg * DEG_TO_RAD;
    const lonRad = site.lonDeg * DEG_TO_RAD;
    const isPad = this.blueprint.initialOrientation === 'vertical-pad';

    this.simTimeSec = 0;
    this.epochSec = this.initialEpochSec;
    this.propellantKg = this.propellantCapacityKg;
    this.clampsAttached = isPad;
    this.onGround = true;
    this.omegaBody = [0, 0, 0];
    this.command = initialCommand(isPad ? 'sounding-0' : 'xplane-0');
    this.telemetry = emptyTelemetry();

    const headingRad = site.headingDeg * DEG_TO_RAD;
    const fwdHoriz: [number, number, number] = [Math.sin(headingRad), Math.cos(headingRad), 0];
    const zBody: [number, number, number] = isPad ? [0, 0, 1] : fwdHoriz;
    const yBody: [number, number, number] = isPad ? fwdHoriz : [0, 0, 1];
    const local = quatFromBasis(normalize3(cross3(yBody, zBody)), yBody, zBody);
    const basis = computeEnuBasisInEci(latRad, lonRad, EARTH_BODY.rotationRateRadS * this.epochSec);
    this.quatEci = composeQuat(enuRotation(basis), local);
    const terrain = this.worldQuery.sampleTerrain('earth', latRad, lonRad);
    const startAltM = terrain.elevationM + (terrain.deckM ?? 0)
      + contactRig(this.blueprint).supports(local, this.command).height
      + (isPad ? CLAMP_CLEARANCE_M : 0);
    this.maxAltitudeM = startAltM;

    const originEcef = geodeticToEcef(latRad, lonRad, site.elevationM, EARTH_BODY.radiusM);
    this.siteOriginEcef.splice(0, 3, originEcef[0], originEcef[1], originEcef[2]);

    const posEcef = geodeticToEcef(latRad, lonRad, startAltM, EARTH_BODY.radiusM);
    const posEci = ecefToEci(posEcef, EARTH_BODY.rotationRateRadS * this.epochSec);
    const velAtm = atmosphereVelocityEci(posEci);
    this.stateEci.set([posEci[0], posEci[1], posEci[2], velAtm[0], velAtm[1], velAtm[2]]);
  }

  step(dtSec: number): void {
    if (dtSec <= 0) {
      return;
    }
    const scaledDt = dtSec * this.command.timeWarp;
    const subSteps = Math.max(1, Math.ceil(scaledDt / MAX_SUBSTEP_SEC));
    const subDt = scaledDt / subSteps;
    for (let i = 0; i < subSteps; i++) {
      this.stepOnce(subDt);
    }
  }

  private stepOnce(dtSec: number): void {
    const frame = computeLocalSurfaceFrame(this.stateEci, this.epochSec, this.worldQuery);
    const atmo = this.worldQuery.sampleAtmosphere('earth', frame.altM);
    const local = localAttitude(this.quatEci, frame.basis);
    const velocity = rotateVecByQuatInverse(frame.velRelEci, this.quatEci);
    const { airspeedMS, alphaRad, betaRad } = windFrame(velocity);
    const mach = atmo.speedOfSoundMS > 0 ? airspeedMS / atmo.speedOfSoundMS : 0;
    const cmd = this.command;
    const burn = integrateBurn(this.engineSpec, {
      throttle: cmd.ignite || this.engineSpec.kind === 'jet' ? cmd.throttle : 0,
      ambientPressurePa: atmo.pressurePa, airDensityKgM3: atmo.densityKgM3,
      mach, altitudeM: frame.altM, propellantAvailableKg: this.propellantKg,
    }, this.dryMassKg, dtSec);
    const { midpointMassKg: mass, thrustN, ispS } = burn;
    this.propellantKg -= burn.consumedKg;
    const gravity = surfaceGravity(frame, this.worldQuery.computeGravityAccel(frame.posEci, this.epochSec));
    const nextEpoch = this.epochSec + dtSec;
    this.simTimeSec += dtSec;
    if (this.clampsAttached) {
      if (!cmd.releaseClamps || thrustN <= Math.max(0, -gravity[2] * mass)) {
        this.telemetry = { ...emptyTelemetry(), thrustN, ispS };
        const theta = EARTH_BODY.rotationRateRadS * nextEpoch;
        const next = ecefToEci(frame.posEcef, theta);
        this.stateEci.set([...next, ...atmosphereVelocityEci(next)]);
        this.quatEci = composeQuat(enuRotation(computeEnuBasisInEci(frame.latRad, frame.lonRad, theta)), local);
        this.epochSec = nextEpoch;
        return;
      }
      this.clampsAttached = false;
    }

    const fill = this.propellantCapacityKg > 0 ? (mass - this.dryMassKg) / this.propellantCapacityKg : 0;
    const { center, inertia } = massProperties(this.blueprint, fill);
    const pitchCmd = clamp(cmd.pitch + cmd.trim, -1, 1);
    const aero = this.aeroSolver.computeAero({
      airspeedMS, alphaRad, betaRad, mach, densityKgM3: atmo.densityKgM3,
      speedOfSoundMS: atmo.speedOfSoundMS, pitchCmd, rollCmd: cmd.roll, yawCmd: cmd.yaw,
      centerOfMassBodyM: center, omegaBodyRadS: this.omegaBody,
    });
    const force = aeroForcesToBodyVector(aero, velocity);
    force[2] += thrustN;
    const freeAttitude = stepAttitude(this.quatEci, this.omegaBody, inertia,
      [-aero.pitchMomentNm, -aero.yawMomentNm, aero.rollMomentNm], dtSec);
    const controls = { ...cmd, pitch: pitchCmd };
    const contact = resolveGroundContact(this.blueprint, controls, frame, local,
      gravity, force, mass, center, inertia, this.omegaBody, dtSec);
    // The orbital integrator advances mass-center velocity. Convert its
    // displacement back to the blueprint origin as the body turns about it.
    const before = rotateVecByQuat(center, this.quatEci);
    const supported = contact.supported ? supportedAttitude(local, this.omegaBody, frame, dtSec) : undefined;
    const after = rotateVecByQuat(center, supported ? composeQuat(enuRotation(frame.basis), supported) : freeAttitude);
    this.propagator.step(this.stateEci, this.epochSec, dtSec, enuToEciVector(contact.accelEnu, frame.basis));
    for (const i of [0, 1, 2] as const) this.stateEci[i] = this.stateEci[i]! + (before[i] - after[i]);
    this.epochSec = nextEpoch;
    const next = computeLocalSurfaceFrame(this.stateEci, nextEpoch, this.worldQuery);
    this.quatEci = freeAttitude;
    let altitude = next.altM;
    this.onGround = false;
    const rig = contactRig(this.blueprint);
    if (contact.supported || next.altM - next.surfaceM <= rig.radiusM) {
      const attitude = supported ?? localAttitude(this.quatEci, next.basis);
      if (supported) {
        this.quatEci = composeQuat(enuRotation(next.basis), attitude);
        altitude = frame.altM + next.velSurfEnu[2] * dtSec
          + rotateVecByQuat(center, local)[2] - rotateVecByQuat(center, attitude)[2];
      }
      const { height, hardStop } = rig.supports(attitude, controls);
      const boundary = enforceSurfaceBoundary(this.stateEci, next, height, hardStop, altitude);
      altitude = boundary.altM;
      this.onGround = boundary.touchedGround;
    }
    this.maxAltitudeM = Math.max(this.maxAltitudeM, altitude);
    this.telemetry = {
      mach, alphaRad, liftN: aero.liftN, dragN: aero.dragN, dynamicPressurePa: aero.dynamicPressurePa,
      stagnationHeatFluxWM2: aero.stagnationHeatFluxWM2,
      gLoad: Math.hypot(...contact.accelEnu) / STANDARD_GRAVITY_MS2, thrustN, ispS,
    };
  }

  getSnapshot(): SimSnapshot {
    const f = computeLocalSurfaceFrame(this.stateEci, this.epochSec, this.worldQuery);
    const site = this.worldQuery.getLaunchSite(this.siteId);
    const siteBasis = computeEnuBasisInEci(site.latDeg * DEG_TO_RAD, site.lonDeg * DEG_TO_RAD, f.theta);
    const originEci = ecefToEci(this.siteOriginEcef, f.theta);
    const posLocalEnu = eciToEnuVector(
      [f.posEci[0] - originEci[0], f.posEci[1] - originEci[1], f.posEci[2] - originEci[2]],
      siteBasis,
    );
    const orbitalElements = this.propagator.computeOrbitalElements(this.stateEci);

    const phase: FlightPhase = this.clampsAttached
      ? 'pad-clamped'
      : this.onGround
        ? this.blueprint.initialOrientation === 'horizontal-runway'
          ? 'runway'
          : 'landed'
        : orbitalElements.periapsisAltM > EARTH_BODY.atmosphereHeightM
          ? 'orbit'
          : f.altM > 50_000 || orbitalElements.apoapsisAltM > 100_000
            ? 'suborbital'
            : 'flight';

    return {
      ...this.telemetry,
      simTimeSec: this.simTimeSec,
      epochSec: this.epochSec,
      craftId: this.blueprint.id,
      siteId: this.siteId,
      phase,
      posEciM: new Float64Array(f.posEci),
      velEciMS: new Float64Array(f.velEci),
      positionSiteEnuM: new Float64Array(posLocalEnu),
      velocityLocalEnuMS: new Float64Array(f.velSurfEnu),
      omegaBodyRadS: new Float64Array(this.omegaBody),
      quatEci: new Float64Array(this.quatEci),
      quatLocalEnu: new Float64Array(localAttitude(this.quatEci, f.basis)),
      ambientPressurePa: this.worldQuery.sampleAtmosphere('earth', f.altM).pressurePa,
      latRad: f.latRad,
      lonRad: f.lonRad,
      altitudeM: f.altM,
      aglM: Math.max(0, f.altM - f.terrain.elevationM),
      heightAboveSurfaceM: f.altM - f.surfaceM,
      verticalSpeedMS: dot3(f.velRelEci, f.basis.up),
      surfaceSpeedMS: Math.hypot(f.velSurfEnu[0], f.velSurfEnu[1], f.velSurfEnu[2]),
      orbitalSpeedMS: Math.hypot(f.velEci[0], f.velEci[1], f.velEci[2]),
      pitch: clamp(this.command.pitch + this.command.trim, -1, 1),
      yaw: this.command.yaw,
      roll: this.command.roll,
      throttle: this.command.throttle,
      massKg: this.dryMassKg + this.propellantKg,
      dryMassKg: this.dryMassKg,
      propellantKg: this.propellantKg,
      propellantCapacityKg: this.propellantCapacityKg,
      clampsAttached: this.clampsAttached,
      gearDown: this.command.gearDown,
      onGround: this.onGround,
      apogeeAltM: orbitalElements.apoapsisAltM,
      perigeeAltM: orbitalElements.periapsisAltM,
      maxAltitudeM: this.maxAltitudeM,
      orbitalElements,
    };
  }
}
