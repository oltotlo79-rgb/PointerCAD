import { expressionErrorMessage } from '../sketch/expressionErrorText.js';
import { UnresolvedMathPanel } from './UnresolvedMathPanel.js';
/**
 * パラメータ表(名前を付けた数値)のパネル(要件 FR-207・
 * FR-201・FR-502)。
 *
 * プロパティ区画の「パラメータ」タブの中身。**区画は増やさない**(rules/04-設計の規律.md)。
 *
 * **右の区画は 280px しかないので、名前・式・値・単位・説明を横 5 列には並べられない。**
 * 1 つのパラメータを縦 1 かたまり(印と操作 → 名前 → 式(下に値)→ 単位 → 説明)にして
 * 積む。見出しと欄の組み方は、いま使っている `pcad-field` の作り(プロパティの式の欄)と
 * 同じにして、利用者が同じ形の欄として見分けられるようにする(NFR-UX-1)。
 *
 * **確定は Enter か、欄の外を押したとき(blur)だけ。** 1 文字打つごとに確定すると
 * `applyParameters`(部品文書を隅々まで歩く)が毎打鍵で走る。
 * 打っている途中は下書き(表示専用の一時状態)に置き、確定のときに 1 度だけ通す。
 *
 * 文書がまるごと差し替わった(開く・新規・復元・Undo / Redo)ときは、打ちかけの
 * 下書きを捨てて保存済みの値を出す(`fieldDraft.ts`。
 * 同じ不具合をこの表でも起こさないため)。
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { updateTutorialCheckpointDraft } from '../tutorial/tutorialCheckpoint.js';
import { parameterCheckpointWriteGuard } from '../tutorial/tutorialProgress.js';

import { evaluateExpression } from '@pointercad/expression';
import { PARAMETER_UNITS, parseParameterCsv, type PartDocument } from '@pointercad/model';

import { t, type MessageKey } from '../i18n/t.js';
import { currentMathGeometry } from '../math/mathGeometryResults.js';
import { ConfigurationPanel } from './ConfigurationPanel.js';
import { initialDraftVersionState, reconcileDraftVersion } from '../shell/fieldDraft.js';
import { applyDisplayUnit, fieldValueText } from '../sketch/numericInput.js';
import { useAppStore } from '../store/useAppStore.js';
import {
  commitAddParameter,
  commitRemoveParameter,
  commitReorderParameters,
  commitReplaceParameter,
  parameterDraftFor,
  parameterRowsOf,
  parameterUsageCounts,
  type ParameterCommandOutcome,
  type ParameterRow,
} from './parameterCommands.js';
import { runMathParameterRename } from './mathParameterActions.js';
import { ParameterMathDialog, type ParameterMathTarget } from './ParameterMathDialog.js';
import { filterParameterRows, parameterUsageSites, ParameterRowIdentity,
  type ParameterFilter, type ParameterUsageSite } from './parameterSearch.js';
import { openParameterCsvThrough } from '../file/fileGateway.js';
import { exportParameterCsv } from './parameterCsvExport.js';
import { PARAMETER_UNIT_KEYS } from './parameterUnitKeys.js';
import { focusByAriaLabelIn } from './focusRestore.js';
import { parameterCsvIssueMessage, parameterCsvOpenFailure, parameterCsvReadIssueMessage, parameterOperationFailure } from './parameterFailureMessage.js';
import { applyParameterCsvPreview,prepareParameterCsvForStore, type ParameterCsvPreview } from './parameterCsvActions.js';

/** 表の中で打ちかけになっている欄の種類。 */
type ParameterFieldKind = 'name' | 'source' | 'description';

/**
 * 打ちかけの欄 1 つ。同時に打てる欄は 1 つだけなので 1 件しか持たない
 * (`PropertyPanel.tsx` の `FieldDraft` と同じ流儀)。
 * 断られた理由(NFR-UX-5)は、打った文字をそのまま残して直せるようにしたいので
 * 下書きへ一緒に持つ。
 */
interface ParameterDraft {
  /** どの行か。パラメータの名前(文書の中で重ならない)で指す。 */
  readonly name: string;
  readonly field: ParameterFieldKind;
  readonly text: string;
  /** 断りの理由。断られていなければ null。 */
  readonly message: string | null;
}

const PARAMETER_FILTER_HINT_KEYS: Readonly<Record<ParameterFilter, MessageKey>> = {
  all: 'controlGuide.parameter.filterAll',
  unused: 'controlGuide.parameter.filterUnused',
  circular: 'controlGuide.parameter.filterCircular',
  referenced: 'controlGuide.parameter.filterReferenced',
};

const PARAMETER_FILTER_KEYS: Readonly<Record<ParameterFilter, MessageKey>> = {
  all: 'parameterPanel.filter.all',
  unused: 'parameterPanel.filter.unused',
  circular: 'parameterPanel.filter.circular',
  referenced: 'parameterPanel.filter.referenced',
};

