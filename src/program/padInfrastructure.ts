import type { PropellantId } from '../data/propellants.ts';
import { LAUNCH_SITES } from '../data/worlds.ts';
import { CLASS_RANK, FACILITIES, type FacilityClass, type SpaceportState } from './spaceport.ts';

export const PAD_NETWORK_SCHEMA_VERSION = 1;
export const BLAST_PAD_ALTITUDE_LIMIT_M = 150;
export const DAMAGED_INTEGRITY_THRESHOLD = 0.5;
export const TNT_SPECIFIC_ENERGY_MJ_KG = 4.184;
export const ACOUSTIC_DAMAGE_THRESHOLD_DB = 180;

export type PadOperationalStatus = 'ready' | 'refurbishing' | 'damaged' | 'repairing';
export type PadSurfaceType = 'launch-pad' | 'runway';
export type FlameTrenchTier = 'concrete-slab' | 'refractory-trench' | 'water-cooled-deflector';
export type WaterDelugeTier = 'none' | 'basic-spray' | 'high-flow-acoustic';
export type StrongbackTier = 'fixed-rail' | 'tilting-erector' | 'retractable-umbilical-tower';
export type PadUpgradeKind = 'flameTrench' | 'waterDeluge' | 'strongback';
export type PadLaunchOutcome = 'nominal-liftoff' | 'hold-down-scrub' | 'explosion';
export interface PadUpgradeTierMap { readonly flameTrench: FlameTrenchTier; readonly waterDeluge: WaterDelugeTier; readonly strongback: StrongbackTier; }
interface GseUpgradeCosts { readonly rank: 0 | 1 | 2; readonly label: string; readonly upgradeCostFunds: number; readonly upgradeDays: number; readonly steelKg: number; readonly concreteKg: number; }
export interface FlameTrenchSpec extends GseUpgradeCosts { readonly id: FlameTrenchTier; readonly baseRatedThrustMN: number; readonly spallingResistance: number; readonly acousticAttenuationDb: number; readonly turnaroundMultiplier: number; }
export interface WaterDelugeSpec extends GseUpgradeCosts { readonly id: WaterDelugeTier; readonly thrustRatingMultiplier: number; readonly acousticAttenuationDb: number; readonly spallingReductionFactor: number; readonly turnaroundMultiplier: number; readonly waterFlowRateLps: number; }
export interface StrongbackSpec extends GseUpgradeCosts { readonly id: StrongbackTier; readonly rolloutIntegrationDays: number; readonly supportedClass: FacilityClass; readonly maxVehicleMassKg: number; }

