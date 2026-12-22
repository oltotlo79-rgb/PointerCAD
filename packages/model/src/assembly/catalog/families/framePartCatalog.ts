/**
 * 族: 資料 1(アルミ構造材の総合カタログ)で寸法が確認できるフレームの部品(統括の決定 2026-11-17)。製造元の名前・型番は書かない。
 * T 溝用ナットの素材(棒材。長さを入れる)・T 溝用ナット・丸ナット・端のキャップ・平板のブラケットの 5 族。行は、資料の 2 回の独立の読みで、形を作るのに
 * 要る欄が全部一致した物だけ(行の表 `framePartRows.ts` は道具が生成し、検査が 2 回目の読みの fixture と 1 行ずつ照らす)。
 * 形は記入のある寸法だけで作る簡略の形で、簡略にした所は行の `simplified` に持つ(頭の斜面・首の長さ・穴の位置・取付けの脚と穴・角の形・
 * 1 個のナットのボールとストッパー〔全高まで包む〕・決まらない止めねじの穴)。
 * **質量は形から計算せず、資料の値**(棒材は単位質量 × 長さ、ほかは 1 個の質量)。形は `profiles/framePartShapes.ts` と
 * 今ある汎用の T 溝用ナットの形(`profiles/frameParts.ts`)。
 */
import { CATALOG_EVIDENCE_TITLES } from '../evidenceTitles.js';
import { findMetricThread } from '../../../thread/metricThread.js';
import { withName } from '../../standard/partPrimitives.js';
import { buildProfileSection } from '../../standard/profileExtrusion.js';
import { lengthOf, lengthOptionSpec, lengthText, withThreadRepresentationOption } from '../lengthOption.js';
import { buildSlotNutPart, slotNutVolume, type SlotNutDimensions } from '../profiles/frameParts.js';
import {
  adjusterShaftCenter, adjusterVolume, angleBracketCatalogVolume, buildAdjusterPart, buildAngleBracketCatalogPart, buildFlatPlatePart, buildFootBasePart,
  buildFrameCapPart, buildRoundNutPart, buildShapedPlatePart, flatPlateProfile, footBaseVolume, frameCapProfile, roundNutVolume,
  shapedPlateProfile, tSlotNutBarBounds, tSlotNutBarProfile, type AdjusterDimensions, type AngleBracketCatalogDimensions,
  type FlatPlateDimensions, type FootBaseDimensions, type FrameCapDimensions, type RoundNutDimensions, type ShapedPlateDimensions,
  type TSlotNutBarSection,
} from '../profiles/framePartShapes.js';
import type { CatalogFamily, CatalogItemRow } from '../types.js';
import { BOSS_FOOT_RECORDS } from './bossFootRows.js';
import { CHAMFERED_FOOT_BASE_RECORDS } from './chamferedFootBaseRows.js';
import { D_BRACKET_RECORDS } from './dBracketRows.js';
import { EXTRA_ADJUSTER_RECORDS } from './extraAdjusterRows.js';
import { EXTRA_FOOT_BASE_RECORDS } from './extraFootBaseRows.js';
import { EXTRA_ANGLE_BRACKET_RECORDS } from './extraAngleBracketRows.js';
import {
  ADJUSTER_RECORDS, ANGLE_BRACKET_RECORDS, FLAT_PLATE_RECORDS, FOOT_BASE_RECORDS, FRAME_CAP_RECORDS, ROUND_NUT_RECORDS, SHAPED_PLATE_RECORDS,
  T_SLOT_NUT_BAR_RECORDS, T_SLOT_NUT_RECORDS,
} from './framePartRows.js';
import { HARD_BRACKET_RECORDS } from './hardBracketRows.js';
import { ROUND_CORNER_CAP_RECORDS } from './roundCornerCapRows.js';

type DensityMaterial = 'steel' | 'stainless' | 'aluminum' | 'nylon';
/**
 * 行の材料。'mixed' は部位ごとに材料の違う行(密度の表に無い材料を含む。統括の決定 2026-11-18 08:1x)で、密度を持たず、
 * 部品表の材質は行の materialText(資料の材質の文字)、質量は資料の 1 個の値(massG)だけで出す(2 冊目のキャップとフットと同じ仕組み)。
 */
type PartMaterial = DensityMaterial | 'mixed';

/** T 溝用ナットの素材(棒材)の行(道具が生成する。数は資料の記入のまま、単位質量だけ kg/m に直した)。 */
export interface TSlotNutBarRecord {
  readonly key: string;
  readonly size: string;
  readonly slot: number;
  /** 入れ方(先入れ・後入れ)。 */
  readonly entry: string;
  readonly material: 'steel' | 'stainless';
  /** 図の PDF の頁。 */
  readonly page: number;
  /** 頭(溝の中に入る広い部分)の幅。 */
  readonly headWidth: number;
  /** 首(溝の口に入る部分)の幅。 */
  readonly neckWidth: number;
  readonly neckHeight: number;
  /** 頭の底の面から首の上の面まで。 */
  readonly totalHeight: number;
  readonly unitMassKgPerM: number;
  readonly simplified: readonly string[];
}

/**
 * T 溝用ナット(1 個)の行。主のねじ穴は、holeOffset が無い行は長さの中央、有る行は長さの端の面から holeOffset。
 * ロック付きで止めねじの呼びが決まった行は、止めねじの穴(setScrewThread・setScrewOffset)も開ける。ボール付き・ストッパー付きの行は、
 * totalHeight がボール・ストッパーの先までを包んだ高さで、slotPartHeightUnknown(溝に入る所の高さが資料に無い)を持つ。
 */
