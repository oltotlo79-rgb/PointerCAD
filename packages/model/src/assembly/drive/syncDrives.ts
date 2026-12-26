/**
 * 掛けたベルト・チェーンの追従(Q-05。設計 design-drive.md §6)。掛けた部品(輪)を動かす・差し替えると、掛けた時と同じ計算(applyDrive.ts の
 * `plannedDriveParts`)で、作った部品の出どころと置き方を直す。次の文書を作るだけの純関数で、例外は投げない。
 *
 * - 記録ごとに作り直す。合わない記録(軸が平行でない・同じ面に無い・選んだ長さが今の中心距離に合わない・輪や呼びが無い など)は、
 *   部品を消さずに元のまま残す(付属の組 accessorySync.ts と同じ)。理由は `driveChecks` が接合チェックの窓に出す。
 * - 作り直すのは、記録・輪の部品・作った部品のどれかが前の文書と違う記録だけ(前の文書が無い時は全部)。部分組立の中の輪は、根の
 *   文書を見ても変わったかが分からないので、毎回作り直す。
 * - 部品の数・id・名前・組は変えない。出どころと置き方が今と同じ(許容差の中)部品は元のまま。何も変わらない時は同じ文書を返す。
 * - 計画の知らせ(系列に無い長さ・巻き付け角など)は形を作ったまま知らせる(統括の決定 2026-12-07)。
 * - 記録は書き換えない(保存の形は変えない)。根の輪の位置は、追従(`syncDrives`)では保存の置き方(付属の組と同じ)、接合チェック
 *   (`driveChecks`)では解いた組立の配置を読む。根の合致・ジョイントの解は文書へ書き戻さないので、2 つは違い得る。部分組立の中の輪と、
 *   中の部品へ固定した輪の位置は、解いた組立を渡せば、解いた後の部分組立から見た所を読む。
 */

import { withinMagnitude } from '../../numericTolerance.js';
import { isSimplifiedRepresentation, withRepresentationValue } from '../catalog/lengthOption.js';
import { rigidPlacementOf } from '../fastening/frames.js';
import { settleAttachedPlacements } from '../attachedComponents.js';
import type { RigidPlacement } from '../placementMath.js';
import type { AssemblyComponent, AssemblyDocument, Placement } from '../types.js';
import { driveRequestOfRecord, plannedDriveParts, type DriveCommandFailureCode } from './applyDrive.js';
import { PRODUCT_DRIVE_CATALOG, type DriveCatalog } from './driveCatalog.js';
import type { DriveRecord } from './driveRecord.js';
import { solvedDriveAssembly, type DriveSubAssemblies } from './driveWheels.js';
import { DRIVE_DIRECTION_TOLERANCE, DRIVE_LENGTH_TOLERANCE_MM, type DriveNotice, type DriveNoticeCode } from './driveTypes.js';

/** 作り直せない理由の符号。命令・計算・形の符号(Q-04)に、追従だけの 2 つを足す。 */
export type DriveSyncIssueCode = DriveCommandFailureCode | 'membersNotSupported' | 'partsMismatch';

/** 接合チェックの窓に出す 1 行(作り直せない理由か、作り直した記録の計画の知らせ)。`memberIds` は掛けた部品の id(行の名前)。 */
export type DriveCheck =
  | {
      readonly kind: 'issue'; readonly recordId: string; readonly memberIds: readonly string[];
      readonly code: DriveSyncIssueCode; readonly detail: Readonly<Record<string, number>>;
    }
  | {
      readonly kind: 'notice'; readonly recordId: string; readonly memberIds: readonly string[];
      readonly code: DriveNoticeCode; readonly detail: Readonly<Record<string, number>>;
    };

interface RecordIssue {
  readonly code: DriveSyncIssueCode;
  readonly detail: Readonly<Record<string, number>>;
}

