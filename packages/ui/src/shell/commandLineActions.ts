import { expressionErrorMessage } from '../sketch/expressionErrorText.js';
import { createConfiguredNumericInput as createNumericInput } from '../settings/createConfiguredNumericInput.js';
/**
 * コマンドラインの欄が打った 1 行を、道具の切替・欄への流し込み・段の確定へつなぐ
 * (FR-208)。
 *
 * ここには **DOM にも React にも触れない**処理だけを置き、`CommandLine.tsx` は
 * 見た目とキーの詰め替えだけを受け持つ(
 * 「操作の判断は純関数へ切り出して Node で検査する」方針)。ストアを読み書きするものと、
 * 完全な純関数(履歴・候補・案内)を 1 つのファイルへまとめてある。
 *
 * **打った値の行き先は 3 つ**。
 *   ①スケッチの語 → 道具と 1 段目を選ぶ。立体の語 → ツールバーの命令を実行する。
 *   ②座標・名前付きの欄 → **いま開いているその場入力の欄へ流し込んでから**確定する。
 *   ③空の Enter → いまの欄の値(空欄は既定値)のまま確定する(NFR-UX-4)。
 *
 * 確定はどれも `commitToStore.ts` の `applyNumericTransition` を通る。ポップアップの
 * Enter とまったく同じ道筋なので、どちらから打っても結果が変わらない(NFR-UX-1)。
 */

import { isFreeWorkPlaneId, liveBodyIds, replaceSketch, type CoordinateInput } from '@pointercad/model';

import type { ToolbarCommandId } from '../commands/toolbarCommandCatalog.js';
import { executeToolbarCommand } from '../commands/toolbarCommandExecution.js';
import { failureMessage } from '../i18n/failureMessage.js';
import { t } from '../i18n/t.js';
import { applyNumericTransition, commitSketchStep, drawingPlane } from '../sketch/commitToStore.js';
import {
  CATALOG_COMMAND_WORDS,
  parseCommandLine,
  SOLID_COMMAND_WORDS,
  suggestCommands,
  type CommandLineContext,
  type CommandSelectTarget,
  type CommandToolId,
  type CommandWord,
} from '../sketch/commandLine.js';
import { parseCommandTable } from '../sketch/commandLineTable.js';
import {
  applyNumericInputKey,
  asksCoordinate,
  evaluateNumericInput,
  reduceNumericInput,
  SHAPE_TOOL_STEPS,
  type CoordinateMode,
  type NumericInputState,
  type NumericInputStep,
  type NumericInputToolId,
} from '../sketch/numericInput.js';
import { activePartDocument } from '../store/documentKind.js';
import { commitWorkingPartDocument } from '../store/partEditActions.js';
import { useAppStore } from '../store/useAppStore.js';

/** さかのぼれる履歴の件数。**保存しない**ので、閉じると消える。 */
const COMMAND_HISTORY_LIMIT = 20;

/** 候補として同時に見せる件数の上限。 */
export const COMMAND_SUGGESTION_LIMIT = 5;

/**
 * ビューポートの大きさがまだ分からないときに使う基準位置(画素)。
 * `Toolbar.tsx` の `FALLBACK_ANCHOR_PIXELS` と同じ値・同じ理由。
 */
const FALLBACK_ANCHOR_PIXELS = 160;

/**
 * コマンドラインから道具を打ったときに開く 1 段目。
 *
 * `null` は「道具に切り替えるだけで段は開かない」の意味。整形系(オフセット・ミラー・
 * 複写・配列・角の丸め/面取り)とトリム・延長は**先に対象を選ぶ**道具で、選択が無いまま
 * 段を開くと入れ場所の無い数値を聞くことになる(NFR-UX-5「実行してから失敗させない」)。
 * これらはコマンドラインでは道具の切替だけを行い、対象を選んでからツールバーの一覧で
 * 開いてもらう。
 *
 * 表は `Record<CommandToolId, …>` で持つので、`commandLine.ts` の `COMMAND_WORDS` へ
 * 道具を足したらここも足さないと型検査で落ちる(網羅が崩れない)。かき込む道具の 1 段目は
 * `SHAPE_TOOL_STEPS`(`numericInput.ts` が正本)を広げて使い、表を作り直さない。
 */
