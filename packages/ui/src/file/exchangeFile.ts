/**
 * 書き出しと読み込みの手続き
 * (FR-802、FR-803、FR-813)。
 *
 * 対応要件: FR-802(読み込み)、FR-803(書き出し)、FR-804(名前と色)、FR-811(単位)、
 * FR-813(DXF)、FR-427(選んだ立体だけ)、NFR-UX-4(Enter 連打で意味のある結果)、
 * NFR-UX-5(できないことは押す前に断る)、NFR-RE-1(止めずに警告する)。
 *
 * **ここには画面も store も入らない。** `partFile.ts` と同じ流儀で、外の世界へ
 * 触れる口(ファイルの出し入れ・幾何カーネル・単位の問い合わせ)を引数で受け、
 * 判断はすべて純関数にしてある。画面(パネル)は下の `exportPanelShape` が返した
 * 見せ方のとおりに欄を並べ、`exportRefusalKey` が返した断りを**押す前に**赤で出す。
 *
 * **store を輸入しない**(`partFile.ts` → store → `partFile.ts` の輪と同じものを作らない)。
 * 呼び出し側が今の文書・立体・選択を引数で渡す。
 */

import { mayStartExportSave, saveExportFile, type ExportSaveControl } from './saveExportFile.js';
import type { ExportHandoff } from './openWith.js';
import {
  dxfFlattenedCurveMessage,
  parseDxfTags,
  readThreeMf,
  readDxf,
  admitThreeMf,
  THREE_MF_EXPORT_TIME_LIMIT_MS,
  ThreeMfExportLimitError,
  writeDxfDocument,
  type DxfEntity,
  type DxfWriteResult,
  type ImportedMeshBytes,
} from '@pointercad/io';
import {
  appendFeature,
  appendSolid,
  assignBodyAppearance,
  DEFAULT_APPEARANCE,
  carriesColor,
  dxfSketchNoticeText,
  dxfToSketch,
  nextSolidId,
  nextSolidName,
  selectExportBodies,
  sketchToDxf,
  usesTriangles,
  type ExportColor,
  type ExportFaceRange,
  type ExportFormat,
  type ExportNoticeKey,
  type ExportRequest,
  type ExportSelection,
  type FileKind,
  type ImportedBrepInspection,
  type ImportedMeshFeature,
  type ImportedSolidFeature,
  type ImportedSource,
  type ImportedSourceFormat,
  type LengthUnit,
  type PartDocument,
  type SketchDocument,
  type SketchToDxfInput,
  type SolidBody,
  type WorkPlane,
} from '@pointercad/model';

import { failureMessage } from '../i18n/failureMessage.js';
import { t, type MessageKey } from '../i18n/t.js';
import { thrownFailureMessage } from '../i18n/thrownFailureMessage.js';
import { dxfFailureMessage, ExchangeExportError, ExchangeImportError, shapeExportFailureMessage, shapeImportFailureMessage, sketchDxfRefusalMessage, threeMfFailureMessage, threeMfImportFailureMessage } from './exchangeFailureMessage.js';
import { hasSaveRecoveryCopy } from './saveFailure.js';
import type { ThreeMfWorkControl } from './pcadSaveWorker.js';
import {
  openFileThrough,
  type FileGateway,
  type PickedTypedFile,
} from './fileGateway.js';

// ---------------------------------------------------------------------------
// 形式の対応表(FR-802、FR-803)
// ---------------------------------------------------------------------------

/**
 * 書き出しの画面に並べる 5 形式(FR-803)。**並びは画面に出る順**で、
 * 一覧そのものの正本は model の `EXPORT_FORMATS`(こちらは並べ替えた写しではなく、
 * 画面が「STEP → STL → 3MF → OBJ → glTF」の順で見せるという決めだけを持つ)。
 */
const EXPORT_FORMAT_ORDER: readonly ExportFormat[] = ['step', 'iges', 'stl', '3mf', 'obj', 'glb'];

/**
 * 書き出しのパネルで選べる形式(FR-803、FR-813)。
 *
 * **立体の 5 形式と DXF は同じ一覧の中にあるが、書き出すものが違う。** 前の 5 つは
 * 文書の中の立体を書き出し、`dxf` は**いま編集しているスケッチの平らな線**を書き出す
 * (立体は 1 つも見ない)。だから依頼の形も流れも別で、model の `ExportFormat` には
 * `dxf` を入れない(あちらは「立体を書き出せる形式」の正本)。
 *
 * 一覧を 1 つにしたのは利用者から見た操作を割らないため(NFR-UX-1)。「書き出す」は
 * 1 つの入口で、そこで何を渡したいかを形式として選ぶ。
 */
export type ExportPanelFormat = ExportFormat | 'dxf';

/** 書き出しの画面に並べる 6 形式。**並びは画面に出る順**で、DXF が 6 つ目。 */
export const EXPORT_PANEL_FORMAT_ORDER: readonly ExportPanelFormat[] = [
  ...EXPORT_FORMAT_ORDER,
  'dxf',
];

/**
 * 読み込みの画面で選べる 6 形式(FR-802、FR-809、FR-813)。
 *
 * **並びが書き出しと違う**のは、読み込みが「よく使う順」で、書き出しが `EXPORT_FORMATS`
 * の順をそのまま使っているため。DXF はどちらも一覧の最後で、読み書きとも平らな
 * スケッチの線として出入りする(立体にはならない)。
 */
/** DWGは変換案内を表示する種類。ネイティブ読込には渡さない。 */
export type ImportFileKind = Exclude<FileKind, 'pcad' | 'pcadt' | 'pcadscript' | 'pcadinput'>;
export const IMPORT_FILE_KINDS: readonly ImportFileKind[] = ['step', 'iges', 'stl', 'obj', '3mf', 'glb', 'dxf', 'dwg'];
function readableKinds(igesAvailable: boolean): readonly ImportFileKind[] {
  return IMPORT_FILE_KINDS.filter(kind => kind !== 'dwg' && (kind !== 'iges' || igesAvailable));
}

/**
 * カーネルへ渡す書き出しの形式(`KernelApi.exportShapes` の `format`)。
 *
 * **3MF だけ `'mesh'` になる**。3MF の ZIP と XML を組むのは `packages/io` で、
 * カーネルは三角形までを返す。glTF はカーネルの言葉では `'gltf'`(ファイルの種類としては
 * `.glb` なので `FileKind` は `'glb'`)。
 */
