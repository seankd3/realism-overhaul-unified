import type { AvionicsTier } from '../contracts/sim.ts';
import type { Vec3Tuple } from '../contracts/world.ts';
import { DEFAULT_WORLD_PACK_ID, WORLD_PACKS, packBody, type WorldPackId } from '../data/karmanSystem.ts';
import { EARTH_BODY, LAUNCH_SITES } from '../data/worlds.ts';
import type { ControlCenterLevel } from './explorationFog.ts';

const DEG = Math.PI / 180;
const OCCLUSION_SURFACE_EPS_FRAC = 1e-9;
const RELAY_HOP_PENALTY = 0.05;

export const SPEED_OF_LIGHT_MS = 299_792_458;
export const REMOTE_LIVE_DELAY_THRESHOLD_SEC = 0.5;
export const AUTONOMOUS_AVIONICS_MIN_TIER: AvionicsTier = 3;

export type AntennaClass = 'vhf-omni' | 'sband-medium' | 'xband-dish' | 'deep-space-ka';
export type CommsControlMode =
  | 'local-crew' | 'remote-live' | 'remote-delayed' | 'autonomous-program-only' | 'no-signal';
export type CommsLinkReason =
  | 'connected-direct' | 'connected-relay' | 'plasma-blackout'
  | 'occluded' | 'out-of-range' | 'no-ground-stations' | 'vessel-unpowered';
export type CommsRouteKind = 'none' | 'direct' | 'relay';
export type FlightCommandStatus = 'in-transit' | 'armed' | 'executed' | 'dropped' | 'cancelled';

export interface AntennaSpec {
  readonly id: AntennaClass; readonly label: string;
  readonly baseRangeM: number; readonly frequencyHz: number; readonly peakDataRateKbps: number;
}
export const ANTENNA_SPECS: Readonly<Record<AntennaClass, AntennaSpec>> = {
  'vhf-omni': { id: 'vhf-omni', label: 'VHF Omni Whip', baseRangeM: 500_000, frequencyHz: 145e6, peakDataRateKbps: 16 },
  'sband-medium': { id: 'sband-medium', label: 'S-Band Medium Gain', baseRangeM: 15_000_000, frequencyHz: 2.2e9, peakDataRateKbps: 256 },
  'xband-dish': { id: 'xband-dish', label: 'X-Band High-Gain Dish', baseRangeM: 600_000_000, frequencyHz: 8.4e9, peakDataRateKbps: 2_048 },
  'deep-space-ka': { id: 'deep-space-ka', label: 'Deep-Space Ka-Band Array', baseRangeM: 3e11, frequencyHz: 32e9, peakDataRateKbps: 16_384 },
};
export const DSN_RANGE_MULTIPLIER: Readonly<Record<ControlCenterLevel, number>> = { 1: 1, 2: 2, 3: 4 };

