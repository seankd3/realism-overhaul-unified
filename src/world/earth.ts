import {
  BufferGeometry, Float32BufferAttribute, Mesh, MeshBasicNodeMaterial,
  Quaternion, Vector3,
} from 'three/webgpu';
import {
  asin, atan, attribute, cameraFar, cameraPosition, cameraProjectionMatrix, cameraViewMatrix,
  cos, fwidth, mix, modelWorldMatrix, mx_noise_float, positionGeometry,
  sin, smoothstep, uniform, varying, vec2, vec3, vec4,
} from 'three/tsl';
import type { SimSnapshot } from '../contracts/sim.ts';
import type { LaunchSiteDef } from '../contracts/world.ts';
import { earthTerrain, TERRAIN_SHADING } from '../data/terrain.ts';
import { EARTH_BODY } from '../data/worlds.ts';

const R = EARTH_BODY.radiusM;
const RAD = Math.PI / 180;

/** Reconstructs spherical geodetic (lat, lon) in radians from unit-sphere site offset (east, sag, -north). */
export function siteOffsetToLatLon(site: LaunchSiteDef, siteX: number, siteY: number, siteZ: number) {
  const phi = site.latDeg * RAD;
  const lambda = site.lonDeg * RAD;
  const len = Math.hypot(siteX, 1 + siteY, -siteZ) || 1;
  const east = siteX / len;
  const up = (1 + siteY) / len;
  const north = -siteZ / len;
  const lat = Math.asin(Math.max(-1, Math.min(1, north * Math.cos(phi) + up * Math.sin(phi))));
  const lon = lambda + Math.atan2(east, up * Math.cos(phi) - north * Math.sin(phi));
  return { lat, lon };
}

