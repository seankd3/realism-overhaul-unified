import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { buildProceduralEngineMesh, type ProceduralEngineMesh } from '../../src/hardware/engineMesh.ts';
import { getMaterial } from '../../src/hardware/materials.ts';
import { analyzeRocket, type JetDesign, type RocketDesign } from '../../src/program/engineArchitect.ts';
import { BASE_CAPABILITIES } from '../../src/data/tech.ts';

const rocket = {
  kind: 'rocket', cycle: 'pressure-fed', propellant: 'kerolox', chamberPressureBar: 30,
  throatDiameterM: 0.12, expansionRatio: 12, nozzleAlloy: 'nozzle-alloy', cooling: 'regenerative',
  gimbalDeg: 5,
} as const satisfies RocketDesign;
const turbojet = {
  kind: 'jet', cycle: 'turbojet', airFlowKgS: 75, pressureRatio: 10, turbineInletTempK: 1200,
} as const satisfies JetDesign;
const jets: JetDesign[] = [
  turbojet, { ...turbojet, cycle: 'afterburner' },
  { ...turbojet, cycle: 'turbofan', bypassRatio: 9, airFlowKgS: 500 },
  { kind: 'jet', cycle: 'ramjet', combustorTempK: 1900, inletMach: 2.1, airFlowKgS: 100 },
];

function meshes(engine: THREE.Object3D) {
  const result: THREE.Mesh<THREE.BufferGeometry, THREE.MeshPhysicalMaterial>[] = [];
  engine.traverse(node => {
    if (node instanceof THREE.Mesh) result.push(node);
  });
  return result;
}

function inspect(engine: ProceduralEngineMesh) {
  expect(engine).toBeInstanceOf(THREE.Group);
  expect(engine.boundingLengthM).toBeGreaterThan(0);
  expect(engine.exitRadiusM).toBeGreaterThan(0);
  const bounds = new THREE.Box3().setFromObject(engine, true);
  const anchor = engine.plumeAnchor.getWorldPosition(new THREE.Vector3());
  expect(anchor.x).toBe(0);
  expect(anchor.y).toBe(0);
  expect(anchor.z).toBeCloseTo(-engine.boundingLengthM / 2, 6);
  // Positions are Float32 even though the placement transforms are double precision.
  const tolerance = 1e-7 * engine.boundingLengthM;
  expect(Math.abs(bounds.min.z - anchor.z)).toBeLessThan(tolerance);
  expect(Math.abs(bounds.max.z + anchor.z)).toBeLessThan(tolerance);
  const parts = meshes(engine);
  expect(parts.length).toBeGreaterThan(0);
  let aperture = Infinity;
  const point = new THREE.Vector3();
  for (const part of parts) {
    const geo = part.geometry, count = geo.getAttribute('position').count;
    expect(part.material).toBeInstanceOf(THREE.MeshPhysicalMaterial);
    expect(part.matrixWorld.elements.every(Number.isFinite)).toBe(true);
    expect(count).toBeGreaterThan(2);
    for (const name of ['position', 'normal', 'uv']) {
      const attr = geo.getAttribute(name);
      expect(attr.count).toBe(count);
      expect(attr.array.every(Number.isFinite), part.name + '/' + name).toBe(true);
    }
    expect(geo.index!.count).toBeGreaterThanOrEqual(3);
    expect(geo.index!.array.every(i => i < count)).toBe(true);
    for (let i = 0; i < count; i++) {
      part.getVertexPosition(i, point).applyMatrix4(part.matrixWorld);
      if (Math.abs(point.z - anchor.z) < tolerance) aperture = Math.min(aperture, Math.hypot(point.x, point.y));
    }
  }
  expect(Math.abs(aperture - engine.exitRadiusM)).toBeLessThan(tolerance);
}

