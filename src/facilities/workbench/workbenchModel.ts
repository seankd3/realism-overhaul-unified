import type { ProgramCapabilities } from '../../data/tech.ts';
import {
  evaluateWorkbenchComponent,
  type Qualification,
  type WorkbenchComponentSpec,
} from '../../program/workbench.ts';

export type InternalModuleKind =
  | 'crew-seat' | 'o2-tank' | 'water-wall' | 'battery'
  | 'fuel-cell' | 'avionics' | 'rcs-pod' | 'science';
export type RailId = 'port' | 'starboard' | 'dorsal' | 'ventral' | 'center' | 'aft';
export type HullViewMode = 'cutaway' | 'xray' | 'closed';
export type SafetyRuleCategory = 'abort' | 'reentry' | 'avionics' | 'power' | 'thermal';
export type WorkbenchTemplateId = 'mercury-capsule' | 'xplane-cockpit' | 'probe-bus' | 'lunar-lander';

export interface InternalSlotPlacement {
  readonly slotId: string;
  readonly rail: RailId;
  readonly kind: InternalModuleKind;
  readonly label: string;
  /** Local hull coordinates in meters: +X starboard, +Y dorsal, +Z nose (0 = heatshield base). */
  readonly offsetM: readonly [number, number, number];
}

export interface WorkbenchBuses {
  readonly powerRedundant: boolean;
  readonly coolantLoop: boolean;
  readonly backupAvionics: boolean;
}

export interface SafetyRuleCard {
  readonly id: string;
  readonly category: SafetyRuleCategory;
  readonly conditionLabel: string;
  readonly actionLabel: string;
  readonly enabled: boolean;
  readonly requiresBus?: keyof WorkbenchBuses;
}

export interface WorkbenchDesign {
  readonly id: string;
  readonly name: string;
  readonly templateId: WorkbenchTemplateId;
  readonly spec: WorkbenchComponentSpec;
  readonly slots: readonly InternalSlotPlacement[];
  readonly buses: WorkbenchBuses;
  readonly rules: readonly SafetyRuleCard[];
}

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
  readonly specField?: keyof WorkbenchComponentSpec;
  readonly specDelta?: number;
}

export const MODULE_CATALOG: readonly ModuleCatalogEntry[] = [
  { kind: 'crew-seat', label: 'Crew Couch', shortLabel: 'Seat', specField: 'seats', specDelta: 1 },
  { kind: 'o2-tank', label: 'O2 Cryo Tank', shortLabel: 'O2', specField: 'oxygenKg', specDelta: 8 },
  { kind: 'water-wall', label: 'Water-Wall Shield', shortLabel: 'H2O Wall', specField: 'radiationShieldKg', specDelta: 45 },
  { kind: 'battery', label: 'Battery Pack', shortLabel: 'Batt', specField: 'batteryKg', specDelta: 35 },
  { kind: 'fuel-cell', label: 'Fuel Cell Stack', shortLabel: 'Fuel Cell', specField: 'fuelCellReactantsKg', specDelta: 12 },
  { kind: 'avionics', label: 'Avionics Computer', shortLabel: 'Avionics' },
  { kind: 'rcs-pod', label: 'RCS Quad Pod', shortLabel: 'RCS', specField: 'rcsPropellantKg', specDelta: 10 },
  { kind: 'science', label: 'Science Instrument', shortLabel: 'Science', specField: 'instrumentKg', specDelta: 12 },
];

export const RAIL_IDS: readonly RailId[] = ['port', 'starboard', 'dorsal', 'ventral', 'center', 'aft'];

export const SAFETY_RULE_PRESETS: readonly SafetyRuleCard[] = [
  { id: 'abort-chamber', category: 'abort', conditionLabel: 'Chamber Pressure < 60%', actionLabel: 'Fire Escape Tower', enabled: true },
  { id: 'reentry-drogue', category: 'reentry', conditionLabel: 'Alt < 6 km & Mach < 0.8', actionLabel: 'Deploy Drogue', enabled: true },
  { id: 'avionics-failover', category: 'avionics', conditionLabel: 'Bus A Fails', actionLabel: 'Failover Backup Computer', enabled: true, requiresBus: 'backupAvionics' },
  { id: 'power-shed', category: 'power', conditionLabel: 'Battery < 15%', actionLabel: 'Shed Non-Essential Loads', enabled: true },
  { id: 'thermal-purge', category: 'thermal', conditionLabel: 'Cabin Temp > 310 K', actionLabel: 'Switch Secondary Coolant Loop', enabled: false, requiresBus: 'coolantLoop' },
  { id: 'reentry-main', category: 'reentry', conditionLabel: 'Alt < 2.2 km & Descent > 12 m/s', actionLabel: 'Deploy Main Chutes', enabled: true },
];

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

