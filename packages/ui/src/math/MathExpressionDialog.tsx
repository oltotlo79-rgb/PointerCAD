import { DraggableWindowTitle } from '../sketch/DraggableWindowTitle.js';
import { prepareDocumentMathProblem } from './prepareDocumentMathProblem.js';
import { unresolvedMathProblemOutput } from './unresolvedMathProblemOutput.js';
import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { inspectMathScalarExpression, type AngleUnit, type ExpressionValue, type StoredMathExpression } from '@pointercad/expression';
import type { MathGeometryOutcome, PartDocument } from '@pointercad/model';
import { createBrowserMathClient, pageMathResultMemory } from './createBrowserMathClient.js';
import { recomputePartWithMath } from './recomputePartWithMath.js';
import { prepareDocumentMathEditor, mathGeometryEditorCandidate, mathGeometryEditorProblem,
  mathGeometryEditorNotices, waitForMathEditorGeometry, type MathGeometryEditorTarget } from './prepareDocumentMathEditor.js';
import { mathGeometryInputsFor } from './mathGeometryResults.js';
import { prepareDocumentFunctionEditor, type FunctionEditorInitial } from './prepareDocumentFunctionEditor.js';
import { sameMathDeclarations, type MathVariableScope } from '@pointercad/expression/math/contracts';
import type { MathEditorOutput } from './mathEditorSession.js';
import { loadStructuredMathField } from './loadStructuredMathField.js';
import { MathEditorController } from './MathEditorController.js';
import { MathEditorPanel } from './MathEditorPanel.js';
import type { MathInsertGroup } from './MathEditorSurface.js';
import { focusAdjacentControl, type StructuredMathField } from './mathFieldHost.js';
import { rememberDialogOpener } from '../shell/dialogFocus.js';
import { useAppStore } from '../store/useAppStore.js';
import { t } from '../i18n/t.js';
import { thrownFailureMessage } from '../i18n/thrownFailureMessage.js';
import { canApplyMathScalar, mathScalarIssueText } from './mathScalarIssueText.js';
import './mathEditor.css';
import { MATH_INPUT_PALETTE } from './mathPaletteExamples.js';
import type { MathWorkRequest } from '@pointercad/expression/math/client';

interface MathDialogBase {
  readonly document: PartDocument;
  readonly documentVersion: number;
  readonly unitLabel: string;
  readonly isCurrent: () => boolean;
  readonly onClose: () => void;
}
export interface MathExpressionDialogProps extends MathDialogBase {
  readonly kind?: 'scalar';
  readonly initialValue: ExpressionValue;
  readonly initialAngleUnit?: AngleUnit;
  readonly excludedCoefficient?: string;
  /** Only a coefficient's scalar editor may insert measured values. */
  readonly geometry?: MathGeometryEditorTarget;
  readonly onApply: (value: ExpressionValue, prepared: PartDocument, signal: AbortSignal,
    client: ReturnType<typeof createBrowserMathClient>, coefficients: MathWorkRequest['coefficients']) => Promise<{ readonly ok: true } | { readonly ok: false; readonly message: string }>;
}
export interface FunctionExpressionDialogProps extends MathDialogBase {
  readonly kind: 'function';
  readonly initialFunction: FunctionEditorInitial;
  readonly functionScope: MathVariableScope;
  readonly onApply: (value: StoredMathExpression, prepared: PartDocument, signal: AbortSignal,
    client: ReturnType<typeof createBrowserMathClient>, coefficients: MathWorkRequest['coefficients']) => Promise<{ readonly ok: true } | { readonly ok: false; readonly message: string }>;
}
export interface ProblemExpressionDialogProps extends MathDialogBase {
  readonly kind: 'problem';
  readonly initialProblem: StoredMathExpression | undefined;
  readonly onApply: FunctionExpressionDialogProps['onApply'];
}
interface ReadyEditor {
  readonly controller: MathEditorController;
  readonly createField: () => StructuredMathField;
  readonly groups: readonly MathInsertGroup[];
  readonly coefficientProblem: string | null;
  readonly prepared: PartDocument;
  readonly geometry: ReadonlyMap<string, MathGeometryOutcome>;
}

