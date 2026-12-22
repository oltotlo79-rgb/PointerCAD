import type { SteelProfilePoint } from '../../standard/steelSectionProfiles.js';
import { publicCatalogEvidence } from '../catalogStandardCitation.js';
import { CATALOG_FAMILY_ID } from '../familyIds.js';
import { buildPulleySectionPart } from '../profiles/annularPulleyPart.js';
import type { CatalogFamily, CatalogItemRow } from '../types.js';

const id = CATALOG_FAMILY_ID.sinteredBushFlanged;
const kindKey = 'catalog.mechanical.kind.sinteredBushFlanged';
const name = '焼結ブシュ（つば付き）';
const source: readonly (readonly [
  innerDiameter: number, outerDiameter: number, length: number,
  flangeDiameter: number, flangeThickness: number,
])[] = [
  [8, 12, 6, 16, 2],
  [8, 12, 8, 16, 2],
  [8, 12, 10, 16, 2],
  [8, 12, 12, 16, 2],
];

const rows = source.map(([innerDiameter, outerDiameter, length, flangeDiameter, flangeThickness]) => ({
  key: `d${innerDiameter}-D${outerDiameter}-L${length}-F${flangeDiameter}-t${flangeThickness}`,
  size: `${innerDiameter}×${outerDiameter}×${length} / ${flangeDiameter}×${flangeThickness}`,
  searchCallout: `${innerDiameter}×${outerDiameter}×${length}`,
  note: '', omitDefaultDensity: true,
  dims: { innerDiameter, outerDiameter, length, flangeDiameter, flangeThickness },
  standardLabel: '', verified: true, verification: 'manufacturer-catalog',
  simplified: ['公称外形です。面取り、隅の丸み、材質、含油、はめあいは設定しません。'],
  evidence: publicCatalogEvidence({ standardLabel: '' }),
} satisfies CatalogItemRow));

const lengthVaries = new Set(rows.map(row => row.dims.length)).size > 1;
const lengthFilter = { key: 'length', labelKey: 'catalog.dimension.length', kind: 'range', unit: 'mm' } as const;

type Row = (typeof rows)[number];

function partName(row: Row): string {
  return `${name} ${row.size}`;
}

function build(row: Row) {
  const { innerDiameter, outerDiameter, length, flangeDiameter, flangeThickness } = row.dims;
  if (![innerDiameter, outerDiameter, length, flangeDiameter, flangeThickness]
    .every((dimension) => Number.isFinite(dimension) && dimension > 0)
    || innerDiameter >= outerDiameter || outerDiameter >= flangeDiameter || flangeThickness >= length) return null;
  const a: SteelProfilePoint = [innerDiameter / 2, 0];
  const b: SteelProfilePoint = [flangeDiameter / 2, 0];
  const c: SteelProfilePoint = [flangeDiameter / 2, flangeThickness];
  const d: SteelProfilePoint = [outerDiameter / 2, flangeThickness];
  const e: SteelProfilePoint = [outerDiameter / 2, length];
  const f: SteelProfilePoint = [innerDiameter / 2, length];
  return buildPulleySectionPart([
    { kind: 'line', from: a, to: b },
    { kind: 'line', from: b, to: c },
    { kind: 'line', from: c, to: d },
    { kind: 'line', from: d, to: e },
    { kind: 'line', from: e, to: f },
    { kind: 'line', from: f, to: a },
  ], partName(row));
}

export const SINTERED_FLANGED_BUSHING: CatalogFamily<Row> = {
  id, group: 'mechanical', kindKey, catalogRevision: `${id}-r1`, generatorRevision: 'sintered-flanged-bushing-envelope-r1',
  stock: 'count', options: [], diagram: null, rows, partName, build,
  ...(lengthVaries ? { filterFields: [lengthFilter] } : {}),
  nominalVolume: () => null,
};