export type ExchangeKernelExportFormat = 'step' | 'iges' | 'stl' | 'obj' | 'gltf' | 'mesh';

/** 書き出しの形式 → カーネルの言葉(網羅 `switch`。形式が増えたら型検査が落ちる)。 */
export function kernelExportFormatOf(format: ExportFormat): ExchangeKernelExportFormat {
  switch (format) {
    case 'step':
    case 'iges':
      return format;
    case 'stl':
      return 'stl';
    case 'obj':
      return 'obj';
    case 'glb':
      return 'gltf';
    case '3mf':
      return 'mesh';
  }
}

/**
 * 読み込んだファイルの種類 → 文書に残す形式(`ImportedSource.format`)。
 *
 * 読み込めない種類(`.pcad` / ひな形 / DXF)は `null`。`.pcad` は「開く」の経路、
 * DXF はスケッチになる別の経路で、どちらも読み込んだ形のベースボディにはならない。
 */
export function importedSourceFormatOf(kind: FileKind): ImportedSourceFormat | null {
  switch (kind) {
    case 'step':
    case 'iges':
      return kind;
    case 'stl':
      return 'stl';
    case 'obj':
      return 'obj';
    case 'glb':
      return 'gltf';
    case '3mf':
      return '3mf';
    case 'pcad':
    case 'pcadt':
    case 'pcadscript':
    case 'pcadinput':
    case 'dxf':
    case 'dwg':
      return null;
  }
}

// ---------------------------------------------------------------------------
// 書き出しのパネルの見せ方
// ---------------------------------------------------------------------------

/**
 * 形式を選んだときに、パネルのどの欄を出すか。
 *
 * **形式ごとの `if` を画面へ散らさない。** 欄の出し入れを 1 つの純関数にまとめておくと、
 * 検査で「STL のときだけ文字で書く欄が出る」を直接固定でき、形式が増えたときに
 * 直す場所が 1 か所で済む。
 */
export interface ExportPanelShape {
  /** なめらかさの 3 択を出すか(三角形を使う形式だけ。STL / 3MF / OBJ / glTF)。 */
  readonly showsQuality: boolean;
  /** 文字で書く(ASCII)の切替を出すか(**STL だけ**)。 */
  readonly showsAscii: boolean;
  /** 色を書き出すかの切替を出すか(色を持てる形式だけ。STEP / OBJ / glTF / 3MF)。 */
  readonly showsColor: boolean;
  /** 「STL には色が付きません」の 1 行を出すか。 */
  readonly showsNoColorNotice: boolean;
  /**
   * 立体の「対象」の 2 択(すべての立体 / 選んだ立体)を出すか(FR-427)。
   * **DXF では出さない**——書き出すのは立体ではなくスケッチの線なので、選びようがない。
   */
  readonly showsBodyScope: boolean;
  /**
   * 「対象」に「いま編集しているスケッチ」の 1 行を出すか。
   * 上の 2 択とは**いつも入れ替わり**に出る(「対象」の欄そのものは必ず 1 つある)。
   */
  readonly showsSketchTarget: boolean;
  /** 単位の案内の文言(glTF だけメートル)。 */
  readonly unitNoticeKey: MessageKey;
}

/** その形式を書き出すときの単位の案内。**glTF だけメートル**で書く。 */
export function unitNoticeKeyOf(format: ExportPanelFormat): MessageKey {
  return format === 'glb' ? 'exchange.unitNoticeMeter' : 'exchange.unitNoticeMillimeter';
}

/**
 * 形式を選んだときのパネルの見せ方。
 *
 * **DXF は立体の欄をどれも出さない。** なめらかさ(三角形の細かさ)も、文字で書くかも、
 * 色も、DXF に書き出す平らな線には関わらない。「STL には色が付きません」の 1 行も
 * 出さない——あれは**立体の色を渡せない形式**への断りなので、線しか書かない DXF で
 * 出すと、色が付くはずだったものが落ちたように読めてしまう。
 */
export function exportPanelShape(format: ExportPanelFormat): ExportPanelShape {
  if (format === 'dxf') {
    return {
      showsQuality: false,
      showsAscii: false,
      showsColor: false,
      showsNoColorNotice: false,
      showsBodyScope: false,
      showsSketchTarget: true,
      unitNoticeKey: unitNoticeKeyOf(format),
    };
  }
  const triangles = usesTriangles(format);
  const colors = carriesColor(format);
  return {
    showsQuality: triangles,
    showsAscii: format === 'stl',
    showsColor: colors,
    // 色を持てない形式は STL だけなので、この 1 行と上の切替はいつも入れ替わりに出る。
    showsNoColorNotice: !colors,
    showsBodyScope: true,
    showsSketchTarget: false,
    unitNoticeKey: unitNoticeKeyOf(format),
  };
}

/**
 * 書き出しの断りと警告の文言のキー。**`ExportNoticeKey` と 1 対 1**で、
 * model が理由を増やしたら `Record` の網羅で型検査が落ちる。
 */
const EXPORT_NOTICE_KEYS: Readonly<Record<ExportNoticeKey, MessageKey>> = {
  nothingToExport: 'exchangeError.nothingToExport',
  shellNotSupported: 'exchangeError.shellNotSupported',
  meshNotSupported: 'exchangeError.meshNotSupported',
  colorNotSupported: 'exchangeError.colorNotSupported',
  qualityIgnored: 'exchangeError.qualityIgnored',
};

/** 断り・警告のキーを画面の文言のキーへ直す。 */
export function exportNoticeMessageKey(notice: ExportNoticeKey, format?: ExportFormat): MessageKey {
  if (notice === 'meshNotSupported' && format === 'iges') return 'exchangeError.igesMeshNotSupported';
  return EXPORT_NOTICE_KEYS[notice];
}

/**
 * **画面に出していない欄についての警告を落とす**。
 *
 * model の `selectExportBodies` は依頼の欄をそのまま見て警告を付ける——STEP は三角形を
 * 使わないので必ず `qualityIgnored`、STL は色を持てないので `withColors` が真なら
 * `colorNotSupported` になる。ところが**パネルはその 2 つの欄をその形式では出していない**
 * (`exportPanelShape` の `showsQuality` / `showsColor`)。出していない欄について
 * 「その指定は効きません」と言われても利用者には直しようがなく、**成功のたびに
 * 何かを間違えたように見える**(実測)。
 *
 * **model の判定と既存の期待値は変えない。** どの欄を出すかは画面の決め事なので、
 * 落とすのもこの層で行う(`exportPanelShape` と同じ 1 か所を見るので、欄を出すように
 * 変えれば警告も自然に戻る)。**弾いた立体の警告(`shellNotSupported` /
 * `meshNotSupported`)は落とさない**——あれは利用者が選んだものについての知らせで、
 * 直しようがある(選び直す)。
 */
