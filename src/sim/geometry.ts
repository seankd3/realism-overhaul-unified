import { bodyProfile } from '../data/airframe.ts';
import type { ControlAxis, PartBlueprint, VesselBlueprint } from '../contracts/hardware.ts';
import type { Vec3Tuple } from '../contracts/world.ts';
import { bladeLayout } from '../data/craft.ts';
import { DEG_TO_RAD } from './coords.ts';

export interface AeroPanel {
  readonly center: Vec3Tuple;
  readonly normal: Vec3Tuple;
  readonly areaM2: number;
  readonly chordM: number;
  readonly aspect: number;
  readonly sweep: number;
  readonly axis: ControlAxis;
  readonly deflectionRad: number;
  readonly body: boolean;
  readonly dragAreaM2: number;
}

export interface CompiledAeroModel {
  readonly frictionAreaM2: number;
  readonly waveAreaM2: number;
  readonly panels: readonly AeroPanel[];
  readonly referenceAreaM2: number;
  readonly criticalAlphaRad: number;
  readonly noseRadiusM: number;
}

/** Sample the outer radius of the assembled axisymmetric body. Overlapping
 * adapters have one exposed skin. Areas below are drag / dynamic pressure. */
function axialModel(craft: VesselBlueprint) {
  const profiles = craft.parts.filter(p => !p.aeroSurface && p.kind !== 'gear' && p.kind !== 'payload').map(p =>
    bodyProfile(p, craft.parts, craft.initialOrientation === 'vertical-pad')
      .map(([radius, z]) => ({ radius, z: z + p.offsetBodyM[2] })));
  const aft = Math.min(...profiles.map(p => p[0]!.z));
  const length = Math.max(...profiles.map(p => p.at(-1)!.z)) - aft;
  const count = 128, dz = length / count;
  let wetted = 0, base = 0, peak = 0, slopeEnergy = 0, last = 0;
  for (let i = 0; i <= count; i++) {
    const z = aft + i * dz;
    let radius = 0;
    for (const profile of profiles) {
      for (let j = 1; j < profile.length; j++) {
        const a = profile[j - 1]!, b = profile[j]!;
        if (z < a.z || z > b.z) continue;
        radius = Math.max(radius, a.radius + (b.radius - a.radius) * (z - a.z) / (b.z - a.z));
      }
    }
    const area = Math.PI * radius ** 2;
    if (i === 0) base = area;
    else {
      wetted += Math.PI * (last + radius) * Math.hypot(dz, last - radius);
      slopeEnergy += (area - Math.PI * last ** 2) ** 2 / dz;
    }
    peak = Math.max(peak, area);
    last = radius;
  }
  const fineness = length / (2 * Math.sqrt(peak / Math.PI));
  const form = 1 + 60 / fineness ** 3 + fineness / 400;
  const frictionAreaM2 = 0.003 * wetted * form + 0.12 * base;
  // Sears-Haack minimum at fixed maximum section and length, with a penalty
  // for abrupt area changes. Integral of (dA/dz)^2 for the ideal shape is 4.8 A²/L.
  const roughness = Math.max(0, slopeEnergy * length / peak ** 2 - 4.8);
  const waveAreaM2 = 4.5 * Math.PI * (peak / length) ** 2 * (1 + roughness / 10);
  return { frictionAreaM2, waveAreaM2 };
}

/** Spanwise strips integrate the same tapered, swept blades that Hardware builds.
 * Two orthogonal projected panels per body section carry slender-body crossflow. */
