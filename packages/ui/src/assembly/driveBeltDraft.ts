/**
 * ベルト・チェーンを掛ける(Q-04)の打ちかけの純関数。状態は store の 1 か所(`assemblyDriveBeltDraft`)に置き、ここは純関数だけ。
 *
 * - 始める時に選んでいる部品 2 つ(抑制していない)を、選んだ順に輪 0・輪 1 にする。部品の一覧で選んだ、部分組立の中の部品の行でもよい。
 * - 欄: 掛ける物の種類・呼び・幅の呼び(歯付きベルト)・リブの数(V リブドベルト)・輪ごとの軸(族の決めた軸か、部品の原点の X・Y・Z 軸)と
 *   大きさ(歯付きベルト・チェーンは歯数、ほかは基準の径 mm。空は族の行から読む)・長さ(歯数・リンク数・長さ mm。空は候補を見るだけ)・
 *   動かす輪(動かさない・輪 1・輪 2)。数の欄は式でよい。
 * - 種類・呼び・幅は規格の表(DriveCatalog)に在る物へ寄せる(無ければ表の最初の物)。種類を替えた時は、意味の変わる長さと輪の大きさを空にする。
 *   呼びを替えた時は長さを残し、数か式として読めない長さの呼び(例 120XL)だけを空にする。
 * - 予告: model の命令(planDriveCommand)の結果。確定は予告と同じ入力で作り直し、通った時だけ 1 回の文書で入れる(店の操作)。
 * 日本語の文は持たない(理由は符号だけ。文は driveBeltText.ts)。
 */
import { evaluateExpression, exactExpressionValueFromNumber } from '@pointercad/expression';
import {
  DRIVE_RECORD_KINDS, driveRowPitch, jointOccurrencePath, planDriveCommand, type AssemblyDocument, type DriveCatalog, type DriveCommandRequest,
  type DriveCommandResult, type DriveProfile, type DriveRecord, type DriveRecordMember, type DriveWheelSize,
  type JointOccurrencePath, type MateTarget,
} from '@pointercad/model';

import type { AssemblyView } from '../store/assemblySlice.js';

export type DriveBeltKind = DriveCommandRequest['kind'];
/** 輪の軸: 族の決めた軸(catalog)か、部品の原点の軸。 */
export type DriveBeltAxis = 'catalog' | 'x' | 'y' | 'z';
/** 中心距離を選んだ長さに合わせる時に動かす輪(none は動かさない)。 */
export type DriveBeltMove = 'none' | '0' | '1';

/** 軸と動かす輪の選択肢の並び(文言の鍵の名前を兼ねる)。 */
export const DRIVE_BELT_AXES: readonly DriveBeltAxis[] = ['catalog', 'x', 'y', 'z'];
export const DRIVE_BELT_MOVES: readonly DriveBeltMove[] = ['none', '0', '1'];

interface DriveBeltWheelDraft {
  readonly axis: DriveBeltAxis;
  /** 大きさの入力の文字(式でよい)。空は族の行から読む。 */
  readonly size: string;
}

type DriveBeltPaths = readonly [JointOccurrencePath, JointOccurrencePath];
type DriveBeltWheels = readonly [DriveBeltWheelDraft, DriveBeltWheelDraft];

export interface DriveBeltDraft {
  readonly documentId: string;
  /** 輪 0・輪 1 の部品(部品の一覧の行 ID。根の部品は部品の id と同じ)。 */
  readonly componentIds: readonly [string, string];
  /** どちらかが部分組立の中の部品の時だけ持つ、輪 0・輪 1 の根からの道。 */
  readonly paths?: DriveBeltPaths;
  readonly kind: DriveBeltKind;
  /** 呼びの行の鍵(その種類に呼びが無い時は空)。 */
  readonly profileKey: string;
  /** 幅の呼びの鍵(歯付きベルトだけ。ほかは空)。 */
  readonly widthKey: string;
  /** リブの数の入力の文字(V リブドベルトだけが使う)。 */
  readonly ribCount: string;
  readonly wheels: DriveBeltWheels;
  /** 長さの入力の文字(式でよい)。空は計画と候補を見るだけ。 */
  readonly selection: string;
  readonly editingRecord?: DriveRecord;
  readonly move: DriveBeltMove;
}

