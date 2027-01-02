import { describe, expect, it, vi } from 'vitest';
import { Mesh, PerspectiveCamera, Scene, Vector3 } from 'three/webgpu';
import { getMaterial } from '../../src/hardware/materials.ts';
import {
  connections, createSpaceport, PRICE_PER_KG, purchasePropellant, type GroundFluid,
} from '../../src/program/spaceport.ts';
import {
  buildCandidateFacility, CATALOG_BY_KEY, commitPlacement,
  createStarterSpaceport, fastForwardConstruction, getMaxPurchasableKg, getPadReadiness,
  getSpaceportLinks, previewPlacement, SpaceportBuilderScene,
} from '../../src/facilities/spaceportBuilder/index.ts';

function makeCamera(): PerspectiveCamera {
  const camera = new PerspectiveCamera(48, 16 / 9, 1, 60_000);
  camera.updateProjectionMatrix();
  return camera;
}

function makeCanvasStub() {
  return Object.assign(new EventTarget(), {
    style: { touchAction: 'auto', cursor: 'default' },
    clientWidth: 1280,
    clientHeight: 720,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 720 }),
    setPointerCapture: () => {},
    releasePointerCapture: () => {},
    hasPointerCapture: () => false,
  }) as unknown as HTMLElement;
}

function assertAllVerticesFinite(root: { traverse: (cb: (node: unknown) => void) => void }): number {
  let meshCount = 0;
  root.traverse(node => {
    if (!(node instanceof Mesh)) return;
    meshCount++;
    const pos = node.geometry.getAttribute('position');
    expect(pos).toBeDefined();
    expect(pos.count).toBeGreaterThan(0);
    for (let i = 0; i < pos.count; i++) {
      expect(Number.isFinite(pos.getX(i))).toBe(true);
      expect(Number.isFinite(pos.getY(i))).toBe(true);
      expect(Number.isFinite(pos.getZ(i))).toBe(true);
    }
  });
  return meshCount;
}

