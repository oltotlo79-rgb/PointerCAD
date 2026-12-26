import { executeToolbarCommand, type ToolbarCommandExecutionResult } from './toolbarCommandExecution.js';
import type { MessageKey } from '../i18n/t.js';
import { componentRotationTarget, openComponentRotation, turnSelectedComponent } from '../assembly/componentRotationOpen.js';
import { toggleDocumentMode } from '../assembly/documentModeSwitch.js';
import { openPlacementAngleEntry } from '../assembly/placementAngle.js';
import type { PlacementTurn } from '../assembly/placementRotation.js';
import { commitDrawingDimension, deleteSelectedDrawingElements } from '../drawing/dimensionCommands.js';
import { commitDrawingDimensionSeries } from '../drawing/dimensionSeriesCommands.js';
import { contextualHelpTopic } from '../help/helpContext.js';
import { createDefaultPartFileDeps, newPart, openPart, savePart } from '../file/partFile.js';
import type { SelectionKind } from '../solid/subShapeSelection.js';
import { canTurnPlacement } from '../store/componentPickActions.js';
import { activeDocumentKind, editingDocumentKind } from '../store/documentKind.js';
import { useAppStore } from '../store/useAppStore.js';
import { currentShortcutAssignments } from '../settings/shortcutSettings.js';
import { connectSelectedPoints, selectedPointsConnection } from '../sketch/connectSelectedPoints.js';
import { faceFromSelectedPoints, selectedPointsFace } from '../sketch/faceSelectedPoints.js';
import { placePointAtReferencePoint, pointAtReferenceDecision } from '../sketch/pointAtReferencePoint.js';
import {
  commandDefinition,
  type CommandId,
  type CommandKeyContext,
  type CommandKeyInput,
  type CommandPhase,
  placementTurnOf,
  type ShortcutBinding,
} from './commandDefinitions.js';
import { EMPTY_SHORTCUT_ASSIGNMENTS, resolveAssignedShortcut, type ShortcutAssignments } from './shortcutAssignments.js';

export type CommandExecutionResult =
  | { readonly status: 'executed'; readonly commandId: CommandId; readonly ready: true; readonly reasonKey: null }
  | { readonly status: 'disabled'; readonly commandId: CommandId; readonly ready: false; readonly reasonKey: MessageKey }
  | { readonly status: 'unregistered'; readonly requestedId: string }
  | { readonly status: 'unmatched' };

export interface CommandRuntimeState {
  readonly shortcutAssignments?: ShortcutAssignments;
  readonly documentKind: 'part' | 'assembly' | 'drawing';
  readonly helpOpen: boolean;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly strengthOpen: boolean;
  readonly measurementOpen: boolean;
  readonly drawingTool: string;
  readonly connectPointsReason?: MessageKey | null;
  readonly faceFromPointsReason?: MessageKey | null;
  readonly pointAtReferenceReason?: MessageKey | null;
  /** 組立で点を選んで置いている間(置く前の回しを持てる頼みがある時)。省いた時は置いていない時として扱う。 */
  readonly placing?: boolean;
  /** 組立で、回す欄を開ける部品を 1 つ選んでいる時(R-04)。省いた時は選んでいない時として扱う。 */
  readonly componentSelected?: boolean;
  /** 組立を開いている時(組立の中で部品を直す間を含む。X-01 の切り替え)。省いた時は開いていない時として扱う。 */
  readonly assemblyOpen?: boolean;
}

