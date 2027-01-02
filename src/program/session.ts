import type { EngineDesign } from '../contracts/engine.ts';
import type { VesselBlueprint } from '../contracts/hardware.ts';
import type { CertifiedComponent, TechDisciplineId } from '../contracts/program.ts';
import type {
  CertifiedEngineEntry, CustomCraftEntry, FlightDebriefSummary, GameSessionSnapshot, SavedComponentEntry,
} from '../contracts/session.ts';
import { SOUNDING_0, XPLANE_0 } from '../data/craft.ts';
import { getFrontierAirfield } from '../data/frontierNetwork.ts';
import { DISCIPLINES, type ProgramCapabilities } from '../data/tech.ts';
import { analyzeEngine, designKey } from './engineArchitect.ts';
import { assignCrewToMission, type HeritageState, type RetireCraftInput } from './crew.ts';
import {
  createInitialProgramState, investigateAnomaly, masteryPoints, resolveCapabilities,
  type Anomaly, type ProgramState, type StaticFireRecord,
} from './progression.ts';
import { migrateKnowledgeState, type KnowledgeState } from './simFidelity.ts';
import {
  advanceSpaceport, createStarterCapeSpaceport, facilityCostFunds, placeFacility, purchasePropellant,
  type Facility, type GroundFluid, type SpaceportState,
} from './spaceport.ts';
import {
  applySlice2FlightUpdates, createInitialHeritageState, createInitialKnowledgeState,
  DAY_SEC, engineDesignToSpec, formatDate, isObj, isValidSpaceportState, masteryDelta,
  migrateContractState, migrateHeritageState, migrateSavedComponents, normalizeSavedComponent,
  SCHEMA_VERSION, STARTER_ENGINES, unlockedTechIdsFor,
  type FlightDebriefInput, type TechUnlockResult, type TestStandOutcome, type TestStandRunResult,
} from './sessionState.ts';
import { getAvailableContracts } from './payloads.ts';
import type { WorkbenchDesign } from '../contracts/workbench.ts';
import {
  createInitialFrontierState, type AircraftPerformanceSpec, type AutomatedSortieResult,
  type FrontierFlightReport, type FrontierNetworkState, type ProveFrontierRouteResult,
} from './frontierAviation.ts';
import type { EngineMaturity, HardwareFaultId } from './hardwareFaults.ts';
import {
  applyFrontierProve, applyFrontierSortie, applyMaturityToAnalysis, applySessionTestStandRun,
  evaluateSessionTechUnlock, fixEngineFault, migrateEngineMaturities, migrateFrontierState,
  parseSessionJson, resolveCraftAircraftSpec, resolveEngineMaturity, seedStarterEngineMaturities,
  storeEngineMaturity, syncCertifiedEnginesForMaturity,
} from './sessionWave6.ts';
import type { ControlCenterLevel, ExplorationFogState, ExplorationWorldId, SatelliteRole } from './explorationFog.ts';
import { applyFrontierFogTrack, type FrontierFogRevealPoint } from './frontierFlight.ts';
import {
  advanceFactoryDays as advanceFactoryStateDays, assignProductionLine, deliverMaterials,
  getFactoryCapabilities, removeProductionLine, setProductionLinePaused,
} from './factoryAndTooling.ts';
import {
  applyControlCenterUpgrade, applyDebriefWave8Updates, applyFactoryToolingUnlock,
  applyRecordManualDocking, applyRecordProvenLaunch, applyRetireActiveCraft, applyRevealExplorationByFlight,
  applySatelliteScanWithFrontier, applyTestStandInstrumentationUpgrade, buildCertifiedEngineEntry,
  createInitialFactoryState, createInitialWave8State, evaluateDebriefProgramState, getProvenLaunchFamilyCount,
  migrateFactoryState, migrateWave8State, syncWeatherStationsWithFrontier,
  type AdvanceFactoryResult, type AssignProductionLineInput, type ControlCenterUpgradeResult,
  type FactoryState, type FactoryToolingId, type FactoryUpgradeResult, type MaterialRecipe,
  type TestStandInstrumentLevel, type Wave8SessionState,
} from './sessionWave8.ts';
import { advanceFleetDays, type FleetContinuityState, type RetrievalAssetKind } from './fleetContinuity.ts';
import {
  advancePadNetworkDays, syncPadNetworkWithSpaceport,
  type PadNetworkState, type PadRepairStartResult, type PadUpgradeKind, type PadUpgradeResult, type PadUpgradeTierMap,
} from './padInfrastructure.ts';
import {
  applyDebriefWave11Updates, applyDispatchFleetRetrieval, applyRetireFleetVehicle, applyRolloutFleetVehicle,
  applySessionPadRepair, applySessionPadUpgrade, createInitialWave11State, migrateWave11State, summarizeFleetPadReadiness,
  type FleetRetireResult, type FleetRetrievalResult, type FleetRolloutResult,
} from './sessionWave11.ts';

