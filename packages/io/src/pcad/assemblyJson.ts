import { assemblyDrawingReadFailure, type AssemblyIdList } from './assemblyDrawingReadFailure.js';
import { currentCatalogItemName, ORIENTED_MATE_SCHEMA_VERSION, ORIENTED_PLANE_MATE_SCHEMA_VERSION } from '@pointercad/model';
import { pcadVersionError } from './writeDiagnostic.js';
import { parseFailure as fail } from './codedFailure.js';
import { currentStandardSource, readComponentSource } from './codecs/componentSource.js';
import { readJointOccurrenceConnections, serializeJointOccurrenceConnections } from './codecs/jointOccurrenceConnections.js';
import { readBoltedJointRecords, serializeBoltedJointRecords } from './codecs/boltedJointRecords.js';
import { MANUAL_ORTHOGONAL_JOINT_SCHEMA } from '@pointercad/model';
import { ASSEMBLY_DIMENSION_KINDS, ASSEMBLY_DIMENSIONS_SCHEMA, assemblyDimensionRequiredSchema, type AssemblyDimension } from '@pointercad/model';
import { readManualOrthogonalJoints } from './codecs/manualOrthogonalJoints.js';
import { assertFrameJointsVersion, hasFrameJointsField, readFrameJointRecords, serializeFrameJointRecords } from './codecs/frameJointRecords.js';
import { assertAccessorySetsVersion, hasAccessorySetsField, readAccessorySetRecords, serializeAccessorySetRecords } from './codecs/accessorySetRecords.js';
import {
  ASSEMBLY_BODY_WELD_SCHEMA, ASSEMBLY_EXTENSION_SCHEMAS, ASSEMBLY_FEATURE_SCHEMA, assemblySchemaWithoutWorkerPoses, DRIVE_RECORDS_SCHEMA,
  documentUsesFastenerKinds, fixedDatumJointFrames, hasRepresentationSource, sameMateTargetOccurrence, usesNestedMateTarget, usesNestedOccurrence,
  WORKER_POSES_SCHEMA, type AssemblyJointDatum,
} from '@pointercad/model';
import { readWorkerPoses, writeWorkerPoses } from './codecs/workerPoses.js';
import { readOccurrencePath } from './codecs/occurrencePath.js';
import { assertDriveRecordsVersion, hasDriveRecordsField, readDriveRecords, serializeDriveRecords } from './codecs/driveRecords.js';
/**
 * アセンブリ文書と `.pcada` の `document.json` の相互変換
 * (要件§8、FR-801)。
 *
 * **書き方は部品の `documentJson.ts` とまったく同じにする。**
 *  - 書き出しは欄を決まった順で組み立てるので、同じ文書からは必ず同じ文字列ができる(決定的)。
 *  - 読み込みは `as` を使わず、欄を 1 つずつ検査して型を確かめる(`guards.ts`)。
 *  - **知らない欄は捨てる。読めない欄が 1 つでもあればファイル全体を断る。**
 *  - 断りのコードは部品と同じ `ParseErrorCode` を使い回す
 *    (**エラーコードを増やさない**)。
 *
 * 部品と共通の値(式・パラメータ・部分形状の参照・軸・外観)の変換は `documentJson.ts` から
 * 輸入する(**同じ書式を 2 か所に書かない**)。種類の一覧(`MATE_KINDS`・`JOINT_KINDS`・
 * `STANDARD_CATALOG_IDS`・`BOM_COLUMN_IDS`・`BOM_SORT_KEYS`)は model 側を正本にして
 * `readLiteral` へ渡し、知らない種類は「その欄の型が違う」として断る。
 *
 * **保存しないもの**(`rules/04-設計の規律.md`「導出できるものは保存しない」):
 * 部品の形(B-rep・三角形)、合致の解、いまの再生位置、部品表の集計。いずれも
 * 開いてから作り直す。抱き込んだ部品文書そのものは
 * `document.json` ではなく ZIP の別エントリ(`parts/<ref>.json`、`pcadFile.ts`)に入る。
 */

import { readOptionalBeamAnalysisInputs, serializeBeamAnalysisInputs } from './codecs/beamAnalysis.js';
import { readNamedViews, serializeNamedViews } from './documentMetadataJson.js';
import { assertReferenceOriginVersion } from './referenceOriginVersion.js';
import { helixSplitAssemblySchema, type HelixSplitIndex } from './helixSplitReselect.js';
import {
  BOM_COLUMN_IDS,
  BOM_SORT_KEYS,
  JOINT_KINDS,
  MECHANISM_COUPLING_KINDS,
  CROSS_LEVEL_GEAR_KINDS,
  CROSS_LEVEL_CAM_KINDS,
  camDimensionFailure,
  crossLevelGearDocumentFailure,
  crossLevelCamDocumentFailure,
  openableContextLinks,
  evaluateCamCouplings,
  evaluateMechanismCouplings,
  mechanismCouplingLoopFailure,
  MATE_KINDS,
  type AppearanceSpec,
  type AssemblyComponent,
  type AssemblyDocument,
  type AxisSpec,
  type BomColumnId,
  type BomSettings,
  type BomSortKey,
  type ComponentSource,
  type ContextPlaneBinding, type ContextReferenceLink,
  type CrossLevelGearCouplingDefinition,
  type CrossLevelCamCouplingDefinition,
  type Joint,
  type JointOccurrenceConnection,
  type MechanismCamCoupling,
  type MechanismCoupling,
  type Mate,
  type MateTarget,
  type OriginElement,
  type Parameter,
  type Placement,
  type PresentationStep,
} from '@pointercad/model';

import {
  migrateToCurrentSchema,
  readAppearanceSpec,
  readList,
  readParameter,
  readRevolveAxis,
  readSubShapeRef,
  serializeAppearanceSpec,
  serializeExpression,
  serializeParameter,
  serializeRevolveAxis,
  serializeSubShapeRef,
  type ParseError,
} from './documentJson.js';
import {
  checkRecord,
  fieldProblem,
  indexPath,
  isRecord,
  isFiniteNumber,
  isUnknownArray,
  joinPath,
  readArray,
  readVec3,
  readBoolean,
  readExpression,
  readExpressionItem,
  readLiteral,
  readNumber,
  readRecord,
  readString,
  readValue,
  type Checked,
  type ExpressionValueJson,
  fieldFailure as failField,
} from './guards.js';
import {
  PCAD_APP_NAME,
  PCAD_ASSEMBLY_KIND,
  PCAD_ASSEMBLY_KINDS,
  PCAD_SCHEMA_VERSION,
  PCAD_MAX_ASSEMBLY_SCHEMA_VERSION,
  SCHEMA_MIGRATIONS,
  type PcadAssemblyEnvelope,
  type PcadAssemblyKind,
  type PcadPartFile,
} from './schema.js';
import type { BoltedJointRecord as TypeBoltedJointRecord } from '@pointercad/model';


/**
 * 判別に使う文字列の一覧。`as` を使わずに型から取り出す(`documentJson.ts` と同じ流儀)。
 * model 側に定数の一覧があるもの(合致・ジョイント・規格部品・部品表)はそちらを正本にし、
 * ここには**型にしか無いもの**だけを並べる。
 */
const MATE_TARGET_KINDS: readonly MateTarget['kind'][] = ['subShape', 'origin'];
/**
 * 部品の基準ジオメトリのうち合致に取れるもの(原点・3 軸・3 平面。FR-329)。
 * 綴りは model の `OriginElement` と同じで、面の名前は基準の 3 面(`BaseWorkPlaneId`)に揃う。
 */
const ORIGIN_ELEMENTS: readonly OriginElement[] = ['origin', 'x', 'y', 'z', 'xy', 'xz', 'yz'];
/** 分解・アニメーションのステップの中身 2 種(FR-617、FR-618)。 */
const PRESENTATION_BODY_KINDS: readonly PresentationStep['body']['kind'][] = ['explode', 'joint'];
/** 部分組立の中の部品を指す合致・寸法の相手を持つ組立だけが名乗る版。 */
const NESTED_MATE_TARGET_SCHEMA: number = ASSEMBLY_EXTENSION_SCHEMAS.nestedMateTarget;
/** 合致・寸法のほかの記録が部分組立の中の部品を指す組立だけが名乗る版。 */
const NESTED_OCCURRENCE_SCHEMA: number = ASSEMBLY_EXTENSION_SCHEMAS.nestedOccurrence;
/** 組立の中身から決まる、作業員の版より上の版(32 から)。書く時に決め直し、作業員を除いた版は封筒の版と同じになる。 */
const CONTENT_SCHEMAS: readonly number[] = Object.values(ASSEMBLY_EXTENSION_SCHEMAS).filter((version) => version > WORKER_POSES_SCHEMA);
/** 溶接を持つ組立が名乗れる版。長いらせんの立体も指す時は 34(helixSplitReselect.ts)、部分組立の中の部品も指す時は 35 か 36。 */
const BODY_WELD_SCHEMAS: readonly number[] = CONTENT_SCHEMAS.filter((version) => version >= ASSEMBLY_BODY_WELD_SCHEMA);

// ---------------------------------------------------------------------------
// 書き出し
// ---------------------------------------------------------------------------

/**
 * 規格部品の追加の指定を**鍵の順に並べ直す**。
 *
 * 表の並び順は作った側の都合で変わるので、**同じ中身から同じバイト列**ができる約束
 * (`pcadFile.ts` 冒頭)を守るために毎回そろえる(添付の `sortedEntries` と同じ理由)。
 */
function serializeStandardOptions(
  options: Readonly<Record<string, string>>,
): Record<string, string> {
  const pairs = Object.entries(options).sort((left, right) =>
    left[0] < right[0] ? -1 : left[0] > right[0] ? 1 : 0,
  );
  const sorted: Record<string, string> = {};
  for (const [key, value] of pairs) {
    sorted[key] = value;
  }
  return sorted;
}

/** 部品の出どころ。種類ごとに欄が違うので `kind` で分岐する。 */
function serializeComponentSource(source: ComponentSource): ComponentSource {
  switch (source.kind) {
    case 'part':
      return { kind: 'part', partRef: source.partRef };
    case 'subAssembly':
      return { kind: 'subAssembly', assemblyRef: source.assemblyRef };
    case 'standardPart': {
      // 呼び寸法だけを保存し、組み立てた部品文書は保存しない。前の行の鍵・選択値・呼びは書かず、今の値だけを書く。
      const current = currentStandardSource(source);
      return {
        kind: 'standardPart',
        catalog: current.catalog,
        size: current.size,
        options: serializeStandardOptions(current.options),
        catalogRevision: current.catalogRevision,
        generatorRevision: current.generatorRevision,
      };
    }
  }
}

/**
 * 配置。位置は式のまま、向きは四元数の 4 数をそのまま書く。
 * **`w >= 0` へ揃えるのは model の `normalizePlacement` の仕事**で、
 * ここでは受け取った値を写すだけにする(同じ正規化を 2 か所に置かない)。
 */
function serializePlacement(placement: Placement): Placement {
  return {
    position: [
      serializeExpression(placement.position[0]),
      serializeExpression(placement.position[1]),
      serializeExpression(placement.position[2]),
    ],
    rotation: [
      placement.rotation[0],
      placement.rotation[1],
      placement.rotation[2],
      placement.rotation[3],
    ],
  };
}

/** 合致・寸法の対象。部分形状は部品の指紋つきの参照をそのまま使う。path は持つ時だけ書く(持たないファイルのバイトを変えない)。 */
function serializeMateTarget(target: MateTarget): MateTarget {
  switch (target.kind) {
    case 'subShape':
      return {
        kind: 'subShape',
        componentId: target.componentId,
        ...(target.path === undefined ? {} : { path: target.path }),
        ref: serializeSubShapeRef(target.ref),
      };
    case 'origin':
      return { kind: 'origin', componentId: target.componentId, element: target.element };
  }
}

/**
 * 置いた部品 1 つ(FR-606)。**外観と材質は省略できる欄**なので、無ければ欄ごと書かない
 * (押し出しの `end`・穴の `entry` と同じ流儀。持たない状態と「空の指定」を混ぜない)。
 */
