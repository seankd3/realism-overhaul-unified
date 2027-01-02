import { describe, expect, it } from 'vitest';
import {
  advanceFactoryDays,
  assignProductionLine,
  BASE_ENGINE_BUILD_DAYS,
  computeLearningCurveFactor,
  computeSerialUnitMetrics,
  consumeInventoryUnit,
  createInitialFactoryState,
  deliverMaterials,
  deserializeFactoryState,
  evaluateTestStandCapability,
  FACTORY_TOOLING_CATALOG,
  FACTORY_TOOLING_IDS,
  getFactoryCapabilities,
  getTestStandInstrumentation,
  migrateFactoryState,
  removeProductionLine,
  serializeFactoryState,
  setProductionLinePaused,
  TEST_STAND_INSTRUMENTATION,
  unlockFactoryTooling,
  upgradeTestStandInstrumentation,
  WRIGHTS_LAW_EXPONENT,
  WRIGHTS_LAW_FLOOR,
} from '../../src/program/factoryAndTooling.ts';

describe('Factory Tooling Tiers & Metallurgy (VISION.md Ruling 24)', () => {
  it('starts in 1951 with manual lathes baseline capabilities and zero free materials', () => {
    const state = createInitialFactoryState();
    const caps = getFactoryCapabilities(state);

    expect(FACTORY_TOOLING_IDS).toEqual([
      'manual-lathes', 'cnc-5axis', 'autoclave-foundry', 'metal-3d-printer',
    ]);
    expect(state.unlockedTooling).toEqual(['manual-lathes']);
    expect(caps.tankDryMassFactor).toBe(1.0);
    expect(caps.fairingWingMassFactor).toBe(1.0);
    expect(caps.engineBuildDays).toBe(28);
    expect(caps.buildSpeedMultiplier).toBe(1.0);
    expect(caps.toleranceDispersionPct).toBe(3.0);
    expect(caps.customToolingCostFactor).toBe(1.0);
    expect(caps.unlockedAlloys).toEqual(['aluminum', 'steel']);
    expect(caps.isogridTanksUnlocked).toBe(false);
    expect(caps.compositesUnlocked).toBe(false);
    expect(caps.superalloysUnlocked).toBe(false);
    expect(caps.dmlsSinteringEnabled).toBe(false);
    expect(state.materials).toEqual({
      aluminumKg: 0, steelKg: 0, titaniumKg: 0, superalloyKg: 0, compositeKg: 0,
    });
  });

  it('progressively unlocks CNC 5-axis, Autoclave Foundry, and Metal 3D Printer with exact aerospace specs', () => {
    let funds = 2_000_000;
    let state = createInitialFactoryState();

    const cnc = unlockFactoryTooling(state, 'cnc-5axis', funds);
    expect(cnc.costFunds).toBe(180_000);
    expect(cnc.remainingFunds).toBe(1_820_000);
    state = cnc.state;
    funds = cnc.remainingFunds;

    let caps = getFactoryCapabilities(state);
    expect(caps.tankDryMassFactor).toBe(0.76);
    expect(caps.toleranceDispersionPct).toBe(0.8);
    expect(caps.buildSpeedMultiplier).toBe(1.4);
    expect(caps.engineBuildDays).toBe(20);
    expect(caps.isogridTanksUnlocked).toBe(true);
    expect(caps.unlockedAlloys).toContain('al-li');

    const foundry = unlockFactoryTooling(state, 'autoclave-foundry', funds);
    expect(foundry.costFunds).toBe(420_000);
    expect(foundry.remainingFunds).toBe(1_400_000);
    state = foundry.state;
    funds = foundry.remainingFunds;

    caps = getFactoryCapabilities(state);
    expect(caps.fairingWingMassFactor).toBe(0.68);
    expect(caps.compositesUnlocked).toBe(true);
    expect(caps.superalloysUnlocked).toBe(true);
    expect(caps.unlockedAlloys).toContain('carbon-composite');
    expect(caps.unlockedAlloys).toContain('inconel');
    expect(caps.unlockedAlloys).toContain('niobium');

    const printer = unlockFactoryTooling(state, 'metal-3d-printer', funds);
    expect(printer.costFunds).toBe(850_000);
    expect(printer.remainingFunds).toBe(550_000);
    state = printer.state;

    caps = getFactoryCapabilities(state);
    expect(caps.engineBuildDays).toBe(3);
    expect(caps.toleranceDispersionPct).toBe(0.4);
    expect(caps.customToolingCostFactor).toBe(0.65);
    expect(caps.dmlsSinteringEnabled).toBe(true);
    expect(caps.tankDryMassFactor).toBe(0.76);
    expect(caps.fairingWingMassFactor).toBe(0.68);
  });

  it('rejects duplicate tooling unlocks, insufficient funds, and keeps non-sequential bay benefits scoped accurately', () => {
    const base = createInitialFactoryState();
    expect(() => unlockFactoryTooling(base, 'manual-lathes', 1_000_000)).toThrow(RangeError);
    expect(() => unlockFactoryTooling(base, 'cnc-5axis', 179_999)).toThrow(RangeError);

    const directPrinter = unlockFactoryTooling(base, 'metal-3d-printer', FACTORY_TOOLING_CATALOG['metal-3d-printer'].costFunds).state;
    const caps = getFactoryCapabilities(directPrinter);
    expect(caps.engineBuildDays).toBe(3);
    expect(caps.toleranceDispersionPct).toBe(0.4);
    expect(caps.customToolingCostFactor).toBe(0.65);
    expect(caps.tankDryMassFactor).toBe(1.0);
    expect(caps.isogridTanksUnlocked).toBe(false);
    expect(caps.compositesUnlocked).toBe(false);
  });
});

