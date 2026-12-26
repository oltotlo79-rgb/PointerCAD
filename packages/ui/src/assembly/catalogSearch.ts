/**
 * 規格部品の選ぶ窓の検索(K-07a)。今の 8 分類の行(鋼材を含む)と登録口の族の行を 1 つの並びにし、空白で区切った言葉を
 * 全部含む行を返す。選んだ行は「選び直す先」(分類・種類・材質・呼び)として窓へ渡し、窓の状態の持ち方は変えない。
 * 族の行は読み込んだ族の分だけ並ぶ(窓は検索の文字が入った時に全部の族を読む。`PickerSearch.tsx`)。選ぶ窓に出さない行(`listedRows`)は並べない。
 * 寸法の語(「内径 20」「内径 19〜21」。P-02)は、族が宣言した寸法の欄(`filterFields`)と今の分類の行の欄(`standardPartDimensions.ts`。P-03)の
 * 値で照らし、種類をまたいで探す(読み方と比べ方は `dimensionSearchTerms.ts`)。寸法の語で探した族の行を選ぶと、窓の寸法の欄にもその値が入る
 * (今の分類の窓は寸法の欄を持たない)。
 */
import {
  ALL_STEEL_PRODUCTS, currentCatalogItemKey, isRepresentationOption, PRODUCT_CATALOG_REGISTRY, type CatalogRegistry, type FastenerDimensionSeries,
  type SteelSectionCatalog, type ThreadRepresentation, type ThreadSeries,
} from '@pointercad/model';

import { t, type MessageKey } from '../i18n/t.js';
import {
  ALUMINUM_FRAME_PICKER_CATEGORY, catalogRowLabel, familyKindKey, familyMaterials, familyPickerCategory, isFamilyPickerCategory, listedRows,
  MECHANICAL_PICKER_CATEGORY, PIPING_PICKER_CATEGORY, STEEL_STOCK_PICKER_CATEGORY, withPlacementRepresentation, type FamilyPickerCategory,
} from './catalogFamilyChoices.js';
import type { DimensionDraft } from './catalogRowFilter.js';
import {
  dimensionDraftsOf, dimensionLabelNames, matchesDimensionTerms, readDimensionTerms, type DimensionTerm, type EntryDimensions,
} from './dimensionSearchTerms.js';
import { standardPartDimensions } from './standardPartDimensions.js';
import {
  PICKER_STANDARD_PART_CATEGORIES, standardPartChoices, standardPartUsesDimensionSeries, standardPartUsesThreadSeries,
  STEEL_CONDITION_LABELS, steelShapeLabelKey, STRUCTURAL_MATERIAL_CHOICES,
  structuralPartChoices, type StandardPartCategory, type StructuralMaterialChoice,
} from './standardPartPicker.js';

/** 今の 8 分類の名前の鍵(分類の欄と検索の行で同じ名前を出す)。 */
export const STANDARD_PART_CATEGORY_LABELS: Readonly<Record<StandardPartCategory, MessageKey>> = {
  hexBolt: 'assembly.standardPart.hexBolt', hexNut: 'assembly.standardPart.hexNut', plainWasher: 'assembly.standardPart.plainWasher',
  springWasher: 'assembly.standardPart.springWasher', socketHeadCapScrew: 'assembly.standardPart.socketHeadCapScrew',
  panHeadScrew: 'assembly.standardPart.panHeadScrew', deepGrooveBallBearing: 'assembly.standardPart.deepGrooveBallBearing',
  structuralSection: 'assembly.standardPart.structuralSection',
};

/**
 * 族の 3 分類の名前の鍵と並び(分類の欄の最後の 3 行と、絵で選ぶ段の札で同じ名前と順を出す。X-03)。鍵は catalogFamilyChoices.ts の
 * 分類の定数(正本)で書き、Record なので分類が増えて名前が無ければ型で分かる。並びはこの鍵の順から作る(手で写さない)。
 */
