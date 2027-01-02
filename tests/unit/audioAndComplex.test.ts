import { afterEach, describe, expect, it, vi } from 'vitest';
import { Box3, Group, Mesh, MeshStandardMaterial, Sphere, Vector3, type Material } from 'three/webgpu';
import {
  KarmanAudioEngine,
  pressureGain,
  transonicBuffetGain,
  type AcousticState,
} from '../../src/experience/audio.ts';
import { buildSpaceCenterComplex } from '../../src/facilities/spacecenter/complexBuildings.ts';
import { FACILITIES, FACILITY_IDS } from '../../src/facilities/spacecenter/catalog.ts';
import { getMaterial } from '../../src/hardware/materials.ts';
import type { MaterialId } from '../../src/contracts/hardware.ts';

interface ParamCall {
  readonly method: 'setTargetAtTime' | 'setValueAtTime' | 'linearRampToValueAtTime' | 'exponentialRampToValueAtTime' | 'cancelScheduledValues';
  readonly args: readonly number[];
}

class MockAudioParam {
  value = 0;
  readonly calls: ParamCall[] = [];
  setTargetAtTime(v: number, t: number, lag: number) {
    this.value = v;
    this.calls.push({ method: 'setTargetAtTime', args: [v, t, lag] });
  }
  setValueAtTime(v: number, t: number) {
    this.value = v;
    this.calls.push({ method: 'setValueAtTime', args: [v, t] });
  }
  linearRampToValueAtTime(v: number, t: number) {
    this.value = v;
    this.calls.push({ method: 'linearRampToValueAtTime', args: [v, t] });
  }
  exponentialRampToValueAtTime(v: number, t: number) {
    this.value = v;
    this.calls.push({ method: 'exponentialRampToValueAtTime', args: [v, t] });
  }
  cancelScheduledValues(t: number) {
    this.calls.push({ method: 'cancelScheduledValues', args: [t] });
  }
}

class MockNode {
  readonly connections: MockNode[] = [];
  connect(dest: MockNode): MockNode {
    this.connections.push(dest);
    return dest;
  }
}

class MockGainNode extends MockNode {
  readonly gain = new MockAudioParam();
}

class MockBiquadFilterNode extends MockNode {
  type: BiquadFilterType = 'lowpass';
  readonly frequency = new MockAudioParam();
  readonly Q = new MockAudioParam();
}

class MockOscillatorNode extends MockNode {
  type: OscillatorType = 'sine';
  readonly frequency = new MockAudioParam();
  startedAt: number | null = null;
  stoppedAt: number | null = null;
  start(t = 0) { this.startedAt = t; }
  stop(t = 0) { this.stoppedAt = t; }
}

class MockBufferSourceNode extends MockNode {
  buffer: unknown = null;
  loop = false;
  startedAt: number | null = null;
  stoppedAt: number | null = null;
  start(t = 0) { this.startedAt = t; }
  stop(t = 0) { this.stoppedAt = t; }
}

class MockAudioContext {
  state: AudioContextState = 'running';
  currentTime = 1.0;
  sampleRate = 48_000;
  readonly destination = new MockNode();
  readonly gains: MockGainNode[] = [];
  readonly filters: MockBiquadFilterNode[] = [];
  readonly oscillators: MockOscillatorNode[] = [];
  readonly sources: MockBufferSourceNode[] = [];
  closed = false;

  createDynamicsCompressor() { return new MockNode(); }
  createGain() { const n = new MockGainNode(); this.gains.push(n); return n; }
  createBiquadFilter() { const n = new MockBiquadFilterNode(); this.filters.push(n); return n; }
  createOscillator() { const n = new MockOscillatorNode(); this.oscillators.push(n); return n; }
  createBuffer(_ch: number, len: number, _sr: number) {
    const data = new Float32Array(len);
    return { getChannelData: () => data };
  }
  createBufferSource() { const n = new MockBufferSourceNode(); this.sources.push(n); return n; }
  resume() { this.state = 'running'; return Promise.resolve(); }
  close() { this.closed = true; this.state = 'closed'; return Promise.resolve(); }
}

