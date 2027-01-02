import { describe, expect, it, vi } from 'vitest';
import { Mesh, PerspectiveCamera, Scene, Vector3 } from 'three/webgpu';
import { formatSceneRoute } from '../../src/contracts/scenes.ts';
import type { GameSessionSnapshot } from '../../src/contracts/session.ts';
import { XPLANE_0, SOUNDING_0 } from '../../src/data/craft.ts';
import { getMaterial } from '../../src/hardware/materials.ts';
import {
  FACILITIES,
  FACILITY_IDS,
  SpaceCenterScene,
  resolveFacilityIdFromObject,
  resolveFacilityRoute,
  resolveShowroomRoute,
  type SpaceCenterFacilityId,
} from '../../src/facilities/spacecenter/index.ts';

function makeCamera(): PerspectiveCamera {
  const camera = new PerspectiveCamera(48, 16 / 9, 0.15, 60_000);
  camera.updateProjectionMatrix();
  return camera;
}

function makeCanvasStub() {
  const target = Object.assign(new EventTarget(), {
    style: { touchAction: 'auto', cursor: 'default' },
    clientWidth: 1280,
    clientHeight: 720,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 720 }),
    setPointerCapture: () => {},
    releasePointerCapture: () => {},
    hasPointerCapture: () => false,
  });
  return target as unknown as HTMLElement;
}

function makeSnapshot(activeCraftId = 'xplane-0'): GameSessionSnapshot {
  return {
    agencyName: 'KARMAN',
    calendarDate: '1951-01-01',
    funds: 2_500_000,
    prestige: 15,
    unlockedTechIds: [],
    masteryPoints: {
      propulsion: 0,
      materials: 0,
      aerothermodynamics: 0,
      avionics: 0,
      'spacecraft-systems': 0,
      structures: 0,
    },
    certifiedEngines: [],
    savedCraft: [
      { id: 'custom-jet-1', name: 'X-1B Dart', mode: 'hangar', blueprint: XPLANE_0 },
      { id: 'custom-rkt-1', name: 'Vanguard I', mode: 'vab', blueprint: SOUNDING_0 },
    ],
    activeCraftId,
    lastDebrief: null,
  };
}

