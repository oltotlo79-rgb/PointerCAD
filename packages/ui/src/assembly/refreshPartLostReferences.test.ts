/**
 * 部品の元の取り込み直しで外れた作図面の結び付けを、名つきで 1 回知らせる(X-31)。画面の口(startRefreshPartSource)を本物の
 * 読み書きで通し、元に戻すと結び付けも戻る事を確かめる。
 */
import { expressionValueFromNumber } from '@pointercad/expression';
import { readDocumentBundle, writeDocumentBundle } from '@pointercad/io';
import {
  addComponent, appendSolid, createAssemblyDocument, createComponentFor, createEmptyPartDocument, createPartDocumentBundle,
  createPrimitiveFeature, embedPart, emptyEmbeddedPartAttachments, EMPTY_PART_LIBRARY, replacePartDocument,
  type AssemblyDocument, type ContextReferenceLink, type PartDocument, type PartLibrary, type ReferenceFeature, type SubShapeRef,
} from '@pointercad/model';
import { beforeEach, describe, expect, it } from 'vitest';

import { messageText } from '../i18n/failureMessage.js';
import { resetTestStore } from '../store/testing/createTestStore.js';
import { useAppStore } from '../store/useAppStore.js';
import { startRefreshPartSource } from './replaceActions.js';

beforeEach(resetTestStore);

const PLATE_ID = 'part-uuid:11111111-1111-4111-8111-111111111111';
const BASE_ID = 'part-uuid:33333333-3333-4333-8333-333333333333';
const state = () => useAppStore.getState();
const notice = (): string | null => {
  const { fileMessage } = state();
  return fileMessage === null ? null : messageText(fileMessage);
};
const lostText = (count: number, names: string): string =>
  `部品の変更で、アセンブリの中の参照 ${String(count)} 件が外れました(${names})。元に戻すと参照も戻ります。必要なら参照を作り直してください。`;

/** 3 つの基準点と、それで決まる作図面「合わせ面 n」。`second` は 2 つ目の点の id。 */
function planeOf(serial: number, second = `point-${String(serial)}-2`): readonly ReferenceFeature[] {
  const ids = [1, 2, 3].map(index => `point-${String(serial)}-${String(index)}`);
  return [...ids.map((id, index): ReferenceFeature => ({ id, name: id, visible: true, kind: 'referencePoint',
    definition: { kind: 'coordinate', at: { mode: 'absolute', x: expressionValueFromNumber(index === 1 ? 10 : 0),
      y: expressionValueFromNumber(index === 2 ? 10 : 0), z: expressionValueFromNumber(serial) } } })),
  { id: `plane-${String(serial)}`, name: `合わせ面${String(serial)}`, visible: true, kind: 'referencePlane', plane: { kind: 'threePoints',
    p1: { kind: 'point', pointId: ids[0] }, p2: { kind: 'point', pointId: second }, p3: { kind: 'point', pointId: ids[2] } } }];
}

const plate = (references: readonly ReferenceFeature[]): PartDocument =>
  ({ ...createEmptyPartDocument(), id: PLATE_ID, name: '板', references });

const FACE: SubShapeRef = { bodyFeatureId: 'box-1', index: 0,
  fingerprint: { kind: 'face', surfaceKind: 'plane', area: 1, position: [0, 0, 0], axis: [0, 0, 1], radius: null },
  origin: { version: 1, shapeKind: 'face', identity: { kind: 'box-face', featureId: 'box-1', role: 'top' } } };

/** 板(component-1、part-1)の作図面 n を、台(component-2、part-2)の面に合わせる結び付け。 */
const link = (serial: number): ContextReferenceLink => ({ id: `link-${String(serial)}`, targetComponentId: 'component-1',
  targetReferenceId: `plane-${String(serial)}`, sourceComponentId: 'component-2', source: FACE,
  plane: { targetPartRef: 'part-1', targetPartId: PLATE_ID, sourcePartRef: 'part-2', sourcePartId: BASE_ID,
    pointIds: [`point-${String(serial)}-1`, `point-${String(serial)}-2`, `point-${String(serial)}-3`] } });

/** 作図面 `serials` を持つ板と、箱を持つ台の組立。 */
async function unit(serials: readonly number[], contextReferences: readonly ContextReferenceLink[]):
  Promise<{ readonly document: AssemblyDocument; readonly library: PartLibrary }> {
  const empty = createEmptyPartDocument();
  const base: PartDocument = { ...appendSolid(empty, { ...createPrimitiveFeature(empty, 'box'), id: 'box-1' }), id: BASE_ID };
  const first = await embedPart(EMPTY_PART_LIBRARY, plate(serials.flatMap(serial => planeOf(serial))), 'plate.pcad', '');
  const second = await embedPart(first.library, base, 'base.pcad', '');
  let document = createAssemblyDocument('unit');
  for (const [partRef, name] of [[first.partRef, '板'], [second.partRef, '台']] as const) {
    document = addComponent(document, { ...createComponentFor(document, { kind: 'part', partRef }), name });
  }
  return { document: { ...document, contextReferences }, library: second.library };
}

async function openUnit(serials: readonly number[], contextReferences: readonly ContextReferenceLink[]): Promise<void> {
  const { document, library } = await unit(serials, contextReferences);
  state().openAssembly(document, library);
}

