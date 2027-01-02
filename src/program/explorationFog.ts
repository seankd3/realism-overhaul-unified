import { FRONTIER_AIRFIELDS, FRONTIER_AIRFIELD_LIST, type FrontierAirfieldDef } from '../data/frontierNetwork.ts';
import { DEFAULT_WORLD_PACK_ID, WORLD_PACKS, packBody } from '../data/karmanSystem.ts';

const DEG = Math.PI / 180;
const RAD = 180 / Math.PI;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const CAP_QUAD_SAMPLES = 64;
const DEFAULT_PACK = WORLD_PACKS[DEFAULT_WORLD_PACK_ID];

export const EXPLORATION_FOG_SCHEMA_VERSION = 1;
export const INITIAL_RADAR_RADIUS_KM = 75;
export const EXPLORATION_WORLD_IDS = ['aurelia', 'cinder', 'veridis', 'kestrel'] as const;

export type ExplorationWorldId = (typeof EXPLORATION_WORLD_IDS)[number];
export type ControlCenterLevel = 1 | 2 | 3;
export type SatelliteRole = 'mapping' | 'weather' | 'gps' | 'comms';
export type ExploredRegionSource = 'initial' | 'flight';
export type SeamlessZoomBand = 'vessel' | 'regional' | 'orbital' | 'system';

export interface SatelliteConstellation {
  readonly mappingSats: number; readonly weatherSats: number;
  readonly gpsSats: number; readonly commsSats: number;
}
export interface ExploredRegion {
  readonly latDeg: number; readonly lonDeg: number;
  readonly radiusKm: number; readonly source: ExploredRegionSource;
}
export interface SatelliteScanSwath {
  readonly inclinationDeg: number; readonly swathWidthKm: number; readonly maxLatDeg: number;
}
export interface WorldExplorationState {
  readonly worldId: ExplorationWorldId;
  readonly regions: readonly ExploredRegion[];
  readonly swaths: readonly SatelliteScanSwath[];
}
export interface ExplorationFogState {
  readonly schemaVersion: 1;
  readonly worlds: Readonly<Record<ExplorationWorldId, WorldExplorationState>>;
  readonly satellites: SatelliteConstellation;
  readonly weatherStationsOnline: number;
  readonly controlCenterLevel: ControlCenterLevel;
}
export interface ControlCenterCapabilities {
  readonly level: ControlCenterLevel;
  readonly label: '1951 Tracking Hut' | 'Flight Control' | 'Deep-Space Ops';
  readonly localRadarRing: boolean; readonly basicBeaconPings: boolean; readonly manualDeadReckoning: boolean;
  readonly regionalCorridors: boolean; readonly weatherOverlay24h: boolean; readonly globalStormTracks: boolean;
  readonly orbitalApPeMarkers: boolean; readonly maneuverNodeHandles: boolean;
  readonly transferWindowOverlays: boolean; readonly gpsOrbitRings: boolean; readonly gpsLandingEllipses: boolean;
  readonly multiFleetDispatch: boolean; readonly autoRendezvousApproval: boolean; readonly deepSpaceCommsReady: boolean;
}
export interface SeamlessZoomWeights {
  readonly vessel: number; readonly regional: number; readonly orbital: number; readonly system: number;
}
export interface SeamlessZoomSample {
  readonly band: SeamlessZoomBand; readonly altitudeRatio: number; readonly weights: SeamlessZoomWeights;
}

export function getExplorationWorldRadiusKm(worldId: ExplorationWorldId): number {
  return packBody(DEFAULT_PACK, worldId).radiusM / 1000;
}

const clampLatDeg = (latDeg: number): number => Math.max(-90, Math.min(90, latDeg));

function normalizeLonDeg(lonDeg: number): number {
  if (lonDeg >= -180 && lonDeg <= 180) return lonDeg === 0 ? 0 : lonDeg;
  const wrapped = ((lonDeg + 180) % 360 + 360) % 360 - 180;
  return wrapped === -180 && lonDeg > 0 ? 180 : wrapped;
}

