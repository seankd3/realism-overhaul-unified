import { PROPELLANTS } from '../data/propellants.ts';
import type { ProgramCapabilities } from '../data/tech.ts';
import { EARTH_BODY, GAMMA_AIR, GAS_CONSTANT_AIR_J_KG_K, STANDARD_GRAVITY_MS2 } from '../data/worlds.ts';

interface Turbine {
  readonly pressureRatio: number;
  readonly turbineInletTempK: number;
}

export type JetDesign = {
  readonly kind: 'jet';
  /** Total air passing through the engine at the chosen test condition. */
  readonly airFlowKgS: number;
} & (
  | (Turbine & { readonly cycle: 'turbojet' | 'afterburner' })
  | (Turbine & { readonly cycle: 'turbofan'; readonly bypassRatio: number })
  | { readonly cycle: 'ramjet'; readonly combustorTempK: number; readonly inletMach: number }
);

const fuel = PROPELLANTS['jet-a'];
const exponent = (GAMMA_AIR - 1) / GAMMA_AIR;
const cp = GAS_CONSTANT_AIR_J_KG_K / exponent;

function exhaustSpeed(tempK: number, pressureRatio: number): number {
  return Math.sqrt(2 * 0.96 * cp * tempK * Math.max(0, 1 - pressureRatio ** -exponent));
}

/** Constant-cp Brayton cycle with fully expanded, separate streams and fixed efficiencies.
 * Turbine engines are evaluated at sea-level static. Ramjets need a moving inlet stream.
 */
export function jetPoint(design: JetDesign, caps: ProgramCapabilities) {
  const ram = design.cycle === 'ramjet';
  const bypass = design.cycle === 'turbofan' ? design.bypassRatio : 0;
  const mach = ram ? design.inletMach : 0;
  const pressureRatio = ram ? 1 : design.pressureRatio;
  const hotK = ram ? design.combustorTempK : design.turbineInletTempK;
  if (!(design.airFlowKgS > 0 && design.airFlowKgS <= 5000 && mach >= 0 && mach <= 6
    && (ram || pressureRatio > 1) && pressureRatio <= 100 && hotK > 0 && hotK <= fuel.combustionTempK
    && bypass >= 0 && bypass <= 20 && (design.cycle !== 'turbofan' || bypass > 0))) {
    throw new RangeError('Invalid jet operating point');
  }

  const ambientK = EARTH_BODY.seaLevelTempK;
  const incomingMS = mach * Math.sqrt(GAMMA_AIR * GAS_CONSTANT_AIR_J_KG_K * ambientK);
  const ramRatio = 1 + (GAMMA_AIR - 1) / 2 * mach ** 2;
  const inletK = ambientK * ramRatio;
  const inletPressureRatio = ramRatio ** (1 / exponent) * (1 - 0.075 * Math.max(0, mach - 1) ** 1.35);
  const compressorRiseK = inletK * (pressureRatio ** exponent - 1) / 0.85;
  const fanRatio = bypass ? 1.55 : 1;
  const fanRiseK = inletK * (fanRatio ** exponent - 1) / 0.9;
  const burnerInK = inletK + compressorRiseK;
  const heatK = 0.98 * fuel.lowerHeatingValueJKg / cp;
  const primaryFuel = (hotK - burnerInK) / (heatK - hotK);
  const turbineDropK = (compressorRiseK + bypass * fanRiseK) / (0.99 * (1 + primaryFuel));
  const turbineOutK = hotK - turbineDropK;
  const expansion = Math.max(0, 1 - turbineDropK / (0.9 * hotK)) ** (1 / exponent);
  const reheat = design.cycle === 'afterburner';
  const exhaustK = reheat ? Math.max(turbineOutK, 2050) : turbineOutK;
  const fuelRatio = primaryFuel + (1 + primaryFuel) * (exhaustK - turbineOutK) / (heatK - exhaustK);
  const corePressureRatio = inletPressureRatio * pressureRatio * 0.95 * expansion * (reheat ? 0.95 : 1);
  const coreFlow = design.airFlowKgS / (1 + bypass);
  const fanMS = exhaustSpeed(inletK + fanRiseK, fanRatio);
  const coreMS = exhaustSpeed(Math.max(0, exhaustK), corePressureRatio);
  const netN = coreFlow * ((1 + fuelRatio) * coreMS + bypass * fanMS - (1 + bypass) * incomingMS);
  const operable = primaryFuel > 0 && fuelRatio <= 1 / fuel.stoichiometricAirFuelRatio
    && corePressureRatio > 1 && netN > 0 && (!ram || mach >= 1.5);
  const thrustN = operable ? netN : 0;
  const massFlowKgS = operable ? coreFlow * fuelRatio : 0;
  const tempLimitK = ram ? fuel.combustionTempK : caps.maxTurbineInletTempK;
  // Installed mass fit in kg per kg/s, including fan, hot section and reheat duct.
  const dryMassKg = 10 + coreFlow * (ram ? 5 : 9 + 0.32 * pressureRatio + 2.7 * bypass + (reheat ? 2 : 0));
  return {
    kind: 'jet' as const, thrustN, massFlowKgS, dryMassKg, operable,
    thrustWeightRatio: thrustN / (STANDARD_GRAVITY_MS2 * dryMassKg),
    tsfcKgPerKNHour: operable ? 3.6e6 * massFlowKgS / thrustN : null,
    turbineInletTempK: ram ? null : hotK,
    temperatureLimitK: tempLimitK,
    designMargin: operable ? 1 - hotK / tempLimitK : -1,
    unlocked: caps.cycles.includes(design.cycle) && caps.propellants.includes('jet-a'),
  };
}
