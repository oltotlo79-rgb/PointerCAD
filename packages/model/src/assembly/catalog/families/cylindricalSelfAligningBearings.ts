import { appendRing, withName } from '../../standard/partPrimitives.js';
import { createEmptyPartDocument } from '../../../part/createPartDocument.js';
import { CATALOG_EVIDENCE_TITLES } from '../evidenceTitles.js';
import { CATALOG_FAMILY_ID } from '../familyIds.js';
import type { CatalogFamily, CatalogItemRow } from '../types.js';

import { SELF_ALIGNING_BALL_CYLINDRICAL_ROWS, SELF_ALIGNING_ROLLER_CYLINDRICAL_ROWS,
  type CylindricalBearingRow } from './cylindricalSelfAligningBearingRows.js';

interface CylindricalBearingIdentity {
  readonly id: string;
  readonly kindKey: string;
  readonly label: string;
  readonly evidenceTitle: string;
}

function envelopeRows(identity: CylindricalBearingIdentity, source: readonly CylindricalBearingRow[]): readonly CatalogItemRow[] {
  return source.map(([key, d, D, B, r, first, second]) => ({
    key, size: key, standardLabel: identity.evidenceTitle,
    evidence: { title: identity.evidenceTitle, edition: null,
      locator: `冊子 2203/E ${first}／冊子 B2100E-4 ${second} 円筒穴 ${key} d・D・B・r最小`, reference: '' },
    dims: { boreDiameter: d, outsideDiameter: D, width: B, minimumChamfer: r },
    verified: true, verification: 'manufacturer-catalog', note: '', omitDefaultDensity: true,
    simplified: ['円筒穴と外形だけを表示します。内輪・ころ・保持器の詳細形状や質量は表しません。'],
  } satisfies CatalogItemRow));
}

function cylindricalEnvelope(identity: CylindricalBearingIdentity, rows: readonly CylindricalBearingRow[]): CatalogFamily {
  const partName = (row: CatalogItemRow): string => `${identity.label} ${row.size}`;
  return {
    id: identity.id, group: 'mechanical', kindKey: identity.kindKey,
    catalogRevision: identity.id + '-r1', generatorRevision: 'annular-envelope-r1',
    options: [], stock: 'count', diagram: 'bearing',
    filterFields: [
      { key: 'boreDiameter', labelKey: 'catalog.dimension.innerDiameter', kind: 'range', unit: 'mm' },
      { key: 'outsideDiameter', labelKey: 'catalog.dimension.outerDiameter', kind: 'range', unit: 'mm' },
      { key: 'width', labelKey: 'catalog.dimension.width', kind: 'range', unit: 'mm' },
    ],
    rows: envelopeRows(identity, rows), partName,
    build(row) {
      const { boreDiameter, outsideDiameter, width } = row.dims;
      if (boreDiameter === undefined || outsideDiameter === undefined || width === undefined
        || ![boreDiameter, outsideDiameter, width].every(Number.isFinite)
        || !(boreDiameter > 0 && boreDiameter < outsideDiameter && width > 0)) return null;
      const { document } = appendRing(createEmptyPartDocument(), boreDiameter / 2, outsideDiameter / 2, width);
      return withName(document, partName(row));
    },
    nominalVolume: () => null,
  };
}

export const SELF_ALIGNING_BALL_CYLINDRICAL = cylindricalEnvelope({
  id: CATALOG_FAMILY_ID.selfAligningBallCylindrical,
  kindKey: 'catalog.mechanical.kind.selfAligningBallCylindrical',
  label: '自動調心玉軸受', evidenceTitle: CATALOG_EVIDENCE_TITLES.selfAligningBallCylindrical,
}, SELF_ALIGNING_BALL_CYLINDRICAL_ROWS);

export const SELF_ALIGNING_ROLLER_CYLINDRICAL = cylindricalEnvelope({
  id: CATALOG_FAMILY_ID.selfAligningRollerCylindrical,
  kindKey: 'catalog.mechanical.kind.selfAligningRollerCylindrical',
  label: '自動調心ころ軸受', evidenceTitle: CATALOG_EVIDENCE_TITLES.selfAligningRollerCylindrical,
}, SELF_ALIGNING_ROLLER_CYLINDRICAL_ROWS);
