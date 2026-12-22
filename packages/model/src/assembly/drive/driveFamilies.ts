/**
 * ベルト・チェーンの族(Q-04)。命令が作ったベルト・コマは族の部品(catalogItem)として置く(Q-03 の U10 の決定。保存の形は版 30 の中)。
 *
 * - ベルトの族: 形は輪と長さで決まるので、輪(歯数か、長さを数える線の上の径)・長さ(歯数か長さ mm)・幅・リブの数を族の欄に持ち、
 *   build はその欄だけから計画(Q-01)と形(Q-03)を作り直す。輪 0 を原点、輪 1 を +X、軸を +Z に置いた掛け方で、命令が組立の中に
 *   置く時の枠(原点は輪 0 の中心、x は輪 1 の中心へ、z は軸)と同じ向きになる。
 * - コマの族: 形はピッチと寸法だけで決まり、輪に依らない。欄は内・外とリンク数(リンク数は部品表の名前に出すためで、形には使わない)。
 * - 行は全部 `listed: false`(選ぶ窓に出さない。命令だけが作る)。族の id・種類の鍵・2 つの版・図は作る関数の引数で、表が入る時に
 *   登録口の 1 行と一緒に決める(design.md §9 の R2)。体積の式は持たない(nominalVolume は null。design.md §8 の V5)。
 * - 欄の鍵は保存されるので、版 30 を公開した後は変えない。命令は全部の欄を書くので、欄の既定の値は命令からは使わない。
 *   登録した族は、全部の行が既定の値で形になる事の検査のために、形になる行ごとの既定を族の側で置く(timingBeltProfiles.ts)。
 *   '1' は欄の形を満たすだけの値で、行ごとの既定を置かない族だけが使う。
 * 部品の名前(partName)は部品表の行の名前になる(前例 wrappedBush.ts)。
 */

import { evaluateExpression, exactExpressionValueFromNumber } from '@pointercad/expression';

import type { PartDocument } from '../../part/types.js';
import { REPRESENTATION_KEY, representationOf, representationOptionSpec } from '../catalog/lengthOption.js';
import type { CatalogFamily, CatalogItemRow, CatalogOptionSpec, DriveBomDetails } from '../catalog/types.js';
import { driveRowPitch, driveRowSpec } from './driveRowGeometry.js';
import type { DriveRecord } from './driveRecord.js';
import { buildDriveShape } from './driveShape.js';
import type { DriveKind, DrivePlan, DriveWheelSize } from './driveTypes.js';
import { planDrive } from './planDrive.js';
import { wheelReferenceRadius } from './wheelGeometry.js';

type BeltKind = Exclude<DriveRecord['kind'], 'rollerChain'>;
type ChainLink = 'inner' | 'outer';
type WheelSizes = readonly [DriveWheelSize, DriveWheelSize];
/** 族の決まり(表が入る時に決める所)。 */
type FamilyIdentity = Pick<CatalogFamily, 'id' | 'kindKey' | 'catalogRevision' | 'generatorRevision' | 'diagram'>;
type DriveFamily = CatalogFamily & Required<Pick<CatalogFamily, 'mechanicalBomDetails'>>;

/** コマの部品を作るための掛け方(コマの形は輪に依らないので、ピッチの合う同じ歯数の輪 2 つに偶数のリンク数で掛ける)。 */
const LINK_BUILD_TEETH = 12;
const LINK_BUILD_LINKS = 40;

