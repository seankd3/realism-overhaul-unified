import type {
  WorkbenchBuses, WorkbenchDesign, WorkbenchModuleKind, WorkbenchRailBase, WorkbenchRailId,
  WorkbenchSafetyCategory, WorkbenchSafetyRule, WorkbenchSlotPlacement, WorkbenchSystemsConfig, WorkbenchTemplateId,
} from '../../contracts/workbench.ts';
import type { ProgramCapabilities } from '../../data/tech.ts';
import { RAW_WORKBENCH_TEMPLATES, SAFETY_RULE_PRESETS } from './workbenchTemplates.ts';
import {
  evaluateWorkbenchComponent,
  type Qualification,
  type WorkbenchComponentSpec,
} from '../../program/workbench.ts';

export type InternalModuleKind = WorkbenchModuleKind;
export type RailId = WorkbenchRailId;
export type HullViewMode = 'cutaway' | 'xray' | 'closed';
export type SafetyRuleCategory = WorkbenchSafetyCategory;
export type { WorkbenchBuses, WorkbenchDesign, WorkbenchSystemsConfig, WorkbenchTemplateId };
export type InternalSlotPlacement = WorkbenchSlotPlacement;
export type SafetyRuleCard = WorkbenchSafetyRule;

export interface BusEvaluation {
  readonly massKg: number;
  readonly powerW: number;
  readonly faultToleranceScore: number;
  readonly redundancyTier: 'redundant' | 'partial' | 'single-string';
  readonly singlePointFailures: readonly string[];
}

export interface SafetyEvaluation {
  readonly armedCount: number;
  readonly totalCount: number;
  readonly blockedRuleIds: readonly string[];
  readonly readinessPct: number;
  readonly status: 'nominal' | 'degraded' | 'unprotected';
}

export type WorkbenchComponentEvaluation = ReturnType<typeof evaluateWorkbenchComponent>;

export interface WorkbenchDesignEvaluation {
  readonly component: WorkbenchComponentEvaluation;
  readonly qualification: Qualification;
  readonly freeVolumePct: number;
  readonly comOffsetM: readonly [number, number, number];
  readonly comHullM: readonly [number, number, number];
  readonly lateralComOffsetM: number;
  readonly reentryLiftToDrag: number;
  readonly trimAlphaDeg: number;
  readonly reentryMode: 'ballistic' | 'semi-ballistic' | 'lifting-reentry';
  readonly stormShelterCoveragePct: number;
  readonly stormShelterActive: boolean;
  readonly bus: BusEvaluation;
  readonly safety: SafetyEvaluation;
  readonly totalDryMassKg: number;
  readonly totalWetMassKg: number;
}

export interface ModuleCatalogEntry {
  readonly kind: InternalModuleKind;
  readonly label: string;
  readonly shortLabel: string;
  readonly specDeltas: Partial<Record<keyof WorkbenchRailBase, number>>;
}

export const MODULE_CATALOG: readonly ModuleCatalogEntry[] = [
  { kind: 'crew-seat', label: 'Crew Couch', shortLabel: 'Seat', specDeltas: { seats: 1 } },
  { kind: 'o2-tank', label: 'O2 Cryo Tank', shortLabel: 'O2', specDeltas: { oxygenKg: 8 } },
  { kind: 'water-wall', label: 'Water-Wall Shield', shortLabel: 'H2O Wall', specDeltas: { radiationShieldKg: 45, waterKg: 20 } },
  { kind: 'battery', label: 'Battery Pack', shortLabel: 'Batt', specDeltas: { batteryKg: 35 } },
  { kind: 'fuel-cell', label: 'Fuel Cell Stack', shortLabel: 'Fuel Cell', specDeltas: { fuelCellReactantsKg: 12 } },
  { kind: 'avionics', label: 'Avionics Computer', shortLabel: 'Avionics', specDeltas: { computers: 1 } },
  { kind: 'rcs-pod', label: 'RCS Quad Pod', shortLabel: 'RCS', specDeltas: { rcsPropellantKg: 10 } },
  { kind: 'science', label: 'Science Instrument', shortLabel: 'Science', specDeltas: { instrumentKg: 12 } },
];

