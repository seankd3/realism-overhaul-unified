import type { PerspectiveCamera, Scene } from 'three/webgpu';
import type { SceneRoute, TimeOfDay } from '../../contracts/scenes.ts';
import type { GameSessionSnapshot } from '../../contracts/session.ts';
import { ContractsPreviewScene } from './contractsPreview.ts';
import { ContractsUi } from './contractsUi.ts';

export { ORBITER_FAIRING_DIAMETER_M, ORBITER_FAIRING_LENGTH_M } from './contractsPreview.ts';

export interface ContractsWorkspaceOptions {
  readonly scene: Scene;
  readonly camera: PerspectiveCamera;
  readonly root: HTMLElement;
  readonly canvas?: HTMLElement;
  readonly time: TimeOfDay;
  readonly snapshot: GameSessionSnapshot;
  readonly onAcceptContract: (contractId: string) => void;
  readonly onLaunchOrbital: (contractId: string) => void;
  readonly onNavigate: (route: SceneRoute) => void;
}

export interface ContractsWorkspaceHandle {
  readonly scene: 'contracts';
  update(dtSec: number): void;
  setSnapshot(snapshot: GameSessionSnapshot): void;
  selectContract(contractId: string): void;
  dispose(): void;
}

export function createContractsWorkspace(options: ContractsWorkspaceOptions): ContractsWorkspaceHandle {
  const preview = new ContractsPreviewScene(options.scene, options.camera, options.canvas);
  const ui = new ContractsUi({
    root: options.root,
    snapshot: options.snapshot,
    time: options.time,
    onSelectContract: contract => preview.setContract(contract),
    onAcceptContract: options.onAcceptContract,
    onLaunchOrbital: options.onLaunchOrbital,
    onNavigate: options.onNavigate,
  });
  preview.setContract(ui.getSelectedContract());

  return {
    scene: 'contracts',
    update(dtSec: number) {
      preview.update(dtSec);
    },
    setSnapshot(snapshot: GameSessionSnapshot) {
      ui.setSnapshot(snapshot);
    },
    selectContract(contractId: string) {
      ui.select(contractId);
    },
    dispose() {
      ui.dispose();
      preview.dispose();
    },
  };
}