const UNUSED_DEFAULT = '1';
const PULLEY_TEETH_0: CatalogOptionSpec = {
  key: 'pulleyTeeth0', kind: 'numberExpression', labelKey: 'catalog.mechanical.drive.pulleyTeeth0', min: 1, defaultValue: UNUSED_DEFAULT,
};
const PULLEY_TEETH_1: CatalogOptionSpec = {
  key: 'pulleyTeeth1', kind: 'numberExpression', labelKey: 'catalog.mechanical.drive.pulleyTeeth1', min: 1, defaultValue: UNUSED_DEFAULT,
};
const BELT_TEETH: CatalogOptionSpec = {
  key: 'teeth', kind: 'numberExpression', labelKey: 'catalog.mechanical.drive.teeth', min: 1, defaultValue: UNUSED_DEFAULT,
};
const BELT_WIDTH: CatalogOptionSpec = {
  key: 'width', kind: 'lengthExpression', labelKey: 'catalog.mechanical.drive.width', defaultValue: UNUSED_DEFAULT,
};
const SHEAVE_0: CatalogOptionSpec = {
  key: 'sheave0', kind: 'lengthExpression', labelKey: 'catalog.mechanical.drive.sheave0', defaultValue: UNUSED_DEFAULT,
};
const SHEAVE_1: CatalogOptionSpec = {
  key: 'sheave1', kind: 'lengthExpression', labelKey: 'catalog.mechanical.drive.sheave1', defaultValue: UNUSED_DEFAULT,
};
const BELT_LENGTH: CatalogOptionSpec = {
  key: 'length', kind: 'lengthExpression', labelKey: 'catalog.mechanical.drive.length', defaultValue: UNUSED_DEFAULT,
};
const RIB_COUNT: CatalogOptionSpec = {
  key: 'ribCount', kind: 'numberExpression', labelKey: 'catalog.mechanical.drive.ribCount', min: 1, defaultValue: UNUSED_DEFAULT,
};
const LINK_KIND: CatalogOptionSpec = {
  key: 'link', kind: 'choice', labelKey: 'catalog.mechanical.drive.link', choices: ['inner', 'outer'], defaultValue: 'inner',
};
const LINK_COUNT: CatalogOptionSpec = {
  key: 'links', kind: 'numberExpression', labelKey: 'catalog.mechanical.drive.links', min: 1, defaultValue: UNUSED_DEFAULT,
};

const BELT_OPTIONS: Readonly<Record<BeltKind, readonly CatalogOptionSpec[]>> = {
  // 歯付きベルトだけ形の表し方の欄を持つ(欄が無い時は実際の形。命令は欄を書かない。X-15g)。
  timingBelt: [PULLEY_TEETH_0, PULLEY_TEETH_1, BELT_TEETH, BELT_WIDTH,
    representationOptionSpec('catalog.mechanical.drive.representationGuide')],
  vBelt: [SHEAVE_0, SHEAVE_1, BELT_LENGTH],
  vRibbedBelt: [RIB_COUNT, SHEAVE_0, SHEAVE_1, BELT_LENGTH],
};

/** 形の作り分けだけの欄(掛けた輪と形の表し方)。呼び・長さ・幅・リブの数が同じベルトは、部品表で 1 行になる。 */
const BELT_SHAPE_ONLY: Readonly<Record<BeltKind, readonly string[]>> = {
  timingBelt: [PULLEY_TEETH_0.key, PULLEY_TEETH_1.key, REPRESENTATION_KEY],
  vBelt: [SHEAVE_0.key, SHEAVE_1.key],
  vRibbedBelt: [SHEAVE_0.key, SHEAVE_1.key],
};

/** 欄の文字の値(登録口が式と範囲を確かめた後)。読めなければ NaN(形の側が断る)。 */
function numberOf(values: Readonly<Record<string, string>>, key: string): number {
  const result = evaluateExpression(values[key] ?? '');
  return result.ok ? result.value.value : Number.NaN;
}

/**
 * 欄に書く数の文字。倍精度をそのまま表す最短の 10 進(丸めない)で書くので、族が欄から組み直す形は、命令が同じ数で作って置いた枠と
 * 同じ数になる(12 桁へ丸めると、組み直した中心距離が枠とずれる)。
 */
function written(value: number): string {
  return exactExpressionValueFromNumber(value).source;
}

/** 輪 0 を原点、輪 1 を (中心距離, 0, 0)、軸を +Z に置いた計画。 */
function localPlan(kind: DriveKind, sizes: WheelSizes, centerDistance: number, selection: number): DrivePlan | null {
  const result = planDrive({
    kind, crossed: false, selection,
    wheels: [{ center: [0, 0, 0], axis: [0, 0, 1], size: sizes[0] }, { center: [centerDistance, 0, 0], axis: [0, 0, 1], size: sizes[1] }],
  });
  return result.ok ? result.plan : null;
}

