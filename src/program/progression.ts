import type { IProgramState } from '../contracts/program.ts';
import type { SimSnapshot } from '../contracts/sim.ts';
import type { BodyId } from '../contracts/world.ts';
import { MATERIALS } from '../data/materials.ts';
import {
  BASE_CAPABILITIES, DISCIPLINES, TECH_TREE,
  type Discipline, type FlightRegime, type ProgramCapabilities,
} from '../data/tech.ts';
import { EARTH_BODY, LAUNCH_SITES } from '../data/worlds.ts';

type StandFailure = 'ignition' | 'burn-through' | 'pressure-loss' | 'turbine';
export type Anomaly = StandFailure | 'guidance' | 'recovery';
export type Discovery = 'atmosphere' | 'radiation' | 'mapping' | 'sample-return';
type Target = Exclude<BodyId, 'sun'>;
type Credits = Readonly<Partial<Record<Discipline, number>>>;

export interface ProgramState extends IProgramState {
  readonly evidence: readonly Evidence[];
  readonly labCredits: Credits;
  readonly pendingAnomalies: readonly Anomaly[];
  readonly discoveries: readonly { readonly body: Target; readonly kind: Discovery }[];
  readonly qualifiedSeconds: Readonly<Record<string, number>>;
}

const FLIGHT: Record<FlightRegime, Credits> = {
  mach1: { aerothermodynamics: 3, propulsion: 2, materials: 2, avionics: 2, structures: 1 },
  mach2: { aerothermodynamics: 3, propulsion: 3, materials: 2, avionics: 2, structures: 2 },
  mach3: { aerothermodynamics: 4, propulsion: 3, materials: 3, avionics: 2, structures: 2 },
  mach6: { aerothermodynamics: 5, propulsion: 4, materials: 4, avionics: 3, structures: 2 },
  stratosphere: { 'spacecraft-systems': 2, structures: 2, avionics: 2 },
  space: { 'spacecraft-systems': 4, structures: 3, avionics: 3, materials: 3, propulsion: 3 },
  reentry: { aerothermodynamics: 6, materials: 6, structures: 3, avionics: 4, 'spacecraft-systems': 2 },
  orbit: { 'spacecraft-systems': 6, structures: 4, avionics: 5, propulsion: 5, materials: 4 },
};

const INVESTIGATIONS: Record<Anomaly, Credits> = {
  ignition: { propulsion: 2 },
  'burn-through': { materials: 2, propulsion: 1 },
  'pressure-loss': { structures: 1, propulsion: 2 },
  turbine: { propulsion: 1, materials: 2 },
  guidance: { avionics: 2 },
  recovery: { aerothermodynamics: 2, structures: 1 },
};

const STAND = {
  'rocket-light': { propulsion: 2, materials: 1 },
  'rocket-duration': { propulsion: 3, materials: 3, structures: 1 },
  'rocket-endurance': { propulsion: 3, materials: 3, structures: 2 },
  'high-pressure': { propulsion: 3, materials: 4 },
  'jet-light': { propulsion: 2, materials: 1 },
  'jet-duration': { propulsion: 3, materials: 3, structures: 1 },
  'jet-endurance': { propulsion: 3, materials: 3, structures: 2 },
  'hot-section': { propulsion: 3, materials: 4 },
} satisfies Record<string, Credits>;

const AWARDS = { ...FLIGHT, ...INVESTIGATIONS, ...STAND };
type Evidence = keyof typeof AWARDS;

export function createInitialProgramState(agencyName = 'Karman Aerospace'): ProgramState {
  return {
    agencyName,
    funds: 5_000_000,
    epochSec: 0,
    masteryLevels: { propulsion: 1, materials: 1, aerothermodynamics: 1,
      structures: 1, avionics: 1, 'spacecraft-systems': 1 },
    evidence: [], labCredits: {}, pendingAnomalies: [], discoveries: [], qualifiedSeconds: {},
    sciencePoints: 0,
    certifiedComponents: [],
    siteLayouts: [
      {
        siteId: 'cape',
        name: LAUNCH_SITES.cape.name,
        latDeg: LAUNCH_SITES.cape.latDeg,
        lonDeg: LAUNCH_SITES.cape.lonDeg,
        facilities: [{ id: 'lc-01', type: 'launch-pad', xM: 0, zM: 0, headingDeg: 90 }],
        propellantStorageKg: { kerolox: 50_000 },
      },
      {
        siteId: 'desert',
        name: LAUNCH_SITES.desert.name,
        latDeg: LAUNCH_SITES.desert.latDeg,
        lonDeg: LAUNCH_SITES.desert.lonDeg,
        facilities: [{ id: 'rwy-09', type: 'runway', xM: 0, zM: 0, headingDeg: 90 }],
        propellantStorageKg: { 'jet-a': 40_000 },
      },
    ],
    certifiedRoutes: [],
  };
}