const PARAMETER_USAGE_KIND_KEYS: Readonly<Record<ParameterUsageSite['kind'], MessageKey>> = {
  parameter: 'parameterPanel.usageKind.parameter',
  sketchFeature: 'parameterPanel.usageKind.sketchFeature',
  constraint: 'parameterPanel.usageKind.constraint',
  reference: 'parameterPanel.usageKind.reference',
  solid: 'parameterPanel.usageKind.solid',
  mathProblem: 'parameterPanel.usageKind.mathProblem',
  configuration: 'parameterPanel.usageKind.configuration',
};

/** Keep the panel's unfinished source tied to the checkpoint accepted by this guide session. */
export function persistParameterPanelGuideDraft(next: ParameterDraft | null, document: PartDocument): void {
  const state = useAppStore.getState();
  const session = state.tutorialSession;
  if (session?.course !== 'parameterToExport' || session.documentId !== document.id
    || state.document !== document) return;
  if (next !== null && (next.field !== 'source' || next.name !== session.parameterName)) return;
  if (next === null && state.tutorialDraft?.kind !== 'parameter') return;
  const guideDraft = next === null ? null : { kind: 'parameter' as const,
    parameterName: next.name, source: next.text, focusedKey: 'source' as const };
  state.setTutorialDraft(guideDraft);
  const saved = state.savedDocument;
  if (saved === null || saved.id !== session.documentId) return;
  const current = () => {
    const latest = useAppStore.getState();
    return latest.tutorialSession === session && latest.document === document
      && latest.savedDocument === saved && latest.tutorialDraft === guideDraft;
  };
  const guard = parameterCheckpointWriteGuard(session, state.tutorialCheckpointStorage, current);
  if (!guard.ok) {
    if (current()) useAppStore.getState().setTutorialCheckpointFailure(guard.reason);
    return;
  }
  void updateTutorialCheckpointDraft(guideDraft, saved, state.tutorialCheckpointStorage, guard.isCurrent).then(result => {
    if (current() && !result.ok && result.reason !== 'missing') {
      useAppStore.getState().setTutorialCheckpointFailure(result.reason);
    }
  });
}