export const FAMILY_PICKER_CATEGORY_LABELS: Readonly<Record<FamilyPickerCategory, MessageKey>> = {
  [STEEL_STOCK_PICKER_CATEGORY]: 'catalog.steel.category',
  [PIPING_PICKER_CATEGORY]: 'catalog.piping.category', [ALUMINUM_FRAME_PICKER_CATEGORY]: 'catalog.frame.category',
  [MECHANICAL_PICKER_CATEGORY]: 'catalog.mechanical.category',
};
/** The steel catalog belongs under steel shapes in the gallery. Its field and search use the same category as the tile. */
export const FAMILY_PICKER_FIELD_CATEGORIES: readonly FamilyPickerCategory[] = Object.keys(FAMILY_PICKER_CATEGORY_LABELS)
  .filter(isFamilyPickerCategory);
export const FAMILY_PICKER_CATEGORIES: readonly FamilyPickerCategory[] = FAMILY_PICKER_FIELD_CATEGORIES
  .filter(category => category !== STEEL_STOCK_PICKER_CATEGORY);

const SERIES_LABELS: Readonly<Record<FastenerDimensionSeries, MessageKey>> = {
  annexJA: 'assembly.standardPart.dimensionSeries.annexJA', main: 'assembly.standardPart.dimensionSeries.main',
};

/** 選ぶ窓の分類: 今の 8 分類と、登録口の族の分類(保存には使わない値)。 */
export type PickerCategory = StandardPartCategory | FamilyPickerCategory;

/** 族の窓を開く時の初めの種類・材質・呼びと指定の値(材質の欄を出さない族は空。検索の行は指定の値を持たない)。 */
export interface CatalogFamilyStart {
  readonly familyId: string;
  readonly material: string;
  readonly itemKey: string;
  readonly values: Readonly<Record<string, string>>;
  /** 寸法の欄の初めの値(欄の鍵ごと)。寸法の語で探した検索の行だけが持つ(P-02)。最近使った物と、寸法の語の無い検索の行は持たない。 */
  readonly dimensionDrafts?: Readonly<Partial<Record<string, DimensionDraft>>>;
}

/**
 * 検索の行・最近使った物を選んだ時に、窓をどこへ選び直すか。長さの欄の値(`lengthSource`)は最近使った物だけが持つ
 * (検索の行は null。分類が替わる時だけ初めの値に戻す)。
 */
export type PickerJumpTarget =
  | { readonly kind: 'standard'; readonly category: StandardPartCategory; readonly choiceKey: string;
    readonly dimensionSeries: FastenerDimensionSeries | null; readonly lengthSource: string | null;
    readonly threadSeries?: ThreadSeries }
  | { readonly kind: 'steel'; readonly material: StructuralMaterialChoice; readonly shape: SteelSectionCatalog | null;
    readonly choiceKey: string; readonly lengthSource: string | null }
  | { readonly kind: 'family'; readonly group: FamilyPickerCategory; readonly start: CatalogFamilyStart };

/** 最近使った物 1 件(検索の行と同じ名前と添え書き)。 */
export interface RecentPart {
  readonly key: string;
  readonly label: string;
  readonly detail: string;
  readonly target: PickerJumpTarget;
}

interface PickerSearchEntry {
  /** 並びの中で一意。 */
  readonly key: string;
  /** 種類と呼び。 */
  readonly label: string;
  /** 規格・材質・寸法の系列など(無い時は空)。 */
  readonly detail: string;
  /** 照合に使う文字(揃えた後)。 */
  readonly text: string;
  /** 揃えた後の呼び(言葉と同じ呼びの行を先に出す)。 */
  readonly size: string;
  readonly searchCallout?: string;
  readonly target: PickerJumpTarget;
  /** 寸法の欄と行の寸法(宣言のある族の行と、今の分類の行。寸法の語で照らす。P-02・P-03)。 */
  readonly dimensions?: EntryDimensions;
}

/** 全角と半角・大文字と小文字・「×」と「x」・続く空白を揃える(行の文字と入れた言葉の両方に使う)。 */
function normalizeSearchText(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(/[×✕*]/gu, 'x').replace(/\s+/gu, ' ').trim();
}

function entry(key: string, label: string, detail: string, size: string, extra: readonly string[], target: PickerJumpTarget):
PickerSearchEntry {
  return { key, label, detail, text: normalizeSearchText([label, detail, ...extra].join(' ')), size: normalizeSearchText(size), target };
}

