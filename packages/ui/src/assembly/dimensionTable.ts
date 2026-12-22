/**
 * 規格部品の選ぶ窓の寸法の図と表(K-07c)の元: 選んだ行の寸法の表の行と、線図を作る部品文書の作り方。
 * 表に出すのは、名前と単位を決めた鍵(下の白の一覧)だけ。族の行の `dims` には印の数(車輪の止めの有無など)・穴や溝の番号つきの座標・
 * 系列の番号も入るので、一覧に無い鍵は出さない(意味を確かめていない数を寸法として見せない)。並びは行の順。
 * 今の 8 分類(締結部品 6・軸受・鋼材)の行は `dims` を持たないので、分類ごとに行の型の欄から同じ鍵の名前の表を作る。
 * 行は JIS の記号を持たないので、表は日本語の名前・値・単位の 3 列にする(設計 wip/k07c-design.md §1)。
 */
import { evaluateExpression } from '@pointercad/expression';
import {
  ALL_DEEP_GROOVE_BALL_BEARINGS, buildStandardPartFromSource, CATALOG_FAMILY_ID, CHANNEL_TABLE, createCatalogItemSource, EQUAL_ANGLE_TABLE,
  type CatalogRegistry, type FastenerDimensionSeries, HEX_BOLT_TABLE, HEX_NUT_TABLE, H_BEAM_TABLE, PAN_HEAD_SCREW_TABLE,
  type PartDocument, PLAIN_WASHER_TABLE, simplifiedPartsOf, SOCKET_HEAD_CAP_SCREW_TABLE, SPRING_WASHER_TABLE, type SteelProduct,
  type ThreadSeries,
} from '@pointercad/model';

import { messageKeyOr } from './catalogFamilyChoices.js';
import { familyOutlineDimensions } from './catalogDimensionFocus.js';
import type { MessageKey } from '../i18n/t.js';
import { defaultLengthSource } from './catalogSearch.js';
import { commitStandardPartChoice, type StandardPartCategory, type StandardPartChoice } from './standardPartPicker.js';

type LoadedFamily = NonNullable<ReturnType<CatalogRegistry['loaded']>>;
type FamilyRow = LoadedFamily['rows'][number];
type DimensionUnit = 'mm' | 'g' | 'kg/m' | 'kg/m²' | 'mm²' | 'cm²' | 'cm³' | 'cm⁴' | '°' | '';

interface DimensionRow {
  /** 行の鍵(族の dims の鍵、今の 8 分類は同じ名前に揃えた鍵)。 */
  readonly key: string;
  readonly label: MessageKey;
  readonly value: number;
  readonly unit: DimensionUnit;
  readonly source?: DimensionFocus['source'];
}

/**
 * 表の下の印(族の行だけ。今の 8 分類と鋼材の窓は要確認の 1 行を窓が出しているので重ねない)。要確認は理由の文、簡略は簡略にした所の一覧、
 * 寸法を確かめた鋼材の行は、寸法の要確認だけを外し、行の但し書き(角部・現物・供給・溶接ビード・実測値の入力など)をそのまま、
 * 角の実測値で描いている鋼材の行は、その事と、参考の角の文を除いた但し書き、
 * 道具の画面の値は、資料に記入が無く参考にした組立用の道具の画面の値で入れた寸法の名前の鍵の一覧。
 */
type DimensionMark =
  | { readonly kind: 'unverified' | 'confirmed' | 'measuredCorners' | 'simplified'; readonly parts: readonly string[] }
  | { readonly kind: 'toolScreen'; readonly parts: readonly MessageKey[] };

export type DimensionFigureAxis = 'width' | 'height';
export interface DimensionFocus {
  readonly key: string;
  readonly unit: string;
  readonly source: 'row' | 'option';
  readonly rowKey?: string;
}

