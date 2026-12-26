/**
 * ベルト・チェーンを掛ける命令(Q-04)。選んだ 2 つの部品(輪)と呼び・長さから、計画(Q-01)と形(Q-03)を作り、作った部品と記録(Q-02)を
 * 足した次の文書を返す。文書を書き換えない純関数で、予告と確定の両方がこれを呼ぶ(確定は 1 回の文書 = 取り消し 1 段)。
 *
 * - 輪の位置と軸は、解いた配置(表示の配置)から取る(driveWheels.ts)。
 * - 長さを選んでいない時、または今の中心距離が選んだ長さに合わず動かす輪を選んでいない時は、計画と中心距離の差だけを返す(文書は null)。
 * - 合わない時は `move` の輪(と、その締結の組)を、2 つの中心を結ぶ向きに差だけ動かす。2 つの輪が同じ組・固定・組の外の合致などに
 *   指されている(締結の記録は組ごと動くので数えない)・ほかの掛ける物に使われている、の時は動かさずに理由を返す(部品を回す
 *   componentRotation.ts と同じ断り方)。動く量の無い座標は式のまま残す。
 * - 作る部品は族の部品(driveFamilies.ts)。ベルトは 1 つ、チェーンはコマごとに 1 つで、コマは全部を 1 つの締結の組にする(一緒に動く)。
 * - 記録 `drive-<n>` を足し、文書は保存形式の版 `DRIVE_RECORDS_SCHEMA` 以上を名乗る(Q-02 の U4 の決定。版は記録を作る所で上げる)。
 * - 掛けた後の追従(Q-05。syncDrives.ts)は `plannedDriveParts` で同じ計算を読み、作った部品の出どころと置き方を直す。
 * 例外は投げず、理由の符号と差し込みの数を返す。日本語の文は持たない(部品の名前は族の partName)。
 */

import { exactExpressionValueFromNumber, type ExpressionValue } from '@pointercad/expression';

import { exceedsMagnitude, withinMagnitude } from '../../numericTolerance.js';
import { nextSerialId } from '../../sketch/createSketchDocument.js';
import { scaleVec3, type Vec3 } from '../../sketch/vec3.js';
import { addComponent, createComponentFor } from '../assemblyEdit.js';
import { createCatalogItemSource } from '../catalog/source.js';
import { nextComponentNameFor } from '../componentNames.js';
import { rigidPlacementOf } from '../fastening/frames.js';
import { componentReferenceCount } from '../frame/memberSplitMerge.js';
import { quaternionFromBasis, type RigidPlacement } from '../placementMath.js';
import { nextRigidGroupId, rigidGroupMemberIds } from '../rigidGroups.js';
import { DRIVE_RECORDS_SCHEMA, type AssemblyComponent, type AssemblyDocument, type Placement } from '../types.js';
import { driveProfileOf, driveRowPitch, driveRowSpec, driveWidthOf, type DriveCatalog, type DriveProfile } from './driveCatalog.js';
import { driveBeltValues, driveLinkValues } from './driveFamilies.js';
import type { DriveDesignation, DriveRecord, DriveRecordMember } from './driveRecord.js';
import { buildDriveShape } from './driveShape.js';
import type { DriveShapeResult, DriveShapeSpec } from './driveShapeTypes.js';
import {
  DRIVE_DIRECTION_TOLERANCE, DRIVE_LENGTH_TOLERANCE_MM, type DriveFailureCode, type DriveFrame, type DrivePlan, type DrivePlanInput,
  type DriveWheel,
} from './driveTypes.js';
import { driveWheelOf, sameDriveMember, type DriveSubAssemblies, type DriveWheelIssue } from './driveWheels.js';
import { planDrive } from './planDrive.js';

type DriveRecordKind = DriveRecord['kind'];
type DriveShapeFailureCode = Extract<DriveShapeResult, { readonly ok: false }>['failure']['code'];
type BuiltShape = Extract<DriveShapeResult, { readonly ok: true }>['shape'];
type Placements = ReadonlyMap<string, RigidPlacement>;
type Wheels = readonly [DriveWheel, DriveWheel];