function useParameterPanelState() {
  const document = useAppStore((state) => state.document);
  const analysis = useAppStore((state) => state.parameterAnalysis);
  const geometry = useAppStore(currentMathGeometry);
  const documentVersion = useAppStore((state) => state.documentVersion);
  const tutorialDraft = useAppStore((state) => state.tutorialDraft);
  const pendingRename = useRef<AbortController | null>(null);
  const [renameBusy, setRenameBusy] = useState(false);
  const [mathTarget, setMathTarget] = useState<ParameterMathTarget | null>(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<ParameterFilter>('all');
  const [usageOpenName, setUsageOpenName] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const focusSearchAfterRename = useRef(false);
  /** 改名しても検索結果に残る行は、改名した名前の欄へ焦点を戻す(欄を無効にする間に焦点が文書の外へ落ちるため)。 */
  const focusNameAfterRename = useRef<string | null>(null);
  const rowIdentity = useRef(new ParameterRowIdentity());
  const pendingCsv = useRef<AbortController | null>(null);
  const [csvOperation, setCsvOperation] = useState<'import' | 'export' | null>(null);
  const csvBusy = csvOperation !== null;
  const [csvPreview, setCsvPreview] = useState<Extract<ParameterCsvPreview, { ok: true }> | null>(null);
  const [csvIssues, setCsvIssues] = useState<readonly string[]>([]);
  const [csvStatus, setCsvStatus] = useState('');
  useEffect(() => () => { pendingRename.current?.abort(); pendingRename.current = null; }, []);
  useEffect(() => () => {
    const pending = pendingCsv.current;
    pendingCsv.current = null;
    pending?.abort();
  }, []);
  useEffect(() => {
    if (!renameBusy && focusSearchAfterRename.current) {
      focusSearchAfterRename.current = false;
      searchRef.current?.focus();
    }
    const target = focusNameAfterRename.current;
    if (!renameBusy && target !== null) {
      const label = `${t('parameterPanel.nameLabel')} ${target}`;
      if (focusByAriaLabelIn(searchRef.current?.closest('.pcad-parameters'), label)) focusNameAfterRename.current = null;
    }
  }, [renameBusy, document]);
  /*
   * 表示の単位と「長さでないパラメータの名前」(FR-811)。
   *
   * **この表の行が長さかどうかは、名前がこの集合にあるかで決める。** 行そのものは
   * `unit`(mm / 度 / なし)を持っているが、その `unit` から「長さか」を決める規則は
   * model の `nonLengthVariables` 1 か所にしかなく、ここで `row.unit === 'mm'` と
   * 書き直すと同じ規則が 2 か所に分かれる。
   */
  const lengthUnit = useAppStore((state) => state.displaySettings.lengthUnit);
  const nonLengthVariables = useAppStore((state) => state.nonLengthVariables);
  const [draftState, setDraftState] = useState(() =>
    initialDraftVersionState<ParameterDraft>(documentVersion),
  );
  useEffect(() => {
    if (tutorialDraft?.kind !== 'parameter' || draftState.draft !== null
        || !document.parameters.some(item => item.name === tutorialDraft.parameterName)) return;
    const session = useAppStore.getState().tutorialSession;
    if (session?.course !== 'parameterToExport' || session.documentId !== document.id
        || session.parameterName !== tutorialDraft.parameterName) return;
    setDraftState({ draft: { name: tutorialDraft.parameterName, field: 'source',
      text: tutorialDraft.source, message: null }, seenVersion: documentVersion });
  }, [tutorialDraft, document, documentVersion, draftState.draft]);
  const draftOwner = useRef(document);
  const parameterOwnerChanged = draftOwner.current !== document
    && (draftOwner.current.parameters !== document.parameters
      || draftOwner.current.activeConfigurationId !== document.activeConfigurationId);
  draftOwner.current = document;
  // 文書が丸ごと差し替わっていたら、この描画のうちに下書きを捨てて文書の値を出す。
  const reconciled = reconcileDraftVersion(draftState, documentVersion);
  if (reconciled !== draftState || (parameterOwnerChanged && reconciled.draft !== null)) {
    setDraftState(parameterOwnerChanged ? { draft: null, seenVersion: documentVersion } : reconciled);
  }
  const draft = parameterOwnerChanged ? null : reconciled.draft;

  const rows = useMemo(() => parameterRowsOf(document, analysis, geometry), [document, analysis, geometry]);
  const usage = useMemo(() => parameterUsageCounts(document), [document]);
  const usageSites = useMemo(() => parameterUsageSites(document), [document]);
  const visibleRows = filterParameterRows(rows, query, filter, usageSites);
  const activeCsvPreview = csvPreview?.owner === document && csvPreview.documentVersion === documentVersion
    ? csvPreview : null;
  const editingRow = draft === null || visibleRows.some(row => row.name === draft.name)
    ? null : rows.find(row => row.name === draft.name) ?? null;
  const renderedRows = editingRow === null ? visibleRows : [editingRow, ...visibleRows];

  return { document, analysis, documentVersion, pendingRename, renameBusy, setRenameBusy, mathTarget, setMathTarget,
    query, setQuery, filter, setFilter, usageOpenName, setUsageOpenName, searchRef, focusSearchAfterRename,
    focusNameAfterRename, rowIdentity, pendingCsv, csvOperation, setCsvOperation, csvBusy, setCsvPreview, csvIssues,
    setCsvIssues, csvStatus, setCsvStatus, lengthUnit, nonLengthVariables, setDraftState, draft, rows, usage, usageSites,
    visibleRows, activeCsvPreview, editingRow, renderedRows };
}

function parameterPanelActions({
  pendingCsv, document, documentVersion, setCsvOperation, setCsvPreview, setCsvIssues, setCsvStatus, setDraftState,
  searchRef, pendingRename, rowIdentity, setRenameBusy, usageOpenName, setUsageOpenName, query, filter,
  focusSearchAfterRename, focusNameAfterRename, draft, nonLengthVariables, lengthUnit,
}: ReturnType<typeof useParameterPanelState>) {
  const importCsv = async (): Promise<void> => {
    pendingCsv.current?.abort();
    const controller = new AbortController();
    pendingCsv.current = controller;
    setCsvOperation('import');
    setCsvPreview(null);
    setCsvIssues([]);
    setCsvStatus('');
    try {
      const picked = await openParameterCsvThrough(useAppStore.getState().fileGateway).catch((error: unknown) => {
        if (!controller.signal.aborted && pendingCsv.current === controller) setCsvIssues([parameterCsvOpenFailure(error)]);
        return null;
      });
      if (controller.signal.aborted || pendingCsv.current !== controller || picked === null) return;
      const latest = useAppStore.getState();
      if (latest.document !== document || latest.documentVersion !== documentVersion) {
        setCsvIssues([t('parameter.csv.stale')]);
        return;
      }
      const parsed = parseParameterCsv(picked.bytes);
      if (!parsed.ok) {
        setCsvIssues(parsed.diagnostics.map(parameterCsvReadIssueMessage));
        return;
      }
      const preview = await prepareParameterCsvForStore(parsed.records, { signal: controller.signal });
      if (controller.signal.aborted || pendingCsv.current !== controller) return;
      if (preview.ok) setCsvPreview(preview);
      else setCsvIssues(preview.issues.map(parameterCsvIssueMessage));
    } catch (error) {
      if (!controller.signal.aborted && pendingCsv.current === controller) setCsvIssues([parameterOperationFailure(error)]);
    } finally {
      if (pendingCsv.current === controller) { pendingCsv.current = null; setCsvOperation(null); }
    }
  };

  const exportCsv = (): Promise<void> => exportParameterCsv({
    pending: pendingCsv, document, documentVersion,
    busy: (busy) => setCsvOperation(busy ? 'export' : null), issues: setCsvIssues, status: setCsvStatus,
  });

  /** 打ちかけを覚える。まだ文書は変えない(確定は Enter / blur)。 */
  const setDraft = (next: ParameterDraft | null): void => {
    setDraftState({ draft: next, seenVersion: documentVersion });
    persistParameterPanelGuideDraft(next, document);
  };

  /**
   * 確定関数の結果をストアへ渡す。断られたら文書は変えず、理由だけを欄の下へ出す
   * (FR-504「止めずに警告する」、NFR-UX-5)。
   */
  const run = (
    outcome: ParameterCommandOutcome,
    rejected: Omit<ParameterDraft, 'message'>,
    coalesceKey?: string,
  ): void => {
    if (useAppStore.getState().document !== document) {
      setDraft(null);
      searchRef.current?.focus();
      return;
    }
    if (!outcome.ok) {
      setDraft({ ...rejected, message: outcome.message });
      return;
    }
    setDraft(null);
    useAppStore
      .getState()
      .applyDocument(outcome.document, coalesceKey === undefined ? undefined : { coalesceKey });
  };

  /** その行の打ちかけ。別の行を打っているときは null。 */
  const draftOf = (row: ParameterRow, field: ParameterFieldKind): ParameterDraft | null =>
    draft !== null && draft.name === row.name && draft.field === field ? draft : null;

  /**
   * その行が**長さ**のパラメータか。長さの行だけが、表示が inch のときに
   * 単位の無い入力を `(…)in` で包まれる。角度と無次元の行は影響を受けない(FR-205)。
   */
  const isLengthRow = (row: ParameterRow): boolean => !nonLengthVariables.has(row.name);

  /**
   * 打った文字を、**保存する式の文字列**へ直す。長さの行のときだけ
   * 表示の単位を被せる。判定も綴りも `applyDisplayUnit`(model の `parseDisplayInput`)
   * の 1 か所にある。
   */
  const parameterExpression = (row: ParameterRow, text: string): string =>
    isLengthRow(row) ? applyDisplayUnit(text, 'mm', lengthUnit) : text;

  /**
   * 名前欄の打ちかけを確定する。打ちかけが無い、または改名処理中なら何もしない(null)。
   * 確定した先の名前(`to`)と、改名が終わるまで待てる約束を返す。数式の窓を開く前に
   * 名前を確定させたい呼び出し元(数式ボタン)と、Enter・blur からの呼び出しの両方で使う
   * (窓の showModal が奪う焦点で blur が走り、改名の途中で文書が差し替わって窓がすぐ
   * 閉じる不具合の対策。窓を開く前に改名を終わらせてから開く)。
   */
  const commitNameDraft = (row: ParameterRow): { readonly to: string; readonly done: Promise<boolean> } | null => {
    const current = draftOf(row, 'name');
    if (current === null || pendingRename.current !== null) {
      return null;
    }
    const owner = useAppStore.getState();
    if (owner.document !== document || owner.documentVersion !== documentVersion) {
      setDraft(null);
      searchRef.current?.focus();
      return null;
    }
    const text = current.text;
    const to = text.trim();
    const rejected = { name: row.name, field: 'name' as const, text };
    const controller = new AbortController();
    pendingRename.current = controller;
    rowIdentity.current.beginRename(document, row.name, to);
    setRenameBusy(true);
    setDraft(null);
    const done = runMathParameterRename(row.name, to, { signal: controller.signal }).then(outcome => {
      if (pendingRename.current !== controller) return false;
      pendingRename.current = null;
      setRenameBusy(false);
      if (!outcome.ok) {
        rowIdentity.current.cancelRename();
        if (useAppStore.getState().document === document) setDraft({ ...rejected, message: outcome.message });
        return false;
      }
      if (usageOpenName === row.name) setUsageOpenName(to);
      const latest = useAppStore.getState();
      if (to === row.name) rowIdentity.current.cancelRename();
      else rowIdentity.current.token(latest.document, to);
      const nowRows = parameterRowsOf(latest.document, latest.parameterAnalysis, currentMathGeometry(latest));
      if (!filterParameterRows(nowRows, query, filter, parameterUsageSites(latest.document))
        .some(entry => entry.name === to)) focusSearchAfterRename.current = true;
      else focusNameAfterRename.current = to;
      return true;
    });
    return { to, done };
  };

  /** 打ちかけを確定する。打ちかけが無ければ何もしない(Enter の後の blur で二重に通さない)。 */
  const commitDraft = (row: ParameterRow, field: ParameterFieldKind): void => {
    if (field === 'name') {
      commitNameDraft(row);
      return;
    }
    const current = draftOf(row, field);
    if (current === null) {
      return;
    }
    const text = current.text;
    const rejected = { name: row.name, field, text };
    const key = `parameter:${row.name}:${field}`;
    switch (field) {
      case 'source':
        /*
         * 式は**文字列のまま**入れる(FR-202)。読めない式でも断らず、値は前のまま
         * 据え置く。読めたかどうかは `applyParameters` が判断し、読めなければ
         * `analysis.failures` に理由が入って欄の下へ赤で出る(FR-207、NFR-RE-1)。
         */
        run(
          commitReplaceParameter(document, row.name, {
            value: {
              // 表示が inch なら、単位の無い入力を `(…)in` で包んで保存する。
              source: parameterExpression(row, text),
              value: row.value,
              display: String(row.value),
            },
          }),
          rejected,
          key,
        );
        return;
      case 'description':
        run(commitReplaceParameter(document, row.name, { description: text }), rejected, key);
        return;
    }
  };

  return { importCsv, exportCsv, setDraft, run, draftOf, isLengthRow, parameterExpression, commitNameDraft, commitDraft };
}

function parameterFieldRenderers(
  { analysis, lengthUnit, nonLengthVariables }: Pick<ReturnType<typeof useParameterPanelState>,
    'analysis' | 'lengthUnit' | 'nonLengthVariables'>,
  { draftOf, setDraft, commitDraft, isLengthRow, parameterExpression }: Pick<ReturnType<typeof parameterPanelActions>,
    'draftOf' | 'setDraft' | 'commitDraft' | 'isLengthRow' | 'parameterExpression'>,
) {
  /**
   * 式の欄の下に出す 1 行。断りが最優先、次に評価できなかった理由、最後に計算した値。
   * 打っている途中の式も 1 本だけなら軽いので、その場で評価して見せる(FR-202、FR-204)。
   */
  const sourceMessage = (row: ParameterRow): string => {
    const current = draftOf(row, 'source');
    if (current !== null && current.message !== null) {
      return current.message;
    }
    if (row.geometry?.pending) return t('mathGeometry.status.pending');
    // 値だけを表示の単位で出す。式そのものは書き換えない(FR-202)。
    const unit = isLengthRow(row) ? 'mm' : 'degree';
    if (current === null) {
      return (
        row.failureMessage ??
        `= ${fieldValueText(unit, { value: row.value, display: String(row.value) }, lengthUnit)}`
      );
    }
    const result = evaluateExpression(parameterExpression(row, current.text), {
      ...analysis,
      nonLengthVariables,
    });
    return result.ok
      ? `= ${fieldValueText(unit, result.value, lengthUnit)}`
      : expressionErrorMessage(result.error);
  };

  /** 名前・式・説明のどれか 1 欄。見出し・入力・下の 1 行の作りは `pcad-field` と同じ。 */
  const renderTextField = (
    row: ParameterRow,
    field: ParameterFieldKind,
    labelKey: MessageKey,
    stored: string,
    message: string,
    hasError: boolean,
  ): React.JSX.Element => {
    const current = draftOf(row, field);
    return (
      <div className={hasError ? 'pcad-field pcad-field--error' : 'pcad-field'}>
        <span className="pcad-field__label" title={t(labelKey)}>
          {t(labelKey)}
        </span>
        <input title={t(`controlGuide.parameter.${field}`)}
          className="pcad-field__input"
          type="text"
          inputMode="text"
          autoComplete="off"
          spellCheck={false}
          aria-label={`${t(labelKey)} ${row.name}`}
          aria-invalid={hasError}
          value={current === null ? stored : current.text}
          onChange={(event) => {
            setDraft({ name: row.name, field, text: event.target.value, message: null });
          }}
          onBlur={() => {
            commitDraft(row, field);
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) return;
            if (event.key === 'Enter') {
              event.preventDefault();
              commitDraft(row, field);
              return;
            }
            if (event.key === 'Escape') {
              // 打ちかけを捨てて保存済みの値へ戻す(NFR-UX-3)。
              event.preventDefault();
              setDraft(null);
            }
          }}
        />
        <span className="pcad-field__unit" />
        <p
          className={
            hasError ? 'pcad-field__message pcad-field__message--error' : 'pcad-field__message'
          }
        >
          {message}
        </p>
      </div>
    );
  };

  return { sourceMessage, renderTextField };
}

