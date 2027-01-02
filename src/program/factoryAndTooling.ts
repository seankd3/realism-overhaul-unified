/**
 * Aerospace Factory Tooling, Metallurgy, Serial Production Lines &
 * Test Stand Instrumentation Upgrades (VISION.md Ruling 24).
 * Pure headless program-layer module: zero rendering or DOM dependencies.
 */

export const FACTORY_SCHEMA_VERSION = 1;
export const BASE_ENGINE_BUILD_DAYS = 28;
export const WRIGHTS_LAW_EXPONENT = -0.18;
export const WRIGHTS_LAW_FLOOR = 0.5;
const MIN_QA_TOLERANCE_PCT = 0.15;
const MIN_UNIT_BUILD_DAYS = 0.5;
const EPS = 1e-9;

export const FACTORY_TOOLING_IDS = ['manual-lathes', 'cnc-5axis', 'autoclave-foundry', 'metal-3d-printer'] as const;
export type FactoryToolingId = (typeof FACTORY_TOOLING_IDS)[number];
export const AEROSPACE_ALLOY_IDS = ['aluminum', 'steel', 'al-li', 'titanium', 'carbon-composite', 'inconel', 'niobium'] as const;
export type AerospaceAlloyId = (typeof AEROSPACE_ALLOY_IDS)[number];
export const FACTORY_MATERIAL_KEYS = ['aluminumKg', 'steelKg', 'titaniumKg', 'superalloyKg', 'compositeKg'] as const;
export type FactoryMaterialKey = (typeof FACTORY_MATERIAL_KEYS)[number];
export type MaterialStock = Readonly<Record<FactoryMaterialKey, number>>;
export type MaterialRecipe = Readonly<Partial<Record<FactoryMaterialKey, number>>>;
export type ProductionItemKind = 'engine' | 'stage' | 'satellite-bus';
export type ProductionLineStatus = 'active' | 'awaiting-materials' | 'completed' | 'paused';
export const TEST_STAND_INSTRUMENT_LEVELS = [1, 2, 3] as const;
export type TestStandInstrumentLevel = (typeof TEST_STAND_INSTRUMENT_LEVELS)[number];

