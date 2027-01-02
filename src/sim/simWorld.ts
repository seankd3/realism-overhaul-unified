import { contactRig } from './colliders.ts';
import type { CraftId, VesselBlueprint } from '../contracts/hardware.ts';
import type {
  AvionicsTier, FlightPhase, IAeroSolver, IOrbitalPropagator, SimCommand, SimSnapshot,
} from '../contracts/sim.ts';
import { guidanceAvailable, initialCommand } from '../contracts/sim.ts';
import type { IWorldQuery, SiteId } from '../contracts/world.ts';
import { CRAFT_BLUEPRINTS } from '../data/craft.ts';
import { CLAMP_CLEARANCE_M, EARTH_BODY, STANDARD_GRAVITY_MS2 } from '../data/worlds.ts';
import { aeroForcesToBodyVector, FarAeroSolver, windFrame } from './aero.ts';
import {
  atmosphereVelocityEci, computeLocalSurfaceFrame, enforceSurfaceBoundary,
  resolveGroundContact, stepAttitude, supportedAttitude, surfaceGravity,
} from './contact.ts';
import {
  computeEnuBasisInEci, composeQuat, cross3, DEG_TO_RAD, dot3, ecefToEci, eciToEnuVector,
  enuRotation, enuToEciVector, geodeticToEcef, localAttitude, normalize3, quatFromBasis,
  RAD_TO_DEG, rotateVecByQuat, rotateVecByQuatInverse, type Quat,
} from './coords.ts';
import { combinedAuthority, DEFAULT_GUIDANCE_TARGET, FlightComputer, type GuidanceOutput } from './guidance.ts';
import { OrbitalPropagator } from './nbody.ts';
import { compileAeroModel, massProperties } from './geometry.ts';
import { StageStack } from './staging.ts';
import { WorldQuery } from './worldQuery.ts';

export interface SimWorldConfig {
  readonly craftId: CraftId;
  readonly blueprint?: VesselBlueprint;
  readonly siteId?: SiteId;
  readonly epochSec?: number;
  readonly worldQuery?: IWorldQuery;
  readonly propagator?: IOrbitalPropagator;
  readonly aeroSolver?: IAeroSolver;
  readonly avionicsTier?: AvionicsTier;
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
const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

function emptyTelemetry(): TelemetryCache {
  return {
    mach: 0, alphaRad: 0, liftN: 0, dragN: 0, dynamicPressurePa: 0,
    stagnationHeatFluxWM2: 0, gLoad: 1, thrustN: 0, ispS: 0,
  };
}

export class SimWorld {
  private readonly blueprint: VesselBlueprint;
  private readonly stack: StageStack;
  private readonly computer = new FlightComputer();
  private readonly avionicsTier: AvionicsTier;
  private readonly siteId: SiteId;
  private readonly worldQuery: IWorldQuery;
  private readonly propagator: IOrbitalPropagator;
  private readonly customAeroSolver?: IAeroSolver;
  private readonly stageAeroSolvers = new Map<number, IAeroSolver>();
  private readonly initialEpochSec: number;

  private readonly stateEci = new Float64Array(6);
  private readonly siteOriginEcef: [number, number, number] = [0, 0, 0];
  private quatEci: Quat = [0, 0, 0, 1];
  private omegaBody: [number, number, number] = [0, 0, 0];

  private simTimeSec = 0;
  private epochSec = 0;
  private clampsAttached = false;
  private onGround = true;
  private maxAltitudeM = 0;
  private command: SimCommand;
  private lastGuidance?: GuidanceOutput;
  private telemetry: TelemetryCache = emptyTelemetry();

  constructor(config: SimWorldConfig) {
    this.blueprint = config.blueprint ?? CRAFT_BLUEPRINTS[config.craftId];
    this.stack = new StageStack(this.blueprint);
    this.avionicsTier = config.avionicsTier ?? 4;
    this.siteId = config.siteId ?? this.blueprint.defaultSite;
    this.worldQuery = config.worldQuery ?? new WorldQuery();
    this.propagator = config.propagator ?? new OrbitalPropagator(this.worldQuery);
    this.customAeroSolver = config.aeroSolver;
    this.initialEpochSec = config.epochSec ?? 0;
    this.command = initialCommand(this.blueprint.initialOrientation === 'vertical-pad' ? 'sounding-0' : 'xplane-0');
    this.reset();
  }

  getBlueprint(): VesselBlueprint { return this.blueprint; }
  get currentCommand() { return this.command; }

