import * as THREE from 'three/webgpu';
import type { VesselBlueprint } from '../contracts/hardware.ts';
import type { ControlSurface } from './airfoils.ts';
import { group } from './geometry.ts';
import {
  addAirfoil, addCockpit, addGear, addIntakes, addJetEngine, addNose, addRocketEngine, addSection,
} from './parts.ts';

type Commands = { pitch: number; roll: number; yaw: number };

export class VesselMesh extends THREE.Group {
  readonly plumeAnchor = group(this, 'plume-anchor');
  readonly controlSurfaces: ControlSurface[] = [];
  readonly gearStruts: THREE.Group[] = [];

  /** Lowest visible vertex in the rendered tangent frame, including moving
   * surfaces and wheel deployment. Only called for inspections. */
  minimumWorldY() {
    this.updateWorldMatrix(true, true);
    let low = Infinity;
    this.traverseVisible(node => {
      if (!(node instanceof THREE.Mesh)) return;
      const p = node.geometry.getAttribute('position');
      const m = node.matrixWorld.elements;
      for (let i = 0; i < p.count; i++) {
        low = Math.min(low, m[1] * p.getX(i) + m[5] * p.getY(i) + m[9] * p.getZ(i) + m[13]);
      }
    });
    return low;
  }

  setControls(commands: Commands) {
    for (const { axis, sign, pivot, maxDeflectionRad } of this.controlSurfaces) {
      if (axis === 'none') continue;
      pivot.rotation.x = sign * maxDeflectionRad * THREE.MathUtils.clamp(commands[axis], -1, 1);
    }
  }

  /** Deployment is continuous from 0 (stowed behind doors) to 1 (tyres on runway). */
  setGearDeployment(fraction: number) {
    const stowed = 1 - THREE.MathUtils.clamp(fraction, 0, 1);
    for (const leg of this.gearStruts) {
      leg.visible = stowed < 1;
      const main = leg.position.x !== 0;
      // Fold forward before canting the main wheels into their bays.
      const fold = (main ? -1 : 1) * stowed * Math.PI / 2;
      const inward = main ? -Math.sign(leg.position.x) * stowed * 0.68 : 0;
      leg.rotation.set(fold, inward, 0, 'YXZ');
    }
  }
}

/** All part offsets are absolute body-frame metres. World supplies pad/runway orientation. */
export function buildVesselMesh(blueprint: VesselBlueprint): VesselMesh {
  const root = new VesselMesh();
  root.name = blueprint.id;
  const rocket = blueprint.initialOrientation === 'vertical-pad';
  const byId = new Map(blueprint.parts.map(part => [part.id, part]));
  for (const part of blueprint.parts) {
    const node = group(root, part.id, ...part.offsetBodyM);
    const mount = part.attachTo ? byId.get(part.attachTo) : undefined;
    const radius = mount?.radiusM ?? part.radiusM;
    switch (part.kind) {
      case 'nose':
        addNose(node, part, !rocket);
        break;
      case 'cockpit': {
        const aft = blueprint.parts.find(p => p.attachTo === part.id && p.kind === 'fuselage');
        addCockpit(node, part, aft?.radiusM ?? part.radiusM, radius);
        break;
      }
      case 'fuselage':
        addIntakes(node, part.radiusM, part.lengthM);
        addSection(node, part);
        break;
      case 'interstage':
      case 'tank':
        addSection(node, part);
        break;
      case 'wing':
      case 'fin':
        root.controlSurfaces.push(...addAirfoil(node, part, rocket, radius));
        break;
      case 'gear':
        root.gearStruts.push(...addGear(node, part, blueprint.gearHeightM));
        break;
      case 'engine':
        if (part.engine?.kind === 'rocket') addRocketEngine(node, part, radius);
        else if (part.engine?.kind === 'jet') addJetEngine(node, part, radius);
        else throw new Error('Missing engine specification for ' + part.id);
        root.plumeAnchor.position.copy(node.position);
        root.plumeAnchor.position.z -= part.lengthM / 2;
        break;
    }
  }
  return root;
}
