import type { AeroSurfaceSpec, PartBlueprint } from '../contracts/hardware.ts';
import type { Vec3Tuple } from '../contracts/world.ts';
import type { bladeLayout } from './craft.ts';

export type Profile = [radius: number, z: number][];
export type Blade = ReturnType<typeof bladeLayout>[number];

export function bladePoint(spec: AeroSurfaceSpec, layout: Blade, s: number, t: number, face = 0): Vec3Tuple {
  const chord = spec.rootChordM + (spec.tipChordM - spec.rootChordM) * s;
  const half = chord * spec.thicknessRatio * 0.5 * (0.06 + 2.4 * Math.sqrt(t) * (1 - t));
  return [layout.span * s, face * half, layout.leading - layout.sweep * s - chord * t];
}

export function chordCuts(a: number, b: number) {
  return [a, ...[0.015, 0.05, 0.13, 0.28, 0.45, 0.62, 0.87].filter(t => t > a && t < b), b];
}

export const HINGE = 0.74;
export const PITOT_LENGTH_M = 0.43;
export function noseProfile(part: PartBlueprint, pitot: boolean): Profile {
  return Array.from({ length: 25 }, (_, i) => {
    const t = i / 24;
    return [part.radiusM * (1 - t ** (pitot ? 1.48 : 2)), (t - 0.5) * part.lengthM];
  });
}

export function sectionProfile(part: PartBlueprint, aft = part.radiusM): Profile {
  const r = part.radiusM, h = part.lengthM / 2;
  if (part.kind !== 'fuselage') return [[aft, -h], [r, h]];
  return [[aft, -h], [r, -h * 0.78], [r * 0.91, -h * 0.2],
    [r * 0.94, h * 0.16], [r, h * 0.61], [r, h]];
}

export function cockpitProfile(part: PartBlueprint, aft: number, front: number): Profile {
  return [[aft, -part.lengthM / 2], [part.radiusM, 0], [front, part.lengthM / 2]];
}

export function nozzleRadius(part: PartBlueprint) {
  return Math.sqrt(part.engine!.exitAreaM2 / Math.PI);
}

export function nozzleRim(part: PartBlueprint) {
  return part.engine?.kind === 'rocket' ? 0.008 : 0.012;
}

export function engineSkirt(part: PartBlueprint, mount: number): Profile {
  const h = part.lengthM / 2, r = part.radiusM;
  return part.engine?.kind === 'rocket'
    ? [[r, h * 0.52], [mount, h * 0.89], [mount, h + 0.05]]
    : [[r, -h * 0.53], [r * 1.26, 0], [mount, h]];
}

export function canopyShape(part: PartBlueprint) {
  const profile: Profile = Array.from({ length: 25 }, (_, i) => {
    const angle = Math.PI * i / 24;
    return [0.47 * Math.sin(angle), -part.lengthM / 2 * Math.cos(angle)];
  });
  return { profile, offset: part.radiusM * 0.79, scale: 0.85, frame: 0.021 };
}

export function intakeShape(radius: number, length: number) {
  return { x: radius * 0.95, y: -radius * 0.14, z: length * 0.36, r: radius * 0.44,
    scaleX: 0.92, scaleY: 1.34, rim: 0.022 };
}

export function bodyProfile(part: PartBlueprint, parts: readonly PartBlueprint[], rocket: boolean): Profile {
  const mount = parts.find(p => p.id === part.attachTo)?.radiusM ?? part.radiusM;
  const h = part.lengthM / 2, r = part.radiusM;
  switch (part.kind) {
    case 'nose': return noseProfile(part, !rocket);
    case 'cockpit': {
      const aft = parts.find(p => p.attachTo === part.id && p.kind === 'fuselage');
      return cockpitProfile(part, aft?.radiusM ?? r, mount);
    }
    case 'engine': return [[nozzleRadius(part), -h], ...engineSkirt(part, mount)];
    default: return sectionProfile(part);
  }
}
