export const FLEET_CONTINUITY_SCHEMA_VERSION = 1;
export const FLEET_VEHICLE_CLASSES = ['aircraft', 'sounding', 'booster', 'orbiter', 'capsule', 'lander'] as const;
export type FleetVehicleClass = (typeof FLEET_VEHICLE_CLASSES)[number];
export const FLEET_VEHICLE_STATUSES = [
  'hangar-ready', 'rolling-out', 'on-pad', 'in-flight',
  'awaiting-retrieval', 'in-transit', 'refurbishing', 'retired', 'lost',
] as const;
export type FleetVehicleStatus = (typeof FLEET_VEHICLE_STATUSES)[number];
export const RETRIEVAL_ASSET_KINDS = ['recovery-ship', 'crane-rig', 'carrier-aircraft'] as const;
export type RetrievalAssetKind = (typeof RETRIEVAL_ASSET_KINDS)[number];
export type FleetTouchdownOutcome = 'nominal' | 'damaged' | 'destroyed';
export type KnownFleetLocationId =
  | 'cape-hangar' | 'mojave-hangar' | 'cape-pad-1' | 'desert-runway-1' | 'cape-runway-1'
  | 'ocean-barge' | 'ocean-splashdown' | 'mojave-divert'
  | 'orbit-aurelia' | 'cinder-surface' | 'heritage-hall';
export type FleetLocationId = KnownFleetLocationId | (string & {});
export const HOME_HANGAR_LOCATIONS: ReadonlySet<string> = new Set(['cape-hangar', 'mojave-hangar']);

export interface FleetMissionEntry {
  readonly flightNumber: number; readonly missionLabel: string;
  readonly launchSiteId: FleetLocationId; readonly launchEpochSec: number;
  readonly touchdownLocationId: FleetLocationId | null; readonly touchdownEpochSec: number | null;
  readonly outcome: FleetTouchdownOutcome | 'in-flight';
  readonly wearDelta: number; readonly scorchDelta: number;
  readonly retrievalAsset: RetrievalAssetKind | null;
}
export interface ActiveRetrievalOrder {
  readonly assetKind: RetrievalAssetKind; readonly costFunds: number;
  readonly automated: boolean; readonly destinationHangarId: FleetLocationId;
}
export interface FleetVehicleRecord {
  readonly serialId: string; readonly vehicleClass: FleetVehicleClass;
  readonly blueprintId: string; readonly name: string;
  readonly flightCount: number; readonly cumulativeWear: number; readonly scorchLevel: number;
  readonly status: FleetVehicleStatus; readonly locationId: FleetLocationId;
  readonly homeHangarId: FleetLocationId; readonly targetLocationId: FleetLocationId | null;
  readonly daysRemainingInStep: number; readonly activeRetrieval: ActiveRetrievalOrder | null;
  readonly flightLog: readonly FleetMissionEntry[];
}
export interface FleetContinuityState {
  readonly schemaVersion: number; readonly vehicles: readonly FleetVehicleRecord[];
  readonly provenRetrievalModes: Readonly<Record<RetrievalAssetKind, number>>;
  readonly nextSerialNumbers: Readonly<Record<FleetVehicleClass, number>>;
  readonly totalRetrievalCostFunds: number;
}
export interface RegisterVehicleInput {
  readonly vehicleClass: FleetVehicleClass; readonly blueprintId: string;
  readonly name?: string; readonly serialId?: string;
  readonly homeHangarId?: FleetLocationId; readonly locationId?: FleetLocationId;
}
export interface RegisterVehicleResult { readonly state: FleetContinuityState; readonly vehicle: FleetVehicleRecord; }
export interface VehicleTouchdownInput {
  readonly locationId: FleetLocationId; readonly outcome: FleetTouchdownOutcome;
  readonly wearDelta: number; readonly scorchDelta: number; readonly epochSec: number;
  readonly missionLabel?: string; readonly refurbDays?: number;
}
export interface VehicleRetrievalInput {
  readonly assetKind: RetrievalAssetKind; readonly transitDays: number;
  readonly costFunds: number; readonly automated: boolean; readonly destinationHangarId?: FleetLocationId;
}

