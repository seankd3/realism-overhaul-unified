import { describe, expect, it, vi } from 'vitest';
import type { RocketDesign } from '../../src/contracts/engine.ts';
import type { PartBlueprint, VesselBlueprint } from '../../src/contracts/hardware.ts';
import { SOUNDING_0 } from '../../src/data/craft.ts';
import { BASE_CAPABILITIES } from '../../src/data/tech.ts';
import {
  createLocalFactoryPort,
  FACTORY_LINE_TEMPLATES,
  handleLabFactoryClick,
  LabFactoryController,
  renderLabFactoryPanel,
  type FactoryCommandPort,
} from '../../src/facilities/lab/index.ts';
import {
  analyzeForStand,
  DEFAULT_JET_DESIGN,
  DEFAULT_ROCKET_DESIGN,
  evaluateTestStandArchitectureView,
  renderTestStandArchitectureHtml,
  TestStandArchitecturePanel,
  TestStandRunner,
  type TestStandArchitectureSelection,
  type TestStandArchitectureViewModel,
} from '../../src/facilities/teststand/index.ts';
import { computeStructuralDryMassKg } from '../../src/facilities/vab/vabParts.ts';
import {
  advanceFactoryDays,
  assignProductionLine,
  computeLearningCurveFactor,
  createInitialFactoryState,
  deliverMaterials,
  evaluateTestStandCapability,
  FACTORY_TOOLING_CATALOG,
  getFactoryCapabilities,
  TEST_STAND_INSTRUMENTATION,
} from '../../src/program/factoryAndTooling.ts';
import { createEngineMaturity } from '../../src/program/hardwareFaults.ts';
import { GameSession } from '../../src/program/session.ts';
import {
  GIMBAL_ACTUATOR_SPECS,
  IGNITER_SPECS,
  INJECTOR_SPECS,
  REFERENCE_AMBIENT_PRESSURES_PA,
} from '../../src/program/propulsionDesign.ts';
import { sweepBurnEnvelope } from '../../src/sim/mechanicalPrimitives.ts';

function createSessionPort(session: GameSession): FactoryCommandPort {
  return {
    getState: () => session.getFactory(),
    getFunds: () => session.getProgramState().funds,
    getCalendarDate: () => session.getSnapshot().calendarDate,
    unlockTooling: (id) => session.unlockFactoryTooling(id),
    upgradeTestStand: (lvl) => session.upgradeTestStandInstrumentation(lvl),
    deliver: (d) => session.deliverFactoryMaterials(d),
    assignLine: (input) => session.assignFactoryProductionLine(input),
    advanceDays: (days) => session.advanceFactoryDays(days),
    togglePause: (id, paused) => session.setFactoryProductionLinePaused(id, paused),
    removeLine: (id) => session.removeFactoryProductionLine(id),
  };
}

function makeMockElement() {
  return Object.assign(new EventTarget(), {
    innerHTML: '',
    hidden: false,
    dataset: {} as Record<string, string>,
  }) as unknown as HTMLElement;
}

function makeMockButton(dataset: Record<string, string>, disabled = false): HTMLButtonElement {
  const btn = {
    dataset,
    disabled,
    closest(selector: string) {
      return selector === 'button' ? btn : null;
    },
  };
  return btn as unknown as HTMLButtonElement;
}

function dispatchButtonClick(host: HTMLElement, dataset: Record<string, string>, disabled = false): void {
  const target = makeMockButton(dataset, disabled);
  const event = new Event('click');
  Object.defineProperty(event, 'target', { value: target });
  host.dispatchEvent(event);
}

const VACUUM_UPPER_BELL: RocketDesign = {
  kind: 'rocket',
  propellant: 'hydrolox',
  cycle: 'expander',
  chamberPressureBar: 90,
  throatDiameterM: 0.14,
  expansionRatio: 85,
  cooling: 'regenerative',
  nozzleAlloy: 'nozzle-alloy',
};

const KEROLOX_BOOSTER: RocketDesign = {
  kind: 'rocket',
  propellant: 'kerolox',
  cycle: 'gas-generator',
  chamberPressureBar: 95,
  throatDiameterM: 0.25,
  expansionRatio: 16,
  cooling: 'regenerative',
  nozzleAlloy: 'nozzle-alloy',
};

const METHALOX_BOOSTER: RocketDesign = {
  kind: 'rocket',
  propellant: 'methalox',
  cycle: 'full-flow',
  chamberPressureBar: 220,
  throatDiameterM: 0.24,
  expansionRatio: 20,
  cooling: 'regenerative',
  nozzleAlloy: 'nozzle-alloy',
};