function standardEntries(): PickerSearchEntry[] {
  return PICKER_STANDARD_PART_CATEGORIES.filter((category) => category !== 'structuralSection').flatMap((category) => {
    const series: readonly (FastenerDimensionSeries | null)[] = standardPartUsesDimensionSeries(category) ? ['annexJA', 'main'] : [null];
    return series.flatMap((dimensionSeries) => standardPartChoices(category, dimensionSeries ?? undefined).map((choice) => {
      const found = entry(
        `${choice.key}|${dimensionSeries ?? ''}`, `${t(STANDARD_PART_CATEGORY_LABELS[category])} ${choice.size}`,
        [dimensionSeries === null ? '' : t(SERIES_LABELS[dimensionSeries]), choice.verified ? '' : t('assembly.standardPart.unverifiedShort')]
          .filter((part) => part !== '').join(' · '),
        choice.size, [], { kind: 'standard', category, choiceKey: choice.key, dimensionSeries, lengthSource: null });
      const dimensions = standardPartDimensions(choice.key);
      return dimensions === undefined ? found : { ...found, dimensions };
    }));
  });
}

/**
 * 鋼材の断面の言い換え(X-01)。断面の名前の鍵ごとに、よく使う呼び方と記号(角パイプ・ガス管・SGP など)を照合の文字へ足す
 * (行の名前と添え書きは変えない)。鋼管は鋼種で名前が違うので、名前の鍵で引く。
 */
const STEEL_SEARCH_WORDS: Readonly<Partial<Record<MessageKey, MessageKey>>> = {
  'assembly.steel.flatBar': 'assembly.steel.searchWords.flatBar', 'assembly.steel.roundBar': 'assembly.steel.searchWords.roundBar',
  'assembly.steel.steelPipe': 'assembly.steel.searchWords.gasPipe', 'assembly.steel.structuralPipe': 'assembly.steel.searchWords.structuralPipe',
  'assembly.steel.stainlessPipe': 'assembly.steel.searchWords.stainlessPipe', 'assembly.steel.rectTube': 'assembly.steel.searchWords.rectTube',
  'assembly.steel.equalAngle': 'assembly.steel.searchWords.angle', 'assembly.steel.unequalAngle': 'assembly.steel.searchWords.angle',
  'assembly.steel.channel': 'assembly.steel.searchWords.channel', 'assembly.steel.hBeam': 'assembly.steel.searchWords.hBeam',
  'assembly.steel.iBeam': 'assembly.steel.searchWords.iBeam', 'assembly.steel.ctSection': 'assembly.steel.searchWords.ctSection',
  'assembly.steel.lightChannel': 'assembly.steel.searchWords.lightGauge', 'assembly.steel.lightZ': 'assembly.steel.searchWords.lightGauge',
  'assembly.steel.lightAngle': 'assembly.steel.searchWords.lightGauge', 'assembly.steel.lipChannel': 'assembly.steel.searchWords.lipChannel',
  'assembly.steel.lipZ': 'assembly.steel.searchWords.lightGauge', 'assembly.steel.hatSection': 'assembly.steel.searchWords.lightGauge',
};

function steelEntries(): PickerSearchEntry[] {
  const section = t(STANDARD_PART_CATEGORY_LABELS.structuralSection);
  const graded = ALL_STEEL_PRODUCTS.flatMap((row) => {
    const material = STRUCTURAL_MATERIAL_CHOICES.find((choice) => choice === row.materialGrade);
    if (material === undefined) return [];
    const shapeKey = steelShapeLabelKey(row.catalog, row.materialGrade), words = STEEL_SEARCH_WORDS[shapeKey];
    return [entry(`steel:${row.key}`, `${t(shapeKey)} ${row.size}`,
      `${row.materialGrade} · ${row.productStandard} · ${t(STEEL_CONDITION_LABELS[row.condition])}`, row.size,
      [section, row.materialStandard, words === undefined ? '' : t(words)],
      { kind: 'steel', material, shape: row.catalog, choiceKey: `steel:${row.key}`, lengthSource: null })];
  });
  const legacy = structuralPartChoices('unspecified').map((choice) => entry(`legacy:${choice.key}`, `${section} ${choice.size}`,
    t('assembly.steel.unspecified'), choice.size, [],
    { kind: 'steel', material: 'unspecified', shape: null, choiceKey: choice.key, lengthSource: null }));
  return [...graded, ...legacy];
}