interface ToolingMetrics {
  readonly tankDryMassFactor: number; readonly fairingWingMassFactor: number;
  readonly engineBuildDays: number; readonly buildSpeedMultiplier: number;
  readonly toleranceDispersionPct: number; readonly customToolingCostFactor: number;
}
export interface FactoryToolingSpec extends ToolingMetrics {
  readonly id: FactoryToolingId; readonly name: string; readonly costFunds: number;
  readonly unlocksAlloys: readonly AerospaceAlloyId[]; readonly description: string;
}
export interface FactoryCapabilities extends ToolingMetrics {
  readonly unlockedAlloys: readonly AerospaceAlloyId[];
  readonly isogridTanksUnlocked: boolean; readonly compositesUnlocked: boolean;
  readonly superalloysUnlocked: boolean; readonly dmlsSinteringEnabled: boolean;
}
export interface TestStandInstrumentSpec {
  readonly level: TestStandInstrumentLevel; readonly name: string; readonly upgradeCostFunds: number;
  readonly faultDiscoverySpeedMultiplier: number; readonly acousticFftEnabled: boolean;
  readonly thermalXRayEnabled: boolean; readonly vacuumCellEnabled: boolean;
  readonly firesToIsolateComplexFault: number; readonly description: string;
}
export interface TestStandCapabilityEval extends Omit<TestStandInstrumentSpec, 'name' | 'upgradeCostFunds' | 'description'> {
  readonly effectiveFaultDiscoveryBurnSec: number;
}
export interface SerialUnitMetrics {
  readonly unitNumber: number; readonly learningFactor: number; readonly unitCostFunds: number;
  readonly unitBuildDays: number; readonly qaTolerancePct: number; readonly customToolingSetupFunds: number;
}
export interface ProductionLine {
  readonly id: string; readonly designId: string; readonly designName: string; readonly kind: ProductionItemKind;
  readonly targetUnits: number | null; readonly unitsCompleted: number;
  readonly baseCostFunds: number; readonly baseBuildDays: number;
  readonly materialsPerUnit: MaterialRecipe; readonly requiredAlloys: readonly AerospaceAlloyId[];
  readonly status: ProductionLineStatus; readonly materialsCommittedForCurrentUnit: boolean;
  readonly progressDays: number; readonly currentUnitBuildDays: number;
  readonly currentUnitCostFunds: number; readonly currentUnitTolerancePct: number;
  readonly missingMaterials: readonly FactoryMaterialKey[];
}
export interface SerialInventoryEntry {
  readonly designId: string; readonly designName: string; readonly kind: ProductionItemKind;
  readonly unitsReady: number; readonly totalProduced: number;
  readonly lastUnitCostFunds: number; readonly lastQaTolerancePct: number;
}
export interface FactoryState {
  readonly day: number; readonly unlockedTooling: readonly FactoryToolingId[];
  readonly testStandInstrumentLevel: TestStandInstrumentLevel; readonly materials: MaterialStock;
  readonly productionLines: readonly ProductionLine[];
  readonly inventory: Readonly<Record<string, SerialInventoryEntry>>;
  readonly cumulativeUnitsProduced: Readonly<Record<string, number>>;
}
export interface FactoryUpgradeResult { readonly state: FactoryState; readonly costFunds: number; readonly remainingFunds: number; }
export interface AssignProductionLineInput {
  readonly id: string; readonly designId: string; readonly designName: string;
  readonly kind: ProductionItemKind; readonly proven: boolean; readonly targetUnits?: number | null;
  readonly baseCostFunds: number; readonly baseBuildDays?: number;
  readonly materialsPerUnit: MaterialRecipe; readonly requiredAlloys?: readonly AerospaceAlloyId[];
}
export interface CompletedProductionUnit {
  readonly lineId: string; readonly designId: string; readonly designName: string;
  readonly kind: ProductionItemKind; readonly unitNumber: number; readonly completedDay: number;
  readonly unitCostFunds: number; readonly qaTolerancePct: number;
}
export interface AdvanceFactoryResult {
  readonly state: FactoryState; readonly completedUnits: readonly CompletedProductionUnit[];
  readonly pausedLineIds: readonly string[];
}

export const FACTORY_TOOLING_CATALOG: Readonly<Record<FactoryToolingId, FactoryToolingSpec>> = {
  'manual-lathes': {
    id: 'manual-lathes', name: '1951 Manual Lathes & Rivet Jigs', costFunds: 0, tankDryMassFactor: 1.0, fairingWingMassFactor: 1.0,
    engineBuildDays: BASE_ENGINE_BUILD_DAYS, buildSpeedMultiplier: 1.0, toleranceDispersionPct: 3.0, customToolingCostFactor: 1.0,
    unlocksAlloys: ['aluminum', 'steel'], description: 'Hand-turned lathes and riveted aluminum/steel airframe jigs.',
  },
  'cnc-5axis': {
    id: 'cnc-5axis', name: '5-Axis Isogrid CNC Mill Bay', costFunds: 180_000, tankDryMassFactor: 0.76, fairingWingMassFactor: 1.0,
    engineBuildDays: 20, buildSpeedMultiplier: 1.4, toleranceDispersionPct: 0.8, customToolingCostFactor: 1.0,
    unlocksAlloys: ['al-li', 'titanium'], description: 'Machined Al-Li isogrid tanks (-24% dry mass), ±0.8% tolerance, 1.4x speed.',
  },
  'autoclave-foundry': {
    id: 'autoclave-foundry', name: 'Autoclave & Vacuum Superalloy Foundry', costFunds: 420_000, tankDryMassFactor: 1.0, fairingWingMassFactor: 0.68,
    engineBuildDays: 20, buildSpeedMultiplier: 1.4, toleranceDispersionPct: 0.8, customToolingCostFactor: 1.0,
    unlocksAlloys: ['carbon-composite', 'inconel', 'niobium'], description: 'Carbon composites (-32% fairing/wing mass) and vacuum-cast Inconel/Niobium superalloys.',
  },
  'metal-3d-printer': {
    id: 'metal-3d-printer', name: 'DMLS Metal 3D Laser Sintering Bay', costFunds: 850_000, tankDryMassFactor: 1.0, fairingWingMassFactor: 1.0,
    engineBuildDays: 3, buildSpeedMultiplier: 2.2, toleranceDispersionPct: 0.4, customToolingCostFactor: 0.65,
    unlocksAlloys: [], description: 'Prints integrated regen chambers & pintle injectors in 3 days at ±0.4% (-35% tooling cost).',
  },
};

