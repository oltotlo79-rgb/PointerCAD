import { expressionValueFromNumber } from '@pointercad/expression';
import {
  addComponent, createAssemblyDocument, createCatalogItemSource, createComponentFor, PRODUCT_CATALOG_REGISTRY,
  registerManualOrthogonalJoint, swapManualOrthogonalJoint, type AssemblyDocument, type ManualOrthogonalJoint,
} from '@pointercad/model';
import { describe, expect, it } from 'vitest';

import { readAssemblyDocument, writeAssemblyDocument } from './assemblyJson.js';

const familyId = 'aluminum-square-pipe';
const s = Math.SQRT1_2;

function component(document: AssemblyDocument, length: string, x: number, y: number, rotation: readonly [number, number, number, number]) {
  const family = PRODUCT_CATALOG_REGISTRY.loaded(familyId);
  const row = family?.rows[0];
  if (!family || !row) throw new Error('Square pipe catalog not loaded');
  const part = createComponentFor(document, createCatalogItemSource(family, row, { length }), {
    placement: { position: [expressionValueFromNumber(x), expressionValueFromNumber(y), expressionValueFromNumber(5)], rotation },
  });
  return { ...part, fixed: false };
}

describe('manual orthogonal joint', () => {
  it('round trips the saved endpoint roles and swaps the two real cuts', async () => {
    await PRODUCT_CATALOG_REGISTRY.ensure([familyId]);
    let original = createAssemblyDocument('joint');
    const a = component(original, '100 - 40', 10, 80, [s, 0, 0, s]);
    original = addComponent(original, a);
    const b = component(original, '19 * 2', -40, 80, [0, s, 0, s]);
    original = addComponent(original, b);
    const joint: ManualOrthogonalJoint = {
      through: { componentId: a.id, end: 'start', setback: 8 },
      inserted: { componentId: b.id, end: 'end', setback: 12 },
    };
    const registered = registerManualOrthogonalJoint(original, joint);
    if (!registered) throw new Error('Expected an admissible joint');
    expect(registered.components).toBe(original.components);
    if (a.source.kind !== 'standardPart' || b.source.kind !== 'standardPart') throw new Error('Expected catalog sources');
    // The real catalog accepts legacy sources saved without the optional miter fields.
    expect(a.source.options).not.toHaveProperty('startMiter');
    expect(b.source.options).not.toHaveProperty('endMiter');
    const invalidSources = [
      { ...a.source, catalogRevision: 'unknown' },
      { ...a.source, generatorRevision: 'unknown' },
      { ...a.source, size: 'unknown' },
      { ...a.source, options: { ...a.source.options, item: 'unknown' } },
      { ...a.source, options: { ...a.source.options, unknownOption: '1' } },
      { ...a.source, options: { ...a.source.options, startMiter: 'unknown' } },
    ];
    for (const source of invalidSources) {
      const components = [{ ...a, source }, b];
      const edited = { ...original, components };
      expect(registerManualOrthogonalJoint(edited, joint)).toBeNull();
      expect(swapManualOrthogonalJoint({ ...registered, components }, joint)).toBeNull();
      expect(edited.components).toBe(components);
    }
    expect(registered.schemaVersion).toBe(27);
    const swapped = swapManualOrthogonalJoint(registered, joint);
    if (!swapped) throw new Error('Expected a valid swap');
    const after = readAssemblyDocument(writeAssemblyDocument(swapped));
    if (!after.ok) throw new Error('Expected a readable assembly');
    expect(after.document.manualOrthogonalJoints).toEqual([{ through: joint.inserted, inserted: joint.through }]);
    expect(after.document.components.map(({ id }) => id)).toEqual([a.id, b.id]);
    for (const [index, originalComponent] of [a, b].entries()) {
      const savedSource = after.document.components[index]?.source;
      if (savedSource?.kind !== 'standardPart' || originalComponent.source.kind !== 'standardPart') {
        throw new Error('Expected round-tripped catalog source');
      }
      expect({ ...savedSource, options: { ...savedSource.options, length: originalComponent.source.options.length } })
        .toEqual(originalComponent.source);
    }
    expect(after.document.components[0]?.placement.position[1].value).toBeCloseTo(72);
    expect(after.document.components[1]?.placement.position[0].value).toBeCloseTo(-40);
    const saved = after.document.manualOrthogonalJoints?.[0];
    if (!saved) throw new Error('Expected a saved joint');
    expect(swapManualOrthogonalJoint(after.document, saved)?.components[0]?.placement.position[1].value).toBeCloseTo(80);
    expect(readAssemblyDocument(writeAssemblyDocument(original)).ok).toBe(true);
    expect(registerManualOrthogonalJoint(original, { ...joint, inserted: { ...joint.inserted, setback: 1 } })).toBeNull();
  });
});