function parameterRowRenderer(
  { rowIdentity, document, usage, usageSites, usageOpenName, setUsageOpenName, rows, setMathTarget }: ReturnType<typeof useParameterPanelState>,
  { draftOf, run, commitNameDraft, parameterExpression }: ReturnType<typeof parameterPanelActions>,
  { renderTextField, sourceMessage }: ReturnType<typeof parameterFieldRenderers>,
) {
  /** 行そのものを差し替える操作(消す・動かす・単位を変える)の断り先。 */
  const rowRejection = (row: ParameterRow): Omit<ParameterDraft, 'message'> => ({
    name: row.name,
    field: 'name',
    text: row.name,
  });

  const renderRow = (row: ParameterRow, index: number): React.JSX.Element => {
    const nameDraft = draftOf(row, 'name');
    const descriptionDraft = draftOf(row, 'description');
    return (
      <li
        className={row.circular ? 'pcad-parameter pcad-parameter--circular' : 'pcad-parameter'}
        key={rowIdentity.current.token(document, row.name)}
      >
        <div className="pcad-parameter__head">
          <span className="pcad-parameter__marks">
            {row.geometry === undefined ? null : (
              <span className="pcad-parameter__mark"
                title={[t('mathGeometry.derivedTooltip'), ...row.geometry.definitionNames].join('\n')}>
                {t('mathGeometry.derived')}
              </span>
            )}
            {/* 使われていない名前は薄い印で示す(FR-207)。消してよいかの手掛かりになる。 */}
            {row.unused ? (
              <span
                className="pcad-parameter__mark pcad-parameter__mark--unused"
                title={t('parameterPanel.unusedTooltip')}
              >
                {t('parameterPanel.unused')}
              </span>
            ) : (
              <span className="pcad-parameter__mark" title={t('parameterPanel.usageTooltip')}>
                {`${String(usage.get(row.name) ?? 0)}${t('parameterPanel.usageSuffix')}`}
              </span>
            )}
            {/* 参照が循環している名前も画面上で示す(FR-207)。理由は表の頭の 1 文で出す。 */}
            {row.circular ? (
              <span
                className="pcad-parameter__mark pcad-parameter__mark--circular"
                title={t('parameterPanel.circularTooltip')}
              >
                {t('parameterPanel.circular')}
              </span>
            ) : null}
          </span>
          <span className="pcad-parameter__actions">
            <button
              type="button"
              className="pcad-button pcad-parameter__action"
              title={t('parameterPanel.moveUpTooltip')}
              aria-label={t('parameterPanel.moveUpTooltip')}
              disabled={index === 0}
              onClick={() => {
                run(commitReorderParameters(document, index, index - 1), rowRejection(row));
              }}
            >
              {t('parameterPanel.moveUpMark')}
            </button>
            <button
              type="button"
              className="pcad-button pcad-parameter__action"
              title={t('parameterPanel.moveDownTooltip')}
              aria-label={t('parameterPanel.moveDownTooltip')}
              disabled={index === rows.length - 1}
              onClick={() => {
                run(commitReorderParameters(document, index, index + 1), rowRejection(row));
              }}
            >
              {t('parameterPanel.moveDownMark')}
            </button>
            <button
              type="button"
              className="pcad-button pcad-parameter__action"
              title={t('parameterPanel.removeTooltip')}
              aria-label={t('parameterPanel.removeTooltip')}
              onClick={() => {
                // 参照が残っている名前は断られる(件数入りの文が名前の欄の下へ出る)。
                run(commitRemoveParameter(document, row.name), rowRejection(row));
              }}
            >
              {t('parameterPanel.removeMark')}
            </button>
          </span>
        </div>
        <button type="button" className="pcad-button" title={t('controlGuide.parameter.usageSites')}
          aria-expanded={usageOpenName === row.name}
          onClick={() => setUsageOpenName(usageOpenName === row.name ? null : row.name)}>
          {t('parameterPanel.usageSitesLabel')} {String(usageSites.get(row.name)?.length ?? 0)}
        </button>
        {usageOpenName === row.name ? (
          <div>
            <p>{t('parameterPanel.usageScopeNote')}</p>
            {(usageSites.get(row.name)?.length ?? 0) === 0 ? <p>{t('parameterPanel.noUsageSites')}</p> : (
              <ul>{usageSites.get(row.name)?.map((site, siteIndex) => (
                <li key={`${site.kind}:${site.sketchId ?? site.configurationId ?? ''}:${site.ownerId}:${siteIndex}`}>
                  {t(PARAMETER_USAGE_KIND_KEYS[site.kind])} — {site.kind === 'configuration'
                    ? `${site.configurationName ?? site.configurationId}: ${site.ownerName}`
                    : `${site.sketchId === undefined ? '' : `${site.sketchName ?? site.sketchId} (${site.sketchId}) / `}${site.ownerName} (${site.ownerId})`}
                </li>
              ))}</ul>
            )}
          </div>
        ) : null}

        {renderTextField(
          row,
          'name',
          'parameterPanel.nameLabel',
          row.name,
          nameDraft?.message ?? '',
          nameDraft?.message != null,
        )}

        {renderTextField(
          row,
          'source',
          'parameterPanel.sourceLabel',
          row.source,
          sourceMessage(row),
          row.circular || (!row.geometry?.pending && row.failureMessage !== null) || draftOf(row, 'source')?.message != null,
        )}
        <button title={t('controlGuide.parameter.math')} type="button" className="pcad-button" onMouseDown={event => event.preventDefault()}
          onClick={() => {
            /*
             * 名前欄が打ちかけのまま(Enter 未確定)だと、窓の showModal が焦点を奪って
             * blur を起こし、改名の途中で文書が差し替わって窓がすぐ閉じる(焦点移動の再現検証)。
             * 窓を開く前に名前の下書きを確定させ、改名が終わってから開く。
             */
             const openWith = (name: string, afterRename: boolean): void => {
               const latest = useAppStore.getState();
               if (latest.document.id !== document.id) return;
               if (!afterRename && latest.document !== document) return;
               const original = document.parameters.find(parameter => parameter.name === row.name);
               const parameter = latest.document.parameters.find(parameter => parameter.name === name
                 && (original?.mathId === undefined || parameter.mathId === original.mathId));
              if (parameter === undefined) return;
              const sourceDraft = draftOf(row, 'source');
              setMathTarget({ document: latest.document, documentVersion: latest.documentVersion,
                parameter: sourceDraft === null ? parameter : { ...parameter,
                  value: { source: parameterExpression(row, sourceDraft.text), value: row.value, display: String(row.value) } } });
            };
             const pendingName = commitNameDraft(row);
             if (pendingName === null) {
               openWith(row.name, false);
               return;
             }
             void pendingName.done.then(ok => { if (ok) openWith(pendingName.to, true); });
          }}>{t('math.open')}</button>

        <div className="pcad-choice pcad-parameter__units">
          <span className="pcad-choice__label">{t('parameterPanel.unitLabel')}</span>
          <div
            className="pcad-segmented pcad-choice__options"
            role="group"
            aria-label={t('parameterPanel.unitLabel')}
          >
            {PARAMETER_UNITS.map((unit) => (
              <button title={t('controlGuide.parameter.unit')}
                key={unit}
                type="button"
                className="pcad-button"
                aria-pressed={row.unit === unit}
                onClick={() => {
                  run(commitReplaceParameter(document, row.name, { unit }), rowRejection(row));
                }}
              >
                {t(PARAMETER_UNIT_KEYS[unit])}
              </button>
            ))}
          </div>
        </div>

        {renderTextField(
          row,
          'description',
          'parameterPanel.descriptionLabel',
          row.description,
          descriptionDraft?.message ?? '',
          descriptionDraft?.message != null,
        )}
      </li>
    );
  };
  return renderRow;
}

