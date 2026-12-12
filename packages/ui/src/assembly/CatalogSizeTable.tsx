import type { CatalogRegistry } from '@pointercad/model';
import { useState } from 'react';

import { t, type MessageKey } from '../i18n/t.js';
import { displayNumber } from '../sketch/numericInputPresentation.js';
import { catalogRowLabel, messageKeyOr } from './catalogFamilyChoices.js';
import { dimensionTableColumn, type DimensionFocus } from './dimensionTable.js';
import './catalogSizeTable.css';

type Family = NonNullable<ReturnType<CatalogRegistry['loaded']>>;
type Row = Family['rows'][number];
interface Column { readonly key: string; readonly label: MessageKey; readonly unit: string }
interface Sort { readonly field: 'size' | 'standard' | Column; readonly increasing: boolean }

function columnsOf(family: Family): readonly Column[] {
  if (family.filterFields !== undefined && family.filterFields.length !== 0) {
    return family.filterFields.map(({ key, labelKey, unit }) => ({
      key, label: messageKeyOr(labelKey, dimensionTableColumn(key)?.label ?? 'catalog.dimensionFigure.name'), unit,
    }));
  }
  const columns = new Map<string, Column>();
  for (const row of family.rows) {
    if (row.listed === false) continue;
    for (const key of Object.keys(row.dims)) {
      const metadata = dimensionTableColumn(key);
      if (metadata !== undefined && !columns.has(key)) columns.set(key, { key, ...metadata });
    }
  }
  return [...columns.values()];
}

function cellValue(row: Row, column: Column): number | null {
  const value = row.dims[column.key];
  return value !== undefined && Number.isFinite(value) ? value : null;
}

const codeCollator = new Intl.Collator('ja', { numeric: true });

function sortedRows(rows: readonly Row[], sort: Sort | null): readonly Row[] {
  if (sort === null) return rows;
  const { field, increasing } = sort;
  const sign = increasing ? 1 : -1;
  return [...rows].sort((a, b) => {
    if (field === 'size' || field === 'standard') {
      return sign * codeCollator.compare(field === 'size' ? a.size : a.standardLabel, field === 'size' ? b.size : b.standardLabel);
    }
    const x = cellValue(a, field), y = cellValue(b, field);
    if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
    return sign * (x - y);
  });
}

function sortKey(field: Sort['field']): string {
  return typeof field === 'string' ? field : field.key;
}

function dimensionCell(row: Row, column: Column, onFocus?: (focus: DimensionFocus | null) => void): React.JSX.Element {
  const value = cellValue(row, column);
  const shown = value === null ? null : displayNumber(value);
  return <td key={column.key} className="pcad-catalog-size__number" title={shown?.full}
    tabIndex={onFocus === undefined || value === null ? undefined : 0}
    onFocus={onFocus === undefined ? undefined : () => { onFocus({ key: column.key, unit: column.unit, source: 'row', rowKey: row.key }); }}
    onBlur={onFocus === undefined ? undefined : () => { onFocus(null); }}>
    {shown?.text ?? t('catalog.sizeTable.unset')}
  </td>;
}

export function CatalogSizeTable({ family, rows, selectedKey, onSelect, onDimensionFocus, focusableDimensions }: {
  readonly family: Family;
  readonly rows: readonly Row[];
  readonly selectedKey: string;
  readonly onSelect: (key: string) => void;
  readonly onDimensionFocus?: (focus: DimensionFocus | null) => void;
  readonly focusableDimensions?: readonly string[];
}): React.JSX.Element {
  const [sort, setSort] = useState<Sort | null>(null);
  const columns = columnsOf(family);
  const heading = (field: Sort['field'], name: string): React.JSX.Element => {
    const id = sortKey(field);
    const same = sort !== null && sortKey(sort.field) === id;
    return <th key={id} scope="col" aria-sort={same ? sort.increasing ? 'ascending' : 'descending' : 'none'}>
      <button type="button" className="pcad-button" title={t('catalog.sizeTable.sortGuide').replace('{name}', name)}
        onFocus={typeof field === 'string' || !focusableDimensions?.includes(field.key) ? undefined
          : () => { onDimensionFocus?.({ key: field.key, unit: field.unit, source: 'row' }); }}
        onBlur={typeof field === 'string' ? undefined : () => { onDimensionFocus?.(null); }}
        onClick={() => setSort({ field, increasing: same ? !sort.increasing : true })}>
        {name}{same ? <span aria-hidden="true">{sort.increasing ? ' ↑' : ' ↓'}</span> : null}
      </button>
    </th>;
  };
  return <div className="pcad-catalog-size" role="region" aria-label={t('catalog.sizeTable.caption')}>
    <table>
      <caption>{t('catalog.sizeTable.caption')}</caption>
      <thead><tr>
        {heading('size', t('assembly.standardPart.size'))}
        {columns.map((column) => heading(column, column.unit === '' ? t(column.label) : `${t(column.label)} (${column.unit})`))}
        {heading('standard', t('catalog.sizeTable.standard'))}
      </tr></thead>
      <tbody>{sortedRows(rows, sort).map((row) => <tr key={row.key}>
        <th scope="row"><button type="button" className="pcad-button" aria-pressed={row.key === selectedKey}
          title={t('catalog.sizeTable.selectGuide').replace('{size}', row.size)}
          onClick={() => onSelect(row.key)}>{catalogRowLabel(family, row)}</button></th>
        {columns.map((column) => dimensionCell(row, column,
          row.key === selectedKey && focusableDimensions?.includes(column.key) && column.unit === 'mm' ? onDimensionFocus : undefined))}
        <td>{row.standardLabel || t('catalog.sizeTable.unset')}</td>
      </tr>)}</tbody>
    </table>
  </div>;
}