/** 命令が自分で断る理由。 */
type DriveCommandIssue =
  | 'unknownProfile' | 'invalidProfile' | 'invalidWidth' | 'invalidRibCount' | 'sameComponent' | DriveWheelIssue
  | 'profilePitchMismatch' | 'beltSectionMismatch' | 'timingWheelProfileMismatch' | 'timingBeltLengthNotListed'
  | 'beltWiderThanPulley' | 'sameGroup' | 'fixed' | 'referenced' | 'drivenElsewhere' | 'placementFailed';

/** 断る理由の符号。命令・計算(Q-01)・形(Q-03)の符号は重ならない。画面は符号ごとに文を持つ。 */
export type DriveCommandFailureCode = DriveCommandIssue | DriveFailureCode | DriveShapeFailureCode;

interface DriveCommandFailure {
  readonly code: DriveCommandFailureCode;
  /** 画面の文へ差し込む数。 */
  readonly detail: Readonly<Record<string, number>>;
}

export interface DriveCommandRequest {
  readonly kind: DriveRecordKind;
  /** 掛ける部品(輪 0・輪 1)。記録にこのまま残る。 */
  readonly members: readonly [DriveRecordMember, DriveRecordMember];
  /** 呼びの行の鍵(記録の designation.profile)。 */
  readonly profileKey: string;
  /** 幅の呼び(歯付きベルトだけ)。 */
  readonly widthKey?: string;
  /** リブの数(V リブドベルトだけ)。 */
  readonly ribCount?: number;
  /** 選んだ長さ(歯付きは歯数、チェーンはリンク数、ほかは長さ mm)。省略は計画と候補を見るだけ。 */
  readonly selection?: number;
  /** 中心距離を選んだ長さに合わせる時に動かす輪。省略は動かさない。 */
  readonly move?: 0 | 1;
}

export type DriveCommandResult =
  | {
      readonly ok: true;
      /** 今の配置での計画(候補・知らせ・選んだ長さに合う中心距離)。 */
      readonly plan: DrivePlan;
      /** 選んだ長さに合う中心距離 − 今の中心距離(mm)。選んでいない時は null。 */
      readonly centerShift: number | null;
      /** 確定できる時の次の文書。長さを選んでいない・中心距離が合わず動かす輪を選んでいない時は null。 */
      readonly document: AssemblyDocument | null;
      /** 作った部品の id(ベルト 1 つか、掛ける順のコマ)。 */
      readonly componentIds: readonly string[];
    }
  | { readonly ok: false; readonly failure: DriveCommandFailure };

interface Prepared {
  readonly profile: DriveProfile;
  readonly spec: DriveShapeSpec;
  readonly width: number | null;
  readonly wheels: Wheels;
}

/** 作る部品 1 つ。`group` はチェーンのコマの締結の組。 */
interface DrivePart {
  readonly source: AssemblyComponent['source'];
  readonly partName: string;
  readonly placement: Placement;
  readonly group?: string;
}

interface Refusal { readonly ok: false; readonly failure: DriveCommandFailure }
type Checked<Value> = { readonly ok: true; readonly value: Value } | Refusal;

/** 計画と、それから作る部品(plannedDriveParts の答え。命令の確定と追従が読む)。 */
interface PlannedParts { readonly plan: DrivePlan; readonly parts: readonly DrivePart[] }

/** 記録の id の頭(`drive-<n>`。番号は再利用しない)。 */
const DRIVE_ID_PREFIX = 'drive-';
/**
 * 動かす量がこれ以下の座標は式のまま残す(中心距離の許容の千分の一。残した誤差は、確定の前に計画し直す時の中心距離の比べに届かない)。
 * 動かす座標と作る部品の位置は丸めない数で書く(部品を引いて動かす道 dragComponentActions.ts と同じ。読み直すと同じ倍精度に戻る)。
 */
const UNMOVED_AXIS_MM = DRIVE_LENGTH_TOLERANCE_MM / 1000;

