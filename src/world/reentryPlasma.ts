import {
  AdditiveBlending, BufferGeometry, Color, DoubleSide, Float32BufferAttribute, Group,
  LatheGeometry, LineBasicMaterial, LineSegments, Material, Mesh, MeshBasicMaterial,
  MeshStandardMaterial, PointLight, Points, PointsMaterial, Vector2,
} from 'three/webgpu';

export const PLASMA_ONSET_FLUX_WM2 = 80_000;
export const PLASMA_SATURATION_FLUX_WM2 = 1_800_000;

export interface ReentryEffectsState {
  readonly heatFluxWM2: number;
  readonly mach?: number;
  readonly drogueDeploy01?: number;
  readonly mainDeploy01?: number;
  readonly chuteDeploy01?: number;
  readonly chuteState?: 'stowed' | 'drogue' | 'main';
  readonly bankAngleRad?: number;
  readonly commsBlackout?: boolean;
}

export interface ReentryEffectsOptions {
  readonly capsuleRadiusM?: number;
  readonly capsuleLengthM?: number;
}

const TAU = Math.PI * 2;
const ORANGE = new Color(0xff4a12);
const WHITE = new Color(0xf4f6f9);
const EMBER_COUNT = 72;
const EMBER_COLOR_STOPS: readonly (readonly [number, Color])[] = [
  [0.0, new Color(0xfff7dc)], [0.32, new Color(0xff9430)],
  [0.62, new Color(0xd6365e)], [0.82, new Color(0x6d36d9)], [1.0, new Color(0x000000)],
];
const EMBER_SCRATCH = new Color();

const clamp01 = (v: number): number => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0);

function smoothstep(lo: number, hi: number, x: number): number {
  if (!Number.isFinite(x) || hi <= lo) return 0;
  const t = Math.min(1, Math.max(0, (x - lo) / (hi - lo)));
  return t * t * (3 - 2 * t);
}

/** Maps live stagnation heat flux (W/m²) to normalized plasma intensity 0..1 above 80 kW/m². */
export function plasmaIntensityFromFlux(heatFluxWM2: number): number {
  return smoothstep(PLASMA_ONSET_FLUX_WM2, PLASMA_SATURATION_FLUX_WM2, heatFluxWM2);
}

function buildSmoothPlasmaProfile(
  noseZ: number, shoulderR: number, shoulderZ: number, wakeMaxR: number,
  wakePeakZ: number, tailR: number, tailZ: number, noseSegs = 12, wakeSegs = 14,
): [number, number][] {
  const profile: [number, number][] = [];
  for (let i = 0; i <= noseSegs; i++) {
    const theta = (i / noseSegs) * Math.PI * 0.5;
    profile.push([Math.max(0.002, shoulderR * Math.pow(Math.sin(theta), 0.92)), noseZ + (shoulderZ - noseZ) * (1 - Math.cos(theta))]);
  }
  const split = Math.max(0.05, Math.min(0.95, (wakePeakZ - shoulderZ) / Math.max(1e-4, tailZ - shoulderZ)));
  for (let i = 1; i <= wakeSegs; i++) {
    const u = i / wakeSegs;
    const r = u <= split
      ? shoulderR + (wakeMaxR - shoulderR) * smoothstep(0, split, u)
      : wakeMaxR + (tailR - wakeMaxR) * smoothstep(split, 1, u);
    profile.push([Math.max(0.002, r), shoulderZ + (tailZ - shoulderZ) * u]);
  }
  return profile;
}

function buildPlasmaShellGeometry(
  profile: readonly (readonly [number, number])[],
  radialSegs: number,
  colorStops: readonly (readonly [number, Color])[],
): BufferGeometry {
  const geom = new LatheGeometry(profile.map(([r, z]) => new Vector2(Math.max(0.002, r), z)), radialSegs);
  geom.rotateX(Math.PI * 0.5);
  const pos = geom.getAttribute('position');
  let zMin = Infinity, zMax = -Infinity;
  for (let i = 0; i < pos.count; i++) {
    const z = pos.getZ(i);
    if (z < zMin) zMin = z;
    if (z > zMax) zMax = z;
  }
  const span = Math.max(1e-4, zMax - zMin);
  const colors = new Float32Array(pos.count * 3);
  const c = new Color();
  for (let i = 0; i < pos.count; i++) {
    sampleGradient(colorStops, clamp01((pos.getZ(i) - zMin) / span), c);
    colors[i * 3] = c.r; colors[i * 3 + 1] = c.g; colors[i * 3 + 2] = c.b;
  }
  geom.setAttribute('color', new Float32BufferAttribute(colors, 3));
  geom.computeVertexNormals();
  return geom;
}