export const TEST_STAND_INSTRUMENTATION: Readonly<Record<TestStandInstrumentLevel, TestStandInstrumentSpec>> = {
  1: {
    level: 1, name: 'Concrete Bunker — Load Cell & Pressure Dial', upgradeCostFunds: 0, faultDiscoverySpeedMultiplier: 1.0,
    acousticFftEnabled: false, thermalXRayEnabled: false, vacuumCellEnabled: false, firesToIsolateComplexFault: 3,
    description: 'Baseline load cells & pressure dials; complex faults take 2-3 fires to isolate.',
  },
  2: {
    level: 2, name: 'High-Speed 10 kHz Acoustic & Strain DAQ', upgradeCostFunds: 140_000, faultDiscoverySpeedMultiplier: 2.5,
    acousticFftEnabled: true, thermalXRayEnabled: false, vacuumCellEnabled: false, firesToIsolateComplexFault: 1,
    description: '10 kHz acoustic FFT & strain DAQ pinpoints combustion instability & cavitation on the first firing.',
  },
  3: {
    level: 3, name: 'Optical Thermal X-Ray & Vacuum Altitude Cell', upgradeCostFunds: 380_000, faultDiscoverySpeedMultiplier: 4.0,
    acousticFftEnabled: true, thermalXRayEnabled: true, vacuumCellEnabled: true, firesToIsolateComplexFault: 1,
    description: 'Optical thermal X-ray & vacuum diffuser qualify high-expansion vacuum bells & cold-soak restarts on Earth.',
  },
};

const round2 = (v: number) => Math.round(v * 100) / 100;
const round4 = (v: number) => Math.round(v * 10_000) / 10_000;
const finiteNonNeg = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const inList = <T extends string>(list: readonly T[]) => (v: unknown): v is T => typeof v === 'string' && (list as readonly string[]).includes(v);
const isToolingId = inList(FACTORY_TOOLING_IDS);
const isAlloyId = inList(AEROSPACE_ALLOY_IDS);
const isMaterialKey = inList(FACTORY_MATERIAL_KEYS);
const isItemKind = inList<ProductionItemKind>(['engine', 'stage', 'satellite-bus']);
const isLineStatus = inList<ProductionLineStatus>(['active', 'awaiting-materials', 'completed', 'paused']);
const MATERIAL_REQUIRED_ALLOYS: Readonly<Record<FactoryMaterialKey, readonly AerospaceAlloyId[]>> = {
  aluminumKg: ['aluminum'], steelKg: ['steel'], titaniumKg: ['titanium'],
  superalloyKg: ['inconel', 'niobium'], compositeKg: ['carbon-composite'],
};
const mapStock = (fn: (key: FactoryMaterialKey) => number): MaterialStock => ({
  aluminumKg: fn('aluminumKg'), steelKg: fn('steelKg'), titaniumKg: fn('titaniumKg'),
  superalloyKg: fn('superalloyKg'), compositeKg: fn('compositeKg'),
});
const findMissingMaterials = (stock: MaterialStock, recipe: MaterialRecipe): FactoryMaterialKey[] =>
  FACTORY_MATERIAL_KEYS.filter(key => (recipe[key] ?? 0) > 0 && stock[key] + EPS < (recipe[key] ?? 0));