export interface TSlotNutRecord {
  readonly key: string;
  readonly size: string;
  readonly slot: number;
  /** 入れ方(先入れ・後入れ)。緩み止めの塗布は呼びにだけ添える。 */
  readonly entry: string;
  readonly material: 'steel' | 'stainless' | 'aluminum';
  readonly page: number;
  /** めねじの呼び(メートルねじの表の呼び)。 */
  readonly thread: string;
  readonly headWidth: number;
  readonly neckWidth: number;
  readonly neckHeight: number;
  readonly totalHeight: number;
  /** 溝の向きの全長。 */
  readonly length: number;
  readonly massG: number;
  /** 長さの端の面から主のねじ穴の中心まで(穴が中央でない行だけ)。 */
  readonly holeOffset?: number;
  /** 止めねじの呼び(ロック付きで、呼びが 2 つの独立の読みで一致した行だけ)。 */
  readonly setScrewThread?: string;
  /** 長さの端の面(holeOffset と同じ端)から止めねじの穴の中心まで。 */
  readonly setScrewOffset?: number;
  /** 溝に入る所の高さが資料に無い(全高がボール・ストッパーの先までを包んだ高さ)。 */
  readonly slotPartHeightUnknown?: true;
  readonly simplified: readonly string[];
}

/** 丸ナット(丸棒に横向きのめねじが 2 つ)の行。 */
export interface RoundNutRecord {
  readonly key: string;
  readonly size: string;
  readonly slot: number;
  readonly material: 'steel' | 'stainless';
  readonly page: number;
  readonly thread: string;
  readonly diameter: number;
  readonly length: number;
  /** 2 つのめねじの穴の中心の間。 */
  readonly holePitch: number;
  /** 端の面から 1 つ目の穴の中心まで(記入が無い行は (全長 − 穴の間隔) / 2 で、simplified に「穴の位置」)。 */
  readonly holeOffset: number;
  readonly massG: number;
  readonly simplified: readonly string[];
}

/** 端のキャップ(板だけの簡略の形。取付けの脚と穴は省く)の行。 */
export interface FrameCapRecord {
  readonly key: string;
  readonly size: string;
  readonly slot: number;
  /** 長方形・L 形・1 つの角が大きな R の形(14f。左上の角だけが円弧)。 */
  readonly shape: 'rect' | 'l' | 'r' | 'angled';
  readonly angleDegrees?: 30 | 45 | 60;
  readonly material: 'nylon';
  readonly page: number;
  readonly width: number;
  readonly height: number;
  readonly thickness: number;
  /** L 形の腕の幅(長方形は null)。 */
  readonly armWidth: number | null;
  /** 4 隅の丸みの半径(2 回の読みで同じ半径が記入されていた時だけ。無ければ 0 で、simplified に「角の形」)。 */
  readonly cornerRadius: number;
  /** 1 つの角が R の形だけ: 左上の角の円弧の半径(合うフレームの外周の 4 つ目の頂点の半径と同じ)。 */
  readonly largeRadius?: number;
  /** 1 つの角が R の形だけ: 合うフレームの行の鍵(付属の組で、そのフレームにだけ候補に出す)。 */
  readonly fitsFrameKeys?: readonly string[];
  readonly massG: number;
  readonly simplified: readonly string[];
}

/**
 * 平板のブラケット(長方形の板と通し穴の格子)の行。穴の位置は、2 つの読みの書き方を道具が揃えた後(鎖寸法の足し上げ・並べ替え・分解だけ)に
 * 一致した物で、板の左の端と下の端からの位置(重なりなし・小さい順)。穴は位置の列の積(格子)。
 */
export interface FlatPlateRecord {
  readonly key: string;
  readonly size: string;
  readonly slot: number;
  readonly material: 'steel' | 'stainless' | 'aluminum';
  readonly page: number;
  readonly length: number;
  readonly width: number;
  readonly thickness: number;
  /** 4 隅の面取り C(2 つの読みで同じ記入の時だけ。直角は 0)。 */
  readonly chamfer: number;
  readonly holeDiameter: number;
  readonly holesX: readonly number[];
  readonly holesY: readonly number[];
  /** 資料の質量。形の体積 × 密度と 10% を超えて合わない行は null(質量は形 × 密度で出す)。 */
  readonly massG: number | null;
  readonly simplified: readonly string[];
}

/**
 * 平板のブラケットの L・T・十字(直角だけの輪の外形と通し穴)。外形の頂点は、2 つ以上の読みが一致した辺の長さの並び(外形の左上の角から時計回り)と
 * 穴の位置から、道具が 1 つに決めた物(足し算と並べ替えだけ。検査が辺の長さと穴で確かめ直す)。原点は外形の左下。
 */
export interface ShapedPlateRecord {
  readonly key: string;
  readonly size: string;
  readonly slot: number;
  readonly material: 'steel' | 'stainless' | 'aluminum';
  readonly page: number;
  readonly shape: 'l' | 't' | 'x';
  readonly outline: readonly (readonly [number, number])[];
  readonly sides: readonly number[];
  readonly thickness: number;
  readonly holeDiameter: number;
  /** 穴の中心(外形の左下からの x・y)。 */
  readonly holes: readonly (readonly [number, number])[];
  readonly massG: number | null;
  readonly simplified: readonly string[];
}

/**
 * L 形のブラケット(寝た脚 a と立つ脚 b の L の断面を幅だけ押し出した形)。穴は脚ごとに、角の外の面からの位置の列 × 幅の端からの位置の列の格子。
 * 厚さの記入は片方の脚にだけあり、記入の無い脚も同じ厚さで作る(簡略の印に、どちらの脚の記入が無く、どう作ったかを書く。多くは立つ脚の記入が無い。
 * V の形の図の 5 行は、厚さの寸法線が立つ脚にだけあり、寝た脚の記入が無い)。リブつきの形はリブを省く(簡略の印)。
 * 穴の列が空の脚は穴を作らない: 寝た脚の穴の幅の向きの位置の記入が無い図の行(`hardBracketRows.ts`。統括の決定 2026-11-18 08:4x の (B))で、
 * 印と呼びの「寝た脚の穴なし」で示す。その脚はフレームの溝への締結で留められない。
 */