type LoadedFamily = NonNullable<ReturnType<CatalogRegistry['loaded']>>;

/**
 * 族の行の名前(種類と呼び)。置く時の形の表し方 `setting` で、簡略の書き添えが変わる(実際の形の時は「ねじの山」を出さない。X-15h。
 * 選ぶ窓の呼びの欄と同じ withPlacementRepresentation)。`values` は窓で選んだ表し方の欄だけを見る(ほかの欄の値は名前に入れない)。
 */
function familyRowLabel(family: LoadedFamily, row: LoadedFamily['rows'][number], registry: CatalogRegistry,
  values: Readonly<Record<string, string>>, setting: ThreadRepresentation): string {
  const spec = family.options.find((option) => isRepresentationOption(option));
  const chosen = spec === undefined ? undefined : values[spec.key];
  const kept: Readonly<Record<string, string>> = spec === undefined || chosen === undefined ? {} : { [spec.key]: chosen };
  return `${t(familyKindKey(family.kindKey))} ${catalogRowLabel(family, row, registry, withPlacementRepresentation(family, kept, setting))}`;
}

function searchStockDetails(family: LoadedFamily, row: LoadedFamily['rows'][number]): readonly string[] {
  const stock = row.steelStock;
  if (stock === undefined) return [];
  const geometry = family.stockGeometryFor?.(row, {}) ?? stock.geometry;
  return [t(`catalog.steel.${stock.availability}`), t(`catalog.steel.${geometry}`)];
}

function familyEntries(registry: CatalogRegistry, setting: ThreadRepresentation): PickerSearchEntry[] {
  return registry.entries.flatMap((familyEntry) => {
    const group = familyPickerCategory(familyEntry.group);
    const family = registry.loaded(familyEntry.id);
    if (group === null || family === undefined) return [];
    const withMaterial = familyMaterials(family).length >= 2;
    const fields = family.filterFields;
    return listedRows(family).map((row) => {
      const material = withMaterial ? row.materialLabel ?? '' : '';
      const stockDetails = searchStockDetails(family, row);
      const searchTerms = [row.size, row.materialLabel ?? ''];
      const found = entry(`${family.id}|${row.key}`, familyRowLabel(family, row, registry, {}, setting),
        [row.standardLabel, material, ...stockDetails].filter((part) => part !== '').join(' · '), row.size, searchTerms,
        { kind: 'family', group, start: { familyId: family.id, material, itemKey: row.key, values: {} } });
      const callout = row.searchCallout;
      const identified = callout === undefined ? found : { ...found, searchCallout: normalizeSearchText(callout) };
      return fields === undefined ? identified : { ...identified, dimensions: { fields, values: row.dims } };
    });
  });
}

interface CachedEntries { readonly loaded: number; readonly entries: readonly PickerSearchEntry[] }
const cache = new WeakMap<CatalogRegistry, Map<ThreadRepresentation, CachedEntries>>();

/**
 * 検索の並び(今の 8 分類 → 鋼材 → 族の順)。読み込んだ族の数が変わった時だけ作り直す。置く時の形の表し方 `setting` ごとに覚える
 * (族の行の名前が変わる。X-15h。渡さない呼び手は今までの省いた形の名前)。
 */
export function pickerSearchEntries(registry: CatalogRegistry = PRODUCT_CATALOG_REGISTRY,
  setting: ThreadRepresentation = 'simplified'): readonly PickerSearchEntry[] {
  const loaded = registry.entries.filter((familyEntry) => registry.loaded(familyEntry.id) !== undefined).length;
  const bySetting = cache.get(registry) ?? new Map<ThreadRepresentation, CachedEntries>();
  const cached = bySetting.get(setting);
  if (cached !== undefined && cached.loaded === loaded) return cached.entries;
  const entries = [...standardEntries(), ...steelEntries(), ...familyEntries(registry, setting)];
  cache.set(registry, bySetting.set(setting, { loaded, entries }));
  return entries;
}

/**
 * 最近使った物の今の名前。族の行は、窓で選んだ表し方の欄が在ればそれ、無ければ今の置く時の設定 `setting` で名前を作る(覚えた時の
 * 名前は省いた形の名前。X-15h)。族が読めない・行が並びに無い時と、族でない物は覚えた名前のまま。
 */