const deductMaterials = (stock: MaterialStock, recipe: MaterialRecipe): MaterialStock =>
  mapStock(key => Math.max(0, round2(stock[key] - (recipe[key] ?? 0))));

function sanitizeRecipe(recipe: MaterialRecipe, strict = true): MaterialRecipe {
  const clean: Partial<Record<FactoryMaterialKey, number>> = {};
  for (const key of FACTORY_MATERIAL_KEYS) {
    const raw = recipe[key];
    if (raw === undefined) continue;
    if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0) {
      if (strict) throw new RangeError(`Invalid material amount for ${key}`);
      continue;
    }
    if (raw > 0) clean[key] = round2(raw);
  }
  return clean;
}

export function createInitialFactoryState(initialMaterials?: MaterialRecipe): FactoryState {
  const base: FactoryState = {
    day: 0, unlockedTooling: ['manual-lathes'], testStandInstrumentLevel: 1,
    materials: mapStock(() => 0), productionLines: [], inventory: {}, cumulativeUnitsProduced: {},
  };
  return initialMaterials ? deliverMaterials(base, initialMaterials) : base;
}

export function getFactoryCapabilities(state: FactoryState): FactoryCapabilities {
  const unlocked = state.unlockedTooling.length > 0 ? state.unlockedTooling : (['manual-lathes'] as const);
  const specs = unlocked.map(id => FACTORY_TOOLING_CATALOG[id]);
  const alloySet = new Set<AerospaceAlloyId>(specs.flatMap(s => s.unlocksAlloys));
  return {
    tankDryMassFactor: Math.min(...specs.map(s => s.tankDryMassFactor)),
    fairingWingMassFactor: Math.min(...specs.map(s => s.fairingWingMassFactor)),
    engineBuildDays: Math.min(...specs.map(s => s.engineBuildDays)),
    buildSpeedMultiplier: Math.max(...specs.map(s => s.buildSpeedMultiplier)),
    toleranceDispersionPct: Math.min(...specs.map(s => s.toleranceDispersionPct)),
    customToolingCostFactor: Math.min(...specs.map(s => s.customToolingCostFactor)),
    unlockedAlloys: AEROSPACE_ALLOY_IDS.filter(a => alloySet.has(a)),
    isogridTanksUnlocked: unlocked.includes('cnc-5axis'), compositesUnlocked: unlocked.includes('autoclave-foundry'),
    superalloysUnlocked: alloySet.has('inconel') && alloySet.has('niobium'), dmlsSinteringEnabled: unlocked.includes('metal-3d-printer'),
  };
}

export function unlockFactoryTooling(state: FactoryState, toolingId: FactoryToolingId, availableFunds: number): FactoryUpgradeResult {
  if (state.unlockedTooling.includes(toolingId)) throw new RangeError(`Tooling already unlocked: ${toolingId}`);
  const { costFunds, name } = FACTORY_TOOLING_CATALOG[toolingId];
  if (!Number.isFinite(availableFunds) || availableFunds < costFunds) throw new RangeError(`Insufficient funds for ${name}`);
  const nextSet = new Set<FactoryToolingId>([...state.unlockedTooling, toolingId]);
  return { state: { ...state, unlockedTooling: FACTORY_TOOLING_IDS.filter(id => nextSet.has(id)) }, costFunds, remainingFunds: round2(availableFunds - costFunds) };
}

export const getTestStandInstrumentation = (state: FactoryState): TestStandInstrumentSpec => TEST_STAND_INSTRUMENTATION[state.testStandInstrumentLevel];