function serializeComponent(component: AssemblyComponent): AssemblyComponent {
  return {
    id: component.id,
    name: currentCatalogItemName(component.name, component.source),
    source: serializeComponentSource(component.source),
    placement: serializePlacement(component.placement),
    fixed: component.fixed,
    visible: component.visible,
    suppressed: component.suppressed,
    ...(component.appearance === undefined
      ? {}
      : { appearance: serializeAppearanceSpec(component.appearance) }),
    ...(component.materialId === undefined ? {} : { materialId: component.materialId }),
    // 互いに固定した組(ボルト締結)。属さない部品は欄ごと書かない(旧い文書と同じ形)。
    ...(component.rigidGroupId === undefined || component.rigidGroupId === ''
      ? {} : { rigidGroupId: component.rigidGroupId }),
    // 部分組立の中の部品への固定。固定していない部品は欄ごと書かない(旧い文書と同じ形)。
    ...(component.attachedTo === undefined ? {} : {
      attachedTo: { path: component.attachedTo.path, placement: serializePlacement(component.attachedTo.placement) },
    }),
  };
}

/**
 * 合致 1 本(FR-603、FR-609)。距離・角度は種類によって使わないので、
 * **持たないものは欄ごと書かない**(`AssemblyComponent.appearance` と同じ扱い)。
 */
function orientedMateVersion(mate: Mate): number {
  return mate.kind === 'coincident' ? ORIENTED_PLANE_MATE_SCHEMA_VERSION : ORIENTED_MATE_SCHEMA_VERSION;
}

function isPlaneTarget(target: MateTarget): boolean {
  return target.kind === 'origin' ? target.element === 'xy' || target.element === 'xz' || target.element === 'yz'
    : target.ref.fingerprint.kind === 'face' && target.ref.fingerprint.surfaceKind === 'plane';
}

function serializeMate(mate: Mate): Mate {
  if (mate.alignmentSign !== undefined
    && ((mate.kind !== 'concentric' && !(mate.kind === 'coincident' && isPlaneTarget(mate.a) && isPlaneTarget(mate.b))) || (mate.alignmentSign !== 1 && mate.alignmentSign !== -1))) {
    throw new RangeError('Invalid persisted mate orientation');
  }
  return {
    id: mate.id,
    name: mate.name,
    kind: mate.kind,
    ...(mate.oppositeA === undefined ? {} : { oppositeA: serializeMateTarget(mate.oppositeA) }),
    ...(mate.oppositeB === undefined ? {} : { oppositeB: serializeMateTarget(mate.oppositeB) }),
    ...(mate.limits === undefined ? {} : { limits: {
      ...(mate.limits.min === undefined ? {} : { min: serializeExpression(mate.limits.min) }),
      ...(mate.limits.max === undefined ? {} : { max: serializeExpression(mate.limits.max) }),
    } }),
    a: serializeMateTarget(mate.a),
    b: serializeMateTarget(mate.b),
    ...(mate.value === undefined ? {} : { value: serializeExpression(mate.value) }),
    flipped: mate.flipped,
    ...(mate.alignmentSign === undefined ? {} : { alignmentSign: mate.alignmentSign }),
    suppressed: mate.suppressed,
  };
}

/**
 * ジョイント 1 つ(FR-618)。可動範囲は**無制限を `null` として必ず書く**
 * (欄ごと省略しない。「まだ決めていない」と「無制限」を読む側が分けずに済む)。
 */
function serializeMechanismCoupling(coupling: MechanismCoupling): MechanismCoupling {
  if (coupling.kind !== 'gear') return { id: coupling.id, kind: coupling.kind, jointAId: coupling.jointAId,
    jointBId: coupling.jointBId, pitchOrRadiusMm: serializeExpression(coupling.pitchOrRadiusMm),
    offsetMm: serializeExpression(coupling.offsetMm), direction: coupling.direction,
    referenceAngleA: coupling.referenceAngleA, suppressed: coupling.suppressed };
  return { id: coupling.id, kind: coupling.kind, jointAId: coupling.jointAId,
    jointBId: coupling.jointBId, ratio: serializeExpression(coupling.ratio),
    phaseDeg: serializeExpression(coupling.phaseDeg), referenceAngleA: coupling.referenceAngleA,
    suppressed: coupling.suppressed };
}

/** Cam-follower relation: authored expressions and the reference angle only, never solved poses. */
function serializeCamCoupling(coupling: MechanismCamCoupling): MechanismCamCoupling {
  return { id: coupling.id, kind: coupling.kind, camJointId: coupling.camJointId,
    followerJointId: coupling.followerJointId, discRadiusMm: serializeExpression(coupling.discRadiusMm),
    eccentricityMm: serializeExpression(coupling.eccentricityMm),
    rollerRadiusMm: serializeExpression(coupling.rollerRadiusMm), phaseDeg: serializeExpression(coupling.phaseDeg),
    referenceAngleCam: coupling.referenceAngleCam, suppressed: coupling.suppressed };
}

/** Cross-level gear: authored expressions, ids and the typed occurrence path only, never solved angles. */
function serializeCrossLevelGearCoupling(coupling: CrossLevelGearCouplingDefinition): CrossLevelGearCouplingDefinition {
  return { id: coupling.id, kind: coupling.kind, parentJointId: coupling.parentJointId, childPath: [...coupling.childPath],
    childJointId: coupling.childJointId, ratio: serializeExpression(coupling.ratio),
    phaseDeg: serializeExpression(coupling.phaseDeg), suppressed: coupling.suppressed };
}

/** Cross-level cam: authored expressions, the direction, ids and the typed occurrence path only, never solved poses. */
function serializeCrossLevelCamCoupling(coupling: CrossLevelCamCouplingDefinition): CrossLevelCamCouplingDefinition {
  return { id: coupling.id, kind: coupling.kind, camJointId: coupling.camJointId, childPath: [...coupling.childPath],
    childJointId: coupling.childJointId, discRadiusMm: serializeExpression(coupling.discRadiusMm),
    eccentricityMm: serializeExpression(coupling.eccentricityMm), rollerRadiusMm: serializeExpression(coupling.rollerRadiusMm),
    phaseDeg: serializeExpression(coupling.phaseDeg), offsetMm: serializeExpression(coupling.offsetMm),
    direction: coupling.direction, suppressed: coupling.suppressed };
}

function serializeContextReference(link: ContextReferenceLink): ContextReferenceLink {
  return { id: link.id, targetComponentId: link.targetComponentId,
    ...(link.targetPath === undefined ? {} : { targetPath: link.targetPath }), targetReferenceId: link.targetReferenceId,
    sourceComponentId: link.sourceComponentId, ...(link.sourcePath === undefined ? {} : { sourcePath: link.sourcePath }),
    source: serializeSubShapeRef(link.source),
    ...(link.plane === undefined ? {} : { plane: {
      targetPartRef: link.plane.targetPartRef, targetPartId: link.plane.targetPartId,
      sourcePartRef: link.plane.sourcePartRef, sourcePartId: link.plane.sourcePartId, pointIds: link.plane.pointIds,
      ...(link.plane.sourceInvalidated === true ? { sourceInvalidated: true } : {}),
    } }) };
}

function serializeJoint(joint: Joint): Joint {
  return {
    id: joint.id,
    name: joint.name,
    kind: joint.kind,
    a: serializeMateTarget(joint.a),
    b: serializeMateTarget(joint.b),
    ...(joint.fixedDatumId === undefined ? {} : { fixedDatumId: joint.fixedDatumId }),
    minValue: joint.minValue === null ? null : serializeExpression(joint.minValue),
    maxValue: joint.maxValue === null ? null : serializeExpression(joint.maxValue),
    suppressed: joint.suppressed,
  };
}

/** 分解・アニメーションのステップ 1 つ(FR-617、FR-618)。中身は `kind` で分岐する。 */
function serializePresentationStep(step: PresentationStep): PresentationStep {
  return {
    id: step.id,
    name: step.name,
    start: step.start,
    end: step.end,
    body:
      step.body.kind === 'explode'
        ? {
            kind: 'explode',
            componentIds: [...step.body.componentIds],
            // 向きは部品の `AxisSpec`(= `RevolveAxis`)を流用する。
            direction: serializeRevolveAxis(step.body.direction),
            distance: serializeExpression(step.body.distance),
          }
        : {
            kind: 'joint',
            jointId: step.body.jointId,
            from: serializeExpression(step.body.from),
            to: serializeExpression(step.body.to),
            ...(step.body.coordinate === undefined ? {} : { coordinate: step.body.coordinate }),
            ...(step.body.referenceAngle === undefined
              ? {}
              : { referenceAngle: step.body.referenceAngle }),
          },
  };
}

/** 部品表の見せ方(FR-611)。集計そのものは保存しない(毎回数え直す)。 */
function serializeBomSettings(bom: BomSettings): BomSettings {
  return {
    columns: [...bom.columns],
    sortBy: bom.sortBy,
    expandSubAssemblies: bom.expandSubAssemblies,
  };
}

/** 3D の寸法記入は対象と表示位置を保存し、値は現在の形から計算する。 */
function serializeAssemblyDimension(dimension: AssemblyDimension): AssemblyDimension {
  const { id, name, kind, leader } = dimension;
  const a = serializeMateTarget(dimension.a);
  return kind === 'radius' ? { id, name, kind, a, leader: [...leader] }
    : { id, name, kind, a, b: serializeMateTarget(dimension.b), leader: [...leader] };
}

function requiredAssemblyDimensionsSchema(dimensions: readonly AssemblyDimension[]): number {
  return dimensions.reduce((version, { kind }) => Math.max(version, assemblyDimensionRequiredSchema(kind)),
    ASSEMBLY_DIMENSIONS_SCHEMA);
}

/** 種類ごとの版と記録の構造を検査する。外れた参照を持つ記入も保存する。 */
function assertAssemblyDimensions(document: AssemblyDocument): void {
  const dimensions = document.assemblyDimensions ?? [];
  if (dimensions.length === 0) return;
  const required = requiredAssemblyDimensionsSchema(dimensions);
  if (document.schemaVersion < required) {
    const field = required === ASSEMBLY_DIMENSIONS_SCHEMA ? 'assemblyDimensions' : 'assemblyAngleRadius';
    throw pcadVersionError(field, document, `Assembly dimensions require schema version ${String(required)}`);
  }
  const ids = new Set(dimensions.map(({ id }) => id));
  if (ids.size !== dimensions.length || dimensions.some((dimension) => dimension.id === ''
    || !ASSEMBLY_DIMENSION_KINDS.includes(dimension.kind)
    || (dimension.kind === 'radius' ? Object.hasOwn(dimension, 'b') : dimension.b === undefined)
    || !dimension.leader.every((value) => Number.isFinite(value)))) {
    throw new Error('Invalid assembly dimension records');
  }
}

