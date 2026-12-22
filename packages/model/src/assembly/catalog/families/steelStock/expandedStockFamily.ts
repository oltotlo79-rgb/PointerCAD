import { expandedMetalBondIsResolvable, expandedMetalBounds, type RaisedExpandedMetalSpec } from '@pointercad/kernel';

import { createEmptyPartDocument } from '../../../../part/createPartDocument.js';
import type { CatalogFamily, CatalogItemRow } from '../../types.js';
import { measuredValue, STEEL_STOCK_CATALOG_REVISION, stockCatalogRow } from './barAndPipeFamily.js';
import { EXPANDED_PROFILES, EXPANDED_ROWS, type ExpandedStockRow } from './expandedStockRows.js';

type Values = Readonly<Record<string, string>>;
const LONG_FIRST = '表記の1番目の辺';
const LONG_SECOND = '表記の2番目の辺';
const expandedRows = new Map(EXPANDED_ROWS.map((record) => [record.key, record]));

function catalogRow(record: ExpandedStockRow): CatalogItemRow {
  const profile = EXPANDED_PROFILES[record.designation];
  const arrangement = record.designation.startsWith('XS') ? 'ソロバン目' : 'タタミ目';
  return stockCatalogRow({
    key: record.key,
    size: `${record.designation} ${profile.strandThickness} mm / ${record.sheet}`,
    section: 'エキスパンドメタル',
    cell: record.cell,
    ...(record.finish === undefined ? { finish: arrangement } : { finish: `${arrangement}・${record.finish}` }),
    availability: record.availability,
    publishedStandard: 'JIS G 3351',
    dims: { width: record.firstMm, length: record.secondMm, thickness: profile.strandThickness,
      longPitch: profile.longPitch, shortPitch: profile.shortPitch },
  }, 'measured');
}

function readExpanded(record: ExpandedStockRow, values: Values) {
  const profile = EXPANDED_PROFILES[record.designation];
  const axis = values.longAxis;
  const phaseLong = measuredValue(values, 'phaseLong');
  const phaseShort = measuredValue(values, 'phaseShort');
  const bondLength = measuredValue(values, 'bondLength');
  const tiltDegrees = measuredValue(values, 'tiltDegrees');
  const invalid: string[] = [];
  if (axis !== LONG_FIRST && axis !== LONG_SECOND) invalid.push('longAxis');
  if (!(phaseLong >= 0 && phaseLong < profile.longPitch)) invalid.push('phaseLong');
  if (!(phaseShort >= 0 && phaseShort < profile.shortPitch)) invalid.push('phaseShort');
  if (!(bondLength > 0 && 2 * bondLength < profile.longPitch)) invalid.push('bondLength');
  if (!(tiltDegrees > 0 && tiltDegrees < 45)) invalid.push('tiltDegrees');
  const first = axis === LONG_FIRST;
  const recipe: RaisedExpandedMetalSpec = {
    revision: 'raised-expanded-metal-r1',
    longMm: first ? record.firstMm : record.secondMm,
    shortMm: first ? record.secondMm : record.firstMm,
    longPitch: profile.longPitch,
    shortPitch: profile.shortPitch,
    bondLength,
    strandWidth: profile.strandWidth,
    strandThickness: profile.strandThickness,
    tiltDegrees,
    phaseLongMm: phaseLong,
    phaseShortMm: phaseShort,
  };
  if (invalid.length === 0 && !expandedMetalBondIsResolvable(recipe)) invalid.push('bondLength');
  if (invalid.length === 0 && expandedMetalBounds(recipe) === null) invalid.push('tiltDegrees');
  return { invalid, recipe };
}

export const EXPANDED_STOCK_FAMILY: CatalogFamily = {
  id: 'steel-stock-expanded-sheets',
  group: 'steel',
  kindKey: 'catalog.steelStock.expandedSheets',
  catalogRevision: STEEL_STOCK_CATALOG_REVISION,
  generatorRevision: 'steel-stock-expanded-r1',
  stock: 'count',
  diagram: 'flatPlate',
  rows: EXPANDED_ROWS.map(catalogRow),
  filterFields: [
    { key: 'width', labelKey: 'catalog.dimension.expandedFirstDimension', kind: 'range', unit: 'mm' },
    { key: 'length', labelKey: 'catalog.dimension.expandedSecondDimension', kind: 'range', unit: 'mm' },
    { key: 'thickness', labelKey: 'catalog.dimension.thickness', kind: 'range', unit: 'mm' },
  ],
  options: [
    { key: 'longAxis', kind: 'choice', choices: ['', LONG_FIRST, LONG_SECOND], labelKey: 'catalog.steelStock.expandedLongAxis', defaultValue: '' },
    { key: 'phaseLong', kind: 'numberExpression', labelKey: 'catalog.steelStock.expandedPhaseLong', defaultValue: '', min: 0 },
    { key: 'phaseShort', kind: 'numberExpression', labelKey: 'catalog.steelStock.expandedPhaseShort', defaultValue: '', min: 0 },
    { key: 'bondLength', kind: 'lengthExpression', labelKey: 'catalog.steelStock.expandedBondLength', defaultValue: '' },
    { key: 'tiltDegrees', kind: 'numberExpression', labelKey: 'catalog.steelStock.expandedTilt', defaultValue: '', min: 0, max: 45 },
  ],
  partName: (row) => row.size,
  invalidOptionFields(row, values) {
    const record = expandedRows.get(row.key);
    return record === undefined ? ['longAxis'] : readExpanded(record, values).invalid;
  },
  dimensionsFor(row, values) {
    const record = expandedRows.get(row.key);
    if (record === undefined) return row.dims;
    const { invalid, recipe } = readExpanded(record, values);
    return invalid.length > 0 ? row.dims : { ...row.dims, width: recipe.shortMm, length: recipe.longMm };
  },
  build(row, values) {
    const record = expandedRows.get(row.key);
    if (record === undefined) return null;
    const { invalid, recipe } = readExpanded(record, values);
    return invalid.length > 0 ? null : { ...createEmptyPartDocument(), name: row.size, expandedCatalogShape: recipe };
  },
  nominalVolume: () => null,
};
