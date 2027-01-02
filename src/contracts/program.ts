import type { SiteId } from './world.ts';

export type TechDisciplineId =
  | 'propulsion'
  | 'materials'
  | 'aerothermodynamics'
  | 'avionics'
  | 'spacecraft-systems'
  | 'structures';

export type CertifiedComponentKind = 'engine' | 'pod' | 'bus' | 'airframe';

export interface CertifiedComponent {
  readonly id: string;
  readonly kind: CertifiedComponentKind;
  readonly name: string;
  readonly revision: number;
  readonly certifiedEpochSec: number;
  readonly reliabilityRating: number;
  readonly unitCost: number;
}

export interface SiteFacilityPlacement {
  readonly id: string;
  readonly type: string;
  readonly xM: number;
  readonly zM: number;
  readonly headingDeg: number;
}

export interface SiteLayout {
  readonly siteId: SiteId;
  readonly name: string;
  readonly latDeg: number;
  readonly lonDeg: number;
  readonly facilities: readonly SiteFacilityPlacement[];
  readonly propellantStorageKg: Readonly<Record<string, number>>;
}

export interface CertifiedRoute {
  readonly id: string;
  readonly name: string;
  readonly originSiteId: SiteId;
  readonly destinationSiteId: SiteId;
  readonly craftBlueprintId: string;
  readonly maxPayloadKg: number;
  readonly fuelBurnKg: number;
  readonly flightDurationSec: number;
  readonly certifiedEpochSec: number;
}

export interface IProgramState {
  readonly agencyName: string;
  readonly funds: number;
  readonly epochSec: number;
  readonly masteryLevels: Readonly<Record<TechDisciplineId, number>>;
  readonly sciencePoints: number;
  readonly certifiedComponents: readonly CertifiedComponent[];
  readonly siteLayouts: readonly SiteLayout[];
  readonly certifiedRoutes: readonly CertifiedRoute[];
}
