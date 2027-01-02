import RAPIER from '@dimforge/rapier3d-compat';
import type { PartBlueprint, VesselBlueprint } from '../contracts/hardware.ts';
import type { SimCommand } from '../contracts/sim.ts';
import type { Vec3Tuple } from '../contracts/world.ts';
import {
  bladePoint, bodyProfile, canopyShape, chordCuts, HINGE, intakeShape, nozzleRim, PITOT_LENGTH_M, type Blade,
} from '../data/airframe.ts';
import { bladeLayout, GEAR_STATIONS, GEAR_TRACK_HALF_M } from '../data/craft.ts';
import { DEG_TO_RAD, dot3, normalize3, rotateVecByQuatInverse, type Quat } from './coords.ts';

await RAPIER.init();

export const SUSPENSION_TRAVEL_M = 0.025;

type Controls = Pick<SimCommand, 'gearDown' | 'pitch' | 'roll' | 'yaw'>;
type Wheel = 'main' | 'nose';
interface Piece {
  collider: RAPIER.Collider;
  wheel?: Wheel;
  deflect?: (controls: Controls) => void;
}

const vec = ([x, y, z]: Vec3Tuple) => ({ x, y, z });
const rigs = new WeakMap<VesselBlueprint, ContactRig>();

/** The two immutable reference blueprints share compiled WASM shapes. Queries
 * set every movable transform, and never retain a session's velocity or load. */
export function contactRig(craft: VesselBlueprint) {
  let rig = rigs.get(craft);
  if (!rig) {
    rig = new ContactRig(craft);
    rigs.set(craft, rig);
  }
  return rig;
}

class ContactRig {
  private readonly world = new RAPIER.World(vec([0, 0, 0]));
  private readonly plane = this.world.createCollider(new RAPIER.ColliderDesc(new RAPIER.HalfSpace(vec([0, 0, 1]))));
  private readonly pieces: Piece[] = [];
  radiusM = 0;

  constructor(craft: VesselBlueprint) {
    const rocket = craft.initialOrientation === 'vertical-pad';
    for (const part of craft.parts) {
      if (part.kind === 'payload') continue;
      const [x, y, z] = part.offsetBodyM;
      if (part.kind === 'gear') {
        for (const station of GEAR_STATIONS) {
          const r = part.radiusM * station.wheelScale;
          const hub: Vec3Tuple = [station.side * GEAR_TRACK_HALF_M, r - craft.gearHeightM, station.z];
          this.radiusM = Math.max(this.radiusM, Math.hypot(...hub) + r);
          const ball = RAPIER.ColliderDesc.ball(r).setTranslation(...hub);
          this.pieces.push({ collider: this.world.createCollider(ball), wheel: station.side ? 'main' : 'nose' });
        }
      } else if (part.aeroSurface) {
        const mount = craft.parts.find(p => p.id === part.attachTo);
        for (const blade of bladeLayout(part, rocket, mount?.radiusM ?? part.radiusM)) this.blade(part, blade);
      } else {
        const points: number[] = [];
        const ring = (r: number, h: number, dx = 0, dy = 0, scale = 1) => {
          for (let i = 0; i < 32; i++) {
            const angle = i * Math.PI / 16;
            points.push(x + dx + scale * r * Math.cos(angle), dy + r * Math.sin(angle), z + h);
          }
        };
        const h = part.lengthM / 2, r = part.radiusM;
        const profile = bodyProfile(part, craft.parts, rocket);
        for (const [radius, station] of profile) ring(radius, station, 0, part.kind === 'cockpit' ? 0 : y);
        if (part.kind === 'nose' && !rocket) points.push(x, y, z + h + PITOT_LENGTH_M);
        if (part.engine) ring(profile[0]![0] + nozzleRim(part), -h - nozzleRim(part));
        if (part.kind === 'fuselage') {
          const intake = intakeShape(r, part.lengthM);
          const { scaleX, scaleY, rim } = intake;
          for (const sign of [-1, 1]) {
            ring((intake.r + rim) * scaleY, intake.z, sign * intake.x, intake.y, scaleX / scaleY);
          }
        }
        if (part.kind === 'cockpit') {
          const canopy = canopyShape(part);
          for (const [radius, station] of canopy.profile) {
            ring(radius + canopy.frame, station, 0, canopy.offset, canopy.scale);
          }
        }
        if (part.kind === 'tank' || part.kind === 'interstage') {
          for (const end of [-h, h]) ring(r + 0.028, end);
          if (part.kind === 'tank') for (const end of [-h, h]) {
            points.push((r + 0.08) * Math.sin(0.6), (r + 0.08) * Math.cos(0.6), z + end);
          }
        }
        this.pieces.push({ collider: this.hull(points) });
      }
    }
  }

