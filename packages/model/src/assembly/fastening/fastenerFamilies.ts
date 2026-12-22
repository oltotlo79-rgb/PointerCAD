/**
 * 締結が置くナット・座金の種類と、規格部品の族の対応表(P-11)。
 *
 * 種類を選ばない締結は今までどおり六角ナット・平座金・ばね座金の表(`standard/fasteners.ts`)を使い、ここを通らない。
 * 種類を選んだ時だけ、族の行を呼びで 1 つに決めて置く。族は静的に読む: 予告と確定は同期なので、登録口の読み込みの順に
 * 左右されない(穴の入口に合うボルトと同じ。`applyEntryBoltedJoint.ts`)。置いた後の組み直しは、文書の族の読み込みが受け持つ。
 *
 * どの族も座面が z=0、厚さが +Z なので、六角ナット・平座金と同じ置き方を使える。
 */

import { withinMagnitude } from '../../numericTolerance.js';
import type { PartDocument, ThreadRepresentation } from '../../part/types.js';
import { FLANGE_NUT_FAMILY } from '../catalog/families/flangeNut.js';
import { HEX_NUT_STYLE2_FAMILY, HEX_NUT_THIN_FAMILY } from '../catalog/families/hexNutExtended.js';
import { PLAIN_WASHER_SMALL_FAMILY } from '../catalog/families/plainWasher.js';
import { PLAIN_WASHER_LARGE_FAMILY } from '../catalog/families/plainWasherLarge.js';
import { SPRING_WASHER_NUMBER3_FAMILY } from '../catalog/families/springWasher.js';
import { SQUARE_NUT_FAMILY } from '../catalog/families/squareNut.js';
import { modeledRepresentationField } from '../catalog/lengthOption.js';
import { createCatalogItemSource } from '../catalog/source.js';
import type { CatalogFamily, CatalogItemRow } from '../catalog/types.js';
import type { StandardPartSource } from '../resolveAssembly.js';
import type { AssemblyDocument, ComponentSource } from '../types.js';
import {
  FASTENING_LENGTH_TOLERANCE_MM, type BoltedJointRequest, type FasteningNutKind, type FasteningWasherKind,
  type FasteningWasherVariant,
} from './types.js';

interface NutFamily {
  readonly family: CatalogFamily;
  /** 族の行で、形に使う高さを持つ寸法の名。 */
  readonly heightKey: 'height' | 'heightMax';
}

interface WasherFamily {
  readonly family: CatalogFamily;
  /** 座金の列(`headWashers`・`nutWashers`)での種類。 */
  readonly kind: FasteningWasherKind;
}

const NUT_FAMILIES: Readonly<Record<FasteningNutKind, NutFamily>> = {
  square: { family: SQUARE_NUT_FAMILY, heightKey: 'height' },
  flange: { family: FLANGE_NUT_FAMILY, heightKey: 'heightMax' },
  style2: { family: HEX_NUT_STYLE2_FAMILY, heightKey: 'heightMax' },
  thin: { family: HEX_NUT_THIN_FAMILY, heightKey: 'heightMax' },
};

const WASHER_FAMILIES: Readonly<Record<FasteningWasherVariant, WasherFamily>> = {
  plainSmall: { family: PLAIN_WASHER_SMALL_FAMILY, kind: 'plainWasher' },
  plainLarge: { family: PLAIN_WASHER_LARGE_FAMILY, kind: 'plainWasher' },
  springNumber3: { family: SPRING_WASHER_NUMBER3_FAMILY, kind: 'springWasher' },
};

const FASTENER_FAMILIES: readonly CatalogFamily[] =
  [...Object.values(NUT_FAMILIES), ...Object.values(WASHER_FAMILIES)].map((entry) => entry.family);

/** 種類を選ばない締結が置く規格部品。 */
const FASTENER_CATALOGS: ReadonlySet<string> = new Set(['hexBolt', 'hexNut', 'plainWasher', 'springWasher']);

/** 族と、呼びで 1 つに決めた行。 */
export interface FastenerItem {
  readonly family: CatalogFamily;
  readonly row: CatalogItemRow;
}

interface NutFamilyMeasures {
  readonly item: FastenerItem;
  readonly acrossFlats: number;
  readonly height: number;
}

interface WasherFamilyMeasures {
  readonly item: FastenerItem;
  readonly insideDiameter: number;
  readonly outsideDiameter: number;
  readonly thickness: number;
}

/** 呼びに合う行が 1 つだけの時に返す(無い・2 つ以上なら選ばない)。 */
function onlyRow(family: CatalogFamily, size: string): CatalogItemRow | null {
  const rows = family.rows.filter((candidate) => candidate.size === size);
  return rows.length === 1 ? rows[0] ?? null : null;
}

function allPositive(values: readonly number[]): boolean {
  return values.every((value) => Number.isFinite(value) && value > 0);
}

/** 種類・呼び・ピッチに合うナットの行。呼びかピッチ(族は並目だけ)が合わなければ null。 */
export function nutFamilyMeasures(kind: FasteningNutKind, nominal: string, pitch: number): NutFamilyMeasures | null {
  const { family, heightKey } = NUT_FAMILIES[kind];
  const row = onlyRow(family, nominal);
  if (row === null || !withinMagnitude((row.dims.pitch ?? NaN) - pitch, FASTENING_LENGTH_TOLERANCE_MM)) return null;
  const acrossFlats = row.dims.acrossFlats ?? NaN, height = row.dims[heightKey] ?? NaN;
  return allPositive([acrossFlats, height]) ? { item: { family, row }, acrossFlats, height } : null;
}

