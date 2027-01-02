import * as THREE from 'three/webgpu';
import type { AeroSurfaceSpec, MaterialId, PartBlueprint } from '../contracts/hardware.ts';
import { batchRigid, group, mesh, pipe, TAU } from './geometry.ts';

export interface ControlSurface {
  readonly pivot: THREE.Group;
  readonly axis: AeroSurfaceSpec['controlAxis'];
  readonly maxDeflectionRad: number;
  readonly sign: number;
}

// One wing in local +X. Chord fraction runs from rounded leading edge to sharp trailing edge.
function blade(base: THREE.Group, spec: AeroSurfaceSpec, span: number, id: MaterialId,
  sign: number, allMoving: boolean): ControlSurface | undefined {
  const { rootChordM: root, tipChordM: tip, thicknessRatio } = spec;
  const sweep = span * Math.tan(THREE.MathUtils.degToRad(spec.sweepDeg));
  const leading = (root + tip) / 4 + sweep / 2;
  const point = (s: number, t: number, face = 0) => {
    const chord = root + (tip - root) * s;
    const half = chord * thicknessRatio * 0.5 * (0.06 + 2.4 * Math.sqrt(t) * (1 - t));
    return new THREE.Vector3(span * s, face * half, leading - sweep * s - chord * t);
  };

  const hinge = allMoving ? 0 : 0.74;
  const pivot = group(base, 'hinge');
  pivot.position.copy(point(0, allMoving ? 0.5 : hinge));
  // Hinge frame stays fixed. Deflection is a single rotation about its local X.
  const direction = allMoving ? new THREE.Vector3(1, 0, 0) : point(1, hinge).sub(pivot.position).normalize();
  pivot.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), direction);
  pivot.updateMatrix();
  const toHinge = pivot.matrix.clone().invert();
  const flap = group(pivot, 'control-pivot');

  function skin(parent: THREE.Group, material: MaterialId, s0: number, s1: number, a: number, b: number) {
    const positions: number[] = [], uv: number[] = [], indices: number[] = [];
    const cuts = [a, ...[0.015, 0.05, 0.13, 0.28, 0.45, 0.62, 0.87].filter(t => t > a && t < b), b];
    const outline = [...cuts.map(t => [t, 1] as const), ...cuts.reverse().map(t => [t, -1] as const)];
    const n = outline.length;
    for (const s of [s0, s1]) {
      for (const [t, face] of outline) {
        const p = point(s, t, face);
        positions.push(p.x, p.y, p.z);
        uv.push(p.x, p.z);
      }
    }
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      indices.push(i, i + n, j, j, i + n, j + n);
    }
    // Close the ends at the root, tip and exposed hinge cuts.
    for (let i = 0; i < n / 2 - 1; i++) {
      const j = n - 1 - i;
      indices.push(i, i + 1, j, j, i + 1, j - 1,
        i + n, j + n, i + n + 1, j + n, j + n - 1, i + n + 1);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    if (parent === flap) geo.applyMatrix4(toHinge);
    mesh(parent, geo, material);
  }

  const fixed = allMoving ? flap : base;
  const end = allMoving || !spec.isControlSurface ? 1 : hinge - 0.004;
  skin(fixed, id, 0, 0.83, 0, end);
  skin(fixed, 'paint-white', 0.83, 0.9, 0, end);
  skin(fixed, 'paint-black', 0.9, 0.94, 0, end);
  skin(fixed, 'paint-white', 0.94, 1, 0, end);
  const edge = pipe(fixed, 'al-bare', 0.006, point(0, 0).toArray(), point(1, 0).toArray());
  if (allMoving) edge.geometry.applyMatrix4(toHinge);
  if (!spec.isControlSurface) {
    base.remove(pivot);
    batchRigid(base);
    return;
  }
  if (!allMoving) {
    skin(flap, id === 'stainless' ? 'al-bare' : id, 0, 1, hinge, 1);
    pipe(base, 'paint-black', 0.008, point(0, hinge).toArray(), point(1, hinge).toArray());
  }
  batchRigid(base);
  batchRigid(flap);
  return { pivot: flap, axis: spec.controlAxis, sign,
    maxDeflectionRad: THREE.MathUtils.degToRad(spec.maxDeflectionDeg) };
}

export function addAirfoil(parent: THREE.Group, part: PartBlueprint, cruciform: boolean, bodyRadius: number) {
  const spec = part.aeroSurface;
  if (!spec) throw new Error('Missing aerodynamic specification for ' + part.id);
  const controls: ControlSurface[] = [];
  const paired = part.kind === 'fin' && spec.controlAxis === 'pitch';
  const count = cruciform ? 4 : paired ? 2 : 1;
  const span = paired ? spec.spanM / 2 : spec.spanM;
  for (let i = 0; i < count; i++) {
    const side = paired ? (i === 0 ? 1 : -1) : Math.sign(part.offsetBodyM[0]) || 1;
    const base = group(parent, 'blade-' + i);
    if (cruciform) {
      const angle = i * TAU / 4;
      base.rotation.z = angle;
      base.translateX(bodyRadius * 0.82);
    } else {
      const vertical = spec.dihedralDeg === 90;
      if (!paired) {
        if (vertical) base.position.y = -span / 2;
        else base.position.x = -side * (span / 2 + 0.12);
      }
      base.scale.x = side;
      base.rotation.z = side * THREE.MathUtils.degToRad(spec.dihedralDeg);
    }
    const control = blade(base, spec, span, part.materialId, spec.controlAxis === 'roll' ? -side : 1,
      paired && !cruciform && spec.isControlSurface);
    if (control) {
      if (cruciform) {
        controls.push({ ...control, axis: i % 2 ? 'yaw' : 'pitch', sign: i < 2 ? 1 : -1 });
      } else controls.push(control);
    }
  }
  return controls;
}
