import type { MaterialId } from '../contracts/hardware.ts';
import type { TechDisciplineId } from '../contracts/program.ts';
import type { PropellantId } from './propellants.ts';

export type Discipline = Exclude<TechDisciplineId, 'thermal'> | 'spacecraft';
export type RocketCycle = 'solid' | 'pressure-fed' | 'gas-generator' | 'tap-off'
  | 'expander' | 'staged-combustion' | 'full-flow';
export type JetCycle = 'turbojet' | 'afterburner' | 'turbofan' | 'ramjet';
export type Cooling = 'ablative' | 'film' | 'regenerative';
export type FlightRegime = 'mach1' | 'mach2' | 'mach3' | 'mach6' | 'stratosphere' | 'space'
  | 'reentry' | 'orbit';

export interface ProgramCapabilities {
  readonly tankDryMassMultiplier: number;
  readonly maxChamberPressureBar: number;
  readonly maxHeatFluxWM2: number;
  readonly maxTurbineInletTempK: number;
  readonly materials: readonly MaterialId[];
  readonly propellants: readonly PropellantId[];
  readonly cycles: readonly (RocketCycle | JetCycle)[];
  readonly cooling: readonly Cooling[];
  readonly minThrottle: number;
  readonly maxRestarts: number;
  readonly maxTankDiameterM: number;
  readonly flightComputerTier: 1 | 2 | 3 | 4 | 5;
  readonly avionicsMassMultiplier: number;
  readonly shieldHeatFluxWM2: number;
  readonly batteryWhKg: number;
  readonly solarWattsKg: number;
  readonly isruKgPerKWh: number;
}

export const BASE_CAPABILITIES: ProgramCapabilities = {
  tankDryMassMultiplier: 1,
  maxChamberPressureBar: 35, maxHeatFluxWM2: 32e6, maxTurbineInletTempK: 1150,
  materials: ['paint-white', 'paint-black', 'stainless', 'tps-ablative', 'glass'],
  propellants: ['alcohol-lox', 'kerolox', 'composite-solid', 'jet-a'],
  cycles: ['pressure-fed', 'solid', 'turbojet'], cooling: ['ablative', 'film'],
  minThrottle: 0.6, maxRestarts: 0, maxTankDiameterM: 2,
  flightComputerTier: 1, avionicsMassMultiplier: 1, shieldHeatFluxWM2: 0.4e6,
  batteryWhKg: 45, solarWattsKg: 0, isruKgPerKWh: 0,
};

export interface TechNode {
  readonly name: string;
  readonly mastery: number;
  readonly flight?: FlightRegime;
  /** Lists add choices, tank factors multiply, other fields replace earlier limits. */
  readonly grants: Partial<ProgramCapabilities>;
}

