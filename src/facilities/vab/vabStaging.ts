import {
  partStage,
  stageCount,
  type PartBlueprint,
  type PropellantType,
  type PropulsionKind,
  type StageMeta,
  type VesselBlueprint,
} from '../../contracts/hardware.ts';
import type { CertifiedEngineEntry } from '../../contracts/session.ts';
import { summarizeBlueprintMass } from '../../data/craft.ts';
import { STANDARD_GRAVITY_MS2 } from '../../data/worlds.ts';
import { ORBITAL_DELTA_V_MS, planStages, stageBurns } from '../../sim/staging.ts';
import {
  BODY_KINDS,
  clamp,
  findMirroredWing,
  maxTankPropellantKg,
  requiredPropellant,
} from './vabParts.ts';

export const MAX_VAB_STAGES = 3;

export type EngineSwapTarget = string | { readonly partId?: string; readonly stage?: number };

export interface StageStats {
  readonly stage: number;
  readonly name: string;
  readonly partCount: number;
  readonly dryMassKg: number;
  readonly propellantCapacityKg: number;
  readonly ignitionMassKg: number;
  readonly burnoutMassKg: number;
  readonly thrustSLN: number;
  readonly thrustVacN: number;
  readonly twrSL: number;
  readonly twrVac: number;
  readonly deltaVVacMS: number;
  readonly burnSec: number;
  readonly engineName: string | null;
  readonly hasRocketEngine: boolean;
}

export interface StackSummary {
  readonly stageCount: number;
  readonly stages: readonly StageStats[];
  readonly totalDeltaVVacMS: number;
  readonly orbitalCapable: boolean;
  readonly orbitalThresholdMS: number;
}

export interface VehicleSummary extends StackSummary {
  readonly dryMassKg: number;
  readonly propellantCapacityKg: number;
  readonly wetMassKg: number;
  readonly thrustSLN: number;
  readonly thrustVacN: number;
  readonly twrSL: number;
  readonly twrVac: number;
  readonly propulsionKind: PropulsionKind | 'none';
  readonly deltaVMS: number | null;
  readonly wingAreaM2: number;
  readonly wingLoadingKgM2: number | null;
  readonly propellantMismatch: boolean;
  readonly partCount: number;
}

/** Keeps `blueprint.stages` aligned with the highest stage assigned on its parts. */
export function syncBlueprintStages(bp: VesselBlueprint): VesselBlueprint {
  const total = stageCount(bp);
  const maxStage = bp.parts.reduce((m, p) => Math.max(m, partStage(p, total)), 1);
  if (maxStage <= 1) {
    if (!bp.stages && !bp.parts.some(p => p.stage !== undefined)) return bp;
    const { stages: _unused, ...rest } = bp;
    return { ...rest, parts: bp.parts.map(({ stage: _s, ...part }) => part) };
  }
  const existing = bp.stages ?? [];
  const stages: StageMeta[] = Array.from({ length: maxStage }, (_, i) => (
    existing[i]
      ? { ...existing[i]! }
      : { name: i === 0 ? 'Booster' : `Stage ${i + 1}`, ignitionDelaySec: i === 0 ? 0 : 2 }
  ));
  return { ...bp, stages };
}

/** Computes per-stage mass, TWR, and Tsiolkovsky vacuum delta-V directly from `src/sim/staging.ts`. */
export function computeStackSummary(bp: VesselBlueprint): StackSummary {
  const plans = planStages(bp);
  const burns = stageBurns(plans);
  const stages: StageStats[] = plans.map((plan, i) => {
    const burn = burns[i]!;
    const spec = plan.engine?.engine;
    const ab = spec?.kind === 'jet' ? (spec.afterburnerMultiplier ?? 1) : 1;
    const thrustSLN = spec ? spec.maxThrustSLN * ab : 0;
    const thrustVacN = spec ? spec.maxThrustVacN * ab : 0;
    const weightN = burn.ignitionMassKg * STANDARD_GRAVITY_MS2;
    const deltaVVacMS = Number.isFinite(burn.deltaVVacMS) && burn.deltaVVacMS > 0 ? burn.deltaVVacMS : 0;
    const burnSec = Number.isFinite(burn.burnSec) && burn.burnSec > 0 ? burn.burnSec : 0;
    return {
      stage: plan.stage,
      name: plan.meta.name,
      partCount: plan.parts.length,
      dryMassKg: plan.dryMassKg,
      propellantCapacityKg: plan.propellantCapacityKg,
      ignitionMassKg: burn.ignitionMassKg,
      burnoutMassKg: burn.burnoutMassKg,
      thrustSLN,
      thrustVacN,
      twrSL: weightN > 0 ? thrustSLN / weightN : 0,
      twrVac: weightN > 0 ? thrustVacN / weightN : 0,
      deltaVVacMS,
      burnSec,
      engineName: plan.engine?.name ?? null,
      hasRocketEngine: spec?.kind === 'rocket',
    };
  });
  const totalDeltaVVacMS = stages.reduce((sum, s) => sum + s.deltaVVacMS, 0);
  return {
    stageCount: stageCount(bp),
    stages,
    totalDeltaVVacMS,
    orbitalCapable: totalDeltaVVacMS >= ORBITAL_DELTA_V_MS,
    orbitalThresholdMS: ORBITAL_DELTA_V_MS,
  };
}