const COMMAND_FIRST_STEPS = {
  select: null,
  face: null,
  point: 'point',
  line: 'lineStart',
  arc: 'arcCenter',
  pointArray: 'pointArrayBase',
  ...SHAPE_TOOL_STEPS,
  offset: null,
  mirror: null,
  copy: null,
  linearArray: null,
  circularArray: null,
  sketchFillet: null,
  sketchChamfer: null,
  trim: null,
  extend: null,
} satisfies Record<CommandToolId, NumericInputStep | null>;

/**
 * 道具の語から 1 段目を引く。`COMMAND_WORDS` に無い道具(ソリッド等)は
 * `parseCommandLine` が返さないので、ここへは来ない(来ても段を開かないだけ)。
 */
function firstStepFor(tool: NumericInputToolId): NumericInputStep | null {
  const table: Readonly<Partial<Record<NumericInputToolId, NumericInputStep | null>>> =
    COMMAND_FIRST_STEPS;
  return table[tool] ?? null;
}

/** 打った 1 行を受け取れなかった理由(FR-204 と同じ流儀。帯へ出す)。 */
export interface CommandLineFailure {
  readonly message: string;
  /** 「もしかして」の候補。道具の名前の打ち間違いのときだけ入る。 */
  readonly suggestions: readonly string[];
}

/** 打った 1 行がどう扱われたか。画面(`CommandLine.tsx`)と検査が見る。 */
export type CommandLineSubmission =
  /** 道具を切り替えた。段が開いたかどうかは `openedStep` で分かる。 */
  | { readonly kind: 'tool'; readonly tool: NumericInputToolId; readonly openedStep: boolean }
  /** いま開いている段を確定した(欄への流し込みを含む)。 */
  | { readonly kind: 'committed' }
  /** 選びの語(M06-2)で立体を選んだ。`count` は選んだ立体の数(解除は 0)。 */
  | { readonly kind: 'selected'; readonly count: number }
  | ({ readonly kind: 'error' } & CommandLineFailure);

function failed(message: string, suggestions: readonly string[] = []): Extract<CommandLineSubmission, { kind: 'error' }> {
  return { kind: 'error', message, suggestions };
}

// ---------------------------------------------------------------------------
// 履歴(純関数。保存しない)
// ---------------------------------------------------------------------------

/**
 * 打った 1 行を履歴の先頭へ積む。新しいものが添字 0 で、`↑` は 0 から順にさかのぼる。
 * 空行は積まない。直前とまったく同じ語は積み直さない(同じ語で埋め尽くさないため)。
 */
export function pushCommandHistory(
  history: readonly string[],
  text: string,
): readonly string[] {
  const trimmed = text.trim();
  if (trimmed === '' || history[0] === trimmed) {
    return history;
  }
  return [trimmed, ...history].slice(0, COMMAND_HISTORY_LIMIT);
}

/**
 * 履歴をたどった先の欄の中身と、たどっている位置。
 * `index` が -1 のときは「履歴に入っていない(いま打っている行)」を表す。
 */
export interface CommandHistoryStep {
  readonly index: number;
  readonly text: string;
}

/**
 * `↑`(`backwards` が true)`↓` で履歴を 1 件たどる。
 * 端では止まる(回り込まない)。いちばん新しいところから `↓` を押すと欄が空になる。
 */
export function stepCommandHistory(
  history: readonly string[],
  index: number,
  backwards: boolean,
): CommandHistoryStep {
  const next = backwards ? index + 1 : index - 1;
  if (next < 0) {
    return { index: -1, text: '' };
  }
  if (next >= history.length) {
    return { index, text: history[index] ?? '' };
  }
  return { index: next, text: history[next] };
}

// ---------------------------------------------------------------------------
// 候補と、次に打つものの案内(純関数)
// ---------------------------------------------------------------------------

