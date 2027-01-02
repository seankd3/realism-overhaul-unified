import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { SOUNDING_0, XPLANE_0 } from '../../src/data/craft.ts';
import { MATERIAL_IDS, MATERIALS } from '../../src/data/materials.ts';
import { buildGalleryStage, buildVesselMesh, getMaterial } from '../../src/hardware/index.ts';

function inspect(root: THREE.Group) {
  let triangles = 0;
  root.updateMatrixWorld(true);
  root.traverse(node => {
    expect(node.matrixWorld.elements.every(Number.isFinite), node.name).toBe(true);
    if (!(node instanceof THREE.Mesh)) return;
    const geometry: THREE.BufferGeometry = node.geometry;
    const count = geometry.getAttribute('position').count;
    expect(count).toBeGreaterThan(2);
    for (const name of ['position', 'normal', 'uv']) {
      const attribute = geometry.getAttribute(name);
      expect(attribute.count).toBe(count);
      expect(attribute.array.every(Number.isFinite), node.name + '/' + name).toBe(true);
    }
    const index = geometry.getIndex()!;
    expect(index.array.every(i => i < count)).toBe(true);
    triangles += index.count / 3;
  });
  expect(triangles).toBeGreaterThan(0);
  return triangles;
}

describe('Hardware', () => {
  it('bakes real mapped surfaces in Node and preserves PBR calibration', () => {
    expect(typeof document).toBe('undefined');
    expect(MATERIAL_IDS).toHaveLength(10);
    for (const id of MATERIAL_IDS) {
      const { pbr } = MATERIALS[id];
      const material = getMaterial(id);
      expect(material).toBeInstanceOf(THREE.MeshStandardMaterial);
      expect(getMaterial(id)).toBe(material);
      expect(material.color.getHexString()).toBe(pbr.albedoHex.slice(1));
      expect(material.metalness).toBe(pbr.metalness);
      expect(material.roughness).toBe(pbr.roughness);
      expect(material.clearcoat).toBe(pbr.clearcoat);
      expect(material.metalnessMap).toBe(material.roughnessMap);
      for (const [map, channels] of [[material.map, [0]], [material.roughnessMap, [1]],
        [material.normalMap, [0, 1]]] as const) {
        expect(map).toBeInstanceOf(THREE.DataTexture);
        const data = (map as THREE.DataTexture).image.data as Uint8Array;
        const varies = channels.some(c => data.some((v, i) => i % 4 === c && v !== data[c]));
        expect(varies, map!.name).toBe(true);
      }
    }
    expect(getMaterial('glass').transparent).toBe(true);
  });

  for (const craft of [XPLANE_0, SOUNDING_0]) {
    it('builds finite ' + craft.id + ' hardware with its anchor at the engine exit', () => {
      const vessel = buildVesselMesh(craft);
      for (const part of craft.parts) {
        const node = vessel.getObjectByName(part.id)!;
        expect(node.position.toArray()).toEqual(part.offsetBodyM);
        expect(node.children.length).toBeGreaterThan(0);
      }
      const engine = craft.parts.find(p => p.engine)!;
      const [x, y, z] = engine.offsetBodyM;
      expect(vessel.plumeAnchor.parent).toBe(vessel);
      expect(vessel.plumeAnchor.position.toArray()).toEqual([x, y, z - engine.lengthM / 2]);
      expect(vessel.plumeAnchor.quaternion.equals(new THREE.Quaternion())).toBe(true);
      vessel.setControls({ pitch: 1, roll: -1, yaw: 2 });
      for (const { pivot, maxDeflectionRad } of vessel.controlSurfaces) {
        expect(Math.abs(pivot.rotation.x)).toBeCloseTo(maxDeflectionRad);
      }
      inspect(vessel);
    });
  }

  it('keeps all three tyres on the runway when deployed and folds them clear', () => {
    const jet = buildVesselMesh(XPLANE_0);
    expect(jet.gearStruts).toHaveLength(3);
    jet.updateMatrixWorld(true);
    for (const leg of jet.gearStruts) {
      expect(new THREE.Box3().setFromObject(leg, true).min.y).toBeCloseTo(-XPLANE_0.gearHeightM, 5);
    }
    jet.setGearDeployment(0.5);
    expect(jet.gearStruts.every(leg => leg.visible && leg.rotation.x !== 0)).toBe(true);
    jet.setGearDeployment(0);
    expect(jet.gearStruts.every(leg => !leg.visible)).toBe(true);
    for (const leg of jet.gearStruts) {
      const wheel = leg.getObjectByName('wheel')!;
      const center = wheel.getWorldPosition(new THREE.Vector3());
      const tyre = wheel.getObjectByName('paint-black') as THREE.Mesh;
      tyre.geometry.computeBoundingSphere();
      const bay = XPLANE_0.parts.find(p => p.kind === (leg.position.x ? 'fuselage' : 'cockpit'))!;
      expect(Math.hypot(center.x, center.y) + tyre.geometry.boundingSphere!.radius).toBeLessThan(bay.radiusM);
    }
    jet.setGearDeployment(1);
    expect(jet.gearStruts.every(leg => leg.visible && leg.rotation.x === 0)).toBe(true);
    expect(jet.controlSurfaces.map(s => s.axis).sort()).toEqual(['pitch', 'pitch', 'roll', 'roll', 'yaw']);
  });

  it('places four stabilizers around the sustainer', () => {
    const rocket = buildVesselMesh(SOUNDING_0);
    expect(rocket.gearStruts).toHaveLength(0);
    expect(rocket.controlSurfaces).toHaveLength(4);
    const fins = rocket.getObjectByName('sr-fins')!.children;
    expect(fins.map(f => f.rotation.z)).toEqual([0, Math.PI / 2, Math.PI, 1.5 * Math.PI]);
  });

  for (const time of ['day', 'twilight'] as const) {
    it('shows both craft and every material on the ' + time + ' sample rail', () => {
      const stage = buildGalleryStage(time);
      const samples = stage.getObjectByName('samples')!.children;
      expect(samples.map(s => s.userData.materialId)).toEqual(MATERIAL_IDS);
      for (const id of MATERIAL_IDS) {
        const sample = samples.find(s => s.userData.materialId === id)!;
        expect(sample.children.some(n => n instanceof THREE.Mesh && n.material === getMaterial(id))).toBe(true);
      }
      expect(stage.getObjectByName(XPLANE_0.id)).toBeDefined();
      expect(stage.getObjectByName(SOUNDING_0.id)).toBeDefined();
      expect(stage.children.some(n => n instanceof THREE.Light && n.intensity > 0)).toBe(true);
      inspect(stage);
    });
  }
});