export function visibleExportWarnings(
  format: ExportFormat,
  warnings: readonly ExportNoticeKey[],
): readonly ExportNoticeKey[] {
  const shape = exportPanelShape(format);
  return warnings.filter((warning) => {
    if (warning === 'qualityIgnored') {
      return shape.showsQuality;
    }
    if (warning === 'colorNotSupported') {
      return shape.showsColor;
    }
    return true;
  });
}

/**
 * **押す前の断り**(NFR-UX-5)。書き出せないときだけ文言のキーを返し、書き出せるなら `null`。
 *
 * パネルは戻り値が `null` でない間、赤い 1 行を出して「書き出す」を押せなくする。
 * 「面だけの立体を含めて STL」「書き出せる立体が 0 個」の 2 つはここで断る。
 * 判断そのものは model の `selectExportBodies` が持っていて、ここは文言へ直すだけ。
 */
export function exportRefusalKey(
  bodies: readonly SolidBody[],
  request: ExportRequest,
): MessageKey | null {
  const outcome = selectExportBodies(bodies, request);
  return outcome.ok ? null : exportNoticeMessageKey(outcome.reason, request.format);
}

/**
 * 「面積が 0 の三角形を n 枚除きました。」の 1 行(`droppedTriangleCount`)。
 *
 * **文言そのものは `ja.json` の 1 件**で、ここは数を埋めるだけにする(NFR-MA-5)。
 * 1 枚も落ちていなければ `null`(何も出さない)。
 */
export function droppedTriangleNotice(template: string, droppedTriangleCount: number): string | null {
  return droppedTriangleCount > 0
    ? template.split('{count}').join(String(droppedTriangleCount))
    : null;
}

// ---------------------------------------------------------------------------
// ファイル名
// ---------------------------------------------------------------------------

/**
 * 書き出しのファイル名の基(拡張子なし)。**カーネルが `.obj` と `.mtl` に同じ基を使う**ので、
 * 呼び出し側が 2 つの名前を組み立てずに済む。
 *
 * 名前が空・拡張子だけのときは `model`(カーネル側の既定と同じ)にする。
 */
const DEFAULT_EXPORT_BASE_NAME = 'model';

/** ファイル名から拡張子を落とす。拡張子が無ければそのまま。 */
export function exportBaseNameOf(fileName: string | null): string {
  const trimmed = (fileName ?? '').trim();
  const dot = trimmed.lastIndexOf('.');
  const base = dot > 0 ? trimmed.slice(0, dot) : trimmed;
  return base.length === 0 ? DEFAULT_EXPORT_BASE_NAME : base;
}

// ---------------------------------------------------------------------------
// 幾何カーネルの口(検査では偽物を差し込む)
// ---------------------------------------------------------------------------

/**
 * 三角形の細かさの対。三角形を使わない形式では `null`。
 *
 * **model の `ExportSelection` の欄をそのまま名前で指す。** 同じ形の型を ui にもう 1 つ
 * 書くと、model が対の欄を増やしたときに片方が古くなる。
 */
export type ExchangeMeshQuality = ExportSelection['meshQuality'];

/** 書き出したファイル 1 つ。名前はカーネルが組んだものを**変えずに**保存する。 */
export interface ExchangeFile {
  readonly fileName: string;
  readonly bytes: Uint8Array;
}

/** 書き出しの依頼(model の言葉。段のキャッシュの鍵への読み替えは口の実装が行う)。 */
export interface ExchangeExportRequest {
  readonly format: ExchangeKernelExportFormat;
  /** Caller-owned cancellation; the model bridge never serializes this signal to the Worker. */
  readonly signal?: AbortSignal;
  /** 書き出す立体(`SolidBody.featureId`)。並びは `selectExportBodies` が決めた順。 */
  readonly featureIds: readonly string[];
  /** 三角形の細かさの対。三角形を使わない形式では `null`。 */
  readonly meshQuality: ExchangeMeshQuality;
  /** 色を書き出すか。色を持てない形式では見ない。 */
  readonly withColors: boolean;
  /** STL を文字で書くか。STL 以外では見ない。 */
  readonly ascii: boolean;
  /** ファイル名の基(拡張子なし)。`.obj` と `.mtl` で同じ基を使う。 */
  readonly baseName: string;
}

/**
 * 書き出した立体 1 つぶんの三角形(3MF のときだけ返る)。
 * `packages/io` の `ThreeMfMeshInput` へそのまま渡せる形にしてある。
 */
export interface ExchangeExportMesh {
  readonly name: string | null;
  /** 立体の色(sRGB の 0〜1)。色を書かないときは `null`。 */
  readonly color: readonly [number, number, number] | null;
  readonly positions: Float32Array;
  readonly indices: Uint32Array;
  /**
   * 面ごとの色(面の通し番号 → 色)。色を付けた面が 1 枚も無い立体では省く。
   * model の `toShapeExportOutcome`(`kernelBridge/exchangeConversions.ts`)が詰めて返す。
   */
  readonly faceColors?: ReadonlyMap<number, ExportColor>;
  /** 面ごとの三角形の範囲(面の通し番号は配列の位置)。`faceColors` を渡すときだけ要る。 */
  readonly faceRanges?: readonly ExportFaceRange[];
}

/** 書き出しの結果。**`files` はそのまま全部保存する**(数えない)。 */
export interface ExchangeExportOutcome {
  readonly files: readonly ExchangeFile[];
  /** 面積 0 で落とした三角形の枚数。三角形を使わない形式では 0。 */
  readonly droppedTriangleCount: number;
  /** 実出力の三角形数。未計算、STEP、空の結果には付けない。 */
  readonly triangleCount?: number;
  /**
   * 3MF のときだけ入る三角形。カーネルは ZIP と XML を組まないので、
   * ここから `packages/io` の `writeThreeMf` がファイルを作る(`ExchangeDeps.buildThreeMf`)。
   */
  readonly meshes?: readonly ExchangeExportMesh[];
}