export {
  engineDesignToSpec, STARTER_ENGINES,
  type FlightDebriefInput, type StarterEnginePreset, type TechUnlockResult, type TestStandOutcome, type TestStandRunResult,
} from './sessionState.ts';
export type { ControlCenterUpgradeResult } from './sessionWave8.ts';
export type { FleetRetireResult, FleetRetrievalResult, FleetRolloutResult } from './sessionWave11.ts';

export class GameSession {
  private programState: ProgramState;
  private certifiedEngines: CertifiedEngineEntry[];
  private savedCraft: CustomCraftEntry[];
  private activeCraftId = 'xplane-0';
  private lastDebrief: FlightDebriefSummary | null = null;
  private achievedMilestones = new Set<string>();
  private flightCount = 0;
  private spaceport: SpaceportState = createStarterCapeSpaceport();
  private knowledge: KnowledgeState = createInitialKnowledgeState();
  private heritage: HeritageState = createInitialHeritageState();
  private savedComponents: SavedComponentEntry[] = [];
  private activeContractId: string | null = null;
  private completedContractIds: string[] = [];
  private frontier: FrontierNetworkState = createInitialFrontierState();
  private engineMaturities: Record<string, EngineMaturity> = {};
  private wave8: Wave8SessionState = createInitialWave8State();
  private factory: FactoryState = createInitialFactoryState();
  private fleet: FleetContinuityState;
  private pads: PadNetworkState;

  constructor(agencyName = 'Karman Aerospace') {
    const wave11 = createInitialWave11State(this.spaceport);
    this.fleet = wave11.fleet; this.pads = wave11.pads;
    this.programState = createInitialProgramState(agencyName);
    this.engineMaturities = seedStarterEngineMaturities();
    this.certifiedEngines = STARTER_ENGINES.map((p) => {
      const analysis = applyMaturityToAnalysis(analyzeEngine(this.programState, p.design), this.getEngineMaturity(p.design));
      return {
        id: p.id, name: p.name, revision: 1, qualification: 'flight-certified', totalTestBurnSec: 60, testRuns: 2,
        design: structuredClone(p.design), analysis, spec: engineDesignToSpec(p.id, p.name, p.design, analysis),
      };
    });
    this.savedCraft = [
      { id: 'xplane-0', name: XPLANE_0.name, mode: 'hangar', blueprint: structuredClone({ ...XPLANE_0, customId: 'xplane-0' } as VesselBlueprint) },
      { id: 'sounding-0', name: SOUNDING_0.name, mode: 'vab', blueprint: structuredClone({ ...SOUNDING_0, customId: 'sounding-0' } as VesselBlueprint) },
    ];
  }