describe('Wright\'s Law Learning Curve & Serial Production Lines', () => {
  it('computes exact Wright\'s Law cost, build days, QA tolerance tightening, and 0.50x floor', () => {
    expect(WRIGHTS_LAW_EXPONENT).toBe(-0.18);
    expect(WRIGHTS_LAW_FLOOR).toBe(0.5);
    expect(computeLearningCurveFactor(1)).toBe(1);
    expect(computeLearningCurveFactor(2)).toBeCloseTo(Math.pow(2, -0.18), 4);
    expect(computeLearningCurveFactor(10)).toBeCloseTo(Math.pow(10, -0.18), 4);
    expect(computeLearningCurveFactor(47)).toBeCloseTo(Math.pow(47, -0.18), 4);
    expect(computeLearningCurveFactor(48)).toBe(0.5);
    expect(computeLearningCurveFactor(200)).toBe(0.5);

    const latheState = createInitialFactoryState();
    const u1 = computeSerialUnitMetrics(latheState, {
      designId: 'k1-engine', kind: 'engine', baseCostFunds: 100_000, baseToolingSetupFunds: 50_000,
    });
    expect(u1.unitNumber).toBe(1);
    expect(u1.unitCostFunds).toBe(100_000);
    expect(u1.unitBuildDays).toBe(BASE_ENGINE_BUILD_DAYS);
    expect(u1.qaTolerancePct).toBe(3.0);
    expect(u1.customToolingSetupFunds).toBe(50_000);

    const u10 = computeSerialUnitMetrics(latheState, {
      designId: 'k1-engine', kind: 'engine', baseCostFunds: 100_000, unitNumberOverride: 10,
    });
    expect(u10.unitCostFunds).toBeCloseTo(100_000 * computeLearningCurveFactor(10), 2);
    expect(u10.unitBuildDays).toBeLessThan(u1.unitBuildDays);
    expect(u10.qaTolerancePct).toBeLessThan(u1.qaTolerancePct);

    const dmlsState = unlockFactoryTooling(latheState, 'metal-3d-printer', 1_000_000).state;
    const dmlsU1 = computeSerialUnitMetrics(dmlsState, {
      designId: 'k1-engine', kind: 'engine', baseCostFunds: 100_000, baseToolingSetupFunds: 50_000,
    });
    expect(dmlsU1.unitBuildDays).toBe(3);
    expect(dmlsU1.qaTolerancePct).toBe(0.4);
    expect(dmlsU1.customToolingSetupFunds).toBe(32_500);
  });

  it('blocks unproven designs, zero-material recipes, and locked alloys/materials from serial production', () => {
    const starter = createInitialFactoryState({ aluminumKg: 5000, steelKg: 5000, superalloyKg: 1000, compositeKg: 1000 });

    expect(() => assignProductionLine(starter, {
      id: 'line-unproven', designId: 'proto-1', designName: 'Prototype', kind: 'engine',
      proven: false, baseCostFunds: 50_000, materialsPerUnit: { steelKg: 300 },
    })).toThrow(RangeError);

    expect(() => assignProductionLine(starter, {
      id: 'line-free', designId: 'free-1', designName: 'Free Rocket', kind: 'stage',
      proven: true, baseCostFunds: 50_000, materialsPerUnit: {},
    })).toThrow(RangeError);

    expect(() => assignProductionLine(starter, {
      id: 'line-superalloy', designId: 'sc-1', designName: 'Staged Combustion', kind: 'engine',
      proven: true, baseCostFunds: 120_000, materialsPerUnit: { superalloyKg: 250 }, requiredAlloys: ['inconel'],
    })).toThrow(RangeError);

    expect(() => assignProductionLine(starter, {
      id: 'line-comp', designId: 'fairing-1', designName: 'Composite Fairing', kind: 'stage',
      proven: true, baseCostFunds: 80_000, materialsPerUnit: { compositeKg: 180 },
    })).toThrow(RangeError);

    const withFoundry = unlockFactoryTooling(starter, 'autoclave-foundry', 500_000).state;
    const assigned = assignProductionLine(withFoundry, {
      id: 'line-superalloy', designId: 'sc-1', designName: 'Staged Combustion', kind: 'engine',
      proven: true, baseCostFunds: 120_000, materialsPerUnit: { superalloyKg: 250 }, requiredAlloys: ['inconel', 'niobium'],
    });
    expect(assigned.productionLines[0]?.status).toBe('active');
    expect(assigned.materials.superalloyKg).toBe(750);
  });

  it('pauses with awaiting-materials when stock runs dry and resumes automatically after deliveries without fabricating free units', () => {
    let state = createInitialFactoryState({ aluminumKg: 400, steelKg: 400 });
    state = assignProductionLine(state, {
      id: 'eng-line', designId: 'a1-engine', designName: 'A-1 Engine', kind: 'engine',
      proven: true, targetUnits: 3, baseCostFunds: 80_000,
      materialsPerUnit: { aluminumKg: 200, steelKg: 300 },
    });

    // Unit 1 consumes 200 Al + 300 Steel -> 200 Al + 100 Steel remaining (short for Unit 2).
    expect(state.materials.aluminumKg).toBe(200);
    expect(state.materials.steelKg).toBe(100);
    expect(state.productionLines[0]?.status).toBe('active');

    // Advance 60 days: Unit 1 completes at day 28, Unit 2 pauses awaiting steel.
    const step1 = advanceFactoryDays(state, 60);
    expect(step1.completedUnits).toHaveLength(1);
    expect(step1.completedUnits[0]?.unitNumber).toBe(1);
    expect(step1.completedUnits[0]?.completedDay).toBe(28);
    expect(step1.pausedLineIds).toEqual(['eng-line']);
    expect(step1.state.productionLines[0]?.status).toBe('awaiting-materials');
    expect(step1.state.productionLines[0]?.missingMaterials).toEqual(['steelKg']);
    expect(step1.state.inventory['a1-engine']?.unitsReady).toBe(1);
    expect(step1.state.materials.steelKg).toBe(100);

    // Advancing more days without delivering steel fabricates zero free engines.
    const stalled = advanceFactoryDays(step1.state, 100);
    expect(stalled.completedUnits).toHaveLength(0);
    expect(stalled.state.inventory['a1-engine']?.unitsReady).toBe(1);

    // Deliver enough materials for units 2 and 3; Wright's Law makes them faster, cheaper, and tighter tolerance.
    const restocked = deliverMaterials(stalled.state, { aluminumKg: 400, steelKg: 600 });
    const step2 = advanceFactoryDays(restocked, 60);
    expect(step2.completedUnits).toHaveLength(2);
    expect(step2.completedUnits[0]?.unitNumber).toBe(2);
    expect(step2.completedUnits[1]?.unitNumber).toBe(3);
    expect(step2.completedUnits[1]!.unitCostFunds).toBeLessThan(step2.completedUnits[0]!.unitCostFunds);
    expect(step2.completedUnits[1]!.qaTolerancePct).toBeLessThan(step2.completedUnits[0]!.qaTolerancePct);
    expect(step2.state.productionLines[0]?.status).toBe('completed');
    expect(step2.state.inventory['a1-engine']?.unitsReady).toBe(3);
    expect(step2.state.inventory['a1-engine']?.totalProduced).toBe(3);

    // Pull 2 engines into VAB integration.
    const afterVab = consumeInventoryUnit(step2.state, 'a1-engine', 2);
    expect(afterVab.inventory['a1-engine']?.unitsReady).toBe(1);
    expect(afterVab.inventory['a1-engine']?.totalProduced).toBe(3);
    expect(() => consumeInventoryUnit(afterVab, 'a1-engine', 2)).toThrow(RangeError);
  });

  it('runs parallel lines across engines, stages, and satellite buses with time-step invariance and pause controls', () => {
    let base = createInitialFactoryState({ aluminumKg: 4_000, steelKg: 2_000 });
    base = unlockFactoryTooling(base, 'cnc-5axis', 500_000).state;
    base = unlockFactoryTooling(base, 'metal-3d-printer', 1_000_000).state;

    base = assignProductionLine(base, {
      id: 'l-eng', designId: 'regen-e1', designName: 'Regen E-1', kind: 'engine',
      proven: true, baseCostFunds: 90_000, materialsPerUnit: { steelKg: 150 },
    });
    base = assignProductionLine(base, {
      id: 'l-stage', designId: 'iso-s1', designName: 'Isogrid Core', kind: 'stage',
      proven: true, baseCostFunds: 240_000, baseBuildDays: 22, materialsPerUnit: { aluminumKg: 800 },
    });
    base = assignProductionLine(base, {
      id: 'l-bus', designId: 'sat-bus-1', designName: 'Comms Bus Mk1', kind: 'satellite-bus',
      proven: true, baseCostFunds: 110_000, baseBuildDays: 11, materialsPerUnit: { aluminumKg: 120 },
    });

    // Single 15-day jump matches 15 daily steps identically.
    const jump = advanceFactoryDays(base, 15);
    let stepped = base;
    let totalStepUnits = 0;
    for (let d = 0; d < 15; d++) {
      const r = advanceFactoryDays(stepped, 1);
      stepped = r.state;
      totalStepUnits += r.completedUnits.length;
    }
    expect(totalStepUnits).toBe(jump.completedUnits.length);
    expect(stepped.inventory).toEqual(jump.state.inventory);
    expect(stepped.materials).toEqual(jump.state.materials);
    expect(jump.state.inventory['regen-e1']!.unitsReady).toBeGreaterThanOrEqual(5);
    expect(jump.state.inventory['iso-s1']!.unitsReady).toBeGreaterThanOrEqual(1);
    expect(jump.state.inventory['sat-bus-1']!.unitsReady).toBeGreaterThanOrEqual(3);

    // Pause and remove controls work cleanly.
    const paused = setProductionLinePaused(jump.state, 'l-eng', true);
    expect(paused.productionLines.find(l => l.id === 'l-eng')?.status).toBe('paused');
    const afterPausedAdvance = advanceFactoryDays(paused, 10);
    expect(afterPausedAdvance.state.inventory['regen-e1']?.unitsReady).toBe(jump.state.inventory['regen-e1']?.unitsReady);
    const removed = removeProductionLine(afterPausedAdvance.state, 'l-eng');
    expect(removed.productionLines.some(l => l.id === 'l-eng')).toBe(false);
  });
});