export function buildVehicleSummary(bp: VesselBlueprint): VehicleSummary {
  const { dryMassKg, propellantCapacityKg, wetMassKg } = summarizeBlueprintMass(bp);
  const stack = computeStackSummary(bp);
  const first = stack.stages[0];
  const total = stack.stageCount;
  let wingAreaM2 = 0;
  let propulsionKind: PropulsionKind | 'none' = 'none';
  for (const part of bp.parts) {
    if (part.kind === 'engine' && part.engine && (propulsionKind === 'none' || partStage(part, total) === 1)) {
      propulsionKind = part.engine.kind;
    } else if (part.kind === 'wing' && part.aeroSurface) {
      wingAreaM2 += part.aeroSurface.spanM * (part.aeroSurface.rootChordM + part.aeroSurface.tipChordM) * 0.5;
    }
  }
  const hasRocket = stack.stages.some(s => s.hasRocketEngine);
  const fallbackReq = requiredPropellant(bp.parts);
  const propellantMismatch = bp.parts.some(p => {
    if ((p.kind !== 'tank' && p.kind !== 'fuselage') || p.propellantCapacityKg <= 0) return false;
    const stg = partStage(p, total);
    const stgEng = bp.parts.find(e => e.kind === 'engine' && e.engine && partStage(e, total) === stg);
    const req = stgEng?.engine ? (stgEng.engine.kind === 'jet' ? 'jet-a' : 'kerolox') : fallbackReq;
    return req !== null && p.propellantType !== req;
  });
  return {
    ...stack,
    dryMassKg,
    propellantCapacityKg,
    wetMassKg,
    thrustSLN: first?.thrustSLN ?? 0,
    thrustVacN: first?.thrustVacN ?? 0,
    twrSL: first?.twrSL ?? 0,
    twrVac: first?.twrVac ?? 0,
    propulsionKind,
    deltaVMS: hasRocket ? stack.totalDeltaVVacMS : null,
    wingAreaM2,
    wingLoadingKgM2: wingAreaM2 > 0.1 ? wetMassKg / wingAreaM2 : null,
    propellantMismatch,
    partCount: bp.parts.length,
  };
}

export function getEffectivePartStage(bp: VesselBlueprint, partId: string | null): number {
  const total = stageCount(bp);
  if (!partId) return 1;
  const part = bp.parts.find(p => p.id === partId);
  return part ? partStage(part, total) : 1;
}

export function applyPartStageChange(
  bp: VesselBlueprint,
  partRef: number | string,
  stage: number,
): VesselBlueprint | null {
  if (!Number.isInteger(stage) || stage < 1 || stage > MAX_VAB_STAGES) return null;
  const idx = typeof partRef === 'number' ? partRef : bp.parts.findIndex(p => p.id === partRef);
  if (idx < 0 || idx >= bp.parts.length) return null;
  const currentTotal = stageCount(bp);
  const target = bp.parts[idx]!;
  const mirror = findMirroredWing(bp.parts, target);
  const mirrorSame = !mirror || partStage(mirror, currentTotal) === stage;
  if (partStage(target, currentTotal) === stage && mirrorSame) return null;
  const updatedIds = new Set([target.id, ...(mirror ? [mirror.id] : [])]);
  const parts = bp.parts.map(p => ({
    ...p,
    stage: updatedIds.has(p.id) ? stage : partStage(p, currentTotal),
  }));
  return syncBlueprintStages({ ...bp, parts });
}

