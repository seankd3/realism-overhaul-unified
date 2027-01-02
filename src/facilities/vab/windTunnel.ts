import type { VesselBlueprint } from '../../contracts/hardware.ts';
import type { Vec3Tuple } from '../../contracts/world.ts';
import {
  aeroForcesToBodyVector,
  compileAeroModel,
  DEG_TO_RAD,
  FarAeroSolver,
  massProperties,
  WorldQuery,
  type CompiledAeroModel,
} from '../../sim/index.ts';

export type StabilityStatus = 'stable' | 'marginal' | 'unstable';
export type MachRegime = 'subsonic' | 'transonic' | 'supersonic';

export interface WindTunnelOptions {
  readonly mach: number;
  readonly fuelFraction: number;
  readonly alphaDeg?: number;
  readonly altitudeM?: number;
}

export interface WindTunnelResult {
  readonly mach: number;
  readonly regime: MachRegime;
  readonly fuelFraction: number;
  readonly alphaDeg: number;
  readonly massKg: number;
  readonly comBodyM: Vec3Tuple;
  readonly copBodyM: Vec3Tuple;
  readonly macM: number;
  readonly staticMarginM: number;
  readonly staticMarginPercentMac: number;
  readonly stability: StabilityStatus;
  readonly cl: number;
  readonly cd: number;
  readonly cdWave: number;
  readonly liftToDrag: number;
  readonly copShiftChordFraction: number;
  readonly stalled: boolean;
  readonly advice: string;
}

interface CachedAero {
  readonly model: CompiledAeroModel;
  readonly solver: FarAeroSolver;
  readonly macM: number;
}

const AERO_CACHE = new WeakMap<VesselBlueprint, CachedAero>();
const WORLD_QUERY = new WorldQuery({ includeJ2: false, includeThirdBodies: false });

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function computeMacM(blueprint: VesselBlueprint, model: CompiledAeroModel): number {
  let areaSum = 0;
  let chordAreaSum = 0;
  for (const panel of model.panels) {
    if (panel.body) continue;
    areaSum += panel.areaM2;
    chordAreaSum += panel.areaM2 * panel.chordM;
  }
  if (areaSum > 1e-6) return chordAreaSum / areaSum;
  let maxDiameter = 1.0;
  for (const part of blueprint.parts) {
    if (!part.aeroSurface && part.kind !== 'gear') {
      maxDiameter = Math.max(maxDiameter, part.radiusM * 2);
    }
  }
  return maxDiameter;
}

function getAero(blueprint: VesselBlueprint): CachedAero {
  const cached = AERO_CACHE.get(blueprint);
  if (cached) return cached;
  const model = compileAeroModel(blueprint);
  const solver = new FarAeroSolver(model);
  const entry: CachedAero = { model, solver, macM: computeMacM(blueprint, model) };
  AERO_CACHE.set(blueprint, entry);
  return entry;
}

function bodyVelocity(speed: number, alphaRad: number, betaRad: number): Vec3Tuple {
  const yz = speed * Math.cos(betaRad);
  return [speed * Math.sin(betaRad), -yz * Math.sin(alphaRad), yz * Math.cos(alphaRad)];
}

function classifyStability(staticMarginM: number, macM: number): StabilityStatus {
  if (staticMarginM < 0.02) return 'unstable';
  if (staticMarginM < Math.max(0.12, 0.05 * macM)) return 'marginal';
  return 'stable';
}

function buildAdvice(
  stability: StabilityStatus,
  staticMarginM: number,
  staticMarginPercentMac: number,
  mach: number,
  isRocket: boolean,
): string {
  const mStr = mach.toFixed(2);
  const dist = Math.abs(staticMarginM).toFixed(2);
  const pct = Math.abs(staticMarginPercentMac).toFixed(0);
  if (stability === 'unstable') {
    const fix = isRocket
      ? 'add larger aft fins or shift mass forward'
      : 'move wings aft or add tail fin';
    return `Unstable: CoP is ${dist} m ahead of CoM at Mach ${mStr} — ${fix}`;
  }
  if (stability === 'marginal') {
    const fix = isRocket
      ? 'increase tail fin span for safer ascent margin'
      : 'shift wings slightly aft or check dry-fuel CoM';
    return `Marginal: CoP is only ${dist} m (${pct}% MAC) aft of CoM at Mach ${mStr} — ${fix}`;
  }
  if (!isRocket && staticMarginPercentMac > 65) {
    return `CoP is ${dist} m aft of CoM (${pct}% MAC) at Mach ${mStr} — very nose-heavy, trim carefully`;
  }
  return `CoP is ${dist} m aft of CoM (${pct}% MAC) at Mach ${mStr} — stable`;
}