describe('Wave 10-B Test Stand Propulsion Architecture & Instrumentation Wiring', () => {
  it('wires Injector, Igniter, TVC Gimbal, and Test Environment directly from propulsionDesign.ts & factoryAndTooling.ts', () => {
    const host = makeMockElement();
    const selections: TestStandArchitectureSelection[] = [];
    const viewModels: TestStandArchitectureViewModel[] = [];
    const instrumentLevels: number[] = [];

    const panel = new TestStandArchitecturePanel(host, {
      onSelectionChange(sel, vm) {
        selections.push(sel);
        viewModels.push(vm);
      },
      onInstrumentationChange(lvl) {
        instrumentLevels.push(lvl);
      },
    });

    const initial = panel.update({
      design: METHALOX_BOOSTER,
      capabilities: BASE_CAPABILITIES,
      instrumentLevel: 1,
      throttle: 1,
      burnSec: 30,
    });

    expect(initial.profile?.minThrottle).toBe(INJECTOR_SPECS['impinging-plate'].minThrottle);
    expect(initial.profile?.restarts).toBe(IGNITER_SPECS['ground-torch'].restarts);
    expect(initial.profile?.gimbalDeg).toBe(GIMBAL_ACTUATOR_SPECS['hydraulic-tvc'].defaultGimbalDeg);
    expect(initial.standCapability).toEqual(evaluateTestStandCapability(1, 30));
    expect(host.innerHTML).toContain('Impinging 80%');
    expect(host.innerHTML).toContain('Coaxial Swirl 50%');
    expect(host.innerHTML).toContain('Pintle 12%');
    expect(host.innerHTML).toContain('Lv 1 Bunker');

    // Select Pintle 12% + Spark ∞ + Electromechanical TVC via click events
    dispatchButtonClick(host, { archInjector: 'pintle' });
    dispatchButtonClick(host, { archIgniter: 'spark-torch' });
    dispatchButtonClick(host, { archGimbal: 'electromechanical-tvc' });

    const latest = viewModels[viewModels.length - 1]!;
    expect(latest.profile?.minThrottle).toBe(0.12);
    expect(latest.profile?.restarts).toBe(99);
    expect(latest.profile?.gimbalDeg).toBe(12);
    expect(latest.profile?.requiresUllageSettling).toBe(true);
    expect(latest.profile?.totalPowerBusWatts).toBe(
      IGNITER_SPECS['spark-torch'].powerBusWatts + GIMBAL_ACTUATOR_SPECS['electromechanical-tvc'].powerBusWatts,
    );
    expect(host.innerHTML).toContain('12%');
    expect(host.innerHTML).toContain('∞ (Ullage)');

    // Upgrade instrumentation via single priced Upgrade button (no clickable data-stand-level buttons)
    expect(host.innerHTML).not.toContain('data-stand-level');
    expect(host.innerHTML).toContain('data-stand-tier="1"');
    expect(host.innerHTML).toContain('data-stand-upgrade="2"');
    dispatchButtonClick(host, { standUpgrade: '2' });
    panel.update({
      design: METHALOX_BOOSTER,
      capabilities: BASE_CAPABILITIES,
      instrumentLevel: 2,
      throttle: 1,
      burnSec: 30,
    });
    expect(host.innerHTML).toContain('data-stand-upgrade="3"');
    dispatchButtonClick(host, { standUpgrade: '3' });
    expect(instrumentLevels).toEqual([2, 3]);
    expect(selections).toHaveLength(3);

    // Low funds disables the priced upgrade button and shows clear status line
    const lowFundsHost = makeMockElement();
    const lowFundsPanel = new TestStandArchitecturePanel(lowFundsHost, {
      onSelectionChange: () => {},
      onInstrumentationChange: () => 'Insufficient funds for Test Stand Lv 2',
    });
    const lowVm = lowFundsPanel.update({
      design: DEFAULT_ROCKET_DESIGN,
      capabilities: BASE_CAPABILITIES,
      instrumentLevel: 1,
      availableFunds: 50_000,
    });
    expect(lowVm.canAffordNextUpgrade).toBe(false);
    expect(lowFundsHost.innerHTML).toContain('data-stand-upgrade="2" disabled');
    expect(lowFundsHost.innerHTML).toContain('Insufficient funds');
  });

  it('flags Summerfield flow separation on sea-level vacuum bells and clears in Lv 3 Vacuum Cell', () => {
    const slView = evaluateTestStandArchitectureView({
      design: VACUUM_UPPER_BELL,
      capabilities: BASE_CAPABILITIES,
      selection: {
        injector: 'coaxial-swirl',
        igniter: 'spark-torch',
        gimbalActuator: 'electromechanical-tvc',
        environment: 'aurelia',
      },
      instrumentLevel: 1,
      throttle: 1,
      burnSec: 30,
    });

    expect(slView.ambientPressurePa).toBe(REFERENCE_AMBIENT_PRESSURES_PA.aurelia);
    expect(slView.profile?.nozzleSeparation.separated).toBe(true);
    expect(slView.profile?.nozzleSeparation.requiresVacuumTestCell).toBe(true);
    const slHtml = renderTestStandArchitectureHtml(slView);
    expect(slHtml).toContain('SEPARATED');
    expect(slHtml).toContain('Vacuum Test Cell');

    // Previewing Vacuum Cell on Lv 1 stand removes separation in model but flags Lv 3 stand requirement
    const vacPreviewLv1 = evaluateTestStandArchitectureView({
      design: VACUUM_UPPER_BELL,
      capabilities: BASE_CAPABILITIES,
      selection: {
        injector: 'coaxial-swirl',
        igniter: 'spark-torch',
        gimbalActuator: 'electromechanical-tvc',
        environment: 'vacuum',
      },
      instrumentLevel: 1,
      throttle: 1,
      burnSec: 30,
    });
    expect(vacPreviewLv1.profile?.nozzleSeparation.separated).toBe(false);
    expect(vacPreviewLv1.vacuumCellLocked).toBe(true);
    expect(renderTestStandArchitectureHtml(vacPreviewLv1)).toContain('upgrade stand to Lv 3 Vacuum Cell');

    // Lv 3 Vacuum Cell clears both separation and stand gating, and boosts discovery 4.0x
    const vacLv3 = evaluateTestStandArchitectureView({
      design: VACUUM_UPPER_BELL,
      capabilities: BASE_CAPABILITIES,
      selection: {
        injector: 'coaxial-swirl',
        igniter: 'spark-torch',
        gimbalActuator: 'electromechanical-tvc',
        environment: 'vacuum',
      },
      instrumentLevel: 3,
      throttle: 1,
      burnSec: 30,
    });
    expect(vacLv3.vacuumCellLocked).toBe(false);
    expect(vacLv3.standCapability.vacuumCellEnabled).toBe(true);
    expect(vacLv3.standCapability.faultDiscoverySpeedMultiplier).toBe(4.0);
    expect(vacLv3.standCapability.effectiveFaultDiscoveryBurnSec).toBe(120);
    expect(renderTestStandArchitectureHtml(vacLv3)).toContain('Vac Cell Ready');
    expect(renderTestStandArchitectureHtml(vacLv3)).toContain('MAX INSTRUMENTATION ✓');
  });

  it('shows soot/refurbishment wear contrast across propellants and renders instrumentation cleanly for jets', () => {
    const keroView = evaluateTestStandArchitectureView({
      design: KEROLOX_BOOSTER,
      capabilities: BASE_CAPABILITIES,
      selection: { injector: 'pintle', igniter: 'hypergolic-teateb', gimbalActuator: 'hydraulic-tvc', environment: 'veridis' },
      instrumentLevel: 2,
      burnSec: 20,
    });
    const methaView = evaluateTestStandArchitectureView({
      design: METHALOX_BOOSTER,
      capabilities: BASE_CAPABILITIES,
      selection: { injector: 'pintle', igniter: 'spark-torch', gimbalActuator: 'electromechanical-tvc', environment: 'kestrel' },
      instrumentLevel: 2,
      burnSec: 20,
    });
    expect(keroView.profile!.refurbishment.sootLevel).toBe('heavy');
    expect(methaView.profile!.refurbishment.sootLevel).toBe('trace');
    expect(keroView.profile!.refurbishment.turnaroundHours).toBeGreaterThan(methaView.profile!.refurbishment.turnaroundHours);
    expect(keroView.profile!.nozzleSeparation.separated).toBe(true); // 2.4 bar Veridis separates 16:1 bell
    expect(methaView.profile!.nozzleSeparation.separated).toBe(false); // 0.036 bar Kestrel attached

    const jetView = evaluateTestStandArchitectureView({
      design: DEFAULT_JET_DESIGN,
      capabilities: BASE_CAPABILITIES,
      selection: { injector: 'pintle', igniter: 'spark-torch', gimbalActuator: 'fixed', environment: 'aurelia' },
      instrumentLevel: 2,
      burnSec: 20,
    });
    expect(jetView.isRocket).toBe(false);
    expect(jetView.profile).toBeNull();
    expect(jetView.standCapability.acousticFftEnabled).toBe(true);
    expect(renderTestStandArchitectureHtml(jetView)).toContain('10 kHz FFT');
    expect(renderTestStandArchitectureHtml(jetView)).not.toContain('data-propulsion-arch');

    // Default rocket design remains cleanly evaluable
    const defaultView = evaluateTestStandArchitectureView({
      design: DEFAULT_ROCKET_DESIGN,
      capabilities: BASE_CAPABILITIES,
      selection: { injector: 'impinging-plate', igniter: 'ground-torch', gimbalActuator: 'hydraulic-tvc', environment: 'aurelia' },
      instrumentLevel: 1,
    });
    expect(defaultView.profile?.nozzleSeparation.separated).toBe(false);
  });
});