export function applyStageEngineSwap(
  bp: VesselBlueprint,
  entry: CertifiedEngineEntry,
  target: EngineSwapTarget | undefined,
  selectedPartId: string | null,
  newEngineId: string,
): { readonly blueprint: VesselBlueprint; readonly selectedId: string } {
  const total = stageCount(bp);
  const partId = typeof target === 'string' ? target : target?.partId;
  const explicitStage = typeof target === 'object' ? target?.stage : undefined;
  const targetStage = explicitStage ?? getEffectivePartStage(bp, partId ?? selectedPartId);
  const reqProp: PropellantType = entry.spec.kind === 'jet' ? 'jet-a' : 'kerolox';
  const exitR = Math.sqrt(Math.max(0.01, entry.spec.exitAreaM2) / Math.PI);
  const lengthM = entry.spec.kind === 'jet' ? clamp(exitR * 6.2, 1.8, 4.6) : clamp(exitR * 4.4, 1.2, 4.0);
  const radiusM = clamp(exitR * 1.15, 0.25, 1.6);
  const existing = partId
    ? bp.parts.find(p => p.id === partId)
    : bp.parts.find(p => p.kind === 'engine' && partStage(p, total) === targetStage);
  const resolvedStage = existing ? partStage(existing, total) : targetStage;
  const selectedId = existing?.id ?? newEngineId;
  let parts: PartBlueprint[];

  if (existing) {
    const parent = existing.attachTo ? bp.parts.find(p => p.id === existing.attachTo) : undefined;
    const snappedZ = parent ? parent.offsetBodyM[2] - parent.lengthM / 2 - lengthM / 2 : existing.offsetBodyM[2];
    parts = bp.parts.map(p => {
      if (p.id === existing.id) {
        return {
          ...p, name: entry.name, materialId: 'nozzle-alloy', dryMassKg: entry.spec.dryMassKg,
          lengthM, radiusM, offsetBodyM: [p.offsetBodyM[0], p.offsetBodyM[1], snappedZ],
          engine: { ...entry.spec }, engineDesign: { ...entry.design },
        };
      }
      if ((p.kind === 'tank' || p.kind === 'fuselage') && partStage(p, total) === resolvedStage) {
        const cap = p.propellantCapacityKg > 0
          ? p.propellantCapacityKg
          : Math.round(maxTankPropellantKg(p.radiusM, p.lengthM, reqProp) * 0.75);
        return { ...p, propellantType: reqProp, propellantCapacityKg: cap };
      }
      return p;
    });
  } else {
    const stageBodies = bp.parts.filter(p => BODY_KINDS.has(p.kind) && p.kind !== 'engine' && partStage(p, total) === resolvedStage);
    const pool = stageBodies.length > 0 ? stageBodies : bp.parts.filter(p => BODY_KINDS.has(p.kind) && p.kind !== 'engine');
    const aftBody = pool.reduce<PartBlueprint | undefined>(
      (low, p) => (!low || p.offsetBodyM[2] - p.lengthM / 2 < low.offsetBodyM[2] - low.lengthM / 2 ? p : low),
      undefined,
    );
    const z = aftBody ? aftBody.offsetBodyM[2] - aftBody.lengthM / 2 - lengthM / 2 : -5;
    parts = bp.parts.map(p => (
      (p.kind === 'tank' || p.kind === 'fuselage') && partStage(p, total) === resolvedStage
        ? { ...p, propellantType: reqProp }
        : p
    ));
    parts.push({
      id: selectedId, name: entry.name, kind: 'engine', materialId: 'nozzle-alloy',
      dryMassKg: entry.spec.dryMassKg, propellantCapacityKg: 0, propellantType: 'none',
      lengthM, radiusM, offsetBodyM: [0, 0, z], ...(aftBody ? { attachTo: aftBody.id } : {}),
      ...(total > 1 ? { stage: resolvedStage } : {}),
      engine: { ...entry.spec }, engineDesign: { ...entry.design },
    });
  }

  return { blueprint: syncBlueprintStages({ ...bp, parts }), selectedId };
}

