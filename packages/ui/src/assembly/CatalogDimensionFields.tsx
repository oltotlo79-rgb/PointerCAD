/**
 * 選ぶ窓の寸法の欄(P-01)。族が宣言した欄(model の `filterFields`)を呼びの欄の前に出し、入れるたびに呼びの一覧を絞る
 * (絞りの中身は `catalogRowFilter.ts`。この部品は状態を持たず、受け取った値と結果を描くだけ)。
 * 範囲の欄(内径・外径・幅など)は最小・最大の 2 つの式の欄、一致の欄(呼び径・ピッチ・断面の太さなど)は行にある値の選択肢。
 * 絞っている時は残りの数、0 件の時はどの欄で 0 件になったかと理由を出す。
 */
import { t, type MessageKey } from '../i18n/t.js';
import { displayNumber } from '../sketch/numericInputPresentation.js';
import { messageKeyOr } from './catalogFamilyChoices.js';
import { dimensionValues, type CatalogFilterField, type DimensionDraft, type DimensionFilterResult } from './catalogRowFilter.js';
import { dimensionTableLabel, type DimensionFocus } from './dimensionTable.js';

type EmptyState = NonNullable<DimensionFilterResult['empty']>;
type ChangeDraft = (key: string, draft: DimensionDraft) => void;

/** 0 件の理由ごとの文の鍵(理由の符号に文の書き漏れがあれば型検査で落ちる)。 */
const EMPTY_REASON_KEYS = {
  inverted: 'catalog.filter.empty.inverted',
  noMatch: 'catalog.filter.empty.noMatch',
  missing: 'catalog.filter.empty.missing',
  combination: 'catalog.filter.empty.combination',
} as const satisfies Readonly<Record<EmptyState['reason']['kind'], MessageKey>>;

const NO_DRAFT: DimensionDraft = { min: '', max: '' };

interface CatalogDimensionFieldsProps {
  /** 族が宣言した欄(宣言の順)。 */
  readonly fields: readonly CatalogFilterField[];
  /** 寸法で絞る前の行(一致の欄の選択肢と、残りの数の分母)。 */
  readonly rows: Parameters<typeof dimensionValues>[0];
  readonly drafts: Readonly<Partial<Record<string, DimensionDraft>>>;
  readonly result: DimensionFilterResult;
  readonly onChange: ChangeDraft;
  readonly onDimensionFocus?: (focus: DimensionFocus | null) => void;
}

/**
 * 欄の名前。宣言の名前(種類をまたぐ共通の名前)を残し、同じ窓の寸法の表(`dimensionTable.ts`)がこの鍵を別の名前で出す時は、
 * 表の名前を補いで足す(例 呼び径 → スタッドの径)。同じ語を 2 度出さないよう、宣言の名前が表の名前で終わる時(呼び径 → 径)は
 * 宣言の名前だけ、表の名前が宣言の名前で始まる時(高さ → 高さ（最大）)は表の名前だけにする。0 件の理由の文もこの名前を使う。
 */
function fieldLabel(field: CatalogFilterField | undefined): string {
  const common = t(messageKeyOr(field?.labelKey ?? '', 'catalog.dimensionFigure.name'));
  const tableKey = field === undefined ? undefined : dimensionTableLabel(field.key);
  if (tableKey === undefined) return common;
  const table = t(tableKey);
  if (common.endsWith(table)) return common;
  if (table.startsWith(common)) return table;
  return t('catalog.filter.fieldWithTable').replace('{field}', common).replace('{table}', table);
}

