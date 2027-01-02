import {
  partStage,
  stageCount,
  type AeroSurfaceSpec,
  type CraftId,
  type MaterialId,
  type PartBlueprint,
  type PropellantType,
  type VesselBlueprint,
} from '../../contracts/hardware.ts';
import type { VabMode } from '../../contracts/scenes.ts';
import type { CertifiedEngineEntry } from '../../contracts/session.ts';
import type { Vec3Tuple } from '../../contracts/world.ts';
import { CRAFT_BLUEPRINTS, SOUNDING_0, XPLANE_0 } from '../../data/craft.ts';
import { BASE_CAPABILITIES, type ProgramCapabilities } from '../../data/tech.ts';
import {
  applyCapabilitiesToBlueprint,
  BODY_KINDS,
  clamp,
  cloneBlueprint,
  computeStructuralDryMassKg,
  createSnappedPresetParts,
  findMirroredWing,
  getBlueprintFlightIssues,
  isProtectedFromFinish,
  maxTankPropellantKg,
  recomputeReferenceArea,
  requiredPropellant,
  STAGE_FINISHES,
  type StageFinishId,
  type VabPartPresetKind,
} from './vabParts.ts';
import {
  applyPartStageChange,
  applyStageEngineSwap,
  buildVehicleSummary,
  computeStackSummary,
  MAX_VAB_STAGES,
  syncBlueprintStages,
  type EngineSwapTarget,
  type StackSummary,
  type StageStats,
  type VehicleSummary,
} from './vabStaging.ts';

export {
  computeStackSummary,
  computeStructuralDryMassKg,
  getBlueprintFlightIssues,
  MAX_VAB_STAGES,
  maxTankPropellantKg,
  STAGE_FINISHES,
  type EngineSwapTarget,
  type StackSummary,
  type StageFinishId,
  type StageStats,
  type VabPartPresetKind,
  type VehicleSummary,
};

export interface PartPatch {
  readonly name?: string;
  readonly materialId?: MaterialId;
  readonly lengthM?: number;
  readonly radiusM?: number;
  readonly offsetBodyM?: Vec3Tuple;
  readonly propellantCapacityKg?: number;
  readonly propellantType?: PropellantType;
  readonly aeroSurface?: Partial<AeroSurfaceSpec>;
}

interface EditorSnapshot {
  readonly mode: VabMode;
  readonly blueprint: VesselBlueprint;
  readonly selectedPartId: string | null;
}

export class VabEditor {
  private state: EditorSnapshot;
  private undoStack: EditorSnapshot[] = [];
  private redoStack: EditorSnapshot[] = [];
  private readonly capabilities: ProgramCapabilities;
  private nextId = 1;
  private readonly listeners = new Set<() => void>();

  constructor(options: {
    readonly initialCraft?: VesselBlueprint;
    readonly mode?: VabMode;
    readonly capabilities?: ProgramCapabilities;
  } = {}) {
    this.capabilities = options.capabilities ?? BASE_CAPABILITIES;
    const baseCraft = options.initialCraft ?? (options.mode === 'vab' ? SOUNDING_0 : XPLANE_0);
    const mode: VabMode = options.mode ?? (baseCraft.initialOrientation === 'vertical-pad' ? 'vab' : 'hangar');
    const bp = applyCapabilitiesToBlueprint(cloneBlueprint(baseCraft), this.capabilities);
    this.state = {
      mode,
      blueprint: {
        ...bp,
        initialOrientation: mode === 'vab' ? 'vertical-pad' : 'horizontal-runway',
        defaultSite: mode === 'vab' ? 'cape' : 'desert',
      },
      selectedPartId: bp.parts[0]?.id ?? null,
    };
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }

  private commit(next: EditorSnapshot): void {
    this.undoStack.push(this.state);
    if (this.undoStack.length > 60) this.undoStack.shift();
    this.redoStack = [];
    this.state = next;
    this.emit();
  }

  getMode(): VabMode { return this.state.mode; }
  getBlueprint(): VesselBlueprint { return this.state.blueprint; }
  getCapabilities(): ProgramCapabilities { return this.capabilities; }
  getSelectedPartId(): string | null { return this.state.selectedPartId; }
  getSelectedPart(): PartBlueprint | null {
    return this.state.blueprint.parts.find(p => p.id === this.state.selectedPartId) ?? null;
  }
  canUndo(): boolean { return this.undoStack.length > 0; }
  canRedo(): boolean { return this.redoStack.length > 0; }

  undo(): boolean {
    const prev = this.undoStack.pop();
    if (!prev) return false;
    this.redoStack.push(this.state);
    this.state = prev;
    this.emit();
    return true;
  }

  redo(): boolean {
    const next = this.redoStack.pop();
    if (!next) return false;
    this.undoStack.push(this.state);
    this.state = next;
    this.emit();
    return true;
  }