describe('Wave 10-B Engineering Lab Rocket Factory & Serial Production Wiring', () => {
  it('progresses tooling tiers, test stand instrumentation, material stocks, and Wright\'s Law serial production', () => {
    const controller = new LabFactoryController({
      factoryPort: createLocalFactoryPort(2_500_000, createInitialFactoryState()),
    });

    // Initial baseline: Manual Lathes (0% reduction, ±3.0%, 28d) and Lv 1 Bunker
    let html = renderLabFactoryPanel(controller);
    expect(html).toContain('±3.0%');
    expect(html).toContain('28d');
    expect(html).toContain('Lv 1');

    // Unlock 5-Axis Isogrid CNC (-24% tank mass, ±0.8%, 20d)
    expect(handleLabFactoryClick(controller, makeMockButton({ factoryUnlock: 'cnc-5axis' }))).toBe(true);
    let caps = getFactoryCapabilities(controller.getState());
    expect(caps.tankDryMassFactor).toBe(0.76);
    expect(caps.toleranceDispersionPct).toBe(0.8);
    expect(controller.getAvailableFunds()).toBe(2_500_000 - FACTORY_TOOLING_CATALOG['cnc-5axis'].costFunds);

    // Unlock Autoclave Foundry & Metal 3D Printers (3d engine build, ±0.4%)
    expect(handleLabFactoryClick(controller, makeMockButton({ factoryUnlock: 'autoclave-foundry' }))).toBe(true);
    expect(handleLabFactoryClick(controller, makeMockButton({ factoryUnlock: 'metal-3d-printer' }))).toBe(true);
    caps = getFactoryCapabilities(controller.getState());
    expect(caps.engineBuildDays).toBe(3);
    expect(caps.toleranceDispersionPct).toBe(0.4);
    expect(caps.fairingWingMassFactor).toBe(0.68);

    // Upgrade Test Stand Instrumentation Lv 1 -> Lv 2 -> Lv 3
    expect(handleLabFactoryClick(controller, makeMockButton({ factoryStand: '2' }))).toBe(true);
    expect(handleLabFactoryClick(controller, makeMockButton({ factoryStand: '3' }))).toBe(true);
    expect(controller.getState().testStandInstrumentLevel).toBe(3);

    html = renderLabFactoryPanel(controller);
    expect(html).toContain('-24%');
    expect(html).toContain('-32%');
    expect(html).toContain('±0.4%');
    expect(html).toContain('3d');
    expect(html).toContain('Lv 3');

    // Assign proven K-1A Sustainer Engine line with 0 raw stock -> awaits materials without free fabrication
    expect(FACTORY_LINE_TEMPLATES.some(t => t.id === 'k1a-engine')).toBe(true);
    expect(handleLabFactoryClick(controller, makeMockButton({ factoryAssign: 'k1a-engine' }))).toBe(true);
    expect(controller.getState().productionLines[0]?.status).toBe('awaiting-materials');

    expect(handleLabFactoryClick(controller, makeMockButton({ factoryAdvance: '30' }))).toBe(true);
    expect(controller.getState().inventory['k1a-sustainer']).toBeUndefined();

    // Deliver real Aluminum & Steel stocks and run +30d production -> Wright's Law serial output
    expect(handleLabFactoryClick(controller, makeMockButton({ factoryDeliver: 'aluminumKg' }))).toBe(true);
    expect(handleLabFactoryClick(controller, makeMockButton({ factoryDeliver: 'aluminumKg' }))).toBe(true);
    expect(handleLabFactoryClick(controller, makeMockButton({ factoryDeliver: 'steelKg' }))).toBe(true);
    expect(handleLabFactoryClick(controller, makeMockButton({ factoryDeliver: 'steelKg' }))).toBe(true);
    expect(handleLabFactoryClick(controller, makeMockButton({ factoryDeliver: 'steelKg' }))).toBe(true);

    const advance = controller.advanceDays(30);
    expect(advance.ok).toBe(true);
    expect(advance.advanceResult!.completedUnits.length).toBeGreaterThanOrEqual(4);
    const units = advance.advanceResult!.completedUnits;
    expect(units[units.length - 1]!.unitCostFunds).toBeLessThan(units[0]!.unitCostFunds);
    expect(units[units.length - 1]!.qaTolerancePct).toBeLessThan(units[0]!.qaTolerancePct);

    const nextUnit = (controller.getState().cumulativeUnitsProduced['k1a-sustainer'] ?? 0) + 1;
    const expectedWrightPct = Math.round(computeLearningCurveFactor(nextUnit) * 100);
    const rendered = renderLabFactoryPanel(controller);
    expect(rendered).toContain(`Wright's Law <strong>${expectedWrightPct}%</strong>`);
    expect(rendered).toContain('K-1A Sustainer Engine');
  });

  it('respects live external funds callbacks and rejects unaffordable tooling or stand upgrades', () => {
    const port = createLocalFactoryPort(200_000);
    const onChange = vi.fn();
    const controller = new LabFactoryController({
      factoryPort: port,
      onStateChange: onChange,
    });

    // Can afford 5-Axis CNC ($180k) -> leaves $20k
    const cnc = controller.unlockTooling('cnc-5axis');
    expect(cnc.ok).toBe(true);
    expect(controller.getAvailableFunds()).toBe(20_000);
    expect(onChange).toHaveBeenCalledTimes(1);

    // Cannot afford Test Stand Lv 2 ($140k) with $20k remaining -> cleanly blocked
    const standFail = controller.upgradeTestStand(2);
    expect(standFail.ok).toBe(false);
    expect(controller.getState().testStandInstrumentLevel).toBe(1);
    expect(onChange).toHaveBeenCalledTimes(1);

    // Replenish live funds -> Lv 2 upgrade succeeds and deducts exact $140k
    port.setFunds(500_000);
    const standOk = controller.upgradeTestStand(2);
    expect(standOk.ok).toBe(true);
    expect(controller.getState().testStandInstrumentLevel).toBe(2);
    expect(controller.getAvailableFunds()).toBe(500_000 - TEST_STAND_INSTRUMENTATION[2].upgradeCostFunds);
  });
});

