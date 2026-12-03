import { isObject } from '../valueGuards.js';
/**
 * ファイルの読み書きの口。
 * 種類つきの出し入れも持つ。
 *
 * 対応要件: FR-806(保存・読込)、FR-802(読み込み)、FR-803(書き出し)、NFR-SE-1、
 * 要件§1.5(Web 版とデスクトップ版に機能差を作らない)。
 *
 * UI から `apps/` を import できない(依存方向、rules/04-設計の規律.md)ので、
 * 「開く」「保存する」の**口だけ**をここに置き、実装はストアへ差し込む。
 * ここにあるのはブラウザ用の実装で、デスクトップ版は `setFileGateway` で差し替える。
 *
 * ブラウザ用は 2 段構えにする。
 *  - File System Access API(`showOpenFilePicker` / `showSaveFilePicker`)があればそれを使う。
 *    開いたファイルの手掛かりを覚えられるので、**同じファイルへの上書き保存**ができる。
 *  - 無ければ、保存はダウンロード(`<a download>`)、読込はファイル選択(`<input type="file">`)へ落とす。
 *    この場合は保存のたびに新しいファイルができるので、上書き保存はできない。
 *
 * **口は 2 組ある。**
 *  - `openPcad` / `confirmSaveTarget` / `clearSaveTarget` / `savePcad` / `hasSaveTarget`:
 *    部品そのもの(`.pcad`)の開く・保存する。開いた先は、呼び手が中身を確かめて
 *    `confirmSaveTarget` した後にだけ上書き先になる。
 *  - `openFile` / `saveFileAs`: 他の形式との出し入れ(STEP・STL・OBJ・glTF・3MF・DXF・ひな形)。
 *    **上書き先を覚えない**。覚えてしまうと、書き出しの後の Ctrl+S が
 *    部品ではなく書き出した先を上書きしかねないため。`saveFileAs` は呼ぶたびに名前を訊く。
 *
 * File System Access API は TypeScript の DOM の型定義に**入っていない**(TypeScript 5.9 で確認)。
 * `as` による強制変換は使わない(rules/02-禁止事項.md)ので、`in` と `typeof` で 1 段ずつ
 * 絞り込む小さな判定関数を並べ、返ってきたものも同じやり方で確かめてから使う。
 * ダウンロードとファイル選択の窓が使う `document` / `URL` も同じ流儀で絞る。こうしておくと
 * 検査から偽の相手を渡せる(本物の `globalThis` に欄を差し込むと他の検査へ漏れる)。
 */

import { concatZipParts, IO_LIMITS, readArchiveRange, type ArchiveReadSource } from '@pointercad/io';
import type { FileKind } from '@pointercad/model';
import type { CamFormat, CamTool, ExportReceipt } from './openWith.js';
import {
  FILE_KIND_SPECS, PCAD_EXTENSION, PCADA_EXTENSION, PCADD_EXTENSION, PCAD_MIME_TYPE, typedReadLimitOf, type SaveFileKind,
} from './fileContracts.js';
export { PCAD_EXTENSION, PCADA_EXTENSION, PCADD_EXTENSION, type SaveFileKind } from './fileContracts.js';

import { t } from '../i18n/t.js';
import { readBrowserFile, type BrowserReadableFile } from './readBrowserFile.js';
import type { DrawingPrintOptions as TypeDrawingPrintOptions } from '@pointercad/drawing';

import type { SelectedOrigin } from './selectedOrigin.js';

/** 開いたファイル 1 つぶん。 */
export interface PickedFile {
  readonly origin?: SelectedOrigin;
  /** 拡張子を含むファイル名。パスは含まない(ブラウザは渡してくれない)。 */
  readonly name: string;
  readonly bytes: Uint8Array;
  /** 開いた先を上書き先として確定するための不透明な印。上書きできない環境では null。 */
  readonly saveTargetToken: string | null;
  /**
   * true なら bytes は口がこの「開く」のためだけに作った全域の並びで、ほかに見せ方も持ち主もいない。読込の Worker へ
   * 写さずに移してよい(`mayTransferPickedBytes`。移すと bytes は長さ 0 になる)。印の無い答えは今までどおり写す。
   */
  readonly owned?: true;
  /**
   * 読込の Worker へ bytes を移した後に中身が要った時(移すと決めた後に学習の控えの鍵が現れた時)だけ呼ぶ、同じファイルの
   * 読み直し。同じ中身を返せない時(開いた後にファイルが変わった等)は失敗する。印(owned)を付ける口だけが持つ。
   */
  readonly reread?: () => Promise<Uint8Array>;
}

/** 種類まで分かったファイル 1 つぶん。パスは含まない(NFR-SE-1)。 */
export interface PickedTypedFile {
  readonly origin?: SelectedOrigin;
  /** どの形式として読むか。頼んだ種類(`openFile` の引数)の中から選ばれる。 */
  readonly kind: FileKind;
  /** 拡張子を含むファイル名。 */
  readonly fileName: string;
  readonly bytes: Uint8Array;
}

/** Parameter CSV is deliberately separate from CAD FileKind and cannot become a save target. */
export interface PickedParameterCsvFile {
  readonly fileName: string;
  readonly bytes: Uint8Array;
}

const PARAMETER_CSV_BYTE_LIMIT = 1024 * 1024;

export type ExportSaveStage = 'picker' | 'create' | 'write' | 'close';

/** One export attempt; never transfer its callbacks or signal across desktop IPC. */
export interface ExportSaveControl {
  readonly signal: AbortSignal;
  readonly isCurrent: () => boolean;
  /** The browser signals entry into a stage; a stage failure still rejects with the original cause. */
  readonly onStage?: (stage: ExportSaveStage) => void;
}

function mayContinueExport(control?: ExportSaveControl): boolean {
  return control === undefined || (!control.signal.aborted && control.isCurrent());
}