export type DriveBeltDraftPatch = Partial<Omit<DriveBeltDraft, 'documentId' | 'componentIds' | 'paths' | 'editingRecord'>>;

/** 命令へ渡す前に画面が断る理由。 */
export type DriveBeltIssue = 'stale' | 'noProfile' | 'ribCount' | 'wheelSize' | 'selection';

/** 予告。issue は入力が読めない時(wheelSize は輪の番号つき)、command は命令の結果。 */
export type DriveBeltPreview =
  | { readonly kind: 'issue'; readonly issue: DriveBeltIssue; readonly wheel?: 0 | 1 }
  | { readonly kind: 'command'; readonly result: DriveCommandResult };

const MOVED_WHEEL: Readonly<Record<DriveBeltMove, 0 | 1 | null>> = { none: null, '0': 0, '1': 1 };
const EMPTY_WHEEL: DriveBeltWheelDraft = { axis: 'catalog', size: '' };

/** 種類の呼び(表の並びのまま)。 */
export function driveBeltProfiles(catalog: DriveCatalog, kind: DriveBeltKind): readonly DriveProfile[] {
  return catalog.profiles.filter((profile) => profile.kind === kind);
}

/** 呼びが 1 つ以上在る種類(記録の種類の並び)。 */
export function driveBeltKinds(catalog: DriveCatalog): readonly DriveBeltKind[] {
  return DRIVE_RECORD_KINDS.filter((kind) => catalog.profiles.some((profile) => profile.kind === kind));
}

/** 今の呼び(無ければ undefined)。 */
export function driveBeltProfile(catalog: DriveCatalog, draft: DriveBeltDraft): DriveProfile | undefined {
  return driveBeltProfiles(catalog, draft.kind).find((profile) => profile.row.key === draft.profileKey);
}

/** 歯で数える種類か(輪の大きさは歯数、長さは歯数・リンク数)。 */
export function driveBeltToothed(kind: DriveBeltKind): boolean {
  return kind === 'timingBelt' || kind === 'rollerChain';
}

/** 種類・呼び・幅を、表に在る物へ寄せる(今の値が在ればそのまま、無ければ最初の物)。 */
function settled(draft: DriveBeltDraft, catalog: DriveCatalog): DriveBeltDraft {
  const kinds = driveBeltKinds(catalog);
  const kind = kinds.includes(draft.kind) ? draft.kind : kinds.at(0) ?? draft.kind;
  const profiles = driveBeltProfiles(catalog, kind);
  const profile = profiles.find((entry) => entry.row.key === draft.profileKey) ?? profiles.at(0);
  const widths = kind === 'timingBelt' ? profile?.widths ?? [] : [];
  const widthKey = widths.some((entry) => entry.key === draft.widthKey) ? draft.widthKey : widths.at(0)?.key ?? '';
  return { ...draft, kind, profileKey: profile?.row.key ?? '', widthKey };
}

/** 打ちかけを作る(輪の軸は族の決めた軸、大きさ・長さは空、動かさない。種類と呼びは表の最初の物)。 */
export function createDriveBeltDraft(documentId: string, componentIds: readonly [string, string], catalog: DriveCatalog,
  paths?: DriveBeltPaths): DriveBeltDraft {
  return settled({
    documentId, componentIds, ...(paths === undefined ? {} : { paths }), kind: DRIVE_RECORD_KINDS[0], profileKey: '', widthKey: '', ribCount: '', wheels: [EMPTY_WHEEL, EMPTY_WHEEL],
    selection: '', move: 'none',
  }, catalog);
}