describe('Wave 10 GameSession Factory Persistence & Lab/TestStand Sync', () => {
  it('persists factory tooling, materials, serial lines, and test stand level across toJSON/fromJSON and migrates legacy saves', () => {
    const session = new GameSession('Karman Works');
    const startFunds = session.getSnapshot().funds;
    expect(session.getFactory().unlockedTooling).toEqual(['manual-lathes']);
    expect(session.getFactory().testStandInstrumentLevel).toBe(1);

    // Unlock 5-Axis CNC ($180k) and Test Stand Lv 2 ($140k) against real program funds
    const cnc = session.unlockFactoryTooling('cnc-5axis');
    expect(cnc.costFunds).toBe(FACTORY_TOOLING_CATALOG['cnc-5axis'].costFunds);
    expect(session.getSnapshot().funds).toBe(startFunds - 180_000);

    const standLv2 = session.upgradeTestStandInstrumentation(2);
    expect(standLv2.costFunds).toBe(TEST_STAND_INSTRUMENTATION[2].upgradeCostFunds);
    expect(session.getSnapshot().funds).toBe(startFunds - 180_000 - 140_000);
    expect(session.getFactory().testStandInstrumentLevel).toBe(2);

    // Duplicate unlock or downgrade throws without mutating funds/state
    expect(() => session.unlockFactoryTooling('cnc-5axis')).toThrow(RangeError);
    expect(() => session.upgradeTestStandInstrumentation(2)).toThrow(RangeError);
    expect(session.getSnapshot().funds).toBe(startFunds - 320_000);

    // Deliver materials & assign serial line, then verify unified calendar advance ticks production
    session.deliverFactoryMaterials({ aluminumKg: 500, steelKg: 1_000 });
    session.assignFactoryProductionLine({
      id: 'line-k1a-1',
      designId: 'k1a-sustainer',
      designName: 'K-1A Sustainer Engine',
      kind: 'engine',
      proven: true,
      baseCostFunds: 85_000,
      materialsPerUnit: { aluminumKg: 180, steelKg: 280 },
      requiredAlloys: ['aluminum', 'steel'],
    });

    const beforeDate = session.getSnapshot().calendarDate;
    // waitDays (spaceport/general calendar) must automatically advance active factory lines!
    session.waitDays(10);
    expect(session.getFactory().day).toBe(10);
    expect(session.getFactory().productionLines[0]?.progressDays).toBe(10);

    // advanceFactoryDays advances BOTH GameSession calendar AND factory production (20d total under CNC -> completes Unit #1!)
    const adv = session.advanceFactoryDays(15);
    expect(adv.completedUnits).toHaveLength(1);
    expect(session.getFactory().day).toBe(25);
    expect(session.getFactory().inventory['k1a-sustainer']?.unitsReady).toBe(1);
    expect(session.getSnapshot().calendarDate).not.toBe(beforeDate);

    // recordFlightDebrief also advances unified calendar & active factory serial lines
    const dayBeforeDebrief = session.getFactory().day;
    session.recordFlightDebrief({
      craftName: 'Karman-0',
      siteId: 'cape',
      durationSec: 120,
      peakAltitudeM: 20_000,
      peakMach: 1.5,
      peakDynamicPressurePa: 20_000,
      peakGLoad: 3,
    });
    expect(session.getFactory().day).toBeGreaterThanOrEqual(dayBeforeDebrief + 2);

    // Round-trip persistence via toJSON / fromJSON
    const raw = session.toJSON();
    const restored = GameSession.fromJSON(raw);
    expect(restored.getSnapshot().funds).toBe(session.getSnapshot().funds);
    expect(restored.getFactory()).toEqual(session.getFactory());
    expect(restored.getFactory().unlockedTooling).toContain('cnc-5axis');
    expect(restored.getFactory().testStandInstrumentLevel).toBe(2);
    expect(restored.getFactory().inventory['k1a-sustainer']?.unitsReady).toBe(1);

    // Backward-compatible migration of legacy v1/v2 saves lacking a factory field
    const legacyPayload = JSON.parse(raw) as Record<string, unknown>;
    delete legacyPayload.factory;
    const migrated = GameSession.fromJSON(JSON.stringify(legacyPayload));
    expect(migrated.getFactory()).toEqual(createInitialFactoryState());
  });

  it('keeps Lab Factory & Test Stand Instrumentation strictly in sync via GameSession with zero split-brain', () => {
    const session = new GameSession('Zero Split-Brain Lab');
    const startFunds = session.getSnapshot().funds;

    const labController = new LabFactoryController({
      factoryPort: createSessionPort(session),
    });

    const standHost = makeMockElement();
    const standPanel = new TestStandArchitecturePanel(standHost, {
      onSelectionChange: () => {},
      onInstrumentationChange(targetLevel) {
        const cur = session.getFactory().testStandInstrumentLevel;
        if (targetLevel <= cur) return;
        session.upgradeTestStandInstrumentation(targetLevel);
      },
    });

    // 1. Upgrade Test Stand Lv 1 -> Lv 2 from Lab -> immediately reflected in session & Test Stand panel
    const labStandRes = labController.upgradeTestStand(2);
    expect(labStandRes.ok).toBe(true);
    expect(session.getFactory().testStandInstrumentLevel).toBe(2);
    expect(session.getProgramState().funds).toBe(startFunds - TEST_STAND_INSTRUMENTATION[2].upgradeCostFunds);

    const vmAfterLab = standPanel.update({
      design: VACUUM_UPPER_BELL,
      capabilities: BASE_CAPABILITIES,
      instrumentLevel: session.getFactory().testStandInstrumentLevel,
      burnSec: 30,
    });
    expect(vmAfterLab.instrumentLevel).toBe(2);
    expect(vmAfterLab.standCapability.acousticFftEnabled).toBe(true);

    // 2. Upgrade Test Stand Lv 2 -> Lv 3 from Test Stand panel -> immediately reflected in session & Lab controller
    dispatchButtonClick(standHost, { standUpgrade: '3' });
    expect(session.getFactory().testStandInstrumentLevel).toBe(3);
    expect(labController.getState().testStandInstrumentLevel).toBe(3);
    expect(labController.getAvailableFunds()).toBe(
      startFunds - TEST_STAND_INSTRUMENTATION[2].upgradeCostFunds - TEST_STAND_INSTRUMENTATION[3].upgradeCostFunds,
    );

    // 3. Assign a line, reload session, and assign a second line of same template without line-ID collision
    expect(labController.deliver({ aluminumKg: 500, steelKg: 500 }).ok).toBe(true);
    expect(labController.assignTemplateLine('k1a-engine').ok).toBe(true);
    const reloaded = GameSession.fromJSON(session.toJSON());
    const reloadedController = new LabFactoryController({
      factoryPort: createSessionPort(reloaded),
    });
    const secondLine = reloadedController.assignTemplateLine('k1a-engine');
    expect(secondLine.ok).toBe(true);
    expect(reloaded.getFactory().productionLines).toHaveLength(2);
    expect(new Set(reloaded.getFactory().productionLines.map(l => l.id)).size).toBe(2);
  });
});

