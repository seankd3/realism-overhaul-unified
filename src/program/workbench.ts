import { MATERIALS } from '../data/materials.ts';
import type { ProgramCapabilities } from '../data/tech.ts';
import { tankDryMassKg } from './progression.ts';

export type Qualification = 'prototype' | 'drop-tested' | 'orbital-tested' | 'crew-rated';
type Test = 'drop' | 'pad-abort' | 'uncrewed-reentry';
type Bottleneck = 'oxygen' | 'co2-scrubbers' | 'water' | 'food' | 'power' | 'habitability' | 'radiation';

export interface WorkbenchComponentSpec {
  readonly kind: 'capsule' | 'cockpit' | 'probe-bus' | 'lander-core';
  readonly shape: 'conical' | 'spherical' | 'cylindrical' | 'lifting-body';
  readonly diameterM: number;
  /** Axial length. Spheres use diameter for both axes. */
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
  /** Combined reactant mass, separate from breathing oxygen. */
  readonly fuelCellReactantsKg: number;
  readonly rcsPropellantKg: number;
  readonly radiationShieldKg: number;
  readonly whippleKg: number;
  readonly instrumentKg: number;
  readonly panel: 'none' | 'analog' | 'digital' | 'glass';
  readonly tests?: { readonly designKey: string; readonly passed: readonly Test[] };
}

const PANELS = {
  none: { kg: 0, watts: 0, tier: 1 }, analog: { kg: 14, watts: 8, tier: 1 },
  digital: { kg: 10, watts: 14, tier: 3 }, glass: { kg: 7, watts: 22, tier: 4 },
};

function geometry(s: WorkbenchComponentSpec) {
  const r = s.diameterM / 2;
  const h = s.lengthM;
  const baseM2 = Math.PI * r ** 2;
  if (s.shape === 'spherical') {
    if (h !== s.diameterM) throw new RangeError('Sphere length must equal diameter');
    return { baseM2, areaM2: 4 * baseM2, volumeM3: 4 * baseM2 * r / 3 };
  }
  // Conical capsules terminate at a docking ring. Lifting bodies use a tapered
  // frustum envelope with a flattened cross section and extra chine area.
  const taper = { conical: 0.35, cylindrical: 1, 'lifting-body': 0.5 }[s.shape];
  const slant = Math.hypot(h, r * (1 - taper));
  const area = baseM2 * (1 + taper ** 2) + Math.PI * r * (1 + taper) * slant;
  const volume = baseM2 * h * (1 + taper + taper ** 2) / 3;
  const lifting = s.shape === 'lifting-body';
  return { baseM2, areaM2: area * (lifting ? 1.1 : 1), volumeM3: volume * (lifting ? 0.7 : 1) };
}

function crewEndurance(s: WorkbenchComponentSpec, freeM3: number, areaM2: number, powerDays: number) {
  const crew = s.seats;
  if (!crew) return null;
  const recycle = s.eclss === 'regenerative';
  // Design allowances per occupied seat-day. Powered regenerators remove CO2
  // continuously, so loss of power is their limit. LiOH is expendable stock.
  const shieldingKgM2 = s.radiationShieldKg / areaM2;
  const radiationTier = shieldingKgM2 >= 50 ? 'storm-shelter' : shieldingKgM2 >= 10 ? 'lunar' : 'leo';
  const days: Record<Bottleneck, number> = {
    oxygen: s.oxygenKg / (0.84 * crew * (recycle ? 0.5 : 1)),
    'co2-scrubbers': recycle ? Infinity : s.liOHKg / (1.2 * crew),
    water: s.waterKg / (3.5 * crew * (recycle ? 0.1 : 1)),
    food: s.foodKg / (0.8 * crew),
    power: powerDays,
    habitability: Math.max(0, freeM3) * 7 / crew,
    radiation: { leo: 14, lunar: 60, 'storm-shelter': 365 }[radiationTier],
  };
  const limits = Object.keys(days) as Bottleneck[];
  const durationDays = Math.min(...Object.values(days));
  const bottlenecks = limits.filter(key => days[key] === durationDays);
  return { days, durationDays, bottleneck: bottlenecks[0]!, bottlenecks, radiationTier };
}

function qualification(s: WorkbenchComponentSpec, key: string, valid: boolean,
  survivalMS: number, enduranceDays: number): Qualification {
  if (!valid || s.tests?.designKey !== key) return 'prototype';
  const { passed } = s.tests;
  if (!passed.includes('drop')) return 'prototype';
  if (!passed.includes('uncrewed-reentry')) return 'drop-tested';
  return passed.includes('pad-abort') && s.computers >= 2 && survivalMS >= 7800 && enduranceDays > 0
    ? 'crew-rated' : 'orbital-tested';
}

