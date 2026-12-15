/** 資料2のアクセサリ。正面の外径・内径が揃う、端から端まで同じ丸い樹脂管。 */
import { CATALOG_EVIDENCE_TITLES } from '../evidenceTitles.js';
import { withName } from '../../standard/partPrimitives.js';
import { buildProfileSection } from '../../standard/profileExtrusion.js';
import { lengthOf, lengthOptionSpec, lengthText } from '../lengthOption.js';
import { aluminumSectionBounds, aluminumSectionProfile, type AluminumSection } from '../profiles/aluminumSection.js';
import type { CatalogFamily, CatalogItemRow } from '../types.js';

const MIN_LENGTH_MM = 100;
const MAX_LENGTH_MM = 4000;
const PIPES = [
  { key: 'pvc-38x31', size: '塩ビパイプ 外径38・内径31', materialLabel: '塩ビ', outerDiameter: 38, unitMassKgPerM: 0.518 },
  { key: 'pc-34x31', size: 'PCパイプ 外径34・内径31', materialLabel: 'ポリカーボネート', outerDiameter: 34, unitMassKgPerM: 0.190 },
] as const;
const rows: readonly CatalogItemRow[] = PIPES.map(({ key, size, materialLabel, outerDiameter, unitMassKgPerM }) => ({
  key, size, materialLabel, standardLabel: '製造元の寸法に合わせた物',
  dims: { outerDiameter, innerDiameter: 31, unitMassKgPerM },
  evidence: { title: CATALOG_EVIDENCE_TITLES.aluminumAccessories,
    edition: null, locator: 'PDF 246 頁 樹脂管の断面と単位質量', reference: '' },
  verification: 'manufacturer-catalog', verified: true, note: '質量は資料の単位質量と切断長さから求める',
}));

function sectionOf(row: CatalogItemRow): AluminumSection {
  return { kind: 'roundBar', diameter: row.dims.outerDiameter ?? NaN, holeDiameter: row.dims.innerDiameter ?? NaN };
}

function pipeLength(values: Readonly<Record<string, string>>): ReturnType<typeof lengthOf> {
  const length = lengthOf(values);
  return length !== null && length.value >= MIN_LENGTH_MM && length.value <= MAX_LENGTH_MM ? length : null;
}

function partName(row: CatalogItemRow, values: Readonly<Record<string, string>>): string {
  return `${row.size}×${lengthText(values)}`;
}

export const RESIN_PIPE_FAMILY: CatalogFamily = {
  id: 'resin-pipe', group: 'aluminumFrame', kindKey: 'catalog.frame.kind.resinPipe',
  catalogRevision: 'resin-pipe-2026-11-r1', generatorRevision: 'resin-pipe-1',
  options: [{ ...lengthOptionSpec('1000'), min: MIN_LENGTH_MM, max: MAX_LENGTH_MM }],
  stock: 'linear', diagram: 'roundBar', rows,
  build: (row, values) => {
    const length = pipeLength(values);
    const profile = aluminumSectionProfile(sectionOf(row));
    return length === null || profile === null ? null : withName(buildProfileSection(profile, length), partName(row, values));
  },
  nominalVolume: (row, values) => {
    const length = pipeLength(values);
    const profile = aluminumSectionProfile(sectionOf(row));
    return length === null || profile === null ? null : profile.areaMm2 * length.value;
  },
  nominalMassG: (row, values) => {
    const length = pipeLength(values);
    const unitMass = row.dims.unitMassKgPerM;
    return length === null || unitMass === undefined ? null : unitMass * length.value;
  },
  sectionBounds: (row, values) => pipeLength(values) === null ? null : aluminumSectionBounds(sectionOf(row)),
  partName,
};
