import { canopyShape, cockpitProfile, noseProfile, PITOT_LENGTH_M, sectionProfile } from '../data/airframe.ts';
import * as THREE from 'three/webgpu';
import type { PartBlueprint } from '../contracts/hardware.ts';
import { GEAR_STATIONS, GEAR_TRACK_HALF_M } from '../data/craft.ts';
import { band, batchRigid, block, group, pipe, ring, shell, TAU, type Profile } from './geometry.ts';

export { addAirfoil } from './airfoils.ts';
export { addIntakes, addJetEngine, addRocketEngine } from './engines.ts';

function flange(parent: THREE.Group, r: number, z: number) {
  band(parent, 'al-bare', r - 0.002, z, 0.056, 0.021);
  for (let i = 0; i < 20; i++) {
    const a = i * TAU / 20;
    const stud = shell(parent, 'nozzle-alloy', [[0.012, -0.009], [0.012, 0.008], [0.001, 0.009]], 0, TAU, 6);
    stud.position.set((r + 0.019) * Math.sin(a), -(r + 0.019) * Math.cos(a), z);
    stud.rotation.set(Math.PI / 2, 0, a, 'ZXY');
  }
}

function hatch(parent: THREE.Group, radius: number, z: number) {
  const a = TAU / 4;
  const r = radius + 0.009;
  shell(parent, 'paint-black', [[r, z - 0.24], [r, z + 0.24]], a - 0.33, 0.66);
  shell(parent, 'al-bare', [[r + 0.005, z - 0.221], [r + 0.005, z + 0.221]], a - 0.31, 0.62);
  for (const sign of [-1, 1]) {
    block(parent, 'nozzle-alloy', [0.018, 0.076, 0.032], [r + 0.01, 0, z + sign * 0.17]);
  }
}

/** End radii can differ for tapered adapters. Body stations are measured along +Z. */
export function addSection(parent: THREE.Group, part: PartBlueprint, aftRadius = part.radiusM) {
  const h = part.lengthM / 2, r = part.radiusM;
  const tank = part.kind === 'tank';
  const jet = part.kind === 'fuselage';
  const radius = (z: number) => THREE.MathUtils.lerp(aftRadius, r, (z + h) / (2 * h));
  if (jet) {
    shell(parent, part.materialId, sectionProfile(part, aftRadius));
    for (const [z, ratio] of [[-0.78, 1], [-0.2, 0.91], [0.61, 1]] as const) {
      band(parent, 'stainless', r * ratio - 0.002, z * h, 0.028, 0.006);
    }
    band(parent, 'paint-black', r, h * 0.78, 0.19);
    band(parent, 'paint-white', r, h * 0.84, 0.065);
    hatch(parent, r, -h * 0.88);
  } else {
    shell(parent, part.materialId, sectionProfile(part, aftRadius));
    for (const sign of [-1, 1]) {
      const z = sign * (h - 0.032);
      flange(parent, radius(z), z);
    }
    const stringers = tank ? 8 : 16;
    for (let i = 0; i < stringers; i++) {
      const a = TAU * (i + 0.5) / stringers;
      const end = (z: number): [number, number, number] =>
        [radius(z) * Math.sin(a), -radius(z) * Math.cos(a), z];
      pipe(parent, part.materialId, tank ? 0.01 : 0.016, end(0.96 * -h), end(0.96 * h));
    }
    if (tank) {
      for (const sign of [-1, 1]) {
        const dome: Profile = [];
        for (let j = 0; j <= 10; j++) {
          const angle = (sign === 1 ? j : 10 - j) * Math.PI / 20;
          dome.push([radius(sign * h) * Math.cos(angle), sign * (h + 0.19 * Math.sin(angle))]);
        }
        shell(parent, 'al-bare', dome);
      }
      for (const t of [-0.66, -0.33, 0, 0.33, 0.66]) {
        band(parent, 'sofi-orange', radius(t * h), t * h, 0.047, 0.014);
      }
      const tunnel = group(parent, 'cryo-raceway');
      tunnel.rotation.z = -0.6;
      block(tunnel, 'paint-white', [0.11, 0.058, h * 1.97], [0, r + 0.019, 0]);
      pipe(tunnel, 'al-bare', 0.018, [0, r, -h], [0, r + 0.054, -h * 0.92],
        [0, r + 0.054, h * 0.92], [0, r, h]);
      for (let i = -4; i <= 4; i++) {
        block(tunnel, 'nozzle-alloy', [0.122, 0.084, 0.032], [0, r + 0.034, h * i / 4.5]);
      }
      batchRigid(tunnel);
      band(parent, 'paint-white', r, 0.88 * h, h * 0.2, 0.013);
      band(parent, 'paint-black', r, -0.93 * h, h * 0.1, 0.013);
    } else if (part.materialId === 'paint-black') {
      for (let i = 0; i < 4; i++) {
        shell(parent, 'paint-white', [[aftRadius + 0.018, -h + 0.06], [r + 0.018, h - 0.06]],
          i * TAU / 4 - TAU / 16, TAU / 8);
      }
    } else {
      hatch(parent, r + 0.01, 0);
    }
  }
  batchRigid(parent);
}

