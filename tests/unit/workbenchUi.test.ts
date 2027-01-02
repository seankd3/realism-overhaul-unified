import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three/webgpu';
import { MATERIAL_IDS } from '../../src/data/materials.ts';
import { BASE_CAPABILITIES, type ProgramCapabilities } from '../../src/data/tech.ts';
import { getMaterial } from '../../src/hardware/materials.ts';
import { evaluateWorkbenchComponent, recordWorkbenchTest } from '../../src/program/workbench.ts';
import {
  addModuleToRail,
  createWorkbenchDesign,
  evaluateWorkbenchDesign,
  moveSlotToRail,
  removeSlot,
  sanitizeWorkbenchSpec,
  toggleSafetyRule,
  updateSlotOffset,
  WORKBENCH_TEMPLATE_LIST,
  WorkbenchScene,
  type HullViewMode,
  type WorkbenchTemplateId,
} from '../../src/facilities/workbench/index.ts';

const ADVANCED_CAPS: ProgramCapabilities = {
  ...BASE_CAPABILITIES,
  materials: [...BASE_CAPABILITIES.materials, 'al-bare', 'carbon', 'mli-gold', 'sofi-orange'],
  flightComputerTier: 4,
  avionicsMassMultiplier: 0.45,
  shieldHeatFluxWM2: 6e6,
  batteryWhKg: 160,
};

function makeMockCanvas(): HTMLElement {
  return Object.assign(new EventTarget(), {
    style: { touchAction: 'auto' },
    clientHeight: 720,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 720 }),
    setPointerCapture: () => {},
  }) as unknown as HTMLElement;
}

function assertZeroNaNVertices(root: THREE.Object3D): number {
  let meshCount = 0;
  root.traverse(obj => {
    if (!(obj instanceof THREE.Mesh)) return;
    meshCount++;
    const pos = obj.geometry.getAttribute('position');
    expect(pos).toBeDefined();
    expect(pos.count).toBeGreaterThan(0);
    for (let i = 0; i < pos.count; i++) {
      expect(Number.isFinite(pos.getX(i))).toBe(true);
      expect(Number.isFinite(pos.getY(i))).toBe(true);
      expect(Number.isFinite(pos.getZ(i))).toBe(true);
    }
    const norm = obj.geometry.getAttribute('normal');
    if (norm) {
      for (let i = 0; i < norm.count; i++) {
        expect(Number.isFinite(norm.getX(i))).toBe(true);
        expect(Number.isFinite(norm.getY(i))).toBe(true);
        expect(Number.isFinite(norm.getZ(i))).toBe(true);
      }
    }
  });
  return meshCount;
}