function refused(code: DriveCommandFailureCode, detail: Readonly<Record<string, number>> = {}): Refusal {
  return { ok: false, failure: { code, detail } };
}

function wheelsOf(document: AssemblyDocument, placements: Placements, catalog: DriveCatalog,
  members: readonly [DriveRecordMember, DriveRecordMember], assemblies: DriveSubAssemblies | undefined): Checked<Wheels> {
  const wheels: DriveWheel[] = [];
  for (const [index, member] of members.entries()) {
    const result = driveWheelOf(document, placements, catalog, member, assemblies);
    if (!result.ok) return refused(result.issue, { wheel: index });
    wheels.push(result.wheel);
  }
  return { ok: true, value: [wheels[0], wheels[1]] };
}

/** 歯で数える種類の輪のピッチが、呼びのピッチと合うか。合わない最初の輪の理由を返す。 */
function pitchProblem(profile: DriveProfile, wheels: Wheels): Refusal | null {
  if (profile.kind !== 'timingBelt' && profile.kind !== 'rollerChain') return null;
  const pitch = driveRowPitch(profile.row);
  if (pitch === null) return refused('invalidProfile');
  for (const [index, wheel] of wheels.entries()) {
    const { size } = wheel;
    if (size.type !== 'referenceDiameter' && exceedsMagnitude(size.pitch - pitch, DRIVE_LENGTH_TOLERANCE_MM)) {
      return refused('profilePitchMismatch', { wheel: index, pitch: size.pitch, profilePitch: pitch });
    }
  }
  return null;
}

/** 規格の V プーリーの溝の種類が、V ベルトの種類(行の鍵)と同じか。大きさを手で入れた輪は種類を持たないので確かめない。 */
function beltSectionProblem(profile: DriveProfile, wheels: Wheels): Refusal | null {
  if (profile.kind !== 'vBelt') return null;
  const index = wheels.findIndex(({ catalogBeltSection }) => catalogBeltSection !== undefined && catalogBeltSection !== profile.row.key);
  return index === -1 ? null : refused('beltSectionMismatch', { wheel: index });
}

/** 呼び・幅・リブの数・寸法・部品・輪・ピッチ・溝の種類を、この順に確かめる。 */
function prepare(document: AssemblyDocument, placements: Placements, catalog: DriveCatalog, request: DriveCommandRequest,
  assemblies: DriveSubAssemblies | undefined): Checked<Prepared> {
  const profile = driveProfileOf(catalog, request.kind, request.profileKey);
  if (profile === null) return refused('unknownProfile');
  const width = request.kind === 'timingBelt' ? driveWidthOf(profile, request.widthKey) : null;
  if (request.kind === 'timingBelt' && width === null) return refused('invalidWidth');
  const ribCount = request.kind === 'vRibbedBelt' ? request.ribCount : undefined;
  if (request.kind === 'vRibbedBelt' && !(ribCount !== undefined && Number.isInteger(ribCount) && ribCount >= 1)) {
    return refused('invalidRibCount');
  }
  const spec = driveRowSpec(request.kind, profile.row, { ...(width === null ? {} : { width }), ...(ribCount === undefined ? {} : { ribCount }) });
  if (spec === null) return refused('invalidProfile');
  if (sameDriveMember(request.members[0], request.members[1])) return refused('sameComponent');
  const wheels = wheelsOf(document, placements, catalog, request.members, assemblies);
  if (!wheels.ok) return wheels;
  const incompatibleWheel = pitchProblem(profile, wheels.value) ?? beltSectionProblem(profile, wheels.value);
  if (incompatibleWheel !== null) return incompatibleWheel;
  const requiredWheelProfile = profile.requiredTimingWheelProfile;
  if (requiredWheelProfile !== undefined) {
    const index = wheels.value.findIndex(({ catalogTimingProfile }) => catalogTimingProfile !== requiredWheelProfile);
    if (index !== -1) return refused('timingWheelProfileMismatch', { wheel: index });
    if (request.selection !== undefined && !profile.series?.includes(request.selection)) {
      return refused('timingBeltLengthNotListed', { selection: request.selection });
    }
  }
  if (width !== null) {
    const index = wheels.value.findIndex(({ catalogFaceWidthMm }) =>
      catalogFaceWidthMm !== undefined && width - catalogFaceWidthMm > DRIVE_LENGTH_TOLERANCE_MM);
    if (index !== -1) return refused('beltWiderThanPulley', { wheel: index, width, face: wheels.value[index].catalogFaceWidthMm ?? 0 });
  }
  return { ok: true, value: { profile, spec, width, wheels: wheels.value } };
}