export function addNose(parent: THREE.Group, part: PartBlueprint, pitot: boolean) {
  const r = part.radiusM, h = part.lengthM / 2;
  const profile = noseProfile(part, pitot);
  shell(parent, part.materialId, profile);
  band(parent, 'paint-black', r - 0.006, -0.94 * h, 0.072, 0.011);
  if (pitot) {
    shell(parent, 'paint-black', profile.slice(17).map(([radius, z]) => [radius + 0.003, z]));
    shell(parent, 'stainless', [[0.022, h - 0.1], [0.007, h + 0.42], [0, h + PITOT_LENGTH_M]]);
  }
  batchRigid(parent);
}

export function addCockpit(parent: THREE.Group, part: PartBlueprint, aft: number, front: number) {
  const h = part.lengthM / 2;
  const sill = group(parent, 'cockpit-shell', 0, -part.offsetBodyM[1]);
  shell(sill, 'paint-white', cockpitProfile(part, aft, front));
  band(sill, 'paint-black', aft - 0.01, -0.91 * h, 0.14, 0.013);
  const { profile, offset, scale, frame } = canopyShape(part);
  const canopy = group(sill, 'canopy', 0, offset);
  canopy.scale.x = scale;
  shell(canopy, part.materialId, profile, Math.PI / 2, Math.PI);
  for (const station of [6, 15, 19]) {
    const [radius, z] = profile[station]!;
    shell(canopy, 'paint-black', [[radius + frame, z - 0.029], [radius + frame, z + 0.029]],
      Math.PI / 2, Math.PI);
  }
  pipe(canopy, 'al-bare', 0.014, ...profile.map(([radius, z]): [number, number, number] => [0, radius, z]));
  block(sill, 'carbon', [0.38, 0.24, 0.19], [0, 0.72, -0.29]);
  batchRigid(canopy);
}

export function addGear(parent: THREE.Group, part: PartBlueprint, height: number) {
  const legs: THREE.Group[] = [];
  const [, y, z] = part.offsetBodyM;
  for (const { side, z: station, wheelScale } of GEAR_STATIONS) {
    const wheel = part.radiusM * wheelScale;
    const leg = group(parent, side ? 'main-' + side : 'nose-gear', side * 0.43, -0.36 - y,
      station - z);
    const x = side * (GEAR_TRACK_HALF_M - 0.43);
    const dy = 0.36 + wheel - height;
    pipe(leg, part.materialId, 0.061, [0, 0, 0], [x * 0.66, dy * 0.66, 0]);
    pipe(leg, 'al-bare', 0.04, [x * 0.66, dy * 0.66, 0], [x, dy, 0]);
    pipe(leg, 'nozzle-alloy', 0.024, [0, 0, side ? 0.37 : -0.55], [x * 0.72, dy * 0.72, 0]);
    const hub = group(leg, 'wheel', x, dy);
    hub.rotation.y = Math.PI / 2;
    ring(hub, 'paint-black', wheel * 0.7, wheel * 0.3, 0);
    shell(hub, 'al-bare', [[0, -0.063], [wheel * 0.44, -0.054], [wheel * 0.44, 0.054], [0, 0.063]]);
    legs.push(leg);
  }
  return legs;
}

/** Quad wide-stance crushable landing legs + circular footpads for vertical lunar landers. */
export function addLanderLegs(parent: THREE.Group, part: PartBlueprint, height: number) {
  const footRadius = Math.max(1.6, part.radiusM);
  const attachRadius = Math.min(footRadius * 0.62, 1.75);
  const topZ = Math.max(0.5, part.lengthM * 0.52);
  const midZ = part.lengthM * 0.12;
  const footZ = -Math.max(0.6, Math.min(part.lengthM * 0.48, height * 0.48));

  for (let i = 0; i < 4; i++) {
    const a = (i + 0.5) * (TAU / 4);
    const ca = Math.cos(a), sa = Math.sin(a);
    const top: [number, number, number] = [ca * attachRadius, sa * attachRadius, topZ];
    const foot: [number, number, number] = [ca * footRadius, sa * footRadius, footZ];
    const knee: [number, number, number] = [
      THREE.MathUtils.lerp(top[0], foot[0], 0.58),
      THREE.MathUtils.lerp(top[1], foot[1], 0.58),
      THREE.MathUtils.lerp(top[2], foot[2], 0.58),
    ];
    pipe(parent, part.materialId, 0.068, top, knee);
    pipe(parent, 'mli-gold', 0.048, knee, foot);
    for (const side of [-1, 1]) {
      const b = a + side * 0.42;
      const brace: [number, number, number] = [Math.cos(b) * attachRadius * 0.94, Math.sin(b) * attachRadius * 0.94, midZ];
      pipe(parent, 'al-bare', 0.032, brace, knee);
    }
    const pad = shell(parent, 'mli-gold', [[0, footZ - 0.06], [0.44, footZ - 0.04], [0.48, footZ + 0.06], [0.22, footZ + 0.09], [0, footZ + 0.09]], 0, TAU, 16);
    pad.position.set(foot[0], foot[1], 0);
  }
  batchRigid(parent);
}
