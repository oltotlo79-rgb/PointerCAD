/**
 * 族の共通の欄。ピン・ねじ・キーなど複数の族が同じ書き方をするため、欄の鍵・選択肢・文言の鍵をここに 1 つだけ置く。
 *
 * - 「長さ」の指定(利用者が式で入れる長さ。規格の呼び長さとは名乗らない)の欄と、その値の読み取り。
 * - 「形の表し方」の欄(2026-12-19 の利用者の指示: 既定は実際の形で描き、細部を省いた形も選べる)。値の語は、ねじ山の見せ方
 *   (`ThreadRepresentation`、FR-406)と同じで、`modeled` は実際の形、`simplified` は細部を省いた形。欄は任意の欄(`optional`)で、
 *   保存に無ければ族の既定(新しい族は実際の形、欄より前から在るねじ山を持つ族は省いた形)として読み、既定の時は書き出さない
 *   (欄を足す前の保存と同じ形)。一括配置の留めの欄と違い、
 *   置く窓にも出す(`shownInPicker`)。何を省くかは族ごとに、説明の文(`guideKey`)と形の台本が決める。
 */
import { evaluateExpression, type ExpressionValue } from '@pointercad/expression';

import type { PartDocument, ThreadRepresentation } from '../../part/types.js';
import type { AssemblyDocument } from '../types.js';
import type { CatalogFamily, CatalogItemRow, CatalogOptionSpec } from './types.js';

/** 形の表し方の欄の名(保存の元の欄。旧い形式のねじの 4 種と族の部品で同じ語。ほかのファイルはこの宣言から読む)。 */
export const REPRESENTATION_KEY = 'representation';
const MODELED: ThreadRepresentation = 'modeled';
const SIMPLIFIED: ThreadRepresentation = 'simplified';

/** 長さの欄の指定(鍵は `length`、正の長さの式)。行ごとに長さの範囲が違う族は `rowDefault` でその行の既定の長さを渡す。 */
export function lengthOptionSpec(defaultValue: string, rowDefault?: CatalogOptionSpec['rowDefault']): CatalogOptionSpec {
  const spec: CatalogOptionSpec = { key: 'length', kind: 'lengthExpression', labelKey: 'catalog.mechanical.length', defaultValue };
  return rowDefault === undefined ? spec : { ...spec, rowDefault };
}

/** 指定の値の長さ(式として読めない時は null。正かどうかは族の形の決まりで確かめる)。 */
export function lengthOf(values: Readonly<Record<string, string>>): ExpressionValue | null {
  const result = evaluateExpression(values.length ?? '');
  return result.ok ? result.value : null;
}

/** 部品の名前に入れる長さの文字(入れた式のまま。読めない時は入れた文字)。 */
export function lengthText(values: Readonly<Record<string, string>>): string {
  return lengthOf(values)?.source ?? values.length ?? '';
}

/**
 * 族の options の最後に足す「形の表し方」の欄。`guideKey` は族ごとの、省いた形で何を省くかの説明の鍵。
 * `absent` は保存に欄が無い時の形(既定の値)。欄より前から在る族(ねじ山を持つ族)は `simplified` を渡し、前の保存を省いた形の
 * まま開く(2026-12-19 の利用者の回答「省いた形のまま開く」)。既定の値と同じ値は書き出さないので、その族で省いた形を選んだ部品の
 * 保存は欄を足す前と同じバイトになる。
 */
export function representationOptionSpec(guideKey: string, absent: ThreadRepresentation = MODELED): CatalogOptionSpec {
  return {
    key: REPRESENTATION_KEY, kind: 'choice', labelKey: 'catalog.representation.label', guideKey,
    choices: [MODELED, SIMPLIFIED],
    choiceLabelKeys: { [MODELED]: 'catalog.representation.modeled', [SIMPLIFIED]: 'catalog.representation.simplified' },
    defaultValue: absent, optional: true, shownInPicker: true,
  };
}

/** ねじ山を持つ族の欄の説明(省いた形はねじの範囲を印で示す)。 */
const THREAD_GUIDE_KEY = 'catalog.mechanical.thread.representationGuide';
/** 省いた形にねじの範囲の印を付けない族の欄の説明(おねじは呼び径の円柱、めねじはねじ山の無い穴。X-15f)。 */
const UNMARKED_THREAD_GUIDE_KEY = 'catalog.mechanical.thread.unmarkedRepresentationGuide';