function foldInclinationDeg(inclinationDeg: number): number {
  const mod = Math.abs(inclinationDeg) % 180;
  return mod > 90 ? 180 - mod : mod;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge1 <= edge0) return x >= edge1 ? 1 : 0;
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function sphericalDistanceRad(lat1Deg: number, lon1Deg: number, lat2Deg: number, lon2Deg: number): number {
  const phi1 = lat1Deg * DEG, phi2 = lat2Deg * DEG;
  const h = Math.sin(((lat2Deg - lat1Deg) * DEG) * 0.5) ** 2
    + Math.cos(phi1) * Math.cos(phi2) * Math.sin(((lon2Deg - lon1Deg) * DEG) * 0.5) ** 2;
  return 2 * Math.asin(Math.min(1, Math.sqrt(Math.max(0, h))));
}

function unitVecFromLatLon(latDeg: number, lonDeg: number): readonly [number, number, number] {
  const phi = latDeg * DEG, lam = lonDeg * DEG, c = Math.cos(phi);
  return [c * Math.cos(lam), c * Math.sin(lam), Math.sin(phi)];
}

function maxSwathLatDeg(world: WorldExplorationState): number {
  let maxLat = 0;
  for (const swath of world.swaths) if (swath.maxLatDeg > maxLat) maxLat = swath.maxLatDeg;
  return Math.min(90, maxLat);
}

function emptyWorldState(worldId: ExplorationWorldId): WorldExplorationState {
  return { worldId, regions: [], swaths: [] };
}

function initialAureliaRegions(): readonly ExploredRegion[] {
  return [
    { latDeg: FRONTIER_AIRFIELDS.cape.latDeg, lonDeg: FRONTIER_AIRFIELDS.cape.lonDeg, radiusKm: INITIAL_RADAR_RADIUS_KM, source: 'initial' },
    { latDeg: FRONTIER_AIRFIELDS.desert.latDeg, lonDeg: FRONTIER_AIRFIELDS.desert.lonDeg, radiusKm: INITIAL_RADAR_RADIUS_KM, source: 'initial' },
  ];
}

export function createInitialExplorationState(): ExplorationFogState {
  return {
    schemaVersion: EXPLORATION_FOG_SCHEMA_VERSION,
    worlds: {
      aurelia: { worldId: 'aurelia', regions: initialAureliaRegions(), swaths: [] },
      cinder: emptyWorldState('cinder'),
      veridis: emptyWorldState('veridis'),
      kestrel: emptyWorldState('kestrel'),
    },
    satellites: { mappingSats: 0, weatherSats: 0, gpsSats: 0, commsSats: 0 },
    weatherStationsOnline: 0,
    controlCenterLevel: 1,
  };
}

export function revealRegionByFlight(
  state: ExplorationFogState,
  worldId: ExplorationWorldId,
  latDeg: number,
  lonDeg: number,
  radiusKm: number,
): ExplorationFogState {
  if (!Number.isFinite(latDeg) || !Number.isFinite(lonDeg) || !Number.isFinite(radiusKm) || radiusKm <= 0) return state;
  const world = state.worlds[worldId];
  const worldRadiusKm = getExplorationWorldRadiusKm(worldId);
  const clampedLat = clampLatDeg(latDeg);
  const normLon = normalizeLonDeg(lonDeg);
  const clampedRadiusKm = Math.min(Math.PI * worldRadiusKm, radiusKm);
  if (Math.abs(clampedLat) + (clampedRadiusKm / worldRadiusKm) * RAD <= maxSwathLatDeg(world)) return state;
  for (const existing of world.regions) {
    if (sphericalDistanceRad(clampedLat, normLon, existing.latDeg, existing.lonDeg) * worldRadiusKm + clampedRadiusKm <= existing.radiusKm + 1e-6) {
      return state;
    }
  }
  const nextRegion: ExploredRegion = { latDeg: clampedLat, lonDeg: normLon, radiusKm: clampedRadiusKm, source: 'flight' };
  const retained = world.regions.filter(existing =>
    existing.source === 'initial'
    || sphericalDistanceRad(clampedLat, normLon, existing.latDeg, existing.lonDeg) * worldRadiusKm + existing.radiusKm > clampedRadiusKm + 1e-6,
  );
  return { ...state, worlds: { ...state.worlds, [worldId]: { ...world, regions: [...retained, nextRegion] } } };
}