function planInput(request: DriveCommandRequest, profile: DriveProfile, wheels: Wheels): DrivePlanInput {
  return {
    kind: request.kind, wheels, crossed: false,
    ...(profile.series === undefined ? {} : { series: profile.series }),
    ...(request.selection === undefined ? {} : { selection: request.selection }),
    ...(profile.minimumWrapAngleRadians === undefined ? {} : { minimumWrapAngleRadians: profile.minimumWrapAngleRadians }),
  };
}

/** Turn the saved wheel order and catalog selection back into the original command input. */
export function driveRequestOfRecord(record: DriveRecord): DriveCommandRequest | null {
  const [first, second, ...rest] = record.members;
  if (first === undefined || second === undefined || rest.length > 0) return null;
  const { designation } = record;
  return {
    kind: record.kind, members: [first, second], profileKey: designation.profile, selection: record.selection,
    ...(designation.width === undefined ? {} : { widthKey: designation.width }),
    ...(designation.ribCount === undefined ? {} : { ribCount: designation.ribCount }),
  };
}

/** Resolve the recorded open drive without generating parts or moving either wheel. */
export function planRecordedDrive(document: AssemblyDocument, placements: Placements, catalog: DriveCatalog, record: DriveRecord,
  assemblies?: DriveSubAssemblies) {
  const request = driveRequestOfRecord(record);
  if (request === null) return null;
  const prepared = prepare(document, placements, catalog, request, assemblies);
  if (!prepared.ok) return null;
  const { profile, wheels } = prepared.value;
  const result = planDrive(planInput(request, profile, wheels));
  return result.ok && result.plan.selected?.matchesCurrentCenter === true ? { plan: result.plan, wheels } : null;
}

/** 部品を `step` だけ動かす。動く量の無い座標は式のまま残し、ほかは数に置き換える。 */
function shiftedComponent(component: AssemblyComponent, step: Vec3): AssemblyComponent {
  const { position } = component.placement;
  const write = (axis: 0 | 1 | 2): ExpressionValue => (withinMagnitude(step[axis], UNMOVED_AXIS_MM)
    ? position[axis] : exactExpressionValueFromNumber(position[axis].value + step[axis]));
  return { ...component, placement: { ...component.placement, position: [write(0), write(1), write(2)] } };
}

/**
 * 輪 `move`(と、その締結の組)を、輪 0 から輪 1 へ向かう向き `xAxis` に沿って中心距離が `shift` 増えるように動かす。
 * 部分組立の中の輪は、根の部分組立ごと動かす(2 つの輪が同じ部分組立の中に在る時は、組が同じなので断る)。
 */
function movedWheels(document: AssemblyDocument, placements: Placements, request: DriveCommandRequest, move: 0 | 1,
  motion: { readonly xAxis: Vec3; readonly shift: number }, editing?: DriveRecord): Checked<{ readonly document: AssemblyDocument; readonly placements: Placements }> {
  const movedIds = rigidGroupMemberIds(document, request.members[move].componentId);
  if (movedIds.includes(request.members[move === 0 ? 1 : 0].componentId)) return refused('sameGroup');
  const moved = document.components.filter((component) => movedIds.includes(component.id));
  if (moved.some((component) => component.fixed)) return refused('fixed');
  // 組の中の締結の記録は組ごと動くので指し先として数えない(組の外の合致・ジョイントなどは数える)。
  const referenced = componentReferenceCount({ ...document, boltedJoints: undefined }, movedIds);
  if (referenced > 0) return refused('referenced', { count: referenced });
  const driven = (document.drives ?? []).filter((record) => record !== editing && [...record.members.map((member) => member.componentId), ...record.componentIds]
    .some((id) => movedIds.includes(id))).length;
  if (driven > 0) return refused('drivenElsewhere', { count: driven });
  const step = scaleVec3(motion.xAxis, move === 1 ? motion.shift : -motion.shift);
  const shifted = new Map(moved.map((component) => [component.id, shiftedComponent(component, step)] as const));
  const next = new Map(placements);
  for (const component of shifted.values()) next.set(component.id, rigidPlacementOf(component.placement));
  return {
    ok: true,
    value: { document: { ...document, components: document.components.map((component) => shifted.get(component.id) ?? component) },
      placements: next },
  };
}

