import { evaluateExpression } from '@pointercad/expression';

import { canonicalTextOf } from '../partLibrary.js';
import type { CatalogFamily, CatalogItemRow, CatalogOptionSpec, CatalogSteelStock } from './types.js';

interface SteelStockParameter {
  readonly key: string;
  readonly labelKey: string;
  readonly kind: CatalogOptionSpec['kind'];
  readonly value: string | number;
}

export interface CatalogSteelStockUse {
  readonly stock: CatalogSteelStock;
  readonly sectionKey: string;
  readonly pieceKey: string;
  readonly sectionOptions: readonly SteelStockParameter[];
}

function parameterValue(kind: CatalogOptionSpec['kind'], source: string): SteelStockParameter['value'] {
  if (kind === 'choice') return source;
  if (kind === 'structuredText') {
    try {
      return canonicalTextOf(JSON.parse(source));
    } catch {
      return source;
    }
  }
  const parsed = evaluateExpression(source);
  return parsed.ok ? parsed.value.value : source;
}

function isPieceOption(key: string): boolean {
  return key === 'length' || key === 'startMiter' || key === 'endMiter';
}

/** Derive stock and piece identities from the validated values passed to the catalog generator. */
export function steelStockUse(family: CatalogFamily, row: CatalogItemRow,
  values: Readonly<Record<string, string>>): CatalogSteelStockUse | null {
  const stock = row.steelStock;
  if (stock === undefined) return null;
  const options = family.options.map(({ key, labelKey, kind }) => ({
    key, labelKey, kind, value: parameterValue(kind, values[key] ?? ''),
  }));
  const sectionOptions = family.stock === 'linear' ? options.filter(({ key }) => !isPieceOption(key)) : options;
  const base = [family.id, family.catalogRevision, family.generatorRevision, row.key, stock.geometry];
  const withoutLabels = (parameters: readonly SteelStockParameter[]) => parameters.map(({ key, kind, value }) => [key, kind, value]);
  const sectionKey = JSON.stringify([...base, withoutLabels(sectionOptions)]);
  const pieceKey = family.stock === 'linear' ? JSON.stringify([...base, withoutLabels(options)]) : sectionKey;
  return { stock, sectionKey, pieceKey, sectionOptions };
}
