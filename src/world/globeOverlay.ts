import {
  BufferGeometry, ClampToEdgeWrapping, DataTexture, Float32BufferAttribute, Group, Line,
  LineBasicMaterial, LineSegments, LinearFilter, Mesh, MeshStandardMaterial, PerspectiveCamera,
  RepeatWrapping, RGBAFormat, SphereGeometry, UnsignedByteType, Vector3,
  type Camera, type Material, type Texture,
} from 'three/webgpu';
import { FRONTIER_AIRFIELDS, FRONTIER_AIRFIELD_LIST, type FrontierAirfieldDef, type FrontierAirfieldId } from '../data/frontierNetwork.ts';
import { DEFAULT_WORLD_PACK_ID, WORLD_PACKS, packBody } from '../data/karmanSystem.ts';
import { MAP_METERS_PER_UNIT } from './orbitMap.ts';

const DEG = Math.PI / 180;
const TAU = Math.PI * 2;
const FOG_TEX_WIDTH = 256;
const FOG_TEX_HEIGHT = 128;
const ARC_SEGMENTS = 36;
const RING_SEGMENTS = 48;
const GPS_ORBIT_SCALE = 1.38;
const GPS_INCLINATION_RAD = 55 * DEG;
const DEFAULT_PACK = WORLD_PACKS[DEFAULT_WORLD_PACK_ID];

export type GlobeOverlayWorldId = 'aurelia' | 'cinder' | 'veridis' | 'kestrel';
export interface GlobeOverlayRegionInput { readonly latDeg: number; readonly lonDeg: number; readonly radiusKm: number; }
export interface GlobeOverlaySwathInput { readonly maxLatDeg: number; }
export interface GlobeOverlayWorldInput { readonly regions: readonly GlobeOverlayRegionInput[]; readonly swaths: readonly GlobeOverlaySwathInput[]; }
export interface GlobeOverlayStateInput {
  readonly worlds: Readonly<Record<GlobeOverlayWorldId, GlobeOverlayWorldInput>>;
  readonly satellites: { readonly mappingSats: number; readonly weatherSats: number; readonly gpsSats: number; readonly commsSats: number };
  readonly controlCenterLevel: 1 | 2 | 3;
}
export interface GlobeStormCell { readonly id?: string; readonly latDeg: number; readonly lonDeg: number; readonly radiusKm: number; readonly intensity?: number; }
export interface GlobeOverlayUpdateOptions {
  readonly worldId: GlobeOverlayWorldId;
  readonly provenRouteIds?: readonly string[];
  readonly stormCells?: readonly GlobeStormCell[];
  readonly cameraDistanceUnits?: number;
}
export interface ProjectedAirfieldMarker {
  readonly id: FrontierAirfieldId; readonly name: string; readonly role: 'hub' | 'outpost';
  readonly x: number; readonly y: number; readonly visible: boolean;
}

export function globeRadiusUnitsForWorld(worldId: GlobeOverlayWorldId): number {
  return packBody(DEFAULT_PACK, worldId).radiusM / MAP_METERS_PER_UNIT;
}

/** Matches OrbitMapScene ECI Z-up -> Three Y-up convention at MAP_METERS_PER_UNIT. */
export function latLonToGlobePosition(latDeg: number, lonDeg: number, radiusUnits: number, out = new Vector3()): Vector3 {
  const lat = latDeg * DEG, lon = lonDeg * DEG, cosLat = Math.cos(lat);
  return out.set(radiusUnits * cosLat * Math.cos(lon), radiusUnits * Math.sin(lat), -radiusUnits * cosLat * Math.sin(lon));
}

function sphericalDistanceRad(lat1Deg: number, lon1Deg: number, lat2Deg: number, lon2Deg: number): number {
  const phi1 = lat1Deg * DEG, phi2 = lat2Deg * DEG;
  const h = Math.sin(((lat2Deg - lat1Deg) * DEG) * 0.5) ** 2 + Math.cos(phi1) * Math.cos(phi2) * Math.sin(((lon2Deg - lon1Deg) * DEG) * 0.5) ** 2;
  return 2 * Math.asin(Math.min(1, Math.sqrt(Math.max(0, h))));
}