const RAIL_FIELDS = [
  'seats', 'oxygenKg', 'waterKg', 'batteryKg', 'fuelCellReactantsKg',
  'rcsPropellantKg', 'radiationShieldKg', 'instrumentKg', 'computers',
] as const;

function applyRailDeltas(base: WorkbenchRailBase, slots: readonly InternalSlotPlacement[], sign: 1 | -1): WorkbenchRailBase {
  const next = { ...base };
  for (const slot of slots) {
    const deltas = MODULE_CATALOG.find(m => m.kind === slot.kind)?.specDeltas ?? {};
    for (const field of RAIL_FIELDS) {
      const delta = deltas[field];
      if (delta) (next[field] as number) += sign * delta;
    }
  }
  return {
    seats: Math.max(0, next.seats), oxygenKg: Math.max(0, next.oxygenKg), waterKg: Math.max(0, next.waterKg),
    batteryKg: Math.max(0, next.batteryKg), fuelCellReactantsKg: Math.max(0, next.fuelCellReactantsKg),
    rcsPropellantKg: Math.max(0, next.rcsPropellantKg), radiationShieldKg: Math.max(0, next.radiationShieldKg),
    instrumentKg: Math.max(0, next.instrumentKg),
    computers: Math.max(0, Math.round(next.computers)),
  };
}

export function deriveRailBase(spec: WorkbenchComponentSpec, slots: readonly InternalSlotPlacement[]): WorkbenchRailBase {
  return applyRailDeltas({
    seats: spec.seats, oxygenKg: spec.oxygenKg, waterKg: spec.waterKg, batteryKg: spec.batteryKg,
    fuelCellReactantsKg: spec.fuelCellReactantsKg, rcsPropellantKg: spec.rcsPropellantKg,
    radiationShieldKg: spec.radiationShieldKg, instrumentKg: spec.instrumentKg, computers: spec.computers,
  }, slots, -1);
}

export function syncSpecFromSlots(design: WorkbenchDesign): WorkbenchDesign {
  const railBase = design.railBase ?? deriveRailBase(design.spec, design.slots);
  const next = applyRailDeltas(railBase, design.slots, 1);
  const computers = Math.max(1, Math.min(3, Math.round(next.computers))) as 1 | 2 | 3;
  return {
    ...design, railBase,
    spec: sanitizeWorkbenchSpec({
      ...design.spec, seats: design.spec.kind === 'probe-bus' ? 0 : next.seats,
      oxygenKg: next.oxygenKg, waterKg: next.waterKg, batteryKg: next.batteryKg,
      fuelCellReactantsKg: next.fuelCellReactantsKg, rcsPropellantKg: next.rcsPropellantKg,
      radiationShieldKg: next.radiationShieldKg, instrumentKg: next.instrumentKg, computers,
    }),
  };
}

export { SAFETY_RULE_PRESETS };
const nonNeg = (n: number) => Math.max(0, Number(n) || 0);

export function sanitizeWorkbenchSpec(spec: WorkbenchComponentSpec): WorkbenchComponentSpec {
  const diameterM = Number(Math.max(0.8, Math.min(6.0, Number(spec.diameterM) || 2.0)).toFixed(2));
  const rawLen = Number(Math.max(0.8, Math.min(8.0, Number(spec.lengthM) || diameterM)).toFixed(2));
  const seats = spec.kind === 'probe-bus' ? 0 : Math.max(0, Math.min(7, Math.round(spec.seats)));
  return {
    ...spec, diameterM, lengthM: spec.shape === 'spherical' ? diameterM : rawLen,
    maxWetMassKg: Math.max(200, Math.round(spec.maxWetMassKg)),
    heatshieldMm: Math.max(0, Math.min(180, Math.round(spec.heatshieldMm))), seats,
    panel: spec.kind === 'probe-bus' ? 'none' : spec.panel,
    oxygenKg: nonNeg(spec.oxygenKg), waterKg: nonNeg(spec.waterKg), foodKg: nonNeg(spec.foodKg),
    liOHKg: nonNeg(spec.liOHKg), batteryKg: nonNeg(spec.batteryKg),
    fuelCellReactantsKg: nonNeg(spec.fuelCellReactantsKg), rcsPropellantKg: nonNeg(spec.rcsPropellantKg),
    radiationShieldKg: nonNeg(spec.radiationShieldKg), whippleKg: nonNeg(spec.whippleKg),
    instrumentKg: nonNeg(spec.instrumentKg),
  };
}

