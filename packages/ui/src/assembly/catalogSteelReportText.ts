import { sha256HexSync, type SteelStockList } from '@pointercad/model';

import { t, type MessageKey } from '../i18n/t.js';
import { messageKeyOr } from './catalogFamilyChoices.js';

type SteelUse = NonNullable<SteelStockList['catalogRows'][number]['steelStock']>;
type SteelStock = SteelUse['stock'];

const AVAILABILITY = {
  marked: 'catalog.steel.marked', unconfirmed: 'catalog.steel.unconfirmed', specialOrder: 'catalog.steel.specialOrder',
} as const satisfies Readonly<Record<SteelStock['availability'], MessageKey>>;
const GEOMETRY = {
  publishedNominal: 'catalog.steel.publishedNominal', referenceDesign: 'catalog.steel.referenceDesign', measured: 'catalog.steel.measured',
} as const satisfies Readonly<Record<SteelStock['geometry'], MessageKey>>;

export function catalogSteelCondition(stock: SteelStock): string {
  const availability = t(AVAILABILITY[stock.availability]);
  return stock.finish === undefined ? availability : `${stock.finish} / ${availability}`;
}

export function catalogSteelPublishedLengths(stock: SteelStock): string | undefined {
  const lengths = stock.stockLengthsMm?.map(String).join(t('inspection.listSeparator'));
  return lengths ? t('catalog.steel.stockLengths').replace('{lengths}', lengths) : undefined;
}

export function catalogSteelGeometry(stock: SteelStock): string {
  return t(GEOMETRY[stock.geometry]);
}

type Detail = 'summary' | 'full';

function structuredSummary(value: string): string {
  const characters = Array.from(value);
  if (characters.length <= 48) return value;
  const reference = sha256HexSync(new TextEncoder().encode(value)).slice(0, 10);
  return `${characters.slice(0, 40).join('')}… [${reference}]`;
}

export function catalogSteelOptionText(use: SteelUse, detail: Detail = 'summary'): string {
  return use.sectionOptions.map(({ labelKey, kind, value }) => {
    const label = t(messageKeyOr(labelKey, 'catalog.mechanical.optionGuide'));
    const display = detail === 'summary' && kind === 'structuredText' ? structuredSummary(String(value)) : value;
    return `${label}: ${display}${kind === 'lengthExpression' ? ' mm' : ''}`;
  }).join(' / ');
}

export function catalogSteelDetailText(use: SteelUse, detail: Detail = 'summary'): string {
  return [catalogSteelCondition(use.stock), catalogSteelGeometry(use.stock),
    catalogSteelOptionText(use, detail)].filter(Boolean).join(' / ');
}