describe('Upgradable Test Stand Instrumentation (Lv 1 / Lv 2 / Lv 3)', () => {
  it('progresses from Concrete Bunker (1.0x) to 10 kHz DAQ ($140k, 2.5x) to Optical X-Ray & Vacuum Cell ($380k, 4.0x)', () => {
    const lv1 = createInitialFactoryState();
    const spec1 = getTestStandInstrumentation(lv1);
    expect(spec1.level).toBe(1);
    expect(spec1.faultDiscoverySpeedMultiplier).toBe(1.0);
    expect(spec1.acousticFftEnabled).toBe(false);
    expect(spec1.thermalXRayEnabled).toBe(false);
    expect(spec1.vacuumCellEnabled).toBe(false);
    expect(spec1.firesToIsolateComplexFault).toBe(3);

    const eval1 = evaluateTestStandCapability(1, 20);
    expect(eval1.effectiveFaultDiscoveryBurnSec).toBe(20);
    expect(eval1.vacuumCellEnabled).toBe(false);

    const up2 = upgradeTestStandInstrumentation(lv1, 2, 600_000);
    expect(up2.costFunds).toBe(140_000);
    expect(up2.remainingFunds).toBe(460_000);
    const spec2 = getTestStandInstrumentation(up2.state);
    expect(spec2.faultDiscoverySpeedMultiplier).toBe(2.5);
    expect(spec2.acousticFftEnabled).toBe(true);
    expect(spec2.thermalXRayEnabled).toBe(false);
    expect(spec2.vacuumCellEnabled).toBe(false);
    expect(spec2.firesToIsolateComplexFault).toBe(1);
    expect(evaluateTestStandCapability(2, 20).effectiveFaultDiscoveryBurnSec).toBe(50);

    const up3 = upgradeTestStandInstrumentation(up2.state, 3, up2.remainingFunds);
    expect(up3.costFunds).toBe(380_000);
    expect(up3.remainingFunds).toBe(80_000);
    const spec3 = getTestStandInstrumentation(up3.state);
    expect(spec3.faultDiscoverySpeedMultiplier).toBe(4.0);
    expect(spec3.acousticFftEnabled).toBe(true);
    expect(spec3.thermalXRayEnabled).toBe(true);
    expect(spec3.vacuumCellEnabled).toBe(true);
    expect(evaluateTestStandCapability(3, 20).effectiveFaultDiscoveryBurnSec).toBe(80);
  });

  it('prevents skip-discount exploits when jumping Lv 1 -> Lv 3 directly and rejects invalid upgrades', () => {
    const lv1 = createInitialFactoryState();
    const expectedCombined = TEST_STAND_INSTRUMENTATION[2].upgradeCostFunds + TEST_STAND_INSTRUMENTATION[3].upgradeCostFunds;
    expect(expectedCombined).toBe(520_000);
    expect(() => upgradeTestStandInstrumentation(lv1, 3, 500_000)).toThrow(RangeError);

    const direct3 = upgradeTestStandInstrumentation(lv1, 3, 600_000);
    expect(direct3.costFunds).toBe(520_000);
    expect(direct3.remainingFunds).toBe(80_000);
    expect(() => upgradeTestStandInstrumentation(direct3.state, 2, 1_000_000)).toThrow(RangeError);
    expect(() => upgradeTestStandInstrumentation(direct3.state, 3, 1_000_000)).toThrow(RangeError);
  });
});

