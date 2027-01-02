export type AstronautRole = 'commander' | 'pilot' | 'flight-engineer';
export type AstronautStatus = 'active' | 'assigned' | 'retired' | 'memorial';
export type PatchMotif = 'xplane' | 'karman' | 'orbit' | 'lunar' | 'mars';

export interface PatchPalette {
  readonly primary: string;
  readonly secondary: string;
  readonly accent: string;
  readonly rim: string;
}

export interface AstronautRecord {
  readonly id: string;
  readonly name: string;
  readonly callsign: string;
  readonly role: AstronautRole;
  readonly status: AstronautStatus;
  readonly bio: string;
  readonly portraitSeed: number;
  readonly flights: number;
  readonly flightHours: number;
  readonly peakMach: number;
  readonly peakAltitudeM: number;
  readonly badges: readonly string[];
  readonly missionIds: readonly string[];
  readonly memorialDate?: string;
  readonly memorialNote?: string;
}

export interface MissionPatchSpec {
  readonly id: string;
  readonly missionNumber: number;
  readonly title: string;
  readonly craftName: string;
  readonly date: string;
  readonly crewCallsigns: readonly string[];
  readonly milestone: string;
  readonly motif: PatchMotif;
  readonly palette: PatchPalette;
}

export interface RetiredCraftRecord {
  readonly id: string;
  readonly craftName: string;
  readonly missionTitle: string;
  readonly retiredDate: string;
  readonly flights: number;
  readonly peakMach: number;
  readonly peakAltitudeM: number;
  readonly scorchLevel01: number;
  readonly crewNames: readonly string[];
  readonly plaqueNote: string;
}

export interface HeritageState {
  readonly roster: readonly AstronautRecord[];
  readonly assignedCrewIds: readonly string[];
  readonly patches: readonly MissionPatchSpec[];
  readonly retiredCraft: readonly RetiredCraftRecord[];
  readonly nextMissionNumber: number;
}

export interface CrewFlightOutcomeInput {
  readonly crewIds?: readonly string[];
  readonly missionTitle: string;
  readonly craftName: string;
  readonly date: string;
  readonly durationSec: number;
  readonly peakMach: number;
  readonly peakAltitudeM: number;
  readonly peakGLoad?: number;
  readonly milestones?: readonly string[];
  readonly anomalySurvived?: boolean;
  readonly testStandSurvivor?: boolean;
  readonly fatalLoss?: boolean;
  readonly fatalCause?: string;
  readonly motif?: PatchMotif;
}

export interface RetireCraftInput {
  readonly id?: string;
  readonly craftName: string;
  readonly missionTitle: string;
  readonly retiredDate: string;
  readonly flights: number;
  readonly peakMach: number;
  readonly peakAltitudeM: number;
  readonly scorchLevel01: number;
  readonly crewNames: readonly string[];
  readonly plaqueNote: string;
}

const SCHEMA_VERSION = 1;
const KARMAN_LINE_M = 100_000;

export const PATCH_PALETTES: Readonly<Record<PatchMotif, PatchPalette>> = {
  xplane: { primary: '#132436', secondary: '#244763', accent: '#ffc477', rim: '#d9a45b' },
  karman: { primary: '#0f1b2d', secondary: '#1c3b57', accent: '#89e8bc', rim: '#ffc477' },
  orbit: { primary: '#0c1626', secondary: '#1c304f', accent: '#7ec8e3', rim: '#e8c47a' },
  lunar: { primary: '#151924', secondary: '#2d3548', accent: '#f2e6cf', rim: '#c7b89c' },
  mars: { primary: '#221414', secondary: '#52291f', accent: '#ff9b6a', rim: '#e2a362' },
};