export function upgradeTestStandInstrumentation(state: FactoryState, targetLevel: TestStandInstrumentLevel, availableFunds: number): FactoryUpgradeResult {
  if (targetLevel <= state.testStandInstrumentLevel) throw new RangeError(`Test stand already at instrumentation level ${state.testStandInstrumentLevel}`);
  const costFunds = TEST_STAND_INSTRUMENT_LEVELS.filter(l => l > state.testStandInstrumentLevel && l <= targetLevel)
    .reduce((sum, l) => sum + TEST_STAND_INSTRUMENTATION[l].upgradeCostFunds, 0);
  if (!Number.isFinite(availableFunds) || availableFunds < costFunds) throw new RangeError(`Insufficient funds for Test Stand Lv ${targetLevel}`);
  return { state: { ...state, testStandInstrumentLevel: targetLevel }, costFunds, remainingFunds: round2(availableFunds - costFunds) };
}

export function evaluateTestStandCapability(level: TestStandInstrumentLevel, burnSec: number): TestStandCapabilityEval {
  if (!Number.isFinite(burnSec) || burnSec < 0) throw new RangeError('Burn duration must be non-negative');
  const { name: _n, upgradeCostFunds: _c, description: _d, ...caps } = TEST_STAND_INSTRUMENTATION[level];
  return { ...caps, effectiveFaultDiscoveryBurnSec: round2(burnSec * caps.faultDiscoverySpeedMultiplier) };
}

export function deliverMaterials(state: FactoryState, delivery: MaterialRecipe): FactoryState {
  const clean = sanitizeRecipe(delivery);
  if (Object.keys(clean).length === 0) return state;
  let materials = mapStock(k => round2(state.materials[k] + (clean[k] ?? 0)));
  const productionLines = state.productionLines.map(l => {
    if (l.status !== 'awaiting-materials' || l.materialsCommittedForCurrentUnit) return l;
    const started = tryStartNextUnit(l, materials, { ...state, materials });
    materials = started.materials; return started.line;
  });
  return { ...state, materials, productionLines };
}

export const computeLearningCurveFactor = (unitNumber: number): number =>
  round4(Math.max(WRIGHTS_LAW_FLOOR, Math.pow(Math.max(1, Math.floor(Number.isFinite(unitNumber) ? unitNumber : 1)), WRIGHTS_LAW_EXPONENT)));

export function computeSerialUnitMetrics(
  state: FactoryState,
  spec: { readonly designId: string; readonly kind: ProductionItemKind; readonly baseCostFunds: number; readonly baseBuildDays?: number; readonly baseToolingSetupFunds?: number; readonly unitNumberOverride?: number },
): SerialUnitMetrics {
  const caps = getFactoryCapabilities(state);
  const unitNumber = spec.unitNumberOverride !== undefined ? Math.max(1, Math.floor(spec.unitNumberOverride)) : (state.cumulativeUnitsProduced[spec.designId] ?? 0) + 1;
  const learningFactor = computeLearningCurveFactor(unitNumber);
  const rawBaseDays = spec.baseBuildDays ?? (spec.kind === 'engine' ? BASE_ENGINE_BUILD_DAYS : 24);
  const toolingDays = spec.kind === 'engine' ? rawBaseDays * (caps.engineBuildDays / BASE_ENGINE_BUILD_DAYS) : rawBaseDays / caps.buildSpeedMultiplier;
  return {
    unitNumber, learningFactor, unitCostFunds: round2(spec.baseCostFunds * learningFactor),
    unitBuildDays: Math.max(MIN_UNIT_BUILD_DAYS, round2(toolingDays * learningFactor)),
    qaTolerancePct: round2(Math.max(MIN_QA_TOLERANCE_PCT, caps.toleranceDispersionPct * learningFactor)),
    customToolingSetupFunds: round2((spec.baseToolingSetupFunds ?? 0) * caps.customToolingCostFactor),
  };
}

function tryStartNextUnit(line: ProductionLine, materials: MaterialStock, capsState: FactoryState) {
  const missing = findMissingMaterials(materials, line.materialsPerUnit);
  const m = computeSerialUnitMetrics(capsState, line);
  const base = { ...line, progressDays: 0, currentUnitBuildDays: m.unitBuildDays, currentUnitCostFunds: m.unitCostFunds, currentUnitTolerancePct: m.qaTolerancePct };
  return missing.length > 0
    ? { materials, line: { ...base, status: 'awaiting-materials' as const, materialsCommittedForCurrentUnit: false, missingMaterials: missing } }
    : { materials: deductMaterials(materials, line.materialsPerUnit), line: { ...base, status: 'active' as const, materialsCommittedForCurrentUnit: true, missingMaterials: [] } };
}