/** アセンブリ文書を決まった順で組み立てる。 */
function serializeAssemblyDocumentBody(document: AssemblyDocument): AssemblyDocument {
  assertFrameJointsVersion(document);
  if (document.manualOrthogonalJoints?.length) {
    if (document.schemaVersion < MANUAL_ORTHOGONAL_JOINT_SCHEMA) {
      throw pcadVersionError('manualOrthogonalJoints', document, 'Manual orthogonal joints require schema version 27');
    }
    if (readManualOrthogonalJoints(document.manualOrthogonalJoints, document.components) === null) {
      throw new Error('Invalid manual orthogonal joint records');
    }
  }
  assertAccessorySetsVersion(document);
  assertDriveRecordsVersion(document);
  assertAssemblyDimensions(document);
  if (document.mates.some((mate) => mate.alignmentSign !== undefined && mate.kind === 'coincident' && document.schemaVersion < ORIENTED_PLANE_MATE_SCHEMA_VERSION)) {
    throw pcadVersionError('orientedPlaneMate', document, 'Persisted plane orientation requires document schema 26');
  }
  if (document.schemaVersion < ORIENTED_MATE_SCHEMA_VERSION && document.mates.some((mate) => mate.alignmentSign !== undefined)) {
    throw pcadVersionError('orientedMate', document,
      'The explicit mate orientation requires a newer document schema');
  }
  if (document.jointOccurrenceConnections !== undefined && document.schemaVersion < 21) {
    throw pcadVersionError('jointOccurrence', document,
      'Persisted joint occurrence provenance requires document schema 21');
  }
  if (document.beamAnalysisInputs !== undefined && document.schemaVersion < 20) {
    throw pcadVersionError('beamInputs', document,
      'Persisted beam inputs require document schema 20');
  }
  return {
    ...(document.beamAnalysisInputs === undefined ? {} : {
      beamAnalysisInputs: serializeBeamAnalysisInputs(document.beamAnalysisInputs, document.id, 'assembly'),
    }),
    id: document.id,
    name: document.name,
    schemaVersion: document.schemaVersion,
    ...(document.jointOccurrenceConnections === undefined ? {} : {
      jointOccurrenceConnections: serializeJointOccurrenceConnections(document.jointOccurrenceConnections, document.components),
    }),
    // Bolted-joint edit records. Omitted when empty so files without them keep their exact bytes.
    ...(document.boltedJoints === undefined || document.boltedJoints.length === 0 ? {} : {
      boltedJoints: serializeBoltedJointRecords(document.boltedJoints, document.components),
    }),
    // フレームどうしの接続の記録(E-07)。空の時は書かない(記録を使わないファイルの形を変えない)。
    ...(document.manualOrthogonalJoints?.length ? { manualOrthogonalJoints: document.manualOrthogonalJoints } : {}),
    ...(document.frameJoints === undefined || document.frameJoints.length === 0 ? {} : {
      frameJoints: serializeFrameJointRecords(document.frameJoints),
    }),
    // 付属の組の記録。空の時は書かない(記録を使わないファイルの形を変えない)。
    ...(document.accessorySets === undefined || document.accessorySets.length === 0 ? {} : {
      accessorySets: serializeAccessorySetRecords(document.accessorySets),
    }),
    // ベルト・チェーンの記録(Q-02)。空の時は書かない(記録を使わないファイルの形とバイトを変えない)。
    ...(document.drives === undefined || document.drives.length === 0 ? {} : {
      drives: serializeDriveRecords(document.drives, readMateTarget, serializeMateTarget),
    }),
    // 3D の寸法記入(N-30)。空の時は書かない(記入を使わないファイルの形とバイトを変えない)。
    ...(document.assemblyDimensions === undefined || document.assemblyDimensions.length === 0 ? {} : {
      assemblyDimensions: document.assemblyDimensions.map(serializeAssemblyDimension),
    }),
    components: document.components.map(serializeComponent),
    mates: document.mates.map(serializeMate),
    joints: document.joints.map(serializeJoint),
    ...(!document.jointDatums?.length ? {} : { jointDatums: document.jointDatums }),
    ...(document.mechanismCouplings === undefined ? {} : {
      mechanismCouplings: document.mechanismCouplings.map(serializeMechanismCoupling),
    }),
    ...(document.camCouplings === undefined ? {} : {
      camCouplings: document.camCouplings.map(serializeCamCoupling),
    }),
    ...(document.crossLevelGearCouplings === undefined ? {} : {
      crossLevelGearCouplings: document.crossLevelGearCouplings.map(serializeCrossLevelGearCoupling),
    }),
    ...(document.crossLevelCamCouplings === undefined ? {} : {
      crossLevelCamCouplings: document.crossLevelCamCouplings.map(serializeCrossLevelCamCoupling),
    }),
    ...(document.contextReferences === undefined ? {} : {
      contextReferences: document.contextReferences.map(serializeContextReference),
    }),
    presentation: document.presentation.map(serializePresentationStep),
    parameters: document.parameters.map(serializeParameter),
    bom: serializeBomSettings(document.bom),
    namedViews: serializeNamedViews(document.namedViews),
  };
}

/** 抱き込んだ部品 1 つの素性(要件§8)。欄を 1 つずつ決まった順で書き写す。 */
function serializePartFile(partFile: PcadPartFile): PcadPartFile {
  return {
    ref: partFile.ref,
    fileName: partFile.fileName,
    path: partFile.path,
    contentHash: partFile.contentHash,
    importedAt: partFile.importedAt,
  };
}

export interface WriteAssemblyDocumentOptions {
  /** 保存時刻(ISO 8601)。検査で時刻を固定するための口。既定は今の時刻。 */
  readonly savedAt?: string;
  /**
   * 抱き込んだ部品の素性(要件§8)。**文書そのものは ZIP の別エントリ**なので、
   * ここへ渡すのは「どのファイルから取り込んだか」だけ。渡さなければ空の一覧を書く。
   */
  readonly partFiles?: readonly PcadPartFile[];
  /**
   * 組立から届く部品ごとの、10 巻を超えるらせんから出た立体の表(helixSplitReselect.ts の assemblyHelixSplitIndex)。
   * それを指す名前の無い参照が在れば版 34 で書く(開き直した時に選び直しの印を付けないため)。族の表を読めない部品を指す
   * 名前の無い参照も版 34。渡さなければ印の有無だけで決める(汚れの比べなど、ファイルへ書かない呼び手)。
   */
  readonly helixSplitBodies?: HelixSplitIndex;
}

/**
 * アセンブリ文書を `.pcada` の `document.json` の中身へ書き出す
 * (UTF-8、インデント 2、末尾に改行 1 つ)。同じ文書からは必ず同じ文字列ができる。
 */
export function writeAssemblyDocument(
  document: AssemblyDocument,
  options: WriteAssemblyDocumentOptions = {},
): string {
  const records = document.workerPoses ?? [];
  const feature = document.jointDatums?.length || document.joints.some(({ fixedDatumId }) => fixedDatumId !== undefined);
  const extendedMechanism = document.mechanismCouplings?.some((entry) => entry.kind !== 'gear');
  const extendedMate = document.mates.some((mate) => mate.kind === 'perpendicular' || mate.kind === 'symmetric' || mate.kind === 'width' || mate.limits !== undefined);
  const bodyWeld = document.jointOccurrenceConnections?.some(connection => connection.bodyWeld !== undefined);
  const derivedSchema = feature || extendedMate || extendedMechanism || bodyWeld || records.length > 0
    || CONTENT_SCHEMAS.includes(document.schemaVersion) || usesNestedMateTarget(document) || usesNestedOccurrence(document)
    ? assemblySchemaWithoutWorkerPoses(document) : document.schemaVersion;
  // 形の表し方の欄を保存する規格部品が在る文書だけを版 30 以降で書く(X-15。2026-12-19 の利用者の回答「使ったファイルだけ新形式」)。
  // 置く道が多いので文書の版を置く時に上げず、書く時に中身から決める。ほかの機能の版は下げない(Math.max)。
  // ナット・座金の種類を選んだ締結が在る文書も同じ版 30 以降(P-11。2026-12-22 の利用者の回答「使ったファイルだけ新形式」)。
  // 10 巻を超えるらせんの立体を指す参照・選び直しの印を含む組立だけ版 34 で書く(使ったファイルだけ新形式。指さなくなれば下がる)。
  const optionalFieldSchema = hasRepresentationSource(document) || documentUsesFastenerKinds(document)
    ? Math.max(derivedSchema, DRIVE_RECORDS_SCHEMA) : derivedSchema;
  const baseSchema = helixSplitAssemblySchema(document, optionalFieldSchema, options.helixSplitBodies);
  if (feature && (baseSchema < ASSEMBLY_FEATURE_SCHEMA || invalidJointDatumReference(document) !== null)) {
    throw new Error('Invalid assembly joint datum');
  }
  const baseDocument = baseSchema === document.schemaVersion ? document : { ...document, schemaVersion: baseSchema };
  assertReferenceOriginVersion(baseDocument, baseSchema);
  const serialized = serializeAssemblyDocumentBody(baseDocument);
  const workerPoses = records.length === 0 ? [] : writeWorkerPoses(records, document.components.map(({ id }) => id));
  const schema = workerPoses.length === 0 ? baseSchema : Math.max(baseSchema, WORKER_POSES_SCHEMA);
  const envelope: PcadAssemblyEnvelope = {
    schema,
    ...(workerPoses.length === 0 ? {} : { workerBaseSchemaVersion: baseSchema }),
    kind: PCAD_ASSEMBLY_KIND,
    app: PCAD_APP_NAME,
    savedAt: options.savedAt ?? new Date().toISOString(),
    document: workerPoses.length === 0 ? serialized : { ...serialized, schemaVersion: schema, workerPoses },
    partFiles: (options.partFiles ?? []).map(serializePartFile),
  };
  return `${JSON.stringify(envelope, null, 2)}\n`;
}

// ---------------------------------------------------------------------------
// 読み込み
// ---------------------------------------------------------------------------

/**
 * 四元数の 4 数を読む。**長さ 4・4 つとも有限の数**でなければ断る。
 *
 * 有限性まで見るのは、壊れたファイルの `NaN` / `Infinity` を通すと、そこから作った
 * 回転行列が丸ごと `NaN` になり、**画面から部品が消えた**ようにしか見えなくなるためである
 * (JSON に `NaN` は書けないので、壊れたファイルでは `null` や `1e999` として現れる)。
 */
function readRotation(
  source: Record<string, unknown>,
  key: string,
  parentPath: string,
): Checked<readonly [number, number, number, number]> {
  const found = readValue(source, key, parentPath);
  if (!found.ok) {
    return found;
  }
  const path = joinPath(parentPath, key);
  if (!isUnknownArray(found.value) || found.value.length !== 4) {
    return fieldProblem(path, 'type');
  }
  const [x, y, z, w] = found.value;
  if (!isFiniteNumber(x) || !isFiniteNumber(y) || !isFiniteNumber(z) || !isFiniteNumber(w)) {
    return fieldProblem(path, 'type');
  }
  return { ok: true, value: [x, y, z, w] };
}

/** 有限の数か。`Number.isFinite` は `NaN` も `Infinity` も偽にする。 */
/** 位置の 3 数(式のまま)。長さ 3 でなければ断る。 */
function readPosition(
  source: Record<string, unknown>,
  key: string,
  parentPath: string,
): Checked<readonly [ExpressionValueJson, ExpressionValueJson, ExpressionValueJson]> {
  const array = readArray(source, key, parentPath);
  if (!array.ok) {
    return array;
  }
  const path = joinPath(parentPath, key);
  if (array.value.length !== 3) {
    return fieldProblem(path, 'type');
  }
  const x = readExpressionItem(array.value[0], indexPath(path, 0));
  if (!x.ok) {
    return x;
  }
  const y = readExpressionItem(array.value[1], indexPath(path, 1));
  if (!y.ok) {
    return y;
  }
  const z = readExpressionItem(array.value[2], indexPath(path, 2));
  if (!z.ok) {
    return z;
  }
  return { ok: true, value: [x.value, y.value, z.value] };
}

function readPlacement(
  source: Record<string, unknown>,
  key: string,
  parentPath: string,
): Checked<Placement> {
  const record = readRecord(source, key, parentPath);
  if (!record.ok) {
    return record;
  }
  const path = joinPath(parentPath, key);
  const position = readPosition(record.value, 'position', path);
  if (!position.ok) {
    return position;
  }
  const rotation = readRotation(record.value, 'rotation', path);
  if (!rotation.ok) {
    return rotation;
  }
  return { ok: true, value: { position: position.value, rotation: rotation.value } };
}

/** 部分組立の中の部品への固定。欄が無ければ undefined。 */
function readAttachedTo(source: Record<string, unknown>, parentPath: string): Checked<AssemblyComponent['attachedTo']> {
  if (!Object.hasOwn(source, 'attachedTo')) return { ok: true, value: undefined };
  const record = readRecord(source, 'attachedTo', parentPath);
  if (!record.ok) return record;
  const path = joinPath(parentPath, 'attachedTo');
  const occurrence = readOccurrencePath(record.value, 'path', path);
  if (!occurrence.ok) return occurrence;
  // 1 つだけの道は根の部品なので、部分組立の中を指さない。
  if (occurrence.value.length < 2) return fieldProblem(joinPath(path, 'path'), 'type');
  const placement = readPlacement(record.value, 'placement', path);
  return placement.ok ? { ok: true, value: { path: occurrence.value, placement: placement.value } } : placement;
}

function readMateTarget(
  source: Record<string, unknown>,
  key: string,
  parentPath: string,
): Checked<MateTarget> {
  const record = readRecord(source, key, parentPath);
  if (!record.ok) {
    return record;
  }
  const path = joinPath(parentPath, key);
  const kind = readLiteral(record.value, 'kind', path, MATE_TARGET_KINDS);
  if (!kind.ok) {
    return kind;
  }
  const componentId = readString(record.value, 'componentId', path);
  if (!componentId.ok) {
    return componentId;
  }
  if (kind.value === 'origin') {
    if (Object.hasOwn(record.value, 'path')) return fieldProblem(joinPath(path, 'path'), 'type');
    const element = readLiteral(record.value, 'element', path, ORIGIN_ELEMENTS);
    if (!element.ok) {
      return element;
    }
    return {
      ok: true,
      value: { kind: 'origin', componentId: componentId.value, element: element.value },
    };
  }
  const nested = Object.hasOwn(record.value, 'path') ? readOccurrencePath(record.value, 'path', path) : undefined;
  if (nested !== undefined && !nested.ok) return nested;
  const found = readValue(record.value, 'ref', path);
  if (!found.ok) {
    return found;
  }
  const ref = readSubShapeRef(found.value, joinPath(path, 'ref'));
  if (!ref.ok) {
    return ref;
  }
  return {
    ok: true,
    value: { kind: 'subShape', componentId: componentId.value, ...(nested === undefined ? {} : { path: nested.value }), ref: ref.value },
  };
}

