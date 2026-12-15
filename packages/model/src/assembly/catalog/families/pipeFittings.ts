/**
 * 族: ねじ込み式可鍛鋳鉄製管継手(JIS B 2301)の 90° エルボ・同径チーズ・同径ソケット(K-28 束 1。設計 wip/k28-design-v2.md)。呼び 1/8〜6 の 14 行。
 *
 * 寸法(資料の番号・URL・発行元は担当の資料の記録だけに置く。製品には JIS の番号だけ):
 * - エルボ・チーズの中心から端面まで A、ソケットの長さ L: 互いに独立な 2 つの公開の資料(JIS B 2301 の品の表)で一致した値。
 * - 腕の外径(めねじ側の外径 A1。参考寸法)・めねじ部の長さ l′(参考寸法)・呼びの対: 継手の端部の表(`pipeFittingEnds.ts`)。
 * - 穴の径: 管用テーパねじ(JIS B 0203)の基準径の位置の谷の径 d1(`thread/pipeThread.ts`)。
 * 照らす側の値は pipeFittingOracle.fixture.json。形は `profiles/pipeFitting.ts` の簡略形状(帯・リブ・面取り・ねじの山とテーパは作らない)。
 * 可鍛鋳鉄の密度は密度の表に無いので、密度の材質を持たない(質量は出さない。統括の決定 2026-11-17 19:5x の (1) と同じ扱い)。
 * 選ぶ画面の寸法の欄(P-03): 内径(穴の径)・外径・長さを範囲で絞る(3 族とも同じ欄)。
 */
import { CATALOG_EVIDENCE_TITLES } from '../evidenceTitles.js';
import { findPipeThread } from '../../../thread/pipeThread.js';
import { buildPipeFittingPart, pipeFittingVolume, type PipeFittingDimensions, type PipeFittingKind } from '../profiles/pipeFitting.js';
import type { CatalogFamily, CatalogItemRow } from '../types.js';
import { pipeFittingEnd } from './pipeFittingEnds.js';

/** [ねじの呼び(B), エルボの A, チーズの A, ソケットの L](mm)。 */
type FittingRecord = readonly [string, number, number, number];

const RECORDS: readonly FittingRecord[] = [
  ['1/8', 17, 17, 22], ['1/4', 19, 19, 25], ['3/8', 23, 23, 30], ['1/2', 27, 27, 35], ['3/4', 32, 32, 40], ['1', 38, 38, 45],
  ['1 1/4', 46, 46, 50], ['1 1/2', 48, 48, 55], ['2', 57, 57, 60], ['2 1/2', 69, 69, 70], ['3', 78, 78, 75], ['4', 97, 97, 85],
  ['5', 113, 113, 95], ['6', 132, 132, 105],
];

/** 出どころの欄は JIS の番号だけを持つ(資料の番号・URL・発行元は製品に書かない)。表の版の年は資料に書いていないので持たない。 */
const FITTING_EVIDENCE = {
  title: CATALOG_EVIDENCE_TITLES.threadedPipeFitting,
  edition: null,
  locator: 'JIS B 2301 の品の表: エルボ・チーズの中心から端面まで A、ソケットの長さ L、端部のめねじ側の外径 A1(参考)・めねじ部の長さ l′(参考)',
  reference: 'JIS B 2301',
} as const;

const SIMPLIFIED = ['帯・リブ・面取り・ねじの山とテーパは作らない。穴は管用テーパねじの基準径の位置の谷の径'] as const;
const KIND_TEXT: Readonly<Record<PipeFittingKind, string>> = { elbow: 'エルボ', tee: 'チーズ', socket: 'ソケット' };

/** 呼びの行。穴の径・端部の寸法の引けない呼びは作らない(表の全部の呼びは引ける)。 */
function rowsOf(kind: PipeFittingKind): readonly CatalogItemRow[] {
  return RECORDS.flatMap(([thread, elbow, tee, socket]): CatalogItemRow[] => {
    const bore = findPipeThread('taper', thread)?.minorDiameter;
    const end = pipeFittingEnd(thread);
    if (bore === undefined || end === undefined) return [];
    const pipe = String(end.pipeSize);
    return [{ key: `${kind}-${pipe}A`, size: `${pipe}A (Rc${thread})`, standardLabel: 'JIS B 2301',
      dims: { length: kind === 'elbow' ? elbow : kind === 'tee' ? tee : socket, outerDiameter: end.outerDiameter, boreDiameter: bore,
        femaleThreadLength: end.femaleThreadLength, pipeSize: end.pipeSize },
      evidence: FITTING_EVIDENCE, verification: 'manufacturer-catalog', verified: true, note: '', simplified: SIMPLIFIED }];
  });
}

function dimensionsOf(row: CatalogItemRow): PipeFittingDimensions {
  return { length: row.dims.length ?? NaN, outerDiameter: row.dims.outerDiameter ?? NaN, boreDiameter: row.dims.boreDiameter ?? NaN };
}

function fittingFamily(kind: PipeFittingKind): CatalogFamily {
  const name = (row: CatalogItemRow): string => `${KIND_TEXT[kind]} ${row.size}`;
  return {
    id: `pipe-fitting-${kind}`,
    group: 'piping',
    kindKey: `catalog.piping.kind.${kind}`,
    catalogRevision: `pipe-fitting-${kind}-2026-11-r1`,
    generatorRevision: 'pipe-fitting-1',
    options: [],
    stock: 'count',
    diagram: kind === 'elbow' ? 'pipeElbow' : kind === 'tee' ? 'pipeTee' : 'pipeSocket',
    rows: rowsOf(kind),
    filterFields: [
      { key: 'boreDiameter', labelKey: 'catalog.dimension.innerDiameter', unit: 'mm', kind: 'range' },
      { key: 'outerDiameter', labelKey: 'catalog.dimension.outerDiameter', unit: 'mm', kind: 'range' },
      { key: 'length', labelKey: 'catalog.dimension.length', unit: 'mm', kind: 'range' },
    ],
    build: (row) => buildPipeFittingPart(kind, dimensionsOf(row), name(row)),
    nominalVolume: (row) => pipeFittingVolume(kind, dimensionsOf(row)),
    partName: name,
  };
}

export const PIPE_FITTING_FAMILIES: Readonly<Record<PipeFittingKind, CatalogFamily>> = {
  elbow: fittingFamily('elbow'), tee: fittingFamily('tee'), socket: fittingFamily('socket'),
};
