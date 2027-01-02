import {
  partStage,
  stageCount,
  type AeroSurfaceSpec,
  type MaterialId,
  type PartBlueprint,
  type PropellantType,
  type VesselBlueprint,
} from '../../contracts/hardware.ts';
import type { VabMode } from '../../contracts/scenes.ts';
import type { Vec3Tuple } from '../../contracts/world.ts';
import { summarizeBlueprintMass } from '../../data/craft.ts';
import { MATERIALS } from '../../data/materials.ts';
import { PROPELLANTS } from '../../data/propellants.ts';
import type { ProgramCapabilities } from '../../data/tech.ts';
import { tankDryMassKg } from '../../program/progression.ts';

export type StageFinishId =
  | 'paint-white'
  | 'paint-black'
  | 'al-bare'
  | 'sofi-orange'
  | 'stainless'
  | 'carbon';

export const STAGE_FINISHES: readonly { readonly id: StageFinishId; readonly label: string }[] = [
  { id: 'paint-white', label: 'White' },
  { id: 'paint-black', label: 'Black' },
  { id: 'al-bare', label: 'Al-Li' },
  { id: 'sofi-orange', label: 'SOFI' },
  { id: 'stainless', label: 'Steel' },
  { id: 'carbon', label: 'Carbon' },
];

export type VabPartPresetKind = 'nose' | 'cockpit' | 'tank' | 'interstage' | 'wing' | 'fin' | 'gear';

export const BODY_KINDS = new Set<PartBlueprint['kind']>([
  'nose', 'cockpit', 'tank', 'fuselage', 'interstage', 'engine',
]);
const PROTECTED_KINDS = new Set<PartBlueprint['kind']>(['cockpit', 'engine', 'gear']);
const ALLOY_SHELL_IDS = new Set(['stainless', 'al-bare', 'carbon']);
const KEROLOX_DENSITY =
  (1 + PROPELLANTS.kerolox.mixtureRatio) /
  (1 / PROPELLANTS.kerolox.fuel.densityKgM3 + PROPELLANTS.kerolox.mixtureRatio / PROPELLANTS.kerolox.oxidizer.densityKgM3);

export function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function cloneBlueprint(bp: VesselBlueprint): VesselBlueprint {
  return {
    ...bp,
    ...(bp.stages ? { stages: bp.stages.map(s => ({ ...s })) } : {}),
    parts: bp.parts.map(p => ({
      ...p,
      offsetBodyM: [...p.offsetBodyM] as Vec3Tuple,
      ...(p.aeroSurface ? { aeroSurface: { ...p.aeroSurface } } : {}),
      ...(p.engine ? { engine: { ...p.engine } } : {}),
      ...(p.engineDesign ? { engineDesign: { ...p.engineDesign } } : {}),
    })),
  };
}

/** Computes realistic dry mass via `tankDryMassKg` & unlocked `ProgramCapabilities`. */
export function computeStructuralDryMassKg(
  part: Pick<PartBlueprint, 'kind' | 'lengthM' | 'radiusM' | 'materialId' | 'aeroSurface'>,
  caps: ProgramCapabilities,
): number {
  let wallVolumeM3: number;
  if (part.aeroSurface) {
    const s = part.aeroSurface;
    const planform = s.spanM * (s.rootChordM + s.tipChordM) * 0.5;
    wallVolumeM3 = planform * Math.max(0.012, s.thicknessRatio * 0.32);
  } else {
    const surface = 2 * Math.PI * part.radiusM * (part.lengthM + part.radiusM);
    const thickness =
      part.kind === 'fuselage' ? 0.025 : part.kind === 'tank' ? 0.0034 : part.kind === 'nose' ? 0.009 : 0.012;
    wallVolumeM3 = surface * thickness;
  }
  const matId = part.materialId;
  if (ALLOY_SHELL_IDS.has(matId)) {
    return Math.max(12, Math.round(tankDryMassKg(caps, matId as 'stainless' | 'al-bare' | 'carbon', wallVolumeM3)));
  }
  const alRef = MATERIALS['al-bare'];
  const mat = MATERIALS[matId];
  const ratio = (mat.densityKgM3 / mat.yieldFactor) / (alRef.densityKgM3 / alRef.yieldFactor);
  return Math.max(12, Math.round(tankDryMassKg(caps, 'al-bare', wallVolumeM3) * ratio));
}

