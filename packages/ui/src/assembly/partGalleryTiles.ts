/**
 * 規格品の窓の 1 段目「絵で選ぶ」の札(X-03)。札の並びは窓の分類の一覧から作る: 今の 8 分類のうち締結部品・軸受の 7 つ、
 * 鋼材は断面の欄の行(`STEEL_SECTION_ENTRIES`。断面ごとに 1 枚で、鋼種は 2 段目の欄で選ぶ)、族の 3 分類(配管・アルミフレーム・機械要素)。
 * 札の絵は寸法の表だけから作る SVG の path(資料の図・画像は使わない): 締結部品と軸受は寸法の表の行(`standardFigurePart` の行)から
 * 単純な形(上から・横から見た輪郭)を組み、鋼材は置く時と同じ形の台本の断面(`profileOutlinePaths`)を札の枠に収める。
 * 族の 3 分類はカタログ表を開かず、登録されている部品の代表形状を表示する。
 * 札を押した時の飛び先は、検索の行と同じ選び直し(`PickerJumpTarget`)か分類の欄の値だけで、保存の形は変えない。
 */
import type { SteelSectionCatalog } from '@pointercad/model';

import type { MessageKey } from '../i18n/t.js';
import { isFamilyPickerCategory, STEEL_STOCK_PICKER_CATEGORY, type FamilyPickerCategory } from './catalogFamilyChoices.js';
import {
  FAMILY_PICKER_CATEGORIES, FAMILY_PICKER_CATEGORY_LABELS, STANDARD_PART_CATEGORY_LABELS, type PickerCategory, type PickerJumpTarget,
} from './catalogSearch.js';
import { standardFigurePart } from './dimensionTable.js';
import { profileOutlinePaths } from './partOutline.js';
import {
  activeSteelShape, DEFAULT_STANDARD_PART_PICKER, defaultStandardPartChoice, STANDARD_PART_CATEGORIES, STEEL_SECTION_ENTRIES,
  structuralPartChoices, type StandardPartCategory, type StructuralMaterialChoice,
} from './standardPartPicker.js';

type PartTileGroup = 'fastener' | 'steel' | 'catalog';
type SteelSectionEntry = (typeof STEEL_SECTION_ENTRIES)[number];

/** 札 1 枚: 鍵(札の並びで一意)、群、名前の鍵、押した時に選ぶ物(分類の欄の値、または鋼材の断面の欄の行)。 */
export interface PartTile {
  readonly key: string;
  readonly group: PartTileGroup;
  readonly labelKey: MessageKey;
  readonly pick: { readonly kind: 'category'; readonly category: PickerCategory } | { readonly kind: 'steel'; readonly entry: SteelSectionEntry };
}

/**
 * 札の群の並びと見出しの鍵(鋼材の群は分類の欄と同じ「鋼材」の名前)。族の群の見出しは族の 3 札の名前を並べた物で重なるが、
 * 読み上げは群 → 札の順になるだけなので、見出しで中身が分かる形のまま残す。
 */
export const PART_TILE_GROUPS: readonly { readonly group: PartTileGroup; readonly labelKey: MessageKey }[] = [
  { group: 'fastener', labelKey: 'assembly.standardPart.gallery.groupFastener' },
  { group: 'steel', labelKey: 'assembly.standardPart.structuralSection' },
  { group: 'catalog', labelKey: 'assembly.standardPart.gallery.groupCatalog' },
];

type FastenerCategory = Exclude<StandardPartCategory, 'structuralSection'>;
const FASTENER_CATEGORIES = STANDARD_PART_CATEGORIES.filter((category): category is FastenerCategory => category !== 'structuralSection');

/** 札の並び(締結部品・軸受 → 鋼材の断面 → 族の 3 分類。どれも分類の欄・断面の欄と同じ順)。 */
export const PART_TILES: readonly PartTile[] = [
  ...FASTENER_CATEGORIES.map((category): PartTile => ({
    key: category, group: 'fastener', labelKey: STANDARD_PART_CATEGORY_LABELS[category], pick: { kind: 'category', category } })),
  ...STEEL_SECTION_ENTRIES.map((entry): PartTile => ({
    key: `steel:${entry.value}`, group: 'steel', labelKey: entry.labelKey, pick: { kind: 'steel', entry } })),
  ...FAMILY_PICKER_CATEGORIES.map((category): PartTile => ({
    key: category, group: 'catalog', labelKey: FAMILY_PICKER_CATEGORY_LABELS[category], pick: { kind: 'category', category } })),
];