describe('Wave 10 Root-Cause Integration Checks (B1–B4, N2)', () => {
  it('B1: keeps Pintle + Spark Torch + Electromechanical TVC unlocked, fires cleanly, and certifies EngineSpec with gimbalRangeDeg > 0', () => {
    const session = new GameSession('Ruling 21 Propulsion');
    const caps = session.getCapabilities();
    const view = evaluateTestStandArchitectureView({
      design: DEFAULT_ROCKET_DESIGN,
      capabilities: caps,
      selection: {
        injector: 'pintle',
        igniter: 'spark-torch',
        gimbalActuator: 'electromechanical-tvc',
        environment: 'aurelia',
      },
      instrumentLevel: 1,
    });
    const arch = view.profile!;

    const design = arch.effectiveDesign;
    expect(design.kind).toBe('rocket');
    if (design.cycle !== 'solid') {
      expect(design.minThrottle).toBe(0.12);
      expect(design.restarts).toBe(99);
    }
    expect(design.gimbalDeg).toBe(12);

    // Day-1 rocketPoint does NOT artificially lock out minThrottle / restarts
    const analysis = analyzeForStand(design, caps, 0, REFERENCE_AMBIENT_PRESSURES_PA.aurelia);
    expect(analysis.unlocked).toBe(true);
    expect(analysis.kind === 'rocket' && analysis.flowSeparation).toBe(arch.nozzleSeparation.separated);

    // Runner ignites and completes burn cleanly
    const runner = new TestStandRunner(design, analysis, caps, 10);
    expect(runner.ignite()).toBe(true);
    let step = runner.step(0.5);
    for (let i = 0; i < 30 && !step.finished; i++) step = runner.step(0.5);
    expect(step.outcome).toBe('completed');

    // Certifying carries gimbalRangeDeg onto EngineSpec for VAB CoM/CoT sweep & Flight TVC
    const certified = session.certifyEngine('K-1P Pintle TVC', design, 30, 1);
    expect(certified.spec.gimbalRangeDeg).toBe(12);
    const bp: VesselBlueprint = {
      ...SOUNDING_0,
      parts: SOUNDING_0.parts.map((p): PartBlueprint => (p.kind === 'engine' ? { ...p, engine: certified.spec } : p)),
    };
    const sweep = sweepBurnEnvelope(bp, { sampleCount: 5 });
    expect(sweep.maxAvailableGimbalDeg).toBe(12);
    expect(sweep.controllableAcrossFullBurn).toBe(true);
  });

  it('B2: accelerates fault discovery on Lv 2/Lv 3, blocks Lv 1 vacuum burns, and qualifies vacuum-valve-freeze in Lv 3 Vacuum Cell', () => {
    const design: RocketDesign = {
      ...DEFAULT_ROCKET_DESIGN,
      restarts: 5,
      minThrottle: 0.12,
      gimbalDeg: 12,
    };
    const analysisSl = analyzeForStand(design, BASE_CAPABILITIES, 0, REFERENCE_AMBIENT_PRESSURES_PA.aurelia);

    // Lv 1 blocks vacuum ignition with clear upgrade status
    const lv1Vac = new TestStandRunner(design, analysisSl, BASE_CAPABILITIES, 10, createEngineMaturity(design), 1, 'vacuum');
    expect(lv1Vac.ignite()).toBe(false);
    expect(lv1Vac.getState().state).toBe('failed');
    expect(lv1Vac.getState().anomalyCause).toBe('Upgrade to Lv 3 Vacuum Cell to fire vacuum tests');

    // Lv 1 7s burn does NOT cross combustion-instability (>15s), whereas Lv 2 (2.5x -> 17.5s eff) DOES!
    const lv1Short = new TestStandRunner(design, analysisSl, BASE_CAPABILITIES, 7, createEngineMaturity(design), 1, 'aurelia');
    expect(lv1Short.ignite()).toBe(true);
    let r1 = lv1Short.step(0.5);
    for (let i = 0; i < 25 && !r1.finished; i++) r1 = lv1Short.step(0.5);
    expect(r1.outcome).toBe('completed');
    expect(r1.burnEvaluation?.newlyDiscovered.map(f => f.id)).toEqual([]);

    const lv2Short = new TestStandRunner(design, analysisSl, BASE_CAPABILITIES, 7, createEngineMaturity(design), 2, 'aurelia');
    expect(lv2Short.ignite()).toBe(true);
    let r2 = lv2Short.step(0.5);
    for (let i = 0; i < 25 && !r2.finished; i++) r2 = lv2Short.step(0.5);
    expect(r2.outcome).toBe('completed');
    expect(r2.burnEvaluation?.newlyDiscovered.map(f => f.id)).toContain('combustion-instability');

    // Lv 3 Vacuum Cell fires cleanly with attached vacuum flow and discovers vacuum-valve-freeze
    const analysisVac = analyzeForStand(design, BASE_CAPABILITIES, 0, REFERENCE_AMBIENT_PRESSURES_PA.vacuum);
    expect(analysisVac.kind === 'rocket' && analysisVac.flowSeparation).toBe(false);
    const lv3Vac = new TestStandRunner(design, analysisVac, BASE_CAPABILITIES, 7, createEngineMaturity(design), 3, 'vacuum');
    expect(lv3Vac.ignite()).toBe(true);
    let r3 = lv3Vac.step(0.5);
    for (let i = 0; i < 25 && !r3.finished; i++) r3 = lv3Vac.step(0.5);
    expect(r3.outcome).toBe('completed');
    expect(r3.burnEvaluation?.newlyDiscovered.map(f => f.id)).toContain('vacuum-valve-freeze');
    expect(r3.burnEvaluation?.newlyDiscovered.map(f => f.id)).toContain('thermal-soakback');

    // B2-R1: mid-burn environment switch cannot bypass Lv 3 Vacuum Cell gate
    const lv1Mid = new TestStandRunner(design, analysisSl, BASE_CAPABILITIES, 7, createEngineMaturity(design), 1, 'aurelia');
    expect(lv1Mid.ignite()).toBe(true);
    lv1Mid.setEnvironment('vacuum');
    let rm = lv1Mid.step(0.5);
    for (let i = 0; i < 25 && !rm.finished; i++) rm = lv1Mid.step(0.5);
    expect(rm.outcome).toBe('completed');
    expect(lv1Mid.buildBurnTelemetryContext().environment).toBe('sea-level');
    expect(rm.burnEvaluation?.newlyDiscovered.map(f => f.id)).not.toContain('vacuum-valve-freeze');

    // B2-R1: jet designs remain unlocked and ignitable even when rocket preview env is 'vacuum' at Lv 1
    const jetView = evaluateTestStandArchitectureView({
      design: DEFAULT_JET_DESIGN,
      capabilities: BASE_CAPABILITIES,
      selection: { injector: 'pintle', igniter: 'hypergolic-teateb', gimbalActuator: 'hydraulic-tvc', environment: 'vacuum' },
      instrumentLevel: 1,
    });
    expect(jetView.vacuumCellLocked).toBe(false);
    const jetAnalysis = analyzeForStand(DEFAULT_JET_DESIGN, BASE_CAPABILITIES, 0);
    const jetRunner = new TestStandRunner(DEFAULT_JET_DESIGN, jetAnalysis, BASE_CAPABILITIES, 6, createEngineMaturity(DEFAULT_JET_DESIGN), 1, 'vacuum');
    expect(jetRunner.ignite()).toBe(true);

    // B2-R1: env buttons lock during active firing
    const firingHtml = renderTestStandArchitectureHtml(evaluateTestStandArchitectureView({
      design,
      capabilities: BASE_CAPABILITIES,
      selection: { injector: 'pintle', igniter: 'hypergolic-teateb', gimbalActuator: 'hydraulic-tvc', environment: 'aurelia' },
      instrumentLevel: 1,
    }), true);
    expect(firingHtml).toContain('data-arch-env="vacuum" aria-pressed="false" disabled');

    // Summerfield flow status matches TestStandArchitecturePanel across every test environment
    for (const env of ['aurelia', 'veridis', 'kestrel', 'vacuum'] as const) {
      const standAnalysis = analyzeForStand(VACUUM_UPPER_BELL, BASE_CAPABILITIES, 0, REFERENCE_AMBIENT_PRESSURES_PA[env]);
      const archView = evaluateTestStandArchitectureView({
        design: VACUUM_UPPER_BELL,
        capabilities: BASE_CAPABILITIES,
        selection: { injector: 'coaxial-swirl', igniter: 'spark-torch', gimbalActuator: 'electromechanical-tvc', environment: env },
        instrumentLevel: 3,
      });
      expect(standAnalysis.kind === 'rocket' && standAnalysis.flowSeparation).toBe(archView.profile!.nozzleSeparation.separated);
    }
  });

  it('B4 & N2: folds 5-Axis CNC into GameSession.getCapabilities() & VAB dry mass, keeps alloys tech-gated, and reactivates awaiting lines on delivery', () => {
    const session = new GameSession('CNC Mass Works');
    const tankPart = { kind: 'tank' as const, lengthM: 6, radiusM: 1, materialId: 'stainless' as const };
    const baseCaps = session.getCapabilities();
    expect(baseCaps.tankDryMassMultiplier).toBe(1);
    const baseTankMass = computeStructuralDryMassKg(tankPart, baseCaps);

    // Installing 5-Axis CNC immediately drops tankDryMassMultiplier to 0.76 (-24%) without bypassing metallurgy alloy unlocks
    session.unlockFactoryTooling('cnc-5axis');
    const cncCaps = session.getCapabilities();
    expect(cncCaps.tankDryMassMultiplier).toBe(0.76);
    expect(cncCaps.materials).toEqual(baseCaps.materials);
    expect(cncCaps.materials).not.toContain('al-bare');
    expect(computeStructuralDryMassKg(tankPart, cncCaps)).toBeLessThan(baseTankMass);
    expect(computeStructuralDryMassKg(tankPart, cncCaps)).toBe(Math.round(baseTankMass * 0.76));

    // N2: deliverMaterials immediately reactivates awaiting-materials lines and completed lines hide Pause
    let factory = createInitialFactoryState();
    factory = assignProductionLine(factory, {
      id: 'line-one', designId: 'k1a-sustainer', designName: 'K-1A Sustainer Engine', kind: 'engine',
      proven: true, targetUnits: 1, baseCostFunds: 85_000, baseBuildDays: 10,
      materialsPerUnit: { aluminumKg: 100, steelKg: 100 },
    });
    expect(factory.productionLines[0]?.status).toBe('awaiting-materials');
    factory = deliverMaterials(factory, { aluminumKg: 100, steelKg: 100 });
    expect(factory.productionLines[0]?.status).toBe('active');
    expect(factory.productionLines[0]?.missingMaterials).toEqual([]);

    const completed = advanceFactoryDays(factory, 15).state;
    expect(completed.productionLines[0]?.status).toBe('completed');
    const completedHtml = renderLabFactoryPanel(new LabFactoryController({
      factoryPort: createLocalFactoryPort(500_000, completed),
    }));
    expect(completedHtml).not.toContain('data-factory-pause=');
  });
});