export interface AngleBracketRecord {
  readonly key: string;
  readonly size: string;
  readonly slot: number;
  readonly material: 'steel' | 'stainless' | 'aluminum' | 'mixed';
  /** 部位ごとに材料の違う行('mixed')だけ: 資料の材質の文字。 */
  readonly materialText?: string;
  readonly page: number;
  readonly ribbed: boolean;
  readonly legA: number;
  readonly legB: number;
  readonly width: number;
  readonly thickness: number;
  readonly holeDiameter: number;
  readonly alongA: readonly number[];
  readonly acrossA: readonly number[];
  readonly alongB: readonly number[];
  readonly acrossB: readonly number[];
  readonly massG: number | null;
  readonly simplified: readonly string[];
}

/** フットベース・アジャスターベース・キャスターの板(長方形・L 形・上の角を 45° に斜めに切った板と、穴ごとに径と位置が 2 つ以上の読みで一致した通し穴)。 */
export interface FootBaseRecord {
  readonly key: string;
  readonly size: string;
  readonly slot: number;
  readonly material: 'steel' | 'stainless' | 'aluminum' | 'mixed';
  /** 資料の材質の表記。単一材料の場合は材質の密度を維持する。 */
  readonly materialText?: string;
  readonly page: number;
  readonly kind: string;
  readonly width: number;
  readonly depth: number;
  readonly thickness: number;
  /** 穴(外形の左下からの x・y と径)。 */
  readonly holes: readonly (readonly [number, number, number])[];
  readonly counterbore?: FootBaseDimensions['counterbore'];
  /**
   * L の外形の板と、上の角を 45° に斜めに切った板だけ: 外形の頂点(左下を原点に反時計回り。辺が縦・横か 45° の多角形で、外接の長方形が
   * 幅 × 奥行)。L の外形は 2 組の読みが共通の線((h))まで一致した行(統括の決定 2026-11-18 09:3x の 3)。省略は幅 × 奥行の長方形。
   */
  readonly outline?: readonly (readonly [number, number])[];
  /** ボス付きの板だけ: 板を通る円柱のボス(中心 x・y・径・下の端・上の端。統括の決定 2026-11-18 13:3x の (2))。省略はボスなし。 */
  readonly bosses?: readonly { readonly x: number; readonly y: number; readonly diameter: number; readonly bottom: number; readonly top: number }[];
  /** 資料に記されたアジャスターのめねじの呼び径。加工穴の径には使わない。 */
  readonly adjusterThreadDiameter?: number;
  readonly massG: number | null;
  readonly simplified: readonly string[];
}

/** 行の表では皿の指定を一方に限る。形の入口でも両方・未指定を断る。 */
export type AdjusterRecord = AdjusterDimensions & (
  | { readonly padDiameter: number; readonly platePad?: never }
  | { readonly platePad: NonNullable<AdjusterDimensions['platePad']>; readonly padDiameter?: never }
) & {
  readonly key: string;
  readonly size: string;
  readonly slot: number;
  readonly material: 'steel' | 'stainless' | 'aluminum' | 'nylon' | 'mixed';
  /** 部位ごとに材料の違う行('mixed')だけ: 資料の材質の文字(例: ねじと座の材料)。 */
  readonly materialText?: string;
  readonly page: number;
  readonly massG: number;
  readonly simplified: readonly string[];
};

const MATERIALS: Readonly<Record<DensityMaterial, string>> = { steel: '鋼', stainless: 'ステンレス', aluminum: 'アルミ', nylon: '樹脂(ナイロン)' };
const GENERATOR_REVISION = 'frame-part-1';

/** 行の材質の表示と密度の材料(部位ごとに材料の違う行は、資料の材質の文字だけで密度を持たない)。 */
function materialFields(record: { readonly material: PartMaterial; readonly materialText?: string }):
Pick<CatalogItemRow, 'materialLabel' | 'densityMaterialId'> {
  return record.material === 'mixed' ? { materialLabel: record.materialText ?? '' }
    : { materialLabel: MATERIALS[record.material], densityMaterialId: record.material };
}

/** 共通の行の欄(出どころは資料の番号と頁だけ。SHA-256 と URL は製品に入れない)。 */
function baseRow(record: { readonly key: string; readonly size: string; readonly page: number; readonly material: PartMaterial;
  readonly materialText?: string; readonly simplified: readonly string[] }, dims: Readonly<Record<string, number>>, massText: string): CatalogItemRow {
  return {
    key: record.key,
    size: record.size,
    standardLabel: '製造元の寸法に合わせた物',
    ...materialFields(record),
    dims,
    evidence: { title: CATALOG_EVIDENCE_TITLES.aluminumStructures, edition: null,
      locator: `PDF ${record.page} 頁 部品の図(寸法)と質量の記入`, reference: '' },
    verification: 'manufacturer-catalog',
    verified: true,
    note: record.simplified.length > 0 ? `形は簡略(${record.simplified.join('・')})。質量は${massText}` : `質量は${massText}`,
    simplified: record.simplified,
  };
}

function familyBase(id: string, kindKey: string, diagram: CatalogFamily['diagram']): Pick<CatalogFamily, 'id' | 'group' | 'kindKey'
  | 'catalogRevision' | 'generatorRevision' | 'diagram'> {
  return { id, group: 'aluminumFrame', kindKey, catalogRevision: `${id}-2026-11-r1`, generatorRevision: GENERATOR_REVISION, diagram };
}