export type NativeOpenKind = 'part' | 'assembly' | 'drawing' | 'all';

/** A selected native file whose compressed bytes stay with its provider. */
export interface PickedNativeSource {
  readonly origin?: SelectedOrigin;
  readonly name: string;
  readonly source: ArchiveReadSource;
  complete(): Promise<string | null>;
  close(): Promise<void>;
}

export type PickedNativeFile = PickedFile | PickedNativeSource;

export interface FileGateway {
  /** The normal document Open command can also receive a bounded source for a large file. */
  openPcadSource?(kind: NativeOpenKind, signal: AbortSignal): Promise<PickedNativeFile | null>;
  /** 開く。取り消されたら null。読めなかったときは例外を投げる。 */
  openPcad(kind?: 'part' | 'assembly' | 'drawing' | 'all', signal?: AbortSignal): Promise<PickedFile | null>;
  /**
   * 保存する。`saveAs` が false のときは、前に保存した先へ黙って上書きしてよい。
   * 保存できたらファイル名を返す。取り消されたら null。
   */
  savePcad(suggestedName: string, bytes: Uint8Array, saveAs: boolean,
    kind?: 'part' | 'assembly' | 'drawing'): Promise<string | null>;
  /**
   * `savePcad` と同じ約束で保存する。中身は、順につなぐとファイルの全体になる部分の並びで受け、全体の並びを
   * 作らずに書く(大きい保存で、部分と全体の写しが同時に残る記憶量の山を避ける)。
   * 省略できる欄にしてあるのは、差し込み側(検査の偽の口)を壊さないため。省略された口へは
   * `savePcadThrough` が部分をつないで `savePcad` を呼ぶ。
   */
  savePcadParts?(suggestedName: string, parts: readonly Uint8Array[], saveAs: boolean,
    kind?: 'part' | 'assembly' | 'drawing'): Promise<string | null>;
  /** 前に保存した先を覚えているか(「保存」を「名前を付けて保存」に落とすかの判断)。 */
  hasSaveTarget(): boolean;
  /**
   * `openPcad` が返した候補を、現在の文書の上書き先として確定する。
   * 古い差し替えを壊さないため省略できるが、実製品の Web / Electron の口は必ず持つ。
   */
  confirmSaveTarget?(token: string): Promise<void>;
  /**
   * 現在の文書の上書き先と、まだ確定していない候補を解除する。
   * 省略できる理由は `confirmSaveTarget` と同じ。
   */
  clearSaveTarget?(): void;
  /**
   * 種類を選んでファイルを開く(FR-802、FR-813、FR-807)。取り消されたら null。
   * この種類つき読み込みは `.pcad` の上書き先候補を作らず、`hasSaveTarget()` も
   * 変えない。
   *
   * 省略できる欄にしてあるのは、差し込み側(検査の偽の口や古いデスクトップ版)を
   * 壊さないため。省略された口へは `openFileThrough` がブラウザ用の実装で答える。
   */
  openFile?(kinds: readonly FileKind[]): Promise<PickedTypedFile | null>;
  openParameterCsv?(): Promise<PickedParameterCsvFile | null>;
  /**
   * 名前を訊いて書き出す(FR-803、FR-812、FR-814)。書けたら true、取り消されたら false。
   * **呼ぶたびに名前を訊く**(上書き先を覚えない)。
   * 省略できる理由は `openFile` と同じ。
   */
  saveFileAs?(fileName: string, kind: SaveFileKind, bytes: Uint8Array, control?: ExportSaveControl): Promise<boolean>;
  /** Desktopの書出し成功1回に対応する札。パスは本体側だけが持つ。nullは取消。 */
  saveExport?(fileName: string, kind: CamFormat, bytes: Uint8Array, control?: ExportSaveControl): Promise<ExportReceipt | null>;
  openExport?(token: string): Promise<boolean>;
  openCamTool?(tool: CamTool): Promise<boolean>;
  /**
   * 印刷する(FR-810)。PNG のバイト列を渡すと、
   * 印刷できたら true、取り消されたら false を返す(**取り消しは例外にしない**)。
   *
   * **この口を持つのはデスクトップ版だけ。** ブラウザは `window.print()` で印刷できるので、
   * ここへ実装を置かない(口があるかどうかが「デスクトップ版か」の判断になる。
   * 使い分けは `printView.ts` の `desktopPrintOf`)。
   */
  print?(bytes: Uint8Array, options?: TypeDrawingPrintOptions): Promise<boolean>;
}

export function withPcaddExtension(name: string): string {
  const trimmed = name.trim();
  return trimmed.toLowerCase().endsWith(PCADD_EXTENSION) ? trimmed : `${trimmed}${PCADD_EXTENSION}`;
}

export function withPcadaExtension(name: string): string {
  const trimmed = name.trim();
  return trimmed.toLowerCase().endsWith(PCADA_EXTENSION) ? trimmed : `${trimmed}${PCADA_EXTENSION}`;
}

function documentFileTypes(kind: 'part' | 'assembly' | 'drawing' | 'all'): readonly FilePickerType[] {
  const assembly = { description: t('assembly.fileType'), accept: { [PCAD_MIME_TYPE]: [PCADA_EXTENSION] } };
  const drawing = { description: t('drawing.fileType'), accept: { [PCAD_MIME_TYPE]: [PCADD_EXTENSION] } };
  return kind === 'drawing' ? [drawing] : kind === 'assembly' ? [assembly]
    : kind === 'all' ? [PCAD_FILE_TYPE, assembly, drawing] : [PCAD_FILE_TYPE];
}

/** ファイル選択の窓に出す種別 1 つぶん。File System Access API の `types` の要素と同じ形。 */
interface FilePickerType {
  readonly description: string;
  readonly accept: Readonly<Record<string, readonly string[]>>;
}