/** 形の枠の置き方。枠が正規直交でなければ null。 */
function placementOf(frame: DriveFrame): Placement | null {
  const rotation = quaternionFromBasis(frame.xAxis, frame.yAxis, frame.normal, DRIVE_DIRECTION_TOLERANCE);
  if (rotation === null) return null;
  const [x, y, z] = frame.origin;
  return { position: [exactExpressionValueFromNumber(x), exactExpressionValueFromNumber(y), exactExpressionValueFromNumber(z)], rotation };
}

function designationOf(request: DriveCommandRequest, profile: DriveProfile): DriveDesignation {
  if (request.kind === 'timingBelt') return { profile: profile.row.key, width: request.widthKey ?? '' };
  if (request.kind === 'vRibbedBelt') return { profile: profile.row.key, ribCount: request.ribCount ?? 0 };
  return { profile: profile.row.key };
}

/** 作る部品(出どころ・名前・置き方・組)。`selection` は選んだ長さ(歯数・リンク数・長さ mm)。作れない時は null。 */
function partsOf(document: AssemblyDocument, request: DriveCommandRequest, prepared: Prepared, selection: number, shape: BuiltShape):
  readonly DrivePart[] | null {
  const { profile } = prepared;
  if (shape.kind === 'belt') {
    if (request.kind === 'rollerChain') return null;
    const values = driveBeltValues(request.kind, [prepared.wheels[0].size, prepared.wheels[1].size], selection,
      { ...(prepared.width === null ? {} : { width: prepared.width }), ...(request.ribCount === undefined ? {} : { ribCount: request.ribCount }) });
    const placement = placementOf(shape.frame);
    if (values === null || placement === null) return null;
    return [{ source: createCatalogItemSource(profile.family, profile.row, values), partName: profile.family.partName(profile.row, values), placement }];
  }
  const group = nextRigidGroupId(document);
  const parts: DrivePart[] = [];
  for (const link of shape.links) {
    const values = driveLinkValues(link.link, selection);
    const placement = placementOf(link.frame);
    if (placement === null) return null;
    parts.push({ source: createCatalogItemSource(profile.family, profile.row, values), partName: profile.family.partName(profile.row, values),
      placement, group });
  }
  return parts;
}

/** 部品と記録を足した文書(`planned` は plannedDriveParts が返す計画と部品)。 */
function withDrive(document: AssemblyDocument, request: DriveCommandRequest, profile: DriveProfile, planned: PlannedParts):
  { readonly document: AssemblyDocument; readonly componentIds: readonly string[] } | null {
  const { selected } = planned.plan;
  if (selected === null) return null;
  const selection = selected.count ?? selected.length;
  let next = document;
  const componentIds: string[] = [];
  for (const part of planned.parts) {
    const created = createComponentFor(next, part.source, { partName: part.partName, placement: part.placement });
    const component: AssemblyComponent = part.group === undefined ? created : { ...created, rigidGroupId: part.group };
    next = addComponent(next, component);
    componentIds.push(component.id);
  }
  const record: DriveRecord = {
    id: nextSerialId((document.drives ?? []).map((existing) => existing.id), DRIVE_ID_PREFIX),
    kind: request.kind, members: [...request.members], designation: designationOf(request, profile), selection, componentIds,
  };
  return {
    document: { ...next, drives: [...(next.drives ?? []), record], schemaVersion: Math.max(next.schemaVersion, DRIVE_RECORDS_SCHEMA) },
    componentIds,
  };
}