function fieldPoints(state: ProgramState, discipline: Discipline): number {
  return state.evidence.reduce((sum, key) => {
    const credits: Credits = AWARDS[key];
    return sum + (credits[discipline] ?? 0);
  }, 0);
}

// Static-fire reports retain their public measurement labels.
export function masteryPoints(state: ProgramState, key: Discipline | 'metallurgy' | 'production'): number {
  const discipline = key === 'metallurgy' ? 'materials' : key === 'production' ? 'structures' : key;
  return fieldPoints(state, discipline) + (state.labCredits[discipline] ?? 0);
}

function advance(state: ProgramState): ProgramState {
  const levels = { ...state.masteryLevels };
  for (const discipline of DISCIPLINES) {
    const points = masteryPoints(state, discipline);
    let tier = 1;
    for (const node of TECH_TREE[discipline]) {
      if (points < node.mastery || (node.flight && !state.evidence.includes(node.flight))) break;
      tier++;
    }
    levels[discipline] = tier;
  }
  return { ...state, masteryLevels: levels };
}

function record(state: ProgramState, events: readonly Evidence[], failure?: Anomaly): ProgramState {
  const fresh = events.filter(key => !state.evidence.includes(key));
  const pending = failure && !state.evidence.includes(failure) && !state.pendingAnomalies.includes(failure);
  if (!fresh.length && !pending) return state;
  return advance({
    ...state, evidence: [...state.evidence, ...fresh],
    pendingAnomalies: pending ? [...state.pendingAnomalies, failure] : state.pendingAnomalies,
  });
}

type Telemetry = Pick<SimSnapshot, 'onGround' | 'clampsAttached' | 'mach' | 'dynamicPressurePa'
  | 'altitudeM' | 'maxAltitudeM' | 'verticalSpeedMS' | 'stagnationHeatFluxWM2' | 'phase' | 'perigeeAltM'>;

/** Consume live snapshots. Vacuum velocity alone cannot qualify atmospheric flight. */
export function recordFlight(state: ProgramState, sample: Telemetry, failure?: Anomaly): ProgramState {
  if (sample.onGround || sample.clampsAttached || sample.phase === 'pad-clamped'
    || sample.phase === 'runway' || sample.phase === 'landed') return state;
  const regimes: FlightRegime[] = [];
  if (sample.altitudeM < EARTH_BODY.atmosphereHeightM && Number.isFinite(sample.dynamicPressurePa)
    && sample.dynamicPressurePa >= 1000 && Number.isFinite(sample.mach)) {
    for (const mach of [1, 2, 3, 6] as const) {
      if (sample.mach >= mach) regimes.push(`mach${mach}`);
    }
  }
  if (Number.isFinite(sample.altitudeM)) {
    if (sample.altitudeM >= 15_000) regimes.push('stratosphere');
    if (sample.altitudeM >= 100_000) regimes.push('space');
    if (sample.phase === 'orbit' && sample.perigeeAltM > EARTH_BODY.atmosphereHeightM
      && sample.perigeeAltM <= sample.altitudeM + 1) regimes.push('orbit');
    if (sample.maxAltitudeM >= 100_000 && sample.altitudeM < 100_000
      && sample.verticalSpeedMS < 0 && sample.stagnationHeatFluxWM2 >= 50_000) regimes.push('reentry');
  }
  return record(state, regimes, failure);
}

export interface StaticFireRecord {
  readonly durationSec: number;
  readonly failure?: StandFailure;
  readonly operatingPoint: { kind: 'rocket'; chamberPressureBar: number }
    | { kind: 'jet'; turbineInletTempK: number | null };
}

