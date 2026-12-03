import { useMemo } from 'react';
import { executeCommand } from '../../commands/commandRegistry.js';
import { hasInterferenceComponents, interferenceGeometry, interferenceSelection } from '../../assembly/assemblyInterferenceInput.js';
import { toolbarCommandId } from '../../commands/toolbarCommandCatalog.js';
import { jointKindReadiness, mateKindReadiness } from '../../assembly/mateActions.js';
import { t } from '../../i18n/t.js';
import type { EditToolReadiness } from '../../sketch/editCommands.js';
import { useAppStore } from '../../store/useAppStore.js';
import { BomIcon, CoincidentConstraintIcon, CubeIcon, DistanceConstraintIcon, IntersectIcon, TransformIcon } from '../icons.js';
import { ToolMenu } from './ToolMenu.js';
import { assemblyMenuItems, MATE_MENU_ITEMS, type AssemblyMenuActionId } from './assemblyMenuItems.js';
import { assemblyBuildReadiness, assemblyDimensionEntryReadiness, assemblyToolbarIdle,
  explodeActionReadiness, isMateMenuAction } from './assemblyToolActions.js';
export { ASSEMBLY_MENU_ITEMS, MATE_MENU_ITEMS, ASSEMBLY_MATE_TOOLS, ASSEMBLY_JOINT_TOOLS } from './assemblyMenuItems.js';
export type { AssemblyMenuActionId, MateMenuAction } from './assemblyMenuItems.js';
export { startAssemblyPartPlacement, assemblyActionReadiness, explodeActionReadiness } from './assemblyToolActions.js';

export function AssemblyGroup(): React.JSX.Element | null {
  const state = useAppStore();
  const { assembly, selection, assemblyMateDraft: draft } = state;
  const view = state.assemblyView;
  const resolved = view?.sourceDocument === assembly ? view.resolved : null;
  const selectionRefusal = useMemo(() => assembly === null || resolved === null ? 'assembly.interference.notReady'
    : interferenceSelection(selection, () => interferenceGeometry(assembly, resolved)).reasonKey, [assembly, resolved, selection]);
  if (assembly === null) return null;
  const explodeReadiness = explodeActionReadiness(assembly, selection);
  const idle = assemblyToolbarIdle(state);
  const dimension = assemblyDimensionEntryReadiness(state);
  const interferenceReady = resolved !== null && state.assemblyInterferenceRunner !== null && idle;
  const allReady = interferenceReady && hasInterferenceComponents(assembly, view);
  const selectionReason = interferenceReady ? selectionRefusal : 'assembly.interference.notReady';
  const requestedPair = state.assemblyInterferenceTarget?.pair;

  const buildReadiness = (id: AssemblyMenuActionId): EditToolReadiness => assemblyBuildReadiness(state, id);

  return (
    <div className="pcad-toolbar__group" role="group" aria-label={t('assembly.menu.build')}>
      {/* 見える名前を読み上げ名とヘルプの「組む」にそろえる(UI/UX の点検の指摘 50)。文書の種類の札が「アセンブリ」を示す。 */}
      <span className="pcad-toolbar__group-label" title={t('assembly.menu.buildTooltip')}>
        {t('assembly.menu.build')}
      </span>
      <div className="pcad-segmented">
      <ToolMenu
        items={assemblyMenuItems(assembly, selection)}
        groupLabelKey="assembly.menu.build"
        groupTooltipKey="assembly.menu.buildTooltip"
        GroupIcon={CubeIcon}
        activeTool={state.standardPartPickerOpen ? 'placeStandardPart' : ''}
        showPressed={false}
        readinessOf={buildReadiness}
        commandGroup="assembly"
      />
      <ToolMenu
        items={MATE_MENU_ITEMS}
        groupLabelKey="assembly.menu.mate"
        groupTooltipKey="assembly.mate.menuTooltip"
        GroupIcon={CoincidentConstraintIcon}
        activeTool={draft === null || draft.mode === 'dimension' ? '' : draft.jointKind ?? draft.kind}
        readinessOf={(id) => isMateMenuAction(id)
          ? mateKindReadiness(state, id)
          : jointKindReadiness(state, id)}
        commandGroup="mate"
      />
      <button type="button" className="pcad-button pcad-button--collapsible"
        title={t(dimension.reasonKey ?? 'measure.dimension3d.toolHint')}
        data-command-id={toolbarCommandId('assemblyUtility', 'dimension3d')} data-help-topic="mate"
        aria-label={t('measure.dimension3d.section')} aria-disabled={!dimension.ready}
        aria-pressed={draft?.mode === 'dimension'}
        onClick={() => { executeCommand(toolbarCommandId('assemblyUtility', 'dimension3d')); }}>
        <DistanceConstraintIcon /><span className="pcad-button__label">{t('measure.dimension3d.section')}</span>
      </button>
      <button type="button" className="pcad-button pcad-button--collapsible"
        title={t(allReady ? 'assembly.interference.tooltip' : 'assembly.interference.notReady')}
        data-command-id={toolbarCommandId('assemblyUtility', 'interference')} data-help-topic="interference"
        aria-label={t('assembly.tool.interference')} aria-disabled={!allReady}
        aria-pressed={state.assemblyInterferenceOpen && requestedPair == null}
        onClick={() => { executeCommand(toolbarCommandId('assemblyUtility', 'interference')); }}>
        <IntersectIcon /><span className="pcad-button__label">{t('assembly.tool.interference')}</span>
      </button>
      <button type="button" className="pcad-button pcad-button--collapsible"
        title={t(selectionReason ?? 'assembly.interference.selectionTooltip')}
        data-command-id={toolbarCommandId('assemblyUtility', 'interferenceSelection')} data-help-topic="interference"
        aria-label={t('assembly.tool.interferenceSelection')} aria-disabled={selectionReason !== null}
        aria-pressed={state.assemblyInterferenceOpen && requestedPair != null}
        onClick={() => { executeCommand(toolbarCommandId('assemblyUtility', 'interferenceSelection')); }}>
        <strong aria-hidden="true">2</strong><span className="pcad-button__label">{t('assembly.tool.interferenceSelection')}</span>
      </button>
      <button type="button" className="pcad-button pcad-button--collapsible"
        title={t(explodeReadiness.ready ? 'assembly.explode.tooltip'
          : explodeReadiness.reasonKey ?? 'assembly.explode.selectComponent')}
        data-command-id={toolbarCommandId('assemblyUtility', 'explode')} data-help-topic="explode"
        aria-label={t('assembly.tool.explode')} aria-disabled={!explodeReadiness.ready || !idle}
        onClick={() => { executeCommand(toolbarCommandId('assemblyUtility', 'explode')); }}>
        <TransformIcon /><span className="pcad-button__label">{t('assembly.tool.explode')}</span>
      </button>
      <button type="button" className="pcad-button pcad-button--collapsible"
        title={t('assembly.bom.tooltip')} data-command-id={toolbarCommandId('assemblyUtility', 'bom')} data-help-topic="bom"
        aria-label={t('assembly.tool.bom')}
        aria-disabled={assembly.components.length === 0}
        aria-pressed={selection.includes('bom')}
        onClick={() => { executeCommand(toolbarCommandId('assemblyUtility', 'bom')); }}>
        <BomIcon /><span className="pcad-button__label">{t('assembly.tool.bom')}</span>
      </button>
      </div>
    </div>
  );
}
