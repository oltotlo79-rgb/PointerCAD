import type { CatalogItemRow, CatalogStandardCitation } from './types.js';

const STANDARD_NUMBER = /^(JIS [A-Z] \d+(?:-\d+)*(?::\d{4})?|ISO \d+(?:-\d+)*(?::\d{4})?)(?:[ \u3000]*(?:\(仕様の表し方\)|\uff08仕様の表し方\uff09))?$/u;
const AMENDMENT = /^追補[1-9]\d*:\d{4}$/u;

function singleStandardNumber(label: string): string {
  return STANDARD_NUMBER.exec(label)?.[1] ?? '';
}

function citationLabel(citation: CatalogStandardCitation): string {
  const base = citation.numbers.join(' / ');
  const amendment = citation.amendment;
  return amendment === undefined ? base : `${base}／追補${amendment.sequence}:${amendment.year}`;
}

/** 同じ出典から選ぶ窓の表示と部品表用の構成を作る。 */
export function catalogStandardFields(standardCitation: CatalogStandardCitation):
{ readonly standardLabel: string; readonly standardCitation: CatalogStandardCitation } {
  return { standardLabel: citationLabel(standardCitation), standardCitation };
}

function validCitation(citation: CatalogStandardCitation): boolean {
  if (citation.numbers.length === 0 || new Set(citation.numbers).size !== citation.numbers.length
    || !citation.numbers.every((number) => singleStandardNumber(number) === number)) return false;
  const amendment = citation.amendment;
  return amendment === undefined || (citation.numbers.length === 1 && citation.numbers[0].startsWith('JIS ')
    && AMENDMENT.test(`追補${amendment.sequence}:${amendment.year}`));
}

/** 新しい複数規格・追補の行に、表示だけを書いて部品表を空欄にする漏れを防ぐ。 */
type StandardSource = Pick<CatalogItemRow, 'standardLabel' | 'standardCitation'>;

function catalogStandardFieldsValid(row: StandardSource): boolean {
  const { standardCitation, standardLabel } = row;
  if (standardCitation !== undefined) {
    return validCitation(standardCitation) && citationLabel(standardCitation) === standardLabel;
  }
  const standardParts = standardLabel.split(' / ');
  const [base, amendment, ...extra] = standardLabel.split('／');
  const isMultiple = standardParts.length > 1 && standardParts.every((part) => singleStandardNumber(part) !== '');
  const hasAmendment = extra.length === 0 && base.startsWith('JIS ') && singleStandardNumber(base) !== ''
    && amendment !== undefined && AMENDMENT.test(amendment);
  return !isMultiple && !hasAmendment;
}

/** 番号の根拠は登録行。従来の単一番号と仕様の表し方の付記も扱う。 */
export function catalogDocumentedStandardNumber(row: StandardSource): string {
  return row.standardCitation === undefined ? singleStandardNumber(row.standardLabel)
    : catalogStandardFieldsValid(row) ? citationLabel(row.standardCitation) : '';
}

/** Product evidence carries the standard number. Source documents stay outside the product. */
export function publicCatalogEvidence(row: StandardSource): CatalogItemRow['evidence'] {
  const number = catalogDocumentedStandardNumber(row);
  return { title: number, edition: null, locator: '', reference: number };
}