/**
 * 置いた部品 1 つ。**外観と材質は省略できる**ので、欄が無いことは不備にしない。
 *
 * 外観に知らないプリセット・柄が入っていたとき(`readAppearanceSpec` が `null` を返す)は、
 * **その部品の色分けだけを落として読み進める**(部品の外観の前方互換と同じ扱い。
 * 部品の位置は色より大事で、色が読めないだけでファイルごと開けなくしない)。
 */
function readComponent(value: unknown, path: string): Checked<AssemblyComponent> {
  const record = checkRecord(value, path);
  if (!record.ok) {
    return record;
  }
  const id = readString(record.value, 'id', path);
  if (!id.ok) {
    return id;
  }
  const name = readString(record.value, 'name', path);
  if (!name.ok) {
    return name;
  }
  const source = readComponentSource(record.value, 'source', path);
  if (!source.ok) {
    return source;
  }
  const placement = readPlacement(record.value, 'placement', path);
  if (!placement.ok) {
    return placement;
  }
  const fixed = readBoolean(record.value, 'fixed', path);
  if (!fixed.ok) {
    return fixed;
  }
  const visible = readBoolean(record.value, 'visible', path);
  if (!visible.ok) {
    return visible;
  }
  const suppressed = readBoolean(record.value, 'suppressed', path);
  if (!suppressed.ok) {
    return suppressed;
  }
  const appearance = readOptionalAppearance(record.value, path);
  if (!appearance.ok) {
    return appearance;
  }
  const materialId = readOptionalString(record.value, 'materialId', path);
  if (!materialId.ok) {
    return materialId;
  }
  const rigidGroupId = readOptionalString(record.value, 'rigidGroupId', path);
  if (!rigidGroupId.ok) {
    return rigidGroupId;
  }
  const attachedTo = readAttachedTo(record.value, path);
  if (!attachedTo.ok) return attachedTo;
  return {
    ok: true,
    value: {
      id: id.value,
      // 前の呼びで始まる名前は今の呼びに直す(利用者が付けた名前は変えない)。
      name: currentCatalogItemName(name.value, source.value),
      source: source.value,
      placement: placement.value,
      fixed: fixed.value,
      visible: visible.value,
      suppressed: suppressed.value,
      ...(appearance.value === null ? {} : { appearance: appearance.value }),
      ...(materialId.value === null ? {} : { materialId: materialId.value }),
      ...(rigidGroupId.value === null || rigidGroupId.value === '' ? {} : { rigidGroupId: rigidGroupId.value }),
      ...(attachedTo.value === undefined ? {} : { attachedTo: attachedTo.value }),
    },
  };
}

/** 省略できる外観。欄が無ければ `null`(=持たない)。 */
function readOptionalAppearance(
  record: Record<string, unknown>,
  path: string,
): Checked<AppearanceSpec | null> {
  if (!('appearance' in record)) {
    return { ok: true, value: null };
  }
  return readAppearanceSpec(record, 'appearance', path);
}

/** 省略できる文字列の欄。無ければ `null`、あれば文字列であることを確かめる。 */
function readOptionalString(
  record: Record<string, unknown>,
  key: string,
  path: string,
): Checked<string | null> {
  if (!(key in record)) {
    return { ok: true, value: null };
  }
  return readString(record, key, path);
}

/** 省略できる式の欄(合致の距離・角度)。無ければ `null`。 */
function readOptionalExpression(
  record: Record<string, unknown>,
  key: string,
  path: string,
): Checked<ExpressionValueJson | null> {
  if (!(key in record)) {
    return { ok: true, value: null };
  }
  return readExpression(record, key, path);
}

/** `null` を取り得る式の欄(ジョイントの可動範囲)。**欄そのものは必ず要る。** */
function readNullableExpression(
  record: Record<string, unknown>,
  key: string,
  path: string,
): Checked<ExpressionValueJson | null> {
  const found = readValue(record, key, path);
  if (!found.ok) {
    return found;
  }
  if (found.value === null) {
    return { ok: true, value: null };
  }
  return readExpression(record, key, path);
}

function readMate(value: unknown, path: string): Checked<Mate> {
  const record = checkRecord(value, path);
  if (!record.ok) {
    return record;
  }
  const id = readString(record.value, 'id', path);
  if (!id.ok) {
    return id;
  }
  const name = readString(record.value, 'name', path);
  if (!name.ok) {
    return name;
  }
  const kind = readLiteral(record.value, 'kind', path, MATE_KINDS);
  if (!kind.ok) {
    return kind;
  }
  const a = readMateTarget(record.value, 'a', path);
  if (!a.ok) {
    return a;
  }
  const b = readMateTarget(record.value, 'b', path);
  if (!b.ok) {
    return b;
  }
  const oppositeA = Object.hasOwn(record.value, 'oppositeA') ? readMateTarget(record.value, 'oppositeA', path) : undefined;
  if (oppositeA?.ok === false) return oppositeA;
  const oppositeB = Object.hasOwn(record.value, 'oppositeB') ? readMateTarget(record.value, 'oppositeB', path) : undefined;
  if (oppositeB?.ok === false) return oppositeB;
  if ((kind.value === 'width' ? !sameMateTargetOccurrence(oppositeA?.value, a.value) : oppositeA !== undefined)
    || (kind.value === 'width' || kind.value === 'symmetric'
      ? !sameMateTargetOccurrence(oppositeB?.value, b.value) : oppositeB !== undefined))
    return fieldProblem(joinPath(path, 'oppositeB'), 'type');
  const mateValue = readOptionalExpression(record.value, 'value', path);
  if (!mateValue.ok) {
    return mateValue;
  }
  const limits = record.value['limits'];
  const minimum = isRecord(limits) ? readOptionalExpression(limits, 'min', joinPath(path, 'limits')) : undefined;
  const maximum = isRecord(limits) ? readOptionalExpression(limits, 'max', joinPath(path, 'limits')) : undefined;
  if (minimum?.ok === false) return minimum;
  if (maximum?.ok === false) return maximum;
  if (limits !== undefined && ((kind.value !== 'distance' && kind.value !== 'angle') || mateValue.value !== null
    || (minimum?.value == null && maximum?.value == null))) return fieldProblem(joinPath(path, 'limits'), 'type');
  const alignmentSign = record.value['alignmentSign'];
  if (alignmentSign !== undefined
    && ((kind.value !== 'concentric' && !(kind.value === 'coincident' && isPlaneTarget(a.value) && isPlaneTarget(b.value))) || (alignmentSign !== 1 && alignmentSign !== -1))) {
    return fieldProblem(joinPath(path, 'alignmentSign'), 'type');
  }
  const flipped = readBoolean(record.value, 'flipped', path);
  if (!flipped.ok) {
    return flipped;
  }
  const suppressed = readBoolean(record.value, 'suppressed', path);
  if (!suppressed.ok) {
    return suppressed;
  }
  return {
    ok: true,
    value: {
      id: id.value,
      name: name.value,
      kind: kind.value,
      a: a.value,
      b: b.value,
      ...(oppositeA === undefined ? {} : { oppositeA: oppositeA.value }),
      ...(oppositeB === undefined ? {} : { oppositeB: oppositeB.value }),
      ...(mateValue.value === null ? {} : { value: mateValue.value }),
      ...(limits === undefined ? {} : { limits: {
        ...(minimum?.value == null ? {} : { min: minimum.value }),
        ...(maximum?.value == null ? {} : { max: maximum.value }),
      } }),
      flipped: flipped.value,
      ...(alignmentSign === undefined ? {} : { alignmentSign }),
      suppressed: suppressed.value,
    },
  };
}

function readOccurrenceId(value: unknown, path: string): Checked<string> {
  return typeof value === 'string' && value.length > 0 ? { ok: true, value } : fieldProblem(path, 'type');
}

function readCrossLevelGearCoupling(value: unknown, path: string): Checked<CrossLevelGearCouplingDefinition> {
  const record = checkRecord(value, path);
  if (!record.ok) return record;
  const id = readString(record.value, 'id', path);
  if (!id.ok) return id;
  const kind = readLiteral(record.value, 'kind', path, CROSS_LEVEL_GEAR_KINDS);
  if (!kind.ok) return kind;
  const parentJointId = readString(record.value, 'parentJointId', path);
  if (!parentJointId.ok) return parentJointId;
  const childPath = readList(record.value, 'childPath', path, readOccurrenceId);
  if (!childPath.ok) return childPath;
  const childJointId = readString(record.value, 'childJointId', path);
  if (!childJointId.ok) return childJointId;
  const ratio = readExpression(record.value, 'ratio', path);
  if (!ratio.ok) return ratio;
  const phaseDeg = readExpression(record.value, 'phaseDeg', path);
  if (!phaseDeg.ok) return phaseDeg;
  const suppressed = readBoolean(record.value, 'suppressed', path);
  if (!suppressed.ok) return suppressed;
  return { ok: true, value: { id: id.value, kind: kind.value, parentJointId: parentJointId.value, childPath: childPath.value,
    childJointId: childJointId.value, ratio: ratio.value, phaseDeg: phaseDeg.value, suppressed: suppressed.value } };
}

function readCrossLevelCamCoupling(value: unknown, path: string): Checked<CrossLevelCamCouplingDefinition> {
  const record = checkRecord(value, path);
  if (!record.ok) return record;
  const id = readString(record.value, 'id', path);
  if (!id.ok) return id;
  const kind = readLiteral(record.value, 'kind', path, CROSS_LEVEL_CAM_KINDS);
  if (!kind.ok) return kind;
  const camJointId = readString(record.value, 'camJointId', path);
  if (!camJointId.ok) return camJointId;
  const childPath = readList(record.value, 'childPath', path, readOccurrenceId);
  if (!childPath.ok) return childPath;
  const childJointId = readString(record.value, 'childJointId', path);
  if (!childJointId.ok) return childJointId;
  const discRadiusMm = readExpression(record.value, 'discRadiusMm', path);
  if (!discRadiusMm.ok) return discRadiusMm;
  const eccentricityMm = readExpression(record.value, 'eccentricityMm', path);
  if (!eccentricityMm.ok) return eccentricityMm;
  const rollerRadiusMm = readExpression(record.value, 'rollerRadiusMm', path);
  if (!rollerRadiusMm.ok) return rollerRadiusMm;
  const phaseDeg = readExpression(record.value, 'phaseDeg', path);
  if (!phaseDeg.ok) return phaseDeg;
  const offsetMm = readExpression(record.value, 'offsetMm', path);
  if (!offsetMm.ok) return offsetMm;
  // The direction is the sign of the authored law: exactly +1 or -1, never another number.
  const directionValue = readNumber(record.value, 'direction', path);
  if (!directionValue.ok) return directionValue;
  const direction = directionValue.value === 1 ? 1 : directionValue.value === -1 ? -1 : null;
  if (direction === null) return fieldProblem(joinPath(path, 'direction'), 'type');
  const suppressed = readBoolean(record.value, 'suppressed', path);
  if (!suppressed.ok) return suppressed;
  return { ok: true, value: { id: id.value, kind: kind.value, camJointId: camJointId.value, childPath: childPath.value,
    childJointId: childJointId.value, discRadiusMm: discRadiusMm.value, eccentricityMm: eccentricityMm.value,
    rollerRadiusMm: rollerRadiusMm.value, phaseDeg: phaseDeg.value, offsetMm: offsetMm.value, direction,
    suppressed: suppressed.value } };
}

function readMechanismCoupling(value: unknown, path: string): Checked<MechanismCoupling> {
  const record = checkRecord(value, path);
  if (!record.ok) return record;
  const id = readString(record.value, 'id', path);
  if (!id.ok) return id;
  const kind = readLiteral(record.value, 'kind', path, MECHANISM_COUPLING_KINDS);
  if (!kind.ok) return kind;
  const jointAId = readString(record.value, 'jointAId', path);
  if (!jointAId.ok) return jointAId;
  const jointBId = readString(record.value, 'jointBId', path);
  if (!jointBId.ok) return jointBId;
  const referenceAngleA = readNumber(record.value, 'referenceAngleA', path);
  if (!referenceAngleA.ok) return referenceAngleA;
  const suppressed = readBoolean(record.value, 'suppressed', path);
  if (!suppressed.ok) return suppressed;
  const common = { id: id.value, jointAId: jointAId.value, jointBId: jointBId.value,
    referenceAngleA: referenceAngleA.value, suppressed: suppressed.value };
  if (kind.value !== 'gear') {
    const pitchOrRadiusMm = readExpression(record.value, 'pitchOrRadiusMm', path);
    if (!pitchOrRadiusMm.ok) return pitchOrRadiusMm;
    const offsetMm = readExpression(record.value, 'offsetMm', path);
    if (!offsetMm.ok) return offsetMm;
    const direction = record.value['direction'];
    if (direction !== 1 && direction !== -1) return fieldProblem(joinPath(path, 'direction'), 'type');
    return { ok: true, value: { ...common, kind: kind.value, pitchOrRadiusMm: pitchOrRadiusMm.value, offsetMm: offsetMm.value, direction } };
  }
  const ratio = readExpression(record.value, 'ratio', path);
  if (!ratio.ok) return ratio;
  const phaseDeg = readExpression(record.value, 'phaseDeg', path);
  if (!phaseDeg.ok) return phaseDeg;
  return { ok: true, value: { ...common, kind: kind.value, ratio: ratio.value, phaseDeg: phaseDeg.value } };
}