export function assignProductionLine(state: FactoryState, input: AssignProductionLineInput): FactoryState {
  if (!input.proven) throw new RangeError('Only proven designs can be assigned to serial production');
  const id = input.id.trim(), designId = input.designId.trim(), designName = input.designName.trim();
  const baseBuildDays = input.baseBuildDays ?? (input.kind === 'engine' ? BASE_ENGINE_BUILD_DAYS : 24);
  const targetUnits = input.targetUnits === undefined ? null : input.targetUnits;
  if (!id || !designId || !designName || state.productionLines.some(l => l.id === id)) throw new RangeError('Invalid or duplicate production line');
  if (!Number.isFinite(input.baseCostFunds) || input.baseCostFunds <= 0 || !Number.isFinite(baseBuildDays) || baseBuildDays <= 0) throw new RangeError('Invalid base cost or build days');
  if (targetUnits !== null && (!Number.isSafeInteger(targetUnits) || targetUnits < 1)) throw new RangeError('Invalid target units');
  const materialsPerUnit = sanitizeRecipe(input.materialsPerUnit);
  if (Object.keys(materialsPerUnit).length === 0) throw new RangeError('Serial production requires real raw materials per unit');

  const unlockedSet = new Set<AerospaceAlloyId>(getFactoryCapabilities(state).unlockedAlloys);
  const requiredAlloys = input.requiredAlloys ?? [];
  for (const alloy of requiredAlloys) if (!unlockedSet.has(alloy)) throw new RangeError(`Factory tooling has not unlocked alloy: ${alloy}`);
  for (const key of FACTORY_MATERIAL_KEYS) {
    if ((materialsPerUnit[key] ?? 0) > 0 && !MATERIAL_REQUIRED_ALLOYS[key].some(a => unlockedSet.has(a))) throw new RangeError(`Factory tooling cannot process ${key}; upgrade tooling bay first`);
  }
  const draft: ProductionLine = {
    id, designId, designName, kind: input.kind, targetUnits, unitsCompleted: 0, baseCostFunds: round2(input.baseCostFunds),
    baseBuildDays: round2(baseBuildDays), materialsPerUnit, requiredAlloys: [...requiredAlloys], status: 'active',
    materialsCommittedForCurrentUnit: false, progressDays: 0, currentUnitBuildDays: baseBuildDays,
    currentUnitCostFunds: input.baseCostFunds, currentUnitTolerancePct: 3.0, missingMaterials: [],
  };
  const started = tryStartNextUnit(draft, state.materials, state);
  return { ...state, materials: started.materials, productionLines: [...state.productionLines, started.line] };
}

