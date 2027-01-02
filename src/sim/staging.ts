import type { EngineSpec, PartBlueprint, StageMeta, VesselBlueprint } from '../contracts/hardware.ts';
import type { EngineEvalInput } from '../contracts/sim.ts';
import type { Vec3Tuple } from '../contracts/world.ts';
import { STANDARD_GRAVITY_MS2 } from '../data/worlds.ts';
import { cross3, DEG_TO_RAD } from './coords.ts';
import { evaluateEngine, integrateBurn } from './propulsion.ts';

/** Vacuum delta-V a stack needs to reach low Earth orbit, including typical ascent losses. */
export const ORBITAL_DELTA_V_MS = 9_300;

export interface StagePlan {
  readonly stage: number;
  readonly meta: StageMeta;
  /** Parts shed when this stage separates. */
  readonly parts: readonly PartBlueprint[];
  readonly engine?: PartBlueprint;
  readonly dryMassKg: number;
  readonly propellantCapacityKg: number;
  /** The stack that flies while this stage burns: this stage and everything above it. */
  readonly vehicle: VesselBlueprint;
}

export interface StageBurn {
  readonly stage: number;
  readonly ignitionMassKg: number;
  readonly burnoutMassKg: number;
  readonly exhaustVelocityMS: number;
  readonly massFlowKgS: number;
  readonly burnSec: number;
  readonly deltaVVacMS: number;
  readonly ignitionDelaySec: number;
}

export function stageCount(blueprint: VesselBlueprint): number {
  return Math.max(1, ...blueprint.parts.map(p => p.stage ?? 1));
}

export function planStages(blueprint: VesselBlueprint): readonly StagePlan[] {
  const total = stageCount(blueprint);
  return Array.from({ length: total }, (_, i) => {
    const stage = i + 1;
    const parts = blueprint.parts.filter(p => (p.stage ?? total) === stage);
    const flying = blueprint.parts.filter(p => (p.stage ?? total) >= stage);
    return {
      stage,
      meta: blueprint.stages?.[i] ?? { name: `Stage ${stage}`, ignitionDelaySec: 0 },
      parts,
      engine: parts.find(p => p.engine),
      dryMassKg: parts.reduce((sum, p) => sum + p.dryMassKg, 0),
      propellantCapacityKg: parts.reduce((sum, p) => sum + p.propellantCapacityKg, 0),
      vehicle: stage === 1 ? blueprint : { ...blueprint, parts: flying },
    };
  });
}

/** Multi-stage Tsiolkovsky table at full vacuum thrust from the given stage onward. */
export function stageBurns(
  plans: readonly StagePlan[], propellantKg = plans.map(p => p.propellantCapacityKg), fromStage = 1,
): StageBurn[] {
  const burns: StageBurn[] = [];
  for (let i = fromStage - 1; i < plans.length; i++) {
    const plan = plans[i]!, spec = plan.engine?.engine;
    let ignitionMassKg = 0;
    for (let j = i; j < plans.length; j++) ignitionMassKg += plans[j]!.dryMassKg + propellantKg[j]!;
    const burnoutMassKg = ignitionMassKg - propellantKg[i]!;
    const exhaustVelocityMS = spec?.kind === 'rocket' ? spec.ispVacS * STANDARD_GRAVITY_MS2 : 0;
    const massFlowKgS = exhaustVelocityMS > 0 ? spec!.maxThrustVacN / exhaustVelocityMS : 0;
    burns.push({
      stage: plan.stage, ignitionMassKg, burnoutMassKg, exhaustVelocityMS, massFlowKgS,
      burnSec: massFlowKgS > 0 ? propellantKg[i]! / massFlowKgS : 0,
      deltaVVacMS: exhaustVelocityMS * Math.log(ignitionMassKg / burnoutMassKg),
      ignitionDelaySec: i + 1 === fromStage ? 0 : plan.meta.ignitionDelaySec,
    });
  }
  return burns;
}

export function totalDeltaVVac(blueprint: VesselBlueprint): number {
  return stageBurns(planStages(blueprint)).reduce((sum, b) => sum + b.deltaVVacMS, 0);
}

export function isOrbitalCapable(blueprint: VesselBlueprint): boolean {
  return totalDeltaVVac(blueprint) >= ORBITAL_DELTA_V_MS;
}

/** Burn time, including separation coasts, to deliver a velocity change. */
export function timeToGo(burns: readonly StageBurn[], deltaVMS: number): number {
  let remaining = deltaVMS, seconds = 0;
  for (const burn of burns) {
    if (burn.massFlowKgS <= 0) continue;
    seconds += burn.ignitionDelaySec;
    if (burn.deltaVVacMS >= remaining) {
      return seconds + burn.ignitionMassKg / burn.massFlowKgS
        * (1 - Math.exp(-remaining / burn.exhaustVelocityMS));
    }
    seconds += burn.burnSec;
    remaining -= burn.deltaVVacMS;
  }
  return seconds;
}

