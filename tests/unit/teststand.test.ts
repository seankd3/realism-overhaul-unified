import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three/webgpu';
import type { JetDesign, RocketDesign } from '../../src/contracts/engine.ts';
import { SOUNDING_0 } from '../../src/data/craft.ts';
import { MATERIAL_IDS } from '../../src/data/materials.ts';
import { BASE_CAPABILITIES } from '../../src/data/tech.ts';
import { runBlueprintSim } from '../../src/facilities/simulator/index.ts';
import { getMaterial } from '../../src/hardware/materials.ts';
import {
  applyRootCauseFix,
  createEngineMaturity,
  evaluateBurnTelemetry,
  getEngineMaturityMetrics,
  getEngineSimUncertainty,
  HARDWARE_FAULT_CATALOG,
} from '../../src/program/hardwareFaults.ts';
import { createVerifiedKnowledgeState } from '../../src/program/simFidelity.ts';
import {
  DEFAULT_JET_DESIGN,
  DEFAULT_ROCKET_DESIGN,
  TestStandFaultPanel,
  TestStandRunner,
  TestStandScene,
  analyzeForStand,
  formatMaturityBadgeText,
} from '../../src/facilities/teststand/index.ts';
import { requirementForCooling, requirementForCycle } from '../../src/facilities/teststand/testStandConfig.ts';

function collectGeometries(root: THREE.Object3D): THREE.BufferGeometry[] {
  const list: THREE.BufferGeometry[] = [];
  root.traverse(node => {
    if (node instanceof THREE.Mesh) list.push(node.geometry);
  });
  return list;
}

