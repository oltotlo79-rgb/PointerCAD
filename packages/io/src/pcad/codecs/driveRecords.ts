import { DRIVE_RECORD_KINDS, DRIVE_RECORDS_SCHEMA } from '@pointercad/model';
import type { AssemblyDocument, DriveDesignation, DriveRecord, DriveRecordMember, MateTarget } from '@pointercad/model';
import { pcadVersionError } from '../writeDiagnostic.js';
import { readOccurrencePath, sameOccurrencePath } from './occurrencePath.js';
import { checkRecord, fieldProblem, indexPath, isRecord, isUnknownArray, joinPath, readArray, readLiteral, readNumber, readString,
  type Checked } from '../guards.js';

/*
 * ベルト・チェーンの記録(Q-02。model の drive/driveRecord.ts)。記録を使ったファイルだけ保存形式の版 30 にし(版 23・27〜29 と同じ
 * 「使ったファイルだけ新しい版」)、版 29 までの読み手は版の数で「新しい版で保存されています」と断る。版 30 より前の版に欄がある時は、
 * 読まずに断る(古い読み手が記録を捨てない)。部品の id が文書に無い記録と、種類と輪の大きさが合わない記録は、ファイル全体を断らずに
 * 読む(作り直しが理由つきで扱う。accessorySetRecords.ts と同じ)。軸の対象は合致と同じ書式なので、組立の読み書き(assemblyJson.ts)の
 * 関数を引数で受け取る(同じ書式を 2 か所に書かない。読み込みの輪を作らない)。
 */

type AxisReader = (source: Record<string, unknown>, key: string, parentPath: string) => Checked<MateTarget>;
type WheelSize = NonNullable<DriveRecordMember['size']>;

const SIZE_TYPES: readonly WheelSize['type'][] = ['toothedPulley', 'sprocket', 'referenceDiameter'];
/** 決めた長さを数で持つ種類(歯数・リンク数)。ほかは長さ(mm)。 */
const COUNTED_KINDS: readonly DriveRecord['kind'][] = ['timingBelt', 'rollerChain'];

function positiveInteger(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}

/** 文書(まだ型を確かめていない値)に、ベルト・チェーンの記録の欄があるか。 */
export function hasDriveRecordsField(document: unknown): boolean {
  return isRecord(document) && Object.hasOwn(document, 'drives');
}

/** 記録を使った文書は、保存形式の版 30 以上でしか保存しない(古い読み手が記録を捨てないよう、保存の境界で断る)。 */
export function assertDriveRecordsVersion(document: AssemblyDocument): void {
  if (document.schemaVersion >= DRIVE_RECORDS_SCHEMA || (document.drives?.length ?? 0) === 0) return;
  throw pcadVersionError('drives', document, 'drives');
}

/** 正の有限の数の欄。 */
function readPositive(source: Record<string, unknown>, key: string, path: string): Checked<number> {
  const found = readNumber(source, key, path);
  return !found.ok || found.value > 0 ? found : fieldProblem(joinPath(path, key), 'type');
}

/** 正の整数の欄。 */
function readCount(source: Record<string, unknown>, key: string, path: string): Checked<number> {
  const found = readNumber(source, key, path);
  return !found.ok || positiveInteger(found.value) ? found : fieldProblem(joinPath(path, key), 'type');
}

/** 空でない文字の欄。 */
function readKey(source: Record<string, unknown>, key: string, path: string): Checked<string> {
  const found = readString(source, key, path);
  return !found.ok || found.value !== '' ? found : fieldProblem(joinPath(path, key), 'type');
}

/** 輪の大きさ(計算の DriveWheelSize と同じ形)。 */
function readSize(value: unknown, path: string): Checked<WheelSize> {
  const record = checkRecord(value, path);
  if (!record.ok) return record;
  const type = readLiteral(record.value, 'type', path, SIZE_TYPES);
  if (!type.ok) return type;
  if (type.value === 'referenceDiameter') {
    const diameter = readPositive(record.value, 'diameter', path);
    if (!diameter.ok) return diameter;
    if (!Object.hasOwn(record.value, 'lineOffset')) return { ok: true, value: { type: type.value, diameter: diameter.value } };
    const lineOffset = readNumber(record.value, 'lineOffset', path);
    if (!lineOffset.ok) return lineOffset;
    return { ok: true, value: { type: type.value, diameter: diameter.value, lineOffset: lineOffset.value } };
  }
  const toothCount = readCount(record.value, 'toothCount', path);
  if (!toothCount.ok) return toothCount;
  const pitch = readPositive(record.value, 'pitch', path);
  if (!pitch.ok) return pitch;
  return { ok: true, value: { type: type.value, toothCount: toothCount.value, pitch: pitch.value } };
}