/**
 * ねじ山を持つ族(ボルト・小ねじ・止めねじ・ナット)の「形の表し方」の欄。欄より前から在る族なので、保存に欄が無い時は
 * 省いた形(前の保存のまま)。置く時の既定(実際の形)は、選ぶ窓が設定から入れる(catalogFamilyChoices.ts の withPlacementRepresentation)。
 */
export function threadRepresentationOptionSpec(): CatalogOptionSpec {
  return representationOptionSpec(THREAD_GUIDE_KEY, SIMPLIFIED);
}

/** 指定の値が省いた形を選んでいれば true。欄が無い・実際の形の時は false(実際の形で作る)。 */
export function isSimplifiedRepresentation(values: Readonly<Record<string, string>>): boolean {
  return values[REPRESENTATION_KEY] === SIMPLIFIED;
}

function isThreadRepresentation(value: string | undefined): value is ThreadRepresentation {
  return value === MODELED || value === SIMPLIFIED;
}

/** 指定の値の形の表し方。欄が無い(または読めない値の)時は `absent`(族の欄の既定。ねじ山を持つ族は省いた形)。 */
export function representationOf(values: Readonly<Record<string, string>>, absent: ThreadRepresentation = MODELED): ThreadRepresentation {
  const value = values[REPRESENTATION_KEY];
  return isThreadRepresentation(value) ? value : absent;
}

/**
 * ねじ山を持つ族(`threadRepresentationOptionSpec` の族)の形の表し方。欄が無ければ省いた形。実際の形の時、族の nominalVolume は
 * null を返す(体積の式は省いた形の台本の値なので)。
 */
export function threadRepresentationOf(values: Readonly<Record<string, string>>): ThreadRepresentation {
  return representationOf(values, SIMPLIFIED);
}

/**
 * `withThreadRepresentationOption` で包んだ族のうち、「形の表し方」の欄を持たせる族と、その欄の説明の鍵(X-15f。フレームの部品のねじ山の
 * 族と、カムフォロア・寸法指定の溝用ナット。後の 2 族は 2026-12-19 22:39 の利用者の回答「2族にも足す」による)。説明は、省いた形が
 * ねじの範囲を印で示す族(ねじ穴を印つきで開ける族)と、印を付けない族(おねじの軸・ねじ山の無い穴)で分ける。包んだ族でもこの表に無い
 * 族は、欄を持たず、省いた形だけを作る(欄を足す時は、この表に族の id と説明の鍵を足す)。
 */
const THREAD_REPRESENTATION_GUIDES: ReadonlyMap<string, string> = new Map([
  ['t-slot-nut', THREAD_GUIDE_KEY], ['t-slot-joint-bar', THREAD_GUIDE_KEY], ['slot-nut-specified', THREAD_GUIDE_KEY],
  ['t-slot-adjuster', UNMARKED_THREAD_GUIDE_KEY], ['t-slot-stud', UNMARKED_THREAD_GUIDE_KEY],
  ['t-slot-knurled-nut', UNMARKED_THREAD_GUIDE_KEY], ['cam-follower-stud-metric', UNMARKED_THREAD_GUIDE_KEY],
]);

/**
 * ねじ山を持つ族の宣言に「形の表し方」の欄を足す(X-15f)。欄は options の最後(`representationOptionSpec`。保存に欄が無い時は
 * 省いた形で、族の今の形と同じ)。形は `build` に表し方を渡して作り、実際の形の体積は式で出さない(null)。ねじ山の族に欄を足す時は、
 * 族の宣言をこの関数で包み、形の関数に表し方を渡すだけにする(族ごとの分岐を書かない)。族の id が
 * `THREAD_REPRESENTATION_GUIDES` に無い時は、欄を足さず、形は保存の値によらず省いた形で作る(包む前と同じ)。
 */
export function withThreadRepresentationOption(family: Omit<CatalogFamily, 'build'>,
  build: (row: CatalogItemRow, values: Readonly<Record<string, string>>, representation: ThreadRepresentation) => PartDocument | null):
  CatalogFamily {
  const guideKey = THREAD_REPRESENTATION_GUIDES.get(family.id);
  if (guideKey === undefined) return { ...family, build: (row, values) => build(row, values, SIMPLIFIED) };
  return {
    ...family,
    options: [...family.options, representationOptionSpec(guideKey, SIMPLIFIED)],
    build: (row, values) => build(row, values, threadRepresentationOf(values)),
    nominalVolume: (row, values) => threadRepresentationOf(values) === MODELED ? null : family.nominalVolume(row, values),
  };
}