function isWorldPointExplored(world: GlobeOverlayWorldInput, worldRadiusKm: number, latDeg: number, lonDeg: number): boolean {
  for (const swath of world.swaths) if (Math.abs(latDeg) <= swath.maxLatDeg) return true;
  for (const r of world.regions) if (sphericalDistanceRad(latDeg, lonDeg, r.latDeg, r.lonDeg) * worldRadiusKm <= r.radiusKm + 1e-6) return true;
  return false;
}

function isCorridorProven(provenIds: ReadonlySet<string>, fromId: FrontierAirfieldId, toId: FrontierAirfieldId): boolean {
  const fwd = `${fromId}->${toId}`, rev = `${toId}->${fromId}`;
  for (const id of provenIds) if (id === fwd || id === rev || id.endsWith(`:${fwd}`) || id.endsWith(`:${rev}`)) return true;
  return false;
}

function makeLineGeometry(pts: number[]): BufferGeometry {
  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(pts, 3));
  return geo;
}

function buildSurfaceRingGeometry(latDeg: number, lonDeg: number, angularRadiusRad: number, surfaceRadiusUnits: number, segments = RING_SEGMENTS): BufferGeometry {
  const center = latLonToGlobePosition(latDeg, lonDeg, 1);
  const ref = Math.abs(center.y) < 0.9 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0);
  const tangent = new Vector3().crossVectors(ref, center).normalize();
  const bitangent = new Vector3().crossVectors(center, tangent).normalize();
  const clamped = Math.min(Math.PI * 0.49, Math.max(0.002, angularRadiusRad));
  const cosR = Math.cos(clamped), sinR = Math.sin(clamped);
  const pts: number[] = [];
  for (let i = 0; i <= segments; i++) {
    const a = (TAU * i) / segments, ca = Math.cos(a), sa = Math.sin(a);
    pts.push(
      surfaceRadiusUnits * (center.x * cosR + (tangent.x * ca + bitangent.x * sa) * sinR),
      surfaceRadiusUnits * (center.y * cosR + (tangent.y * ca + bitangent.y * sa) * sinR),
      surfaceRadiusUnits * (center.z * cosR + (tangent.z * ca + bitangent.z * sa) * sinR),
    );
  }
  return makeLineGeometry(pts);
}

function buildCorridorArcGeometry(from: FrontierAirfieldDef, to: FrontierAirfieldDef, radiusUnits: number, dashed: boolean): BufferGeometry {
  const p0 = latLonToGlobePosition(from.latDeg, from.lonDeg, 1);
  const p1 = latLonToGlobePosition(to.latDeg, to.lonDeg, 1);
  const omega = Math.acos(Math.max(-1, Math.min(1, p0.dot(p1)))), sinOmega = Math.sin(omega);
  const pts: number[] = [];
  const sample = (t: number) => {
    const w0 = sinOmega > 1e-6 ? Math.sin((1 - t) * omega) / sinOmega : 1 - t;
    const w1 = sinOmega > 1e-6 ? Math.sin(t * omega) / sinOmega : t;
    const lift = radiusUnits * (1.011 + 0.024 * Math.sin(Math.PI * t));
    pts.push(lift * (p0.x * w0 + p1.x * w1), lift * (p0.y * w0 + p1.y * w1), lift * (p0.z * w0 + p1.z * w1));
  };
  if (dashed) for (let i = 0; i < ARC_SEGMENTS; i += 2) { sample(i / ARC_SEGMENTS); sample(Math.min(1, (i + 1) / ARC_SEGMENTS)); }
  else for (let i = 0; i <= ARC_SEGMENTS; i++) sample(i / ARC_SEGMENTS);
  return makeLineGeometry(pts);
}

function buildOrbitRingGeometry(orbitRadiusUnits: number, inclinationRad: number, raanRad: number): BufferGeometry {
  const cosI = Math.cos(inclinationRad), sinI = Math.sin(inclinationRad), cosO = Math.cos(raanRad), sinO = Math.sin(raanRad);
  const pts: number[] = [];
  for (let i = 0; i <= RING_SEGMENTS; i++) {
    const u = (TAU * i) / RING_SEGMENTS, cu = Math.cos(u), su = Math.sin(u);
    pts.push(orbitRadiusUnits * (cosO * cu - sinO * su * cosI), orbitRadiusUnits * (su * sinI), -orbitRadiusUnits * (sinO * cu + cosO * su * cosI));
  }
  return makeLineGeometry(pts);
}