/** 根の部品(既定は板)の「元の部品を取り込み直す」で、`next` を保存したファイルを選ぶ。 */
async function refresh(next: PartDocument, componentId = 'component-1'): Promise<void> {
  useAppStore.setState({ isComputing: false });
  const bytes = await writeDocumentBundle(createPartDocumentBundle(next, emptyEmbeddedPartAttachments()));
  await startRefreshPartSource(componentId, {
    choose: () => Promise.resolve({ kind: 'pcad', fileName: 'plate.pcad', bytes }),
    read: picked => readDocumentBundle(picked, 'part'),
    replace: (library, partRef, document, attachments) => replacePartDocument(library, partRef, document, { attachments }),
  });
}

const refreshedPlate = (): PartDocument | undefined => state().assemblyLibrary.parts.get('part-1');

describe('部品の取り込み直しで外れる作図面の結び付けの知らせ', () => {
  it.each<[string, readonly ReferenceFeature[]]>([
    ['作図面が無い', []],
    ['作図面を決める点が違う', [...planeOf(1, 'point-2-2'), ...planeOf(2)]],
    ['作図面を決める点が無い', planeOf(1).filter(({ id }) => id !== 'point-1-2')],
    ['作図面が 3 点の形でなくなる', planeOf(1).map((feature): ReferenceFeature => feature.kind !== 'referencePlane' ? feature
      : { ...feature, plane: { kind: 'workPlane', planeId: 'xy', offset: expressionValueFromNumber(5) } })],
  ])('新しい中身で%sと、前の名で知らせ、元に戻すと結び付けが戻って知らせは消える', async (_case, references) => {
    await openUnit([1], [link(1)]);
    await refresh(plate(references));
    expect(refreshedPlate()?.references.map(({ id }) => id)).toEqual(references.map(({ id }) => id));
    expect(state().assembly?.contextReferences).toEqual([]);
    expect(notice()).toBe(lostText(1, '板 の 合わせ面1'));
    state().undo();
    expect(state().assembly?.contextReferences).toEqual([link(1)]);
    expect(notice()).toBeNull();
    state().redo();
    expect(state().assembly?.contextReferences).toEqual([]);
    expect(notice()).toBeNull();
  });

  it('4 件からは先頭の 3 件だけ名を並べ、残りは数で知らせる', async () => {
    await openUnit([1, 2, 3, 4], [1, 2, 3, 4].map(link));
    await refresh(plate([]));
    expect(notice()).toBe(lostText(4, '板 の 合わせ面1、板 の 合わせ面2、板 の 合わせ面3 ほか 1 件'));
  });

  it('作図面と点が残る取り込み直しでは、結び付けが残って知らせない', async () => {
    await openUnit([1], [link(1)]);
    await refresh(plate([...planeOf(1), ...planeOf(2)]));
    expect(refreshedPlate()?.references).toHaveLength(8);
    expect(state().assembly?.contextReferences).toEqual([link(1)]);
    expect(notice()).toBeNull();
  });

  it('基準点 1 つの結び付けは、その点が無くなっても残り、知らせに数えない', async () => {
    const point: ContextReferenceLink = { id: 'link-point', targetComponentId: 'component-1', targetReferenceId: 'point-2-1',
      sourceComponentId: 'component-2', source: FACE };
    await openUnit([1, 2], [link(1), point]);
    await refresh(plate([]));
    expect(state().assembly?.contextReferences).toEqual([point]);
    expect(notice()).toBe(lostText(1, '板 の 合わせ面1'));
  });

  it('面を貸す元の部品の取り込み直しで面が無くなっても、結び付けは印が付いて残り、知らせない', async () => {
    await openUnit([1], [link(1)]);
    await refresh({ ...createEmptyPartDocument(), id: BASE_ID }, 'component-2');
    expect(state().assemblyLibrary.parts.get('part-2')?.solids).toEqual([]);
    expect(state().assembly?.contextReferences).toEqual([{ ...link(1), plane: { ...link(1).plane, sourceInvalidated: true } }]);
    expect(notice()).toBeNull();
  });

  it('根から部分組立の中を指す結び付けと、部分組立の中の結び付けも数え、置いた数や置いていない部分組立では数を増やさない', async () => {
    const child = await unit([1, 2], [link(1)]);
    let document = createAssemblyDocument('parent');
    for (const source of child.document.components) {
      document = addComponent(document, { ...createComponentFor(document, source.source), name: `根の${source.name}` });
    }
    for (const name of ['組1', '組2']) {
      document = addComponent(document, { ...createComponentFor(document, { kind: 'subAssembly', assemblyRef: 'sub-1' }), name });
    }
    const outer: ContextReferenceLink = { ...link(2), targetComponentId: 'component-3', targetPath: ['component-1'] };
    state().openAssembly({ ...document, contextReferences: [outer] },
      { ...child.library, assemblies: new Map([['sub-1', child.document], ['unplaced', child.document]]) });
    const nested = () => state().assemblyLibrary.assemblies?.get('sub-1')?.contextReferences;
    await refresh(plate([]));
    expect(state().assembly?.contextReferences).toEqual([]);
    expect(nested()).toEqual([]);
    expect(notice()).toBe(lostText(2, '組1 / 板 の 合わせ面2、板 の 合わせ面1'));
    state().undo();
    expect(state().assembly?.contextReferences).toEqual([outer]);
    expect(nested()).toEqual([link(1)]);
  });

  it('別の部品のファイルを選んで断られた時は、結び付けを変えず、断りの文だけを出す', async () => {
    await openUnit([1], [link(1)]);
    await refresh({ ...plate([]), id: 'part-uuid:22222222-2222-4222-8222-222222222222' });
    expect(state().assembly?.contextReferences).toEqual([link(1)]);
    expect(state().fileMessage?.key).toBe('assembly.refresh.foreignDocument');
  });
});
