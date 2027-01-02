/** Typed Component Workbench design stored by GameSession. Evaluation is derived on read. */

export type WorkbenchModuleKind =
  | 'crew-seat' | 'o2-tank' | 'water-wall' | 'battery'
  | 'fuel-cell' | 'avionics' | 'rcs-pod' | 'science';
export type WorkbenchRailId = 'port' | 'starboard' | 'dorsal' | 'ventral' | 'center' | 'aft';
export type WorkbenchTemplateId = 'mercury-capsule' | 'xplane-cockpit' | 'probe-bus' | 'lunar-lander';
export type WorkbenchSafetyCategory = 'abort' | 'reentry' | 'avionics' | 'power' | 'thermal';

export interface WorkbenchComponentSpec {
  readonly kind: 'capsule' | 'cockpit' | 'probe-bus' | 'lander-core';
  readonly shape: 'conical' | 'spherical' | 'cylindrical' | 'lifting-body';
  readonly diameterM: number;
  readonly lengthM: number;
  readonly alloy: 'stainless' | 'al-bare' | 'carbon';
  readonly heatshieldMm: number;
  readonly maxWetMassKg: number;
  readonly seats: number;
  readonly eclss: 'expendable' | 'regenerative';
  readonly oxygenKg: number;
  readonly waterKg: number;
  readonly foodKg: number;
  readonly liOHKg: number;
  readonly computers: 1 | 2 | 3;
  readonly batteryKg: number;
  readonly fuelCellReactantsKg: number;
  readonly rcsPropellantKg: number;
  readonly radiationShieldKg: number;
  readonly whippleKg: number;
  readonly instrumentKg: number;
  readonly panel: 'none' | 'analog' | 'digital' | 'glass';
  readonly tests?: { readonly designKey: string; readonly passed: readonly ('drop' | 'pad-abort' | 'uncrewed-reentry')[] };
}

export interface WorkbenchSlotPlacement {
  readonly slotId: string;
  readonly rail: WorkbenchRailId;
  readonly kind: WorkbenchModuleKind;
  readonly label: string;
  readonly offsetM: readonly [number, number, number];
}

export interface WorkbenchBuses {
  readonly powerRedundant: boolean;
  readonly coolantLoop: boolean;
  readonly backupAvionics: boolean;
}

export interface WorkbenchSafetyRule {
  readonly id: string;
  readonly category: WorkbenchSafetyCategory;
  readonly conditionLabel: string;
  readonly actionLabel: string;
  readonly enabled: boolean;
  readonly requiresBus?: keyof WorkbenchBuses;
}

export interface WorkbenchRailBase {
  readonly seats: number;
  readonly oxygenKg: number;
  readonly waterKg: number;
  readonly batteryKg: number;
  readonly fuelCellReactantsKg: number;
  readonly rcsPropellantKg: number;
  readonly radiationShieldKg: number;
  readonly instrumentKg: number;
  readonly computers: number;
}

export interface WorkbenchSystemsConfig {
  readonly powerSource: 'battery-only' | 'solar' | 'fuel-cell' | 'rtg';
  readonly radiatorAreaM2: number;
  readonly radioClass: 'vhf-omni' | 'sband-medium' | 'xband-dish' | 'deep-space-ka';
  readonly abortSystem: 'none' | 'ejection-seat' | 'launch-escape-tower';
  readonly eclssRedundancy: 'single' | 'redundant';
  readonly qualificationHours: number;
}

/** Saved workbench design. Spec rail quantities are derived from `railBase` + `slots`. */
export interface WorkbenchDesign {
  readonly id: string;
  readonly name: string;
  readonly templateId: WorkbenchTemplateId;
  readonly spec: WorkbenchComponentSpec;
  readonly railBase: WorkbenchRailBase;
  readonly slots: readonly WorkbenchSlotPlacement[];
  readonly buses: WorkbenchBuses;
  readonly rules: readonly WorkbenchSafetyRule[];
  readonly systems?: Partial<WorkbenchSystemsConfig>;
}