  selectPart(partId: string | null): void {
    if (this.state.selectedPartId === partId) return;
    if (partId !== null && !this.state.blueprint.parts.some(p => p.id === partId)) return;
    this.state = { ...this.state, selectedPartId: partId };
    this.emit();
  }

  setMode(mode: VabMode): void {
    if (this.state.mode === mode) return;
    this.commit({
      ...this.state,
      mode,
      blueprint: {
        ...this.state.blueprint,
        initialOrientation: mode === 'vab' ? 'vertical-pad' : 'horizontal-runway',
        defaultSite: mode === 'vab' ? 'cape' : 'desert',
      },
    });
  }

  setCraftName(name: string): void {
    const trimmed = name.trim();
    if (!trimmed || trimmed === this.state.blueprint.name) return;
    this.commit({ ...this.state, blueprint: { ...this.state.blueprint, name: trimmed } });
  }

  loadTemplate(source: CraftId | VesselBlueprint, mode?: VabMode): void {
    const bp = applyCapabilitiesToBlueprint(
      cloneBlueprint(typeof source === 'string' ? CRAFT_BLUEPRINTS[source] : source),
      this.capabilities,
    );
    const nextMode: VabMode = mode ?? (bp.initialOrientation === 'vertical-pad' ? 'vab' : 'hangar');
    this.commit({
      mode: nextMode,
      blueprint: {
        ...bp,
        initialOrientation: nextMode === 'vab' ? 'vertical-pad' : 'horizontal-runway',
        defaultSite: nextMode === 'vab' ? 'cape' : 'desert',
      },
      selectedPartId: bp.parts[0]?.id ?? null,
    });
  }

  addPart(preset: VabPartPresetKind): readonly PartBlueprint[] {
    const uid = `vab-${preset}-${this.nextId++}`;
    const { added, updatedExisting, gearHeightM } = createSnappedPresetParts(
      this.state.blueprint, this.state.mode, preset, uid, this.capabilities,
    );
    const nextBp = recomputeReferenceArea({
      ...this.state.blueprint, gearHeightM, parts: [...updatedExisting, ...added],
    });
    this.commit({ ...this.state, blueprint: nextBp, selectedPartId: added[0]?.id ?? this.state.selectedPartId });
    return added;
  }

  removePart(partId: string): boolean {
    const bp = this.state.blueprint;
    const target = bp.parts.find(p => p.id === partId);
    if (!target) return false;
    const prevTotal = stageCount(bp);
    const mirror = findMirroredWing(bp.parts, target);
    const removeIds = new Set([partId, ...(mirror ? [mirror.id] : [])]);
    const remaining = bp.parts.filter(p => !removeIds.has(p.id));
    if (!remaining.some(p => BODY_KINDS.has(p.kind))) return false;
    const cleaned = remaining.map(p => ({
      ...(p.attachTo && removeIds.has(p.attachTo) ? { ...p, attachTo: undefined } : p),
      ...(prevTotal > 1 ? { stage: partStage(p, prevTotal) } : {}),
    }));
    const hasGear = cleaned.some(p => p.kind === 'gear');
    const nextBp = syncBlueprintStages(recomputeReferenceArea({ ...bp, gearHeightM: hasGear ? bp.gearHeightM : 0, parts: cleaned }));
    const nextSel = removeIds.has(this.state.selectedPartId ?? '') ? (cleaned[0]?.id ?? null) : this.state.selectedPartId;
    this.commit({ ...this.state, blueprint: nextBp, selectedPartId: nextSel });
    return true;
  }

  setPartStage(partRef: number | string, stage: number): boolean {
    const nextBp = applyPartStageChange(this.state.blueprint, partRef, stage);
    if (!nextBp) return false;
    this.commit({ ...this.state, blueprint: nextBp });
    return true;
  }

