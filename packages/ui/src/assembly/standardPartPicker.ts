import { evaluateExpression } from '@pointercad/expression';
import {
  LEGACY_DEEP_GROOVE_PICKER_ROWS, ALL_STEEL_PRODUCTS, createStandardPartSource, EQUAL_ANGLE_TABLE,
  type FastenerDimensionSeries, HEX_BOLT_TABLE, HEX_NUT_TABLE, H_BEAM_TABLE, CHANNEL_TABLE,
  PAN_HEAD_SCREW_TABLE, PLAIN_WASHER_TABLE, SOCKET_HEAD_CAP_SCREW_TABLE,
  SPRING_WASHER_TABLE, type StandardCatalogId, type StandardPartSource, type ThreadSeries,
  STEEL_MATERIAL_GRADES, STEEL_R2_MATERIAL_GRADES, steelLength, steelProductOptions, steelProducts,
  steelSectionCatalogs, steelSectionGrades, type SteelMaterialGrade, type SteelProduct, type SteelSectionCatalog,
} from '@pointercad/model';

import type { MessageKey } from '../i18n/t.js';

/** 断面の種類の名前の鍵。選ぶ画面・切断の一覧の CSV・図面の表で同じ名前を出す。 */
const STEEL_SHAPE_LABEL_KEYS: Readonly<Record<SteelSectionCatalog, MessageKey>> = {
  flatBar: 'assembly.steel.flatBar', roundBar: 'assembly.steel.roundBar',
  steelPipe: 'assembly.steel.steelPipe', equalAngle: 'assembly.steel.equalAngle',
  channel: 'assembly.steel.channel', hBeam: 'assembly.steel.hBeam',
  rectTube: 'assembly.steel.rectTube', unequalAngle: 'assembly.steel.unequalAngle', iBeam: 'assembly.steel.iBeam',
  lightChannel: 'assembly.steel.lightChannel', lightZ: 'assembly.steel.lightZ', lightAngle: 'assembly.steel.lightAngle',
  lipChannel: 'assembly.steel.lipChannel', lipZ: 'assembly.steel.lipZ', hatSection: 'assembly.steel.hatSection',
  ctSection: 'assembly.steel.ctSection',
};
/** 鋼管の名前は鋼種で違う（SGP は断面の鍵の名前「配管用炭素鋼鋼管（ガス管）」のまま）。 */
const STEEL_PIPE_LABEL_KEYS: Readonly<Partial<Record<SteelMaterialGrade, MessageKey>>> = {
  STK400: 'assembly.steel.structuralPipe', SUS304TP: 'assembly.steel.stainlessPipe',
};

/**
 * 断面の名前の鍵。鋼管は鋼種で名前が違う（SGP は配管用、STK400 は JIS G 3444 の一般構造用炭素鋼鋼管、
 * SUS304TP は JIS G 3459 の配管用ステンレス鋼鋼管）ので、鋼種も渡す。
 */
export function steelShapeLabelKey(catalog: SteelSectionCatalog, materialGrade?: SteelMaterialGrade): MessageKey {
  const pipe = catalog === 'steelPipe' && materialGrade !== undefined ? STEEL_PIPE_LABEL_KEYS[materialGrade] : undefined;
  return pipe ?? STEEL_SHAPE_LABEL_KEYS[catalog];
}

export const STEEL_CONDITION_LABELS = {
  'hotRolled-heatTreatmentUnspecified': 'assembly.steel.hotRolled',
  'brightBar-heatTreatmentUnspecified': 'assembly.steel.brightBar',
  'blackPipe-plainEnds': 'assembly.steel.blackPipe',
  'whitePipe-zincCoated': 'assembly.steel.whitePipe',
  'rectTube-asManufactured': 'assembly.steel.rectTubeAsManufactured',
  'structuralPipe-plainEnds': 'assembly.steel.structuralPipePlainEnds',
  'lightGauge-coldFormed': 'assembly.steel.lightGaugeColdFormed',
  'stainlessPipe-solutionTreated-plainEnds': 'assembly.steel.stainlessPipeSolutionTreated',
} as const;

export type StandardPartCategory =
  | 'hexBolt'
  | 'hexNut'
  | 'plainWasher'
  | 'springWasher'
  | 'socketHeadCapScrew'
  | 'panHeadScrew'
  | 'deepGrooveBallBearing'
  | 'structuralSection';

