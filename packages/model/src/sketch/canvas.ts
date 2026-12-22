/**
 * 下絵の画像の受け入れと 2 点の寸法合わせ。
 * (FR-332「読み込んだ画像を作図面に置いて、
 * 2 点で寸法を合わせ、その上をなぞってスケッチできる」)。
 *
 * ここに置くのは**純関数だけ**で、DOM にも three.js にも `Image` にも触れない
 * (画像を復号して画素の幅・高さを測るのは `packages/ui` の仕事。Node の検査で
 * 動かせるように、ここはバイト列と数だけを見る)。
 *
 * **画像そのものを `.pcad` へ保存するのは `rules/04`「導出できるものは保存しない」の
 * 承認済みの例外**である(例外③)。読み込んだ画像は**再計算では
 * 導出できない**——元のファイルが手元から消えたら二度と作れない——ので、読み込んだ B-rep
 * や読み込んだ三角形とまったく同じ理屈で `.pcad` に抱き込む。
 * 文書(`part/types.ts` の `SketchCanvas`)が持つのは id と寸法だけで、バイト列は
 * ZIP の別エントリ(`canvases/<imageId>.png`)へ入れる。
 *
 * **断る時は理由の符号だけを返す。** 画面に出す文は `packages/ui` の一覧が持ち、
 * 上限の数はそこから `MAX_CANVAS_IMAGE_BYTES` を読んで差し込む(数を 2 か所に書かない)。
 */

import { startsWithBytes } from '@pointercad/kernel';
import type { SketchCanvas } from '../part/types.js';
import { integerSerial, nextSerialValue } from '../serialValue.js';

/** 下絵として受け付ける画像の形式。ブラウザが必ず読める 2 つに絞る。 */
export type CanvasImageFormat = 'png' | 'jpeg';

/**
 * 1 枚あたりの上限(バイト)。**8MB**。
 *
 * 根拠は NFR-PF-6(メモリ)と `.pcad` の大きさで、画像は圧縮済みのまま ZIP へ入る
 * (`packages/io` の `ATTACHMENT_IMAGE_LEVEL` は 0)ので、この値がそのまま
 * ファイルの増分の上限になる。
 */
export const MAX_CANVAS_IMAGE_BYTES = 8 * 1024 * 1024;

/**
 * PNG の署名(8 バイト、PNG の仕様)。`89 50 4E 47 0D 0A 1A 0A`。
 * 先頭の `89` と `50 4E 47`(= "PNG")のあとに CRLF・EOF・LF が続き、
 * テキストとして転送されて壊れた場合に気づけるようになっている。
 */
const PNG_SIGNATURE: readonly number[] = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/**
 * JPEG の先頭(3 バイト)。`FF D8 FF`。`FF D8` が SOI(画像の始まり)で、
 * 続く `FF` は次のマーカーの始まりである(4 バイト目は JFIF / Exif で違うので見ない)。
 */
const JPEG_SIGNATURE: readonly number[] = [0xff, 0xd8, 0xff];

/**
 * バイト列の先頭から画像の形式を見分ける。PNG でも JPEG でもなければ `null`。
 *
 * **拡張子ではなくバイト列で見る。** 名前はいくらでも変えられるので、`.png` という名前の
 * GIF を受け取ってしまうと、貼った下絵が画面に出ないだけの分かりにくい不具合になる
 * (`packages/io` の `isTemplateKind` が拡張子ではなく封筒の種別を見るのと同じ考え方)。
 */
export function detectImageFormat(bytes: Uint8Array): CanvasImageFormat | null {
  if (startsWithBytes(bytes, PNG_SIGNATURE)) {
    return 'png';
  }
  if (startsWithBytes(bytes, JPEG_SIGNATURE)) {
    return 'jpeg';
  }
  return null;
}

/** 下絵の画像を受け付けられない理由。 */
export type CanvasImageRefusal = 'unsupportedFormat' | 'tooLarge';

/** 下絵の画像を確かめた結果。断るときは理由の符号を返す。 */
export type CheckCanvasImageResult =
  | { readonly ok: true; readonly format: CanvasImageFormat }
  | {
      readonly ok: false;
      readonly reason: CanvasImageRefusal;
    };

/**
 * 読み込もうとしている画像を受け付けられるか確かめる。
 *
 * **形式を先に見る。** 8MB を超える GIF は「対応していない画像です。」と伝えたほうが、
 * 利用者が次に何をすればよいか(PNG か JPEG に変換する)が分かるためである
 * (先に大きさを断ると、小さくしてから改めて形式で断られる)。
 */
export function checkCanvasImage(bytes: Uint8Array): CheckCanvasImageResult {
  const format = detectImageFormat(bytes);
  if (format === null) {
    return { ok: false, reason: 'unsupportedFormat' };
  }
  if (bytes.length > MAX_CANVAS_IMAGE_BYTES) {
    return { ok: false, reason: 'tooLarge' };
  }
  return { ok: true, format };
}

