import { CATALOG_EVIDENCE_TITLES } from '../../evidenceTitles.js';
import { evaluateExpression } from '@pointercad/expression';

import { buildStandardPartFromSource, createStandardPartSource, standardPartNominalVolume } from '../../../standard/buildStandardPart.js';
import { withName } from '../../../standard/partPrimitives.js';
import { buildProfileSection, type ProfileLoops } from '../../../standard/profileExtrusion.js';
import { ALL_STEEL_PRODUCTS, steelLength, steelProductOptions } from '../../../standard/steelCatalog.js';
import { steelCatalogProfile } from '../../../standard/steelProfiles/steelCatalogProfile.js';
import { isDefaultOptionValue, lengthOptionSpec, lengthText, RECT_TUBE_STOCK_FAMILY_ID, TUBE_CORNER_MEASUREMENTS_KEY } from '../../lengthOption.js';
import type { CatalogFamily, CatalogItemRow, CatalogOptionSpec, CatalogSteelStock } from '../../types.js';
import { measuredRectTubeSection, rectSection, rectTubeSection, roundSection, singleBevelSection } from './barAndPipeProfile.js';
import { BEVEL_BARS, FLAT_BARS, RECT_TUBES, ROUND_BARS, ROUND_TUBES, SMALL_TUBES, SQUARE_BARS } from './barAndPipeRows.js';
import type { SteelStockRecord } from './barAndPipeTypes.js';
import { CONFIRMED_STOCK_KEYS, MANUFACTURER_CONFIRMED_STOCK_KEYS } from './confirmedStockKeys.js';

type Values = Readonly<Record<string, string>>;
type Section = ProfileLoops & { readonly areaMm2: number };
type SectionOf = (record: SteelStockRecord, values: Values) => Section | null;
type Shape = 'roundBar' | 'roundTube' | 'rectBar' | 'flatBar' | 'rectTube';
const standardRows = new Map(ALL_STEEL_PRODUCTS.map((row) => [row.key, row]));

export const STEEL_STOCK_CATALOG_REVISION = 'jp-steel-stock-2026-12-r1';

export function stockCatalogRow(record: SteelStockRecord, geometry: CatalogSteelStock['geometry']): CatalogItemRow {
  const standard = standardRows.get(record.standardKey ?? '');
  const exactStandard = standard?.materialGrade === record.grade ? standard : undefined;
  const verification = CONFIRMED_STOCK_KEYS.has(record.key) ? 'draft'
    : MANUFACTURER_CONFIRMED_STOCK_KEYS.has(record.key) ? 'manufacturer-catalog' : 'unverified';
  const notices = [record.grade === undefined ? '鋼種は公表表に記載がありません。' : '',
    record.availability === 'unconfirmed' ? '在庫は未確認です。' : '',
    geometry === 'referenceDesign' ? '規格断面の参考形状です。実物の角部を照合してください。' : '',
    geometry === 'measured' ? '配置には実測値の入力が必要です。' : ''];
  return {
    key: record.key,
    size: [record.section, record.size, record.finish].filter(Boolean).join(' / '),
    standardLabel: record.publishedStandard ?? (exactStandard === undefined ? '公表寸法'
      : [...new Set([exactStandard.materialStandard, exactStandard.productStandard])].join(' / ')),
    ...(record.grade === undefined ? { materialLabel: '鋼種未公表', omitDefaultDensity: true as const }
      : { materialLabel: record.grade, densityMaterialId: 'steel' }),
    dims: record.dims,
    evidence: { title: CATALOG_EVIDENCE_TITLES.steelBarsAndPipes, edition: null, locator: `${record.section} ${record.cell}`, reference: '公表寸法表' },
    verification,
    verified: verification !== 'unverified',
    note: notices.filter(Boolean).join(' ') || '寸法は公表表の公称値です。',
    steelStock: { section: record.section, availability: record.availability, geometry,
      ...(record.finish === undefined ? {} : { finish: record.finish }) },
  };
}

function nominalSection(shape: Shape, record: SteelStockRecord): Section | null {
  const { diameter, width, height, thickness, outsideDiameter, wallThickness } = record.dims;
  switch (shape) {
    case 'roundBar': return roundSection(diameter);
    case 'roundTube': return roundSection(outsideDiameter, wallThickness);
    case 'rectBar': return rectSection(width, height);
    case 'flatBar': return rectSection(width, thickness);
    case 'rectTube':
      return record.referenceRadius === undefined ? null : rectTubeSection(width, height, wallThickness, record.referenceRadius);
  }
}

function recordSource(record: SteelStockRecord, length: string) {
  const existing = standardRows.get(record.standardKey ?? '');
  const standard = existing !== undefined && existing.materialGrade === record.grade
    ? existing : standardRows.get(record.referenceKey ?? '');
  return standard === undefined ? null
    : createStandardPartSource(standard.catalog, standard.size, { ...steelProductOptions(standard), length });
}

type FamilyFields = Pick<CatalogFamily, 'id' | 'kindKey' | 'diagram' | 'filterFields'>;