/** 1 個の質量(g)。行の massG(長さに依らない)。 */
function pieceMass(row: CatalogItemRow): number | null {
  const mass = row.dims.massG ?? NaN;
  return mass > 0 ? mass : null;
}

/** 行の鍵から生成された行を引く(族の rows と同じ鍵の行だけ)。 */
function recordLookup<T extends { readonly key: string }>(records: readonly T[]): (row: CatalogItemRow) => T | undefined {
  const byKey = new Map(records.map((record) => [record.key, record]));
  return (row) => byKey.get(row.key);
}

function barSection(row: CatalogItemRow): TSlotNutBarSection {
  return { headWidth: row.dims.headWidth ?? NaN, neckWidth: row.dims.neckWidth ?? NaN, neckHeight: row.dims.neckHeight ?? NaN,
    totalHeight: row.dims.totalHeight ?? NaN };
}

function barName(row: CatalogItemRow, values: Readonly<Record<string, string>>): string {
  return `${row.size}×${lengthText(values)}`;
}

export const T_SLOT_NUT_BAR_FAMILY: CatalogFamily = {
  ...familyBase('t-slot-nut-bar', 'catalog.frame.kind.nutBar', 'tSlotNutBar'),
  options: [lengthOptionSpec('1000')],
  stock: 'linear',
  rows: T_SLOT_NUT_BAR_RECORDS.map((record) => baseRow(record, { slot: record.slot, headWidth: record.headWidth,
    neckWidth: record.neckWidth, neckHeight: record.neckHeight, totalHeight: record.totalHeight, unitMassKgPerM: record.unitMassKgPerM },
  '単位質量の値')),
  build: (row, values) => {
    const profile = tSlotNutBarProfile(barSection(row));
    const length = lengthOf(values);
    if (profile === null || length === null || !(length.value > 0)) return null;
    return withName(buildProfileSection(profile, length), barName(row, values));
  },
  nominalVolume: (row, values) => {
    const profile = tSlotNutBarProfile(barSection(row));
    const length = lengthOf(values)?.value ?? NaN;
    return profile === null || !(length > 0) ? null : profile.areaMm2 * length;
  },
  // 単位質量(kg/m)× 長さ(mm)= 質量(g)。
  nominalMassG: (row, values) => {
    const length = lengthOf(values)?.value ?? NaN;
    const unitMass = row.dims.unitMassKgPerM ?? NaN;
    return length > 0 && unitMass > 0 ? unitMass * length : null;
  },
  sectionBounds: (row) => tSlotNutBarBounds(barSection(row)),
  partName: barName,
};

const nutRecord = recordLookup(T_SLOT_NUT_RECORDS);

/** 1 個のナットの形の寸法(主のねじ穴の位置と止めねじの穴は、行に有る時だけ)。 */
function slotNutDimensionsOf(record: TSlotNutRecord): SlotNutDimensions {
  return { thread: record.thread, flangeWidth: record.headWidth, length: record.length, flangeThickness: record.totalHeight - record.neckHeight,
    neckWidth: record.neckWidth, neckHeight: record.neckHeight,
    ...(record.holeOffset === undefined ? {} : { holeOffset: record.holeOffset }),
    ...(record.setScrewThread === undefined || record.setScrewOffset === undefined ? {}
      : { setScrew: { thread: record.setScrewThread, offset: record.setScrewOffset } }) };
}

function nutDimensions(row: CatalogItemRow): SlotNutDimensions | null {
  const record = nutRecord(row);
  return record === undefined ? null : slotNutDimensionsOf(record);
}

/**
 * 1 個のナットの行の dims。締結(frameSlotFastening)が読む鍵: holeOffset(長さの端の面から主のねじ穴の中心まで。無い行は length / 2)と、
 * slotPartHeightUnknown = 1(溝に入る所の高さが資料に無い行。totalHeight − neckHeight を深さとボルトの長さに使わない)。今の中央の行は鍵を持たない。
 */
function nutDims(record: TSlotNutRecord): Readonly<Record<string, number>> {
  const thread = findMetricThread(record.thread);
  return { slot: record.slot, headWidth: record.headWidth, neckWidth: record.neckWidth, neckHeight: record.neckHeight,
    totalHeight: record.totalHeight, length: record.length, massG: record.massG,
    ...(thread === undefined ? {} : { nominalDiameter: thread.diameter }),
    ...(record.holeOffset === undefined ? {} : { holeOffset: record.holeOffset }),
    ...(record.setScrewOffset === undefined ? {} : { setScrewOffset: record.setScrewOffset }),
    ...(record.slotPartHeightUnknown === true ? { slotPartHeightUnknown: 1 } : {}) };
}

/** めねじの表し方の欄を持つ(X-15f。欄が無い前の保存は省いた形)。 */
export const T_SLOT_NUT_FAMILY: CatalogFamily = withThreadRepresentationOption({
  ...familyBase('t-slot-nut', 'catalog.frame.kind.catalogNut', 'tSlotNut'),
  options: [],
  stock: 'count',
  rows: T_SLOT_NUT_RECORDS.map((record) => baseRow(record, nutDims(record), '資料の 1 個の値')),
  nominalVolume: (row) => {
    const dims = nutDimensions(row);
    return dims === null ? null : slotNutVolume(dims);
  },
  nominalMassG: pieceMass,
  partName: (row) => row.size,
}, (row, _values, representation) => {
  const dims = nutDimensions(row);
  const part = dims === null ? null : buildSlotNutPart(dims, representation);
  return part === null ? null : withName(part, row.size);
});

const roundRecord = recordLookup(ROUND_NUT_RECORDS);

function roundDimensions(row: CatalogItemRow): RoundNutDimensions | null {
  const record = roundRecord(row);
  return record === undefined ? null : { thread: record.thread, diameter: record.diameter, length: record.length,
    holePitch: record.holePitch, holeOffset: record.holeOffset };
}

