import * as THREE from 'three/webgpu';
import type { TimeOfDay } from '../../contracts/scenes.ts';
import { getMaterial } from '../../hardware/materials.ts';

type XYZ = [number, number, number];
const STEEL = 0x5c6870;
const DARK = 0x2c3138;
const CONCRETE = 0x9b958b;
const CONCRETE_ALT = 0x8e877d;
const SAFETY = 0xf4ae35;
const RED = 0xc5422d;
const IVORY = 0xe9e2cf;

class StaticBatch {
  private readonly items: { matrix: THREE.Matrix4; color: THREE.Color }[] = [];

  add(color: number, size: XYZ, center: XYZ, rot: XYZ = [0, 0, 0]): void {
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(...rot));
    const m = new THREE.Matrix4().compose(new THREE.Vector3(...center), q, new THREE.Vector3(...size));
    this.items.push({ matrix: m, color: new THREE.Color(color) });
  }

  build(parent: THREE.Group, name: string, metalness: number, roughness: number): THREE.InstancedMesh {
    const mat = new THREE.MeshStandardMaterial({ metalness, roughness });
    const inst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), mat, this.items.length);
    inst.name = name;
    inst.castShadow = inst.receiveShadow = true;
    this.items.forEach((item, i) => {
      inst.setMatrixAt(i, item.matrix);
      inst.setColorAt(i, item.color);
    });
    parent.add(inst);
    return inst;
  }
}