export interface OccludingBody { readonly id?: string; readonly bodyCenterM: Vec3Tuple; readonly bodyRadiusM: number; }
export interface CommsGroundStation {
  readonly id: string; readonly name?: string; readonly positionM: Vec3Tuple;
  readonly dsnLevel: ControlCenterLevel; readonly active?: boolean;
}
export interface CommsRelayNode {
  readonly id: string; readonly name?: string; readonly positionM: Vec3Tuple;
  readonly antennaClass: AntennaClass; readonly active: boolean; readonly powered?: boolean;
}
export interface CommsLinkInput {
  readonly posA: Vec3Tuple; readonly posB: Vec3Tuple; readonly antennaA: AntennaClass;
  readonly antennaB?: AntennaClass; readonly dsnLevel?: ControlCenterLevel; readonly occluders?: readonly OccludingBody[];
}
export interface CommsLinkEvaluation {
  readonly connected: boolean; readonly lineOfSight: boolean; readonly distanceM: number; readonly maxRangeM: number;
  readonly signalStrength: number; readonly fsplDb: number; readonly linkMarginDb: number;
  readonly dataRateKbps: number; readonly oneWayDelaySec: number;
}
export interface CommsRouteInput {
  readonly vesselId?: string; readonly vesselPositionM: Vec3Tuple; readonly vesselAntenna: AntennaClass;
  readonly isCrewed: boolean; readonly avionicsTier?: AvionicsTier; readonly vesselPowered?: boolean;
  readonly groundStations: readonly CommsGroundStation[]; readonly relays?: readonly CommsRelayNode[];
  readonly occluders?: readonly OccludingBody[]; readonly inPlasmaBlackout?: boolean;
}
export interface CommsRouteHop {
  readonly fromId: string; readonly toId: string; readonly distanceM: number; readonly signalStrength: number;
  readonly oneWayDelaySec: number; readonly linkMarginDb: number; readonly fsplDb: number; readonly dataRateKbps: number;
}
export interface CommsRouteResult {
  readonly connected: boolean; readonly routeKind: CommsRouteKind; readonly hops: readonly CommsRouteHop[];
  readonly totalDistanceM: number; readonly signalStrength: number; readonly oneWayDelaySec: number;
  readonly effectiveDelaySec: number; readonly dataRateKbps: number;
  readonly controlMode: CommsControlMode; readonly reason: CommsLinkReason; readonly groundStationId: string | null;
}
export interface FlightCommandInput {
  readonly id: string; readonly queuedAtSec: number; readonly executeAtSec: number;
  readonly action: string; readonly label: string;
}
export interface UploadedFlightCommand extends FlightCommandInput {
  readonly oneWayDelaySec: number; readonly arrivesAtSec: number; readonly status: FlightCommandStatus;
  readonly armedAtSec: number | null; readonly executedAtSec: number | null;
}

const isFiniteVec3 = (v: Vec3Tuple): boolean => Number.isFinite(v[0]) && Number.isFinite(v[1]) && Number.isFinite(v[2]);

export function siteToPositionEci(
  latDeg: number, lonDeg: number, elevationM: number, bodyRadiusM: number,
  bodyCenterM: Vec3Tuple = [0, 0, 0], bodyRotationRad = 0,
): Vec3Tuple {
  const latRad = latDeg * DEG, lonRad = lonDeg * DEG + bodyRotationRad;
  const r = bodyRadiusM + elevationM, cosLat = Math.cos(latRad);
  return [
    bodyCenterM[0] + r * cosLat * Math.cos(lonRad),
    bodyCenterM[1] + r * cosLat * Math.sin(lonRad),
    bodyCenterM[2] + r * Math.sin(latRad),
  ];
}

export function createOccludingBodyFromPack(
  bodyId: string, bodyCenterM: Vec3Tuple = [0, 0, 0], worldPackId: WorldPackId = DEFAULT_WORLD_PACK_ID,
): OccludingBody {
  const body = packBody(WORLD_PACKS[worldPackId], bodyId);
  return { id: body.id, bodyCenterM, bodyRadiusM: body.radiusM };
}

export function createLaunchSiteGroundStations(
  dsnLevel: ControlCenterLevel = 1, bodyRotationRad = 0, bodyCenterM: Vec3Tuple = [0, 0, 0],
): readonly CommsGroundStation[] {
  return Object.values(LAUNCH_SITES).map(site => ({
    id: site.id, name: site.name, dsnLevel, active: true,
    positionM: siteToPositionEci(site.latDeg, site.lonDeg, site.elevationM, EARTH_BODY.radiusM, bodyCenterM, bodyRotationRad),
  }));
}

