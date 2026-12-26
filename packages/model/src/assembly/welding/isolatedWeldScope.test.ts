/**
 * 同じ部分組立の中の 2 部品を直す範囲(締結・溶接)の、一式に部分組立の定義が無い時(X-20)。解いた時の表にだけ定義が在っても範囲を
 * 作り、確定で足りない定義を一式へ足して、選んだ配置だけを変える。一式と表の定義が食い違う時は今までどおり断る。
 */
import { expressionValueFromNumber } from '@pointercad/expression';
import { describe, expect, it } from 'vitest';

import { appendSolid, createEmptyPartDocument } from '../../part/createPartDocument.js';
import type { PrimitiveFeature } from '../../part/types.js';
import { absoluteCoordinate } from '../../sketch/createSketchDocument.js';
import { setVisible } from '../assemblyEdit.js';
import { createAssemblyDocument, DEFAULT_COMPONENT_PLACEMENT } from '../createAssemblyDocument.js';
import type { JointOccurrenceCommandContext } from '../jointOccurrenceSelection.js';
import { embedPart, EMPTY_PART_LIBRARY } from '../partLibrary.js';
import { resolveAssembly } from '../resolveAssembly.js';
import type { AssemblyComponent, AssemblyDocument, ComponentSource } from '../types.js';
import { occurrenceEditScope } from './isolatedWeldScope.js';

function component(id: string, source: ComponentSource): AssemblyComponent {
  return { id, name: id, source, placement: DEFAULT_COMPONENT_PLACEMENT, fixed: false, visible: true, suppressed: false };
}

/** plate・cover を持つ部分組立 unit を A と B に置いた組立。`definitions` は一式が持つ部分組立の定義。 */
async function fixture(definitions: (unit: AssemblyDocument) => ReadonlyMap<string, AssemblyDocument> | undefined) {
  const size = expressionValueFromNumber(10);
  const box: PrimitiveFeature = { id: 'extrude-1', name: 'box', kind: 'primitive', suppressed: false,
    origin: { kind: 'coordinate', value: absoluteCoordinate(0, 0, 0) }, axis: { kind: 'world', axis: 'z' },
    shape: { kind: 'box', sizeX: size, sizeY: size, sizeZ: size } };
  const embedded = await embedPart(EMPTY_PART_LIBRARY, appendSolid(createEmptyPartDocument(), box), 'plate.pcad', 'plate.pcad');
  const part: ComponentSource = { kind: 'part', partRef: embedded.partRef };
  const unit: AssemblyDocument = { ...createAssemblyDocument('unit'), components: [component('plate', part), component('cover', part)] };
  const owner: ComponentSource = { kind: 'subAssembly', assemblyRef: 'unit' };
  const document: AssemblyDocument = { ...createAssemblyDocument('root'), components: [component('A', owner), component('B', owner)] };
  const subAssemblies = new Map([['unit', unit]]);
  const inputs = { document, library: { ...embedded.library, assemblies: definitions(unit) }, subAssemblies };
  const context: JointOccurrenceCommandContext = { inputs,
    view: { source: inputs, resolved: resolveAssembly(document, { library: inputs.library, subAssemblies }) },
    partDocument: () => null, resolveFace: () => ({ status: 'missing' }), resolveWeldGeometry: () => null, bodiesOf: () => [] };
  return { context, unit };
}

/** 一式が部分組立の定義を持たない 2 通り。 */
const WITHOUT_DEFINITION: readonly (readonly [string, Parameters<typeof fixture>[0]])[] = [
  ['定義の表が空', () => new Map<string, AssemblyDocument>()], ['定義の表が無い', () => undefined]];

describe('一式に部分組立の定義が無い時の、組の中の範囲', () => {
  it.each(WITHOUT_DEFINITION)(
    '%s: 範囲を作り、確定で定義を足して選んだ配置だけを変える', async (_name, definitions) => {
      const { context, unit } = await fixture(definitions);
      const scope = occurrenceEditScope(context, ['A', 'plate'], ['A', 'cover']);
      expect(scope?.ownerPath).toEqual(['A']);
      expect(scope?.context.inputs.document).toBe(unit);
      const next = scope?.commit(setVisible(unit, 'plate', false));
      const sources = next?.document.components.map(({ source }) => source.kind === 'subAssembly' ? source.assemblyRef : null) ?? [];
      const [changed, kept] = sources.map((ref) => next?.library.assemblies?.get(ref ?? ''));
      expect(changed?.components.map(({ visible }) => visible)).toEqual([false, true]);
      expect(kept).toBe(unit);
    });

  it('一式の定義が解いた時の定義と食い違う時は断る', async () => {
    const { context } = await fixture((unit) => new Map([['unit', { ...unit }]]));
    expect(occurrenceEditScope(context, ['A', 'plate'], ['A', 'cover'])).toBeNull();
  });
});