export function maxTankPropellantKg(radiusM: number, lengthM: number, prop: PropellantType): number {
  if (prop === 'none') return 0;
  const volM3 = Math.PI * radiusM * radiusM * lengthM * 0.82;
  const density = prop === 'jet-a' ? PROPELLANTS['jet-a'].fuel.densityKgM3 : KEROLOX_DENSITY;
  return Math.max(100, Math.round(volM3 * density));
}

export function isProtectedFromFinish(part: PartBlueprint): boolean {
  return PROTECTED_KINDS.has(part.kind) || part.materialId === 'glass' || part.materialId === 'nozzle-alloy';
}

export function applyCapabilitiesToBlueprint(
  bp: VesselBlueprint,
  caps: ProgramCapabilities,
): VesselBlueprint {
  return {
    ...bp,
    parts: bp.parts.map(p => (
      PROTECTED_KINDS.has(p.kind)
        ? p
        : { ...p, dryMassKg: computeStructuralDryMassKg(p, caps) }
    )),
  };
}

export function getBlueprintFlightIssues(bp: VesselBlueprint): readonly string[] {
  const issues: string[] = [];
  if (!bp.parts.some(p => p.kind === 'engine' && Boolean(p.engine))) {
    issues.push('Add or install an engine before launching.');
  }
  if (!bp.parts.some(p => BODY_KINDS.has(p.kind) && p.kind !== 'engine')) {
    issues.push('Add at least one structural body or tank part before launching.');
  }
  if (summarizeBlueprintMass(bp).dryMassKg <= 0) {
    issues.push('Vehicle dry mass must be positive.');
  }
  return issues;
}

function pickUnlockedMaterial(
  caps: ProgramCapabilities,
  preferred: MaterialId,
  fallback: MaterialId,
): MaterialId {
  return caps.materials.includes(preferred) ? preferred : fallback;
}

export function requiredPropellant(parts: readonly PartBlueprint[]): PropellantType | null {
  const eng = parts.find(p => p.kind === 'engine' && p.engine);
  return eng?.engine ? (eng.engine.kind === 'jet' ? 'jet-a' : 'kerolox') : null;
}

export function recomputeReferenceArea(bp: VesselBlueprint): VesselBlueprint {
  let wingArea = 0;
  let maxBodyRadius = 0.4;
  for (const p of bp.parts) {
    if (p.aeroSurface && p.kind === 'wing') {
      wingArea += p.aeroSurface.spanM * (p.aeroSurface.rootChordM + p.aeroSurface.tipChordM) * 0.5;
    } else if (BODY_KINDS.has(p.kind)) {
      maxBodyRadius = Math.max(maxBodyRadius, p.radiusM);
    }
  }
  const ref = wingArea > 1 ? wingArea * 1.38 : Math.PI * maxBodyRadius * maxBodyRadius;
  return { ...bp, referenceAreaM2: Math.max(0.25, Math.round(ref * 100) / 100) };
}

export function findMirroredWing(parts: readonly PartBlueprint[], part: PartBlueprint): PartBlueprint | undefined {
  if (part.kind !== 'wing' || Math.abs(part.offsetBodyM[0]) < 0.05) return undefined;
  return parts.find(
    other =>
      other.id !== part.id &&
      other.kind === 'wing' &&
      Math.abs(other.offsetBodyM[0] + part.offsetBodyM[0]) < 0.15 &&
      Math.abs(other.offsetBodyM[2] - part.offsetBodyM[2]) < 0.15,
  );
}

