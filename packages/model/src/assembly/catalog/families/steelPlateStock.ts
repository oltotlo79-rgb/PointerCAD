import { CATALOG_EVIDENCE_TITLES } from '../evidenceTitles.js';
import { expressionValueFromNumber } from '@pointercad/expression';

import { withName } from '../../standard/partPrimitives.js';
import { buildProfileSection } from '../../standard/profileExtrusion.js';
import { aluminumSectionProfile } from '../profiles/aluminumSection.js';
import type { CatalogFamily, CatalogItemRow } from '../types.js';
import { STEEL_PLATE_STOCK_DATA, type SteelPlateStockData } from './steelPlateStockData.js';

function plateRow([key, section, grade, finish, thickness, width, length]: SteelPlateStockData): CatalogItemRow {
  const description = section.includes(grade) ? section : `${section} ${grade}`;
  const size = [description, finish, `${thickness}×${width}×${length} mm`].filter(Boolean).join(' / ');
  return {
    key, size, dims: { thickness, width, length },
    standardLabel: '公表寸法',
    ...(grade === '' ? { materialLabel: '鋼種未公表', omitDefaultDensity: true } : { materialLabel: grade, densityMaterialId: 'steel' }),
    evidence: { title: CATALOG_EVIDENCE_TITLES.steelPlate, edition: null, reference: '', locator: '定型鋼板寸法表' },
    verified: false, verification: 'unverified', note: '板厚・幅・長さは公表された呼びの寸法です。',
    steelStock: { section, ...(finish === '' ? {} : { finish }), availability: 'marked', geometry: 'publishedNominal' },
  };
}

function dimensions(row: CatalogItemRow): { readonly thickness: number; readonly width: number; readonly length: number } | null {
  const { thickness = 0, width = 0, length = 0 } = row.dims;
  if (![thickness, width, length].every(Number.isFinite) || thickness <= 0 || thickness >= Math.min(width, length)) return null;
  return { thickness, width, length };
}

export const STEEL_PLATE_STOCK_FAMILY: CatalogFamily = {
  id: 'steel-rectangular-plate-stock', group: 'steel', kindKey: 'catalog.steel.rectangularPlate',
  catalogRevision: 'steel-rectangular-plate-stock-1', generatorRevision: 'steel-plate-extrusion-1',
  rows: STEEL_PLATE_STOCK_DATA.map(plateRow), options: [], stock: 'count', diagram: 'flatPlate',
  filterFields: [
    { key: 'thickness', labelKey: 'catalog.dimension.thickness', unit: 'mm', kind: 'exact' },
    { key: 'width', labelKey: 'catalog.dimension.width', unit: 'mm', kind: 'exact' },
    { key: 'length', labelKey: 'catalog.dimension.length', unit: 'mm', kind: 'exact' },
  ],
  partName: row => row.size,
  build(row) {
    const plate = dimensions(row);
    if (plate === null) return null;
    const profile = aluminumSectionProfile({ kind: 'flatBar', thickness: plate.width, height: plate.thickness });
    return profile === null ? null : withName(buildProfileSection(profile, expressionValueFromNumber(plate.length)), row.size);
  },
  nominalVolume(row) {
    const plate = dimensions(row);
    return plate === null ? null : plate.thickness * plate.width * plate.length;
  },
};
