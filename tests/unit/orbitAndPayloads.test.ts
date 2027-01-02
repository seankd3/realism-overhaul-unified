import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { EARTH_BODY } from '../../src/data/worlds.ts';
import { getMaterial } from '../../src/hardware/materials.ts';
import { buildPayloadMesh, type PayloadMeshArchetype } from '../../src/hardware/payloadMesh.ts';
import {
  CUSTOMER_PAYLOAD_CONTRACTS, checkFairingFit, evaluatePayloadDelivery, getAvailableContracts,
  getPayloadContract, type AchievedOrbit,
} from '../../src/program/payloads.ts';
import { OrbitalPropagator, WorldQuery } from '../../src/sim/index.ts';
import {
  MAP_METERS_PER_UNIT, OrbitMapScene, computeOsculatingOrbit,
} from '../../src/world/orbitMap.ts';

const MU = EARTH_BODY.muM3S2;
const R = EARTH_BODY.radiusM;
const DEG = Math.PI / 180;

function assertFiniteOrbit(orbit: ReturnType<typeof computeOsculatingOrbit>) {
  for (const [key, value] of Object.entries(orbit)) {
    if (typeof value === 'number') expect(Number.isNaN(value), key).toBe(false);
  }
  for (const point of orbit.samplePointsEci(64)) {
    expect(point.every(Number.isFinite)).toBe(true);
  }
}

function circularState(altM: number, inclinationRad = 0, raan = 0) {
  const r = R + altM;
  const v = Math.sqrt(MU / r);
  const ci = Math.cos(inclinationRad), si = Math.sin(inclinationRad);
  const cO = Math.cos(raan), sO = Math.sin(raan);
  return {
    pos: [r * cO, r * sO, 0] as const,
    vel: [-v * sO * ci, v * cO * ci, v * si] as const,
  };
}

function ellipticState(peAltM: number, apAltM: number, inclinationRad: number, nu = 0) {
  const rp = R + peAltM, ra = R + apAltM;
  const a = 0.5 * (rp + ra);
  const e = (ra - rp) / (ra + rp);
  const p = a * (1 - e * e);
  const r = p / (1 + e * Math.cos(nu));
  const v = Math.sqrt(MU * (2 / r - 1 / a));
  const fpa = Math.atan2(e * Math.sin(nu), 1 + e * Math.cos(nu));
  const posP = [r * Math.cos(nu), r * Math.sin(nu), 0] as const;
  const velP = [-v * Math.sin(nu - fpa), v * Math.cos(nu - fpa), 0] as const;
  const ci = Math.cos(inclinationRad), si = Math.sin(inclinationRad);
  return {
    pos: [posP[0], posP[1] * ci, posP[1] * si] as const,
    vel: [velP[0], velP[1] * ci, velP[1] * si] as const,
    rp, ra, a, e,
  };
}

function sceneVerticesFinite(root: THREE.Object3D) {
  root.updateMatrixWorld(true);
  const point = new THREE.Vector3();
  root.traverse(node => {
    expect(node.matrixWorld.elements.every(Number.isFinite), node.name).toBe(true);
    if (!(node instanceof THREE.Mesh) && !(node instanceof THREE.Line) && !(node instanceof THREE.LineSegments)) {
      return;
    }
    const attr = node.geometry.getAttribute('position');
    expect(attr.count).toBeGreaterThan(1);
    expect(Array.from(attr.array).every(Number.isFinite), node.name).toBe(true);
    if (node instanceof THREE.Mesh) {
      for (let i = 0; i < attr.count; i++) {
        node.getVertexPosition(i, point).applyMatrix4(node.matrixWorld);
        expect(point.toArray().every(Number.isFinite)).toBe(true);
      }
    }
  });
}

function payloadExtent(root: THREE.Group) {
  root.updateMatrixWorld(true);
  const point = new THREE.Vector3();
  let maxR = 0, minZ = Infinity, maxZ = -Infinity, nan = false;
  root.traverse(node => {
    if (!(node instanceof THREE.Mesh)) return;
    const pos = node.geometry.getAttribute('position');
    nan ||= !Array.from(pos.array).every(Number.isFinite);
    for (let i = 0; i < pos.count; i++) {
      node.getVertexPosition(i, point).applyMatrix4(node.matrixWorld);
      maxR = Math.max(maxR, Math.hypot(point.x, point.y));
      minZ = Math.min(minZ, point.z);
      maxZ = Math.max(maxZ, point.z);
    }
  });
  return { maxR, minZ, maxZ, nan };
}