const publishedSteelTile: PartTile = {
  key: STEEL_STOCK_PICKER_CATEGORY, group: 'steel', labelKey: FAMILY_PICKER_CATEGORY_LABELS[STEEL_STOCK_PICKER_CATEGORY],
  pick: { kind: 'category', category: STEEL_STOCK_PICKER_CATEGORY },
};

/** Place supplier-independent steel stock beside the existing structural section tiles. */
export const PART_GALLERY_TILES: readonly PartTile[] = PART_TILES.flatMap((tile, index) =>
  tile.group === 'steel' && PART_TILES[index + 1]?.group !== 'steel' ? [tile, publishedSteelTile] : [tile]);

/** 窓の今の選択(今の札の印と、鋼材の札で鋼種を引き継ぐのに使う)。 */
export interface PickerSelection {
  readonly category: PickerCategory;
  readonly steelMaterial: StructuralMaterialChoice;
  readonly steelShape: SteelSectionCatalog;
}

/** 今の選択を表す札か。鋼材は鋼種を指定した行で、今の断面と鋼種がその札の行の物の時(鋼種未指定の従来の行に当たる札は無い)。 */
export function isCurrentTile(tile: PartTile, current: PickerSelection): boolean {
  if (tile.pick.kind === 'category') return tile.pick.category === current.category;
  const { entry } = tile.pick;
  return current.category === 'structuralSection' && entry.grades.some((grade) => grade === current.steelMaterial)
    && activeSteelShape(current.steelMaterial, current.steelShape) === entry.catalog;
}

/** 札を押した時の動き: 今の選択の札はそのまま欄の段へ、分類の札は分類を替え、鋼材の札は断面の最初の呼びへ選び直す。 */
type TileAction =
  | { readonly kind: 'fields' }
  | { readonly kind: 'category'; readonly value: PickerCategory }
  | { readonly kind: 'jump'; readonly target: PickerJumpTarget };

/** 鋼材の札の鋼種は、今の鋼種がその断面に在れば引き継ぎ、無ければその断面の最初の鋼種にする。 */
export function tileAction(tile: PartTile, current: PickerSelection): TileAction {
  if (isCurrentTile(tile, current)) return { kind: 'fields' };
  if (tile.pick.kind === 'category') return { kind: 'category', value: tile.pick.category };
  const { entry } = tile.pick;
  const material = entry.grades.find((grade) => grade === current.steelMaterial) ?? entry.grades[0];
  const first = structuralPartChoices(material, entry.catalog)[0];
  return { kind: 'jump', target: { kind: 'steel', material, shape: entry.catalog, choiceKey: first.key, lengthSource: null } };
}

/** 札の絵の枠(px)。絵はこの中に縦横同じ縮尺で収め、中央に置く。 */
export const TILE_FIGURE = { width: 48, height: 32 } as const;

type Point = readonly [x: number, y: number];
/** 絵の形 1 つ(mm、y は上向き): 円、または折れ線(閉じるかどうか)。 */
type Shape = { readonly kind: 'circle'; readonly center: Point; readonly radius: number }
  | { readonly kind: 'line'; readonly points: readonly Point[]; readonly closed: boolean };
type Dims = ReadonlyMap<string, number>;

const circle = (radius: number, center: Point = [0, 0]): Shape => ({ kind: 'circle', center, radius });
const box = (x0: number, y0: number, x1: number, y1: number): Shape =>
  ({ kind: 'line', points: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], closed: true });
const segment = (from: Point, to: Point): Shape => ({ kind: 'line', points: [from, to], closed: false });
const around = (count: number, radius: number): Point[] =>
  Array.from({ length: count }, (_, index): Point => [radius * Math.cos(index * 2 * Math.PI / count), radius * Math.sin(index * 2 * Math.PI / count)]);

/** 二面幅 acrossFlats の正六角形(上下が平ら)。 */
function hexagon(acrossFlats: number): Shape {
  return { kind: 'line', points: around(6, acrossFlats / Math.sqrt(3)), closed: true };
}

/** 寸法の表の鍵が全部正の値で在る時だけ形を作る(1 つでも無ければ絵を描かない。値を作らない)。 */
function withDims(dims: Dims, keys: readonly string[], build: (values: readonly number[]) => readonly Shape[]): readonly Shape[] | null {
  const values = keys.map((key) => dims.get(key));
  return values.every((value): value is number => value !== undefined && value > 0) ? build(values) : null;
}

