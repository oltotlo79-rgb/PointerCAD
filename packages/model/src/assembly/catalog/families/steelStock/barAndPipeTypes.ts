import type { CatalogSteelStock } from '../../types.js';

/** 公表表の一つの組合せと、その断面に使える根拠を結ぶ。 */
export interface SteelStockRecord {
  readonly key: string;
  readonly section: string;
  readonly size: string;
  readonly cell: string;
  readonly grade?: string;
  readonly finish?: string;
  readonly availability: CatalogSteelStock['availability'];
  readonly dims: Readonly<Record<string, number>>;
  readonly publishedStandard?: string;
  readonly standardKey?: string;
  readonly referenceKey?: string;
  readonly referenceRadius?: number;
  readonly radiusLimitFactor?: number;
  readonly rounded?: boolean;
}
