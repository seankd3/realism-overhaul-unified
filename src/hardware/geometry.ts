import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { MaterialId } from '../contracts/hardware.ts';
import { MATERIALS } from '../data/materials.ts';
import { getMaterial } from './materials.ts';

export const TAU = 2 * Math.PI;
export type Point = [number, number, number];
export type Profile = [radius: number, z: number][];

export function group(parent: THREE.Object3D, name: string, x = 0, y = 0, z = 0) {
  const node = new THREE.Group();
  node.name = name;
  node.position.set(x, y, z);
  parent.add(node);
  return node;
}

/** Geometry is authored in metres, including the UVs. */
export function mesh(parent: THREE.Object3D, geometry: THREE.BufferGeometry, id: MaterialId) {
  const uv = geometry.getAttribute('uv');
  const period = MATERIALS[id].detailScaleM;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / period, uv.getY(i) / period);
  const node = new THREE.Mesh(geometry, getMaterial(id));
  node.name = id;
  node.castShadow = id !== 'glass';
  node.receiveShadow = true;
  parent.add(node);
  return node;
}

/** Profile from aft to fore around body +Z. Reverse the profile for an interior wall. */
export function shell(parent: THREE.Object3D, id: MaterialId, profile: Profile,
  start = 0, arc = TAU, segments = Math.ceil(64 * arc / TAU)) {
  const points = profile.map(([r, z]) => new THREE.Vector2(r, z));
  const shape = new THREE.LatheGeometry(points, Math.max(3, segments), start, arc);
  const uv = shape.getAttribute('uv');
  const period = MATERIALS[id].detailScaleM;
  const circumference = TAU * Math.max(...points.map(p => p.x));
  const width = Math.max(1, Math.round(circumference / period)) * period * arc / TAU;
  let distance = 0;
  for (let j = 0; j < points.length; j++) {
    if (j) distance += points[j]!.distanceTo(points[j - 1]!);
    for (let i = j; i < uv.count; i += points.length) uv.setXY(i, uv.getX(i) * width, distance);
  }
  shape.normalizeNormals();
  return mesh(parent, shape.rotateX(Math.PI / 2), id);
}

export function band(parent: THREE.Object3D, id: MaterialId, radius: number, z: number,
  width: number, relief = 0.009) {
  const a = z - width / 2, b = z + width / 2;
  return shell(parent, id, [[radius, a], [radius + relief, a + width * 0.2],
    [radius + relief, b - width * 0.2], [radius, b]]);
}

export function block(parent: THREE.Object3D, id: MaterialId, dims: Point, center: Point) {
  const shape = new THREE.BoxGeometry(...dims);
  const uv = shape.getAttribute('uv');
  const [x, y, z] = dims;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) * (i < 8 ? z : x), uv.getY(i) * (i >= 8 && i < 16 ? z : y));
  }
  const box = mesh(parent, shape, id);
  box.position.set(...center);
  return box;
}

export function ring(parent: THREE.Object3D, id: MaterialId, radius: number, wire: number, z: number) {
  const shape = new THREE.TorusGeometry(radius, wire, 10, 48);
  const uv = shape.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * TAU * radius, uv.getY(i) * TAU * wire);
  return mesh(parent, shape.translate(0, 0, z), id);
}

export function pipe(parent: THREE.Object3D, id: MaterialId, radius: number, ...points: Point[]) {
  const curve = new THREE.CatmullRomCurve3(points.map(p => new THREE.Vector3(...p)));
  const shape = new THREE.TubeGeometry(curve, points.length === 2 ? 1 : 24, radius, 10);
  const uv = shape.getAttribute('uv');
  const length = curve.getLength();
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getY(i) * TAU * radius, uv.getX(i) * length);
  return mesh(parent, shape, id);
}

/** Collapse only rigid siblings. Hinge groups and attachment handles keep their transforms. */
export function batchRigid(parent: THREE.Group) {
  const batches = new Map<THREE.Material, THREE.Mesh[]>();
  for (const child of parent.children) {
    if (!(child instanceof THREE.Mesh) || child.material.transparent) continue;
    const batch = batches.get(child.material) ?? [];
    batch.push(child);
    batches.set(child.material, batch);
  }
  for (const [material, batch] of batches) {
    if (batch.length < 2) continue;
    const merged = mergeGeometries(batch.map(child => {
      child.updateMatrix();
      return child.geometry.applyMatrix4(child.matrix);
    }));
    parent.remove(...batch);
    const node = new THREE.Mesh(merged, material);
    node.name = material.name;
    node.castShadow = node.receiveShadow = true;
    parent.add(node);
  }
}
