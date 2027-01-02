import {
  AdditiveBlending, BackSide, BufferGeometry, CircleGeometry, Color, CylinderGeometry,
  DirectionalLight, DodecahedronGeometry, Euler, Float32BufferAttribute, Group, HemisphereLight,
  InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial, PlaneGeometry, Quaternion,
  SphereGeometry, Vector3, type Scene, type Vector3Like,
} from 'three/webgpu';
import {
  KESTREL_CANYON_FLOOR_M, VERIDIS_ATOLL_ELEVATION_M, alienAtmosphereAt, alienElevationM,
  getAlienWorldSpec, kestrelElevationM, veridisElevationM, type AlienWorldId,
} from '../data/alienWorlds.ts';

export const ALIEN_TERRAIN_EXTENT_M = 16_000;
export const ALIEN_TERRAIN_SEGMENTS = 144;
export const KESTREL_BOULDER_COUNT = 180;
export const KESTREL_BOULDER_EMBED_FRACTION = 0.35;

const SKY_DOME_RADIUS_M = 28_000;
const SUN_LIGHT_DISTANCE_M = 360;

type RGB = readonly [number, number, number];
type Disposable = { dispose(): void };

function directionFromDeg(elevationDeg: number, azimuthDeg: number): Vector3 {
  const el = (elevationDeg * Math.PI) / 180;
  const az = (azimuthDeg * Math.PI) / 180;
  return new Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)).normalize();
}

const WORLD_PALETTES = {
  veridis: {
    sunDirection: directionFromDeg(26, 118),
    sunColor: 0xffe4a8, sunIntensity: 3.3,
    skyLightColor: 0x7fd8d6, groundLightColor: 0x1d5f68, ambientIntensity: 1.45,
    sunDiscColor: 0xfff3cc, sunDiscRadiusM: 640,
    sunHaloInner: [0.95, 0.68, 0.32] as RGB, sunHaloRadiusM: 4_800,
    hazeBandColor: [0.42, 0.44, 0.34] as RGB, hazeBandOpacity: 0.38, terrainRoughness: 0.86,
    skyZenith: [0.07, 0.36, 0.54] as RGB, skyHorizon: [0.95, 0.71, 0.42] as RGB,
    skyUnder: [0.22, 0.44, 0.48] as RGB, mieColor: [1.0, 0.74, 0.36] as RGB,
    mieG: 0.76, mieGain: 0.042, mieCap: 0.85, horizonFalloff: 5.4, rayleighBoost: 0.32,
  },
  kestrel: {
    sunDirection: directionFromDeg(31, 126),
    sunColor: 0xffcaa4, sunIntensity: 2.35,
    skyLightColor: 0xd99278, groundLightColor: 0x6b3220, ambientIntensity: 0.92,
    sunDiscColor: 0xf7d7c4, sunDiscRadiusM: 430,
    sunHaloInner: [0.48, 0.31, 0.23] as RGB, sunHaloRadiusM: 2_600,
    hazeBandColor: [0.42, 0.24, 0.17] as RGB, hazeBandOpacity: 0.24, terrainRoughness: 0.95,
    skyZenith: [0.24, 0.16, 0.18] as RGB, skyHorizon: [0.87, 0.56, 0.43] as RGB,
    skyUnder: [0.38, 0.21, 0.16] as RGB, mieColor: [0.92, 0.68, 0.54] as RGB,
    mieG: 0.62, mieGain: 0.022, mieCap: 0.45, horizonFalloff: 6.8, rayleighBoost: 0.08,
  },
} as const;

type WorldPalette = (typeof WORLD_PALETTES)[AlienWorldId];

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}
function mix3(a: RGB, b: RGB, t: number, out: [number, number, number]): [number, number, number] {
  const k = clamp01(t);
  out[0] = a[0] + (b[0] - a[0]) * k; out[1] = a[1] + (b[1] - a[1]) * k; out[2] = a[2] + (b[2] - a[2]) * k;
  return out;
}