function geometryProblem(document: PartDocument, target: MathGeometryEditorTarget, output: MathEditorOutput): string | null {
  if (output.definition === null) return null;
  return mathGeometryEditorProblem(mathGeometryEditorCandidate(document, target.coefficientName,
    { source: output.definition.source, value: 0, display: '', mathDefinition: output.definition }));
}

/**
 * 計算の済んだ結果を、この欄に使えない理由(UI の点検の指摘 36。前は結果の説明の中に埋もれていた)。
 * 数の欄は値を受け入れる境界の理由に対応する文、関数と未解決の式は共通の 1 文。図形の参照の問題は、
 * 窓の上の GeometryEditorFeedback が既に知らせるので重ねない。
 */
function applyBlockedReason(owner: MathExpressionDialogProps | FunctionExpressionDialogProps | ProblemExpressionDialogProps,
  output: MathEditorOutput): string | null {
  if (owner.kind === 'function' || owner.kind === 'problem') return t('math.applyUnavailable');
  const scalar = inspectMathScalarExpression(output);
  return scalar.ok ? null : mathScalarIssueText(scalar.issue);
}

function GeometryEditorFeedback({ ready, target }: { readonly ready: ReadyEditor; readonly target: MathGeometryEditorTarget }): React.JSX.Element | null {
  const snapshot = useSyncExternalStore(ready.controller.subscribe, ready.controller.getSnapshot, ready.controller.getSnapshot);
  if (snapshot.state.status !== 'evaluated') return null;
  const output = snapshot.state.output, issue = geometryProblem(ready.prepared, target, output);
  const notices = output.definition === null ? [] : mathGeometryEditorNotices(ready.prepared, target, output.definition, ready.geometry);
  return <>{issue === null ? null : <p role="alert">{issue}</p>}{notices.map(notice => <p role="status" key={notice}>{notice}</p>)}</>;
}

