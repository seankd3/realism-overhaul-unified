import {
  BufferGeometry, Float32BufferAttribute, Mesh, MeshBasicNodeMaterial,
  Quaternion, Vector3,
} from 'three/webgpu';
import {
  asin, atan, attribute, cameraFar, cameraPosition, cameraProjectionMatrix, cameraViewMatrix,
  clamp, cos, float, fwidth, mix, modelWorldMatrix, mx_noise_float, positionGeometry,
  sin, smoothstep, uniform, varying, vec2, vec3, vec4,
} from 'three/tsl';
import type { SimSnapshot } from '../contracts/sim.ts';
import type { LaunchSiteDef } from '../contracts/world.ts';
import { earthTerrain } from '../data/terrain.ts';
import { EARTH_BODY } from '../data/worlds.ts';

const R = EARTH_BODY.radiusM;
const RAD = Math.PI / 180;

// ENU -> Three: east +X, up +Y, north -Z. Subtract in doubles BEFORE packing for the GPU.
export function relativePosition(point: ArrayLike<number>, origin: ArrayLike<number>, out = new Vector3()) {
  return out.set(point[0]! - origin[0]!, point[2]! - origin[2]!, origin[1]! - point[1]!);
}

// positionSiteEnuM uses launch-site axes. Attitude uses the tangent frame at the vehicle.
// Rotate both the site offset and its local geometry into that moving frame.
export function siteTransform(site: LaunchSiteDef, snap: SimSnapshot) {
  const eastAxis = new Vector3(1, 0, 0);
  const northAxis = new Vector3(0, 0, -1);
  const rotation = new Quaternion().setFromAxisAngle(eastAxis, snap.latRad)
    .multiply(new Quaternion().setFromAxisAngle(northAxis, site.lonDeg * RAD - snap.lonRad))
    .multiply(new Quaternion().setFromAxisAngle(eastAxis, -site.latDeg * RAD));
  const position = relativePosition([0, 0, 0], snap.positionSiteEnuM).applyQuaternion(rotation);
  return { rotation, position };
}

// Continuous radial LOD. The shared edge of each pair of rings has identical indices.
// Store offsets from the launch site in units of R, never Earth-centered metres.
// 1 - cos(a) loses the curvature near the pad, so use 2 sin²(a/2).
function horizonGeometry(site: LaunchSiteDef) {
  const phi = site.latDeg * RAD, lambda = site.lonDeg * RAD;
  const terrain: number[] = [];
  function sample(east: number, north: number, up: number) {
    const lat = Math.asin(Math.min(1, Math.max(-1, north * Math.cos(phi) + up * Math.sin(phi))));
    const lon = lambda + Math.atan2(east, up * Math.cos(phi) - north * Math.sin(phi));
    const ground = earthTerrain(lat, lon);
    terrain.push(ground.elevationM - site.elevationM, ground.coastM ?? (ground.elevationM ? -1000 : 1000));
  }
  sample(0, 0, 1);
  function nextRing(arc: number) {
    // Keep a regular kilometre grid across the approach and first mountain belt.
    const boundary = arc < 24000 ? (Math.floor(arc / 1000) + 1) * 1000 : Infinity;
    return Math.min(arc * 1.065, boundary);
  }
  const sectors = 192;
  const points = [0, 0, 0];
  const indices: number[] = [];
  let start = 1;
  for (let arc = 0.5; ; arc = nextRing(arc)) {
    const angle = Math.min(arc / R, Math.PI / 2);
    const radius = Math.sin(angle);
    const sag = -2 * Math.sin(angle / 2) ** 2;
    for (let i = 0; i < sectors; i++) {
      const theta = 2 * Math.PI * i / sectors;
      points.push(radius * Math.cos(theta), sag, -radius * Math.sin(theta));
      sample(radius * Math.cos(theta), radius * Math.sin(theta), 1 + sag);
      const a = start + i;
      const b = start + (i + 1) % sectors;
      if (start === 1) indices.push(0, a, b);
      else indices.push(a - sectors, a, b, a - sectors, b, b - sectors);
    }
    if (angle === Math.PI / 2) break;
    start += sectors;
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(points, 3));
  geometry.setAttribute('terrain', new Float32BufferAttribute(terrain, 2));
  geometry.setIndex(indices);
  return geometry;
}