const SERIAL_PREFIX: Readonly<Record<FleetVehicleClass, string>> = {
  aircraft: 'X', sounding: 'SR', booster: 'B', orbiter: 'OV', capsule: 'C', lander: 'L',
};
const INITIAL_SERIAL_START: Readonly<Record<FleetVehicleClass, number>> = {
  aircraft: 1, sounding: 1, booster: 101, orbiter: 101, capsule: 1, lander: 1,
};
const BASE_REFURB_DAYS: Readonly<Record<FleetVehicleClass, number>> = {
  aircraft: 1, sounding: 2, booster: 5, orbiter: 6, capsule: 4, lander: 5,
};
const REFURB_WEAR_RETENTION = 0.2;
const STEP_EPS = 1e-9;

const clamp01 = (n: number) => (!Number.isFinite(n) ? 0 : Math.max(0, Math.min(1, n)));
const round4 = (n: number) => Math.round(n * 10_000) / 10_000;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNonNeg = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const toNonNegInt = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
const trimmedStr = (v: unknown) => (typeof v === 'string' && v.trim().length > 0 ? v.trim() : null);
const isVehicleClass = (v: unknown): v is FleetVehicleClass => typeof v === 'string' && (FLEET_VEHICLE_CLASSES as readonly string[]).includes(v);
const isVehicleStatus = (v: unknown): v is FleetVehicleStatus => typeof v === 'string' && (FLEET_VEHICLE_STATUSES as readonly string[]).includes(v);
const isRetrievalAsset = (v: unknown): v is RetrievalAssetKind => typeof v === 'string' && (RETRIEVAL_ASSET_KINDS as readonly string[]).includes(v);
const isTouchdownOutcome = (v: unknown): v is FleetTouchdownOutcome => v === 'nominal' || v === 'damaged' || v === 'destroyed';
const defaultHangarFor = (cls: FleetVehicleClass): FleetLocationId => (cls === 'aircraft' ? 'mojave-hangar' : 'cape-hangar');

export const formatSerialNumber = (vehicleClass: FleetVehicleClass, sequenceNumber: number): string =>
  `${SERIAL_PREFIX[vehicleClass]}-${String(Math.max(1, Math.floor(Number.isFinite(sequenceNumber) ? sequenceNumber : 1))).padStart(3, '0')}`;
export const isHomeHangarLocation = (locationId: string, homeHangarId?: string): boolean =>
  HOME_HANGAR_LOCATIONS.has(locationId.trim()) || (Boolean(homeHangarId) && locationId.trim() === homeHangarId);
export const isRetrievalAutomationUnlocked = (state: FleetContinuityState, assetKind: RetrievalAssetKind): boolean =>
  (state.provenRetrievalModes[assetKind] ?? 0) >= 1;
export const computeRefurbishmentDays = (
  vehicleClass: FleetVehicleClass, cumulativeWear: number, outcome: Exclude<FleetTouchdownOutcome, 'destroyed'> = 'nominal',
): number => Math.max(0.5, Math.round(BASE_REFURB_DAYS[vehicleClass] * (1 + clamp01(cumulativeWear) * 1.5) * (outcome === 'damaged' ? 1.5 : 1) * 2) / 2);
export const getFleetVehicle = (state: FleetContinuityState, serialId: string): FleetVehicleRecord | undefined =>
  state.vehicles.find(v => v.serialId === serialId);
export const getVehiclesByStatus = (state: FleetContinuityState, status: FleetVehicleStatus): readonly FleetVehicleRecord[] =>
  state.vehicles.filter(v => v.status === status);
export const getVehiclesAtLocation = (state: FleetContinuityState, locationId: FleetLocationId): readonly FleetVehicleRecord[] =>
  state.vehicles.filter(v => v.locationId === locationId);

