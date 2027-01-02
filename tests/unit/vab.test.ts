import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three/webgpu';
import { partStage, stageCount, type VesselBlueprint } from '../../src/contracts/hardware.ts';
import type { EngineDesign } from '../../src/contracts/engine.ts';
import type { CertifiedEngineEntry } from '../../src/contracts/session.ts';
import { ORBITER_1, SOUNDING_0, XPLANE_0 } from '../../src/data/craft.ts';
import { MATERIAL_IDS } from '../../src/data/materials.ts';
import { BASE_CAPABILITIES, type ProgramCapabilities } from '../../src/data/tech.ts';
import { getMaterial } from '../../src/hardware/materials.ts';
import { analyzeJet, analyzeRocket } from '../../src/program/engineArchitect.ts';
import { isOrbitalCapable, totalDeltaVVac } from '../../src/sim/staging.ts';
import { evaluateWindTunnel } from '../../src/facilities/vab/windTunnel.ts';
import { maxTankPropellantKg, VabEditor } from '../../src/facilities/vab/vabEditor.ts';
import { VabScene } from '../../src/facilities/vab/vabScene.ts';
import { syncBlueprintStages } from '../../src/facilities/vab/vabStaging.ts';

const ADVANCED_CAPS: ProgramCapabilities = {
  ...BASE_CAPABILITIES,
  tankDryMassMultiplier: 0.78,
  maxChamberPressureBar: 90,
  maxTankDiameterM: 6,
  materials: [...BASE_CAPABILITIES.materials, 'al-bare', 'carbon', 'nozzle-alloy', 'sofi-orange'],
  cycles: [...BASE_CAPABILITIES.cycles, 'gas-generator', 'afterburner'],
  cooling: [...BASE_CAPABILITIES.cooling, 'regenerative'],
};

function makeCertifiedRocketEntry(): CertifiedEngineEntry {
  const design: EngineDesign = {
    kind: 'rocket',
    propellant: 'kerolox',
    cycle: 'gas-generator',
    chamberPressureBar: 62,
    throatDiameterM: 0.16,
    expansionRatio: 14,
    cooling: 'regenerative',
    nozzleAlloy: 'nozzle-alloy',
    gimbalDeg: 6,
  };
  const analysis = analyzeRocket(design, ADVANCED_CAPS, 180);
  return {
    id: 'cert-k2-alpha',
    name: 'K-2 Alpha Sustainer',
    revision: 1,
    qualification: 'flight-certified',
    totalTestBurnSec: 180,
    testRuns: 3,
    design,
    analysis,
    spec: {
      id: 'cert-k2-alpha',
      name: 'K-2 Alpha Sustainer',
      kind: 'rocket',
      dryMassKg: analysis.dryMassKg,
      maxThrustVacN: analysis.maxThrustVacN,
      maxThrustSLN: analysis.maxThrustSLN,
      ispVacS: analysis.ispVacS,
      ispSLS: analysis.ispSLS,
      exitAreaM2: analysis.exitAreaM2,
      chamberPressurePa: analysis.chamberPressurePa,
      minThrottle: analysis.minThrottle,
    },
  };
}

function makeCertifiedJetEntry(): CertifiedEngineEntry {
  const design: EngineDesign = {
    kind: 'jet',
    cycle: 'afterburner',
    airFlowKgS: 92,
    pressureRatio: 11,
    turbineInletTempK: 1320,
  };
  const analysis = analyzeJet(design, ADVANCED_CAPS, 240);
  return {
    id: 'cert-j90-reheat',
    name: 'J-90 Supercruise Turbojet',
    revision: 2,
    qualification: 'crew-rated',
    totalTestBurnSec: 240,
    testRuns: 4,
    design,
    analysis,
    spec: {
      id: 'cert-j90-reheat',
      name: 'J-90 Supercruise Turbojet',
      kind: 'jet',
      dryMassKg: analysis.dryMassKg,
      maxThrustVacN: analysis.thrustN,
      maxThrustSLN: analysis.thrustN,
      ispVacS: 2950,
      ispSLS: 2950,
      exitAreaM2: 0.48,
      chamberPressurePa: 1_400_000,
      minThrottle: 0.05,
      afterburnerMultiplier: 1.5,
      maxMach: 2.5,
      serviceCeilingM: 23_000,
    },
  };
}