export function advanceFactoryDays(state: FactoryState, days: number): AdvanceFactoryResult {
  if (!Number.isFinite(days) || days < 0) throw new RangeError('Days to advance must be finite and non-negative');
  let materials: MaterialStock = { ...state.materials }, day = state.day, remaining = days;
  const inventory: Record<string, SerialInventoryEntry> = { ...state.inventory };
  const cumulative: Record<string, number> = { ...state.cumulativeUnitsProduced };
  const lines = state.productionLines.map(l => ({ ...l }));
  const completedUnits: CompletedProductionUnit[] = [];
  const snapshot = (): FactoryState => ({ ...state, day, materials, productionLines: lines, inventory, cumulativeUnitsProduced: cumulative });

  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!;
    if ((l.status === 'active' || l.status === 'awaiting-materials') && !l.materialsCommittedForCurrentUnit) ({ materials, line: lines[i] } = tryStartNextUnit(l, materials, snapshot()));
  }
  while (remaining > EPS) {
    let nextDt = Infinity;
    for (const l of lines) if (l.status === 'active' && l.materialsCommittedForCurrentUnit) nextDt = Math.min(nextDt, Math.max(0, l.currentUnitBuildDays - l.progressDays));
    if (!Number.isFinite(nextDt)) { day = round2(day + remaining); break; }
    const dt = Math.min(remaining, nextDt);
    day = round2(day + dt);
    remaining -= dt;
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i]!;
      if (l.status !== 'active' || !l.materialsCommittedForCurrentUnit) continue;
      if (l.progressDays + dt + EPS < l.currentUnitBuildDays) { lines[i] = { ...l, progressDays: round2(l.progressDays + dt) }; continue; }
      const unitNumber = (cumulative[l.designId] ?? 0) + 1;
      cumulative[l.designId] = unitNumber;
      const prevInv = inventory[l.designId];
      inventory[l.designId] = {
        designId: l.designId, designName: l.designName, kind: l.kind, unitsReady: (prevInv?.unitsReady ?? 0) + 1,
        totalProduced: (prevInv?.totalProduced ?? 0) + 1, lastUnitCostFunds: l.currentUnitCostFunds, lastQaTolerancePct: l.currentUnitTolerancePct,
      };
      completedUnits.push({ lineId: l.id, designId: l.designId, designName: l.designName, kind: l.kind, unitNumber, completedDay: day, unitCostFunds: l.currentUnitCostFunds, qaTolerancePct: l.currentUnitTolerancePct });
      const unitsCompleted = l.unitsCompleted + 1;
      const done: ProductionLine = { ...l, unitsCompleted, progressDays: 0, materialsCommittedForCurrentUnit: false, missingMaterials: [] };
      if (done.targetUnits !== null && unitsCompleted >= done.targetUnits) lines[i] = { ...done, status: 'completed' };
      else ({ materials, line: lines[i] } = tryStartNextUnit(done, materials, snapshot()));
    }
  }
  const nextState: FactoryState = { ...state, day, materials, productionLines: lines, inventory, cumulativeUnitsProduced: cumulative };
  return { state: nextState, completedUnits, pausedLineIds: lines.filter(l => l.status === 'awaiting-materials').map(l => l.id) };
}

export function consumeInventoryUnit(state: FactoryState, designId: string, count = 1): FactoryState {
  if (!Number.isSafeInteger(count) || count < 1) throw new RangeError('Consume count must be a positive integer');
  const entry = state.inventory[designId];
  if (!entry || entry.unitsReady < count) throw new RangeError(`Insufficient serial inventory for ${designId}`);
  return { ...state, inventory: { ...state.inventory, [designId]: { ...entry, unitsReady: entry.unitsReady - count } } };
}

export function setProductionLinePaused(state: FactoryState, lineId: string, paused: boolean): FactoryState {
  const idx = state.productionLines.findIndex(l => l.id === lineId);
  if (idx < 0) throw new RangeError(`Unknown production line: ${lineId}`);
  const line = state.productionLines[idx]!;
  if (line.status === 'completed') return state;
  const status: ProductionLineStatus = paused ? 'paused' : line.materialsCommittedForCurrentUnit ? 'active' : 'awaiting-materials';
  return { ...state, productionLines: state.productionLines.map((l, i) => (i === idx ? { ...l, status } : l)) };
}

export const removeProductionLine = (state: FactoryState, lineId: string): FactoryState =>
  ({ ...state, productionLines: state.productionLines.filter(l => l.id !== lineId) });