function mk<K extends keyof HTMLElementTagNameMap>(
  tag: K, className?: string, text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** Renders the Assembly Stack rows with interactive S1/S2/S3 stage pills. */
export function renderAssemblyTreeDom(
  treeList: HTMLElement,
  bp: VesselBlueprint,
  selectedId: string | null,
  handlers: {
    readonly onCycleStage: (index: number, nextStage: number) => void;
    readonly onSelect: (partId: string) => void;
    readonly onRemove: (partId: string) => void;
  },
): void {
  const total = stageCount(bp);
  treeList.replaceChildren(...bp.parts.map((part, idx) => {
    const row = mk('div', 'km-vab-tree-row');
    const stg = partStage(part, total);
    const pill = mk('button', 'km-vab-stage-pill', `S${stg}`);
    pill.type = 'button'; pill.dataset.stage = String(stg); pill.title = `Stage ${stg} — click to cycle stage`;
    pill.addEventListener('click', () => handlers.onCycleStage(idx, (stg % MAX_VAB_STAGES) + 1));
    const btn = mk('button', 'km-vab-tree-btn' + (part.id === selectedId ? ' is-selected' : ''), part.name);
    btn.type = 'button'; btn.addEventListener('click', () => handlers.onSelect(part.id));
    const del = mk('button', 'km-vab-del', '×');
    del.type = 'button'; del.title = 'Remove part'; del.addEventListener('click', () => handlers.onRemove(part.id));
    row.append(pill, btn, del);
    return row;
  }));
}

/** Renders the Vehicle Summary stats grid, multi-stage Delta-V breakdown, and orbital badge. */
export function renderStageSummaryDom(
  statsGrid: HTMLElement,
  container: HTMLElement,
  badge: HTMLElement,
  summary: VehicleSummary,
): void {
  const stats: [string, string][] = [
    ['Dry / Wet', `${Math.round(summary.dryMassKg)} / ${Math.round(summary.wetMassKg)} kg`],
    [summary.stageCount > 1 ? 'S1 TWR (SL / Vac)' : 'TWR (SL / Vac)', `${summary.twrSL.toFixed(2)} / ${summary.twrVac.toFixed(2)}`],
    summary.deltaVMS !== null
      ? [summary.stageCount > 1 ? 'Total Vac dV' : 'Delta-V (Vac)', `${Math.round(summary.deltaVMS)} m/s`]
      : ['Wing Loading', summary.wingLoadingKgM2 ? `${summary.wingLoadingKgM2.toFixed(0)} kg/m²` : '—'],
    [summary.stageCount > 1 ? 'S1 Thrust (SL)' : 'Thrust (SL)', `${(summary.thrustSLN / 1000).toFixed(0)} kN`],
  ];
  statsGrid.replaceChildren(...stats.map(([k, v]) => {
    const box = mk('div', 'km-vab-stat');
    box.append(mk('span', '', k), mk('b', '', v));
    return box;
  }));

  const thresholdKmS = (summary.orbitalThresholdMS / 1000).toFixed(1);
  badge.hidden = !summary.orbitalCapable;
  if (summary.orbitalCapable) badge.textContent = `ORBIT CAPABLE (≥ ${thresholdKmS} km/s)`;
  if (summary.stageCount <= 1) {
    container.hidden = true;
    container.replaceChildren();
    return;
  }
  container.hidden = false;
  const rows: HTMLElement[] = summary.stages.map(s => {
    const row = mk('div', 'km-vab-stage-row');
    const tag = mk('span', 'km-vab-stage-pill', `S${s.stage}`);
    tag.dataset.stage = String(s.stage);
    const twrLabel = s.stage === 1 ? `SL TWR ${s.twrSL.toFixed(2)}` : `Vac TWR ${s.twrVac.toFixed(2)}`;
    const meta = mk('span', 'km-vab-stage-meta', s.engineName ? twrLabel : `${twrLabel} · No engine`);
    const dv = mk('b', 'km-vab-stage-dv', `${Math.round(s.deltaVVacMS).toLocaleString('en-US')} m/s`);
    row.append(tag, meta, dv);
    return row;
  });
  const totalRow = mk('div', 'km-vab-stage-total');
  totalRow.append(
    mk('span', '', `Total Vac dV (${summary.stageCount} stages)`),
    mk('b', '', `${Math.round(summary.totalDeltaVVacMS).toLocaleString('en-US')} m/s`),
  );
  container.replaceChildren(...rows, totalRow);
}

/** Creates the S1 | S2 | S3 stage selector row inside the Part Inspector. */
export function createStageSelectorDom(currentStage: number, onSelect: (stage: number) => void): HTMLElement {
  const field = mk('div', 'km-vab-field');
  const label = mk('label');
  label.append(mk('span', '', 'Stage Assignment'), mk('b', '', `Stage ${currentStage}`));
  const seg = mk('div', 'km-vab-seg km-vab-stage-seg');
  for (let s = 1; s <= MAX_VAB_STAGES; s++) {
    const btn = mk('button', s === currentStage ? 'is-active' : '', `S${s}`);
    btn.type = 'button'; btn.dataset.stage = String(s);
    btn.addEventListener('click', () => onSelect(s));
    seg.append(btn);
  }
  field.append(label, seg);
  return field;
}