function makeEngineWithMockAudio() {
  let ctx: MockAudioContext | null = null;
  class TrackingAudioContext extends MockAudioContext {
    constructor() {
      super();
      ctx = this;
    }
  }
  vi.stubGlobal('AudioContext', TrackingAudioContext);
  const target = new EventTarget();
  const engine = new KarmanAudioEngine(target as unknown as Window);
  const click = new Event('pointerdown');
  Object.defineProperty(click, 'isTrusted', { value: true });
  target.dispatchEvent(click);
  if (!ctx) throw new Error('Expected MockAudioContext to be instantiated on trusted gesture');
  return { engine, ctx: ctx as MockAudioContext };
}

function baseSnapshot(overrides: Partial<AcousticState> = {}): AcousticState {
  return {
    craftId: 'xplane-0',
    thrustN: 45_000,
    throttle: 0.8,
    surfaceSpeedMS: 200,
    dynamicPressurePa: 25_000,
    ...overrides,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('AAA Procedural Aerospace Soundscape (KarmanAudioEngine)', () => {
  it('computes smooth transonic buffet envelope across Mach 0.94..1.06 and preserves pressureGain', () => {
    expect(pressureGain(0)).toBe(0);
    expect(pressureGain(101_325)).toBe(1);
    expect(transonicBuffetGain(0.9)).toBe(0);
    expect(transonicBuffetGain(0.94)).toBeCloseTo(0, 6);
    expect(transonicBuffetGain(0.97)).toBeCloseTo(0.5, 5);
    expect(transonicBuffetGain(1.0)).toBeCloseTo(1.0, 6);
    expect(transonicBuffetGain(1.03)).toBeCloseTo(0.5, 5);
    expect(transonicBuffetGain(1.06)).toBeCloseTo(0, 6);
    expect(transonicBuffetGain(1.2)).toBe(0);
    expect(transonicBuffetGain(Number.NaN)).toBe(0);
  });

  it('modulates transonic buffet and fires sonic boom once per Mach-1 crossing with hysteresis', () => {
    const { engine, ctx } = makeEngineWithMockAudio();
    const oscBefore = ctx.oscillators.length;
    const srcBefore = ctx.sources.length;

    // Subsonic baseline (derived from surfaceSpeedMS when mach is omitted)
    engine.update(baseSnapshot({ surfaceSpeedMS: 300 }), 101_325);
    expect(ctx.oscillators.length).toBe(oscBefore);

    // Transonic approach (Mach 0.98) — buffet active, no boom yet
    engine.update(baseSnapshot({ surfaceSpeedMS: 334, mach: 0.98 }), 101_325);
    expect(ctx.oscillators.length).toBe(oscBefore);
    const buffetFilter = ctx.filters.find(f => f.type === 'bandpass' && f.Q.value === 1.5);
    expect(buffetFilter).toBeDefined();
    const buffetGainNode = buffetFilter!.connections[0] as MockGainNode;
    expect(buffetGainNode.gain.value).toBeGreaterThan(0.2);

    // Cross Mach 1.0 -> fires exactly one sonic boom (1 damped thump osc + 1 lowpass burst)
    engine.update(baseSnapshot({ surfaceSpeedMS: 350, mach: 1.03 }), 101_325);
    expect(ctx.oscillators.length).toBe(oscBefore + 1);
    expect(ctx.sources.length).toBe(srcBefore + 1);

    // Jitter near Mach 1 without dropping below 0.94 does NOT re-trigger boom
    engine.update(baseSnapshot({ mach: 0.98 }), 101_325);
    engine.update(baseSnapshot({ mach: 1.04 }), 101_325);
    expect(ctx.oscillators.length).toBe(oscBefore + 1);

    // Decelerate below 0.94 to re-arm, then cross Mach 1 again -> fires a second boom
    engine.update(baseSnapshot({ mach: 0.9 }), 101_325);
    expect(buffetGainNode.gain.value).toBe(0);
    engine.update(baseSnapshot({ mach: 1.02 }), 101_325);
    expect(ctx.oscillators.length).toBe(oscBefore + 2);

    // Suppress sonic boom in vacuum
    engine.update(baseSnapshot({ mach: 0.85 }), 0);
    engine.update(baseSnapshot({ mach: 1.1 }), 0);
    expect(ctx.oscillators.length).toBe(oscBefore + 2);

    engine.dispose();
    expect(ctx.closed).toBe(true);
  });

  it('triggers discrete stage clunk, RCS cold-gas puff, and 440/880 Hz caution chime', () => {
    const { engine, ctx } = makeEngineWithMockAudio();
    const baseOsc = ctx.oscillators.length;
    const baseSrc = ctx.sources.length;

    engine.triggerStageClunk();
    expect(ctx.oscillators.length).toBe(baseOsc + 3);
    expect(ctx.sources.length).toBe(baseSrc + 1);
    const boltOsc = ctx.oscillators[baseOsc]!;
    expect(boltOsc.type).toBe('triangle');
    expect(boltOsc.frequency.calls[0]?.args[0]).toBe(165);

    const beforeRcs = ctx.sources.length;
    engine.triggerRcsPuff(0);
    expect(ctx.sources.length).toBe(beforeRcs);
    engine.triggerRcsPuff(0.6);
    expect(ctx.sources.length).toBe(beforeRcs + 1);
    const rcsFilter = ctx.filters[ctx.filters.length - 1]!;
    expect(rcsFilter.type).toBe('highpass');
    expect(rcsFilter.frequency.value).toBe(2800);

    const beforeChime = ctx.oscillators.length;
    engine.triggerCautionChime();
    expect(ctx.oscillators.length).toBe(beforeChime + 2);
    expect(ctx.oscillators[beforeChime]!.frequency.calls[0]?.args[0]).toBe(440);
    expect(ctx.oscillators[beforeChime + 1]!.frequency.calls[0]?.args[0]).toBe(880);

    // Muting suppresses all discrete cues safely
    engine.setMuted(true);
    expect(engine.muted).toBe(true);
    const mutedOsc = ctx.oscillators.length;
    const mutedSrc = ctx.sources.length;
    engine.triggerStageClunk();
    engine.triggerRcsPuff(1);
    engine.triggerCautionChime();
    expect(ctx.oscillators.length).toBe(mutedOsc);
    expect(ctx.sources.length).toBe(mutedSrc);

    engine.dispose();
  });

  it('maintains subtle 400 Hz cabin inverter hum during IVA even in silent vacuum', () => {
    const { engine, ctx } = makeEngineWithMockAudio();
    const inverter = ctx.oscillators.find(o => o.frequency.value === 400);
    expect(inverter).toBeDefined();
    const cabinGain = inverter!.connections[0] as MockGainNode;
    const masterGain = ctx.gains[0]!;
    const atmosphereGain = ctx.gains[1]!;

    // Verify cabin hum routes to master (not atmosphere) so it survives vacuum
    expect(cabinGain.connections).toContain(masterGain);
    expect(cabinGain.connections).not.toContain(atmosphereGain);

    // Vacuum + IVA active via 3rd parameter
    engine.update(baseSnapshot({ thrustN: 0, throttle: 0 }), 0, true);
    expect(atmosphereGain.gain.value).toBe(0);
    expect(cabinGain.gain.value).toBeGreaterThan(0);
    expect(cabinGain.gain.value).toBeLessThan(0.05);

    // IVA off silences cabin hum; snapshot.ivaActive also activates it
    engine.update(baseSnapshot({ ivaActive: false }), 0);
    expect(cabinGain.gain.value).toBe(0);
    engine.update(baseSnapshot({ ivaActive: true }), 0);
    expect(cabinGain.gain.value).toBeGreaterThan(0);

    engine.dispose();
  });
});

describe('AAA 3D Space Center Architecture (complexBuildings)', () => {
  it('builds strongback, deluge tower, 4 lightning masts, tank farm, radome, and lighting cleanly', () => {
    const root = new Group();
    const result = buildSpaceCenterComplex(root, 'twilight');

    expect(result.facilities.size).toBe(5);
    for (const id of FACILITY_IDS) {
      expect(result.facilities.get(id)?.group.userData.facilityId).toBe(id);
    }

    const padGroup = result.facilities.get('pad')!.group;
    const strongback = padGroup.getObjectByName('strongback-tower');
    expect(strongback).toBeDefined();
    const tiltedSpine = strongback!.children.find(c => Math.abs(c.rotation.z) > 0.01);
    expect(tiltedSpine).toBeDefined();

    const deluge = padGroup.getObjectByName('deluge-tower');
    expect(deluge).toBeDefined();

    const lightningMasts = padGroup.children.filter(c => c.name === 'lightning-mast');
    expect(lightningMasts).toHaveLength(4);

    const tankFarm = root.getObjectByName('propellant-tank-farm');
    expect(tankFarm).toBeDefined();
    expect(tankFarm!.getObjectByName('pipe-rack')).toBeDefined();

    const labGroup = result.facilities.get('lab')!.group;
    const radome = labGroup.getObjectByName('geodesic-radome');
    expect(radome).toBeDefined();
    let hasFlatGeodesic = false;
    radome!.traverse(n => {
      if (n instanceof Mesh && n.material instanceof MeshStandardMaterial && n.material.flatShading) {
        hasFlatGeodesic = true;
      }
    });
    expect(hasFlatGeodesic).toBe(true);

    const runwayGroup = result.facilities.get('runway')!.group;
    expect(runwayGroup.getObjectByName('runway-lighting')).toBeDefined();
    expect(root.getObjectByName('taxiway-lighting')).toBeDefined();

    // Hygiene: zero LineDashedMaterial, zero shared materials in ownedMaterials, all finite vertices
    const sharedIds: readonly MaterialId[] = [
      'paint-white', 'paint-black', 'al-bare', 'sofi-orange', 'stainless',
      'carbon', 'mli-gold', 'tps-ablative', 'nozzle-alloy', 'glass',
    ];
    const sharedMats = new Set<Material>(sharedIds.map(id => getMaterial(id)));
    for (const mat of result.ownedMaterials) {
      expect(sharedMats.has(mat)).toBe(false);
    }

    root.traverse(node => {
      if (!(node instanceof Mesh)) return;
      for (const mat of [node.material].flat()) {
        expect(mat.type).not.toBe('LineDashedMaterial');
        expect(sharedMats.has(mat) || result.ownedMaterials.has(mat)).toBe(true);
      }
      const pos = node.geometry.getAttribute('position');
      expect(pos.count).toBeGreaterThan(0);
      for (let i = 0; i < pos.count; i++) {
        expect(Number.isFinite(pos.getX(i))).toBe(true);
        expect(Number.isFinite(pos.getY(i))).toBe(true);
        expect(Number.isFinite(pos.getZ(i))).toBe(true);
      }
    });
  });

  it('maintains physical clearances between floodlights, cryogenic spheres, pipe rack, and pad', () => {
    const root = new Group();
    const result = buildSpaceCenterComplex(root, 'day');
    root.updateMatrixWorld(true);

    const spheres: { readonly center: Vector3; readonly radius: number; readonly sphere: Sphere }[] = [];
    const poles: { readonly box: Box3; readonly center: Vector3; readonly radius: number }[] = [];
    const pipeRackBoxes: Box3[] = [];

    root.traverse(node => {
      if (!(node instanceof Mesh)) return;
      if (node.name === 'cryogenic-sphere') {
        const box = new Box3().setFromObject(node);
        const center = box.getCenter(new Vector3());
        const radius = typeof node.userData.radiusM === 'number'
          ? node.userData.radiusM
          : box.getSize(new Vector3()).x * 0.5;
        spheres.push({ center, radius, sphere: new Sphere(center, radius) });
      }
    });

    const floodlights = root.getObjectByName('floodlight-poles');
    expect(floodlights).toBeDefined();
    floodlights!.traverse(node => {
      if (node instanceof Mesh && node.name === 'floodlight-pole') {
        const box = new Box3().setFromObject(node);
        const size = box.getSize(new Vector3());
        poles.push({ box, center: box.getCenter(new Vector3()), radius: Math.max(size.x, size.z) * 0.5 });
      }
    });

    const pipeRack = root.getObjectByName('propellant-tank-farm')?.getObjectByName('pipe-rack');
    expect(pipeRack).toBeDefined();
    pipeRack!.traverse(node => {
      if (node instanceof Mesh) pipeRackBoxes.push(new Box3().setFromObject(node));
    });

    expect(spheres.length).toBeGreaterThanOrEqual(7);
    expect(poles.length).toBe(5);
    expect(pipeRackBoxes.length).toBeGreaterThanOrEqual(10);

    // 1. No two cryogenic spheres collide with each other.
    for (let i = 0; i < spheres.length; i++) {
      for (let j = i + 1; j < spheres.length; j++) {
        const a = spheres[i]!, b = spheres[j]!;
        expect(a.center.distanceTo(b.center)).toBeGreaterThan(a.radius + b.radius);
      }
    }

    // 2. Floodlight poles have > 3 m clearance from every cryogenic sphere and avoid pipe rack & pad bounds.
    const [padX, , padZ] = FACILITIES.pad.anchor;
    const [padW, padD] = FACILITIES.pad.footprint;
    const padFootprintBox = new Box3(
      new Vector3(padX - padW / 2, -1, padZ - padD / 2),
      new Vector3(padX + padW / 2, 30, padZ + padD / 2),
    );
    const padSlabBox = new Box3(new Vector3(35, 0, -15.5), new Vector3(57, 1.2, 3.5));

    for (const pole of poles) {
      expect(pole.box.intersectsBox(padFootprintBox)).toBe(false);
      for (const s of spheres) {
        const distXZ = Math.hypot(pole.center.x - s.center.x, pole.center.z - s.center.z);
        expect(distXZ - s.radius - pole.radius).toBeGreaterThan(3.0);
      }
      for (const rackBox of pipeRackBoxes) {
        expect(pole.box.intersectsBox(rackBox)).toBe(false);
      }
    }

    // 3. Pipe rack stanchions, pipes, and manifold terminate cleanly outside pad bounds (x <= 32 m)
    //    with zero collision against pad slab, pad fuel spheres, or tank-farm cryogenic spheres.
    for (const rackBox of pipeRackBoxes) {
      expect(rackBox.max.x).toBeLessThanOrEqual(32.0 + 1e-6);
      expect(rackBox.intersectsBox(padFootprintBox)).toBe(false);
      expect(rackBox.intersectsBox(padSlabBox)).toBe(false);
      for (const s of spheres) {
        expect(rackBox.intersectsSphere(s.sphere)).toBe(false);
      }
    }

    // Confirm pad group itself actually contains the two pad fuel spheres we checked above.
    const padGroup = result.facilities.get('pad')!.group;
    const padSpheres: Mesh[] = [];
    padGroup.traverse(n => { if (n instanceof Mesh && n.name === 'cryogenic-sphere') padSpheres.push(n); });
    expect(padSpheres).toHaveLength(2);
  });
});