function makeReadyVehicle(
  serialId: string, vehicleClass: FleetVehicleClass, blueprintId: string,
  name: string, locationId: FleetLocationId, homeHangarId: FleetLocationId,
): FleetVehicleRecord {
  return {
    serialId, vehicleClass, blueprintId, name, flightCount: 0, cumulativeWear: 0, scorchLevel: 0,
    status: 'hangar-ready', locationId, homeHangarId, targetLocationId: null,
    daysRemainingInStep: 0, activeRetrieval: null, flightLog: [],
  };
}

export function createInitialFleetState(): FleetContinuityState {
  return {
    schemaVersion: FLEET_CONTINUITY_SCHEMA_VERSION,
    vehicles: [
      makeReadyVehicle('X-001', 'aircraft', 'xplane-0', 'X-0 Dart', 'mojave-hangar', 'mojave-hangar'),
      makeReadyVehicle('SR-001', 'sounding', 'sounding-0', 'Karman-0 Sounding Rocket', 'cape-hangar', 'cape-hangar'),
      makeReadyVehicle('B-101', 'booster', 'orbital-booster-1', 'Orbital First Stage', 'cape-hangar', 'cape-hangar'),
    ],
    provenRetrievalModes: { 'recovery-ship': 0, 'crane-rig': 0, 'carrier-aircraft': 0 },
    nextSerialNumbers: { aircraft: 2, sounding: 2, booster: 102, orbiter: 101, capsule: 1, lander: 1 },
    totalRetrievalCostFunds: 0,
  };
}

function requireVehicle(state: FleetContinuityState, serialId: string): { index: number; vehicle: FleetVehicleRecord } {
  const index = state.vehicles.findIndex(v => v.serialId === serialId);
  if (index < 0) throw new RangeError(`Unknown fleet vehicle serial: ${serialId}`);
  return { index, vehicle: state.vehicles[index]! };
}
function replaceVehicle(state: FleetContinuityState, index: number, nextVehicle: FleetVehicleRecord): FleetContinuityState {
  return { ...state, vehicles: state.vehicles.map((v, i) => (i === index ? nextVehicle : v)) };
}

export function registerManufacturedVehicle(state: FleetContinuityState, input: RegisterVehicleInput): RegisterVehicleResult {
  if (!isVehicleClass(input.vehicleClass)) throw new RangeError(`Invalid vehicle class: ${String(input.vehicleClass)}`);
  const blueprintId = trimmedStr(input.blueprintId);
  if (!blueprintId) throw new RangeError('Blueprint ID is required to register a vehicle');
  const existing = new Set(state.vehicles.map(v => v.serialId));
  let counter = Math.max(INITIAL_SERIAL_START[input.vehicleClass], toNonNegInt(state.nextSerialNumbers[input.vehicleClass]));
  let serialId: string;
  if (input.serialId !== undefined) {
    const custom = trimmedStr(input.serialId);
    if (!custom) throw new RangeError('Explicit serial ID cannot be empty');
    if (existing.has(custom)) throw new RangeError(`Duplicate vehicle serial ID: ${custom}`);
    serialId = custom;
  } else {
    serialId = formatSerialNumber(input.vehicleClass, counter);
    while (existing.has(serialId)) { counter += 1; serialId = formatSerialNumber(input.vehicleClass, counter); }
    counter += 1;
  }
  const homeHangarId = (trimmedStr(input.homeHangarId) ?? defaultHangarFor(input.vehicleClass)) as FleetLocationId;
  const locationId = (trimmedStr(input.locationId) ?? homeHangarId) as FleetLocationId;
  const vehicle = makeReadyVehicle(serialId, input.vehicleClass, blueprintId, trimmedStr(input.name) ?? `${blueprintId} (${serialId})`, locationId, homeHangarId);
  return {
    vehicle,
    state: { ...state, vehicles: [...state.vehicles, vehicle], nextSerialNumbers: { ...state.nextSerialNumbers, [input.vehicleClass]: counter } },
  };
}