/** その種類の拡張子(先頭の `.` を含む)。並びは表の順で、先頭が代表(書き出しで足す拡張子)。 */
export function extensionsOf(kind: SaveFileKind | FileKind): readonly string[] {
  return Object.values(FILE_KIND_SPECS[kind].accept).flat();
}

/** その種類を書き出すときに使う MIME 型(表の先頭)。ダウンロードの `Blob` に渡す。 */
function primaryMimeTypeOf(kind: SaveFileKind): string {
  // 表は必ず 1 つ以上の MIME 型を持つ。空の表を書けば下の `?? ` ではなく型検査が落ちるべきだが、
  // `Record` の値の空でないことは型で言えないので、取り出せなかったときは汎用の型へ落とす。
  return Object.keys(FILE_KIND_SPECS[kind].accept)[0] ?? PCAD_MIME_TYPE;
}

/** ファイル選択の窓に出す種別 1 つを組み立てる。 */
function fileTypeOf(kind: SaveFileKind | FileKind): FilePickerType {
  const spec = FILE_KIND_SPECS[kind];
  const key = spec.descriptionKey;
  return { description: key === undefined ? spec.label : t(key), accept: spec.accept };
}

/** ファイル選択の窓へ渡す種別の並び。頼まれた順のまま出す(先頭が既定の種別になる)。 */
function filePickerTypesFor(kinds: readonly FileKind[]): readonly FilePickerType[] {
  return kinds.map(fileTypeOf);
}

/** 種類の指定順に、選択欄の表示と本文取得前の確認で使う拡張子を返す。 */
function acceptedExtensionsFor(kinds: readonly FileKind[]): readonly string[] {
  return [...new Set(kinds.flatMap(extensionsOf))];
}

/** `<input type="file">` の `accept` に渡す拡張子の並び。 */
export function acceptAttributeFor(kinds: readonly FileKind[]): string {
  return acceptedExtensionsFor(kinds).join(',');
}

/**
 * ファイル名の拡張子から、頼んだ種類のどれかを選び直す。**頼んでいない種類は答えない**
 * (「STEP と STL を開く」と言われた窓で `.dxf` を選ばれても、DXF として読み込まない)。
 * 大文字小文字は問わない。見分けられなければ null。
 */
export function fileKindOfName(fileName: string, kinds: readonly FileKind[]): FileKind | null {
  const lower = fileName.toLowerCase();
  for (const kind of kinds) {
    for (const extension of extensionsOf(kind)) {
      if (lower.endsWith(extension)) {
        return kind;
      }
    }
  }
  return null;
}

/** ファイル選択の窓に出す種別(`.pcad`)。名前は利用者が読むので ja.json から引く(NFR-MA-5)。 */
const PCAD_FILE_TYPE = fileTypeOf('pcad');

/**
 * 名前を `.pcad` で終わらせる(大文字小文字は問わない)。
 * すでに `.pcad` で終わっていればそのまま返す。前後の空白は落とす。
 */
export function withPcadExtension(name: string): string {
  const trimmed = name.trim();
  return trimmed.toLowerCase().endsWith(PCAD_EXTENSION) ? trimmed : `${trimmed}${PCAD_EXTENSION}`;
}

// ---------------------------------------------------------------------------
// File System Access API があるかどうかの判定(as を使わずに絞る)
// ---------------------------------------------------------------------------

/** ファイル選択の窓に渡す設定。使う欄だけを書き写したもの。 */
interface PcadFilePickerOptions {
  readonly suggestedName?: string;
  readonly multiple?: boolean;
  readonly types?: readonly FilePickerType[];
}

type FilePicker = (options: PcadFilePickerOptions) => Promise<unknown>;

interface OpenPickerScope {
  readonly showOpenFilePicker: FilePicker;
}

interface SavePickerScope {
  readonly showSaveFilePicker: FilePicker;
}

function hasOpenPicker(scope: object): scope is OpenPickerScope {
  return 'showOpenFilePicker' in scope && typeof scope.showOpenFilePicker === 'function';
}

function hasSavePicker(scope: object): scope is SavePickerScope {
  return 'showSaveFilePicker' in scope && typeof scope.showSaveFilePicker === 'function';
}

/**
 * File System Access API が使えるか。
 *
 * 「開く」と「保存する」の両方が揃っているときだけ使えると数える。片方だけがある環境は
 * 知られていないうえ、片方だけ使うと「開いたファイルへ上書き保存できる / できない」が
 * 環境ごとに変わって説明できなくなるため。
 *
 * 調べる相手を引数で受けるのは、検査で偽の `globalThis` を渡せるようにするため
 * (本物の `globalThis` に欄を差し込むと、他の検査へ漏れる)。
 */
export function hasFileSystemAccess(scope: object = globalThis): boolean {
  return hasOpenPicker(scope) && hasSavePicker(scope);
}

// ---------------------------------------------------------------------------
// 返ってきたものを確かめる(as を使わずに絞る)
// ---------------------------------------------------------------------------

/** 読むための手掛かり。File System Access API の使う部分だけを書き写したもの。 */
interface ReadableFileHandle {
  readonly name: string;
  getFile(): Promise<unknown>;
}

interface ReopenableFileHandle extends ReadableFileHandle {
  queryPermission(options: { readonly mode: 'read' }): Promise<unknown>;
}

interface ComparableFileHandle extends ReadableFileHandle {
  isSameEntry(other: ReadableFileHandle): Promise<unknown>;
}

function canQueryReadPermission(handle: ReadableFileHandle): handle is ReopenableFileHandle {
  return 'queryPermission' in handle && typeof handle.queryPermission === 'function';
}

function canCompareEntry(handle: ReadableFileHandle): handle is ComparableFileHandle {
  return 'isSameEntry' in handle && typeof handle.isSameEntry === 'function';
}