/** 画像の上の 1 点(画素。左上が原点で、`u` が右、`v` が下)。 */
export type CanvasPixelPoint = readonly [number, number];

/** 寸法合わせができなかった理由(同じ位置の 2 点・0 以下や数でない実寸)。 */
export type CanvasScaleRefusal = 'samePoint' | 'invalidLength';

/** 寸法合わせの結果。 */
export type ScaleFromTwoPointsResult =
  | {
      readonly ok: true;
      /** 縮尺(mm / 画素)。 */
      readonly scale: number;
      /** 2 点の画素の距離。検算と案内のために返す。 */
      readonly pixelDistance: number;
    }
  | {
      readonly ok: false;
      readonly reason: CanvasScaleRefusal;
    };

/**
 * 画像の上で指した 2 点と、その 2 点の実寸(mm)から縮尺を決める(FR-332)。
 *
 * ```
 * 画素の距離 d = √((u₂−u₁)² + (v₂−v₁)²)
 * 縮尺 s = L / d   [mm / 画素]
 * ```
 *
 * 例: (100,100)〜(500,100) の 400 画素を 200mm と指定すると `s = 0.5`。
 *
 * **2 点が同じ位置なら断る**(0 除算の防止、NFR-UX-5)。**実寸が 0 以下・有限でない
 * ときも断る**(縮尺が 0 や負や NaN になると、画像が消える・裏返る・寸法が
 * 読めなくなる。式が壊れているときの評価値 NaN もここで止まる)。
 */
export function scaleFromTwoPoints(
  p1: CanvasPixelPoint,
  p2: CanvasPixelPoint,
  realLengthMm: number,
): ScaleFromTwoPointsResult {
  const du = p2[0] - p1[0];
  const dv = p2[1] - p1[1];
  const pixelDistance = Math.hypot(du, dv);
  if (!Number.isFinite(pixelDistance) || pixelDistance === 0) {
    return { ok: false, reason: 'samePoint' };
  }
  if (!Number.isFinite(realLengthMm) || realLengthMm <= 0) {
    return { ok: false, reason: 'invalidLength' };
  }
  return { ok: true, scale: realLengthMm / pixelDistance, pixelDistance };
}

/** 画像の作図面での大きさ(mm)。 */
export interface CanvasSizeMm {
  readonly widthMm: number;
  readonly heightMm: number;
}

/**
 * 縮尺と画素の大きさから、作図面に貼る大きさ(mm)を出す。
 *
 * ```
 * 幅(mm) = s × 画素の幅   高さ(mm) = s × 画素の高さ
 * ```
 *
 * 例: `s = 0.5` の 800×600 画素の画像は 400mm × 300mm になる。
 * **`SketchCanvas` は幅と高さ(mm)だけを持ち、縮尺は保存しない**(縮尺は幅 ÷ 画素の幅で
 * いつでも出せる。導出できるものは保存しない、`rules/04`)。
 */
export function canvasSizeFromScale(
  scale: number,
  pixelWidth: number,
  pixelHeight: number,
): CanvasSizeMm {
  return { widthMm: scale * pixelWidth, heightMm: scale * pixelHeight };
}

/** 下絵の id の接頭辞(`nextSelectionSetId` / `nextAppearanceId` と同じ採番規則)。 */
const CANVAS_ID_PREFIX = 'canvas-';

/** 次の下絵の id を作る(`canvas-<n>`)。既存の同じ形の id の最大連番 + 1 を採る。 */
export function nextCanvasId(canvases: readonly SketchCanvas[]): string {
  return nextSerialValue(canvases.map((canvas) => canvas.id), CANVAS_ID_PREFIX, integerSerial);
}

/** 下絵を 1 つ消す。見つからなければ元の配列を同一参照のまま返す。 */
export function removeCanvas(
  canvases: readonly SketchCanvas[],
  id: string,
): readonly SketchCanvas[] {
  if (!canvases.some((canvas) => canvas.id === id)) {
    return canvases;
  }
  return canvases.filter((canvas) => canvas.id !== id);
}

/**
 * 下絵の入切(FR-332)。**形に影響しない**ので、切り替えても再計算は走らない
 * (`part/documentChange.ts` の `affectsShape` が偽を返す)。
 * 値が変わらなければ元の配列を同一参照のまま返す。
 */
export function setCanvasVisible(
  canvases: readonly SketchCanvas[],
  id: string,
  visible: boolean,
): readonly SketchCanvas[] {
  const existing = canvases.find((canvas) => canvas.id === id);
  if (existing === undefined || existing.visible === visible) {
    return canvases;
  }
  return canvases.map((canvas) => (canvas.id === id ? { ...canvas, visible } : canvas));
}