export function beginVehicleRollout(
  state: FleetContinuityState, serialId: string, padId: FleetLocationId, rolloutDays: number,
): FleetContinuityState {
  const { index, vehicle } = requireVehicle(state, serialId);
  if (vehicle.status !== 'hangar-ready') throw new RangeError(`Vehicle ${serialId} cannot roll out from '${vehicle.status}'`);
  const targetPad = trimmedStr(padId) as FleetLocationId | null;
  if (!targetPad) throw new RangeError('Target pad ID is required for rollout');
  if (!isNonNeg(rolloutDays)) throw new RangeError('Rollout duration must be a non-negative finite number of days');
  const padBusy = state.vehicles.some(
    v => v.serialId !== serialId && ((v.status === 'on-pad' && v.locationId === targetPad) || (v.status === 'rolling-out' && v.targetLocationId === targetPad)),
  );
  if (padBusy) throw new RangeError(`Pad ${targetPad} is already occupied or reserved for rollout`);
  return replaceVehicle(state, index, rolloutDays <= STEP_EPS
    ? { ...vehicle, status: 'on-pad', locationId: targetPad, targetLocationId: null, daysRemainingInStep: 0 }
    : { ...vehicle, status: 'rolling-out', targetLocationId: targetPad, daysRemainingInStep: round4(rolloutDays) });
}

export function markVehicleLaunched(
  state: FleetContinuityState, serialId: string, epochSec: number, missionLabel: string,
): FleetContinuityState {
  const { index, vehicle } = requireVehicle(state, serialId);
  if (vehicle.status !== 'on-pad') throw new RangeError(`Vehicle ${serialId} must be 'on-pad' to launch (currently '${vehicle.status}')`);
  if (!isNonNeg(epochSec)) throw new RangeError('Launch epoch must be a non-negative finite number');
  const flightNumber = vehicle.flightCount + 1;
  const entry: FleetMissionEntry = {
    flightNumber, missionLabel: trimmedStr(missionLabel) ?? `${vehicle.serialId} Flight ${flightNumber}`,
    launchSiteId: vehicle.locationId, launchEpochSec: epochSec,
    touchdownLocationId: null, touchdownEpochSec: null, outcome: 'in-flight',
    wearDelta: 0, scorchDelta: 0, retrievalAsset: null,
  };
  return replaceVehicle(state, index, {
    ...vehicle, flightCount: flightNumber, status: 'in-flight',
    targetLocationId: null, daysRemainingInStep: 0, activeRetrieval: null, flightLog: [...vehicle.flightLog, entry],
  });
}

export function recordVehicleTouchdown(
  state: FleetContinuityState, serialId: string, input: VehicleTouchdownInput,
): FleetContinuityState {
  const { index, vehicle } = requireVehicle(state, serialId);
  if (vehicle.status !== 'in-flight') throw new RangeError(`Vehicle ${serialId} must be 'in-flight' for touchdown (currently '${vehicle.status}')`);
  const locationId = trimmedStr(input.locationId) as FleetLocationId | null;
  if (!locationId) throw new RangeError('Touchdown location ID is required');
  if (!isTouchdownOutcome(input.outcome)) throw new RangeError(`Invalid touchdown outcome: ${String(input.outcome)}`);
  if (!isNonNeg(input.wearDelta) || !isNonNeg(input.scorchDelta) || !isNonNeg(input.epochSec)) {
    throw new RangeError('Touchdown wear, scorch, and epoch must be non-negative finite numbers');
  }
  if (input.refurbDays !== undefined && !isNonNeg(input.refurbDays)) throw new RangeError('Refurbishment duration must be non-negative');
  const lastFlight = vehicle.flightLog.at(-1);
  if (lastFlight && input.epochSec < lastFlight.launchEpochSec) throw new RangeError('Touchdown epoch cannot precede launch epoch');

  const cumulativeWear = round4(clamp01(vehicle.cumulativeWear + input.wearDelta));
  const scorchLevel = round4(clamp01(vehicle.scorchLevel + input.scorchDelta));
  const flightLog = vehicle.flightLog.map((entry, idx): FleetMissionEntry => idx !== vehicle.flightLog.length - 1 ? entry : {
    ...entry, missionLabel: trimmedStr(input.missionLabel) ?? entry.missionLabel,
    touchdownLocationId: locationId, touchdownEpochSec: input.epochSec,
    outcome: input.outcome, wearDelta: round4(input.wearDelta), scorchDelta: round4(input.scorchDelta),
  });
  const base = { ...vehicle, cumulativeWear, scorchLevel, locationId, targetLocationId: null, activeRetrieval: null, flightLog };
  if (input.outcome === 'destroyed') return replaceVehicle(state, index, { ...base, status: 'lost', daysRemainingInStep: 0 });
  if (isHomeHangarLocation(locationId, vehicle.homeHangarId)) {
    const refurbDays = input.refurbDays ?? computeRefurbishmentDays(vehicle.vehicleClass, cumulativeWear, input.outcome);
    return replaceVehicle(state, index, {
      ...base,
      status: refurbDays <= STEP_EPS ? 'hangar-ready' : 'refurbishing',
      daysRemainingInStep: refurbDays <= STEP_EPS ? 0 : round4(refurbDays),
    });
  }
  return replaceVehicle(state, index, { ...base, status: 'awaiting-retrieval', daysRemainingInStep: 0 });
}