export const FLAME_TRENCH_SPECS: Readonly<Record<FlameTrenchTier, FlameTrenchSpec>> = {
  'concrete-slab': { id: 'concrete-slab', rank: 0, label: 'Bare Concrete Slab', baseRatedThrustMN: 2.0, spallingResistance: 1.0, acousticAttenuationDb: 0, turnaroundMultiplier: 1.0, upgradeCostFunds: 0, upgradeDays: 0, steelKg: 0, concreteKg: 0 },
  'refractory-trench': { id: 'refractory-trench', rank: 1, label: 'Refractory Brick Flame Trench', baseRatedThrustMN: 10.0, spallingResistance: 2.2, acousticAttenuationDb: 3, turnaroundMultiplier: 0.55, upgradeCostFunds: 240_000, upgradeDays: 20, steelKg: 45_000, concreteKg: 180_000 },
  'water-cooled-deflector': { id: 'water-cooled-deflector', rank: 2, label: 'Water-Cooled Steel Flame Deflector', baseRatedThrustMN: 40.0, spallingResistance: 4.5, acousticAttenuationDb: 5, turnaroundMultiplier: 0.28, upgradeCostFunds: 680_000, upgradeDays: 45, steelKg: 160_000, concreteKg: 420_000 },
};
export const WATER_DELUGE_SPECS: Readonly<Record<WaterDelugeTier, WaterDelugeSpec>> = {
  none: { id: 'none', rank: 0, label: 'No Water Deluge', thrustRatingMultiplier: 1.0, acousticAttenuationDb: 0, spallingReductionFactor: 1.0, turnaroundMultiplier: 1.0, waterFlowRateLps: 0, upgradeCostFunds: 0, upgradeDays: 0, steelKg: 0, concreteKg: 0 },
  'basic-spray': { id: 'basic-spray', rank: 1, label: 'Basic Pad Spray Ring', thrustRatingMultiplier: 1.4, acousticAttenuationDb: 8, spallingReductionFactor: 0.65, turnaroundMultiplier: 0.78, waterFlowRateLps: 4_500, upgradeCostFunds: 150_000, upgradeDays: 14, steelKg: 22_000, concreteKg: 40_000 },
  'high-flow-acoustic': { id: 'high-flow-acoustic', rank: 2, label: 'High-Flow Acoustic Water Deluge', thrustRatingMultiplier: 2.0, acousticAttenuationDb: 16, spallingReductionFactor: 0.35, turnaroundMultiplier: 0.55, waterFlowRateLps: 25_000, upgradeCostFunds: 420_000, upgradeDays: 28, steelKg: 65_000, concreteKg: 110_000 },
};
export const STRONGBACK_SPECS: Readonly<Record<StrongbackTier, StrongbackSpec>> = {
  'fixed-rail': { id: 'fixed-rail', rank: 0, label: 'Fixed Launch Rail & Gantry', rolloutIntegrationDays: 10, supportedClass: 'light', maxVehicleMassKg: 45_000, upgradeCostFunds: 0, upgradeDays: 0, steelKg: 0, concreteKg: 0 },
  'tilting-erector': { id: 'tilting-erector', rank: 1, label: 'Hydraulic Tilting Strongback Erector', rolloutIntegrationDays: 5, supportedClass: 'heavy', maxVehicleMassKg: 650_000, upgradeCostFunds: 280_000, upgradeDays: 22, steelKg: 95_000, concreteKg: 60_000 },
  'retractable-umbilical-tower': { id: 'retractable-umbilical-tower', rank: 2, label: 'Retractable Orbital Umbilical Tower', rolloutIntegrationDays: 2, supportedClass: 'super-heavy', maxVehicleMassKg: 5_500_000, upgradeCostFunds: 640_000, upgradeDays: 40, steelKg: 320_000, concreteKg: 180_000 },
};

/** Effective TNT mass equivalence fraction by propellant chemistry (Project Pyro / range safety). */
export const PROPELLANT_TNT_EQUIVALENCE: Readonly<Record<PropellantId, number>> = {
  'alcohol-lox': 0.12, kerolox: 0.15, hypergolic: 0.1, hydrolox: 0.6,
  methalox: 0.2, 'composite-solid': 0.25, 'jet-a': 0.08,
};