export function recentPartLabel(part: RecentPart, setting: ThreadRepresentation,
  registry: CatalogRegistry = PRODUCT_CATALOG_REGISTRY): string {
  if (part.target.kind !== 'family') return part.label;
  const { familyId, itemKey, values } = part.target.start;
  const family = registry.loaded(familyId);
  const row = family === undefined ? undefined : listedRows(family).find((candidate) => candidate.key === itemKey);
  return family === undefined || row === undefined ? part.label : familyRowLabel(family, row, registry, values, setting);
}

/** 検索の結果(上から `limit` 件)と、出しきれなかった数。 */
interface PickerSearchResult {
  readonly entries: readonly PickerSearchEntry[];
  readonly more: number;
}

const labelCache = new WeakMap<readonly PickerSearchEntry[], ReadonlyMap<string, readonly string[]>>();

/** 並びの行が持つ寸法の欄の名前(揃えた後。言い換えを含む)から欄の名前の鍵への表。並びごとに 1 回作る。 */
function dimensionLabels(entries: readonly PickerSearchEntry[]): ReadonlyMap<string, readonly string[]> {
  const cached = labelCache.get(entries);
  if (cached !== undefined) return cached;
  const fieldLists = new Set(entries.flatMap((candidate) => candidate.dimensions === undefined ? [] : [candidate.dimensions.fields]));
  const labels = new Map<string, readonly string[]>();
  for (const [name, labelKey] of dimensionLabelNames([...fieldLists].flat())) {
    const word = normalizeSearchText(name);
    labels.set(word, [...new Set([...(labels.get(word) ?? []), labelKey])]);
  }
  labelCache.set(entries, labels);
  return labels;
}

/** 寸法の語で探した族の行は、選び直す先に寸法の欄の初めの値を持たせた写し(並びの行は変えない)。 */
function withDimensionDrafts(candidate: PickerSearchEntry, terms: readonly DimensionTerm[]): PickerSearchEntry {
  const target = candidate.target;
  if (target.kind !== 'family' || candidate.dimensions === undefined) return candidate;
  const drafts = dimensionDraftsOf(candidate.dimensions, terms);
  if (Object.keys(drafts).length === 0) return candidate;
  return { ...candidate, target: { ...target, start: { ...target.start, dimensionDrafts: drafts } } };
}

/**
 * 空白で区切った言葉を全部含み、寸法の語(P-02)を全部満たす行。言葉のどれかと呼びが同じ行を先に、あとは並びの順。
 * 言葉も寸法の語も無い時は空。寸法の語がある時は、その名前の欄を持つ行(族の宣言の欄・今の分類の欄)だけが当たる。
 */
export function searchPickerEntries(entries: readonly PickerSearchEntry[], query: string, limit = 30): PickerSearchResult {
  const { words, terms } = readDimensionTerms(normalizeSearchText(query).split(' ').filter((word) => word !== ''), dimensionLabels(entries));
  if (words.length === 0 && terms.length === 0) return { entries: [], more: 0 };
  const matched = entries.filter((candidate) => words.every((word) => word === candidate.searchCallout || candidate.text.includes(word))
    && (terms.length === 0 || (candidate.dimensions !== undefined && matchesDimensionTerms(candidate.dimensions, terms))));
  const isExact = (candidate: PickerSearchEntry): boolean =>
    words.includes(candidate.size) || (candidate.searchCallout !== undefined && words.includes(candidate.searchCallout));
  const ordered = [...matched.filter(isExact), ...matched.filter((candidate) => !isExact(candidate))];
  const shown = ordered.slice(0, limit);
  return { entries: terms.length === 0 ? shown : shown.map((candidate) => withDimensionDrafts(candidate, terms)), more: Math.max(0, ordered.length - limit) };
}

/** 分類を替えた時の長さの欄の初めの値(鋼材は 1000、ほかは 30。今の窓と同じ)。 */
export function defaultLengthSource(category: PickerCategory): string {
  return category === 'structuralSection' ? '1000' : '30';
}

/** 窓の今の値のうち、選び直しで替わり得る物。 */
interface PickerJumpCurrent {
  readonly category: PickerCategory;
  readonly choiceKey: string;
  readonly lengthSource: string;
  readonly dimensionSeries: FastenerDimensionSeries;
}

