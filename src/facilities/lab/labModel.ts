import type { Cooling, JetCycle, RocketCycle } from '../../contracts/engine.ts';
import type { MaterialId } from '../../contracts/hardware.ts';
import { MATERIALS } from '../../data/materials.ts';
import type { PropellantId } from '../../data/propellants.ts';
import {
  BASE_CAPABILITIES,
  DISCIPLINES,
  TECH_TREE,
  type Discipline,
  type FlightRegime,
  type ProgramCapabilities,
  type TechNode,
} from '../../data/tech.ts';
import {
  masteryPoints,
  research,
  resolveCapabilities,
  type Anomaly,
  type ProgramState,
} from '../../program/progression.ts';

export const LAB_RESEARCH_COST_FUNDS = 50_000;

export type LabNodeStatus = 'unlocked' | 'available' | 'locked';

export interface DisciplineMeta {
  readonly id: Discipline;
  readonly name: string;
  readonly shortCode: string;
  readonly accentColor: string;
  readonly description: string;
}

export const DISCIPLINE_META: Readonly<Record<Discipline, DisciplineMeta>> = {
  materials: {
    id: 'materials', name: 'Materials & Metallurgy', shortCode: 'MAT', accentColor: '#e8a958',
    description: 'High-strength alloys, thermal liners, and lightweight pressure shells.',
  },
  propulsion: {
    id: 'propulsion', name: 'Propulsion', shortCode: 'PRP', accentColor: '#ff8b66',
    description: 'Turbopumps, cooling channels, advanced cycles, and new propellants.',
  },
  structures: {
    id: 'structures', name: 'Structures', shortCode: 'STR', accentColor: '#89e8bc',
    description: 'Isogrid tanks, common bulkheads, and larger airframe diameters.',
  },
  avionics: {
    id: 'avionics', name: 'Avionics & Guidance', shortCode: 'AVI', accentColor: '#7ec8e3',
    description: 'Flight computers, inertial guidance, and compact flight control stacks.',
  },
  aerothermodynamics: {
    id: 'aerothermodynamics', name: 'Aerothermodynamics', shortCode: 'AER', accentColor: '#f4c96b',
    description: 'Supersonic area ruling, lifting entry, and high-flux heatshields.',
  },
  'spacecraft-systems': {
    id: 'spacecraft-systems', name: 'Spacecraft Systems', shortCode: 'SYS', accentColor: '#b7a2f0',
    description: 'Orbital power, cryogenic insulation, batteries, and surface ISRU.',
  },
};

export interface LabNodeModel {
  readonly id: string;
  readonly discipline: Discipline;
  readonly tier: number;
  readonly name: string;
  readonly status: LabNodeStatus;
  readonly prerequisites: readonly string[];
  readonly masteryRequired: number;
  readonly masteryCurrent: number;
  readonly masteryMissing: number;
  readonly fundsCost: number;
  readonly flightRequired: FlightRegime | null;
  readonly flightRequiredLabel: string | null;
  readonly flightMet: boolean;
  readonly impactSummary: readonly string[];
  readonly earnHint: string;
}

export interface LabDisciplineModel extends DisciplineMeta {
  readonly masteryPoints: number;
  readonly fieldMasteryPoints: number;
  readonly labCreditsUsed: number;
  readonly labCreditsAvailable: number;
  readonly canRunLabAnalysis: boolean;
  readonly nextMasteryTarget: number;
  readonly unlockedCount: number;
  readonly totalCount: number;
  readonly nodes: readonly LabNodeModel[];
}

export interface LabeledItem<T extends string> {
  readonly id: T;
  readonly label: string;
}

export interface CapabilitiesSummary {
  readonly tankDryMassMultiplier: number;
  readonly tankDryMassReductionPct: number;
  readonly maxChamberPressureBar: number;
  readonly maxHeatFluxMWM2: number;
  readonly maxTurbineInletTempK: number;
  readonly maxTankDiameterM: number;
  readonly minThrottlePct: number;
  readonly maxRestarts: number;
  readonly flightComputerTier: ProgramCapabilities['flightComputerTier'];
  readonly unlockedAlloys: readonly LabeledItem<MaterialId>[];
  readonly unlockedCycles: readonly LabeledItem<RocketCycle | JetCycle>[];
  readonly unlockedPropellants: readonly LabeledItem<PropellantId>[];
  readonly unlockedCooling: readonly LabeledItem<Cooling>[];
}