  private advanceDays(days: number): AdvanceFactoryResult {
    if (!Number.isFinite(days) || days < 0) throw new RangeError('Invalid calendar advance');
    this.programState = { ...this.programState, epochSec: this.programState.epochSec + days * DAY_SEC };
    this.spaceport = advanceSpaceport(this.spaceport, days);
    const out = advanceFactoryStateDays(this.factory, days);
    this.factory = out.state;
    this.fleet = advanceFleetDays(this.fleet, days);
    this.pads = syncPadNetworkWithSpaceport(advancePadNetworkDays(this.pads, days), this.spaceport);
    return out;
  }
  getProgramState(): ProgramState { return this.programState; }
  getCapabilities(): ProgramCapabilities {
    const base = resolveCapabilities(this.programState);
    const tankFactor = getFactoryCapabilities(this.factory).tankDryMassFactor;
    return tankFactor === 1 ? base
      : { ...base, tankDryMassMultiplier: Math.round(base.tankDryMassMultiplier * tankFactor * 10_000) / 10_000 };
  }
  getQualifiedSeconds(design: EngineDesign): number { return this.programState.qualifiedSeconds[designKey(design)] ?? 0; }
  getSpaceport(): SpaceportState { return structuredClone(this.spaceport); }
  getKnowledge(): KnowledgeState { return structuredClone(this.knowledge); }
  getHeritage(): HeritageState { return structuredClone(this.heritage); }
  getSavedComponents(): readonly SavedComponentEntry[] { return structuredClone(this.savedComponents); }
  getActiveContractId(): string | null { return this.activeContractId; }
  getCompletedContractIds(): readonly string[] { return [...this.completedContractIds]; }
  getFrontier(): FrontierNetworkState { return structuredClone(this.frontier); }
  getExploration(): ExplorationFogState { return structuredClone(this.wave8.exploration); }
  getFactory(): FactoryState { return structuredClone(this.factory); }
  getProvenLaunchCount(familyId: string): number { return getProvenLaunchFamilyCount(this.wave8.provenLaunchFamilies, familyId); }
  getProvenManualDockings(): number { return this.wave8.provenManualDockings; }
  getFleet(): FleetContinuityState { return structuredClone(this.fleet); }
  getPads(): PadNetworkState { return structuredClone(this.pads); }

  rolloutFleetVehicle(serialId: string, padId: string): FleetRolloutResult {
    const out = applyRolloutFleetVehicle(this.fleet, this.pads, serialId, padId); this.fleet = out.fleet; return out.result;
  }
  dispatchFleetRetrieval(serialId: string, assetKind: RetrievalAssetKind, automated = false): FleetRetrievalResult {
    const out = applyDispatchFleetRetrieval(this.fleet, this.programState, serialId, assetKind, automated);
    this.fleet = out.fleet; this.programState = out.programState; return out.result;
  }
  retireFleetVehicle(serialId: string): FleetRetireResult {
    const out = applyRetireFleetVehicle(this.fleet, this.heritage, serialId, formatDate(this.programState.epochSec));
    this.fleet = out.fleet; this.heritage = out.heritage; return out.result;
  }
  upgradePadGse<K extends PadUpgradeKind>(padId: string, upgradeKind: K, targetTier: PadUpgradeTierMap[K]): PadUpgradeResult {
    const out = applySessionPadUpgrade(this.pads, this.programState, padId, upgradeKind, targetTier);
    this.pads = out.pads; this.programState = out.programState; return out.result;
  }
  repairPad(padId: string): PadRepairStartResult {
    const out = applySessionPadRepair(this.pads, this.programState, padId);
    this.pads = out.pads; this.programState = out.programState; return out.result;
  }

  unlockFactoryTooling(toolingId: FactoryToolingId): FactoryUpgradeResult {
    const out = applyFactoryToolingUnlock(this.factory, this.programState, toolingId);
    this.factory = out.factory; this.programState = out.programState; return structuredClone(out.result);
  }
  upgradeTestStandInstrumentation(targetLevel: TestStandInstrumentLevel): FactoryUpgradeResult {
    const out = applyTestStandInstrumentationUpgrade(this.factory, this.programState, targetLevel);
    this.factory = out.factory; this.programState = out.programState; return structuredClone(out.result);
  }
  deliverFactoryMaterials(delivery: MaterialRecipe): FactoryState { this.factory = deliverMaterials(this.factory, delivery); return this.getFactory(); }
  assignFactoryProductionLine(input: AssignProductionLineInput): FactoryState { this.factory = assignProductionLine(this.factory, input); return this.getFactory(); }
  setFactoryProductionLinePaused(lineId: string, paused: boolean): FactoryState { this.factory = setProductionLinePaused(this.factory, lineId, paused); return this.getFactory(); }
  removeFactoryProductionLine(lineId: string): FactoryState { this.factory = removeProductionLine(this.factory, lineId); return this.getFactory(); }
  advanceFactoryDays(days: number): AdvanceFactoryResult { return structuredClone(this.advanceDays(days)); }