describe('Osculating Kepler solver', () => {
  it('solves a suborbital ballistic arc with periapsis inside the body', () => {
    const alt = 80_000;
    const pos = [R + alt, 0, 0] as const;
    const vel = [180, 1_650, 220] as const;
    const orbit = computeOsculatingOrbit(pos, vel, MU, R);
    assertFiniteOrbit(orbit);
    expect(orbit.isHyperbolic).toBe(false);
    expect(orbit.isSuborbital).toBe(true);
    expect(orbit.periapsisAltM).toBeLessThan(0);
    expect(orbit.apoapsisAltM).toBeGreaterThan(alt - 1);
    expect(orbit.samplePointsEci(48).length).toBeGreaterThan(8);
  });

  it('matches a 250 km circular LEO to 1 m apoapsis and periapsis', () => {
    const { pos, vel } = circularState(250_000);
    const orbit = computeOsculatingOrbit(pos, vel, MU, R);
    assertFiniteOrbit(orbit);
    expect(orbit.eccentricity).toBeLessThan(1e-8);
    expect(orbit.periapsisAltM).toBeCloseTo(250_000, 0);
    expect(orbit.apoapsisAltM).toBeCloseTo(250_000, 0);
    expect(Math.abs(orbit.periapsisAltM - 250_000)).toBeLessThan(1);
    expect(Math.abs(orbit.apoapsisAltM - 250_000)).toBeLessThan(1);
    expect(orbit.periodSec).toBeCloseTo(2 * Math.PI * Math.sqrt((R + 250_000) ** 3 / MU), 4);
    expect(orbit.isSuborbital).toBe(false);
    const pts = orbit.samplePointsEci(96);
    expect(pts.length).toBe(97);
    const radii = pts.map(p => Math.hypot(...p));
    expect(Math.max(...radii) - Math.min(...radii)).toBeLessThan(2);
  });

  it('recovers inclined eccentric GTO elements within 1 m', () => {
    const pe = 200_000, ap = 35_786_000, inc = 27 * DEG;
    const state = ellipticState(pe, ap, inc, 0.7);
    const orbit = computeOsculatingOrbit(state.pos, state.vel, MU, R);
    assertFiniteOrbit(orbit);
    expect(Math.abs(orbit.periapsisAltM - pe)).toBeLessThan(1);
    expect(Math.abs(orbit.apoapsisAltM - ap)).toBeLessThan(1);
    expect(orbit.inclinationRad).toBeCloseTo(inc, 8);
    expect(orbit.eccentricity).toBeCloseTo(state.e, 8);
    expect(orbit.semiMajorAxisM).toBeCloseTo(state.a, 2);
    expect(orbit.timeToApoapsisSec).toBeGreaterThan(0);
    expect(orbit.timeToPeriapsisSec).toBeGreaterThan(0);
    expect(orbit.isHyperbolic).toBe(false);
  });

  it('handles the equatorial i = 0 ellipse without NaNs and matches OrbitalPropagator (B3)', () => {
    const propagator = new OrbitalPropagator(new WorldQuery());
    // Equatorial ellipse with periapsis rotated to +Y (argPeriapsisRad = pi/2)
    const rp = R + 300_000, ra = R + 1_200_000;
    const a = 0.5 * (rp + ra);
    const vp = Math.sqrt(MU * (2 / rp - 1 / a));
    const pos = [0, rp, 0] as const;
    const vel = [-vp, 0, 0] as const;

    const mapOrbit = computeOsculatingOrbit(pos, vel, MU, R);
    const simOrbit = propagator.computeOrbitalElements(new Float64Array([...pos, ...vel]));
    assertFiniteOrbit(mapOrbit);
    expect(mapOrbit.inclinationRad).toBeLessThan(1e-8);
    expect(mapOrbit.raanRad).toBe(0);
    expect(mapOrbit.argPeriapsisRad).toBeCloseTo(Math.PI / 2, 8);
    expect(simOrbit.argPeriapsisRad).toBeCloseTo(Math.PI / 2, 8);
    expect(mapOrbit.argPeriapsisRad).toBeCloseTo(simOrbit.argPeriapsisRad, 10);
    expect(Math.abs(mapOrbit.periapsisAltM - 300_000)).toBeLessThan(1);
    expect(Math.abs(mapOrbit.apoapsisAltM - 1_200_000)).toBeLessThan(1);
    expect(mapOrbit.apoapsisAltM).toBeCloseTo(simOrbit.apoapsisAltM, 6);
    expect(mapOrbit.periapsisAltM).toBeCloseTo(simOrbit.periapsisAltM, 6);
  });

  it('agrees on bound pure-radial suborbital trajectory with finite ~166 km apoapsis (B3)', () => {
    const propagator = new OrbitalPropagator(new WorldQuery());
    const pos = [R, 0, 0] as const;
    const vel = [1_782, 0, 0] as const;
    const mapOrbit = computeOsculatingOrbit(pos, vel, MU, R);
    const simOrbit = propagator.computeOrbitalElements(new Float64Array([...pos, ...vel]));
    assertFiniteOrbit(mapOrbit);
    expect(mapOrbit.isHyperbolic).toBe(false);
    expect(mapOrbit.isSuborbital).toBe(true);
    expect(Number.isFinite(mapOrbit.apoapsisAltM)).toBe(true);
    expect(mapOrbit.apoapsisAltM).toBeGreaterThan(164_000);
    expect(mapOrbit.apoapsisAltM).toBeLessThan(168_000);
    expect(simOrbit.apoapsisAltM).toBeCloseTo(mapOrbit.apoapsisAltM, 6);
    expect(Number.isFinite(simOrbit.apoapsisAltM)).toBe(true);
  });

  it('classifies hyperbolic escape and keeps every sample finite', () => {
    const pe = 200_000, e = 1.25;
    const rp = R + pe;
    const a = rp / (1 - e);
    const v = Math.sqrt(MU * (2 / rp - 1 / a));
    const orbit = computeOsculatingOrbit([rp, 0, 0], [0, v, 0], MU, R);
    assertFiniteOrbit(orbit);
    expect(orbit.isHyperbolic).toBe(true);
    expect(orbit.eccentricity).toBeCloseTo(e, 8);
    expect(orbit.semiMajorAxisM).toBeLessThan(0);
    expect(orbit.apoapsisAltM).toBe(Number.POSITIVE_INFINITY);
    expect(orbit.periodSec).toBe(Number.POSITIVE_INFINITY);
    expect(Math.abs(orbit.periapsisAltM - pe)).toBeLessThan(1);
    expect(orbit.samplePointsEci(40).length).toBeGreaterThan(10);
  });
});