export const ROUND_NUT_FAMILY: CatalogFamily = {
  ...familyBase('t-slot-round-nut', 'catalog.frame.kind.roundNut', 'roundNut'),
  options: [],
  stock: 'count',
  rows: ROUND_NUT_RECORDS.map((record) => baseRow(record, { slot: record.slot, diameter: record.diameter, length: record.length,
    holePitch: record.holePitch, holeOffset: record.holeOffset, massG: record.massG }, '資料の 1 個の値')),
  build: (row) => {
    const dims = roundDimensions(row);
    const part = dims === null ? null : buildRoundNutPart(dims);
    return part === null ? null : withName(part, row.size);
  },
  nominalVolume: (row) => {
    const dims = roundDimensions(row);
    return dims === null ? null : roundNutVolume(dims);
  },
  nominalMassG: pieceMass,
  partName: (row) => row.size,
};

/** 端のキャップの族の行: 長方形と L 形の行の後に、1 つの角が R のフレームに合うキャップの行(14f)を続ける。 */
const CAP_RECORDS: readonly FrameCapRecord[] = [...FRAME_CAP_RECORDS, ...ROUND_CORNER_CAP_RECORDS];
const capRecord = recordLookup(CAP_RECORDS);

function capDimensions(row: CatalogItemRow): FrameCapDimensions | null {
  const record = capRecord(row);
  return record === undefined ? null : { shape: record.shape, width: record.width, height: record.height, thickness: record.thickness,
    armWidth: record.armWidth ?? NaN, cornerRadius: record.cornerRadius, ...(record.largeRadius === undefined ? {} : { largeRadius: record.largeRadius }),
    ...(record.angleDegrees === undefined ? {} : { angleDegrees: record.angleDegrees }) };
}

/** 付属ねじの呼び。板の穴・取付け脚・組部品の形には使わない。 */
const FRAME_CAP_LOCK_BOLTS = new Map<string, readonly [diameter: number, length: number]>([
  ['s6-20x20-lock', [3, 8]],
  ['s6-40x20-lock', [3, 8]],
  ['s8-30x30-lock', [4, 12]],
  ['s8-60x30-lock', [4, 12]],
  ['s8-50x50-lock', [4, 12]],
  ['s10-40x40-lock', [5, 16]],
  ['s10-45x45-lock', [6, 18]],
  ['s10-50x50-lock', [6, 18]],
  ['s10-60x45-lock', [6, 18]],
  ['s10-80x40-lock', [5, 16]],
  ['s10-90x45-lock', [6, 18]],
]);

// Explicit fits verified in the catalog. These references are independent of how cap geometry is generated.
const VERIFIED_CAP_FRAME_KEYS: ReadonlyMap<string, readonly string[]> = new Map([
  ['s6-60x40', ['s6-40x60-t2s3']],
  ['s10-60x45-lock', ['s10-45x60-t1s1']],
  ['s10-60x60', ['s10-60x60']],
  // The 17.4 g 80×80 cap is named for the one registered 80×80 frame with one slot on each face (page 201).
  ['s10-80x80-17.4g', ['s10-80x80']],
  // The plain 100×50 and 100×100 caps and the 22.1 g 80×80 cap match by outline and groove width: the catalogue does not single
  // out one registered frame for them.
  ['s10-100x50-m10', ['s10-50x100-light-h8.5']],
  ['s10-100x100-m10', ['s10-100x100-light-h8.5']],
  // The dedicated M12 support section is not currently registered.
  ['s10-90x90-m12', []],
]);

function frameCapRow(record: FrameCapRecord): CatalogItemRow {
  const fitsFrameKeys = record.fitsFrameKeys ?? VERIFIED_CAP_FRAME_KEYS.get(record.key);
  const lockBolt = FRAME_CAP_LOCK_BOLTS.get(record.key);
  const details = lockBolt === undefined ? record : { ...record, simplified: [...record.simplified, '付属のロックボルト'] };
  return {
    ...baseRow(details, { slot: record.slot, ...(record.angleDegrees === undefined ? { width: record.width, height: record.height } : {}),
      thickness: record.thickness, ...(record.armWidth === null ? {} : { armWidth: record.armWidth }),
      ...(record.angleDegrees === undefined
        ? (record.largeRadius === undefined ? { cornerRadius: record.cornerRadius } : { largeRadius: record.largeRadius })
        : { capHostNominalWidth: record.width, capHostSectionAngle: record.angleDegrees }),
      ...(lockBolt === undefined ? {} : { capLockBoltDiameter: lockBolt[0], capLockBoltLength: lockBolt[1] }), massG: record.massG }, '資料の 1 個の値'),
    ...(fitsFrameKeys === undefined ? {} : { fitsFrameKeys }),
  };
}

export const FRAME_CAP_FAMILY: CatalogFamily = {
  ...familyBase('t-slot-frame-cap', 'catalog.frame.kind.cap', 'frameCap'),
  options: [],
  stock: 'count',
  rows: CAP_RECORDS.map(frameCapRow),
  build: (row) => {
    const dims = capDimensions(row);
    const part = dims === null ? null : buildFrameCapPart(dims);
    return part === null ? null : withName(part, row.size);
  },
  nominalVolume: (row) => {
    const dims = capDimensions(row);
    const profile = dims === null ? null : frameCapProfile(dims);
    return dims === null || profile === null ? null : profile.areaMm2 * dims.thickness;
  },
  nominalMassG: pieceMass,
  partName: (row) => row.size,
};

const plateRecord = recordLookup(FLAT_PLATE_RECORDS);