/** 輪 0・輪 1 の根からの道(根の部品は長さ 1)。 */
export function driveBeltPaths({ componentIds, paths }: Pick<DriveBeltDraft, 'componentIds' | 'paths'>): DriveBeltPaths {
  return paths ?? [[componentIds[0]], [componentIds[1]]];
}

/** 記録の輪の軸を窓の選択肢に読み替える。自分の部品の x・y・z の軸でない物は窓に出せないので null。 */
function wheelAxisFromRecord({ axis, componentId }: DriveRecordMember): DriveBeltAxis | null {
  if (axis === undefined) return 'catalog';
  if (axis.kind !== 'origin' || axis.componentId !== componentId) return null;
  const { element } = axis;
  return element === 'x' || element === 'y' || element === 'z' ? element : null;
}

function wheelFromRecord(member: DriveRecordMember, kind: Exclude<DriveBeltKind, 'rollerChain'>): DriveBeltWheelDraft | null {
  const { size } = member;
  const draftAxis = wheelAxisFromRecord(member);
  if (draftAxis === null) return null;
  if (size === undefined) return { axis: draftAxis, size: '' };
  const value = kind === 'timingBelt'
    ? size.type === 'toothedPulley' ? size.toothCount : null
    : size.type === 'referenceDiameter' ? size.diameter : null;
  return value === null || !Number.isFinite(value) || value <= 0
    ? null : { axis: draftAxis, size: exactExpressionValueFromNumber(value).source };
}

/** A directly selected generated belt identifies one saved record, never a pair of wheels. */
export function recordedDriveBeltDraft(document: AssemblyDocument, documentId: string, selection: readonly string[],
  catalog: DriveCatalog): DriveBeltDraft | null {
  const [selected] = selection;
  if (selection.length !== 1 || selected === undefined) return null;
  const records = document.drives?.filter(record => record.componentIds.includes(selected)) ?? [];
  const [record] = records;
  if (records.length !== 1 || record === undefined || record.kind === 'rollerChain'
    || record.componentIds.length !== 1 || record.members.length !== 2
    || !Number.isFinite(record.selection) || record.selection <= 0) return null;
  const [first, second] = record.members;
  if (first === undefined || second === undefined) return null;
  const paths: DriveBeltPaths = [[first.componentId, ...(first.path ?? [])], [second.componentId, ...(second.path ?? [])]];
  const nested = paths.some((path) => path.length > 1);
  const componentIds: readonly [string, string] | null = nested ? [paths[0].join('/'), paths[1].join('/')]
    : driveBeltComponentPair(document, [first.componentId, second.componentId]);
  const profile = driveBeltProfiles(catalog, record.kind).find(candidate => candidate.row.key === record.designation.profile);
  if (componentIds === null || profile === undefined) return null;
  const widthKey = record.kind === 'timingBelt' ? record.designation.width : '';
  if (widthKey === undefined || (record.kind === 'timingBelt' && profile.widths?.some(width => width.key === widthKey) !== true)) return null;
  const ribs = record.designation.ribCount;
  if (record.kind === 'vRibbedBelt' && (ribs === undefined || !Number.isInteger(ribs) || ribs < 1)) return null;
  const a = wheelFromRecord(first, record.kind), b = wheelFromRecord(second, record.kind);
  return a === null || b === null ? null : { documentId, componentIds, ...(nested ? { paths } : {}), kind: record.kind, profileKey: profile.row.key,
    widthKey, ribCount: record.kind === 'vRibbedBelt' ? String(ribs) : '', wheels: [a, b],
    selection: exactExpressionValueFromNumber(record.selection).source, move: 'none', editingRecord: record };
}

/** 輪 1 つの欄を替えた輪の組。 */
export function withDriveBeltWheel(wheels: DriveBeltWheels, index: 0 | 1, patch: Partial<DriveBeltWheelDraft>): DriveBeltWheels {
  return index === 0 ? [{ ...wheels[0], ...patch }, wheels[1]] : [wheels[0], { ...wheels[1], ...patch }];
}