export function migrateFactoryState(raw: unknown): FactoryState {
  if (!isObj(raw)) return createInitialFactoryState();
  const toolingSet = new Set<FactoryToolingId>(['manual-lathes', ...(Array.isArray(raw.unlockedTooling) ? raw.unlockedTooling.filter(isToolingId) : [])]);
  const testStandInstrumentLevel: TestStandInstrumentLevel = raw.testStandInstrumentLevel === 2 || raw.testStandInstrumentLevel === 3 ? raw.testStandInstrumentLevel : 1;
  const matRec = isObj(raw.materials) ? raw.materials : {};
  const inventory: Record<string, SerialInventoryEntry> = {};
  for (const [key, e] of isObj(raw.inventory) ? Object.entries(raw.inventory) : []) {
    if (!isObj(e) || typeof e.designId !== 'string' || typeof e.designName !== 'string' || !isItemKind(e.kind)) continue;
    inventory[key] = {
      designId: e.designId, designName: e.designName, kind: e.kind, unitsReady: Math.floor(finiteNonNeg(e.unitsReady)),
      totalProduced: Math.floor(finiteNonNeg(e.totalProduced)), lastUnitCostFunds: round2(finiteNonNeg(e.lastUnitCostFunds)),
      lastQaTolerancePct: round2(Math.max(MIN_QA_TOLERANCE_PCT, finiteNonNeg(e.lastQaTolerancePct) || 3.0)),
    };
  }
  const cumulativeUnitsProduced: Record<string, number> = {};
  for (const [k, v] of isObj(raw.cumulativeUnitsProduced) ? Object.entries(raw.cumulativeUnitsProduced) : []) {
    const n = Math.floor(finiteNonNeg(v));
    if (n > 0) cumulativeUnitsProduced[k] = n;
  }
  const productionLines: ProductionLine[] = [];
  for (const e of Array.isArray(raw.productionLines) ? raw.productionLines : []) {
    if (!isObj(e) || typeof e.id !== 'string' || typeof e.designId !== 'string' || typeof e.designName !== 'string' || !isItemKind(e.kind)) continue;
    const baseBuild = round2(Math.max(MIN_UNIT_BUILD_DAYS, finiteNonNeg(e.baseBuildDays) || BASE_ENGINE_BUILD_DAYS));
    productionLines.push({
      id: e.id, designId: e.designId, designName: e.designName, kind: e.kind,
      targetUnits: typeof e.targetUnits === 'number' && Number.isSafeInteger(e.targetUnits) && e.targetUnits >= 1 ? e.targetUnits : null,
      unitsCompleted: Math.floor(finiteNonNeg(e.unitsCompleted)), baseCostFunds: round2(Math.max(1, finiteNonNeg(e.baseCostFunds) || 1)),
      baseBuildDays: baseBuild, materialsPerUnit: isObj(e.materialsPerUnit) ? sanitizeRecipe(e.materialsPerUnit as MaterialRecipe, false) : {},
      requiredAlloys: Array.isArray(e.requiredAlloys) ? e.requiredAlloys.filter(isAlloyId) : [],
      status: isLineStatus(e.status) ? e.status : 'awaiting-materials', materialsCommittedForCurrentUnit: Boolean(e.materialsCommittedForCurrentUnit),
      progressDays: round2(finiteNonNeg(e.progressDays)),
      currentUnitBuildDays: round2(Math.max(MIN_UNIT_BUILD_DAYS, finiteNonNeg(e.currentUnitBuildDays) || baseBuild)),
      currentUnitCostFunds: round2(finiteNonNeg(e.currentUnitCostFunds)),
      currentUnitTolerancePct: round2(Math.max(MIN_QA_TOLERANCE_PCT, finiteNonNeg(e.currentUnitTolerancePct) || 3.0)),
      missingMaterials: Array.isArray(e.missingMaterials) ? e.missingMaterials.filter(isMaterialKey) : [],
    });
  }
  return {
    day: round2(finiteNonNeg(raw.day)), unlockedTooling: FACTORY_TOOLING_IDS.filter(id => toolingSet.has(id)),
    testStandInstrumentLevel, materials: mapStock(k => round2(finiteNonNeg(matRec[k]))), productionLines, inventory, cumulativeUnitsProduced,
  };
}

export const serializeFactoryState = (state: FactoryState): string => JSON.stringify({ version: FACTORY_SCHEMA_VERSION, ...state });
export function deserializeFactoryState(json: string): FactoryState {
  try { return migrateFactoryState(JSON.parse(json)); } catch { return createInitialFactoryState(); }
}