  upgradeControlCenter(targetLevel: ControlCenterLevel): ControlCenterUpgradeResult {
    const out = applyControlCenterUpgrade(this.wave8, this.programState, targetLevel);
    this.wave8 = out.wave8; this.programState = out.programState; return out.result;
  }
  revealExplorationByFlight(worldId: ExplorationWorldId, latDeg: number, lonDeg: number, radiusKm: number): ExplorationFogState { this.wave8 = applyRevealExplorationByFlight(this.wave8, worldId, latDeg, lonDeg, radiusKm); return this.getExploration(); }
  revealFrontierFogTrack(track: readonly FrontierFogRevealPoint[]): ExplorationFogState { this.wave8 = { ...this.wave8, exploration: applyFrontierFogTrack(this.wave8.exploration, track) }; return this.getExploration(); }
  recordSatelliteScan(worldId: ExplorationWorldId, inclinationDeg: number, swathWidthKm: number, role: SatelliteRole): ExplorationFogState { this.wave8 = applySatelliteScanWithFrontier(this.wave8, this.frontier, worldId, inclinationDeg, swathWidthKm, role); return this.getExploration(); }
  recordProvenLaunch(familyId: string): number { const out = applyRecordProvenLaunch(this.wave8, familyId); this.wave8 = out.wave8; return out.count; }
  recordManualDocking(): number { const out = applyRecordManualDocking(this.wave8); this.wave8 = out.wave8; return out.count; }

  proveFrontierRoute(report: FrontierFlightReport, aircraftSpec?: AircraftPerformanceSpec): ProveFrontierRouteResult {
    const spec = aircraftSpec ?? resolveCraftAircraftSpec(this.savedCraft, report.aircraftBlueprintId);
    const out = applyFrontierProve(this.frontier, this.programState, report, spec);
    this.frontier = out.frontier; this.programState = out.programState;
    this.wave8 = { ...this.wave8, exploration: syncWeatherStationsWithFrontier(this.wave8.exploration, this.frontier) };
    if (out.result.qualified) {
      for (const f of [getFrontierAirfield(report.originId), getFrontierAirfield(report.destinationId)]) this.wave8 = applyRevealExplorationByFlight(this.wave8, 'aurelia', f.latDeg, f.lonDeg, 90);
    }
    if (out.advanceDays > 0) this.advanceDays(out.advanceDays);
    return out.result;
  }

  dispatchFrontierSortie(routeId: string, payloadKg: number): AutomatedSortieResult {
    const out = applyFrontierSortie(this.frontier, this.programState, routeId, payloadKg);
    this.frontier = out.frontier; this.programState = out.programState;
    this.wave8 = { ...this.wave8, exploration: syncWeatherStationsWithFrontier(this.wave8.exploration, this.frontier) };
    if (out.advanceDays > 0) this.advanceDays(out.advanceDays);
    return out.result;
  }

  getEngineMaturity(design: EngineDesign): EngineMaturity { return resolveEngineMaturity(this.engineMaturities, design); }
  setEngineMaturity(maturity: EngineMaturity): EngineMaturity {
    const stored = storeEngineMaturity(this.engineMaturities, maturity);
    syncCertifiedEnginesForMaturity(this.certifiedEngines, this.programState, stored);
    return stored;
  }
  applyEngineFaultFix(design: EngineDesign, faultId: HardwareFaultId): EngineMaturity {
    const updated = fixEngineFault(this.engineMaturities, design, faultId);
    syncCertifiedEnginesForMaturity(this.certifiedEngines, this.programState, updated);
    return updated;
  }

