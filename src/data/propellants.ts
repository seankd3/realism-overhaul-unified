import type { LiquidPropellantId } from '../contracts/engine.ts';
export type { LiquidPropellantId } from '../contracts/engine.ts';

// Rounded design points, not equilibrium chemistry across the whole throttle range.
// Reference properties: MIT 16.512 lecture 19, Georgia Tech AE4451 Rocket Propellants,
// Sutton & Biblarz Rocket Propulsion Elements (liquid and composite performance tables).
export interface StoredPropellant {
  readonly name: string;
  readonly densityKgM3: number;
  /** Approximate mid-distillation temperature for petroleum blends. Solids decompose. */
  readonly boilingPointK: number | null;
  /** Scenario assumption for insulated, vented tanks. Not an intrinsic fluid property. */
  readonly boiloffFractionPerDay: number;
}

interface Combustion {
  readonly cStarMS: number;
  readonly combustionTempK: number;
  readonly gamma: number;
}

type Chemistry =
  | (Combustion & {
      readonly kind: 'liquid';
      readonly fuel: StoredPropellant;
      readonly oxidizer: StoredPropellant;
      readonly mixtureRatio: number; // oxidizer mass / fuel mass
    })
  | (Combustion & { readonly kind: 'solid'; readonly grain: StoredPropellant })
  | {
      readonly kind: 'air-breathing';
      readonly fuel: StoredPropellant;
      readonly lowerHeatingValueJKg: number;
      readonly stoichiometricAirFuelRatio: number;
      readonly combustionTempK: number;
    };

const lox = {
  name: 'Liquid oxygen', densityKgM3: 1141, boilingPointK: 90.2, boiloffFractionPerDay: 0.003,
} as const;

export const PROPELLANTS = {
  'alcohol-lox': {
    kind: 'liquid',
    fuel: { name: '75% ethanol', densityKgM3: 860, boilingPointK: 353, boiloffFractionPerDay: 0 },
    oxidizer: lox, mixtureRatio: 1.3, cStarMS: 1640, combustionTempK: 3170, gamma: 1.21,
  },
  kerolox: {
    kind: 'liquid',
    fuel: { name: 'RP-1', densityKgM3: 810, boilingPointK: 483, boiloffFractionPerDay: 0 },
    oxidizer: lox, mixtureRatio: 2.56, cStarMS: 1810, combustionTempK: 3680, gamma: 1.21,
  },
  hypergolic: {
    kind: 'liquid',
    fuel: { name: 'UDMH', densityKgM3: 791, boilingPointK: 336.5, boiloffFractionPerDay: 0 },
    oxidizer: { name: 'NTO', densityKgM3: 1442, boilingPointK: 294.3, boiloffFractionPerDay: 0 },
    mixtureRatio: 2.6, cStarMS: 1730, combustionTempK: 3400, gamma: 1.22,
  },
  hydrolox: {
    kind: 'liquid',
    fuel: { name: 'Liquid hydrogen', densityKgM3: 70.8, boilingPointK: 20.3, boiloffFractionPerDay: 0.02 },
    oxidizer: lox, mixtureRatio: 6, cStarMS: 2320, combustionTempK: 3550, gamma: 1.20,
  },
  methalox: {
    kind: 'liquid',
    fuel: { name: 'Liquid methane', densityKgM3: 423, boilingPointK: 111.7, boiloffFractionPerDay: 0.005 },
    oxidizer: lox, mixtureRatio: 3.5, cStarMS: 1840, combustionTempK: 3570, gamma: 1.20,
  },
  'composite-solid': {
    kind: 'solid',
    grain: { name: 'AP/Al/HTPB', densityKgM3: 1780, boilingPointK: null, boiloffFractionPerDay: 0 },
    cStarMS: 1550, combustionTempK: 3350, gamma: 1.19,
  },
  'jet-a': {
    kind: 'air-breathing',
    fuel: { name: 'Jet A', densityKgM3: 805, boilingPointK: 500, boiloffFractionPerDay: 0 },
    lowerHeatingValueJKg: 43_000_000, stoichiometricAirFuelRatio: 14.7, combustionTempK: 2300,
  },
} as const satisfies Record<string, Chemistry> & Record<LiquidPropellantId, Extract<Chemistry, { kind: 'liquid' }>>;

export type PropellantId = keyof typeof PROPELLANTS;