export interface DimensionFigurePart {
  /** 同じ鍵なら同じ部品文書になる鍵(線図を覚える鍵)。 */
  readonly key: string;
  /** 線図を作る部品文書(置く時と同じ道で作る)。作れない時は null。 */
  readonly build: () => PartDocument | null;
  readonly expandedMetalLongSide?: string;
  readonly rows: readonly DimensionRow[];
  readonly marks: readonly DimensionMark[];
  readonly outlineDimensions?: readonly { readonly axis: DimensionFigureAxis; readonly key: string;
    readonly source: DimensionFocus['source']; readonly valueMm: number }[];
}

const L = (label: MessageKey, unit: DimensionUnit = 'mm') => ({ label, unit });

/** 表に出す鍵と、その名前・単位。ここに無い鍵は出さない。 */
const DIMENSION_LABELS: ReadonlyMap<string, { readonly label: MessageKey; readonly unit: DimensionUnit }> = new Map([
  ['countersinkAngle', L('numericInput.field.countersinkAngle', '°')],
  ['nominalDiameter', L('catalog.dimension.nominalDiameter')], ['diameter', L('catalog.dimension.diameter')],
  ['innerDiameter', L('catalog.dimension.innerDiameter')], ['boreDiameter', L('catalog.dimension.innerDiameter')],
  ['outerDiameter', L('catalog.dimension.outerDiameter')], ['outsideDiameter', L('catalog.dimension.outerDiameter')],
  ['appliedDiameter', L('catalog.dimension.grooveSeatDiameter')],
  ['grooveSeatExact', L('catalog.dimension.grooveSeatExact')],
  ['grooveEndMinimum', L('catalog.dimension.grooveEndMinimum')],
  ['grooveEndDistance', L('catalog.mechanical.grooveShaft.endDistance')],
  ['boltCircleDiameter', L('catalog.dimension.boltCircleDiameter')],
  ['mountingHoleDiameter', L('catalog.dimension.mountingHoleDiameter')],
  ['grooveLength', L('catalog.mechanical.keywayShaft.length')],
  ['grooveDiameter', L('catalog.dimension.grooveShaftDiameter')], ['grooveWidth', L('catalog.dimension.grooveShaftWidth')],
  ['openingWidth', L('catalog.dimension.openingWidth')], ['openingAngle', L('catalog.dimension.openingAngle', '°')],
  ['grooveBottomDiameter', L('catalog.dimension.grooveBottomDiameter')],
  ['grooveOuterEdgeSpan', L('catalog.dimension.grooveOuterEdgeSpan')],
  ['width', L('catalog.dimension.width')], ['height', L('catalog.dimension.height')], ['depth', L('catalog.dimension.depth')],
  ['datumWidth', L('catalog.dimension.datumWidth')],
  ['faceWidth', L('catalog.dimension.faceWidth')],
  ['minimumDatumDiameter', L('catalog.dimension.minimumDatumDiameter')],
  ['grooveMouthRadiusMin', L('catalog.dimension.grooveMouthRadiusMin')],
  ['grooveMouthRadiusMax', L('catalog.dimension.grooveMouthRadiusMax')],
  ['grooveRootRadiusMin', L('catalog.dimension.grooveRootRadiusMin')],
  ['grooveRootRadiusMax', L('catalog.dimension.grooveRootRadiusMax')],
  ['rimEdgeRadiusMin', L('catalog.dimension.rimEdgeRadiusMin')],
  ['rimEdgeRadiusMax', L('catalog.dimension.rimEdgeRadiusMax')],
  ['nominalWidth', L('catalog.dimension.nominalWidth')], ['faceWidthMin', L('catalog.dimension.faceWidthMin')],
  ['length', L('catalog.dimension.length')], ['overallLength', L('catalog.dimension.overallLength')],
  ['totalHeight', L('catalog.dimension.totalHeight')], ['thickness', L('catalog.dimension.thickness')],
  ['freeHeight', L('catalog.dimension.springFreeHeight')], ['effectiveHeight', L('catalog.dimension.springEffectiveHeight')],
  ['wallThickness', L('catalog.dimension.wallThickness')], ['webThickness', L('catalog.dimension.webThickness')],
  ['flangeThickness', L('catalog.dimension.flangeThickness')], ['flangeDiameter', L('catalog.dimension.flangeDiameter')],
  ['normalModule', L('catalog.dimension.gearNormalModule')], ['addendum', L('catalog.dimension.gearAddendum')],
  ['dedendum', L('catalog.dimension.gearDedendum')],
  ['teeth', L('catalog.mechanical.measuredSprocket.teeth', '')], ['pitchDiameter', L('catalog.dimension.pitchDiameter')],
  ['rootDiameter', L('catalog.mechanical.measuredSprocket.rootDiameter')],
  ['pitch', L('catalog.dimension.pitch')], ['threadPitch', L('catalog.dimension.pitch')],
  ['acrossFlats', L('catalog.dimension.acrossFlats')], ['headDiameter', L('catalog.dimension.headDiameter')],
  ['headHeight', L('catalog.dimension.headHeight')], ['headWidth', L('catalog.dimension.headWidth')],
  ['socketWidth', L('catalog.dimension.socketWidth')], ['socketDepth', L('catalog.dimension.socketDepth')],
  ['recessNumber', L('catalog.dimension.recessNumber', '')], ['threadLength', L('catalog.dimension.threadLength')],
  ['threadLengthMin', L('catalog.dimension.threadLengthMin')], ['heightMax', L('catalog.dimension.heightMax')],
  ['heightMin', L('catalog.dimension.heightMin')], ['lengthMin', L('catalog.dimension.lengthMin')],
  ['lengthMax', L('catalog.dimension.lengthMax')], ['minimumChamfer', L('catalog.dimension.minimumChamfer')],
  ['minimumChamferR1', L('catalog.dimension.minimumChamferR1')], ['chamfer', L('catalog.dimension.chamfer')],
  ['crossSection', L('catalog.dimension.crossSection')], ['innerRingWidth', L('catalog.dimension.innerRingWidth')],
  ['outerRingWidth', L('catalog.dimension.outerRingWidth')], ['rollerInscribedDiameter', L('catalog.dimension.rollerInscribedDiameter')],
  ['studDiameter', L('catalog.dimension.studDiameter')], ['studLength', L('catalog.dimension.studLength')],
  ['legA', L('catalog.dimension.legA')], ['legB', L('catalog.dimension.legB')],
  ['innerRadius', L('catalog.dimension.innerRadius')], ['tipRadius', L('catalog.dimension.tipRadius')],
  ['outerCornerRadius', L('catalog.dimension.outerCornerRadius')], ['innerCornerRadius', L('catalog.dimension.innerCornerRadius')],
  ['cornerRadius', L('catalog.dimension.cornerRadius')], ['largeRadius', L('catalog.dimension.largeRadius')],
  ['centerHole', L('catalog.dimension.centerHole')],
  ['capLockBoltDiameter', L('catalog.dimension.capLockBoltDiameter')], ['capLockBoltLength', L('catalog.dimension.capLockBoltLength')],
  ['capHostNominalWidth', L('catalog.dimension.capHostNominalWidth')],
  ['capHostSectionAngle', L('catalog.dimension.capHostSectionAngle', '°')],
  ['bossDiameter', L('catalog.dimension.bossDiameter')], ['bossHeight', L('catalog.dimension.bossHeight')],
  ['footBaseBossBelowPlate', L('catalog.dimension.bossBelowPlate')], ['footBaseBossAbovePlate', L('catalog.dimension.bossAbovePlate')],
  ['bossCenterX', L('catalog.dimension.bossCenterX')], ['bossCenterY', L('catalog.dimension.bossCenterY')],
  ['adjusterThreadDiameter', L('catalog.dimension.adjusterThreadDiameter')],
  ['footDrawingOuterHoleCount', L('catalog.dimension.footDrawingOuterHoleCount', '')],
  ['footDrawingOuterHoleDiameter', L('catalog.dimension.footDrawingOuterHoleDiameter')],
  ['footDrawingInnerHoleCount', L('catalog.dimension.footDrawingInnerHoleCount', '')],
  ['footDrawingInnerHoleDiameter', L('catalog.dimension.footDrawingInnerHoleDiameter')],
  ['footDrawingCornerRadius', L('catalog.dimension.footDrawingCornerRadius')],
  ['mountingThreadDiameter', L('catalog.dimension.mountingThreadDiameter')],
  ['mountingThreadFromEnd', L('catalog.dimension.mountingThreadFromEnd')],
  ['mountingThreadFromSide', L('catalog.dimension.mountingThreadFromSide')],
  ['slotPitch', L('catalog.dimension.slotPitch')], ['slotOpening', L('catalog.dimension.slotOpening')],
  ['slotInnerWidth', L('catalog.dimension.slotInnerWidth')], ['slotDepth', L('catalog.dimension.slotDepth')],
  ['slotWidth', L('catalog.dimension.slotWidth')], ['holeDiameter', L('catalog.dimension.holeDiameter')],
  ['counterboreDiameter', L('numericInput.field.counterboreDiameter')], ['counterboreDepth', L('numericInput.field.counterboreDepth')],
  ['holePitch', L('catalog.dimension.holePitch')], ['holeCount', L('catalog.dimension.holeCount', '')],
  ['angleHoleCountA', L('catalog.dimension.angleHoleCountA', '')],
  ['angleHoleCountB', L('catalog.dimension.angleHoleCountB', '')],
  ['angleAlongA', L('catalog.dimension.angleAlongA')],
  ['angleAlongALast', L('catalog.dimension.angleAlongALast')],
  ['angleAcrossA', L('catalog.dimension.angleAcrossA')],
  ['angleAcrossALast', L('catalog.dimension.angleAcrossALast')],
  ['angleAlongB', L('catalog.dimension.angleAlongB')],
  ['angleAlongBLast', L('catalog.dimension.angleAlongBLast')],
  ['angleAcrossB', L('catalog.dimension.angleAcrossB')],
  ['angleAcrossBLast', L('catalog.dimension.angleAcrossBLast')],
  ['angleDrawingCountA', L('catalog.dimension.angleDrawingCountA', '')],
  ['angleDrawingCountB', L('catalog.dimension.angleDrawingCountB', '')],
  ['angleDrawingAlongA', L('catalog.dimension.angleDrawingAlongA')],
  ['angleDrawingAlongALast', L('catalog.dimension.angleDrawingAlongALast')],
  ['angleDrawingAlongB', L('catalog.dimension.angleDrawingAlongB')],
  ['blockTopU', L('catalog.dimension.blockTopU')],
  ['blockTopV', L('catalog.dimension.blockTopV')],
  ['blockTopDiameter', L('catalog.dimension.blockTopDiameter')],
  ['blockTopBoreDiameter', L('catalog.dimension.blockTopBoreDiameter')],
  ['blockTopBoreDepth', L('catalog.dimension.blockTopBoreDepth')],
  ['blockFrontU', L('catalog.dimension.blockFrontU')],
  ['blockFrontV', L('catalog.dimension.blockFrontV')],
  ['blockFrontDiameter', L('catalog.dimension.blockFrontDiameter')],
  ['blockFrontBoreDiameter', L('catalog.dimension.blockFrontBoreDiameter')],
  ['blockFrontBoreDepth', L('catalog.dimension.blockFrontBoreDepth')],
  ['plateThickness', L('catalog.dimension.plateThickness')], ['plateWidth', L('catalog.dimension.plateWidth')],
  ['plateDepth', L('catalog.dimension.plateDepth')], ['wheelDiameter', L('catalog.dimension.wheelDiameter')],
  ['wheelWidth', L('catalog.dimension.wheelWidth')], ['stemDiameter', L('catalog.dimension.stemDiameter')],
  ['stemLength', L('catalog.dimension.stemLength')], ['padDiameter', L('catalog.dimension.padDiameter')],
  ['padWidth', L('catalog.dimension.padWidth')], ['padDepth', L('catalog.dimension.padDepth')],
  ['shaftCenterX', L('catalog.dimension.shaftCenterX')], ['shaftCenterY', L('catalog.dimension.shaftCenterY')],
  ['padThickness', L('catalog.dimension.padThickness')], ['contactAngle', L('catalog.dimension.contactAngle', '°')],
  ['massG', L('catalog.dimension.mass', 'g')], ['unitMassKgPerM', L('catalog.dimension.unitMass', 'kg/m')],
  ['massKgPerM2', L('catalog.dimension.areaMass', 'kg/m²')], ['areaMm2', L('catalog.dimension.area', 'mm²')],
  ['areaCm2', L('catalog.dimension.area', 'cm²')], ['ixCm4', L('catalog.dimension.ix', 'cm⁴')],
  ['iyCm4', L('catalog.dimension.iy', 'cm⁴')], ['zxCm3', L('catalog.dimension.zx', 'cm³')], ['zyCm3', L('catalog.dimension.zy', 'cm³')],
]);