const STARTER_ROSTER: readonly AstronautRecord[] = [
  {
    id: 'vance', name: 'Elena Vance', callsign: 'Sparrow', role: 'commander', status: 'assigned',
    bio: 'Former lakebed glide-test lead. Keeps a brass slide rule in her kneeboard pocket and calls Mach 1 a polite tap on the canopy.',
    portraitSeed: 101, flights: 0, flightHours: 0, peakMach: 0, peakAltitudeM: 0, badges: [], missionIds: [],
  },
  {
    id: 'cole', name: 'Marcus Cole', callsign: 'Valkyrie', role: 'pilot', status: 'active',
    bio: 'Ex-interceptor test pilot who rates every cockpit by how calmly the gauges rattle through transonic buffet.',
    portraitSeed: 207, flights: 0, flightHours: 0, peakMach: 0, peakAltitudeM: 0, badges: [], missionIds: [],
  },
  {
    id: 'zhou', name: 'Mei-Ling Zhou', callsign: 'Vector', role: 'flight-engineer', status: 'active',
    bio: 'Propulsion flight-test engineer. Once diagnosed a sticky LOX check valve by ear over a crackling pad intercom.',
    portraitSeed: 314, flights: 0, flightHours: 0, peakMach: 0, peakAltitudeM: 0, badges: [], missionIds: [],
  },
  {
    id: 'herrera', name: 'Tomas Herrera', callsign: 'Mach', role: 'pilot', status: 'active',
    bio: 'High-altitude weather-balloon chaser turned rocket-plane pilot. Swears the sky turns cobalt twenty seconds before the altimeter admits it.',
    portraitSeed: 429, flights: 0, flightHours: 0, peakMach: 0, peakAltitudeM: 0, badges: [], missionIds: [],
  },
];

function finiteNonNeg(n: number | undefined): number {
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : 0;
}

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

function slugify(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'entry';
}

function mergeUnique(existing: readonly string[], additions: readonly string[]): readonly string[] {
  const seen = new Set(existing);
  const out = [...existing];
  for (const item of additions) {
    const trimmed = item.trim();
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      out.push(trimmed);
    }
  }
  return out;
}

function inferMotif(input: CrewFlightOutcomeInput, milestones: readonly string[]): PatchMotif {
  if (input.motif) return input.motif;
  const joined = `${input.missionTitle} ${milestones.join(' ')}`.toLowerCase();
  if (joined.includes('mars')) return 'mars';
  if (joined.includes('lunar') || joined.includes('moon')) return 'lunar';
  if (joined.includes('orbit')) return 'orbit';
  if (input.peakAltitudeM >= KARMAN_LINE_M || joined.includes('karman')) return 'karman';
  return 'xplane';
}

function deriveEarnedBadges(input: CrewFlightOutcomeInput, motif: PatchMotif): readonly string[] {
  if (input.fatalLoss) return [];
  const badges: string[] = ['First Flight'];
  if (input.peakMach >= 1.0) badges.push('Mach 1 Club');
  if (input.peakMach >= 2.0) badges.push('Mach 2 Ace');
  if (input.peakMach >= 5.0) badges.push('Hypersonic Pioneer');
  if (input.peakAltitudeM >= 15_000) badges.push('Stratosphere Pilot');
  if (input.peakAltitudeM >= KARMAN_LINE_M) badges.push('Karman Wings');
  if (motif === 'orbit') badges.push('Orbital Astronaut');
  if (finiteNonNeg(input.peakGLoad) >= 6.0) badges.push('High-G Veteran');
  if (input.anomalySurvived || input.testStandSurvivor) badges.push('Test Stand Survivor');
  return badges;
}

function primaryMilestoneLabel(input: CrewFlightOutcomeInput, milestones: readonly string[], motif: PatchMotif): string | null {
  if (milestones.length > 0) return milestones[milestones.length - 1]!;
  if (input.peakAltitudeM >= KARMAN_LINE_M) return 'Karman Line (100 km)';
  if (input.peakMach >= 2.0) return `Mach ${input.peakMach.toFixed(1)} Flight`;
  if (input.peakMach >= 1.0) return 'Sound Barrier Mach 1';
  if (input.anomalySurvived || input.testStandSurvivor) return 'Test Stand Recovery';
  if (input.motif) return `${motif.toUpperCase()} Milestone`;
  return null;
}

export function createInitialHeritageState(): HeritageState {
  return {
    roster: STARTER_ROSTER.map(a => ({ ...a, badges: [...a.badges], missionIds: [...a.missionIds] })),
    assignedCrewIds: ['vance'],
    patches: [],
    retiredCraft: [],
    nextMissionNumber: 1,
  };
}

export function assignCrewToMission(state: HeritageState, crewIds: readonly string[]): HeritageState {
  const eligible = new Set(
    state.roster
      .filter(a => a.status === 'active' || a.status === 'assigned')
      .map(a => a.id),
  );
  const nextAssigned: string[] = [];
  for (const id of crewIds) {
    if (eligible.has(id) && !nextAssigned.includes(id)) nextAssigned.push(id);
  }
  const assignedSet = new Set(nextAssigned);
  const roster = state.roster.map((a): AstronautRecord => {
    if (a.status === 'retired' || a.status === 'memorial') return a;
    return { ...a, status: assignedSet.has(a.id) ? 'assigned' : 'active' };
  });
  return { ...state, roster, assignedCrewIds: nextAssigned };
}

