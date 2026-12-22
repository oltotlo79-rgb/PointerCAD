import { magnitudeAtLeast } from '@pointercad/model';
import type { BomColumnId, BomRow } from '@pointercad/model';

import { displayNumber } from '../sketch/numericInputPresentation.js';
import { t, type MessageKey } from '../i18n/t.js';
import { catalogSteelCondition, catalogSteelGeometry, catalogSteelOptionText } from './catalogSteelReportText.js';

const STANDARD_DETAIL_LABELS: Readonly<Record<NonNullable<BomRow['standardDetails']>['confirmation'], MessageKey>> = {
  table: 'assembly.bom.source.table',
  'final-standard': 'assembly.bom.source.standard',
  'manufacturer-catalog': 'assembly.bom.source.manufacturer',
  draft: 'assembly.bom.source.draft',
  'tool-screen': 'assembly.bom.source.tool',
  unverified: 'assembly.bom.source.unverified',
};

/** 表が描く 1 行。model の数値を画面用の文字列へ変えたもの。 */
export interface BomTableRow {
  readonly key: string;
  readonly active: boolean;
  readonly componentIds: readonly string[];
  readonly cells: Readonly<Record<BomColumnId, string>>;
  readonly massTitle: string | undefined;
  readonly standardCells?: readonly [number: string, confirmation: string];
}

const GRAMS_PER_KILOGRAM = 1000;

/** 表示した g の値で単位を決め、説明には元の g の値を残す。 */
function formatBomMassDetails(grams: number | null): { text: string; full?: string } {
  if (grams === null || !Number.isFinite(grams)) return { text: '' };
  const inGrams = displayNumber(grams);
  const roundedGrams = Number(inGrams.text);
  const text = magnitudeAtLeast(roundedGrams, GRAMS_PER_KILOGRAM)
    ? `${displayNumber(roundedGrams / GRAMS_PER_KILOGRAM).text} kg`
    : `${inGrams.text} g`;
  return { text, full: `${inGrams.full} g` };
}

export function formatBomMass(grams: number | null): string {
  return formatBomMassDetails(grams).text;
}

/** 入れ子の部品は画面に存在する最上位インスタンスを選び、同じIDを重ねない。 */
export function bomSelectionIds(row: BomRow): readonly string[] {
  const ids = row.occurrencePaths
    .map((path) => path[0])
    .filter((id): id is string => id !== undefined);
  return [...new Set(ids.length === 0 ? row.componentIds : ids)];
}

function mechanicalBomText(mechanical: NonNullable<NonNullable<BomRow['standardDetails']>['mechanical']>): string {
  const format = (key: MessageKey, fields: Readonly<Record<string, string | number>>): string =>
    t(key).replace(/\{(\w+)\}/gu, (token, field: string) => field === 'designation' ? mechanical.designation : String(fields[field] ?? token));
  switch (mechanical.kind) {
    case 'timingBelt':
      if (mechanical.lengthCallout !== undefined && mechanical.pitchLengthMm !== undefined) {
        const fields = { callout: mechanical.lengthCallout, length: mechanical.pitchLengthMm,
          teeth: mechanical.teeth, width: mechanical.widthMm };
        return mechanical.widthCallout === undefined
          ? format('assembly.bom.drive.trapezoidalTimingBelt', fields)
          : format('assembly.bom.drive.trapezoidalTimingBeltWithWidthCallout', { ...fields, widthCallout: mechanical.widthCallout });
      }
      return mechanical.pitchLengthMm === undefined
        ? format('assembly.bom.drive.timingBelt', { teeth: mechanical.teeth, width: mechanical.widthMm })
        : format('assembly.bom.drive.curvedTimingBelt', { teeth: mechanical.teeth, length: mechanical.pitchLengthMm, width: mechanical.widthMm });
    case 'vBelt':
      return format('assembly.bom.drive.vBelt', { length: mechanical.lengthMm });
    case 'vRibbedBelt':
      return format('assembly.bom.drive.vRibbedBelt', { ribs: mechanical.ribs, length: mechanical.lengthMm });
    case 'rollerChain':
      return format(mechanical.link === 'inner' ? 'assembly.bom.drive.innerLink' : 'assembly.bom.drive.outerLink', { links: mechanical.links });
    case 'catalogGear':
      return format(GEAR_BOM_LABELS[mechanical.form], { teeth: mechanical.teeth, width: mechanical.widthMm,
        pressure: mechanical.pressureAngle, helix: mechanical.helixAngle ?? '' });
    case 'catalogTimingPulley':
      return format(mechanical.form === 'trapezoidal' ? 'assembly.bom.pulley.trapezoidal' : 'assembly.bom.pulley.curved',
        { width: mechanical.faceWidthMm, bore: mechanical.boreMm });
    case 'catalogVPulley':
      return format('assembly.bom.pulley.v', { diameter: mechanical.datumDiameterMm, bore: mechanical.boreMm });
    case 'catalogCountersunkRivet':
      return format('assembly.bom.mechanical.countersunkRivet', {
        length: mechanical.lengthMm, head: mechanical.headDiameterMm, angle: mechanical.includedAngle,
      });
    case 'catalogSquareNut':
      return format('assembly.bom.mechanical.squareNut', {
        acrossFlats: mechanical.acrossFlatsMm, height: mechanical.heightMm, pitch: mechanical.pitchMm,
      });
    case 'catalogTaperKey':
      return format('assembly.bom.mechanical.taperKey', { length: mechanical.lengthMm });
    case 'catalogWoodruffKey':
      return format(mechanical.form === 'flat' ? 'assembly.bom.mechanical.woodruffFlat' : 'assembly.bom.mechanical.woodruffRound', {});
  }
}