const CAM_COUPLING_KINDS = ['cam'] as const;

function readCamCoupling(value: unknown, path: string): Checked<MechanismCamCoupling> {
  const record = checkRecord(value, path);
  if (!record.ok) return record;
  const id = readString(record.value, 'id', path);
  if (!id.ok) return id;
  const kind = readLiteral(record.value, 'kind', path, CAM_COUPLING_KINDS);
  if (!kind.ok) return kind;
  const camJointId = readString(record.value, 'camJointId', path);
  if (!camJointId.ok) return camJointId;
  const followerJointId = readString(record.value, 'followerJointId', path);
  if (!followerJointId.ok) return followerJointId;
  const discRadiusMm = readExpression(record.value, 'discRadiusMm', path);
  if (!discRadiusMm.ok) return discRadiusMm;
  const eccentricityMm = readExpression(record.value, 'eccentricityMm', path);
  if (!eccentricityMm.ok) return eccentricityMm;
  const rollerRadiusMm = readExpression(record.value, 'rollerRadiusMm', path);
  if (!rollerRadiusMm.ok) return rollerRadiusMm;
  const phaseDeg = readExpression(record.value, 'phaseDeg', path);
  if (!phaseDeg.ok) return phaseDeg;
  const referenceAngleCam = readNumber(record.value, 'referenceAngleCam', path);
  if (!referenceAngleCam.ok) return referenceAngleCam;
  const suppressed = readBoolean(record.value, 'suppressed', path);
  if (!suppressed.ok) return suppressed;
  return { ok: true, value: { id: id.value, kind: kind.value, camJointId: camJointId.value,
    followerJointId: followerJointId.value, discRadiusMm: discRadiusMm.value, eccentricityMm: eccentricityMm.value,
    rollerRadiusMm: rollerRadiusMm.value, phaseDeg: phaseDeg.value, referenceAngleCam: referenceAngleCam.value,
    suppressed: suppressed.value } };
}

function readJointDatum(value: unknown, path: string): Checked<AssemblyJointDatum> {
  const record = checkRecord(value, path);
  if (!record.ok) return record;
  const id = readString(record.value, 'id', path);
  if (!id.ok) return id;
  const origin = readVec3(record.value, 'origin', path);
  const axis = readVec3(record.value, 'axis', path);
  const tangent = readVec3(record.value, 'tangent', path);
  if (!origin.ok) return origin;
  if (!axis.ok) return axis;
  if (!tangent.ok) return tangent;
  return { ok: true, value: { id: id.value, origin: origin.value, axis: axis.value, tangent: tangent.value } };
}

function readJoint(value: unknown, path: string): Checked<Joint> {
  const record = checkRecord(value, path);
  if (!record.ok) {
    return record;
  }
  const id = readString(record.value, 'id', path);
  if (!id.ok) {
    return id;
  }
  const name = readString(record.value, 'name', path);
  if (!name.ok) {
    return name;
  }
  const kind = readLiteral(record.value, 'kind', path, JOINT_KINDS);
  if (!kind.ok) {
    return kind;
  }
  const a = readMateTarget(record.value, 'a', path);
  if (!a.ok) {
    return a;
  }
  const b = readMateTarget(record.value, 'b', path);
  if (!b.ok) {
    return b;
  }
  const fixedDatum = Object.hasOwn(record.value, 'fixedDatumId') ? readString(record.value, 'fixedDatumId', path) : undefined;
  if (fixedDatum !== undefined && !fixedDatum.ok) return fixedDatum;
  const minValue = readNullableExpression(record.value, 'minValue', path);
  if (!minValue.ok) {
    return minValue;
  }
  const maxValue = readNullableExpression(record.value, 'maxValue', path);
  if (!maxValue.ok) {
    return maxValue;
  }
  const suppressed = readBoolean(record.value, 'suppressed', path);
  if (!suppressed.ok) {
    return suppressed;
  }
  return {
    ok: true,
    value: {
      id: id.value,
      name: name.value,
      kind: kind.value,
      a: a.value,
      b: b.value,
      ...(fixedDatum === undefined ? {} : { fixedDatumId: fixedDatum.value }),
      minValue: minValue.value,
      maxValue: maxValue.value,
      suppressed: suppressed.value,
    },
  };
}

function readPresentationBody(
  source: Record<string, unknown>,
  key: string,
  parentPath: string,
): Checked<PresentationStep['body']> {
  const record = readRecord(source, key, parentPath);
  if (!record.ok) {
    return record;
  }
  const path = joinPath(parentPath, key);
  const kind = readLiteral(record.value, 'kind', path, PRESENTATION_BODY_KINDS);
  if (!kind.ok) {
    return kind;
  }
  if (kind.value === 'explode') {
    const componentIds = readList(record.value, 'componentIds', path, readStringItem);
    if (!componentIds.ok) {
      return componentIds;
    }
    // 分解の向きは部品の `AxisSpec`(= `RevolveAxis`)を流用するので、
    // 読み手も回転軸のものをそのまま使う(同じ書式を 2 か所に書かない)。
    const direction: Checked<AxisSpec> = readRevolveAxis(record.value, 'direction', path);
    if (!direction.ok) {
      return direction;
    }
    const distance = readExpression(record.value, 'distance', path);
    if (!distance.ok) {
      return distance;
    }
    return {
      ok: true,
      value: {
        kind: 'explode',
        componentIds: componentIds.value,
        direction: direction.value,
        distance: distance.value,
      },
    };
  }
  const jointId = readString(record.value, 'jointId', path);
  if (!jointId.ok) {
    return jointId;
  }
  const from = readExpression(record.value, 'from', path);
  if (!from.ok) {
    return from;
  }
  const to = readExpression(record.value, 'to', path);
  if (!to.ok) {
    return to;
  }
  let coordinate: 'angle' | 'translation' | undefined;
  if (Object.hasOwn(record.value, 'coordinate')) {
    const checked = readLiteral(record.value, 'coordinate', path, ['angle', 'translation'] as const);
    if (!checked.ok) return checked;
    coordinate = checked.value;
  }
  let referenceAngle: number | undefined;
  if (Object.hasOwn(record.value, 'referenceAngle')) {
    const checked = readNumber(record.value, 'referenceAngle', path);
    if (!checked.ok) return checked;
    referenceAngle = checked.value;
  }
  return {
    ok: true,
    value: {
      kind: 'joint',
      jointId: jointId.value,
      from: from.value,
      to: to.value,
      ...(coordinate === undefined ? {} : { coordinate }),
      ...(referenceAngle === undefined ? {} : { referenceAngle }),
    },
  };
}

/** 文字列の並び(部品 id の一覧)の 1 件。`readList` へ渡す値用の読み手。 */
function readStringItem(value: unknown, path: string): Checked<string> {
  if (typeof value !== 'string') {
    return fieldProblem(path, 'type');
  }
  return { ok: true, value };
}

function readPresentationStep(value: unknown, path: string): Checked<PresentationStep> {
  const record = checkRecord(value, path);
  if (!record.ok) {
    return record;
  }
  const id = readString(record.value, 'id', path);
  if (!id.ok) {
    return id;
  }
  const name = readString(record.value, 'name', path);
  if (!name.ok) {
    return name;
  }
  const start = readNumber(record.value, 'start', path);
  if (!start.ok) {
    return start;
  }
  const end = readNumber(record.value, 'end', path);
  if (!end.ok) {
    return end;
  }
  if (!Number.isFinite(start.value) || !Number.isFinite(end.value)
    || start.value < 0 || end.value > 1 || start.value >= end.value) {
    return fieldProblem(joinPath(path, 'start'), 'type');
  }
  const body = readPresentationBody(record.value, 'body', path);
  if (!body.ok) {
    return body;
  }
  return {
    ok: true,
    value: {
      id: id.value,
      name: name.value,
      start: start.value,
      end: end.value,
      body: body.value,
    },
  };
}

/**
 * 部品表の列(FR-611)。`BOM_COLUMN_IDS`(model が正本)に無い名前は断る。
 * `readLiteral` は欄用なので、配列の要素にはこの値用の読み手を使う
 * (`readVec3Item` / `readVec3` と同じ、値用と欄用の組)。
 */
function readBomColumn(value: unknown, path: string): Checked<BomColumnId> {
  for (const candidate of BOM_COLUMN_IDS) {
    if (candidate === value) {
      return { ok: true, value: candidate };
    }
  }
  return fieldProblem(path, 'type');
}

function readBomSettings(
  source: Record<string, unknown>,
  key: string,
  parentPath: string,
): Checked<BomSettings> {
  const record = readRecord(source, key, parentPath);
  if (!record.ok) {
    return record;
  }
  const path = joinPath(parentPath, key);
  const columns = readList(record.value, 'columns', path, readBomColumn);
  if (!columns.ok) {
    return columns;
  }
  const sortBy: Checked<BomSortKey> = readLiteral(record.value, 'sortBy', path, BOM_SORT_KEYS);
  if (!sortBy.ok) {
    return sortBy;
  }
  const expandSubAssemblies = readBoolean(record.value, 'expandSubAssemblies', path);
  if (!expandSubAssemblies.ok) {
    return expandSubAssemblies;
  }
  return {
    ok: true,
    value: {
      columns: columns.value,
      sortBy: sortBy.value,
      expandSubAssemblies: expandSubAssemblies.value,
    },
  };
}

/** 読む時に外した結び付け。先の配置と、作図面か基準点を、画面が名で知らせるための値。 */
export interface DetachedPlaneLink {
  /** 先の配置の名。配置が無ければ null。 */
  readonly componentName: string | null;
  readonly targetReferenceId: string;
  /** 作図面の結び付けが作られた部品の文書の id。基準点の結び付けには無い。 */
  readonly targetPartId?: string;
  /** 先が部分組立の中の部品の時だけ在る、部分組立の文書の参照と、その文書からの id の列。中の部品の名を引く。 */
  readonly targetOccurrence?: { readonly assemblyRef: string; readonly path: readonly string[] };
  /** 名を引く部品の参照。先の配置の今の部品、作図面の結び付けに残っていた部品の順(在る物だけ)。 */
  readonly partRefs: readonly string[];
}

function detachedContextLink(document: AssemblyDocument, link: ContextReferenceLink): DetachedPlaneLink {
  const component = document.components.find(candidate => candidate.id === link.targetComponentId);
  const current = component?.source.kind === 'part' ? [component.source.partRef] : [];
  const occurrence = link.targetPath === undefined || component?.source.kind !== 'subAssembly' ? {}
    : { targetOccurrence: { assemblyRef: component.source.assemblyRef, path: link.targetPath } };
  return { componentName: component?.name ?? null, targetReferenceId: link.targetReferenceId, ...occurrence,
    ...(link.plane === undefined ? { partRefs: current }
      : { targetPartId: link.plane.targetPartId, partRefs: [...current, link.plane.targetPartRef] }) };
}

/**
 * 文脈の参照を確かめる。前の版が残した壊れた結び付け(相手が無い・先の重なり・循環など)は、それだけを外す。外す物は編集の後に
 * 外す物と同じ関数が決める。基準点と作図面は部品の中に在り、位置は残る。id が空の結び付けは null(ファイルを断る)。
 */
function checkContextReferences(document: AssemblyDocument):
  { readonly document: AssemblyDocument; readonly detached: readonly DetachedPlaneLink[] } | null {
  const links = document.contextReferences ?? [];
  if (links.some(link => link.id.length === 0)) return null;
  const kept = openableContextLinks(document), open = new Set(kept);
  return kept.length === links.length ? { document, detached: [] }
    : { document: { ...document, contextReferences: kept },
      detached: links.filter(link => !open.has(link)).map(link => detachedContextLink(document, link)) };
}

