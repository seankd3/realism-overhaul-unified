import type { CraftId, VesselBlueprint } from '../contracts/hardware.ts';
import type {
  EngineSimSpec,
  FlightPhase,
  IAeroSolver,
  IOrbitalPropagator,
  SimCommand,
  SimSnapshot,
} from '../contracts/sim.ts';
import type { IWorldQuery, SiteId } from '../contracts/world.ts';
import { CRAFT_BLUEPRINTS, summarizeBlueprintMass } from '../data/craft.ts';
import { EARTH_BODY, STANDARD_GRAVITY_MS2 } from '../data/worlds.ts';
import { aeroForcesToBodyVector, FarAeroSolver } from './aero.ts';
import {
  atmosphereVelocityEci,
  computeLocalSurfaceFrame,
  enforceSurfaceBoundary,
  resolveGroundContact,
  stepAttitude,
} from './contact.ts';
import {
  computeEnuBasisInEci,
  cross3,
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
import { evaluateEngine } from './propulsion.ts';
import { WorldQuery } from './worldQuery.ts';

export interface SimWorldConfig {
  readonly craftId: CraftId;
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

function defaultCommand(isPad: boolean): SimCommand {
  return {
    throttle: 0, pitch: 0, yaw: 0, roll: 0,
    ignite: false, releaseClamps: !isPad, brakes: false, gearDown: !isPad, timeWarp: 1, reset: false,
  };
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
  private readonly engineSpec: EngineSimSpec;
  private readonly siteId: SiteId;
  private readonly worldQuery: IWorldQuery;
  private readonly propagator: IOrbitalPropagator;
  private readonly aeroSolver: IAeroSolver;

  private readonly dryMassKg: number;
  private readonly propellantCapacityKg: number;
  private readonly initialEpochSec: number;

  private readonly stateEci = new Float64Array(6);
  private readonly siteOriginEcef: [number, number, number] = [0, 0, 0];
  private quatEnu: [number, number, number, number] = [0, 0, 0, 1];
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
    this.blueprint = CRAFT_BLUEPRINTS[config.craftId];
    const engine = this.blueprint.parts.find((p) => p.engine !== undefined)?.engine;
    if (!engine) {
      throw new Error(`Blueprint ${this.blueprint.id} has no engine part`);
    }
    this.engineSpec = engine;
    this.siteId = config.siteId ?? this.blueprint.defaultSite;
    this.worldQuery = config.worldQuery ?? new WorldQuery();
    this.propagator = config.propagator ?? new OrbitalPropagator(this.worldQuery);
    this.aeroSolver = config.aeroSolver ?? new FarAeroSolver();

    const mass = summarizeBlueprintMass(this.blueprint);
    this.dryMassKg = mass.dryMassKg;
    this.propellantCapacityKg = mass.propellantCapacityKg;
    this.initialEpochSec = config.epochSec ?? 0;

    this.command = defaultCommand(this.blueprint.initialOrientation === 'vertical-pad');
    this.reset();
  }

  getBlueprint(): VesselBlueprint {
    return this.blueprint;
  }

  applyCommand(partial: Partial<SimCommand>): void {
    this.command = {
      ...this.command,
      ...partial,
      throttle: clamp(partial.throttle ?? this.command.throttle, 0, 1),
      pitch: clamp(partial.pitch ?? this.command.pitch, -1, 1),
      yaw: clamp(partial.yaw ?? this.command.yaw, -1, 1),
      roll: clamp(partial.roll ?? this.command.roll, -1, 1),
      timeWarp: Math.max(1, partial.timeWarp ?? this.command.timeWarp),
    };
    if (partial.reset) {
      this.reset();
    }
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
    this.command = defaultCommand(isPad);
    this.telemetry = emptyTelemetry();

    const startAltM = site.elevationM + (isPad ? 0 : this.blueprint.gearHeightM);
    this.maxAltitudeM = startAltM;

    const originEcef = geodeticToEcef(latRad, lonRad, site.elevationM, EARTH_BODY.radiusM);
    this.siteOriginEcef.splice(0, 3, originEcef[0], originEcef[1], originEcef[2]);

    const posEcef = geodeticToEcef(latRad, lonRad, startAltM, EARTH_BODY.radiusM);
    const posEci = ecefToEci(posEcef, EARTH_BODY.rotationRateRadS * this.epochSec);
    const velAtm = atmosphereVelocityEci(posEci);
    this.stateEci.set([posEci[0], posEci[1], posEci[2], velAtm[0], velAtm[1], velAtm[2]]);

    const headingRad = site.headingDeg * DEG_TO_RAD;
    const fwdHoriz: [number, number, number] = [Math.sin(headingRad), Math.cos(headingRad), 0];
    const zBody: [number, number, number] = isPad ? [0, 0, 1] : fwdHoriz;
    const yBody: [number, number, number] = isPad ? fwdHoriz : [0, 0, 1];
    this.quatEnu = quatFromBasis(normalize3(cross3(yBody, zBody)), yBody, zBody);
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
    const airspeedMS = Math.hypot(frame.velSurfEnu[0], frame.velSurfEnu[1], frame.velSurfEnu[2]);
    const mach = atmo.speedOfSoundMS > 1e-3 ? airspeedMS / atmo.speedOfSoundMS : 0;

    const velBody = rotateVecByQuatInverse(frame.velSurfEnu, this.quatEnu);
    const alphaRad = airspeedMS > 0.5 ? Math.atan2(-velBody[1], Math.max(0.5, velBody[2])) : 0;
    const betaRad = airspeedMS > 0.5 ? Math.atan2(velBody[0], Math.max(0.5, velBody[2])) : 0;

    const engineActive =
      this.engineSpec.kind === 'rocket'
        ? this.command.ignite && this.command.throttle > 0.01
        : this.command.throttle > 0.01;
    const engineOut = evaluateEngine(this.engineSpec, {
      throttle: engineActive ? this.command.throttle : 0,
      ambientPressurePa: atmo.pressurePa,
      airDensityKgM3: atmo.densityKgM3,
      mach,
      altitudeM: frame.altM,
      propellantAvailableKg: this.propellantKg,
    });

    const massKg = this.dryMassKg + this.propellantKg;
    const gravEnu = eciToEnuVector(
      this.worldQuery.computeGravityAccel(frame.posEci, this.epochSec),
      frame.basis,
    );

    if (this.clampsAttached) {
      this.propellantKg = Math.max(0, this.propellantKg - engineOut.massFlowKgS * dtSec);
      this.telemetry.thrustN = engineOut.thrustN;
      this.telemetry.ispS = engineOut.effectiveIspS;
      const weightN = massKg * Math.max(0, -gravEnu[2]);
      const ready =
        this.command.releaseClamps &&
        (!this.command.ignite || engineOut.thrustN >= weightN * 0.98);
      if (!ready) {
        this.simTimeSec += dtSec;
        this.epochSec += dtSec;
        const nextPosEci = ecefToEci(frame.posEcef, EARTH_BODY.rotationRateRadS * this.epochSec);
        const nextVelAtm = atmosphereVelocityEci(nextPosEci);
        this.stateEci.set([...nextPosEci, ...nextVelAtm]);
        return;
      }
      this.clampsAttached = false;
      this.onGround = false;
    }

    const aero = this.aeroSolver.computeAero({
      airspeedMS,
      alphaRad,
      betaRad,
      mach,
      densityKgM3: atmo.densityKgM3,
      speedOfSoundMS: atmo.speedOfSoundMS,
      pitchCmd: this.command.pitch,
      rollCmd: this.command.roll,
      yawCmd: this.command.yaw,
      referenceAreaM2: this.blueprint.referenceAreaM2,
      referenceChordM: this.blueprint.referenceChordM,
      wingAspectRatio: this.blueprint.wingAspectRatio,
      wingSweepRad: this.blueprint.wingSweepDeg * DEG_TO_RAD,
      zeroLiftDragCoeff: this.blueprint.zeroLiftDragCoeff,
      criticalAlphaRad: this.blueprint.criticalAlphaDeg * DEG_TO_RAD,
      noseRadiusM: this.blueprint.noseRadiusM,
    });

    const aeroForceBody = aeroForcesToBodyVector(aero, velBody, airspeedMS, alphaRad);

    const nonGravEnu = rotateVecByQuat(
      [aeroForceBody[0], aeroForceBody[1], aeroForceBody[2] + engineOut.thrustN],
      this.quatEnu,
    );
    const gearContactM =
      this.blueprint.initialOrientation === 'horizontal-runway' && this.command.gearDown
        ? this.blueprint.gearHeightM
        : 0;

    const contact = resolveGroundContact({
      aglM: frame.altM - frame.terrain.elevationM,
      gearContactM,
      velSurfEnu: frame.velSurfEnu,
      nonGravEnu,
      gravEnu,
      massKg,
      frictionCoeff: frame.terrain.frictionCoeff,
      brakes: this.command.brakes,
      dtSec,
    });
    this.onGround = contact.onGround;

    this.propellantKg = Math.max(0, this.propellantKg - engineOut.massFlowKgS * dtSec);
    this.propagator.step(
      this.stateEci,
      this.epochSec,
      dtSec,
      enuToEciVector(contact.accelEnu, frame.basis),
    );
    this.simTimeSec += dtSec;
    this.epochSec += dtSec;

    const boundary = enforceSurfaceBoundary(this.stateEci, this.epochSec, gearContactM, this.worldQuery);
    if (boundary.touchedGround) {
      this.onGround = true;
    }
    this.maxAltitudeM = Math.max(this.maxAltitudeM, boundary.altM);

    this.quatEnu = stepAttitude({
      quatEnu: this.quatEnu,
      omegaBody: this.omegaBody,
      dtSec,
      massKg,
      aeroPitchNm: aero.pitchMomentNm,
      aeroRollNm: aero.rollMomentNm,
      aeroYawNm: aero.yawMomentNm,
      dynamicPressurePa: aero.dynamicPressurePa,
      thrustN: engineOut.thrustN,
      isRocket: this.engineSpec.kind === 'rocket',
      pitchCmd: this.command.pitch,
      yawCmd: this.command.yaw,
      onGround: this.onGround,
      initialOrientation: this.blueprint.initialOrientation,
    });

    this.telemetry = {
      mach,
      alphaRad,
      liftN: aero.liftN,
      dragN: aero.dragN,
      dynamicPressurePa: aero.dynamicPressurePa,
      stagnationHeatFluxWM2: aero.stagnationHeatFluxWM2,
      gLoad:
        Math.hypot(contact.accelEnu[0], contact.accelEnu[1], contact.accelEnu[2]) /
        STANDARD_GRAVITY_MS2,
      thrustN: engineOut.thrustN,
      ispS: engineOut.effectiveIspS,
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
      posLocalEnuM: new Float64Array(posLocalEnu),
      velSurfaceEnuMS: new Float64Array(f.velSurfEnu),
      quatEnu: new Float64Array(this.quatEnu),
      latRad: f.latRad,
      lonRad: f.lonRad,
      altitudeM: f.altM,
      aglM: Math.max(0, f.altM - f.terrain.elevationM),
      verticalSpeedMS: dot3(f.velRelEci, f.basis.up),
      surfaceSpeedMS: Math.hypot(f.velSurfEnu[0], f.velSurfEnu[1], f.velSurfEnu[2]),
      orbitalSpeedMS: Math.hypot(f.velEci[0], f.velEci[1], f.velEci[2]),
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
