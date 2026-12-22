import { catalogDocumentedStandardNumber } from './catalog/catalogStandardCitation.js';
import type { CatalogSteelStockUse } from './catalog/catalogSteelStockUse.js';
import { catalogSteelStockUse, resolveCatalogItem } from './catalog/source.js';
import type { MechanicalBomDetails } from './catalog/types.js';
import type { StandardPartSource } from './resolveAssembly.js';
import { ADDED_DEEP_GROOVE_BALL_BEARINGS } from './standard/bearings.js';
import { legacyStandardDimensionRow, standardPartRejection } from './standard/buildStandardPart.js';
import { steelProductFromSource } from './standard/steelCatalog.js';

interface BomStandardDetails {
  readonly number: string;
  readonly steelStock?: CatalogSteelStockUse;
  readonly generatedSteelName?: string;
  readonly mechanical?: MechanicalBomDetails & { readonly generatedName: string };
  readonly confirmation: 'table' | 'final-standard' | 'manufacturer-catalog' | 'draft' | 'tool-screen' | 'unverified';
}

const NO_EVIDENCE: BomStandardDetails = { number: '', confirmation: 'unverified' };

/** Report the saved dimension row's evidence level, without deriving it from the displayed part name. */
export function bomStandardDetails(source: StandardPartSource,
  steelStock = catalogSteelStockUse(source)): BomStandardDetails | undefined {
  if (source.catalog === 'filletWeld') return undefined;
  if (source.catalog === 'catalogItem') {
    const { item } = resolveCatalogItem(source);
    if (item === null) return NO_EVIDENCE;
    const { family, row, values } = item;
    const confirmation = row.valueSource?.kind === 'toolScreen' ? 'tool-screen'
      : !row.verified && row.verification !== 'draft' ? 'unverified' : row.verification;
    const mechanical = family.mechanicalBomDetails?.(row, values);
    const validStandardConfiguration = family.standardRequiresMechanicalBomDetails !== true || mechanical != null;
    return { number: validStandardConfiguration ? catalogDocumentedStandardNumber(row) : '',
      confirmation: validStandardConfiguration ? confirmation : 'unverified',
      ...(steelStock === null ? {} : { steelStock }),
      ...(steelStock?.linearLengthMm === undefined ? {} : { generatedSteelName: family.partName(row, values) }),
      ...(mechanical == null ? {} : { mechanical: { ...mechanical, generatedName: family.partName(row, values) } }) };
  }
  const steel = steelProductFromSource(source);
  if (steel !== undefined) {
    if (standardPartRejection(source) !== null) return NO_EVIDENCE;
    const standard = steel.standardEdition.dimensions;
    return { number: standard.number, confirmation: standard.verification };
  }
  const row = legacyStandardDimensionRow(source);
  if (row === undefined) return NO_EVIDENCE;
  const match = /^JIS-([A-Z])-(\d+):(\d{4}):/u.exec(row.key);
  if (match === null) return NO_EVIDENCE;
  const manufacturer = ADDED_DEEP_GROOVE_BALL_BEARINGS.some((candidate) => candidate.key === row.key);
  return { number: 'JIS ' + match[1] + ' ' + match[2] + ':' + match[3],
    confirmation: !row.verified ? 'unverified' : manufacturer ? 'manufacturer-catalog' : 'table' };
}