/**
 * この表が寸法の鍵に付ける名前の鍵(表に出さない鍵は undefined)。同じ窓の寸法の欄(`CatalogDimensionFields.tsx`)が、
 * 種類をまたぐ共通の名前に表の名前を補う時に引く。
 */
export function dimensionTableLabel(key: string): MessageKey | undefined {
  return dimensionTableColumn(key)?.label;
}

export function dimensionTableColumn(key: string): { readonly label: MessageKey; readonly unit: DimensionUnit } | undefined {
  return DIMENSION_LABELS.get(key);
}

/** 寸法の鍵と値から表の行(白の一覧の鍵で、有限の数の物だけ。並びは渡した順)。 */
const KEYWAY_SHAFT_DIMENSION_LABELS = new Map([
  ['width', L('catalog.dimension.slotWidth')],
  ['depth', L('catalog.mechanical.ballScrew.grooveDepth')],
]);

export function dimensionRows(dims: Readonly<Record<string, number>>, familyId?: string): readonly DimensionRow[] {
  const labels = familyId === CATALOG_FAMILY_ID.keywaySteppedShaft ? KEYWAY_SHAFT_DIMENSION_LABELS : null;
  return Object.entries(dims).flatMap(([key, value]): DimensionRow[] => {
    const label = labels?.get(key) ?? DIMENSION_LABELS.get(key);
    return label === undefined || !Number.isFinite(value) ? [] : [{ key, label: label.label, value, unit: label.unit }];
  });
}

