import * as THREE from 'three/webgpu';
import { partStage, stageCount, type VesselBlueprint } from '../contracts/hardware.ts';
import type { ControlSurface } from './airfoils.ts';
import { buildProceduralEngineMesh, type ProceduralEngineMesh } from './engineMesh.ts';
import { group } from './geometry.ts';
import {
  addAirfoil, addCockpit, addGear, addIntakes, addJetEngine, addLanderLegs, addNose, addRocketEngine, addSection,
} from './parts.ts';
import { buildPayloadMesh, type PayloadMeshArchetype } from './payloadMesh.ts';

type Commands = { pitch: number; roll: number; yaw: number };

export interface BuildVesselOptions {
  readonly activePayloadArchetype?: PayloadMeshArchetype;
  readonly payloadDiameterM?: number;
  readonly payloadLengthM?: number;
}

export class VesselMesh extends THREE.Group {
  readonly plumeAnchor = group(this, 'plume-anchor');
  readonly controlSurfaces: ControlSurface[] = [];
  readonly gearStruts: THREE.Group[] = [];
  readonly proceduralEngines: ProceduralEngineMesh[] = [];
  readonly stagePartGroups: THREE.Group[] = [];
  readonly stagePlumeAnchors = new Map<number, THREE.Vector3>();
  payloadNode?: THREE.Group;
  private activeStage = 1;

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

  getActiveStage(): number {
    return this.activeStage;
  }

  /** Hide shed lower stages (stage < activeStage) and move plumeAnchor to the active engine. */
  setActiveStage(stage: number) {
    const next = Math.max(1, Math.floor(stage));
    this.activeStage = next;
    for (const partGroup of this.stagePartGroups) {
      const partStg = typeof partGroup.userData.stage === 'number' ? partGroup.userData.stage : 1;
      partGroup.visible = partStg >= next;
    }
    const anchor = this.stagePlumeAnchors.get(next)
      ?? [...this.stagePlumeAnchors.entries()].sort((a, b) => a[0] - b[0]).find(([s]) => s >= next)?.[1];
    if (anchor) {
      this.plumeAnchor.position.copy(anchor);
    }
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

  setEngineVisual(throttle01: number, throatHeat01 = 0) {
    for (const engine of this.proceduralEngines) {
      engine.setThrottleVisual(throttle01, throatHeat01);
    }
  }
}

/** All part offsets are absolute body-frame metres. World supplies pad/runway orientation. */
export function buildVesselMesh(blueprint: VesselBlueprint, options?: BuildVesselOptions): VesselMesh {
  const root = new VesselMesh();
  root.name = blueprint.id;
  const rocket = blueprint.initialOrientation === 'vertical-pad';
  const totalStages = stageCount(blueprint);
  const byId = new Map(blueprint.parts.map(part => [part.id, part]));
  for (const part of blueprint.parts) {
    if (part.kind === 'payload') continue;
    const node = group(root, part.id, ...part.offsetBodyM);
    const stageTag = partStage(part, totalStages);
    node.userData.stage = stageTag;
    root.stagePartGroups.push(node);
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
      case 'capsule':
      case 'interstage':
      case 'tank':
        addSection(node, part);
        break;
      case 'wing':
      case 'fin':
        root.controlSurfaces.push(...addAirfoil(node, part, rocket, radius));
        break;
      case 'gear':
        if (rocket) addLanderLegs(node, part, blueprint.gearHeightM);
        else root.gearStruts.push(...addGear(node, part, blueprint.gearHeightM));
        break;
      case 'engine': {
        const anchorPos = new THREE.Vector3();
        if (part.engineDesign) {
          const engineMesh = buildProceduralEngineMesh(part.engineDesign);
          engineMesh.position.z = (part.lengthM - engineMesh.boundingLengthM) / 2;
          node.add(engineMesh);
          root.proceduralEngines.push(engineMesh);
          anchorPos.set(
            node.position.x,
            node.position.y,
            node.position.z + engineMesh.position.z - engineMesh.boundingLengthM / 2,
          );
        } else if (part.engine?.kind === 'rocket') {
          addRocketEngine(node, part, radius);
          anchorPos.copy(node.position);
          anchorPos.z -= part.lengthM / 2;
        } else if (part.engine?.kind === 'jet') {
          addJetEngine(node, part, radius);
          anchorPos.copy(node.position);
          anchorPos.z -= part.lengthM / 2;
        } else {
          throw new Error('Missing engine specification for ' + part.id);
        }
        root.stagePlumeAnchors.set(stageTag, anchorPos);
        break;
      }
    }
  }

  if (options?.activePayloadArchetype) {
    const nose = blueprint.parts.find(p => p.kind === 'nose')
      ?? [...blueprint.parts].sort((a, b) => b.offsetBodyM[2] - a.offsetBodyM[2])[0];
    if (nose) {
      const maxD = Math.max(0.25, nose.radiusM * 1.65);
      const maxL = Math.max(0.4, nose.lengthM * 0.78);
      const diameterM = Math.min(options.payloadDiameterM ?? maxD * 0.8, maxD);
      const lengthM = Math.min(options.payloadLengthM ?? maxL * 0.8, maxL);
      const payload = buildPayloadMesh(options.activePayloadArchetype, diameterM, lengthM);
      payload.userData.stage = partStage(nose, totalStages);
      payload.position.set(
        nose.offsetBodyM[0],
        nose.offsetBodyM[1],
        nose.offsetBodyM[2] - nose.lengthM * 0.08,
      );
      root.add(payload);
      root.stagePartGroups.push(payload);
      root.payloadNode = payload;
    }
  }

  root.setActiveStage(1);
  return root;
}
