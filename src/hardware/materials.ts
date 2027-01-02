import * as THREE from 'three/webgpu';
import type { MaterialId, SurfaceDetailPreset } from '../contracts/hardware.ts';
import { MATERIALS } from '../data/materials.ts';

const size = 256;
const tau = Math.PI * 2;
const clamp = (x: number) => Math.max(0, Math.min(1, x));
const edge = (x: number) => Math.abs(x - Math.round(x));
const ridge = (x: number, width: number) => clamp(1 - edge(x) / width);

// Periodic hammered facets. Distance to the second-nearest crease seed gives
// hard foil folds without a visible edge when the blanket is tiled.
function foil(u: number, v: number): number {
  const x = u * 9, y = v * 9;
  let first = Infinity, second = Infinity;
  for (let j = Math.floor(y) - 1; j <= Math.floor(y) + 1; j++) {
    for (let i = Math.floor(x) - 1; i <= Math.floor(x) + 1; i++) {
      const seed = (i + 9) % 9 * 13 + (j + 9) % 9 * 47;
      const dx = x - i - 0.5 - 0.41 * Math.sin(seed);
      const dy = y - j - 0.5 - 0.41 * Math.cos(seed * 17);
      const d = dx * dx + dy * dy;
      second = Math.min(second, Math.max(first, d));
      first = Math.min(first, d);
    }
  }
  return Math.sqrt(second) - Math.sqrt(first);
}

// Linear albedo gain, microsurface height (texels), roughness and metalness gains.
type Finish = (u: number, v: number, grain: number) => [number, number, number, number];

const finishes: Record<SurfaceDetailPreset, Finish> = {
  'painted-panels': (u, v, grain) => {
    const seam = Math.max(ridge(u, 0.009), ridge(v, 0.008));
    const d = Math.min(
      Math.hypot(edge(u) - 0.032, edge(v * 10 + 0.5) / 10),
      Math.hypot(edge(v) - 0.032, edge(u * 10 + 0.5) / 10),
    );
    const fastener = clamp(1 - Math.abs(d - 0.009) * 200);
    return [0.99 - 0.46 * seam - 0.39 * fastener + 0.02 * grain,
      -0.42 * seam - 0.22 * fastener + 0.24 * clamp(1 - d * 100), 0.98 - 0.3 * fastener, 1];
  },
  'welded-alloy': (u, v, grain) => {
    const weld = ridge(v, 0.022) * (0.86 + 0.14 * Math.cos(48 * tau * u));
    const brush = Math.sin(tau * (v * 94 + 0.1 * Math.sin(tau * u)));
    const seam = ridge(u, 0.007);
    return [0.94 + 0.03 * brush - 0.19 * weld - 0.37 * seam,
      0.65 * weld + 0.025 * brush - 0.4 * seam, 0.89 + 0.09 * grain, 1 - 0.25 * weld];
  },
  'rolled-stainless': (u, v, grain) => {
    const weld = ridge(v, 0.014), roll = Math.cos(tau * v * 77);
    return [0.95 + 0.042 * roll - 0.25 * weld, 0.42 * weld + 0.02 * roll,
      0.88 + 0.09 * grain + 0.03 * Math.sin(tau * u), 1 - 0.15 * weld];
  },
  'cryo-foam-ribs': (u, v, grain) => {
    const rib = ridge(4 * v + 0.015 * Math.sin(tau * u), 0.09);
    return [0.9 + 0.1 * grain - 0.19 * rib, 0.21 * grain - 0.95 * rib, 0.97 + 0.03 * grain, 0];
  },
  'carbon-weave': (u, v, grain) => {
    const x = u * 24, y = v * 24;
    const across = (Math.floor(x) + Math.floor(y)) % 4 < 2;
    const strand = Math.sin(Math.PI * edge(across ? x : y));
    return [0.61 + 0.25 * strand + (across ? 0.13 : 0), 0.48 * strand + grain * 0.025,
      across ? 0.69 : 1, 0.73 + 0.27 * strand];
  },
  'crinkled-foil': (u, v, grain) => {
    const fold = foil(u, v);
    return [0.82 + fold * 0.18, 3.2 * fold + 0.12 * grain, 0.86 + grain * 0.13, 0.9 + fold * 0.1];
  },
  'tps-tiles': (u, v, grain) => {
    const joint = Math.max(ridge(u * 2 + Math.floor(v * 2) / 2, 0.035), ridge(v * 2, 0.035));
    return [0.87 + grain * 0.12 - 0.58 * joint, grain * 0.12 - 1.1 * joint, 0.97 + 0.03 * grain, 1];
  },
  'regen-channels': (u, v, grain) => {
    const channel = ridge(u * 16, 0.22), band = ridge(v, 0.035);
    return [0.95 - 0.39 * channel - 0.18 * band, -0.63 * channel + 0.45 * band,
      0.79 + 0.18 * channel + 0.03 * grain, 1 - 0.23 * channel];
  },
  'optical-glass': (u, v, grain) => [
    0.97 + 0.03 * Math.cos(tau * v), 0.001 * Math.sin(tau * u) + 0.0006 * grain,
    0.96 + 0.04 * grain, 0.98 + 0.02 * grain,
  ],
};