/** 書くための手掛かり。 */
interface WritableFileHandle {
  readonly name: string;
  createWritable(): Promise<unknown>;
}

/** 書き込み先。 */
interface WritableFile {
  write(data: Uint8Array): Promise<void>;
  close(): Promise<void>;
}

function canAbort(value: WritableFile): value is WritableFile & { abort(): Promise<unknown> } {
  return 'abort' in value && typeof value.abort === 'function';
}

/** 書込みの元の失敗を保ったまま、未確定の内容を破棄する。abortが無い旧実装も受ける。 */
async function abortWritable(writable: WritableFile): Promise<void> {
  if (canAbort(writable)) {
    try {
      await writable.abort();
    } catch {
      // A failed cleanup cannot restore or change an already committed file.
    }
  }
}

/**
 * 中身(順につなぐとファイルの全体になる部分の並び)を順に書いてから閉じる。部分ごとに書くので、
 * 書く側で全体の並びを作らない。途中で失敗・失効したら閉じずに破棄する(書きかけを残さない)。
 */
async function writeAndClose(writable: WritableFile, parts: readonly Uint8Array[],
  control?: ExportSaveControl): Promise<boolean> {
  try {
    for (const part of parts) {
      if (!mayContinueExport(control)) {
        await abortWritable(writable);
        return false;
      }
      control?.onStage?.('write');
      await writable.write(part);
    }
    if (!mayContinueExport(control)) {
      await abortWritable(writable);
      return false;
    }
    control?.onStage?.('close');
    await writable.close();
    return true;
  } catch (error) {
    await abortWritable(writable);
    throw error;
  }
}

/** 読み出したファイルの中身。 */
type ReadableFile = BrowserReadableFile;

/** 名前つきの中身(`<input type="file">` が渡してくるファイル)。 */
interface NamedReadableFile extends ReadableFile {
  readonly name: string;
}

/**
 * 欄を持てるもの(素の入れ物と、クラスや関数)。`URL` は静的な欄を持つクラスなので
 * `typeof` は `'function'` になる。`isObject` では落ちてしまうためこちらで受ける。
 */
function isRecordLike(value: unknown): value is object {
  return (typeof value === 'object' || typeof value === 'function') && value !== null;
}

function isReadableFileHandle(value: unknown): value is ReadableFileHandle {
  return (
    isObject(value) &&
    'name' in value &&
    typeof value.name === 'string' &&
    'getFile' in value &&
    typeof value.getFile === 'function'
  );
}

function isWritableFileHandle(value: unknown): value is WritableFileHandle {
  return (
    isObject(value) &&
    'name' in value &&
    typeof value.name === 'string' &&
    'createWritable' in value &&
    typeof value.createWritable === 'function'
  );
}

function isWritableFile(value: unknown): value is WritableFile {
  return (
    isObject(value) &&
    'write' in value &&
    typeof value.write === 'function' &&
    'close' in value &&
    typeof value.close === 'function'
  );
}

function isReadableFile(value: unknown): value is ReadableFile {
  return isObject(value) && 'size' in value && typeof value.size === 'number'
    && 'arrayBuffer' in value && typeof value.arrayBuffer === 'function';
}

function isNamedReadableFile(value: unknown): value is NamedReadableFile {
  return isReadableFile(value) && 'name' in value && typeof value.name === 'string';
}

/**
 * 並びとして受け取り直す。`Array.isArray` はそのままだと要素の型が `any` になり、
 * 取り出した値の素性が分からなくなるので、ここで `unknown` の並びとして受け止める。
 */
function isUnknownArray(value: unknown): value is readonly unknown[] {
  return Array.isArray(value);
}

/**
 * 利用者が窓を閉じた(取り消した)ことを表す失敗か。
 * ブラウザは `AbortError` という名前の失敗を投げる。`DOMException` が `Error` を継いで
 * いない実装もあり得るので、種類ではなく名前の欄だけで見分ける。
 */
function isAbortError(error: unknown): boolean {
  return isObject(error) && 'name' in error && error.name === 'AbortError';
}

// ---------------------------------------------------------------------------
// File System Access API が無いときの落とし先(document / URL も 1 段ずつ絞る)
// ---------------------------------------------------------------------------

/** ダウンロードの引き金に使う `<a>`。書き込むだけの欄は確かめない(無ければ書けば増える)。 */
interface DownloadAnchor {
  href: string;
  download: string;
  hidden: boolean;
  click(): void;
  remove(): void;
}

/** ファイル選択に使う `<input type="file">`。 */
interface FilePickerInput {
  type: string;
  accept: string;
  hidden: boolean;
  /** 選ばれたファイル。選ばれなければ空・null・undefined のいずれもあり得る。 */
  readonly files?: { readonly [index: number]: unknown } | null;
  addEventListener(type: string, listener: () => void): void;
  click(): void;
  remove(): void;
}

interface DomDocument {
  createElement(tagName: string): unknown;
  readonly body: { append(node: unknown): void };
}

interface ObjectUrls {
  createObjectURL(blob: unknown): string;
  revokeObjectURL(url: string): void;
}

interface DocumentScope {
  readonly document: DomDocument;
}

interface ObjectUrlScope {
  readonly URL: ObjectUrls;
}

function isDomDocument(value: unknown): value is DomDocument {
  return (
    isRecordLike(value) &&
    'createElement' in value &&
    typeof value.createElement === 'function' &&
    'body' in value &&
    isRecordLike(value.body) &&
    'append' in value.body &&
    typeof value.body.append === 'function'
  );
}

function isObjectUrls(value: unknown): value is ObjectUrls {
  return (
    isRecordLike(value) &&
    'createObjectURL' in value &&
    typeof value.createObjectURL === 'function' &&
    'revokeObjectURL' in value &&
    typeof value.revokeObjectURL === 'function'
  );
}

