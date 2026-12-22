import type { CatalogRegistry } from '@pointercad/model';
import { t } from '../i18n/t.js';

/** The model exports no family type, so read it from the registry result (same as accessoryChoice.ts). */
type CatalogFamily = NonNullable<ReturnType<CatalogRegistry['loaded']>>;
type CatalogItemRow = CatalogFamily['rows'][number];
type CatalogOptionSpec = CatalogFamily['options'][number];

const EXPANDED_STOCK_FAMILY_ID = 'steel-stock-expanded-sheets';

export function changeExpandedStockOption(familyId: string | undefined, values: Readonly<Record<string, string>>,
  key: string, value: string): Readonly<Record<string, string>> {
  const next = { ...values, [key]: value };
  if (familyId !== EXPANDED_STOCK_FAMILY_ID || key !== 'longAxis' || !values.longAxis || values.longAxis === value) return next;
  return { ...next, phaseLong: '', phaseShort: '' };
}

export function expandedStockOptionGuide(familyId: string, row: CatalogItemRow | undefined, spec: CatalogOptionSpec): string | null {
  if (familyId !== EXPANDED_STOCK_FAMILY_ID || row === undefined) return null;
  const { key, min, max } = spec;
  if (key === 'tiltDegrees' && min !== undefined && max !== undefined) {
    return t('catalog.steelStock.expandedTiltGuide').replace('{min}', String(min)).replace('{max}', String(max));
  }
  const { longPitch, shortPitch } = row.dims;
  if (key === 'bondLength' && longPitch !== undefined) {
    return t('catalog.steelStock.expandedBondGuide').replace('{limit}', String(longPitch / 2));
  }
  const pitch = key === 'phaseLong' ? longPitch : key === 'phaseShort' ? shortPitch : undefined;
  return pitch === undefined ? null : t('catalog.steelStock.expandedPhaseGuide').replace('{pitch}', String(pitch));
}
