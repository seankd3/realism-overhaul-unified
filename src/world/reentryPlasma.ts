import {
  AdditiveBlending, BufferGeometry, Color, DoubleSide, Float32BufferAttribute, Group,
  LatheGeometry, LineBasicMaterial, LineSegments, Material, Mesh, MeshBasicMaterial,
  MeshStandardMaterial, PointLight, Vector2,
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

function clamp01(v: number): number {
  return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0;
}

function smoothstep(lo: number, hi: number, x: number): number {
  if (!Number.isFinite(x) || hi <= lo) return 0;
  const t = Math.min(1, Math.max(0, (x - lo) / (hi - lo)));
  return t * t * (3 - 2 * t);
}

/** Maps live stagnation heat flux (W/m²) to normalized plasma intensity 0..1 above 80 kW/m². */
export function plasmaIntensityFromFlux(heatFluxWM2: number): number {
  return smoothstep(PLASMA_ONSET_FLUX_WM2, PLASMA_SATURATION_FLUX_WM2, heatFluxWM2);
}

/**
 * Builds an axis-aligned (+Z trailing wake, -Z bow nose) parabolic/hyperbolic plasma shell
 * with vertex colors graduated along its axial profile.
 */
function buildPlasmaShellGeometry(
  profile: readonly (readonly [number, number])[],
  radialSegs: number,
  colorStops: readonly (readonly [number, Color])[],
): BufferGeometry {
  const pts = profile.map(([r, z]) => new Vector2(Math.max(0.002, r), z));
  const geom = new LatheGeometry(pts, radialSegs);
  // LatheGeometry revolves around +Y; rotate +90 deg around X so lathe +Y maps to +Z.
  geom.rotateX(Math.PI * 0.5);
  const pos = geom.getAttribute('position');
  let zMin = Infinity;
  let zMax = -Infinity;
  for (let i = 0; i < pos.count; i++) {
    const z = pos.getZ(i);
    if (z < zMin) zMin = z;
    if (z > zMax) zMax = z;
  }
  const span = Math.max(1e-4, zMax - zMin);
  const colors = new Float32Array(pos.count * 3);
  const c = new Color();
  for (let i = 0; i < pos.count; i++) {
    const t = clamp01((pos.getZ(i) - zMin) / span);
    sampleGradient(colorStops, t, c);
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  geom.setAttribute('color', new Float32BufferAttribute(colors, 3));
  geom.computeVertexNormals();
  return geom;
}

function sampleGradient(stops: readonly (readonly [number, Color])[], t: number, out: Color): void {
  const first = stops[0]!;
  const last = stops[stops.length - 1]!;
  if (t <= first[0]) { out.copy(first[1]); return; }
  if (t >= last[0]) { out.copy(last[1]); return; }
  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i]!;
    const b = stops[i + 1]!;
    if (t >= a[0] && t <= b[0]) {
      const f = (t - a[0]) / Math.max(1e-6, b[0] - a[0]);
      out.copy(a[1]).lerp(b[1], f);
      return;
    }
  }
  out.copy(last[1]);
}

/**
 * Builds a hemispherical-conical parachute canopy centered on +Z with alternating
 * orange-and-white gore stripes baked into vertex colors.
 */
function buildStripedCanopyGeometry(
  skirtRadiusM: number,
  heightM: number,
  gores: number,
): BufferGeometry {
  const profile: Vector2[] = [];
  const rings = 9;
  for (let i = 0; i <= rings; i++) {
    const u = i / rings;
    // Open vent at apex (u = 1), flared skirt at u = 0.
    const theta = (1 - u) * (Math.PI * 0.48);
    const r = Math.max(skirtRadiusM * 0.12, skirtRadiusM * Math.sin(theta));
    const y = heightM * Math.cos(theta);
    profile.push(new Vector2(r, y));
  }
  const radialSegs = gores * 2;
  const geom = new LatheGeometry(profile, radialSegs);
  geom.rotateX(Math.PI * 0.5);
  const pos = geom.getAttribute('position');
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const angle = (Math.atan2(y, x) + TAU) % TAU;
    const goreIdx = Math.floor((angle / TAU) * gores);
    const col = goreIdx % 2 === 0 ? ORANGE : WHITE;
    colors[i * 3] = col.r;
    colors[i * 3 + 1] = col.g;
    colors[i * 3 + 2] = col.b;
  }
  geom.setAttribute('color', new Float32BufferAttribute(colors, 3));
  geom.computeVertexNormals();
  return geom;
}