/** 種類とねじの呼びに合う座金の行。族の呼びはねじの呼びの数字の部分(M8 なら 8)。 */
export function washerFamilyMeasures(variant: FasteningWasherVariant, nominal: string): WasherFamilyMeasures | null {
  const { family } = WASHER_FAMILIES[variant];
  const row = onlyRow(family, nominal.replace(/^M/u, ''));
  if (row === null) return null;
  const insideDiameter = row.dims.innerDiameter ?? NaN, outsideDiameter = row.dims.outerDiameter ?? NaN;
  const thickness = row.dims.thickness ?? NaN;
  return allPositive([insideDiameter, outsideDiameter, thickness])
    ? { item: { family, row }, insideDiameter, outsideDiameter, thickness } : null;
}

/** 座金の列での種類(平座金・ばね座金)。画面が列と種類を一緒に決めるのに使う。 */
export function fasteningWasherKindOf(variant: FasteningWasherVariant): FasteningWasherKind {
  return WASHER_FAMILIES[variant].kind;
}

/** 計画に出す行の鍵(族の id と行の鍵)。 */
export function fastenerItemKey(item: FastenerItem): string {
  return `${item.family.id}:${item.row.key}`;
}

/** 置く部品の出どころ。形の表し方は、欄を持つ族で実際の形の時だけ書く(六角ナットと同じ)。 */
export function fastenerItemSource(item: FastenerItem, representation?: ThreadRepresentation): StandardPartSource {
  return createCatalogItemSource(item.family, item.row, modeledRepresentationField(representation));
}

/** 計画の操作の欄から、対応表の族の部品を組む。対応表に無い族・行なら null。 */
export function buildFastenerItem(size: string, options: Readonly<Record<string, string>>):
  { readonly source: StandardPartSource; readonly part: PartDocument } | null {
  const family = FASTENER_FAMILIES.find((candidate) => candidate.id === options.family);
  const row = family?.rows.find((candidate) => candidate.key === options.item && candidate.size === size);
  if (family === undefined || row === undefined) return null;
  const source = createCatalogItemSource(family, row, options);
  const part = family.build(row, source.options);
  return part === null ? null : { source, part };
}

/** 対応表の族の部品なら族の id。 */
function fastenerFamilyId(source: ComponentSource): string | null {
  if (source.kind !== 'standardPart' || source.catalog !== 'catalogItem') return null;
  return FASTENER_FAMILIES.find((family) => family.id === source.options.family)?.id ?? null;
}

/** 締結が置くボルト・ナット・座金か(穴の入口に合う頭のボルトは含まない)。 */
export function isFastenerSource(source: ComponentSource): boolean {
  return source.kind === 'standardPart' && (FASTENER_CATALOGS.has(source.catalog) || fastenerFamilyId(source) !== null);
}

/** 締結の指定のうち、ナット・座金の種類の欄。 */
type FastenerKindChoices = Pick<BoltedJointRequest, 'nutKind' | 'headWasherVariant' | 'nutWasherVariant'>;

/** 選んだ種類の欄だけを写す。選んでいない欄は書かない(種類を選ばない締結の記録と保存は、欄が在る前と同じ形)。 */
export function fastenerKindChoices(choices: FastenerKindChoices): FastenerKindChoices {
  return {
    ...(choices.nutKind === undefined ? {} : { nutKind: choices.nutKind }),
    ...(choices.headWasherVariant === undefined ? {} : { headWasherVariant: choices.headWasherVariant }),
    ...(choices.nutWasherVariant === undefined ? {} : { nutWasherVariant: choices.nutWasherVariant }),
  };
}

/** ナット・座金の種類の欄を使った締結か(保存に欄を書くか・保存形式の版を上げるかの判定は、この 1 か所だけ)。 */
export function usesFastenerKinds(choices: FastenerKindChoices): boolean {
  return Object.keys(fastenerKindChoices(choices)).length > 0;
}

/**
 * 組立の中に種類の欄を使った締結が在るか。在る文書は保存形式の版 `DRIVE_RECORDS_SCHEMA`(30)以降で書く
 * (2026-12-22 の利用者の回答「使ったファイルだけ新形式」。版の判定は workerPoseDocument.ts と io の書き出し)。
 */
export function documentUsesFastenerKinds(document: Pick<AssemblyDocument, 'boltedJoints'>): boolean {
  return document.boltedJoints?.some(({ choices }) => usesFastenerKinds(choices)) ?? false;
}

/**
 * 締結の部品のうち、渡した指定(記録した指定と、今の欄の指定)のどれも選んでいない族の id。欄を知らない版で保存し直すと、
 * 部品は残って記録の種類だけが消える。その記録で作り直すと別の種類のナット・座金に替わるので、直す前に見つける。
 */
export function unselectedFastenerFamilies(
  sources: readonly ComponentSource[], selections: readonly FastenerKindChoices[],
): readonly string[] {
  const selected = new Set(selections.flatMap((choices) => [
    ...(choices.nutKind === undefined ? [] : [NUT_FAMILIES[choices.nutKind].family.id]),
    ...[choices.headWasherVariant, choices.nutWasherVariant]
      .flatMap((variant) => (variant === undefined ? [] : [WASHER_FAMILIES[variant].family.id])),
  ]));
  return sources.map(fastenerFamilyId).filter((id): id is string => id !== null && !selected.has(id));
}