/** 読み込んだ立体 1 つ。B-rep を持つ形と三角形だけの形を `bodyKind` で分ける。 */
export type ExchangeImportedBody =
  | {
      readonly bodyKind: 'solid' | 'shell' | 'mixed';
      readonly name: string | null;
      readonly volume: number;
      readonly triangleCount: number;
      /** `.pcad` の `shapes/<id>.brep` へそのまま入れるバイト列。 */
      readonly brepBytes: Uint8Array;
      readonly color?: ExportColor;
    }
  | {
      readonly bodyKind: 'mesh';
      readonly name: string | null;
      readonly volume: number;
      readonly triangleCount: number;
      /** `.pcad` の `meshes/<id>.bin` へ入れる三角形。 */
      readonly mesh: ImportedMeshBytes;
    };

/** 読み込みの結果。**座標はすでに mm へ換算済み**(NFR-RE-3)。 */
export interface ExchangeImportOutcome {
  readonly bodies: readonly ExchangeImportedBody[];
  /** ファイルが使っていた長さの単位。`'other'` なら利用者へ訊く。 */
  readonly unit: 'mm' | 'inch' | 'other';
}

/**
 * 幾何カーネルへの口(`KernelApi.exportShapes` / `importShape` の言い換え)。
 *
 * **`packages/ui` は幾何カーネルを直接呼べない**(依存の向きは `ui → model → kernel`)ので、
 * 測定(`PartMeasurer`)と同じく関数の形で差し込む。検査では記憶上の偽物を渡せる。
 *
 * 断りは**日本語の理由の例外**で投げる(カーネルと `packages/io` の流儀。
 * 「文言の正本の層」)。呼び出し側はその文をそのまま画面へ出す。
 */
export interface ExchangeKernel {
  supportsIges?(): Promise<boolean>;
  /** Read a single saved B-rep. The caller retains the attachment bytes. */
  readonly inspectImportedBrep?: (bytes: Uint8Array) => Promise<ImportedBrepInspection>;
  exportShapes(request: ExchangeExportRequest): Promise<ExchangeExportOutcome>;
  importShape(
    format: 'step' | 'iges' | 'stl' | 'obj' | 'gltf',
    fileName: string,
    bytes: Uint8Array,
  ): Promise<ExchangeImportOutcome>;
}

// ---------------------------------------------------------------------------
// 書き出しの流れ
// ---------------------------------------------------------------------------

/** 手続きの結果。**断りも案内も日本語の文**で返し、画面はそのまま帯へ出す。 */
export type ExchangeOutcome =
  | { readonly ok: true; readonly notices: readonly string[]; readonly handoff?: ExportHandoff }
  | { readonly ok: false; readonly message: string }
  /** 利用者が窓を取り消した。何も起きなかったので、断りも出さない。 */
  | { readonly ok: false; readonly cancelled: true };

/** 手続きが外の世界へ触れる口。 */
export interface ExchangeDeps {
  /** ファイルの出し入れ(ストアが持っている口をそのまま渡す)。 */
  readonly gateway: FileGateway;
  /** 幾何カーネル。 */
  readonly kernel: ExchangeKernel;
  readonly igesAvailable?: boolean;
  readonly importIsCurrent?: () => boolean;
  /**
   * 読み込んだファイルに単位が書かれていないとき(STL / OBJ)に訊く。
   * 取り消されたら `null`(読み込みそのものを止める)。
   */
  readonly askImportUnit: () => Promise<LengthUnit | null>;
  /** 3MF の書き出しで、三角形から `.3mf` のバイト列を組む(`packages/io` が持つ)。 */
  readonly buildThreeMf?: (outcome: ExchangeExportOutcome, control: ThreeMfWorkControl) => ExchangeFile | Promise<ExchangeFile>;
  /** 「面積が 0 の三角形を n 枚除きました。」の文言(`{count}` を含む)。 */
  readonly droppedTriangleTemplate: string;
  /** 断りと警告の文言を引く(`ja.json` の `exchangeError.*`)。 */
  readonly messageOf: (key: MessageKey) => string;
  /** 取り込んだ時刻(ISO 8601)。検査では固定した値を渡す。 */
  readonly now?: () => string;
}

/** 例外の中身を利用者へ見せる 1 行にする(鍵と値を運ぶ例外は文言の表から、ほかはカーネル / io の文のまま)。 */
function messageOfError(error: unknown): string {
  return error instanceof Error ? thrownFailureMessage(error, 'assembly.error.internal') : String(error);
}

/** Keep the kernel wait inside the same computation deadline as 3MF serialization. */
function awaitThreeMfWork<T>(
  pending: Promise<T>, deadlineAt: number, control?: ExportSaveControl,
): Promise<T> {
  return new Promise((resolve, reject) => {
    let finished = false;
    const cleanup = (): boolean => {
      if (finished) return false;
      finished = true;
      clearTimeout(timeout);
      if (freshness !== null) clearInterval(freshness);
      control?.signal.removeEventListener('abort', cancel);
      return true;
    };
    const fail = (error: unknown): void => {
      if (cleanup()) reject(error instanceof Error ? error : new Error(String(error)));
    };
    const cancel = (): void => fail(control?.signal.reason ?? new DOMException('3MF export cancelled', 'AbortError'));
    const remainingMs = deadlineAt - performance.now();
    if (remainingMs <= 0) {
      void pending.catch(() => undefined);
      reject(new ThreeMfExportLimitError('deadline'));
      return;
    }
    const timeout = setTimeout(() => fail(new ThreeMfExportLimitError('deadline')), remainingMs);
    const freshness = control === undefined ? null : setInterval(() => {
      if (!mayStartExportSave(control)) cancel();
    }, 50);
    control?.signal.addEventListener('abort', cancel, { once: true });
    // Observe an already-started kernel rejection even when the request became stale synchronously.
    void pending.then(value => { if (cleanup()) resolve(value); }, error => fail(error));
    if (!mayStartExportSave(control)) { cancel(); return; }
  });
}

/**
 * 書き出す(FR-803)。流れは 4 段:
 *
 * 1. **カーネルを呼ぶ前に**書き出す立体を決める(`selectExportBodies`)。断るならここで断る。
 * 2. カーネルへ頼む(3MF は三角形だけを受け取り、`packages/io` が ZIP と XML を組む)。
 * 3. 返ってきた `files` を**全部**保存する(`.obj` と `.mtl` の 2 つ。名前は変えない)。
 * 4. 警告と「三角形を n 枚除きました」を案内として返す。
 */
/** A single owned kernel result for one preview and, at most, one save. */
export interface PreparedExport {
  readonly request: ExportRequest;
  readonly outcome: ExchangeExportOutcome;
  readonly notices: readonly string[];
  /** Kernel computation only; time spent reading the preview is excluded. */
  readonly computationMs: number;
}