/** Replace only an unambiguous generated belt, preserving its occurrence and record IDs. */
interface RecordedBelt {
  readonly component: AssemblyComponent;
  readonly priorName: string;
}

function recordedBeltForEdit(document: AssemblyDocument, catalog: DriveCatalog, request: DriveCommandRequest,
  edit: DriveRecord): RecordedBelt | null {
  const [id] = edit.componentIds;
  if (id === undefined || edit.componentIds.length !== 1 || edit.kind === 'rollerChain' || request.kind !== edit.kind
    || edit.members.length !== 2 || request.members.some((member, at) => !sameDriveMember(member, edit.members[at]))) return null;
  const records = document.drives ?? [];
  const sameId = records.filter(record => record.id === edit.id);
  if (sameId.length !== 1 || sameId[0] !== edit || records.some(record => record !== edit
    && (record.componentIds.includes(id) || record.members.some(member => member.componentId === id)))) return null;
  const found = document.components.filter(component => component.id === id);
  const owner = found[0];
  if (found.length !== 1 || owner?.source.kind !== 'standardPart' || owner.source.catalog !== 'catalogItem'
    || owner.fixed || owner.suppressed || !owner.visible || owner.rigidGroupId !== undefined) return null;
  const profile = driveProfileOf(catalog, edit.kind, edit.designation.profile);
  if (profile === null || owner.source.options.family !== profile.family.id || owner.source.options.item !== profile.row.key
    || !Number.isFinite(edit.selection) || edit.selection <= 0
    || owner.source.catalogRevision !== profile.family.catalogRevision
    || owner.source.generatorRevision !== profile.family.generatorRevision) return null;
  const options = owner.source.options;
  if (edit.kind === 'timingBelt') {
    const width = driveWidthOf(profile, edit.designation.width);
    if (options.teeth !== String(edit.selection) || width === null || Number(options.width) !== width) return null;
  } else {
    if (options.length !== exactExpressionValueFromNumber(edit.selection).source) return null;
    const ribs = edit.designation.ribCount;
    if (edit.kind === 'vRibbedBelt'
      && (ribs === undefined || !Number.isInteger(ribs) || ribs < 1 || options.ribCount !== String(ribs))) return null;
  }
  return { component: owner, priorName: profile.family.partName(profile.row, owner.source.options) };
}

function beltEditReferenced(document: AssemblyDocument, id: string): boolean {
  if (componentReferenceCount(document, [id]) > 0) return true;
  if (document.assemblyDimensions?.some(dimension => dimension.a.componentId === id
    || (dimension.kind !== 'radius' && dimension.b.componentId === id))) return true;
  const quoted = JSON.stringify(id);
  return [document.frameJoints, document.accessorySets].some(records => records !== undefined && JSON.stringify(records).includes(quoted));
}

function withEditedBelt(document: AssemblyDocument, request: DriveCommandRequest, profile: DriveProfile,
  planned: PlannedParts, edit: DriveRecord, belt: RecordedBelt):
  { readonly document: AssemblyDocument; readonly componentIds: readonly string[] } | null {
  const { selected } = planned.plan;
  const [replacement] = planned.parts;
  if (selected === null || replacement === undefined || planned.parts.length !== 1) return null;
  const owner = belt.component;
  const name = nextComponentNameFor(owner.name, { before: belt.priorName, after: replacement.partName }, document.components.map(component => component.name));
  const source = replacement.source;
  const next = { ...owner, source, name, placement: replacement.placement };
  const record = { ...edit, members: [...request.members], designation: designationOf(request, profile),
    selection: selected.count ?? selected.length };
  if (name === owner.name && JSON.stringify(owner.source) === JSON.stringify(source)
    && JSON.stringify(owner.placement) === JSON.stringify(next.placement) && JSON.stringify(edit) === JSON.stringify(record)) {
    return { document, componentIds: edit.componentIds };
  }
  return { document: { ...document, components: document.components.map(component => component === owner ? next : component),
    drives: document.drives?.map(existing => existing === edit ? record : existing) ?? [] }, componentIds: edit.componentIds };
}