interface CommandActions {
  readonly toolbarCommand?: (id: string) => ToolbarCommandExecutionResult;
  readonly connectPoints?: () => ToolbarCommandExecutionResult;
  readonly faceFromPoints?: () => ToolbarCommandExecutionResult;
  readonly pointAtReference?: () => ToolbarCommandExecutionResult;
  /** 置く前の回しを 1 つ足す。店が断った時(回せる頼みが無い)は false。 */
  readonly turnPlacement?: (turn: PlacementTurn) => boolean;
  /** 置く前に回す角度を数で入れる欄を開く(R-03)。回せる頼みが無い時は false。 */
  readonly openPlacementAngle?: () => boolean;
  /** 置く前の回しを全部外す(R-03)。回していない時は false。 */
  readonly resetPlacementTurns?: () => boolean;
  /** 選んだ部品の「部品を回す」の欄を開く(R-04)。開ける部品が無い時は false。 */
  readonly openComponentRotation?: () => boolean;
  /** 置いた後に、選んだ部品を世界の軸のまわりに回す(R-07。元に戻す 1 回で戻る)。断った時は理由を返す。 */
  readonly turnComponent?: (turn: PlacementTurn) => ToolbarCommandExecutionResult;
  /** 組立と、組立の中で直す部品を切り替える(X-01。ツールバーのタブと同じ道)。断った時は理由を返す。 */
  readonly switchDocumentMode?: () => ToolbarCommandExecutionResult;
  /** Null starts a new command; a reason replaces its notice without touching input or computation. */
  readonly commandFeedback?: (reasonKey: MessageKey | null) => void;
  readonly newFile: () => void;
  readonly openFile: () => void;
  readonly saveFile: (saveAs: boolean) => void;
  readonly undo: () => void;
  readonly redo: () => void;
  readonly setSelectionKind: (kind: SelectionKind) => void;
  readonly focusCommandLine: () => void;
  readonly cancelDrawingTool: () => void;
  readonly commitDrawingDimension: () => void;
  readonly commitDrawingDimensionSeries: () => void;
  readonly deleteDrawingSelection: () => void;
  readonly openContextualHelp: (explicitTopic: string | null, textEntry: boolean) => void;
  readonly closeStrength: () => void;
  readonly clearMeasurement: () => void;
}

interface CommandEnvironment {
  readonly state: () => CommandRuntimeState;
  readonly actions: CommandActions;
}

function browserRuntimeState(): CommandRuntimeState {
  const state = useAppStore.getState();
  return {
    shortcutAssignments: currentShortcutAssignments(state.displaySettings),
    documentKind: editingDocumentKind(state),
    helpOpen: state.helpTopicId !== null,
    canUndo: state.canUndo,
    canRedo: state.canRedo,
    strengthOpen: state.strengthSession !== null,
    measurementOpen: state.measurement !== null || state.massProperties !== null || state.measurementRequest !== null,
    drawingTool: state.drawingTool,
    connectPointsReason: selectedPointsConnection(state).reasonKey,
    faceFromPointsReason: selectedPointsFace(state).reasonKey,
    pointAtReferenceReason: pointAtReferenceDecision(state).reasonKey,
    placing: canTurnPlacement(state),
    componentSelected: componentRotationTarget(state) !== null,
    assemblyOpen: activeDocumentKind(state) === 'assembly',
  };
}

const browserActions: CommandActions = {
  connectPoints: connectSelectedPoints,
  faceFromPoints: faceFromSelectedPoints,
  pointAtReference: placePointAtReferencePoint,
  turnPlacement: (turn) => useAppStore.getState().turnPlacement(turn),
  openPlacementAngle: openPlacementAngleEntry,
  resetPlacementTurns: () => useAppStore.getState().resetPlacementTurns(),
  openComponentRotation,
  turnComponent: turnSelectedComponent,
  switchDocumentMode: toggleDocumentMode,
  toolbarCommand: executeToolbarCommand,
  commandFeedback: (reasonKey) => {
    const state = useAppStore.getState();
    if (reasonKey !== null) state.setFileMessage({ key: reasonKey, failed: true });
    else if (state.fileMessage !== null) state.setFileMessage(null);
  },
  newFile: () => { void newPart(createDefaultPartFileDeps()); },
  openFile: () => { void openPart(createDefaultPartFileDeps()); },
  saveFile: (saveAs) => { void savePart(createDefaultPartFileDeps(), saveAs); },
  undo: () => { useAppStore.getState().undo(); },
  redo: () => { useAppStore.getState().redo(); },
  setSelectionKind: (kind) => { useAppStore.getState().setSelectionKind(kind); },
  focusCommandLine: () => { useAppStore.getState().requestFocus({ kind: 'commandLine' }); },
  cancelDrawingTool: () => { useAppStore.getState().setDrawingTool('select'); },
  commitDrawingDimension: () => { commitDrawingDimension(); },
  commitDrawingDimensionSeries: () => { void commitDrawingDimensionSeries(); },
  deleteDrawingSelection: () => { deleteSelectedDrawingElements(); },
  openContextualHelp: (explicitTopic, textEntry) => {
    const state = useAppStore.getState();
    state.openHelpTopic(contextualHelpTopic(state, explicitTopic, textEntry));
  },
  closeStrength: () => { useAppStore.getState().closeStrength(); },
  clearMeasurement: () => { useAppStore.getState().clearMeasurement(); },
};

