import { CATALOG_EVIDENCE_TITLES } from '../../evidenceTitles.js';
import { withName } from '../../../standard/partPrimitives.js';
import { buildProfileSection, type ProfileLoops } from '../../../standard/profileExtrusion.js';
import { steelLength } from '../../../standard/steelCatalog.js';
import { steelCatalogProfile } from '../../../standard/steelProfiles/steelCatalogProfile.js';
import type { SteelProfilePoint, SteelProfileSegment } from '../../../standard/steelSectionProfiles.js';
import { lengthOptionSpec, lengthText } from '../../lengthOption.js';
import type { CatalogFamily, CatalogItemRow, CatalogSteelStock } from '../../types.js';
import { CONFIRMED_SECTION_KEYS, MANUFACTURER_CONFIRMED_SECTION_KEYS } from './confirmedSectionKeys.js';
import { LIGHT_SECTION_ROWS, ROLLED_SECTION_ROWS } from './sectionRows.js';
import { sourcedRolledSection } from './sourcedRolledSections.js';
import type { SectionStockRow } from './types.js';

interface SectionProfile extends ProfileLoops {
  readonly areaMm2: number;
}

function weldedProfile(points: readonly SteelProfilePoint[]): SectionProfile | null {
  if (points.length < 3 || !points.every(([x, y]) => Number.isFinite(x) && Number.isFinite(y))) return null;
  const area = points.reduce((sum, [x, y], index) => {
    const [nextX, nextY] = points[(index + 1) % points.length];
    return sum + x * nextY - y * nextX;
  }, 0) / 2;
  if (!Number.isFinite(area) || area === 0) return null;
  const boundary = area > 0 ? points : [...points].reverse();
  const segments = boundary.map((from, index): SteelProfileSegment =>
    ({ kind: 'line', from, to: boundary[(index + 1) % boundary.length] }));
  return { segments, holes: [], areaMm2: Math.abs(area) };
}

function sectionProfile(row: SectionStockRow): SectionProfile | null {
  if (row.profile !== undefined) return weldedProfile(row.profile.points);
  if (row.steelProfile === undefined) return null;
  const { catalog, size } = row.steelProfile;
  return steelCatalogProfile(catalog, size) ?? sourcedRolledSection(catalog, size);
}

export function sectionCatalogRow(
  row: SectionStockRow,
  geometry: CatalogSteelStock['geometry'] = 'publishedNominal',
  note = '寸法資料に基づく公称断面です。現物と供給状況は未確認です。',
): CatalogItemRow {
  const section = row.heading.normalize('NFKC');
  const verification = CONFIRMED_SECTION_KEYS.has(row.id) ? 'draft'
    : MANUFACTURER_CONFIRMED_SECTION_KEYS.has(row.id) ? 'manufacturer-catalog' : 'unverified';
  const grade = row.grade === null || section.split(/\s+/u).includes(row.grade) ? null : row.grade;
  return {
    key: row.id,
    size: [section, row.callout, grade, row.finish].filter(value => value !== null).join(' / '),
    ...(row.grade === null ? { materialLabel: '鋼種未公表', omitDefaultDensity: true }
      : { materialLabel: row.grade, densityMaterialId: 'steel' }),
    standardLabel: '公表寸法表',
    dims: row.dimensions,
    evidence: { title: CATALOG_EVIDENCE_TITLES.publishedStock, edition: null, locator: row.locator.normalize('NFKC'),
      reference: '' },
    verified: verification !== 'unverified',
    verification,
    note,
    steelStock: { section, geometry, availability: row.availability ?? 'marked',
      ...(row.finish === null ? {} : { finish: row.finish }),
      ...(row.stockLengthsMm === undefined ? {} : { stockLengthsMm: row.stockLengthsMm }) },
  };
}

function linearSections(id: string, kindKey: string, records: readonly SectionStockRow[]): CatalogFamily {
  const byId = new Map(records.map(row => [row.id, { row, profile: sectionProfile(row) }]));
  if (byId.size !== records.length || [...byId.values()].some(entry => entry.profile === null)) {
    throw new Error('Missing or duplicate sourced steel section');
  }
  const partName: CatalogFamily['partName'] = (row, values) => `${row.size} 長さ${lengthText(values)}`;
  return {
    id, kindKey, group: 'steel', catalogRevision: 'x14-sections-2026-12-r1', generatorRevision: 'x14-linear-profile-1',
    rows: records.map(row => sectionCatalogRow(row, 'publishedNominal', row.geometryEvidence === 'nominalWelded'
      ? '公表の板厚と断面寸法から作った公称形状です。溶接ビードと現物は未確認です。' : undefined)),
    options: [lengthOptionSpec('1000', row => String(byId.get(row.key)?.row.stockLengthsMm?.[0] ?? 1000))],
    filterFields: [
      { key: 'width', labelKey: 'catalog.dimension.width', unit: 'mm', kind: 'range' },
      { key: 'height', labelKey: 'catalog.dimension.height', unit: 'mm', kind: 'range' },
    ],
    stock: 'linear', diagram: null, partName,
    invalidOptionFields: (_row, values) => steelLength(values.length ?? '') === null ? ['length'] : [],
    build(row, values) {
      const length = steelLength(values.length ?? '');
      const profile = byId.get(row.key)?.profile;
      return length === null || !profile ? null : withName(buildProfileSection(profile, length), partName(row, values));
    },
    nominalVolume(row, values) {
      const length = steelLength(values.length ?? '');
      const profile = byId.get(row.key)?.profile;
      return length === null || !profile ? null : profile.areaMm2 * length.value;
    },
  };
}

export const X14_ROLLED_SECTIONS = linearSections('x14-rolled-sections', 'catalog.x14.rolledSections', ROLLED_SECTION_ROWS);
export const X14_LIGHT_SECTIONS = linearSections('x14-light-sections', 'catalog.x14.lightSections', LIGHT_SECTION_ROWS);
