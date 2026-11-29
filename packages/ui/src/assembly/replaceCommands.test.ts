import { readPcadaFile, writePcadaFile } from '@pointercad/io';
import { expressionValueFromNumber } from '@pointercad/expression';
import { resetTestStore } from '../store/testing/createTestStore.js';
import { useAppStore } from '../store/useAppStore.js';
import { confirmReplacementPreview, startReplaceFromAssemblyTool } from './replaceActions.js';
import { chooseFileForReplacementPreview } from './ReplacementPopover.js';
import {
  EMPTY_PART_LIBRARY,
  addComponent,
  applyAccessorySet,
  createAssemblyDocument,
  createAssemblyDocumentBundle,
  createComponentFor,
  createEmptyPartDocument,
  emptyEmbeddedPartAttachments,
  type AssemblyDocument,
  type EmbeddedPartAttachments,
  type PartLibrary,
  type MateTarget,
  PRODUCT_CATALOG_REGISTRY,
  buildStandardPartFromSource,
  createCatalogItemSource,
  joinRigidGroup,
  resolveAssembly,
} from '@pointercad/model';
import { describe, expect, it } from 'vitest';

import {
  confirmComponentReplacement,
  placeSubAssemblyBundle,
  prepareComponentReplacement,
} from './replaceCommands.js';

function importedAttachments(): EmbeddedPartAttachments {
  return {
    shapes: new Map([['shape-1', new Uint8Array([1, 2, 3])]]),
    meshes: new Map(),
    canvases: new Map([['canvas-1', new Uint8Array([4, 5])]]),
  };
}

function childBundle() {
  let child = createAssemblyDocument('子組');
  child = addComponent(
    child,
    createComponentFor(child, { kind: 'part', partRef: 'part-1' }, { partName: '板' }),
  );
  const attachments = importedAttachments();
  const library: PartLibrary = {
    parts: new Map([['part-1', createEmptyPartDocument()]]),
    attachments: new Map([['part-1', attachments]]),
    assemblies: new Map(),
    partFiles: [{
      ref: 'part-1',
      fileName: 'plate.pcad',
      path: 'parts/plate.pcad',
      contentHash: 'content',
      attachmentsDigest: 'attachments',
      importedAt: '2026-09-08T00:00:00.000Z',
    }],
  };
  return createAssemblyDocumentBundle(child, library);
}

function placeIntoEmpty() {
  return placeSubAssemblyBundle(
    createAssemblyDocument('親組'),
    EMPTY_PART_LIBRARY,
    childBundle(),
  );
}