/** The propulsive stack of one vehicle: which stage is firing, each stage's own
 * propellant pool, the ignition coast after separation, and the gimballed thrust line. */
export class StageStack {
  readonly plans: readonly StagePlan[];
  private current = 1;
  private propellant: number[] = [];
  private ignitionHoldSec = 0;

  constructor(readonly blueprint: VesselBlueprint) {
    this.plans = planStages(blueprint);
    if (!this.plans.some(p => p.engine)) throw new Error(`Blueprint ${blueprint.id} has no engine part`);
    this.reset();
  }

  reset(): void {
    this.current = 1;
    this.propellant = this.plans.map(p => p.propellantCapacityKg);
    this.ignitionHoldSec = 0;
  }

  get stage(): number { return this.current; }
  get total(): number { return this.plans.length; }
  get vehicle(): VesselBlueprint { return this.plan.vehicle; }
  get engine(): EngineSpec | undefined { return this.plan.engine?.engine; }
  get stagePropellantKg(): number { return this.propellant[this.current - 1]!; }
  get dryMassKg(): number { return this.sum(p => p.dryMassKg); }
  get capacityKg(): number { return this.sum(p => p.propellantCapacityKg); }
  get propellantKg(): number { return this.sum(p => this.propellant[p.stage - 1]!); }
  get burns(): StageBurn[] { return stageBurns(this.plans, this.propellant, this.current); }

  /** The active engine draws only its own stage's pool; upper stages ride as mass. */
  burn(throttle: number, env: Omit<EngineEvalInput, 'throttle' | 'propellantAvailableKg'>, dtSec: number) {
    const available = this.stagePropellantKg;
    const carriedKg = this.dryMassKg + this.propellantKg - available;
    const lit = this.ignitionHoldSec <= 0;
    this.ignitionHoldSec = Math.max(0, this.ignitionHoldSec - dtSec);
    const spec = this.engine;
    if (!spec) return { consumedKg: 0, midpointMassKg: carriedKg + available, thrustN: 0, ispS: 0 };
    const burn = integrateBurn(spec, { ...env, throttle: lit ? throttle : 0, propellantAvailableKg: available },
      carriedKg, dtSec);
    this.propellant[this.current - 1] = available - burn.consumedKg;
    return burn;
  }

  peekThrust(throttle: number, env: Omit<EngineEvalInput, 'throttle' | 'propellantAvailableKg'>): number {
    const spec = this.engine;
    if (!spec || this.ignitionHoldSec > 0) return 0;
    return evaluateEngine(spec, { ...env, throttle, propellantAvailableKg: this.stagePropellantKg }).thrustN;
  }

  fillFor(consumedKg = 0): (part: PartBlueprint) => number {
    return (part) => {
      const stage = part.stage ?? this.total;
      const cap = this.plans[stage - 1]!.propellantCapacityKg;
      if (cap <= 0) return 0;
      const prop = this.propellant[stage - 1]! + (stage === this.current ? consumedKg / 2 : 0);
      return prop / cap;
    };
  }

  /** Shed the spent stage with whatever it still holds and start the next stage's ignition coast. */
  separate(): boolean {
    if (this.current >= this.total) return false;
    this.current++;
    this.ignitionHoldSec = this.plan.meta.ignitionDelaySec;
    return true;
  }

  /** The undeflected thrust line passes through the centre of mass; only the
   * gimbal's lateral component, acting at the hinge, produces torque. */
  thrust(thrustN: number, pitch: number, yaw: number, center: Vec3Tuple) {
    const part = this.plan.engine;
    const range = (part?.engine?.gimbalRangeDeg ?? 0) * DEG_TO_RAD;
    const fx = Math.sin(yaw * range), fy = -Math.sin(pitch * range);
    const lateral: Vec3Tuple = [thrustN * fx, thrustN * fy, 0];
    const force: Vec3Tuple = [lateral[0], lateral[1], thrustN * Math.sqrt(1 - fx * fx - fy * fy)];
    if (!part || range === 0) return { force, torque: [0, 0, 0] as Vec3Tuple };
    const [x, y, z] = part.offsetBodyM;
    const arm: Vec3Tuple = [x - center[0], y - center[1], z + part.lengthM / 2 - center[2]];
    return { force, torque: cross3(arm, lateral) };
  }

  /** Body angular acceleration from a full pitch and a full yaw command at this thrust. */
  authority(thrustN: number, center: Vec3Tuple, inertia: Vec3Tuple) {
    const accel = (pitch: number, yaw: number): Vec3Tuple => {
      const { torque } = this.thrust(thrustN, pitch, yaw, center);
      return [torque[0] / inertia[0], torque[1] / inertia[1], torque[2] / inertia[2]];
    };
    return { pitch: accel(1, 0), yaw: accel(0, 1) };
  }

  private get plan(): StagePlan { return this.plans[this.current - 1]!; }

  private sum(value: (plan: StagePlan) => number): number {
    let total = 0;
    for (let i = this.current - 1; i < this.plans.length; i++) total += value(this.plans[i]!);
    return total;
  }
}