const GEAR_BOM_LABELS = {
  spur: 'assembly.bom.mechanical.spur',
  helical: 'assembly.bom.mechanical.helical',
  rack: 'assembly.bom.mechanical.rack',
} as const satisfies Readonly<Record<string, MessageKey>>;

function bomDisplayName(row: BomRow, stockOptions: string): string {
  const mechanical = row.standardDetails?.mechanical;
  if (mechanical === undefined) return stockOptions ? `${row.name} / ${stockOptions}` : row.name;
  // 歯車とプーリーの部品名は、呼びと入れた寸法を既に持つ(入れた式のまま)。名前を替えていない時はそのまま出す。
  if (row.name === mechanical.generatedName && (mechanical.kind === 'catalogGear'
    || mechanical.kind === 'catalogTimingPulley' || mechanical.kind === 'catalogVPulley')) return row.name;
  const detail = mechanicalBomText(mechanical);
  return row.name === mechanical.generatedName ? detail : `${row.name} / ${detail}`;
}

/** Reuse the assembly and CSV name for a mechanical part on a drawing sheet. */
export function mechanicalBomPrintName(row: BomRow): string | undefined {
  return row.standardDetails?.mechanical === undefined ? undefined : bomDisplayName(row, '');
}

/** model の集計行を、選択との対応と表示書式を持つ表の行へ直す純関数。 */
export function bomTableRows(
  rows: readonly BomRow[],
  selection: readonly string[],
  materialLabel: (materialId: string, fallback: string) => string = (_id, fallback) => fallback,
): readonly BomTableRow[] {
  const selected = new Set(selection);
  return rows.map((row) => {
    const componentIds = bomSelectionIds(row);
    const mass = formatBomMassDetails(row.massTotal);
    const steel = row.standardDetails?.steelStock;
    const section = steel === undefined ? '' : catalogSteelOptionText(steel);
    const showCutLength = steel?.linearLengthMm !== undefined && row.name !== row.standardDetails?.generatedSteelName;
    const stockOptions = showCutLength ? [section, `${t('catalog.mechanical.length')} ${steel.linearLengthMm} mm`]
      .filter(Boolean).join(' / ') : section;
    const name = bomDisplayName(row, stockOptions);
    return {
      key: row.rowKey,
      active: componentIds.some((id) => selected.has(id)),
      componentIds,
      massTitle: mass.full,
      ...(row.standardDetails === undefined ? {} : {
        standardCells: [row.standardDetails.number, [
          t(STANDARD_DETAIL_LABELS[row.standardDetails.confirmation]),
          ...(row.standardDetails.mechanical?.kind === 'timingBelt' && row.standardDetails.mechanical.pitchLengthMm !== undefined
            ? [t('assembly.drive.referenceWidthCombination')] : []),
          ...(steel === undefined ? [] : [
            catalogSteelCondition(steel.stock), catalogSteelGeometry(steel.stock),
          ]),
        ].filter(Boolean).join(' / ')] as const,
      }),
      cells: {
        number: String(row.number),
        name,
        configuration: row.configurationName ?? '',
        quantity: String(row.quantity),
        // 材質の無い族の部品で、行が密度の材質を持たない時は行の材質の表示(既定の鋼と出さない。統括 22:5x の (d))。
        material: row.catalogMaterialLabel ?? materialLabel(row.materialId, row.materialName),
        mass: mass.text,
      },
    };
  });
}
