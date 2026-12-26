import { ASSEMBLY_SCHEMA_VERSION } from './createAssemblyDocument.js';
import { hasRepresentationSource } from './catalog/lengthOption.js';
import { documentUsesFastenerKinds } from './fastening/fastenerFamilies.js';
import { MANUAL_ORTHOGONAL_JOINT_SCHEMA } from './frame/manualOrthogonalJoint.js';
import { usesNestedMateTarget, usesNestedOccurrence } from './nestedMateTargets.js';
import {
  ASSEMBLY_BODY_WELD_SCHEMA, ASSEMBLY_EXTENSION_SCHEMAS, ASSEMBLY_FEATURE_SCHEMA, assemblyDimensionRequiredSchema, DRIVE_RECORDS_SCHEMA, ORIENTED_MATE_SCHEMA_VERSION, ORIENTED_PLANE_MATE_SCHEMA_VERSION,
  type AssemblyDocument,
} from './types.js';

/** Base schema required by the current assembly contents, excluding authored worker poses. */
export function assemblySchemaWithoutWorkerPoses(document: AssemblyDocument): number {
  // 組立の版の中で新しい順に見るので、当たればほかの欄を見ずに決まる。
  if (usesNestedOccurrence(document)) return ASSEMBLY_EXTENSION_SCHEMAS.nestedOccurrence;
  if (usesNestedMateTarget(document)) return ASSEMBLY_EXTENSION_SCHEMAS.nestedMateTarget;
  if (document.jointOccurrenceConnections?.some(({ bodyWeld }) => bodyWeld !== undefined)) {
    return ASSEMBLY_BODY_WELD_SCHEMA;
  }
  let required = ASSEMBLY_SCHEMA_VERSION;
  if (document.frameJoints?.length || document.accessorySets?.length) required = Math.max(required, 23);
  for (const mate of document.mates) {
    if (mate.kind === 'perpendicular' || mate.kind === 'symmetric' || mate.kind === 'width' || mate.limits !== undefined) required = Math.max(required, ASSEMBLY_FEATURE_SCHEMA);
    if (mate.alignmentSign === undefined) continue;
    required = Math.max(required, mate.kind === 'coincident' ? ORIENTED_PLANE_MATE_SCHEMA_VERSION : ORIENTED_MATE_SCHEMA_VERSION);
  }
  if (document.manualOrthogonalJoints?.length) required = Math.max(required, MANUAL_ORTHOGONAL_JOINT_SCHEMA);
  for (const dimension of document.assemblyDimensions ?? []) required = Math.max(required, assemblyDimensionRequiredSchema(dimension.kind));
  if (document.drives?.length) required = Math.max(required, DRIVE_RECORDS_SCHEMA);
  // 形の表し方の欄を保存する規格部品(X-15。2026-12-19 の利用者の回答「使ったファイルだけ新形式」)も、ベルト・チェーンと同じ版。
  if (hasRepresentationSource(document)) required = Math.max(required, DRIVE_RECORDS_SCHEMA);
  // ナット・座金の種類を選んだ締結(P-11。2026-12-22 の利用者の回答「使ったファイルだけ新形式」)も同じ版。
  if (documentUsesFastenerKinds(document)) required = Math.max(required, DRIVE_RECORDS_SCHEMA);
  if (document.jointDatums?.length || document.mechanismCouplings?.some((entry) => entry.kind !== 'gear')) required = Math.max(required, ASSEMBLY_FEATURE_SCHEMA);
  return required;
}