export function recordSatelliteScanPass(
  state: ExplorationFogState,
  worldId: ExplorationWorldId,
  inclinationDeg: number,
  swathWidthKm: number,
  role: SatelliteRole,
): ExplorationFogState {
  if (!Number.isFinite(inclinationDeg) || !Number.isFinite(swathWidthKm) || swathWidthKm < 0) return state;
  const satKey: keyof SatelliteConstellation =
    role === 'mapping' ? 'mappingSats' : role === 'weather' ? 'weatherSats' : role === 'gps' ? 'gpsSats' : 'commsSats';
  const satellites: SatelliteConstellation = { ...state.satellites, [satKey]: state.satellites[satKey] + 1 };
  if (role !== 'mapping' || swathWidthKm <= 0) return { ...state, satellites };

  const world = state.worlds[worldId];
  const worldRadiusKm = getExplorationWorldRadiusKm(worldId);
  const effIncl = foldInclinationDeg(inclinationDeg);
  const maxLatDeg = Math.min(90, effIncl + ((swathWidthKm * 0.5) / worldRadiusKm) * RAD);
  const nextSwath: SatelliteScanSwath = { inclinationDeg: effIncl, swathWidthKm, maxLatDeg };
  return { ...state, satellites, worlds: { ...state.worlds, [worldId]: { ...world, swaths: [...world.swaths, nextSwath] } } };
}

export function setWeatherStationsOnline(state: ExplorationFogState, count: number): ExplorationFogState {
  if (!Number.isFinite(count)) return state;
  const sanitized = Math.max(0, Math.floor(count));
  return sanitized === state.weatherStationsOnline ? state : { ...state, weatherStationsOnline: sanitized };
}

export function isPointExplored(state: ExplorationFogState, worldId: ExplorationWorldId, latDeg: number, lonDeg: number): boolean {
  if (!Number.isFinite(latDeg) || !Number.isFinite(lonDeg)) return false;
  const world = state.worlds[worldId];
  const clampedLat = clampLatDeg(latDeg);
  const normLon = normalizeLonDeg(lonDeg);
  if (world.swaths.length > 0 && Math.abs(clampedLat) <= maxSwathLatDeg(world)) return true;
  const worldRadiusKm = getExplorationWorldRadiusKm(worldId);
  for (const region of world.regions) {
    if (sphericalDistanceRad(clampedLat, normLon, region.latDeg, region.lonDeg) * worldRadiusKm <= region.radiusKm + 1e-6) return true;
  }
  return false;
}

export function getWorldCoverageFraction(state: ExplorationFogState, worldId: ExplorationWorldId): number {
  const world = state.worlds[worldId];
  if (world.regions.length === 0 && world.swaths.length === 0) return 0;

  const bandMaxLatRad = maxSwathLatDeg(world) * DEG;
  if (bandMaxLatRad >= Math.PI * 0.5 - 1e-9) return 1;
  const bandFrac = Math.sin(bandMaxLatRad);
  if (world.regions.length === 0) return bandFrac;

  const worldRadiusKm = getExplorationWorldRadiusKm(worldId);
  const caps = world.regions.map(region => {
    const cosTheta = Math.cos(Math.min(Math.PI, region.radiusKm / worldRadiusKm));
    return { center: unitVecFromLatLon(region.latDeg, region.lonDeg), cosTheta, capAreaFrac: (1 - cosTheta) * 0.5 };
  });

  let novelCapsFrac = 0;
  for (let i = 0; i < caps.length; i++) {
    const cap = caps[i]!;
    const [cx, cy, cz] = cap.center;
    const upX = Math.abs(cz) < 0.9 ? 0 : 1, upZ = Math.abs(cz) < 0.9 ? 1 : 0;
    let tx = -upZ * cy, ty = upZ * cx - upX * cz, tz = upX * cy;
    const tLen = Math.hypot(tx, ty, tz) || 1;
    tx /= tLen; ty /= tLen; tz /= tLen;
    const bx = cy * tz - cz * ty, by = cz * tx - cx * tz, bz = cx * ty - cy * tx;

    let novelSamples = 0;
    for (let k = 0; k < CAP_QUAD_SAMPLES; k++) {
      const cosR = 1 - (1 - cap.cosTheta) * ((k + 0.5) / CAP_QUAD_SAMPLES);
      const sinR = Math.sqrt(Math.max(0, 1 - cosR * cosR));
      const az = k * GOLDEN_ANGLE, cosA = Math.cos(az), sinA = Math.sin(az);
      const px = cx * cosR + (tx * cosA + bx * sinA) * sinR;
      const py = cy * cosR + (ty * cosA + by * sinA) * sinR;
      const pz = cz * cosR + (tz * cosA + bz * sinA) * sinR;
      if (world.swaths.length > 0 && Math.abs(pz) <= bandFrac) continue;
      let coveredEarlier = false;
      for (let j = 0; j < i; j++) {
        const prev = caps[j]!;
        if (px * prev.center[0] + py * prev.center[1] + pz * prev.center[2] >= prev.cosTheta) { coveredEarlier = true; break; }
      }
      if (!coveredEarlier) novelSamples++;
    }
    novelCapsFrac += cap.capAreaFrac * (novelSamples / CAP_QUAD_SAMPLES);
  }
  return Math.min(1, bandFrac + novelCapsFrac);
}