export class EarthSurface {
  readonly mesh: Mesh<BufferGeometry, MeshBasicNodeMaterial>;
  private readonly altitude = uniform(0);
  private readonly clock = uniform(0);

  constructor(site: LaunchSiteDef, sunDirection: Vector3, twilight: boolean) {
    const material = new MeshBasicNodeMaterial();
    const desert = site.id === 'desert';
    const sun = uniform(sunDirection.clone().normalize());
    const phi = site.latDeg * RAD, lambda = site.lonDeg * RAD;
    const radial = positionGeometry.add(vec3(0, 1, 0));
    const terrain = attribute('terrain', 'vec2');
    const ground = positionGeometry.mul(R + site.elevationM).add(radial.mul(terrain.x));
    const local = ground.xz;
    const surface = modelWorldMatrix.mul(vec4(ground, 1)).xyz;
    // Keep the actual angular extent even for chase cameras with short far planes.
    const ray = surface.sub(cameraPosition);
    const scale = cameraFar.mul(0.94).div(ray.length().max(0.001)).min(1);
    const point = cameraPosition.add(ray.mul(scale));
    material.vertexNode = cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(point, 1));

    const p = varying(local);
    const n = varying(radial).normalize();
    const sightline = varying(ray);
    const viewer = sightline.negate().normalize();
    const normal = varying(modelWorldMatrix.mul(vec4(radial, 0)).xyz).normalize();
    const distance = sightline.length();
    const lat = asin(clamp(n.y.mul(Math.sin(phi)).sub(n.z.mul(Math.cos(phi))), -1, 1));
    const lon = float(lambda).add(atan(n.x, n.y.mul(Math.cos(phi)).add(n.z.mul(Math.sin(phi)))));
    const dl = lon.sub(lambda);
    const eastM = float(R).mul(cos(lat)).mul(sin(dl));
    const northM = float(R).mul(sin(lat).mul(Math.cos(phi)).sub(cos(lat).mul(Math.sin(phi)).mul(cos(dl))));
    const range = vec2(eastM, northM).length();
    const macroGeo = sin(lat.mul(18)).mul(cos(lon.mul(18))).mul(200);
    const fade = smoothstep(80000, 120000, range);
    const siteMask = smoothstep(120000, 88000, range);
    const octaves = mx_noise_float(p.mul(0.000016)).mul(0.42)
      .add(mx_noise_float(p.mul(0.00007)).mul(0.28))
      .add(mx_noise_float(p.mul(0.00031)).mul(0.18))
      .add(mx_noise_float(p.mul(0.0014)).mul(0.08));
    const grain = mx_noise_float(p.mul(0.018)).mul(0.09)
      .add(mx_noise_float(p.mul(1.15)).mul(0.038).mul(smoothstep(30, 180, distance).oneMinus()));
    const texture = octaves.add(grain).add(0.5).saturate();
    const diffuse = normal.dot(sun).max(0).mul(0.9).add(twilight ? 0.18 : 0.48);
    const lighting = vec3(twilight ? 1.2 : 1, twilight ? 0.78 : 0.96, twilight ? 0.72 : 0.88).mul(diffuse);
    let albedo;
    if (desert) {
      const ridge = sin(eastM.div(3100).add(cos(northM.div(1800)))).mul(cos(northM.div(2700))).abs()
        .add(sin(eastM.div(750).sub(northM.div(1200))).abs().mul(0.28));
      const salt = mix(vec3(0.46, 0.32, 0.21), vec3(0.89, 0.77, 0.58), texture);
      const facets = sightline.dFdx().cross(sightline.dFdy()).normalize();
      const ridgeLight = facets.dot(sun).abs().mul(0.65).add(0.42);
      const rock = mix(vec3(0.16, 0.072, 0.047), vec3(0.52, 0.3, 0.17), texture.mul(0.7).add(ridge.mul(0.3))).mul(ridgeLight);
      albedo = mix(salt, rock, smoothstep(4600, 9200, range.add(octaves.mul(3500)))).mul(lighting);
    } else {
      const coastRaw = eastM.sub(2940).add(sin(northM.div(1150)).mul(160));
      const coastSite = coastRaw.mul(fade.oneMinus()).sub(macroGeo.mul(fade));
      const coastFar = mix(float(1000), float(-1000), smoothstep(-0.02, 0.02, macroGeo));
      const coast = mix(coastFar, coastSite, siteMask);
      const aa = fwidth(coast).mul(1.35).max(2.4);
      const grass = mix(vec3(0.038, 0.082, 0.03), vec3(0.3, 0.35, 0.12), texture);
      const scrub = mix(grass, vec3(0.18, 0.24, 0.09), mx_noise_float(p.mul(0.0009)).mul(0.5).add(0.5));
      const marsh = smoothstep(0.62, 0.76, texture).mul(smoothstep(120, 500, p.length()));
      const flats = mix(scrub, vec3(0.05, 0.16, 0.14), marsh);
      const dune = mx_noise_float(vec2(eastM.mul(0.0042), northM.mul(0.0031))).mul(0.5).add(0.5);
      const sand = mix(vec3(0.72, 0.6, 0.38), vec3(0.86, 0.76, 0.54), dune);
      const beachMask = smoothstep(aa.mul(-18).sub(160), aa.mul(-2).sub(18), coast)
        .mul(smoothstep(aa.mul(2).add(22), aa.negate().sub(4), coast));
      const wet = mix(sand, vec3(0.52, 0.44, 0.3), smoothstep(-70, -8, coast));
      const shore = mix(flats, wet, beachMask.max(smoothstep(-150, -28, coast).mul(smoothstep(18, -6, coast))));
      const shelf = mix(vec3(0.05, 0.42, 0.4), vec3(0.02, 0.28, 0.34), smoothstep(0, 2200, coast));
      const deep = mix(shelf, vec3(0.006, 0.045, 0.12), smoothstep(1800, 16000, coast));
      const water = mix(deep, vec3(0.01, 0.09, 0.16), mx_noise_float(p.mul(0.000045)).mul(0.5).add(0.5).mul(0.35));
      const chop = mx_noise_float(p.mul(vec2(0.018, 0.064)).add(this.clock.mul(0.22)));
      const swell = mx_noise_float(p.mul(vec2(0.004, 0.011)).add(this.clock.mul(0.07)));
      const halfVector = sun.add(viewer).normalize();
      const sparkle = normal.dot(halfVector).max(0).pow(240).mul(chop.add(0.65).max(0)).mul(3);
      const foam = smoothstep(aa.mul(3).add(28), aa.negate(), coast.abs()).mul(chop.mul(0.25).add(0.55));
      const ocean = water.mul(lighting).mul(swell.mul(0.06).add(0.97)).add(vec3(1, 0.79, 0.48).mul(sparkle))
        .add(vec3(0.72, 0.84, 0.8).mul(foam).mul(0.35));
      albedo = mix(shore.mul(lighting), ocean, smoothstep(aa.negate(), aa, coast));
    }
    const haze = twilight ? vec3(0.81, 0.35, 0.17) : vec3(0.58, 0.72, 0.84);
    const air = this.altitude.max(0).div(-16000).exp();
    const fog = distance.div(desert ? -28000 : -44000).exp().oneMinus().mul(air);
    const limb = smoothstep(0, 0.22, viewer.dot(normal)).oneMinus().mul(air.oneMinus());
    material.fragmentNode = vec4(mix(mix(albedo, haze, fog), vec3(0.12, 0.37, 0.78), limb.mul(0.72)), 1);
    this.mesh = new Mesh(horizonGeometry(site), material);
    this.mesh.name = 'Earth • continuous horizon rings';
    this.mesh.frustumCulled = false;
  }

  update(snapshot: SimSnapshot, site: LaunchSiteDef, sitePosition: Vector3, rotation: Quaternion) {
    const altitudeAboveSiteM = snapshot.altitudeM - site.elevationM;
    this.altitude.value = altitudeAboveSiteM;
    this.mesh.position.copy(sitePosition);
    this.mesh.quaternion.copy(rotation);
    this.clock.value = snapshot.simTimeSec;
  }
}