/** Builds suspension shroud lines from the riser confluence (0,0,0) to canopy skirt rim at z = lineLengthM. */
function buildRiserLinesGeometry(skirtRadiusM: number, lineLengthM: number, strands: number): BufferGeometry {
  const verts: number[] = [];
  const bridleZ = lineLengthM * 0.22;
  verts.push(0, 0, 0, 0, 0, bridleZ);
  for (let i = 0; i < strands; i++) {
    const a = (TAU * i) / strands;
    const x = skirtRadiusM * Math.cos(a);
    const y = skirtRadiusM * Math.sin(a);
    verts.push(0, 0, bridleZ, x, y, lineLengthM);
  }
  const geom = new BufferGeometry();
  geom.setAttribute('position', new Float32BufferAttribute(verts, 3));
  return geom;
}

/**
 * 3D reentry effects rig (WebGPU + WebGL2 compatible):
 * - Multi-shell orange-white-violet bow-shock plasma envelope + trailing ionized wake
 * - Deployable drogue chute + tri-canopy striped main parachute rig with risers
 *
 * Local frame matches Karman vessel body frame: heatshield at -Z, apex/wake/chutes toward +Z.
 */
export class ReentryEffectsRig extends Group {
  readonly plasmaGroup = new Group();
  readonly drogueGroup = new Group();
  readonly mainGroup = new Group();
  readonly plasmaLight: PointLight;

  private readonly innerShockMesh: Mesh;
  private readonly midSheathMesh: Mesh;
  private readonly outerWakeMesh: Mesh;
  private readonly innerShockMat: MeshBasicMaterial;
  private readonly midSheathMat: MeshBasicMaterial;
  private readonly outerWakeMat: MeshBasicMaterial;
  private readonly canopyMat: MeshStandardMaterial;
  private readonly riserMat: LineBasicMaterial;
  private readonly mainCanopies: Group[] = [];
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
    this.capsuleLengthM = len;

    this.plasmaGroup.name = 'reentry-plasma-envelope';
    this.drogueGroup.name = 'reentry-drogue-chute';
    this.mainGroup.name = 'reentry-main-chutes';

    const innerGeom = buildPlasmaShellGeometry(
      [
        [0.01, -0.58 * r], [0.55 * r, -0.48 * r], [1.02 * r, -0.18 * r],
        [1.18 * r, 0.35 * len], [1.06 * r, 0.95 * len], [0.65 * r, 1.55 * len],
      ],
      28,
      [
        [0.0, new Color(0xfffaf0)],
        [0.25, new Color(0xffc966)],
        [0.62, new Color(0xff6b1a)],
        [1.0, new Color(0x3a0f00)],
      ],
    );
    this.innerShockMat = new MeshBasicMaterial({
      vertexColors: true, transparent: true, opacity: 0,
      blending: AdditiveBlending, depthWrite: false, side: DoubleSide,
    });
    this.innerShockMesh = new Mesh(innerGeom, this.innerShockMat);
    this.innerShockMesh.name = 'plasma-bow-shock-core';

    const midGeom = buildPlasmaShellGeometry(
      [
        [0.01, -0.76 * r], [0.72 * r, -0.62 * r], [1.22 * r, -0.12 * r],
        [1.45 * r, 0.65 * len], [1.35 * r, 1.65 * len], [0.82 * r, 2.75 * len],
      ],
      28,
      [
        [0.0, new Color(0xff9c33)],
        [0.35, new Color(0xff4a12)],
        [0.72, new Color(0xb82442)],
        [1.0, new Color(0x16041c)],
      ],
    );
    this.midSheathMat = new MeshBasicMaterial({
      vertexColors: true, transparent: true, opacity: 0,
      blending: AdditiveBlending, depthWrite: false, side: DoubleSide,
    });
    this.midSheathMesh = new Mesh(midGeom, this.midSheathMat);
    this.midSheathMesh.name = 'plasma-sheath-mid';