/** 選び直した後の窓の値。鋼材は材質と断面、族は族の窓の初めの値も持つ。 */
interface PickerJumpState extends PickerJumpCurrent {
  readonly steel: { readonly material: StructuralMaterialChoice; readonly shape: SteelSectionCatalog | null } | null;
  readonly family: CatalogFamilyStart | null;
}

/**
 * 検索の行・最近使った物を選んだ時の窓の値。長さの欄は、最近使った物はその時の値、検索の行は分類が替わる時だけ初めの値に戻す
 * (今の窓で分類を替えた時と同じ)。
 */
export function pickerJumpState(target: PickerJumpTarget, current: PickerJumpCurrent): PickerJumpState {
  const category: PickerCategory = target.kind === 'family' ? target.group : target.kind === 'steel' ? 'structuralSection' : target.category;
  const kept = category === current.category ? current.lengthSource : defaultLengthSource(category);
  const lengthSource = target.kind === 'family' ? kept : target.lengthSource ?? kept;
  if (target.kind === 'family') return { ...current, category, lengthSource, steel: null, family: target.start };
  if (target.kind === 'steel') {
    return { ...current, category, lengthSource, choiceKey: target.choiceKey, steel: { material: target.material, shape: target.shape }, family: null };
  }
  return { ...current, category, lengthSource, choiceKey: target.choiceKey, dimensionSeries: target.dimensionSeries ?? current.dimensionSeries,
    steel: null, family: null };
}

const legacyPlainWasherKeys = new Map(standardPartChoices('plainWasher').map((choice) => [
  `${choice.key}|`, `plain-washer-normal|${choice.size.slice(1)}`,
]));

/** 設定に残るお気に入りの鍵を、今の行の鍵に揃える(族へ移した平座金と、族の前の行の鍵)。 */
export function pickerPreferenceKey(key: string): string {
  const washer = legacyPlainWasherKeys.get(key);
  if (washer !== undefined) return washer;
  const bar = key.indexOf('|');
  return bar < 0 ? key : `${key.slice(0, bar)}|${currentCatalogItemKey(key.slice(0, bar), key.slice(bar + 1))}`;
}

/** 選び直す先の、検索の並びの中の鍵(検索の行と同じ行なら同じ鍵。長さや指定の値には依らない)。 */
export function entryKeyOf(target: PickerJumpTarget): string {
  if (target.kind === 'family') return `${target.start.familyId}|${target.start.itemKey}`;
  if (target.kind === 'steel') return target.material === 'unspecified' ? `legacy:${target.choiceKey}` : target.choiceKey;
  return pickerPreferenceKey(`${target.choiceKey}|${target.dimensionSeries ?? ''}`);
}

/** 置けた物の最近使った物の 1 件(名前と添え書きは検索の行と同じ)。検索の並びに無い物(読み込んでいない族の行など)は null。 */
export function recentPartOf(target: PickerJumpTarget): RecentPart | null {
  const key = entryKeyOf(target);
  const found = pickerSearchEntries().find((candidate) => candidate.key === key);
  if (found === undefined) return null;
  const selected = target.kind === 'standard' && target.category === 'plainWasher' ? found.target : target;
  return { key, label: found.label, detail: found.detail, target: selected };
}

/**
 * 今の 8 分類・鋼材の窓で置けた物の選び直す先(長さの欄の値も持つ)。寸法系は、寸法系を選べる分類だけが持つ。
 * 鋼材の断面は、鋼種を指定しない今までの行では持たない。
 */
export function standardPlacedTarget(category: StandardPartCategory, choiceKey: string, dimensionSeries: FastenerDimensionSeries,
  steel: { readonly material: StructuralMaterialChoice; readonly shape: SteelSectionCatalog | null },
  lengthSource: string, threadSeries?: ThreadSeries): PickerJumpTarget {
  if (category === 'structuralSection') {
    return { kind: 'steel', material: steel.material, shape: steel.material === 'unspecified' ? null : steel.shape, choiceKey, lengthSource };
  }
  return { kind: 'standard', category, choiceKey, dimensionSeries: standardPartUsesDimensionSeries(category) ? dimensionSeries : null,
    lengthSource, ...(threadSeries !== undefined && standardPartUsesThreadSeries(category) ? { threadSeries } : {}) };
}
