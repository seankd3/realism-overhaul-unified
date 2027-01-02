import {
  AdditiveBlending, AmbientLight, BackSide, BufferGeometry, Color, DataTexture, DirectionalLight,
  DodecahedronGeometry, Euler, Float32BufferAttribute, Group, InstancedMesh, LinearFilter,
  LinearMipmapLinearFilter, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial, Points,
  PointsMaterial, Quaternion, RepeatWrapping, RGBAFormat, SphereGeometry, SRGBColorSpace,
  UnsignedByteType, Vector3, type Material, type Texture,
} from 'three/webgpu';
import {
  CINDER_BOULDERS, CINDER_CRATERS, cinderElevationM, cinderTerrainNormal,
} from '../data/lunarCraft.ts';

export interface CinderSurfaceOptions {
  readonly halfExtentM?: number;
  readonly gridSegments?: number;
  readonly sunElevationDeg?: number;
  readonly sunAzimuthDeg?: number;
  readonly starCount?: number;
}

function hash2(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

/** Procedural monochrome lunar regolith PBR maps (pure Uint8Array; works in WebGPU, WebGL2 & Node). */
function createRegolithTextures(size = 256): { readonly albedo: DataTexture; readonly bump: DataTexture } {
  const albedoBytes = new Uint8Array(size * size * 4);
  const bumpBytes = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const n0 = hash2(x, y);
      const n1 = hash2(Math.floor(x / 2), Math.floor(y / 2));
      const n2 = hash2(Math.floor(x / 4), Math.floor(y / 4));
      const n3 = hash2(Math.floor(x / 8), Math.floor(y / 8));
      const grain = (n0 - 0.5) * 0.24 + (hash2(x + 17, y + 31) - 0.5) * 0.12;
      const dust = 0.42 * n3 + 0.28 * n2 + 0.18 * n1 + 0.12 * n0;
      const microPit = n0 > 0.955 ? -0.26 : n1 > 0.965 ? 0.14 : 0;
      const c = Math.round(Math.max(0.22, Math.min(0.96, 0.56 + (dust - 0.5) * 0.48 + grain * 0.35 + microPit * 0.7)) * 255);
      const b = Math.round(Math.max(0, Math.min(1, dust + grain + microPit)) * 255);
      const idx = (y * size + x) * 4;
      albedoBytes[idx] = c; albedoBytes[idx + 1] = c;
      albedoBytes[idx + 2] = Math.min(255, Math.round(c * 1.02)); albedoBytes[idx + 3] = 255;
      bumpBytes[idx] = b; bumpBytes[idx + 1] = b; bumpBytes[idx + 2] = b; bumpBytes[idx + 3] = 255;
    }
  }
  const albedo = new DataTexture(albedoBytes, size, size, RGBAFormat, UnsignedByteType);
  albedo.colorSpace = SRGBColorSpace;
  const bump = new DataTexture(bumpBytes, size, size, RGBAFormat, UnsignedByteType);
  for (const tex of [albedo, bump]) {
    tex.wrapS = tex.wrapT = RepeatWrapping;
    tex.repeat.set(44, 44);
    tex.minFilter = LinearMipmapLinearFilter;
    tex.magFilter = LinearFilter;
    tex.generateMipmaps = true;
    tex.needsUpdate = true;
  }
  return { albedo, bump };
}

/** Procedural blue-green ocean, continent & cloud texture for homeworld Aurelia in the lunar sky. */
function createAureliaTexture(width = 128, height = 64): DataTexture {
  const bytes = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const lat = (y / (height - 1) - 0.5) * Math.PI;
    const absLat = Math.abs(lat);
    for (let x = 0; x < width; x++) {
      const lon = (x / width) * Math.PI * 2;
      const land =
        Math.sin(lon * 2.1 + 0.5) * Math.cos(lat * 2.3)
        + 0.55 * Math.cos(lon * 4.3 - lat * 3.1)
        + 0.3 * Math.sin(lon * 7.0 + lat * 5.2);
      const clouds =
        Math.sin(lon * 3.4 + lat * 6.0) * 0.5
        + Math.cos(lon * 6.8 - lat * 4.2) * 0.35
        + (hash2(x, y) - 0.5) * 0.25;

      let r = 14, g = 68, b = 138;
      if (absLat > 1.24) {
        r = 224; g = 236; b = 246;
      } else if (land > 0.26) {
        const lush = Math.min(1, (land - 0.26) * 1.4);
        r = Math.round(28 + 38 * lush); g = Math.round(126 + 52 * lush); b = Math.round(98 + 18 * (1 - lush));
      } else if (land > 0.08) {
        r = 18; g = 112; b = 134;
      }

      const alpha = Math.max(0, Math.min(0.85, (clouds - 0.18) * 1.4));
      const idx = (y * width + x) * 4;
      bytes[idx] = Math.round(r * (1 - alpha) + 240 * alpha);
      bytes[idx + 1] = Math.round(g * (1 - alpha) + 248 * alpha);
      bytes[idx + 2] = Math.round(b * (1 - alpha) + 255 * alpha);
      bytes[idx + 3] = 255;
    }
  }
  const tex = new DataTexture(bytes, width, height, RGBAFormat, UnsignedByteType);
  tex.colorSpace = SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function warpedAxisCoord(u: number, halfExtentM: number): number {
  const s = u * 2 - 1;
  const a = Math.abs(s);
  return (s < 0 ? -1 : 1) * halfExtentM * (0.28 * a + 0.72 * a * a * a);
}