function plateDimensions(row: CatalogItemRow): FlatPlateDimensions | null {
  const record = plateRecord(row);
  return record === undefined ? null : { length: record.length, width: record.width, thickness: record.thickness, chamfer: record.chamfer,
    holeDiameter: record.holeDiameter, holesX: record.holesX, holesY: record.holesY };
}

export const FLAT_PLATE_FAMILY: CatalogFamily = {
  ...familyBase('t-slot-flat-plate', 'catalog.frame.kind.flatPlate', 'flatPlate'),
  options: [],
  stock: 'count',
  // 質量は資料の値。検算(形の体積 × 密度)と合わない行は massG を持たず、部品表は形 × 密度で出す。
  rows: FLAT_PLATE_RECORDS.map((record) => baseRow(record, { slot: record.slot, length: record.length, width: record.width,
    thickness: record.thickness, chamfer: record.chamfer, holeDiameter: record.holeDiameter, holeCount: record.holesX.length * record.holesY.length,
    ...(record.massG === null ? {} : { massG: record.massG }) },
  record.massG === null ? '形の体積 × 密度(資料の質量は検算と合わない)' : '資料の 1 個の値')),
  build: (row) => {
    const dims = plateDimensions(row);
    const part = dims === null ? null : buildFlatPlatePart(dims);
    return part === null ? null : withName(part, row.size);
  },
  nominalVolume: (row) => {
    const dims = plateDimensions(row);
    const profile = dims === null ? null : flatPlateProfile(dims);
    return dims === null || profile === null ? null : profile.areaMm2 * dims.thickness;
  },
  nominalMassG: pieceMass,
  partName: (row) => row.size,
};

/** 質量の説明の語(資料の値か、検算と合わない・読みが確かでないので形 × 密度か)。 */
function massTextOf(massG: number | null): string {
  return massG === null ? '形の体積 × 密度(資料の質量は検算と合わないか、読みで確かでない)' : '資料の 1 個の値';
}

const shapedRecord = recordLookup(SHAPED_PLATE_RECORDS);

function shapedDimensions(row: CatalogItemRow): ShapedPlateDimensions | null {
  const record = shapedRecord(row);
  return record === undefined ? null : { outline: record.outline, thickness: record.thickness, holeDiameter: record.holeDiameter,
    holes: record.holes };
}

export const SHAPED_PLATE_FAMILY: CatalogFamily = {
  ...familyBase('t-slot-shaped-plate', 'catalog.frame.kind.shapedPlate', 'shapedPlate'),
  options: [],
  stock: 'count',
  rows: SHAPED_PLATE_RECORDS.map((record) => baseRow(record, { slot: record.slot, thickness: record.thickness, holeDiameter: record.holeDiameter,
    holeCount: record.holes.length, ...(record.massG === null ? {} : { massG: record.massG }) }, massTextOf(record.massG))),
  build: (row) => {
    const dims = shapedDimensions(row);
    const part = dims === null ? null : buildShapedPlatePart(dims);
    return part === null ? null : withName(part, row.size);
  },
  nominalVolume: (row) => {
    const dims = shapedDimensions(row);
    const profile = dims === null ? null : shapedPlateProfile(dims);
    return dims === null || profile === null ? null : profile.areaMm2 * dims.thickness;
  },
  nominalMassG: pieceMass,
  partName: (row) => row.size,
};

/**
 * L 形のブラケットの族の行: 2 本の読みで両脚の穴が決まった行(framePartRows.ts)の後に、寝た脚の穴を作らない行(hardBracketRows.ts)、
 * その後にダイカストの本体の寝た脚の穴を作らない行(dBracketRows.ts)、その後に立つ脚の穴を作らない平らな L 形の行(extraAngleBracketRows.ts)。
 */
const ANGLE_RECORDS: readonly AngleBracketRecord[] = [...ANGLE_BRACKET_RECORDS, ...HARD_BRACKET_RECORDS, ...D_BRACKET_RECORDS,
  ...EXTRA_ANGLE_BRACKET_RECORDS];
const angleRecord = recordLookup(ANGLE_RECORDS);

function angleDimensions(row: CatalogItemRow): AngleBracketCatalogDimensions | null {
  const record = angleRecord(row);
  return record === undefined ? null : { legA: record.legA, legB: record.legB, width: record.width, thickness: record.thickness,
    holeDiameter: record.holeDiameter, alongA: record.alongA, acrossA: record.acrossA, alongB: record.alongB, acrossB: record.acrossB };
}

/**
 * 図面で穴の列が分かるが、その列の幅位置が決まらず CAD の穴を作っていない行。
 * 角の反対側の外面から列までの距離 (mm)。穴数は図面の取付穴だけを数える。
 */
const OMITTED_MOUNT_HOLES = new Map<string, readonly [leg: 'A' | 'B', count: number, centers: readonly number[]]>([
  ['s10-80x80x70-t14-hb4-rib-aluminum', ['A', 4, [24, 70]]],
  ['s10-80x80x75-t14-hb4-rib-aluminum', ['A', 4, [24, 70]]],
  ['s10-80x80x80-t14-hb4-rib-aluminum', ['A', 4, [24, 70]]],
  ['s10-51x40x20-t14-ha1-aluminum', ['B', 1, [22.5]]],
  ['s10-51x40x65-t14-ha2-aluminum', ['B', 2, [22.5]]],
  ['s10-51x40x25-t14-ha1-aluminum', ['B', 1, [25]]],
  ['s10-51x40x70-t14-ha2-aluminum', ['B', 2, [25]]],
]);

/** 寸法表に穴中心の範囲を渡す。along は角の外面から、across は幅の Z=0 側から測る。 */
function mountCenterRange(key: string, centers: readonly number[]): Readonly<Record<string, number>> {
  const first = centers[0];
  const last = centers.at(-1);
  if (first === undefined || last === undefined) return {};
  return first === last ? { [key]: first } : { [key]: first, [`${key}Last`]: last };
}