export function dispatchVehicleRetrieval(
  state: FleetContinuityState, serialId: string, input: VehicleRetrievalInput,
): FleetContinuityState {
  const { index, vehicle } = requireVehicle(state, serialId);
  if (vehicle.status !== 'awaiting-retrieval') throw new RangeError(`Vehicle ${serialId} is not awaiting retrieval (currently '${vehicle.status}')`);
  if (!isRetrievalAsset(input.assetKind)) throw new RangeError(`Invalid retrieval asset: ${String(input.assetKind)}`);
  if (!Number.isFinite(input.transitDays) || input.transitDays <= 0) throw new RangeError('Retrieval transit duration must be positive');
  if (!isNonNeg(input.costFunds)) throw new RangeError('Retrieval cost must be a non-negative finite amount');
  if (input.automated && !isRetrievalAutomationUnlocked(state, input.assetKind)) {
    throw new RangeError(`Automated '${input.assetKind}' retrieval requires at least 1 proven hands-on retrieval first`);
  }
  const destinationHangarId = (trimmedStr(input.destinationHangarId) ?? vehicle.homeHangarId) as FleetLocationId;
  const flightLog = vehicle.flightLog.map((e, i): FleetMissionEntry => i === vehicle.flightLog.length - 1 ? { ...e, retrievalAsset: input.assetKind } : e);
  return {
    ...replaceVehicle(state, index, {
      ...vehicle, status: 'in-transit', targetLocationId: destinationHangarId, daysRemainingInStep: round4(input.transitDays),
      activeRetrieval: { assetKind: input.assetKind, costFunds: input.costFunds, automated: input.automated, destinationHangarId },
      flightLog,
    }),
    totalRetrievalCostFunds: state.totalRetrievalCostFunds + input.costFunds,
  };
}