/** 軸受: 外径と内径の円、その間に玉 8 つ(玉の径と位置は外径と内径の中間から決める簡略の絵)。 */
function bearingShapes(bore: number, outside: number): readonly Shape[] {
  return [circle(outside / 2), circle(bore / 2), ...around(8, (bore + outside) / 4).map((center) => circle((outside - bore) / 10, center))];
}

/** 締結部品と軸受の絵(寸法の表の行の鍵は dimensionTable.ts の K-07c の鍵)。六角ボルトは横から、ほかは上から見た形。 */
const FASTENER_SHAPES: Readonly<Record<FastenerCategory, (dims: Dims) => readonly Shape[] | null>> = {
  hexBolt: (dims) => withDims(dims, ['nominalDiameter', 'acrossFlats', 'headHeight', 'threadLength'],
    ([diameter, flats, head, thread]) => [box(-flats / 2, 0, flats / 2, head), box(-diameter / 2, -thread, diameter / 2, 0)]),
  hexNut: (dims) => withDims(dims, ['nominalDiameter', 'acrossFlats'], ([diameter, flats]) => [hexagon(flats), circle(diameter / 2)]),
  plainWasher: (dims) => withDims(dims, ['innerDiameter', 'outerDiameter'], ([inner, outer]) => [circle(outer / 2), circle(inner / 2)]),
  springWasher: (dims) => withDims(dims, ['innerDiameter', 'outerDiameter', 'thickness'], ([inner, outer, gap]) => [
    circle(outer / 2), circle(inner / 2),
    segment([-gap / 2, inner / 2], [-gap / 2, outer / 2]), segment([gap / 2, inner / 2], [gap / 2, outer / 2])]),
  socketHeadCapScrew: (dims) => withDims(dims, ['headDiameter', 'socketWidth'], ([head, socket]) => [circle(head / 2), hexagon(socket)]),
  panHeadScrew: (dims) => withDims(dims, ['headDiameter', 'nominalDiameter'], ([head, diameter]) => [
    circle(head / 2), segment([-diameter / 2, 0], [diameter / 2, 0]), segment([0, -diameter / 2], [0, diameter / 2])]),
  deepGrooveBallBearing: (dims) => withDims(dims, ['boreDiameter', 'outsideDiameter'], ([bore, outside]) => bearingShapes(bore, outside)),
};

const px = (value: number): string => String(Math.round(value * 100) / 100);

/** 形を札の枠に縦横同じ縮尺で収め、中央に置いた path(y は下向きへ直す)。 */
function shapePaths(shapes: readonly Shape[]): readonly string[] {
  const points = shapes.flatMap((shape): Point[] => shape.kind === 'line' ? [...shape.points] : [
    [shape.center[0] - shape.radius, shape.center[1] - shape.radius], [shape.center[0] + shape.radius, shape.center[1] + shape.radius]]);
  const xs = points.map((point) => point[0]);
  const ys = points.map((point) => point[1]);
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const scale = Math.min(TILE_FIGURE.width / (maxX - minX), TILE_FIGURE.height / (maxY - minY));
  if (!Number.isFinite(scale)) return [];
  const left = (TILE_FIGURE.width - (maxX - minX) * scale) / 2;
  const top = (TILE_FIGURE.height - (maxY - minY) * scale) / 2;
  const at = ([x, y]: Point): string => `${px(left + (x - minX) * scale)} ${px(top + (maxY - y) * scale)}`;
  return shapes.map((shape) => {
    if (shape.kind === 'line') return `M ${shape.points.map(at).join(' L ')}${shape.closed ? ' Z' : ''}`;
    const [cx, cy] = shape.center;
    const radius = px(shape.radius * scale);
    const arc = (to: Point): string => `A ${radius} ${radius} 0 1 0 ${at(to)}`;
    return `M ${at([cx - shape.radius, cy])} ${arc([cx + shape.radius, cy])} ${arc([cx - shape.radius, cy])} Z`;
  });
}

const rowDims = (part: ReturnType<typeof standardFigurePart>): Dims => new Map(part.rows.map((row) => [row.key, row.value]));