function angleMountDims(record: AngleBracketRecord): Readonly<Record<string, number>> {
  const { alongA, acrossA, alongB, acrossB } = record;
  const countA = alongA.length * acrossA.length;
  const countB = alongB.length * acrossB.length;
  const omitted = OMITTED_MOUNT_HOLES.get(record.key);
  return {
    angleHoleCountA: countA, angleHoleCountB: countB,
    ...mountCenterRange('angleAlongA', alongA), ...mountCenterRange('angleAcrossA', acrossA),
    ...mountCenterRange('angleAlongB', alongB), ...mountCenterRange('angleAcrossB', acrossB),
    ...(omitted === undefined ? {} : {
      [`angleDrawingCount${omitted[0]}`]: omitted[1],
      ...mountCenterRange(`angleDrawingAlong${omitted[0]}`, omitted[2]),
    }),
  };
}

export const ANGLE_BRACKET_CATALOG_FAMILY: CatalogFamily = {
  ...familyBase('t-slot-angle-bracket', 'catalog.frame.kind.angleBracketCatalog', 'angleBracketCatalog'),
  options: [],
  stock: 'count',
  // リブつきの形はリブを省くので、質量は資料の値(形 × 密度より実物に近い)。一定の幅の形は検算と合う時だけ資料の値。
  // 寝た脚の穴を作らない行は、資料の質量が形 × 密度より軽い時だけ入れてある(道具が確かめた。補強の抜き穴を作らない行の決まり)。
  rows: ANGLE_RECORDS.map((record) => baseRow(record, { slot: record.slot, legA: record.legA, legB: record.legB, width: record.width,
    thickness: record.thickness, holeDiameter: record.holeDiameter, ...angleMountDims(record), ...(record.massG === null ? {} : { massG: record.massG }) },
  massTextOf(record.massG))),
  build: (row) => {
    const dims = angleDimensions(row);
    const part = dims === null ? null : buildAngleBracketCatalogPart(dims);
    return part === null ? null : withName(part, row.size);
  },
  nominalVolume: (row) => {
    const dims = angleDimensions(row);
    return dims === null ? null : angleBracketCatalogVolume(dims);
  },
  nominalMassG: pieceMass,
  partName: (row) => row.size,
};

/**
 * ベースの板の族の行: 穴の決まった板の後に、ボス付きの板(取付け穴は作らず印。統括の決定 2026-11-18 13:4x の (1))、その後に 39 回目の
 * 2 本の読みで外形・穴の並び・材質・質量が揃った長方形の板(extraFootBaseRows.ts。穴の位置の鎖を道具が読み解いて照らした)。
 */
type DocumentedFootBaseCounterbore = NonNullable<FootBaseDimensions['counterbore']>
  & Pick<FootBaseRecord, 'adjusterThreadDiameter'>;
const FOOT_BASE_COUNTERBORES = new Map<string, DocumentedFootBaseCounterbore>([
  ['foot-59x25x12-h2-d9-stainless-130g', { diameter: 14, depth: 8.5 }],
  ['foot-59x25x12-h2-d9-steel-130g', { diameter: 14, depth: 8.5, adjusterThreadDiameter: 12 }],
  ['foot-59x25x12-h2-d9-steel-137g', { diameter: 14, depth: 8.5, adjusterThreadDiameter: 8 }],
  ['foot-78x38x16-h2-d14-steel', { diameter: 20, depth: 12.5 }],
  ['foot-78x38x16-h2-d14-stainless', { diameter: 20, depth: 12.5 }],
  ['foot-79x75x16-h4-d9-steel-723g', { diameter: 14, depth: 8.5 }],
  ['foot-79x75x16-h4-d9-stainless-729g', { diameter: 14, depth: 8.5 }],
]);
const FOOT_BASE_ROWS: readonly FootBaseRecord[] = [
  ...FOOT_BASE_RECORDS.flatMap((record): readonly FootBaseRecord[] => {
    const counterbore = FOOT_BASE_COUNTERBORES.get(record.key);
    if (counterbore === undefined) return [record];
    const name = record.size.replace(/（質量 [0-9.]+ g）$/u, '');
    const { adjusterThreadDiameter, ...cut } = counterbore;
    const thread = adjusterThreadDiameter === undefined ? '' : `（アジャスターのめねじ M${adjusterThreadDiameter}）`;
    const detailed = {
      ...record,
      key: `${record.key}-cb${cut.diameter}x${cut.depth}`,
      size: `${name}（座ぐり φ${cut.diameter}・深さ ${cut.depth}）${thread}`,
      counterbore: cut,
      ...(adjusterThreadDiameter === undefined ? {} : { adjusterThreadDiameter }),
      massG: null,
      simplified: ['アジャスターのめねじ'],
    };
    return [record, detailed];
  }),
  ...BOSS_FOOT_RECORDS, ...EXTRA_FOOT_BASE_RECORDS, ...CHAMFERED_FOOT_BASE_RECORDS,
];
const baseRecord = recordLookup(FOOT_BASE_ROWS);
const BOSS_FOOT_KEY = 'base-75x75x10-boss25-aluminum';
const BLACK_BOSS_FOOT_KEY = 'base-75x75x10-boss25-aluminum-black-electrocoat';

function footBaseWithFinish(record: FootBaseRecord): readonly CatalogItemRow[] {
  const row = footBaseRow(record);
  return record.key !== BOSS_FOOT_KEY ? [row] : [row, {
    ...row,
    key: BLACK_BOSS_FOOT_KEY,
    size: `${row.size}（黒色電着塗装）`,
    materialLabel: 'アルミダイカスト（黒色電着塗装）',
    placementColor: '#303030',
  }];
}