export function advanceFleetDays(state: FleetContinuityState, days: number): FleetContinuityState {
  if (!isNonNeg(days)) throw new RangeError('Calendar advance days must be a non-negative finite number');
  if (days <= STEP_EPS) return state;
  const proven = { ...state.provenRetrievalModes };
  const vehicles = state.vehicles.map((vehicle): FleetVehicleRecord => {
    let cur = vehicle;
    let remainingAdvance = days;
    if (cur.status === 'rolling-out') {
      const left = cur.daysRemainingInStep - remainingAdvance;
      if (left > STEP_EPS) return { ...cur, daysRemainingInStep: round4(left) };
      return { ...cur, status: 'on-pad', locationId: cur.targetLocationId ?? cur.locationId, targetLocationId: null, daysRemainingInStep: 0 };
    }
    if (cur.status === 'in-transit') {
      const left = cur.daysRemainingInStep - remainingAdvance;
      if (left > STEP_EPS) return { ...cur, daysRemainingInStep: round4(left) };
      remainingAdvance = Math.max(0, -left);
      const order = cur.activeRetrieval;
      if (order) proven[order.assetKind] = (proven[order.assetKind] ?? 0) + 1;
      const lastOutcome = cur.flightLog.at(-1)?.outcome === 'damaged' ? 'damaged' : 'nominal';
      cur = {
        ...cur, status: 'refurbishing',
        locationId: order?.destinationHangarId ?? cur.targetLocationId ?? cur.homeHangarId,
        targetLocationId: null, daysRemainingInStep: computeRefurbishmentDays(cur.vehicleClass, cur.cumulativeWear, lastOutcome),
        activeRetrieval: null,
      };
    }
    if (cur.status === 'refurbishing') {
      const left = cur.daysRemainingInStep - remainingAdvance;
      if (left > STEP_EPS) return { ...cur, daysRemainingInStep: round4(left) };
      return { ...cur, status: 'hangar-ready', cumulativeWear: round4(cur.cumulativeWear * REFURB_WEAR_RETENTION), daysRemainingInStep: 0 };
    }
    return cur;
  });
  return { ...state, vehicles, provenRetrievalModes: proven };
}

export function retireVehicleToHeritage(state: FleetContinuityState, serialId: string): FleetContinuityState {
  const { index, vehicle } = requireVehicle(state, serialId);
  if (vehicle.status !== 'hangar-ready') throw new RangeError(`Vehicle ${serialId} must be 'hangar-ready' to retire (currently '${vehicle.status}')`);
  return replaceVehicle(state, index, {
    ...vehicle, status: 'retired', locationId: 'heritage-hall', targetLocationId: null, daysRemainingInStep: 0, activeRetrieval: null,
  });
}

function parseMissionEntry(raw: unknown, fallbackNum: number): FleetMissionEntry | null {
  if (!isObj(raw)) return null;
  return {
    flightNumber: toNonNegInt(raw.flightNumber) || fallbackNum,
    missionLabel: trimmedStr(raw.missionLabel) ?? `Flight ${fallbackNum}`,
    launchSiteId: (trimmedStr(raw.launchSiteId) ?? 'cape-pad-1') as FleetLocationId,
    launchEpochSec: isNonNeg(raw.launchEpochSec) ? raw.launchEpochSec : 0,
    touchdownLocationId: trimmedStr(raw.touchdownLocationId) as FleetLocationId | null,
    touchdownEpochSec: isNonNeg(raw.touchdownEpochSec) ? raw.touchdownEpochSec : null,
    outcome: raw.outcome === 'in-flight' || isTouchdownOutcome(raw.outcome) ? raw.outcome : 'nominal',
    wearDelta: isNonNeg(raw.wearDelta) ? round4(raw.wearDelta) : 0,
    scorchDelta: isNonNeg(raw.scorchDelta) ? round4(raw.scorchDelta) : 0,
    retrievalAsset: isRetrievalAsset(raw.retrievalAsset) ? raw.retrievalAsset : null,
  };
}