function clearDynamicGroup(group: Group): void {
  for (const child of [...group.children]) {
    if (child instanceof Mesh || child instanceof Line || child instanceof LineSegments) child.geometry.dispose();
    group.remove(child);
  }
}

export class GlobeOverlayRig extends Group {
  readonly fogMesh: Mesh;
  readonly fogTexture: DataTexture;
  readonly airfieldGroup = new Group();
  readonly corridorGroup = new Group();
  readonly radarRingGroup = new Group();
  readonly stormGroup = new Group();
  readonly gpsGroup = new Group();

  private readonly fogBytes = new Uint8Array(FOG_TEX_WIDTH * FOG_TEX_HEIGHT * 4);
  private readonly fogMaterial: MeshStandardMaterial;
  private readonly hubMarkerMat: MeshStandardMaterial;
  private readonly outpostMarkerMat: MeshStandardMaterial;
  private readonly provenArcMat: LineBasicMaterial;
  private readonly unprovenArcMat: LineBasicMaterial;
  private readonly radarRingMat: LineBasicMaterial;
  private readonly stormRingMat: LineBasicMaterial;
  private readonly gpsRingMat: LineBasicMaterial;
  private readonly gpsPinpointMat: LineBasicMaterial;
  private readonly airfieldMarkers = new Map<FrontierAirfieldId, Mesh>();
  private readonly ownedGeometries: BufferGeometry[] = [];
  private readonly ownedMaterials: Material[] = [];
  private readonly ownedTextures: Texture[] = [];
  private lastFogKey = '';
  private lastCorridorKey = '';
  private lastStormKey = '';
  private lastGpsKey = '';
  private currentWorldId: GlobeOverlayWorldId = 'aurelia';
  private disposed = false;

  constructor() {
    super();
    this.name = 'globe-overlay-rig';
    this.airfieldGroup.name = 'frontier-airfield-markers';
    this.corridorGroup.name = 'frontier-corridor-arcs';
    this.radarRingGroup.name = 'local-radar-rings';
    this.stormGroup.name = 'live-storm-cell-rings';
    this.gpsGroup.name = 'gps-orbit-rings';

    this.fogTexture = new DataTexture(this.fogBytes, FOG_TEX_WIDTH, FOG_TEX_HEIGHT, RGBAFormat, UnsignedByteType);
    this.fogTexture.wrapS = RepeatWrapping;
    this.fogTexture.wrapT = ClampToEdgeWrapping;
    this.fogTexture.magFilter = this.fogTexture.minFilter = LinearFilter;
    this.fogTexture.needsUpdate = true;
    this.ownedTextures.push(this.fogTexture);

    const fogGeo = new SphereGeometry(1, 64, 48);
    const markerGeo = new SphereGeometry(1, 10, 8);
    this.fogMaterial = new MeshStandardMaterial({ map: this.fogTexture, transparent: true, opacity: 0.92, roughness: 0.9, metalness: 0.04, depthWrite: false });
    this.hubMarkerMat = new MeshStandardMaterial({ color: 0x4df5b8, emissive: 0x165e46, roughness: 0.35, metalness: 0.15 });
    this.outpostMarkerMat = new MeshStandardMaterial({ color: 0xf7be56, emissive: 0x6b4512, roughness: 0.4, metalness: 0.15 });
    this.provenArcMat = new LineBasicMaterial({ color: 0x38f29c, transparent: true, opacity: 0.92 });
    this.unprovenArcMat = new LineBasicMaterial({ color: 0xf6b84c, transparent: true, opacity: 0.72 });
    this.radarRingMat = new LineBasicMaterial({ color: 0x74d8ff, transparent: true, opacity: 0.55 });
    this.stormRingMat = new LineBasicMaterial({ color: 0xa68cff, transparent: true, opacity: 0.85 });
    this.gpsRingMat = new LineBasicMaterial({ color: 0x6be6ff, transparent: true, opacity: 0.6 });
    this.gpsPinpointMat = new LineBasicMaterial({ color: 0x5ef2d6, transparent: true, opacity: 0.85 });
    this.ownedGeometries.push(fogGeo, markerGeo);
    this.ownedMaterials.push(
      this.fogMaterial, this.hubMarkerMat, this.outpostMarkerMat, this.provenArcMat,
      this.unprovenArcMat, this.radarRingMat, this.stormRingMat, this.gpsRingMat, this.gpsPinpointMat,
    );

    const aureliaR = globeRadiusUnitsForWorld('aurelia');
    this.fogMesh = new Mesh(fogGeo, this.fogMaterial);
    this.fogMesh.name = 'exploration-fog-shell';
    this.fogMesh.renderOrder = 2;
    this.fogMesh.scale.setScalar(aureliaR * 1.006);

    for (const field of FRONTIER_AIRFIELD_LIST) {
      const marker = new Mesh(markerGeo, field.role === 'hub' ? this.hubMarkerMat : this.outpostMarkerMat);
      marker.name = `airfield-marker-${field.id}`;
      marker.scale.setScalar(aureliaR * (field.role === 'hub' ? 0.0085 : 0.0065));
      latLonToGlobePosition(field.latDeg, field.lonDeg, aureliaR * 1.008, marker.position);
      marker.visible = false;
      this.airfieldMarkers.set(field.id, marker);
      this.airfieldGroup.add(marker);
    }
    this.add(this.fogMesh, this.radarRingGroup, this.corridorGroup, this.airfieldGroup, this.stormGroup, this.gpsGroup);
  }