describe('OrbitMapScene', () => {
  const regimes = [
    { name: 'suborbital', pos: [R + 80_000, 0, 0], vel: [180, 1_650, 220] },
    { name: 'leo', ...circularState(250_000) },
    { name: 'gto', ...ellipticState(200_000, 35_786_000, 27 * DEG, 0.4) },
    { name: 'equatorial', ...ellipticState(300_000, 1_200_000, 0, 0.2) },
    {
      name: 'hyperbolic',
      pos: [R + 200_000, 0, 0],
      vel: [0, Math.sqrt(MU * (2 / (R + 200_000) - (1 - 1.25) / (R + 200_000))), 0],
    },
  ] as const;

  it('updates every flight regime with finite vertices and disposes cleanly', () => {
    const map = new OrbitMapScene();
    expect(MAP_METERS_PER_UNIT).toBe(1_000_000);
    for (const regime of regimes) {
      map.update(regime.pos, regime.vel, MU, R);
      sceneVerticesFinite(map);
      expect(map.getObjectByName('vessel-marker')).toBeDefined();
      expect(map.getObjectByName('apoapsis-marker')).toBeDefined();
      expect(map.getObjectByName('periapsis-marker')).toBeDefined();
    }
    const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 2_000);
    camera.position.set(18, 12, 18);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    const markers = map.getProjectedMarkers(camera, 1920, 1080);
    expect(markers.map(m => m.id)).toEqual(['apoapsis', 'periapsis', 'vessel', 'impact']);
    expect(markers.every(m => Number.isFinite(m.x) && Number.isFinite(m.y))).toBe(true);
    map.dispose();
    expect(map.parent).toBeNull();
    expect(map.children).toHaveLength(0);
  });
});