export function createSnappedPresetParts(
  bp: VesselBlueprint,
  mode: VabMode,
  preset: VabPartPresetKind,
  uid: string,
  caps: ProgramCapabilities,
): { readonly added: PartBlueprint[]; readonly updatedExisting: PartBlueprint[]; readonly gearHeightM: number } {
  const isHangar = mode === 'hangar';
  const bodyParts = bp.parts.filter(p => BODY_KINDS.has(p.kind));
  const core = bodyParts.find(p => p.kind === 'tank' || p.kind === 'fuselage') ?? bodyParts[0];
  const baseRadius = core?.radiusM ?? 0.6;
  const maxForeZ = bodyParts.reduce((m, p) => Math.max(m, p.offsetBodyM[2] + p.lengthM / 2), 0);
  const aftBody = bodyParts.filter(p => p.kind !== 'engine').reduce<PartBlueprint | undefined>(
    (low, p) => (!low || p.offsetBodyM[2] - p.lengthM / 2 < low.offsetBodyM[2] - low.lengthM / 2 ? p : low),
    undefined,
  );
  const aftEdgeZ = aftBody ? aftBody.offsetBodyM[2] - aftBody.lengthM / 2 : -3;
  let updatedExisting = [...bp.parts];
  let gearHeightM = bp.gearHeightM;

  const totalStages = stageCount(bp);
  const multiStage = totalStages > 1;
  const aftStage = aftBody ? partStage(aftBody, totalStages) : 1;
  const coreStage = core ? partStage(core, totalStages) : 1;
  const stageField = (stage: number) => (multiStage ? { stage } : {});
  const aftEngine = updatedExisting.find(p => p.kind === 'engine' && aftBody && p.attachTo === aftBody.id)
    ?? updatedExisting.filter(p => p.kind === 'engine').reduce<PartBlueprint | undefined>(
      (low, p) => (!low || p.offsetBodyM[2] < low.offsetBodyM[2] ? p : low),
      undefined,
    );
  const shiftAftEngine = (newParentId: string, addedLen: number) => {
    if (!aftEngine) return;
    updatedExisting = updatedExisting.map(p =>
      p.id === aftEngine.id
        ? { ...p, attachTo: newParentId, offsetBodyM: [p.offsetBodyM[0], p.offsetBodyM[1], aftEdgeZ - addedLen - p.lengthM / 2] }
        : p,
    );
  };

  if (preset === 'nose') {
    const part: PartBlueprint = {
      id: uid, name: 'Ogive Nose Cone', kind: 'nose', materialId: 'paint-white', dryMassKg: 0,
      propellantCapacityKg: 0, propellantType: 'none', lengthM: 2.2, radiusM: baseRadius,
      offsetBodyM: [0, 0, maxForeZ + 1.1], ...stageField(totalStages),
    };
    return { added: [{ ...part, dryMassKg: computeStructuralDryMassKg(part, caps) }], updatedExisting, gearHeightM };
  }
  if (preset === 'cockpit') {
    return {
      added: [{
        id: uid, name: 'Pressurized Test Cockpit', kind: 'cockpit', materialId: 'glass', dryMassKg: 740,
        propellantCapacityKg: 0, propellantType: 'none', lengthM: 2.2, radiusM: baseRadius,
        offsetBodyM: [0, 0.14, maxForeZ + 1.1], ...stageField(totalStages),
      }],
      updatedExisting, gearHeightM,
    };
  }
  if (preset === 'interstage') {
    const len = 1.8;
    const part: PartBlueprint = {
      id: uid, name: 'Interstage Decoupler', kind: 'interstage',
      materialId: pickUnlockedMaterial(caps, 'carbon', 'paint-black'),
      dryMassKg: 0, propellantCapacityKg: 0, propellantType: 'none',
      lengthM: len, radiusM: baseRadius, offsetBodyM: [0, 0, aftEdgeZ - len / 2],
      ...(aftBody ? { attachTo: aftBody.id } : {}), ...stageField(aftStage),
    };
    shiftAftEngine(uid, len);
    return { added: [{ ...part, dryMassKg: computeStructuralDryMassKg(part, caps) }], updatedExisting, gearHeightM };
  }
  if (preset === 'tank') {
    const len = isHangar ? 4.0 : 5.2;
    const prop: PropellantType = requiredPropellant(bp.parts) ?? (isHangar ? 'jet-a' : 'kerolox');
    const materialId = isHangar
      ? pickUnlockedMaterial(caps, 'al-bare', 'stainless')
      : pickUnlockedMaterial(caps, 'sofi-orange', 'paint-white');
    const part: PartBlueprint = {
      id: uid, name: isHangar ? 'Parametric Fuselage Section' : 'Parametric Propellant Tank',
      kind: isHangar ? 'fuselage' : 'tank', materialId, dryMassKg: 0,
      propellantCapacityKg: Math.round(maxTankPropellantKg(baseRadius, len, prop) * 0.72),
      propellantType: prop, lengthM: len, radiusM: baseRadius,
      offsetBodyM: [0, 0, aftEdgeZ - len / 2], ...(aftBody ? { attachTo: aftBody.id } : {}),
      ...stageField(aftStage),
    };
    shiftAftEngine(uid, len);
    return { added: [{ ...part, dryMassKg: computeStructuralDryMassKg(part, caps) }], updatedExisting, gearHeightM };
  }
  if (preset === 'wing') {
    const aero: AeroSurfaceSpec = {
      spanM: 3.0, rootChordM: 3.2, tipChordM: 1.0, sweepDeg: 35, dihedralDeg: -1,
      thicknessRatio: 0.045, isControlSurface: true, controlAxis: 'roll', maxDeflectionDeg: 20,
    };
    const base = {
      kind: 'wing' as const, materialId: 'stainless' as MaterialId, propellantCapacityKg: 0,
      propellantType: 'none' as PropellantType, lengthM: aero.rootChordM, radiusM: 0.12, aeroSurface: aero,
      ...(core ? { attachTo: core.id } : {}), ...stageField(coreStage),
    };
    const mass = computeStructuralDryMassKg(base, caps);
    const xLat = baseRadius + aero.spanM * 0.5;
    const zPos = core ? core.offsetBodyM[2] - 0.8 : -1.5;
    return {
      added: [
        { ...base, id: `${uid}-l`, name: 'Port Swept Wing', dryMassKg: mass, offsetBodyM: [xLat, -0.08, zPos] },
        { ...base, id: `${uid}-r`, name: 'Starboard Swept Wing', dryMassKg: mass, offsetBodyM: [-xLat, -0.08, zPos] },
      ],
      updatedExisting, gearHeightM,
    };
  }
  if (preset === 'fin') {
    const aero: AeroSurfaceSpec = {
      spanM: isHangar ? 2.6 : 2.0, rootChordM: 1.5, tipChordM: 0.55, sweepDeg: 42, dihedralDeg: 0,
      thicknessRatio: 0.04, isControlSurface: true, controlAxis: 'pitch', maxDeflectionDeg: 16,
    };
    const part: PartBlueprint = {
      id: uid, name: isHangar ? 'Tail Stabilator' : 'Cruciform Stabilizer Fins',
      kind: 'fin', materialId: pickUnlockedMaterial(caps, 'carbon', 'paint-black'), dryMassKg: 0, propellantCapacityKg: 0, propellantType: 'none',
      lengthM: aero.rootChordM, radiusM: 0.07, offsetBodyM: [0, 0, aftEdgeZ + aero.rootChordM * 0.35],
      ...(aftBody ? { attachTo: aftBody.id } : {}), ...stageField(aftStage), aeroSurface: aero,
    };
    return { added: [{ ...part, dryMassKg: computeStructuralDryMassKg(part, caps) }], updatedExisting, gearHeightM };
  }
  gearHeightM = Math.max(gearHeightM, 1.85);
  return {
    added: [{
      id: uid, name: 'Retractable Tricycle Gear', kind: 'gear', materialId: 'stainless', dryMassKg: 220,
      propellantCapacityKg: 0, propellantType: 'none', lengthM: 1.5, radiusM: 0.25,
      offsetBodyM: [0, -1.2, core ? core.offsetBodyM[2] + 0.5 : -0.5],
      ...(core ? { attachTo: core.id } : {}), ...stageField(coreStage),
    }],
    updatedExisting, gearHeightM,
  };
}