export interface PendingAnomalyModel {
  readonly id: Anomaly;
  readonly label: string;
  readonly hint: string;
}

export interface LabViewModel {
  readonly agencyName: string;
  readonly funds: number;
  readonly prestige: number;
  readonly disciplines: readonly LabDisciplineModel[];
  readonly capabilities: CapabilitiesSummary;
  readonly pendingAnomalies: readonly PendingAnomalyModel[];
  readonly totalUnlockedNodes: number;
  readonly totalNodes: number;
}

const CYCLE_LABELS: Readonly<Record<RocketCycle | JetCycle, string>> = {
  solid: 'Solid Grain', 'pressure-fed': 'Pressure-Fed', 'gas-generator': 'Gas-Generator',
  'tap-off': 'Tap-Off', expander: 'Expander', 'staged-combustion': 'Staged Combustion',
  'full-flow': 'Full-Flow Staged', turbojet: 'Turbojet', afterburner: 'Afterburner',
  turbofan: 'Turbofan', ramjet: 'Ramjet',
};

const PROPELLANT_LABELS: Readonly<Record<PropellantId, string>> = {
  'alcohol-lox': 'Alcohol / LOX', kerolox: 'RP-1 / LOX', hypergolic: 'Hypergolic (UDMH/NTO)',
  hydrolox: 'Hydrolox (LH2/LOX)', methalox: 'Methalox (LCH4/LOX)',
  'composite-solid': 'Composite Solid', 'jet-a': 'Jet-A Kerosene',
};

const COOLING_LABELS: Readonly<Record<Cooling, string>> = {
  ablative: 'Ablative Liner', film: 'Film Cooling', regenerative: 'Regen Cooling',
};

const FLIGHT_LABELS: Readonly<Record<FlightRegime, string>> = {
  mach1: 'Mach 1.0 in atmosphere', mach2: 'Mach 2.0 in atmosphere', mach3: 'Mach 3.0 in atmosphere',
  mach6: 'Mach 6.0 hypersonic', stratosphere: 'Stratosphere (>15 km)', space: 'Karman Line (100 km)',
  reentry: 'High-heating reentry', orbit: 'Stable Earth orbit',
};

const FLIGHT_HINTS: Readonly<Record<FlightRegime, string>> = {
  mach1: 'Fly past Mach 1.0 in atmosphere (Q ≥ 1 kPa)',
  mach2: 'Fly past Mach 2.0 in atmosphere (Q ≥ 1 kPa)',
  mach3: 'Fly past Mach 3.0 in atmosphere (Q ≥ 1 kPa)',
  mach6: 'Fly an airframe past Mach 6.0 in atmosphere',
  stratosphere: 'Climb above 15 km into the stratosphere',
  space: 'Cross the 100 km Karman Line into space',
  reentry: 'Survive atmospheric reentry from above 100 km',
  orbit: 'Achieve stable orbit with perigee above the atmosphere',
};

const ANOMALY_INFO: Readonly<Record<Anomaly, { readonly label: string; readonly hint: string }>> = {
  ignition: { label: 'Ignition Failure', hint: 'Review hard-start telemetry (+2 Propulsion Mastery)' },
  'burn-through': { label: 'Throat Burn-Through', hint: 'Inspect melted liner metallurgy (+2 Materials, +1 Propulsion)' },
  'pressure-loss': { label: 'Chamber Pressure Loss', hint: 'Audit feedline & casing seals (+2 Propulsion, +1 Structures)' },
  turbine: { label: 'Turbine Over-Temp', hint: 'Inspect hot-section blade creep (+2 Materials, +1 Propulsion)' },
  guidance: { label: 'Guidance Excursion', hint: 'Analyze flight-control logs (+2 Avionics Mastery)' },
  recovery: { label: 'Recovery Anomaly', hint: 'Study aerodynamic recovery loads (+2 Aero, +1 Structures)' },
};