describe('VAB / Hangar Headless Blueprint Editor', () => {
  it('swaps a certified Test-Stand engine and updates thrust, dry mass, design, and propellant type cleanly', () => {
    const editor = new VabEditor({ initialCraft: XPLANE_0, mode: 'hangar', capabilities: ADVANCED_CAPS });
    const beforeSummary = editor.getSummary();
    const rocketEntry = makeCertifiedRocketEntry();

    expect(editor.swapEngine(rocketEntry)).toBe(true);

    const swapped = editor.getBlueprint();
    const enginePart = swapped.parts.find(p => p.kind === 'engine');
    const fuselagePart = swapped.parts.find(p => p.kind === 'fuselage');
    const afterSummary = editor.getSummary();

    expect(enginePart?.name).toBe(rocketEntry.name);
    expect(enginePart?.engine?.id).toBe(rocketEntry.spec.id);
    expect(enginePart?.engine?.maxThrustVacN).toBeCloseTo(rocketEntry.spec.maxThrustVacN, 2);
    expect(enginePart?.engineDesign).toEqual(rocketEntry.design);
    expect(enginePart?.dryMassKg).toBeCloseTo(rocketEntry.spec.dryMassKg, 2);
    expect(fuselagePart?.propellantType).toBe('kerolox');
    expect(afterSummary.propulsionKind).toBe('rocket');
    expect(afterSummary.deltaVMS).toBeGreaterThan(500);
    expect(afterSummary.propellantMismatch).toBe(false);
    expect(afterSummary.thrustVacN).toBeCloseTo(rocketEntry.spec.maxThrustVacN, 1);
    expect(afterSummary.dryMassKg).not.toBe(beforeSummary.dryMassKg);

    // Single-action undo restores original jet engine and jet-a fuel
    expect(editor.undo()).toBe(true);
    expect(editor.getBlueprint().parts.find(p => p.kind === 'engine')?.engine?.id).toBe('j79-x0');
    expect(editor.getBlueprint().parts.find(p => p.kind === 'fuselage')?.propellantType).toBe('jet-a');

    // Swapping to a certified Test-Stand jet works equally cleanly
    const jetEntry = makeCertifiedJetEntry();
    expect(editor.swapEngine(jetEntry)).toBe(true);
    expect(editor.getBlueprint().parts.find(p => p.kind === 'engine')?.engineDesign).toEqual(jetEntry.design);
    expect(editor.getSummary().propulsionKind).toBe('jet');
    expect(editor.getSummary().wingLoadingKgM2).toBeGreaterThan(100);
  });

  it('applies stage-wide finish while protecting glass canopies and nozzles, and reverses cleanly on undo', () => {
    const editor = new VabEditor({ initialCraft: XPLANE_0, mode: 'hangar', capabilities: ADVANCED_CAPS });
    const originalMaterials = new Map(editor.getBlueprint().parts.map(p => [p.id, p.materialId]));
    const originalDryMass = editor.getSummary().dryMassKg;

    expect(editor.applyStageFinish('carbon')).toBe(true);

    const painted = editor.getBlueprint();
    const cockpit = painted.parts.find(p => p.kind === 'cockpit');
    const engine = painted.parts.find(p => p.kind === 'engine');
    const nose = painted.parts.find(p => p.kind === 'nose');
    const fuselage = painted.parts.find(p => p.kind === 'fuselage');
    const wing = painted.parts.find(p => p.kind === 'wing');

    // Protected components remain untouched
    expect(cockpit?.materialId).toBe('glass');
    expect(engine?.materialId).toBe('nozzle-alloy');

    // Structural & airframe parts take the new finish and recompute lower carbon dry mass
    expect(nose?.materialId).toBe('carbon');
    expect(fuselage?.materialId).toBe('carbon');
    expect(wing?.materialId).toBe('carbon');
    expect(editor.getSummary().dryMassKg).toBeLessThan(originalDryMass);

    // Single undo restores every part's material and exact dry mass
    expect(editor.undo()).toBe(true);
    for (const part of editor.getBlueprint().parts) {
      expect(part.materialId).toBe(originalMaterials.get(part.id));
    }
    expect(editor.getSummary().dryMassKg).toBe(originalDryMass);
  });

  it('supports parametric tank edits, capability-driven dry mass, 1-click engine fuel match, and axial snapping', () => {
    const baseEditor = new VabEditor({ initialCraft: SOUNDING_0, mode: 'vab', capabilities: BASE_CAPABILITIES });
    const techEditor = new VabEditor({ initialCraft: SOUNDING_0, mode: 'vab', capabilities: ADVANCED_CAPS });

    // Unlocking tank dry-mass capabilities immediately cuts structural dry mass on template load (B2)
    const baseInitialMass = baseEditor.getBlueprint().parts.find(p => p.id === 'sr-tank')!.dryMassKg;
    const techInitialMass = techEditor.getBlueprint().parts.find(p => p.id === 'sr-tank')!.dryMassKg;
    expect(techInitialMass).toBeLessThan(baseInitialMass);

    baseEditor.updatePart('sr-tank', { materialId: 'stainless', lengthM: 9.0 });
    techEditor.updatePart('sr-tank', { materialId: 'stainless', lengthM: 9.0 });

    const baseTankMass = baseEditor.getBlueprint().parts.find(p => p.id === 'sr-tank')!.dryMassKg;
    const techTankMass = techEditor.getBlueprint().parts.find(p => p.id === 'sr-tank')!.dryMassKg;
    expect(techTankMass).toBeLessThan(baseTankMass);

    // Mismatch propellant, then fix with 1-click match attached engine
    techEditor.updatePart('sr-tank', { propellantType: 'jet-a' });
    expect(techEditor.getSummary().propellantMismatch).toBe(true);
    expect(techEditor.matchTankToEngine('sr-tank')).toBe(true);
    expect(techEditor.getSummary().propellantMismatch).toBe(false);
    expect(techEditor.getBlueprint().parts.find(p => p.id === 'sr-tank')?.propellantType).toBe('kerolox');

    // Adding a tank snaps axially ahead of engine and pushes engine cleanly aft
    const engineBeforeZ = techEditor.getBlueprint().parts.find(p => p.kind === 'engine')!.offsetBodyM[2];
    const added = techEditor.addPart('tank');
    expect(added.length).toBe(1);
    const engineAfterZ = techEditor.getBlueprint().parts.find(p => p.kind === 'engine')!.offsetBodyM[2];
    expect(engineAfterZ).toBeLessThan(engineBeforeZ);

    // Undo and redo round-trip cleanly
    expect(techEditor.undo()).toBe(true);
    expect(techEditor.getBlueprint().parts.find(p => p.kind === 'engine')!.offsetBodyM[2]).toBe(engineBeforeZ);
    expect(techEditor.redo()).toBe(true);
    expect(techEditor.getBlueprint().parts.find(p => p.kind === 'engine')!.offsetBodyM[2]).toBe(engineAfterZ);
  });

  it('enforces flight-readiness issues when engine is removed and clears when restored (B1)', () => {
    const editor = new VabEditor({ initialCraft: SOUNDING_0, mode: 'vab', capabilities: ADVANCED_CAPS });
    expect(editor.getFlightIssues()).toEqual([]);

    expect(editor.removePart('sr-engine')).toBe(true);
    const issues = editor.getFlightIssues();
    expect(issues.length).toBeGreaterThan(0);
    expect(issues[0]).toMatch(/engine/i);

    expect(editor.swapEngine(makeCertifiedRocketEntry())).toBe(true);
    expect(editor.getFlightIssues()).toEqual([]);
  });

  it('enforces unlocked caps.materials in stage finishes, edits, and Day-1 snap-on presets, and clamps tank fuel on shrink (B2, B5)', () => {
    const day1 = new VabEditor({ initialCraft: SOUNDING_0, mode: 'vab', capabilities: BASE_CAPABILITIES });

    // Locked materials cannot be applied on Day 1
    expect(day1.applyStageFinish('carbon')).toBe(false);
    expect(day1.applyStageFinish('al-bare')).toBe(false);
    expect(day1.applyStageFinish('sofi-orange')).toBe(false);
    expect(day1.applyStageFinish('stainless')).toBe(true);

    // Locked material patch in updatePart is ignored
    day1.updatePart('sr-tank', { materialId: 'carbon' });
    expect(day1.getBlueprint().parts.find(p => p.id === 'sr-tank')!.materialId).toBe('stainless');

    // Day-1 snap-on presets never default to unowned materials
    for (const preset of ['nose', 'tank', 'wing', 'fin', 'gear'] as const) {
      const added = day1.addPart(preset);
      for (const p of added) {
        expect(BASE_CAPABILITIES.materials).toContain(p.materialId);
      }
    }

    // Shrinking tank dimensions clamps propellantCapacityKg to physical volume max
    day1.updatePart('sr-tank', { lengthM: 1.0, radiusM: 0.25 });
    const shrunk = day1.getBlueprint().parts.find(p => p.id === 'sr-tank')!;
    expect(shrunk.propellantCapacityKg).toBeLessThanOrEqual(
      maxTankPropellantKg(shrunk.radiusM, shrunk.lengthM, shrunk.propellantType),
    );
  });

  it('disposes cloned non-shared procedural engine materials in VabScene without disposing shared materials (B5)', () => {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(48, 16 / 9, 0.15, 500);
    const canvas = Object.assign(new EventTarget(), {
      style: { touchAction: 'auto' },
      clientHeight: 720,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 720 }),
      setPointerCapture: () => {},
    }) as unknown as HTMLElement;

    const editor = new VabEditor({ initialCraft: SOUNDING_0, mode: 'vab', capabilities: ADVANCED_CAPS });
    editor.swapEngine(makeCertifiedRocketEntry());

    const vabScene = new VabScene({ scene, camera, canvas, onSelectPart: () => {} });
    vabScene.setCraft(editor.getBlueprint(), 'vab', null);

    const vesselRoot = scene.getObjectByName(editor.getBlueprint().id)!;
    expect(vesselRoot).toBeDefined();
    const shared = new Set<THREE.Material>(MATERIAL_IDS.map(id => getMaterial(id)));
    const clonedMats = new Set<THREE.Material>();
    vesselRoot.traverse(obj => {
      if (!(obj instanceof THREE.Mesh)) return;
      for (const m of [obj.material].flat()) {
        if (m && !shared.has(m)) clonedMats.add(m);
      }
    });
    expect(clonedMats.size).toBeGreaterThan(0);
    const clonedSpies = [...clonedMats].map(m => vi.spyOn(m, 'dispose'));
    const sharedSpies = MATERIAL_IDS.map(id => vi.spyOn(getMaterial(id), 'dispose'));

    vabScene.setCraft(SOUNDING_0, 'vab', null);
    for (const spy of clonedSpies) expect(spy).toHaveBeenCalledTimes(1);
    for (const spy of sharedSpies) expect(spy).not.toHaveBeenCalled();

    vabScene.dispose();
  });

  it('loads ORBITER_1 as a 2-stage orbital-capable launcher matching src/sim/staging.ts', () => {
    const editor = new VabEditor({ initialCraft: SOUNDING_0, mode: 'vab', capabilities: ADVANCED_CAPS });
    editor.loadTemplate('orbiter-1');

    const bp = editor.getBlueprint();
    const summary = editor.getSummary();

    expect(bp.id).toBe('orbiter-1');
    expect(editor.getMode()).toBe('vab');
    expect(stageCount(bp)).toBe(2);
    expect(summary.stageCount).toBe(2);
    expect(summary.stages).toHaveLength(2);
    expect(summary.orbitalCapable).toBe(true);
    expect(isOrbitalCapable(bp)).toBe(true);
    expect(summary.deltaVMS).toBeGreaterThan(9_200);
    expect(summary.deltaVMS).toBeCloseTo(totalDeltaVVac(bp), 4);
    expect(summary.stages[0]!.twrSL).toBeGreaterThan(1.2);
    expect(summary.stages[1]!.twrVac).toBeGreaterThan(0.8);
    expect(summary.stages[0]!.deltaVVacMS + summary.stages[1]!.deltaVVacMS).toBeCloseTo(summary.deltaVMS!, 4);
    expect(editor.getFlightIssues()).toEqual([]);
  });

  it('reassigns part stages with setPartStage, updates per-stage Delta-V immediately, and supports Undo/Redo', () => {
    const editor = new VabEditor({ initialCraft: ORBITER_1, mode: 'vab', capabilities: ADVANCED_CAPS });
    const initialSummary = editor.getSummary();
    const s2TankIdx = editor.getBlueprint().parts.findIndex(p => p.id === 'o1-s2-tank');
    const fairingIdx = editor.getBlueprint().parts.findIndex(p => p.id === 'o1-fairing');

    // Move payload fairing onto Stage 3 -> creates 3-stage stack while keeping S1 and S2 intact
    expect(editor.setPartStage(fairingIdx, 3)).toBe(true);
    expect(editor.getSummary().stageCount).toBe(3);
    expect(partStage(editor.getBlueprint().parts[fairingIdx]!, 3)).toBe(3);
    expect(partStage(editor.getBlueprint().parts[s2TankIdx]!, 3)).toBe(2);

    // Move S2 tank into Stage 1 -> per-stage Delta-V shifts immediately
    expect(editor.setPartStage(s2TankIdx, 1)).toBe(true);
    const shifted = editor.getSummary();
    expect(shifted.stages[0]!.deltaVVacMS).toBeGreaterThan(initialSummary.stages[0]!.deltaVVacMS);
    expect(shifted.stages[1]!.deltaVVacMS).toBe(0);
    expect(shifted.deltaVMS).toBeCloseTo(totalDeltaVVac(editor.getBlueprint()), 4);

    // Undo restores S2 tank to Stage 2, then restores 2-stage stack cleanly
    expect(editor.undo()).toBe(true);
    expect(partStage(editor.getBlueprint().parts[s2TankIdx]!, 3)).toBe(2);
    expect(editor.undo()).toBe(true);
    expect(editor.getSummary().stageCount).toBe(2);
    expect(editor.getSummary().deltaVMS).toBeCloseTo(initialSummary.deltaVMS!, 4);

    // Redo re-applies Stage 3 fairing assignment cleanly
    expect(editor.redo()).toBe(true);
    expect(editor.getSummary().stageCount).toBe(3);

    // Assigning a part on a 1-stage rocket to Stage 2 keeps remaining parts on Stage 1 (no stage-jumping)
    const single = new VabEditor({ initialCraft: SOUNDING_0, mode: 'vab', capabilities: ADVANCED_CAPS });
    expect(single.setPartStage(0, 2)).toBe(true);
    expect(single.getSummary().stageCount).toBe(2);
    expect(partStage(single.getBlueprint().parts[0]!, 2)).toBe(2);
    expect(partStage(single.getBlueprint().parts.find(p => p.id === 'sr-engine')!, 2)).toBe(1);
    expect(single.undo()).toBe(true);
    expect(single.getSummary().stageCount).toBe(1);
  });

  it('swaps a certified engine onto Stage 2 while leaving Stage 1 booster engine intact', () => {
    const editor = new VabEditor({ initialCraft: ORBITER_1, mode: 'vab', capabilities: ADVANCED_CAPS });
    const cert = makeCertifiedRocketEntry();
    const s1Before = editor.getBlueprint().parts.find(p => p.id === 'o1-s1-engine')!;
    const s2Before = editor.getBlueprint().parts.find(p => p.id === 'o1-s2-engine')!;

    // Select a Stage 2 part (tank) and install certified engine -> targets Stage 2's engine
    editor.selectPart('o1-s2-tank');
    expect(editor.swapEngine(cert)).toBe(true);

    const bp = editor.getBlueprint();
    const s1After = bp.parts.find(p => p.id === 'o1-s1-engine')!;
    const s2After = bp.parts.find(p => p.id === 'o1-s2-engine')!;

    expect(s1After.engine?.id).toBe(s1Before.engine?.id);
    expect(s1After.dryMassKg).toBe(s1Before.dryMassKg);
    expect(s1After.offsetBodyM).toEqual(s1Before.offsetBodyM);
    expect(s2After.engine?.id).toBe(cert.spec.id);
    expect(s2After.engineDesign).toEqual(cert.design);
    expect(s2After.stage).toBe(2);
    expect(editor.getSummary().stages[0]!.thrustSLN).toBeCloseTo(s1Before.engine!.maxThrustSLN, 1);
    expect(editor.getSummary().stages[1]!.thrustVacN).toBeCloseTo(cert.spec.maxThrustVacN, 1);

    // Undo restores original Stage 2 vacuum engine
    expect(editor.undo()).toBe(true);
    expect(editor.getBlueprint().parts.find(p => p.id === 'o1-s2-engine')!.engine?.id).toBe(s2Before.engine?.id);
  });

  it('snaps an Interstage Decoupler cleanly ahead of the aftmost engine without disturbing upper stages', () => {
    const day1 = new VabEditor({ initialCraft: SOUNDING_0, mode: 'vab', capabilities: BASE_CAPABILITIES });
    const addedDay1 = day1.addPart('interstage');
    expect(addedDay1).toHaveLength(1);
    expect(addedDay1[0]!.kind).toBe('interstage');
    expect(BASE_CAPABILITIES.materials).toContain(addedDay1[0]!.materialId);

    const orbiter = new VabEditor({ initialCraft: ORBITER_1, mode: 'vab', capabilities: ADVANCED_CAPS });
    const s1EngineBefore = orbiter.getBlueprint().parts.find(p => p.id === 'o1-s1-engine')!.offsetBodyM[2];
    const s2EngineBefore = orbiter.getBlueprint().parts.find(p => p.id === 'o1-s2-engine')!.offsetBodyM[2];

    const added = orbiter.addPart('interstage');
    expect(added).toHaveLength(1);
    expect(added[0]!.kind).toBe('interstage');
    expect(added[0]!.stage).toBe(1);

    const s1EngineAfter = orbiter.getBlueprint().parts.find(p => p.id === 'o1-s1-engine')!;
    const s2EngineAfter = orbiter.getBlueprint().parts.find(p => p.id === 'o1-s2-engine')!;
    expect(s1EngineAfter.offsetBodyM[2]).toBeLessThan(s1EngineBefore);
    expect(s1EngineAfter.attachTo).toBe(added[0]!.id);
    expect(s2EngineAfter.offsetBodyM[2]).toBe(s2EngineBefore);

    expect(orbiter.undo()).toBe(true);
    expect(orbiter.getBlueprint().parts.find(p => p.id === 'o1-s1-engine')!.offsetBodyM[2]).toBe(s1EngineBefore);
  });

  it('preserves 2 stages in syncBlueprintStages when upper-stage parts omit explicit stage property', () => {
    const implicitTwoStage: VesselBlueprint = {
      ...ORBITER_1,
      parts: ORBITER_1.parts.map(p => (p.stage === 2 ? (({ stage: _s, ...rest }) => rest)(p) : p)),
    };
    const synced = syncBlueprintStages(implicitTwoStage);
    expect(stageCount(synced)).toBe(2);
    expect(synced.stages).toHaveLength(2);

    // Swapping Stage 1 engine on an implicit-top-stage 2-stage blueprint must not collapse it to 1 stage
    const editor = new VabEditor({ initialCraft: implicitTwoStage, mode: 'vab', capabilities: ADVANCED_CAPS });
    editor.selectPart('o1-s1-engine');
    expect(editor.swapEngine(makeCertifiedRocketEntry())).toBe(true);
    expect(editor.getSummary().stageCount).toBe(2);
    expect(editor.getBlueprint().stages).toHaveLength(2);
  });
});