  private hull(points: number[], pivotRadius = 0) {
    for (let i = 0; i < points.length; i += 3) {
      this.radiusM = Math.max(this.radiusM, pivotRadius + Math.hypot(points[i]!, points[i + 1]!, points[i + 2]!));
    }
    const shape = RAPIER.ColliderDesc.convexHull(new Float32Array(points));
    if (!shape) throw Error('Degenerate airframe collider');
    return this.world.createCollider(shape);
  }

  private blade(part: PartBlueprint, blade: Blade) {
    const spec = part.aeroSurface!;
    const [x, y, z] = part.offsetBodyM;
    const { mirror, angle, allMoving, axis, sign } = blade;
    const c = Math.cos(angle), s = Math.sin(angle);
    const point = (span: number, chord: number, face = 0): Vec3Tuple => {
      const [u, v, w] = bladePoint(spec, blade, span, chord, face);
      return [x + blade.x + c * mirror * u - s * v, y + blade.y + s * mirror * u + c * v, z + w];
    };
    const hinge = point(0, allMoving ? 0.5 : HINGE);
    const tip = point(1, HINGE);
    const direction = allMoving ? [mirror * c, mirror * s, 0] as const
      : normalize3([tip[0] - hinge[0], tip[1] - hinge[1], tip[2] - hinge[2]]);
    const skin = (a: number, b: number, moving: boolean) => {
      const points: number[] = [];
      for (const span of [0, 1]) for (const face of [-1, 1]) {
        for (const t of chordCuts(a, b)) {
          const p = point(span, t, face);
          points.push(p[0] - hinge[0], p[1] - hinge[1], p[2] - hinge[2]);
        }
      }
      const collider = this.hull(points, Math.hypot(...hinge));
      collider.setTranslation(vec(hinge));
      this.pieces.push({ collider, deflect: moving && axis !== 'none' ? controls => {
        const half = mirror * sign * controls[axis] * spec.maxDeflectionDeg * DEG_TO_RAD / 2;
        const k = Math.sin(half);
        collider.setRotation({ x: direction[0] * k, y: direction[1] * k, z: direction[2] * k, w: Math.cos(half) });
      } : undefined });
    };
    if (allMoving || !spec.isControlSurface) skin(0, 1, allMoving);
    else {
      skin(0, HINGE, false);
      skin(HINGE, 1, true);
    }
  }

  supports(local: Quat, controls: Controls) {
    // Query the support point of every convex piece against the same tangent
    // plane. Only local metre-scale coordinates ever cross the f32 boundary.
    this.plane.setRotation({ x: -local[0], y: -local[1], z: -local[2], w: local[3] });
    const up = rotateVecByQuatInverse([0, 0, 1], local);
    const points = [];
    let height = -Infinity, hardStop = -Infinity;
    for (const piece of this.pieces) {
      if (piece.wheel && !controls.gearDown) continue;
      piece.deflect?.(controls);
      const hit = this.plane.contactCollider(piece.collider, Infinity)!;
      const { x, y, z } = hit.point2;
      const point: Vec3Tuple = [x, y, z];
      const depth = -dot3(up, point);
      height = Math.max(height, depth);
      hardStop = Math.max(hardStop, depth - (piece.wheel ? SUSPENSION_TRAVEL_M : 0));
      points.push({ point, depth, wheel: piece.wheel });
    }
    return { points, height, hardStop, up };
  }
}