  private paintFogTexture(worldId: GlobeOverlayWorldId, world: GlobeOverlayWorldInput): void {
    const worldRadiusKm = packBody(DEFAULT_PACK, worldId).radiusM / 1000;
    let maxBandLatDeg = 0;
    for (const s of world.swaths) if (s.maxLatDeg > maxBandLatDeg) maxBandLatDeg = s.maxLatDeg;
    const hasBand = world.swaths.length > 0;
    const pixelStepKm = (Math.PI * worldRadiusKm) / FOG_TEX_HEIGHT;
    const rimKm = Math.max(pixelStepKm * 1.4, worldRadiusKm * 0.018);

    for (let y = 0; y < FOG_TEX_HEIGHT; y++) {
      const latDeg = ((y + 0.5) / FOG_TEX_HEIGHT - 0.5) * 180;
      const absLat = Math.abs(latDeg), latLine = Math.abs(((latDeg + 90) % 30) - 15) > 14.1;
      for (let x = 0; x < FOG_TEX_WIDTH; x++) {
        const lonDeg = ((x + 0.5) / FOG_TEX_WIDTH - 0.5) * 360;
        const lonLine = Math.abs(((lonDeg + 180) % 30) - 15) > 14.1;
        let minMarginKm = hasBand ? (absLat - maxBandLatDeg) * DEG * worldRadiusKm : Infinity;
        for (const r of world.regions) {
          const margin = sphericalDistanceRad(latDeg, lonDeg, r.latDeg, r.lonDeg) * worldRadiusKm - Math.max(r.radiusKm, pixelStepKm * 0.85);
          if (margin < minMarginKm) minMarginKm = margin;
        }
        const idx = (y * FOG_TEX_WIDTH + x) * 4;
        if (minMarginKm <= 0) {
          this.fogBytes[idx] = 120; this.fogBytes[idx + 1] = 215; this.fogBytes[idx + 2] = 240; this.fogBytes[idx + 3] = 0;
        } else if (minMarginKm < rimKm) {
          const t = minMarginKm / rimKm;
          this.fogBytes[idx] = Math.round(135 * (1 - t) + 26 * t); this.fogBytes[idx + 1] = Math.round(212 * (1 - t) + 33 * t);
          this.fogBytes[idx + 2] = Math.round(238 * (1 - t) + 60 * t); this.fogBytes[idx + 3] = Math.round(140 + 86 * t);
        } else {
          const g = latLine || lonLine;
          this.fogBytes[idx] = g ? 56 : 24; this.fogBytes[idx + 1] = g ? 62 : 30;
          this.fogBytes[idx + 2] = g ? 88 : 54; this.fogBytes[idx + 3] = g ? 236 : 226;
        }
      }
    }
    this.fogTexture.needsUpdate = true;
  }