function linearFamily(fields: FamilyFields, records: readonly SteelStockRecord[], sectionOf: SectionOf,
  measurementOptions: readonly CatalogOptionSpec[] = []): CatalogFamily {
  const byKey = new Map(records.map((record) => [record.key, record]));
  const partName: CatalogFamily['partName'] = (row, values) => `${row.size} / ${row.materialLabel ?? ''} / 長さ ${lengthText(values)} mm`;
  return {
    ...fields, group: 'steel', stock: 'linear', catalogRevision: STEEL_STOCK_CATALOG_REVISION, generatorRevision: 'steel-stock-profile-1',
    rows: records.map((record) => stockCatalogRow(record, measurementOptions.length > 0 ? 'measured'
      : record.referenceKey === undefined && record.referenceRadius === undefined ? 'publishedNominal' : 'referenceDesign')),
    options: [lengthOptionSpec(measurementOptions.length === 0 ? '1000' : ''), ...measurementOptions],
    partName,
    invalidOptionFields(row, values) {
      if (steelLength(values.length ?? '') === null) return ['length'];
      const record = byKey.get(row.key);
      return record !== undefined && measurementOptions.length > 0 && sectionOf(record, values) === null
        ? measurementOptions.map((option) => option.key) : [];
    },
    build(row, values) {
      const record = byKey.get(row.key);
      const length = steelLength(values.length ?? '');
      if (record === undefined || length === null) return null;
      const source = recordSource(record, length.source);
      if (source !== null) {
        const part = buildStandardPartFromSource(source);
        if (part !== null) {
          const geometry = { ...part };
          delete geometry.steelStockSource;
          return withName(geometry, partName(row, values));
        }
      }
      const section = sectionOf(record, values);
      return section === null ? null : withName(buildProfileSection(section, length), partName(row, values));
    },
    nominalVolume(row, values) {
      const record = byKey.get(row.key);
      const length = steelLength(values.length ?? '');
      if (record === undefined || length === null) return null;
      const source = recordSource(record, length.source);
      const volume = source === null ? null : standardPartNominalVolume(source.catalog, source.size, source.options);
      if (volume !== null) return volume;
      const section = sectionOf(record, values);
      return section === null ? null : section.areaMm2 * length.value;
    },
  };
}

export function measuredValue(values: Values, key: string): number {
  const result = evaluateExpression(values[key] ?? '');
  return result.ok ? result.value.value : NaN;
}

function measuredTube(record: SteelStockRecord, values: Values): Section | null {
  const radius = measuredValue(values, 'outsideRadius');
  const { width, height, wallThickness } = record.dims;
  if (record.radiusLimitFactor === undefined || (record.rounded === true && radius <= 0)
    || radius > Math.round(wallThickness * record.radiusLimitFactor * 1e9) / 1e9) return null;
  return rectTubeSection(width, height, wallThickness, radius);
}

function measuredBevel(record: SteelStockRecord, values: Values): Section | null {
  return singleBevelSection(record.dims.width, record.dims.thickness,
    measuredValue(values, 'bevelRun'), measuredValue(values, 'bevelLand'));
}

const range = (key: string, label = key) => ({ key, labelKey: `catalog.dimension.${label}`, unit: 'mm', kind: 'range' } as const);
const widthAndWall = [range('width'), range('height'), range('wallThickness')];

export const ROUND_BAR_STOCK_FAMILY = linearFamily({ id: 'steel-stock-round-bars', kindKey: 'catalog.steelStock.roundBars',
  diagram: 'roundBar', filterFields: [range('diameter')] }, ROUND_BARS, (record) => nominalSection('roundBar', record));
export const SQUARE_BAR_STOCK_FAMILY = linearFamily({ id: 'steel-stock-square-bars', kindKey: 'catalog.steelStock.squareBars',
  diagram: null, filterFields: [range('width')] }, SQUARE_BARS, (record) => nominalSection('rectBar', record));
export const FLAT_BAR_STOCK_FAMILY = linearFamily({ id: 'steel-stock-flat-bars', kindKey: 'catalog.steelStock.flatBars',
  diagram: 'flatBar', filterFields: [range('width'), range('thickness')] }, FLAT_BARS, (record) => nominalSection('flatBar', record));
const rectTubeReferenceFamily = linearFamily({ id: RECT_TUBE_STOCK_FAMILY_ID, kindKey: 'catalog.steelStock.rectTubes',
  diagram: 'rectTube', filterFields: widthAndWall }, RECT_TUBES, (record) => nominalSection('rectTube', record));

const rectTubeRecords = new Map(RECT_TUBES.map((record) => [record.key, record]));
type CornerRadii = readonly [outside: number, inside: number];
const rectTubeMeasurements = {
  key: TUBE_CORNER_MEASUREMENTS_KEY, kind: 'structuredText', defaultValue: '[]', optional: true, shownInPicker: true,
  labelKey: 'catalog.steelStock.rectTubeCorners', guideKey: 'catalog.steelStock.rectTubeCornersGuide',
} as const satisfies CatalogOptionSpec;