function sampleGradient(stops: readonly (readonly [number, Color])[], t: number, out: Color): void {
  if (t <= stops[0]![0]) { out.copy(stops[0]![1]); return; }
  const last = stops[stops.length - 1]!;
  if (t >= last[0]) { out.copy(last[1]); return; }
  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i]!, b = stops[i + 1]!;
    if (t >= a[0] && t <= b[0]) { out.copy(a[1]).lerp(b[1], (t - a[0]) / Math.max(1e-6, b[0] - a[0])); return; }
  }
  out.copy(last[1]);
}

function buildStripedCanopyGeometry(skirtRadiusM: number, heightM: number, gores: number): BufferGeometry {
  const profile: Vector2[] = [];
  for (let i = 0; i <= 9; i++) {
    const theta = (1 - i / 9) * (Math.PI * 0.48);
    profile.push(new Vector2(Math.max(skirtRadiusM * 0.12, skirtRadiusM * Math.sin(theta)), heightM * Math.cos(theta)));
  }
  const geom = new LatheGeometry(profile, gores * 2);
  geom.rotateX(Math.PI * 0.5);
  const pos = geom.getAttribute('position');
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const angle = (Math.atan2(pos.getY(i), pos.getX(i)) + TAU) % TAU;
    const col = Math.floor((angle / TAU) * gores) % 2 === 0 ? ORANGE : WHITE;
    colors[i * 3] = col.r; colors[i * 3 + 1] = col.g; colors[i * 3 + 2] = col.b;
  }
  geom.setAttribute('color', new Float32BufferAttribute(colors, 3));
  geom.computeVertexNormals();
  return geom;
}

function buildRiserLinesGeometry(skirtRadiusM: number, lineLengthM: number, strands: number): BufferGeometry {
  const bridleZ = lineLengthM * 0.22;
  const verts: number[] = [0, 0, 0, 0, 0, bridleZ];
  for (let i = 0; i < strands; i++) {
    const a = (TAU * i) / strands;
    verts.push(0, 0, bridleZ, skirtRadiusM * Math.cos(a), skirtRadiusM * Math.sin(a), lineLengthM);
  }
  const geom = new BufferGeometry();
  geom.setAttribute('position', new Float32BufferAttribute(verts, 3));
  return geom;
}

function buildEmberGeometry(r: number, len: number): BufferGeometry {
  const positions = new Float32Array(EMBER_COUNT * 3);
  const colors = new Float32Array(EMBER_COUNT * 3);
  for (let i = 0; i < EMBER_COUNT; i++) {
    const u = (i + 0.5) / EMBER_COUNT;
    const ang = i * 2.399963229728653;
    const rad = r * (0.95 + 1.05 * u);
    positions[i * 3] = Math.cos(ang) * rad;
    positions[i * 3 + 1] = Math.sin(ang) * rad;
    positions[i * 3 + 2] = -0.15 * r + u * len * 5.8;
    sampleGradient(EMBER_COLOR_STOPS, u, EMBER_SCRATCH);
    colors[i * 3] = EMBER_SCRATCH.r; colors[i * 3 + 1] = EMBER_SCRATCH.g; colors[i * 3 + 2] = EMBER_SCRATCH.b;
  }
  const geom = new BufferGeometry();
  geom.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geom.setAttribute('color', new Float32BufferAttribute(colors, 3));
  return geom;
}

/**
 * 3D reentry effects rig (WebGPU + WebGL2 compatible):
 * - High-resolution smooth bow-shock plasma envelope, ionized wake & trailing ember stream
 * - Deployable drogue chute + tri-canopy striped main parachute rig with risers
 *
 * Local frame matches Karman vessel body frame: heatshield at -Z, apex/wake/chutes toward +Z.
 */
export class ReentryEffectsRig extends Group {
  readonly plasmaGroup = new Group();
  readonly drogueGroup = new Group();
  readonly mainGroup = new Group();
  readonly plasmaLight: PointLight;
  readonly emberParticles: Points;