describe('placeSubAssemblyBundle', () => {
  it('サブアセンブリを1部品として末尾へ置く', () => {
    const result = placeIntoEmpty();
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.components).toHaveLength(1);
    expect(result.component.source.kind).toBe('subAssembly');
  });

  it('置いた行には読み込んだ組の名前を使う', () => {
    const result = placeIntoEmpty();
    if (!result.ok) throw new Error(result.message);
    expect(result.component.name).toContain('子組');
  });

  it('最初に置いた組は通常の部品と同じく固定する', () => {
    const result = placeIntoEmpty();
    if (!result.ok) throw new Error(result.message);
    expect(result.component.fixed).toBe(true);
  });

  it('子組と部品文書をライブラリへ抱き込む', () => {
    const result = placeIntoEmpty();
    if (!result.ok || result.component.source.kind !== 'subAssembly') {
      throw new Error('サブアセンブリを置けませんでした');
    }
    expect(result.library.assemblies?.has(result.component.source.assemblyRef)).toBe(true);
    expect(result.library.parts.size).toBe(1);
  });

  it('既存のpart参照と重なると新しい参照へ写す', () => {
    const existing: PartLibrary = {
      ...EMPTY_PART_LIBRARY,
      parts: new Map([['part-1', createEmptyPartDocument()]]),
      attachments: new Map([['part-1', emptyEmbeddedPartAttachments()]]),
    };
    const result = placeSubAssemblyBundle(createAssemblyDocument('親組'), existing, childBundle());
    if (!result.ok || result.component.source.kind !== 'subAssembly') throw new Error('fixture');
    const stored = result.library.assemblies?.get(result.component.source.assemblyRef);
    expect(stored?.components[0].source).toEqual({ kind: 'part', partRef: 'part-2' });
    expect(result.library.parts.has('part-1')).toBe(true);
    expect(result.library.parts.has('part-2')).toBe(true);
  });

  it('添付も写したpart参照と同じ名前で残す', () => {
    const result = placeIntoEmpty();
    if (!result.ok) throw new Error(result.message);
    const ref = [...result.library.parts.keys()][0];
    expect(result.library.attachments.get(ref)?.shapes.get('shape-1'))
      .toEqual(new Uint8Array([1, 2, 3]));
    expect(result.library.attachments.get(ref)?.canvases.get('canvas-1'))
      .toEqual(new Uint8Array([4, 5]));
  });

  it('元ファイルの記録も写したpart参照へそろえる', () => {
    const result = placeIntoEmpty();
    if (!result.ok) throw new Error(result.message);
    expect(result.library.partFiles).toHaveLength(1);
    expect(result.library.partFiles[0]).toMatchObject({
      ref: [...result.library.parts.keys()][0],
      fileName: 'plate.pcad',
      path: 'parts/plate.pcad',
    });
  });

  it('入力した親文書とライブラリを変更しない', () => {
    const parent = createAssemblyDocument('親組');
    const library = EMPTY_PART_LIBRARY;
    const result = placeSubAssemblyBundle(parent, library, childBundle());
    expect(result.ok).toBe(true);
    expect(parent.components).toEqual([]);
    expect(library.parts.size).toBe(0);
    expect(library.assemblies?.size).toBe(0);
  });

  it('読み込んだ子組の参照も変更しない', () => {
    const bundle = childBundle();
    const before = bundle.document.components[0].source;
    const result = placeSubAssemblyBundle(createAssemblyDocument('親組'), EMPTY_PART_LIBRARY, bundle);
    expect(result.ok).toBe(true);
    expect(bundle.document.components[0].source).toEqual(before);
  });

  it('入れ子の子組参照も衝突しない名前へ一緒に写す', () => {
    const grandchild = createAssemblyDocument('孫組');
    let child = createAssemblyDocument('子組');
    child = addComponent(
      child,
      createComponentFor(child, { kind: 'subAssembly', assemblyRef: 'assembly-1' }, {
        partName: '孫組',
      }),
    );
    const bundle = createAssemblyDocumentBundle(child, {
      ...EMPTY_PART_LIBRARY,
      assemblies: new Map([['assembly-1', grandchild]]),
    });
    const existing = {
      ...EMPTY_PART_LIBRARY,
      assemblies: new Map([['assembly-1', createAssemblyDocument('既存')]]),
    };
    const result = placeSubAssemblyBundle(createAssemblyDocument('親組'), existing, bundle);
    if (!result.ok || result.component.source.kind !== 'subAssembly') throw new Error('fixture');
    const storedRoot = result.library.assemblies?.get(result.component.source.assemblyRef);
    expect(storedRoot?.components[0].source).toEqual({
      kind: 'subAssembly',
      assemblyRef: 'assembly-2',
    });
    expect(result.component.source.assemblyRef).toBe('assembly-3');
  });

  it('読み直して物の同一性が変わっても現在の保存内容なら自分自身として断る', () => {
    const parent = createAssemblyDocument('親組');
    const copied = { ...parent };
    const result = placeSubAssemblyBundle(
      parent,
      EMPTY_PART_LIBRARY,
      createAssemblyDocumentBundle(copied),
      parent,
    );
    expect(result).toEqual({ ok: false, message: 'このアセンブリは自分自身を含んでいます。' });
  });

  it('別に作った同名・同じローカルIDの組は置ける', () => {
    const parent = createAssemblyDocument('同名');
    const child = createAssemblyDocument('同名');
    expect(placeSubAssemblyBundle(
      parent,
      EMPTY_PART_LIBRARY,
      createAssemblyDocumentBundle(child),
    ).ok).toBe(true);
  });
});

