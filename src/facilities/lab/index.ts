export {
  buildCapabilitiesSummary,
  buildLabViewModel,
  DISCIPLINE_META,
  LAB_RESEARCH_COST_FUNDS,
  type CapabilitiesSummary,
  type DisciplineMeta,
  type LabDisciplineModel,
  type LabNodeModel,
  type LabNodeStatus,
  type LabViewModel,
  type LabeledItem,
  type PendingAnomalyModel,
} from './labModel.ts';
export {
  createLocalFactoryPort,
  FACTORY_LINE_TEMPLATES,
  handleLabFactoryClick,
  LabFactoryController,
  renderLabFactoryPanel,
  type FactoryCommandPort,
  type FactoryLineTemplate,
  type LabFactoryActionResult,
  type LabFactoryControllerOptions,
  type LocalFactoryPort,
} from './labFactoryPanel.ts';
export {
  createLabWorkspace,
  type LabWorkspaceHandle,
  type LabWorkspaceOptions,
} from './labUi.ts';
