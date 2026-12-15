import { exactExpressionValueFromNumber } from '@pointercad/expression';

import { appendSolid, createEmptyPartDocument, createPrimitiveFeature } from '../../../part/createPartDocument.js';
import type { PartDocument, PrimitiveFeature } from '../../../part/types.js';
import { appendBoolean, appendCylinder, origin, withName } from '../../standard/partPrimitives.js';
import type { CatalogItemRow } from '../types.js';

export function buildTaperedBearingEnvelope(dims: CatalogItemRow['dims'], name: string): PartDocument | null {
  const { boreDiameter, outsideDiameter, width } = dims;
  if (boreDiameter === undefined || outsideDiameter === undefined || width === undefined
      || ![boreDiameter, outsideDiameter, width].every(Number.isFinite) || boreDiameter <= 0 || width <= 0) return null;
  const largerBore = boreDiameter + width / 12;
  if (!(largerBore > boreDiameter && largerBore < outsideDiameter)) return null;
  const height = exactExpressionValueFromNumber(width);
  const outer = appendCylinder(createEmptyPartDocument(), outsideDiameter / 2, height);
  const created = createPrimitiveFeature(outer.document, 'cone', origin(0, 0, 0));
  const tool: PrimitiveFeature = { ...created, shape: { kind: 'cone', height,
    bottomRadius: exactExpressionValueFromNumber(boreDiameter / 2),
    topRadius: exactExpressionValueFromNumber(largerBore / 2) } };
  return withName(appendBoolean(appendSolid(outer.document, tool), 'subtract', outer.feature.id, tool.id).document, name);
}