type RecordSync =
  | {
      readonly ok: true;
      /** 直した部品(id → 次の部品)。 */
      readonly components: ReadonlyMap<string, AssemblyComponent>;
      readonly notices: readonly DriveNotice[];
    }
  | { readonly ok: false; readonly issue: RecordIssue };

type Components = ReadonlyMap<string, AssemblyComponent>;
type Placements = ReadonlyMap<string, RigidPlacement>;

/** 前の文書の記録と部品(作り直しを省くかの比べに使う)。 */
interface Earlier {
  readonly records: ReadonlySet<DriveRecord>;
  readonly components: Components;
}

/** 位置が同じとみなす差(mm。命令が動かさない座標と同じ、長さの許容の千分の一)。向きの成分は向きの許容で比べる。 */
const SAME_POSITION_MM = DRIVE_LENGTH_TOLERANCE_MM / 1000;

function componentsOf(document: AssemblyDocument): Components {
  return new Map(document.components.map((component) => [component.id, component] as const));
}

/** 根の部品の配置。中の部品へ固定した部品に保存した配置は相手が動くと古くなるので、解いた組立が在れば相手から見た今の所にする。 */
function placementsOf(document: AssemblyDocument, assemblies: DriveSubAssemblies | undefined): Placements {
  const solved = solvedDriveAssembly(assemblies);
  const { components } = solved === undefined ? document : settleAttachedPlacements(document, solved.placements);
  return new Map(components.map((component) => [component.id, rigidPlacementOf(component.placement)] as const));
}

/** 画面に見える根の部品の配置。解いた配置に無い部品と、解いた組立が無い時は、保存の置き方。 */
function shownPlacementsOf(document: AssemblyDocument, assemblies: DriveSubAssemblies | undefined): Placements {
  const saved = placementsOf(document, assemblies);
  const solved = solvedDriveAssembly(assemblies);
  return solved === undefined ? saved : new Map([...saved, ...solved.placements]);
}

function samePlacement(left: Placement, right: Placement): boolean {
  const before = rigidPlacementOf(left);
  const after = rigidPlacementOf(right);
  return before.position.every((value, index) => withinMagnitude(value - (after.position[index] ?? NaN), SAME_POSITION_MM))
    && before.rotation.every((value, index) => withinMagnitude(value - (after.rotation[index] ?? NaN), DRIVE_DIRECTION_TOLERANCE));
}

/** 保存の形が同じか(族・行・欄の値)。 */
function sameSource(left: AssemblyComponent['source'], right: AssemblyComponent['source']): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

/**
 * 作り直した部品の出どころに、今の部品で選んだ省いた形(形の表し方の欄。X-15g)を残す。命令が書く欄の値は表し方を持たないので、
 * 残さないと、部品ごとに選んだ省いた形が追従のたびに実際の形へ戻る。同じ族の部品で、今の部品が省いた形を選んでいる時だけ。
 */
function keptRepresentation(current: AssemblyComponent['source'], planned: AssemblyComponent['source']): AssemblyComponent['source'] {
  if (current.kind !== 'standardPart' || planned.kind !== 'standardPart' || current.options.family !== planned.options.family
    || !isSimplifiedRepresentation(current.options)) return planned;
  return { ...planned, options: withRepresentationValue(planned.options, 'simplified') };
}

function failed(code: DriveSyncIssueCode, detail: Readonly<Record<string, number>> = {}): RecordSync {
  return { ok: false, issue: { code, detail } };
}