export interface StandardPartChoice {
  readonly key: string;
  readonly catalog: StandardCatalogId;
  readonly size: string;
  readonly dimensionSeries?: FastenerDimensionSeries;
  readonly verified: boolean;
  readonly note: string;
  readonly requiresLength: boolean;
  readonly steelProduct?: SteelProduct;
}

export interface StandardPartPickerDefaults {
  readonly category: StandardPartCategory;
  readonly choiceKey: string;
  readonly lengthSource: string;
  readonly dimensionSeries: FastenerDimensionSeries;
  readonly threadSeries: ThreadSeries;
}

export interface StandardPartCommit {
  readonly source: StandardPartSource;
  readonly name: string;
  /** 置いた部品に付ける質量の材料(鋼種が材料の台帳の行に対応する鋼材の行だけ。K-06)。無い時は付けない。 */
  readonly materialId?: string;
}

/**
 * 鋼種から質量の材料(appearance/densityMaterials.ts の行の id)への対応。出どころのある物だけを対応させる:
 * - 台帳の行の出どころ(source.condition)が名指しする鋼種: steel の行は「SS400・S45C」と「JIS G 3350 に準じた軽量形鋼」(SSC400)、
 *   stainless の行は SUS304(SUS304TP は JIS G 3459 の SUS304 の鋼管)。
 * - 製品の規格の原案が、単位質量の計算に台帳の steel と同じ密度を書く鋼種(「1 cm3 の鋼を 7.85 g とし」): SGP は JIS G 3452 原案
 *   2025-12-17(規格の台帳 jis-g-3452-2026、SHA-256 03b39750…)PDF 9 頁 11 a)、STK400 は JIS G 3444 原案 2024-12-20
 *   (STEEL_EVIDENCE.stkDraft)PDF 9 頁 8.1、STKR400 は JIS G 3466 原案 2024-12-20(STEEL_EVIDENCE.stkrDraft)PDF 8 頁 8.1。
 * 対応の無い鋼種は null(付けない)。鋼種が増えた時は、この表が型で埋めるよう求める。
 */
const STEEL_GRADE_DENSITY_MATERIALS: Readonly<Record<SteelMaterialGrade, string | null>> = {
  SS400: 'steel', S45C: 'steel', SSC400: 'steel', SUS304TP: 'stainless', SGP: 'steel', STK400: 'steel', STKR400: 'steel',
};

function isSteelMaterialGrade(grade: string): grade is SteelMaterialGrade {
  return Object.hasOwn(STEEL_GRADE_DENSITY_MATERIALS, grade);
}

/**
 * 鋼材の部品文書の元の鋼材(steelStockSource)から、置く部品に付ける質量の材料(K-06)。鋼材の規格部品を置く時と同じ表で引き、
 * 元の鋼材が無い・鋼種が表に無い・対応の無い鋼種は undefined(付けない)。
 */
export function steelStockMaterialId(source: StandardPartSource | undefined): string | undefined {
  const grade = source?.options.materialGrade;
  return grade !== undefined && isSteelMaterialGrade(grade) ? STEEL_GRADE_DENSITY_MATERIALS[grade] ?? undefined : undefined;
}

export type StandardPartCommitResult =
  | { readonly ok: true; readonly value: StandardPartCommit }
  | { readonly ok: false; readonly reason: 'unknownChoice' | 'invalidLength' };

export const STANDARD_PART_CATEGORIES: readonly StandardPartCategory[] = [
  'hexBolt', 'hexNut', 'plainWasher', 'springWasher', 'socketHeadCapScrew',
  'panHeadScrew', 'deepGrooveBallBearing', 'structuralSection',
];

// The registered normal plain washer covers every row of the old picker.
export const PICKER_STANDARD_PART_CATEGORIES = STANDARD_PART_CATEGORIES.filter((category) => category !== 'plainWasher');

export function standardPartUsesDimensionSeries(category: StandardPartCategory): boolean {
  return category === 'hexBolt' || category === 'hexNut';
}

export function standardPartUsesThreadSeries(category: StandardPartCategory): boolean {
  return category === 'hexBolt' || category === 'hexNut' || category === 'socketHeadCapScrew'
    || category === 'panHeadScrew';
}

function choicesFromRows(
  catalog: StandardCatalogId,
  rows: readonly { readonly key: string; readonly size: string; readonly verified: boolean;
    readonly note: string; readonly dimensionSeries?: FastenerDimensionSeries }[],
  requiresLength: boolean,
): readonly StandardPartChoice[] {
  return rows.map((row) => ({
    key: `${catalog}:${row.key}`,
    catalog,
    size: row.size,
    ...(row.dimensionSeries === undefined ? {} : { dimensionSeries: row.dimensionSeries }),
    verified: row.verified,
    note: row.note,
    requiresLength,
  }));
}