    const wakeGeom = buildPlasmaShellGeometry(
      [
        [0.01, -0.92 * r], [0.88 * r, -0.7 * r], [1.46 * r, 0.05 * len],
        [1.82 * r, 1.2 * len], [2.1 * r, 2.9 * len], [1.35 * r, 4.8 * len], [0.22 * r, 6.2 * len],
      ],
      24,
      [
        [0.0, new Color(0xff7722)],
        [0.3, new Color(0xd93870)],
        [0.65, new Color(0x8838ff)],
        [1.0, new Color(0x0b041c)],
      ],
    );
    this.outerWakeMat = new MeshBasicMaterial({
      vertexColors: true, transparent: true, opacity: 0,
      blending: AdditiveBlending, depthWrite: false, side: DoubleSide,
    });
    this.outerWakeMesh = new Mesh(wakeGeom, this.outerWakeMat);
    this.outerWakeMesh.name = 'plasma-ionized-wake';

    this.plasmaLight = new PointLight(0xff8c42, 0, r * 18, 1.6);
    this.plasmaLight.position.set(0, 0, -0.95 * r);
    this.plasmaLight.name = 'plasma-glow-light';

    this.plasmaGroup.add(this.innerShockMesh, this.midSheathMesh, this.outerWakeMesh, this.plasmaLight);
    this.plasmaGroup.visible = false;

    this.canopyMat = new MeshStandardMaterial({
      vertexColors: true, roughness: 0.72, metalness: 0.02, side: DoubleSide,
    });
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
      const risers = new LineSegments(mainRiserGeom, this.riserMat);
      cluster.add(canopy, risers);
      // Cant each canopy outward symmetrically at 120 deg spacing.
      const tilt = 0.27;
      cluster.rotation.set(Math.sin(az) * tilt, -Math.cos(az) * tilt, 0);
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
      const shimmer = 0.92 + 0.08 * Math.sin(this.clockSec * 29.0);
      const pulse = 0.95 + 0.05 * Math.cos(this.clockSec * 17.3);
      const machBoost = 1 + 0.035 * Math.min(25, Math.max(0, Number.isFinite(state.mach ?? 0) ? (state.mach ?? 0) : 0));

      this.innerShockMat.opacity = clamp01(intensity * 0.92 * shimmer);
      this.midSheathMat.opacity = clamp01(intensity * 0.62 * pulse);
      this.outerWakeMat.opacity = clamp01(Math.pow(intensity, 1.15) * 0.44 * shimmer);

      const radial = 0.96 + 0.14 * intensity;
      this.innerShockMesh.scale.set(radial, radial, 0.9 + 0.35 * intensity);
      this.midSheathMesh.scale.set(radial * 1.03, radial * 1.03, 0.85 + 0.55 * intensity * pulse);
      this.outerWakeMesh.scale.set(radial * 1.06, radial * 1.06, (0.75 + 0.75 * intensity) * machBoost);
      this.outerWakeMesh.rotation.z = this.clockSec * 1.4;
      this.plasmaLight.intensity = intensity * 14 * shimmer;
    } else {
      this.plasmaLight.intensity = 0;
    }

    const fallbackChute = clamp01(state.chuteDeploy01 ?? 0);
    const drogueRaw = state.drogueDeploy01 !== undefined
      ? clamp01(state.drogueDeploy01)
      : state.chuteState === 'drogue' ? fallbackChute : 0;
    const mainRaw = state.mainDeploy01 !== undefined
      ? clamp01(state.mainDeploy01)
      : state.chuteState === 'main' || (state.chuteState === undefined && state.drogueDeploy01 === undefined)
        ? fallbackChute : 0;

    // Fade drogue away cleanly once main canopies inflate.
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
      if (node instanceof Mesh || node instanceof LineSegments) {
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