export const RAIL_IDS: readonly RailId[] = ['port', 'starboard', 'dorsal', 'ventral', 'center', 'aft'];

export function railDefaultOffset(spec: WorkbenchComponentSpec, rail: RailId, slotIndex = 0): [number, number, number] {
  const r = Number((spec.diameterM * 0.31).toFixed(2));
  const z = Number((spec.lengthM * Math.min(0.82, Math.max(0.2, 0.32 + (slotIndex % 3) * 0.2))).toFixed(2));
  if (rail === 'port') return [-r, 0, z];
  if (rail === 'starboard') return [r, 0, z];
  if (rail === 'dorsal') return [0, r, z];
  if (rail === 'ventral') return [0, -r, z];
  if (rail === 'aft') return [0, 0, Number((spec.lengthM * 0.16).toFixed(2))];
  return [0, 0, Number((spec.lengthM * 0.46).toFixed(2))];
}

export const WORKBENCH_TEMPLATES: Record<WorkbenchTemplateId, WorkbenchDesign> = Object.fromEntries(
  (Object.keys(RAW_WORKBENCH_TEMPLATES) as WorkbenchTemplateId[]).map((id) => {
    const tpl = RAW_WORKBENCH_TEMPLATES[id];
    return [id, syncSpecFromSlots({ ...tpl, railBase: deriveRailBase(tpl.spec, tpl.slots) })];
  }),
) as Record<WorkbenchTemplateId, WorkbenchDesign>;

export const WORKBENCH_TEMPLATE_LIST: readonly WorkbenchDesign[] = Object.values(WORKBENCH_TEMPLATES);

export function createWorkbenchDesign(templateId: WorkbenchTemplateId = 'mercury-capsule'): WorkbenchDesign {
  const tpl = WORKBENCH_TEMPLATES[templateId];
  return syncSpecFromSlots({
    ...tpl,
    spec: { ...tpl.spec, ...(tpl.spec.tests ? { tests: { ...tpl.spec.tests, passed: [...tpl.spec.tests.passed] } } : {}) },
    railBase: { ...tpl.railBase },
    slots: tpl.slots.map(s => ({ ...s, offsetM: [s.offsetM[0], s.offsetM[1], s.offsetM[2]] as const })),
    buses: { ...tpl.buses },
    rules: tpl.rules.map(r => ({ ...r })),
    ...(tpl.systems ? { systems: { ...tpl.systems } } : {}),
  });
}

export function cloneWorkbenchDesign(design: WorkbenchDesign): WorkbenchDesign {
  return syncSpecFromSlots({
    ...design,
    spec: { ...design.spec, ...(design.spec.tests ? { tests: { ...design.spec.tests, passed: [...design.spec.tests.passed] } } : {}) },
    railBase: { ...(design.railBase ?? deriveRailBase(design.spec, design.slots)) },
    slots: design.slots.map(s => ({ ...s, offsetM: [s.offsetM[0], s.offsetM[1], s.offsetM[2]] as const })),
    buses: { ...design.buses }, rules: design.rules.map(r => ({ ...r })),
    ...(design.systems ? { systems: { ...design.systems } } : {}),
  });
}

let componentIdSeq = 0;

export function mintSavedComponentId(name: string, existingIds?: ReadonlySet<string>): string {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'component';
  let id = `comp-${Date.now()}-${++componentIdSeq}-${slug}`;
  while (existingIds?.has(id)) id = `comp-${Date.now()}-${++componentIdSeq}-${slug}`;
  return id;
}

function subsystemMassKg(kind: InternalModuleKind, spec: WorkbenchComponentSpec): number {
  switch (kind) {
    case 'crew-seat': return spec.seats * 109;
    case 'o2-tank': return spec.oxygenKg * 1.25 + spec.liOHKg + spec.foodKg;
    case 'water-wall': return spec.waterKg * 1.08 + spec.radiationShieldKg;
    case 'battery': return spec.batteryKg;
    case 'fuel-cell': return spec.fuelCellReactantsKg > 0 ? 28 + spec.fuelCellReactantsKg * 1.08 : 0;
    case 'avionics': return 12 * spec.computers + (spec.panel === 'none' ? 0 : 12);
    case 'rcs-pod': return spec.rcsPropellantKg > 0 ? 9 + spec.rcsPropellantKg * 1.12 : 0;
    case 'science': return spec.instrumentKg;
  }
}