function parseVehicleRecord(raw: unknown): FleetVehicleRecord | null {
  const serialId = isObj(raw) ? trimmedStr(raw.serialId) : null;
  const blueprintId = isObj(raw) ? trimmedStr(raw.blueprintId) : null;
  if (!isObj(raw) || !serialId || !blueprintId || !isVehicleClass(raw.vehicleClass)) return null;
  const status: FleetVehicleStatus = isVehicleStatus(raw.status) ? raw.status : 'hangar-ready';
  const homeHangarId = (trimmedStr(raw.homeHangarId) ?? defaultHangarFor(raw.vehicleClass)) as FleetLocationId;
  const locationId = (trimmedStr(raw.locationId) ?? homeHangarId) as FleetLocationId;
  const flightLog = Array.isArray(raw.flightLog)
    ? raw.flightLog.map((e, i) => parseMissionEntry(e, i + 1)).filter((e): e is FleetMissionEntry => e !== null)
    : [];
  const rawOrder = raw.activeRetrieval;
  const activeRetrieval: ActiveRetrievalOrder | null = status === 'in-transit' && isObj(rawOrder) && isRetrievalAsset(rawOrder.assetKind)
    ? {
        assetKind: rawOrder.assetKind, costFunds: isNonNeg(rawOrder.costFunds) ? rawOrder.costFunds : 0,
        automated: Boolean(rawOrder.automated),
        destinationHangarId: (trimmedStr(rawOrder.destinationHangarId) ?? homeHangarId) as FleetLocationId,
      }
    : null;
  return {
    serialId, vehicleClass: raw.vehicleClass, blueprintId,
    name: trimmedStr(raw.name) ?? `${blueprintId} (${serialId})`,
    flightCount: Math.max(toNonNegInt(raw.flightCount), flightLog.length),
    cumulativeWear: round4(clamp01(typeof raw.cumulativeWear === 'number' ? raw.cumulativeWear : 0)),
    scorchLevel: round4(clamp01(typeof raw.scorchLevel === 'number' ? raw.scorchLevel : 0)),
    status, locationId, homeHangarId,
    targetLocationId: (status === 'rolling-out' || status === 'in-transit') ? trimmedStr(raw.targetLocationId) as FleetLocationId | null : null,
    daysRemainingInStep: (status === 'rolling-out' || status === 'in-transit' || status === 'refurbishing')
      && isNonNeg(raw.daysRemainingInStep) ? round4(raw.daysRemainingInStep) : 0,
    activeRetrieval, flightLog,
  };
}

export function migrateFleetState(raw: unknown): FleetContinuityState {
  const initial = createInitialFleetState();
  if (!isObj(raw)) return initial;
  const seen = new Set<string>();
  const vehicles: FleetVehicleRecord[] = [];
  if (Array.isArray(raw.vehicles)) {
    for (const item of raw.vehicles) {
      const parsed = parseVehicleRecord(item);
      if (parsed && !seen.has(parsed.serialId)) { seen.add(parsed.serialId); vehicles.push(parsed); }
    }
  }
  const finalVehicles = vehicles.length > 0 ? vehicles : initial.vehicles;
  const rawProven = isObj(raw.provenRetrievalModes) ? raw.provenRetrievalModes : {};
  const rawCounters = isObj(raw.nextSerialNumbers) ? raw.nextSerialNumbers : {};
  const nextSerialNumbers = { ...INITIAL_SERIAL_START } as Record<FleetVehicleClass, number>;
  for (const cls of FLEET_VEHICLE_CLASSES) nextSerialNumbers[cls] = Math.max(INITIAL_SERIAL_START[cls], toNonNegInt(rawCounters[cls]));
  for (const v of finalVehicles) {
    const match = new RegExp(`^${SERIAL_PREFIX[v.vehicleClass]}-(\\d+)$`).exec(v.serialId);
    if (match) nextSerialNumbers[v.vehicleClass] = Math.max(nextSerialNumbers[v.vehicleClass], Number(match[1]) + 1);
  }
  return {
    schemaVersion: FLEET_CONTINUITY_SCHEMA_VERSION, vehicles: finalVehicles, nextSerialNumbers,
    provenRetrievalModes: {
      'recovery-ship': toNonNegInt(rawProven['recovery-ship']),
      'crane-rig': toNonNegInt(rawProven['crane-rig']),
      'carrier-aircraft': toNonNegInt(rawProven['carrier-aircraft']),
    },
    totalRetrievalCostFunds: isNonNeg(raw.totalRetrievalCostFunds) ? raw.totalRetrievalCostFunds : 0,
  };
}

export const serializeFleetState = (state: FleetContinuityState): string => JSON.stringify(state);
export function deserializeFleetState(json: string): FleetContinuityState {
  try { return migrateFleetState(JSON.parse(json)); } catch { return createInitialFleetState(); }
}