  acceptContract(contractId: string): boolean {
    if (this.completedContractIds.includes(contractId)) return false;
    const available = getAvailableContracts(this.programState.sciencePoints, unlockedTechIdsFor(this.programState));
    if (!available.some((c) => c.id === contractId)) return false;
    this.activeContractId = contractId; return true;
  }
  clearActiveContract(): void { this.activeContractId = null; }

  getSnapshot(): GameSessionSnapshot {
    const unlockedTechIds = unlockedTechIdsFor(this.programState);
    const points = Object.fromEntries(DISCIPLINES.map((d) => [d, masteryPoints(this.programState, d)])) as Record<TechDisciplineId, number>;
    return {
      agencyName: this.programState.agencyName, calendarDate: formatDate(this.programState.epochSec),
      funds: this.programState.funds, prestige: this.programState.sciencePoints, unlockedTechIds, masteryPoints: points,
      certifiedEngines: structuredClone(this.certifiedEngines), savedCraft: structuredClone(this.savedCraft),
      activeCraftId: this.activeCraftId, lastDebrief: this.lastDebrief ? structuredClone(this.lastDebrief) : null,
      activeContractId: this.activeContractId, completedContractIds: [...this.completedContractIds],
      fleetReadiness: summarizeFleetPadReadiness(this.fleet, this.pads),
    };
  }

  updateSpaceport(site: SpaceportState): SpaceportState {
    if (!isValidSpaceportState(site)) throw new RangeError('Invalid spaceport state');
    this.spaceport = structuredClone(site); this.pads = syncPadNetworkWithSpaceport(this.pads, this.spaceport);
    return this.getSpaceport();
  }
  private spaceportCommandResult() { return { site: this.getSpaceport(), funds: this.programState.funds, calendarDate: formatDate(this.programState.epochSec) }; }
  buildSpaceportFacility(facility: Facility, costFunds?: number): { site: SpaceportState; funds: number; calendarDate: string } {
    const cost = costFunds ?? facilityCostFunds(facility.type, 'class' in facility ? facility.class : undefined);
    if (!Number.isFinite(cost) || cost < 0) throw new RangeError('Invalid facility cost');
    if (this.programState.funds < cost) throw new RangeError(`Insufficient funds: requires $${cost.toLocaleString()}`);
    this.spaceport = placeFacility(this.spaceport, facility); this.pads = syncPadNetworkWithSpaceport(this.pads, this.spaceport);
    this.programState = { ...this.programState, funds: this.programState.funds - cost };
    return this.spaceportCommandResult();
  }
  buySpaceportPropellant(farmId: string, fluid: GroundFluid, kg: number) {
    const purchased = purchasePropellant(this.spaceport, farmId, fluid, kg, this.programState.funds);
    this.spaceport = purchased.site; this.programState = { ...this.programState, funds: purchased.funds };
    return this.spaceportCommandResult();
  }
  waitDays(days: number) { this.advanceDays(days); return this.spaceportCommandResult(); }
  assignCrew(crewIds: readonly string[]): HeritageState { this.heritage = assignCrewToMission(this.heritage, crewIds); return this.getHeritage(); }

  retireActiveCraft(overrides: Partial<RetireCraftInput> = {}): HeritageState {
    this.heritage = applyRetireActiveCraft(
      this.heritage, this.getActiveCraft(), this.lastDebrief, formatDate(this.programState.epochSec), overrides,
    );
    return this.getHeritage();
  }