function hasDocument(scope: object): scope is DocumentScope {
  return 'document' in scope && isDomDocument(scope.document);
}

function hasObjectUrls(scope: object): scope is ObjectUrlScope {
  return 'URL' in scope && isObjectUrls(scope.URL);
}

function isDownloadAnchor(value: unknown): value is DownloadAnchor {
  return (
    isObject(value) &&
    'click' in value &&
    typeof value.click === 'function' &&
    'remove' in value &&
    typeof value.remove === 'function'
  );
}

function isFilePickerInput(value: unknown): value is FilePickerInput {
  return (
    isObject(value) &&
    'addEventListener' in value &&
    typeof value.addEventListener === 'function' &&
    'click' in value &&
    typeof value.click === 'function' &&
    'remove' in value &&
    typeof value.remove === 'function'
  );
}

/** 共有でない記憶を指す同じ範囲の見せ方(写さない)。共有の記憶を指すときだけ自前の記憶へ写す。 */
function plainBytes(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  if (bytes.buffer instanceof ArrayBuffer) return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const plain = new Uint8Array(new ArrayBuffer(bytes.byteLength));
  plain.set(bytes);
  return plain;
}

/**
 * ダウンロードとして保存する。場所は選べず、ブラウザのダウンロード先へ落ちる。
 *
 * 一時的な URL は使い終わったらすぐ手放す。押した時点でブラウザは保存を始めているので、
 * 直後に手放しても中身は失われない。手放さないと、その場所を指したまま
 * ファイルの中身が記憶に残り続ける。
 */
function downloadBytes(scope: object, name: string, mimeType: string, parts: readonly Uint8Array[]): void {
  if (!hasDocument(scope) || !hasObjectUrls(scope)) {
    // ダウンロードすらできない相手(ブラウザではない)。書けなかったこととして断る。
    throw new Error(t('file.saveFailed'));
  }
  // Blob は「共有できる記憶を指していないバイト列」しか受け取らない。共有でない記憶を指す部分は写さずに
  // 同じ範囲の見せ方で渡し、共有の記憶を指す部分だけ自前の記憶へ写す。中身は部分を順につないだものになる。
  const blob = new Blob(parts.map(plainBytes), { type: mimeType });
  const url = scope.URL.createObjectURL(blob);
  const anchor = scope.document.createElement('a');
  if (!isDownloadAnchor(anchor)) {
    // 引き金を作れなかった。先に取った URL を手放してから断る(記憶を残さない)。
    scope.URL.revokeObjectURL(url);
    throw new Error(t('file.saveFailed'));
  }
  anchor.href = url;
  anchor.download = name;
  anchor.hidden = true;
  scope.document.body.append(anchor);
  anchor.click();
  anchor.remove();
  scope.URL.revokeObjectURL(url);
}

/**
 * ファイル選択の窓で開く。取り消しは `cancel` の知らせで拾う。
 * 拾えない古いブラウザでは、選ぶまで待ち続ける(その間も画面の操作は止まらない)。
 */
function pickInput<T>(accept: string, scope: object, select: (file: NamedReadableFile) => Promise<T>,
  expectedExtensions?: readonly string[], signal?: AbortSignal): Promise<T | null> {
  return new Promise<T | null>((resolve, reject) => {
    if (signal?.aborted) { resolve(null); return; }
    if (!hasDocument(scope)) {
      reject(new Error(t('file.openFailed')));
      return;
    }
    const created = scope.document.createElement('input');
    if (!isFilePickerInput(created)) {
      reject(new Error(t('file.openFailed')));
      return;
    }
    const input = created;
    input.type = 'file';
    input.accept = accept;
    input.hidden = true;

    let finished = false;
    let reading = false;
    const cleanup = (): boolean => {
      if (finished) return false;
      finished = true;
      signal?.removeEventListener('abort', cancel);
      input.remove();
      return true;
    };
    const finish = (picked: T | null): void => { if (cleanup()) resolve(picked); };
    const fail = (error: unknown): void => {
      if (cleanup()) reject(error instanceof Error ? error : new Error(t('file.openFailed')));
    };
    const cancel = (): void => { finish(null); };
    signal?.addEventListener('abort', cancel, { once: true });
    input.addEventListener('cancel', cancel);
    input.addEventListener('change', () => {
      if (finished || reading) return;
      reading = true;
      const file: unknown = input.files?.[0];
      if (file === undefined || file === null) {
        finish(null);
        return;
      }
      if (!isNamedReadableFile(file)) { fail(new Error(t('file.openFailed'))); return; }
      try { assertPickedExtension(file.name, expectedExtensions); }
      catch (error) { fail(error); return; }
      void select(file).then(finish, fail);
    });

    if (signal?.aborted) { cancel(); return; }
    try {
      scope.document.body.append(input);
      input.click();
    } catch (error) { fail(error); }
  });
}

async function selectedBytes(name: string, file: ReadableFile, limit: number,
  signal?: AbortSignal): Promise<PickedFile> {
  const bytes = await readBrowserFile(file, limit, signal);
  return { name, bytes, saveTargetToken: null, owned: true, reread: () => readBrowserFile(file, limit, signal) };
}

function pickFileWithInput(accept: string, scope: object, byteLimit?: number,
  expectedExtensions?: readonly string[]): Promise<PickedFile | null> {
  return pickInput(accept, scope, file => selectedBytes(file.name, file, byteLimit ?? typedReadLimitOf(file.name)),
    expectedExtensions);
}