/**
 * 打ちかけの語に前方一致する道具(最大 5 件)。
 * 座標や名前付きの欄(`10,20` / `r=5`)を打ち始めたら候補は出さない(道具ではないため)。
 */
export function commandSuggestions(input: string): ReturnType<typeof suggestCommands> {
  const trimmed = input.trim();
  if (trimmed === '' || trimmed.includes('=') || trimmed.includes(',')) {
    return [];
  }
  return suggestCommands(trimmed, COMMAND_SUGGESTION_LIMIT);
}

/**
 * 候補を採った(`Tab`)ときに欄へ入れる語。
 *
 * **打ちかけの語と同じ書き方の語を優先する。** 「circ」まで打った人に「円」を入れると、
 * 打っていたものが消えて別の字に入れ替わったように見えるため(NFR-UX-1)。前方一致する
 * 語が無いとき(候補の一覧から直に選んだとき)は、いちばん短い語(短縮)を採る。
 */
export function acceptedWordOf(word: Pick<CommandWord, 'words'>, input = ''): string {
  const typed = input.trim().toLowerCase();
  const matched =
    typed === '' ? undefined : word.words.find((entry) => entry.toLowerCase().startsWith(typed));
  return (
    matched ??
    word.words.reduce((shortest, entry) => (entry.length < shortest.length ? entry : shortest))
  );
}

/**
 * 次に打つものの案内。**いま開いている段の欄名をそのまま出す**ので、
 * 同じ文言を 2 か所に書かない(`numericInput.ts` の `labelKey` が正本)。
 * 段が開いていなければ null(そのときは道具の名前を打つ番なので、候補が案内になる)。
 */
export function nextFieldLabels(state: NumericInputState | null): readonly string[] {
  if (state === null) {
    return [];
  }
  return state.fields.map((field) => t(field.labelKey));
}

// ---------------------------------------------------------------------------
// ストアから読む手掛かり
// ---------------------------------------------------------------------------

/**
 * 打った文字列を解くのに要る手掛かりを、いまのストアから作る(`context`)。
 *
 * `variables`(パラメータ表、FR-207)はストアの控え `parameterAnalysis.variables` を
 * そのまま渡す。**その場入力のポップアップ
 * (`NumericInputPopover.tsx`)とプロパティの欄(`PropertyPanel.tsx`)へ渡すのも同じ表**で、
 * 出どころはストアの 1 か所だけにしてある。片方だけに渡すと、同じ式がどちらから打つかで
 * 通ったり通らなかったりする。
 */
export function commandLineContext(): CommandLineContext {
  const store = useAppStore.getState();
  return {
    // 3D スケッチ(作図面なし、FR-330)では作図面が無いので null を渡す。
    // `commandLine.ts` はこれを見て、極座標を断り、座標を 3 つ受け取る。
    plane: isFreeWorkPlaneId(store.workPlaneId) ? null : store.workPlane,
    ...store.parameterAnalysis,
    hasPrevious: hasPreviousPoint(),
  };
}

/**
 * `@` で書けるだけの「直前の点」があるか(FR-302)。
 *
 * 基準になり得るものを 3 つとも見る。①線分の始点のように**まだ履歴に無い取りかけ**
 * (`pendingStart`)、②新しい図形が置きかけている点(`shapeDraft.points`)、
 * ③すでに履歴にある要素(点・線分・円弧)。実際にどれを基準にするかは
 * `resolveCoordinate`(model)が決めるので、ここでは「どれか 1 つでもあるか」だけを見る。
 */
function hasPreviousPoint(): boolean {
  const store = useAppStore.getState();
  if (store.pendingStart !== null || store.shapeDraft.points.length > 0) {
    return true;
  }
  const resolved = store.resolvedSketch;
  return resolved.points.length > 0 || resolved.segments.length > 0 || resolved.arcs.length > 0;
}

/**
 * コマンドラインから段を開くときの基準位置(画素)。どこもクリックしていないので
 * ビューポートのほぼ中央にする(`Toolbar.tsx` の `viewportCenterAnchor` と同じ考え)。
 */
