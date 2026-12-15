import { bodyWeldTargetsAreDistinct, type AssemblyComponent, type JointOccurrenceConnection,
  type OccurrenceBodyWeld } from '@pointercad/model';
import { readSubShapeRef, serializeSubShapeRef } from './shapeReferences.js';
import {
  checkRecord, fieldProblem, indexPath, isUnknownArray, joinPath, readArray, readLiteral,
  type Checked,
} from '../guards.js';

const WELD_SHAPES = ['straight', 'circle'] as const;

function readBodyWeld(value: unknown, path: string): Checked<OccurrenceBodyWeld> {
  const record = checkRecord(value, path);
  if (!record.ok) return record;
  const shape = readLiteral(record.value, 'shape', path, WELD_SHAPES);
  if (!shape.ok) return shape;
  const firstFace = readSubShapeRef(record.value['firstFace'], joinPath(path, 'firstFace'));
  if (!firstFace.ok) return firstFace;
  const edge = readSubShapeRef(record.value['edge'], joinPath(path, 'edge'));
  if (!edge.ok) return edge;
  const secondFace = readSubShapeRef(record.value['secondFace'], joinPath(path, 'secondFace'));
  if (!secondFace.ok) return secondFace;
  const weld = { shape: shape.value, firstFace: firstFace.value, edge: edge.value, secondFace: secondFace.value };
  return bodyWeldTargetsAreDistinct(weld) ? { ok: true, value: weld } : fieldProblem(path, 'type');
}

function serializeBodyWeld(weld: OccurrenceBodyWeld): OccurrenceBodyWeld {
  return { shape: weld.shape, firstFace: serializeSubShapeRef(weld.firstFace), edge: serializeSubShapeRef(weld.edge),
    secondFace: serializeSubShapeRef(weld.secondFace) };
}

const KINDS: readonly JointOccurrenceConnection['kind'][] = ['bolt', 'weld'];

function readPath(value: unknown, path: string): Checked<readonly [string, ...string[]]> {
  if (!isUnknownArray(value)) return fieldProblem(path, 'type');
  const first = value[0];
  if (typeof first !== 'string' || first.length === 0) return fieldProblem(path, 'type');
  const rest: string[] = [];
  for (const item of value.slice(1)) {
    if (typeof item !== 'string' || item.length === 0) return fieldProblem(path, 'type');
    rest.push(item);
  }
  return { ok: true, value: [first, ...rest] };
}

/** Paths are arrays of exact IDs; punctuation is never interpreted as a delimiter.
 * Nested bodies are not embedded in document.json, so deeper resolution belongs
 * to the model resolver. This admission checks ownership available in this file.
 */
export function readJointOccurrenceConnections(
  value: unknown, components: readonly AssemblyComponent[], path: string,
): Checked<readonly JointOccurrenceConnection[]> {
  if (!isUnknownArray(value)) return fieldProblem(path, 'type');
  const connections: JointOccurrenceConnection[] = [];
  const seenConnections = new Set<string>();
  const seenGenerated = new Set<string>();
  for (const [index, item] of value.entries()) {
    const itemPath = indexPath(path, index);
    const record = checkRecord(item, itemPath);
    if (!record.ok) return record;
    const kind = readLiteral(record.value, 'kind', itemPath, KINDS);
    if (!kind.ok) return kind;
    const first = readPath(record.value['firstPath'], joinPath(itemPath, 'firstPath'));
    if (!first.ok) return first;
    const second = readPath(record.value['secondPath'], joinPath(itemPath, 'secondPath'));
    if (!second.ok) return second;
    for (const endpoint of [first.value, second.value]) {
      const owners = components.filter(component => component.id === endpoint[0]);
      const owner = owners[0];
      if (owners.length !== 1 || owner === undefined
          || (endpoint.length > 1 && owner.source.kind !== 'subAssembly')) {
        return fieldProblem(itemPath, 'type');
      }
    }
    const firstKey = JSON.stringify(first.value), secondKey = JSON.stringify(second.value);
    const body = Object.hasOwn(record.value, 'bodyWeld')
      ? readBodyWeld(record.value['bodyWeld'], joinPath(itemPath, 'bodyWeld')) : null;
    if (body !== null && !body.ok) return body;
    if (body === null && firstKey === secondKey) return fieldProblem(itemPath, 'type');
    if (body !== null && (kind.value !== 'weld' || firstKey !== secondKey || first.value.length !== 1
      || components.find(component => component.id === first.value[0])?.source.kind !== 'part')) {
      return fieldProblem(joinPath(itemPath, 'bodyWeld'), 'type');
    }
    const generated = readArray(record.value, 'componentIds', itemPath);
    if (!generated.ok) return generated;
    if (generated.value.length === 0) return fieldProblem(joinPath(itemPath, 'componentIds'), 'type');
    const componentIds: string[] = [];
    for (const id of generated.value) {
      if (typeof id !== 'string' || id.length === 0 || seenGenerated.has(id)
          || id === first.value[0] || id === second.value[0]) return fieldProblem(itemPath, 'type');
      const matches = components.filter(component => component.id === id);
      const source = matches[0]?.source;
      if (matches.length !== 1 || source?.kind !== 'standardPart'
        || (body !== null && source.catalog !== 'filletWeld')) {
        return fieldProblem(itemPath, 'type');
      }
      seenGenerated.add(id);
      componentIds.push(id);
    }
    const key = JSON.stringify([kind.value, ...[firstKey, secondKey].sort(), [...componentIds].sort()]);
    if (seenConnections.has(key)) return fieldProblem(itemPath, 'type');
    seenConnections.add(key);
    connections.push({ kind: kind.value, firstPath: first.value, secondPath: second.value, componentIds,
      ...(body === null ? {} : { bodyWeld: body.value }) });
  }
  return { ok: true, value: connections };
}

export function serializeJointOccurrenceConnections(
  connections: readonly JointOccurrenceConnection[], components: readonly AssemblyComponent[],
): readonly JointOccurrenceConnection[] {
  const checked = readJointOccurrenceConnections(connections, components, 'document.jointOccurrenceConnections');
  if (!checked.ok) throw new RangeError(`Invalid joint occurrence provenance: ${checked.problem.path}`);
  // Reconstruct only durable fields, excluding transient selection/geometry references.
  return checked.value.map((connection): JointOccurrenceConnection => ({ kind: connection.kind,
    firstPath: [...connection.firstPath], secondPath: [...connection.secondPath],
    componentIds: [...connection.componentIds],
    ...(connection.bodyWeld === undefined ? {} : { bodyWeld: serializeBodyWeld(connection.bodyWeld) }) }));
}