function replacementDocument(targetKind: 'origin' | 'face'): AssemblyDocument {
  let document = createAssemblyDocument('置換');
  document = addComponent(
    document,
    createComponentFor(document, { kind: 'part', partRef: 'old' }, { partName: '旧' }),
  );
  document = addComponent(
    document,
    createComponentFor(document, { kind: 'part', partRef: 'other' }, { partName: '相手' }),
  );
  const a: MateTarget = targetKind === 'origin'
    ? { kind: 'origin', componentId: 'component-1', element: 'origin' }
    : {
        kind: 'subShape',
        componentId: 'component-1',
        ref: {
          bodyFeatureId: 'solid-1',
          index: 0,
          fingerprint: {
            kind: 'face',
            surfaceKind: 'plane',
            area: 100,
            position: [0, 0, 0],
            axis: [0, 0, 1],
            radius: null,
          },
        },
      };
  return {
    ...document,
    mates: [{
      id: 'mate-1',
      name: '一致1',
      kind: 'coincident',
      a,
      b: { kind: 'origin', componentId: 'component-2', element: 'origin' },
      flipped: false,
      suppressed: false,
    }],
  };
}

describe('部品置換の予告と確定', () => {
  it('選び直せない面の予告と確定に同じ新しい部品名が入り、元の文書には元の名前が残る', () => {
    const before = replacementDocument('face');
    const source = { kind: 'part', partRef: 'new' } as const;
    const prepared = prepareComponentReplacement(before, 'component-1', source, [], { before: '旧', after: '新' });
    if (prepared === null) throw new Error('置換を予告できませんでした');
    expect(prepared.requiresConfirmation).toBe(true);
    expect(prepared.plan.unresolvedIds).toEqual(['mate-1']);
    expect(prepared.plan.after.components[0].name).toBe('新:1');
    const confirmed = confirmComponentReplacement(prepared);
    expect(confirmed).toBe(prepared.plan.after);
    expect(confirmed.components[0]).toMatchObject({ name: '新:1', source });
    expect(prepared.plan.before).toBe(before);
    expect(before.components[0].name).toBe('旧:1');
  });

  it('全対象を選び直せると余計な確認を要求しない', () => {
    const prepared = prepareComponentReplacement(
      replacementDocument('origin'),
      'component-1',
      { kind: 'part', partRef: 'new' },
      [],
    );
    expect(prepared?.requiresConfirmation).toBe(false);
  });

  it('選び直せない面があると確認を要求する', () => {
    const prepared = prepareComponentReplacement(
      replacementDocument('face'),
      'component-1',
      { kind: 'part', partRef: 'new' },
      [],
    );
    expect(prepared?.requiresConfirmation).toBe(true);
    expect(prepared?.plan.unmatchedCount).toBe(1);
  });

  it('予告だけでは文書を変更しない', () => {
    const before = replacementDocument('origin');
    prepareComponentReplacement(before, 'component-1', { kind: 'part', partRef: 'new' }, []);
    expect(before.components[0].source).toEqual({ kind: 'part', partRef: 'old' });
  });

  it('確定すると予告済みの文書をそのまま返す', () => {
    const prepared = prepareComponentReplacement(
      replacementDocument('origin'),
      'component-1',
      { kind: 'part', partRef: 'new' },
      [],
    );
    if (prepared === null) throw new Error('置換を予告できませんでした');
    expect(confirmComponentReplacement(prepared)).toBe(prepared.plan.after);
    expect(confirmComponentReplacement(prepared).components[0].source)
      .toEqual({ kind: 'part', partRef: 'new' });
  });
});


