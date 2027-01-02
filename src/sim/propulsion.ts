import type { EngineSpec } from '../contracts/hardware.ts';
import type { EngineEvalInput, EngineEvalOutput } from '../contracts/sim.ts';
import { STANDARD_GRAVITY_MS2 } from '../data/worlds.ts';

const SEA_LEVEL_DENSITY_KG_M3 = 1.225;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/**
 * Evaluates rocket or air-breathing jet engine performance deterministically.
 * - Rocket: exact nozzle back-pressure thrust loss T = u * T_vac - P_a * A_e,
 *   mass flow mdot = u * T_vac / (Isp_vac * g0), giving exact Tsiolkovsky delta-V in vacuum.
 * - Jet: scales thrust with air density ratio, ram-recovery Mach curve, ceiling roll-off,
 *   and dry/afterburner throttle schedule.
 */
export function evaluateEngine(
  spec: EngineSpec,
  input: EngineEvalInput,
): EngineEvalOutput {
  if (input.propellantAvailableKg <= 0 || input.throttle <= 1e-4) {
    return {
      thrustN: 0,
      massFlowKgS: 0,
      effectiveIspS: 0,
      afterburnerActive: false,
    };
  }

  const rawThrottle = clamp(input.throttle, 0, 1);

  if (spec.kind === 'rocket') {
    const effThrottle = Math.max(spec.minThrottle, rawThrottle);
    const vacThrustN = effThrottle * spec.maxThrustVacN;
    const massFlowKgS = vacThrustN / (spec.ispVacS * STANDARD_GRAVITY_MS2);
    const pressureLossN = Math.max(0, input.ambientPressurePa) * spec.exitAreaM2;
    const thrustN = Math.max(0, vacThrustN - pressureLossN);
    const effectiveIspS =
      massFlowKgS > 1e-12 ? thrustN / (massFlowKgS * STANDARD_GRAVITY_MS2) : 0;

    return {
      thrustN,
      massFlowKgS,
      effectiveIspS,
      afterburnerActive: false,
    };
  }

  // Air-breathing turbojet + optional afterburner
  const densityRatio = clamp(input.airDensityKgM3 / SEA_LEVEL_DENSITY_KG_M3, 0, 1.25);
  const serviceCeilingM = spec.serviceCeilingM ?? 20_000;
  if (densityRatio <= 1e-4 || input.altitudeM > serviceCeilingM * 1.25) {
    return {
      thrustN: 0,
      massFlowKgS: 0,
      effectiveIspS: 0,
      afterburnerActive: false,
    };
  }

  const maxMach = spec.maxMach ?? 2.2;
  // Ram-recovery factor: rises gently through Mach 1.3 then rolls off toward maxMach
  let machFactor: number;
  if (input.mach <= 1.35) {
    machFactor = 1.0 + 0.18 * input.mach;
  } else if (input.mach < maxMach) {
    const frac = (input.mach - 1.35) / Math.max(0.2, maxMach - 1.35);
    machFactor = 1.243 * (1 - 0.65 * frac * frac);
  } else {
    const over = input.mach - maxMach;
    machFactor = Math.max(0, 0.435 * Math.exp(-3.0 * over));
  }

  // Altitude density scaling (turbine thrust tracks ~sigma^0.78)
  const altScale = Math.pow(densityRatio, 0.78);

  const abMultiplier = spec.afterburnerMultiplier ?? 1.0;
  const hasAfterburner = abMultiplier > 1.01;
  let throttleScale: number;
  let afterburnerActive = false;
  let ispS = spec.ispSLS;

  if (hasAfterburner && rawThrottle > 0.8) {
    afterburnerActive = true;
    const abFrac = (rawThrottle - 0.8) / 0.2;
    throttleScale = 1.0 + abFrac * (abMultiplier - 1.0);
    // Afterburner increases fuel consumption (lower Isp)
    ispS = spec.ispSLS / (1.0 + 0.95 * abFrac);
  } else {
    const dryNorm = hasAfterburner ? rawThrottle / 0.8 : rawThrottle;
    throttleScale = Math.max(spec.minThrottle, dryNorm);
  }

  const thrustN = Math.max(0, spec.maxThrustSLN * altScale * machFactor * throttleScale);
  const massFlowKgS = ispS > 1e-6 ? thrustN / (ispS * STANDARD_GRAVITY_MS2) : 0;

  return {
    thrustN,
    massFlowKgS,
    effectiveIspS: ispS,
    afterburnerActive,
  };
}

/** Integrate only the available propellant. Mean thrust delivers the precise
 * available impulse over the integrator step, including a fractional cutoff. */
export function integrateBurn(spec: EngineSpec, input: EngineEvalInput, dryMassKg: number, dtSec: number) {
  const engine = evaluateEngine(spec, input);
  const consumedKg = Math.min(input.propellantAvailableKg, engine.massFlowKgS * dtSec);
  const burnSec = engine.massFlowKgS > 0 ? consumedKg / engine.massFlowKgS : 0;
  const impulseNs = engine.thrustN * burnSec;
  return {
    consumedKg, burnSec, impulseNs,
    midpointMassKg: dryMassKg + input.propellantAvailableKg - consumedKg / 2,
    thrustN: dtSec > 0 ? impulseNs / dtSec : 0,
    ispS: engine.effectiveIspS,
  };
}