export function createHomeworldGroundStations(
  dsnLevel: ControlCenterLevel = 1, bodyRotationRad = 0,
  worldPackId: WorldPackId = DEFAULT_WORLD_PACK_ID, bodyCenterM: Vec3Tuple = [0, 0, 0],
): readonly CommsGroundStation[] {
  const pack = WORLD_PACKS[worldPackId];
  const home = packBody(pack, pack.homeworldId);
  const sites = home.sites && home.sites.length > 0 ? home.sites : Object.values(LAUNCH_SITES);
  return sites.map(site => ({
    id: site.id, name: site.name, dsnLevel, active: true,
    positionM: siteToPositionEci(site.latDeg, site.lonDeg, site.elevationM, home.radiusM, bodyCenterM, bodyRotationRad),
  }));
}

/** Exact 3D ray-segment vs sphere occlusion check, free of AU-scale cancellation error. */
export function hasLineOfSight(posA: Vec3Tuple, posB: Vec3Tuple, occluders: readonly OccludingBody[]): boolean {
  if (!isFiniteVec3(posA) || !isFiniteVec3(posB)) return false;
  const dx = posB[0] - posA[0], dy = posB[1] - posA[1], dz = posB[2] - posA[2];
  const segLen = Math.hypot(dx, dy, dz), invLen = segLen > 0 ? 1 / segLen : 0;
  const ux = dx * invLen, uy = dy * invLen, uz = dz * invLen;

  for (const body of occluders) {
    const radius = body.bodyRadiusM;
    if (!Number.isFinite(radius) || radius <= 0 || !isFiniteVec3(body.bodyCenterM)) continue;
    const fx = posA[0] - body.bodyCenterM[0], fy = posA[1] - body.bodyCenterM[1], fz = posA[2] - body.bodyCenterM[2];
    const s = segLen > 0 ? Math.max(0, Math.min(segLen, -(fx * ux + fy * uy + fz * uz))) : 0;
    if (Math.hypot(fx + ux * s, fy + uy * s, fz + uz * s) < radius * (1 - OCCLUSION_SURFACE_EPS_FRAC)) return false;
  }
  return true;
}

export function computeOneWayLightDelaySec(distanceM: number): number {
  return !Number.isFinite(distanceM) || distanceM <= 0 ? 0 : distanceM / SPEED_OF_LIGHT_MS;
}

export function computeEffectiveLinkRangeM(
  antennaA: AntennaClass, antennaB?: AntennaClass, dsnLevel?: ControlCenterLevel,
): number {
  const baseA = ANTENNA_SPECS[antennaA].baseRangeM;
  const pairRangeM = antennaB ? Math.sqrt(baseA * ANTENNA_SPECS[antennaB].baseRangeM) : baseA;
  return pairRangeM * (dsnLevel ? DSN_RANGE_MULTIPLIER[dsnLevel] : 1);
}

export function computeFreeSpacePathLossDb(distanceM: number, frequencyHz: number): number {
  if (!Number.isFinite(distanceM) || distanceM <= 0 || !Number.isFinite(frequencyHz) || frequencyHz <= 0) return 0;
  const arg = (4 * Math.PI * distanceM * frequencyHz) / SPEED_OF_LIGHT_MS;
  return arg > 1 ? 20 * Math.log10(arg) : 0;
}