function texture(data: Uint8Array, name: string): THREE.DataTexture {
  const map = new THREE.DataTexture(data, size, size);
  map.name = name;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.generateMipmaps = true;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.anisotropy = 4;
  map.needsUpdate = true;
  return map;
}

function bake(preset: SurfaceDetailPreset) {
  const height = new Float32Array(size * size);
  const color = new Uint8Array(height.length * 4);
  const orm = new Uint8Array(color.length);
  const normals = new Uint8Array(color.length);
  const finish = finishes[preset];
  let seed = 421;
  for (let i = 0; i < height.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const grain = seed / 0x80000000 - 1;
    const [gain, h, rough, metal] = finish(i % size / size, Math.floor(i / size) / size, grain);
    height[i] = h;
    const k = i * 4;
    color[k] = color[k + 1] = color[k + 2] = Math.round(255 * clamp(gain));
    color[k + 3] = orm[k] = orm[k + 3] = 255;
    orm[k + 1] = Math.round(255 * clamp(rough));
    orm[k + 2] = Math.round(255 * clamp(metal));
  }

  const at = (x: number, y: number) => height[(y + size) % size * size + (x + size) % size]!;
  for (let i = 0; i < height.length; i++) {
    const x = i % size, y = Math.floor(i / size);
    const dx = at(x - 1, y) - at(x + 1, y), dy = at(x, y - 1) - at(x, y + 1);
    const scale = 127.5 / Math.sqrt(dx * dx + dy * dy + 4);
    normals[4 * i] = Math.round(127.5 + dx * scale);
    normals[4 * i + 1] = Math.round(127.5 + dy * scale);
    normals[4 * i + 2] = Math.round(127.5 + 2 * scale);
    normals[4 * i + 3] = 255;
  }

  const packed = texture(orm, preset + '/roughness-metalness');
  return {
    map: texture(color, preset + '/linear-albedo'),
    normalMap: texture(normals, preset + '/normal'),
    roughnessMap: packed,
    metalnessMap: packed,
  };
}

const maps = new Map<SurfaceDetailPreset, ReturnType<typeof bake>>();
const library = new Map<MaterialId, THREE.MeshPhysicalMaterial>();

/** Shared, immutable at the point of use. Geometry owns the UV scale. */
export function getMaterial(id: MaterialId): THREE.MeshPhysicalMaterial {
  const cached = library.get(id);
  if (cached) return cached;
  const { pbr, detailPreset } = MATERIALS[id];
  const detail = maps.get(detailPreset) ?? bake(detailPreset);
  maps.set(detailPreset, detail);
  const material = new THREE.MeshPhysicalMaterial({
    name: id,
    color: pbr.albedoHex,
    emissive: pbr.emissiveHex ?? '#000000',
    roughness: pbr.roughness,
    metalness: pbr.metalness,
    clearcoat: pbr.clearcoat,
    clearcoatRoughness: pbr.roughness * 0.7,
    ...detail,
    ...(id === 'glass' && { transparent: true, opacity: 0.68, depthWrite: false, ior: 1.46 }),
  });
  library.set(id, material);
  return material;
}