const COMPUTER_TIER_LABELS: Readonly<Record<ProgramCapabilities['flightComputerTier'], string>> = {
  1: 'Manual / Raw SAS', 2: 'Analog Attitude Hold', 3: 'Digital Inertial & PVG',
  4: 'Rendezvous & Fly-by-Wire', 5: 'Autonomous Entry & Landing',
};

function formatImpactSummary(node: TechNode, prev: ProgramCapabilities): readonly string[] {
  const g = node.grants;
  const lines: string[] = [];

  if (g.tankDryMassMultiplier !== undefined && g.tankDryMassMultiplier < 1) {
    lines.push(`-${Math.round((1 - g.tankDryMassMultiplier) * 100)}% tank dry mass across all craft`);
  }
  if (g.maxChamberPressureBar !== undefined) {
    const delta = g.maxChamberPressureBar - prev.maxChamberPressureBar;
    lines.push(delta > 0
      ? `+${delta} bar safe chamber pressure on Test Stand (${g.maxChamberPressureBar} bar max)`
      : `${g.maxChamberPressureBar} bar safe chamber pressure on Test Stand`);
  }
  if (g.maxTurbineInletTempK !== undefined) {
    const delta = g.maxTurbineInletTempK - prev.maxTurbineInletTempK;
    lines.push(delta > 0
      ? `+${delta} K turbine inlet limit (${g.maxTurbineInletTempK} K)`
      : `${g.maxTurbineInletTempK} K turbine inlet limit`);
  }
  if (g.maxHeatFluxWM2 !== undefined) {
    lines.push(`Throat heat flux ceiling raised to ${Math.round(g.maxHeatFluxWM2 / 1e6)} MW/m²`);
  }
  if (g.materials?.length) {
    lines.push(`Unlocks ${g.materials.map(id => MATERIALS[id].name).join(' & ')}`);
  }
  if (g.propellants?.length) {
    lines.push(`Unlocks ${g.propellants.map(id => PROPELLANT_LABELS[id]).join(' & ')} propellant`);
  }
  if (g.cycles?.length) {
    lines.push(`Unlocks ${g.cycles.map(id => CYCLE_LABELS[id]).join(' & ')} engine cycle${g.cycles.length > 1 ? 's' : ''}`);
  }
  if (g.cooling?.length) {
    lines.push(`Unlocks ${g.cooling.map(id => COOLING_LABELS[id]).join(' & ')}`);
  }
  if (g.minThrottle !== undefined) {
    lines.push(`Engine throttle floor lowered to ${Math.round(g.minThrottle * 100)}%`);
  }
  if (g.maxRestarts !== undefined && g.maxRestarts > 0) {
    lines.push(`Enables up to ${g.maxRestarts} in-flight engine restarts`);
  }
  if (g.maxTankDiameterM !== undefined) {
    lines.push(`Parametric tank diameter limit raised to ${g.maxTankDiameterM} m`);
  }
  if (g.flightComputerTier !== undefined) {
    lines.push(`Flight Computer Tier ${g.flightComputerTier}: ${COMPUTER_TIER_LABELS[g.flightComputerTier]}`);
  }
  if (g.avionicsMassMultiplier !== undefined && g.avionicsMassMultiplier < 1) {
    lines.push(`-${Math.round((1 - g.avionicsMassMultiplier) * 100)}% avionics mass vs baseline`);
  }
  if (g.shieldHeatFluxWM2 !== undefined) {
    lines.push(`Heatshield thermal ceiling raised to ${(g.shieldHeatFluxWM2 / 1e6).toFixed(1).replace(/\.0$/, '')} MW/m²`);
  }
  if (g.batteryWhKg !== undefined) lines.push(`Battery energy density raised to ${g.batteryWhKg} Wh/kg`);
  if (g.solarWattsKg !== undefined && g.solarWattsKg > 0) {
    lines.push(`Solar array specific power raised to ${g.solarWattsKg} W/kg`);
  }
  if (g.isruKgPerKWh !== undefined && g.isruKgPerKWh > 0) {
    lines.push(`Unlocks ISRU synthesis (${g.isruKgPerKWh.toFixed(2)} kg/kWh)`);
  }
  return lines;
}