// Ordered tiers within each discipline. Higher tiers require all preceding ones.
export const TECH_TREE: Readonly<Record<Discipline, readonly TechNode[]>> = {
  metallurgy: [
    { name: 'Heat-treated aluminum and alloy steels', mastery: 4, grants: {
      tankDryMassMultiplier: 0.9, maxChamberPressureBar: 60, maxHeatFluxWM2: 48e6,
      maxTurbineInletTempK: 1300,
    } },
    { name: 'Copper liners and Inconel', mastery: 10, flight: 'mach1', grants: {
      materials: ['nozzle-alloy'], tankDryMassMultiplier: 0.96, maxChamberPressureBar: 105,
      maxHeatFluxWM2: 86e6, maxTurbineInletTempK: 1500,
    } },
    { name: 'Aluminum-lithium and titanium', mastery: 17, flight: 'space', grants: {
      materials: ['al-bare'], tankDryMassMultiplier: 0.88, maxChamberPressureBar: 155,
      maxHeatFluxWM2: 115e6, maxTurbineInletTempK: 1650,
    } },
    { name: 'Carbon composites and refractory alloys', mastery: 26, flight: 'reentry', grants: {
      materials: ['carbon'], tankDryMassMultiplier: 0.93, maxChamberPressureBar: 240,
      maxHeatFluxWM2: 155e6, maxTurbineInletTempK: 1850,
    } },
    { name: 'High-temperature stainless and ceramic coatings', mastery: 35, flight: 'orbit',
      grants: { maxChamberPressureBar: 350, maxHeatFluxWM2: 210e6, maxTurbineInletTempK: 2050 } },
  ],
  propulsion: [
    { name: 'Turbopumps and reheat', mastery: 4, grants: {
      cycles: ['gas-generator', 'afterburner'], cooling: ['regenerative'], minThrottle: 0.4,
    } },
    { name: 'Restartable injection and bypass fans', mastery: 10, flight: 'mach1', grants: {
      propellants: ['hypergolic'], cycles: ['tap-off', 'turbofan'], maxRestarts: 4,
    } },
    { name: 'Cryogenic expansion and ram compression', mastery: 16, flight: 'mach2', grants: {
      propellants: ['hydrolox'], cycles: ['expander', 'ramjet'], maxRestarts: 8,
    } },
    { name: 'Staged combustion', mastery: 24, flight: 'space',
      grants: { cycles: ['staged-combustion'], minThrottle: 0.25 } },
    { name: 'Full-flow methane and deep throttling', mastery: 34, flight: 'orbit', grants: {
      propellants: ['methalox'], cycles: ['full-flow'], minThrottle: 0.1, maxRestarts: 30,
    } },
  ],
  production: [
    { name: 'Orthogrid and common bulkheads', mastery: 3,
      grants: { tankDryMassMultiplier: 0.91, maxTankDiameterM: 4 } },
    { name: 'Isogrid and pressure stabilization', mastery: 8, flight: 'space',
      grants: { tankDryMassMultiplier: 0.92, maxTankDiameterM: 6 } },
    { name: 'Friction-stir welding and filament winding', mastery: 14, flight: 'orbit',
      grants: { tankDryMassMultiplier: 0.94, maxTankDiameterM: 10 } },
  ],
  avionics: [
    { name: 'Analog attitude hold', mastery: 2,
      grants: { flightComputerTier: 2, avionicsMassMultiplier: 0.85 } },
    { name: 'Digital inertial guidance and PVG', mastery: 6, flight: 'space',
      grants: { flightComputerTier: 3, avionicsMassMultiplier: 0.62 } },
    { name: 'Precision rendezvous and fly-by-wire', mastery: 12, flight: 'orbit',
      grants: { flightComputerTier: 4, avionicsMassMultiplier: 0.45 } },
    { name: 'Autonomous entry and pinpoint landing', mastery: 18, flight: 'reentry',
      grants: { flightComputerTier: 5, avionicsMassMultiplier: 0.32 } },
  ],
  aerodynamics: [
    { name: 'Supersonic shaping and lifting entry', mastery: 3, flight: 'mach1',
      grants: { shieldHeatFluxWM2: 1.5e6 } },
    { name: 'Carbon-phenolic ablatives', mastery: 10, flight: 'mach3',
      grants: { shieldHeatFluxWM2: 6e6 } },
    { name: 'Reusable hypersonic protection', mastery: 18, flight: 'reentry',
      grants: { shieldHeatFluxWM2: 10e6 } },
  ],
  spacecraft: [
    { name: 'Solar arrays and power conditioning', mastery: 2,
      grants: { batteryWhKg: 80, solarWattsKg: 25 } },
    { name: 'Orbital power and thermal control', mastery: 6, flight: 'space',
      grants: { batteryWhKg: 160, solarWattsKg: 80, materials: ['mli-gold', 'sofi-orange'] } },
    { name: 'Surface power and ice electrolysis', mastery: 12, flight: 'orbit',
      grants: { batteryWhKg: 230, solarWattsKg: 150, isruKgPerKWh: 0.1 } },
  ],
};

export const DISCIPLINES = Object.keys(TECH_TREE) as readonly Discipline[];
