import type { PerspectiveCamera, Scene } from 'three/webgpu';
import type { SceneId } from '../../contracts/scenes.ts';
import { BASE_CAPABILITIES, type ProgramCapabilities } from '../../data/tech.ts';
import type { SavedComponentEntry } from '../../contracts/session.ts';
import {
  addModuleToRail,
  cloneWorkbenchDesign,
  createWorkbenchDesign,
  deriveRailBase,
  evaluateWorkbenchDesign,
  mintSavedComponentId,
  moveSlotToRail,
  removeSlot,
  sanitizeWorkbenchSpec,
  syncSpecFromSlots,
  toggleSafetyRule,
  updateSlotOffset,
  type HullViewMode,
  type RailId,
  type WorkbenchDesign,
} from './workbenchModel.ts';
import type { LaunchEscapeResult, SpacecraftSystemsDesign } from '../../program/spacecraftSystems.ts';
import { WorkbenchScene } from './workbenchScene.ts';
import {
  computeWorkbenchSystems,
  normalizeSystemsPatch,
  runWorkbenchPadAbortTest,
  type ComputedWorkbenchSystems,
} from './workbenchSystemsPanel.ts';
import { WorkbenchUi, type WorkbenchTabId } from './workbenchUi.ts';

export * from './workbenchModel.ts';
export { WorkbenchScene, type WorkbenchSceneOptions } from './workbenchScene.ts';
export {
  computeWorkbenchSystems,
  normalizeSystemsPatch,
  renderWorkbenchSystemsTab,
  runWorkbenchPadAbortTest,
  type ComputedWorkbenchSystems,
  type WorkbenchSystemsPanelCallbacks,
  type WorkbenchSystemsPanelState,
} from './workbenchSystemsPanel.ts';
export { WorkbenchUi, type WorkbenchTabId, type WorkbenchUiCallbacks, type WorkbenchUiState } from './workbenchUi.ts';

export interface WorkbenchWorkspaceOptions {
  readonly scene: Scene;
  readonly camera: PerspectiveCamera;
  readonly root: HTMLElement;
  readonly canvas: HTMLElement;
  readonly capabilities?: ProgramCapabilities;
  readonly initialDesign?: WorkbenchDesign;
  readonly savedComponents?: readonly SavedComponentEntry[];
  readonly onSaveComponent?: (design: WorkbenchDesign) => void;
  readonly onNavigate?: (scene: SceneId) => void;
}

export interface WorkbenchWorkspace {
  update(dtSec: number): void;
  getDesign(): WorkbenchDesign;
  setSavedComponents(entries: readonly SavedComponentEntry[]): void;
  setActiveTab(tab: WorkbenchTabId): void;
  updateSystems(patch: Partial<SpacecraftSystemsDesign>): ComputedWorkbenchSystems;
  getSystemsEvaluation(): ComputedWorkbenchSystems;
  testPadAbort(): LaunchEscapeResult;
  dispose(): void;
}

export function createWorkbenchWorkspace(options: WorkbenchWorkspaceOptions): WorkbenchWorkspace {
  const capabilities = options.capabilities ?? BASE_CAPABILITIES;
  let design: WorkbenchDesign = options.initialDesign ?? createWorkbenchDesign('mercury-capsule');
  let savedComponents = [...(options.savedComponents ?? [])];
  let viewMode: HullViewMode = 'cutaway';
  let selectedSlotId: string | null = design.slots[0]?.slotId ?? null;
  let activeRail: RailId = 'ventral';
  let systemsOverrides: Partial<SpacecraftSystemsDesign> = {};
  let lastAbortResult: LaunchEscapeResult | null = null;
  let lastEvaluation = evaluateWorkbenchDesign(design, capabilities);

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
    lastEvaluation = evaluateWorkbenchDesign(design, capabilities);
    wbScene.setDesign(design, lastEvaluation, viewMode, selectedSlotId);
    wbUi.render({
      design,
      evaluation: lastEvaluation,
      viewMode,
      selectedSlotId,
      activeRail,
      capabilities,
      savedComponents,
      systemsOverrides,
      lastAbortResult,
    });
  };

  const applySystemsPatch = (patch: Partial<SpacecraftSystemsDesign>): ComputedWorkbenchSystems => {
    const current = computeWorkbenchSystems(design, capabilities, systemsOverrides).design;
    systemsOverrides = { ...systemsOverrides, ...normalizeSystemsPatch(current, patch) };
    lastAbortResult = null;
    sync();
    return computeWorkbenchSystems(design, capabilities, systemsOverrides);
  };

  const runPadAbort = (): LaunchEscapeResult => {
    const sys = computeWorkbenchSystems(design, capabilities, systemsOverrides).design;
    lastAbortResult = runWorkbenchPadAbortTest(sys.abortSystem, lastEvaluation.totalWetMassKg);
    sync();
    return lastAbortResult;
  };

  const wbUi = new WorkbenchUi(options.root, {
    onRename: name => {
      const trimmed = name.trim();
      if (trimmed) { design = { ...design, name: trimmed }; sync(); }
    },
    onLoadTemplate: templateId => {
      design = createWorkbenchDesign(templateId);
      selectedSlotId = design.slots[0]?.slotId ?? null;
      systemsOverrides = {};
      lastAbortResult = null;
      sync();
    },
    onLoadSaved: id => {
      const saved = savedComponents.find(entry => entry.id === id);
      if (!saved) return;
      design = cloneWorkbenchDesign(saved.design);
      selectedSlotId = design.slots[0]?.slotId ?? null;
      systemsOverrides = {};
      lastAbortResult = null;
      sync();
    },
    onViewModeChange: mode => {
      viewMode = mode;
      sync();
    },
    onUpdateSpec: patch => {
      const spec = sanitizeWorkbenchSpec({ ...design.spec, ...patch });
      design = syncSpecFromSlots({ ...design, spec, railBase: deriveRailBase(spec, design.slots) });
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
    onUpdateSystems: patch => { applySystemsPatch(patch); },
    onTestPadAbort: () => { runPadAbort(); },
    onSaveComponent: () => {
      const savedIds = new Set(savedComponents.map(entry => entry.id));
      const keepId = savedIds.has(design.id);
      const id = keepId ? design.id : mintSavedComponentId(design.name, savedIds);
      design = { ...design, id };
      options.onSaveComponent?.(design);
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
    setSavedComponents(entries) {
      savedComponents = [...entries];
      sync();
    },
    setActiveTab(tab) {
      wbUi.setActiveTab(tab);
    },
    updateSystems(patch) {
      return applySystemsPatch(patch);
    },
    getSystemsEvaluation() {
      return computeWorkbenchSystems(design, capabilities, systemsOverrides);
    },
    testPadAbort() {
      return runPadAbort();
    },
    dispose() {
      wbUi.dispose();
      wbScene.dispose();
    },
  };
}