function baseDimensions(row: CatalogItemRow): FootBaseDimensions | null {
  const record = baseRecord(row.key === BLACK_BOSS_FOOT_KEY ? { ...row, key: BOSS_FOOT_KEY } : row);
  return record === undefined ? null : { width: record.width, depth: record.depth, thickness: record.thickness, holes: record.holes,
    ...(record.outline === undefined ? {} : { outline: record.outline }), ...(record.bosses === undefined ? {} : { bosses: record.bosses }),
    ...(record.counterbore === undefined ? {} : { counterbore: record.counterbore }) };
}

function footBaseDrillingDimensions(record: FootBaseRecord): Readonly<Record<string, number>> {
  const { holes, bosses, adjusterThreadDiameter } = record;
  const boss = bosses?.length === 1 ? bosses[0] : undefined;
  if (boss === undefined) {
    const diameter = holes[0]?.[2];
    const uniformDiameter = diameter !== undefined && (record.counterbore !== undefined || EXTRA_FOOT_BASE_RECORDS.includes(record))
      && holes.every(([, , bore]) => bore === diameter);
    return { holeCount: holes.length, ...(uniformDiameter ? { holeDiameter: diameter } : {}),
      ...(record.counterbore === undefined || adjusterThreadDiameter === undefined ? {} : { adjusterThreadDiameter }) };
  }
  return { bossDiameter: boss.diameter, bossHeight: boss.top - boss.bottom,
    footBaseBossBelowPlate: 0 - boss.bottom, footBaseBossAbovePlate: boss.top - record.thickness,
    bossCenterX: boss.x, bossCenterY: boss.y,
    ...(record.key !== 'base-75x75x10-boss25-aluminum' ? {} : {
      footDrawingOuterHoleCount: 7, footDrawingOuterHoleDiameter: 6,
      footDrawingInnerHoleCount: 4, footDrawingInnerHoleDiameter: 7, footDrawingCornerRadius: 4.5,
    }),
    ...(adjusterThreadDiameter === undefined ? {} : { adjusterThreadDiameter }),
    ...(holes.length === 0 ? {} : { holeCount: holes.length }) };
}

function footBaseRow(record: FootBaseRecord): CatalogItemRow {
  const bore = record.counterbore;
  return {
    ...baseRow(record, { width: record.width, depth: record.depth, thickness: record.thickness, ...footBaseDrillingDimensions(record),
      ...(bore === undefined ? {} : { counterboreDiameter: bore.diameter, counterboreDepth: bore.depth }),
      ...(record.massG === null ? {} : { massG: record.massG }) }, massTextOf(record.massG)),
    ...(record.materialText === undefined ? {} : { materialLabel: record.materialText }),
    ...(FOOT_BASE_COUNTERBORES.has(record.key) ? { listed: false } : {}),
  };
}

export const FOOT_BASE_FAMILY: CatalogFamily = {
  ...familyBase('t-slot-foot-base', 'catalog.frame.kind.footBase', 'footBase'),
  options: [],
  stock: 'count',
  rows: FOOT_BASE_ROWS.flatMap(footBaseWithFinish),
  build: (row) => {
    const dims = baseDimensions(row);
    const part = dims === null ? null : buildFootBasePart(dims);
    return part === null ? null : withName(part, row.size);
  },
  nominalVolume: (row) => {
    const dims = baseDimensions(row);
    return dims === null ? null : footBaseVolume(dims);
  },
  nominalMassG: pieceMass,
  partName: (row) => row.size,
};

/**
 * アジャスターの族の行: 読みで決まった行(framePartRows.ts)の後に、39 回目の 2 本の読みで揃った型番の行(extraAdjusterRows.ts。
 * 底部から六角部の上までを 1 つの寸法で書いた型番は、六角部を持たず皿の円柱 1 つで表す。統括の指示 2026-11-19 21:3x)。
 */
const ADJUSTERS: readonly AdjusterRecord[] = [...ADJUSTER_RECORDS, ...EXTRA_ADJUSTER_RECORDS];
const adjusterRecord = recordLookup(ADJUSTERS);

function adjusterPadDims(record: AdjusterRecord): Readonly<Record<string, number>> {
  if (record.padDiameter !== undefined) return { padDiameter: record.padDiameter };
  const plate = record.platePad;
  const [shaftCenterX, shaftCenterY] = adjusterShaftCenter(plate);
  return { padWidth: plate.width, padDepth: plate.depth, holeCount: plate.holes.length, shaftCenterX, shaftCenterY };
}

function adjusterRow(record: AdjusterRecord): CatalogItemRow {
  const thread = findMetricThread(record.thread);
  return baseRow(record, { ...adjusterPadDims(record), padThickness: record.padThickness, threadLength: record.threadLength,
    ...(thread === undefined ? {} : { nominalDiameter: thread.diameter }),
    ...(record.hexHeight === undefined ? {} : { hexHeight: record.hexHeight }), massG: record.massG }, '資料の 1 個の値');
}

/** おねじの表し方の欄を持つ(X-15f。欄が無い前の保存は省いた形)。 */
export const ADJUSTER_FAMILY: CatalogFamily = withThreadRepresentationOption({
  ...familyBase('t-slot-adjuster', 'catalog.frame.kind.adjuster', 'adjuster'),
  options: [],
  stock: 'count',
  rows: ADJUSTERS.map(adjusterRow),
  nominalVolume: (row) => {
    const record = adjusterRecord(row);
    return record === undefined ? null : adjusterVolume(record);
  },
  nominalMassG: pieceMass,
  partName: (row) => row.size,
}, (row, _values, representation) => {
  const record = adjusterRecord(row);
  const part = record === undefined ? null : buildAdjusterPart(record, representation);
  return part === null ? null : withName(part, row.size);
});