const CHOICES: Readonly<Record<StandardPartCategory, readonly StandardPartChoice[]>> = {
  hexBolt: choicesFromRows('hexBolt', HEX_BOLT_TABLE, true),
  hexNut: choicesFromRows('hexNut', HEX_NUT_TABLE, false),
  plainWasher: choicesFromRows('plainWasher', PLAIN_WASHER_TABLE, false),
  springWasher: choicesFromRows('springWasher', SPRING_WASHER_TABLE, false),
  socketHeadCapScrew: choicesFromRows(
    'socketHeadCapScrew', SOCKET_HEAD_CAP_SCREW_TABLE.filter((row) => row.available), true,
  ),
  panHeadScrew: choicesFromRows('panHeadScrew', PAN_HEAD_SCREW_TABLE, true),
  deepGrooveBallBearing: choicesFromRows('deepGrooveBallBearing', LEGACY_DEEP_GROOVE_PICKER_ROWS, false),
  structuralSection: [
    ...choicesFromRows('equalAngle', EQUAL_ANGLE_TABLE, true),
    ...choicesFromRows('channel', CHANNEL_TABLE, true),
    ...choicesFromRows('hBeam', H_BEAM_TABLE, true),
  ],
};

function steelChoice(row: SteelProduct): StandardPartChoice {
  return { key: `steel:${row.key}`, catalog: row.catalog, size: row.size,
    verified: true, note: '', requiresLength: true, steelProduct: row };
}

export function steelPartChoices(material: SteelMaterialGrade,
  catalog?: SteelSectionCatalog): readonly StandardPartChoice[] {
  return steelProducts(material, catalog).map(steelChoice);
}

export interface SteelPartDimensionGroup {
  readonly value: number;
  readonly choices: readonly StandardPartChoice[];
}
export interface SteelPartDimensionGroups {
  readonly dimension: 'thickness' | 'diameter';
  readonly groups: readonly SteelPartDimensionGroup[];
}

/** Group a large single material/family without losing product identity or manufacturing condition. */
export function steelPartDimensionGroups(choices: readonly StandardPartChoice[]): SteelPartDimensionGroups | null {
  const first = choices[0]?.steelProduct;
  if (choices.length <= 100 || first === undefined
    || (first.catalog !== 'flatBar' && first.catalog !== 'roundBar')) return null;
  const dimension = first.catalog === 'flatBar' ? 'thickness' : 'diameter';
  const grouped = new Map<number, StandardPartChoice[]>();
  for (const choice of choices) {
    const row = choice.steelProduct;
    const value = row?.dimensions?.[dimension];
    if (row?.catalog !== first.catalog || row.materialGrade !== first.materialGrade
      || value === undefined || !Number.isFinite(value) || value <= 0) return null;
    const group = grouped.get(value) ?? [];
    group.push(choice);
    grouped.set(value, group);
  }
  return { dimension, groups: [...grouped].sort(([a], [b]) => a - b).map(([value, group]) => ({
    value, choices: group.sort((a, b) => (a.steelProduct?.dimensions?.width ?? 0)
      - (b.steelProduct?.dimensions?.width ?? 0)),
  })) };
}

/** Keep the current width/condition when it exists at the new thickness; reject unknown input. */
export function steelPartChoiceAtDimension(choices: readonly StandardPartChoice[], currentKey: string,
  value: string): StandardPartChoice | undefined {
  const grouping = steelPartDimensionGroups(choices);
  const group = grouping?.groups.find((candidate) => String(candidate.value) === value);
  if (group === undefined) return undefined;
  const current = choices.find((candidate) => candidate.key === currentKey)?.steelProduct;
  return group.choices.find((candidate) => candidate.steelProduct?.dimensions?.width === current?.dimensions?.width
    && candidate.steelProduct?.condition === current?.condition) ?? group.choices[0];
}

/** Explicitly keep unassigned legacy rows selectable without inventing a steel grade. */
export const STRUCTURAL_MATERIAL_CHOICES = [...STEEL_MATERIAL_GRADES, ...STEEL_R2_MATERIAL_GRADES, 'unspecified'] as const;
export type StructuralMaterialChoice = typeof STRUCTURAL_MATERIAL_CHOICES[number];

