import { ASSEMBLY_SCHEMA_VERSION } from './createAssemblyDocument.js';
import { MANUAL_ORTHOGONAL_JOINT_SCHEMA } from './frame/manualOrthogonalJoint.js';
import {
  assemblyDimensionRequiredSchema, DRIVE_RECORDS_SCHEMA, ORIENTED_MATE_SCHEMA_VERSION, ORIENTED_PLANE_MATE_SCHEMA_VERSION,
  type AssemblyDocument,
} from './types.js';

/** Base schema required by the current assembly contents, excluding authored worker poses. */
export function assemblySchemaWithoutWorkerPoses(document: AssemblyDocument): number {
  let required = ASSEMBLY_SCHEMA_VERSION;
  if (document.frameJoints?.length || document.accessorySets?.length) required = Math.max(required, 23);
  for (const mate of document.mates) {
    if (mate.alignmentSign === undefined) continue;
    required = Math.max(required, mate.kind === 'coincident' ? ORIENTED_PLANE_MATE_SCHEMA_VERSION : ORIENTED_MATE_SCHEMA_VERSION);
  }
  if (document.manualOrthogonalJoints?.length) required = Math.max(required, MANUAL_ORTHOGONAL_JOINT_SCHEMA);
  for (const dimension of document.assemblyDimensions ?? []) required = Math.max(required, assemblyDimensionRequiredSchema(dimension.kind));
  if (document.drives?.length) required = Math.max(required, DRIVE_RECORDS_SCHEMA);
  return required;
}