function commandLineAnchor(): readonly [number, number] {
  const [width, height] = useAppStore.getState().viewportSize;
  if (width <= 0 || height <= 0) {
    return [FALLBACK_ANCHOR_PIXELS, FALLBACK_ANCHOR_PIXELS];
  }
  return [Math.round(width / 2), Math.round(height / 2)];
}

// ---------------------------------------------------------------------------
// 欄への流し込み
// ---------------------------------------------------------------------------

/** 座標の指定 1 つを、欄 3 つぶんの式の文字列へ開く。並びは欄の並びと同じ。 */
function coordinateSources(value: CoordinateInput): readonly string[] {
  switch (value.mode) {
    case 'absolute':
      return [value.x.source, value.y.source, value.z.source];
    case 'relative':
      return [value.dx.source, value.dy.source, value.dz.source];
    case 'polar':
      return [value.distance.source, value.azimuth.source, value.elevation.source];
  }
}

/** 座標の指定の「位置の決め方」。欄の並びを合わせるのに使う。 */
function modeOf(value: CoordinateInput): CoordinateMode {
  return value.mode;
}

/**
 * 打った座標を、いま開いている段の欄へ流し込む(
 * 「打った値をポップオーバーの欄へ映すのを忘れない」)。
 * 流し込めないときは断りの文言を返す。
 */
function fillCoordinate(
  state: NumericInputState,
  value: CoordinateInput,
): NumericInputState | string {
  if (!asksCoordinate(state.step)) {
    return t('commandLine.error.notCoordinateStep');
  }
  // 指定の仕方(絶対 / ずれ / 角度と距離)を先に合わせる。合わせると欄が既定値へ戻るので、
  // 値を入れるのはそのあと(`reduceNumericInput` の setMode の約束)。
  let next = reduceNumericInput(state, { type: 'setMode', mode: modeOf(value) });
  coordinateSources(value).forEach((source, index) => {
    next = reduceNumericInput(next, { type: 'edit', index, source });
  });
  return next;
}

/** 打った `r=5` のような値を、名前で欄を探して流し込む。無い名前なら断りの文言を返す。 */
function fillField(
  state: NumericInputState,
  fieldKey: string,
  source: string,
): NumericInputState | string {
  const index = state.fields.findIndex((field) => field.key.toLowerCase() === fieldKey);
  if (index === -1) {
    return t('commandLine.error.noSuchField');
  }
  return reduceNumericInput(state, { type: 'edit', index, source });
}

// ---------------------------------------------------------------------------
// 3 つの行き先
// ---------------------------------------------------------------------------

/** ①道具の語。道具を切り替え、その道具の 1 段目が決まっていれば開く。 */
function activateCommandTool(tool: NumericInputToolId): CommandLineSubmission {
  const store = useAppStore.getState();
  // 道具を変えるとその場入力は閉じる(`setActiveTool`)ので、開き直すのはこの後。
  store.setActiveTool(tool);
  const step = firstStepFor(tool);
  if (step === null) {
    return { kind: 'tool', tool, openedStep: false };
  }
  store.openNumericInput(createNumericInput(tool, step), commandLineAnchor());
  return { kind: 'tool', tool, openedStep: true };
}

/** 立体の道具は、対象の選び方・段・帯の理由までツールバーの実行結果を使う。 */
function submitSolidCommand(commandId: ToolbarCommandId, input: string): CommandLineSubmission {
  // ツールバーと同じく、帯の先頭に残ったファイルの知らせを片づけて今回の理由を見せる。
  const store = useAppStore.getState();
  if (store.fileMessage !== null) store.setFileMessage(null);
  const result = executeToolbarCommand(commandId);
  if (!result.ready) {
    const reason = t(result.reasonKey ?? 'command.unavailable.action');
    if (result.feedback === 'handled') {
      return failed(reason);
    }
    const entry = [...SOLID_COMMAND_WORDS, ...CATALOG_COMMAND_WORDS].find(word => word.commandId === commandId);
    const name = entry === undefined ? input.trim() : t(entry.labelKey);
    return failed(t('commandLine.error.commandUnavailable').replace('{tool}', name).replace('{reason}', reason));
  }
  const { activeTool, numericInput } = useAppStore.getState();
  return { kind: 'tool', tool: activeTool, openedStep: numericInput !== null };
}