type Pair = readonly [key: string, value: number | null];

/** 鍵と値の組から寸法の表の元(値の無い欄は落とす)。 */
function dimsOf(pairs: readonly Pair[]): Readonly<Record<string, number>> {
  return Object.fromEntries(pairs.flatMap(([key, value]): (readonly [string, number])[] => value === null ? [] : [[key, value]]));
}

/** 今の 8 分類の行の型の欄を、族と同じ鍵の名前に揃える(例 六角ボルトの s は二面幅)。行は model の公開の表から行の鍵で引く。 */
function legacyDims(choice: StandardPartChoice): Readonly<Record<string, number>> {
  const find = <Row extends { readonly key: string }>(table: readonly Row[]): Row | undefined =>
    table.find((row) => `${choice.catalog}:${row.key}` === choice.key);
  switch (choice.catalog) {
    case 'hexBolt': { const r = find(HEX_BOLT_TABLE); return r === undefined ? {} : dimsOf([['nominalDiameter', r.d], ['pitch', r.pitch],
      ['acrossFlats', r.s], ['headHeight', r.k], ['threadLength', r.b1]]); }
    case 'hexNut': { const r = find(HEX_NUT_TABLE); return r === undefined ? {} : dimsOf([['nominalDiameter', r.d], ['pitch', r.pitch],
      ['acrossFlats', r.s], ['heightMax', r.mMax], ['heightMin', r.mMin]]); }
    case 'plainWasher': { const r = find(PLAIN_WASHER_TABLE); return r === undefined ? {} : dimsOf([['nominalDiameter', r.d],
      ['innerDiameter', r.d1], ['outerDiameter', r.d2], ['thickness', r.thickness]]); }
    case 'springWasher': { const r = find(SPRING_WASHER_TABLE); return r === undefined ? {} : dimsOf([['nominalDiameter', r.d],
      ['innerDiameter', r.insideDiameter], ['outerDiameter', r.outsideDiameter], ['width', r.width], ['thickness', r.thickness]]); }
    case 'socketHeadCapScrew': { const r = find(SOCKET_HEAD_CAP_SCREW_TABLE); return r === undefined ? {} : dimsOf([['nominalDiameter', r.d],
      ['pitch', r.pitch], ['headDiameter', r.headDiameter], ['headHeight', r.headHeight], ['socketWidth', r.socketWidth],
      ['socketDepth', r.socketDepth]]); }
    case 'panHeadScrew': { const r = find(PAN_HEAD_SCREW_TABLE); return r === undefined ? {} : dimsOf([['nominalDiameter', r.d],
      ['pitch', r.pitch], ['headDiameter', r.headDiameter], ['headHeight', r.headHeight], ['recessNumber', r.recessNumber]]); }
    case 'deepGrooveBallBearing': { const r = find(ALL_DEEP_GROOVE_BALL_BEARINGS); return r === undefined ? {} : dimsOf([
      ['boreDiameter', r.boreDiameter], ['outsideDiameter', r.outsideDiameter], ['width', r.width], ['minimumChamfer', r.minimumChamfer]]); }
    case 'equalAngle': { const r = find(EQUAL_ANGLE_TABLE); return r === undefined ? {} : dimsOf([['legA', r.a], ['legB', r.b],
      ['thickness', r.thickness], ['innerRadius', r.innerRadius], ['tipRadius', r.tipRadius], ['areaCm2', r.areaCm2],
      ['unitMassKgPerM', r.massKgPerM]]); }
    case 'channel': { const r = find(CHANNEL_TABLE); return r === undefined ? {} : dimsOf([['height', r.height], ['width', r.width],
      ['webThickness', r.webThickness], ['flangeThickness', r.flangeThickness], ['innerRadius', r.innerRadius],
      ['tipRadius', r.tipRadius], ['areaCm2', r.areaCm2], ['unitMassKgPerM', r.massKgPerM]]); }
    case 'hBeam': { const r = find(H_BEAM_TABLE); return r === undefined ? {} : dimsOf([['height', r.height], ['width', r.width],
      ['webThickness', r.webThickness], ['flangeThickness', r.flangeThickness], ['innerRadius', r.innerRadius],
      ['areaCm2', r.areaCm2], ['unitMassKgPerM', r.massKgPerM]]); }
    default: return {};
  }
}