export function evaluateWorkbenchComponent(s: WorkbenchComponentSpec, caps: ProgramCapabilities) {
  const { tests: _tests, maxWetMassKg, ...hardware } = s;
  const fields = Object.entries(hardware).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  if (fields.some(([, v]) => typeof v === 'number' && (!Number.isFinite(v) || v < 0))
    || !Number.isFinite(maxWetMassKg) || maxWetMassKg <= 0 || !s.diameterM || !s.lengthM
    || !Number.isInteger(s.seats) || s.seats > 7) throw new RangeError('Invalid component dimensions or load');

  const { areaM2, baseM2, volumeM3 } = geometry(s);
  // Nominal 4 mm equivalent pressure shell plus frames. Keep 15% clear for
  // structure, access and service runs. TPS sits outside the pressure vessel.
  const shellKg = tankDryMassKg(caps, s.alloy, areaM2 * 0.004);
  const tpsKg = baseM2 * s.heatshieldMm / 1000 * MATERIALS['tps-ablative'].densityKgM3;
  const panel = PANELS[s.panel];
  const avionicsKg = (12 * s.computers + panel.kg) * caps.avionicsMassMultiplier;
  const regenerative = s.eclss === 'regenerative';
  const supportKg = s.seats * (regenerative ? 75 : 12);
  const cellKg = s.fuelCellReactantsKg > 0 ? 28 : 0;
  const rcsKg = s.rcsPropellantKg > 0 ? 9 + 0.12 * s.rcsPropellantKg : 0;
  const storageKg = 0.25 * s.oxygenKg + 0.08 * (s.waterKg + s.fuelCellReactantsKg);
  const equipmentKg = supportKg + avionicsKg + cellKg + rcsKg + storageKg + s.instrumentKg;
  const dryMassKg = shellKg + tpsKg + equipmentKg + s.seats * 24 + s.batteryKg
    + s.radiationShieldKg + s.whippleKg;
  const wetMassKg = dryMassKg + s.seats * 85 + s.oxygenKg + s.waterKg + s.foodKg + s.liOHKg
    + s.fuelCellReactantsKg + s.rcsPropellantKg;
  const usableVolumeM3 = volumeM3 * 0.85;
  const packedVolumeM3 = s.seats * 0.65 + equipmentKg / 350 + s.batteryKg / 1600
    + s.radiationShieldKg / 950 + s.whippleKg / 250 + s.oxygenKg / 250 + s.waterKg / 1000
    + s.foodKg / 400 + s.liOHKg / 550 + s.fuelCellReactantsKg / 180 + s.rcsPropellantKg / 900;
  const freeVolumeM3 = usableVolumeM3 - packedVolumeM3;
  const powerW = (12 * s.computers + panel.watts) * caps.avionicsMassMultiplier
    + s.instrumentKg * 2 + s.seats * (regenerative ? 145 : 35);
  const energyWh = s.batteryKg * caps.batteryWhKg + s.fuelCellReactantsKg * 1800;
  const powerDays = energyWh / (24 * powerW);
  const endurance = crewEndurance(s, freeVolumeM3, areaM2, powerDays);

  // Reference entry corridor model. Peak flux scales with v³, integrated
  // ablator demand with kinetic energy. Both limits must be met.
  const survivalMS = 7800 * Math.min(Math.cbrt(caps.shieldHeatFluxWM2 / 1.5e6),
    Math.sqrt(s.heatshieldMm / 40));
  const issues: string[] = [];
  if (freeVolumeM3 < 0) issues.push('over-volume');
  if (wetMassKg > maxWetMassKg) issues.push('over-mass');
  if (!caps.materials.includes(s.alloy)) issues.push('alloy-locked');
  if (panel.tier > caps.flightComputerTier) issues.push('panel-locked');
  if ((s.kind === 'probe-bus' && s.seats) || (!s.seats && ['cockpit', 'capsule'].includes(s.kind))) {
    issues.push('seat-count');
  }
  if (powerDays <= 0) issues.push('unpowered');
  if (endurance?.durationDays === 0) issues.push('no-crew-endurance');
  const valid = !issues.length;
  const designKey = JSON.stringify([fields, shellKg, avionicsKg, energyWh, survivalMS]);
  const state = qualification(s, designKey, valid, survivalMS, endurance?.durationDays ?? 0);
  const unitCost = Math.ceil(12000 + dryMassKg * 210 + avionicsKg * 950 + supportKg * 350);
  const leadTimeDays = Math.ceil(3 + dryMassKg / 110 + s.computers + supportKg / 30);
  return { valid, issues, designKey, qualification: state, dryMassKg, wetMassKg, shellKg,
    usableVolumeM3, packedVolumeM3, freeVolumeM3, powerW, powerDays, endurance,
    reentrySurvivalSpeedMS: survivalMS, unitCost, leadTimeDays };
}

/** Only attach successful trial evidence to the hardware that actually flew. */
export function recordWorkbenchTest(s: WorkbenchComponentSpec, caps: ProgramCapabilities,
  test: Test): WorkbenchComponentSpec {
  const { valid, designKey } = evaluateWorkbenchComponent(s, caps);
  if (!valid) throw new RangeError('Cannot qualify an invalid design');
  const prior = s.tests?.designKey === designKey ? s.tests.passed : [];
  return { ...s, tests: { designKey, passed: [...new Set([...prior, test])] } };
}