describe('Spaceport Builder state & validation', () => {
  it('creates operational Cape and Desert starter layouts with active connections', () => {
    const cape = createStarterSpaceport('cape');
    const desert = createStarterSpaceport('desert');
    expect(cape.siteId).toBe('cape');
    expect(desert.siteId).toBe('desert');
    expect(cape.construction).toHaveLength(0);
    expect(cape.facilities.length).toBeGreaterThanOrEqual(10);

    const readiness = getPadReadiness(cape, 'pad-1');
    expect(readiness).toEqual({
      operational: true,
      pipeline: true,
      crawlerway: true,
      farmId: 'farm-1',
      hallId: 'vab-1',
    });
    expect(cape.farms['farm-1']?.lox).toBeGreaterThan(40_000);
    expect(cape.farms['farm-1']?.['rp-1']).toBeGreaterThan(20_000);
  });

  it('rejects blast, acoustic, and footprint setback violations and accepts clear placements', () => {
    const site = createStarterSpaceport('cape');

    const blastViolation = previewPlacement(site, buildCandidateFacility(site, CATALOG_BY_KEY.get('tank-farm')!, 420, 0));
    expect(blastViolation.valid).toBe(false);
    expect(blastViolation.reason).toMatch(/setback/i);
    expect(blastViolation.requiredRadiusM).toBe(230);

    const acousticViolation = previewPlacement(site, buildCandidateFacility(site, CATALOG_BY_KEY.get('habitat')!, 500, 0));
    expect(acousticViolation.valid).toBe(false);
    expect(acousticViolation.reason).toMatch(/setback/i);
    expect(acousticViolation.requiredRadiusM).toBe(320);

    const footprintViolation = previewPlacement(site, buildCandidateFacility(site, CATALOG_BY_KEY.get('power-tower')!, -390, 70));
    expect(footprintViolation.valid).toBe(false);
    expect(footprintViolation.requiredRadiusM).toBe(30);

    const heavyPad = CATALOG_BY_KEY.get('pad-heavy')!;
    const heavyTooClose = previewPlacement(site, buildCandidateFacility(site, heavyPad, 600, 0));
    expect(heavyTooClose.valid).toBe(false);
    expect(heavyTooClose.blastRadiusM).toBe(600);
    expect(heavyTooClose.acousticRadiusM).toBe(900);
    expect(heavyTooClose.requiredRadiusM).toBe(940);

    const heavyClear = previewPlacement(site, buildCandidateFacility(site, heavyPad, 920, 260));
    expect(heavyClear.valid).toBe(true);
    expect(heavyClear.reason).toBeNull();
    expect(heavyClear.autoLinkFarmId).toBe('farm-1');
    expect(heavyClear.autoLinkHallId).toBeTruthy();
  });

  it('requires a tank farm for liquefaction plants on empty sites', () => {
    const empty = createSpaceport({ siteId: 'cape', bodyId: 'earth', latDeg: 28.5, lonDeg: -80.6 });
    const plant = buildCandidateFacility(empty, CATALOG_BY_KEY.get('liquefaction-plant')!, 0, 0);
    const preview = previewPlacement(empty, plant);
    expect(preview.valid).toBe(false);
    expect(preview.reason).toMatch(/tank farm/i);
  });

  it('auto-links pipelines and crawlerways on commit and opens them after fast-forward', () => {
    const site = createStarterSpaceport('cape');
    const padEntry = CATALOG_BY_KEY.get('pad-medium')!;
    const startFunds = 2_000_000;

    const committed = commitPlacement(site, padEntry, 760, 240, startFunds);
    expect(committed.funds).toBe(startFunds - padEntry.costFunds);
    expect(committed.facility.type).toBe('launch-pad');
    expect(committed.crawlerway).not.toBeNull();

    const pendingLinks = getSpaceportLinks(committed.site);
    expect(pendingLinks.pipelines.some(p => p.toId === committed.facility.id && p.fromId === 'farm-1' && !p.operational)).toBe(true);
    expect(pendingLinks.crawlerways.some(c => c.padId === committed.facility.id && !c.operational)).toBe(true);

    const completed = fastForwardConstruction(committed.site);
    expect(completed.construction).toHaveLength(0);
    expect(connections(completed, committed.facility.id)).toEqual({
      pipeline: true,
      crawlerway: true,
      farmId: 'farm-1',
    });

    expect(() => commitPlacement(site, padEntry, 760, 240, 1000)).toThrow(/Insufficient funds/);
  });

  it('purchases propellants using spaceport economics and enforces tank capacity & funds', () => {
    let site = createStarterSpaceport('cape');
    let funds = 500_000;

    const fluids: readonly [GroundFluid, number][] = [
      ['lox', 10_000],
      ['rp-1', 5_000],
      ['lh2', 2_000],
      ['methane', 4_000],
      ['jet-a', 3_000],
      ['ethanol', 2_000],
    ];

    for (const [fluid, kg] of fluids) {
      const beforeStock = site.farms['farm-1']?.[fluid] ?? 0;
      const beforeFunds = funds;
      const res = purchasePropellant(site, 'farm-1', fluid, kg, funds);
      expect(res.cost).toBeCloseTo(kg * PRICE_PER_KG[fluid], 6);
      expect(res.funds).toBeCloseTo(beforeFunds - res.cost, 6);
      expect(res.site.farms['farm-1']?.[fluid]).toBeCloseTo(beforeStock + kg, 6);
      site = res.site;
      funds = res.funds;
    }

    const maxLox = getMaxPurchasableKg(site, 'farm-1', 'lox', funds);
    expect(maxLox).toBeGreaterThan(0);
    expect(() => purchasePropellant(site, 'farm-1', 'lox', maxLox + 50_000, 10_000_000)).toThrow(/capacity/);
    expect(() => purchasePropellant(site, 'farm-1', 'lh2', 1000, 50)).toThrow(/funds/);

    const loxBefore = site.farms['farm-1']!.lox!;
    const afterBoil = fastForwardConstruction(site, 10);
    expect(afterBoil.farms['farm-1']!.lox!).toBeLessThan(loxBefore);
  });
});