/**
 * ベルト・チェーンを掛ける命令の計画。通る時は今の計画と中心距離の差を返し、確定できる時だけ次の文書を添える。
 * `placements` は解いた配置(表示の配置。部品の id → 世界の配置)。`assemblies` は、部分組立の中の部品に掛ける時に読む。
 */
export function planDriveCommand(document: AssemblyDocument, placements: Placements, catalog: DriveCatalog,
  request: DriveCommandRequest, editing?: DriveRecord, assemblies?: DriveSubAssemblies): DriveCommandResult {
  const belt = editing === undefined ? undefined : recordedBeltForEdit(document, catalog, request, editing);
  if (belt === null) return refused('placementFailed');
  if (belt !== undefined && beltEditReferenced(document, belt.component.id)) return refused('referenced', { count: 1 });
  const prepared = prepare(document, placements, catalog, request, assemblies);
  if (!prepared.ok) return prepared;
  const current = planDrive(planInput(request, prepared.value.profile, prepared.value.wheels));
  if (!current.ok) return refused(current.failure.code, current.failure.detail);
  const { plan } = current;
  const { selected } = plan;
  const centerShift = selected === null ? null : selected.centerDistance - plan.centerDistance;
  const waiting: DriveCommandResult = { ok: true, plan, centerShift, document: null, componentIds: [] };
  if (selected === null || centerShift === null) return waiting;
  // 輪を動かさない時、形は今の中心距離の計画から、族の値は選んだ中心距離から作る(driveFamilies.ts)。差は長さの許容(1e-6 mm)以内。
  // 動かした時は、動かした後の文書と配置で計画し直して作る。部品は、どちらも追従(Q-05)と同じ plannedDriveParts で作る(4 手の並べは 1 か所)。
  let target = { document, placements };
  if (!selected.matchesCurrentCenter) {
    if (request.move === undefined) return waiting;
    const moved = movedWheels(document, placements, request, request.move, { xAxis: plan.frame.xAxis, shift: centerShift }, editing);
    if (!moved.ok) return moved;
    target = moved.value;
  }
  const planned = plannedDriveParts(target.document, target.placements, catalog, request, assemblies);
  if (!planned.ok) return planned;
  const built = editing !== undefined && belt !== undefined
    ? withEditedBelt(target.document, request, prepared.value.profile, planned.value, editing, belt)
    : withDrive(target.document, request, prepared.value.profile, planned.value);
  if (built === null) return refused('placementFailed');
  return { ok: true, plan, centerShift, document: built.document, componentIds: built.componentIds };
}

/**
 * 今の配置のままの計画と、作る部品(出どころ・名前・置き方。並びは確定で作った部品と同じ)を返す。輪は動かさない。
 * 命令の確定(planDriveCommand。輪を動かした時は動かした後の文書と配置)と、掛けた後の追従(Q-05 の syncDrives.ts)が読む。
 * 選んだ長さが今の中心距離に合わない時は、形の理由(centerNotAtSelection)を返す。
 */
export function plannedDriveParts(document: AssemblyDocument, placements: Placements, catalog: DriveCatalog,
  request: DriveCommandRequest, assemblies?: DriveSubAssemblies): Checked<PlannedParts> {
  const prepared = prepare(document, placements, catalog, request, assemblies);
  if (!prepared.ok) return prepared;
  const planned = planDrive(planInput(request, prepared.value.profile, prepared.value.wheels));
  if (!planned.ok) return refused(planned.failure.code, planned.failure.detail);
  const { plan } = planned;
  if (plan.selected === null) return refused('noSelection');
  const shape = buildDriveShape(plan, prepared.value.spec);
  if (!shape.ok) return refused(shape.failure.code, shape.failure.detail);
  const parts = partsOf(document, request, prepared.value, plan.selected.count ?? plan.selected.length, shape.shape);
  return parts === null ? refused('placementFailed') : { ok: true, value: { plan, parts } };
}