/**
 * Queries the real compiled FAR aero solver (`src/sim/aero.ts`) and mass model (`src/sim/geometry.ts`)
 * at symmetric small incidences to extract the exact neutral point / Center of Pressure in body coordinates.
 */
export function evaluateWindTunnel(
  blueprint: VesselBlueprint,
  options: WindTunnelOptions,
): WindTunnelResult {
  const mach = clamp(options.mach, 0.2, 3.0);
  const fuelFraction = clamp(options.fuelFraction, 0, 1);
  const alphaDeg = clamp(options.alphaDeg ?? 4, 1, 12);
  const altitudeM = Math.max(0, options.altitudeM ?? 0);

  const { solver, macM } = getAero(blueprint);
  const { massKg, center: comBodyM } = massProperties(blueprint, fuelFraction);
  const atmo = WORLD_QUERY.sampleAtmosphere('earth', altitudeM);
  const speedOfSoundMS = atmo.speedOfSoundMS > 1 ? atmo.speedOfSoundMS : 340.3;
  const densityKgM3 = atmo.densityKgM3 > 1e-6 ? atmo.densityKgM3 : 1.225;
  const airspeedMS = mach * speedOfSoundMS;
  const dAlpha = alphaDeg * DEG_TO_RAD;
  const dBeta = 4 * DEG_TO_RAD;

  const base = {
    airspeedMS,
    mach,
    densityKgM3,
    speedOfSoundMS,
    pitchCmd: 0,
    rollCmd: 0,
    yawCmd: 0,
    centerOfMassBodyM: comBodyM,
    omegaBodyRadS: [0, 0, 0] as Vec3Tuple,
  };

  // Symmetric ±alpha cancels symmetric axial drag moment (ry * Fz), yielding exact dM/dFy = z_cp - z_com.
  const aPlus = solver.computeAero({ ...base, alphaRad: dAlpha, betaRad: 0 });
  const aMinus = solver.computeAero({ ...base, alphaRad: -dAlpha, betaRad: 0 });
  const fyPlus = aeroForcesToBodyVector(aPlus, bodyVelocity(airspeedMS, dAlpha, 0))[1];
  const fyMinus = aeroForcesToBodyVector(aMinus, bodyVelocity(airspeedMS, -dAlpha, 0))[1];
  const dFy = fyPlus - fyMinus;
  const dPitch = aPlus.pitchMomentNm - aMinus.pitchMomentNm;
  const dRollAlpha = aPlus.rollMomentNm - aMinus.rollMomentNm;

  const copZ = Math.abs(dFy) > 1e-4 ? comBodyM[2] + dPitch / dFy : comBodyM[2];
  const copX = Math.abs(dFy) > 1e-4 ? comBodyM[0] + dRollAlpha / dFy : comBodyM[0];

  const bPlus = solver.computeAero({ ...base, alphaRad: 0, betaRad: dBeta });
  const bMinus = solver.computeAero({ ...base, alphaRad: 0, betaRad: -dBeta });
  const fxPlus = aeroForcesToBodyVector(bPlus, bodyVelocity(airspeedMS, 0, dBeta))[0];
  const fxMinus = aeroForcesToBodyVector(bMinus, bodyVelocity(airspeedMS, 0, -dBeta))[0];
  const dFx = fxPlus - fxMinus;
  const dRollBeta = bPlus.rollMomentNm - bMinus.rollMomentNm;
  const copY = Math.abs(dFx) > 1e-4 ? comBodyM[1] - dRollBeta / dFx : comBodyM[1];

  const copBodyM: Vec3Tuple = [copX, copY, copZ];
  // Body +Z points toward nose: CoP aft of CoM (copZ < comZ) gives positive static margin.
  const staticMarginM = comBodyM[2] - copBodyM[2];
  const staticMarginPercentMac = macM > 1e-6 ? (staticMarginM / macM) * 100 : 0;
  const stability = classifyStability(staticMarginM, macM);
  const regime: MachRegime = mach < 0.85 ? 'subsonic' : mach <= 1.25 ? 'transonic' : 'supersonic';
  const liftToDrag = aPlus.cd > 1e-6 ? aPlus.cl / aPlus.cd : 0;

  return {
    mach,
    regime,
    fuelFraction,
    alphaDeg,
    massKg,
    comBodyM,
    copBodyM,
    macM,
    staticMarginM,
    staticMarginPercentMac,
    stability,
    cl: aPlus.cl,
    cd: aPlus.cd,
    cdWave: aPlus.cdWave,
    liftToDrag,
    copShiftChordFraction: aPlus.copShiftChordFraction,
    stalled: aPlus.stalled,
    advice: buildAdvice(
      stability,
      staticMarginM,
      staticMarginPercentMac,
      mach,
      blueprint.initialOrientation === 'vertical-pad',
    ),
  };
}
