import type { ControlAxis, VesselBlueprint } from '../contracts/hardware.ts';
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
  readonly panels: readonly AeroPanel[];
  readonly referenceAreaM2: number;
  readonly criticalAlphaRad: number;
  readonly noseRadiusM: number;
}

/** Spanwise strips integrate the same tapered, swept blades that Hardware builds.
 * Two orthogonal projected panels per body section carry slender-body crossflow. */
export function compileAeroModel(craft: VesselBlueprint): CompiledAeroModel {
  const panels: AeroPanel[] = [];
  const rocket = craft.initialOrientation === 'vertical-pad';
  const body = craft.parts.filter(p => !p.aeroSurface && p.kind !== 'gear');
  const wetted = body.reduce((sum, p) => sum + p.radiusM * p.lengthM, 0);
  for (const part of craft.parts) {
    const s = part.aeroSurface;
    if (part.kind === 'gear') continue;
    if (!s) {
      const area = part.radiusM * part.lengthM;
      for (const normal of [[0, 1, 0], [1, 0, 0]] as const) {
        panels.push({ center: part.offsetBodyM, normal, areaM2: area * (part.kind === 'nose' ? 1 : 2),
          chordM: part.lengthM, aspect: 2 * part.radiusM / part.lengthM, sweep: 0,
          axis: 'none', deflectionRad: 0, body: true,
          dragAreaM2: 0.5 * craft.zeroLiftDragCoeff * craft.referenceAreaM2 * area / wetted });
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
  return { panels, referenceAreaM2: craft.referenceAreaM2,
    criticalAlphaRad: craft.criticalAlphaDeg * DEG_TO_RAD, noseRadiusM: craft.noseRadiusM };
}

/** Diagonal principal-axis approximation. Fuel follows its own tank's fill fraction.
 * Apply the parallel-axis theorem about the current wet center of mass. */
export function massProperties(craft: VesselBlueprint, fill: number) {
  let massKg = 0, x = 0, y = 0, z = 0;
  for (const p of craft.parts) {
    const mass = p.dryMassKg + fill * p.propellantCapacityKg;
    massKg += mass;
    x += mass * p.offsetBodyM[0];
    y += mass * p.offsetBodyM[1];
    z += mass * p.offsetBodyM[2];
  }
  const center: Vec3Tuple = [x / massKg, y / massKg, z / massKg];
  let ix = 0, iy = 0, iz = 0;
  for (const p of craft.parts) {
    const mass = p.dryMassKg + fill * p.propellantCapacityKg;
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
