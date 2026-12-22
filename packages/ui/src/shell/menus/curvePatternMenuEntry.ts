import type { PartDocument } from '@pointercad/model';
import type { SolidInputCommit } from '../../sketch/numericInput.js';
import {
  beginCurvePatternDraft,
  curvePatternFields,
  resolveCurvePatternDraft,
  type CurvePatternDraft,
} from '../../solid/curvePatternSelection.js';
import type { AppState } from '../../store/appState.js';
import { activePartDocument } from '../../store/documentKind.js';
import { ProjectCurveIcon } from '../icons.js';
import type { ToolMenuItem } from './menuItem.js';

/** The existing Machining menu adds this row beside the straight and circular patterns. */
export const CURVE_PATTERN_MENU_ENTRY = {
  id: 'curvePattern',
  labelKey: 'toolbar.machining.curvePattern',
  tooltipKey: 'toolbar.machining.curvePatternTooltip',
  Icon: ProjectCurveIcon,
} satisfies ToolMenuItem<'curvePattern'>;

export interface CurvePatternMenuSession {
  readonly draft: CurvePatternDraft;
  readonly document: PartDocument;
  readonly activeDocumentId: AppState['activeDocumentId'];
  readonly documentVersion: AppState['documentVersion'];
  readonly timelineIndex: AppState['timelineIndex'];
  readonly partEditId: NonNullable<AppState['partEdit']>['id'] | undefined;
  readonly priorSelection: AppState['selection'];
  readonly priorKind: AppState['selectionKind'];
}

type CurvePatternMenuTransition =
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'pick-source' }
  | { readonly kind: 'open-input'; readonly session: CurvePatternMenuSession };

/** Capture the choice before the toolbar changes tools or lets the user replace it with a curve pick. */
export function curvePatternMenuTransition(state: AppState): CurvePatternMenuTransition {
  const document = activePartDocument(state);
  if (document === null) return { kind: 'unavailable' };
  const documentKey = state.activeDocumentId ?? document.id;
  const draft = beginCurvePatternDraft({ document, documentKey }, state.selection);
  if (draft === null) return { kind: 'pick-source' };
  return { kind: 'open-input',
    session: { draft, document, activeDocumentId: state.activeDocumentId, documentVersion: state.documentVersion,
      timelineIndex: state.timelineIndex,
      partEditId: state.partEdit?.id, priorSelection: state.selection, priorKind: state.selectionKind } };
}

function ownsCurvePattern(state: AppState, session: CurvePatternMenuSession): boolean {
  return activePartDocument(state) === session.document && state.activeDocumentId === session.activeDocumentId
    && state.documentVersion === session.documentVersion && state.timelineIndex === session.timelineIndex
    && state.partEdit?.id === session.partEditId;
}

/** The preview button and insertion command resolve the same exact evaluated draft to one pattern input. */
export function curvePatternStageInput(state: AppState, commit: SolidInputCommit): ReturnType<typeof resolveCurvePatternDraft> {
  const session = commit.curvePatternSession;
  if (session === undefined || state.numericInput?.curvePatternSession !== session || !ownsCurvePattern(state, session)) {
    return { ok: false, reason: 'cancelled' };
  }
  return resolveCurvePatternDraft({ document: session.document, documentKey: session.draft.documentKey }, session.draft,
    state.selection, curvePatternFields(commit));
}

/** Dismiss this session's computation and restore selection only to its unchanged document. */
export function cancelCurvePatternMenu(readState: () => AppState): void {
  const previous = readState();
  const session = previous.numericInput?.curvePatternSession;
  if (session === undefined) return;
  previous.closeNumericInput();
  const current = readState();
  if (!ownsCurvePattern(current, session) || current.numericInput !== null) return;
  current.setActiveTool('select');
  const afterTool = readState();
  if (!ownsCurvePattern(afterTool, session) || afterTool.numericInput !== null) return;
  afterTool.setSelectionKind(session.priorKind);
  const afterKind = readState();
  if (ownsCurvePattern(afterKind, session) && afterKind.numericInput === null) {
    afterKind.setSelection(session.priorSelection, { kind: 'sketch', sketchId: session.document.activeSketchId });
  }
}