/** Credit measured time up to shutdown, including useful telemetry from failed runs. */
export function recordStaticFire(state: ProgramState, run: StaticFireRecord): ProgramState {
  const point = run.operatingPoint;
  const time = run.durationSec;
  const reading = point.kind === 'rocket' ? point.chamberPressureBar : point.turbineInletTempK;
  if (reading !== null && (!Number.isFinite(reading) || reading <= 0)) {
    throw new RangeError('Invalid static-fire operating point');
  }
  if (!Number.isFinite(time) || time < 0 || (run.failure === 'ignition') !== (time === 0)) {
    throw new RangeError('Invalid burn time');
  }
  const milestones: Evidence[] = [];
  if (time >= 1) milestones.push(`${point.kind}-light`);
  if (time >= 30) milestones.push(`${point.kind}-duration`);
  if (time >= 120) milestones.push(`${point.kind}-endurance`);
  if (time >= 30 && point.kind === 'rocket' && point.chamberPressureBar >= 60) milestones.push('high-pressure');
  if (time >= 30 && point.kind === 'jet' && (point.turbineInletTempK ?? 0) >= 1300) milestones.push('hot-section');
  return record(state, milestones, run.failure);
}

export function investigateAnomaly(state: ProgramState, failure: Anomaly): ProgramState {
  if (!state.pendingAnomalies.includes(failure)) return state;
  return record({ ...state, pendingAnomalies: state.pendingAnomalies.filter(a => a !== failure) }, [failure]);
}

/** One analysis per two hardware points. Lab work cannot recursively fund more lab work. */
export function research(state: ProgramState, discipline: Discipline): ProgramState {
  const completed = state.labCredits[discipline] ?? 0;
  const cost = 50_000;
  if (state.funds < cost || completed >= Math.floor(fieldPoints(state, discipline) / 2)) return state;
  return advance({ ...state, funds: state.funds - cost,
    labCredits: { ...state.labCredits, [discipline]: completed + 1 } });
}

export function resolveCapabilities(state: ProgramState): ProgramCapabilities {
  let caps = BASE_CAPABILITIES;
  for (const discipline of DISCIPLINES) {
    for (const { grants } of TECH_TREE[discipline].slice(0, state.masteryLevels[discipline] - 1)) {
      caps = {
        ...caps, ...grants,
        tankDryMassMultiplier: caps.tankDryMassMultiplier * (grants.tankDryMassMultiplier ?? 1),
        materials: [...caps.materials, ...(grants.materials ?? [])],
        propellants: [...caps.propellants, ...(grants.propellants ?? [])],
        cycles: [...caps.cycles, ...(grants.cycles ?? [])],
        cooling: [...caps.cooling, ...(grants.cooling ?? [])],
      };
    }
  }
  return caps;
}

/** Equal-load shell estimate. Input is nominal wall volume at unit yield factor. */
export function tankDryMassKg(caps: ProgramCapabilities, material: 'stainless' | 'al-bare' | 'carbon',
  wallVolumeM3: number): number {
  if (!Number.isFinite(wallVolumeM3) || wallVolumeM3 < 0) throw new RangeError('Invalid wall volume');
  const alloy = MATERIALS[material];
  return wallVolumeM3 * alloy.densityKgM3 / alloy.yieldFactor * caps.tankDryMassMultiplier;
}

const PRESTIGE: Record<Discovery, number> = { atmosphere: 5, radiation: 5, mapping: 10, 'sample-return': 20 };

/** Input is a completed measurement or returned sample. Each result counts once per body. */
export function recordDiscovery(state: ProgramState, body: Target, kind: Discovery): ProgramState {
  if (state.discoveries.some(d => d.body === body && d.kind === kind)) return state;
  return { ...state, discoveries: [...state.discoveries, { body, kind }],
    sciencePoints: state.sciencePoints + PRESTIGE[kind] };
}

export function scientificDiscovery(state: ProgramState, body: Target) {
  const has = (kind: Discovery) => state.discoveries.some(d => d.body === body && d.kind === kind);
  return {
    prestige: state.sciencePoints,
    budgetMultiplier: 1 + state.sciencePoints / 100,
    uncertainty: {
      atmosphere: has('atmosphere') ? 0.15 : 1,
      radiation: has('radiation') ? 0.2 : 1,
      surface: (has('mapping') ? 0.35 : 1) * (has('sample-return') ? 0.5 : 1),
    },
  };
}