export type ExportPreparation =
  | { readonly ok: true; readonly prepared: PreparedExport }
  | Extract<ExchangeOutcome, { readonly ok: false }>;

const consumedExports = new WeakSet<PreparedExport>();

/** Compute without touching a file gateway; the returned bytes/meshes belong to this attempt. */
export async function prepareExport(
  deps: ExchangeDeps,
  bodies: readonly SolidBody[],
  request: ExportRequest,
  fileName: string | null,
  control?: ExportSaveControl,
): Promise<ExportPreparation> {
  if (!mayStartExportSave(control)) return { ok: false, cancelled: true };
  const selected = selectExportBodies(bodies, request);
  if (!selected.ok) {
    return { ok: false, message: deps.messageOf(exportNoticeMessageKey(selected.reason, request.format)) };
  }
  const notices = visibleExportWarnings(request.format, selected.selection.warnings).map(
    (warning) => deps.messageOf(exportNoticeMessageKey(warning, request.format)),
  );
  const startedAt = performance.now();
  const deadlineAt = request.format === '3mf' ? startedAt + THREE_MF_EXPORT_TIME_LIMIT_MS : null;
  let outcome: ExchangeExportOutcome;
  try {
    const pending = deps.kernel.exportShapes({
      format: kernelExportFormatOf(request.format),
      ...(control === undefined ? {} : { signal: control.signal }),
      featureIds: selected.selection.featureIds,
      meshQuality: selected.selection.meshQuality,
      withColors: request.withColors,
      ascii: request.ascii,
      baseName: exportBaseNameOf(fileName),
    });
    outcome = deadlineAt === null ? await pending : await awaitThreeMfWork(pending, deadlineAt, control);
  } catch (error) {
    if (!mayStartExportSave(control)) return { ok: false, cancelled: true };
    if (request.format === 'step' || request.format === 'iges' || request.format === 'stl') {
      if (error instanceof DOMException && error.name === 'AbortError') return { ok: false, cancelled: true };
      if (error instanceof ExchangeExportError) return { ok: false, message: shapeExportFailureMessage(request.format, error) };
    }
    if (request.format === 'obj' || request.format === 'glb') {
      if (error instanceof Error && error.name === 'AbortError') return { ok: false, cancelled: true };
      if (error instanceof ExchangeExportError) {
        return { ok: false, message: shapeExportFailureMessage(request.format === 'glb' ? 'gltf' : 'obj', error) };
      }
    }
    if (request.format === '3mf') {
      if (error instanceof Error && error.name === 'AbortError') return { ok: false, cancelled: true };
      if (error instanceof ExchangeExportError) return { ok: false, message: shapeExportFailureMessage('3mf', error) };
      if (error instanceof ThreeMfExportLimitError) return { ok: false, message: threeMfFailureMessage(error) };
    }
    return { ok: false, message: messageOfError(error) };
  }
  if (request.format === '3mf' && outcome.meshes !== undefined && outcome.meshes.length > 0) {
    try {
      const admitted = admitThreeMf(outcome.meshes, { withColors: request.withColors, ownedCopyCount: 1 });
      // The writer gives malformed triples its precise error; they are not an actual output count.
      outcome = { ...outcome, triangleCount: outcome.meshes.every((mesh) => mesh.indices.length % 3 === 0)
        ? admitted.triangleCount : undefined };
    } catch (error) {
      if (!mayStartExportSave(control)) return { ok: false, cancelled: true };
      return { ok: false, message: threeMfFailureMessage(error) };
    }
  } else if (request.format === '3mf') {
    outcome = { ...outcome, triangleCount: undefined };
  }
  if (!mayStartExportSave(control)) return { ok: false, cancelled: true };
  const computationMs = Math.max(0, performance.now() - startedAt);
  if (request.format === '3mf' && computationMs >= THREE_MF_EXPORT_TIME_LIMIT_MS) {
    return { ok: false, message: threeMfFailureMessage(new ThreeMfExportLimitError('deadline')) };
  }
  return { ok: true, prepared: { request, outcome, notices, computationMs } };
}

function exchangeSaveFailure(
  error: unknown,
  deps: ExchangeDeps,
  control?: ExportSaveControl,
): Extract<ExchangeOutcome, { readonly ok: false }> {
  if (hasSaveRecoveryCopy(error)) {
    control?.onRecoveryCopyRetained?.();
    return { ok: false, message: deps.messageOf('file.saveRecoveryCopyRetained') };
  }
  if (!mayStartExportSave(control)) return { ok: false, cancelled: true };
  return { ok: false, message: messageOfError(error) };
}

/** Save exactly the result returned by prepareExport; never run the kernel again. */
export async function consumePreparedExport(
  deps: ExchangeDeps,
  prepared: PreparedExport,
  control?: ExportSaveControl,
): Promise<ExchangeOutcome> {
  if (!mayStartExportSave(control) || consumedExports.has(prepared)) return { ok: false, cancelled: true };
  consumedExports.add(prepared);
  const { request, outcome, notices } = prepared;

  let files: readonly ExchangeFile[];
  try {
    if (request.format === '3mf' && deps.buildThreeMf !== undefined) {
      const remainingMs = THREE_MF_EXPORT_TIME_LIMIT_MS - prepared.computationMs;
      if (remainingMs <= 0) throw new ThreeMfExportLimitError('deadline');
      const deadlineAt = performance.now() + remainingMs;
      files = [await awaitThreeMfWork(Promise.resolve(deps.buildThreeMf(outcome, { remainingMs,
        ...(control === undefined ? {} : { signal: control.signal, isCurrent: control.isCurrent }) })),
      deadlineAt, control)];
    } else files = outcome.files;
  } catch (error) {
    if (!mayStartExportSave(control)) return { ok: false, cancelled: true };
    return { ok: false, message: request.format === '3mf' ? threeMfFailureMessage(error) : messageOfError(error) };
  }
  if (!mayStartExportSave(control)) return { ok: false, cancelled: true };
  if (files.length === 0) {
    return { ok: false, message: deps.messageOf('exchangeError.nothingToExport') };
  }

  let handoff: ExportHandoff | undefined;
  for (const file of files) {
    if (!mayStartExportSave(control)) return { ok: false, cancelled: true };
    let saved: boolean;
    try {
      const result = await saveExportFile(deps.gateway, file.fileName, request.format, file.bytes, control);
      if (!mayStartExportSave(control)) return { ok: false, cancelled: true };
      saved = result.saved;
      if (files.length === 1) handoff = result.handoff;
    } catch (error) {
      return exchangeSaveFailure(error, deps, control);
    }
    if (!saved) return { ok: false, cancelled: true };
  }

  const dropped = droppedTriangleNotice(deps.droppedTriangleTemplate, outcome.droppedTriangleCount);
  return { ok: true, notices: dropped === null ? notices : [...notices, dropped], ...(handoff === undefined ? {} : { handoff }) };
}