describe('Pure JSON Serialization & Legacy Migration', () => {
  it('round-trips full factory state losslessly through JSON', () => {
    let state = createInitialFactoryState({ aluminumKg: 1200, steelKg: 900, titaniumKg: 300 });
    state = unlockFactoryTooling(state, 'cnc-5axis', 500_000).state;
    state = upgradeTestStandInstrumentation(state, 2, 500_000).state;
    state = assignProductionLine(state, {
      id: 'line-1', designId: 'k2-eng', designName: 'K-2 Engine', kind: 'engine',
      proven: true, targetUnits: 4, baseCostFunds: 95_000, materialsPerUnit: { steelKg: 250, titaniumKg: 50 },
      requiredAlloys: ['steel', 'titanium'],
    });
    state = advanceFactoryDays(state, 25).state;

    const json = serializeFactoryState(state);
    const restored = deserializeFactoryState(json);
    expect(restored).toEqual(state);
  });

  it('safely migrates null, corrupt, or partial legacy save payloads', () => {
    expect(migrateFactoryState(null)).toEqual(createInitialFactoryState());
    expect(migrateFactoryState(undefined)).toEqual(createInitialFactoryState());
    expect(deserializeFactoryState('{not valid json')).toEqual(createInitialFactoryState());

    const migrated = migrateFactoryState({
      day: 42.5,
      unlockedTooling: ['autoclave-foundry', 'unknown-bay'],
      testStandInstrumentLevel: 99,
      materials: { aluminumKg: 500, steelKg: -10, superalloyKg: Number.NaN },
      cumulativeUnitsProduced: { 'k1-eng': 7, bad: -3 },
    });
    expect(migrated.day).toBe(42.5);
    expect(migrated.unlockedTooling).toEqual(['manual-lathes', 'autoclave-foundry']);
    expect(migrated.testStandInstrumentLevel).toBe(1);
    expect(migrated.materials).toEqual({
      aluminumKg: 500, steelKg: 0, titaniumKg: 0, superalloyKg: 0, compositeKg: 0,
    });
    expect(migrated.cumulativeUnitsProduced).toEqual({ 'k1-eng': 7 });
  });
});