  saveComponent(entry: { readonly id?: string; readonly name: string; readonly design: WorkbenchDesign }): SavedComponentEntry {
    const saved = normalizeSavedComponent(entry);
    const idx = this.savedComponents.findIndex((c) => c.id === saved.id);
    if (idx >= 0) this.savedComponents[idx] = saved; else this.savedComponents.push(saved);
    return structuredClone(saved);
  }
  recordTestStandRun(
    name: string, design: EngineDesign, burnSec: number, outcome: TestStandOutcome,
    anomalyCause?: string, failureKind?: NonNullable<StaticFireRecord['failure']>,
  ): TestStandRunResult {
    const out = applySessionTestStandRun(this.programState, name, design, burnSec, outcome, anomalyCause, failureKind);
    this.programState = out.programState;
    if (out.advanceDays > 0) this.advanceDays(out.advanceDays);
    return out.result;
  }

  certifyEngine(name: string, design: EngineDesign, totalBurnSec: number, testRuns: number): CertifiedEngineEntry {
    const { entry, idx } = buildCertifiedEngineEntry(
      this.certifiedEngines, this.programState, this.getEngineMaturity(design), name, design, totalBurnSec, testRuns,
    );
    if (idx >= 0) this.certifiedEngines[idx] = entry;
    else this.certifiedEngines.push(entry);
    this.advanceDays(3);
    const comp: CertifiedComponent = {
      id: entry.id, kind: 'engine', name: entry.name, revision: entry.revision,
      certifiedEpochSec: this.programState.epochSec,
      reliabilityRating: entry.analysis.startupReliability * entry.analysis.burnReliability120S,
      unitCost: Math.round(15_000 + entry.analysis.dryMassKg * 120),
    };
    this.programState = { ...this.programState, certifiedComponents: [...this.programState.certifiedComponents.filter((c) => c.id !== entry.id), comp] };
    return structuredClone(entry);
  }

  saveCraft(entry: CustomCraftEntry): CustomCraftEntry {
    if (!entry.id.trim() || !entry.name.trim()) throw new RangeError('Craft id and name are required');
    const saved = structuredClone(entry);
    const idx = this.savedCraft.findIndex((c) => c.id === saved.id);
    if (idx >= 0) this.savedCraft[idx] = saved; else this.savedCraft.push(saved);
    return structuredClone(saved);
  }
  setActiveCraft(id: string): CustomCraftEntry {
    const found = this.savedCraft.find((c) => c.id === id);
    if (!found) throw new RangeError(`Unknown craft id: ${id}`);
    this.activeCraftId = found.id; return structuredClone(found);
  }
  getActiveCraft(): CustomCraftEntry {
    return structuredClone(this.savedCraft.find((c) => c.id === this.activeCraftId) ?? this.savedCraft[0]!);
  }

  recordFlightDebrief(input: FlightDebriefInput): FlightDebriefSummary {
    const before = this.programState;
    const evalOut = evaluateDebriefProgramState(before, this.achievedMilestones, this.activeContractId, this.completedContractIds, input);
    this.activeContractId = evalOut.contractOutcome.activeContractId;
    this.completedContractIds = evalOut.contractOutcome.completedContractIds;
    this.programState = evalOut.programState;
    const safeDurationSec = Number.isFinite(input.durationSec) ? Math.max(0, input.durationSec) : 0;
    this.advanceDays(Math.max(2, Math.ceil(safeDurationSec / DAY_SEC)));
    this.flightCount += 1;
    const slice2 = applySlice2FlightUpdates(
      this.knowledge, this.heritage, input, evalOut.milestonesHit, formatDate(this.programState.epochSec),
    );
    this.knowledge = slice2.knowledge; this.heritage = slice2.heritage;
    this.wave8 = applyDebriefWave8Updates(this.wave8, input);
    const wave11Debrief = applyDebriefWave11Updates(this.fleet, this.pads, input, this.programState.epochSec, this.savedCraft);
    this.fleet = wave11Debrief.fleet; this.pads = wave11Debrief.pads;
    this.lastDebrief = {
      id: `flight-${this.flightCount}`, craftName: input.craftName, siteId: input.siteId,
      durationSec: input.durationSec, peakAltitudeM: input.peakAltitudeM, peakMach: input.peakMach,
      peakDynamicPressurePa: input.peakDynamicPressurePa, peakGLoad: input.peakGLoad,
      milestonesHit: evalOut.milestonesHit, anomalyCause: input.anomalyCause?.trim() || null,
      masteryGained: masteryDelta(before, this.programState),
      prestigeGained: this.programState.sciencePoints - before.sciencePoints, fundsDelta: evalOut.fundsDelta,
      ...(evalOut.contractOutcome.delivery ? { payloadDelivery: evalOut.contractOutcome.delivery } : {}),
    };
    return structuredClone(this.lastDebrief);
  }