/**
 * 鋼材の窓の断面の欄の行（X-01。断面を先に選び、鋼種は後の欄で選ぶ）。並びは鋼種の並びで初めて出る順。
 * 名前が鋼種で違う断面（鋼管: 配管用〔ガス管〕・一般構造用・ステンレス）は鋼種ごとに別の行にして鋼種を 1 つに決め、
 * 同じ名前の断面（平鋼・丸鋼など）は 1 行にまとめて、選べる鋼種を後の欄に並べる。欄の値は、分けた行は「断面:鋼種」、ほかは断面。
 */
interface SteelSectionEntry { readonly value: string; readonly catalog: SteelSectionCatalog;
  readonly grades: readonly SteelMaterialGrade[]; readonly labelKey: MessageKey }
export const STEEL_SECTION_ENTRIES: readonly SteelSectionEntry[] = [
  ...new Set([...STEEL_MATERIAL_GRADES, ...STEEL_R2_MATERIAL_GRADES].flatMap((grade) => steelSectionCatalogs(grade))),
].flatMap((catalog): SteelSectionEntry[] => {
  const grades = steelSectionGrades(catalog);
  return new Set(grades.map((grade) => steelShapeLabelKey(catalog, grade))).size === 1
    ? [{ value: catalog, catalog, grades, labelKey: steelShapeLabelKey(catalog, grades[0]) }]
    : grades.map((grade) => ({ value: `${catalog}:${grade}`, catalog, grades: [grade], labelKey: steelShapeLabelKey(catalog, grade) }));
});
/** 鋼材の窓で今使う断面: 窓の断面がその鋼種に在ればそれ、無ければ鋼種の最初の断面(鋼種未指定の従来の行は断面を持たない)。 */
export function activeSteelShape(material: StructuralMaterialChoice, shape: SteelSectionCatalog): SteelSectionCatalog | undefined {
  const shapes = material === 'unspecified' ? [] : steelSectionCatalogs(material);
  return shapes.includes(shape) ? shape : shapes[0];
}
export function structuralPartChoices(material: StructuralMaterialChoice,
  catalog?: SteelSectionCatalog): readonly StandardPartChoice[] {
  return material === 'unspecified' ? CHOICES.structuralSection : steelPartChoices(material, catalog);
}

const DEFAULT_DIMENSION_SERIES: FastenerDimensionSeries = 'annexJA';
const DEFAULT_THREAD_SERIES: ThreadSeries = 'coarse';
const defaultBoltChoices = CHOICES.hexBolt.filter(
  (choice) => choice.dimensionSeries === DEFAULT_DIMENSION_SERIES,
);

export const DEFAULT_STANDARD_PART_PICKER: StandardPartPickerDefaults = {
  category: 'hexBolt',
  choiceKey: defaultBoltChoices.find((choice) => choice.size === 'M8')?.key
    ?? defaultBoltChoices[0].key,
  lengthSource: '30',
  dimensionSeries: DEFAULT_DIMENSION_SERIES,
  threadSeries: DEFAULT_THREAD_SERIES,
};

export function standardPartChoices(
  category: StandardPartCategory,
  dimensionSeries: FastenerDimensionSeries = DEFAULT_DIMENSION_SERIES,
): readonly StandardPartChoice[] {
  return standardPartUsesDimensionSeries(category)
    ? CHOICES[category].filter((choice) => choice.dimensionSeries === dimensionSeries)
    : CHOICES[category];
}

export function defaultStandardPartChoice(
  category: StandardPartCategory,
  dimensionSeries: FastenerDimensionSeries = DEFAULT_DIMENSION_SERIES,
): StandardPartChoice {
  const choices = standardPartChoices(category, dimensionSeries);
  if (category === DEFAULT_STANDARD_PART_PICKER.category
    && dimensionSeries === DEFAULT_STANDARD_PART_PICKER.dimensionSeries) {
    const preferred = choices.find((choice) => choice.key === DEFAULT_STANDARD_PART_PICKER.choiceKey);
    if (preferred !== undefined) return preferred;
  }
  const first = choices[0];
  if (first === undefined) throw new Error(`No standard-part choices: ${category}/${dimensionSeries}`);
  return first;
}

export function findStandardPartChoice(
  category: StandardPartCategory,
  choiceKey: string,
  dimensionSeries: FastenerDimensionSeries = DEFAULT_DIMENSION_SERIES,
): StandardPartChoice | undefined {
  if (category === 'structuralSection' && choiceKey.startsWith('steel:')) {
    const row = ALL_STEEL_PRODUCTS.find((candidate) => `steel:${candidate.key}` === choiceKey);
    return row === undefined ? undefined : steelChoice(row);
  }
  return standardPartChoices(category, dimensionSeries).find((choice) => choice.key === choiceKey);
}