export function evaluateCommsLink(input: CommsLinkInput): CommsLinkEvaluation {
  const distanceM = isFiniteVec3(input.posA) && isFiniteVec3(input.posB)
    ? Math.hypot(input.posB[0] - input.posA[0], input.posB[1] - input.posA[1], input.posB[2] - input.posA[2])
    : Infinity;
  const maxRangeM = computeEffectiveLinkRangeM(input.antennaA, input.antennaB, input.dsnLevel);
  const lineOfSight = hasLineOfSight(input.posA, input.posB, input.occluders ?? []);
  const oneWayDelaySec = Number.isFinite(distanceM) ? computeOneWayLightDelaySec(distanceM) : Infinity;

  const specA = ANTENNA_SPECS[input.antennaA], specB = input.antennaB ? ANTENNA_SPECS[input.antennaB] : undefined;
  const carrierHz = specB ? Math.min(specA.frequencyHz, specB.frequencyHz) : specA.frequencyHz;
  const peakRateKbps = specB ? Math.min(specA.peakDataRateKbps, specB.peakDataRateKbps) : specA.peakDataRateKbps;
  const fsplDb = Number.isFinite(distanceM) ? computeFreeSpacePathLossDb(distanceM, carrierHz) : Infinity;
  const linkMarginDb = maxRangeM <= 0 || !Number.isFinite(distanceM)
    ? -Infinity : distanceM <= 0 ? 60 : 20 * Math.log10(maxRangeM / distanceM);

  const connected = lineOfSight && Number.isFinite(distanceM) && distanceM < maxRangeM;
  const ratio = maxRangeM > 0 ? distanceM / maxRangeM : 1;
  const signalStrength = connected ? Math.max(0, Math.min(1, 1 - ratio * ratio)) : 0;
  return {
    connected, lineOfSight, distanceM, maxRangeM, signalStrength,
    fsplDb, linkMarginDb, dataRateKbps: connected ? peakRateKbps * signalStrength : 0, oneWayDelaySec,
  };
}

interface GraphNode {
  readonly id: string; readonly kind: 'vessel' | 'relay' | 'ground'; readonly positionM: Vec3Tuple;
  readonly antennaClass?: AntennaClass; readonly dsnLevel?: ControlCenterLevel;
}
interface BestRouteCandidate {
  readonly hops: readonly CommsRouteHop[]; readonly groundStationId: string;
  readonly totalDistanceM: number; readonly signalStrength: number; readonly dataRateKbps: number;
}

function isBetterMetric(cA: number, dA: number, hA: number, cB: number, dB: number, hB: number): boolean {
  if (cA < cB - 1e-12) return true;
  if (Math.abs(cA - cB) > 1e-12) return false;
  if (dA < dB - 1e-6) return true;
  return Math.abs(dA - dB) <= 1e-6 && hA < hB;
}

function searchBestRoute(nodes: readonly GraphNode[], occluders: readonly OccludingBody[]): BestRouteCandidate | null {
  const n = nodes.length;
  const cost = new Float64Array(n).fill(Infinity);
  const dist = new Float64Array(n).fill(Infinity);
  const hopCount = new Int32Array(n).fill(0x7fffffff);
  const prev = new Int32Array(n).fill(-1);
  const prevHop: (CommsRouteHop | null)[] = Array.from({ length: n }, () => null);
  const settled = new Uint8Array(n);
  cost[0] = 0; dist[0] = 0; hopCount[0] = 0;
  let bestGround = -1;

  for (let step = 0; step < n; step++) {
    let u = -1;
    for (let i = 0; i < n; i++) {
      if (settled[i] || !Number.isFinite(cost[i]!)) continue;
      if (u === -1 || isBetterMetric(cost[i]!, dist[i]!, hopCount[i]!, cost[u]!, dist[u]!, hopCount[u]!)) u = i;
    }
    if (u === -1) break;
    settled[u] = 1;
    const nodeU = nodes[u]!;
    if (nodeU.kind === 'ground') { bestGround = u; break; }

    for (let v = 1; v < n; v++) {
      if (settled[v]) continue;
      const nodeV = nodes[v]!;
      const link = evaluateCommsLink({
        posA: nodeU.positionM, posB: nodeV.positionM, antennaA: nodeU.antennaClass!,
        antennaB: nodeV.kind === 'relay' ? nodeV.antennaClass : undefined,
        dsnLevel: nodeV.kind === 'ground' ? nodeV.dsnLevel : undefined, occluders,
      });
      if (!link.connected || link.signalStrength <= 0) continue;

      const relayOverhead = nodeU.kind === 'relay' ? RELAY_HOP_PENALTY : 0;
      const nextCost = cost[u]! - Math.log(link.signalStrength) + relayOverhead;
      const nextDist = dist[u]! + link.distanceM, nextHops = hopCount[u]! + 1;
      if (isBetterMetric(nextCost, nextDist, nextHops, cost[v]!, dist[v]!, hopCount[v]!)) {
        cost[v] = nextCost; dist[v] = nextDist; hopCount[v] = nextHops; prev[v] = u;
        prevHop[v] = {
          fromId: nodeU.id, toId: nodeV.id, distanceM: link.distanceM, signalStrength: link.signalStrength,
          oneWayDelaySec: link.oneWayDelaySec, linkMarginDb: link.linkMarginDb,
          fsplDb: link.fsplDb, dataRateKbps: link.dataRateKbps,
        };
      }
    }
  }

  if (bestGround === -1) return null;
  const hops: CommsRouteHop[] = [];
  let signalStrength = 1, totalDistanceM = 0, dataRateKbps = Infinity;
  for (let cur = bestGround; cur > 0; cur = prev[cur]!) {
    const hop = prevHop[cur]!;
    hops.push(hop);
    signalStrength *= hop.signalStrength;
    totalDistanceM += hop.distanceM;
    if (hop.dataRateKbps < dataRateKbps) dataRateKbps = hop.dataRateKbps;
  }
  hops.reverse();
  return {
    hops, groundStationId: nodes[bestGround]!.id, totalDistanceM,
    signalStrength, dataRateKbps: Number.isFinite(dataRateKbps) ? dataRateKbps : 0,
  };
}

