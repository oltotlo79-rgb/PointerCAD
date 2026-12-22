import { analysisBoundaryFailureText } from '@pointercad/model';

import { failureMessage } from './i18n/failureMessage.js';
import { t, type MessageKey } from './i18n/t.js';

/**
 * 計算部(FEM の Worker)の断りを、解析の窓によらず同じ日本語の文にする(A-24)。
 *
 * - 計算の準備のファイル(資産)を読めなかった(asset-missing)・壊れていた(asset-corrupt)時は、窓の「入力を確かめて」の文を
 *   出さず、次にする事が分かる共通の文にする。Worker の message は code と同じ頭(`asset-missing: …`)で始まる
 *   (packages/fem/src/offlineBrowser.ts)ので、code の無い所では message の頭で見分けてよい。
 * - ほかの計算部の code は、内部の英語の文を出さず「計算部で計算できませんでした（code）。」にする。
 * - 計算部の code でない断り(入力や形状の断り)は扱わない(null。呼び手の今の文のまま)。
 */
const ASSET_FAILURES: readonly (readonly [string, MessageKey])[] = [
  ['asset-missing', 'strength.femFailure.assetMissing'],
  ['asset-corrupt', 'strength.femFailure.assetCorrupt'],
];
/** packages/fem/src/protocol.ts の FemFailureCode(資産の 2 種を除く 6 種)。@pointercad/fem はこの型を公開していない。 */
const FEM_RUNTIME_CODES: ReadonlySet<string> = new Set([
  'offline-request-denied', 'runtime-initialization', 'solver-failed', 'invalid-protocol', 'worker-failed', 'deadline',
]);

/** 資産の失敗なら共通の文の鍵を返す。code そのもの、または `code:` で始まる文(Worker の message、`${code}: ${message}`)を受ける。 */
export function femAssetFailureKey(codeOrMessage: string | null | undefined): MessageKey | null {
  if (codeOrMessage === null || codeOrMessage === undefined) return null;
  const found = ASSET_FAILURES.find(([code]) => codeOrMessage === code || codeOrMessage.startsWith(`${code}:`));
  return found === undefined ? null : found[1];
}

/**
 * 解析の境界で計算部(Worker)が返す符号のうち、画面の側が文を持つ物(L-10・L-11。CLAUDE.md 2026-11-20 18:2x の (3))。
 * 符号を足す時は、この型と下の表に 1 行ずつ足す(表の書き漏れ・余りは satisfies が型検査で止める)。
 */
type BoundaryFailureCode = 'face-table-mismatch' | 'reply-transfer';

/**
 * 符号ごとの画面の文の鍵と、殻の窓で文の後ろに符号を添えるか。
 * reply-transfer(応答の配列を渡せなかった。Worker の中の不変条件)は共通の文だけを出す。符号と元の誤りは Worker の開発者向けの記録だけに出る。
 */
const BOUNDARY_FAILURES = {
  'face-table-mismatch': { key: 'strength.femFailure.boundaryFaceTable', codeOnScreen: true },
  'reply-transfer': { key: 'assembly.error.internal', codeOnScreen: false },
} as const satisfies Readonly<Record<BoundaryFailureCode, { readonly key: MessageKey; readonly codeOnScreen: boolean }>>;

function isBoundaryFailureCode(code: string): code is BoundaryFailureCode {
  return Object.hasOwn(BOUNDARY_FAILURES, code);
}

/** 解析の境界の計算部の符号の画面の文。表に無い符号なら null(呼び手の今の文のまま)。 */
export function femBoundaryFailureText(code: string): string | null {
  return isBoundaryFailureCode(code) ? t(BOUNDARY_FAILURES[code].key) : null;
}

/** 殻の窓の 1 行。符号を添える物は「文 (符号)」、添えない物は窓の見出しの後に文。表に無い符号なら null。 */
export function femBoundaryFailureLine(code: string, heading: string): string | null {
  if (!isBoundaryFailureCode(code)) return null;
  const failure = BOUNDARY_FAILURES[code];
  return failure.codeOnScreen ? `${t(failure.key)} (${code})` : `${heading} ${t(failure.key)}`;
}

export function femRuntimeFailureText(code: string): string | null {
  const asset = femAssetFailureKey(code);
  if (asset !== null) return t(asset);
  return femBoundaryFailureText(code) ?? (FEM_RUNTIME_CODES.has(code) ? t('strength.femFailure.runtime').replace('{code}', code) : null);
}

/** 解析用の境界の断り。橋が自分で断った物は message が理由の名なので文言の表の文にし、計算部が作った文はそのまま返す。 */
export function femMeshFailureMessage(message: string): string {
  const text = analysisBoundaryFailureText(message);
  return text === null ? message : failureMessage(text);
}