describe('TestStandRunner static-fire simulation', () => {
  it('ramps chamber pressure through ignition and completes a nominal burn cleanly', () => {
    const analysis = analyzeForStand(DEFAULT_ROCKET_DESIGN, BASE_CAPABILITIES);
    expect(analysis.unlocked).toBe(true);
    expect(analysis.designMargin).toBeGreaterThan(0);

    const runner = new TestStandRunner(DEFAULT_ROCKET_DESIGN, analysis, BASE_CAPABILITIES, 30);
    expect(runner.getState().state).toBe('idle');
    expect(runner.ignite()).toBe(true);
    expect(runner.getState().state).toBe('igniting');

    // Halfway through ignition ramp: partial pressure & thrust.
    runner.step(0.6);
    const ramping = runner.getState();
    expect(ramping.state).toBe('igniting');
    expect(ramping.chamberPressureBar).toBeGreaterThan(2);
    expect(ramping.chamberPressureBar).toBeLessThan(DEFAULT_ROCKET_DESIGN.chamberPressureBar);

    // Run until completion.
    let result = runner.step(1.0);
    expect(runner.getState().state).toBe('firing');
    expect(runner.getState().chamberPressureBar).toBeGreaterThan(DEFAULT_ROCKET_DESIGN.chamberPressureBar * 0.85);

    for (let i = 0; i < 65 && !result.finished; i++) {
      result = runner.step(0.5);
    }

    const final = runner.getState();
    expect(result.finished).toBe(true);
    expect(result.outcome).toBe('completed');
    expect(final.state).toBe('completed');
    expect(final.burnSec).toBeCloseTo(30, 5);
    expect(final.peakTempK).toBeLessThan(final.tempLimitK);
    expect(final.history.length).toBeGreaterThan(40);
    expect(final.thrustN).toBe(0);
    expect(final.chamberPressureBar).toBe(0);
    expect(runner.buildStaticFireRecord().failure).toBeUndefined();
  });

  it('supports 4x accelerated burn speed cleanly', () => {
    const analysis = analyzeForStand(DEFAULT_ROCKET_DESIGN, BASE_CAPABILITIES);
    const runner = new TestStandRunner(DEFAULT_ROCKET_DESIGN, analysis, BASE_CAPABILITIES, 30);
    runner.setSpeedMultiplier(4);
    runner.ignite();

    let result = runner.step(0.5);
    for (let i = 0; i < 20 && !result.finished; i++) {
      result = runner.step(0.5);
    }
    expect(result.finished).toBe(true);
    expect(result.outcome).toBe('completed');
    expect(runner.getState().burnSec).toBeCloseTo(30, 5);
  });

  it('drives throat temp into amber and crimson when over-pressurized and lets ABORT save the article', () => {
    const hotRocket: RocketDesign = {
      ...DEFAULT_ROCKET_DESIGN,
      propellant: 'kerolox',
      chamberPressureBar: 52,
    };
    const analysis = analyzeForStand(hotRocket, BASE_CAPABILITIES);
    expect(analysis.designMargin).toBeLessThan(0);

    const runner = new TestStandRunner(hotRocket, analysis, BASE_CAPABILITIES, 30);
    runner.ignite();

    let sawAmber = false;
    let sawDanger = false;
    for (let i = 0; i < 80; i++) {
      runner.step(0.2);
      const snap = runner.getState();
      if (snap.thermalZone === 'amber') sawAmber = true;
      if (snap.thermalZone === 'crimson') {
        sawDanger = true;
        break;
      }
    }

    expect(sawAmber).toBe(true);
    expect(sawDanger).toBe(true);
    expect(runner.getState().state).toBe('firing');

    // Slam the big red ABORT switch before burn-through!
    expect(runner.abort()).toBe(true);
    const afterAbort = runner.step(0);
    const saved = runner.getState();
    expect(afterAbort.finished).toBe(true);
    expect(afterAbort.outcome).toBe('aborted');
    expect(saved.state).toBe('aborted');
    expect(saved.failureKind).toBeUndefined();
    expect(saved.burnSec).toBeGreaterThan(2);
    expect(saved.thrustN).toBe(0);
    expect(saved.chamberPressureBar).toBe(0);
    expect(saved.anomalyCause).toContain('saved test article');
    expect(runner.buildStaticFireRecord().failure).toBeUndefined();
  });

  it('triggers physical thermal failure with clear anomaly cause when over-pressure runs past redline', () => {
    const hotRocket: RocketDesign = {
      ...DEFAULT_ROCKET_DESIGN,
      propellant: 'kerolox',
      chamberPressureBar: 58,
    };
    const analysis = analyzeForStand(hotRocket, BASE_CAPABILITIES);
    const runner = new TestStandRunner(hotRocket, analysis, BASE_CAPABILITIES, 30);
    runner.ignite();

    let step = runner.step(0.5);
    for (let i = 0; i < 60 && !step.finished; i++) {
      step = runner.step(0.5);
    }

    const failed = runner.getState();
    expect(step.finished).toBe(true);
    expect(step.outcome).toBe('failed');
    expect(failed.state).toBe('failed');
    expect(failed.burnSec).toBeLessThan(30);
    expect(failed.failureKind === 'burn-through' || failed.failureKind === 'pressure-loss').toBe(true);
    expect(step.anomalyCause).toBeTruthy();
    expect(failed.anomalyCause).toMatch(/burn-through|over-pressure/i);
    expect(runner.buildStaticFireRecord().failure).toBe(failed.failureKind);
  });

  it('modulates chamber pressure, thrust, and throat heat with live interactive throttle', () => {
    const analysis = analyzeForStand(DEFAULT_ROCKET_DESIGN, BASE_CAPABILITIES);
    const runner = new TestStandRunner(DEFAULT_ROCKET_DESIGN, analysis, BASE_CAPABILITIES, 30);
    runner.ignite();
    runner.step(12);
    const full = runner.getState();

    runner.setThrottle(0.35);
    runner.step(6);
    const throttled = runner.getState();

    expect(throttled.chamberPressureBar).toBeLessThan(full.chamberPressureBar * 0.5);
    expect(throttled.thrustN).toBeLessThan(full.thrustN * 0.5);
    expect(throttled.throatTempK).toBeLessThan(full.throatTempK);
  });

  it('runs nominal and over-temperature jet static fires cleanly', () => {
    const nominalJet = analyzeForStand(DEFAULT_JET_DESIGN, BASE_CAPABILITIES);
    const runner = new TestStandRunner(DEFAULT_JET_DESIGN, nominalJet, BASE_CAPABILITIES, 20);
    runner.setSpeedMultiplier(4);
    runner.ignite();
    let res = runner.step(1);
    for (let i = 0; i < 15 && !res.finished; i++) res = runner.step(1);
    expect(res.outcome).toBe('completed');

    const hotJetDesign: JetDesign = { ...DEFAULT_JET_DESIGN, turbineInletTempK: 1380 };
    const hotJet = analyzeForStand(hotJetDesign, BASE_CAPABILITIES);
    const hotRunner = new TestStandRunner(hotJetDesign, hotJet, BASE_CAPABILITIES, 30);
    hotRunner.ignite();
    let failRes = hotRunner.step(0.5);
    for (let i = 0; i < 60 && !failRes.finished; i++) failRes = hotRunner.step(0.5);
    expect(failRes.outcome).toBe('failed');
    expect(hotRunner.getState().failureKind).toBe('turbine');
    expect(failRes.anomalyCause).toMatch(/turbine/i);
  });

  it('reliably climbs past thermal redline and fails for mildly OVERLIMIT rockets and jets (B5)', () => {
    // 38 bar on 35 bar Day-1 limit -> mild negative designMargin (~ -8.6%)
    const mildOverRocket: RocketDesign = { ...DEFAULT_ROCKET_DESIGN, chamberPressureBar: 38 };
    const rAnalysis = analyzeForStand(mildOverRocket, BASE_CAPABILITIES);
    expect(rAnalysis.designMargin).toBeLessThan(0);

    const rRunner = new TestStandRunner(mildOverRocket, rAnalysis, BASE_CAPABILITIES, 30);
    rRunner.ignite();
    let rStep = rRunner.step(0.5);
    for (let i = 0; i < 65 && !rStep.finished; i++) rStep = rRunner.step(0.5);
    expect(rStep.finished).toBe(true);
    expect(rStep.outcome).toBe('failed');
    expect(rRunner.getState().peakTempK).toBeGreaterThanOrEqual(rRunner.getState().tempLimitK);

    // 1190 K on 1150 K Day-1 limit -> mild negative designMargin (~ -3.5%)
    const mildOverJet: JetDesign = { ...DEFAULT_JET_DESIGN, turbineInletTempK: 1190 };
    const jAnalysis = analyzeForStand(mildOverJet, BASE_CAPABILITIES);
    expect(jAnalysis.designMargin).toBeLessThan(0);

    const jRunner = new TestStandRunner(mildOverJet, jAnalysis, BASE_CAPABILITIES, 30);
    jRunner.ignite();
    let jStep = jRunner.step(0.5);
    for (let i = 0; i < 65 && !jStep.finished; i++) jStep = jRunner.step(0.5);
    expect(jStep.finished).toBe(true);
    expect(jStep.outcome).toBe('failed');
    expect(jRunner.getState().failureKind).toBe('turbine');
  });

  it('updates live capabilities without wiping burn history and matches Engineering Lab T1..Tn labels (B2, B5)', () => {
    const analysis = analyzeForStand(DEFAULT_ROCKET_DESIGN, BASE_CAPABILITIES);
    const runner = new TestStandRunner(DEFAULT_ROCKET_DESIGN, analysis, BASE_CAPABILITIES, 10);
    runner.ignite();
    for (let i = 0; i < 25; i++) runner.step(0.5);
    const before = runner.getState();
    expect(before.state).toBe('completed');
    expect(before.history.length).toBeGreaterThan(5);
    expect(before.pressureLimitBar).toBe(35);

    const upgradedCaps = {
      ...BASE_CAPABILITIES,
      maxChamberPressureBar: 60,
      cycles: [...BASE_CAPABILITIES.cycles, 'gas-generator' as const],
      cooling: [...BASE_CAPABILITIES.cooling, 'regenerative' as const],
    };
    const upgradedAnalysis = analyzeForStand(DEFAULT_ROCKET_DESIGN, upgradedCaps, 10);
    runner.updateCapabilities(upgradedAnalysis, upgradedCaps);
    const after = runner.getState();
    expect(after.state).toBe('completed');
    expect(after.history.length).toBe(before.history.length);
    expect(after.pressureLimitBar).toBe(60);

    expect(requirementForCycle('gas-generator', BASE_CAPABILITIES)).toContain('T1');
    expect(requirementForCooling('regenerative', BASE_CAPABILITIES)).toContain('T1');
    expect(requirementForCycle('gas-generator', upgradedCaps)).toBeNull();
    expect(requirementForCooling('regenerative', upgradedCaps)).toBeNull();
  });
});

