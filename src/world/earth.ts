import {
  BufferGeometry, Float32BufferAttribute, Matrix3, Matrix4, Mesh, MeshBasicNodeMaterial,
  Quaternion, Vector3,
} from 'three/webgpu';
import {
  cameraFar, cameraPosition, mix, mx_noise_float, positionGeometry, smoothstep, uniform,
  varying, vec2, vec3, vec4,
} from 'three/tsl';
import type { SimSnapshot } from '../contracts/sim.ts';
import type { LaunchSiteDef } from '../contracts/world.ts';
import { EARTH_BODY } from '../data/worlds.ts';

const R = EARTH_BODY.radiusM;
const RAD = Math.PI / 180;

// ENU -> Three: east +X, up +Y, north -Z. Subtract in doubles BEFORE packing for the GPU.
export function relativePosition(point: ArrayLike<number>, origin: ArrayLike<number>, out = new Vector3()) {
  return out.set(point[0]! - origin[0]!, point[2]! - origin[2]!, origin[1]! - point[1]!);
}

// posLocalEnuM uses launch-site axes. Attitude uses the tangent frame at the vehicle.
// Rotate both the site offset and its local geometry into that moving frame.
export function siteTransform(site: LaunchSiteDef, snap: SimSnapshot, mountHeightM: number) {
  const eastAxis = new Vector3(1, 0, 0);
  const northAxis = new Vector3(0, 0, -1);
  const rotation = new Quaternion().setFromAxisAngle(eastAxis, snap.latRad)
    .multiply(new Quaternion().setFromAxisAngle(northAxis, site.lonDeg * RAD - snap.lonRad))
    .multiply(new Quaternion().setFromAxisAngle(eastAxis, -site.latDeg * RAD));
  const position = relativePosition([0, 0, 0], snap.posLocalEnuM).applyQuaternion(rotation);
  position.y -= mountHeightM;
  return { rotation, position };
}