function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

const gridAxisCoord = (index: number, segments: number): number => {
  const u = (index / segments) * 2 - 1;
  return ALIEN_TERRAIN_EXTENT_M * u * (0.35 + 0.65 * u * u);
};

function applyVertexColors<T extends BufferGeometry>(
  geometry: T,
  sampleRgb: (x: number, y: number, z: number, index: number, out: [number, number, number]) => void,
): T {
  const pos = geometry.getAttribute('position');
  const colors = new Float32Array(pos.count * 3);
  const rgb: [number, number, number] = [0, 0, 0];
  for (let i = 0; i < pos.count; i++) {
    sampleRgb(pos.getX(i), pos.getY(i), pos.getZ(i), i, rgb);
    colors[i * 3] = rgb[0]; colors[i * 3 + 1] = rgb[1]; colors[i * 3 + 2] = rgb[2];
  }
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  return geometry;
}

function colorForVeridisVertex(
  eastM: number, northM: number, elevM: number, ny: number, out: [number, number, number],
): void {
  const ripple = 0.5 + 0.5 * Math.sin(eastM * 0.014 + northM * 0.011);
  if (elevM < -1.5) { mix3([0.18, 0.66, 0.64], [0.04, 0.14, 0.21], smoothstep(-1.5, -26, elevM), out); return; }
  if (Math.abs(eastM) <= 1_400 && Math.abs(northM) <= 180 && Math.abs(elevM - VERIDIS_ATOLL_ELEVATION_M) < 0.25) {
    mix3([0.45, 0.44, 0.4], [0.76, 0.69, 0.52], smoothstep(145, 178, Math.abs(northM)), out); return;
  }
  if (elevM < 4.2) {
    const reefSand: [number, number, number] = [0, 0, 0];
    mix3([0.18, 0.72, 0.68], [0.84, 0.76, 0.56], smoothstep(-0.8, 3.4, elevM), reefSand);
    const foam = smoothstep(-0.9, 0.2, elevM) * (1 - smoothstep(0.6, 2.3, elevM)) * (0.45 + 0.4 * ripple);
    mix3(reefSand, [0.88, 0.96, 0.93], foam, out); return;
  }
  if (elevM < 9.5) { mix3([0.84, 0.76, 0.56], [0.15, 0.44, 0.24], smoothstep(4.0, 9.2, elevM), out); return; }
  const flora: [number, number, number] = [0, 0, 0];
  mix3([0.11, 0.43, 0.22], [0.24, 0.49, 0.26], smoothstep(40, 320, elevM), flora);
  mix3([0.17, 0.18, 0.2], flora, smoothstep(0.56, 0.86, ny) * (1 - smoothstep(460, 780, elevM)), out);
  mix3(out, [0.68, 0.54, 0.42], smoothstep(220, 720, elevM) * (0.24 + 0.28 * (1 - clamp01(ny))), out);
}

function colorForKestrelVertex(elevM: number, ny: number, out: [number, number, number]): void {
  const relFloor = elevM - KESTREL_CANYON_FLOOR_M;
  if (relFloor < 45) {
    mix3([0.55, 0.27, 0.16], [0.68, 0.38, 0.23], (0.5 + 0.5 * Math.sin(elevM * 0.22)) * 0.5, out); return;
  }
  const strataBand = smoothstep(0.26, 0.74, 0.5 + 0.5 * Math.sin(elevM * 0.045));
  const ironBand = smoothstep(0.66, 0.92, 0.5 + 0.5 * Math.sin(elevM * 0.045 * 3.1 + 0.8));
  const wallSteep = 1 - smoothstep(0.64, 0.95, ny);
  const wallTint: [number, number, number] = [0, 0, 0];
  mix3([0.46, 0.17, 0.10], [0.84, 0.54, 0.30], strataBand, wallTint);
  mix3(wallTint, [0.64, 0.25, 0.14], (0.5 + 0.5 * Math.cos(elevM * 0.09)) * 0.35 * wallSteep, wallTint);
  mix3(wallTint, [0.24, 0.11, 0.09], ironBand * 0.58 * wallSteep, wallTint);
  mix3(wallTint, [0.88, 0.56, 0.43], smoothstep(0.18, 0.76, wallSteep) * smoothstep(260, 2_500, relFloor) * 0.26, wallTint);
  mix3(wallTint, [0.74, 0.44, 0.28], smoothstep(0.86, 0.97, ny) * smoothstep(2_900, 3_350, relFloor), out);
}