/**
 * 欄の値を書き出す形(X-15e)。実際の形の時だけ `{ representation: 'modeled' }`、省いた形と無い時は空(欄を足す前と同じ保存の形)。
 * 旧い形式のねじの部品(六角ボルト・六角ナット・六角穴付きボルト・なべ小ねじ)の保存と、締結の計画が置くボルト・ナットが使う。
 */
export function modeledRepresentationField(representation: ThreadRepresentation | undefined): Readonly<Record<string, string>> {
  return representation === MODELED ? { [REPRESENTATION_KEY]: MODELED } : {};
}

/** 族の「形の表し方」の欄の既定(保存に欄が無い時の形)。欄の無い族は null。 */
export function representationDefaultOf(options: readonly CatalogOptionSpec[]): ThreadRepresentation | null {
  const spec = options.find(isRepresentationOption);
  if (spec === undefined) return null;
  return isThreadRepresentation(spec.defaultValue) ? spec.defaultValue : MODELED;
}

/** 指定の値の形の表し方だけを替えた値(ほかの欄はそのまま)。 */
export function withRepresentationValue(values: Readonly<Record<string, string>>,
  representation: ThreadRepresentation): Readonly<Record<string, string>> {
  return { ...values, [REPRESENTATION_KEY]: representation };
}

/** 族の欄が「形の表し方」の欄か(ui の選ぶ窓が、置く時の設定を入れる欄と、置けなかった時の文で数えない欄を見分ける)。 */
export function isRepresentationOption(spec: Pick<CatalogOptionSpec, 'key' | 'kind'>): boolean {
  return spec.key === REPRESENTATION_KEY && spec.kind === 'choice';
}

/** 行の簡略にした所(`simplified`)のうち、ねじ山を省いた事の名(フレームの部品の行の表の語。extraAdjusterRows.ts・tSlotFittingRows.ts ほか)。 */
const THREAD_CREST_SIMPLIFICATION = 'ねじの山';

/**
 * 選んだ形で当たる、行の簡略にした所(X-15f)。実際の形はねじ山を削るので「ねじの山」を外す。省いた形・欄の値が無い時は行のまま
 * (行の表と、欄を持たない族は今のまま)。省いた形のねじの説明は、形の表し方の欄の説明(guideKey)が持つ。
 */
export function simplifiedPartsOf(row: Pick<CatalogItemRow, 'simplified'>, values: Readonly<Record<string, string>>): readonly string[] {
  const parts = row.simplified ?? [];
  return values[REPRESENTATION_KEY] === MODELED ? parts.filter((part) => part !== THREAD_CREST_SIMPLIFICATION) : parts;
}

/** 角鋼管の族の id と、角の実測値の欄の鍵。保存形式の版の判定は、族の表を読み込まずにこの 2 つで見分ける。 */
export const RECT_TUBE_STOCK_FAMILY_ID = 'steel-stock-rect-tubes';
export const TUBE_CORNER_MEASUREMENTS_KEY = 'measurements';

/** 任意の欄の値が既定と同じか。数の並びの欄(`structuredText`)は空白の違いを見ない(`[ ]` は `[]` と同じで、保存に書かない)。 */
export function isDefaultOptionValue(spec: Pick<CatalogOptionSpec, 'kind' | 'defaultValue'>, value: string): boolean {
  return (spec.kind === 'structuredText' ? value.replace(/\s/gu, '') : value) === spec.defaultValue;
}

/**
 * 組立の中に、形を変える任意の欄(「形の表し方」の欄か、角鋼管の角の実測値)を保存する規格部品が在るか。在る文書は保存形式の版
 * `DRIVE_RECORDS_SCHEMA`(30)以降で書く
 * (2026-12-19 の利用者の回答「使ったファイルだけ新形式」。版の判定は workerPoseDocument.ts と io の書き出し)。
 * 入れ子の組立(`subAssembly`)の中身は別の文書なので、その文書を書く時にその文書で判じる。
 */
export function hasRepresentationSource(document: Pick<AssemblyDocument, 'components'>): boolean {
  return document.components.some(({ source }) => source.kind === 'standardPart' && (source.options[REPRESENTATION_KEY] !== undefined
    || (source.options.family === RECT_TUBE_STOCK_FAMILY_ID && source.options[TUBE_CORNER_MEASUREMENTS_KEY] !== undefined)));
}