/**
 * 選びの語(M06-2)。直前は文書の立体の並びで最も後の生きている立体(消費・抑制されていない物。和・差の対象と同じ数え方)、
 * 全部は生きている立体の全部を選ぶ。選ぶ種類を立体にしてから選ぶ(種類を変えると選択が空になるため、この順)。
 * 解除は立体が無くても通る。部品でない時と、選べる立体が無い時は断り、選択を変えない。
 */
function submitSelect(target: CommandSelectTarget): CommandLineSubmission {
  const store = useAppStore.getState();
  if (target === 'none') {
    store.setSelection([]);
    return { kind: 'selected', count: 0 };
  }
  const part = activePartDocument(store);
  const live = part === null ? [] : liveBodyIds(part);
  const ids = target === 'all' ? live : live.slice(-1);
  if (ids.length === 0) return failed(t('commandLine.error.noSolid'));
  store.setSelectionKind('body');
  store.setSelection(ids);
  return { kind: 'selected', count: ids.length };
}

/**
 * ②③いま開いている段を確定する。`filled` は欄へ流し込んだあとの姿(空の Enter なら
 * いまの姿そのまま)。断られた理由は帯に出るので、ここでは断りかどうかだけを返す。
 */
function commitStep(filled: NumericInputState): CommandLineSubmission {
  // 確定にも変数表を渡す(FR-207)。渡さないと `板厚 * 2` を打ち込めても
  // Enter で断られ、欄と決定で食い違う。
  const store = useAppStore.getState();
  const variables = store.parameterAnalysis.variables;
  // 表示の単位も一緒に渡す(FR-811)。渡さないと、その場入力では inch で
  // 受けた `10*2` が、コマンドラインからの Enter では mm になって値が食い違う。
  const display = {
    lengthUnit: store.displaySettings.lengthUnit,
    nonLengthVariables: store.nonLengthVariables,
    exactVariables: store.parameterAnalysis.exactVariables,
  };
  const transition = applyNumericInputKey(filled, 'Enter', { variables, ...display });
  applyNumericTransition(transition);
  if (transition.kind !== 'blocked') {
    return { kind: 'committed' };
  }
  // 値そのものが読めない・範囲外(NFR-UX-5)。最初に間違っている欄の理由をそのまま返す。
  const evaluation = evaluateNumericInput(filled, variables, display);
  const first = evaluation.results[evaluation.firstErrorIndex];
  if (first?.error != null) return failed(expressionErrorMessage(first.error));
  return failed(evaluation.carriedErrorText === undefined ? t('commandLine.error.tooFewValues')
    : failureMessage(evaluation.carriedErrorText));
}

// ---------------------------------------------------------------------------
// 入口
// ---------------------------------------------------------------------------

/**
 * コマンドラインの 1 行を実行する(FR-208)。画面はこの関数だけを呼ぶ。
 *
 * 断ったときも履歴も選択も変えない(FR-504、NFR-UX-5)。理由は返り値で渡し、
 * 帯へ出すのは呼び出し側(`CommandLine.tsx` がストアへ入れ、`statusText.ts` が並べる)。
 */
export function submitCommandLine(text: string): CommandLineSubmission {
  const outcome = parseCommandLine(text, commandLineContext());
  switch (outcome.kind) {
    case 'error':
      return failed(outcome.expressionError === undefined ? outcome.message : expressionErrorMessage(outcome.expressionError), outcome.suggestions);
    case 'tool':
      return activateCommandTool(outcome.tool);
    case 'command':
      return submitSolidCommand(outcome.commandId, text);
    case 'select':
      return submitSelect(outcome.target);
    case 'commit': {
      const state = useAppStore.getState().numericInput;
      if (state === null) {
        return failed(t('commandLine.error.noOpenStep'));
      }
      return commitStep(state);
    }
    case 'coordinate': {
      const state = useAppStore.getState().numericInput;
      if (state === null) {
        return failed(t('commandLine.error.noOpenStep'));
      }
      const filled = fillCoordinate(state, outcome.value);
      return typeof filled === 'string' ? failed(filled) : commitStep(filled);
    }
    case 'field': {
      const state = useAppStore.getState().numericInput;
      if (state === null) {
        return failed(t('commandLine.error.noOpenStep'));
      }
      const filled = fillField(state, outcome.fieldKey, outcome.source);
      return typeof filled === 'string' ? failed(filled) : commitStep(filled);
    }
  }
}

