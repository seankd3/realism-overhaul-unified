import type {
  Cooling, EngineAnalysis, EngineDesign, JetCycle, JetDesign,
  LiquidPropellantId, RocketCycle, RocketDesign,
} from '../../contracts/engine.ts';
import type { EngineSpec } from '../../contracts/hardware.ts';
import type { TechDisciplineId } from '../../contracts/program.ts';
import { MATERIALS } from '../../data/materials.ts';
import { PROPELLANTS } from '../../data/propellants.ts';
import {
  DISCIPLINES, TECH_TREE, type Discipline, type ProgramCapabilities,
} from '../../data/tech.ts';
import { STANDARD_GRAVITY_MS2 } from '../../data/worlds.ts';
import { analyzeJet, analyzeRocket } from '../../program/engineArchitect.ts';
import {
  createInitialProgramState, masteryPoints, recordStaticFire,
  type StaticFireRecord,
} from '../../program/progression.ts';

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
        return `${DISCIPLINE_LABEL[discipline]} T${i + 2} (${node.mastery} pts${flight})`;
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
): EngineAnalysis {
  return design.kind === 'rocket'
    ? analyzeRocket(design, capabilities, qualifiedSeconds)
    : analyzeJet(design, capabilities, qualifiedSeconds);
}

export function jetIspS(analysis: Extract<EngineAnalysis, { kind: 'jet' }>): number {
  if (!analysis.operable || !analysis.tsfcKgPerKNHour || analysis.tsfcKgPerKNHour <= 0) return 0;
  return 3_600_000 / (analysis.tsfcKgPerKNHour * STANDARD_GRAVITY_MS2);
}

export function designToEngineSpec(
  name: string,
  design: EngineDesign,
  analysis: EngineAnalysis,
): EngineSpec {
  const slug = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'custom-engine';
  if (design.kind === 'rocket' && analysis.kind === 'rocket') {
    return {
      id: `ts-${slug}`,
      name: name.trim() || 'Custom Rocket Engine',
      kind: 'rocket',
      dryMassKg: analysis.dryMassKg,
      maxThrustVacN: Math.max(100, analysis.maxThrustVacN),
      maxThrustSLN: Math.max(100, analysis.maxThrustSLN),
      ispVacS: Math.max(50, analysis.ispVacS),
      ispSLS: Math.max(50, analysis.ispSLS),
      exitAreaM2: Math.max(0.002, analysis.exitAreaM2),
      chamberPressurePa: analysis.chamberPressurePa,
      minThrottle: analysis.minThrottle,
    };
  }
  const jet = analysis as Extract<EngineAnalysis, { kind: 'jet' }>;
  const jetDesign = design as JetDesign;
  const isp = Math.max(400, jetIspS(jet));
  const inletRadiusM = Math.sqrt(jetDesign.airFlowKgS / (Math.PI * 180));
  const exitRadiusM = 0.66 * inletRadiusM;
  const thrustN = Math.max(500, jet.thrustN);
  return {
    id: `ts-${slug}`,
    name: name.trim() || 'Custom Jet Engine',
    kind: 'jet',
    dryMassKg: jet.dryMassKg,
    maxThrustVacN: thrustN,
    maxThrustSLN: thrustN,
    ispVacS: isp,
    ispSLS: isp,
    exitAreaM2: Math.PI * exitRadiusM * exitRadiusM,
    chamberPressurePa: 101_325 * (jetDesign.cycle === 'ramjet' ? 4 : jetDesign.pressureRatio),
    minThrottle: 0.08,
    ...(jetDesign.cycle === 'afterburner' ? { afterburnerMultiplier: 1.45 } : {}),
    maxMach: jetDesign.cycle === 'ramjet' ? 4.2 : jetDesign.cycle === 'afterburner' ? 2.4 : 1.4,
    serviceCeilingM: jetDesign.cycle === 'ramjet' ? 32_000 : 21_000,
  };
}

export function computeMasteryPreview(
  record: StaticFireRecord,
): Readonly<Partial<Record<TechDisciplineId, number>>> {
  const base = createInitialProgramState();
  const safeRecord: StaticFireRecord = record.durationSec === 0 && record.failure !== 'ignition'
    ? { ...record, durationSec: 0.01 }
    : record;
  const next = recordStaticFire(base, safeRecord);
  const prop = masteryPoints(next, 'propulsion') - masteryPoints(base, 'propulsion');
  const mat = masteryPoints(next, 'materials') - masteryPoints(base, 'materials');
  const struct = masteryPoints(next, 'structures') - masteryPoints(base, 'structures');
  const out: Partial<Record<TechDisciplineId, number>> = {};
  if (prop > 0) out.propulsion = prop;
  if (mat > 0) out.materials = mat;
  if (struct > 0) out.structures = struct;
  return out;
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
