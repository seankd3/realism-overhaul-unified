import { engineSkirt, intakeShape, nozzleRadius, nozzleRim } from '../data/airframe.ts';
import * as THREE from 'three/webgpu';
import type { PartBlueprint } from '../contracts/hardware.ts';
import { band, batchRigid, block, group, pipe, ring, shell, TAU, type Profile } from './geometry.ts';

export function addRocketEngine(parent: THREE.Group, part: PartBlueprint, mountRadius: number) {
  const h = part.lengthM / 2;
  const r = nozzleRadius(part);
  const mount = part.radiusM;
  const id = part.materialId;
  // Tapered thrust skirt bridges the gap between the tank dome and engine mount.
  shell(parent, 'paint-white', engineSkirt(part, mountRadius));
  band(parent, 'paint-black', mountRadius, h * 0.94, 0.075);
  ring(parent, 'al-bare', mount, 0.023, h * 0.52);
  shell(parent, id, [[r * 0.39, -h * 0.18], [r * 0.74, h * 0.04], [r * 0.74, h * 0.52]]);
  band(parent, 'stainless', r * 0.74, h * 0.27, 0.09, 0.024);
  const bell: Profile = [];
  for (let i = 0; i <= 12; i++) {
    const t = i / 12;
    const z = h * (0.82 * t - 1);
    const radius = r * (1 - 0.25 * t - 0.36 * t * t);
    bell.push([radius, z]);
    if (i % 3 === 0) ring(parent, 'stainless', radius, nozzleRim(part), z);
  }
  shell(parent, id, bell);
  shell(parent, 'tps-ablative', [...bell].reverse().map(([radius, z]) => [radius - 0.005, z]));
  shell(parent, 'paint-black', [[0.001, 0], [r * 0.4, -h * 0.18]]);
  ring(parent, 'stainless', r * 0.76, 0.021, h * 0.06);
  for (const sign of [-1, 1]) {
    const x = mount * sign;
    pipe(parent, 'al-bare', 0.028, [x * 0.8, 0, h * 0.61], [x * 0.42, 0, 0]);
    pipe(parent, 'stainless', 0.015, [x * 0.42, 0, 0], [x * 0.27, 0, -h * 0.38]);
    ring(parent, 'nozzle-alloy', 0.031, 0.012, 0).position.x = x * 0.42;
  }
  const pump = group(parent, 'turbopump', 0, mount * 0.64, h * 0.25);
  pump.rotation.y = Math.PI / 2;
  ring(pump, 'al-bare', 0.081, 0.038, 0);
  shell(pump, id, [[0.001, -0.1], [0.056, -0.08], [0.056, 0.08], [0.001, 0.1]]);
  pipe(parent, 'stainless', 0.029, [0, mount, h * 0.68], [0, mount * 0.91, h * 0.31],
    [0.12, mount * 0.69, h * 0.2], [0.12, 0.05, h * 0.09]);
  pipe(parent, id, 0.034, [-0.06, mount * 0.64, h * 0.25], [-0.15, mount * 0.6, h * 0.14],
    [-0.16, mount * 0.5, -h * 0.18], [-0.15, mount * 0.46, -h * 0.56]);
  batchRigid(parent);
}

export function addJetEngine(parent: THREE.Group, part: PartBlueprint, mountRadius: number) {
  const h = part.lengthM / 2, r = part.radiusM;
  const exit = nozzleRadius(part);
  shell(parent, 'al-bare', engineSkirt(part, mountRadius));
  band(parent, 'paint-black', r * 1.06, -h * 0.39, 0.14, 0.018);
  band(parent, 'stainless', r, -h * 0.53, 0.1, 0.034);
  const count = 20;
  for (let i = 0; i < count; i++) {
    const start = TAU * i / count;
    shell(parent, part.materialId, [[exit, -h], [r * 0.98, -h * 0.73], [r, -h * 0.51]],
      start, TAU * 0.96 / count, 4);
  }
  ring(parent, 'stainless', exit, nozzleRim(part), -h);
  shell(parent, 'tps-ablative', [[0.002, 0], [exit * 0.95, -h * 0.54], [exit * 0.99, -h]]);
  for (const t of [0.53, 0.6, 0.67]) ring(parent, part.materialId, exit * 0.94, 0.017, -h * t);
  batchRigid(parent);
}

export function addIntakes(parent: THREE.Group, radius: number, length: number) {
  for (const sign of [-1, 1]) {
    const { x, y, z, r, scaleX, scaleY, rim } = intakeShape(radius, length);
    const intake = group(parent, 'intake', sign * x, y, z);
    intake.scale.set(scaleX, scaleY, 1);
    shell(intake, 'paint-white', [[0.015, -length * 0.56], [r * 0.81, -length * 0.29], [r, 0]]);
    ring(intake, 'al-bare', r, rim, 0);
    shell(intake, 'paint-black', [[r, 0], [r * 0.94, -0.28], [0.001, -0.29]]);
    shell(intake, 'nozzle-alloy', [[r * 0.52, -0.27], [r * 0.39, -0.08], [0.002, 0.4]]);
    block(intake, 'stainless', [0.018, 2 * r, 0.32], [0, 0, -0.14]);
    batchRigid(intake);
  }
}