describe('Sealed customer payloads', () => {
  it('publishes six era contracts and filters by prestige and tech', () => {
    expect(CUSTOMER_PAYLOAD_CONTRACTS).toHaveLength(6);
    expect(CUSTOMER_PAYLOAD_CONTRACTS.map(c => c.name)).toEqual([
      'Stratospheric Ozone Sonde', 'Helios-1 Weather Relay', 'Aurelia Polar Optical Mapper',
      'Meridian Comms Satellite', 'Cinder Lunar Impactor Bus', 'Cryo-Depot Tech Demonstrator',
    ]);
    expect(getAvailableContracts(0, []).map(c => c.id)).toEqual(['ozone-sonde']);
    expect(getAvailableContracts(20, ['spacecraft-systems:0']).map(c => c.id))
      .toEqual(['ozone-sonde', 'helios-1']);
    expect(getAvailableContracts(200, [
      'spacecraft-systems:0', 'spacecraft-systems:1', 'spacecraft-systems:2',
      'avionics:1', 'avionics:2', 'structures:1', 'structures:2', 'propulsion:2',
    ])).toHaveLength(6);
    expect(getPayloadContract('cryo-depot')?.visualArchetype).toBe('cryo-module');
  });

  it('checks fairing fit against payload diameter and length', () => {
    const helios = getPayloadContract('helios-1')!;
    expect(checkFairingFit(helios, 1.45, 2.35).fits).toBe(true);
    expect(checkFairingFit(helios, 1.44, 3).fits).toBe(false);
    expect(checkFairingFit(helios, 2, 2.2).fits).toBe(false);
    expect(checkFairingFit(helios, 2, 3).diameterClearanceM).toBeCloseTo(0.55);
  });

  it('scores delivered, partial, failed and over-G outcomes', () => {
    const helios = getPayloadContract('helios-1')!;
    const good: AchievedOrbit = {
      periapsisAltM: 640_000, apoapsisAltM: 710_000, inclinationRad: 98.2 * DEG,
    };
    const delivered = evaluatePayloadDelivery(helios, good, 4.1, 12_000);
    expect(delivered.status).toBe('delivered');
    expect(delivered.payoutFunds).toBe(helios.payoutFunds);
    expect(delivered.prestigeDelta).toBe(helios.prestigeReward);

    // Within 95% of published maxGLoad & maxDynamicPressurePa still receives full delivered status (B1)
    const highLoadNominal = evaluatePayloadDelivery(
      helios,
      good,
      helios.maxGLoad * 0.95,
      helios.maxDynamicPressurePa * 0.95,
    );
    expect(highLoadNominal.status).toBe('delivered');
    expect(highLoadNominal.payoutFunds).toBe(helios.payoutFunds);
    expect(highLoadNominal.prestigeDelta).toBe(helios.prestigeReward);

    const overG = evaluatePayloadDelivery(helios, good, helios.maxGLoad + 0.4, 12_000);
    expect(overG.status).toBe('failed');
    expect(overG.payoutFunds).toBe(-helios.penaltyOnLossFunds);
    expect(overG.prestigeDelta).toBeLessThan(0);
    expect(overG.reason).toMatch(/g exceeded/);

    const overQ = evaluatePayloadDelivery(helios, good, 4, helios.maxDynamicPressurePa + 500);
    expect(overQ.status).toBe('failed');

    const partialOrbit: AchievedOrbit = {
      periapsisAltM: 500_000, apoapsisAltM: 710_000, inclinationRad: 98.2 * DEG,
    };
    const partial = evaluatePayloadDelivery(helios, partialOrbit, 4, 12_000);
    expect(partial.status).toBe('partial');
    expect(partial.payoutFunds).toBeGreaterThan(0);
    expect(partial.payoutFunds).toBeLessThan(helios.payoutFunds);

    const missed = evaluatePayloadDelivery(helios, {
      periapsisAltM: 180_000, apoapsisAltM: 220_000, inclinationRad: 28 * DEG,
    }, 4, 12_000);
    expect(missed.status).toBe('failed');
  });
});

describe('Procedural sealed payload meshes', () => {
  const archetypes: PayloadMeshArchetype[] = ['probe', 'comms-sat', 'telescope', 'cryo-module'];

  it.each(archetypes)('builds a finite %s inside its envelope', archetype => {
    const contract = CUSTOMER_PAYLOAD_CONTRACTS.find(c => c.visualArchetype === archetype)!;
    const mesh = buildPayloadMesh(archetype, contract.diameterM, contract.lengthM);
    expect(mesh).toBeInstanceOf(THREE.Group);
    const extent = payloadExtent(mesh);
    expect(extent.nan).toBe(false);
    expect(extent.maxR).toBeLessThanOrEqual(contract.diameterM * 0.5 + 1e-6);
    expect(extent.maxZ - extent.minZ).toBeLessThanOrEqual(contract.lengthM + 1e-6);
    let shared = 0;
    mesh.traverse(node => {
      if (node instanceof THREE.Mesh) {
        expect(node.material).toBeInstanceOf(THREE.MeshPhysicalMaterial);
        if (node.material === getMaterial(node.material.name as never)) shared++;
      }
    });
    expect(shared).toBeGreaterThan(0);
  });

  it('rejects a non-positive envelope', () => {
    expect(() => buildPayloadMesh('probe', 0, 1)).toThrow(/envelope/);
  });
});
