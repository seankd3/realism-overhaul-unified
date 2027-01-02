import { Group, InstancedMesh, Material, Mesh, Quaternion, Sprite, Vector3, type Scene } from 'three/webgpu';
import type { SceneRoute } from '../contracts/scenes.ts';
import type { SimSnapshot } from '../contracts/sim.ts';
import type { IWorldQuery } from '../contracts/world.ts';
import { CRAFT_BLUEPRINTS } from '../data/craft.ts';
import { LAUNCH_SITES, US1976_STANDARD_LAYERS, US1976_UPPER_KNOTS } from '../data/worlds.ts';
import { Atmosphere } from './atmosphere.ts';
import { EarthSurface, siteTransform } from './earth.ts';
import { ExhaustPlume } from './plume.ts';
import { CapePadSite, DesertRunwaySite, PAD_DECK_M } from './sites.ts';

const enuToView = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -Math.PI / 2);

// A visual-only log interpolation when the app has no synchronous atmosphere query
// (e.g. SimCore runs in a Worker). Never feeds back into flight physics.
const pressureKeys = [
  ...US1976_STANDARD_LAYERS.map(layer => [layer.baseGeopotentialM, layer.basePressurePa] as const),
  ...US1976_UPPER_KNOTS.map(knot => [knot.geometricAltM, knot.pressurePa] as const),
];

function visualPressure(altitudeM: number) {
  for (let i = 1; i < pressureKeys.length; i++) {
    const [upper, highPa] = pressureKeys[i]!;
    if (altitudeM > upper) continue;
    const [lower, lowPa] = pressureKeys[i - 1]!;
    const f = (Math.max(altitudeM, 0) - lower) / (upper - lower);
    return lowPa * (highPa / lowPa) ** f;
  }
  return 0;
}

type AtmosphereQuery = Pick<IWorldQuery, 'sampleAtmosphere'>;

export class WorldScene {
  readonly root = new Group();
  /** Parent the hardware body (+Z forward) here. The camera orbits the origin. */
  readonly craftFrame = new Group();
  readonly atmosphere: Atmosphere;
  readonly earth?: EarthSurface;
  readonly site?: CapePadSite | DesertRunwaySite;
  readonly plume?: ExhaustPlume;
  private readonly mountHeightM: number = 0;
  private readonly query?: AtmosphereQuery;

  constructor(scene: Scene, route: SceneRoute, query?: AtmosphereQuery) {
    this.query = query;
    this.root.name = 'World';
    this.craftFrame.name = 'Vessel body frame';
    this.atmosphere = new Atmosphere(route.time);
    this.root.add(this.atmosphere);
    if (route.scene === 'flight') {
      const site = LAUNCH_SITES[route.site];
      const craft = CRAFT_BLUEPRINTS[route.craft];
      const part = craft.parts.find(p => p.engine);
      if (!part?.engine) throw new Error('Missing reference engine on ' + craft.id);
      this.plume = new ExhaustPlume(part.engine);
      this.plume.position.set(...part.offsetBodyM);
      this.plume.position.z -= part.lengthM / 2;
      // SimCore uses the runway gear datum for aircraft and the pad surface for rockets.
      if (craft.initialOrientation === 'vertical-pad') {
        this.mountHeightM = (site.surfaceType === 'pad' ? PAD_DECK_M : 0) - this.plume.position.z;
      }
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
    const { rotation, position } = siteTransform(def, snapshot, this.mountHeightM);
    this.site.position.copy(position);
    this.site.quaternion.copy(rotation);
    this.site.visible = position.lengthSq() < 50000 ** 2;
    if (this.site.visible) this.site.update(snapshot, dtSec);
    this.craftFrame.quaternion.fromArray(snapshot.quatEnu).premultiply(enuToView);
    this.earth.update(snapshot, def, this.mountHeightM, position, rotation);
    this.atmosphere.update(snapshot.altitudeM);
    const pressure = this.query?.sampleAtmosphere('earth', snapshot.altitudeM).pressurePa
      ?? visualPressure(snapshot.altitudeM);
    this.plume.update(snapshot, pressure);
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

export function createWorldScene(scene: Scene, route: SceneRoute, query?: AtmosphereQuery) {
  return new WorldScene(scene, route, query);
}
