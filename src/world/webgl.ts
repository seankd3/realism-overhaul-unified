import {
  AdditiveBlending, BackSide, Color, Mesh, ShaderMaterial, Sprite, SpriteMaterial,
  type PerspectiveCamera,
} from 'three';
import type { SceneRoute, SimSnapshot, TimeOfDay } from '../contracts/index.ts';
import { HORIZON_HAZE_LINEAR, TERRAIN_SHADING } from '../data/terrain.ts';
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
  const phi = (site.latDeg * Math.PI) / 180;
  const lambda = (site.lonDeg * Math.PI) / 180;
  const sky = adaptAtmosphereWebGL(world.atmosphere, route.time, camera.far);
  const updatePlume = world.plume
    ? adaptPlumeWebGL(world.plume, route.craft === 'xplane-0' ? 'jet' : 'rocket')
    : undefined;
  const [hazeR, hazeG, hazeB] = HORIZON_HAZE_LINEAR[dusk ? 'twilight' : 'day'];
  const uniforms = {
    farM: { value: camera.far },
    radius: { value: EARTH_BODY.radiusM + site.elevationM },
    earthR: { value: EARTH_BODY.radiusM },
    clock: { value: 0 },
    altitude: { value: 0 },
    air: { value: 1 },
    sunDir: { value: world.atmosphere.sun.position.clone().normalize() },
    haze: { value: new Color().setRGB(hazeR, hazeG, hazeB) },
    ground: { value: new Color(desert ? 0xe2c598 : 0x678452).multiplyScalar(dusk ? 0.45 : 1) },
  };
  function shader(vertex: string, fragment: string, terrain = false) {
    const shared = `
      uniform float farM, radius, earthR, clock, altitude, air;
      uniform vec3 sunDir, haze, ground;
      varying vec3 p;
      ${terrain ? 'varying vec3 sitePos, worldNormal, sightline;' : ''}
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
  const t = TERRAIN_SHADING;
  const earth = shader(`
    vec3 radial = position + vec3(0., 1., 0.);
    vec3 groundPoint = position * radius + radial * terrain.x;
    sitePos = position;
    worldNormal = normalize(mat3(modelMatrix) * radial);
    p = (modelMatrix * vec4(groundPoint, 1.)).xyz;
    sightline = p - cameraPosition;
    vec3 point = cameraPosition + sightline * min(1., farM * .94 / max(length(sightline), .001));
    gl_Position = projectionMatrix * viewMatrix * vec4(point, 1.);
  `, `
    vec3 normal = normalize(worldNormal);
    float d = length(sightline);
    vec3 viewer = -sightline / max(d, .001);
    float eastM = sitePos.x * earthR;
    float northM = -sitePos.z * earthR;
    float range = length(vec2(eastM, northM));
    float fade = smoothstep(${t.siteFadeStartM.toFixed(1)}, ${t.siteFadeEndM.toFixed(1)}, range);
    vec3 sDir = normalize(vec3(sitePos.x, 1. + sitePos.y, -sitePos.z));
    float lat = asin(clamp(sDir.z * ${Math.cos(phi).toFixed(10)} + sDir.y * ${Math.sin(phi).toFixed(10)}, -1., 1.));
    float lon = ${lambda.toFixed(10)} + atan(sDir.x, sDir.y * ${Math.cos(phi).toFixed(10)} - sDir.z * ${Math.sin(phi).toFixed(10)});
    float coastMacro = -${t.macroAmpM.toFixed(1)} * sin(lat * ${t.macroFreq.toFixed(1)}) * cos(lon * ${t.macroFreq.toFixed(1)});
    vec2 uv = p.xz;
    float texture = clamp(fbm(uv * .00007) * .72 + fbm(uv * .0014) * .22 + .08, 0., 1.);
    float sunDot = max(dot(normal, sunDir), 0.);
    float diffuse = sunDot * .9 + ${dusk ? '.18' : '.48'};
    vec3 lit = ${dusk ? 'vec3(1.2,.78,.72)' : 'vec3(1.,.96,.88)'} * diffuse;
    float coastSite = eastM - ${t.capeShoreOffsetM.toFixed(1)} + ${t.capeShoreAmpM.toFixed(1)} * sin(northM * ${t.capeShoreFreq});
    float coast = ${desert ? 'coastMacro' : 'mix(coastSite, coastMacro, fade)'};
    float coastDepth = coast * mix(1., 80., fade);
    float aa = max(fwidth(coast) * 1.35, mix(2.4, .25, fade));
    vec3 grass = mix(vec3(.038,.082,.03), vec3(.3,.35,.12), texture);
    vec3 scrub = mix(grass, vec3(.18,.24,.09), fbm(uv * .0009));
    float marsh = smoothstep(.62, .76, texture) * smoothstep(120., 500., length(uv));
    vec3 flats = mix(scrub, vec3(.05,.16,.14), marsh);
    float dune = fbm(vec2(eastM * .0042, northM * .0031));
    vec3 sand = mix(vec3(.72,.6,.38), vec3(.86,.76,.54), dune);
    float beachMask = smoothstep(-aa * 18. - 160., -aa * 2. - 18., coastDepth)
      * smoothstep(aa * 2. + 22., -aa - 4., coastDepth);
    vec3 wet = mix(sand, vec3(.52,.44,.3), smoothstep(-70., -8., coastDepth));
    vec3 shore = mix(flats, wet, max(beachMask, smoothstep(-150., -28., coastDepth) * smoothstep(18., -6., coastDepth)));
    vec3 shelf = mix(vec3(.05,.42,.4), vec3(.02,.28,.34), smoothstep(0., 2200., coastDepth));
    vec3 deep = mix(shelf, vec3(.006,.045,.12), smoothstep(1800., 16000., coastDepth));
    vec3 water = mix(deep, vec3(.01,.09,.16), fbm(uv * .000045) * .35);
    float chop = fbm(uv * vec2(.018, .064) + clock * .22);
    float swell = fbm(uv * vec2(.004, .011) + clock * .07);
    float ndotv = clamp(dot(viewer, normal), 0., 1.);
    vec3 halfVec = normalize(sunDir + viewer);
    float nDotH = max(dot(normal, halfVec), 0.);
    float sunGate = smoothstep(.0, .14, sunDot);
    float glint = (pow(nDotH, 320.) * (chop * 1.15 + .55) * 3.8 + pow(nDotH, 42.) * .38) * sunGate;
    float fresnel = pow(1. - ndotv, 4.) * .22 * sunGate;
    float foam = smoothstep(aa * 3. + 28., -aa, abs(coastDepth)) * (chop * .25 + .55) * (1. - fade * .85);
    vec3 ocean = water * lit * (swell * .06 + .97)
      + ${dusk ? 'vec3(1.,.62,.32)' : 'vec3(1.,.90,.72)'} * glint
      + ${dusk ? 'vec3(.88,.48,.34)' : 'vec3(.42,.68,.95)'} * fresnel
      + vec3(.72,.84,.8) * foam * .35;
    vec3 coastalCol = mix(shore * lit, ocean, smoothstep(-aa, aa, coast));
    ${desert ? `
    float ridge = abs(sin(eastM / ${t.desertRidgeFreqX.toFixed(1)} + cos(northM / ${t.desertRidgeFreqY.toFixed(1)})) * cos(northM / ${t.desertRidgeFreqZ.toFixed(1)}))
      + .28 * abs(sin(eastM / ${t.desertRidgeFineX.toFixed(1)} - northM / ${t.desertRidgeFineY.toFixed(1)}));
    vec3 salt = mix(vec3(.46,.32,.21), vec3(.89,.77,.58), texture);
    vec3 rock = mix(vec3(.18,.08,.05), vec3(.52,.3,.17), texture * .7 + ridge * .3);
    vec3 desertCol = mix(salt, rock, smoothstep(4600., 9200., range + (texture - .5) * 3500.)) * lit;
    vec3 terrainCol = mix(desertCol, coastalCol, fade);
    ` : `
    vec3 terrainCol = coastalCol;
    `}
    float drift = clock * .00018;
    float warp = (noise21(vec2(lon * 9.5 + drift * .6, lat * 11.5)) - .5) * .85;
    vec2 cUv = vec2(lon * 15. + drift + warp, lat * 22. + warp * .65);
    float cNoise = noise21(cUv) * .50 + noise21(cUv * 2.15 + vec2(3.7, 1.9)) * .28
      + noise21(cUv * 4.6 + vec2(8.1, -4.3)) * .15 + noise21(cUv * 9.8 + vec2(-2.4, 6.2)) * .07;
    float cloudMask = smoothstep(6000., 28000., d) * (.35 + .65 * smoothstep(4000., 35000., altitude));
    float cloudAlpha = smoothstep(.48, .78, cNoise) * cloudMask * .78;
    float cloudLit = clamp(.34 + .72 * sunDot, 0., 1.);
    vec3 cloudCol = ${dusk ? 'mix(vec3(.42,.26,.34), vec3(1.,.68,.48), cloudLit)' : 'mix(vec3(.54,.62,.74), vec3(.97,.98,1.), cloudLit)'};
    vec3 surfaceCol = mix(terrainCol, cloudCol, cloudAlpha);
    float fog = (1. - exp(-d / ${desert ? '28000.' : '44000.'})) * air;
    vec3 fogged = mix(surfaceCol, haze, fog);
    float sunScatter = .35 + .65 * smoothstep(-.15, .45, dot(normal, sunDir));
    float limbBroad = pow(1. - smoothstep(0., .42, ndotv), 2.2) * (1. - air);
    float limbSharp = pow(1. - smoothstep(0., .16, ndotv), 3.0) * (1. - air);
    vec3 limbBase = ${dusk ? 'vec3(.24,.34,.72)' : 'vec3(.10,.36,.86)'};
    vec3 limbEdge = ${dusk ? 'vec3(.92,.48,.34)' : 'vec3(.46,.80,1.)'};
    vec3 finalCol = mix(fogged, limbBase, limbBroad * .74 * sunScatter) + limbEdge * limbSharp * .58 * sunScatter;
    gl_FragColor = vec4(finalCol, 1.);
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
    uniforms.altitude.value = snapshot.altitudeM - site.elevationM;
    uniforms.air.value = Math.exp(-Math.max(0, snapshot.altitudeM - site.elevationM) / 16000);
    uniforms.clock.value = snapshot.simTimeSec;
    updatePlume?.(snapshot.simTimeSec);
  };
}