it('正規の両端取付を再読し、下端だけを既存の差し替えで交換する', async () => {
  resetTestStore();
  const registry = PRODUCT_CATALOG_REGISTRY;
  await registry.ensure(['pipe-frame', 'pipe-frame-cap', 't-slot-caster']);
  const frame = registry.loaded('pipe-frame'), caps = registry.loaded('pipe-frame-cap');
  const frameRow = frame?.rows.find(row => row.key === 'pipe-28-standard');
  const capRow = caps?.rows.find(row => row.key === 'p28-insert-cap-q28x28x3-mix');
  if (frame === undefined || caps === undefined || frameRow === undefined || capRow === undefined) throw new Error('missing rows');
  const cover = capRow.dims.height;
  const length = 240;
  const frameSource = createCatalogItemSource(frame, frameRow, { length: '2 * 120' });
  let bare = createAssemblyDocument('脚端');
  bare = addComponent(bare, createComponentFor(bare, frameSource, { placement: {
    position: [expressionValueFromNumber(0), expressionValueFromNumber(0), expressionValueFromNumber(length)],
    rotation: [1, 0, 0, 0],
  } }));
  bare = addComponent(bare, createComponentFor(bare, frameSource, { placement: {
    position: [expressionValueFromNumber(80), expressionValueFromNumber(0), expressionValueFromNumber(length)],
    rotation: [1, 0, 0, 0],
  } }));
  const host = bare.components[0];
  const attached = applyAccessorySet(bare, host.id, 'frame-end-caps', {
    itemKey: capRow.key, ends: 'both', endReference: 'member',
  });
  if (!attached.ok) throw new Error(attached.reason);
  const [upper, lower] = attached.value.componentIds;
  const originalMate = replacementDocument('origin').mates[0];
  const fixture: AssemblyDocument = { ...attached.value.document, mates: [{ ...originalMate,
    a: { kind: 'origin', componentId: host.id, element: 'xy' },
    b: { kind: 'origin', componentId: bare.components[1].id, element: 'xy' },
  }] };
  const firstRead = await readPcadaFile(await writePcadaFile(fixture, { savedAt: '2026-11-27T00:00:00Z' }));
  if (!firstRead.ok) throw new Error('could not reopen attached caps');
  const before = firstRead.document;
  const state = useAppStore.getState();
  const openForReplacement = (document: AssemblyDocument): void => {
    state.openAssembly(document);
    const resolved = resolveAssembly(document, { standardPart: buildStandardPartFromSource });
    useAppStore.setState({ assemblyView: { sourceDocument: document, resolved, bodies: new Map(), appearances: new Map(),
      diagnosis: null, mateTargetErrors: new Map() }, isComputing: false });
    state.setSelection([lower]);
  };
  const duplicated = { ...fixture, accessorySets: fixture.accessorySets?.map(record => ({
    ...record, accessories: record.accessories.map(accessory => ({ ...accessory, componentId: lower })),
  })) };
  const oldRead = await readPcadaFile(await writePcadaFile(duplicated));
  if (!oldRead.ok) throw new Error('legacy duplicate cap record must remain readable');
  expect(oldRead.document.accessorySets?.[0].accessories.map(entry => entry.componentId)).toEqual([lower, lower]);
  openForReplacement(oldRead.document);
  await startReplaceFromAssemblyTool();
  expect(useAppStore.getState().assemblyReplacementPreview?.refusal?.key).toBe('assembly.replace.endCapUnavailable');
  confirmReplacementPreview();
  expect(useAppStore.getState().assembly).toBe(oldRead.document);
  let fileChoices = 0;
  await chooseFileForReplacementPreview((): Promise<void> => {
    fileChoices += 1;
    return Promise.resolve();
  });
  expect(fileChoices).toBe(1);
  expect(useAppStore.getState().assembly).toBe(oldRead.document);
  openForReplacement(before);
  await startReplaceFromAssemblyTool();
  expect(useAppStore.getState().assembly).toBe(before);
  expect(useAppStore.getState().assemblyReplacementPreview?.prepared?.endCapLengthChange).toEqual({
    before: length, after: length + cover,
  });
  confirmReplacementPreview();
  const after = useAppStore.getState().assembly;
  if (after === null) throw new Error('missing result');
  expect(after.components[1]).toBe(before.components[1]);
  expect(after.components.find(component => component.id === upper)).toEqual(before.components.find(component => component.id === upper));
  expect(after.components[0]).toMatchObject({ id: host.id, source: { options: { length: `(2 * 120) + ${cover}` } },
    placement: host.placement });
  expect(after.components.find(component => component.id === lower)).toMatchObject({
    rigidGroupId: after.components[0].rigidGroupId, source: { options: { family: 't-slot-caster' } },
  });
  expect(after.mates).toBe(before.mates);
  expect(after.accessorySets).toEqual([{ ...before.accessorySets?.[0], accessories: [{ componentId: upper, role: 'startCap' }],
    choices: { itemKey: capRow.key, ends: 'start', endReference: 'member' } }]);
  state.undoAssembly(); expect(useAppStore.getState().assembly).toEqual(before);
  state.redoAssembly(); expect(useAppStore.getState().assembly).toEqual(after);
  const reopened = await readPcadaFile(await writePcadaFile(after, { savedAt: '2026-11-27T00:00:00Z' }));
  if (!reopened.ok) throw new Error('could not reopen');
  expect(reopened.document.components).toEqual(after.components);
  expect(reopened.document.accessorySets).toEqual(after.accessorySets);
  expect(reopened.document.mates).toEqual(before.mates);
});