function readMember(value: unknown, path: string, readAxis: AxisReader): Checked<DriveRecordMember> {
  const record = checkRecord(value, path);
  if (!record.ok) return record;
  const componentId = readKey(record.value, 'componentId', path);
  if (!componentId.ok) return componentId;
  const nested = Object.hasOwn(record.value, 'path') ? readOccurrencePath(record.value, 'path', path) : undefined;
  if (nested !== undefined && !nested.ok) return nested;
  const axis = Object.hasOwn(record.value, 'axis') ? readAxis(record.value, 'axis', path) : undefined;
  if (axis !== undefined && !axis.ok) return axis;
  if (axis !== undefined && axis.value.componentId !== componentId.value) {
    return fieldProblem(joinPath(joinPath(path, 'axis'), 'componentId'), 'type');
  }
  if (axis?.value.kind === 'subShape' && !sameOccurrencePath(axis.value.path, nested?.value)) {
    return fieldProblem(joinPath(joinPath(path, 'axis'), 'path'), 'type');
  }
  const size = Object.hasOwn(record.value, 'size') ? readSize(record.value['size'], joinPath(path, 'size')) : undefined;
  if (size !== undefined && !size.ok) return size;
  return { ok: true, value: { componentId: componentId.value, ...(nested === undefined ? {} : { path: nested.value }),
    ...(axis === undefined ? {} : { axis: axis.value }), ...(size === undefined ? {} : { size: size.value }) } };
}

/** 掛ける部品の並び(2 つ以上。道の全体が同じ部品は 2 度入らない)。 */
function readMembers(source: Record<string, unknown>, path: string, readAxis: AxisReader): Checked<readonly DriveRecordMember[]> {
  const list = readArray(source, 'members', path);
  if (!list.ok) return list;
  const listPath = joinPath(path, 'members');
  if (list.value.length < 2) return fieldProblem(listPath, 'type');
  const members: DriveRecordMember[] = [];
  for (const [index, item] of list.value.entries()) {
    const member = readMember(item, indexPath(listPath, index), readAxis);
    if (!member.ok) return member;
    if (members.some((earlier) => earlier.componentId === member.value.componentId
      && sameOccurrencePath(earlier.path, member.value.path))) {
      return fieldProblem(joinPath(indexPath(listPath, index), 'componentId'), 'type');
    }
    members.push(member.value);
  }
  return { ok: true, value: members };
}

/** 呼び。歯付きベルトは幅の呼びを、V リブドベルトはリブの数を必ず持ち、ほかの種類はどちらも持たない。 */
function readDesignation(value: unknown, path: string, kind: DriveRecord['kind']): Checked<DriveDesignation> {
  const record = checkRecord(value, path);
  if (!record.ok) return record;
  const profile = readKey(record.value, 'profile', path);
  if (!profile.ok) return profile;
  const hasWidth = Object.hasOwn(record.value, 'width');
  const hasRibs = Object.hasOwn(record.value, 'ribCount');
  if (hasWidth !== (kind === 'timingBelt')) return fieldProblem(joinPath(path, 'width'), hasWidth ? 'type' : 'missing');
  if (hasRibs !== (kind === 'vRibbedBelt')) return fieldProblem(joinPath(path, 'ribCount'), hasRibs ? 'type' : 'missing');
  if (hasWidth) {
    const width = readKey(record.value, 'width', path);
    return width.ok ? { ok: true, value: { profile: profile.value, width: width.value } } : width;
  }
  if (hasRibs) {
    const ribCount = readCount(record.value, 'ribCount', path);
    return ribCount.ok ? { ok: true, value: { profile: profile.value, ribCount: ribCount.value } } : ribCount;
  }
  return { ok: true, value: { profile: profile.value } };
}