function evaluateBuses(buses: WorkbenchBuses, spec: WorkbenchComponentSpec): BusEvaluation {
  const massKg = (buses.powerRedundant ? 14 : 5) + (buses.coolantLoop ? 18 : 0) + (buses.backupAvionics ? 11 : 0);
  const powerW = (buses.powerRedundant ? 6 : 2) + (buses.coolantLoop ? 28 : 0) + (buses.backupAvionics ? 14 : 0);
  const spf: string[] = [];
  if (!buses.powerRedundant) spf.push('Primary Power Bus (no redundant rail)');
  if (!buses.coolantLoop) spf.push('Thermal Control (passive only, no coolant loop)');
  if (!buses.backupAvionics || spec.computers < 2) spf.push('Flight Avionics (no independent backup string)');
  const passed = 3 - spf.length;
  return {
    massKg, powerW,
    faultToleranceScore: Math.round((passed / 3) * 100),
    redundancyTier: passed === 3 ? 'redundant' : passed >= 1 ? 'partial' : 'single-string',
    singlePointFailures: spf,
  };
}

function evaluateSafety(rules: readonly SafetyRuleCard[], buses: WorkbenchBuses): SafetyEvaluation {
  const enabled = rules.filter(r => r.enabled);
  const blockedRuleIds = enabled.filter(r => r.requiresBus && !buses[r.requiresBus]).map(r => r.id);
  const effective = enabled.length - blockedRuleIds.length;
  const readinessPct = rules.length > 0 ? Math.min(100, Math.round((effective / Math.min(4, rules.length)) * 100)) : 0;
  const status = effective >= 3 && blockedRuleIds.length === 0 ? 'nominal' : effective >= 1 ? 'degraded' : 'unprotected';
  return { armedCount: enabled.length, totalCount: rules.length, blockedRuleIds, readinessPct, status };
}

export function evaluateWorkbenchDesign(design: WorkbenchDesign, caps: ProgramCapabilities): WorkbenchDesignEvaluation {
  const spec = sanitizeWorkbenchSpec(design.spec);
  const component = evaluateWorkbenchComponent(spec, caps);
  const bus = evaluateBuses(design.buses, spec);
  const safety = evaluateSafety(design.rules, design.buses);

  const counts = new Map<InternalModuleKind, number>();
  for (const s of design.slots) counts.set(s.kind, (counts.get(s.kind) ?? 0) + 1);

  const zCenter = spec.lengthM * (spec.shape === 'conical' ? 0.38 : 0.48);
  let totalW = Math.max(1, component.shellKg + spec.whippleKg + bus.massKg);
  let wx = 0, wy = 0, wz = totalW * zCenter;

  const tpsShare = Math.max(0, component.dryMassKg - component.shellKg - spec.whippleKg - spec.seats * 24
    - spec.batteryKg - spec.radiationShieldKg - spec.instrumentKg) * 0.35;
  totalW += tpsShare;
  wz += tpsShare * (spec.lengthM * 0.06);

  for (const slot of design.slots) {
    const subMass = subsystemMassKg(slot.kind, spec);
    const slotMass = subMass > 0 ? subMass / (counts.get(slot.kind) ?? 1) : 15;
    totalW += slotMass;
    wx += slotMass * slot.offsetM[0];
    wy += slotMass * slot.offsetM[1];
    wz += slotMass * slot.offsetM[2];
  }

  const comHullM: [number, number, number] = [wx / totalW, wy / totalW, wz / totalW];
  const comOffsetM: [number, number, number] = [comHullM[0], comHullM[1], comHullM[2] - zCenter];
  const lateralComOffsetM = Math.hypot(comOffsetM[0], comOffsetM[1]);
  const radialFrac = lateralComOffsetM / Math.max(0.2, spec.diameterM * 0.5);

  const reentryLiftToDrag = spec.shape === 'spherical' ? 0
    : spec.shape === 'conical' ? Math.min(0.46, radialFrac * 3.5)
    : spec.shape === 'lifting-body' ? Math.min(1.35, 0.45 + radialFrac * 3.8)
    : Math.min(0.22, radialFrac * 1.4);
  const trimAlphaDeg = Math.min(34, reentryLiftToDrag * 62);
  const reentryMode = reentryLiftToDrag < 0.05 ? 'ballistic'
    : reentryLiftToDrag < 0.22 ? 'semi-ballistic' : 'lifting-reentry';

  const crewSlots = design.slots.filter(s => s.kind === 'crew-seat');
  const shieldSlots = design.slots.filter(s => s.kind === 'water-wall');
  const crewZ = crewSlots.length > 0 ? crewSlots.reduce((a, s) => a + s.offsetM[2], 0) / crewSlots.length : zCenter;
  const nearCrew = shieldSlots.filter(s => Math.abs(s.offsetM[2] - crewZ) <= spec.lengthM * 0.35).length;
  const massFac = Math.min(1, (spec.waterKg + spec.radiationShieldKg) / 140);
  const wrapFac = Math.min(1, nearCrew * 0.42 + new Set(shieldSlots.map(s => s.rail)).size * 0.22);
  const stormShelterCoveragePct = spec.seats > 0 && shieldSlots.length > 0
    ? Math.round(Math.min(100, (0.35 * massFac + 0.65 * wrapFac) * 100)) : 0;

  return {
    component, qualification: component.qualification,
    freeVolumePct: component.usableVolumeM3 > 0 ? (component.freeVolumeM3 / component.usableVolumeM3) * 100 : 0,
    comOffsetM, comHullM, lateralComOffsetM, reentryLiftToDrag, trimAlphaDeg, reentryMode,
    stormShelterCoveragePct, stormShelterActive: stormShelterCoveragePct >= 55,
    bus, safety,
    totalDryMassKg: component.dryMassKg + bus.massKg,
    totalWetMassKg: component.wetMassKg + bus.massKg,
  };
}

