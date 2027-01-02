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

const EARTH_NOISE = `
  float hash21(vec2 q){ return fract(sin(dot(q, vec2(127.1, 311.7))) * 43758.5453); }
  float noise21(vec2 q){
    vec2 i = floor(q), f = fract(q); f = f * f * (3. - 2. * f);
    return mix(mix(hash21(i), hash21(i + vec2(1.,0.)), f.x), mix(hash21(i + vec2(0.,1.)), hash21(i + vec2(1.,1.)), f.x), f.y);
  }
  float fbm(vec2 q){
    return noise21(q) * .52 + noise21(q * 2.13) * .28 + noise21(q * 4.27) * .14 + noise21(q * 8.51) * .06;
  }
`;

// WebGLRenderer cannot compile TSL. Retain the PBR hardware, lights, world
// geometry and transforms, replacing only the five node-material effects.
export function enableWebGL(world: WorldScene, route: SceneRoute, camera: PerspectiveCamera) {
  const dusk = route.time === 'twilight';
  const desert = route.site === 'desert';
  const site = LAUNCH_SITES[route.site];
  const sky = adaptAtmosphereWebGL(world.atmosphere, route.time, camera.far);
  const updatePlume = world.plume
    ? adaptPlumeWebGL(world.plume, route.craft === 'xplane-0' ? 'jet' : 'rocket')
    : undefined;
  const uniforms = {
    farM: { value: camera.far },
    radius: { value: EARTH_BODY.radiusM + site.elevationM },
    earthR: { value: EARTH_BODY.radiusM },
    phi: { value: site.latDeg * Math.PI / 180 },
    lambda: { value: site.lonDeg * Math.PI / 180 },
    clock: { value: 0 },
    air: { value: 1 },
    haze: { value: new Color(dusk ? 0xff9861 : 0xd7efff) },
    ground: { value: new Color(desert ? 0xe2c598 : 0x678452).multiplyScalar(dusk ? 0.45 : 1) },
  };
  function shader(vertex: string, fragment: string, terrain = false) {
    const shared = `
      uniform float farM, radius, earthR, phi, lambda, clock, air;
      uniform vec3 haze, ground;
      varying vec3 p;
      ${terrain ? 'varying vec3 sitePoint; varying vec3 radial;' : ''}
    `;
    return new ShaderMaterial({
      uniforms,
      vertexShader: (terrain ? 'attribute vec2 terrain;' : '') + shared + 'void main(){' + vertex + '}',
      fragmentShader: (terrain ? EARTH_NOISE : '') + shared + 'void main(){' + fragment + `
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    });
  }
  const earth = shader(`
    vec3 groundPoint = position * radius + (position + vec3(0.,1.,0.)) * terrain.x;
    sitePoint = vec3(groundPoint.xz, terrain.y);
    radial = position + vec3(0.,1.,0.);
    p = (modelMatrix * vec4(groundPoint,1.)).xyz;
    vec3 ray = p - cameraPosition;
    vec3 point = cameraPosition + ray * min(1., farM * .94 / max(length(ray), .001));
    gl_Position = projectionMatrix * viewMatrix * vec4(point, 1.);
  `, `
    float d = length(p);
    vec3 n = normalize(radial);
    float lat = asin(clamp(n.y * sin(phi) - n.z * cos(phi), -1., 1.));
    float lon = lambda + atan(n.x, n.y * cos(phi) + n.z * sin(phi));
    float dl = lon - lambda;
    float eastM = earthR * cos(lat) * sin(dl);
    float northM = earthR * (sin(lat) * cos(phi) - cos(lat) * sin(phi) * cos(dl));
    float range = length(vec2(eastM, northM));
    float macroGeo = 200. * sin(lat * 18.) * cos(lon * 18.);
    float fade = smoothstep(80000., 120000., range);
    float siteMask = smoothstep(120000., 88000., range);
    vec2 uv = sitePoint.xy;
    float texture = clamp(fbm(uv * .00007) * .72 + fbm(uv * .0014) * .22 + .08, 0., 1.);
    vec3 lit = ${dusk ? 'vec3(1.12,.78,.7)' : 'vec3(1.,.97,.9)'};
    ${desert ? `
    float ridge = abs(sin(eastM / 3100. + cos(northM / 1800.)) * cos(northM / 2700.))
      + .28 * abs(sin(eastM / 750. - northM / 1200.));
    vec3 salt = mix(vec3(.46,.32,.21), vec3(.89,.77,.58), texture);
    vec3 rock = mix(vec3(.18,.08,.05), vec3(.52,.3,.17), texture * .7 + ridge * .3);
    vec3 terrainCol = mix(salt, rock, smoothstep(4600., 9200., range + (texture - .5) * 3500.)) * lit;
    ` : `
    float coastRaw = eastM - 2940. + 160. * sin(northM / 1150.);
    float coastSite = coastRaw * (1. - fade) - macroGeo * fade;
    float coastFar = mix(1000., -1000., smoothstep(-.02, .02, macroGeo));
    float coast = mix(coastFar, coastSite, siteMask);
    float aa = max(fwidth(coast) * 1.35, 2.4);
    vec3 grass = mix(vec3(.038,.082,.03), vec3(.3,.35,.12), texture);
    vec3 scrub = mix(grass, vec3(.18,.24,.09), fbm(uv * .0009));
    float marsh = smoothstep(.62, .76, texture) * smoothstep(120., 500., length(uv));
    vec3 flats = mix(scrub, vec3(.05,.16,.14), marsh);
    float dune = fbm(vec2(eastM * .0042, northM * .0031));
    vec3 sand = mix(vec3(.72,.6,.38), vec3(.86,.76,.54), dune);
    float beachMask = smoothstep(-aa * 18. - 160., -aa * 2. - 18., coast)
      * smoothstep(aa * 2. + 22., -aa - 4., coast);
    vec3 wet = mix(sand, vec3(.52,.44,.3), smoothstep(-70., -8., coast));
    vec3 shore = mix(flats, wet, max(beachMask, smoothstep(-150., -28., coast) * smoothstep(18., -6., coast)));
    vec3 shelf = mix(vec3(.05,.42,.4), vec3(.02,.28,.34), smoothstep(0., 2200., coast));
    vec3 deep = mix(shelf, vec3(.006,.045,.12), smoothstep(1800., 16000., coast));
    vec3 water = mix(deep, vec3(.01,.09,.16), fbm(uv * .000045) * .35);
    float chop = fbm(uv * vec2(.018, .064) + clock * .22);
    float swell = fbm(uv * vec2(.004, .011) + clock * .07);
    float foam = smoothstep(aa * 3. + 28., -aa, abs(coast)) * (chop * .25 + .55);
    vec3 ocean = water * lit * (swell * .06 + .97) + vec3(.72,.84,.8) * foam * .35;
    vec3 terrainCol = mix(shore * lit, ocean, smoothstep(-aa, aa, coast));
    `}
    gl_FragColor = vec4(mix(terrainCol, haze, (1. - exp(-d / ${desert ? '28000.' : '44000.'})) * air), 1.);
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
    uniforms.clock.value = snapshot.simTimeSec;
    updatePlume?.(snapshot.simTimeSec);
  };
}
