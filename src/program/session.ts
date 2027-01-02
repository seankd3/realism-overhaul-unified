import type { EngineDesign } from '../contracts/engine.ts';
import type { VesselBlueprint } from '../contracts/hardware.ts';
import type { CertifiedComponent, TechDisciplineId } from '../contracts/program.ts';
import type {
  CertifiedEngineEntry, CustomCraftEntry, FlightDebriefSummary, GameSessionSnapshot, SavedComponentEntry,
} from '../contracts/session.ts';
import { SOUNDING_0, XPLANE_0 } from '../data/craft.ts';
import { DISCIPLINES, TECH_TREE, type ProgramCapabilities } from '../data/tech.ts';
import { analyzeEngine, designKey, runStaticFire } from './engineArchitect.ts';
import { assignCrewToMission, retireCraftToHall, type HeritageState, type RetireCraftInput } from './crew.ts';
import {
  createInitialProgramState, investigateAnomaly, masteryPoints, recordDiscovery, recordFlight,
  recordStaticFire, research, resolveCapabilities, scientificDiscovery,
  type Anomaly, type ProgramState, type StaticFireRecord,
} from './progression.ts';
import type { KnowledgeState } from './simFidelity.ts';
import { migrateKnowledgeState } from './simFidelity.ts';
import {
  advanceSpaceport, createStarterCapeSpaceport, facilityCostFunds, placeFacility, purchasePropellant,
  type Facility, type GroundFluid, type SpaceportState,
} from './spaceport.ts';
import {
  applySlice2FlightUpdates, assertRunnable, classifyAnomaly,
  createInitialHeritageState, createInitialKnowledgeState,
  DAY_SEC, engineDesignToSpec, evaluateContractForDebrief, formatDate, isAirborneSample, isObj,
  isValidProgramState, isValidSpaceportState, LAB_COST, MILESTONES, masteryDelta,
  migrateContractState, migrateHeritageState, migrateSavedComponents, normalizeSavedComponent,
  parseTechTarget, qualificationFor, SCHEMA_VERSION, slugify, STARTER_ENGINES,
  hitAtmoMach, unlockedTechIdsFor,
  type FlightDebriefInput, type TechUnlockResult, type TestStandOutcome, type TestStandRunResult,
} from './sessionState.ts';
import { getAvailableContracts } from './payloads.ts';
import type { WorkbenchDesign } from '../contracts/workbench.ts';