type TableSubmission =
  | { readonly kind: 'created'; readonly count: number }
  | { readonly kind: 'pending' }
  | Extract<CommandLineSubmission, { kind: 'error' }>;

function tableRowFailure(row: number, reason: string): Extract<TableSubmission, { kind: 'error' }> {
  return failed(t('commandLine.error.tableRow').replace('{row}', String(row)).replace('{reason}', () => reason));
}

function tableCommit(
  input: NumericInputState,
  coordinate: CoordinateInput,
  store: ReturnType<typeof useAppStore.getState>,
) {
  const filled = fillCoordinate(input, coordinate);
  if (typeof filled === 'string') return filled;
  const transition = applyNumericInputKey(filled, 'Enter', {
    ...store.parameterAnalysis,
    nonLengthVariables: store.nonLengthVariables,
    lengthUnit: store.displaySettings.lengthUnit,
  });
  if (transition.kind === 'committed') return transition.commit;
  if (transition.kind === 'blocked') {
    const { firstErrorIndex, results, carriedErrorText } = transition.evaluation;
    const error = results[firstErrorIndex]?.error;
    if (error != null) return expressionErrorMessage(error);
    return carriedErrorText === undefined ? t('commandLine.error.tooFewValues') : failureMessage(carriedErrorText);
  }
  return t('commandLine.error.notCoordinateStep');
}

export function submitCommandTable(text: string, owner?: {
  readonly isCurrent: () => boolean;
  readonly onCreated: (count: number) => void;
}): TableSubmission {
  const store = useAppStore.getState();
  const part = activePartDocument(store);
  const tool = store.activeTool === 'select' ? 'point' : store.activeTool;
  if (part === null || (tool !== 'point' && tool !== 'line')) return failed(t('commandLine.error.tableNeedsTool'));

  const start = createNumericInput(tool, tool === 'point' ? 'point' : 'lineStart', 'absolute');
  const end = store.numericInput?.step === 'lineEnd'
    ? store.numericInput : createNumericInput('line', 'lineEnd', 'absolute');
  const plane = drawingPlane();
  let document = store.sketch;
  let pendingStart: CoordinateInput | null = null;
  let count = 0;
  let lastRow = 1;
  for (const row of parseCommandTable(text, commandLineContext())) {
    if ('reason' in row) return tableRowFailure(row.row, row.reason);
    const input = tool === 'line' && pendingStart !== null ? end : start;
    const commit = tableCommit(input, row.coordinate, store);
    if (typeof commit === 'string') return tableRowFailure(row.row, commit);
    const step = commitSketchStep(commit, {
      document, plane, planeId: store.workPlaneId, chaining: true, pendingStart,
    }, store.workPlane);
    if (step.kind === 'splitError') return tableRowFailure(row.row, t(step.key));
    if (step.kind === 'mathError') return tableRowFailure(row.row, step.message);
    if (step.outcome.rejection !== null) return tableRowFailure(row.row, step.outcome.rejection);
    if (step.outcome.document !== document) count += 1;
    document = step.outcome.document;
    pendingStart = step.outcome.pendingStart;
    lastRow = row.row;
  }
  if (count === 0) return tableRowFailure(lastRow, t('commandLine.error.tooFewValues'));
  const applied = commitWorkingPartDocument(store, replaceSketch(part, document), current => {
    current.setPendingStart(null);
    current.setInferredConstraints(null);
    current.closeNumericInput();
    owner?.onCreated(count);
  }, owner?.isCurrent);
  return applied === true ? { kind: 'created', count } : { kind: 'pending' };
}