function readContextPlane(value: unknown, path: string): Checked<ContextPlaneBinding> {
  const record = checkRecord(value, path);
  if (!record.ok) return record;
  const targetPartRef = readString(record.value, 'targetPartRef', path);
  if (!targetPartRef.ok) return targetPartRef;
  const targetPartId = readString(record.value, 'targetPartId', path);
  if (!targetPartId.ok) return targetPartId;
  const sourcePartRef = readString(record.value, 'sourcePartRef', path);
  if (!sourcePartRef.ok) return sourcePartRef;
  const sourcePartId = readString(record.value, 'sourcePartId', path);
  if (!sourcePartId.ok) return sourcePartId;
  const invalidated = record.value['sourceInvalidated'];
  if (invalidated !== undefined && invalidated !== true) return fieldProblem(joinPath(path, 'sourceInvalidated'), 'type');
  const ids = record.value['pointIds'];
  if (!isUnknownArray(ids) || ids.length !== 3) return fieldProblem(joinPath(path, 'pointIds'), 'type');
  const [origin, u, v] = ids;
  if (typeof origin !== 'string' || typeof u !== 'string' || typeof v !== 'string'
    || [targetPartRef.value, targetPartId.value, sourcePartRef.value, sourcePartId.value, origin, u, v]
      .some(id => id.length === 0)) return fieldProblem(path, 'type');
  return { ok: true, value: { targetPartRef: targetPartRef.value, targetPartId: targetPartId.value,
    sourcePartRef: sourcePartRef.value, sourcePartId: sourcePartId.value, pointIds: [origin, u, v],
    ...(invalidated === true ? { sourceInvalidated: true } : {}) } };
}

function readContextReference(value: unknown, path: string): Checked<ContextReferenceLink> {
  const record = checkRecord(value, path);
  if (!record.ok) return record;
  const id = readString(record.value, 'id', path);
  if (!id.ok) return id;
  const targetComponentId = readString(record.value, 'targetComponentId', path);
  if (!targetComponentId.ok) return targetComponentId;
  const targetPath = Object.hasOwn(record.value, 'targetPath') ? readOccurrencePath(record.value, 'targetPath', path) : undefined;
  if (targetPath !== undefined && !targetPath.ok) return targetPath;
  const targetReferenceId = readString(record.value, 'targetReferenceId', path);
  if (!targetReferenceId.ok) return targetReferenceId;
  const sourceComponentId = readString(record.value, 'sourceComponentId', path);
  if (!sourceComponentId.ok) return sourceComponentId;
  const sourcePath = Object.hasOwn(record.value, 'sourcePath') ? readOccurrencePath(record.value, 'sourcePath', path) : undefined;
  if (sourcePath !== undefined && !sourcePath.ok) return sourcePath;
  const found = readValue(record.value, 'source', path);
  if (!found.ok) return found;
  const source = readSubShapeRef(found.value, joinPath(path, 'source'));
  if (!source.ok) return source;
  const plane = record.value['plane'] === undefined ? null
    : readContextPlane(record.value['plane'], joinPath(path, 'plane'));
  if (plane !== null && !plane.ok) return plane;
  if (plane === null && (targetPath !== undefined || sourcePath !== undefined)) return fieldProblem(joinPath(path, 'plane'), 'missing');
  if (plane !== null && (source.value.origin?.shapeKind !== 'face' || source.value.fingerprint.kind !== 'face'
    || source.value.fingerprint.surfaceKind !== 'plane')) return fieldProblem(joinPath(path, 'source'), 'type');
  return { ok: true, value: { id: id.value, targetComponentId: targetComponentId.value,
    ...(targetPath === undefined ? {} : { targetPath: targetPath.value }),
    targetReferenceId: targetReferenceId.value, sourceComponentId: sourceComponentId.value,
    ...(sourcePath === undefined ? {} : { sourcePath: sourcePath.value }), source: source.value,
    ...(plane === null ? {} : { plane: plane.value }) } };
}

/** 記入の札の置き場所(3 つとも有限の数)。 */
function readLeader(source: Record<string, unknown>, key: string, parentPath: string): Checked<readonly [number, number, number]> {
  const found = readValue(source, key, parentPath);
  if (!found.ok) return found;
  const path = joinPath(parentPath, key);
  if (!isUnknownArray(found.value) || found.value.length !== 3) return fieldProblem(path, 'type');
  const [x, y, z] = found.value;
  if (!isFiniteNumber(x) || !isFiniteNumber(y) || !isFiniteNumber(z)) return fieldProblem(path, 'type');
  return { ok: true, value: [x, y, z] };
}

/** 3D の寸法記入 1 つ(N-30)。指す部品が文書に無くても読む(外れた記入として残し、画面が外れた事を示す)。 */
function readAssemblyDimension(value: unknown, path: string): Checked<AssemblyDimension> {
  const record = checkRecord(value, path);
  if (!record.ok) return record;
  const id = readString(record.value, 'id', path);
  if (!id.ok) return id;
  if (id.value === '') return fieldProblem(joinPath(path, 'id'), 'type');
  const name = readString(record.value, 'name', path);
  if (!name.ok) return name;
  const kind = readLiteral(record.value, 'kind', path, ASSEMBLY_DIMENSION_KINDS);
  if (!kind.ok) return kind;
  const a = readMateTarget(record.value, 'a', path);
  if (!a.ok) return a;
  const leader = readLeader(record.value, 'leader', path);
  if (!leader.ok) return leader;
  const base = { id: id.value, name: name.value, a: a.value, leader: leader.value };
  if (kind.value === 'radius') {
    return Object.hasOwn(record.value, 'b') ? fieldProblem(joinPath(path, 'b'), 'type')
      : { ok: true, value: { ...base, kind: kind.value } };
  }
  const b = readMateTarget(record.value, 'b', path);
  return b.ok ? { ok: true, value: { ...base, kind: kind.value, b: b.value } } : b;
}

/** 記入の一覧。欄が無ければ undefined、id が重なる時は断る。 */
function readAssemblyDimensions(source: Record<string, unknown>, path: string): Checked<readonly AssemblyDimension[]> | undefined {
  if (!Object.hasOwn(source, 'assemblyDimensions')) return undefined;
  const fieldPath = joinPath(path, 'assemblyDimensions');
  const list = readList(source, 'assemblyDimensions', path, readAssemblyDimension);
  if (!list.ok) return list;
  return findDuplicateId(list.value.map(({ id }) => id)) === null ? list : fieldProblem(fieldPath, 'type');
}

/** 版 35 に満たない文書で、部分組立の中の部品を指す相手を持つ欄(無ければ null)。 */
function unversionedNestedTargetField(schemaVersion: number, mates: readonly Mate[],
  assemblyDimensions: readonly AssemblyDimension[] | undefined): 'mates' | 'assemblyDimensions' | null {
  if (schemaVersion >= NESTED_MATE_TARGET_SCHEMA || !usesNestedMateTarget({ mates, assemblyDimensions })) return null;
  return usesNestedMateTarget({ mates }) ? 'mates' : 'assemblyDimensions';
}

/** 版 36 に満たない文書で、合致・寸法のほかに部分組立の中の部品を指す最初の欄の道(無ければ null)。 */
function unversionedNestedOccurrenceField(document: AssemblyDocument): string | null {
  if (document.schemaVersion >= NESTED_OCCURRENCE_SCHEMA || !usesNestedOccurrence(document)) return null;
  const nested = (target: MateTarget): boolean => target.kind === 'subShape' && target.path !== undefined;
  const fields = [
    ...document.joints.flatMap((joint, index) => (['a', 'b'] as const).filter((end) => nested(joint[end]))
      .map((end) => `${indexPath('joints', index)}.${end}.path`)),
    ...(document.drives ?? []).flatMap(({ members }, index) => members.flatMap(({ path }, member) =>
      path === undefined ? [] : [`${indexPath(`${indexPath('drives', index)}.members`, member)}.path`])),
    ...(document.contextReferences ?? []).flatMap((link, index) => (['targetPath', 'sourcePath'] as const)
      .filter((end) => link[end] !== undefined).map((end) => `${indexPath('contextReferences', index)}.${end}`)),
    ...document.components.flatMap(({ attachedTo }, index) =>
      attachedTo === undefined ? [] : [`${indexPath('components', index)}.attachedTo`]),
  ];
  return fields.at(0) ?? null;
}

type AssemblyBodyResult =
  | { readonly ok: true; readonly value: AssemblyDocument; readonly detachedPlaneLinks: readonly DetachedPlaneLink[] }
  | Extract<Checked<AssemblyDocument>, { readonly ok: false }>;