export function recordCrewFlightOutcome(state: HeritageState, input: CrewFlightOutcomeInput): HeritageState {
  const requestedIds = input.crewIds !== undefined ? input.crewIds : state.assignedCrewIds;
  const crewSet = new Set(requestedIds);
  const participants = state.roster.filter(
    a => crewSet.has(a.id) && a.status !== 'memorial' && a.status !== 'retired',
  );

  const durationHours = finiteNonNeg(input.durationSec) / 3600;
  const peakMach = finiteNonNeg(input.peakMach);
  const peakAltM = finiteNonNeg(input.peakAltitudeM);
  const milestones = (input.milestones ?? []).map(m => m.trim()).filter(Boolean);
  const motif = inferMotif(input, milestones);
  const earnedBadges = deriveEarnedBadges(input, motif);
  const milestoneLabel = primaryMilestoneLabel(input, milestones, motif);

  const missionNumber = state.nextMissionNumber;
  const missionId = `mission-${String(missionNumber).padStart(2, '0')}-${slugify(input.missionTitle)}`;
  const shouldMintPatch = milestoneLabel !== null && !input.fatalLoss;

  const mintedPatch: MissionPatchSpec | null = shouldMintPatch
    ? {
        id: `patch-${missionId}`,
        missionNumber,
        title: input.missionTitle.trim() || `Mission ${missionNumber}`,
        craftName: input.craftName.trim() || 'Experimental Craft',
        date: input.date,
        crewCallsigns: participants.length > 0 ? participants.map(a => a.callsign) : ['UNCREWED'],
        milestone: milestoneLabel,
        motif,
        palette: { ...PATCH_PALETTES[motif] },
      }
    : null;

  const participantIds = new Set(participants.map(a => a.id));
  const fatalNote = input.fatalCause?.trim()
    ? `${input.missionTitle} (${input.craftName}) — ${input.fatalCause.trim()}`
    : `Lost aboard ${input.craftName} during ${input.missionTitle}`;

  const roster = state.roster.map((a): AstronautRecord => {
    if (!participantIds.has(a.id)) return a;
    const updated: AstronautRecord = {
      ...a,
      flights: a.flights + 1,
      flightHours: Number((a.flightHours + durationHours).toFixed(3)),
      peakMach: Math.max(a.peakMach, peakMach),
      peakAltitudeM: Math.max(a.peakAltitudeM, peakAltM),
      badges: mergeUnique(a.badges, earnedBadges),
      missionIds: mergeUnique(a.missionIds, [missionId]),
      ...(input.fatalLoss
        ? { status: 'memorial' as const, memorialDate: input.date, memorialNote: fatalNote }
        : {}),
    };
    return updated;
  });

  const assignedCrewIds = input.fatalLoss
    ? state.assignedCrewIds.filter(id => !participantIds.has(id))
    : state.assignedCrewIds;

  return {
    ...state,
    roster,
    assignedCrewIds,
    patches: mintedPatch ? [...state.patches, mintedPatch] : state.patches,
    nextMissionNumber: missionNumber + 1,
  };
}