/** 粗い中心距離(2 つの輪が重ならない r0 + r1 + max(r0, r1))で計画し、選んだ長さに合う中心距離で計画し直す。 */
function matchedLocalPlan(kind: DriveKind, sizes: WheelSizes, selection: number): DrivePlan | null {
  const radius0 = wheelReferenceRadius(sizes[0]);
  const radius1 = wheelReferenceRadius(sizes[1]);
  if (radius0 === null || radius1 === null) return null;
  const centerDistance = localPlan(kind, sizes, radius0 + radius1 + Math.max(radius0, radius1), selection)?.selected?.centerDistance;
  return centerDistance === undefined ? null : localPlan(kind, sizes, centerDistance, selection);
}

function beltWheels(kind: BeltKind, row: CatalogItemRow, values: Readonly<Record<string, string>>): WheelSizes | null {
  if (kind !== 'timingBelt') {
    return [{ type: 'referenceDiameter', diameter: numberOf(values, 'sheave0') },
      { type: 'referenceDiameter', diameter: numberOf(values, 'sheave1') }];
  }
  const pitch = driveRowPitch(row);
  return pitch === null ? null : [{ type: 'toothedPulley', toothCount: numberOf(values, 'pulleyTeeth0'), pitch },
    { type: 'toothedPulley', toothCount: numberOf(values, 'pulleyTeeth1'), pitch }];
}

function beltMeasure(kind: BeltKind, values: Readonly<Record<string, string>>): number {
  return numberOf(values, kind === 'timingBelt' ? BELT_TEETH.key : BELT_LENGTH.key);
}

function beltReport(kind: BeltKind, row: CatalogItemRow, values: Readonly<Record<string, string>>): DriveBomDetails | null {
  const designation = row.size;
  const measure = beltMeasure(kind, values);
  if (designation.trim() === '' || !Number.isFinite(measure) || measure <= 0) return null;
  switch (kind) {
    case 'timingBelt': {
      const widthMm = numberOf(values, BELT_WIDTH.key);
      return Number.isSafeInteger(measure) && Number.isFinite(widthMm) && widthMm > 0
        ? { kind, designation, teeth: measure, widthMm } : null;
    }
    case 'vBelt': return { kind, designation, lengthMm: measure };
    case 'vRibbedBelt': {
      const ribs = numberOf(values, RIB_COUNT.key);
      return Number.isSafeInteger(ribs) && ribs > 0 ? { kind, designation, lengthMm: measure, ribs } : null;
    }
  }
}

function beltName(kind: BeltKind, row: CatalogItemRow, values: Readonly<Record<string, string>>): string {
  switch (kind) {
    case 'timingBelt':
      return `歯付きベルト ${row.size} 歯数${values.teeth ?? ''} 幅${values.width ?? ''}`;
    case 'vBelt':
      return `Vベルト ${row.size} 長さ${values.length ?? ''}`;
    case 'vRibbedBelt':
      return `Vリブドベルト ${row.size} ${values.ribCount ?? ''}リブ 長さ${values.length ?? ''}`;
  }
}

function buildBelt(kind: BeltKind, row: CatalogItemRow, values: Readonly<Record<string, string>>): PartDocument | null {
  const sizes = beltWheels(kind, row, values);
  const choice = kind === 'timingBelt' ? { width: numberOf(values, BELT_WIDTH.key) }
    : kind === 'vRibbedBelt' ? { ribCount: numberOf(values, RIB_COUNT.key) } : {};
  const spec = driveRowSpec(kind, row, choice);
  const plan = sizes === null ? null : matchedLocalPlan(kind, sizes, beltMeasure(kind, values));
  if (spec === null || plan === null) return null;
  const shape = buildDriveShape(plan, spec, representationOf(values));
  return shape.ok && shape.shape.kind === 'belt' ? { ...shape.shape.part, name: beltName(kind, row, values) } : null;
}

function linkOf(values: Readonly<Record<string, string>>): ChainLink {
  return values.link === 'outer' ? 'outer' : 'inner';
}