  unlockTech(nodeId: string): TechUnlockResult {
    const out = evaluateSessionTechUnlock(this.programState, nodeId); this.programState = out.programState;
    if (out.advanceDays > 0) this.advanceDays(out.advanceDays);
    return out.result;
  }
  investigatePendingAnomaly(anomaly: Anomaly): boolean {
    const next = investigateAnomaly(this.programState, anomaly);
    if (next === this.programState) return false;
    this.programState = next; return true;
  }

  toJSON(): string {
    return JSON.stringify({
      version: SCHEMA_VERSION, programState: this.programState, certifiedEngines: this.certifiedEngines,
      savedCraft: this.savedCraft, activeCraftId: this.activeCraftId, lastDebrief: this.lastDebrief,
      achievedMilestones: [...this.achievedMilestones], flightCount: this.flightCount,
      spaceport: this.spaceport, knowledge: this.knowledge, heritage: this.heritage, savedComponents: this.savedComponents,
      activeContractId: this.activeContractId, completedContractIds: this.completedContractIds,
      frontier: this.frontier, engineMaturities: this.engineMaturities, exploration: this.wave8.exploration,
      provenLaunchFamilies: this.wave8.provenLaunchFamilies, provenManualDockings: this.wave8.provenManualDockings,
      factory: this.factory, fleet: this.fleet, pads: this.pads,
    });
  }

  static fromJSON(json: string): GameSession {
    const parsed = parseSessionJson(json);
    if (!parsed) return new GameSession();
    const { raw: p, programState, certifiedEngines, savedCraft } = parsed;
    const s = new GameSession(programState.agencyName);
    s.programState = programState; s.certifiedEngines = certifiedEngines; s.savedCraft = savedCraft;
    const rawActive = typeof p.activeCraftId === 'string' ? p.activeCraftId : '';
    s.activeCraftId = s.savedCraft.some((c) => c.id === rawActive) ? rawActive : s.savedCraft[0]!.id;
    s.lastDebrief = isObj(p.lastDebrief) && typeof p.lastDebrief.id === 'string' ? structuredClone(p.lastDebrief as unknown as FlightDebriefSummary) : null;
    s.achievedMilestones = new Set(Array.isArray(p.achievedMilestones) ? p.achievedMilestones.filter((m): m is string => typeof m === 'string') : []);
    s.flightCount = typeof p.flightCount === 'number' && Number.isInteger(p.flightCount) && p.flightCount >= 0 ? p.flightCount : 0;
    s.spaceport = isValidSpaceportState(p.spaceport) ? structuredClone(p.spaceport) : createStarterCapeSpaceport();
    s.knowledge = migrateKnowledgeState(p.knowledge); s.heritage = migrateHeritageState(p.heritage);
    s.savedComponents = migrateSavedComponents(p.savedComponents);
    const contracts = migrateContractState(p.activeContractId, p.completedContractIds);
    s.activeContractId = contracts.activeContractId; s.completedContractIds = contracts.completedContractIds;
    s.frontier = migrateFrontierState(p.frontier);
    s.engineMaturities = { ...seedStarterEngineMaturities(), ...migrateEngineMaturities(p.engineMaturities) };
    s.wave8 = migrateWave8State(p, s.frontier);
    s.factory = migrateFactoryState(p.factory);
    const wave11 = migrateWave11State(p, s.spaceport); s.fleet = wave11.fleet; s.pads = wave11.pads;
    return s;
  }
}