/** 角の実測値。入れていなければ undefined(今までの断面)、外側・内側の 2 つの数でなければ null。 */
function enteredTubeRadii(values: Values): CornerRadii | undefined | null {
  const source = values[TUBE_CORNER_MEASUREMENTS_KEY] ?? rectTubeMeasurements.defaultValue;
  if (isDefaultOptionValue(rectTubeMeasurements, source)) return undefined;
  try {
    const data: unknown = JSON.parse(source);
    if (!Array.isArray(data) || data.length !== 2) return null;
    const list: readonly unknown[] = data;
    const [outside, inside] = list;
    return typeof outside === 'number' && typeof inside === 'number' ? [outside, inside] : null;
  } catch {
    return null;
  }
}

/** 実測した角の断面。作れない値は null。断面の原点は、同じ行の実測なしの断面(規格の断面は左下、ほかは中央)に合わせる。 */
function measuredTubeSection(row: CatalogItemRow, radii: CornerRadii | null): Section | null {
  const record = rectTubeRecords.get(row.key);
  if (record === undefined || radii === null) return null;
  const { width, height, wallThickness } = record.dims;
  const standard = recordSource(record, '1');
  const fromCorner = standard !== null && steelCatalogProfile(standard.catalog, standard.size) !== undefined;
  return measuredRectTubeSection(width, height, wallThickness, radii, fromCorner ? [width / 2, height / 2] : [0, 0]);
}

/** 角の実測値を任意で受ける角鋼管。入れない時の形・保存の形・根拠の表示は、行のまま変えない。 */
export const RECT_TUBE_STOCK_FAMILY: CatalogFamily = {
  ...rectTubeReferenceFamily,
  options: [...rectTubeReferenceFamily.options, rectTubeMeasurements],
  stockGeometryFor(row, values) {
    const radii = enteredTubeRadii(values);
    return radii !== undefined && measuredTubeSection(row, radii) !== null ? 'measured' : row.steelStock?.geometry ?? 'referenceDesign';
  },
  dimensionsFor(row, values): Readonly<Record<string, number>> {
    const radii = enteredTubeRadii(values);
    if (radii === undefined || radii === null || measuredTubeSection(row, radii) === null) return {};
    return { outerCornerRadius: radii[0], innerCornerRadius: radii[1] };
  },
  measuredCornerNote(row, values) {
    const record = rectTubeRecords.get(row.key);
    const radii = enteredTubeRadii(values);
    if (record === undefined || radii === undefined || measuredTubeSection(row, radii) === null) return undefined;
    return stockCatalogRow(record, 'publishedNominal').note;
  },
  invalidOptionFields(row, values) {
    const invalid = rectTubeReferenceFamily.invalidOptionFields?.(row, values) ?? [];
    const radii = enteredTubeRadii(values);
    return radii !== undefined && measuredTubeSection(row, radii) === null ? [...invalid, rectTubeMeasurements.key] : invalid;
  },
  build(row, values) {
    const radii = enteredTubeRadii(values);
    if (radii === undefined) return rectTubeReferenceFamily.build(row, values);
    const length = steelLength(values.length ?? '');
    const section = measuredTubeSection(row, radii);
    return length === null || section === null ? null
      : withName(buildProfileSection(section, length), rectTubeReferenceFamily.partName(row, values));
  },
  nominalVolume(row, values) {
    const radii = enteredTubeRadii(values);
    if (radii === undefined) return rectTubeReferenceFamily.nominalVolume(row, values);
    const length = steelLength(values.length ?? '');
    const section = measuredTubeSection(row, radii);
    return length === null || section === null ? null : section.areaMm2 * length.value;
  },
};
export const ROUND_TUBE_STOCK_FAMILY = linearFamily({ id: 'steel-stock-round-tubes', kindKey: 'catalog.steelStock.roundTubes',
  diagram: 'pipe', filterFields: [range('outsideDiameter', 'outerDiameter'), range('wallThickness')] }, ROUND_TUBES,
  (record) => nominalSection('roundTube', record));
export const SMALL_TUBE_STOCK_FAMILY = linearFamily({ id: 'steel-stock-small-rect-tubes', kindKey: 'catalog.steelStock.smallTubes',
  diagram: 'rectTube', filterFields: widthAndWall }, SMALL_TUBES, measuredTube,
  [{ key: 'outsideRadius', kind: 'numberExpression', labelKey: 'catalog.steelStock.outsideRadius', min: 0, defaultValue: '' }]);
export const BEVEL_BAR_STOCK_FAMILY = linearFamily({ id: 'steel-stock-single-bevel-bars', kindKey: 'catalog.steelStock.bevelBars',
  diagram: 'flatBar' }, BEVEL_BARS, measuredBevel,
  [{ key: 'bevelRun', kind: 'lengthExpression', labelKey: 'catalog.steelStock.bevelRun', defaultValue: '' },
    { key: 'bevelLand', kind: 'lengthExpression', labelKey: 'catalog.steelStock.bevelLand', defaultValue: '' }]);