describe('Space Center 3D complex', () => {
  it.each(['day', 'twilight'] as const)('constructs all 5 clickable facilities with valid non-NaN geometry in %s', time => {
    const scene = new Scene();
    const camera = makeCamera();
    const complex = new SpaceCenterScene({ scene, camera, time });

    expect(complex.facilities.size).toBe(5);
    for (const id of FACILITY_IDS) {
      const rig = complex.facilities.get(id);
      expect(rig).toBeDefined();
      expect(rig!.group.userData.facilityId).toBe(id);

      let meshCount = 0;
      rig!.group.traverse(node => {
        if (!(node instanceof Mesh)) return;
        meshCount++;
        expect(resolveFacilityIdFromObject(node)).toBe(id);
        const pos = node.geometry.getAttribute('position');
        expect(pos).toBeDefined();
        expect(pos.count).toBeGreaterThan(0);
        for (let i = 0; i < pos.count; i++) {
          expect(Number.isFinite(pos.getX(i))).toBe(true);
          expect(Number.isFinite(pos.getY(i))).toBe(true);
          expect(Number.isFinite(pos.getZ(i))).toBe(true);
        }
      });
      expect(meshCount).toBeGreaterThanOrEqual(8);
    }

    let totalMeshes = 0;
    complex.root.traverse(node => {
      if (!(node instanceof Mesh)) return;
      totalMeshes++;
      const pos = node.geometry.getAttribute('position');
      for (let i = 0; i < pos.count; i++) {
        expect(Number.isFinite(pos.getX(i))).toBe(true);
        expect(Number.isFinite(pos.getY(i))).toBe(true);
        expect(Number.isFinite(pos.getZ(i))).toBe(true);
      }
    });
    expect(totalMeshes).toBeGreaterThan(80);
    expect(resolveFacilityIdFromObject(complex.atmosphere)).toBeNull();

    complex.dispose();
  });

  it('raycasts every clickable facility from the establishing camera and projects tooltips on screen', () => {
    const scene = new Scene();
    const camera = makeCamera();
    const complex = new SpaceCenterScene({ scene, camera, time: 'day' });
    complex.update(0);

    for (const id of FACILITY_IDS) {
      const desc = FACILITIES[id];
      const probeY = id === 'runway' ? 0.16 : 2.2;
      const probe = new Vector3(desc.anchor[0], desc.anchor[1] + probeY, desc.anchor[2]).project(camera);
      expect(probe.z).toBeGreaterThanOrEqual(-1);
      expect(probe.z).toBeLessThanOrEqual(1);
      expect(complex.raycastFacility(probe.x, probe.y)).toBe(id);

      const tip = complex.projectFacilityTooltip(id, 1280, 720);
      expect(tip.visible).toBe(true);
      expect(tip.x).toBeGreaterThan(0);
      expect(tip.x).toBeLessThan(1280);
      expect(tip.y).toBeGreaterThan(0);
      expect(tip.y).toBeLessThan(720);
    }

    complex.dispose();
  });

  it('resolves every facility ID and showroom to the exact SceneRoute', () => {
    const expected: Record<SpaceCenterFacilityId, string> = {
      teststand: '?scene=teststand&time=day',
      vab: '?scene=vab&time=day',
      lab: '?scene=lab&time=day',
      runway: '?scene=flight&site=desert&craft=xplane-0&time=day',
      pad: '?scene=flight&site=cape&craft=sounding-0&time=day',
    };

    for (const id of FACILITY_IDS) {
      const route = resolveFacilityRoute(id, 'day');
      expect(formatSceneRoute(route)).toBe(expected[id]);
    }

    expect(formatSceneRoute(resolveShowroomRoute('twilight'))).toBe('?scene=gallery&time=twilight');

    // Space Center VAB route omits hardcoded mode so active custom VAB rockets are preserved (B5)
    const vabRoute = resolveFacilityRoute('vab', 'day', makeSnapshot('custom-rkt-1'));
    expect(vabRoute.mode).toBeUndefined();

    const jetRoute = resolveFacilityRoute('runway', 'day', makeSnapshot('custom-jet-1'));
    expect(jetRoute.site).toBe('desert');
    expect(jetRoute.customCraftId).toBe('custom-jet-1');

    const rocketRoute = resolveFacilityRoute('pad', 'twilight', makeSnapshot('custom-rkt-1'));
    expect(rocketRoute.site).toBe('cape');
    expect(rocketRoute.customCraftId).toBe('custom-rkt-1');
  });

  it('replaces TSL NodeMaterial on SpaceCenterScene Atmosphere in WebGL2 fallback mode (B4)', () => {
    const scene = new Scene();
    const camera = makeCamera();
    const complex = new SpaceCenterScene({ scene, camera, time: 'twilight', backend: 'webgl' });

    complex.root.traverse(node => {
      if (node instanceof Mesh) {
        for (const mat of [node.material].flat()) {
          expect('isNodeMaterial' in mat && Boolean((mat as { isNodeMaterial?: unknown }).isNodeMaterial)).toBe(false);
        }
      }
    });

    complex.dispose();
  });

  it('supports gentle drag orbit without firing click selection and selects on click', () => {
    const scene = new Scene();
    const camera = makeCamera();
    const canvas = makeCanvasStub();
    const selected: SpaceCenterFacilityId[] = [];
    const complex = new SpaceCenterScene({
      scene,
      camera,
      time: 'day',
      canvas,
      onSelectFacility: id => selected.push(id),
    });

    const startPos = camera.position.clone();
    canvas.dispatchEvent(Object.assign(new Event('pointerdown'), { button: 0, pointerId: 1, clientX: 600, clientY: 360 }));
    canvas.dispatchEvent(Object.assign(new Event('pointermove'), { pointerId: 1, clientX: 740, clientY: 320 }));
    canvas.dispatchEvent(Object.assign(new Event('pointerup'), { pointerId: 1, clientX: 740, clientY: 320 }));
    complex.update(0.5);

    expect(camera.position.distanceTo(startPos)).toBeGreaterThan(2);
    expect(selected).toEqual([]);

    const vabPos = FACILITIES.vab.anchor;
    const projected = new Vector3(vabPos[0], vabPos[1] + 3, vabPos[2]).project(camera);
    const clickX = (projected.x * 0.5 + 0.5) * 1280;
    const clickY = (-projected.y * 0.5 + 0.5) * 720;

    canvas.dispatchEvent(Object.assign(new Event('pointerdown'), { button: 0, pointerId: 2, clientX: clickX, clientY: clickY }));
    canvas.dispatchEvent(Object.assign(new Event('pointerup'), { pointerId: 2, clientX: clickX, clientY: clickY }));

    expect(selected).toEqual(['vab']);

    complex.dispose();
    expect(canvas.style.touchAction).toBe('auto');
    expect(canvas.style.cursor).toBe('default');
  });

  it('disposes owned GPU resources cleanly without disposing shared hardware materials', () => {
    const scene = new Scene();
    const camera = makeCamera();
    const sharedMat = getMaterial('al-bare');
    const sharedDispose = vi.spyOn(sharedMat, 'dispose');
    const complex = new SpaceCenterScene({ scene, camera, time: 'twilight' });

    const ownedMeshes: Mesh[] = [];
    complex.root.traverse(node => {
      if (node instanceof Mesh) ownedMeshes.push(node);
    });
    const geomSpies = ownedMeshes.slice(0, 5).map(m => vi.spyOn(m.geometry, 'dispose'));

    expect(scene.children).toContain(complex.root);
    complex.dispose();

    expect(scene.children).toHaveLength(0);
    expect(complex.root.parent).toBeNull();
    for (const spy of geomSpies) expect(spy).toHaveBeenCalledTimes(1);
    expect(sharedDispose).not.toHaveBeenCalled();

    // Idempotent second dispose does not throw
    expect(() => complex.dispose()).not.toThrow();
  });
});
