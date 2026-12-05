import { expressionValueFromNumber } from '@pointercad/expression';
import { INCH_DISPLAY_DIGITS, MM_PER_INCH, type LengthUnit } from '@pointercad/model';
import type { MessageKey } from '../i18n/t.js';

/**
 * 短い表示には数を整える関数を渡す。詳細を表示する欄では 'full' を明示する。
 */
type NumberFormat = 'full' | ((value: number) => string);

function formatMeasureNumber(value: number, unit: LengthUnit, format?: NumberFormat): string {
  if (unit === 'inch' && format !== 'full') return value.toFixed(INCH_DISPLAY_DIGITS);
  return typeof format === 'function' ? format(value) : expressionValueFromNumber(value).display;
}

/**
 * 体積の表示(FR-811、FR-1122)。数だけを返し、単位の記号は呼び出し側で添える。
 * 通常の inch 欄は小数 3 桁、mm 欄は渡された書式または式エンジンの有効数字 12 桁。
 * 'full' では選んだ単位に換算した数を式エンジンの書式で表示する。
 */
export function formatVolume(volume: number, unit: LengthUnit = 'mm', format?: NumberFormat): string {
  const value = unit === 'inch' ? volume / (MM_PER_INCH * MM_PER_INCH * MM_PER_INCH) : volume;
  return formatMeasureNumber(value, unit, format);
}

/** 表面積も体積と同じ書式で、inch への換算は長さの 2 乗で行う。 */
export function formatArea(area: number, unit: LengthUnit = 'mm', format?: NumberFormat): string {
  const value = unit === 'inch' ? area / (MM_PER_INCH * MM_PER_INCH) : area;
  return formatMeasureNumber(value, unit, format);
}

/** 体積に添える単位の記号の文言キー(NFR-MA-5)。単位が増えたら型検査がここを落とす。 */
export const VOLUME_UNIT_KEYS: Readonly<Record<LengthUnit, MessageKey>> = {
  mm: 'propertyPanel.unitCubicMillimeter',
  inch: 'propertyPanel.unitCubicInch',
};

/** 面積に添える単位の記号の文言キー(NFR-MA-5)。 */
export const AREA_UNIT_KEYS: Readonly<Record<LengthUnit, MessageKey>> = {
  mm: 'propertyPanel.unitSquareMillimeter',
  inch: 'propertyPanel.unitSquareInch',
};