export function solveCommsRoute(input: CommsRouteInput): CommsRouteResult {
  const avionicsTier = input.avionicsTier ?? AUTONOMOUS_AVIONICS_MIN_TIER;
  const disconnected = (reason: CommsLinkReason): CommsRouteResult => ({
    connected: false, routeKind: 'none', hops: [], totalDistanceM: 0, signalStrength: 0,
    oneWayDelaySec: 0, effectiveDelaySec: input.isCrewed ? 0 : Infinity, dataRateKbps: 0,
    controlMode: input.isCrewed
      ? 'local-crew'
      : reason === 'vessel-unpowered'
        ? 'no-signal'
        : avionicsTier >= AUTONOMOUS_AVIONICS_MIN_TIER
          ? 'autonomous-program-only' : 'no-signal',
    reason, groundStationId: null,
  });

  if (input.inPlasmaBlackout) return disconnected('plasma-blackout');
  if (input.vesselPowered === false) return disconnected('vessel-unpowered');
  const activeGround = input.groundStations.filter(gs => gs.active ?? true);
  if (activeGround.length === 0) return disconnected('no-ground-stations');

  const activeRelays = (input.relays ?? []).filter(r => r.active && (r.powered ?? true));
  const nodes: GraphNode[] = [
    { id: input.vesselId ?? 'vessel', kind: 'vessel', positionM: input.vesselPositionM, antennaClass: input.vesselAntenna },
    ...activeRelays.map(r => ({ id: r.id, kind: 'relay' as const, positionM: r.positionM, antennaClass: r.antennaClass })),
    ...activeGround.map(gs => ({ id: gs.id, kind: 'ground' as const, positionM: gs.positionM, dsnLevel: gs.dsnLevel })),
  ];

  const occluders = input.occluders ?? [];
  const best = searchBestRoute(nodes, occluders);
  if (!best) {
    const blockedByBody = occluders.length > 0 && searchBestRoute(nodes, []) !== null;
    return disconnected(blockedByBody ? 'occluded' : 'out-of-range');
  }

  const oneWayDelaySec = computeOneWayLightDelaySec(best.totalDistanceM);
  const routeKind: CommsRouteKind = best.hops.length === 1 ? 'direct' : 'relay';
  const controlMode: CommsControlMode = input.isCrewed
    ? 'local-crew'
    : oneWayDelaySec < REMOTE_LIVE_DELAY_THRESHOLD_SEC ? 'remote-live' : 'remote-delayed';
  return {
    connected: true, routeKind, hops: best.hops, totalDistanceM: best.totalDistanceM,
    signalStrength: best.signalStrength, oneWayDelaySec,
    effectiveDelaySec: input.isCrewed ? 0 : oneWayDelaySec, dataRateKbps: best.dataRateKbps,
    controlMode, reason: routeKind === 'direct' ? 'connected-direct' : 'connected-relay',
    groundStationId: best.groundStationId,
  };
}