/** Canonical per-fragment macro coastline signed field (<0 land, >0 ocean) matching earthTerrain. */
export function macroCoastM(latRad: number, lonRad: number): number {
  return -TERRAIN_SHADING.macroAmpM
    * Math.sin(latRad * TERRAIN_SHADING.macroFreq)
    * Math.cos(lonRad * TERRAIN_SHADING.macroFreq);
}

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
    const sitePos = varying(positionGeometry);
    const sightline = varying(ray);
    const viewer = sightline.negate().normalize();
    const normal = varying(modelWorldMatrix.mul(vec4(radial, 0)).xyz).normalize();
    const distance = sightline.length();
    const eastM = sitePos.x.mul(R);
    const northM = sitePos.z.negate().mul(R);
    const range = vec2(eastM, northM).length();
    const fade = smoothstep(TERRAIN_SHADING.siteFadeStartM, TERRAIN_SHADING.siteFadeEndM, range);
    const phi = site.latDeg * RAD;
    const lambda = site.lonDeg * RAD;
    const sinPhi = Math.sin(phi);
    const cosPhi = Math.cos(phi);
    const sphereDir = vec3(sitePos.x, sitePos.y.add(1), sitePos.z.negate()).normalize();
    const lat = asin(sphereDir.z.mul(cosPhi).add(sphereDir.y.mul(sinPhi)).clamp(-1, 1));
    const lon = atan(sphereDir.x, sphereDir.y.mul(cosPhi).sub(sphereDir.z.mul(sinPhi))).add(lambda);
    const coastMacro = sin(lat.mul(TERRAIN_SHADING.macroFreq))
      .mul(cos(lon.mul(TERRAIN_SHADING.macroFreq)))
      .mul(-TERRAIN_SHADING.macroAmpM);
    const octaves = mx_noise_float(p.mul(0.000016)).mul(0.42)
      .add(mx_noise_float(p.mul(0.00007)).mul(0.28))
      .add(mx_noise_float(p.mul(0.00031)).mul(0.18))
      .add(mx_noise_float(p.mul(0.0014)).mul(0.08));
    const grain = mx_noise_float(p.mul(0.018)).mul(0.09)
      .add(mx_noise_float(p.mul(1.15)).mul(0.038).mul(smoothstep(30, 180, distance).oneMinus()));
    const texture = octaves.add(grain).add(0.5).saturate();
    const sunDot = normal.dot(sun).max(0);
    const diffuse = sunDot.mul(0.9).add(twilight ? 0.18 : 0.48);
    const lighting = vec3(twilight ? 1.2 : 1, twilight ? 0.78 : 0.96, twilight ? 0.72 : 0.88).mul(diffuse);

    const coastSite = eastM.sub(TERRAIN_SHADING.capeShoreOffsetM)
      .add(sin(northM.mul(TERRAIN_SHADING.capeShoreFreq)).mul(TERRAIN_SHADING.capeShoreAmpM));
    const coast = desert ? coastMacro : mix(coastSite, coastMacro, fade);
    const coastDepth = coast.mul(mix(1, 80, fade));
    const aa = fwidth(coast).mul(1.35).max(mix(2.4, 0.25, fade));
    const grass = mix(vec3(0.038, 0.082, 0.03), vec3(0.3, 0.35, 0.12), texture);
    const scrub = mix(grass, vec3(0.18, 0.24, 0.09), mx_noise_float(p.mul(0.0009)).mul(0.5).add(0.5));
    const marsh = smoothstep(0.62, 0.76, texture).mul(smoothstep(120, 500, p.length()));
    const flats = mix(scrub, vec3(0.05, 0.16, 0.14), marsh);
    const dune = mx_noise_float(vec2(eastM.mul(0.0042), northM.mul(0.0031))).mul(0.5).add(0.5);
    const sand = mix(vec3(0.72, 0.6, 0.38), vec3(0.86, 0.76, 0.54), dune);
    const beachMask = smoothstep(aa.mul(-18).sub(160), aa.mul(-2).sub(18), coastDepth)
      .mul(smoothstep(aa.mul(2).add(22), aa.negate().sub(4), coastDepth));
    const wet = mix(sand, vec3(0.52, 0.44, 0.3), smoothstep(-70, -8, coastDepth));
    const shore = mix(flats, wet, beachMask.max(smoothstep(-150, -28, coastDepth).mul(smoothstep(18, -6, coastDepth))));
    const shelf = mix(vec3(0.05, 0.42, 0.4), vec3(0.02, 0.28, 0.34), smoothstep(0, 2200, coastDepth));
    const deep = mix(shelf, vec3(0.006, 0.045, 0.12), smoothstep(1800, 16000, coastDepth));
    const water = mix(deep, vec3(0.01, 0.09, 0.16), mx_noise_float(p.mul(0.000045)).mul(0.5).add(0.5).mul(0.35));
    const chop = mx_noise_float(p.mul(vec2(0.018, 0.064)).add(this.clock.mul(0.22)));
    const swell = mx_noise_float(p.mul(vec2(0.004, 0.011)).add(this.clock.mul(0.07)));
    const halfVector = sun.add(viewer).normalize();
    const nDotH = normal.dot(halfVector).max(0);
    const sunGate = smoothstep(0, 0.14, sunDot);
    const glint = nDotH.pow(320).mul(chop.add(0.75).max(0)).mul(3.8).add(nDotH.pow(42).mul(0.38)).mul(sunGate);
    const fresnel = viewer.dot(normal).max(0).oneMinus().pow(4).mul(0.22).mul(sunGate);
    const foam = smoothstep(aa.mul(3).add(28), aa.negate(), coastDepth.abs()).mul(chop.mul(0.25).add(0.55))
      .mul(fade.mul(0.85).oneMinus());
    const glintTint = twilight ? vec3(1, 0.62, 0.32) : vec3(1, 0.9, 0.72);
    const fresnelTint = twilight ? vec3(0.88, 0.48, 0.34) : vec3(0.42, 0.68, 0.95);
    const ocean = water.mul(lighting).mul(swell.mul(0.06).add(0.97))
      .add(glintTint.mul(glint))
      .add(fresnelTint.mul(fresnel))
      .add(vec3(0.72, 0.84, 0.8).mul(foam).mul(0.35));
    const coastalAlbedo = mix(shore.mul(lighting), ocean, smoothstep(aa.negate(), aa, coast));
    let albedo = coastalAlbedo;
    if (desert) {
      const ridge = sin(eastM.div(TERRAIN_SHADING.desertRidgeFreqX).add(cos(northM.div(TERRAIN_SHADING.desertRidgeFreqY))))
        .mul(cos(northM.div(TERRAIN_SHADING.desertRidgeFreqZ))).abs()
        .add(sin(eastM.div(TERRAIN_SHADING.desertRidgeFineX).sub(northM.div(TERRAIN_SHADING.desertRidgeFineY))).abs().mul(0.28));
      const salt = mix(vec3(0.46, 0.32, 0.21), vec3(0.89, 0.77, 0.58), texture);
      const facets = sightline.dFdx().cross(sightline.dFdy()).normalize();
      const ridgeLight = facets.dot(sun).abs().mul(0.65).add(0.42);
      const rock = mix(vec3(0.16, 0.072, 0.047), vec3(0.52, 0.3, 0.17), texture.mul(0.7).add(ridge.mul(0.3))).mul(ridgeLight);
      const desertAlbedo = mix(salt, rock, smoothstep(4600, 9200, range.add(octaves.mul(3500)))).mul(lighting);
      albedo = mix(desertAlbedo, coastalAlbedo, fade);
    }
    // Drifting multi-octave orbital cloud deck (masked strictly zero within 6 km for clear approaches).
    const drift = this.clock.mul(0.00018);
    const warp = mx_noise_float(vec2(lon.mul(9.5).add(drift.mul(0.6)), lat.mul(11.5))).mul(0.85);
    const cUv = vec2(lon.mul(15).add(drift).add(warp), lat.mul(22).add(warp.mul(0.65)));
    const cNoise = mx_noise_float(cUv).mul(0.5)
      .add(mx_noise_float(cUv.mul(2.15).add(vec2(3.7, 1.9))).mul(0.28))
      .add(mx_noise_float(cUv.mul(4.6).add(vec2(8.1, -4.3))).mul(0.15))
      .add(mx_noise_float(cUv.mul(9.8).add(vec2(-2.4, 6.2))).mul(0.07))
      .add(0.5);
    const cloudMask = smoothstep(6000, 28000, distance)
      .mul(smoothstep(4000, 35000, this.altitude).mul(0.65).add(0.35));
    const cloudAlpha = smoothstep(0.48, 0.78, cNoise).mul(cloudMask).mul(0.78);
    const cloudLit = sunDot.mul(0.72).add(0.34).saturate();
    const cloudColor = twilight
      ? mix(vec3(0.42, 0.26, 0.34), vec3(1, 0.68, 0.48), cloudLit)
      : mix(vec3(0.54, 0.62, 0.74), vec3(0.97, 0.98, 1), cloudLit);
    const surfaceColor = mix(albedo, cloudColor, cloudAlpha);

    const haze = twilight ? vec3(0.81, 0.35, 0.17) : vec3(0.58, 0.72, 0.84);
    const air = this.altitude.max(0).div(-16000).exp();
    const fog = distance.div(desert ? -28000 : -44000).exp().oneMinus().mul(air);
    const fogged = mix(surfaceColor, haze, fog);
    const ndotv = viewer.dot(normal).max(0);
    const sunScatter = smoothstep(-0.15, 0.45, normal.dot(sun)).mul(0.65).add(0.35);
    const limbBroad = smoothstep(0, 0.42, ndotv).oneMinus().pow(2.2).mul(air.oneMinus());
    const limbSharp = smoothstep(0, 0.16, ndotv).oneMinus().pow(3.0).mul(air.oneMinus());
    const limbBase = twilight ? vec3(0.24, 0.34, 0.72) : vec3(0.1, 0.36, 0.86);
    const limbEdge = twilight ? vec3(0.92, 0.48, 0.34) : vec3(0.46, 0.8, 1);
    const finalCol = mix(fogged, limbBase, limbBroad.mul(0.74).mul(sunScatter))
      .add(limbEdge.mul(limbSharp).mul(0.58).mul(sunScatter));
    material.fragmentNode = vec4(finalCol, 1);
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
