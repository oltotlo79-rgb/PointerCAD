import { CATALOG_EVIDENCE_TITLES } from '../evidenceTitles.js';
import { CATALOG_FAMILY_ID } from '../familyIds.js';
import { buildBushPart, type BushDimensions } from '../profiles/bush.js';
import type { CatalogFamily, CatalogItemRow } from '../types.js';

import { CLOSED_METRIC_LINEAR_BUSH_ROWS, STRAIGHT_SINTERED_BUSH_ROWS,
  type BushingRow } from './metricBushingEnvelopeRows.js';

interface EnvelopeIdentity {
  readonly id: string;
  readonly kindKey: string;
  readonly label: string;
  readonly evidenceTitle: string;
  readonly simplified: string;
}

function envelope(identity: EnvelopeIdentity, source: readonly BushingRow[]): CatalogFamily {
  const rows = source.map(([innerDiameter, outerDiameter, length, locator]) => ({
    key: `d${innerDiameter}-D${outerDiameter}-L${length}`,
    size: `${innerDiameter}×${outerDiameter}×${length}`, note: '', omitDefaultDensity: true,
    dims: { innerDiameter, outerDiameter, length }, standardLabel: identity.evidenceTitle,
    verified: true, verification: 'manufacturer-catalog', simplified: [identity.simplified],
    evidence: { title: identity.evidenceTitle, edition: null, locator, reference: '' },
  } satisfies CatalogItemRow));
  const dimensionsOf = (row: CatalogItemRow): BushDimensions => ({
    innerDiameter: row.dims.innerDiameter ?? NaN, outerDiameter: row.dims.outerDiameter ?? NaN, length: row.dims.length ?? NaN,
  });
  const partName = (row: CatalogItemRow): string => `${identity.label} ${row.size}`;
  return {
    id: identity.id, group: 'mechanical', kindKey: identity.kindKey,
    catalogRevision: `${identity.id}-r1`, generatorRevision: 'bushing-envelope-r1',
    stock: 'count', options: [], diagram: 'bush', rows, partName,
    filterFields: [
      { key: 'innerDiameter', labelKey: 'catalog.dimension.innerDiameter', kind: 'range', unit: 'mm' },
      { key: 'outerDiameter', labelKey: 'catalog.dimension.outerDiameter', kind: 'range', unit: 'mm' },
      { key: 'length', labelKey: 'catalog.dimension.length', kind: 'range', unit: 'mm' },
    ],
    shaftMountDimensions: dimensionsOf,
    build: (row) => buildBushPart(dimensionsOf(row), partName(row)),
    nominalVolume: () => null,
  };
}

export const STRAIGHT_SINTERED_BUSH = envelope({
  id: CATALOG_FAMILY_ID.sinteredBushStraight, label: '焼結ブシュ（円筒）',
  evidenceTitle: CATALOG_EVIDENCE_TITLES.sinteredBushStraight, kindKey: 'catalog.mechanical.kind.sinteredBushStraight',
  simplified: '公表された内径・外径・全長の円筒形です。材質、含油、すきま、締まり代は設定しません。',
}, STRAIGHT_SINTERED_BUSH_ROWS);

export const CLOSED_METRIC_LINEAR_BUSH = envelope({
  id: CATALOG_FAMILY_ID.linearBushClosedMetric, label: 'リニアブシュ（閉形メートル）',
  evidenceTitle: CATALOG_EVIDENCE_TITLES.linearBushClosedMetric, kindKey: 'catalog.mechanical.kind.linearBushClosedMetric',
  simplified: '公表された内径・外径・全長の外形です。溝、シール、内部部品、すきま、質量は表しません。',
}, CLOSED_METRIC_LINEAR_BUSH_ROWS);
