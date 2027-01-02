import { MATERIALS } from '../data/materials.ts';
import { PROPELLANTS, type LiquidPropellantId } from '../data/propellants.ts';
import type { Cooling, ProgramCapabilities, RocketCycle } from '../data/tech.ts';
import { EARTH_BODY, STANDARD_GRAVITY_MS2 as g0 } from '../data/worlds.ts';

export type RocketDesign = {
  readonly kind: 'rocket';
  readonly chamberPressureBar: number;
  readonly throatDiameterM: number;
  readonly expansionRatio: number;
  readonly nozzleAlloy: 'stainless' | 'nozzle-alloy';
  readonly gimbalDeg?: number;
} & (
  | {
      readonly propellant: LiquidPropellantId;
      readonly cycle: Exclude<RocketCycle, 'solid'>;
      readonly cooling: Cooling;
      readonly mixtureRatio?: number;
      readonly minThrottle?: number;
      readonly restarts?: number;
    }
  | { readonly propellant: 'composite-solid'; readonly cycle: 'solid'; readonly cooling: 'ablative' }
);

// Lumped installed exhaust losses, feed-system mass factors and practical cycle limits.
const CYCLES = {
  solid:              { efficiency: 0.94, mass: 0.77, limitBar: 120 },
  'pressure-fed':     { efficiency: 0.96, mass: 0.81, limitBar: 65 },
  'gas-generator':    { efficiency: 0.93, mass: 1.00, limitBar: 150 },
  'tap-off':          { efficiency: 0.95, mass: 0.99, limitBar: 175 },
  expander:           { efficiency: 0.98, mass: 1.04, limitBar: 110 },
  'staged-combustion': { efficiency: 0.98, mass: 1.15, limitBar: 280 },
  'full-flow':        { efficiency: 0.99, mass: 1.23, limitBar: 380 },
} satisfies Record<RocketCycle, { efficiency: number; mass: number; limitBar: number }>;

const COOLING = {
  ablative: { fluxFraction: 0.72, mass: 1.08, efficiency: 1 },
  film: { fluxFraction: 0.86, mass: 1, efficiency: 0.97 },
  regenerative: { fluxFraction: 1, mass: 1.15, efficiency: 1 },
};

function areaRatio(mach: number, gamma: number): number {
  const power = (gamma + 1) / (2 * (gamma - 1));
  return ((2 + (gamma - 1) * mach ** 2) / (gamma + 1)) ** power / mach;
}

// Invert the supersonic branch of A/A* by bisection.
function exitPressureRatio(area: number, gamma: number): number {
  let lo = 1;
  let hi = 12;
  for (let step = 0; step < 48; step++) {
    const mid = (lo + hi) / 2;
    if (areaRatio(mid, gamma) < area) lo = mid;
    else hi = mid;
  }
  return (1 + (gamma - 1) * lo ** 2 / 2) ** (-gamma / (gamma - 1));
}

