import { removeComponent } from '../assemblyEdit.js';
import { canonicalTextOf } from '../partLibrary.js';
import type { AssemblyDocument, JointOccurrenceConnection } from '../types.js';
import { filletWeldSegmentOptions } from './filletWeldPart.js';

function refersToRemovedBead(value: unknown, old: ReadonlySet<string>, field = ''): boolean {
  if (typeof value === 'string') {
    return (field === 'componentId' || field.endsWith('ComponentId')) && old.has(value);
  }
  if (Array.isArray(value)) {
    if (field === 'componentIds' || field.endsWith('ComponentIds')) return value.some(id => typeof id === 'string' && old.has(id));
    const first: unknown = value[0];
    if (typeof first === 'string' && (field === 'path' || field.endsWith('Path'))) return old.has(first);
    return value.some(item => refersToRemovedBead(item, old));
  }
  return value !== null && typeof value === 'object'
    && Object.entries(value).some(([key, child]) => refersToRemovedBead(child, old, key));
}

function retainsLegacyWeldParent(document: AssemblyDocument, old: ReadonlySet<string>): boolean {
  return document.components.some(component => {
    const source = component.source;
    if (source.kind !== 'standardPart' || source.catalog !== 'filletWeld') return false;
    const straight = filletWeldSegmentOptions(source.options);
    return straight !== null && straight.parts.some(id => old.has(id));
  });
}

/** Replacement owns the old beads and, when present, their one proved connection. */
export function removeWeldBeadsForReplacement(document: AssemblyDocument, ids: readonly string[],
  connection?: JointOccurrenceConnection): AssemblyDocument | null {
  if (ids.length === 0) return document;
  const old = new Set(ids);
  const beads = document.components.filter(component => old.has(component.id));
  const records = document.jointOccurrenceConnections ?? [];
  if (old.size !== ids.length || beads.length !== ids.length || new Set(beads.map(bead => bead.id)).size !== ids.length
    || beads.some(bead => bead.source.kind !== 'standardPart' || bead.source.catalog !== 'filletWeld')) return null;
  if (connection !== undefined && (!records.includes(connection) || connection.kind !== 'weld'
    || connection.componentIds.length !== old.size || !connection.componentIds.every(id => old.has(id)))) return null;
  const remaining = document.components.filter(component => !old.has(component.id));
  const remainingRecords = records.filter(record => record !== connection);
  const updated = ids.reduce((current, id) => removeComponent(current, id), document);
  const actualRecords = updated.jointOccurrenceConnections ?? [];
  if (updated.components.length !== remaining.length || updated.components.some((component, index) => component !== remaining[index])
    || actualRecords.length !== remainingRecords.length || actualRecords.some((record, index) => record !== remainingRecords[index])) return null;
  // The general component deletion also cleans up authored references and presentation steps.
  // All of those fields must survive a weld replacement with the original values.
  const restoreAllowedFields = { ...updated, components: document.components,
    jointOccurrenceConnections: document.jointOccurrenceConnections };
  if (canonicalTextOf(restoreAllowedFields) !== canonicalTextOf(document)
    || refersToRemovedBead(updated, old) || retainsLegacyWeldParent(updated, old)) return null;
  return updated;
}