/** Native modal ownership prevents keyboard actions from also confirming the underlying CAD workflow. */
export function MathExpressionDialog(props: MathExpressionDialogProps | FunctionExpressionDialogProps | ProblemExpressionDialogProps): React.JSX.Element {
  const owner = useRef(props).current, dialog = useRef<HTMLDialogElement>(null), id = useId();
  const [ready, setReady] = useState<ReadyEditor | null>(null), [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false), [attempt, setAttempt] = useState(0);
  const [geometryPending, setGeometryPending] = useState(() => mathGeometryInputsFor(useAppStore.getState(), owner.document) === null);
  useEffect(() => {
    const element = dialog.current, restoreFocus = rememberDialogOpener(element);
    element?.showModal();
    return () => { element?.close(); restoreFocus(); };
  }, []);
  // Applying recomputes the document next; keep that recomputation's prepared Worker while editing.
  useEffect(() => recomputePartWithMath.holdIdleWorker(), []);
  useEffect(() => {
    // Reuse the Worker the previous editor of this document prepared instead of preparing the exact
    // runtime again (Chromium 16.7 s, Firefox 65 s per opening). Cancellation still terminates it.
    const abort = new AbortController(), lease = recomputePartWithMath.acquireEditorWorker(owner.document.id);
    const client = createBrowserMathClient(lease.group.createPort, pageMathResultMemory, () => lease.group.hasWorker);
    let controller: MathEditorController | undefined, applying = false;
    let geometry: ReadonlyMap<string, MathGeometryOutcome> | undefined, prepared = owner.document;
    const geometryTarget = owner.kind === 'function' || owner.kind === 'problem' ? undefined : owner.geometry;
    const isCurrent = () => !abort.signal.aborted && owner.isCurrent()
      && (geometry === undefined || mathGeometryInputsFor(useAppStore.getState(), owner.document) === geometry);
    const unsubscribe = useAppStore.subscribe(() => {
      if (!owner.isCurrent()) { abort.abort(); controller?.dispose(); owner.onClose(); }
      else if (geometry !== undefined && !isCurrent()) {
        abort.abort(); controller?.dispose(); client.dispose(); setReady(null); setBusy(false);
        setProblem(t('mathGeometry.editor.pending'));
      }
    });
    const initialDefinition = owner.kind === 'function' ? owner.initialFunction.definition : owner.kind === 'problem' ? owner.initialProblem : owner.initialValue.mathDefinition;
    const canApply = (output: MathEditorOutput) => isCurrent() && (owner.kind === 'function'
      ? output.definition !== null && output.evaluation.status === 'value' && output.evaluation.kind === 'function'
      : owner.kind === 'problem' ? unresolvedMathProblemOutput(output) !== null : canApplyMathScalar(output)
        && (geometryTarget === undefined || geometryProblem(prepared, geometryTarget, output) === null));
    const apply = async (output: MathEditorOutput, prepared: PartDocument, coefficients: MathWorkRequest['coefficients']) => {
      if (!isCurrent() || applying || !canApply(output)) return;
      applying = true; setBusy(true); setProblem(null);
      try {
        const commit = () => {
          if (owner.kind === 'function' || owner.kind === 'problem') {
            if (output.definition === null) throw new Error(t('math.invalidSource'));
            return owner.onApply(output.definition, prepared, abort.signal, client, coefficients);
          }
          const scalar = inspectMathScalarExpression(output);
          if (!scalar.ok) throw new Error(mathScalarIssueText(scalar.issue));
          return owner.onApply(scalar.value, prepared, abort.signal, client, coefficients);
        };
        const result = await commit();
        if (abort.signal.aborted) return;
        if (result.ok) { controller?.dispose(); owner.onClose(); }
        else { setProblem(result.message); setBusy(false); }
      } catch (error) {
        if (!abort.signal.aborted) { setProblem(thrownFailureMessage(error, 'math.workerFailed')); setBusy(false); }
      } finally { applying = false; }
    };
    const start = async () => {
      try {
        geometry = await waitForMathEditorGeometry(owner.document, abort.signal, () => owner.isCurrent(), () => setGeometryPending(true));
        if (!isCurrent()) return;
        setGeometryPending(false);
        const context = { client, identity: { documentId: owner.document.id, documentVersion: owner.documentVersion },
          signal: abort.signal, isCurrent, geometry };
        const [createField, input] = await Promise.all([
          loadStructuredMathField(), owner.kind === 'function'
            ? prepareDocumentFunctionEditor(owner.document, owner.initialFunction, owner.functionScope,
              context)
            : owner.kind === 'problem'
              ? prepareDocumentMathProblem(owner.document, owner.initialProblem,
                context)
            : prepareDocumentMathEditor(owner.document, owner.initialValue,
              context, geometryTarget?.coefficientName ?? owner.excludedCoefficient, geometryTarget !== undefined),
        ]);
        if (!isCurrent()) return;
        prepared = input.prepared;
        controller = new MathEditorController({ client,
          initial: { identity: { documentId: owner.document.id, documentVersion: owner.documentVersion, editorId: id, inputRevision: 0 },
            source: input.source, notation: input.notation,
            ...(initialDefinition?.declarations === undefined ? {} : { declarations: initialDefinition.declarations }),
            angleUnit: owner.kind === 'function' || owner.kind === 'problem' ? input.angleUnit : owner.initialAngleUnit ?? input.angleUnit },
          requestFor: value => ({ identity: value.identity, source: value.source, notation: value.notation,
             angleUnit: value.angleUnit, coefficients: input.coefficients,
             ...(value.declarations === undefined ? {} : { declarations: value.declarations }),
             ...(input.purpose === 'function' ? { functionScope: input.functionScope } : {}),
             ...(initialDefinition !== undefined && value.source === initialDefinition.source
               && value.notation === initialDefinition.inputNotation && value.angleUnit === initialDefinition.angleUnit
               && sameMathDeclarations(value.declarations, initialDefinition.declarations)
               ? { definition: initialDefinition } : {}) }),
          isCurrentDocument: isCurrent,
          canApply,
          onApply: output => { void apply(output, input.prepared, input.coefficients); },
          onCancel: owner.onClose,
          onMoveOut: direction => {
            // At the field's edge, Tab, Shift+Tab and the arrow keys go on to the neighbouring control, as from the text input.
            const element = dialog.current, focused = document.activeElement;
            if (element !== null && focused !== null) focusAdjacentControl(element, focused, direction);
          },
        });
        setReady({ controller, createField, groups: input.groups, coefficientProblem: input.coefficientProblem, prepared, geometry });
      } catch (error) {
        if (isCurrent()) setProblem(thrownFailureMessage(error, 'math.loadFailed'));
      }
    };
    void start();
    return () => { unsubscribe(); abort.abort(); controller?.dispose(); client.dispose(); lease.release(); };
  }, [owner, id, attempt]);
  return <dialog ref={dialog} className="pcad-math-dialog" aria-labelledby={`${id}-title`} data-help-topic="math-input"
    onCancel={event => { event.preventDefault(); owner.onClose(); }} onKeyDown={event => event.stopPropagation()}>
    <DraggableWindowTitle as="h2" id={`${id}-title`}>{t('math.title')}</DraggableWindowTitle>
    {/* 題と取消の間の中身(案内・断り・準備の 1 行・編集)は、この枠の中で巻き取る。窓の高さは中身に依らない(mathEditor.css の
        .pcad-math-dialog)ので、準備の 1 行が編集に入れ替わっても、断りが出ても、題の帯と取消は動かない(利用者が押していないのに、
        取消へ向かった押下が別の物に当たる事が無い)。枠は Tab で止まり矢印のキーで巻き取れるが、tabIndex は編集が出てから付ける
        (準備の間に付けると、showModal の最初の焦点が取消からこの枠へ移る)。 */}
    <div className="pcad-math-dialog__body" role="group" aria-label={t('math.editArea')} tabIndex={ready === null ? undefined : 0}>
      <p>{t(owner.kind === 'function' ? 'math.functionOutput' : owner.kind === 'problem' ? 'math.problem.hint' : 'math.valueUnit')} {owner.unitLabel}</p>
      {owner.kind === 'function' ? <p>{t('math.functionRangeHint')}</p> : null}
      {problem === null ? null : <p role="alert">{problem}</p>}
      {ready === null ? <div><p role="status">{problem === null ? t(geometryPending ? 'mathGeometry.editor.pending' : 'math.loading') : t('math.loadFailed')}</p>
        {problem === null ? null : <button type="button" className="pcad-button" title={t('math.guide.retry')} onClick={() => { setProblem(null); setAttempt(value => value + 1); }}>{t('math.retry')}</button>}
      </div> : <>
        {ready.coefficientProblem === null ? null : <p role="status">{t('math.coefficientsUnavailable')} {ready.coefficientProblem}</p>}
        {owner.kind !== 'function' && owner.kind !== 'problem' && owner.geometry !== undefined
          ? <GeometryEditorFeedback ready={ready} target={owner.geometry} /> : null}
        <MathEditorPanel {...ready} acceptLabel={owner.kind === 'problem' ? t('math.problem.apply') : undefined} palette={MATH_INPUT_PALETTE} readOnly={busy} onHelp={() => useAppStore.getState().openHelpTopic('math-input')}
          applyBlockedReason={output => applyBlockedReason(owner, output)} />
      </>}
    </div>
    {/* Same button in the same place whether the editor is still preparing or ready, so a click or Esc that
        lands during the preparation-to-ready transition still closes the dialog (regression guard). The dialog's
        height does not follow its contents, so the button's position does not change either. */}
    <div className="pcad-math-dialog__actions">
      <button type="button" className="pcad-button" title={t('math.guide.cancel')}
        onClick={() => { if (ready === null) owner.onClose(); else ready.controller.cancel(); }}>{t('math.cancel')}</button>
    </div>
  </dialog>;
}