describe('Visual Wind Tunnel (Real FAR Aero Solver)', () => {
  it('detects real aft CoP shift across Mach 0.3 -> 1.5 using FarAeroSolver', () => {
    const subsonic = evaluateWindTunnel(XPLANE_0, { mach: 0.3, fuelFraction: 1 });
    const transonic = evaluateWindTunnel(XPLANE_0, { mach: 1.05, fuelFraction: 1 });
    const supersonic = evaluateWindTunnel(XPLANE_0, { mach: 1.5, fuelFraction: 1 });

    // CoP shifts aft (more negative body Z) as aerodynamic center moves from ~25% to ~48% chord
    expect(supersonic.copBodyM[2]).toBeLessThan(subsonic.copBodyM[2] - 0.3);
    expect(supersonic.staticMarginM).toBeGreaterThan(subsonic.staticMarginM + 0.3);
    expect(supersonic.copShiftChordFraction).toBeGreaterThan(subsonic.copShiftChordFraction + 0.15);
    expect(transonic.cdWave).toBeGreaterThan(subsonic.cdWave * 3);
    expect(subsonic.stability).toBe('stable');
    expect(supersonic.stability).toBe('stable');
    expect(supersonic.advice).toContain('aft of CoM');
  });

  it('flips stability between stable and unstable when wings/tailplane move forward vs aft', () => {
    const editor = new VabEditor({ initialCraft: XPLANE_0, mode: 'hangar' });
    const stockWt = evaluateWindTunnel(editor.getBlueprint(), { mach: 0.4, fuelFraction: 1 });
    expect(stockWt.stability).toBe('stable');
    expect(stockWt.staticMarginM).toBeGreaterThan(0.2);

    // Move swept wing pair and stabilator far forward (ahead of CoM)
    editor.updatePart('xp-wing-l', { offsetBodyM: [2.4, -0.1, 3.2] });
    editor.updatePart('xp-tail-h', { offsetBodyM: [0, 0, 2.6] });

    const unstableWt = evaluateWindTunnel(editor.getBlueprint(), { mach: 0.4, fuelFraction: 1 });
    expect(unstableWt.staticMarginM).toBeLessThan(0);
    expect(unstableWt.copBodyM[2]).toBeGreaterThan(unstableWt.comBodyM[2]);
    expect(unstableWt.stability).toBe('unstable');
    expect(unstableWt.advice).toContain('Unstable');

    // Move wings and stabilator back aft -> restores stability
    editor.updatePart('xp-wing-l', { offsetBodyM: [2.4, -0.1, -3.4] });
    editor.updatePart('xp-tail-h', { offsetBodyM: [0, 0, -5.6] });

    const stableAgain = evaluateWindTunnel(editor.getBlueprint(), { mach: 0.4, fuelFraction: 1 });
    expect(stableAgain.staticMarginM).toBeGreaterThan(0.5);
    expect(stableAgain.stability).toBe('stable');
  });

  it('evaluates vertical sounding rocket wet vs dry CoM shift and fin stability', () => {
    const wet = evaluateWindTunnel(SOUNDING_0, { mach: 0.5, fuelFraction: 1 });
    const dry = evaluateWindTunnel(SOUNDING_0, { mach: 0.5, fuelFraction: 0 });

    expect(wet.stability).toBe('stable');
    expect(dry.comBodyM[2]).not.toBeCloseTo(wet.comBodyM[2], 2);
    expect(dry.massKg).toBeLessThan(wet.massKg);

    // Moving rocket fins up to the nose makes the rocket unstable
    const editor = new VabEditor({ initialCraft: SOUNDING_0, mode: 'vab' });
    editor.updatePart('sr-fins', { offsetBodyM: [0, 0, 5.5] });
    const noseFins = evaluateWindTunnel(editor.getBlueprint(), { mach: 0.5, fuelFraction: 1 });
    expect(noseFins.stability).toBe('unstable');
    expect(noseFins.staticMarginM).toBeLessThan(0);
  });
});