function readAssemblyDocumentBody(value: unknown, path: string): AssemblyBodyResult {
  const record = checkRecord(value, path);
  if (!record.ok) {
    return record;
  }
  const id = readString(record.value, 'id', path);
  if (!id.ok) {
    return id;
  }
  const name = readString(record.value, 'name', path);
  if (!name.ok) {
    return name;
  }
  const schemaVersion = readNumber(record.value, 'schemaVersion', path);
  if (!schemaVersion.ok) {
    return schemaVersion;
  }
  const components = readList(record.value, 'components', path, readComponent);
  if (!components.ok) {
    return components;
  }
  const mates = readList(record.value, 'mates', path, readMate);
  if (!mates.ok) {
    return mates;
  }
  const joints = readList(record.value, 'joints', path, readJoint);
  if (!joints.ok) {
    return joints;
  }
  const hasDatums = Object.hasOwn(record.value, 'jointDatums');
  if (schemaVersion.value < ASSEMBLY_FEATURE_SCHEMA && mates.value.some((mate) => mate.kind === 'perpendicular' || mate.kind === 'symmetric' || mate.kind === 'width' || mate.limits !== undefined)) {
    return fieldProblem(joinPath(path, 'mates'), 'type');
  }
  if (schemaVersion.value < ASSEMBLY_FEATURE_SCHEMA
    && (hasDatums || joints.value.some(({ fixedDatumId }) => fixedDatumId !== undefined))) {
    return fieldProblem(joinPath(path, 'jointDatums'), 'type');
  }
  const datums = hasDatums ? readList(record.value, 'jointDatums', path, readJointDatum) : undefined;
  if (datums !== undefined && !datums.ok) return datums;
  const occurrenceConnections: Checked<readonly JointOccurrenceConnection[] | undefined> = Object.hasOwn(record.value, 'jointOccurrenceConnections')
    ? readJointOccurrenceConnections(record.value['jointOccurrenceConnections'], components.value,
      joinPath(path, 'jointOccurrenceConnections'))
    : { ok: true, value: undefined };
  if (!occurrenceConnections.ok) return occurrenceConnections;
  const bodyWeld = occurrenceConnections.value?.some(connection => connection.bodyWeld !== undefined) ?? false;
  // 溶接の無い組立は版 33 を名乗らない。
  if (bodyWeld ? !BODY_WELD_SCHEMAS.includes(schemaVersion.value) : schemaVersion.value === ASSEMBLY_BODY_WELD_SCHEMA) {
    return fieldProblem(joinPath(path, 'jointOccurrenceConnections'), 'type');
  }
  const boltedJoints: Checked<readonly TypeBoltedJointRecord[] | undefined> =
    Object.hasOwn(record.value, 'boltedJoints')
      ? readBoltedJointRecords(record.value['boltedJoints'], components.value, joinPath(path, 'boltedJoints'))
      : { ok: true, value: undefined };
  if (!boltedJoints.ok) return boltedJoints;
  const manual = Object.hasOwn(record.value, 'manualOrthogonalJoints')
    ? readManualOrthogonalJoints(record.value['manualOrthogonalJoints'], components.value) : undefined;
  if (manual === null || (manual !== undefined && schemaVersion.value < MANUAL_ORTHOGONAL_JOINT_SCHEMA)) {
    return { ok: false, problem: { reason: 'type', path: joinPath(path, 'manualOrthogonalJoints') } };
  }
  const frameJoints = Object.hasOwn(record.value, 'frameJoints')
    ? readFrameJointRecords(record.value['frameJoints'], joinPath(path, 'frameJoints')) : undefined;
  if (frameJoints !== undefined && !frameJoints.ok) return frameJoints;
  const accessorySets = Object.hasOwn(record.value, 'accessorySets')
    ? readAccessorySetRecords(record.value['accessorySets'], joinPath(path, 'accessorySets')) : undefined;
  if (accessorySets !== undefined && !accessorySets.ok) return accessorySets;
  const drives = Object.hasOwn(record.value, 'drives')
    ? readDriveRecords(record.value['drives'], joinPath(path, 'drives'), readMateTarget) : undefined;
  if (drives !== undefined && !drives.ok) return drives;
  if (drives !== undefined && schemaVersion.value < DRIVE_RECORDS_SCHEMA) return fieldProblem(joinPath(path, 'drives'), 'type');
  const assemblyDimensions = readAssemblyDimensions(record.value, path);
  if (assemblyDimensions !== undefined && !assemblyDimensions.ok) return assemblyDimensions;
  const nestedField = unversionedNestedTargetField(schemaVersion.value, mates.value, assemblyDimensions?.value);
  if (nestedField !== null) return fieldProblem(joinPath(path, nestedField), 'type');
  const mechanismCouplings: Checked<readonly MechanismCoupling[] | undefined> =
    record.value['mechanismCouplings'] === undefined ? { ok: true, value: undefined }
      : readList(record.value, 'mechanismCouplings', path, readMechanismCoupling);
  if (!mechanismCouplings.ok) return mechanismCouplings;
  if (schemaVersion.value < ASSEMBLY_FEATURE_SCHEMA && mechanismCouplings.value?.some((entry) => entry.kind !== 'gear')) {
    return fieldProblem(joinPath(path, 'mechanismCouplings'), 'type');
  }
  const camCouplings: Checked<readonly MechanismCamCoupling[] | undefined> =
    record.value['camCouplings'] === undefined ? { ok: true, value: undefined }
      : readList(record.value, 'camCouplings', path, readCamCoupling);
  if (!camCouplings.ok) return camCouplings;
  const crossLevelGearCouplings: Checked<readonly CrossLevelGearCouplingDefinition[] | undefined> =
    record.value['crossLevelGearCouplings'] === undefined ? { ok: true, value: undefined }
      : readList(record.value, 'crossLevelGearCouplings', path, readCrossLevelGearCoupling);
  if (!crossLevelGearCouplings.ok) return crossLevelGearCouplings;
  const crossLevelCamCouplings: Checked<readonly CrossLevelCamCouplingDefinition[] | undefined> =
    record.value['crossLevelCamCouplings'] === undefined ? { ok: true, value: undefined }
      : readList(record.value, 'crossLevelCamCouplings', path, readCrossLevelCamCoupling);
  if (!crossLevelCamCouplings.ok) return crossLevelCamCouplings;
  const contextReferences: Checked<readonly ContextReferenceLink[] | undefined> =
    record.value['contextReferences'] === undefined ? { ok: true, value: undefined }
      : readList(record.value, 'contextReferences', path, readContextReference);
  if (!contextReferences.ok) return contextReferences;
  const presentation = readList(record.value, 'presentation', path, readPresentationStep);
  if (!presentation.ok) {
    return presentation;
  }
  const parameters: Checked<readonly Parameter[]> = readList(
    record.value,
    'parameters',
    path,
    readParameter,
  );
  if (!parameters.ok) {
    return parameters;
  }
  const bom = readBomSettings(record.value, 'bom', path);
  if (!bom.ok) {
    return bom;
  }
  const beamAnalysisInputs = readOptionalBeamAnalysisInputs(record.value, id.value, 'assembly', path);
  if (!beamAnalysisInputs.ok) return beamAnalysisInputs;
  const namedViews = readNamedViews(record.value, path);
  if (!namedViews.ok) return namedViews;
  const document: AssemblyDocument = {
      id: id.value,
      name: name.value,
      schemaVersion: schemaVersion.value,
      ...(occurrenceConnections.value === undefined ? {} : { jointOccurrenceConnections: occurrenceConnections.value }),
      ...(boltedJoints.value === undefined ? {} : { boltedJoints: boltedJoints.value }),
      ...(manual === undefined ? {} : { manualOrthogonalJoints: manual }),
      ...(frameJoints === undefined ? {} : { frameJoints: frameJoints.value }),
      ...(accessorySets === undefined ? {} : { accessorySets: accessorySets.value }),
      ...(drives === undefined ? {} : { drives: drives.value }),
      ...(assemblyDimensions === undefined ? {} : { assemblyDimensions: assemblyDimensions.value }),
      ...(beamAnalysisInputs.value === undefined ? {} : { beamAnalysisInputs: beamAnalysisInputs.value }),
      components: components.value,
      mates: mates.value,
      joints: joints.value,
      ...(datums === undefined ? {} : { jointDatums: datums.value }),
      ...(mechanismCouplings.value === undefined ? {} : { mechanismCouplings: mechanismCouplings.value }),
      ...(camCouplings.value === undefined ? {} : { camCouplings: camCouplings.value }),
      ...(crossLevelGearCouplings.value === undefined ? {} : { crossLevelGearCouplings: crossLevelGearCouplings.value }),
      ...(crossLevelCamCouplings.value === undefined ? {} : { crossLevelCamCouplings: crossLevelCamCouplings.value }),
      ...(contextReferences.value === undefined ? {} : { contextReferences: contextReferences.value }),
      presentation: presentation.value,
      parameters: parameters.value,
      bom: bom.value,
      namedViews: namedViews.value,
  };
  const occurrenceField = unversionedNestedOccurrenceField(document);
  if (occurrenceField !== null) return fieldProblem(joinPath(path, occurrenceField), 'type');
  const evaluated = evaluateMechanismCouplings(document);
  if (!evaluated.ok) return fieldProblem(joinPath(path, 'mechanismCouplings'), 'type');
  const ids = new Set<string>(), pairs = new Set<string>();
  for (const c of evaluated.couplings) {
    const couplingPath = joinPath(path, 'mechanismCouplings');
    const offset = c.kind === 'gear' ? c.phaseDeg : c.offsetMm;
    if (c.id.length === 0 || ids.has(c.id) || c.ratio === 0 || !Number.isFinite(1 / c.ratio)
        || !Number.isFinite(-offset / c.ratio)
        || !Number.isFinite(c.ratio * c.referenceAngleA + offset))
      return fieldProblem(couplingPath, 'type');
    ids.add(c.id);
    const a = document.joints.filter(j => j.id === c.jointAId);
    const b = document.joints.filter(j => j.id === c.jointBId);
    const pair = JSON.stringify([c.jointAId, c.jointBId].sort());
    if (c.jointAId === c.jointBId || a.length !== 1 || b.length !== 1
        || a[0]?.kind !== 'revolute' || b[0]?.kind !== (c.kind === 'gear' ? 'revolute' : 'slider')
        || (!c.suppressed && (a[0]?.suppressed === true || b[0]?.suppressed === true || pairs.has(pair))))
      return fieldProblem(couplingPath, 'type');
    if (!c.suppressed) pairs.add(pair);
  }
  if (mechanismCouplingLoopFailure(evaluated.couplings) !== null)
    return fieldProblem(joinPath(path, 'mechanismCouplings'), 'type');
  // Cam relations: structural admission only (frames/in-line geometry are checked by the solver, which keeps the
  // original scene on refusal). One cam per follower; a follower may not also be an active gear joint.
  const cams = evaluateCamCouplings(document), camPath = joinPath(path, 'camCouplings');
  if (!cams.ok) return fieldProblem(camPath, 'type');
  const gearJointIds = new Set(evaluated.couplings.filter(c => !c.suppressed).flatMap(c => [c.jointAId, c.jointBId]));
  const followers = new Set<string>();
  for (const c of cams.couplings) {
    const cam = document.joints.filter(j => j.id === c.camJointId);
    const follower = document.joints.filter(j => j.id === c.followerJointId);
    if (c.id.length === 0 || ids.has(c.id) || camDimensionFailure(c) !== null || c.camJointId === c.followerJointId
        || cam.length !== 1 || follower.length !== 1 || cam[0]?.kind !== 'revolute' || follower[0]?.kind !== 'slider'
        || (!c.suppressed && (cam[0]?.suppressed === true || follower[0]?.suppressed === true
          || followers.has(c.followerJointId) || gearJointIds.has(c.followerJointId))))
      return fieldProblem(camPath, 'type');
    ids.add(c.id);
    if (!c.suppressed) followers.add(c.followerJointId);
  }
  // Cross-level gears: what this document can check alone; the subassembly tree is checked by the .pcada reader.
  if (crossLevelGearDocumentFailure(document) !== null) return fieldProblem(joinPath(path, 'crossLevelGearCouplings'), 'type');
  // Cross-level cams likewise (together with the gears: one relation per placement and per parent joint).
  if (crossLevelCamDocumentFailure(document) !== null) return fieldProblem(joinPath(path, 'crossLevelCamCouplings'), 'type');
  const context = checkContextReferences(document);
  if (context === null) return fieldProblem(joinPath(path, 'contextReferences'), 'type');
  return { ok: true, value: context.document, detachedPlaneLinks: context.detached };
}

/** 抱き込んだ部品 1 つの素性。5 欄すべてを厳密に検査する。 */
function readPartFile(value: unknown, path: string): Checked<PcadPartFile> {
  const record = checkRecord(value, path);
  if (!record.ok) {
    return record;
  }
  const ref = readString(record.value, 'ref', path);
  if (!ref.ok) {
    return ref;
  }
  const fileName = readString(record.value, 'fileName', path);
  if (!fileName.ok) {
    return fileName;
  }
  const filePath = readString(record.value, 'path', path);
  if (!filePath.ok) {
    return filePath;
  }
  const contentHash = readString(record.value, 'contentHash', path);
  if (!contentHash.ok) {
    return contentHash;
  }
  const importedAt = readString(record.value, 'importedAt', path);
  if (!importedAt.ok) {
    return importedAt;
  }
  return {
    ok: true,
    value: {
      ref: ref.value,
      fileName: fileName.value,
      path: filePath.value,
      contentHash: contentHash.value,
      importedAt: importedAt.value,
    },
  };
}

// ---------------------------------------------------------------------------
// 読み込みの入口と断り方(FR-504、NFR-UX-5)
// ---------------------------------------------------------------------------

export type ReadAssemblyDocumentResult =
  | {
      readonly ok: true;
      readonly document: AssemblyDocument;
      readonly savedAt: string;
      /** 封筒に書かれていた種別。アセンブリは 1 値しかないが、部品の読み手と形をそろえる。 */
      readonly kind: PcadAssemblyKind;
      /** 抱き込んだ部品の素性(要件§8)。無ければ空の一覧。 */
      readonly partFiles: readonly PcadPartFile[];
      /** 読む時に外した結び付け。外した物が在る時だけ付く。 */
      readonly detachedPlaneLinks?: readonly DetachedPlaneLink[];
    }
  | { readonly ok: false; readonly error: ParseError };

function parseJsonText(text: string): Checked<unknown> {
  try {
    const value: unknown = JSON.parse(text);
    return { ok: true, value };
  } catch {
    return fieldProblem('', 'type');
  }
}

/**
 * id が一覧の中で重なっていないことを確かめる(重なっていれば最初の 1 つを返す)。
 * 部品・合致・ジョイント・ステップの id は互いを指し合う鍵なので、重なると
 * どちらを指しているかが決まらない(`documentJson.ts` の `findDuplicateId` と同じ理由)。
 */
function findDuplicateId(ids: readonly string[]): string | null {
  const seen = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) {
      return id;
    }
    seen.add(id);
  }
  return null;
}

/** 重なった id を見つけたら、どの一覧かを添えて断る。 */
function failDuplicateId(list: AssemblyIdList, id: string): ReadAssemblyDocumentResult {
  return assemblyDrawingReadFailure({ reason: 'assemblyDuplicateId', list, id });
}

/** 文書の軸(jointDatums)の id の形・重複・使われている事と、固定の軸のジョイントの枠が作れる事を確かめ、最初の壊れた欄を返す。 */
function invalidJointDatumReference(document: AssemblyDocument): string | null {
  const datums = document.jointDatums ?? [];
  const ids = datums.map(({ id }) => id);
  const used = new Set(document.joints.flatMap(({ fixedDatumId }) => fixedDatumId === undefined ? [] : [fixedDatumId]));
  if (findDuplicateId(ids) !== null || ids.some(id => !/^joint-datum-[1-9][0-9]*$/.test(id) || !used.has(id))) {
    return 'document.jointDatums';
  }
  for (const [index, joint] of document.joints.entries()) {
    if (joint.fixedDatumId !== undefined && fixedDatumJointFrames(document, joint) === null) {
      return `document.joints[${String(index)}].fixedDatumId`;
    }
  }
  return null;
}