/** 材質別の鋼材の寸法(平鋼・丸鋼・鋼管だけが持つ。形鋼は持たないので表は出ず、線図の外形の幅と高さだけ)。 */
function steelDims(dimensions: NonNullable<SteelProduct['dimensions']>): Readonly<Record<string, number>> {
  return dimsOf([['width', dimensions.width ?? null], ['thickness', dimensions.thickness ?? null],
    ['diameter', dimensions.diameter ?? null], ['outsideDiameter', dimensions.outsideDiameter ?? null],
    ['wallThickness', dimensions.wallThickness ?? null]]);
}

/** 今の 8 分類と鋼材の窓の寸法の図と表。ねじ部品の線図は今の長さで作る。鋼材は断面を見るので分類の既定の長さを使う。 */
export function standardFigurePart(category: StandardPartCategory, choice: StandardPartChoice,
  dimensionSeries: FastenerDimensionSeries, threadSeries: ThreadSeries,
  lengthSource = defaultLengthSource(category)): DimensionFigurePart {
  const length = choice.requiresLength && category !== 'structuralSection' ? lengthSource : defaultLengthSource(category);
  const steel = choice.steelProduct;
  return {
    key: `standard:${category}:${choice.key}:${dimensionSeries}:${threadSeries}:${length}`,
    build: () => {
      const committed = commitStandardPartChoice(category, choice.key, length, dimensionSeries, threadSeries);
      return committed.ok ? buildStandardPartFromSource(committed.value.source) : null;
    },
    rows: dimensionRows(steel === undefined ? legacyDims(choice) : steelDims(steel.dimensions ?? {})),
    marks: [],
  };
}