describe('Procedural rocket engines', () => {
  for (const cycle of ['pressure-fed', 'gas-generator', 'expander', 'staged-combustion', 'full-flow', 'tap-off'] as const) {
    it('builds finite ' + cycle + ' hardware and the corresponding feed path', () => {
      const engine = buildProceduralEngineMesh({ ...rocket, cycle });
      inspect(engine);
      expect(engine.getObjectByName('injector-manifold')).toBeDefined();
      const staged = cycle === 'staged-combustion' || cycle === 'full-flow';
      expect(engine.getObjectsByProperty('name', 'turbopump')).toHaveLength(staged ? 2 : cycle === 'pressure-fed' ? 0 : 1);
      expect(engine.getObjectsByProperty('name', 'preburner')).toHaveLength(cycle === 'full-flow' ? 2 : staged ? 1 : 0);
      expect(!!engine.getObjectByName('gas-generator')).toBe(cycle === 'gas-generator');
      expect(!!engine.getObjectByName('turbine-exhaust')).toBe(cycle === 'gas-generator' || cycle === 'tap-off');
      expect(!!engine.getObjectByName('regenerative-return')).toBe(cycle === 'expander');
    });
  }

  it('keeps the solid motor free of liquid feed hardware', () => {
    const engine = buildProceduralEngineMesh({ ...rocket, cycle: 'solid', propellant: 'composite-solid', cooling: 'ablative' });
    inspect(engine);
    expect(engine.getObjectByName('feed-system')).toBeUndefined();
  });

  it('adds mechanical geometry for staged combustion', () => {
    const simple = buildProceduralEngineMesh(rocket);
    const staged = buildProceduralEngineMesh({ ...rocket, cycle: 'staged-combustion' });
    expect(meshes(staged).length).toBeGreaterThan(meshes(simple).length);
  });

  it('matches analyzed area, scales with throat diameter and lengthens the vacuum bell', () => {
    const sea = buildProceduralEngineMesh(rocket);
    const design = { ...rocket, expansionRatio: 80 };
    const analysis = analyzeRocket(design, BASE_CAPABILITIES);
    const vacuum = buildProceduralEngineMesh(design, analysis);
    inspect(vacuum);
    expect(vacuum.exitRadiusM).toBeCloseTo(sea.exitRadiusM * Math.sqrt(80 / 12));
    expect(vacuum.exitRadiusM).toBeGreaterThan(sea.exitRadiusM);
    expect(vacuum.boundingLengthM).toBeGreaterThan(sea.boundingLengthM);
    expect(Math.PI * vacuum.exitRadiusM ** 2).toBeCloseTo(analysis.exitAreaM2);
    const large = buildProceduralEngineMesh({ ...rocket, throatDiameterM: 2 * rocket.throatDiameterM });
    expect(large.exitRadiusM).toBeCloseTo(2 * sea.exitRadiusM);
  });

  it('keeps exit geometry finite at both ends of the design envelope', () => {
    inspect(buildProceduralEngineMesh({ ...rocket, cycle: 'gas-generator', throatDiameterM: 0.001, expansionRatio: 1 }));
    inspect(buildProceduralEngineMesh({ ...rocket, cycle: 'expander', throatDiameterM: 5, expansionRatio: 1000 }));
  });

  it('separates ablative, alloy and copper channel finishes', () => {
    const finish = (cooling: RocketDesign['cooling']) => {
      const engine = buildProceduralEngineMesh({ ...rocket, cooling, nozzleAlloy: 'stainless' });
      return meshes(engine.getObjectByName('bell')!).map(m => m.material);
    };
    const carbon = finish('ablative'), film = finish('film'), regen = finish('regenerative');
    expect(carbon.every(m => m.roughness === getMaterial('tps-ablative').roughness)).toBe(true);
    expect(film.every(m => m.map === getMaterial('stainless').map)).toBe(true);
    expect(regen.some(m => m.map === getMaterial('nozzle-alloy').map && m.color.r > m.color.b)).toBe(true);
  });

  it('moves the plume with the nozzle while the thrust frame stays fixed', () => {
    const engine = buildProceduralEngineMesh(rocket);
    const frame = engine.getObjectByName('thrust-frame')!;
    const mount = frame.getWorldPosition(new THREE.Vector3());
    const before = engine.plumeAnchor.getWorldPosition(new THREE.Vector3());
    engine.gimbalPivot.rotation.x = THREE.MathUtils.degToRad(rocket.gimbalDeg);
    const after = engine.plumeAnchor.getWorldPosition(new THREE.Vector3());
    expect(after.y).toBeGreaterThan(before.y);
    expect(frame.getWorldPosition(new THREE.Vector3())).toEqual(mount);
    expect(engine.getObjectByName('gimbal-actuators')).toBeDefined();
  });

  it('isolates hot surfaces and leaves library materials and cold engines untouched', () => {
    const shared = getMaterial('nozzle-alloy'), original = shared.emissive.clone();
    const a = buildProceduralEngineMesh(rocket), b = buildProceduralEngineMesh(rocket);
    const emissive = (e: ProceduralEngineMesh) => meshes(e.getObjectByName('bell')!)
      .map(m => m.material.emissiveIntensity * m.material.emissive.r);
    expect(Math.max(...emissive(a))).toBe(0);
    a.setThrottleVisual(0, 1);
    expect(Math.max(...emissive(a))).toBeGreaterThan(0);
    expect(Math.max(...emissive(b))).toBe(0);
    expect(shared.emissive).toEqual(original);
    a.setThrottleVisual(0, 0);
    expect(Math.max(...emissive(a))).toBe(0);
  });
});

describe('Procedural jet engines', () => {
  it('exposes the swept blade faces to an observer upstream of the intake', () => {
    const engine = buildProceduralEngineMesh(turbojet);
    const bounds = new THREE.Box3().setFromObject(engine, true);
    const ray = new THREE.Raycaster(new THREE.Vector3(), new THREE.Vector3(0, 0, -1));
    let blades = 0;
    for (let i = 0; i < 100; i++) {
      const a = i * Math.PI / 50, r = bounds.max.x * 0.6;
      ray.ray.origin.set(r * Math.cos(a), r * Math.sin(a), bounds.max.z + 1);
      if (ray.intersectObject(engine)[0]?.object.parent?.name === 'compressor') blades++;
    }
    expect(blades).toBeGreaterThan(50);
    expect(blades).toBeLessThan(100);
  });

  for (const design of jets) {
    it('keeps the ' + design.cycle + ' exhaust aligned through a throttle sweep', () => {
      const engine = buildProceduralEngineMesh(design);
      inspect(engine);
      expect(!!engine.getObjectByName('bypass-fan')).toBe(design.cycle === 'turbofan');
      expect(!!engine.getObjectByName('compressor')).toBe(design.cycle === 'turbojet' || design.cycle === 'afterburner');
      expect(!!engine.getObjectByName('flameholder')).toBe(design.cycle === 'afterburner' || design.cycle === 'ramjet');
      const idle = engine.exitRadiusM;
      engine.setThrottleVisual(1, 0.85);
      expect(engine.exitRadiusM).toBeGreaterThan(idle);
      inspect(engine);
      engine.setThrottleVisual(0, 0);
      expect(engine.exitRadiusM).toBe(idle);
    });
  }
});
