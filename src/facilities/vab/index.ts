import type { PerspectiveCamera, Scene } from 'three/webgpu';
import type { EngineDesign } from '../../contracts/engine.ts';
import { partStage, stageCount, type VesselBlueprint } from '../../contracts/hardware.ts';
import type { SceneId, VabMode } from '../../contracts/scenes.ts';
import type { CertifiedEngineEntry } from '../../contracts/session.ts';
import type { SiteId } from '../../contracts/world.ts';
import type { ProgramCapabilities } from '../../data/tech.ts';
import type { EngineMaturity } from '../../program/hardwareFaults.ts';
import { createInitialKnowledgeState, type KnowledgeState } from '../../program/simFidelity.ts';
import { createSimulatorModal, type SimulatorWorkspaceHandle } from '../simulator/index.ts';
import { VabEditor } from './vabEditor.ts';
import { VabScene } from './vabScene.ts';
import { VabUi } from './vabUi.ts';
import { evaluateWindTunnel } from './windTunnel.ts';

export * from './vabEditor.ts';
export * from './windTunnel.ts';
export { VabScene } from './vabScene.ts';
export { VabUi } from './vabUi.ts';

export interface VabWorkspaceOptions {
  readonly scene: Scene;
  readonly camera: PerspectiveCamera;
  readonly root: HTMLElement;
  readonly canvas: HTMLElement;
  readonly mode?: VabMode;
  readonly initialCraft?: VesselBlueprint;
  readonly certifiedEngines?: readonly CertifiedEngineEntry[];
  readonly capabilities?: ProgramCapabilities;
  readonly siteId?: SiteId;
  readonly getKnowledge?: () => KnowledgeState;
  readonly getEngineMaturity?: (design: EngineDesign) => EngineMaturity | undefined;
  readonly onSaveCraft?: (blueprint: VesselBlueprint, mode: VabMode) => void;
  readonly onLaunchCraft?: (blueprint: VesselBlueprint, mode: VabMode) => void;
  readonly onNavigate?: (scene: SceneId) => void;
}

export interface VabWorkspace {
  update(dtSec: number): void;
  getEditor(): VabEditor;
  dispose(): void;
}

export function createVabWorkspace(options: VabWorkspaceOptions): VabWorkspace {
  const editor = new VabEditor({
    initialCraft: options.initialCraft,
    mode: options.mode,
    capabilities: options.capabilities,
  });

  let mach = 0.6;
  let fuelFraction = 1.0;
  let showWindTunnel = true;
  let lastBlueprint: VesselBlueprint | null = null;
  let lastMode: VabMode | null = null;
  let simulator: SimulatorWorkspaceHandle | null = null;

  const vabScene = new VabScene({
    scene: options.scene,
    camera: options.camera,
    canvas: options.canvas,
    onSelectPart: partId => editor.selectPart(partId),
  });

  const sync = () => {
    const bp = editor.getBlueprint();
    const mode = editor.getMode();
    const selectedId = editor.getSelectedPartId();
    if (bp !== lastBlueprint || mode !== lastMode) {
      vabScene.setCraft(bp, mode, selectedId);
      lastBlueprint = bp;
      lastMode = mode;
    } else {
      vabScene.setSelectedPart(bp, selectedId);
    }
    const windTunnel = evaluateWindTunnel(bp, { mach, fuelFraction });
    vabScene.setWindTunnel(windTunnel, showWindTunnel);
    vabUi.render({ mach, fuelFraction, showWindTunnel, windTunnel });
  };

  const vabUi = new VabUi(
    options.root,
    editor,
    options.certifiedEngines ?? [],
    {
      onWindTunnelChange: patch => {
        if (patch.mach !== undefined) mach = patch.mach;
        if (patch.fuelFraction !== undefined) fuelFraction = patch.fuelFraction;
        if (patch.showWindTunnel !== undefined) showWindTunnel = patch.showWindTunnel;
        sync();
      },
      onSaveCraft: options.onSaveCraft,
      onLaunchCraft: options.onLaunchCraft,
      onBlueprintSim: () => {
        simulator?.dispose();
        const mode = editor.getMode();
        const bp = editor.getBlueprint();
        const total = stageCount(bp);
        const engineDesign = bp.parts.find(p => p.kind === 'engine' && p.engineDesign && partStage(p, total) === 1)?.engineDesign
          ?? bp.parts.find(p => p.kind === 'engine' && p.engineDesign)?.engineDesign;
        const engineMaturity = engineDesign ? options.getEngineMaturity?.(engineDesign) : undefined;
        simulator = createSimulatorModal({
          root: options.root,
          blueprint: bp,
          siteId: mode === 'vab' ? 'cape' : (options.siteId ?? 'desert'),
          knowledge: options.getKnowledge?.() ?? createInitialKnowledgeState(),
          ...(engineMaturity ? { engineMaturity } : {}),
          onClose: () => { simulator?.dispose(); simulator = null; },
        });
      },
      onNavigate: options.onNavigate,
    },
  );

  const unsubscribe = editor.subscribe(sync);
  sync();

  return {
    update(dtSec: number) {
      vabScene.update(dtSec);
    },
    getEditor() {
      return editor;
    },
    dispose() {
      unsubscribe();
      simulator?.dispose();
      vabUi.dispose();
      vabScene.dispose();
    },
  };
}
