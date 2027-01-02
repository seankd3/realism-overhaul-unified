import { Group, InstancedMesh, Material, Mesh, Quaternion, Sprite, Vector3, type Scene } from 'three/webgpu';
import { partStage, stageCount, type VesselBlueprint } from '../contracts/hardware.ts';
import type { SceneRoute } from '../contracts/scenes.ts';
import type { SimSnapshot } from '../contracts/sim.ts';
import { CRAFT_BLUEPRINTS } from '../data/craft.ts';
import { LAUNCH_SITES } from '../data/worlds.ts';
import { Atmosphere } from './atmosphere.ts';
import { EarthSurface, siteTransform } from './earth.ts';
import { ExhaustPlume } from './plume.ts';
import { CapePadSite, DesertRunwaySite } from './sites.ts';

const enuToView = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -Math.PI / 2);

export class WorldScene {
  readonly root = new Group();
  /** Parent the hardware body (+Z forward) here. The camera orbits the origin. */
  readonly craftFrame = new Group();
  readonly atmosphere: Atmosphere;
  readonly earth?: EarthSurface;
  readonly site?: CapePadSite | DesertRunwaySite;
  readonly plume?: ExhaustPlume;

  constructor(scene: Scene, route: SceneRoute, blueprint?: VesselBlueprint) {
    this.root.name = 'World';
    this.craftFrame.name = 'Vessel body frame';
    this.atmosphere = new Atmosphere(route.time);
    this.root.add(this.atmosphere);
    if (route.scene === 'flight') {
      const site = LAUNCH_SITES[route.site];
      const craft = blueprint ?? CRAFT_BLUEPRINTS[route.craft];
      const totalStages = stageCount(craft);
      const part = craft.parts.find(p => p.engine && partStage(p, totalStages) === 1) ?? craft.parts.find(p => p.engine);
      if (!part?.engine) throw new Error('Missing reference engine on ' + craft.id);
      this.plume = new ExhaustPlume(part.engine);
      this.plume.position.set(...part.offsetBodyM);
      this.plume.position.z -= part.lengthM / 2;
      this.craftFrame.add(this.plume);
      this.earth = new EarthSurface(site, this.atmosphere.sun.position, route.time === 'twilight');
      this.site = site.surfaceType === 'pad' ? new CapePadSite(route.time) : new DesertRunwaySite();
      this.root.add(this.earth.mesh, this.site, this.craftFrame);
    }
    scene.add(this.root);
  }

  updateWorld(snapshot: SimSnapshot, dtSec: number) {
    if (!this.earth || !this.site || !this.plume) return;
    const def = LAUNCH_SITES[snapshot.siteId];
    const { rotation, position } = siteTransform(def, snapshot);
    this.site.position.copy(position);
    this.site.quaternion.copy(rotation);
    this.site.visible = position.lengthSq() < 50000 ** 2;
    if (this.site.visible) this.site.update(snapshot, dtSec);
    this.craftFrame.quaternion.fromArray(snapshot.quatLocalEnu).premultiply(enuToView);
    this.earth.update(snapshot, def, position, rotation);
    this.atmosphere.update(snapshot.altitudeM);
    this.plume.update(snapshot, snapshot.ambientPressurePa);
  }

  dispose() {
    this.root.removeFromParent();
    this.atmosphere.sun.dispose();
    // Hardware owns its resources. Detach it before releasing the world's GPU allocations.
    for (const child of [...this.craftFrame.children]) {
      if (child !== this.plume) child.removeFromParent();
    }
    const materials = new Set<Material>();
    this.root.traverse(object => {
      if (object instanceof InstancedMesh) object.dispose();
      if (object instanceof Mesh) object.geometry.dispose();
      if (object instanceof Mesh || object instanceof Sprite) {
        for (const material of [object.material].flat()) materials.add(material);
      }
    });
    materials.forEach(material => material.dispose());
  }
}

export function createWorldScene(scene: Scene, route: SceneRoute, blueprint?: VesselBlueprint) {
  return new WorldScene(scene, route, blueprint);
}