  applyCommand(partial: Partial<SimCommand>): void {
    if (partial.reset) return this.reset();
    if (partial.stage && !this.clampsAttached && this.command.ignite) {
      this.stack.separate();
    }
    const requestedMode = partial.guidanceMode;
    const guidanceMode = requestedMode === undefined
      ? this.command.guidanceMode
      : guidanceAvailable(requestedMode, this.avionicsTier)
        ? requestedMode
        : this.command.guidanceMode;
    if (guidanceMode === 'manual' || guidanceMode === undefined) {
      this.lastGuidance = undefined;
    }
    this.command = {
      ...this.command,
      ...partial,
      guidanceMode,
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

    this.stack.reset();
    this.computer.reset();
    this.simTimeSec = 0;
    this.epochSec = this.initialEpochSec;
    this.clampsAttached = isPad;
    this.onGround = true;
    this.omegaBody = [0, 0, 0];
    this.command = initialCommand(isPad ? 'sounding-0' : 'xplane-0');
    this.lastGuidance = undefined;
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
    if (dtSec <= 0) return;
    const scaledDt = dtSec * this.command.timeWarp;
    const subSteps = Math.max(1, Math.ceil(scaledDt / MAX_SUBSTEP_SEC));
    const subDt = scaledDt / subSteps;
    for (let i = 0; i < subSteps; i++) {
      this.stepOnce(subDt);
    }
  }

  private aeroForStage(): IAeroSolver {
    if (this.customAeroSolver) return this.customAeroSolver;
    let solver = this.stageAeroSolvers.get(this.stack.stage);
    if (!solver) {
      solver = new FarAeroSolver(compileAeroModel(this.stack.vehicle));
      this.stageAeroSolvers.set(this.stack.stage, solver);
    }
    return solver;
  }

  private stepOnce(dtSec: number): void {
    const frame = computeLocalSurfaceFrame(this.stateEci, this.epochSec, this.worldQuery);
    const atmo = this.worldQuery.sampleAtmosphere('earth', frame.altM);
    const local = localAttitude(this.quatEci, frame.basis);
    const velocity = rotateVecByQuatInverse(frame.velRelEci, this.quatEci);
    const { airspeedMS, alphaRad, betaRad } = windFrame(velocity);
    const mach = atmo.speedOfSoundMS > 0 ? airspeedMS / atmo.speedOfSoundMS : 0;
    const cmd = this.command;
    const mode = cmd.guidanceMode ?? 'manual';
    const env = {
      ambientPressurePa: atmo.pressurePa, airDensityKgM3: atmo.densityKgM3,
      mach, altitudeM: frame.altM,
    };

    let guidance: GuidanceOutput | undefined;
    if (mode !== 'manual' && (!this.clampsAttached || (cmd.ignite && cmd.releaseClamps))) {
      const pre = massProperties(this.stack.vehicle, this.stack.fillFor(0));
      const estThrottle = mode === 'orbital-pvg'
        ? (this.computer.orbitInserted ? 0 : 1)
        : (cmd.ignite || this.stack.engine?.kind === 'jet' ? cmd.throttle : 0);
      const estThrustN = this.stack.peekThrust(estThrottle, env);
      const authority = combinedAuthority(
        this.stack.authority(estThrustN, pre.center, pre.inertia),
        pre.inertia, this.aeroForStage(),
        {
          airspeedMS, alphaRad, betaRad, mach, densityKgM3: atmo.densityKgM3,
          speedOfSoundMS: atmo.speedOfSoundMS, centerOfMassBodyM: pre.center, omegaBodyRadS: this.omegaBody,
        },
      );
      guidance = this.computer.update(mode, cmd.guidanceTarget ?? DEFAULT_GUIDANCE_TARGET, {
        frame, quatEci: this.quatEci, omegaBody: this.omegaBody,
        dynamicPressurePa: 0.5 * atmo.densityKgM3 * airspeedMS * airspeedMS,
        muM3S2: EARTH_BODY.muM3S2, radiusM: EARTH_BODY.radiusM, authority,
        thrustAccelMS2: (this.stack.engine?.maxThrustVacN ?? 0) / Math.max(1, pre.massKg),
        stage: this.stack.stage, totalStages: this.stack.total,
        stagePropellantKg: this.stack.stagePropellantKg, burns: this.stack.burns,
      });
      this.lastGuidance = guidance;
      if (guidance?.separate) this.stack.separate();
    }

    const throttleCmd = guidance?.throttle ?? cmd.throttle;
    const burnThrottle = cmd.ignite || this.stack.engine?.kind === 'jet' ? throttleCmd : 0;
    const burn = this.stack.burn(burnThrottle, env, dtSec);
    const { midpointMassKg: mass, thrustN, ispS } = burn;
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

    const vehicle = this.stack.vehicle;
    const { center, inertia } = massProperties(vehicle, this.stack.fillFor(burn.consumedKg));
    const pitchCmd = guidance ? clamp(guidance.pitch, -1, 1) : clamp(cmd.pitch + cmd.trim, -1, 1);
    const yawCmd = guidance ? clamp(guidance.yaw, -1, 1) : cmd.yaw;
    const rollCmd = guidance ? clamp(guidance.roll, -1, 1) : cmd.roll;
    const aero = this.aeroForStage().computeAero({
      airspeedMS, alphaRad, betaRad, mach, densityKgM3: atmo.densityKgM3,
      speedOfSoundMS: atmo.speedOfSoundMS, pitchCmd, rollCmd, yawCmd,
      centerOfMassBodyM: center, omegaBodyRadS: this.omegaBody,
    });
    const force = aeroForcesToBodyVector(aero, velocity);
    const { force: thrustForce, torque: thrustTorque } = this.stack.thrust(thrustN, pitchCmd, yawCmd, center);
    force[0] += thrustForce[0];
    force[1] += thrustForce[1];
    force[2] += thrustForce[2];
    const freeAttitude = stepAttitude(this.quatEci, this.omegaBody, inertia, [
      -aero.pitchMomentNm + thrustTorque[0],
      -aero.yawMomentNm + thrustTorque[1],
      aero.rollMomentNm + thrustTorque[2],
    ], dtSec);
    const controls = { ...cmd, pitch: pitchCmd, yaw: yawCmd, roll: rollCmd, throttle: throttleCmd };
    const contact = resolveGroundContact(vehicle, controls, frame, local,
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
    const rig = contactRig(vehicle);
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
        ? this.blueprint.initialOrientation === 'horizontal-runway' ? 'runway' : 'landed'
        : orbitalElements.periapsisAltM > EARTH_BODY.atmosphereHeightM
          ? 'orbit'
          : f.altM > 50_000 || orbitalElements.apoapsisAltM > 100_000 ? 'suborbital' : 'flight';

    return {
      ...this.telemetry,
      simTimeSec: this.simTimeSec, epochSec: this.epochSec,
      craftId: this.blueprint.id, siteId: this.siteId, phase,
      posEciM: new Float64Array(f.posEci), velEciMS: new Float64Array(f.velEci),
      positionSiteEnuM: new Float64Array(posLocalEnu), velocityLocalEnuMS: new Float64Array(f.velSurfEnu),
      omegaBodyRadS: new Float64Array(this.omegaBody),
      quatEci: new Float64Array(this.quatEci), quatLocalEnu: new Float64Array(localAttitude(this.quatEci, f.basis)),
      ambientPressurePa: this.worldQuery.sampleAtmosphere('earth', f.altM).pressurePa,
      latRad: f.latRad, lonRad: f.lonRad, altitudeM: f.altM,
      aglM: Math.max(0, f.altM - f.terrain.elevationM), heightAboveSurfaceM: f.altM - f.surfaceM,
      verticalSpeedMS: dot3(f.velRelEci, f.basis.up),
      surfaceSpeedMS: Math.hypot(f.velSurfEnu[0], f.velSurfEnu[1], f.velSurfEnu[2]),
      orbitalSpeedMS: Math.hypot(f.velEci[0], f.velEci[1], f.velEci[2]),
      pitch: this.lastGuidance?.pitch ?? clamp(this.command.pitch + this.command.trim, -1, 1),
      yaw: this.lastGuidance?.yaw ?? this.command.yaw,
      roll: this.lastGuidance?.roll ?? this.command.roll,
      throttle: this.lastGuidance?.throttle ?? this.command.throttle,
      massKg: this.stack.dryMassKg + this.stack.propellantKg,
      dryMassKg: this.stack.dryMassKg,
      propellantKg: this.stack.propellantKg, propellantCapacityKg: this.stack.capacityKg,
      clampsAttached: this.clampsAttached, gearDown: this.command.gearDown, onGround: this.onGround,
      apogeeAltM: orbitalElements.apoapsisAltM, perigeeAltM: orbitalElements.periapsisAltM,
      maxAltitudeM: this.maxAltitudeM, orbitalElements,
      guidanceMode: this.command.guidanceMode ?? 'manual',
      currentStage: this.stack.stage, totalStages: this.stack.total,
      apoapsisM: orbitalElements.apoapsisAltM, periapsisM: orbitalElements.periapsisAltM,
      eccentricity: orbitalElements.eccentricity,
      inclinationDeg: orbitalElements.inclinationRad * RAD_TO_DEG,
    };
  }
}
