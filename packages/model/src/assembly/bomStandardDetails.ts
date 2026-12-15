import type { CatalogSteelStockUse } from './catalog/catalogSteelStockUse.js';
import { catalogItemRow, catalogSteelStockUse } from './catalog/source.js';
import type { StandardPartSource } from './resolveAssembly.js';
import { ADDED_DEEP_GROOVE_BALL_BEARINGS } from './standard/bearings.js';
import { legacyStandardDimensionRow, standardPartRejection } from './standard/buildStandardPart.js';
import { steelProductFromSource } from './standard/steelCatalog.js';

interface BomStandardDetails {
  readonly number: string;
  readonly steelStock?: CatalogSteelStockUse;
  readonly confirmation: 'table' | 'final-standard' | 'manufacturer-catalog' | 'draft' | 'tool-screen' | 'unverified';
}

const NO_EVIDENCE: BomStandardDetails = { number: '', confirmation: 'unverified' };

function documentedStandardNumber(label: string): string {
  const match = /^(JIS [A-Z] \d+(?:-\d+)*(?::\d{4})?|ISO \d+(?:-\d+)*(?::\d{4})?)(?:[ \u3000]*(?:\(仕様の表し方\)|\uff08仕様の表し方\uff09))?$/u.exec(label);
  return match?.[1] ?? '';
}

/** Report the saved dimension row's evidence level, without deriving it from the displayed part name. */
export function bomStandardDetails(source: StandardPartSource,
  steelStock = catalogSteelStockUse(source)): BomStandardDetails | undefined {
  if (source.catalog === 'filletWeld') return undefined;
  if (source.catalog === 'catalogItem') {
    const row = catalogItemRow(source);
    if (row === null) return NO_EVIDENCE;
    const confirmation = row.valueSource?.kind === 'toolScreen' ? 'tool-screen'
      : !row.verified && row.verification !== 'draft' ? 'unverified' : row.verification;
    return { number: documentedStandardNumber(row.standardLabel), confirmation,
      ...(steelStock === null ? {} : { steelStock }) };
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