const rulesFor = (ids: readonly string[]): readonly SafetyRuleCard[] =>
  SAFETY_RULE_PRESETS.map(r => ({ ...r, enabled: ids.includes(r.id) }));

export const WORKBENCH_TEMPLATES: Readonly<Record<WorkbenchTemplateId, WorkbenchDesign>> = {
  'mercury-capsule': {
    id: 'wb-mercury-capsule', name: 'Mercury-Class 1-Seat Capsule', templateId: 'mercury-capsule',
    spec: {
      kind: 'capsule', shape: 'conical', diameterM: 2.0, lengthM: 2.3, alloy: 'stainless', heatshieldMm: 45,
      maxWetMassKg: 2400, seats: 1, eclss: 'expendable', oxygenKg: 12, waterKg: 40, foodKg: 10, liOHKg: 8,
      computers: 2, batteryKg: 95, fuelCellReactantsKg: 0, rcsPropellantKg: 18, radiationShieldKg: 20,
      whippleKg: 8, instrumentKg: 6, panel: 'analog',
    },
    slots: [
      { slotId: 'slot-seat-1', rail: 'center', kind: 'crew-seat', label: 'Pilot Couch', offsetM: [0, 0.04, 0.96] },
      { slotId: 'slot-batt-1', rail: 'ventral', kind: 'battery', label: 'Primary Silver-Zinc Batt', offsetM: [0, -0.62, 0.56] },
      { slotId: 'slot-o2-1', rail: 'port', kind: 'o2-tank', label: 'O2 Pressure Sphere', offsetM: [-0.56, -0.08, 0.78] },
      { slotId: 'slot-h2o-1', rail: 'ventral', kind: 'water-wall', label: 'Potable Water Tank', offsetM: [0.04, -0.58, 0.98] },
      { slotId: 'slot-av-1', rail: 'starboard', kind: 'avionics', label: 'Guidance Stack A/B', offsetM: [0.52, -0.14, 1.05] },
      { slotId: 'slot-rcs-1', rail: 'aft', kind: 'rcs-pod', label: 'H2O2 Attitude Thrusters', offsetM: [0, 0, 1.85] },
    ],
    buses: { powerRedundant: true, coolantLoop: true, backupAvionics: true },
    rules: rulesFor(['abort-chamber', 'reentry-drogue', 'avionics-failover', 'power-shed', 'reentry-main']),
  },
  'xplane-cockpit': {
    id: 'wb-xplane-cockpit', name: 'X-Plane Pressurized Cockpit', templateId: 'xplane-cockpit',
    spec: {
      kind: 'cockpit', shape: 'lifting-body', diameterM: 1.9, lengthM: 3.1, alloy: 'stainless', heatshieldMm: 22,
      maxWetMassKg: 2200, seats: 1, eclss: 'expendable', oxygenKg: 8, waterKg: 14, foodKg: 4, liOHKg: 4,
      computers: 2, batteryKg: 70, fuelCellReactantsKg: 0, rcsPropellantKg: 14, radiationShieldKg: 6,
      whippleKg: 6, instrumentKg: 16, panel: 'analog',
    },
    slots: [
      { slotId: 'slot-seat-1', rail: 'center', kind: 'crew-seat', label: 'Ejection Seat', offsetM: [0, 0.06, 1.55] },
      { slotId: 'slot-batt-1', rail: 'ventral', kind: 'battery', label: 'Belly Battery Pack', offsetM: [0, -0.55, 0.95] },
      { slotId: 'slot-o2-1', rail: 'port', kind: 'o2-tank', label: 'LOX Breathing Bottle', offsetM: [-0.52, -0.05, 1.1] },
      { slotId: 'slot-av-1', rail: 'starboard', kind: 'avionics', label: 'SAS Stability Computer', offsetM: [0.52, -0.08, 1.8] },
      { slotId: 'slot-sci-1', rail: 'dorsal', kind: 'science', label: 'Flight Test Telemetry', offsetM: [0, 0.48, 2.25] },
      { slotId: 'slot-rcs-1', rail: 'aft', kind: 'rcs-pod', label: 'Ballistic Nose RCS', offsetM: [0, 0, 2.68] },
    ],
    buses: { powerRedundant: true, coolantLoop: false, backupAvionics: true },
    rules: rulesFor(['abort-chamber', 'avionics-failover', 'power-shed']),
  },
  'probe-bus': {
    id: 'wb-probe-bus', name: 'Deep-Space Survey Probe Bus', templateId: 'probe-bus',
    spec: {
      kind: 'probe-bus', shape: 'cylindrical', diameterM: 1.8, lengthM: 2.0, alloy: 'stainless', heatshieldMm: 0,
      maxWetMassKg: 1600, seats: 0, eclss: 'expendable', oxygenKg: 0, waterKg: 0, foodKg: 0, liOHKg: 0,
      computers: 2, batteryKg: 115, fuelCellReactantsKg: 18, rcsPropellantKg: 32, radiationShieldKg: 24,
      whippleKg: 18, instrumentKg: 42, panel: 'none',
    },
    slots: [
      { slotId: 'slot-av-1', rail: 'port', kind: 'avionics', label: 'Rad-Hard Flight Computer', offsetM: [-0.5, 0, 1.0] },
      { slotId: 'slot-batt-1', rail: 'starboard', kind: 'battery', label: 'Primary Bus Battery', offsetM: [0.5, 0, 0.9] },
      { slotId: 'slot-fc-1', rail: 'ventral', kind: 'fuel-cell', label: 'Fuel Cell Power Unit', offsetM: [0, -0.5, 0.72] },
      { slotId: 'slot-sci-1', rail: 'dorsal', kind: 'science', label: 'Spectrometer & Imager', offsetM: [0, 0.52, 1.35] },
      { slotId: 'slot-rcs-1', rail: 'aft', kind: 'rcs-pod', label: 'Cold-Gas Attitude Quads', offsetM: [0, 0, 0.35] },
    ],
    buses: { powerRedundant: true, coolantLoop: true, backupAvionics: true },
    rules: rulesFor(['avionics-failover', 'power-shed', 'thermal-purge']),
  },
  'lunar-lander': {
    id: 'wb-lunar-lander', name: '2-Seat Lunar Lander Core', templateId: 'lunar-lander',
    spec: {
      kind: 'lander-core', shape: 'spherical', diameterM: 2.8, lengthM: 2.8, alloy: 'stainless', heatshieldMm: 0,
      maxWetMassKg: 4600, seats: 2, eclss: 'expendable', oxygenKg: 26, waterKg: 90, foodKg: 20, liOHKg: 18,
      computers: 3, batteryKg: 145, fuelCellReactantsKg: 28, rcsPropellantKg: 48, radiationShieldKg: 140,
      whippleKg: 22, instrumentKg: 18, panel: 'analog',
    },
    slots: [
      { slotId: 'slot-seat-1', rail: 'port', kind: 'crew-seat', label: 'Commander Station', offsetM: [-0.42, 0.05, 1.42] },
      { slotId: 'slot-seat-2', rail: 'starboard', kind: 'crew-seat', label: 'Lander Pilot Station', offsetM: [0.42, 0.05, 1.42] },
      { slotId: 'slot-h2o-1', rail: 'dorsal', kind: 'water-wall', label: 'Dorsal Storm-Shelter Wall', offsetM: [0, 0.82, 1.42] },
      { slotId: 'slot-h2o-2', rail: 'ventral', kind: 'water-wall', label: 'Ventral Water-Wall Shield', offsetM: [0, -0.82, 1.38] },
      { slotId: 'slot-o2-1', rail: 'port', kind: 'o2-tank', label: 'High-Pressure O2 Bank', offsetM: [-0.78, -0.22, 0.92] },
      { slotId: 'slot-batt-1', rail: 'starboard', kind: 'battery', label: 'Ascent Battery Bank', offsetM: [0.78, -0.22, 0.92] },
      { slotId: 'slot-fc-1', rail: 'aft', kind: 'fuel-cell', label: 'Reactant Fuel Cell', offsetM: [0, -0.35, 0.56] },
      { slotId: 'slot-av-1', rail: 'center', kind: 'avionics', label: 'Triple-TMR Guidance Bay', offsetM: [0, 0.45, 2.02] },
      { slotId: 'slot-rcs-1', rail: 'aft', kind: 'rcs-pod', label: '4x4 RCS Thruster Clusters', offsetM: [0, 0, 2.38] },
    ],
    buses: { powerRedundant: true, coolantLoop: true, backupAvionics: true },
    rules: rulesFor(['abort-chamber', 'avionics-failover', 'power-shed', 'thermal-purge']),
  },
};