export function retireCraftToHall(state: HeritageState, input: RetireCraftInput): HeritageState {
  const index = state.retiredCraft.length + 1;
  const craftName = input.craftName.trim() || `Retired Vehicle #${index}`;
  const id = input.id?.trim() || `craft-${String(index).padStart(2, '0')}-${slugify(craftName)}`;
  const record: RetiredCraftRecord = {
    id,
    craftName,
    missionTitle: input.missionTitle.trim() || 'Program Record Flight',
    retiredDate: input.retiredDate,
    flights: Math.max(1, Math.round(finiteNonNeg(input.flights))),
    peakMach: finiteNonNeg(input.peakMach),
    peakAltitudeM: finiteNonNeg(input.peakAltitudeM),
    scorchLevel01: clamp01(input.scorchLevel01),
    crewNames: input.crewNames.map(n => n.trim()).filter(Boolean),
    plaqueNote: input.plaqueNote.trim() || 'Preserved in flight-flown condition.',
  };
  return { ...state, retiredCraft: [...state.retiredCraft, record] };
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isRole = (v: unknown): v is AstronautRole =>
  v === 'commander' || v === 'pilot' || v === 'flight-engineer';
const isStatus = (v: unknown): v is AstronautStatus =>
  v === 'active' || v === 'assigned' || v === 'retired' || v === 'memorial';
const isMotif = (v: unknown): v is PatchMotif =>
  v === 'xplane' || v === 'karman' || v === 'orbit' || v === 'lunar' || v === 'mars';

function isStringArray(v: unknown): v is string[] {
  return Array.isArray(v) && v.every(item => typeof item === 'string');
}

function isValidAstronaut(v: unknown): v is AstronautRecord {
  return isObj(v)
    && typeof v.id === 'string' && typeof v.name === 'string' && typeof v.callsign === 'string'
    && isRole(v.role) && isStatus(v.status) && typeof v.bio === 'string'
    && typeof v.portraitSeed === 'number' && Number.isFinite(v.portraitSeed)
    && typeof v.flights === 'number' && typeof v.flightHours === 'number'
    && typeof v.peakMach === 'number' && typeof v.peakAltitudeM === 'number'
    && isStringArray(v.badges) && isStringArray(v.missionIds);
}

function isValidPatch(v: unknown): v is MissionPatchSpec {
  return isObj(v)
    && typeof v.id === 'string' && typeof v.missionNumber === 'number'
    && typeof v.title === 'string' && typeof v.craftName === 'string'
    && typeof v.date === 'string' && isStringArray(v.crewCallsigns)
    && typeof v.milestone === 'string' && isMotif(v.motif)
    && isObj(v.palette) && typeof v.palette.primary === 'string'
    && typeof v.palette.secondary === 'string' && typeof v.palette.accent === 'string'
    && typeof v.palette.rim === 'string';
}

function isValidRetiredCraft(v: unknown): v is RetiredCraftRecord {
  return isObj(v)
    && typeof v.id === 'string' && typeof v.craftName === 'string'
    && typeof v.missionTitle === 'string' && typeof v.retiredDate === 'string'
    && typeof v.flights === 'number' && typeof v.peakMach === 'number'
    && typeof v.peakAltitudeM === 'number' && typeof v.scorchLevel01 === 'number'
    && isStringArray(v.crewNames) && typeof v.plaqueNote === 'string';
}

export function serializeHeritageState(state: HeritageState): string {
  return JSON.stringify({ version: SCHEMA_VERSION, ...state });
}

export function deserializeHeritageState(json: string): HeritageState {
  try {
    const parsed: unknown = JSON.parse(json);
    if (!isObj(parsed) || parsed.version !== SCHEMA_VERSION) return createInitialHeritageState();
    const rawRoster = parsed.roster;
    const rawAssigned = parsed.assignedCrewIds;
    const rawPatches = parsed.patches;
    const rawCraft = parsed.retiredCraft;
    if (!Array.isArray(rawRoster) || !rawRoster.length || !rawRoster.every(isValidAstronaut)) {
      return createInitialHeritageState();
    }
    if (!isStringArray(rawAssigned)) return createInitialHeritageState();
    if (!Array.isArray(rawPatches) || !rawPatches.every(isValidPatch)) return createInitialHeritageState();
    if (!Array.isArray(rawCraft) || !rawCraft.every(isValidRetiredCraft)) return createInitialHeritageState();

    const nextMissionNumber = typeof parsed.nextMissionNumber === 'number'
      && Number.isInteger(parsed.nextMissionNumber) && parsed.nextMissionNumber >= 1
      ? parsed.nextMissionNumber
      : rawPatches.length + 1;

    const validAssigned = rawAssigned.filter(id =>
      rawRoster.some(a => a.id === id && a.status === 'assigned'),
    );
    return {
      roster: rawRoster.map(a => ({ ...a, badges: [...a.badges], missionIds: [...a.missionIds] })),
      assignedCrewIds: validAssigned,
      patches: rawPatches.map(p => ({ ...p, crewCallsigns: [...p.crewCallsigns], palette: { ...p.palette } })),
      retiredCraft: rawCraft.map(c => ({
        ...c, scorchLevel01: clamp01(c.scorchLevel01), crewNames: [...c.crewNames],
      })),
      nextMissionNumber,
    };
  } catch {
    return createInitialHeritageState();
  }
}