function buildCraterTerrainGeometry(halfExtentM: number, segments: number, sunDir: Vector3): BufferGeometry {
  const count = (segments + 1) * (segments + 1);
  const positions = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const uvs = new Float32Array(count * 2);
  const indices: number[] = [];

  for (let iz = 0; iz <= segments; iz++) {
    const northM = warpedAxisCoord(iz / segments, halfExtentM);
    for (let ix = 0; ix <= segments; ix++) {
      const eastM = warpedAxisCoord(ix / segments, halfExtentM);
      const elevM = cinderElevationM(eastM, northM);
      const [ne, nn, nu] = cinderTerrainNormal(eastM, northM, 1.8);
      const vi = iz * (segments + 1) + ix;

      positions[vi * 3] = eastM; positions[vi * 3 + 1] = elevM; positions[vi * 3 + 2] = -northM;
      normals[vi * 3] = ne; normals[vi * 3 + 1] = nu; normals[vi * 3 + 2] = -nn;
      uvs[vi * 2] = (eastM / halfExtentM) * 0.5 + 0.5;
      uvs[vi * 2 + 1] = (northM / halfExtentM) * 0.5 + 0.5;

      let rimGlow = 0, ejectaRays = 0, bowlShadow = 0;
      for (let c = 0; c < CINDER_CRATERS.length; c++) {
        const cr = CINDER_CRATERS[c]!;
        const dx = eastM - cr.eastM;
        const dy = northM - cr.northM;
        const u = Math.hypot(dx, dy) / cr.radiusM;
        if (u < 2.15) {
          rimGlow = Math.max(rimGlow, Math.exp(-Math.pow((u - 1.0) / 0.19, 2)));
          if (u >= 0.92) {
            const ang = Math.atan2(dy, dx);
            const streaks = 0.4 + 0.6 * Math.pow(0.5 + 0.5 * Math.sin(ang * 7 + c * 1.9) * Math.cos(ang * 13 - c * 0.7), 2);
            ejectaRays = Math.max(ejectaRays, Math.exp(-Math.pow((u - 1.08) / 0.52, 2)) * streaks);
          }
          if (u < 0.88) bowlShadow = Math.max(bowlShadow, (1 - u / 0.88) * 0.30);
        }
      }
      const slopeDot = Math.max(0, ne * sunDir.x + nu * sunDir.y - nn * sunDir.z);
      const microGrain = (hash2(ix * 1.37, iz * 1.73) - 0.5) * 0.05;
      const ejectaBoost = 0.34 * rimGlow + 0.15 * ejectaRays;
      const shade = Math.max(0.14, Math.min(0.98, 0.41 + ejectaBoost - bowlShadow + 0.18 * slopeDot + microGrain));
      const coolTint = 1 + 0.03 * (1 - bowlShadow) + 0.02 * rimGlow;
      colors[vi * 3] = shade;
      colors[vi * 3 + 1] = Math.min(1, shade * (1 + 0.01 * rimGlow));
      colors[vi * 3 + 2] = Math.min(1, shade * coolTint);
    }
  }

  for (let iz = 0; iz < segments; iz++) {
    for (let ix = 0; ix < segments; ix++) {
      const a = iz * (segments + 1) + ix;
      const b = a + 1, c = a + (segments + 1), d = c + 1;
      indices.push(a, b, d, a, d, c);
    }
  }

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new Float32BufferAttribute(normals, 3));
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();
  return geometry;
}