export const browserCommandEnvironment: CommandEnvironment = {
  state: browserRuntimeState,
  actions: browserActions,
};

/**
 * 置く間の命令のうち、置いた後に部品を 1 つ選んでいる時も効く物(R-07): 90° の回しは選んだ部品を回し、角度の欄は「部品を回す」の
 * 欄を開く。向きを戻すは置く前の回しだけを戻すので、置く間だけ。
 */
const turnsSelectedComponent = (id: string): boolean => placementTurnOf(id) !== null || id === 'placement.angleInput';

function disabledReason(id: string, runtime: CommandRuntimeState): MessageKey | null {
  const definition = commandDefinition(id);
  if (definition === null) return 'command.unavailable.action';
  if (!definition.documentKinds.includes(runtime.documentKind)) return 'command.unavailable.document';
  if (runtime.helpOpen && id !== 'help.contextual') return 'command.unavailable.help';
  switch (definition.enabledBy) {
    case 'always': return null;
    case 'undo': return runtime.canUndo ? null : 'command.unavailable.undo';
    case 'redo': return runtime.canRedo ? null : 'command.unavailable.redo';
    case 'strength': return runtime.strengthOpen ? null : 'command.unavailable.strength';
    case 'measurement': return runtime.measurementOpen ? null : 'command.unavailable.measurement';
    case 'connectPoints': return runtime.connectPointsReason === null ? null
      : runtime.connectPointsReason ?? 'sketch.connect.selectTwo';
    case 'faceFromPoints': return runtime.faceFromPointsReason === null ? null
      : runtime.faceFromPointsReason ?? 'sketch.facePoints.selectThree';
    case 'pointAtReference': return runtime.pointAtReferenceReason === null ? null
      : runtime.pointAtReferenceReason ?? 'sketch.referencePoint.selectOne';
    case 'placementTurn': return runtime.placing === true || (runtime.componentSelected === true && turnsSelectedComponent(id)) ? null
      : 'command.unavailable.placementTurn';
    case 'componentRotation': return runtime.componentSelected === true ? null : 'command.unavailable.componentRotation';
    case 'documentMode': return runtime.assemblyOpen === true ? null : 'command.unavailable.assembly';
  }
}