function buildTerrainGeometry(worldId: AlienWorldId): BufferGeometry {
  const segs = ALIEN_TERRAIN_SEGMENTS, cols = segs + 1;
  const positions = new Float32Array(cols * cols * 3);
  const indices: number[] = [];
  for (let iz = 0; iz <= segs; iz++) {
    const northM = Math.fround(gridAxisCoord(iz, segs));
    for (let ix = 0; ix <= segs; ix++) {
      const eastM = Math.fround(gridAxisCoord(ix, segs));
      const idx = (iz * cols + ix) * 3;
      positions[idx] = eastM; positions[idx + 1] = alienElevationM(worldId, eastM, northM); positions[idx + 2] = -northM;
    }
  }
  for (let iz = 0; iz < segs; iz++) {
    for (let ix = 0; ix < segs; ix++) {
      const a = iz * cols + ix;
      indices.push(a, a + 1, a + cols, a + 1, a + cols + 1, a + cols);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const normals = geometry.getAttribute('normal');
  applyVertexColors(geometry, (x, y, z, i, out) => {
    if (worldId === 'veridis') colorForVeridisVertex(x, -z, y, normals.getY(i), out);
    else colorForKestrelVertex(y, normals.getY(i), out);
  });
  geometry.computeBoundingSphere();
  return geometry;
}

function buildSkyGeometry(palette: WorldPalette): SphereGeometry {
  const dir = new Vector3(), g = palette.mieG, g2 = g * g;
  return applyVertexColors(new SphereGeometry(SKY_DOME_RADIUS_M, 48, 32), (x, y, z, _i, out) => {
    dir.set(x, y, z).normalize();
    const elev = Math.max(0, dir.y), mu = Math.max(-1, Math.min(1, dir.dot(palette.sunDirection)));
    const phaseR = 0.75 * (1 + mu * mu);
    const phaseM = (1 - g2) / Math.pow(Math.max(0.06, 1 + g2 - 2 * g * mu), 1.5);
    const rScale = (1 - palette.rayleighBoost) + palette.rayleighBoost * phaseR;
    mix3([palette.skyZenith[0] * rScale, palette.skyZenith[1] * rScale, palette.skyZenith[2] * rScale],
      palette.skyHorizon, Math.exp(-palette.horizonFalloff * elev), out);
    const mie = Math.min(palette.mieCap, phaseM * palette.mieGain);
    out[0] = clamp01(out[0] + mie * palette.mieColor[0]);
    out[1] = clamp01(out[1] + mie * palette.mieColor[1]);
    out[2] = clamp01(out[2] + mie * palette.mieColor[2]);
    if (dir.y < 0) mix3(out, palette.skyUnder, smoothstep(0, -0.35, dir.y), out);
  });
}

function buildVeridisOceanGeometry(): PlaneGeometry {
  const geometry = new PlaneGeometry(ALIEN_TERRAIN_EXTENT_M * 2, ALIEN_TERRAIN_EXTENT_M * 2, 64, 64);
  geometry.rotateX(-Math.PI / 2);
  return applyVertexColors(geometry, (x, _y, z, _i, out) => {
    const depthM = Math.max(0, -veridisElevationM(x, -z));
    mix3([0.03, 0.30, 0.46], [0.16, 0.78, 0.75], 1 - smoothstep(1.5, 24, depthM), out);
    const shoreFoam = (1 - smoothstep(0.1, 3.8, depthM)) * (0.35 + 0.25 * Math.sin(x * 0.014 - z * 0.012));
    mix3(out, [0.84, 0.95, 0.92], shoreFoam, out);
  });
}

function buildKestrelBoulderGeometry(): DodecahedronGeometry {
  const geometry = new DodecahedronGeometry(1, 1);
  const pos = geometry.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const warp = 0.84 + 0.24 * Math.sin(x * 3.7 + y * 2.9) * Math.cos(z * 4.1 - x * 1.8);
    pos.setXYZ(i, x * warp, y * warp * 0.78, z * warp);
  }
  geometry.computeVertexNormals();
  return geometry;
}

function buildKestrelBoulders(geometry: DodecahedronGeometry, material: MeshStandardMaterial): InstancedMesh {
  const mesh = new InstancedMesh(geometry, material, KESTREL_BOULDER_COUNT);
  mesh.name = 'kestrel-basalt-boulders';
  mesh.castShadow = mesh.receiveShadow = true;
  const rand = seededRandom(0x4b455354);
  const matrix = new Matrix4(), pos = new Vector3(), quat = new Quaternion(), scale = new Vector3();
  const euler = new Euler(), color = new Color();

  for (let placed = 0; placed < KESTREL_BOULDER_COUNT;) {
    const eastM = Math.fround((rand() * 2 - 1) * 3_600);
    const northM = Math.fround((rand() * 2 - 1) * 2_200);
    if (Math.hypot(eastM, northM) < 220) continue;
    const sx = 1.4 + rand() * 4.8, sy = 1.0 + rand() * 3.2, sz = 1.4 + rand() * 4.8;
    pos.set(eastM, kestrelElevationM(eastM, northM) + sy * KESTREL_BOULDER_EMBED_FRACTION, -northM);
    euler.set((rand() - 0.5) * 0.35, rand() * Math.PI * 2, (rand() - 0.5) * 0.35);
    quat.setFromEuler(euler);
    scale.set(sx, sy, sz);
    mesh.setMatrixAt(placed, matrix.compose(pos, quat, scale));
    const shade = 0.75 + rand() * 0.45;
    mesh.setColorAt(placed, color.setRGB(0.42 * shade, 0.2 * shade, 0.14 * shade));
    placed++;
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.computeBoundingSphere();
  return mesh;
}

export class AlienSurfaceScene {
  readonly root = new Group();
  readonly worldId: AlienWorldId;
  readonly terrainMesh: Mesh;
  readonly skyDome: Mesh;
  readonly sunLight: DirectionalLight;
  readonly ambientLight: HemisphereLight;
  readonly oceanMesh?: Mesh;
  readonly bouldersMesh?: InstancedMesh;

  private readonly skyRig = new Group();
  private readonly skyMaterial: MeshBasicMaterial;
  private readonly sunHaloMaterial: MeshBasicMaterial;
  private readonly hazeMaterial: MeshBasicMaterial;
  private readonly oceanMaterial?: MeshStandardMaterial;
  private readonly rimLight?: DirectionalLight;
  private readonly palette: WorldPalette;
  private readonly datumDensityKgM3: number;
  private readonly disposables: Disposable[] = [];
  private clockSec = 0;
  private disposed = false;

  constructor(scene: Scene, worldId: AlienWorldId) {
    this.worldId = worldId;
    this.palette = WORLD_PALETTES[worldId];
    const spec = getAlienWorldSpec(worldId);
    this.datumDensityKgM3 = Math.max(1e-9, alienAtmosphereAt(worldId, spec.datumElevationM).densityKgM3);
    this.root.name = `alien-surface-${worldId}`;
    this.skyRig.name = `alien-sky-rig-${worldId}`;

    this.terrainMesh = new Mesh(
      this.own(buildTerrainGeometry(worldId)),
      this.own(new MeshStandardMaterial({ vertexColors: true, roughness: this.palette.terrainRoughness, metalness: 0.04 })),
    );
    this.terrainMesh.name = `${worldId}-terrain`;
    this.terrainMesh.receiveShadow = true;
    this.root.add(this.terrainMesh);

    this.skyMaterial = this.own(new MeshBasicMaterial({ vertexColors: true, side: BackSide, depthWrite: false, fog: false }));
    this.skyDome = new Mesh(this.own(buildSkyGeometry(this.palette)), this.skyMaterial);
    this.skyDome.name = `${worldId}-sky-dome`;
    this.skyDome.renderOrder = -100;
    this.skyDome.frustumCulled = false;

    const haloRadius = this.palette.sunHaloRadiusM;
    const haloGeom = this.own(applyVertexColors(new CircleGeometry(haloRadius, 36), (x, y, _z, _i, out) => {
      const f = Math.pow(Math.max(0, 1 - Math.hypot(x, y) / haloRadius), 2.4);
      out[0] = this.palette.sunHaloInner[0] * f; out[1] = this.palette.sunHaloInner[1] * f; out[2] = this.palette.sunHaloInner[2] * f;
    }));
    const hazeGeom = this.own(applyVertexColors(new CylinderGeometry(24_000, 24_000, 5_800, 48, 4, true), (_x, y, _z, _i, out) => {
      const b = Math.pow(Math.max(0, 1 - Math.abs(y) / 2_900), 2.2);
      out[0] = this.palette.hazeBandColor[0] * b; out[1] = this.palette.hazeBandColor[1] * b; out[2] = this.palette.hazeBandColor[2] * b;
    }));
    this.sunHaloMaterial = this.own(new MeshBasicMaterial({
      vertexColors: true, blending: AdditiveBlending, transparent: true, opacity: 0.9, depthWrite: false, fog: false,
    }));
    this.hazeMaterial = this.own(new MeshBasicMaterial({
      vertexColors: true, side: BackSide, blending: AdditiveBlending, transparent: true,
      opacity: this.palette.hazeBandOpacity, depthWrite: false, fog: false,
    }));
    const sunPos = this.palette.sunDirection.clone().multiplyScalar(SKY_DOME_RADIUS_M * 0.95);
    const sunDisc = new Mesh(
      this.own(new CircleGeometry(this.palette.sunDiscRadiusM, 32)),
      this.own(new MeshBasicMaterial({ color: this.palette.sunDiscColor, depthWrite: false, fog: false })),
    );
    const sunHalo = new Mesh(haloGeom, this.sunHaloMaterial);
    const hazeBand = new Mesh(hazeGeom, this.hazeMaterial);
    sunDisc.name = `${worldId}-sun-disc`; sunDisc.position.copy(sunPos); sunDisc.lookAt(0, 0, 0); sunDisc.renderOrder = -98;
    sunHalo.name = `${worldId}-sun-halo`; sunHalo.position.copy(sunPos).multiplyScalar(0.99); sunHalo.lookAt(0, 0, 0); sunHalo.renderOrder = -99;
    hazeBand.name = `${worldId}-horizon-haze`; hazeBand.renderOrder = -97;
    this.skyRig.add(this.skyDome, sunHalo, sunDisc, hazeBand);
    this.root.add(this.skyRig);

    this.sunLight = this.own(new DirectionalLight(this.palette.sunColor, this.palette.sunIntensity));
    this.sunLight.position.copy(this.palette.sunDirection).multiplyScalar(SUN_LIGHT_DISTANCE_M);
    this.sunLight.castShadow = true;
    Object.assign(this.sunLight.shadow.camera, {
      left: -160, right: 160, top: 160, bottom: -160, near: 10, far: 900,
    });
    this.sunLight.shadow.camera.updateProjectionMatrix();
    this.sunLight.shadow.mapSize.set(1024, 1024);
    this.sunLight.shadow.normalBias = 0.08;
    this.ambientLight = this.own(new HemisphereLight(
      this.palette.skyLightColor, this.palette.groundLightColor, this.palette.ambientIntensity,
    ));
    this.root.add(this.sunLight, this.sunLight.target, this.ambientLight);

    if (worldId === 'veridis') {
      this.oceanMaterial = this.own(new MeshStandardMaterial({
        vertexColors: true, roughness: 0.22, metalness: 0.14, transparent: true, opacity: 0.88,
      }));
      this.oceanMesh = new Mesh(this.own(buildVeridisOceanGeometry()), this.oceanMaterial);
      this.oceanMesh.name = 'veridis-ocean';
      this.oceanMesh.receiveShadow = true;
      this.root.add(this.oceanMesh);
    } else {
      const boulderGeom = this.own(buildKestrelBoulderGeometry());
      const boulderMat = this.own(new MeshStandardMaterial({ roughness: 0.92, metalness: 0.04 }));
      this.bouldersMesh = this.own(buildKestrelBoulders(boulderGeom, boulderMat));
      this.rimLight = this.own(new DirectionalLight(0xe89274, 0.65));
      this.rimLight.name = 'kestrel-twilight-rim-light';
      this.root.add(this.bouldersMesh, this.rimLight, this.rimLight.target);
    }

    scene.add(this.root);
    this.update({ x: 0, y: spec.datumElevationM + 50, z: 0 }, 0);
  }

  private own<T extends Disposable>(resource: T): T {
    this.disposables.push(resource);
    return resource;
  }

  update(cameraPos: Vector3Like, dtSec: number): void {
    if (this.disposed) return;
    const cx = Number.isFinite(cameraPos.x) ? cameraPos.x : 0;
    const cy = Number.isFinite(cameraPos.y) ? cameraPos.y : 0;
    const cz = Number.isFinite(cameraPos.z) ? cameraPos.z : 0;
    if (Number.isFinite(dtSec) && dtSec > 0) this.clockSec += dtSec;

    this.skyRig.position.set(cx, cy, cz);
    this.sunLight.target.position.set(cx, cy, cz);
    this.sunLight.target.updateMatrixWorld();
    this.sunLight.position.set(
      cx + this.palette.sunDirection.x * SUN_LIGHT_DISTANCE_M,
      cy + this.palette.sunDirection.y * SUN_LIGHT_DISTANCE_M,
      cz + this.palette.sunDirection.z * SUN_LIGHT_DISTANCE_M,
    );

    const air = alienAtmosphereAt(this.worldId, cy);
    const airRatio = clamp01(air.densityKgM3 / this.datumDensityKgM3);
    this.skyMaterial.color.setScalar(0.05 + 0.95 * Math.pow(airRatio, 0.45));
    this.sunHaloMaterial.opacity = 0.15 + 0.75 * airRatio;
    this.hazeMaterial.opacity = this.palette.hazeBandOpacity * airRatio;
    this.ambientLight.intensity = this.palette.ambientIntensity * (0.25 + 0.75 * Math.sqrt(airRatio));
    if (this.rimLight) {
      this.rimLight.target.position.set(cx, cy, cz);
      this.rimLight.target.updateMatrixWorld();
      this.rimLight.position.set(
        cx - this.palette.sunDirection.x * SUN_LIGHT_DISTANCE_M,
        cy + 0.28 * SUN_LIGHT_DISTANCE_M,
        cz - this.palette.sunDirection.z * SUN_LIGHT_DISTANCE_M,
      );
      this.rimLight.intensity = 0.65 * Math.sqrt(airRatio);
    }
    if (this.oceanMaterial) {
      this.oceanMaterial.roughness = 0.21 + 0.03 * Math.sin(this.clockSec * 1.15);
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.root.removeFromParent();
    for (const resource of this.disposables) resource.dispose();
    this.disposables.length = 0;
    this.root.clear();
  }
}

export function createAlienSurfaceScene(scene: Scene, worldId: AlienWorldId): AlienSurfaceScene {
  return new AlienSurfaceScene(scene, worldId);
}