  private readonly innerShockMesh: Mesh;
  private readonly midSheathMesh: Mesh;
  private readonly outerWakeMesh: Mesh;
  private readonly innerShockMat: MeshBasicMaterial;
  private readonly midSheathMat: MeshBasicMaterial;
  private readonly outerWakeMat: MeshBasicMaterial;
  private readonly emberMat: PointsMaterial;
  private readonly canopyMat: MeshStandardMaterial;
  private readonly riserMat: LineBasicMaterial;
  private readonly mainCanopies: Group[] = [];
  private readonly capsuleRadiusM: number;
  private readonly capsuleLengthM: number;

  private clockSec = 0;
  private _plasmaIntensity = 0;
  private _drogueInflation = 0;
  private _mainInflation = 0;

  constructor(options: ReentryEffectsOptions = {}) {
    super();
    this.name = 'reentry-effects-rig';
    const r = Math.max(0.5, options.capsuleRadiusM ?? 1.95);
    const len = Math.max(1.0, options.capsuleLengthM ?? 3.4);
    this.capsuleRadiusM = r;
    this.capsuleLengthM = len;

    this.plasmaGroup.name = 'reentry-plasma-envelope';
    this.drogueGroup.name = 'reentry-drogue-chute';
    this.mainGroup.name = 'reentry-main-chutes';

    const makePlasmaMat = () => new MeshBasicMaterial({
      vertexColors: true, transparent: true, opacity: 0,
      blending: AdditiveBlending, depthWrite: false, side: DoubleSide,
    });

    const innerGeom = buildPlasmaShellGeometry(
      buildSmoothPlasmaProfile(-0.62 * r, 1.06 * r, -0.08 * r, 1.2 * r, 0.42 * len, 0.48 * r, 1.65 * len, 12, 12),
      48,
      [
        [0.0, new Color(0xfffdf5)], [0.16, new Color(0xffe08a)],
        [0.45, new Color(0xff7b1f)], [0.8, new Color(0x9e1a0c)], [1.0, new Color(0x000000)],
      ],
    );
    this.innerShockMat = makePlasmaMat();
    this.innerShockMesh = new Mesh(innerGeom, this.innerShockMat);
    this.innerShockMesh.name = 'plasma-bow-shock-core';

    const midGeom = buildPlasmaShellGeometry(
      buildSmoothPlasmaProfile(-0.78 * r, 1.24 * r, -0.02 * r, 1.52 * r, 0.85 * len, 0.68 * r, 3.0 * len, 12, 14),
      48,
      [
        [0.0, new Color(0xffae42)], [0.28, new Color(0xff4218)],
        [0.64, new Color(0xc41d4b)], [0.88, new Color(0x360828)], [1.0, new Color(0x000000)],
      ],
    );
    this.midSheathMat = makePlasmaMat();
    this.midSheathMesh = new Mesh(midGeom, this.midSheathMat);
    this.midSheathMesh.name = 'plasma-sheath-mid';

    const wakeGeom = buildPlasmaShellGeometry(
      buildSmoothPlasmaProfile(-0.94 * r, 1.48 * r, 0.06 * len, 2.15 * r, 2.75 * len, 0.16 * r, 6.4 * len, 12, 16),
      40,
      [
        [0.0, new Color(0xff6a24)], [0.24, new Color(0xd9306a)],
        [0.54, new Color(0x8e44ff)], [0.82, new Color(0x2f1266)], [1.0, new Color(0x000000)],
      ],
    );
    this.outerWakeMat = makePlasmaMat();
    this.outerWakeMesh = new Mesh(wakeGeom, this.outerWakeMat);
    this.outerWakeMesh.name = 'plasma-ionized-wake';

    this.emberMat = new PointsMaterial({
      vertexColors: true, size: 0.28 * r, sizeAttenuation: true,
      transparent: true, opacity: 0, blending: AdditiveBlending, depthWrite: false,
    });
    this.emberParticles = new Points(buildEmberGeometry(r, len), this.emberMat);
    this.emberParticles.name = 'plasma-trailing-embers';
    this.emberParticles.frustumCulled = false;

    this.plasmaLight = new PointLight(0xff9248, 0, r * 18, 1.6);
    this.plasmaLight.position.set(0, 0, -0.95 * r);
    this.plasmaLight.name = 'plasma-glow-light';

    this.plasmaGroup.add(
      this.innerShockMesh, this.midSheathMesh, this.outerWakeMesh, this.emberParticles, this.plasmaLight,
    );
    this.plasmaGroup.visible = false;

    this.canopyMat = new MeshStandardMaterial({ vertexColors: true, roughness: 0.72, metalness: 0.02, side: DoubleSide });
    this.riserMat = new LineBasicMaterial({ color: 0xd9dee6, transparent: true, opacity: 0.9 });

    const drogueRadius = r * 1.35;
    const drogueLineLen = len * 2.6;
    const drogueCanopy = new Mesh(buildStripedCanopyGeometry(drogueRadius, drogueRadius * 0.65, 12), this.canopyMat);
    drogueCanopy.position.z = drogueLineLen;
    drogueCanopy.name = 'drogue-canopy';
    const drogueRisers = new LineSegments(buildRiserLinesGeometry(drogueRadius, drogueLineLen, 8), this.riserMat);
    drogueRisers.name = 'drogue-risers';
    this.drogueGroup.position.set(0, 0, len);
    this.drogueGroup.add(drogueCanopy, drogueRisers);
    this.drogueGroup.visible = false;

    const mainRadius = r * 3.1;
    const mainLineLen = len * 5.2;
    const mainCanopyGeom = buildStripedCanopyGeometry(mainRadius, mainRadius * 0.58, 16);
    const mainRiserGeom = buildRiserLinesGeometry(mainRadius, mainLineLen, 8);
    this.mainGroup.position.set(0, 0, len);

    for (let i = 0; i < 3; i++) {
      const az = (TAU * i) / 3;
      const cluster = new Group();
      cluster.name = `main-chute-${i + 1}`;
      const canopy = new Mesh(mainCanopyGeom, this.canopyMat);
      canopy.position.z = mainLineLen;
      cluster.add(canopy, new LineSegments(mainRiserGeom, this.riserMat));
      cluster.rotation.set(Math.sin(az) * 0.27, -Math.cos(az) * 0.27, 0);
      this.mainCanopies.push(cluster);
      this.mainGroup.add(cluster);
    }
    this.mainGroup.visible = false;

    this.add(this.plasmaGroup, this.drogueGroup, this.mainGroup);
  }