function run(id: CommandId, environment: CommandEnvironment, runtime: CommandRuntimeState): ToolbarCommandExecutionResult {
  const action = environment.actions;
  const turn = placementTurnOf(id);
  // 置いている間は置く前の回し。置いた後に部品を選んでいる時は、その部品を回す(R-07。置く間を先にする)。
  const turnsComponent = runtime.placing !== true && runtime.componentSelected === true;
  if (turn !== null && turnsComponent) {
    return action.turnComponent?.(turn) ?? { ready: false, reasonKey: 'command.unavailable.componentRotation' };
  }
  if (turn !== null) {
    return action.turnPlacement?.(turn) === true ? { ready: true, reasonKey: null }
      : { ready: false, reasonKey: 'command.unavailable.placementTurn' };
  }
  switch (id) {
    case 'placement.angleInput':
      if (turnsComponent) {
        return action.openComponentRotation?.() === true ? { ready: true, reasonKey: null }
          : { ready: false, reasonKey: 'command.unavailable.componentRotation' };
      }
      return action.openPlacementAngle?.() === true ? { ready: true, reasonKey: null }
        : { ready: false, reasonKey: 'command.unavailable.placementTurn' };
    case 'placement.resetTurns': return action.resetPlacementTurns?.() === true ? { ready: true, reasonKey: null }
      : { ready: false, reasonKey: 'command.unavailable.placementReset' };
    case 'assembly.rotateComponent': return action.openComponentRotation?.() === true ? { ready: true, reasonKey: null }
      : { ready: false, reasonKey: 'command.unavailable.componentRotation' };
    case 'assembly.switchMode': return action.switchDocumentMode?.() ?? { ready: false, reasonKey: 'command.unavailable.assembly' };
    case 'sketch.connectPoints': return action.connectPoints?.() ?? { ready: false, reasonKey: 'command.unavailable.action' };
    case 'sketch.faceFromPoints': return action.faceFromPoints?.() ?? { ready: false, reasonKey: 'command.unavailable.action' };
    case 'sketch.pointAtReference': return action.pointAtReference?.() ?? { ready: false, reasonKey: 'command.unavailable.action' };
    case 'file.new': action.newFile(); break;
    case 'file.open': action.openFile(); break;
    case 'file.save': action.saveFile(false); break;
    case 'file.saveAs': action.saveFile(true); break;
    case 'history.undo': action.undo(); break;
    case 'history.redo': action.redo(); break;
    case 'selection.vertex': action.setSelectionKind('vertex'); break;
    case 'selection.edge': action.setSelectionKind('edge'); break;
    case 'selection.face': action.setSelectionKind('face'); break;
    case 'selection.body': action.setSelectionKind('body'); break;
    case 'commandLine.focus': action.focusCommandLine(); break;
    case 'drawing.cancelTool': action.cancelDrawingTool(); break;
    case 'drawing.commitDimension':
      if (runtime.drawingTool === 'dimensionSeries') action.commitDrawingDimensionSeries();
      else action.commitDrawingDimension();
      break;
    case 'drawing.deleteSelection': action.deleteDrawingSelection(); break;
    case 'help.contextual': action.openContextualHelp(null, false); break;
    case 'workspace.closeStrength': action.closeStrength(); break;
    case 'workspace.clearMeasurement': action.clearMeasurement(); break;
    default: return action.toolbarCommand?.(id) ?? { ready: false, reasonKey: 'command.unavailable.action' };
  }
  return { ready: true, reasonKey: null };
}

function executeRegisteredCommand(id: CommandId, environment: CommandEnvironment, runtime: CommandRuntimeState): CommandExecutionResult {
  const reasonKey = disabledReason(id, runtime);
  if (reasonKey !== null) {
    environment.actions.commandFeedback?.(reasonKey);
    return { status: 'disabled', commandId: id, ready: false, reasonKey };
  }
  // Reading contextual help keeps the notice being explained, just as F1 does.
  if (id !== 'help.contextual') environment.actions.commandFeedback?.(null);
  const result = run(id, environment, runtime);
  if (result.ready) return { status: 'executed', commandId: id, ready: true, reasonKey: null };
  const refusal = result.reasonKey ?? 'command.unavailable.action';
  if (result.feedback !== 'handled') environment.actions.commandFeedback?.(refusal);
  return { status: 'disabled', commandId: id, ready: false, reasonKey: refusal };
}

export function executeCommand(
  requestedId: string,
  environment: CommandEnvironment = browserCommandEnvironment,
): CommandExecutionResult {
  const definition = commandDefinition(requestedId);
  if (definition === null) return { status: 'unregistered', requestedId };
  const runtime = environment.state();
  return executeRegisteredCommand(definition.id, environment, runtime);
}

export function isTextEntry(target: EventTarget | null): boolean {
  return target instanceof HTMLElement
    && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable);
}

export function isActivatedBySpace(target: EventTarget | null): boolean {
  return target instanceof HTMLElement
    && target.closest('button, select, summary, a[href], [role="switch"], [role="menuitem"], [role="option"], [role="tab"]') !== null;
}

/** data-own-escape marks a notice that closes itself with Escape, so the capture commands leave its keys alone as in a menu. */
export function isInsideMenu(target: EventTarget | null): boolean {
  return target instanceof HTMLElement
    && target.closest('.pcad-menu, .pcad-name-search, .pcad-radial-menu, [data-own-escape]') !== null;
}

export function isInsideDialog(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('dialog[open]') !== null;
}

/** 巻き取りの枠をブラウザーの既定で縦に送るキー(修飾の無い時)。 */
const FRAME_SCROLL_KEYS: ReadonlySet<string> = new Set([' ', 'Home', 'End', 'PageUp', 'PageDown', 'ArrowUp', 'ArrowDown']);