  update(state: GlobeOverlayStateInput, options: GlobeOverlayUpdateOptions): void {
    if (this.disposed) return;
    const { worldId, provenRouteIds = [], stormCells = [], cameraDistanceUnits } = options;
    const world = state.worlds[worldId];
    const radiusUnits = globeRadiusUnitsForWorld(worldId);
    const worldRadiusKm = radiusUnits * (MAP_METERS_PER_UNIT / 1000);
    const isAurelia = worldId === 'aurelia';
    this.currentWorldId = worldId;
    this.fogMesh.scale.setScalar(radiusUnits * 1.006);

    const fogKey = `${worldId}|${world.regions.map(r => `${r.latDeg.toFixed(2)},${r.lonDeg.toFixed(2)},${r.radiusKm.toFixed(1)}`).join(';')}|${world.swaths.map(s => s.maxLatDeg.toFixed(2)).join(';')}`;
    if (fogKey !== this.lastFogKey) { this.paintFogTexture(worldId, world); this.lastFogKey = fogKey; }

    const discovered = new Set<FrontierAirfieldId>();
    for (const field of FRONTIER_AIRFIELD_LIST) {
      const marker = this.airfieldMarkers.get(field.id)!;
      const show = isAurelia && isWorldPointExplored(world, worldRadiusKm, field.latDeg, field.lonDeg);
      marker.visible = show;
      if (show) discovered.add(field.id);
    }

    const provenSet = new Set(provenRouteIds);
    const showCorridors = isAurelia && state.controlCenterLevel >= 2;
    const corridorKey = `${showCorridors ? 1 : 0}|${[...discovered].sort().join(',')}|${[...provenSet].sort().join(',')}`;
    if (corridorKey !== this.lastCorridorKey) {
      clearDynamicGroup(this.corridorGroup); clearDynamicGroup(this.radarRingGroup);
      if (isAurelia) for (const hubId of ['cape', 'desert'] as const) {
        if (!discovered.has(hubId)) continue;
        const hub = FRONTIER_AIRFIELDS[hubId];
        const ring = new Line(buildSurfaceRingGeometry(hub.latDeg, hub.lonDeg, 75 / worldRadiusKm, radiusUnits * 1.009), this.radarRingMat);
        ring.name = `radar-ring-${hubId}`; this.radarRingGroup.add(ring);
      }
      if (showCorridors) {
        const pairs: [FrontierAirfieldId, FrontierAirfieldId][] = discovered.has('cape') && discovered.has('desert') ? [['cape', 'desert']] : [];
        for (const f of FRONTIER_AIRFIELD_LIST) if (f.hubId && discovered.has(f.id) && discovered.has(f.hubId)) pairs.push([f.hubId, f.id]);
        for (const [fromId, toId] of pairs) {
          const proven = isCorridorProven(provenSet, fromId, toId);
          const geo = buildCorridorArcGeometry(FRONTIER_AIRFIELDS[fromId], FRONTIER_AIRFIELDS[toId], radiusUnits, !proven);
          const obj = proven ? new Line(geo, this.provenArcMat) : new LineSegments(geo, this.unprovenArcMat);
          obj.name = `corridor-${fromId}-${toId}-${proven ? 'proven' : 'unproven'}`; this.corridorGroup.add(obj);
        }
      }
      this.lastCorridorKey = corridorKey;
    }

    const showStorms = state.controlCenterLevel >= 2 && state.satellites.weatherSats >= 1 && stormCells.length > 0;
    const stormKey = showStorms ? `${worldId}|${stormCells.map(c => `${c.latDeg.toFixed(2)},${c.lonDeg.toFixed(2)},${c.radiusKm.toFixed(1)}`).join(';')}` : 'off';
    if (stormKey !== this.lastStormKey) {
      clearDynamicGroup(this.stormGroup);
      if (showStorms) stormCells.forEach((cell, i) => {
        const ring = new Line(buildSurfaceRingGeometry(cell.latDeg, cell.lonDeg, cell.radiusKm / worldRadiusKm, radiusUnits * 1.012), this.stormRingMat);
        ring.name = `storm-ring-${cell.id ?? i}`; this.stormGroup.add(ring);
      });
      this.lastStormKey = stormKey;
    }
    this.stormGroup.visible = showStorms;

    const showGps = state.controlCenterLevel >= 2 && state.satellites.gpsSats >= 1;
    const ringCount = showGps ? Math.min(6, state.satellites.gpsSats) : 0;
    const showPinpoint = state.controlCenterLevel >= 3 && state.satellites.gpsSats >= 3 && isAurelia;
    const gpsKey = `${worldId}|${ringCount}|${showPinpoint ? 1 : 0}`;
    if (gpsKey !== this.lastGpsKey) {
      clearDynamicGroup(this.gpsGroup);
      for (let i = 0; i < ringCount; i++) {
        const orbit = new Line(buildOrbitRingGeometry(radiusUnits * GPS_ORBIT_SCALE, GPS_INCLINATION_RAD, (TAU * i) / ringCount), this.gpsRingMat);
        orbit.name = `gps-orbit-ring-${i}`; this.gpsGroup.add(orbit);
      }
      if (showPinpoint) for (const hubId of ['cape', 'desert'] as const) {
        const hub = FRONTIER_AIRFIELDS[hubId];
        const ellipse = new Line(buildSurfaceRingGeometry(hub.latDeg, hub.lonDeg, 35 / worldRadiusKm, radiusUnits * 1.013, 32), this.gpsPinpointMat);
        ellipse.name = `gps-landing-ellipse-${hubId}`; this.gpsGroup.add(ellipse);
      }
      this.lastGpsKey = gpsKey;
    }
    this.gpsGroup.visible = showGps;

    if (cameraDistanceUnits !== undefined && Number.isFinite(cameraDistanceUnits)) {
      const altRatio = Math.max(0, cameraDistanceUnits / radiusUnits - 1);
      const fadeIn = Math.min(1, Math.max(0, (altRatio - 0.01) / 0.06));
      const fadeOut = 1 - Math.min(1, Math.max(0, (altRatio - 9.0) / 5.0));
      this.fogMaterial.opacity = 0.92 * Math.max(0.15, fadeIn * fadeOut);
    }
  }