it('同じ規格キーだけをまとめて置換し、別仕様・姿勢・取付参照と履歴を保つ', async () => {
  resetTestStore();
  const registry = PRODUCT_CATALOG_REGISTRY;
  await registry.ensure(['connector-box', 'pipe-frame']);
  const holders = registry.loaded('connector-box'), frame = registry.loaded('pipe-frame');
  const standard = holders?.rows.find(row => row.key === 'pipe-holder-55x37.4x30-al-fe-68g');
  const conductive = holders?.rows.find(row => row.key === 'pipe-holder-55x37.4x30-al-fe-69g');
  const frameRow = frame?.rows.find(row => row.key === 'pipe-28-standard');
  if (holders === undefined || frame === undefined || standard === undefined || conductive === undefined || frameRow === undefined) {
    throw new Error('missing catalog rows');
  }
  const frameSource = createCatalogItemSource(frame, frameRow, { length: '500' });
  const original = createCatalogItemSource(holders, standard);
  const target = createCatalogItemSource(holders, conductive);
  let before = createAssemblyDocument('取付済みの部品');
  before = addComponent(before, createComponentFor(before, original));
  const reversed = createComponentFor(before, original, { placement: {
    position: [expressionValueFromNumber(120), expressionValueFromNumber(24), expressionValueFromNumber(50)],
    rotation: [0, 0, 1, 0],
  } });
  before = addComponent(before, { ...reversed, name: '反転した部品' });
  for (const source of [target, frameSource, frameSource]) before = addComponent(before, createComponentFor(before, source));
  before = joinRigidGroup(before, [before.components[0].id, before.components[3].id]);
  before = joinRigidGroup(before, [before.components[1].id, before.components[4].id]);
  const mate = replacementDocument('face').mates[0];
  before = { ...before, mates: [{ ...mate, b: { ...mate.b, componentId: before.components[3].id } }] };
  const state = useAppStore.getState();
  state.openAssembly(before);
  useAppStore.setState({ isComputing: false });
  state.setSelection([before.components[0].id]);
  await startReplaceFromAssemblyTool();
  expect(useAppStore.getState().assembly).toBe(before);
  expect(useAppStore.getState().assemblyReplacementPreview?.prepared?.catalogBatchCount).toBe(2);
  confirmReplacementPreview();
  const after = useAppStore.getState().assembly;
  if (after === null) throw new Error('missing replacement');
  expect(after.components.map(component => component.source)).toEqual([target, target, target, frameSource, frameSource]);
  expect(after.components.map(component => component.placement)).toEqual(before.components.map(component => component.placement));
  expect(after.components.map(component => component.rigidGroupId)).toEqual(before.components.map(component => component.rigidGroupId));
  expect(after.components[1].name).toBe('反転した部品');
  expect(after.components[2]).toBe(before.components[2]);
  expect(after.mates).toBe(before.mates);
  state.undoAssembly(); expect(useAppStore.getState().assembly).toEqual(before);
  state.redoAssembly(); expect(useAppStore.getState().assembly).toEqual(after);
  const reopened = await readPcadaFile(await writePcadaFile(after, { savedAt: '2026-11-27T00:00:00Z' }));
  if (!reopened.ok) throw new Error('could not reopen replacement');
  expect(reopened.document.components).toEqual(after.components);
  expect(reopened.document.mates).toEqual(before.mates);

  const incompatible = { ...before, components: before.components.map((component, index) => index === 1
    ? { ...component, source: { ...original, generatorRevision: 'unrelated' } } : component) };
  state.openAssembly(incompatible);
  useAppStore.setState({ isComputing: false });
  state.setSelection([before.components[0].id]);
  await startReplaceFromAssemblyTool();
  expect(useAppStore.getState().assembly).toBe(incompatible);
  expect(useAppStore.getState().assemblyReplacementPreview?.refusal?.key).toBe('assembly.replace.catalogBatchUnavailable');
  confirmReplacementPreview();
  expect(useAppStore.getState().assembly).toBe(incompatible);
  let fileChoices = 0;
  await chooseFileForReplacementPreview((): Promise<void> => {
    fileChoices += 1;
    return Promise.resolve();
  });
  expect(fileChoices).toBe(1);
  expect(useAppStore.getState().assemblyReplacementPreview).toBeNull();
  expect(useAppStore.getState().assembly).toBe(incompatible);
});
