import { describe, expect, it } from 'vitest';
import type { EngineDesign } from '../../src/contracts/engine.ts';
import type { CertifiedEngineEntry } from '../../src/contracts/session.ts';
import { SOUNDING_0, XPLANE_0 } from '../../src/data/craft.ts';
import { BASE_CAPABILITIES, type ProgramCapabilities } from '../../src/data/tech.ts';
import { analyzeJet, analyzeRocket } from '../../src/program/engineArchitect.ts';
import { evaluateWindTunnel } from '../../src/facilities/vab/windTunnel.ts';
import { VabEditor } from '../../src/facilities/vab/vabEditor.ts';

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

    baseEditor.updatePart('sr-tank', { materialId: 'al-bare', lengthM: 9.0 });
    techEditor.updatePart('sr-tank', { materialId: 'al-bare', lengthM: 9.0 });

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