function partName(choice: StandardPartChoice, length: string): string {
  if (choice.steelProduct !== undefined) {
    return `${choice.steelProduct.materialGrade} ${choice.size} 長さ${length}`;
  }
  switch (choice.catalog) {
    case 'hexBolt': return `\u516d\u89d2\u30dc\u30eb\u30c8 ${choice.size}\u00d7${length}`;
    case 'hexNut': return `\u516d\u89d2\u30ca\u30c3\u30c8 ${choice.size}`;
    case 'plainWasher': return `\u5e73\u5ea7\u91d1 ${choice.size}`;
    case 'springWasher': return `\u3070\u306d\u5ea7\u91d1 ${choice.size}`;
    case 'socketHeadCapScrew': return `\u516d\u89d2\u7a74\u4ed8\u304d\u30dc\u30eb\u30c8 ${choice.size}\u00d7${length}`;
    case 'panHeadScrew': return `\u5341\u5b57\u7a74\u4ed8\u304d\u306a\u3079\u5c0f\u306d\u3058 ${choice.size}\u00d7${length}`;
    case 'deepGrooveBallBearing': return `\u6df1\u6e9d\u7389\u8ef8\u53d7 ${choice.size}`;
    // 溶接のビード(filletWeld)はこの選択画面に出さない(溶接の操作だけが作る)。種類を網羅するために下の組に置く。
    case 'equalAngle':
    case 'channel':
    case 'hBeam':
    case 'flatBar':
    case 'roundBar':
    case 'steelPipe':
    case 'rectTube':
    case 'unequalAngle':
    case 'iBeam':
    case 'lightChannel':
    case 'lightZ':
    case 'lightAngle':
    case 'lipChannel':
    case 'lipZ':
    case 'hatSection':
    case 'ctSection':
    case 'filletWeld':
      return `${choice.size} \u9577\u3055${length}`;
    // \u65cf\u306e\u90e8\u54c1(catalogItem)\u306f\u3053\u306e\u4e00\u89a7\u306e\u9078\u629e\u80a2\u304b\u3089\u4f5c\u3089\u306a\u3044(\u65cf\u306e\u9078\u3076\u753b\u9762\u304c\u65cf\u306e partName \u3067\u540d\u524d\u3092\u4ed8\u3051\u308b)\u3002\u7a2e\u985e\u3092\u7db2\u7f85\u3059\u308b\u305f\u3081\u306b\u7f6e\u304f\u3002
    case 'catalogItem':
      return choice.size;
  }
}

/** Convert a picker choice into the stable source persisted by an assembly document. */
export function commitStandardPartChoice(
  category: StandardPartCategory,
  choiceKey: string,
  lengthSource: string,
  dimensionSeries: FastenerDimensionSeries = DEFAULT_DIMENSION_SERIES,
  threadSeries: ThreadSeries = DEFAULT_THREAD_SERIES,
): StandardPartCommitResult {
  const choice = findStandardPartChoice(category, choiceKey, dimensionSeries);
  if (choice === undefined) return { ok: false, reason: 'unknownChoice' };
  if (choice.steelProduct !== undefined && steelLength(lengthSource) === null) {
    return { ok: false, reason: 'invalidLength' };
  }
  const length = choice.requiresLength ? evaluateExpression(lengthSource) : null;
  if (length !== null && (!length.ok || !Number.isFinite(length.value.value) || length.value.value <= 0)) {
    return { ok: false, reason: 'invalidLength' };
  }
  const normalizedLength = length?.ok === true ? length.value.source : '30';
  const options: Record<string, string> = choice.steelProduct === undefined
    ? {} : { ...steelProductOptions(choice.steelProduct) };
  if (choice.requiresLength) options.length = normalizedLength;
  if (standardPartUsesDimensionSeries(category)) options.dimensionSeries = dimensionSeries;
  if (standardPartUsesThreadSeries(category)) options.threadSeries = threadSeries;
  const materialId = choice.steelProduct === undefined ? null : STEEL_GRADE_DENSITY_MATERIALS[choice.steelProduct.materialGrade];
  return {
    ok: true,
    value: {
      source: createStandardPartSource(choice.catalog, choice.size, options),
      name: partName(choice, normalizedLength),
      ...(materialId === null ? {} : { materialId }),
    },
  };
}