/** The direct-call API keeps its original compute-then-save behavior. */
export async function runExport(
  deps: ExchangeDeps,
  bodies: readonly SolidBody[],
  request: ExportRequest,
  fileName: string | null,
  control?: ExportSaveControl,
): Promise<ExchangeOutcome> {
  const preparation = await prepareExport(deps, bodies, request, fileName, control);
  if (preparation.ok === false) return preparation;
  return consumePreparedExport(deps, preparation.prepared, control);
}

// ---------------------------------------------------------------------------
// DXF の書き出し(FR-813)
// ---------------------------------------------------------------------------

/**
 * 書き出す図形が 1 つも無いとき(NFR-UX-5「できないことは押す前に断る」)。
 *
 * **空のスケッチは model も io も断らない**(`sketchToDxf` は空の実体の列を返し、
 * `writeDxfDocument` は骨だけの正しい DXF を書く)。形式としては正しくても、
 * 利用者にとっては「何も入っていないファイルができた」だけなので、ここで止める。
 */
export const DXF_EXPORT_EMPTY_KEY: MessageKey = 'exchange.dxfNothingToExport';

/** Render-time refusal. Unexpected conversion failures are reported by the export command. */
export function dxfExportRefusal(
  input: SketchToDxfInput,
  messageOf: (key: MessageKey) => string,
): string | null {
  let converted;
  try {
    converted = sketchToDxf(input);
  } catch {
    return null;
  }
  if (!converted.ok) return sketchDxfRefusalMessage(converted.reason);
  return converted.entities.length === 0 ? messageOf(DXF_EXPORT_EMPTY_KEY) : null;
}

/**
 * DXF に書き出す(FR-813)。流れは 3 段:
 *
 * 1. スケッチの解決済みの形を DXF の実体へ写す(model の `sketchToDxf`)。断るならここ。
 * 2. R12 のテキストへ書く(io の `writeDxfDocument`)。
 * 3. UTF-8 のバイト列にして `.dxf` を **1 ファイル**保存する。
 *
 * **幾何カーネルを通らない。** DXF に出るのはスケッチの線であって立体ではないので、
 * `ExchangeKernel` は 1 度も呼ばない(`runExport` との一番大きな違い)。
 *
 * R12 に `ELLIPSE` / `SPLINE` が無いため、楕円となめらかな曲線は折れ線へ落ちる。
 * **形がわずかに変わったことは案内として返す**(赤い断りではない。NFR-RE-1)。
 */
export async function runExportDxf(
  deps: ExchangeDeps,
  input: SketchToDxfInput,
  fileName: string | null,
  control?: ExportSaveControl,
): Promise<ExchangeOutcome> {
  if (!mayStartExportSave(control)) return { ok: false, cancelled: true };
  let written: DxfWriteResult;
  try {
    const converted = sketchToDxf(input);
    if (!converted.ok) return { ok: false, message: sketchDxfRefusalMessage(converted.reason) };
    if (converted.entities.length === 0) return { ok: false, message: deps.messageOf(DXF_EXPORT_EMPTY_KEY) };
    written = writeDxfDocument(converted.entities);
  } catch (error) {
    if (!mayStartExportSave(control)) return { ok: false, cancelled: true };
    return { ok: false, message: dxfFailureMessage(error) };
  }

  const bytes = new TextEncoder().encode(written.text);
  if (!mayStartExportSave(control)) return { ok: false, cancelled: true };
  let saved: boolean;
  try {
    const result = await saveExportFile(
      deps.gateway,
      `${exportBaseNameOf(fileName)}${DXF_EXTENSION}`,
      'dxf',
      bytes,
      control,
    );
    if (!mayStartExportSave(control)) return { ok: false, cancelled: true };
    saved = result.saved;
  } catch (error) {
    return exchangeSaveFailure(error, deps, control);
  }
  if (!saved) {
    return { ok: false, cancelled: true };
  }

  return {
    ok: true,
    notices:
      written.flattenedCurveCount > 0
        ? [dxfFlattenedCurveMessage(written.flattenedCurveCount)]
        : [],
  };
}

/** 書き出す DXF の拡張子。名前の基は立体の書き出しと同じ `exportBaseNameOf` から取る。 */
const DXF_EXTENSION = '.dxf';

// ---------------------------------------------------------------------------
// 読み込みの流れ
// ---------------------------------------------------------------------------

/** 読み込んだ形を履歴へ積んだ結果。 */
export interface ImportedFeaturesResult {
  readonly document: PartDocument;
  /** `.pcad` の `shapes/<id>.brep` に入れるバイト列(参照 → 中身)。 */
  readonly shapes: ReadonlyMap<string, Uint8Array>;
  /** `.pcad` の `meshes/<id>.bin` に入れる三角形(参照 → 中身)。 */
  readonly meshes: ReadonlyMap<string, ImportedMeshBytes>;
}

function importedColor(color: ExportColor): string | null {
  if (!color.every(value => Number.isFinite(value) && value >= 0 && value <= 1)) return null;
  return '#' + color.map(value => Math.round(value * 255).toString(16).padStart(2, '0')).join('');
}

/**
 * 読み込んだ立体を履歴のベースボディへ積む(FR-802)。
 *
 * ここでの参照(`shapeRef` / `meshRef`)は、現在文書内の仮の鍵としてfeature.idを使う。
 * 実ストアへ入れる入口は、過去/未来の原本との衝突を新規featureだけで正規化する。
 * feature.idと形状への参照は保ち、最終的な添付refだけを割り当て直す。
 *
 * IGES の明示的な本体色は、添付と同じ履歴変更に含める。
 */