function browserNativeSource(file: ReadableFile, signal: AbortSignal): ArchiveReadSource {
  if (!Number.isSafeInteger(file.size) || typeof file.slice !== 'function') {
    throw new Error(t('file.error.invalidSize'));
  }
  const slice = file.slice.bind(file);
  // Capture the selected File. Each slice's body is at most the requested range.
  const source: ArchiveReadSource = {
    size: file.size,
    async read(offset, length) {
      signal.throwIfAborted();
      const piece = slice(offset, offset + length);
      if (!isReadableFile(piece) || piece.size !== length) throw new Error(t('file.error.corrupted'));
      const bytes = await readBrowserFile(piece, length, signal);
      signal.throwIfAborted();
      return bytes;
    },
  };
  // Validate at the provider boundary too, before calling File.slice.
  return { size: source.size, read: (offset, length) => readArchiveRange(source, offset, length) };
}

const selectedBrowserHandles = new WeakMap<SelectedOrigin, ReadableFileHandle>();

async function sameBrowserEntry(handle: ReadableFileHandle, other: SelectedOrigin): Promise<boolean> {
  const selected = selectedBrowserHandles.get(other);
  if (selected === undefined) return false;
  if (selected === handle) return true;
  return canCompareEntry(handle) && await handle.isSameEntry(selected) === true;
}

function browserSelectedOrigin(handle: ReadableFileHandle): SelectedOrigin | undefined {
  if (!canQueryReadPermission(handle)) return undefined;
  const selectedName = handle.name;
  const origin: SelectedOrigin = { sameEntry: other => sameBrowserEntry(handle, other), async read(signal) {
    signal.throwIfAborted();
    if (handle.name !== selectedName) return { status: 'unavailable', reason: 'location-changed' };
    if (await handle.queryPermission({ mode: 'read' }) !== 'granted') return { status: 'unavailable', reason: 'permission' };
    signal.throwIfAborted();
    try {
      const file = await handle.getFile();
      signal.throwIfAborted();
      if (!isNamedReadableFile(file)) return { status: 'unavailable' };
      if (file.name !== selectedName) return { status: 'unavailable', reason: 'location-changed' };
      return { status: 'readable', source: browserNativeSource(file, signal),
        async finish() {
          signal.throwIfAborted();
          if (await handle.queryPermission({ mode: 'read' }) !== 'granted') throw new Error(t('file.openFailed'));
        },
        close: () => Promise.resolve() };
    } catch (error) {
      if (await handle.queryPermission({ mode: 'read' }) !== 'granted') return { status: 'unavailable', reason: 'permission' };
      if (error instanceof DOMException && error.name === 'NotFoundError') return { status: 'missing' };
      return { status: 'unavailable' };
    }
  } };
  selectedBrowserHandles.set(origin, handle);
  return origin;
}

function assertPickedExtension(name: string, expected?: readonly string[]): void {
  const lower = name.toLowerCase();
  if (lower.endsWith('.dwg')) throw new Error(t('exchange.dwgGuide'));
  if (expected !== undefined && !expected.some(extension => lower.endsWith(extension))) {
    throw new Error(t('file.openFailed'));
  }
}

export async function openParameterCsvInBrowser(scope: object = globalThis): Promise<PickedParameterCsvFile | null> {
  if (!hasOpenPicker(scope)) {
    const picked = await pickFileWithInput('.csv', scope, PARAMETER_CSV_BYTE_LIMIT, ['.csv']);
    if (picked === null) return null;
    if (!picked.name.toLowerCase().endsWith('.csv')) throw new Error(t('file.openFailed'));
    return { fileName: picked.name, bytes: picked.bytes };
  }
  let picked: unknown;
  try {
    picked = await scope.showOpenFilePicker({ multiple: false, types: [fileTypeOf('csv')] });
  } catch (error) {
    if (isAbortError(error)) return null;
    throw error;
  }
  if (!isUnknownArray(picked) || picked.length === 0) return null;
  const handle = picked[0];
  if (!isReadableFileHandle(handle) || !handle.name.toLowerCase().endsWith('.csv')) {
    throw new Error(t('file.openFailed'));
  }
  const file = await handle.getFile();
  if (!isReadableFile(file)) throw new Error(t('file.openFailed'));
  return { fileName: handle.name, bytes: await readBrowserFile(file, PARAMETER_CSV_BYTE_LIMIT) };
}

// ---------------------------------------------------------------------------
// 種類つきの出し入れ(ブラウザ用。上書き先を覚えない)
// ---------------------------------------------------------------------------

/**
 * 種類を選んでファイルを開く。取り消されたら null。
 *
 * **上書き先を覚えない。** 覚えるのは `.pcad` の `savePcad` / `openPcad` だけで、
 * ここは口の状態を一切触らないただの関数にしてある。
 *
 * 拡張子で種類を見分けられなかったときは断る。中身の先頭のバイト列で見分ける段構え
 * は読み込む側の担当で、ここでは「どの形式として読むか」を決められない。
 */
export async function openFileInBrowser(
  kinds: readonly FileKind[],
  scope: object = globalThis,
): Promise<PickedTypedFile | null> {
  if (kinds.length === 1 && kinds[0] === 'dwg') throw new Error(t('exchange.dwgGuide'));
  if (!hasOpenPicker(scope)) {
    const extensions = acceptedExtensionsFor(kinds);
    const picked = await pickFileWithInput(extensions.join(','), scope, undefined, extensions);
    if (picked === null) {
      return null;
    }
    const kind = fileKindOfName(picked.name, kinds);
    if (kind === null) {
      throw new Error(t('file.openFailed'));
    }
    return { kind, fileName: picked.name, bytes: picked.bytes };
  }
  let picked: unknown;
  try {
    picked = await scope.showOpenFilePicker({
      multiple: false,
      types: filePickerTypesFor(kinds),
    });
  } catch (error) {
    if (isAbortError(error)) {
      return null;
    }
    throw error;
  }
  if (!isUnknownArray(picked) || picked.length === 0) {
    // 何も選ばれなかった。取り消しと同じ扱いにする。
    return null;
  }
  const handle = picked[0];
  if (!isReadableFileHandle(handle)) {
    throw new Error(t('file.openFailed'));
  }
  const kind = fileKindOfName(handle.name, kinds);
  if (handle.name.toLowerCase().endsWith('.dwg')) throw new Error(t('exchange.dwgGuide'));
  if (kind === null) {
    throw new Error(t('file.openFailed'));
  }
  const file = await handle.getFile();
  if (!isReadableFile(file)) {
    throw new Error(t('file.openFailed'));
  }
  const origin = kind === 'pcad' ? browserSelectedOrigin(handle) : undefined;
  return { kind, fileName: handle.name, bytes: await readBrowserFile(file, typedReadLimitOf(handle.name)),
    ...(origin === undefined ? {} : { origin }) };
}