/** 保存文書内の id 参照が実在するかを確かめ、最初の壊れた欄を返す。 */
function brokenReferencePath(document: AssemblyDocument): string | null {
  const datumError = invalidJointDatumReference(document);
  if (datumError !== null) return datumError;
  const componentIds = new Set(document.components.map((component) => component.id));
  const unitIds = new Set(document.components.filter((component) => component.source.kind === 'subAssembly').map((component) => component.id));
  // 固定する側は部分組立でない部品、相手の道の 1 つ目は部分組立だけ(固定が続いたり輪になったりしない)。
  for (const [index, { id, attachedTo }] of document.components.entries()) {
    if (attachedTo !== undefined && (unitIds.has(id) || !unitIds.has(attachedTo.path[0]))) {
      return `document.components[${String(index)}].attachedTo.path[0]`;
    }
  }
  for (const [index, mate] of document.mates.entries()) {
    if (!componentIds.has(mate.a.componentId)) return `document.mates[${String(index)}].a.componentId`;
    if (mate.oppositeA !== undefined && !sameMateTargetOccurrence(mate.oppositeA, mate.a)) return `document.mates[${String(index)}].oppositeA`;
    if (mate.oppositeB !== undefined && !sameMateTargetOccurrence(mate.oppositeB, mate.b)) return `document.mates[${String(index)}].oppositeB`;
    if (!componentIds.has(mate.b.componentId)) return `document.mates[${String(index)}].b.componentId`;
  }
  const jointIds = new Set(document.joints.map((joint) => joint.id));
  for (const [index, joint] of document.joints.entries()) {
    if (!componentIds.has(joint.a.componentId)) return `document.joints[${String(index)}].a.componentId`;
    if (joint.fixedDatumId === undefined && !componentIds.has(joint.b.componentId)) return `document.joints[${String(index)}].b.componentId`;
  }
  for (const [index, step] of document.presentation.entries()) {
    if (step.body.kind === 'joint') {
      if (!jointIds.has(step.body.jointId)) return `document.presentation[${String(index)}].body.jointId`;
      continue;
    }
    for (const [componentIndex, componentId] of step.body.componentIds.entries()) {
      if (!componentIds.has(componentId)) {
        return `document.presentation[${String(index)}].body.componentIds[${String(componentIndex)}]`;
      }
    }
    if (findDuplicateId(step.body.componentIds) !== null) {
      return `document.presentation[${String(index)}].body.componentIds`;
    }
  }
  return null;
}

/** 版の判定が済んだ封筒を読む。 */
function readEnvelope(
  raw: Record<string, unknown>,
  schema: number,
): ReadAssemblyDocumentResult {
  const app = readString(raw, 'app', '');
  if (!app.ok || app.value !== PCAD_APP_NAME) {
    return assemblyDrawingReadFailure({ reason: 'notAssembly' });
  }
  // 種別は封筒の欄なので、中身を読む前に見る(部品の読み手と同じ順)。
  const kind = readString(raw, 'kind', '');
  if (!kind.ok) {
    return assemblyDrawingReadFailure({ reason: 'notAssembly' });
  }
  if (!isAssemblyKind(kind.value)) {
    return assemblyDrawingReadFailure({ reason: 'wrongAssemblyKind', kind: kind.value });
  }
  const savedAt = readString(raw, 'savedAt', '');
  if (!savedAt.ok) {
    return failField(savedAt.problem);
  }
  const document = readValue(raw, 'document', '');
  if (!document.ok) {
    return failField(document.problem);
  }
  const decoded = readAssemblyDocumentBody(document.value, 'document');
  if (!decoded.ok) {
    return failField(decoded.problem);
  }
  const dimensions = decoded.value.assemblyDimensions;
  if (dimensions !== undefined) {
    const required = requiredAssemblyDimensionsSchema(dimensions);
    if (Math.min(schema, decoded.value.schemaVersion) < required) {
      return fail('invalidField', 'assemblyDimensionsVersion', { version: String(required) });
    }
  }
  if (decoded.value.schemaVersion !== schema) {
    return assemblyDrawingReadFailure({ reason: 'versionMismatch', envelope: schema, document: decoded.value.schemaVersion });
  }
  if (decoded.value.mates.some((mate) => mate.alignmentSign !== undefined && schema < orientedMateVersion(mate))) {
    return assemblyDrawingReadFailure({ reason: 'mateOrientationVersion' });
  }
  const partFiles = readList(raw, 'partFiles', '', readPartFile);
  if (!partFiles.ok) {
    return failField(partFiles.problem);
  }
  const duplicateComponentId = findDuplicateId(
    decoded.value.components.map((component) => component.id),
  );
  if (duplicateComponentId !== null) {
    return failDuplicateId('component', duplicateComponentId);
  }
  const duplicateMateId = findDuplicateId(decoded.value.mates.map((mate) => mate.id));
  if (duplicateMateId !== null) {
    return failDuplicateId('mate', duplicateMateId);
  }
  const duplicateJointId = findDuplicateId(decoded.value.joints.map((joint) => joint.id));
  if (duplicateJointId !== null) {
    return failDuplicateId('joint', duplicateJointId);
  }
  const duplicateStepId = findDuplicateId(decoded.value.presentation.map((step) => step.id));
  if (duplicateStepId !== null) {
    return failDuplicateId('presentationStep', duplicateStepId);
  }
  const duplicatePartRef = findDuplicateId(partFiles.value.map((partFile) => partFile.ref));
  if (duplicatePartRef !== null) {
    return failDuplicateId('partFile', duplicatePartRef);
  }
  const brokenReference = brokenReferencePath(decoded.value);
  if (brokenReference !== null) {
    return assemblyDrawingReadFailure({ reason: 'assemblyReferenceMissing', path: brokenReference });
  }
  return {
    ok: true,
    document: decoded.value,
    savedAt: savedAt.value,
    kind: kind.value,
    partFiles: partFiles.value,
    ...(decoded.detachedPlaneLinks.length === 0 ? {} : { detachedPlaneLinks: decoded.detachedPlaneLinks }),
  };
}

/**
 * 封筒の `kind` がアセンブリかを確かめる。`Array.includes` は引数の型を一覧の型へ
 * 狭めてしまい `as` が要るので、自前の型ガードで書く(**`as` / `any` を使わない**)。
 */
function isAssemblyKind(value: string): value is PcadAssemblyKind {
  for (const candidate of PCAD_ASSEMBLY_KINDS) {
    if (candidate === value) {
      return true;
    }
  }
  return false;
}

/**
 * 移行を試みる前に、封筒の版と文書自身が持つ版が食い違っていないかを確かめる
 * (`documentJson.ts` の `envelopeDocumentVersionMismatch` と同じ理由。移行の各段は
 * `schemaVersion` を無条件に書き換えるので、先に確かめないと食い違いを握りつぶす)。
 */
function envelopeDocumentVersionMismatch(
  raw: Record<string, unknown>,
  schema: number,
): ReadAssemblyDocumentResult | null {
  const document = raw['document'];
  if (!isRecord(document)) {
    return null;
  }
  const declared = document['schemaVersion'];
  if (typeof declared !== 'number' || declared === schema) {
    return null;
  }
  return assemblyDrawingReadFailure({ reason: 'versionMismatch', envelope: schema, document: declared });
}

/** 封筒の `schema` を先に検査してから中身を読む(部品の `decodeFile` と同じ段取り)。 */
function decodeFile(raw: unknown): ReadAssemblyDocumentResult {
  if (!isRecord(raw)) {
    return assemblyDrawingReadFailure({ reason: 'notAssembly' });
  }
  const schema = readNumber(raw, 'schema', '');
  if (!schema.ok) {
    return assemblyDrawingReadFailure({ reason: 'notAssembly' });
  }
  if (schema.value > PCAD_MAX_ASSEMBLY_SCHEMA_VERSION) {
    return assemblyDrawingReadFailure({ reason: 'newAssemblyVersion', version: schema.value });
  }
  const body = raw['document'];
  if (schema.value === WORKER_POSES_SCHEMA) return decodeWorkerAssembly(raw, schema.value);
  // 版 31 より上の拡張で作業員を持つ組立は、作業員を除いた版が封筒の版と同じ(decodeWorkerAssembly)。
  if (CONTENT_SCHEMAS.includes(schema.value) && Object.hasOwn(raw, 'workerBaseSchemaVersion')) {
    return decodeWorkerAssembly(raw, schema.value);
  }
  if (Object.hasOwn(raw, 'workerBaseSchemaVersion') || (isRecord(body) && Object.hasOwn(body, 'workerPoses'))) {
    return assemblyDrawingReadFailure({ reason: 'assemblyWorkersVersion', version: WORKER_POSES_SCHEMA });
  }
  if (schema.value < MANUAL_ORTHOGONAL_JOINT_SCHEMA && isRecord(body) && Object.hasOwn(body, 'manualOrthogonalJoints')) {
    return assemblyDrawingReadFailure({ reason: 'orthogonalJointVersion' });
  }
  if (schema.value < ASSEMBLY_DIMENSIONS_SCHEMA && isRecord(body) && Object.hasOwn(body, 'assemblyDimensions')) {
    return fail('notPcad', 'assemblyDimensionsVersion', { version: String(ASSEMBLY_DIMENSIONS_SCHEMA) });
  }
  if (schema.value < 23 && hasFrameJointsField(raw['document'])) {
    return assemblyDrawingReadFailure({ reason: 'frameConnectionsVersion' });
  }
  if (schema.value < 23 && hasAccessorySetsField(raw['document'])) {
    return assemblyDrawingReadFailure({ reason: 'accessorySetsVersion' });
  }
  if (schema.value < DRIVE_RECORDS_SCHEMA && hasDriveRecordsField(body)) {
    return assemblyDrawingReadFailure({ reason: 'assemblyDriveVersion', version: DRIVE_RECORDS_SCHEMA });
  }
  if (schema.value < PCAD_SCHEMA_VERSION) {
    // 移行先(`SCHEMA_MIGRATIONS[schema.value]`)が無い版(例: 版 1)は、この時点では
    // まだ移行を試みないので、文書側の版と比べても意味が無い(必ず unsupportedOldVersion に
    // なるべきところを versionMismatch にすり替えない)。移行が実在する版だけ検査する
    // (`documentJson.ts` の `decodeFile` と同じ決め)。
    if (SCHEMA_MIGRATIONS[schema.value] !== undefined) {
      const mismatch = envelopeDocumentVersionMismatch(raw, schema.value);
      if (mismatch !== null) {
        return mismatch;
      }
    }
    const lifted = migrateToCurrentSchema(raw, schema.value);
    if (lifted === null) {
      return assemblyDrawingReadFailure({ reason: 'unsupportedOldVersion', version: schema.value });
    }
    return readEnvelope(lifted, PCAD_SCHEMA_VERSION);
  }
  return readEnvelope(raw, schema.value);
}

/**
 * `.pcada` の `document.json` の中身からアセンブリ文書を読む。
 * 壊れていても例外を投げず、日本語の理由を返す(FR-504、NFR-RE-1)。
 */
export function readAssemblyDocument(text: string): ReadAssemblyDocumentResult {
  const parsed = parseJsonText(text);
  if (!parsed.ok) {
    return assemblyDrawingReadFailure({ reason: 'invalidAssemblyJson' });
  }
  return decodeFile(parsed.value);
}

/** The base version governs every non-worker field and survives removal of the last worker. */
function decodeWorkerAssembly(raw: Record<string, unknown>, schema: number): ReadAssemblyDocumentResult {
  const mismatch = envelopeDocumentVersionMismatch(raw, schema);
  if (mismatch !== null) return mismatch;
  const base = readNumber(raw, 'workerBaseSchemaVersion', '');
  if (!base.ok) return failField(base.problem);
  const matchesEnvelope = schema > WORKER_POSES_SCHEMA ? base.value === schema : base.value < WORKER_POSES_SCHEMA;
  if (!Number.isSafeInteger(base.value) || base.value < PCAD_SCHEMA_VERSION || !matchesEnvelope) {
    return failField({ reason: 'type', path: 'workerBaseSchemaVersion' });
  }
  const body = checkRecord(raw['document'], 'document');
  if (!body.ok) return failField(body.problem);
  const workers = readWorkerPoses(body.value['workerPoses'], 'document.workerPoses');
  if (!workers.ok) return failField(workers.problem);
  const envelope: Record<string, unknown> = { ...raw, schema: base.value };
  delete envelope['workerBaseSchemaVersion'];
  const document = { ...body.value };
  delete document['workerPoses'];
  envelope['document'] = { ...document, schemaVersion: base.value };
  const decoded = decodeFile(envelope);
  if (!decoded.ok) return decoded;
  const ids = new Set(decoded.document.components.map(({ id }) => id));
  if (workers.value.some(({ id }) => ids.has(id))) return failField({ reason: 'type', path: 'document.workerPoses' });
  return { ...decoded, document: { ...decoded.document, workerPoses: workers.value } };
}