/** 欄を替える。種類を替えた時は、長さと輪の大きさ(数える物が替わる)を空にしてから表に寄せる。呼びを替えた時は数か式の長さを残す。 */
export function patchDriveBeltDraft(draft: DriveBeltDraft, patch: DriveBeltDraftPatch, catalog: DriveCatalog): DriveBeltDraft {
  const next: DriveBeltDraft = { ...draft, ...patch };
  if (patch.kind === undefined || patch.kind === draft.kind) {
    const choice = settled(next, catalog);
    // 長さの呼びは前の呼びの表の文字で、新しい呼びの表には無いので空にする。
    const calloutLeft = choice.profileKey !== draft.profileKey && patch.selection === undefined
      && driveBeltProfile(catalog, draft)?.timingLengthCallouts !== undefined && valueOf(draft.selection) === null;
    return calloutLeft ? { ...choice, selection: '' } : choice;
  }
  const wheels: DriveBeltWheels = [{ ...next.wheels[0], size: '' }, { ...next.wheels[1], size: '' }];
  return settled({ ...next, wheels, selection: '' }, catalog);
}

/** 入力の文字の値(式でよい)。空は undefined、読めない・有限でない時は null。 */
function valueOf(text: string): number | null | undefined {
  if (text.trim() === '') return undefined;
  const result = evaluateExpression(text);
  return result.ok && Number.isFinite(result.value.value) ? result.value.value : null;
}

/** 輪の大きさ(歯で数える種類は呼びのピッチの歯数、ほかは基準の径)。空は undefined、読めない時は null。 */
function sizeOf(kind: DriveBeltKind, pitch: number | null, text: string): DriveWheelSize | null | undefined {
  const value = valueOf(text);
  if (value === undefined || value === null) return value;
  if (kind === 'rollerChain' && pitch !== null) return { type: 'sprocket', toothCount: value, pitch };
  if (kind === 'timingBelt' && pitch !== null) return { type: 'toothedPulley', toothCount: value, pitch };
  return { type: 'referenceDiameter', diameter: value };
}

/** 掛ける部品 1 つ(記録の形)。 */
function memberOf([componentId, ...inner]: JointOccurrencePath, wheel: DriveBeltWheelDraft, size: DriveWheelSize | undefined): DriveRecordMember {
  const path = jointOccurrencePath(inner);
  const axis: MateTarget | undefined = wheel.axis === 'catalog' ? undefined : { kind: 'origin', componentId, element: wheel.axis };
  return { componentId, ...(path === null ? {} : { path }), ...(axis === undefined ? {} : { axis }), ...(size === undefined ? {} : { size }) };
}

/** 読めた欄。 */
interface DriveBeltInputs {
  readonly sizes: readonly [DriveWheelSize | undefined, DriveWheelSize | undefined];
  readonly ribCount: number | undefined;
  readonly selection: number | undefined;
}

function requestOf(draft: DriveBeltDraft, inputs: DriveBeltInputs): DriveCommandRequest {
  const paths = driveBeltPaths(draft);
  const members: DriveCommandRequest['members'] = [memberOf(paths[0], draft.wheels[0], inputs.sizes[0]),
    memberOf(paths[1], draft.wheels[1], inputs.sizes[1])];
  const move = MOVED_WHEEL[draft.move];
  return {
    kind: draft.kind, members, profileKey: draft.profileKey,
    ...(draft.kind === 'timingBelt' ? { widthKey: draft.widthKey } : {}),
    ...(inputs.ribCount === undefined ? {} : { ribCount: inputs.ribCount }),
    ...(inputs.selection === undefined ? {} : { selection: inputs.selection }),
    ...(move === null ? {} : { move }),
  };
}