export function appendImportedBodies(
  document: PartDocument,
  bodies: readonly ExchangeImportedBody[],
  source: Omit<ImportedSource, 'unit'>,
  unit: LengthUnit,
): ImportedFeaturesResult {
  const shapes = new Map<string, Uint8Array>();
  const meshes = new Map<string, ImportedMeshBytes>();
  let next = document;
  for (const body of bodies) {
    if (body.bodyKind === 'mesh') {
      const id = nextSolidId(next, 'importedMesh');
      const feature: ImportedMeshFeature = {
        id,
        kind: 'importedMesh',
        // ファイルに名前があればそれを使う(FR-804)。無ければ種類ごとの連番。
        name: body.name ?? nextSolidName(next, 'importedMesh'),
        suppressed: false,
        meshRef: id,
        source: { ...source, unit },
        triangleCount: body.triangleCount,
        volume: body.volume,
      };
      meshes.set(id, body.mesh);
      next = appendSolid(next, feature);
      continue;
    }
    const id = nextSolidId(next, 'importedSolid');
    const feature: ImportedSolidFeature = {
      id,
      kind: 'importedSolid',
      name: body.name ?? nextSolidName(next, 'importedSolid'),
      suppressed: false,
      shapeRef: id,
      source: { ...source, unit },
      bodyKind: body.bodyKind,
    };
    shapes.set(id, body.brepBytes);
    next = appendSolid(next, feature);
    if (source.format === 'iges' && body.color !== undefined) {
      const color = importedColor(body.color);
      if (color !== null) next = assignBodyAppearance(next, id, { ...DEFAULT_APPEARANCE, color });
    }
  }
  return { document: next, shapes, meshes };
}

/** 読み込みの結果(文書の差し替えと添付の追加を、呼び出し側が 1 度に受け取れる形)。 */
export type ImportOutcome =
  | {
      readonly ok: true;
      readonly document: PartDocument;
      readonly shapes: ReadonlyMap<string, Uint8Array>;
      readonly meshes: ReadonlyMap<string, ImportedMeshBytes>;
      readonly notices: readonly string[];
    }
  | { readonly ok: false; readonly message: string }
  | { readonly ok: false; readonly cancelled: true };

/** 取り込んだ形が 1 つも無いとき(文言の正本は下の層だが、3MF は空で返る)。 */
const NO_SHAPE_MESSAGE = 'このファイルには形が入っていません。';

/** DXF を立体の読み込みの経路へ流したとき(呼び分けの取り違えを黙って通さない)。 */
const DXF_IS_NOT_A_BODY_MESSAGE = 'DXF は図形として取り込みます。';

/** UTF-8 のバイト列を文字へ直す。読めなければ null。 */
function decodeText(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  } catch {
    return null;
  }
}

/**
 * ファイルの単位を決める。`'other'`(STL / OBJ)のときだけ利用者へ訊く。
 * 取り消されたら `null`(読み込みそのものを止める)。
 */
async function resolveImportUnit(
  deps: ExchangeDeps,
  unit: 'mm' | 'inch' | 'other',
): Promise<LengthUnit | null> {
  return unit === 'other' ? deps.askImportUnit() : unit;
}

/**
 * 3MF を読む(FR-809)。**`packages/io` が自前の ZIP / XML の読み手を持つ**ので、
 * カーネルは通らない。座標は `readThreeMf` が mm へ換算済み。
 */
function readThreeMfBodies(bytes: Uint8Array): ExchangeImportOutcome | string {
  const result = readThreeMf(bytes);
  if (!result.ok) {
    return threeMfImportFailureMessage(result);
  }
  const bodies: ExchangeImportedBody[] = result.meshes.map((mesh) => ({
    bodyKind: 'mesh',
    name: mesh.name,
    volume: mesh.volume,
    triangleCount: mesh.triangleCount,
    mesh: { positions: mesh.positions, normals: mesh.normals, indices: mesh.indices },
  }));
  // 3MF は単位を属性で持ち、座標は mm へ換算済みなので利用者へ訊かない。
  return { bodies, unit: 'mm' };
}

/**
 * 立体を読み込む(FR-802)。形式は**拡張子で決める**(利用者が窓で選んだ種類の中から)。
 *
 * STEP / STL の読込診断は画面の文言に換える。旧 Worker の断り文もそのまま受け取れる。
 * 読めなかったからといって今の文書は変えない(NFR-RE-1)。
 */
export async function runImportBody(
  deps: ExchangeDeps,
  document: PartDocument,
): Promise<ImportOutcome> {
  let picked;
  try {
    picked = await openFileThrough(deps.gateway, readableKinds(deps.igesAvailable === true));
  } catch (error) {
    return { ok: false, message: messageOfError(error) };
  }
  if (picked === null) {
    return { ok: false, cancelled: true };
  }
  return importPickedBody(deps, document, picked);
}

/**
 * 選び終わったファイルを立体として取り込む(`runImportBody` の後半)。
 *
 * **窓を開く前に形式が分かっている場合の入口**でもある。「読み込む」の 1 つの窓で
 * 6 形式を選ばせる(`runImport`)ので、選んだ後に DXF とそれ以外へ分かれる。
 */
export async function importPickedBody(
  deps: ExchangeDeps,
  document: PartDocument,
  picked: PickedTypedFile,
): Promise<ImportOutcome> {
  const format = importedSourceFormatOf(picked.kind);
  if (format === null) {
    return { ok: false, message: DXF_IS_NOT_A_BODY_MESSAGE };
  }

  const igesIsStale = (): boolean => format === 'iges' && deps.importIsCurrent?.() === false;
  if (igesIsStale()) return { ok: false, cancelled: true };
  let outcome: ExchangeImportOutcome;
  if (format === '3mf') {
    try {
      const read = readThreeMfBodies(picked.bytes);
      if (typeof read === 'string') return { ok: false, message: read };
      outcome = read;
    } catch (error) {
      return threeMfImportException(error);
    }
  } else {
    try {
      outcome = await deps.kernel.importShape(format, picked.fileName, picked.bytes);
    } catch (error) {
      if (deps.importIsCurrent?.() === false || (error instanceof Error && error.name === 'AbortError')) {
        return { ok: false, cancelled: true };
      }
      if (error instanceof ExchangeImportError) {
        return { ok: false, message: shapeImportFailureMessage(format, error) };
      }
      return { ok: false, message: messageOfError(error) };
    }
  }
  if (igesIsStale()) return { ok: false, cancelled: true };
  if (outcome.bodies.length === 0) {
    return { ok: false, message: NO_SHAPE_MESSAGE };
  }

  if (format === 'iges' && outcome.unit === 'other') return { ok: false, message: deps.messageOf('exchangeError.igesUnit') };
  const unit = await resolveImportUnit(deps, outcome.unit);
  if (unit === null) {
    return { ok: false, cancelled: true };
  }

  let appended: ImportedFeaturesResult;
  try {
    appended = appendImportedBodies(
      document,
      outcome.bodies,
      {
        format,
        fileName: picked.fileName,
        byteLength: picked.bytes.byteLength,
        importedAt: deps.now?.(),
      },
      unit,
    );
  } catch (error) {
    if (format !== '3mf') throw error;
    return threeMfImportException(error);
  }
  return {
    ok: true,
    document: appended.document,
    shapes: appended.shapes,
    meshes: appended.meshes,
    notices: [],
  };
}
function threeMfImportException(error: unknown): ImportOutcome {
  if (error instanceof Error && error.name === 'AbortError') return { ok: false, cancelled: true };
  return { ok: false, message: threeMfFailureMessage(error) };
}