export function addModuleToRail(design: WorkbenchDesign, kind: InternalModuleKind, rail: RailId): WorkbenchDesign {
  const entry = MODULE_CATALOG.find(m => m.kind === kind)!;
  const offsetM = railDefaultOffset(design.spec, rail, design.slots.filter(s => s.rail === rail).length);
  return syncSpecFromSlots({ ...design, slots: [...design.slots, {
    slotId: `slot-${kind}-${Date.now().toString(36)}-${design.slots.length + 1}`, rail, kind, label: entry.label, offsetM,
  }] });
}

export function moveSlotToRail(design: WorkbenchDesign, slotId: string, rail: RailId): WorkbenchDesign {
  const target = design.slots.find(s => s.slotId === slotId);
  if (!target) return design;
  const offsetM = railDefaultOffset(design.spec, rail, design.slots.filter(s => s.rail === rail && s.slotId !== slotId).length);
  return { ...design, slots: design.slots.map(s => (s.slotId === slotId ? { ...target, rail, offsetM } : s)) };
}

export function updateSlotOffset(
  design: WorkbenchDesign, slotId: string, offsetM: readonly [number, number, number],
): WorkbenchDesign {
  const maxR = design.spec.diameterM * 0.42;
  const clamp = (v: number, lo: number, hi: number) => Number(Math.max(lo, Math.min(hi, v)).toFixed(2));
  const clamped: [number, number, number] = [
    clamp(offsetM[0], -maxR, maxR), clamp(offsetM[1], -maxR, maxR), clamp(offsetM[2], 0.15, design.spec.lengthM - 0.15),
  ];
  return { ...design, slots: design.slots.map(s => (s.slotId === slotId ? { ...s, offsetM: clamped } : s)) };
}

export function removeSlot(design: WorkbenchDesign, slotId: string): WorkbenchDesign {
  return design.slots.some(s => s.slotId === slotId)
    ? syncSpecFromSlots({ ...design, slots: design.slots.filter(s => s.slotId !== slotId) }) : design;
}

export function toggleSafetyRule(design: WorkbenchDesign, ruleId: string): WorkbenchDesign {
  return { ...design, rules: design.rules.map(r => (r.id === ruleId ? { ...r, enabled: !r.enabled } : r)) };
}