export const WORKBENCH_TEMPLATE_LIST: readonly WorkbenchDesign[] = Object.values(WORKBENCH_TEMPLATES);

export function createWorkbenchDesign(templateId: WorkbenchTemplateId = 'mercury-capsule'): WorkbenchDesign {
  const tpl = WORKBENCH_TEMPLATES[templateId];
  return {
    ...tpl,
    spec: { ...tpl.spec, ...(tpl.spec.tests ? { tests: { ...tpl.spec.tests, passed: [...tpl.spec.tests.passed] } } : {}) },
    slots: tpl.slots.map(s => ({ ...s, offsetM: [s.offsetM[0], s.offsetM[1], s.offsetM[2]] as const })),
    buses: { ...tpl.buses },
    rules: tpl.rules.map(r => ({ ...r })),
  };
}

const nonNeg = (n: number) => Math.max(0, Number(n) || 0);

export function sanitizeWorkbenchSpec(spec: WorkbenchComponentSpec): WorkbenchComponentSpec {
  const diameterM = Number(Math.max(0.8, Math.min(6.0, Number(spec.diameterM) || 2.0)).toFixed(2));
  const rawLen = Number(Math.max(0.8, Math.min(8.0, Number(spec.lengthM) || diameterM)).toFixed(2));
  const seats = spec.kind === 'probe-bus' ? 0 : Math.max(0, Math.min(7, Math.round(spec.seats)));
  return {
    ...spec,
    diameterM,
    lengthM: spec.shape === 'spherical' ? diameterM : rawLen,
    maxWetMassKg: Math.max(200, Math.round(spec.maxWetMassKg)),
    heatshieldMm: Math.max(0, Math.min(180, Math.round(spec.heatshieldMm))),
    seats,
    panel: spec.kind === 'probe-bus' ? 'none' : spec.panel,
    oxygenKg: nonNeg(spec.oxygenKg), waterKg: nonNeg(spec.waterKg), foodKg: nonNeg(spec.foodKg),
    liOHKg: nonNeg(spec.liOHKg), batteryKg: nonNeg(spec.batteryKg),
    fuelCellReactantsKg: nonNeg(spec.fuelCellReactantsKg), rcsPropellantKg: nonNeg(spec.rcsPropellantKg),
    radiationShieldKg: nonNeg(spec.radiationShieldKg), whippleKg: nonNeg(spec.whippleKg),
    instrumentKg: nonNeg(spec.instrumentKg),
  };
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
  let spec = design.spec;
  if (entry.specField && entry.specDelta) {
    const cur = spec[entry.specField];
    if (typeof cur === 'number') spec = sanitizeWorkbenchSpec({ ...spec, [entry.specField]: cur + entry.specDelta });
  }
  return {
    ...design, spec,
    slots: [...design.slots, { slotId: `slot-${kind}-${Date.now().toString(36)}-${design.slots.length + 1}`, rail, kind, label: entry.label, offsetM }],
  };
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
  const target = design.slots.find(s => s.slotId === slotId);
  if (!target) return design;
  const spec = target.kind === 'crew-seat' && design.spec.seats > 1
    ? sanitizeWorkbenchSpec({ ...design.spec, seats: design.spec.seats - 1 }) : design.spec;
  return { ...design, spec, slots: design.slots.filter(s => s.slotId !== slotId) };
}

export function toggleSafetyRule(design: WorkbenchDesign, ruleId: string): WorkbenchDesign {
  return { ...design, rules: design.rules.map(r => (r.id === ruleId ? { ...r, enabled: !r.enabled } : r)) };
}