describe('Component Workbench Model & Physics Parity', () => {
  it('validates all 4 starter templates and maintains exact evaluateWorkbenchComponent parity', () => {
    expect(WORKBENCH_TEMPLATE_LIST.map(t => t.templateId)).toEqual([
      'mercury-capsule', 'xplane-cockpit', 'probe-bus', 'lunar-lander',
    ]);

    for (const tpl of WORKBENCH_TEMPLATE_LIST) {
      const design = createWorkbenchDesign(tpl.templateId);
      const ev = evaluateWorkbenchDesign(design, BASE_CAPABILITIES);
      const direct = evaluateWorkbenchComponent(design.spec, BASE_CAPABILITIES);

      expect(ev.component).toEqual(direct);
      expect(ev.component.valid).toBe(true);
      expect(ev.component.issues).toEqual([]);
      expect(ev.freeVolumePct).toBeGreaterThan(0);
      expect(ev.totalDryMassKg).toBeCloseTo(direct.dryMassKg + ev.bus.massKg, 6);
      expect(ev.totalWetMassKg).toBeCloseTo(direct.wetMassKg + ev.bus.massKg, 6);
    }

    // Qualification evidence flows cleanly from evaluateWorkbenchComponent without duplication
    let cap = createWorkbenchDesign('mercury-capsule');
    let qualifiedSpec = recordWorkbenchTest(cap.spec, ADVANCED_CAPS, 'drop');
    qualifiedSpec = recordWorkbenchTest(qualifiedSpec, ADVANCED_CAPS, 'uncrewed-reentry');
    qualifiedSpec = recordWorkbenchTest(qualifiedSpec, ADVANCED_CAPS, 'pad-abort');
    cap = { ...cap, spec: qualifiedSpec };
    expect(evaluateWorkbenchDesign(cap, ADVANCED_CAPS).qualification).toBe('crew-rated');
  });

  it('shifts lateral CoM and reentry L/D when packing modules across interior rails', () => {
    let capsule = createWorkbenchDesign('mercury-capsule');
    // Center all modules along the symmetry axis -> ballistic zero-offset CoM
    capsule = {
      ...capsule,
      slots: capsule.slots.map(s => ({ ...s, rail: 'center', offsetM: [0, 0, s.offsetM[2]] as const })),
    };
    const centered = evaluateWorkbenchDesign(capsule, BASE_CAPABILITIES);
    expect(centered.lateralComOffsetM).toBeCloseTo(0, 4);
    expect(centered.reentryLiftToDrag).toBeCloseTo(0, 4);
    expect(centered.reentryMode).toBe('ballistic');

    // Pack heavy battery, water wall, and avionics onto the ventral rail -> lifting reentry L/D
    let offsetCap = moveSlotToRail(capsule, 'slot-batt-1', 'ventral');
    offsetCap = moveSlotToRail(offsetCap, 'slot-h2o-1', 'ventral');
    offsetCap = moveSlotToRail(offsetCap, 'slot-av-1', 'ventral');
    offsetCap = updateSlotOffset(offsetCap, 'slot-batt-1', [0, -0.78, 0.65]);
    offsetCap = updateSlotOffset(offsetCap, 'slot-h2o-1', [0, -0.75, 0.95]);
    const shifted = evaluateWorkbenchDesign(offsetCap, BASE_CAPABILITIES);

    expect(shifted.comOffsetM[1]).toBeLessThan(-0.06);
    expect(shifted.lateralComOffsetM).toBeGreaterThan(0.06);
    expect(shifted.reentryLiftToDrag).toBeGreaterThan(0.2);
    expect(shifted.trimAlphaDeg).toBeGreaterThan(10);
    expect(shifted.reentryMode).toBe('lifting-reentry');

    // Spherical lander shifts CoM laterally but generates zero spherical aerodynamic lift
    let lander = createWorkbenchDesign('lunar-lander');
    lander = moveSlotToRail(lander, 'slot-batt-1', 'starboard');
    lander = moveSlotToRail(lander, 'slot-o2-1', 'starboard');
    const landerEval = evaluateWorkbenchDesign(lander, BASE_CAPABILITIES);
    expect(landerEval.lateralComOffsetM).toBeGreaterThan(0.02);
    expect(landerEval.reentryLiftToDrag).toBe(0);
    expect(landerEval.stormShelterActive).toBe(true);
    expect(landerEval.stormShelterCoveragePct).toBeGreaterThanOrEqual(55);

    // Adding water-wall modules around the crew rail activates storm-shelter coverage on Mercury
    let shielded = addModuleToRail(capsule, 'water-wall', 'dorsal');
    shielded = addModuleToRail(shielded, 'water-wall', 'ventral');
    const shieldedEval = evaluateWorkbenchDesign(shielded, BASE_CAPABILITIES);
    expect(shieldedEval.stormShelterCoveragePct).toBeGreaterThan(centered.stormShelterCoveragePct);
    expect(shieldedEval.stormShelterActive).toBe(true);

    // Sanitizing a spherical shape enforces lengthM === diameterM
    const safeSphere = sanitizeWorkbenchSpec({ ...capsule.spec, shape: 'spherical', diameterM: 2.6, lengthM: 4.0 });
    expect(safeSphere.lengthM).toBe(2.6);

    // Removing a slot cleanly drops it
    const afterRemove = removeSlot(shielded, shielded.slots[shielded.slots.length - 1]!.slotId);
    expect(afterRemove.slots.length).toBe(shielded.slots.length - 1);
  });

  it('evaluates 3-bus redundancy vs single-point-failure checks and bus mass/power draw', () => {
    const base = createWorkbenchDesign('mercury-capsule');
    const redundant = evaluateWorkbenchDesign(base, BASE_CAPABILITIES);
    expect(redundant.bus.faultToleranceScore).toBe(100);
    expect(redundant.bus.redundancyTier).toBe('redundant');
    expect(redundant.bus.singlePointFailures).toEqual([]);
    expect(redundant.bus.massKg).toBeGreaterThan(30);
    expect(redundant.bus.powerW).toBeGreaterThan(30);

    const stripped = {
      ...base,
      buses: { powerRedundant: false, coolantLoop: false, backupAvionics: false },
    };
    const spf = evaluateWorkbenchDesign(stripped, BASE_CAPABILITIES);
    expect(spf.bus.faultToleranceScore).toBe(0);
    expect(spf.bus.redundancyTier).toBe('single-string');
    expect(spf.bus.singlePointFailures).toHaveLength(3);
    expect(spf.bus.massKg).toBeLessThan(redundant.bus.massKg);
    expect(spf.bus.powerW).toBeLessThan(redundant.bus.powerW);

    // Single flight computer is still an avionics SPF even with bus toggle on
    const oneComputer = evaluateWorkbenchDesign(
      { ...base, spec: { ...base.spec, computers: 1 } },
      BASE_CAPABILITIES,
    );
    expect(oneComputer.bus.singlePointFailures.some(s => /avionics/i.test(s))).toBe(true);
  });

  it('toggles IF -> THEN safety cards and flags bus-dependent rules when backup bus is off', () => {
    let design = createWorkbenchDesign('mercury-capsule');
    const initial = evaluateWorkbenchDesign(design, BASE_CAPABILITIES);
    expect(initial.safety.armedCount).toBe(5);
    expect(initial.safety.blockedRuleIds).toEqual([]);
    expect(initial.safety.status).toBe('nominal');

    // Toggle off the drogue rule
    design = toggleSafetyRule(design, 'reentry-drogue');
    const afterToggle = evaluateWorkbenchDesign(design, BASE_CAPABILITIES);
    expect(afterToggle.safety.armedCount).toBe(4);
    expect(design.rules.find(r => r.id === 'reentry-drogue')?.enabled).toBe(false);

    // Turn off backupAvionics -> avionics-failover card becomes blocked
    const noBackup = { ...design, buses: { ...design.buses, backupAvionics: false } };
    const blockedEval = evaluateWorkbenchDesign(noBackup, BASE_CAPABILITIES);
    expect(blockedEval.safety.blockedRuleIds).toContain('avionics-failover');
    expect(blockedEval.safety.status).toBe('degraded');
  });
});