export function ParameterPanel(): React.JSX.Element {
  const state = useParameterPanelState();
  const actions = parameterPanelActions(state);
  const fields = parameterFieldRenderers(state, actions);
  const renderRow = parameterRowRenderer(state, actions, fields);
  const { document, documentVersion, analysis, renameBusy, pendingRename, searchRef, query, setQuery, filter, setFilter,
    rows, visibleRows, renderedRows, editingRow, csvBusy, csvOperation, pendingCsv, csvIssues, csvStatus, activeCsvPreview,
    setCsvPreview, setCsvStatus, setCsvIssues, mathTarget, setMathTarget } = state;
  const { importCsv, exportCsv, setDraft, run } = actions;

  return (
    <div className="pcad-section pcad-parameters">
      {renameBusy ? <p role="status">{t('math.rename.busy')}
        <button title={t('controlGuide.parameter.stopRename')} type="button" className="pcad-button" onClick={() => pendingRename.current?.abort()}>{t('math.cancel')}</button>
      </p> : null}
      <fieldset className="pcad-parameters__fields" disabled={renameBusy}>
       <ConfigurationPanel key={documentVersion} />
       <div className="pcad-field">
         <label className="pcad-field__label" htmlFor="parameter-search">{t('parameterPanel.searchLabel')}</label>
         <input id="parameter-search" ref={searchRef} className="pcad-field__input" type="search"
           title={t('controlGuide.parameter.search')}
           value={query} onChange={event => setQuery(event.target.value)} />
       </div>
       <div role="group" aria-label={t('parameterPanel.filterLabel')}>
         {(['all', 'unused', 'circular', 'referenced'] as const).map(choice => (
           <button key={choice} type="button" className="pcad-button" aria-pressed={filter === choice}
              title={t(PARAMETER_FILTER_HINT_KEYS[choice])}
              onClick={() => setFilter(choice)}>{t(PARAMETER_FILTER_KEYS[choice])}</button>
         ))}
       </div>
       <p role="status">{t('parameterPanel.resultCount')} {String(visibleRows.length)} / {String(rows.length)}</p>
      {/* 循環しているときの 1 文(FR-207、FR-504)。行の赤い印だけでは理由が分からない。 */}
      {analysis.circular.length === 0 ? null : (
        <p className="pcad-panel__error">{t('parameterPanel.circularNote')}</p>
      )}

      {rows.length === 0 ? (
        <div className="pcad-panel__empty">
          <p className="pcad-panel__empty-text">{t('parameterPanel.empty')}</p>
          <p className="pcad-panel__empty-text">{t('parameterPanel.emptyHint')}</p>
        </div>
      ) : renderedRows.length === 0 ? (
        <p className="pcad-panel__empty-text">{t('parameterPanel.noSearchResults')}</p>
      ) : (
        <>
        {editingRow === null ? null : <p>{t('parameterPanel.editingOutsideSearch')}</p>}
        <ol className="pcad-parameters__list">{renderedRows.map(row => renderRow(row,
          rows.findIndex(entry => entry.name === row.name)))}</ol>
        </>
      )}

      <div className="pcad-parameters__csv">
        <button type="button" className="pcad-button" disabled={csvBusy || renameBusy}
          title={t('controlGuide.parameter.csvImport')}
          onClick={() => { void importCsv(); }}>{t('parameter.csv.import')}</button>
        <button type="button" className="pcad-button" disabled={csvBusy || renameBusy}
          title={t('controlGuide.parameter.csvExport')}
          onClick={() => { void exportCsv(); }}>{t('parameter.csv.export')}</button>
        {csvBusy ? <p role="status">{t(csvOperation === 'export' ? 'parameter.csv.exportBusy' : 'parameter.csv.busy')}
          <button type="button" className="pcad-button" title={t('controlGuide.parameter.csvStop')}
            onClick={() => pendingCsv.current?.abort()}>
            {t('parameter.csv.cancel')}</button></p> : null}
        {csvIssues.length > 0 ? <ul role="alert">{csvIssues.map((message, index) =>
          <li key={index}>{message}</li>)}</ul> : null}
        {csvStatus === '' ? null : <p role="status">{csvStatus}</p>}
        {activeCsvPreview === null ? null : <section aria-label={t('parameter.csv.preview')}>
          <h3>{t('parameter.csv.preview')}</h3>
          <ul>{activeCsvPreview.changes.map(change => <li key={change.name}>
            <strong>{change.name}</strong> — {t(`parameter.csv.${change.kind}`)}
            {change.before === undefined ? null : <span> {change.before.expression} / {change.before.unit}
              {' / '}{change.before.description}
              {' → '}</span>}
            <span>{change.after.expression} / {change.after.unit} / {change.after.description}</span>
            {change.beforeMathId === undefined && change.afterMathId === undefined ? null :
              <span> {t('parameter.csv.mathId')}: {change.beforeMathId ?? ''} → {change.afterMathId ?? ''}</span>}
            {change.mathDefinitionChanged ? <span> {t('parameter.csv.mathChanged')}</span> : null}
            <span> ({t('parameterPanel.usageSitesLabel')} {String(change.usageSiteCount)})</span>
          </li>)}</ul>
          <button type="button" className="pcad-button" title={t('controlGuide.parameter.csvDiscard')}
            onClick={() => setCsvPreview(null)}>
            {t('parameter.csv.cancel')}</button>
          <button type="button" className="pcad-button pcad-button--action" title={t('controlGuide.parameter.csvApply')} onClick={() => {
            pendingRename.current?.abort();
            setMathTarget(null);
            setDraft(null);
            const latest = useAppStore.getState();
            const applied = applyParameterCsvPreview(activeCsvPreview,
              { document: latest.document, documentVersion: latest.documentVersion },
              candidate => useAppStore.getState().applyDocument(candidate));
            setCsvPreview(null);
            if (applied) setCsvStatus(t('parameter.csv.imported'));
            else setCsvIssues([t('parameter.csv.stale')]);
          }}>{t('parameter.csv.apply')}</button>
        </section>}
      </div>
      <div className="pcad-parameters__footer">
        <button
          type="button"
          className="pcad-button pcad-button--action"
          title={t('parameterPanel.addTooltip')}
          aria-label={t('parameterPanel.addTooltip')}
          onClick={() => {
            const next = parameterDraftFor(document);
            run(commitAddParameter(document, next), {
              name: next.name,
              field: 'name',
              text: next.name,
            });
          }}
        >
          {t('parameterPanel.addMark')}
        </button>
      </div>
      <UnresolvedMathPanel />
      </fieldset>
      {mathTarget === null ? null : <ParameterMathDialog target={mathTarget} onClose={() => setMathTarget(null)} />}
    </div>
  );
}