export interface LaunchPadGseState {
  readonly padId: string; readonly siteId: string; readonly facilityId: string;
  readonly surfaceType: PadSurfaceType; readonly facilityClass: FacilityClass; readonly name: string;
  readonly integrity: number; readonly status: PadOperationalStatus; readonly daysRemaining: number;
  readonly cumulativeLaunches: number; readonly flameTrench: FlameTrenchTier;
  readonly waterDeluge: WaterDelugeTier; readonly strongback: StrongbackTier; readonly maxRatedThrustMN: number;
}
export interface PadNetworkState { readonly schemaVersion: number; readonly day: number; readonly pads: Readonly<Record<string, LaunchPadGseState>>; }
export interface PadLaunchImpactInput { readonly outcome: PadLaunchOutcome; readonly liftoffThrustMN: number; readonly propellantMassKg?: number; readonly altM?: number; readonly propellantKind?: PropellantId; readonly vehicleMassKg?: number; }
export interface PadRepairQuote { readonly needed: boolean; readonly costFunds: number; readonly repairDays: number; readonly steelKg: number; readonly concreteKg: number; }
export interface PadAcousticEvaluation { readonly rawAcousticDb: number; readonly effectiveAcousticDb: number; readonly attenuationDb: number; readonly excessOverThresholdDb: number; }
export interface PadLaunchImpactResult {
  readonly pad: LaunchPadGseState; readonly outcome: PadLaunchOutcome;
  readonly liftoffThrustMN: number; readonly maxRatedThrustMN: number;
  readonly thrustRatio: number; readonly overloaded: boolean; readonly acoustic: PadAcousticEvaluation;
  readonly wearInflicted: number; readonly blastTntEquivalentKg: number; readonly blastEnergyMJ: number;
  readonly peakOverpressureKPa: number; readonly blastDamageInflicted: number;
  readonly integrityBefore: number; readonly integrityAfter: number;
  readonly statusAfter: PadOperationalStatus; readonly turnaroundDays: number; readonly repairQuote: PadRepairQuote;
}
export interface PadUpgradeResult {
  readonly ok: boolean; readonly state: PadNetworkState; readonly pad: LaunchPadGseState | null;
  readonly costFunds: number; readonly remainingFunds: number; readonly upgradeDays: number;
  readonly steelKg: number; readonly concreteKg: number; readonly reason?: string;
}
export interface PadRepairStartResult {
  readonly ok: boolean; readonly state: PadNetworkState; readonly pad: LaunchPadGseState | null;
  readonly quote: PadRepairQuote | null; readonly costFunds: number; readonly remainingFunds: number;
  readonly repairDays: number; readonly steelKg: number; readonly concreteKg: number; readonly reason?: string;
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const round2 = (v: number): number => Number(v.toFixed(2));
const round4 = (v: number): number => Number(v.toFixed(4));
const nonEmptyStr = (v: unknown, fb: string): string => (typeof v === 'string' && v.trim() ? v.trim() : fb);
const pickKey = <T extends string>(v: unknown, table: Readonly<Record<T, unknown>>, fb: T): T =>
  (typeof v === 'string' && Object.hasOwn(table, v) ? v as T : fb);
const STEP_EPS = 1e-9;
const titleCaseWords = (s: string): string =>
  s.split(/[-_\s]+/).filter(Boolean).map(w => w[0]!.toUpperCase() + w.slice(1)).join(' ');

function formatPadDisplayName(siteId: string, facilityId: string): string {
  if (`${siteId}-${facilityId}` === 'cape-runway-1') return 'Cape Canaveral Coastal Runway 1';
  const siteLabel = Object.hasOwn(LAUNCH_SITES, siteId)
    ? LAUNCH_SITES[siteId as keyof typeof LAUNCH_SITES].name
    : titleCaseWords(siteId);
  return `${siteLabel} ${titleCaseWords(facilityId)}`;
}

/** Derive rated thrust capacity (MN) directly from flame trench and water deluge GSE. */
export function computePadMaxRatedThrustMN(flameTrench: FlameTrenchTier, waterDeluge: WaterDelugeTier): number {
  return round2(FLAME_TRENCH_SPECS[flameTrench].baseRatedThrustMN * WATER_DELUGE_SPECS[waterDeluge].thrustRatingMultiplier);
}

/** Compute pad-deck reflected acoustic OASPL (dB re 20 uPa) with trench and deluge suppression. */
export function evaluatePadAcoustics(
  thrustMN: number, flameTrench: FlameTrenchTier, waterDeluge: WaterDelugeTier,
): PadAcousticEvaluation {
  if (!Number.isFinite(thrustMN) || thrustMN < 0) throw new RangeError('thrustMN must be finite and non-negative');
  if (thrustMN === 0) return { rawAcousticDb: 0, effectiveAcousticDb: 0, attenuationDb: 0, excessOverThresholdDb: 0 };
  const raw = 182 + 10 * Math.log10(Math.max(0.01, thrustMN));
  const attenuationDb = FLAME_TRENCH_SPECS[flameTrench].acousticAttenuationDb + WATER_DELUGE_SPECS[waterDeluge].acousticAttenuationDb;
  const eff = Math.max(0, raw - attenuationDb);
  return { rawAcousticDb: round2(raw), effectiveAcousticDb: round2(eff), attenuationDb, excessOverThresholdDb: round2(Math.max(0, eff - ACOUSTIC_DAMAGE_THRESHOLD_DB)) };
}

/** Compute rollout and pad integration cadence days from strongback GSE and optional vehicle wet mass. */
export function computePadIntegrationDays(pad: LaunchPadGseState, vehicleMassKg?: number): number {
  const spec = STRONGBACK_SPECS[pad.strongback];
  if (vehicleMassKg === undefined) return spec.rolloutIntegrationDays;
  if (!Number.isFinite(vehicleMassKg) || vehicleMassKg < 0) throw new RangeError('vehicleMassKg must be finite and non-negative');
  return vehicleMassKg <= spec.maxVehicleMassKg
    ? spec.rolloutIntegrationDays : spec.rolloutIntegrationDays + Math.ceil((vehicleMassKg / spec.maxVehicleMassKg - 1) * 4);
}

/** Compute repair cost, material requirements (steel/concrete), and calendar days from current pad damage. */
export function computePadRepairQuote(pad: LaunchPadGseState): PadRepairQuote {
  const damageFraction = clamp(1 - pad.integrity, 0, 1);
  if (pad.status !== 'damaged' && damageFraction <= 1e-6) {
    return { needed: false, costFunds: 0, repairDays: 0, steelKg: 0, concreteKg: 0 };
  }
  const trench = FLAME_TRENCH_SPECS[pad.flameTrench], deluge = WATER_DELUGE_SPECS[pad.waterDeluge], strongback = STRONGBACK_SPECS[pad.strongback];
  const facilitySpec = FACILITIES[pad.surfaceType];
  const effDmg = Math.max(damageFraction, pad.status === 'damaged' ? 0.1 : 0);
  const gseValue = trench.upgradeCostFunds + deluge.upgradeCostFunds + strongback.upgradeCostFunds;
  const baseSteelKg = pad.surfaceType === 'runway' ? 12_000 : 28_000;
  const baseConcreteKg = pad.surfaceType === 'runway' ? 240_000 : 120_000;
  const gseDays = (trench.upgradeDays + deluge.upgradeDays + strongback.upgradeDays) * 0.35;
  return {
    needed: true,
    costFunds: Math.round((facilitySpec.costFunds + gseValue * 0.65) * (0.12 + 0.88 * effDmg)),
    repairDays: Math.max(3, Math.round((facilitySpec.days + gseDays) * (0.15 + 0.85 * effDmg))),
    steelKg: Math.round((baseSteelKg + (trench.steelKg + deluge.steelKg + strongback.steelKg) * 0.5) * effDmg),
    concreteKg: Math.round((baseConcreteKg + (trench.concreteKg + deluge.concreteKg + strongback.concreteKg) * 0.5) * effDmg),
  };
}

function makePadState(padId: string, siteId: string, facilityId: string, surfaceType: PadSurfaceType, facilityClass: FacilityClass, name: string): LaunchPadGseState {
  return {
    padId, siteId, facilityId, surfaceType, facilityClass, name, integrity: 1.0, status: 'ready', daysRemaining: 0,
    cumulativeLaunches: 0, flameTrench: 'concrete-slab', waterDeluge: 'none', strongback: 'fixed-rail',
    maxRatedThrustMN: computePadMaxRatedThrustMN('concrete-slab', 'none'),
  };
}

/** Seed initial pad GSE network aligned with Cape and Desert starter spaceports. */
export function createInitialPadNetworkState(): PadNetworkState {
  const capePad = makePadState('cape-pad-1', LAUNCH_SITES.cape.id, 'pad-1', 'launch-pad', 'light', `${LAUNCH_SITES.cape.name} Pad 1`);
  const desertRunway = makePadState('desert-runway-1', LAUNCH_SITES.desert.id, 'runway-1', 'runway', 'medium', `${LAUNCH_SITES.desert.name} Runway 1`);
  return { schemaVersion: PAD_NETWORK_SCHEMA_VERSION, day: 0, pads: { [capePad.padId]: capePad, [desertRunway.padId]: desertRunway } };
}

/** Register any completed launch pads or runways from a SpaceportState without overwriting existing GSE. */
export function syncPadNetworkWithSpaceport(state: PadNetworkState, site: SpaceportState): PadNetworkState {
  let changed = false;
  const pads: Record<string, LaunchPadGseState> = { ...state.pads };
  for (const f of site.facilities) {
    if (f.type !== 'launch-pad' && f.type !== 'runway') continue;
    const padId = `${site.siteId}-${f.id}`;
    if (Object.hasOwn(pads, padId)) continue;
    pads[padId] = makePadState(padId, site.siteId, f.id, f.type, f.class, formatPadDisplayName(site.siteId, f.id));
    changed = true;
  }
  return changed ? { ...state, pads } : state;
}

/** Evaluate physical pad thermal/acoustic wear, turnaround cadence, and blast damage for a launch event. */
export function evaluatePadLaunchImpact(pad: LaunchPadGseState, input: PadLaunchImpactInput): PadLaunchImpactResult {
  const thrustMN = input.liftoffThrustMN, propellantMassKg = input.propellantMassKg ?? 0, altM = input.altM ?? 0;
  if (!Number.isFinite(thrustMN) || thrustMN < 0) throw new RangeError('liftoffThrustMN must be finite and non-negative');
  if (!Number.isFinite(propellantMassKg) || propellantMassKg < 0) throw new RangeError('propellantMassKg must be finite and non-negative');
  if (!Number.isFinite(altM) || altM < 0) throw new RangeError('altM must be finite and non-negative');

  const trench = FLAME_TRENCH_SPECS[pad.flameTrench], deluge = WATER_DELUGE_SPECS[pad.waterDeluge];
  const maxRatedThrustMN = computePadMaxRatedThrustMN(pad.flameTrench, pad.waterDeluge);
  const thrustRatio = thrustMN / maxRatedThrustMN, overloaded = thrustRatio > 1.0;
  const acoustic = evaluatePadAcoustics(thrustMN, pad.flameTrench, pad.waterDeluge);
  const integrityBefore = clamp(pad.integrity, 0, 1);

  let wearInflicted = 0, blastTntEquivalentKg = 0, blastEnergyMJ = 0, peakOverpressureKPa = 0;
  let blastDamageInflicted = 0, turnaroundDays = 0, statusAfter: PadOperationalStatus = pad.status;
  let cumulativeLaunches = pad.cumulativeLaunches;

  if (input.outcome === 'hold-down-scrub') {
    if (thrustMN > 0) {
      wearInflicted = clamp(0.008 * Math.min(2, thrustRatio) * deluge.spallingReductionFactor / trench.spallingResistance, 0, 0.015);
      turnaroundDays = 1;
      statusAfter = pad.status === 'damaged' ? 'damaged' : pad.status === 'repairing' ? 'repairing' : 'refurbishing';
    }
  } else {
    const baseWear = thrustMN > 0
      ? (0.012 + 0.048 * Math.pow(Math.min(1.0, thrustRatio), 1.35)) * deluge.spallingReductionFactor / trench.spallingResistance : 0;
    const overloadWear = overloaded
      ? 0.14 * Math.pow(thrustRatio - 1.0, 0.72) * deluge.spallingReductionFactor / Math.sqrt(trench.spallingResistance) : 0;
    wearInflicted = clamp(baseWear + overloadWear, 0, 0.95);

    if (input.outcome === 'explosion') {
      blastTntEquivalentKg = propellantMassKg * PROPELLANT_TNT_EQUIVALENCE[input.propellantKind ?? 'kerolox'];
      blastEnergyMJ = blastTntEquivalentKg * TNT_SPECIFIC_ENERGY_MJ_KG;
      if (altM < BLAST_PAD_ALTITUDE_LIMIT_M && blastTntEquivalentKg > 0) {
        const z = Math.max(6, altM) / Math.cbrt(blastTntEquivalentKg);
        peakOverpressureKPa = 1070 / (z ** 3) + 430 / (z ** 2) + 84 / z;
        const effectiveKPa = peakOverpressureKPa / (1 + 0.15 * trench.rank);
        blastDamageInflicted = clamp(effectiveKPa / (effectiveKPa + 90), 0, 1);
      }
    } else {
      cumulativeLaunches += 1;
    }
    turnaroundDays = Math.round(clamp((6 + 8 * Math.min(1.5, thrustRatio)) * trench.turnaroundMultiplier * deluge.turnaroundMultiplier, 2, 14));
  }

  const rawAfter = clamp(integrityBefore - wearInflicted - blastDamageInflicted, 0, 1);
  const integrityAfter = rawAfter < 0.005 ? 0 : round4(rawAfter);
  if (input.outcome !== 'hold-down-scrub') {
    if (pad.status === 'repairing') {
      statusAfter = blastDamageInflicted > 0 ? 'damaged' : 'repairing';
      if (blastDamageInflicted > 0) turnaroundDays = 0;
    } else {
      const damagedNow = pad.status === 'damaged' || blastDamageInflicted > 0 || integrityAfter < DAMAGED_INTEGRITY_THRESHOLD;
      statusAfter = damagedNow ? 'damaged' : 'refurbishing';
      if (damagedNow) turnaroundDays = 0;
    }
  }

  const nextPad: LaunchPadGseState = {
    ...pad, maxRatedThrustMN, integrity: integrityAfter, status: statusAfter, cumulativeLaunches,
    daysRemaining: statusAfter === 'refurbishing' || statusAfter === 'repairing'
      ? Math.max(pad.daysRemaining, turnaroundDays) : 0,
  };
  return {
    pad: nextPad, outcome: input.outcome, liftoffThrustMN: thrustMN, maxRatedThrustMN,
    thrustRatio: round4(thrustRatio), overloaded, acoustic, wearInflicted: round4(wearInflicted),
    blastTntEquivalentKg: round2(blastTntEquivalentKg), blastEnergyMJ: round2(blastEnergyMJ),
    peakOverpressureKPa: round2(peakOverpressureKPa), blastDamageInflicted: round4(blastDamageInflicted),
    integrityBefore, integrityAfter, statusAfter, turnaroundDays, repairQuote: computePadRepairQuote(nextPad),
  };
}

/** Apply a launch impact to a named pad inside PadNetworkState. */
export function applyPadLaunchImpact(
  state: PadNetworkState, padId: string, input: PadLaunchImpactInput,
): { readonly state: PadNetworkState; readonly impact: PadLaunchImpactResult } {
  const pad = state.pads[padId];
  if (!pad) throw new RangeError(`Unknown padId: ${padId}`);
  const impact = evaluatePadLaunchImpact(pad, input);
  return { state: { ...state, pads: { ...state.pads, [padId]: impact.pad } }, impact };
}

/** Upgrade one GSE subsystem on a launch pad, deducting incremental cost and scheduling outfitting days. */
export function upgradePadGse<K extends PadUpgradeKind>(
  state: PadNetworkState, padId: string, upgradeKind: K, targetTier: PadUpgradeTierMap[K], availableFunds: number,
): PadUpgradeResult {
  const fail = (pad: LaunchPadGseState | null, reason: string): PadUpgradeResult =>
    ({ ok: false, state, pad, costFunds: 0, remainingFunds: availableFunds, upgradeDays: 0, steelKg: 0, concreteKg: 0, reason });
  const pad = state.pads[padId];
  if (!pad) return fail(null, `Unknown launch pad: ${padId}`);
  if (pad.status === 'damaged' || pad.status === 'repairing') return fail(pad, 'Pad must be repaired before upgrading GSE.');
  if (upgradeKind !== 'flameTrench' && upgradeKind !== 'waterDeluge' && upgradeKind !== 'strongback') {
    return fail(pad, `Invalid GSE upgrade kind: ${String(upgradeKind)}`);
  }
  const catalog: Readonly<Record<string, GseUpgradeCosts>> = upgradeKind === 'flameTrench' ? FLAME_TRENCH_SPECS
    : upgradeKind === 'waterDeluge' ? WATER_DELUGE_SPECS : STRONGBACK_SPECS;
  const currentSpec = catalog[pad[upgradeKind]]!;
  const targetSpec = typeof targetTier === 'string' && Object.hasOwn(catalog, targetTier) ? catalog[targetTier] : undefined;
  if (!targetSpec) return fail(pad, `Invalid ${upgradeKind} tier: ${String(targetTier)}`);
  if (targetSpec.rank <= currentSpec.rank) return fail(pad, `${pad.name} already has ${currentSpec.label} (tier ${currentSpec.rank}).`);

  const costFunds = Math.max(0, targetSpec.upgradeCostFunds - currentSpec.upgradeCostFunds);
  if (!Number.isFinite(availableFunds) || availableFunds < costFunds) {
    return fail(pad, `Insufficient funds: ${targetSpec.label} requires $${costFunds.toLocaleString()}.`);
  }
  const upgradeDays = Math.max(1, targetSpec.upgradeDays - currentSpec.upgradeDays);
  const steelKg = Math.max(0, targetSpec.steelKg - currentSpec.steelKg);
  const concreteKg = Math.max(0, targetSpec.concreteKg - currentSpec.concreteKg);
  const flameTrench = upgradeKind === 'flameTrench' ? targetTier as FlameTrenchTier : pad.flameTrench;
  const waterDeluge = upgradeKind === 'waterDeluge' ? targetTier as WaterDelugeTier : pad.waterDeluge;
  const strongback = upgradeKind === 'strongback' ? targetTier as StrongbackTier : pad.strongback;
  const sbClass = STRONGBACK_SPECS[strongback].supportedClass;
  const nextPad: LaunchPadGseState = {
    ...pad, flameTrench, waterDeluge, strongback,
    facilityClass: CLASS_RANK[sbClass] > CLASS_RANK[pad.facilityClass] ? sbClass : pad.facilityClass,
    maxRatedThrustMN: computePadMaxRatedThrustMN(flameTrench, waterDeluge),
    status: 'refurbishing', daysRemaining: Math.max(pad.daysRemaining, upgradeDays),
  };
  return {
    ok: true, state: { ...state, pads: { ...state.pads, [padId]: nextPad } },
    pad: nextPad, costFunds, remainingFunds: availableFunds - costFunds, upgradeDays, steelKg, concreteKg,
  };
}

/** Begin structural repair or overhaul of a damaged/worn launch pad. */
export function startPadRepair(state: PadNetworkState, padId: string, availableFunds: number): PadRepairStartResult {
  const fail = (pad: LaunchPadGseState | null, quote: PadRepairQuote | null, reason: string): PadRepairStartResult =>
    ({ ok: false, state, pad, quote, costFunds: 0, remainingFunds: availableFunds, repairDays: 0, steelKg: 0, concreteKg: 0, reason });
  const pad = state.pads[padId];
  if (!pad) return fail(null, null, `Unknown launch pad: ${padId}`);
  if (pad.status === 'repairing') return fail(pad, null, `${pad.name} is already under repair.`);
  const quote = computePadRepairQuote(pad);
  if (!quote.needed) return fail(pad, quote, `${pad.name} is already at full structural integrity.`);
  if (!Number.isFinite(availableFunds) || availableFunds < quote.costFunds) {
    return fail(pad, quote, `Insufficient funds: repair requires $${quote.costFunds.toLocaleString()}.`);
  }
  const nextPad: LaunchPadGseState = { ...pad, status: 'repairing', daysRemaining: Math.max(pad.daysRemaining, quote.repairDays) };
  return {
    ok: true, state: { ...state, pads: { ...state.pads, [padId]: nextPad } }, pad: nextPad, quote,
    costFunds: quote.costFunds, remainingFunds: availableFunds - quote.costFunds,
    repairDays: quote.repairDays, steelKg: quote.steelKg, concreteKg: quote.concreteKg,
  };
}

/** Advance calendar days across all pads, completing refurbishments and restoring repaired pads to integrity 1.0. */
export function advancePadNetworkDays(state: PadNetworkState, days: number): PadNetworkState {
  if (!Number.isFinite(days) || days < 0) throw new RangeError('Invalid calendar advance');
  if (days === 0) return state;
  const pads: Record<string, LaunchPadGseState> = {};
  for (const [padId, pad] of Object.entries(state.pads)) {
    if (pad.status !== 'refurbishing' && pad.status !== 'repairing') { pads[padId] = pad; continue; }
    const rawRemaining = pad.daysRemaining - days;
    const remaining = rawRemaining <= STEP_EPS ? 0 : rawRemaining;
    pads[padId] = remaining <= 0
      ? { ...pad, status: 'ready', daysRemaining: 0, integrity: pad.status === 'repairing' ? 1.0 : pad.integrity }
      : { ...pad, daysRemaining: remaining };
  }
  return { ...state, day: state.day + days, pads };
}

function parsePadEntry(rawKey: string, raw: unknown, fallback?: LaunchPadGseState): LaunchPadGseState | null {
  if (!isObj(raw)) return fallback ?? null;
  const padId = nonEmptyStr(raw.padId, rawKey);
  if (!padId) return fallback ?? null;
  const flameTrench = pickKey(raw.flameTrench, FLAME_TRENCH_SPECS, fallback?.flameTrench ?? 'concrete-slab');
  const waterDeluge = pickKey(raw.waterDeluge, WATER_DELUGE_SPECS, fallback?.waterDeluge ?? 'none');
  const strongback = pickKey(raw.strongback, STRONGBACK_SPECS, fallback?.strongback ?? 'fixed-rail');
  const surfaceType: PadSurfaceType = raw.surfaceType === 'runway' || raw.surfaceType === 'launch-pad' ? raw.surfaceType : (fallback?.surfaceType ?? 'launch-pad');
  const facilityClass = pickKey(raw.facilityClass, CLASS_RANK, fallback?.facilityClass ?? STRONGBACK_SPECS[strongback].supportedClass);

  let status: PadOperationalStatus = raw.status === 'ready' || raw.status === 'refurbishing'
    || raw.status === 'damaged' || raw.status === 'repairing' ? raw.status : 'ready';
  let integrity = typeof raw.integrity === 'number' && Number.isFinite(raw.integrity) ? clamp(raw.integrity, 0, 1) : (fallback?.integrity ?? 1.0);
  let daysRemaining = typeof raw.daysRemaining === 'number' && Number.isFinite(raw.daysRemaining) && raw.daysRemaining > 0 ? raw.daysRemaining : 0;
  if (status === 'ready' || status === 'damaged') daysRemaining = 0;
  else if (daysRemaining <= 0) { if (status === 'repairing') integrity = 1.0; status = 'ready'; }
  if (status !== 'repairing' && integrity < DAMAGED_INTEGRITY_THRESHOLD) { status = 'damaged'; daysRemaining = 0; }

  return {
    padId, siteId: nonEmptyStr(raw.siteId, fallback?.siteId ?? 'cape'),
    facilityId: nonEmptyStr(raw.facilityId, fallback?.facilityId ?? padId),
    surfaceType, facilityClass, name: nonEmptyStr(raw.name, fallback?.name ?? padId),
    integrity, status, daysRemaining,
    cumulativeLaunches: typeof raw.cumulativeLaunches === 'number' && Number.isFinite(raw.cumulativeLaunches) && raw.cumulativeLaunches > 0 ? Math.floor(raw.cumulativeLaunches) : 0,
    flameTrench, waterDeluge, strongback, maxRatedThrustMN: computePadMaxRatedThrustMN(flameTrench, waterDeluge),
  };
}

/** Backward-compatible JSON migration for persisted PadNetworkState snapshots. */
export function migratePadNetworkState(raw: unknown): PadNetworkState {
  const initial = createInitialPadNetworkState();
  if (!isObj(raw)) return initial;
  const rawPads = isObj(raw.pads) ? raw.pads : {};
  const pads: Record<string, LaunchPadGseState> = {};
  for (const [starterId, starterPad] of Object.entries(initial.pads)) {
    pads[starterId] = parsePadEntry(starterId, rawPads[starterId], starterPad) ?? starterPad;
  }
  for (const [key, value] of Object.entries(rawPads)) {
    if (Object.hasOwn(pads, key)) continue;
    const parsed = parsePadEntry(key, value);
    if (parsed && !Object.hasOwn(pads, parsed.padId)) pads[parsed.padId] = parsed;
  }
  const day = typeof raw.day === 'number' && Number.isFinite(raw.day) && raw.day >= 0 ? raw.day : 0;
  return { schemaVersion: PAD_NETWORK_SCHEMA_VERSION, day, pads };
}

export const serializePadNetworkState = (state: PadNetworkState): string => JSON.stringify(state);
export function deserializePadNetworkState(json: string): PadNetworkState {
  try { return migratePadNetworkState(JSON.parse(json)); } catch { return createInitialPadNetworkState(); }
}