describe('3D Cutaway WorkbenchScene', () => {
  it('generates zero-NaN geometry across all 4 templates and cutaway/xray/closed view modes', () => {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 200);
    const canvas = makeMockCanvas();
    const wbScene = new WorkbenchScene({ scene, camera, canvas });

    const templates: readonly WorkbenchTemplateId[] = [
      'mercury-capsule', 'xplane-cockpit', 'probe-bus', 'lunar-lander',
    ];
    const modes: readonly HullViewMode[] = ['cutaway', 'xray', 'closed'];

    for (const tplId of templates) {
      const design = createWorkbenchDesign(tplId);
      const ev = evaluateWorkbenchDesign(design, BASE_CAPABILITIES);
      for (const mode of modes) {
        wbScene.setDesign(design, ev, mode, design.slots[0]?.slotId ?? null);
        wbScene.update(0.016);
        const meshes = assertZeroNaNVertices(scene);
        expect(meshes).toBeGreaterThan(8);
        expect(Boolean(scene.getObjectByName('hull-inner-liner'))).toBe(mode === 'cutaway');
      }
    }

    wbScene.dispose();
  });

  it('moves the 3D CoM marker when rails shift, toggles bus conduits, and disposes cleanly without touching shared materials', () => {
    const scene = new THREE.Scene();
    const prevBg = new THREE.Color(0x112233);
    scene.background = prevBg;
    const camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 200);
    const canvas = makeMockCanvas();
    const wbScene = new WorkbenchScene({ scene, camera, canvas });

    let design = createWorkbenchDesign('mercury-capsule');
    let ev = evaluateWorkbenchDesign(design, BASE_CAPABILITIES);
    wbScene.setDesign(design, ev, 'cutaway', 'slot-batt-1');

    const comObj = scene.getObjectByName('com-marker')!;
    expect(comObj).toBeDefined();
    const beforePos = comObj.position.clone();
    expect(scene.getObjectByName('bus-power-b')).toBeDefined();
    expect(scene.getObjectByName('bus-coolant-loop')).toBeDefined();
    expect(scene.getObjectByName('bus-backup-avionics')).toBeDefined();

    // Move heavy battery to dorsal rail & disable redundant conduits
    design = moveSlotToRail(design, 'slot-batt-1', 'dorsal');
    design = updateSlotOffset(design, 'slot-batt-1', [0, 0.78, 1.2]);
    design = { ...design, buses: { powerRedundant: false, coolantLoop: false, backupAvionics: false } };
    ev = evaluateWorkbenchDesign(design, BASE_CAPABILITIES);
    wbScene.setDesign(design, ev, 'cutaway', 'slot-batt-1');

    expect(comObj.position.distanceTo(beforePos)).toBeGreaterThan(0.05);
    expect(scene.getObjectByName('bus-power-b')).toBeUndefined();
    expect(scene.getObjectByName('bus-coolant-loop')).toBeUndefined();
    expect(scene.getObjectByName('bus-backup-avionics')).toBeUndefined();

    // Ensure shared materials from getMaterial(...) are NEVER disposed
    const sharedSpies = MATERIAL_IDS.map(id => vi.spyOn(getMaterial(id), 'dispose'));
    wbScene.dispose();
    for (const spy of sharedSpies) expect(spy).not.toHaveBeenCalled();
    expect(scene.getObjectByName('workbench-bay-root')).toBeUndefined();
    expect(scene.background).toBe(prevBg);
  });
});
