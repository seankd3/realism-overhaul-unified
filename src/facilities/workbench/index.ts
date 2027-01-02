import type { PerspectiveCamera, Scene } from 'three/webgpu';
import type { SceneId } from '../../contracts/scenes.ts';
import { BASE_CAPABILITIES, type ProgramCapabilities } from '../../data/tech.ts';
import {
  addModuleToRail,
  createWorkbenchDesign,
  evaluateWorkbenchDesign,
  moveSlotToRail,
  removeSlot,
  sanitizeWorkbenchSpec,
  toggleSafetyRule,
  updateSlotOffset,
  type HullViewMode,
  type RailId,
  type WorkbenchDesign,
  type WorkbenchDesignEvaluation,
} from './workbenchModel.ts';
import { WorkbenchScene } from './workbenchScene.ts';
import { WorkbenchUi } from './workbenchUi.ts';

export * from './workbenchModel.ts';
export { WorkbenchScene, type WorkbenchSceneOptions } from './workbenchScene.ts';
export { WorkbenchUi, type WorkbenchTabId, type WorkbenchUiCallbacks, type WorkbenchUiState } from './workbenchUi.ts';

export interface WorkbenchWorkspaceOptions {
  readonly scene: Scene;
  readonly camera: PerspectiveCamera;
  readonly root: HTMLElement;
  readonly canvas: HTMLElement;
  readonly capabilities?: ProgramCapabilities;
  readonly initialDesign?: WorkbenchDesign;
  readonly onSaveComponent?: (design: WorkbenchDesign, evaluation: WorkbenchDesignEvaluation) => void;
  readonly onNavigate?: (scene: SceneId) => void;
}

export interface WorkbenchWorkspace {
  update(dtSec: number): void;
  getDesign(): WorkbenchDesign;
  dispose(): void;
}

export function createWorkbenchWorkspace(options: WorkbenchWorkspaceOptions): WorkbenchWorkspace {
  const capabilities = options.capabilities ?? BASE_CAPABILITIES;
  let design: WorkbenchDesign = options.initialDesign ?? createWorkbenchDesign('mercury-capsule');
  let viewMode: HullViewMode = 'cutaway';
  let selectedSlotId: string | null = design.slots[0]?.slotId ?? null;
  let activeRail: RailId = 'ventral';

  const wbScene = new WorkbenchScene({
    scene: options.scene,
    camera: options.camera,
    canvas: options.canvas,
    onSelectSlot: slotId => {
      selectedSlotId = slotId;
      sync();
    },
    onSelectRail: rail => {
      activeRail = rail;
      sync();
    },
  });

  const sync = () => {
    const evaluation = evaluateWorkbenchDesign(design, capabilities);
    wbScene.setDesign(design, evaluation, viewMode, selectedSlotId);
    wbUi.render({ design, evaluation, viewMode, selectedSlotId, activeRail, capabilities });
  };

  const wbUi = new WorkbenchUi(options.root, {
    onRename: name => {
      const trimmed = name.trim();
      if (trimmed) { design = { ...design, name: trimmed }; sync(); }
    },
    onLoadTemplate: templateId => {
      design = createWorkbenchDesign(templateId);
      selectedSlotId = design.slots[0]?.slotId ?? null;
      sync();
    },
    onViewModeChange: mode => {
      viewMode = mode;
      sync();
    },
    onUpdateSpec: patch => {
      design = { ...design, spec: sanitizeWorkbenchSpec({ ...design.spec, ...patch }) };
      sync();
    },
    onSelectSlot: slotId => {
      selectedSlotId = slotId;
      sync();
    },
    onSelectRail: rail => {
      activeRail = rail;
      sync();
    },
    onAddModule: (kind, rail) => {
      design = addModuleToRail(design, kind, rail);
      selectedSlotId = design.slots[design.slots.length - 1]?.slotId ?? null;
      sync();
    },
    onMoveSlot: (slotId, rail) => {
      design = moveSlotToRail(design, slotId, rail);
      sync();
    },
    onOffsetSlot: (slotId, offsetM) => {
      design = updateSlotOffset(design, slotId, offsetM);
      sync();
    },
    onRemoveSlot: slotId => {
      design = removeSlot(design, slotId);
      if (selectedSlotId === slotId) selectedSlotId = design.slots[0]?.slotId ?? null;
      sync();
    },
    onToggleBus: bus => {
      design = { ...design, buses: { ...design.buses, [bus]: !design.buses[bus] } };
      sync();
    },
    onToggleRule: ruleId => {
      design = toggleSafetyRule(design, ruleId);
      sync();
    },
    onAddRule: (category, conditionLabel, actionLabel) => {
      const id = `custom-${Date.now().toString(36)}-${design.rules.length + 1}`;
      design = {
        ...design,
        rules: [...design.rules, { id, category, conditionLabel, actionLabel, enabled: true }],
      };
      sync();
    },
    onSaveComponent: () => {
      options.onSaveComponent?.(design, evaluateWorkbenchDesign(design, capabilities));
    },
    onNavigate: options.onNavigate,
  });

  sync();

  return {
    update(dtSec: number) {
      wbScene.update(dtSec);
    },
    getDesign() {
      return design;
    },
    dispose() {
      wbUi.dispose();
      wbScene.dispose();
    },
  };
}