/**
 * 名前を訊いて書き出す。書けたら true、取り消されたら false(例外は投げない)。
 *
 * **呼ぶたびに名前を訊く。** 前に書いた先を覚えないので、2 回続けて呼べば 2 回とも窓が出る。
 * 部品の上書き保存(`savePcad`)とはここが違う。
 */
export async function saveFileAsInBrowser(
  fileName: string,
  kind: SaveFileKind,
  bytes: Uint8Array,
  scope: object = globalThis,
  control?: ExportSaveControl,
): Promise<boolean> {
  if (!mayContinueExport(control)) return false;
  if (!hasSavePicker(scope)) {
    // 場所は選べないので、名前を添えてダウンロードする。
    if (!mayContinueExport(control)) return false;
    control?.onStage?.('write');
    downloadBytes(scope, fileName, primaryMimeTypeOf(kind), [bytes]);
    return true;
  }
  let picked: unknown;
  try {
    control?.onStage?.('picker');
    picked = await scope.showSaveFilePicker({
      suggestedName: fileName,
      types: [fileTypeOf(kind)],
    });
  } catch (error) {
    if (isAbortError(error)) {
      return false;
    }
    throw error;
  }
  if (!mayContinueExport(control)) return false;
  if (!isWritableFileHandle(picked)) {
    throw new Error(t('file.saveFailed'));
  }
  control?.onStage?.('create');
  const writable = await picked.createWritable();
  if (!mayContinueExport(control)) {
    if (isWritableFile(writable)) await abortWritable(writable);
    return false;
  }
  if (!isWritableFile(writable)) {
    throw new Error(t('file.saveFailed'));
  }
  return writeAndClose(writable, [bytes], control);
}

/**
 * 差し込まれた口を通してファイルを開く。口が `openFile` を持たない(古い差し替え・検査の
 * 偽の口)ときは、ブラウザ用の実装で答える。呼ぶ側が毎回この分岐を書かなくて済むようにする。
 */
export function openFileThrough(
  gateway: FileGateway,
  kinds: readonly FileKind[],
): Promise<PickedTypedFile | null> {
  return gateway.openFile === undefined ? openFileInBrowser(kinds) : gateway.openFile(kinds);
}

export function openParameterCsvThrough(gateway: FileGateway): Promise<PickedParameterCsvFile | null> {
  return gateway.openParameterCsv === undefined ? openParameterCsvInBrowser() : gateway.openParameterCsv();
}

/** 差し込まれた口を通して書き出す。口が `saveFileAs` を持たないときの扱いは上と同じ。 */
export function saveFileAsThrough(
  gateway: FileGateway,
  fileName: string,
  kind: SaveFileKind,
  bytes: Uint8Array,
  control?: ExportSaveControl,
): Promise<boolean> {
  return gateway.saveFileAs === undefined
    ? saveFileAsInBrowser(fileName, kind, bytes, globalThis, control)
    : control === undefined ? gateway.saveFileAs(fileName, kind, bytes)
      : gateway.saveFileAs(fileName, kind, bytes, control);
}

/**
 * 差し込まれた口を通して、部分の並び(順につなぐとファイルの全体)のまま保存する。部分を受ける口
 * (`savePcadParts`)を持たない口へは、部分をつないだ全体を `savePcad` で渡す(その時の記憶量は今と同じ)。
 */
export function savePcadThrough(
  gateway: FileGateway,
  suggestedName: string,
  parts: readonly Uint8Array[],
  saveAs: boolean,
  kind?: 'part' | 'assembly' | 'drawing',
): Promise<string | null> {
  if (gateway.savePcadParts !== undefined) return gateway.savePcadParts(suggestedName, parts, saveAs, kind);
  const bytes = concatZipParts(parts);
  return kind === undefined ? gateway.savePcad(suggestedName, bytes, saveAs) : gateway.savePcad(suggestedName, bytes, saveAs, kind);
}

// ---------------------------------------------------------------------------
// ブラウザ用の口
// ---------------------------------------------------------------------------

/**
 * ブラウザ用の口。File System Access API があれば使い、無ければ
 * ダウンロード / ファイル選択へ落とす。
 *
 * 保存先と、開いてから中身を確かめ終えるまでの候補を覚えるのはこの口 1 つの中だけ。
 * 作り直せばどちらも忘れる。
 * **覚えるのは `.pcad` の分だけ**で、`saveFileAs` / `openFile` は控えを触らない。
 *
 * 調べる相手を引数で受けるのは、検査で偽の `globalThis` を渡せるようにするため
 * (`hasFileSystemAccess` と同じ考え方)。既定は本物の `globalThis` なので、
 * 引数なしで呼ぶ側(ストア・デスクトップ版の保険)から見た振る舞いは変わらない。
 */