describe('TestStandScene 3D assembly & geometry lifecycle', () => {
  it('mounts live procedural engine + plume, animates firing visuals, and rebuilds without leaking geometries', () => {
    const scene = new THREE.Scene();
    const stand = new TestStandScene(scene, 'twilight');

    const rocketAnalysis = analyzeForStand(DEFAULT_ROCKET_DESIGN, BASE_CAPABILITIES);
    stand.setDesign(DEFAULT_ROCKET_DESIGN, rocketAnalysis, 'K-1A');

    const firstEngine = stand.getEngineMesh()!;
    const firstPlume = stand.getPlume()!;
    expect(firstEngine).toBeTruthy();
    expect(firstPlume.parent).toBe(firstEngine.plumeAnchor);
    expect(firstPlume.visible).toBe(false);

    // Drive active firing frame and confirm plume lights up.
    const runner = new TestStandRunner(DEFAULT_ROCKET_DESIGN, rocketAnalysis, BASE_CAPABILITIES, 30);
    runner.ignite();
    runner.step(2);
    stand.update(0.1, runner.getState());
    expect(firstPlume.visible).toBe(true);

    // Spy on every geometry of the first engine + plume and verify none of the shared library materials are disposed.
    const firstGeos = collectGeometries(firstEngine);
    expect(firstGeos.length).toBeGreaterThan(1);
    const geoSpies = firstGeos.map(g => vi.spyOn(g, 'dispose'));
    const sharedMatSpies = MATERIAL_IDS.map(id => vi.spyOn(getMaterial(id), 'dispose'));

    // Rebuild with a high-expansion gas-generator rocket, then a jet engine.
    const variantRocket: RocketDesign = {
      ...DEFAULT_ROCKET_DESIGN,
      cycle: 'gas-generator',
      propellant: 'kerolox',
      expansionRatio: 28,
      nozzleAlloy: 'nozzle-alloy',
      cooling: 'regenerative',
    };
    stand.setDesign(variantRocket, analyzeForStand(variantRocket, BASE_CAPABILITIES), 'K-2 GG');
    for (const spy of geoSpies) expect(spy).toHaveBeenCalledOnce();
    for (const spy of sharedMatSpies) expect(spy).not.toHaveBeenCalled();
    expect(stand.engineMount.children).toHaveLength(1);
    expect(stand.getEngineMesh()).not.toBe(firstEngine);

    const secondGeos = collectGeometries(stand.getEngineMesh()!);
    const secondSpies = secondGeos.map(g => vi.spyOn(g, 'dispose'));
    const jetAnalysis = analyzeForStand(DEFAULT_JET_DESIGN, BASE_CAPABILITIES);
    stand.setDesign(DEFAULT_JET_DESIGN, jetAnalysis, 'K-12 Jet');
    for (const spy of secondSpies) expect(spy).toHaveBeenCalledOnce();
    for (const spy of sharedMatSpies) expect(spy).not.toHaveBeenCalled();
    expect(stand.engineMount.children).toHaveLength(1);
    expect(stand.getEngineMesh()!.name).toBe('turbojet-engine');

    stand.dispose();
    expect(scene.children).toHaveLength(0);
    for (const spy of sharedMatSpies) expect(spy).not.toHaveBeenCalled();
  });

  it('replaces all TSL NodeMaterials on Atmosphere and ExhaustPlume in WebGL2 fallback mode across design swaps (B4)', () => {
    const scene = new THREE.Scene();
    const stand = new TestStandScene(scene, 'day', 'webgl', 60_000);

    const assertNoNodeMaterials = () => {
      stand.root.traverse(node => {
        if (node instanceof THREE.Mesh) {
          for (const mat of [node.material].flat()) {
            expect('isNodeMaterial' in mat && Boolean((mat as { isNodeMaterial?: unknown }).isNodeMaterial)).toBe(false);
          }
        }
      });
    };

    stand.setDesign(DEFAULT_ROCKET_DESIGN, analyzeForStand(DEFAULT_ROCKET_DESIGN, BASE_CAPABILITIES), 'K-1A');
    assertNoNodeMaterials();

    stand.setDesign(DEFAULT_JET_DESIGN, analyzeForStand(DEFAULT_JET_DESIGN, BASE_CAPABILITIES), 'K-12');
    assertNoNodeMaterials();

    stand.dispose();
  });
});

