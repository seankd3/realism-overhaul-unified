import {
  BackSide, DirectionalLight, Group, HemisphereLight, MathUtils, Mesh,
  MeshBasicNodeMaterial, SphereGeometry, Vector3,
} from 'three/webgpu';
import {
  cameraFar, cameraPosition, float, mix, mx_cell_noise_float, positionGeometry,
  positionWorld, smoothstep, uniform, vec3, vec4,
} from 'three/tsl';
import type { TimeOfDay } from '../contracts/scenes.ts';
import { EARTH_BODY } from '../data/worlds.ts';

export function sunDirection(time: TimeOfDay) {
  const elevation = MathUtils.degToRad(time === 'day' ? 39 : 3);
  const azimuth = MathUtils.degToRad(time === 'day' ? 132 : 106);
  return new Vector3(Math.sin(azimuth) * Math.cos(elevation), Math.sin(elevation),
    -Math.cos(azimuth) * Math.cos(elevation));
}

export function atmosphereAt(altitudeM: number) {
  const h = Math.max(0, altitudeM);
  const r = EARTH_BODY.radiusM;
  return {
    rayleigh: Math.exp(-h / 8500),
    mie: Math.exp(-h / 1500),
    stars: MathUtils.smoothstep(h, 35000, 82000),
    // Sine of the elevation of the tangent ray. Stable for h << R.
    horizonY: -Math.sqrt(h * (2 * r + h)) / (r + h),
    limbWidth: Math.sqrt((2 * 8500) / r + 2 * h / r) - Math.sqrt(2 * h / r),
  };
}

export class Atmosphere extends Group {
  readonly sun: DirectionalLight;
  readonly ambient: HemisphereLight;
  private readonly skyIntensity: number;
  private readonly rayleigh = uniform(1);
  private readonly mie = uniform(1);
  private readonly stars = uniform(0);
  private readonly horizon = uniform(0);
  private readonly limbWidth = uniform(atmosphereAt(0).limbWidth);

  constructor(time: TimeOfDay) {
    super();
    this.name = 'Atmosphere';
    const dusk = time === 'twilight';
    const direction = sunDirection(time);
    this.sun = new DirectionalLight(dusk ? 0xffb474 : 0xfff2d6, dusk ? 2.1 : 3.45);
    this.sun.position.copy(direction).multiplyScalar(65);
    this.sun.castShadow = true;
    Object.assign(this.sun.shadow.camera, { left: -24, right: 24, bottom: -24, top: 24, near: 1, far: 125 });
    this.sun.shadow.camera.updateProjectionMatrix();
    this.sun.shadow.mapSize.set(1024, 1024);
    this.sun.shadow.normalBias = 0.025;
    this.skyIntensity = dusk ? 0.54 : 1;
    this.ambient = new HemisphereLight(dusk ? 0x9caee5 : 0xc8e1ff, 0xb69b80, 1.6);
    this.add(this.sun, this.ambient);

    const material = new MeshBasicNodeMaterial({ side: BackSide, depthTest: false, depthWrite: false });
    material.positionNode = cameraPosition.add(positionGeometry.mul(cameraFar.mul(0.7)));
    const view = positionWorld.sub(cameraPosition).normalize();
    const mu = view.dot(uniform(direction)).clamp(-1, 1);
    const elevation = view.y.sub(this.horizon).max(0);
    // Single-scattering approximation: wavelength-dependent optical depth,
    // Rayleigh phase and a forward Henyey-Greenstein aerosol lobe.
    const airMass = elevation.mul(elevation).add(0.0025).sqrt().reciprocal();
    const phaseR = mu.mul(mu).add(1).mul(0.75);
    const g = 0.78;
    const phaseM = float(1 - g * g).div(float(1 + g * g).sub(mu.mul(2 * g)).pow(1.5));
    const scatter = vec3(0.055, 0.135, 0.315).mul(this.rayleigh).mul(airMass).negate().exp().oneMinus();
    const blue = scatter.mul(phaseR).mul(dusk ? vec3(0.42, 0.44, 0.57) : vec3(1.15, 1.49, 1.95));
    const horizonTint = dusk ? vec3(1.46, 0.49, 0.125) : vec3(0.78, 0.88, 1.1);
    const haze = elevation.mul(dusk ? -6 : -9).exp().mul(this.rayleigh);
    const sky = mix(blue, horizonTint, haze);
    const sunColor = dusk ? vec3(1, 0.49, 0.17) : vec3(1, 0.89, 0.69);
    const aureole = phaseM.mul(this.mie.mul(0.039).add(this.rayleigh.mul(0.012)));
    const disc = smoothstep(Math.cos(0.006), Math.cos(0.004), mu).mul(14);
    const limb = elevation.div(this.limbWidth).negate().exp().mul(this.rayleigh.oneMinus());
    const rim = vec3(0.075, 0.43, 1.45).mul(limb).add(vec3(0.56, 0.63, 0.72).mul(limb.pow(4)));

    // A direction-space lattice keeps stars fixed as the camera orbits, without UV poles.
    const cells = view.mul(215);
    const magnitude = smoothstep(0.965, 1, mx_cell_noise_float(cells));
    const pin = smoothstep(0.03, 0.26, cells.fract().sub(0.5).length()).oneMinus();
    const space = vec3(0.00045, 0.00072, 0.0022).add(vec3(0.76, 0.87, 1).mul(pin).mul(magnitude).mul(this.stars));
    material.fragmentNode = vec4(space.add(sky).add(rim).add(sunColor.mul(disc.add(aureole))), 1);

    const dome = new Mesh(new SphereGeometry(1, 32, 20), material);
    dome.name = 'Sky • Rayleigh / Mie';
    dome.renderOrder = -10000;
    dome.frustumCulled = false;
    this.add(dome);
    this.update(0);
  }

  update(altitudeM: number) {
    const a = atmosphereAt(altitudeM);
    this.rayleigh.value = a.rayleigh;
    this.mie.value = a.mie;
    this.stars.value = a.stars;
    this.horizon.value = a.horizonY;
    this.limbWidth.value = a.limbWidth;
    this.ambient.intensity = (0.38 + 1.24 * a.rayleigh) * this.skyIntensity;
  }
}