/**
 * 鋼材は今の指定の値が通る時だけ線図を出す。それ以外の族は値が通らない時に既定の値で作る。
 * 表の下に、行の要確認の理由と、簡略にした所を出す。
 */
export function familyFigurePart(family: LoadedFamily, row: FamilyRow, values: Readonly<Record<string, string>>): DimensionFigurePart {
  const selected = createCatalogItemSource(family, row, values);
  // 角の実測値で描いている時は、参考の角の文を除いた但し書きに替え、「確認済み」とは出さない。未確認の行の印は残す。
  const cornerNote = family.measuredCornerNote?.(row, selected.options);
  const note = cornerNote ?? row.note;
  const marks: DimensionMark[] = [];
  if (cornerNote !== undefined) marks.push({ kind: 'measuredCorners', parts: row.verified ? [note] : [] });
  if (!row.verified) marks.push({ kind: 'unverified', parts: [note] });
  else if (cornerNote === undefined && row.steelStock !== undefined) marks.push({ kind: 'confirmed', parts: [note] });
  // 簡略にした所は選んだ形で当たる物だけ(X-15f: 実際の形ではねじ山を省いていない)。
  const simplified = simplifiedPartsOf(row, values);
  if (simplified.length > 0) marks.push({ kind: 'simplified', parts: simplified });
  const source = row.valueSource;
  if (source !== undefined) {
    marks.push({ kind: 'toolScreen', parts: source.fields.flatMap((key) => DIMENSION_LABELS.get(key)?.label ?? []) });
  }
  const dims = dimensionRows({ ...row.dims, ...family.dimensionsFor?.(row, selected.options) }, family.id);
  const entered = family.options.flatMap((option): DimensionRow[] => {
    if (option.kind !== 'lengthExpression' || option.optional === true || dims.some(dimension => dimension.key === option.key)) return [];
    const source = values[option.key];
    if (source === undefined || source.trim() === '') return [];
    const measured = evaluateExpression(source);
    return measured.ok && Number.isFinite(measured.value.value) ? [{ key: option.key, source: 'option',
      label: messageKeyOr(option.labelKey, 'catalog.mechanical.length'), value: measured.value.value, unit: 'mm' }] : [];
  });
  return {
    key: `family:${family.id}:${family.catalogRevision}:${family.generatorRevision}:${row.key}:${JSON.stringify(values)}`,
    build: () => {
      const part = buildStandardPartFromSource(selected);
      if (part !== null || row.steelStock !== undefined) return part;
      return buildStandardPartFromSource(createCatalogItemSource(family, row));
    },
    outlineDimensions: familyOutlineDimensions(family, row, selected.options),
    rows: [...dims, ...entered],
    ...(family.id === 'steel-stock-expanded-sheets' ? { expandedMetalLongSide: selected.options.longAxis ?? '' } : {}),
    marks,
  };
}