  get plasmaIntensity(): number { return this._plasmaIntensity; }
  get drogueInflation(): number { return this._drogueInflation; }
  get mainInflation(): number { return this._mainInflation; }

  update(state: ReentryEffectsState, dtSec: number): void {
    const dt = Number.isFinite(dtSec) && dtSec > 0 ? Math.min(dtSec, 0.25) : 0;
    this.clockSec += dt;

    const intensity = plasmaIntensityFromFlux(state.heatFluxWM2);
    this._plasmaIntensity = intensity;
    this.plasmaGroup.visible = intensity > 0.002;
    if (this.plasmaGroup.visible) {
      const shimmer = 0.9 + 0.06 * Math.sin(this.clockSec * 29.0) + 0.04 * Math.sin(this.clockSec * 47.3);
      const pulse = 0.94 + 0.06 * Math.cos(this.clockSec * 17.3);
      const machBoost = 1 + 0.035 * Math.min(25, Math.max(0, Number.isFinite(state.mach ?? 0) ? (state.mach ?? 0) : 0));

      this.innerShockMat.opacity = clamp01(intensity * 0.94 * shimmer);
      this.midSheathMat.opacity = clamp01(intensity * 0.65 * pulse);
      this.outerWakeMat.opacity = clamp01(Math.pow(intensity, 1.15) * 0.46 * shimmer);
      this.emberMat.opacity = clamp01(intensity * 0.85 * shimmer);

      const radial = 0.96 + 0.14 * intensity;
      this.innerShockMesh.scale.set(radial, radial, 0.9 + 0.35 * intensity);
      this.midSheathMesh.scale.set(radial * 1.03, radial * 1.03, 0.85 + 0.55 * intensity * pulse);
      this.outerWakeMesh.scale.set(radial * 1.06, radial * 1.06, (0.75 + 0.75 * intensity) * machBoost);
      this.midSheathMesh.rotation.z = -this.clockSec * 0.85;
      this.outerWakeMesh.rotation.z = this.clockSec * 1.4;
      this.plasmaLight.intensity = intensity * 14 * shimmer;

      const emberPos = this.emberParticles.geometry.getAttribute('position') as Float32BufferAttribute;
      const emberCol = this.emberParticles.geometry.getAttribute('color') as Float32BufferAttribute;
      const wakeSpan = this.capsuleLengthM * (4.6 + 1.8 * intensity) * machBoost;
      for (let i = 0; i < EMBER_COUNT; i++) {
        const speed = 1.25 + 0.85 * ((i * 7) % 11) / 10;
        const u = (i / EMBER_COUNT + this.clockSec * speed) % 1;
        const ang = i * 2.399963229728653 + u * 1.8 + this.clockSec * (0.6 - 1.2 * (i % 2));
        const rad = this.capsuleRadiusM * (0.98 + 1.25 * Math.pow(u, 0.72) * (0.85 + 0.3 * ((i * 5) % 7) / 6));
        emberPos.setXYZ(i, Math.cos(ang) * rad, Math.sin(ang) * rad, -0.1 * this.capsuleRadiusM + u * wakeSpan);
        sampleGradient(EMBER_COLOR_STOPS, u, EMBER_SCRATCH);
        emberCol.setXYZ(i, EMBER_SCRATCH.r, EMBER_SCRATCH.g, EMBER_SCRATCH.b);
      }
      emberPos.needsUpdate = true;
      emberCol.needsUpdate = true;
    } else {
      this.plasmaLight.intensity = 0;
      this.emberMat.opacity = 0;
    }

    const fallbackChute = clamp01(state.chuteDeploy01 ?? 0);
    const drogueRaw = state.drogueDeploy01 !== undefined
      ? clamp01(state.drogueDeploy01)
      : state.chuteState === 'drogue' ? fallbackChute : 0;
    const mainRaw = state.mainDeploy01 !== undefined
      ? clamp01(state.mainDeploy01)
      : state.chuteState === 'main' || (state.chuteState === undefined && state.drogueDeploy01 === undefined)
        ? fallbackChute : 0;

    const drogueVis = drogueRaw * (1 - smoothstep(0.15, 0.7, mainRaw));
    this._drogueInflation = drogueVis;
    this.drogueGroup.visible = drogueVis > 0.005;
    if (this.drogueGroup.visible) {
      const stretch = 0.15 + 0.85 * smoothstep(0, 0.45, drogueVis);
      const bloom = 0.08 + 0.92 * smoothstep(0.15, 1, drogueVis);
      this.drogueGroup.scale.set(bloom, bloom, stretch);
      this.drogueGroup.rotation.x = Math.sin(this.clockSec * 2.1) * 0.04 * drogueVis;
      this.drogueGroup.rotation.y = Math.cos(this.clockSec * 1.7) * 0.04 * drogueVis;
    }

    this._mainInflation = mainRaw;
    this.mainGroup.visible = mainRaw > 0.005;
    if (this.mainGroup.visible) {
      const stretch = 0.12 + 0.88 * smoothstep(0, 0.35, mainRaw);
      const bloom = 0.06 + 0.94 * smoothstep(0.25, 1, mainRaw);
      this.mainGroup.scale.set(bloom, bloom, stretch);
      this.mainGroup.position.z = this.capsuleLengthM;
      this.mainGroup.rotation.x = Math.sin(this.clockSec * 0.95) * 0.035 * mainRaw;
      this.mainGroup.rotation.y = Math.cos(this.clockSec * 0.78) * 0.035 * mainRaw;
      const spread = 0.12 + 0.16 * bloom;
      for (let i = 0; i < this.mainCanopies.length; i++) {
        const az = (TAU * i) / 3;
        this.mainCanopies[i]!.rotation.set(Math.sin(az) * spread, -Math.cos(az) * spread, 0);
      }
    }
  }

  dispose(): void {
    this.removeFromParent();
    const geometries = new Set<BufferGeometry>();
    const materials = new Set<Material>();
    this.traverse(node => {
      if (node instanceof Mesh || node instanceof LineSegments || node instanceof Points) {
        geometries.add(node.geometry);
        for (const mat of [node.material].flat()) materials.add(mat);
      }
    });
    geometries.forEach(g => g.dispose());
    materials.forEach(m => m.dispose());
    this.plasmaLight.dispose();
    this.mainCanopies.length = 0;
    this.clear();
  }
}