export function getDiscoveredAirfields(state: ExplorationFogState): readonly FrontierAirfieldDef[] {
  return FRONTIER_AIRFIELD_LIST.filter(field => isPointExplored(state, 'aurelia', field.latDeg, field.lonDeg));
}

export function upgradeControlCenter(state: ExplorationFogState, targetLevel: ControlCenterLevel): ExplorationFogState {
  return targetLevel <= state.controlCenterLevel ? state : { ...state, controlCenterLevel: targetLevel };
}

export function getControlCenterCapabilities(state: ExplorationFogState): ControlCenterCapabilities {
  const level = state.controlCenterLevel;
  const { weatherSats, gpsSats, commsSats } = state.satellites;
  const label = level === 1 ? '1951 Tracking Hut' : level === 2 ? 'Flight Control' : 'Deep-Space Ops';
  return {
    level, label,
    localRadarRing: true, basicBeaconPings: true, manualDeadReckoning: true,
    regionalCorridors: level >= 2,
    weatherOverlay24h: level >= 2 && (weatherSats >= 1 || state.weatherStationsOnline >= 1),
    globalStormTracks: level >= 2 && weatherSats >= 1,
    orbitalApPeMarkers: level >= 2, maneuverNodeHandles: level >= 2,
    transferWindowOverlays: level >= 3,
    gpsOrbitRings: level >= 2 && gpsSats >= 1,
    gpsLandingEllipses: level >= 3 && gpsSats >= 3,
    multiFleetDispatch: level >= 3, autoRendezvousApproval: level >= 3,
    deepSpaceCommsReady: level >= 3 && commsSats >= 1,
  };
}

export function computeSeamlessZoomBand(cameraDistanceUnits: number, bodyRadiusUnits: number): SeamlessZoomSample {
  const safeRadius = Number.isFinite(bodyRadiusUnits) && bodyRadiusUnits > 1e-6 ? bodyRadiusUnits : 1;
  const safeDist = Number.isFinite(cameraDistanceUnits) ? Math.max(safeRadius, cameraDistanceUnits) : safeRadius;
  const altitudeRatio = Math.max(0, safeDist / safeRadius - 1);
  const tRegional = smoothstep(0.02, 0.12, altitudeRatio);
  const tOrbital = smoothstep(0.9, 1.8, altitudeRatio);
  const tSystem = smoothstep(6.0, 12.0, altitudeRatio);
  const weights: SeamlessZoomWeights = {
    vessel: 1 - tRegional, regional: tRegional * (1 - tOrbital),
    orbital: tOrbital * (1 - tSystem), system: tSystem,
  };
  let band: SeamlessZoomBand = 'vessel', best = weights.vessel;
  for (const candidate of ['regional', 'orbital', 'system'] as const) {
    if (weights[candidate] > best) { best = weights[candidate]; band = candidate; }
  }
  return { band, altitudeRatio, weights };
}

const toNonNegInt = (v: unknown): number =>
  typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0;