function buildMasterySourceHint(state: ProgramState, discipline: Discipline): string {
  const has = (key: string) => (state.evidence as readonly string[]).includes(key);
  switch (discipline) {
    case 'materials':
    case 'propulsion':
      if (!has('rocket-light') && !has('jet-light')) return 'Run a static fire on the Test Stand';
      if (!has('rocket-duration') || !has('jet-duration')) return 'Complete a 30s endurance burn on the Test Stand';
      if (!has('high-pressure') && !has('hot-section')) {
        return 'Run high-pressure (≥60 bar) or hot-section (≥1300 K) static fires on the Test Stand';
      }
      if (!has('rocket-endurance') || !has('jet-endurance')) return 'Complete a 120s qualification burn on the Test Stand';
      return 'Fly faster flight regimes or investigate Test Stand anomalies';
    case 'structures':
      if (!has('rocket-duration') && !has('jet-duration')) return 'Run 30s+ endurance static fires on the Test Stand';
      if (!has('stratosphere')) return 'Climb above 15 km into the stratosphere';
      if (!has('space')) return 'Cross the 100 km Karman Line on a sounding rocket';
      return 'Complete orbital or high-load reentry flights';
    case 'avionics':
      if (!has('mach1') && !has('stratosphere')) return 'Fly past Mach 1.0 or climb above 15 km';
      if (!has('space')) return 'Cross the 100 km Karman Line to log inertial telemetry';
      return 'Achieve Earth orbit or high-heating reentry';
    case 'aerothermodynamics':
      if (!has('mach1')) return 'Fly past Mach 1.0 in atmosphere';
      if (!has('mach2')) return 'Fly past Mach 2.0 in atmosphere';
      if (!has('mach3')) return 'Fly past Mach 3.0 in atmosphere';
      return 'Fly Mach 6+ or survive reentry from above 100 km';
    case 'spacecraft-systems':
      if (!has('stratosphere')) return 'Climb above 15 km into the stratosphere';
      if (!has('space')) return 'Cross the 100 km Karman Line into space';
      return 'Achieve stable Earth orbit or reentry from space';
  }
}

function buildEarnHint(
  state: ProgramState, discipline: Discipline, node: TechNode, status: LabNodeStatus,
  prevNodeName: string | null, prereqMet: boolean, flightMet: boolean, masteryMissing: number, fundsCost: number,
): string {
  if (status === 'unlocked') return 'Active across all craft & Test Stand hardware';
  if (!prereqMet && prevNodeName) return `Unlock Tier prerequisite first: ${prevNodeName}`;
  if (status === 'available') {
    return fundsCost > 0
      ? `Ready for Lab Research: spend $${Math.round(fundsCost / 1000)}k to unlock now`
      : 'Hardware mastery met — ready to unlock';
  }
  const parts: string[] = [];
  if (node.flight && !flightMet) parts.push(FLIGHT_HINTS[node.flight]);
  if (masteryMissing > 0) parts.push(`Need ${masteryMissing} more Mastery — ${buildMasterySourceHint(state, discipline)}`);
  else if (fundsCost > state.funds) parts.push(`Need $${Math.round(fundsCost / 1000)}k funds for Lab Research`);
  return parts.join('; ');
}

export function buildCapabilitiesSummary(caps: ProgramCapabilities): CapabilitiesSummary {
  const unique = <T extends string>(items: readonly T[]): T[] => [...new Set(items)];
  return {
    tankDryMassMultiplier: caps.tankDryMassMultiplier,
    tankDryMassReductionPct: Math.round((1 - caps.tankDryMassMultiplier) * 100),
    maxChamberPressureBar: caps.maxChamberPressureBar,
    maxHeatFluxMWM2: Math.round(caps.maxHeatFluxWM2 / 1e6),
    maxTurbineInletTempK: caps.maxTurbineInletTempK,
    maxTankDiameterM: caps.maxTankDiameterM,
    minThrottlePct: Math.round(caps.minThrottle * 100),
    maxRestarts: caps.maxRestarts,
    flightComputerTier: caps.flightComputerTier,
    unlockedAlloys: unique(caps.materials).map(id => ({ id, label: MATERIALS[id].name })),
    unlockedCycles: unique(caps.cycles).map(id => ({ id, label: CYCLE_LABELS[id] })),
    unlockedPropellants: unique(caps.propellants).map(id => ({ id, label: PROPELLANT_LABELS[id] })),
    unlockedCooling: unique(caps.cooling).map(id => ({ id, label: COOLING_LABELS[id] })),
  };
}