export function rocketPoint(design: RocketDesign, caps: ProgramCapabilities) {
  const { chamberPressureBar: bar, throatDiameterM: diameter, expansionRatio: area,
    gimbalDeg = 0, cycle, cooling, propellant, nozzleAlloy } = design;
  const solid = cycle === 'solid';
  const minThrottle = solid ? 1 : design.minThrottle ?? 1;
  const restarts = solid ? 0 : design.restarts ?? 0;
  const chemistry = PROPELLANTS[propellant];
  const ratio = solid ? null : design.mixtureRatio ?? PROPELLANTS[design.propellant].mixtureRatio;
  const relativeOF = ratio === null || chemistry.kind === 'solid' ? 1 : ratio / chemistry.mixtureRatio;
  if (!(bar >= 2 && bar <= 600 && diameter >= 0.001 && diameter <= 5 && area >= 1 && area <= 1000
    && gimbalDeg >= 0 && gimbalDeg <= 30 && minThrottle > 0 && minThrottle <= 1
    && Number.isSafeInteger(restarts) && restarts >= 0 && relativeOF >= 0.65 && relativeOF <= 1.35)) {
    throw new RangeError('Invalid rocket operating point');
  }
  if (cycle === 'expander' && cooling !== 'regenerative') {
    throw new RangeError('Expander cycle requires regenerative cooling');
  }

  const feed = CYCLES[cycle];
  const jacket = COOLING[cooling];
  const alloy = MATERIALS[nozzleAlloy];
  const pc = bar * 1e5;
  const throatAreaM2 = Math.PI * (diameter / 2) ** 2;
  const exitAreaM2 = throatAreaM2 * area;
  // Local approximation near each nominal mixture. Richer operation cools the gas.
  const cStarMS = chemistry.cStarMS * (1 - 0.65 * (relativeOF - 1) ** 2);
  const combustionTempK = chemistry.combustionTempK * (1 + 0.25 * (relativeOF - 1));
  const massFlowKgS = pc * throatAreaM2 / cStarMS;
  const gamma = chemistry.gamma;
  const pePc = exitPressureRatio(area, gamma);
  const exitPressurePa = pc * pePc;
  const ambientPa = EARTH_BODY.seaLevelPressurePa;
  const sepPc = 0.4 * ambientPa / pc;
  const flowSeparation = pePc < sepPc;

  // Constant-gamma momentum coefficient plus exit pressure force (NASA Glenn thrust equation).
  function thrust(pressureRatio: number, expansion: number, ambient: number): number {
    const momentum = Math.sqrt(2 * gamma ** 2 / (gamma - 1)
      * (2 / (gamma + 1)) ** ((gamma + 1) / (gamma - 1))
      * (1 - pressureRatio ** ((gamma - 1) / gamma)));
    return pc * throatAreaM2 * (feed.efficiency * jacket.efficiency * momentum
      + (pressureRatio - ambient / pc) * expansion);
  }

  const maxThrustVacN = thrust(pePc, area, 0);
  // Approximate a separated bell by truncating at Pe = 0.4 Pa. Full-area back pressure
  // would predict negative thrust for large vacuum bells fired on the ground.
  const separationMach = Math.sqrt(2 * (sepPc ** ((1 - gamma) / gamma) - 1) / (gamma - 1));
  const maxThrustSLN = flowSeparation
    ? thrust(sepPc, areaRatio(separationMach, gamma), ambientPa)
    : thrust(pePc, area, ambientPa);

  // Bartz-like scaling, normalized at a 100 mm throat and 50 bar. Cooling limits
  // are program tuning values, not material ratings for uncooled bulk metal.
  const throatHeatFluxWM2 = 38e6 * (bar / 50) ** 0.8 * (0.1 / diameter) ** 0.2
    * (combustionTempK / 3500) * (1800 / cStarMS) ** 0.8;
  const heatFluxLimitWM2 = caps.maxHeatFluxWM2 * jacket.fluxFraction
    * alloy.maxTempK / MATERIALS['nozzle-alloy'].maxTempK;
  const pressureLimitBar = Math.min(feed.limitBar, caps.maxChamberPressureBar);
  const thermalMargin = 1 - throatHeatFluxWM2 / heatFluxLimitWM2;
  const pressureMargin = 1 - bar / pressureLimitBar;
  const designMargin = Math.min(pressureMargin, thermalMargin) - (flowSeparation ? 0.08 : 0);

  // Empirical installed mass: feed package, actuators, and a thin conical shell.
  const options = 1 + 0.012 * gimbalDeg + 0.12 * (1 - minThrottle) + 0.02 * Math.sqrt(restarts);
  const dryMassKg = (6 + 4.1 * massFlowKgS ** 0.91 * feed.mass * jacket.mass
    + 2.5 * exitAreaM2 * 0.0015 * alloy.densityKgM3) * options;
  const unlocked = caps.propellants.includes(propellant) && caps.cycles.includes(cycle)
    && caps.cooling.includes(cooling) && caps.materials.includes(nozzleAlloy)
    && minThrottle >= caps.minThrottle && restarts <= caps.maxRestarts;
  return {
    kind: 'rocket' as const, unlocked, chamberPressureBar: bar, chamberPressurePa: pc,
    minThrottle, mixtureRatio: ratio, cStarMS, combustionTempK, throatAreaM2, exitAreaM2,
    exitPressurePa, flowSeparation, maxThrustVacN, maxThrustSLN, massFlowKgS,
    ispVacS: maxThrustVacN / (massFlowKgS * g0), ispSLS: maxThrustSLN / (massFlowKgS * g0),
    dryMassKg, thrustWeightRatio: maxThrustSLN / (dryMassKg * g0),
    vacuumThrustWeightRatio: maxThrustVacN / (dryMassKg * g0),
    throatHeatFluxWM2, heatFluxLimitWM2, pressureLimitBar, thermalMargin, pressureMargin, designMargin,
  };
}