/** 範囲の欄: 名前・最小と最大の 2 つの式の欄・単位。読めない文字の時は誤りの印。 */
function rangeField(field: CatalogFilterField, draft: DimensionDraft, invalid: boolean, onChange: ChangeDraft, onDimensionFocus?: CatalogDimensionFieldsProps['onDimensionFocus']): React.JSX.Element {
  const label = fieldLabel(field);
  const side = (bound: keyof DimensionDraft): React.JSX.Element => <input className="pcad-field__input"
    title={t('catalog.filter.rangeGuide')} value={draft[bound]} aria-invalid={invalid ? true : undefined}
    aria-label={t(bound === 'min' ? 'catalog.filter.min' : 'catalog.filter.max').replace('{field}', label)}
    onFocus={() => { onDimensionFocus?.({ key: field.key, unit: field.unit, source: 'row' }); }}
    onBlur={() => { onDimensionFocus?.(null); }}
    placeholder={t(bound === 'min' ? 'catalog.filter.minPlaceholder' : 'catalog.filter.maxPlaceholder')}
    onChange={(event) => { onChange(field.key, { ...draft, [bound]: event.currentTarget.value }); }} />;
  return <div key={field.key} className={'pcad-field' + (invalid ? ' pcad-field--error' : '')} role="group" aria-label={label}>
    <span className="pcad-field__label">{label}</span>
    <span className="pcad-field__expression-input">{side('min')}{side('max')}</span>
    <span className="pcad-field__unit">{field.unit}</span>
  </div>;
}

/** 一致の欄: 行にある値の選択肢(先頭は「指定なし」)。選んだ値を最小と最大の両方に入れる。 */
function exactField(field: CatalogFilterField, draft: DimensionDraft, rows: CatalogDimensionFieldsProps['rows'],
  onChange: ChangeDraft, onDimensionFocus?: CatalogDimensionFieldsProps['onDimensionFocus']): React.JSX.Element {
  const label = fieldLabel(field);
  return <label key={field.key} className="pcad-field">
    <span className="pcad-field__label">{label}</span>
    <select title={t('catalog.filter.exactGuide')} aria-label={label} className="pcad-field__input" value={draft.min}
      onFocus={() => { onDimensionFocus?.({ key: field.key, unit: field.unit, source: 'row' }); }}
      onBlur={() => { onDimensionFocus?.(null); }}
      onChange={(event) => { onChange(field.key, { min: event.currentTarget.value, max: event.currentTarget.value }); }}>
      <option value="">{t('catalog.filter.any')}</option>
      {dimensionValues(rows, field.key).map((value) => <option key={value} value={String(value)}>{displayNumber(value).text}</option>)}
    </select>
    <span className="pcad-field__unit">{field.unit}</span>
  </label>;
}

/** 0 件の時の文: どの欄で 0 件になったかと理由(その欄だけで当てはまらない時は、この種類の値の範囲)。 */
function emptyText(fields: readonly CatalogFilterField[], empty: EmptyState): string {
  const field = fields.find((candidate) => candidate.key === empty.fieldKey);
  const text = t(EMPTY_REASON_KEYS[empty.reason.kind]).replace('{field}', fieldLabel(field));
  return empty.reason.kind !== 'noMatch' ? text : text.replace('{min}', displayNumber(empty.reason.lowest).text)
    .replace('{max}', displayNumber(empty.reason.highest).text).replace('{unit}', field?.unit ?? '');
}

export function CatalogDimensionFields({ fields, rows, drafts, result, onChange, onDimensionFocus }: CatalogDimensionFieldsProps): React.JSX.Element {
  const status = result.empty !== null ? emptyText(fields, result.empty) : result.active === 0 ? null
    : t('catalog.filter.count').replace('{count}', String(result.rows.length)).replace('{total}', String(rows.length));
  return <>
    {fields.map((field) => field.kind === 'range'
      ? rangeField(field, drafts[field.key] ?? NO_DRAFT, result.unreadable.includes(field.key), onChange, onDimensionFocus)
      : exactField(field, drafts[field.key] ?? NO_DRAFT, rows, onChange, onDimensionFocus))}
    {result.unreadable.length === 0 ? null : <p className="pcad-field__message" role="alert">{t('catalog.filter.unreadable')}</p>}
    {status === null ? null : <p className={result.empty === null ? 'pcad-popover__hint' : 'pcad-field__message'} role="status">
      {status}</p>}
  </>;
}