/**
 * 鋼材の札の絵: 断面の最初の呼び(断面の欄で最初に出る鋼種)の、置く時と同じ形の断面。断面の輪を持たない形(円柱で作る丸鋼・鋼管など)は、
 * 寸法の表の外径と肉厚・径・幅と厚さから円か長方形で描く。
 */
function steelPaths(entry: SteelSectionEntry): readonly string[] {
  const choice = structuralPartChoices(entry.grades[0], entry.catalog)[0];
  const part = standardFigurePart('structuralSection', choice, DEFAULT_STANDARD_PART_PICKER.dimensionSeries, DEFAULT_STANDARD_PART_PICKER.threadSeries);
  const document = part.build();
  const outline = document === null ? null : profileOutlinePaths(document, TILE_FIGURE.width, TILE_FIGURE.height);
  if (outline !== null) return outline;
  const dims = rowDims(part);
  const simple = withDims(dims, ['outsideDiameter', 'wallThickness'], ([outside, wall]) => [circle(outside / 2), circle(outside / 2 - wall)])
    ?? withDims(dims, ['diameter'], ([diameter]) => [circle(diameter / 2)])
    ?? withDims(dims, ['width', 'thickness'], ([width, thickness]) => [box(0, 0, width, thickness)]);
  return simple === null ? [] : shapePaths(simple);
}

const polygon = (points: readonly Point[]): Shape => ({ kind: 'line', points, closed: true });

/** A pipe elbow, four-slot extrusion and toothed timing pulley identify the unloaded catalogs. */
function familyTileShapes(): Readonly<Record<FamilyPickerCategory, readonly Shape[]>> {
  const quarter = (radius: number): Point[] => Array.from({ length: 9 }, (_, i): Point => {
    const angle = i * Math.PI / 16;
    return [radius * Math.cos(angle), radius * Math.sin(angle)];
  });
  const slot: readonly Point[] = [[-16, -16], [-3, -16], [-3, -12], [-6, -12], [-6, -8],
    [6, -8], [6, -12], [3, -12], [3, -16]];
  const sections = [slot, slot.map(([x, y]): Point => [-y, x]),
    slot.map(([x, y]): Point => [-x, -y]), slot.map(([x, y]): Point => [y, -x])];
  const tooth = [[0, 13], [0.24, 16], [0.55, 16], [0.79, 13]] as const;
  const pulley = Array.from({ length: 12 }, (_, i) => tooth.map(([offset, radius]): Point => {
    const angle = (i + offset) * Math.PI / 6;
    return [radius * Math.cos(angle), radius * Math.sin(angle)];
  })).flat();
  return {
    piping: [polygon([[5, -8], [16, -8], ...quarter(16), [-8, 16], [-8, 5], ...quarter(5).reverse()]),
      segment([5, -3], [16, -3]), segment([-3, 5], [-3, 16])],
    aluminumFrame: [polygon(sections.flat()), circle(3)],
    mechanical: [polygon(pulley), circle(5)],
    [STEEL_STOCK_PICKER_CATEGORY]: [polygon([[-18, -3], [-5, 8], [18, 8], [5, -3]]),
      segment([-18, -3], [-18, -7]), segment([-18, -7], [5, -7]), segment([5, -7], [18, 4]), segment([18, 4], [18, 8])],
  };
}

const FAMILY_TILE_SHAPES = familyTileShapes();

function tileFigurePaths(tile: PartTile): readonly string[] {
  if (tile.pick.kind === 'steel') return steelPaths(tile.pick.entry);
  const { category } = tile.pick;
  if (isFamilyPickerCategory(category)) return shapePaths(FAMILY_TILE_SHAPES[category]);
  if (category === 'structuralSection') return [];
  const { dimensionSeries, threadSeries } = DEFAULT_STANDARD_PART_PICKER;
  const shapes = FASTENER_SHAPES[category](rowDims(standardFigurePart(category, defaultStandardPartChoice(category, dimensionSeries),
    dimensionSeries, threadSeries)));
  return shapes === null ? [] : shapePaths(shapes);
}

const figures = new Map<string, readonly string[]>();

/** 札の絵の path(札の枠 TILE_FIGURE に収めた物。描かない札は空)。札ごとに 1 回だけ作って覚える(窓は描き直すたびに呼ぶ)。 */
export function partTileFigure(tile: PartTile): readonly string[] {
  const known = figures.get(tile.key);
  if (known !== undefined) return known;
  const paths = tileFigurePaths(tile);
  figures.set(tile.key, paths);
  return paths;
}