export function buildTestStandBay(root: THREE.Group, time: TimeOfDay): void {
  const dusk = time === 'twilight';
  const concrete = new StaticBatch();
  const steel = new StaticBatch();

  // Ground concrete apron split cleanly around the central flame trench.
  concrete.add(CONCRETE, [56, 0.3, 24], [0, -0.15, -14.2]);
  concrete.add(CONCRETE, [56, 0.3, 24], [0, -0.15, 14.2]);
  concrete.add(CONCRETE_ALT, [24, 0.3, 4.4], [-15.8, -0.15, 0]);
  concrete.add(CONCRETE_ALT, [18, 0.3, 4.4], [20, -0.15, 0]);

  // Deep reinforced concrete flame trench & scorched refractory deflector chute.
  concrete.add(DARK, [15, 0.35, 4.5], [3.6, -2.55, 0]);
  for (const side of [-1, 1]) {
    concrete.add(CONCRETE_ALT, [15.6, 2.75, 0.9], [3.6, -1.25, side * 2.55]);
    concrete.add(CONCRETE, [15.6, 0.35, 1.3], [3.6, 0.12, side * 2.75]);
    steel.add(SAFETY, [15.4, 0.04, 0.22], [3.6, 0.31, side * 2.25]);
    // Water-deluge red header pipes and brass spray nozzles along trench lip.
    steel.add(RED, [10.5, 0.18, 0.18], [1.6, 0.42, side * 2.08]);
    for (let x = -2.4; x <= 5.4; x += 1.3) {
      steel.add(SAFETY, [0.14, 0.12, 0.24], [x, 0.36, side * 1.9], [0, 0, side * 0.25]);
    }
  }
  concrete.add(CONCRETE_ALT, [1.2, 3.0, 6.0], [-4.2, -1.2, 0]);
  steel.add(DARK, [3.2, 0.26, 4.1], [-1.3, -1.55, 0], [0, 0, -0.68]);
  steel.add(DARK, [3.8, 0.26, 4.1], [1.3, -2.25, 0], [0, 0, -0.22]);

  // Heavy steel gantry truss & bolted overhead thrust crosshead.
  for (const sx of [-2.1, 2.1]) {
    for (const sz of [-2.0, 2.0]) {
      steel.add(STEEL, [0.32, 9.2, 0.32], [sx, 4.6, sz]);
      concrete.add(CONCRETE, [0.95, 0.55, 0.95], [sx, 0.27, sz]);
    }
    for (const level of [1.6, 4.6, 7.6]) {
      steel.add(STEEL, [0.16, 4.8, 0.16], [sx, level, 0], [Math.PI / 4, 0, 0]);
      steel.add(STEEL, [0.16, 4.8, 0.16], [sx, level, 0], [-Math.PI / 4, 0, 0]);
    }
  }
  steel.add(DARK, [4.8, 0.62, 0.9], [0, 5.75, 0]);
  steel.add(STEEL, [4.6, 0.28, 4.4], [0, 6.18, 0]);
  steel.add(STEEL, [4.6, 0.26, 4.4], [0, 9.1, 0]);
  for (const sz of [-2.0, 2.0]) {
    steel.add(STEEL, [4.4, 0.24, 0.24], [0, 3.2, sz]);
    steel.add(SAFETY, [4.5, 0.06, 0.06], [0, 7.25, sz * 1.06]);
    steel.add(SAFETY, [4.5, 0.06, 0.06], [0, 6.75, sz * 1.06]);
  }

  // Bolted aluminum load-cell thrust collar.
  const collar = new THREE.Mesh(
    new THREE.CylinderGeometry(0.74, 0.82, 0.44, 24),
    getMaterial('al-bare'),
  );
  collar.position.set(0, 5.38, 0);
  collar.castShadow = collar.receiveShadow = true;
  root.add(collar);

  // Propellant run-tanks (LOX blue band + Fuel red band) and overhead pipe bridge.
  for (const [z, bandColor] of [[-2.4, 0x3b729c], [1.4, RED]] as const) {
    const tank = new THREE.Mesh(
      new THREE.CylinderGeometry(1.15, 1.15, 4.8, 24),
      new THREE.MeshStandardMaterial({ color: IVORY, metalness: 0.25, roughness: 0.42 }),
    );
    tank.position.set(-7.0, 3.1, z);
    tank.castShadow = tank.receiveShadow = true;
    root.add(tank);
    const band = new THREE.Mesh(
      new THREE.CylinderGeometry(1.17, 1.17, 0.34, 24),
      new THREE.MeshStandardMaterial({ color: bandColor, roughness: 0.5 }),
    );
    band.position.set(-7.0, 3.6, z);
    root.add(band);
    for (const dx of [-0.7, 0.7]) steel.add(STEEL, [0.22, 1.4, 0.22], [-7.0 + dx, 0.7, z]);
    steel.add(IVORY, [5.4, 0.2, 0.2], [-4.3, 5.2, z * 0.55]);
  }

  // Concrete observation bunker & twilight floodlight masts.
  concrete.add(CONCRETE, [7.2, 3.2, 4.6], [-4.8, 1.6, 10.6]);
  steel.add(0x1f2b35, [4.6, 0.85, 0.22], [-4.8, 2.25, 8.25]);
  for (const [x, z, color] of [
    [5.4, 5.4, 0xffb35c],
    [-5.4, 5.4, 0xb2dcff],
    [6.2, -5.4, 0xffb35c],
  ] as const) {
    steel.add(STEEL, [0.2, 8.4, 0.2], [x, 4.2, z]);
    steel.add(DARK, [1.2, 0.5, 0.35], [x, 8.5, z]);
    const lamp = new THREE.Mesh(
      new THREE.BoxGeometry(1.05, 0.34, 0.14),
      new THREE.MeshBasicMaterial({ color }),
    );
    lamp.position.set(x, 8.48, z > 0 ? z - 0.2 : z + 0.2);
    root.add(lamp);
    const light = new THREE.PointLight(color, dusk ? 240 : 65, 28, 1.6);
    light.position.copy(lamp.position);
    root.add(light);
  }

  concrete.build(root, 'Test stand concrete pad and flame trench', 0.04, 0.9);
  steel.build(root, 'Test stand gantry truss and deluge pipes', 0.42, 0.58);
}