export {
  engineDesignToSpec, STARTER_ENGINES,
  type FlightDebriefInput, type StarterEnginePreset, type TechUnlockResult,
  type TestStandOutcome, type TestStandRunResult,
} from './sessionState.ts';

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

  constructor(agencyName = 'Karman Aerospace') {
    this.programState = createInitialProgramState(agencyName);
    this.certifiedEngines = STARTER_ENGINES.map((p) => {
      const analysis = analyzeEngine(this.programState, p.design);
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

  private advanceDays(days: number): void {
    if (!Number.isFinite(days) || days < 0) throw new RangeError('Invalid calendar advance');
    this.programState = { ...this.programState, epochSec: this.programState.epochSec + days * DAY_SEC };
    this.spaceport = advanceSpaceport(this.spaceport, days);
  }
  getProgramState(): ProgramState { return this.programState; }
  getCapabilities(): ProgramCapabilities { return resolveCapabilities(this.programState); }
  getQualifiedSeconds(design: EngineDesign): number { return this.programState.qualifiedSeconds[designKey(design)] ?? 0; }
  getSpaceport(): SpaceportState { return structuredClone(this.spaceport); }
  getKnowledge(): KnowledgeState { return structuredClone(this.knowledge); }
  getHeritage(): HeritageState { return structuredClone(this.heritage); }
  getSavedComponents(): readonly SavedComponentEntry[] { return structuredClone(this.savedComponents); }
  getActiveContractId(): string | null { return this.activeContractId; }
  getCompletedContractIds(): readonly string[] { return [...this.completedContractIds]; }

  acceptContract(contractId: string): boolean {
    if (this.completedContractIds.includes(contractId)) return false;
    const unlockedTechIds = unlockedTechIdsFor(this.programState);
    const available = getAvailableContracts(this.programState.sciencePoints, unlockedTechIds);
    if (!available.some((c) => c.id === contractId)) return false;
    this.activeContractId = contractId;
    return true;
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
    };
  }

  updateSpaceport(site: SpaceportState): SpaceportState {
    if (!isValidSpaceportState(site)) throw new RangeError('Invalid spaceport state');
    this.spaceport = structuredClone(site);
    return this.getSpaceport();
  }

  private spaceportCommandResult() {
    return { site: this.getSpaceport(), funds: this.programState.funds, calendarDate: formatDate(this.programState.epochSec) };
  }

  buildSpaceportFacility(facility: Facility, costFunds?: number): { site: SpaceportState; funds: number; calendarDate: string } {
    const cost = costFunds ?? facilityCostFunds(facility.type, 'class' in facility ? facility.class : undefined);
    if (!Number.isFinite(cost) || cost < 0) throw new RangeError('Invalid facility cost');
    if (this.programState.funds < cost) throw new RangeError(`Insufficient funds: requires $${cost.toLocaleString()}`);
    this.spaceport = placeFacility(this.spaceport, facility);
    this.programState = { ...this.programState, funds: this.programState.funds - cost };
    return this.spaceportCommandResult();
  }

  buySpaceportPropellant(farmId: string, fluid: GroundFluid, kg: number) {
    const purchased = purchasePropellant(this.spaceport, farmId, fluid, kg, this.programState.funds);
    this.spaceport = purchased.site;
    this.programState = { ...this.programState, funds: purchased.funds };
    return this.spaceportCommandResult();
  }

  waitDays(days: number) {
    this.advanceDays(days);
    return this.spaceportCommandResult();
  }

  assignCrew(crewIds: readonly string[]): HeritageState {
    this.heritage = assignCrewToMission(this.heritage, crewIds);
    return this.getHeritage();
  }

  retireActiveCraft(overrides: Partial<RetireCraftInput> = {}): HeritageState {
    const craft = this.getActiveCraft();
    const debrief = this.lastDebrief;
    const assigned = this.heritage.roster.filter((a) => this.heritage.assignedCrewIds.includes(a.id));
    this.heritage = retireCraftToHall(this.heritage, {
      craftName: overrides.craftName ?? craft.name,
      missionTitle: overrides.missionTitle ?? debrief?.craftName ?? `${craft.name} Record Flight`,
      retiredDate: overrides.retiredDate ?? formatDate(this.programState.epochSec),
      flights: overrides.flights ?? Math.max(1, assigned[0]?.flights ?? 1),
      peakMach: overrides.peakMach ?? debrief?.peakMach ?? 0,
      peakAltitudeM: overrides.peakAltitudeM ?? debrief?.peakAltitudeM ?? 0,
      scorchLevel01: overrides.scorchLevel01 ?? Math.min(1, (debrief?.peakMach ?? 0) / 5),
      crewNames: overrides.crewNames ?? assigned.map((a) => a.name),
      plaqueNote: overrides.plaqueNote ?? 'Preserved in flight-flown condition.',
      ...(overrides.id ? { id: overrides.id } : {}),
    });
    return this.getHeritage();
  }

  saveComponent(entry: {
    readonly id?: string; readonly name: string; readonly design: WorkbenchDesign;
  }): SavedComponentEntry {
    const saved = normalizeSavedComponent(entry);
    const idx = this.savedComponents.findIndex((c) => c.id === saved.id);
    if (idx >= 0) this.savedComponents[idx] = saved;
    else this.savedComponents.push(saved);
    return structuredClone(saved);
  }

  recordTestStandRun(
    name: string, design: EngineDesign, burnSec: number, outcome: TestStandOutcome,
    anomalyCause?: string, failureKind?: NonNullable<StaticFireRecord['failure']>,
  ): TestStandRunResult {
    if (!Number.isFinite(burnSec) || burnSec < 0) throw new RangeError('Invalid static-fire burn duration');
    if (outcome === 'completed' && burnSec <= 0) throw new RangeError('Completed static-fire requires positive burn duration');
    const before = this.programState;
    const pre = assertRunnable(before, design);
    let next = before;
    let recordedBurnSec = burnSec;
    let anomaly: Anomaly | null = null;
    if (outcome === 'completed' || (outcome === 'aborted' && burnSec > 0)) {
      next = runStaticFire(before, design, { durationSec: burnSec, startupRoll: 0, burnRoll: 0 }).state;
    } else if (outcome === 'aborted') {
      recordedBurnSec = 0;
    } else {
      const fallback: NonNullable<StaticFireRecord['failure']> = burnSec <= 0 ? 'ignition'
        : pre.kind === 'jet' ? (design.kind === 'jet' && design.cycle === 'ramjet' ? 'pressure-loss' : 'turbine')
        : pre.thermalMargin < pre.pressureMargin ? 'burn-through' : 'pressure-loss';
      const raw = failureKind ?? classifyAnomaly(anomalyCause, fallback, design.kind === 'jet');
      const failure: NonNullable<StaticFireRecord['failure']> = raw === 'guidance' || raw === 'recovery' ? fallback : raw;
      anomaly = failure;
      recordedBurnSec = failure === 'ignition' ? 0 : Math.max(0.1, burnSec);
      const operatingPoint: StaticFireRecord['operatingPoint'] = pre.kind === 'rocket'
        ? { kind: 'rocket', chamberPressureBar: pre.chamberPressureBar }
        : { kind: 'jet', turbineInletTempK: pre.turbineInletTempK };
      next = recordStaticFire(before, { durationSec: recordedBurnSec, operatingPoint, failure });
    }
    this.programState = next;
    if (outcome !== 'aborted' || recordedBurnSec > 0) this.advanceDays(1);
    const analysis = analyzeEngine(this.programState, design);
    return {
      name: name.trim() || 'Test Article', outcome, burnSec: recordedBurnSec, anomaly, analysis,
      startupReliability: analysis.startupReliability, burnReliability120S: analysis.burnReliability120S,
      failureProbability120S: analysis.failureProbability120S, masteryEarned: masteryDelta(before, this.programState),
    };
  }

  certifyEngine(name: string, design: EngineDesign, totalBurnSec: number, testRuns: number): CertifiedEngineEntry {
    const trimmed = name.trim();
    if (!trimmed) throw new RangeError('Engine name is required');
    if (!Number.isFinite(totalBurnSec) || totalBurnSec < 0 || !Number.isFinite(testRuns) || testRuns < 0) {
      throw new RangeError('Invalid certification test totals');
    }
    const analysis = assertRunnable(this.programState, design);
    const slug = `eng-${slugify(trimmed)}`;
    const idx = this.certifiedEngines.findIndex((e) => e.id === slug || e.name.toLowerCase() === trimmed.toLowerCase());
    const existing = idx >= 0 ? this.certifiedEngines[idx] : undefined;
    const id = existing ? existing.id : slug;
    const revision = existing ? existing.revision + 1 : 1;
    const entry: CertifiedEngineEntry = {
      id, name: trimmed, revision, qualification: qualificationFor(analysis, totalBurnSec, testRuns),
      totalTestBurnSec: totalBurnSec, testRuns: Math.floor(testRuns),
      design: structuredClone(design), analysis, spec: engineDesignToSpec(id, trimmed, design, analysis),
    };
    if (idx >= 0) this.certifiedEngines[idx] = entry;
    else this.certifiedEngines.push(entry);
    this.advanceDays(3);
    const comp: CertifiedComponent = {
      id, kind: 'engine', name: trimmed, revision, certifiedEpochSec: this.programState.epochSec,
      reliabilityRating: analysis.startupReliability * analysis.burnReliability120S,
      unitCost: Math.round(15_000 + analysis.dryMassKg * 120),
    };
    this.programState = { ...this.programState, certifiedComponents: [...this.programState.certifiedComponents.filter((c) => c.id !== id), comp] };
    return structuredClone(entry);
  }

  saveCraft(entry: CustomCraftEntry): CustomCraftEntry {
    if (!entry.id.trim() || !entry.name.trim()) throw new RangeError('Craft id and name are required');
    const saved = structuredClone(entry);
    const idx = this.savedCraft.findIndex((c) => c.id === saved.id);
    if (idx >= 0) this.savedCraft[idx] = saved;
    else this.savedCraft.push(saved);
    return structuredClone(saved);
  }

  setActiveCraft(id: string): CustomCraftEntry {
    const found = this.savedCraft.find((c) => c.id === id);
    if (!found) throw new RangeError(`Unknown craft id: ${id}`);
    this.activeCraftId = found.id;
    return structuredClone(found);
  }

  getActiveCraft(): CustomCraftEntry {
    return structuredClone(this.savedCraft.find((c) => c.id === this.activeCraftId) ?? this.savedCraft[0]!);
  }

  recordFlightDebrief(input: FlightDebriefInput): FlightDebriefSummary {
    const before = this.programState;
    let next = before;
    const anomaly = input.anomalyCause?.trim() ? classifyAnomaly(input.anomalyCause, 'recovery') : undefined;
    const samples = input.telemetrySamples ?? [];
    let attached = false;
    for (const s of samples) {
      const fail = anomaly && !attached && isAirborneSample(s) ? anomaly : undefined;
      if (fail) attached = true;
      next = recordFlight(next, s, fail);
    }
    if (samples.some((s) => isAirborneSample(s) && s.altitudeM >= 15_000) || hitAtmoMach(samples, 1)) next = recordDiscovery(next, 'earth', 'atmosphere');
    if (samples.some((s) => isAirborneSample(s) && s.altitudeM >= 100_000)) next = recordDiscovery(next, 'earth', 'radiation');

    const milestonesHit: string[] = [];
    let prestige = 0, grant = 0;
    for (const m of MILESTONES) {
      if (m.check(samples) && !this.achievedMilestones.has(m.label)) {
        this.achievedMilestones.add(m.label); milestonesHit.push(m.label);
        prestige += m.prestige; grant += m.grantFunds;
      }
    }
    const contractOutcome = evaluateContractForDebrief(this.activeContractId, this.completedContractIds, input);
    this.activeContractId = contractOutcome.activeContractId;
    this.completedContractIds = contractOutcome.completedContractIds;
    if (contractOutcome.milestone) milestonesHit.push(contractOutcome.milestone);
    const totalPrestige = prestige + (contractOutcome.delivery?.prestigeDelta ?? 0);
    if (totalPrestige !== 0) next = { ...next, sciencePoints: Math.max(0, next.sciencePoints + totalPrestige) };
    const fundsDelta = Math.round(grant * scientificDiscovery(next, 'earth').budgetMultiplier)
      + (contractOutcome.delivery?.payoutFunds ?? 0);
    this.programState = { ...next, funds: next.funds + fundsDelta };
    this.advanceDays(Math.max(2, Math.ceil(Math.max(0, input.durationSec) / DAY_SEC)));
    this.flightCount += 1;
    const slice2 = applySlice2FlightUpdates(
      this.knowledge, this.heritage, input, milestonesHit, formatDate(this.programState.epochSec),
    );
    this.knowledge = slice2.knowledge;
    this.heritage = slice2.heritage;
    this.lastDebrief = {
      id: `flight-${this.flightCount}`, craftName: input.craftName, siteId: input.siteId,
      durationSec: input.durationSec, peakAltitudeM: input.peakAltitudeM, peakMach: input.peakMach,
      peakDynamicPressurePa: input.peakDynamicPressurePa, peakGLoad: input.peakGLoad,
      milestonesHit, anomalyCause: input.anomalyCause?.trim() || null,
      masteryGained: masteryDelta(before, this.programState),
      prestigeGained: this.programState.sciencePoints - before.sciencePoints, fundsDelta,
      ...(contractOutcome.delivery ? { payloadDelivery: contractOutcome.delivery } : {}),
    };
    return structuredClone(this.lastDebrief);
  }

  unlockTech(nodeId: string): TechUnlockResult {
    const target = parseTechTarget(nodeId);
    if (!target) return { ok: false, reason: `Unknown tech node: ${nodeId}` };
    const { discipline, tierIndex } = target;
    const failReason = (state: ProgramState, fallback: string) =>
      state.funds < LAB_COST ? `Insufficient funds ($${LAB_COST.toLocaleString()} required)` : fallback;
    if (tierIndex === undefined) {
      const next = research(this.programState, discipline);
      if (next === this.programState) return { ok: false, reason: failReason(this.programState, 'Need more hardware test or flight telemetry before further lab analysis') };
      this.programState = next; this.advanceDays(3);
      return { ok: true };
    }
    const unlockedCount = this.programState.masteryLevels[discipline] - 1;
    if (tierIndex < unlockedCount) return { ok: false, reason: 'Tech node already unlocked' };
    if (tierIndex > unlockedCount) return { ok: false, reason: 'Unlock prerequisite tier first' };
    const node = TECH_TREE[discipline][tierIndex]!;
    if (node.flight && !this.programState.evidence.includes(node.flight)) return { ok: false, reason: `Requires ${node.flight} flight telemetry` };
    let candidate = this.programState;
    while (candidate.masteryLevels[discipline] <= tierIndex + 1) {
      const stepped = research(candidate, discipline);
      if (stepped === candidate) break;
      candidate = stepped;
    }
    if (candidate.masteryLevels[discipline] > tierIndex + 1) {
      this.programState = candidate; this.advanceDays(5);
      return { ok: true };
    }
    return { ok: false, reason: failReason(candidate, `Need more hardware test or flight telemetry to reach ${node.mastery} ${discipline} mastery`) };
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
      spaceport: this.spaceport, knowledge: this.knowledge, heritage: this.heritage,
      savedComponents: this.savedComponents,
      activeContractId: this.activeContractId, completedContractIds: this.completedContractIds,
    });
  }

  static fromJSON(json: string): GameSession {
    try {
      const p: unknown = JSON.parse(json);
      if (!isObj(p) || p.version !== SCHEMA_VERSION || !isValidProgramState(p.programState)) return new GameSession();
      if (!Array.isArray(p.certifiedEngines) || !Array.isArray(p.savedCraft) || !p.savedCraft.length) return new GameSession();
      const okCraft = p.savedCraft.every((c) => isObj(c) && typeof c.id === 'string' && typeof c.name === 'string'
        && (c.mode === 'hangar' || c.mode === 'vab') && isObj(c.blueprint) && Array.isArray(c.blueprint.parts));
      const okEng = p.certifiedEngines.every((e) => isObj(e) && typeof e.id === 'string' && typeof e.name === 'string'
        && isObj(e.design) && (e.design.kind === 'rocket' || e.design.kind === 'jet') && isObj(e.analysis) && isObj(e.spec));
      if (!okCraft || !okEng) return new GameSession();
      const s = new GameSession(p.programState.agencyName);
      s.programState = structuredClone(p.programState);
      s.certifiedEngines = structuredClone(p.certifiedEngines as CertifiedEngineEntry[]);
      s.savedCraft = structuredClone(p.savedCraft as CustomCraftEntry[]);
      const rawActive = typeof p.activeCraftId === 'string' ? p.activeCraftId : '';
      s.activeCraftId = s.savedCraft.some((c) => c.id === rawActive) ? rawActive : s.savedCraft[0]!.id;
      s.lastDebrief = isObj(p.lastDebrief) && typeof p.lastDebrief.id === 'string'
        ? structuredClone(p.lastDebrief as unknown as FlightDebriefSummary) : null;
      s.achievedMilestones = new Set(Array.isArray(p.achievedMilestones) ? p.achievedMilestones.filter((m): m is string => typeof m === 'string') : []);
      s.flightCount = typeof p.flightCount === 'number' && Number.isInteger(p.flightCount) && p.flightCount >= 0 ? p.flightCount : 0;
      s.spaceport = isValidSpaceportState(p.spaceport) ? structuredClone(p.spaceport) : createStarterCapeSpaceport();
      s.knowledge = migrateKnowledgeState(p.knowledge);
      s.heritage = migrateHeritageState(p.heritage);
      s.savedComponents = migrateSavedComponents(p.savedComponents);
      const contracts = migrateContractState(p.activeContractId, p.completedContractIds);
      s.activeContractId = contracts.activeContractId;
      s.completedContractIds = contracts.completedContractIds;
      return s;
    } catch {
      return new GameSession();
    }
  }
}