function linkReport(row: CatalogItemRow, values: Readonly<Record<string, string>>): DriveBomDetails | null {
  const links = numberOf(values, LINK_COUNT.key);
  const link = values[LINK_KIND.key];
  return (link === 'inner' || link === 'outer') && row.size.trim() !== '' && Number.isSafeInteger(links) && links > 0
    ? { kind: 'rollerChain', designation: row.size, link, links } : null;
}

function linkName(row: CatalogItemRow, values: Readonly<Record<string, string>>): string {
  return `ローラチェーン ${row.size} ${linkOf(values) === 'inner' ? '内リンク' : '外リンク'}（${values.links ?? ''}リンク）`;
}

function buildLink(row: CatalogItemRow, values: Readonly<Record<string, string>>): PartDocument | null {
  const pitch = driveRowPitch(row);
  const spec = driveRowSpec('rollerChain', row, {});
  if (pitch === null || spec === null) return null;
  const sprocket: DriveWheelSize = { type: 'sprocket', toothCount: LINK_BUILD_TEETH, pitch };
  const plan = matchedLocalPlan('rollerChain', [sprocket, sprocket], LINK_BUILD_LINKS);
  const shape = plan === null ? null : buildDriveShape(plan, spec);
  if (shape === null || !shape.ok || shape.shape.kind !== 'chain') return null;
  const part = linkOf(values) === 'inner' ? shape.shape.innerLink : shape.shape.outerLink;
  return { ...part, name: linkName(row, values) };
}

function unlisted(row: CatalogItemRow): CatalogItemRow {
  return { ...row, listed: false };
}

/** ベルトの族(歯付き・V・V リブド)。行は呼び(寸法は driveCatalog.ts の鍵)。 */
export function createDriveBeltFamily(kind: BeltKind, identity: FamilyIdentity, rows: readonly CatalogItemRow[]): DriveFamily {
  return {
    ...identity, group: 'mechanical', options: BELT_OPTIONS[kind], stock: 'count', rows: rows.map(unlisted),
    shapeOnlyOptions: BELT_SHAPE_ONLY[kind],
    build: (row, values) => buildBelt(kind, row, values),
    nominalVolume: () => null,
    partName: (row, values) => beltName(kind, row, values),
    mechanicalBomDetails: (row, values) => beltReport(kind, row, values),
  };
}

/** ローラチェーンのコマの族(内リンク・外リンク)。行は呼び。 */
export function createDriveChainLinkFamily(identity: FamilyIdentity, rows: readonly CatalogItemRow[]): DriveFamily {
  return {
    ...identity, group: 'mechanical', options: [LINK_KIND, LINK_COUNT], stock: 'count', rows: rows.map(unlisted),
    build: buildLink,
    nominalVolume: () => null,
    partName: linkName,
    mechanicalBomDetails: linkReport,
  };
}

/** ベルトの部品の欄の値。輪の大きさが種類に合わない時は null(命令は計画の後に呼ぶので、計画が断った後には呼ばれない)。 */
export function driveBeltValues(kind: BeltKind, sizes: WheelSizes, selection: number,
  choice: { readonly width?: number; readonly ribCount?: number }): Readonly<Record<string, string>> | null {
  if (kind === 'timingBelt') {
    const [first, second] = sizes;
    if (first.type !== 'toothedPulley' || second.type !== 'toothedPulley' || choice.width === undefined) return null;
    return { pulleyTeeth0: String(first.toothCount), pulleyTeeth1: String(second.toothCount), teeth: String(selection),
      width: written(choice.width) };
  }
  const radius0 = wheelReferenceRadius(sizes[0]);
  const radius1 = wheelReferenceRadius(sizes[1]);
  if (radius0 === null || radius1 === null || (kind === 'vRibbedBelt' && choice.ribCount === undefined)) return null;
  return {
    ...(kind === 'vRibbedBelt' ? { ribCount: String(choice.ribCount) } : {}),
    sheave0: written(2 * radius0), sheave1: written(2 * radius1), length: written(selection),
  };
}

/** コマの部品の欄の値。 */
export function driveLinkValues(link: ChainLink, links: number): Readonly<Record<string, string>> {
  return { link, links: String(links) };
}