function buildStarfieldGeometry(starCount: number, radiusM: number): BufferGeometry {
  const positions = new Float32Array(starCount * 3);
  const colors = new Float32Array(starCount * 3);
  for (let i = 0; i < starCount; i++) {
    const u = (i + 0.5) / starCount;
    const theta = i * 2.399963229728653;
    const y = 0.02 + 0.98 * u;
    const horiz = Math.sqrt(Math.max(0, 1 - y * y));
    positions[i * 3] = Math.cos(theta) * horiz * radiusM;
    positions[i * 3 + 1] = y * radiusM;
    positions[i * 3 + 2] = Math.sin(theta) * horiz * radiusM;
    const tint = hash2(i, 7.13);
    const bright = 0.55 + 0.45 * Math.pow(hash2(i, 19.31), 2);
    colors[i * 3] = bright * (tint < 0.25 ? 0.82 : 1.0);
    colors[i * 3 + 1] = bright * (tint > 0.78 ? 0.92 : 0.96);
    colors[i * 3 + 2] = bright * (tint > 0.78 ? 0.76 : 1.0);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * 3D cratered airless Cinder surface scene: shared-elevation terrain mesh, basalt boulders,
 * harsh low-angle sunlight, deep-black starfield sky, and glowing homeworld Aurelia.
 * Standard Three.js materials & DataTextures ensure full WebGPU and WebGL2 compatibility.
 */
export class CinderSurfaceScene extends Group {
  readonly terrain: Mesh<BufferGeometry, MeshStandardMaterial>;
  readonly boulders: InstancedMesh<DodecahedronGeometry, MeshStandardMaterial>;
  readonly sunLight: DirectionalLight;
  readonly earthshineLight: AmbientLight;
  readonly skyGroup: Group;
  readonly skyDome: Mesh<SphereGeometry, MeshBasicMaterial>;
  readonly starfield: Points<BufferGeometry, PointsMaterial>;
  readonly aurelia: Group;
  readonly sunDirection: Vector3;

  private readonly ownedGeometries: BufferGeometry[] = [];
  private readonly ownedMaterials: Material[] = [];
  private readonly ownedTextures: Texture[] = [];

  constructor(options: CinderSurfaceOptions = {}) {
    super();
    this.name = 'CinderSurfaceScene';

    const halfExtentM = options.halfExtentM ?? 1_600;
    const gridSegments = options.gridSegments ?? 128;
    const sunElevRad = ((options.sunElevationDeg ?? 11) * Math.PI) / 180;
    const sunAzRad = ((options.sunAzimuthDeg ?? 118) * Math.PI) / 180;
    const starCount = options.starCount ?? 1_400;

    this.sunDirection = new Vector3(
      Math.sin(sunAzRad) * Math.cos(sunElevRad),
      Math.sin(sunElevRad),
      -Math.cos(sunAzRad) * Math.cos(sunElevRad),
    ).normalize();

    this.sunLight = new DirectionalLight(0xfffaf0, 3.8);
    this.sunLight.position.copy(this.sunDirection).multiplyScalar(320);
    this.sunLight.castShadow = true;
    Object.assign(this.sunLight.shadow.camera, {
      left: -140, right: 140, top: 140, bottom: -140, near: 10, far: 720,
    });
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.normalBias = 0.04;
    this.earthshineLight = new AmbientLight(0x1b2d44, 0.14);
    this.add(this.sunLight, this.earthshineLight);

    const regolith = createRegolithTextures();
    this.ownedTextures.push(regolith.albedo, regolith.bump);
    const terrainGeo = buildCraterTerrainGeometry(halfExtentM, gridSegments, this.sunDirection);
    const terrainMat = new MeshStandardMaterial({
      color: 0xd8dade, map: regolith.albedo, bumpMap: regolith.bump, bumpScale: 0.58,
      roughness: 0.95, metalness: 0.02, vertexColors: true,
    });
    this.ownedGeometries.push(terrainGeo);
    this.ownedMaterials.push(terrainMat);
    this.terrain = new Mesh(terrainGeo, terrainMat);
    this.terrain.name = 'cinder-cratered-terrain';
    this.terrain.receiveShadow = this.terrain.castShadow = true;
    this.add(this.terrain);

    const boulderGeo = new DodecahedronGeometry(1, 0);
    const boulderMat = new MeshStandardMaterial({
      color: 0x7b7e84, map: regolith.albedo, roughness: 0.96, metalness: 0.03,
    });
    this.ownedGeometries.push(boulderGeo);
    this.ownedMaterials.push(boulderMat);
    this.boulders = new InstancedMesh(boulderGeo, boulderMat, CINDER_BOULDERS.length);
    this.boulders.name = 'cinder-ejecta-boulders';
    this.boulders.castShadow = this.boulders.receiveShadow = true;
    const mat4 = new Matrix4(), quat = new Quaternion(), pos = new Vector3(), scl = new Vector3(), col = new Color();
    CINDER_BOULDERS.forEach((b, i) => {
      pos.set(b.eastM, cinderElevationM(b.eastM, b.northM) + b.radiusM * b.flatten * 0.32, -b.northM);
      quat.setFromEuler(new Euler(b.flatten * 0.4, b.yawRad, b.flatten * 0.25));
      scl.set(b.radiusM, b.radiusM * b.flatten, b.radiusM * 0.88);
      mat4.compose(pos, quat, scl);
      this.boulders.setMatrixAt(i, mat4);
      const shade = 0.55 + 0.3 * hash2(i, 3.17);
      col.setRGB(shade, shade, shade * 1.02);
      this.boulders.setColorAt(i, col);
    });
    this.boulders.instanceMatrix.needsUpdate = true;
    if (this.boulders.instanceColor) this.boulders.instanceColor.needsUpdate = true;
    this.add(this.boulders);

    this.skyGroup = new Group();
    this.skyGroup.name = 'cinder-vacuum-sky';
    const skyGeo = new SphereGeometry(5_000, 32, 20);
    const skyMat = new MeshBasicMaterial({ color: 0x020306, side: BackSide, depthWrite: false });
    const starGeo = buildStarfieldGeometry(starCount, 4_600);
    const starMat = new PointsMaterial({ size: 2.2, sizeAttenuation: false, vertexColors: true, depthWrite: false });
    this.ownedGeometries.push(skyGeo, starGeo);
    this.ownedMaterials.push(skyMat, starMat);
    this.skyDome = new Mesh(skyGeo, skyMat);
    this.skyDome.name = 'cinder-black-sky';
    this.skyDome.renderOrder = -100;
    this.starfield = new Points(starGeo, starMat);
    this.starfield.name = 'cinder-starfield';
    this.skyGroup.add(this.skyDome, this.starfield);

    this.aurelia = new Group();
    this.aurelia.name = 'aurelia-homeworld';
    const elev = (24 * Math.PI) / 180, az = (-32 * Math.PI) / 180, dist = 3_600;
    this.aurelia.position.set(
      Math.sin(az) * Math.cos(elev) * dist,
      Math.sin(elev) * dist,
      -Math.cos(az) * Math.cos(elev) * dist,
    );
    const aureliaTex = createAureliaTexture();
    this.ownedTextures.push(aureliaTex);
    const planetGeo = new SphereGeometry(135, 48, 32);
    const planetMat = new MeshStandardMaterial({
      map: aureliaTex, emissive: 0x0b2a3c, emissiveMap: aureliaTex, emissiveIntensity: 0.42,
      roughness: 0.72, metalness: 0.05,
    });
    const haloGeo = new SphereGeometry(149, 36, 24);
    const haloMat = new MeshBasicMaterial({
      color: 0x4cc9ff, transparent: true, opacity: 0.24, side: BackSide,
      blending: AdditiveBlending, depthWrite: false,
    });
    this.ownedGeometries.push(planetGeo, haloGeo);
    this.ownedMaterials.push(planetMat, haloMat);
    const planetMesh = new Mesh(planetGeo, planetMat);
    planetMesh.name = 'aurelia-sphere';
    const haloMesh = new Mesh(haloGeo, haloMat);
    haloMesh.name = 'aurelia-atmosphere-halo';
    this.aurelia.add(planetMesh, haloMesh);
    this.skyGroup.add(this.aurelia);
    this.add(this.skyGroup);
  }

  sampleElevationM(eastM: number, northM: number): number {
    return cinderElevationM(eastM, northM);
  }

  update(eastM = 0, northM = 0): void {
    this.skyGroup.position.set(eastM, 0, -northM);
  }

  dispose(): void {
    this.removeFromParent();
    this.boulders.dispose();
    this.sunLight.dispose();
    for (const geo of this.ownedGeometries) geo.dispose();
    for (const mat of this.ownedMaterials) mat.dispose();
    for (const tex of this.ownedTextures) tex.dispose();
    this.ownedGeometries.length = 0;
    this.ownedMaterials.length = 0;
    this.ownedTextures.length = 0;
    this.clear();
  }
}

export function createCinderSurfaceScene(options?: CinderSurfaceOptions): CinderSurfaceScene {
  return new CinderSurfaceScene(options);
}