describe('Spaceport Builder 3D scene', () => {
  it.each(['day', 'twilight'] as const)('builds all facility types, safety rings, pipelines, and crawlerways with zero NaN vertices in %s', time => {
    let site = createStarterSpaceport('cape');
    site = commitPlacement(site, CATALOG_BY_KEY.get('liquefaction-plant')!, -140, -240, 2_000_000).site;
    site = commitPlacement(site, CATALOG_BY_KEY.get('pad-medium')!, 780, -320, 2_000_000).site;
    site = commitPlacement(site, CATALOG_BY_KEY.get('pad-heavy')!, 920, 420, 2_000_000).site;

    const scene = new Scene();
    const camera = makeCamera();
    const builder = new SpaceportBuilderScene({ scene, camera, time, site });

    const totalMeshes = assertAllVerticesFinite(builder.root);
    expect(totalMeshes).toBeGreaterThan(120);

    const ringNames: string[] = [];
    builder.ringsGroup.traverse(n => { if (n.name) ringNames.push(n.name); });
    expect(ringNames).toEqual(expect.arrayContaining(['ring:blast:pad-1', 'ring:acoustic:pad-1', 'ring:blast:stand-1', 'ring:blast:farm-1']));

    const linkMeshes = assertAllVerticesFinite(builder.linksGroup);
    expect(linkMeshes).toBeGreaterThan(12);

    builder.dispose();
  });

  it('switches ghost and safety ring colors green when valid and crimson on setback violation', () => {
    const site = createStarterSpaceport('cape');
    const scene = new Scene();
    const camera = makeCamera();
    const builder = new SpaceportBuilderScene({ scene, camera, time: 'day', site });

    builder.setBuildTool(CATALOG_BY_KEY.get('pad-light')!);

    const invalid = builder.setGhostAt(320, 0);
    expect(invalid?.valid).toBe(false);
    expect(builder.getGhostState()?.footprintColorHex).toBe(0xff3030);
    expect(builder.getGhostState()?.bodyColorHex).toBe(0xff3030);

    const valid = builder.setGhostAt(760, 300);
    expect(valid?.valid).toBe(true);
    expect(builder.getGhostState()?.footprintColorHex).toBe(0x3de08c);
    expect(builder.getGhostState()?.bodyColorHex).toBe(0x3de08c);

    const ghostNames: string[] = [];
    builder.ghostGroup.traverse(n => { if (n.name) ghostNames.push(n.name); });
    expect(ghostNames).toEqual(expect.arrayContaining(['ghost:footprint', 'ghost:blast', 'ghost:acoustic']));
    assertAllVerticesFinite(builder.ghostGroup);

    builder.dispose();
  });

  it('supports WebGL2 fallback, camera pan/orbit/zoom, facility click selection, and build placement', () => {
    const site = createStarterSpaceport('cape');
    const scene = new Scene();
    const camera = makeCamera();
    const canvas = makeCanvasStub();
    const selected: (string | null)[] = [];
    const placed: { key: string; xM: number; zM: number }[] = [];

    const builder = new SpaceportBuilderScene({
      scene,
      camera,
      time: 'twilight',
      site,
      backend: 'webgl',
      canvas,
      onSelectFacility: id => selected.push(id),
      onAttemptPlace: (entry, xM, zM) => placed.push({ key: entry.key, xM, zM }),
    });

    builder.root.traverse(node => {
      if (node instanceof Mesh) {
        for (const mat of [node.material].flat()) {
          expect('isNodeMaterial' in mat && Boolean((mat as { isNodeMaterial?: unknown }).isNodeMaterial)).toBe(false);
        }
      }
    });

    const vabProj = new Vector3(-260, 20, 0).project(camera);
    const clickX = (vabProj.x * 0.5 + 0.5) * 1280;
    const clickY = (-vabProj.y * 0.5 + 0.5) * 720;
    canvas.dispatchEvent(Object.assign(new Event('pointerdown'), { button: 0, pointerId: 1, clientX: clickX, clientY: clickY }));
    canvas.dispatchEvent(Object.assign(new Event('pointerup'), { button: 0, pointerId: 1, clientX: clickX, clientY: clickY }));
    expect(selected).toEqual(['vab-1']);

    const beforeCam = camera.position.clone();
    canvas.dispatchEvent(Object.assign(new Event('pointerdown'), { button: 2, pointerId: 2, clientX: 600, clientY: 360 }));
    canvas.dispatchEvent(Object.assign(new Event('pointermove'), { button: 2, pointerId: 2, clientX: 760, clientY: 300 }));
    canvas.dispatchEvent(Object.assign(new Event('pointerup'), { button: 2, pointerId: 2, clientX: 760, clientY: 300 }));
    builder.update(0.4);
    expect(camera.position.distanceTo(beforeCam)).toBeGreaterThan(5);

    builder.setBuildTool(CATALOG_BY_KEY.get('power-tower')!);
    canvas.dispatchEvent(Object.assign(new Event('pointerdown'), { button: 0, pointerId: 3, clientX: 640, clientY: 360 }));
    canvas.dispatchEvent(Object.assign(new Event('pointerup'), { button: 0, pointerId: 3, clientX: 640, clientY: 360 }));
    expect(placed).toHaveLength(1);
    expect(placed[0]?.key).toBe('power-tower');

    builder.dispose();
    expect(canvas.style.touchAction).toBe('auto');
    expect(canvas.style.cursor).toBe('default');
  });

  it('disposes owned GPU resources cleanly without disposing shared hardware materials', () => {
    const site = createStarterSpaceport('cape');
    const scene = new Scene();
    const camera = makeCamera();
    const sharedAl = getMaterial('al-bare');
    const sharedWhite = getMaterial('paint-white');
    const spyAl = vi.spyOn(sharedAl, 'dispose');
    const spyWhite = vi.spyOn(sharedWhite, 'dispose');

    const builder = new SpaceportBuilderScene({ scene, camera, time: 'day', site });
    const sampleMeshes: Mesh[] = [];
    builder.root.traverse(n => { if (n instanceof Mesh) sampleMeshes.push(n); });
    const geomSpies = sampleMeshes.slice(0, 6).map(m => vi.spyOn(m.geometry, 'dispose'));

    expect(scene.children).toContain(builder.root);
    builder.dispose();

    expect(scene.children).toHaveLength(0);
    expect(builder.root.parent).toBeNull();
    for (const spy of geomSpies) expect(spy).toHaveBeenCalledTimes(1);
    expect(spyAl).not.toHaveBeenCalled();
    expect(spyWhite).not.toHaveBeenCalled();
    expect(() => builder.dispose()).not.toThrow();
  });
});