// Continuous radial LOD. The shared edge of each pair of rings has identical indices.
// Store offsets from the subsatellite point in units of R, never Earth-centered metres.
// 1 - cos(a) loses the curvature near the pad, so use 2 sin²(a/2).
function horizonGeometry() {
  const sectors = 192;
  const points = [0, 0, 0];
  const indices: number[] = [];
  let start = 1;
  for (let arc = 0.5; ; arc *= 1.065) {
    const angle = Math.min(arc / R, Math.PI / 2);
    const radius = Math.sin(angle);
    const sag = -2 * Math.sin(angle / 2) ** 2;
    for (let i = 0; i < sectors; i++) {
      const theta = 2 * Math.PI * i / sectors;
      points.push(radius * Math.cos(theta), sag, -radius * Math.sin(theta));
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
  geometry.setIndex(indices);
  return geometry;
}

export class EarthSurface {
  readonly mesh: Mesh<BufferGeometry, MeshBasicNodeMaterial>;
  private readonly altitude = uniform(0);
  private readonly localElevation = uniform(0);
  private readonly vehicleInSite = uniform(new Vector3());
  private readonly toSite = uniform(new Matrix3());
  private readonly clock = uniform(0);

  constructor(site: LaunchSiteDef, sunDirection: Vector3, twilight: boolean) {
    const material = new MeshBasicNodeMaterial();
    const desert = site.id === 'desert';
    const sun = uniform(sunDirection.clone().normalize());
    const radial = positionGeometry.add(vec3(0, 1, 0));
    const ground = positionGeometry.mul(R + site.elevationM).sub(vec3(0, this.altitude, 0));
    const local = this.toSite.mul(ground).add(this.vehicleInSite).xz;
    const range = local.length();
    // A flat launch apron blends into Mojave folds or dunes, then mean sea level.
    const basin = smoothstep(6500, 13000, range).mul(smoothstep(24000, 85000, range).oneMinus());
    const folds = mx_noise_float(local.mul(0.00023)).abs()
      .add(mx_noise_float(local.mul(0.00076)).abs().mul(0.55));
    const shore = smoothstep(2650, 3050, local.x);
    const distantRelief = desert
      ? basin.mul(folds.mul(1550).add(340)).sub(smoothstep(65000, 120000, range).mul(site.elevationM))
      : smoothstep(2500, 3000, range).mul(folds.mul(7).mul(shore.oneMinus()).sub(site.elevationM));
    // SimCore owns contact height, including off-runway landings. Keep scenic ridges
    // outside the approach zone and blend to the actual terrain beneath the aircraft.
    const distanceFromCraft = positionGeometry.xz.length().mul(R);
    const relief = mix(this.localElevation, distantRelief, smoothstep(700, 4500, distanceFromCraft));
    const surface = ground.add(radial.mul(relief));
    // Keep the actual angular extent even for chase cameras with short far planes.
    const ray = surface.sub(cameraPosition);
    const scale = cameraFar.mul(0.94).div(ray.length().max(0.001)).min(1);
    material.positionNode = cameraPosition.add(ray.mul(scale));

    const p = varying(local);
    const sightline = varying(ray);
    const viewer = sightline.negate().normalize();
    const normal = varying(radial).normalize();
    const distance = sightline.length();
    const macro = mx_noise_float(p.mul(0.000016)).mul(0.55).add(mx_noise_float(p.mul(0.00017)).mul(0.3));
    const groundDetail = mx_noise_float(p.mul(0.018)).mul(0.1)
      .add(mx_noise_float(p.mul(1.2)).mul(0.042).mul(smoothstep(30, 180, distance).oneMinus()));
    const texture = macro.add(groundDetail).add(0.5).saturate();
    const diffuse = normal.dot(sun).max(0).mul(0.9).add(twilight ? 0.18 : 0.48);
    const lighting = vec3(twilight ? 1.2 : 1, twilight ? 0.78 : 0.96, twilight ? 0.72 : 0.88).mul(diffuse);
    let albedo;
    if (desert) {
      const salt = mix(vec3(0.46, 0.32, 0.21), vec3(0.89, 0.77, 0.58), texture);
      const facets = sightline.dFdx().cross(sightline.dFdy()).normalize();
      const ridgeLight = facets.dot(sun).abs().mul(0.65).add(0.42);
      const rock = mix(vec3(0.16, 0.072, 0.047), vec3(0.49, 0.28, 0.16), texture).mul(ridgeLight);
      albedo = mix(salt, rock, smoothstep(4600, 9200, p.length().add(macro.mul(3500)))).mul(lighting);
    } else {
      const coast = p.x.sub(2940).add(macro.mul(p.length().mul(0.13).min(60000)));
      const grass = mix(vec3(0.044, 0.087, 0.035), vec3(0.29, 0.34, 0.12), texture);
      const marsh = smoothstep(0.64, 0.74, texture).mul(smoothstep(120, 500, p.length()));
      const flats = mix(grass, vec3(0.044, 0.15, 0.14), marsh);
      const beach = mix(flats, vec3(0.78, 0.65, 0.42), smoothstep(-140, -20, coast));
      const water = mix(vec3(0.017, 0.27, 0.29), vec3(0.004, 0.051, 0.115), smoothstep(0, 17000, coast));
      const chop = mx_noise_float(p.mul(vec2(0.018, 0.064)).add(this.clock.mul(0.22)));
      const halfVector = sun.add(viewer).normalize();
      const sparkle = normal.dot(halfVector).max(0).pow(240).mul(chop.add(0.65).max(0)).mul(3);
      const ocean = water.mul(lighting).add(vec3(1, 0.79, 0.48).mul(sparkle));
      albedo = mix(beach.mul(lighting), ocean, smoothstep(-10, 14, coast));
    }
    const haze = twilight ? vec3(0.81, 0.35, 0.17) : vec3(0.58, 0.72, 0.84);
    const air = this.altitude.max(0).div(-16000).exp();
    const fog = distance.div(desert ? -28000 : -44000).exp().oneMinus().mul(air);
    const limb = smoothstep(0, 0.22, viewer.dot(normal)).oneMinus().mul(air.oneMinus());
    material.fragmentNode = vec4(mix(mix(albedo, haze, fog), vec3(0.12, 0.37, 0.78), limb.mul(0.72)), 1);
    this.mesh = new Mesh(horizonGeometry(), material);
    this.mesh.name = 'Earth • continuous horizon rings';
    this.mesh.frustumCulled = false;
  }

  update(snapshot: SimSnapshot, site: LaunchSiteDef, mountHeightM: number, sitePosition: Vector3, rotation: Quaternion) {
    const altitudeAboveSiteM = snapshot.altitudeM - site.elevationM;
    this.altitude.value = altitudeAboveSiteM + mountHeightM;
    this.localElevation.value = altitudeAboveSiteM - snapshot.aglM;
    const inverse = rotation.clone().invert();
    this.toSite.value.setFromMatrix4(new Matrix4().makeRotationFromQuaternion(inverse));
    this.vehicleInSite.value.copy(sitePosition).negate().applyQuaternion(inverse);
    this.clock.value = snapshot.simTimeSec;
  }
}
