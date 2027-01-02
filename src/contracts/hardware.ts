import type { EngineDesign } from './engine.ts';
import type { SiteId, Vec3Tuple } from './world.ts';

export type MaterialId =
  | 'paint-white'
  | 'paint-black'
  | 'al-bare'
  | 'sofi-orange'
  | 'stainless'
  | 'carbon'
  | 'mli-gold'
  | 'tps-ablative'
  | 'nozzle-alloy'
  | 'glass';

export type SurfaceDetailPreset =
  | 'painted-panels'
  | 'welded-alloy'
  | 'cryo-foam-ribs'
  | 'rolled-stainless'
  | 'carbon-weave'
  | 'crinkled-foil'
  | 'tps-tiles'
  | 'regen-channels'
  | 'optical-glass';

export interface MaterialPbrSpec {
  readonly albedoHex: string;
  readonly roughness: number;
  readonly metalness: number;
  readonly clearcoat: number;
  readonly emissiveHex?: string;
}

export interface MaterialDef {
  readonly id: MaterialId;
  readonly name: string;
  readonly densityKgM3: number;
  readonly maxTempK: number;
  readonly yieldFactor: number;
  readonly thermalConductivityWMK: number;
  readonly pbr: MaterialPbrSpec;
  readonly detailPreset: SurfaceDetailPreset;
  readonly detailScaleM: number;
}

export type CraftId = 'xplane-0' | 'sounding-0' | 'orbiter-1';

export type PartKind =
  | 'nose'
  | 'cockpit'
  | 'capsule'
  | 'payload'
  | 'tank'
  | 'fuselage'
  | 'interstage'
  | 'wing'
  | 'fin'
  | 'engine'
  | 'gear';

export function stageCount(blueprint: VesselBlueprint): number {
  return Math.max(1, blueprint.stages?.length ?? 0, ...blueprint.parts.map((part) => part.stage ?? 0));
}

export function partStage(part: Pick<PartBlueprint, 'stage'>, totalStages: number): number {
  return part.stage ?? Math.max(1, totalStages);
}

export function isCrewedBlueprint(blueprint: VesselBlueprint): boolean {
  return blueprint.parts.some((part) => part.kind === 'cockpit' || part.kind === 'capsule');
}

export type PropellantType = 'kerolox' | 'jet-a' | 'none';

export type ControlAxis = 'pitch' | 'roll' | 'yaw' | 'none';

export interface AeroSurfaceSpec {
  readonly spanM: number;
  readonly rootChordM: number;
  readonly tipChordM: number;
  readonly sweepDeg: number;
  readonly dihedralDeg: number;
  readonly thicknessRatio: number;
  readonly isControlSurface: boolean;
  readonly controlAxis: ControlAxis;
  readonly maxDeflectionDeg: number;
}

export type PropulsionKind = 'rocket' | 'jet';

export interface EngineSpec {
  readonly id: string;
  readonly name: string;
  readonly kind: PropulsionKind;
  readonly dryMassKg: number;
  readonly maxThrustVacN: number;
  readonly maxThrustSLN: number;
  readonly ispVacS: number;
  readonly ispSLS: number;
  readonly exitAreaM2: number;
  readonly chamberPressurePa: number;
  readonly minThrottle: number;
  readonly afterburnerMultiplier?: number;
  readonly maxMach?: number;
  readonly serviceCeilingM?: number;
  /** Nozzle deflection limit. Pitch and yaw commands tilt the thrust line within it. */
  readonly gimbalRangeDeg?: number;
}

export interface PartBlueprint {
  readonly id: string;
  readonly name: string;
  readonly kind: PartKind;
  readonly materialId: MaterialId;
  readonly dryMassKg: number;
  readonly propellantCapacityKg: number;
  readonly propellantType: PropellantType;
  readonly lengthM: number;
  readonly radiusM: number;
  /** Offset in right-handed vessel body frame: +X port (left), +Y dorsal (up), +Z nose (forward). */
  readonly offsetBodyM: Vec3Tuple;
  readonly attachTo?: string;
  readonly aeroSurface?: AeroSurfaceSpec;
  readonly engine?: EngineSpec;
  readonly engineDesign?: EngineDesign;
  /** Stage 1 burns and separates first. Unset parts ride with the top stage. */
  readonly stage?: number;
}

export interface StageMeta {
  readonly name: string;
  /** Coast after separation while ullage settles propellant and the stack clears. */
  readonly ignitionDelaySec: number;
}

export type InitialOrientation = 'horizontal-runway' | 'vertical-pad';

export interface VesselBlueprint {
  readonly id: CraftId;
  readonly customId?: string;
  readonly name: string;
  readonly description: string;
  readonly defaultSite: SiteId;
  readonly initialOrientation: InitialOrientation;
  readonly referenceAreaM2: number;
  readonly criticalAlphaDeg: number;
  readonly noseRadiusM: number;
  readonly gearHeightM: number;
  readonly parts: readonly PartBlueprint[];
  /** Stage 1 first. Stages without an entry ignite immediately after separation. */
  readonly stages?: readonly StageMeta[];
}