/** 記録 1 つの作り直し(直す部品と計画の知らせ)。合わない時は理由。 */
function syncRecord(document: AssemblyDocument, components: Components, placements: Placements, catalog: DriveCatalog,
  record: DriveRecord, assemblies: DriveSubAssemblies | undefined): RecordSync {
  const request = driveRequestOfRecord(record);
  if (request === null) return failed('membersNotSupported', { count: record.members.length });
  const planned = plannedDriveParts(document, placements, catalog, request, assemblies);
  if (!planned.ok) return failed(planned.failure.code, planned.failure.detail);
  const { plan, parts } = planned.value;
  const existing = record.componentIds.flatMap((id) => {
    const component = components.get(id);
    return component === undefined ? [] : [component];
  });
  if (existing.length !== record.componentIds.length || parts.length !== existing.length) {
    return failed('partsMismatch', { expected: parts.length, found: existing.length });
  }
  const changed = new Map<string, AssemblyComponent>();
  for (const [index, part] of parts.entries()) {
    const component = existing[index];
    if (component === undefined) continue;
    const source = keptRepresentation(component.source, part.source);
    const keepSource = sameSource(component.source, source);
    if (keepSource && samePlacement(component.placement, part.placement)) continue;
    changed.set(component.id, { ...component, ...(keepSource ? {} : { source }), placement: part.placement });
  }
  return { ok: true, components: changed, notices: plan.notices };
}

/** 記録・輪の部品・作った部品が、前の文書と全部同じ物か(同じなら前の文書の追従の結果のままでよい)。 */
function unchangedSince(record: DriveRecord, components: Components, earlier: Earlier | undefined): boolean {
  if (earlier === undefined || !earlier.records.has(record) || record.members.some(({ path }) => path !== undefined)) return false;
  return [...record.members.map((member) => member.componentId), ...record.componentIds]
    .every((id) => components.get(id) === earlier.components.get(id));
}

/**
 * 掛けたベルト・チェーンを、輪の今の位置と大きさへ作り直した文書。合わない記録は元のまま(理由は `driveChecks`)。何も変わらない時は同じ文書を返す。
 * `previous` は前の文書(店の今の文書)。記録と部品が前と同じ記録は作り直さない。`assemblies` は部分組立の中の輪の引き方。
 */
export function syncDrives(document: AssemblyDocument, catalog: DriveCatalog = PRODUCT_DRIVE_CATALOG,
  previous?: AssemblyDocument, assemblies?: DriveSubAssemblies): AssemblyDocument {
  const records = document.drives ?? [];
  if (records.length === 0) return document;
  const components = componentsOf(document);
  const earlier = previous === undefined ? undefined : { records: new Set(previous.drives ?? []), components: componentsOf(previous) };
  let placements: Placements | undefined;
  const changed = new Map<string, AssemblyComponent>();
  for (const record of records) {
    if (unchangedSince(record, components, earlier)) continue;
    placements ??= placementsOf(document, assemblies);
    const synced = syncRecord(document, components, placements, catalog, record, assemblies);
    if (!synced.ok) continue;
    for (const [id, component] of synced.components) changed.set(id, component);
  }
  if (changed.size === 0) return document;
  return { ...document, components: document.components.map((component) => changed.get(component.id) ?? component) };
}

/**
 * 作り直せない理由と、作り直した記録の計画の知らせ(接合チェックの窓に出す)。記録ごとに、解いた組立が在れば解いた後の輪で確かめる。
 */
export function driveChecks(document: AssemblyDocument, catalog: DriveCatalog = PRODUCT_DRIVE_CATALOG,
  assemblies?: DriveSubAssemblies): readonly DriveCheck[] {
  const records = document.drives ?? [];
  if (records.length === 0) return [];
  const components = componentsOf(document);
  const placements = shownPlacementsOf(document, assemblies);
  return records.flatMap((record): DriveCheck[] => {
    const recordId = record.id;
    const memberIds = record.members.map((member) => member.componentId);
    const synced = syncRecord(document, components, placements, catalog, record, assemblies);
    if (!synced.ok) return [{ kind: 'issue', recordId, memberIds, code: synced.issue.code, detail: synced.issue.detail }];
    return synced.notices.map((notice): DriveCheck => ({ kind: 'notice', recordId, memberIds, code: notice.code, detail: notice.detail }));
  });
}
