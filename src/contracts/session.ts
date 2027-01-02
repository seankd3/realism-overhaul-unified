import type { EngineAnalysis, EngineDesign } from './engine.ts';
import type { EngineSpec, VesselBlueprint } from './hardware.ts';
import type { TechDisciplineId } from './program.ts';
import type { SiteId } from './world.ts';
import type { WorkbenchDesign } from './workbench.ts';

export type EngineQualification = 'prototype' | 'flight-certified' | 'crew-rated';

export interface CertifiedEngineEntry {
  readonly id: string;
  readonly name: string;
  readonly revision: number;
  readonly qualification: EngineQualification;
  readonly totalTestBurnSec: number;
  readonly testRuns: number;
  readonly design: EngineDesign;
  readonly analysis: EngineAnalysis;
  readonly spec: EngineSpec;
}

export interface PayloadDeliverySummary {
  readonly contractId: string;
  readonly contractName: string;
  readonly status: 'delivered' | 'partial' | 'failed';
  readonly payoutFunds: number;
  readonly prestigeDelta: number;
  readonly reason: string;
}

export interface FlightDebriefSummary {
  readonly id: string;
  readonly craftName: string;
  readonly siteId: SiteId;
  readonly durationSec: number;
  readonly peakAltitudeM: number;
  readonly peakMach: number;
  readonly peakDynamicPressurePa: number;
  readonly peakGLoad: number;
  readonly milestonesHit: readonly string[];
  readonly anomalyCause: string | null;
  readonly masteryGained: Readonly<Partial<Record<TechDisciplineId, number>>>;
  readonly prestigeGained: number;
  readonly fundsDelta: number;
  readonly payloadDelivery?: PayloadDeliverySummary | null;
}

export interface CustomCraftEntry {
  readonly id: string;
  readonly name: string;
  readonly mode: 'hangar' | 'vab';
  readonly blueprint: VesselBlueprint;
}

export interface SavedComponentEntry {
  readonly id: string;
  readonly name: string;
  readonly design: WorkbenchDesign;
}

export interface FleetPadReadinessSummary {
  readonly readyVehicles: number;
  readonly activeVehicles: number;
  readonly minPadIntegrityPct: number;
  readonly damagedPads: number;
}

export interface GameSessionSnapshot {
  readonly agencyName: string;
  readonly calendarDate: string;
  readonly funds: number;
  readonly prestige: number;
  readonly unlockedTechIds: readonly string[];
  readonly masteryPoints: Readonly<Record<TechDisciplineId, number>>;
  readonly certifiedEngines: readonly CertifiedEngineEntry[];
  readonly savedCraft: readonly CustomCraftEntry[];
  readonly activeCraftId: string;
  readonly lastDebrief: FlightDebriefSummary | null;
  readonly activeContractId?: string | null;
  readonly completedContractIds?: readonly string[];
  readonly fleetReadiness?: FleetPadReadinessSummary;
}