/** 呼びのピッチが要る種類で、行にピッチが無い時の結果(命令が呼びを断る時と同じ符号)。 */
const NO_PITCH: DriveBeltPreview = { kind: 'command', result: { ok: false, failure: { code: 'invalidProfile', detail: {} } } };


function driveSelectionOf(text: string, profile: DriveProfile): number | null | undefined {
  const number = valueOf(text);
  if (number !== null || profile.timingLengthCallouts === undefined) return number;
  const callout = text.trim();
  const matches = Object.entries(profile.timingLengthCallouts)
    .filter(([, size]) => size?.callout === callout);
  const [match] = matches;
  if (matches.length !== 1 || match === undefined) return null;
  const teeth = Number(match[0]);
  return Number.isSafeInteger(teeth) && teeth > 0 ? teeth : null;
}

/** 欄を読む。読めない欄が在れば、その理由。 */
function inputsOf(draft: DriveBeltDraft, profile: DriveProfile): DriveBeltInputs | DriveBeltPreview {
  const pitch = driveBeltToothed(draft.kind) ? driveRowPitch(profile.row) : null;
  if (driveBeltToothed(draft.kind) && pitch === null) return NO_PITCH;
  const ribCount = draft.kind === 'vRibbedBelt' ? valueOf(draft.ribCount) : undefined;
  if (draft.kind === 'vRibbedBelt' && (ribCount === undefined || ribCount === null)) return { kind: 'issue', issue: 'ribCount' };
  const size0 = sizeOf(draft.kind, pitch, draft.wheels[0].size);
  if (size0 === null) return { kind: 'issue', issue: 'wheelSize', wheel: 0 };
  const size1 = sizeOf(draft.kind, pitch, draft.wheels[1].size);
  if (size1 === null) return { kind: 'issue', issue: 'wheelSize', wheel: 1 };
  const selection = driveSelectionOf(draft.selection, profile);
  if (selection === null) return { kind: 'issue', issue: 'selection' };
  return { sizes: [size0, size1], ribCount: ribCount ?? undefined, selection };
}

/** 予告。表示が古い・呼びが無い・欄が読めない時は理由、ほかは命令の結果(部分組立の中の部品も、解いた配置で計画する)。 */
export function previewDriveBelt(document: AssemblyDocument, view: AssemblyView, catalog: DriveCatalog, draft: DriveBeltDraft): DriveBeltPreview {
  if (view.sourceDocument !== document) return { kind: 'issue', issue: 'stale' };
  const profile = driveBeltProfile(catalog, draft);
  if (profile === undefined) return { kind: 'issue', issue: 'noProfile' };
  const inputs = inputsOf(draft, profile);
  if ('kind' in inputs) return inputs;
  return { kind: 'command',
    result: planDriveCommand(document, view.resolved.placements, catalog, requestOf(draft, inputs), draft.editingRecord, { solved: view.resolved }) };
}

/** 確定を押せるか(命令が通り、次の文書が在る)。 */
export function driveBeltReady(preview: DriveBeltPreview | null): boolean {
  return preview?.kind === 'command' && preview.result.ok && preview.result.document !== null;
}

/** 長さの候補(短い方・長い方。歯数・リンク数か長さ mm)。予告が通っていない・候補が無い時は null。 */
export function driveBeltCandidate(preview: DriveBeltPreview | null, which: 'shorter' | 'longer'): number | null {
  if (preview?.kind !== 'command' || !preview.result.ok) return null;
  const choice = preview.result.plan[which];
  return choice === null ? null : choice.count ?? choice.length;
}

/** 選んでいる部品がちょうど 2 つで、どちらも在って抑制していない時の組(選んだ順)。ほかは null。 */
export function driveBeltComponentPair(document: AssemblyDocument, selection: readonly string[]): readonly [string, string] | null {
  if (selection.length !== 2) return null;
  const [first, second] = selection;
  const usable = (id: string): boolean => document.components.some((component) => component.id === id && !component.suppressed);
  return first !== second && usable(first) && usable(second) ? [first, second] : null;
}