export function compileAeroModel(craft: VesselBlueprint): CompiledAeroModel {
  const panels: AeroPanel[] = [];
  const rocket = craft.initialOrientation === 'vertical-pad';
  const body = craft.parts.filter(p => !p.aeroSurface && p.kind !== 'gear' && p.kind !== 'payload');
  for (const part of craft.parts) {
    const s = part.aeroSurface;
    if (part.kind === 'gear' || part.kind === 'payload') continue;
    if (!s) {
      const area = part.radiusM * part.lengthM;
      for (const normal of [[0, 1, 0], [1, 0, 0]] as const) {
        panels.push({ center: part.offsetBodyM, normal, areaM2: area * (part.kind === 'nose' ? 1 : 2),
          chordM: part.lengthM, aspect: 2 * part.radiusM / part.lengthM, sweep: 0,
          axis: 'none', deflectionRad: 0, body: true,
          dragAreaM2: 0 });
      }
      continue;
    }
    const mount = body.find(p => p.id === part.attachTo);
    const [x, y, z] = part.offsetBodyM;
    for (const blade of bladeLayout(part, rocket, mount?.radiusM ?? part.radiusM)) {
      const { span, angle, mirror, sign, allMoving } = blade;
      const cos = Math.cos(angle), sin = Math.sin(angle);
      const meanChord = (s.rootChordM + s.tipChordM) / 2;
      const strips = 6;
      for (let i = 0; i < strips; i++) {
        const f = (i + 0.5) / strips;
        const chordM = s.rootChordM + (s.tipChordM - s.rootChordM) * f;
        const areaM2 = chordM * span / strips;
        const reach = mirror * span * f;
        panels.push({
          center: [x + blade.x + reach * cos, y + blade.y + reach * sin,
            z + blade.leading - f * blade.sweep - chordM / 2],
          normal: [-sin, cos, 0], areaM2, chordM, aspect: 2 * span / meanChord,
          sweep: s.sweepDeg * DEG_TO_RAD, axis: s.isControlSurface ? blade.axis : 'none',
          deflectionRad: sign * s.maxDeflectionDeg * DEG_TO_RAD * (allMoving ? 1 : 0.52),
          body: false, dragAreaM2: areaM2 * (0.005 + 0.04 * s.thicknessRatio),
        });
      }
    }
  }
  return { ...axialModel(craft), panels, referenceAreaM2: craft.referenceAreaM2,
    criticalAlphaRad: craft.criticalAlphaDeg * DEG_TO_RAD, noseRadiusM: craft.noseRadiusM };
}

/** Diagonal principal-axis approximation. Fuel follows its own tank's fill fraction.
 * Apply the parallel-axis theorem about the current wet center of mass. */
export function massProperties(
  craft: VesselBlueprint,
  fill: number | ((part: PartBlueprint) => number),
) {
  const partFill = typeof fill === 'function' ? fill : () => fill;
  let massKg = 0, x = 0, y = 0, z = 0;
  for (const p of craft.parts) {
    const mass = p.dryMassKg + partFill(p) * p.propellantCapacityKg;
    massKg += mass;
    x += mass * p.offsetBodyM[0];
    y += mass * p.offsetBodyM[1];
    z += mass * p.offsetBodyM[2];
  }
  const center: Vec3Tuple = [x / massKg, y / massKg, z / massKg];
  let ix = 0, iy = 0, iz = 0;
  for (const p of craft.parts) {
    const mass = p.dryMassKg + partFill(p) * p.propellantCapacityKg;
    const [px, py, pz] = p.offsetBodyM;
    const s = p.aeroSurface;
    // Mean-square displacement of a cylinder or a rectangular airfoil section.
    const transverse = p.radiusM ** 2 / 4;
    const span = s ? s.spanM ** 2 / 12 : 0;
    const sin2 = s ? Math.sin(s.dihedralDeg * DEG_TO_RAD) ** 2 : 0;
    const cruciform = s && craft.initialOrientation === 'vertical-pad';
    const xx = (px - center[0]) ** 2 + (cruciform ? span / 2 : s ? span * (1 - sin2) : transverse);
    const yy = (py - center[1]) ** 2 + (cruciform ? span / 2 : s ? span * sin2 : transverse);
    const zz = (pz - center[2]) ** 2 + p.lengthM ** 2 / 12;
    ix += mass * (yy + zz);
    iy += mass * (xx + zz);
    iz += mass * (xx + yy);
  }
  return { massKg, center, inertia: [ix, iy, iz] as Vec3Tuple };
}