  updatePart(partId: string, patch: PartPatch, options: { readonly mirror?: boolean } = {}): boolean {
    const bp = this.state.blueprint;
    const target = bp.parts.find(p => p.id === partId);
    if (!target) return false;
    const maxR = Math.max(2.0, this.capabilities.maxTankDiameterM / 2);
    const mirror = options.mirror !== false ? findMirroredWing(bp.parts, target) : undefined;

    const applyPatch = (part: PartBlueprint, isMirror: boolean): PartBlueprint => {
      const aeroSurface = part.aeroSurface && patch.aeroSurface
        ? {
            ...part.aeroSurface, ...patch.aeroSurface,
            spanM: clamp(patch.aeroSurface.spanM ?? part.aeroSurface.spanM, 0.4, 14),
            rootChordM: clamp(patch.aeroSurface.rootChordM ?? part.aeroSurface.rootChordM, 0.3, 8),
            tipChordM: clamp(patch.aeroSurface.tipChordM ?? part.aeroSurface.tipChordM, 0.15, 6),
            sweepDeg: clamp(patch.aeroSurface.sweepDeg ?? part.aeroSurface.sweepDeg, -10, 65),
          }
        : part.aeroSurface;
      const lengthM = patch.lengthM !== undefined
        ? clamp(patch.lengthM, 0.4, 24)
        : (patch.aeroSurface?.rootChordM !== undefined && aeroSurface ? aeroSurface.rootChordM : part.lengthM);
      const radiusM = patch.radiusM !== undefined ? clamp(patch.radiusM, 0.15, maxR) : part.radiusM;
      const materialId = patch.materialId && this.capabilities.materials.includes(patch.materialId)
        ? patch.materialId
        : part.materialId;
      const offsetBodyM: Vec3Tuple = patch.offsetBodyM
        ? [isMirror ? -patch.offsetBodyM[0] : patch.offsetBodyM[0], patch.offsetBodyM[1], patch.offsetBodyM[2]]
        : part.offsetBodyM;
      const propellantType = patch.propellantType ?? part.propellantType;
      const propCapMax = maxTankPropellantKg(radiusM, lengthM, propellantType);
      const isFuelPart = part.kind === 'tank' || part.kind === 'fuselage';
      const rawCap = patch.propellantCapacityKg !== undefined ? Math.round(patch.propellantCapacityKg) : part.propellantCapacityKg;
      const propellantCapacityKg = isFuelPart ? clamp(rawCap, 0, propCapMax) : part.propellantCapacityKg;
      const changedStruct = lengthM !== part.lengthM || radiusM !== part.radiusM
        || materialId !== part.materialId || patch.aeroSurface !== undefined;
      const dryMassKg = changedStruct && part.kind !== 'engine' && part.kind !== 'cockpit' && part.kind !== 'gear'
        ? computeStructuralDryMassKg({ kind: part.kind, lengthM, radiusM, materialId, aeroSurface }, this.capabilities)
        : part.dryMassKg;
      return {
        ...part, ...(patch.name && !isMirror ? { name: patch.name } : {}),
        materialId, lengthM, radiusM, offsetBodyM, propellantType, propellantCapacityKg, dryMassKg,
        ...(aeroSurface ? { aeroSurface } : {}),
      };
    };

    const parts = bp.parts.map(p =>
      p.id === partId ? applyPatch(p, false) : mirror && p.id === mirror.id ? applyPatch(p, true) : p,
    );
    this.commit({ ...this.state, blueprint: recomputeReferenceArea({ ...bp, parts }) });
    return true;
  }

  matchTankToEngine(partId?: string): boolean {
    const bp = this.state.blueprint;
    const total = stageCount(bp);
    const targetPart = partId ? bp.parts.find(p => p.id === partId) : undefined;
    const targetStage = targetPart ? partStage(targetPart, total) : undefined;
    const stageEngine = targetStage !== undefined
      ? bp.parts.find(p => p.kind === 'engine' && p.engine && partStage(p, total) === targetStage)
      : undefined;
    const req = stageEngine?.engine
      ? (stageEngine.engine.kind === 'jet' ? 'jet-a' : 'kerolox')
      : requiredPropellant(bp.parts);
    if (!req) return false;
    let changed = false;
    const parts = bp.parts.map(p => {
      if (partId ? p.id !== partId : p.kind !== 'tank' && p.kind !== 'fuselage') return p;
      const cap = p.propellantCapacityKg > 0
        ? p.propellantCapacityKg
        : Math.round(maxTankPropellantKg(p.radiusM, p.lengthM, req) * 0.75);
      if (p.propellantType === req && p.propellantCapacityKg === cap) return p;
      changed = true;
      return { ...p, propellantType: req, propellantCapacityKg: cap };
    });
    if (!changed) return false;
    this.commit({ ...this.state, blueprint: { ...bp, parts } });
    return true;
  }

  swapEngine(entry: CertifiedEngineEntry, target?: EngineSwapTarget): boolean {
    const { blueprint, selectedId } = applyStageEngineSwap(
      this.state.blueprint, entry, target, this.state.selectedPartId, `vab-eng-${this.nextId++}`,
    );
    this.commit({ ...this.state, blueprint, selectedPartId: selectedId });
    return true;
  }

  applyStageFinish(finish: StageFinishId): boolean {
    if (!this.capabilities.materials.includes(finish)) return false;
    const bp = this.state.blueprint;
    let changed = false;
    const parts = bp.parts.map(p => {
      if (isProtectedFromFinish(p) || p.materialId === finish) return p;
      changed = true;
      const dryMassKg = computeStructuralDryMassKg({ ...p, materialId: finish }, this.capabilities);
      return { ...p, materialId: finish, dryMassKg };
    });
    if (!changed) return false;
    this.commit({ ...this.state, blueprint: { ...bp, parts } });
    return true;
  }

  getFlightIssues(): readonly string[] {
    return getBlueprintFlightIssues(this.state.blueprint);
  }

  getSummary(): VehicleSummary {
    return buildVehicleSummary(this.state.blueprint);
  }
}