export function createBrowserFileGateway(scope: object = globalThis): FileGateway {
  /** 現在の文書について確定済みの保存先。File System Access API のときだけ持てる。 */
  let saveTarget: WritableFileHandle | null = null;
  /** 開いたが、文書の検証をまだ通っていない保存先候補。 */
  let pendingSaveTarget: { readonly token: string; readonly handle: WritableFileHandle } | null =
    null;
  let nextSaveTargetToken = 1;
  let targetRevision = 0;
  let openRevision = 0;

  /** `savePcad` と `savePcadParts` の共通の保存。中身は順につなぐとファイルの全体になる部分の並び。 */
  async function saveContent(suggestedName: string, parts: readonly Uint8Array[], saveAs: boolean,
    kind: 'part' | 'assembly' | 'drawing'): Promise<string | null> {
    const revision = ++targetRevision;
    if (!hasSavePicker(scope)) {
      // 場所は選べないので、名前を添えてダウンロードする。
      downloadBytes(scope, suggestedName, PCAD_MIME_TYPE, parts);
      return suggestedName;
    }
    let target = saveAs ? null : saveTarget;
    if (target === null) {
      let picked: unknown;
      try {
        picked = await scope.showSaveFilePicker({ suggestedName, types: documentFileTypes(kind) });
      } catch (error) {
        if (isAbortError(error)) {
          return null;
        }
        throw error;
      }
      if (!isWritableFileHandle(picked)) {
        throw new Error(t('file.saveFailed'));
      }
      target = picked;
    }
    if (revision !== targetRevision) return null;
    const writable = await target.createWritable();
    if (!isWritableFile(writable)) {
      throw new Error(t('file.saveFailed'));
    }
    await writeAndClose(writable, parts);
    if (revision !== targetRevision) return null;
    saveTarget = target;
    pendingSaveTarget = null;
    return target.name;
  }

  async function pickNative<T>(kind: NativeOpenKind, signal: AbortSignal,
    select: (file: ReadableFile, name: string, remember: () => string | null, origin?: SelectedOrigin) => Promise<T>): Promise<T | null> {
    if (signal.aborted) return null;
    const revision = ++openRevision;
    pendingSaveTarget = null;
    const types = documentFileTypes(kind);
    const extensions = types.flatMap(type => Object.values(type.accept).flat());
    if (!hasOpenPicker(scope)) {
      return pickInput(extensions.join(','), scope, file => select(file, file.name, () => null), extensions, signal);
    }
    try {
      const picked: unknown = await scope.showOpenFilePicker({ multiple: false, types });
      if (signal.aborted || !isUnknownArray(picked) || picked.length === 0) return null;
      const handle = picked[0];
      if (!isReadableFileHandle(handle)) throw new Error(t('file.openFailed'));
      assertPickedExtension(handle.name, extensions);
      const file = await handle.getFile();
      if (signal.aborted) return null;
      if (!isReadableFile(file)) throw new Error(t('file.openFailed'));
      const remember = (): string | null => {
        signal.throwIfAborted();
        if (revision !== openRevision) throw new DOMException('Open was superseded', 'AbortError');
        if (!isWritableFileHandle(handle)) return null;
        const token = `save-target-${String(nextSaveTargetToken++)}`;
        pendingSaveTarget = { token, handle };
        return token;
      };
      return await select(file, handle.name, remember, browserSelectedOrigin(handle));
    } catch (error) {
      if (signal.aborted || isAbortError(error)) return null;
      throw error;
    }
  }

  async function pickNativeBytes(file: ReadableFile, name: string, remember: () => string | null,
    signal: AbortSignal, origin?: SelectedOrigin): Promise<PickedFile> {
    const picked = await selectedBytes(name, file, IO_LIMITS.archiveCompressedBytes, signal);
    return { ...picked, saveTargetToken: remember(), ...(origin === undefined ? {} : { origin }) };
  }

  return {
    openPcad(kind = 'part', signal = new AbortController().signal): Promise<PickedFile | null> {
      return pickNative(kind, signal, (file, name, remember, origin) => pickNativeBytes(file, name, remember, signal, origin));
    },

    openPcadSource(kind, signal): Promise<PickedNativeFile | null> {
      return pickNative<PickedNativeFile>(kind, signal, async (file, name, remember, origin) => {
        if (file.size <= IO_LIMITS.archiveCompressedBytes) return pickNativeBytes(file, name, remember, signal, origin);
        return {
          name,
          source: browserNativeSource(file, signal),
          ...(origin === undefined ? {} : { origin }),
          // Remember the target immediately and surface failures through the returned promise.
          complete: () => new Promise<string | null>((resolve) => { resolve(remember()); }),
          close: () => Promise.resolve(),
        };
      });
    },

    savePcad(suggestedName, bytes, saveAs, kind = 'part'): Promise<string | null> {
      return saveContent(suggestedName, [bytes], saveAs, kind);
    },

    savePcadParts(suggestedName, parts, saveAs, kind = 'part'): Promise<string | null> {
      return saveContent(suggestedName, parts, saveAs, kind);
    },

    hasSaveTarget(): boolean {
      return saveTarget !== null;
    },

    confirmSaveTarget(token): Promise<void> {
      if (pendingSaveTarget?.token === token) {
        targetRevision += 1;
        saveTarget = pendingSaveTarget.handle;
        pendingSaveTarget = null;
      }
      return Promise.resolve();
    },

    clearSaveTarget(): void {
      targetRevision += 1;
      saveTarget = null;
      pendingSaveTarget = null;
    },

    openFile(kinds): Promise<PickedTypedFile | null> {
      // 控え(`saveTarget`)には触らない。書き出し・読み込みは `.pcad` の上書き先を汚さない。
      return openFileInBrowser(kinds, scope);
    },

    openParameterCsv(): Promise<PickedParameterCsvFile | null> {
      return openParameterCsvInBrowser(scope);
    },

    saveFileAs(fileName, kind, bytes, control): Promise<boolean> {
      return saveFileAsInBrowser(fileName, kind, bytes, scope, control);
    },
  };
}