/**
 * 焦点を受ける巻き取りの枠(印 data-scroll-frame)そのものに焦点があり、修飾の無い送りのキー(Space・Home・End・PageUp・PageDown・
 * 上下の矢印)を押したか。その時だけ全体の操作に取らず、ブラウザーの既定どおり枠を送る。ほかのキー(Ctrl+Z・Ctrl+Y・Delete ほか)と、
 * 枠の中の欄や釦で押したキーは、今までどおり全体の操作に取る。
 */
function scrollsMarkedFrame(event: KeyboardEvent): boolean {
  return FRAME_SCROLL_KEYS.has(event.key) && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey
    && event.target instanceof HTMLElement && event.target.closest('[data-scroll-frame]') === event.target;
}

function keyInput(event: KeyboardEvent): CommandKeyInput {
  return { key: event.key, code: event.code, ctrl: event.ctrlKey, meta: event.metaKey, alt: event.altKey,
    shift: event.shiftKey, repeat: event.repeat };
}

function keyContext(event: KeyboardEvent, phase: CommandPhase, runtime: CommandRuntimeState): CommandKeyContext {
  return {
    documentKind: runtime.documentKind,
    phase,
    helpOpen: runtime.helpOpen,
    textEntry: isTextEntry(event.target),
    composing: event.isComposing || event.keyCode === 229 || event.key === 'Process',
    activatedBySpace: isActivatedBySpace(event.target),
    insideMenu: isInsideMenu(event.target),
    insideDialog: isInsideDialog(event.target),
    // 置く間のキーは、置いた後に部品を 1 つ選んでいる時も当てる(R-07)。向きを戻すのように置く間だけの命令は、下の
    // dispatchCommandKey の絞り(disabledReason)で外す。
    placing: runtime.placing === true || runtime.componentSelected === true,
  };
}

function applyEventResult(event: KeyboardEvent, binding: ShortcutBinding): void {
  if (binding.preventDefault) event.preventDefault();
  if (binding.stopPropagation === true) event.stopPropagation();
}

export function dispatchCommandKey(
  event: KeyboardEvent,
  phase: CommandPhase,
  environment: CommandEnvironment = browserCommandEnvironment,
): CommandExecutionResult {
  if (event.getModifierState('AltGraph') || scrollsMarkedFrame(event)) return { status: 'unmatched' };
  const runtime = environment.state();
  const resolved = resolveAssignedShortcut(keyInput(event), keyContext(event, phase, runtime),
    runtime.shortcutAssignments ?? EMPTY_SHORTCUT_ASSIGNMENTS, (definition) =>
    definition.enabledBy !== 'strength' && definition.enabledBy !== 'measurement' && definition.enabledBy !== 'placementTurn'
      ? true
      : disabledReason(definition.id, runtime) === null,
  );
  if (resolved === null) return { status: 'unmatched' };
  const assigned = runtime.shortcutAssignments?.[resolved.commandId];
  // 置く間だけ効く命令(回し・数の欄・向きを戻す)は、置く間に焦点がある部品の窓(role="dialog")の中でも、割り当て直したキーを効かせる。
  if (assigned !== undefined && assigned !== null && resolved.binding.onlyWhilePlacing !== true
    && event.target instanceof Element && event.target.closest('[role="dialog"], [aria-modal="true"]') !== null) return { status: 'unmatched' };
  // Existing file shortcuts remain available during numeric editing. Custom keys respect handled input.
  if (event.defaultPrevented && resolved.binding.allowInTextEntry !== true && phase === 'bubble') return { status: 'unmatched' };
  applyEventResult(event, resolved.binding);
  if (resolved.commandId === 'help.contextual') {
    const target = event.target instanceof HTMLElement
      ? event.target.closest('[data-help-topic], [data-command-id]') : null;
    const explicit = target?.getAttribute('data-help-topic')
      ?? commandDefinition(target?.getAttribute('data-command-id') ?? '')?.helpTopic ?? null;
    environment.actions.openContextualHelp(explicit, isTextEntry(event.target));
    return { status: 'executed', commandId: resolved.commandId, ready: true, reasonKey: null };
  }
  return executeRegisteredCommand(resolved.commandId, environment, runtime);
}