/** Light-speed delayed Flight Computer upload queue with blackout-immune autonomous execution. */
export class CommandUploadQueue {
  private readonly items: Map<string, UploadedFlightCommand> = new Map();

  constructor(initialCommands: readonly UploadedFlightCommand[] = []) {
    for (const cmd of initialCommands) this.items.set(cmd.id, { ...cmd });
  }

  enqueue(command: FlightCommandInput, oneWayDelaySec: number, commsConnected = true): UploadedFlightCommand {
    const id = command.id.trim();
    if (!id) throw new RangeError('Command id is required');
    if (this.items.has(id)) throw new RangeError(`Duplicate command id: ${id}`);
    if (!Number.isFinite(command.queuedAtSec) || !Number.isFinite(command.executeAtSec)) {
      throw new RangeError('Command timestamps must be finite');
    }
    if (!Number.isFinite(oneWayDelaySec) || oneWayDelaySec < 0) {
      throw new RangeError('oneWayDelaySec must be finite and non-negative');
    }

    const arrivesAtSec = command.queuedAtSec + oneWayDelaySec;
    const status: FlightCommandStatus = !commsConnected ? 'dropped' : oneWayDelaySec === 0 ? 'armed' : 'in-transit';
    const record: UploadedFlightCommand = {
      ...command, id, oneWayDelaySec, arrivesAtSec, status,
      armedAtSec: status === 'armed' ? command.queuedAtSec : null, executedAtSec: null,
    };
    this.items.set(id, record);
    return record;
  }

  advance(nowSec: number, commsConnected: boolean): readonly UploadedFlightCommand[] {
    if (!Number.isFinite(nowSec)) throw new RangeError('nowSec must be finite');
    const executed: UploadedFlightCommand[] = [];
    for (const [id, cmd] of this.items) {
      let current = cmd;
      if (current.status === 'in-transit' && nowSec >= current.arrivesAtSec) {
        current = commsConnected
          ? { ...current, status: 'armed', armedAtSec: current.arrivesAtSec }
          : { ...current, status: 'dropped' };
        this.items.set(id, current);
      }
      if (current.status === 'armed' && nowSec >= current.executeAtSec) {
        current = { ...current, status: 'executed', executedAtSec: nowSec };
        this.items.set(id, current);
        executed.push(current);
      }
    }
    executed.sort((a, b) => a.executeAtSec - b.executeAtSec || a.queuedAtSec - b.queuedAtSec);
    return executed;
  }

  cancel(id: string, commsConnected = true): boolean {
    const existing = this.items.get(id);
    if (!existing || !commsConnected || (existing.status !== 'in-transit' && existing.status !== 'armed')) return false;
    this.items.set(id, { ...existing, status: 'cancelled' });
    return true;
  }

  getCommand(id: string): UploadedFlightCommand | undefined { return this.items.get(id); }
  getCommands(): readonly UploadedFlightCommand[] { return Array.from(this.items.values()); }
  getByStatus(status: FlightCommandStatus): readonly UploadedFlightCommand[] {
    return this.getCommands().filter(cmd => cmd.status === status);
  }
  clearFinished(): number {
    let removed = 0;
    for (const [id, cmd] of this.items) {
      if (cmd.status === 'executed' || cmd.status === 'dropped' || cmd.status === 'cancelled') {
        this.items.delete(id);
        removed++;
      }
    }
    return removed;
  }
}
