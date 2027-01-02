import type {
  Cooling, EngineAnalysis, EngineDesign, JetCycle, JetDesign,
  LiquidPropellantId, RocketCycle, RocketDesign,
} from '../../contracts/engine.ts';
import { MATERIALS } from '../../data/materials.ts';
import { PROPELLANTS } from '../../data/propellants.ts';
import {
  DISCIPLINES, TECH_TREE, type Discipline, type ProgramCapabilities,
} from '../../data/tech.ts';
import { STANDARD_GRAVITY_MS2 } from '../../data/worlds.ts';
import { analyzeJet, analyzeRocket } from '../../program/engineArchitect.ts';

export const DEFAULT_ROCKET_DESIGN = {
  kind: 'rocket',
  propellant: 'alcohol-lox',
  cycle: 'pressure-fed',
  chamberPressureBar: 24,
  throatDiameterM: 0.12,
  expansionRatio: 8,
  cooling: 'film',
  nozzleAlloy: 'stainless',
  gimbalDeg: 4,
  minThrottle: 0.6,
} as const satisfies RocketDesign;

export const DEFAULT_JET_DESIGN = {
  kind: 'jet',
  cycle: 'turbojet',
  airFlowKgS: 55,
  pressureRatio: 8.5,
  turbineInletTempK: 1060,
} as const satisfies JetDesign;

export interface OptionMeta<T extends string> {
  readonly id: T;
  readonly label: string;
  readonly hint: string;
}

export const ROCKET_CYCLES: readonly OptionMeta<RocketCycle>[] = [
  { id: 'pressure-fed', label: 'Pressure-Fed', hint: 'Simple helium/N2 tank blowdown' },
  { id: 'solid', label: 'Solid Motor', hint: 'Cast composite grain, non-throttleable' },
  { id: 'gas-generator', label: 'Gas Generator', hint: 'Turbopump open exhaust cycle' },
  { id: 'tap-off', label: 'Tap-Off', hint: 'Main-chamber bleed turbopump' },
  { id: 'expander', label: 'Expander', hint: 'Regen coolant drives turbine' },
  { id: 'staged-combustion', label: 'Staged Combustion', hint: 'High-pressure closed preburner' },
  { id: 'full-flow', label: 'Full-Flow Staged', hint: 'Dual fuel/ox-rich preburners' },
];

export const JET_CYCLES: readonly OptionMeta<JetCycle>[] = [
  { id: 'turbojet', label: 'Turbojet', hint: 'Direct-core supersonic exhaust' },
  { id: 'afterburner', label: 'Afterburner', hint: 'Reheat duct for transonic punch' },
  { id: 'turbofan', label: 'Turbofan', hint: 'High-efficiency bypass fan' },
  { id: 'ramjet', label: 'Ramjet', hint: 'Supersonic shock-inlet burner (M>=1.5)' },
];

export const LIQUID_PROPELLANTS: readonly OptionMeta<LiquidPropellantId>[] = [
  { id: 'alcohol-lox', label: 'Ethanol / LOX', hint: 'Cool-burning early liquid baseline' },
  { id: 'kerolox', label: 'RP-1 / LOX', hint: 'Dense kerosene booster propellant' },
  { id: 'hypergolic', label: 'UDMH / NTO', hint: 'Storable self-igniting propellants' },
  { id: 'hydrolox', label: 'LH2 / LOX', hint: 'High-ISP cryogenic upper-stage fuel' },
  { id: 'methalox', label: 'CH4 / LOX', hint: 'Clean-burning reusable cryo fuel' },
];

export const COOLING_OPTIONS: readonly OptionMeta<Cooling>[] = [
  { id: 'ablative', label: 'Ablative', hint: 'Char-layer phenolic chamber liner' },
  { id: 'film', label: 'Film Cooled', hint: 'Boundary-layer fuel curtain' },
  { id: 'regenerative', label: 'Regenerative', hint: 'Milled coolant channels around throat' },
];

export const NOZZLE_ALLOYS: readonly OptionMeta<'stainless' | 'nozzle-alloy'>[] = [
  { id: 'stainless', label: '301 Stainless', hint: '1,320 K wall limit' },
  { id: 'nozzle-alloy', label: 'Inconel-718', hint: '1,620 K superalloy limit' },
];

const DISCIPLINE_LABEL: Readonly<Record<Discipline, string>> = {
  propulsion: 'Propulsion',
  materials: 'Materials',
  aerothermodynamics: 'Aerothermo',
  structures: 'Structures',
  avionics: 'Avionics',
  'spacecraft-systems': 'Spacecraft',
};

function findGrantRequirement(
  field: 'cycles' | 'propellants' | 'cooling' | 'materials',
  id: string,
): string | null {
  for (const discipline of DISCIPLINES) {
    const nodes = TECH_TREE[discipline];
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i]!;
      const list = node.grants[field] as readonly string[] | undefined;
      if (list?.includes(id)) {
        const flight = node.flight ? ` + ${node.flight.toUpperCase()}` : '';
        return `${DISCIPLINE_LABEL[discipline]} T${i + 1} (${node.mastery} pts${flight})`;
      }
    }
  }
  return null;
}

export function requirementForCycle(cycle: RocketCycle | JetCycle, caps: ProgramCapabilities): string | null {
  return caps.cycles.includes(cycle) ? null : findGrantRequirement('cycles', cycle);
}

export function requirementForPropellant(
  propellant: LiquidPropellantId | 'composite-solid' | 'jet-a',
  caps: ProgramCapabilities,
): string | null {
  return caps.propellants.includes(propellant) ? null : findGrantRequirement('propellants', propellant);
}

export function requirementForCooling(cooling: Cooling, caps: ProgramCapabilities): string | null {
  return caps.cooling.includes(cooling) ? null : findGrantRequirement('cooling', cooling);
}

export function requirementForAlloy(
  alloy: 'stainless' | 'nozzle-alloy',
  caps: ProgramCapabilities,
): string | null {
  return caps.materials.includes(alloy) ? null : findGrantRequirement('materials', alloy);
}

export function analyzeForStand(
  design: EngineDesign,
  capabilities: ProgramCapabilities,
  qualifiedSeconds = 0,
  ambientPressurePa?: number,
): EngineAnalysis {
  return design.kind === 'rocket'
    ? analyzeRocket(design, capabilities, qualifiedSeconds, ambientPressurePa)
    : analyzeJet(design, capabilities, qualifiedSeconds);
}

export function jetIspS(analysis: Extract<EngineAnalysis, { kind: 'jet' }>): number {
  if (!analysis.operable || !analysis.tsfcKgPerKNHour || analysis.tsfcKgPerKNHour <= 0) return 0;
  return 3_600_000 / (analysis.tsfcKgPerKNHour * STANDARD_GRAVITY_MS2);
}

export function tempLimitForDesign(design: EngineDesign, analysis: EngineAnalysis): number {
  if (design.kind === 'rocket') return MATERIALS[design.nozzleAlloy].maxTempK;
  return analysis.kind === 'jet' ? analysis.temperatureLimitK : 1150;
}

export function propellantLabel(design: EngineDesign): string {
  if (design.kind === 'jet') return PROPELLANTS['jet-a'].fuel.name;
  const chem = PROPELLANTS[design.propellant];
  return chem.kind === 'solid' ? chem.grain.name : `${chem.fuel.name} / ${chem.oxidizer.name}`;
}