/** 作った部品の id(空でなく、重ならず、掛ける部品と同じでない)。 */
function readGeneratedIds(source: Record<string, unknown>, path: string, members: readonly DriveRecordMember[]): Checked<readonly string[]> {
  const list = readArray(source, 'componentIds', path);
  if (!list.ok) return list;
  const ids: string[] = [];
  for (const [index, item] of list.value.entries()) {
    if (typeof item !== 'string' || item === '' || ids.includes(item) || members.some(({ componentId }) => componentId === item)) {
      return fieldProblem(indexPath(joinPath(path, 'componentIds'), index), 'type');
    }
    ids.push(item);
  }
  return { ok: true, value: ids };
}

function readDriveRecord(value: unknown, path: string, readAxis: AxisReader): Checked<DriveRecord> {
  const record = checkRecord(value, path);
  if (!record.ok) return record;
  const id = readKey(record.value, 'id', path);
  if (!id.ok) return id;
  const kind = readLiteral(record.value, 'kind', path, DRIVE_RECORD_KINDS);
  if (!kind.ok) return kind;
  const members = readMembers(record.value, path, readAxis);
  if (!members.ok) return members;
  const designation = readDesignation(record.value['designation'], joinPath(path, 'designation'), kind.value);
  if (!designation.ok) return designation;
  const selection = COUNTED_KINDS.includes(kind.value) ? readCount(record.value, 'selection', path)
    : readPositive(record.value, 'selection', path);
  if (!selection.ok) return selection;
  const componentIds = readGeneratedIds(record.value, path, members.value);
  if (!componentIds.ok) return componentIds;
  return { ok: true, value: { id: id.value, kind: kind.value, members: members.value, designation: designation.value,
    selection: selection.value, componentIds: componentIds.value } };
}

/** ベルト・チェーンの記録の並び(型だけを確かめる。id は一意で、同じ作った部品を 2 つの記録が持たない)。 */
export function readDriveRecords(value: unknown, path: string, readAxis: AxisReader): Checked<readonly DriveRecord[]> {
  if (!isUnknownArray(value)) return fieldProblem(path, 'type');
  const records: DriveRecord[] = [];
  for (const [index, item] of value.entries()) {
    const itemPath = indexPath(path, index);
    const record = readDriveRecord(item, itemPath, readAxis);
    if (!record.ok) return record;
    if (records.some(({ id }) => id === record.value.id)) return fieldProblem(joinPath(itemPath, 'id'), 'type');
    const shared = record.value.componentIds.findIndex((id) => records.some(({ componentIds }) => componentIds.includes(id)));
    if (shared >= 0) return fieldProblem(indexPath(joinPath(itemPath, 'componentIds'), shared), 'type');
    records.push(record.value);
  }
  return { ok: true, value: records };
}

function writtenSize(size: WheelSize): WheelSize {
  if (size.type === 'referenceDiameter') {
    return { type: size.type, diameter: size.diameter, ...(size.lineOffset === undefined ? {} : { lineOffset: size.lineOffset }) };
  }
  return { type: size.type, toothCount: size.toothCount, pitch: size.pitch };
}

/** 保存の形(決まった順の写し。書いた形を読み込みと同じ確かめに通す)。 */
export function serializeDriveRecords(records: readonly DriveRecord[], readAxis: AxisReader,
  writeAxis: (target: MateTarget) => MateTarget): readonly DriveRecord[] {
  const written = records.map((record): DriveRecord => ({ id: record.id, kind: record.kind,
    members: record.members.map((member): DriveRecordMember => ({ componentId: member.componentId,
      ...(member.path === undefined ? {} : { path: member.path }),
      ...(member.axis === undefined ? {} : { axis: writeAxis(member.axis) }),
      ...(member.size === undefined ? {} : { size: writtenSize(member.size) }) })),
    designation: { profile: record.designation.profile,
      ...(record.designation.width === undefined ? {} : { width: record.designation.width }),
      ...(record.designation.ribCount === undefined ? {} : { ribCount: record.designation.ribCount }) },
    selection: record.selection, componentIds: [...record.componentIds] }));
  const checked = readDriveRecords(written, 'document.drives', readAxis);
  if (!checked.ok) throw new RangeError(`Invalid drive record: ${checked.problem.path}`);
  return written;
}