  getProjectedAirfields(camera: Camera, width: number, height: number): readonly ProjectedAirfieldMarker[] {
    if (this.disposed || this.currentWorldId !== 'aurelia') return [];
    const cam = camera as PerspectiveCamera;
    cam.updateMatrixWorld();
    const camWorld = cam.getWorldPosition(new Vector3()), worldCenter = this.getWorldPosition(new Vector3());
    const out: ProjectedAirfieldMarker[] = [];
    for (const field of FRONTIER_AIRFIELD_LIST) {
      const marker = this.airfieldMarkers.get(field.id)!;
      if (!marker.visible) continue;
      const worldPos = marker.getWorldPosition(new Vector3());
      const frontFacing = worldPos.clone().sub(worldCenter).dot(camWorld.clone().sub(worldPos)) > 0;
      const ndc = worldPos.clone().project(cam);
      const visible = frontFacing && ndc.z >= -1 && ndc.z <= 1
        && Math.abs(ndc.x) <= 1.2 && Math.abs(ndc.y) <= 1.2 && Number.isFinite(ndc.x) && Number.isFinite(ndc.y);
      out.push({ id: field.id, name: field.name, role: field.role, x: (ndc.x * 0.5 + 0.5) * width, y: (-ndc.y * 0.5 + 0.5) * height, visible });
    }
    return out;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.removeFromParent();
    clearDynamicGroup(this.corridorGroup); clearDynamicGroup(this.radarRingGroup);
    clearDynamicGroup(this.stormGroup); clearDynamicGroup(this.gpsGroup);
    for (const geo of this.ownedGeometries) geo.dispose();
    for (const mat of this.ownedMaterials) if (!mat.userData?.shared) mat.dispose();
    for (const tex of this.ownedTextures) tex.dispose();
    this.ownedGeometries.length = this.ownedMaterials.length = this.ownedTextures.length = 0;
    this.airfieldMarkers.clear();
    this.clear();
  }
}

export function createGlobeOverlayRig(): GlobeOverlayRig {
  return new GlobeOverlayRig();
}