describe('TestStand hardware uncertainty, live fault discovery & simulator integration', () => {
  it('narrows dispersion on static fire, discovers regime-linked faults, applies permanent fix (+exact mass), and never re-triggers fixed fault', () => {
    const analysis = analyzeForStand(DEFAULT_ROCKET_DESIGN, BASE_CAPABILITIES);
    const initialMaturity = createEngineMaturity(DEFAULT_ROCKET_DESIGN);
    const initialMetrics = getEngineMaturityMetrics(initialMaturity);
    expect(initialMetrics.maturityLabel).toBe('PROTOTYPE');
    expect(initialMetrics.thrustDispersionPct).toBe(8.0);
    expect(formatMaturityBadgeText(initialMaturity)).toBe('PROTOTYPE · Thrust ±8.0% · ISP ±5.0%');

    // Run a 20s full-throttle burn: crosses combustion-instability (>15s, >88%) but NOT thermal-soakback (>25s)
    const runner = new TestStandRunner(DEFAULT_ROCKET_DESIGN, analysis, BASE_CAPABILITIES, 20, initialMaturity);
    runner.ignite();

    let sawLiveAlert = false;
    let step = runner.step(0.5);
    for (let i = 0; i < 60 && !step.finished; i++) {
      step = runner.step(0.5);
      const snap = runner.getState();
      if (snap.state === 'firing' && snap.activeFaults.some((f) => f.id === 'combustion-instability')) {
        sawLiveAlert = true;
      }
    }

    expect(sawLiveAlert).toBe(true);
    expect(step.finished).toBe(true);
    expect(step.outcome).toBe('completed');
    expect(step.burnEvaluation?.newlyDiscovered.map((f) => f.id)).toEqual(['combustion-instability']);

    const afterBurn1 = runner.getMaturity();
    const metrics1 = getEngineMaturityMetrics(afterBurn1);
    expect(afterBurn1.totalBurnSec).toBeCloseTo(20, 5);
    expect(afterBurn1.staticFireSec).toBeCloseTo(20, 5);
    expect(afterBurn1.burnRuns).toBe(1);
    expect(metrics1.thrustDispersionPct).toBeLessThan(initialMetrics.thrustDispersionPct);
    expect(metrics1.ispDispersionPct).toBeLessThan(initialMetrics.ispDispersionPct);
    expect(metrics1.openFaultCount).toBe(1);
    expect(metrics1.maturityLabel).toBe('TESTED');

    // Apply permanent root-cause fix: Injector Baffle Plate (+4 kg dry mass, +4% margin)
    const fixedMaturity = runner.applyFaultFix('combustion-instability');
    expect(fixedMaturity).not.toBeNull();
    const fixedFault = fixedMaturity!.faults.find((f) => f.id === 'combustion-instability')!;
    expect(fixedFault.status).toBe('resolved');
    const fixedMetrics = getEngineMaturityMetrics(fixedMaturity!);
    expect(fixedMetrics.addedDryMassKg).toBe(HARDWARE_FAULT_CATALOG['combustion-instability'].fixMassKg);
    expect(fixedMetrics.marginBonus).toBeCloseTo(HARDWARE_FAULT_CATALOG['combustion-instability'].marginDelta, 4);
    expect(fixedMetrics.openFaultCount).toBe(0);
    expect(runner.getState().activeFaults).toEqual([]);

    // Second static fire in the exact same 20s @ 100% regime completes cleanly without re-triggering the fixed fault
    runner.ignite();
    let step2 = runner.step(0.5);
    for (let i = 0; i < 60 && !step2.finished; i++) {
      step2 = runner.step(0.5);
      expect(runner.getState().activeFaults).toEqual([]);
    }
    expect(step2.finished).toBe(true);
    expect(step2.outcome).toBe('completed');
    expect(step2.burnEvaluation?.newlyDiscovered).toEqual([]);
    expect(step2.burnEvaluation?.activeFaults).toEqual([]);

    const afterBurn2 = runner.getMaturity();
    const metrics2 = getEngineMaturityMetrics(afterBurn2);
    expect(afterBurn2.totalBurnSec).toBeCloseTo(40, 5);
    expect(afterBurn2.burnRuns).toBe(2);
    expect(metrics2.thrustDispersionPct).toBeLessThan(metrics1.thrustDispersionPct);

    // Extending to a 30s burn still reveals the untouched thermal-soakback fault, and fixing it resolves it permanently
    runner.setTargetBurnSec(30);
    runner.ignite();
    let step3 = runner.step(0.5);
    for (let i = 0; i < 80 && !step3.finished; i++) step3 = runner.step(0.5);
    expect(step3.burnEvaluation?.newlyDiscovered.map((f) => f.id)).toEqual(['thermal-soakback']);

    const allFixed = runner.applyFaultFix('thermal-soakback');
    expect(allFixed).not.toBeNull();
    expect(allFixed!.faults.find((f) => f.id === 'thermal-soakback')!.status).toBe('resolved');
    expect(getEngineMaturityMetrics(allFixed!).addedDryMassKg).toBe(
      HARDWARE_FAULT_CATALOG['combustion-instability'].fixMassKg
      + HARDWARE_FAULT_CATALOG['thermal-soakback'].fixMassKg,
    );

    runner.ignite();
    let step4 = runner.step(0.5);
    for (let i = 0; i < 80 && !step4.finished; i++) step4 = runner.step(0.5);
    expect(step4.outcome).toBe('completed');
    expect(step4.burnEvaluation?.newlyDiscovered).toEqual([]);
    expect(step4.burnEvaluation?.activeFaults).toEqual([]);
  });

  it('widens Blueprint Simulator trajectory spread for prototype engines and collapses it when flight-proven', () => {
    const verifiedEnv = createVerifiedKnowledgeState();
    const prototype = createEngineMaturity(DEFAULT_ROCKET_DESIGN);

    // Static-fire into TESTED (with 120s logged, moderate throttle so no open faults)
    let tested = prototype;
    for (let i = 0; i < 6; i++) {
      tested = evaluateBurnTelemetry(tested, {
        burnDurationSec: 20, throttle: 0.75, environment: 'sea-level', source: 'test-stand',
      }).maturity;
    }

    // Extensive static fire + permanent fix of thermal-soakback to reach FLIGHT-PROVEN (±0.5%)
    let flightProven = tested;
    for (let i = 0; i < 20; i++) {
      flightProven = evaluateBurnTelemetry(flightProven, {
        burnDurationSec: 40, throttle: 0.75, environment: 'sea-level', source: 'test-stand',
      }).maturity;
    }
    flightProven = applyRootCauseFix(flightProven, 'thermal-soakback');
    expect(getEngineSimUncertainty(prototype).maturityLabel).toBe('PROTOTYPE');
    expect(getEngineSimUncertainty(tested).maturityLabel).toBe('TESTED');
    expect(getEngineSimUncertainty(flightProven).maturityLabel).toBe('FLIGHT-PROVEN');

    const envOnly = runBlueprintSim(SOUNDING_0, 'cape', verifiedEnv);
    const protoReport = runBlueprintSim(SOUNDING_0, 'cape', verifiedEnv, { engineMaturity: prototype });
    const testedReport = runBlueprintSim(SOUNDING_0, 'cape', verifiedEnv, { engineMaturity: tested });
    const provenReport = runBlueprintSim(SOUNDING_0, 'cape', verifiedEnv, { engineMaturity: flightProven });

    expect(protoReport.engineUncertainty).toEqual(getEngineSimUncertainty(prototype));
    expect(provenReport.engineUncertainty).toEqual(getEngineSimUncertainty(flightProven));
    expect(protoReport.apogeeBand.spread).toBeGreaterThan(envOnly.apogeeBand.spread * 3);
    expect(protoReport.apogeeBand.spread).toBeGreaterThan(testedReport.apogeeBand.spread);
    expect(testedReport.apogeeBand.spread).toBeGreaterThan(provenReport.apogeeBand.spread);
    expect(protoReport.peakHeatingBand.spread).toBeGreaterThan(provenReport.peakHeatingBand.spread);
    expect(provenReport.apogeeBand.spreadPct).toBeLessThan(6);
  });

  it('refuses applyFaultFix while firing mid-burn and succeeds cleanly after abort/cutoff', () => {
    const analysis = analyzeForStand(DEFAULT_ROCKET_DESIGN, BASE_CAPABILITIES);
    const runner = new TestStandRunner(DEFAULT_ROCKET_DESIGN, analysis, BASE_CAPABILITIES, 30);
    expect(runner.ignite()).toBe(true);

    // Step past T+16s so combustion-instability triggers while still firing
    for (let i = 0; i < 40; i++) {
      runner.step(0.5);
      const snap = runner.getState();
      if (snap.state === 'firing' && snap.activeFaults.some((f) => f.id === 'combustion-instability')) break;
    }
    const midBurn = runner.getState();
    expect(midBurn.state).toBe('firing');
    expect(midBurn.activeFaults.some((f) => f.id === 'combustion-instability')).toBe(true);

    // Mid-burn applyFaultFix must return null without mutating committed maturity
    expect(runner.applyFaultFix('combustion-instability')).toBeNull();
    expect(runner.getMaturity().faults.find((f) => f.id === 'combustion-instability')!.status).toBe('hidden');

    // Fault panel disables [data-apply-fix] with clear prompt while firing, and unlocks once burn ends
    const mkEl = () => Object.assign(new EventTarget(), { innerHTML: '', hidden: false, dataset: {} as Record<string, string> }) as unknown as HTMLElement;
    const badgeEl = mkEl(), alertEl = mkEl(), cardsEl = mkEl();
    const panel = new TestStandFaultPanel(badgeEl, alertEl, cardsEl, () => {});
    panel.update(midBurn.maturity, midBurn.activeFaults, true);
    expect(cardsEl.innerHTML).toContain('disabled');
    expect(cardsEl.innerHTML).toContain('Finish or abort burn to install fix');

    // Abort burn commits discovered fault; panel unlocks and applyFaultFix succeeds cleanly
    expect(runner.abort()).toBe(true);
    const abortedSnap = runner.getState();
    expect(abortedSnap.state).toBe('aborted');
    panel.update(abortedSnap.maturity, abortedSnap.activeFaults, false);
    expect(cardsEl.innerHTML).not.toContain('disabled');
    expect(cardsEl.innerHTML).toContain('Apply Fix:');

    const fixed = runner.applyFaultFix('combustion-instability');
    expect(fixed).not.toBeNull();
    expect(fixed!.faults.find((f) => f.id === 'combustion-instability')!.status).toBe('resolved');
  });
});