export function buildLabViewModel(
  state: ProgramState,
  capabilities: ProgramCapabilities = resolveCapabilities(state),
): LabViewModel {
  let totalUnlockedNodes = 0;
  let totalNodes = 0;

  const disciplines: LabDisciplineModel[] = DISCIPLINES.map(discipline => {
    const meta = DISCIPLINE_META[discipline];
    const tree = TECH_TREE[discipline];
    const unlockedCount = Math.min(tree.length, Math.max(0, (state.masteryLevels[discipline] ?? 1) - 1));
    const currentMastery = masteryPoints(state, discipline);
    const labCreditsUsed = state.labCredits[discipline] ?? 0;
    const fieldMasteryPoints = Math.max(0, currentMastery - labCreditsUsed);
    const labCreditsAvailable = Math.max(0, Math.floor(fieldMasteryPoints / 2) - labCreditsUsed);
    totalUnlockedNodes += unlockedCount;
    totalNodes += tree.length;

    let runningCaps: ProgramCapabilities = BASE_CAPABILITIES;
    const nodes: LabNodeModel[] = tree.map((node, index) => {
      const prereqMet = index <= unlockedCount;
      const flightMet = !node.flight || state.evidence.includes(node.flight);
      const masteryMissing = Math.max(0, node.mastery - currentMastery);
      const fundsCost = masteryMissing * LAB_RESEARCH_COST_FUNDS;
      const status: LabNodeStatus = index < unlockedCount
        ? 'unlocked'
        : index === unlockedCount && flightMet && masteryMissing <= labCreditsAvailable && state.funds >= fundsCost
          ? 'available'
          : 'locked';

      const impactSummary = formatImpactSummary(node, runningCaps);
      runningCaps = { ...runningCaps, ...node.grants };
      const prerequisites = tree.slice(0, index).map(prev => prev.name);
      const prevNodeName = index > 0 ? tree[index - 1]!.name : null;

      return {
        id: `${discipline}:${index}`, discipline, tier: index + 1, name: node.name, status, prerequisites,
        masteryRequired: node.mastery, masteryCurrent: currentMastery, masteryMissing, fundsCost,
        flightRequired: node.flight ?? null,
        flightRequiredLabel: node.flight ? FLIGHT_LABELS[node.flight] : null,
        flightMet, impactSummary,
        earnHint: buildEarnHint(state, discipline, node, status, prevNodeName, prereqMet, flightMet, masteryMissing, fundsCost),
      };
    });

    const nextNode = tree[unlockedCount] ?? tree[tree.length - 1];
    return {
      ...meta, masteryPoints: currentMastery, fieldMasteryPoints, labCreditsUsed, labCreditsAvailable,
      canRunLabAnalysis: labCreditsAvailable > 0 && state.funds >= LAB_RESEARCH_COST_FUNDS,
      nextMasteryTarget: nextNode ? nextNode.mastery : 0, unlockedCount, totalCount: tree.length, nodes,
    };
  });

  return {
    agencyName: state.agencyName, funds: state.funds, prestige: state.sciencePoints, disciplines,
    capabilities: buildCapabilitiesSummary(capabilities),
    pendingAnomalies: state.pendingAnomalies.map(id => ({ id, ...ANOMALY_INFO[id] })),
    totalUnlockedNodes, totalNodes,
  };
}

/** Apply authoritative Lab Research credits in `progression.ts` to unlock an available node or advance +1 Mastery. */
export function applyLabResearch(state: ProgramState, discipline: Discipline, nodeId?: string): ProgramState {
  const vm = buildLabViewModel(state);
  const disc = vm.disciplines.find(d => d.id === discipline);
  if (!disc) return state;
  const target = nodeId ? disc.nodes.find(n => n.id === nodeId) : disc.nodes.find(n => n.status === 'available');
  const steps = target && target.status === 'available' && target.masteryMissing > 0 ? target.masteryMissing : 1;
  let next = state;
  for (let i = 0; i < steps; i++) {
    const updated = research(next, discipline);
    if (updated === next) break;
    next = updated;
  }
  return next;
}