function parseRegions(raw: unknown, worldRadiusKm: number): readonly ExploredRegion[] {
  if (!Array.isArray(raw)) return [];
  const out: ExploredRegion[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    if (typeof r.latDeg !== 'number' || typeof r.lonDeg !== 'number' || typeof r.radiusKm !== 'number') continue;
    if (!Number.isFinite(r.latDeg) || !Number.isFinite(r.lonDeg) || !Number.isFinite(r.radiusKm) || r.radiusKm <= 0) continue;
    out.push({
      latDeg: clampLatDeg(r.latDeg), lonDeg: normalizeLonDeg(r.lonDeg),
      radiusKm: Math.min(Math.PI * worldRadiusKm, r.radiusKm),
      source: r.source === 'initial' ? 'initial' : 'flight',
    });
  }
  return out;
}

function parseSwaths(raw: unknown, worldRadiusKm: number): readonly SatelliteScanSwath[] {
  if (!Array.isArray(raw)) return [];
  const out: SatelliteScanSwath[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const s = item as Record<string, unknown>;
    if (typeof s.inclinationDeg !== 'number' || typeof s.swathWidthKm !== 'number') continue;
    if (!Number.isFinite(s.inclinationDeg) || !Number.isFinite(s.swathWidthKm) || s.swathWidthKm <= 0) continue;
    const effIncl = foldInclinationDeg(s.inclinationDeg);
    const derivedMax = Math.min(90, effIncl + ((s.swathWidthKm * 0.5) / worldRadiusKm) * RAD);
    const maxLatDeg = typeof s.maxLatDeg === 'number' && Number.isFinite(s.maxLatDeg)
      ? Math.max(0, Math.min(90, s.maxLatDeg)) : derivedMax;
    out.push({ inclinationDeg: effIncl, swathWidthKm: s.swathWidthKm, maxLatDeg });
  }
  return out;
}

export function migrateExplorationState(raw: unknown): ExplorationFogState {
  const initial = createInitialExplorationState();
  if (!raw || typeof raw !== 'object') return initial;
  const rec = raw as Record<string, unknown>;
  const rawWorlds = rec.worlds && typeof rec.worlds === 'object' ? rec.worlds as Record<string, unknown> : {};
  const rawSats = rec.satellites && typeof rec.satellites === 'object' ? rec.satellites as Record<string, unknown> : {};
  const parseWorld = (worldId: ExplorationWorldId): WorldExplorationState => {
    const entry = rawWorlds[worldId];
    if (!entry || typeof entry !== 'object') return initial.worlds[worldId];
    const wRec = entry as Record<string, unknown>;
    const radiusKm = getExplorationWorldRadiusKm(worldId);
    const regions = parseRegions(wRec.regions, radiusKm);
    const swaths = parseSwaths(wRec.swaths, radiusKm);
    return worldId === 'aurelia' && regions.length === 0 && swaths.length === 0
      ? initial.worlds.aurelia : { worldId, regions, swaths };
  };
  return {
    schemaVersion: EXPLORATION_FOG_SCHEMA_VERSION,
    worlds: {
      aurelia: parseWorld('aurelia'), cinder: parseWorld('cinder'),
      veridis: parseWorld('veridis'), kestrel: parseWorld('kestrel'),
    },
    satellites: {
      mappingSats: toNonNegInt(rawSats.mappingSats ?? rec.mappingSats),
      weatherSats: toNonNegInt(rawSats.weatherSats ?? rec.weatherSats),
      gpsSats: toNonNegInt(rawSats.gpsSats ?? rec.gpsSats),
      commsSats: toNonNegInt(rawSats.commsSats ?? rec.commsSats),
    },
    weatherStationsOnline: toNonNegInt(rec.weatherStationsOnline),
    controlCenterLevel: rec.controlCenterLevel === 3 ? 3 : rec.controlCenterLevel === 2 ? 2 : 1,
  };
}

export function serializeExplorationState(state: ExplorationFogState): string {
  return JSON.stringify(state);
}

export function deserializeExplorationState(json: string): ExplorationFogState {
  try { return migrateExplorationState(JSON.parse(json)); } catch { return createInitialExplorationState(); }
}
