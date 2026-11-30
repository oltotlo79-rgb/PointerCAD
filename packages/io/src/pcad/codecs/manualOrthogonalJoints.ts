import type { AssemblyComponent, ManualOrthogonalEnd, ManualOrthogonalJoint } from '@pointercad/model';

import { isRecord } from '../guards.js';

function readEnd(value: unknown): ManualOrthogonalEnd | null {
  if (!isRecord(value)) return null;
  const { componentId, end, setback } = value;
  return typeof componentId === 'string' && (end === 'start' || end === 'end')
    && typeof setback === 'number' && Number.isFinite(setback) && setback > 0 ? { componentId, end, setback } : null;
}

export function readManualOrthogonalJoints(value: unknown, components: readonly AssemblyComponent[]): readonly ManualOrthogonalJoint[] | null {
  if (!Array.isArray(value)) return null;
  const available = new Set(components.map(({ id }) => id));
  const decoded: ManualOrthogonalJoint[] = [];
  for (const raw of value as readonly unknown[]) {
    if (!isRecord(raw)) return null;
    const through = readEnd(raw['through']);
    const inserted = readEnd(raw['inserted']);
    if (!through || !inserted || through.componentId === inserted.componentId
      || !available.delete(through.componentId) || !available.delete(inserted.componentId)) return null;
    decoded.push({ through, inserted });
  }
  return decoded;
}