// ---------------------------------------------------------------------------
// DXF の読み込み(FR-813)
// ---------------------------------------------------------------------------

/** DXF を読んだ結果(スケッチへ積む)。 */
export type DxfImportOutcome =
  | { readonly ok: true; readonly sketch: SketchDocument; readonly notices: readonly string[] }
  | { readonly ok: false; readonly message: string }
  | { readonly ok: false; readonly cancelled: true };

/**
 * DXF をいま編集しているスケッチへ取り込む(FR-813)。
 *
 * 流れは `parseDxfTags` → `readDxf` → `dxfToSketch` → `appendFeature` の 4 段。
 * **案内(`notices`)は下の層が組んだ文をそのまま並べる**。単位が `'other'`
 * (`$INSUNITS` が無い / 知らない値)のときだけ利用者へ訊く。
 */
export async function runImportDxf(
  deps: ExchangeDeps,
  sketch: SketchDocument,
  plane: WorkPlane,
): Promise<DxfImportOutcome> {
  let picked;
  try {
    picked = await openFileThrough(deps.gateway, ['dxf']);
  } catch (error) {
    return { ok: false, message: messageOfError(error) };
  }
  if (picked === null) {
    return { ok: false, cancelled: true };
  }
  return importPickedDxf(deps, sketch, plane, picked);
}

/** 選び終わった DXF をスケッチへ取り込む(`runImportDxf` の後半)。 */
export async function importPickedDxf(
  deps: ExchangeDeps,
  sketch: SketchDocument,
  plane: WorkPlane,
  picked: PickedTypedFile,
): Promise<DxfImportOutcome> {
  const text = decodeText(picked.bytes);
  if (text === null) {
    return { ok: false, message: t('exchangeError.dxf.notText') };
  }

  try {
    const read = readDxf(parseDxfTags(text));
    const unit = await resolveImportUnit(deps, read.unit);
    if (unit === null) return { ok: false, cancelled: true };
    const written = dxfToSketch(dxfEntitiesOf(read.entities), plane, {
      unit: read.unit,
      // Only unknown document units need the old numeric override.
      unitOverrideMm: read.unit === 'other' && unit === 'inch' ? MM_PER_INCH_FOR_DXF : undefined,
      offPlaneCount: read.offPlaneCount,
      skippedEntityCount: read.skippedEntityCount,
      existingFeatures: sketch.features,
    });
    let next = sketch;
    for (const feature of written.features) {
      next = appendFeature(next, feature);
    }
    const notices = written.notices.map(notice => {
      const display = dxfSketchNoticeText(written, notice);
      return display === undefined ? notice : failureMessage(display);
    });
    return { ok: true, sketch: next, notices };
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') return { ok: false, cancelled: true };
    return { ok: false, message: dxfFailureMessage(error) };
  }
}

/** インチの DXF を mm へ直す倍率(国際インチの定義値)。model の `MM_PER_INCH` と同じ値。 */
const MM_PER_INCH_FOR_DXF = 25.4;

/**
 * `packages/io` の実体を model の言葉へ渡す。**欄が 1 対 1 に同じ型**なので詰め替えは
 * 起きない(`model/src/exchange/dxfTypes.ts` の注釈。`model` は `io` を輸入できない)。
 */
function dxfEntitiesOf(entities: readonly DxfEntity[]): readonly DxfEntity[] {
  return entities;
}

// ---------------------------------------------------------------------------
// 「読み込む」の 1 つの入口
// ---------------------------------------------------------------------------

/** 「読み込む」の結果。立体になったか、スケッチの図形になったかで枝が分かれる。 */
export type ImportAnyOutcome =
  | {
      readonly ok: true;
      readonly kind: 'body';
      readonly document: PartDocument;
      readonly shapes: ReadonlyMap<string, Uint8Array>;
      readonly meshes: ReadonlyMap<string, ImportedMeshBytes>;
      readonly notices: readonly string[];
    }
  | { readonly ok: true; readonly kind: 'sketch'; readonly sketch: SketchDocument;
      readonly notices: readonly string[] }
  | { readonly ok: false; readonly message: string }
  | { readonly ok: false; readonly cancelled: true };

/**
 * 「読み込む」(FR-802、FR-813)。**窓は 1 つ**で、6 形式のどれを選んでもよい。
 *
 * 選んだ拡張子が `.dxf` ならスケッチの図形として取り込み、それ以外は立体として取り込む
 * (利用者から見れば「読み込む」の 1 つの操作。入口を 2 つに割らない、NFR-UX-1)。
 */
export async function runImport(
  deps: ExchangeDeps,
  document: PartDocument,
  sketch: SketchDocument,
  plane: WorkPlane,
  format?: ImportFileKind,
): Promise<ImportAnyOutcome> {
  if (format === 'dwg') return { ok: false, message: deps.messageOf('exchange.dwgGuide') };
  if (format === 'iges' && deps.igesAvailable !== true) {
    return { ok: false, message: deps.messageOf('exchangeError.igesUnavailable') };
  }
  let picked;
  try {
    picked = await openFileThrough(deps.gateway, format === undefined ? readableKinds(deps.igesAvailable === true) : [format]);
  } catch (error) {
    return { ok: false, message: messageOfError(error) };
  }
  if (picked === null) {
    return { ok: false, cancelled: true };
  }
  if (picked.kind === 'dxf') {
    const outcome = await importPickedDxf(deps, sketch, plane, picked);
    return outcome.ok ? { ...outcome, kind: 'sketch' } : outcome;
  }
  const outcome = await importPickedBody(deps, document, picked);
  return outcome.ok ? { ...outcome, kind: 'body' } : outcome;
}
