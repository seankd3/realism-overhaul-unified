import type {
  AeroSurfaceSpec,
  CraftId,
  MaterialId,
  PartBlueprint,
  PropellantType,
  PropulsionKind,
  VesselBlueprint,
} from '../../contracts/hardware.ts';
import type { VabMode } from '../../contracts/scenes.ts';
import type { CertifiedEngineEntry } from '../../contracts/session.ts';
import type { Vec3Tuple } from '../../contracts/world.ts';
import { CRAFT_BLUEPRINTS, SOUNDING_0, summarizeBlueprintMass, XPLANE_0 } from '../../data/craft.ts';
import { BASE_CAPABILITIES, type ProgramCapabilities } from '../../data/tech.ts';
import { STANDARD_GRAVITY_MS2 } from '../../data/worlds.ts';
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

export {
  computeStructuralDryMassKg,
  getBlueprintFlightIssues,
  maxTankPropellantKg,
  STAGE_FINISHES,
  type StageFinishId,
  type VabPartPresetKind,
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

export interface VehicleSummary {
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
    const mirror = findMirroredWing(bp.parts, target);
    const removeIds = new Set([partId, ...(mirror ? [mirror.id] : [])]);
    const remaining = bp.parts.filter(p => !removeIds.has(p.id));
    if (!remaining.some(p => BODY_KINDS.has(p.kind))) return false;
    const cleaned = remaining.map(p => (p.attachTo && removeIds.has(p.attachTo) ? { ...p, attachTo: undefined } : p));
    const hasGear = cleaned.some(p => p.kind === 'gear');
    const nextBp = recomputeReferenceArea({ ...bp, gearHeightM: hasGear ? bp.gearHeightM : 0, parts: cleaned });
    const nextSel = removeIds.has(this.state.selectedPartId ?? '') ? (cleaned[0]?.id ?? null) : this.state.selectedPartId;
    this.commit({ ...this.state, blueprint: nextBp, selectedPartId: nextSel });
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
    const req = requiredPropellant(bp.parts);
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

  swapEngine(entry: CertifiedEngineEntry, partId?: string): boolean {
    const bp = this.state.blueprint;
    const reqProp: PropellantType = entry.spec.kind === 'jet' ? 'jet-a' : 'kerolox';
    const exitR = Math.sqrt(Math.max(0.01, entry.spec.exitAreaM2) / Math.PI);
    const lengthM = entry.spec.kind === 'jet' ? clamp(exitR * 6.2, 1.8, 4.6) : clamp(exitR * 4.4, 1.2, 4.0);
    const radiusM = clamp(exitR * 1.15, 0.25, 1.6);
    const existing = bp.parts.find(p => (partId ? p.id === partId : p.kind === 'engine'));
    const selectedId = existing?.id ?? `vab-eng-${this.nextId++}`;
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
        if (p.kind === 'tank' || p.kind === 'fuselage') {
          const cap = p.propellantCapacityKg > 0
            ? p.propellantCapacityKg
            : Math.round(maxTankPropellantKg(p.radiusM, p.lengthM, reqProp) * 0.75);
          return { ...p, propellantType: reqProp, propellantCapacityKg: cap };
        }
        return p;
      });
    } else {
      const aftBody = bp.parts.filter(p => BODY_KINDS.has(p.kind)).reduce<PartBlueprint | undefined>(
        (low, p) => (!low || p.offsetBodyM[2] - p.lengthM / 2 < low.offsetBodyM[2] - low.lengthM / 2 ? p : low),
        undefined,
      );
      const z = aftBody ? aftBody.offsetBodyM[2] - aftBody.lengthM / 2 - lengthM / 2 : -5;
      parts = bp.parts.map(p => (p.kind === 'tank' || p.kind === 'fuselage' ? { ...p, propellantType: reqProp } : p));
      parts.push({
        id: selectedId, name: entry.name, kind: 'engine', materialId: 'nozzle-alloy',
        dryMassKg: entry.spec.dryMassKg, propellantCapacityKg: 0, propellantType: 'none',
        lengthM, radiusM, offsetBodyM: [0, 0, z], ...(aftBody ? { attachTo: aftBody.id } : {}),
        engine: { ...entry.spec }, engineDesign: { ...entry.design },
      });
    }

    this.commit({ ...this.state, blueprint: { ...bp, parts }, selectedPartId: selectedId });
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
    const bp = this.state.blueprint;
    const { dryMassKg, propellantCapacityKg, wetMassKg } = summarizeBlueprintMass(bp);
    let thrustSLN = 0, thrustVacN = 0, weightedIspVac = 0, wingAreaM2 = 0;
    let propulsionKind: PropulsionKind | 'none' = 'none';

    for (const part of bp.parts) {
      if (part.kind === 'engine' && part.engine) {
        const ab = part.engine.kind === 'jet' ? (part.engine.afterburnerMultiplier ?? 1) : 1;
        thrustSLN += part.engine.maxThrustSLN * ab;
        thrustVacN += part.engine.maxThrustVacN * ab;
        weightedIspVac += part.engine.maxThrustVacN * part.engine.ispVacS;
        propulsionKind = part.engine.kind;
      } else if (part.kind === 'wing' && part.aeroSurface) {
        wingAreaM2 += part.aeroSurface.spanM * (part.aeroSurface.rootChordM + part.aeroSurface.tipChordM) * 0.5;
      }
    }
    const weightN = Math.max(1, wetMassKg * STANDARD_GRAVITY_MS2);
    const avgIspVac = thrustVacN > 0 ? weightedIspVac / thrustVacN : 0;
    const deltaVMS = propulsionKind === 'rocket' && dryMassKg > 0 && wetMassKg > dryMassKg && avgIspVac > 0
      ? avgIspVac * STANDARD_GRAVITY_MS2 * Math.log(wetMassKg / dryMassKg)
      : null;
    const req = requiredPropellant(bp.parts);
    const propellantMismatch = req !== null && bp.parts.some(
      p => (p.kind === 'tank' || p.kind === 'fuselage') && p.propellantCapacityKg > 0 && p.propellantType !== req,
    );
    return {
      dryMassKg, propellantCapacityKg, wetMassKg, thrustSLN, thrustVacN,
      twrSL: thrustSLN / weightN, twrVac: thrustVacN / weightN, propulsionKind, deltaVMS,
      wingAreaM2, wingLoadingKgM2: wingAreaM2 > 0.1 ? wetMassKg / wingAreaM2 : null,
      propellantMismatch, partCount: bp.parts.length,
    };
  }
}
