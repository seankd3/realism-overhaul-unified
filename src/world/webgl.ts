import {
  AdditiveBlending, BackSide, Color, Mesh, ShaderMaterial, Sprite, SpriteMaterial,
  type PerspectiveCamera,
} from 'three';
import type { SceneRoute, SimSnapshot, TimeOfDay } from '../contracts/index.ts';
import { EARTH_BODY, LAUNCH_SITES } from '../data/worlds.ts';
import { atmosphereAt, type Atmosphere } from './atmosphere.ts';
import type { WorldScene } from './index.ts';
import type { ExhaustPlume } from './plume.ts';

function isNodeMaterial(material: unknown): boolean {
  return typeof material === 'object' && material !== null && 'isNodeMaterial' in material
    && Boolean((material as { isNodeMaterial?: unknown }).isNodeMaterial);
}

/** Replaces the TSL sky dome on an Atmosphere with a WebGL2 ShaderMaterial. */
export function adaptAtmosphereWebGL(atmosphere: Atmosphere, time: TimeOfDay, cameraFarM: number) {
  const dusk = time === 'twilight';
  const uniforms = {
    farM: { value: cameraFarM },
    horizon: { value: 0 },
    air: { value: 1 },
    skyColor: { value: new Color(dusk ? 0x394562 : 0x448eda) },
    haze: { value: new Color(dusk ? 0xff9861 : 0xd7efff) },
  };
  const shared = `
    uniform float farM, horizon, air;
    uniform vec3 skyColor, haze;
    varying vec3 p;
  `;
  const sky = new ShaderMaterial({
    uniforms,
    side: BackSide,
    depthWrite: false,
    depthTest: false,
    vertexShader: shared + `void main(){
      p = position;
      gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * position * farM * 0.7, 1.);
    }`,
    fragmentShader: shared + `void main(){
      float h = max(0., normalize(p).y - horizon);
      vec3 c = mix(skyColor, haze, exp(-6. * h)) * air;
      c += vec3(.08,.36,1.) * exp(-h * 90.) * (1. - air);
      gl_FragColor = vec4(c, 1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
  });
  atmosphere.traverse(node => {
    if (!(node instanceof Mesh) || !isNodeMaterial(node.material)) return;
    node.material.dispose();
    node.material = sky;
  });
  return {
    setAltitude(altitudeM: number) {
      const a = atmosphereAt(altitudeM);
      uniforms.air.value = Math.sqrt(a.rayleigh);
      uniforms.horizon.value = a.horizonY;
    },
  };
}

/** Replaces the TSL raymarched plume on an ExhaustPlume with a WebGL2 ShaderMaterial. */
export function adaptPlumeWebGL(plume: ExhaustPlume, kind: 'rocket' | 'jet') {
  const uniforms = {
    clock: { value: 0 },
    flame: { value: new Color(kind === 'jet' ? 0x878aff : 0xff8337) },
  };
  const shared = `
    uniform float clock;
    uniform vec3 flame;
    varying vec3 p;
  `;
  const material = new ShaderMaterial({
    uniforms,
    blending: AdditiveBlending,
    transparent: true,
    depthWrite: false,
    vertexShader: shared + 'void main(){ p = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(p,1.); }',
    fragmentShader: shared + `void main(){
      float t = clamp(-p.z, 0., 1.);
      float width = .24 + .68 * sqrt(t);
      float glow = exp(-3. * pow(min(abs(p.x),abs(p.y)) / width, 2.));
      float pulse = .8 + .2 * sin(65. * t - clock * 24.);
      gl_FragColor = vec4(flame * 2. + vec3(.4), glow * pulse * (1. - t));
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
  });
  if (isNodeMaterial(plume.material)) {
    plume.material.dispose();
    (plume as unknown as Mesh).material = material;
  }
  return (clockSec: number) => {
    uniforms.clock.value = clockSec;
  };
}

// WebGLRenderer cannot compile TSL. Retain the PBR hardware, lights, world
// geometry and transforms, replacing only the five node-material effects.
export function enableWebGL(world: WorldScene, route: SceneRoute, camera: PerspectiveCamera) {
  const dusk = route.time === 'twilight';
  const desert = route.site === 'desert';
  const sky = adaptAtmosphereWebGL(world.atmosphere, route.time, camera.far);
  const updatePlume = world.plume
    ? adaptPlumeWebGL(world.plume, route.craft === 'xplane-0' ? 'jet' : 'rocket')
    : undefined;
  const uniforms = {
    farM: { value: camera.far },
    radius: { value: EARTH_BODY.radiusM + LAUNCH_SITES[route.site].elevationM },
    air: { value: 1 },
    haze: { value: new Color(dusk ? 0xff9861 : 0xd7efff) },
    ground: { value: new Color(desert ? 0xe2c598 : 0x678452).multiplyScalar(dusk ? 0.45 : 1) },
  };
  function shader(vertex: string, fragment: string, terrain = false) {
    const shared = `
      uniform float farM, radius, air;
      uniform vec3 haze, ground;
      varying vec3 p;
      ${terrain ? 'varying vec3 sitePoint;' : ''}
    `;
    return new ShaderMaterial({
      uniforms,
      vertexShader: (terrain ? 'attribute vec2 terrain;' : '') + shared + 'void main(){' + vertex + '}',
      fragmentShader: shared + 'void main(){' + fragment + `
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    });
  }
  const earth = shader(`
    vec3 groundPoint = position * radius + (position + vec3(0.,1.,0.)) * terrain.x;
    sitePoint = vec3(groundPoint.xz, terrain.y);
    p = (modelMatrix * vec4(groundPoint,1.)).xyz;
    vec3 ray = p - cameraPosition;
    vec3 point = cameraPosition + ray * min(1., farM * .94 / max(length(ray), .001));
    gl_Position = projectionMatrix * viewMatrix * vec4(point, 1.);
  `, `
    float d = length(p);
    float grain = .07 * sin(sitePoint.x * .23) * sin(sitePoint.y * .45) + .09 * cos(sitePoint.y * .0007);
    vec3 terrain = ground * (1. + grain);
    ${desert ? '' : 'terrain = mix(terrain, vec3(.01,.18,.27), smoothstep(-10.,14.,sitePoint.z));'}
    gl_FragColor = vec4(mix(terrain,haze,(1. - exp(-d / 26000.)) * air),1.);
  `, true);
  const runway = shader(
    'p = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(p,1.);',
    `float dash = step(abs(p.z), .28) * step(fract((p.x + 65.) / 44.), .58);
     float line = step(abs(abs(p.z) - 28.), .24);
     gl_FragColor = vec4(mix(ground * .29, vec3(.82), max(line, dash)), 1.);`,
  );
  const vapor = new SpriteMaterial({ color: 0xe8f7ff, opacity: 0.09, transparent: true, depthWrite: false });
  world.root.traverse(node => {
    if (node instanceof Sprite) node.material = vapor;
    if (!(node instanceof Mesh) || !isNodeMaterial(node.material)) return;
    node.material.dispose();
    node.material = node === world.earth?.mesh ? earth : runway;
  });
  return (snapshot: SimSnapshot | null) => {
    if (!snapshot) return;
    sky.setAltitude(snapshot.altitudeM);
    uniforms.air.value = Math.sqrt(atmosphereAt(snapshot.altitudeM).rayleigh);
    updatePlume?.(snapshot.simTimeSec);
  };
}
