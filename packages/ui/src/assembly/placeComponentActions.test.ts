import {
  addComponent,
  createAssemblyDocument,
  createAssemblyDocumentBundle,
  createComponentFor,
  createEmptyPartDocument,
  createPartDocumentBundle,
  DEFAULT_APPEARANCE,
  EMPTY_PART_LIBRARY,
  embedPart,
  emptyEmbeddedPartAttachments,
  resolveAssembly,
  setFixed,
} from '@pointercad/model';
import { concatZipParts, encodeSaveDocument, readDocumentBundle, writeDocumentBundle } from '@pointercad/io';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { saveAssembly } from '../file/assemblyFile.js';
import type { FileGateway } from '../file/fileGateway.js';
import { issuePlacementPreview } from './placementPreviewSettlement.js';
import { assemblyBuildReadiness, chooseAssemblyBuild } from '../shell/menus/assemblyToolActions.js';
import { resetTestStore } from '../store/testing/createTestStore.js';
import { useAppStore } from '../store/useAppStore.js';
import {
  cancelPlaceComponent,
  commitPlaceComponent,
  deleteSelectedComponents,
  duplicateSelectedComponent,
  placementRotationAtCommit,
  updatePlaceComponentAngle,
  startPlaceComponent,
  toggleSelectedFixed,
  toggleSelectedVisible,
  updatePlaceComponentSource,
} from './placeComponentActions.js';
import { placementFromSources } from './placeComponent.js';

type PlaceComponentDeps = NonNullable<Parameters<typeof startPlaceComponent>[0]>;

const attachments = emptyEmbeddedPartAttachments();

function deferred<T>(): { readonly promise: Promise<T>; readonly settle: (value: T) => void } {
  let settleValue: (value: T) => void = () => undefined;
  const promise = new Promise<T>((resolve) => { settleValue = resolve; });
  return { promise, settle: (value) => settleValue(value) };
}

function dependencies(part = createEmptyPartDocument()): PlaceComponentDeps {
  return {
    choose: () => Promise.resolve({ kind: 'pcad', fileName: '箱.pcad', bytes: new Uint8Array([1]) }),
    read: () => Promise.resolve({
      ok: true,
      bundle: createPartDocumentBundle(part, attachments),
      savedAt: '2026-09-07T00:00:00.000Z',
    }),
    embed: (library, document, fileName, path, options) =>
      embedPart(library, document, fileName, path, options),
  };
}

function openEmptyAssembly(): void {
  useAppStore.getState().openAssembly(createAssemblyDocument('組立'));
}

async function ready(deps = dependencies()): Promise<PlaceComponentDeps> {
  await startPlaceComponent(deps);
  expect(useAppStore.getState().assemblyPlacement?.kind).toBe('ready');
  return deps;
}

function enterSources(sources: readonly [string, string, string]): void {
  for (const index of [0, 1, 2] as const) updatePlaceComponentSource(index, sources[index]);
}

beforeEach(resetTestStore);

describe('部品配置の非同期入口', () => {
  it('XYZ式はストアで更新し、新しい要求・取消・確定・文書切替・Undoで破棄する', async () => {
    openEmptyAssembly();
    const deps = await ready();
    enterSources(['10*2', '3', '-4']);
    expect(useAppStore.getState().assemblyPlacement).toMatchObject({
      kind: 'ready', sources: ['10*2', '3', '-4'],
    });
    await ready(deps);
    // 新しい要求の欄は 0 から始まる(空欄ではない。UI の点検の指摘 20)。
    expect(useAppStore.getState().assemblyPlacement).toMatchObject({
      kind: 'ready', sources: ['0', '0', '0'],
    });
    enterSources(['1', '2', '3']);
    cancelPlaceComponent();
    expect(useAppStore.getState().assemblyPlacement).toBeNull();
    await ready(deps);
    enterSources(['4', '5', '6']);
    await commitPlaceComponent(deps);
    expect(useAppStore.getState().assemblyPlacement).toBeNull();

    await ready(deps);
    enterSources(['7', '8', '9']);
    useAppStore.getState().undo();
    expect(useAppStore.getState().assemblyPlacement).toBeNull();

    await ready(deps);
    enterSources(['10', '11', '12']);
    useAppStore.getState().openAssembly(createAssemblyDocument('別の組立'));
    expect(useAppStore.getState().assemblyPlacement).toBeNull();
  });

  it('ファイル選択の取消で文書・ライブラリ・履歴・保存先を変えない', async () => {
    openEmptyAssembly();
    let cleared = 0;
    const gateway = {
      ...useAppStore.getState().fileGateway,
      hasSaveTarget: () => true,
      clearSaveTarget: () => { cleared += 1; },
    };
    useAppStore.setState({ fileGateway: gateway });
    useAppStore.getState().setAssemblyFileState('現在.pcada', null);
    const before = useAppStore.getState();
    await startPlaceComponent({ ...dependencies(), choose: () => Promise.resolve(null) });
    const after = useAppStore.getState();
    expect(after.assembly).toBe(before.assembly);
    expect(after.assemblyLibrary).toBe(before.assemblyLibrary);
    expect(after.assemblyUndoStack).toBe(before.assemblyUndoStack);
    expect(after.assemblyFileName).toBe('現在.pcada');
    expect(after.fileGateway).toBe(gateway);
    expect(after.fileGateway.hasSaveTarget()).toBe(true);
    expect(cleared).toBe(0);
    expect(after.assemblyPlacement).toBeNull();
  });

  it('原点配置をapplyAssembly 1回ぶんのUndo段へ確定する', async () => {
    openEmptyAssembly();
    const deps = await ready();
    await commitPlaceComponent(deps);
    const state = useAppStore.getState();
    expect(state.assembly?.components).toHaveLength(1);
    expect(state.assembly?.components[0].fixed).toBe(true);
    expect(state.assembly?.components[0].placement.rotation).toEqual([0, 0, 0, 1]);
    expect(state.assemblyUndoStack?.past).toHaveLength(1);
    state.undo();
    expect(useAppStore.getState().assembly?.components).toHaveLength(0);
    expect(useAppStore.getState().assemblyLibrary.partFiles).toHaveLength(0);
    useAppStore.getState().redo();
    expect(useAppStore.getState().assembly?.components).toHaveLength(1);
    expect(useAppStore.getState().assemblyLibrary.partFiles).toHaveLength(1);
  });

  it('「3D で押して入れる」で回して押した向き(R-05)で置く。位置は欄の式のまま、元に戻す 1 回で戻る', async () => {
    openEmptyAssembly();
    const deps = await ready();
    const state = () => useAppStore.getState();
    state().toggleComponentPick('placementPoint', [], { kind: 'partFile' });
    expect(state().turnPlacement({ axis: 2, angleDeg: 90 })).toBe(true);
    expect(state().answerComponentPickPoint([20, -40, 0])).toBe(true);
    enterSources(['20+5', '-40', '0']);
    // 欄を打ち直しても、移した向きは窓に残る。
    expect(state().assemblyPlacement).toMatchObject({
      kind: 'ready', sources: ['20+5', '-40', '0'], placementRotation: { turns: [{ axis: 2, angleDeg: 90 }], pending: null },
    });
    await commitPlaceComponent(deps);
    const placed = state().assembly?.components[0];
    expect(placed?.placement.position.map((value) => value.source)).toEqual(['20+5', '-40', '0']);
    // Z 軸の 90°: (0, 0, sin45°, cos45°)。
    const expected = [0, 0, Math.SQRT1_2, Math.SQRT1_2];
    expected.forEach((value, index) => { expect(placed?.placement.rotation[index]).toBeCloseTo(value, 12); });
    expect(state().assemblyPlacement).toBeNull();
    expect(state().assemblyUndoStack?.past).toHaveLength(1);
    state().undo();
    expect(state().assembly?.components).toHaveLength(0);
  });

  it('部品ファイルは任意の軸の角度を式で指定でき、無効な角度では確定しない', async () => {
    openEmptyAssembly();
    const deps = await ready();
    updatePlaceComponentAngle(0, 'sin(');
    expect(await commitPlaceComponent(deps)).toMatchObject({ ok: false });
    expect(useAppStore.getState().assembly?.components).toHaveLength(0);
    updatePlaceComponentAngle(0, '45*2');
    updatePlaceComponentAngle(1, '180/2');
    await commitPlaceComponent(deps);
    const placed = useAppStore.getState().assembly?.components[0];
    [0.5, 0.5, -0.5, 0.5].forEach((value, index) => {
      expect(placed?.placement.rotation[index]).toBeCloseTo(value, 12);
    });
  });

  it('点を押さずに確定しても、開いている頼みの今の回し(仮の姿の向き。途中の回しは決めて足す)で置き、頼みを閉じる(R-05)', async () => {
    openEmptyAssembly();
    const deps = await ready();
    const state = () => useAppStore.getState();
    state().toggleComponentPick('placementPoint', [], { kind: 'partFile' });
    expect(state().turnPlacement({ axis: 1, angleDeg: 90 })).toBe(true);
    expect(state().previewPlacementTurn({ axis: 2, angleDeg: 90 })).toBe(true);
    // 点を押していないので窓には移っていないが、「置く」と窓の文が使う向きは今の回し。
    expect(state().assemblyPlacement).toMatchObject({ kind: 'ready', sources: ['0', '0', '0'] });
    expect(state().assemblyPlacement).not.toHaveProperty('placementRotation');
    expect(placementRotationAtCommit(state())).toEqual({ turns: [{ axis: 1, angleDeg: 90 }, { axis: 2, angleDeg: 90 }], pending: null });
    await commitPlaceComponent(deps);
    const placed = state().assembly?.components[0];
    expect(placed?.placement.position.map((value) => value.source)).toEqual(['0', '0', '0']);
    // Y 軸の 90° の後に Z 軸の 90°(後の回しを左から掛ける): (0, 0, s, s)·(0, s, 0, s) = (−½, ½, ½, ½)、s = √½。
    const expected = [-0.5, 0.5, 0.5, 0.5];
    expected.forEach((value, index) => { expect(placed?.placement.rotation[index]).toBeCloseTo(value, 12); });
    expect(state().assemblyComponentPick).toBeNull();
    expect(state().assemblyPlacement).toBeNull();
  });

  it('押し直した頼みで回しを戻してから確定すると、窓に移した向きでなく今の回し(回さない)で置く(R-05)', async () => {
    openEmptyAssembly();
    const deps = await ready();
    const state = () => useAppStore.getState();
    state().toggleComponentPick('placementPoint', [], { kind: 'partFile' });
    expect(state().turnPlacement({ axis: 0, angleDeg: 90 })).toBe(true);
    expect(state().answerComponentPickPoint([5, 6, 7])).toBe(true);
    state().toggleComponentPick('placementPoint', [], { kind: 'partFile' });
    expect(state().undoPlacementTurn()).toBe(true);
    expect(placementRotationAtCommit(state())).toEqual({ turns: [], pending: null });
    await commitPlaceComponent(deps);
    const placed = state().assembly?.components[0];
    expect(placed?.placement.position.map((value) => value.source)).toEqual(['5', '6', '7']);
    expect(placed?.placement.rotation).toEqual([0, 0, 0, 1]);
  });

  it('部品のファイルの頼み(R-05)は窓を閉じると消え、開き直した窓では前の回しを使わず回さない向きで置く', async () => {
    openEmptyAssembly();
    const deps = await ready();
    const state = () => useAppStore.getState();
    // 取り消しを通らずに窓が閉じた時(履歴が空の時の元に戻す)の残りは、次に窓を開く時に消える。
    state().toggleComponentPick('placementPoint', [], { kind: 'partFile' });
    expect(state().turnPlacement({ axis: 2, angleDeg: 90 })).toBe(true);
    state().undo();
    expect(state().assemblyPlacement).toBeNull();
    await ready(deps);
    expect(state().assemblyComponentPick).toBeNull();
    // 取り消しでは、その場で消える。
    state().toggleComponentPick('placementPoint', [], { kind: 'partFile' });
    expect(state().turnPlacement({ axis: 0, angleDeg: 90 })).toBe(true);
    cancelPlaceComponent();
    expect(state().assemblyComponentPick).toBeNull();
    await ready(deps);
    expect(placementRotationAtCommit(state())).toBeUndefined();
    await commitPlaceComponent(deps);
    expect(state().assembly?.components[0]?.placement.rotation).toEqual([0, 0, 0, 1]);
  });

  it('再配置は古い仮表示の所有終了まで適用を保留し、取消後は後着で配置しない', async () => {
    openEmptyAssembly();
    const deps = await ready();
    await commitPlaceComponent(deps);
    const state = () => useAppStore.getState();
    const initial = state().assembly;
    const settlement = deferred<boolean>();
    const settlePlacementPreviews = vi.fn(() => settlement.promise);
    const retired = { resolve: () => Promise.resolve([]), resolvePlacementPreview: () => Promise.resolve([]), settlePlacementPreviews };
    useAppStore.setState({ assemblyReplacementRunner: retired });
    await ready(deps);
    await issuePlacementPreview(retired, createEmptyPartDocument(), emptyEmbeddedPartAttachments(), 'old-placement', () => false);
    enterSources(['30', '', '']);
    const revoked = commitPlaceComponent(deps);
    expect(state().assemblyPlacement?.kind).toBe('committing');
    expect(state().assembly).toBe(initial);
    cancelPlaceComponent();
    const replacement = { resolve: () => Promise.resolve([]), resolvePlacementPreview: () => Promise.resolve([]),
      settlePlacementPreviews: () => Promise.resolve(true) };
    useAppStore.setState({ assemblyReplacementRunner: replacement });
    await ready(deps);
    await issuePlacementPreview(replacement, createEmptyPartDocument(), emptyEmbeddedPartAttachments(), 'current-placement', () => false);
    enterSources(['40', '', '']);
    const current = commitPlaceComponent(deps);
    await expect(commitPlaceComponent(deps)).resolves.toBeNull();
    expect(state().assembly).toBe(initial);
    settlement.settle(true);
    await Promise.all([revoked, current]);
    expect(state().assembly?.components).toHaveLength(2);
    expect(state().assembly?.components[1]?.placement.position[0]).toMatchObject({ source: '40', value: 40 });
    state().undo();
    expect(state().assembly).toEqual(initial);
    settlePlacementPreviews.mockResolvedValue(false);
    const embedReady = deferred<void>();
    const latePreviewDeps: PlaceComponentDeps = { ...deps, embed: async (...args) => {
      await embedReady.promise;
      return deps.embed(...args);
    } };
    await ready(latePreviewDeps);
    const refused = commitPlaceComponent(latePreviewDeps);
    await issuePlacementPreview(retired, createEmptyPartDocument(), emptyEmbeddedPartAttachments(), 'unreturned-placement', () => false);
    embedReady.settle(undefined);
    await refused;
    expect(state().assemblyPlacement).toBeNull();
    expect(state().assembly).toEqual(initial);
    settlePlacementPreviews.mockResolvedValue(true);
    await ready(deps);
    await commitPlaceComponent(deps);
    expect(state().assembly?.components).toHaveLength(2);
  });

  it('式配置の文字列と20mmをUndo/Redo・保存往復後も保つ', async () => {
    openEmptyAssembly();
    const deps = await ready();
    enterSources(['10*2', '', '']);
    await commitPlaceComponent(deps);
    expect(useAppStore.getState().assembly?.components[0].placement.position[0]).toMatchObject({
      source: '10*2', value: 20,
    });
    useAppStore.getState().undo();
    useAppStore.getState().redo();
    expect(useAppStore.getState().assembly?.components[0].placement.position[0].source).toBe('10*2');
    const current = useAppStore.getState();
    if (current.assembly === null) throw new Error('アセンブリがありません。');
    const bytes = await writeDocumentBundle(
      createAssemblyDocumentBundle(current.assembly, current.assemblyLibrary),
    );
    const restored = await readDocumentBundle(bytes, 'assembly');
    expect(restored.ok).toBe(true);
    if (!restored.ok || restored.bundle.kind !== 'assembly') return;
    expect(restored.bundle.document.components[0].placement.position[0]).toMatchObject({
      source: '10*2', value: 20,
    });
  });

  it('同じ部品を2回置いても抱き込みは1件で添付を保つ', async () => {
    openEmptyAssembly();
    const shape = new Uint8Array([7, 8, 9]);
    const withAttachment = {
      shapes: new Map([['shape-1', shape]]), meshes: new Map(), canvases: new Map(),
    };
    const deps: PlaceComponentDeps = { ...dependencies(), read: () => Promise.resolve({
      ok: true,
      bundle: createPartDocumentBundle(createEmptyPartDocument(), withAttachment),
      savedAt: '2026-09-07T00:00:00.000Z',
    }) };
    await ready(deps);
    await commitPlaceComponent(deps);
    await ready(deps);
    enterSources(['1', '', '']);
    await commitPlaceComponent(deps);
    const state = useAppStore.getState();
    expect(state.assembly?.components).toHaveLength(2);
    expect(state.assemblyLibrary.partFiles).toHaveLength(1);
    expect(state.assemblyLibrary.attachments.get('part-1')?.shapes.get('shape-1')).toBe(shape);
  });

  it('不正入力で文書・ライブラリ・履歴を変えない', async () => {
    openEmptyAssembly();
    const deps = await ready();
    enterSources(['1/', '', '']);
    const before = useAppStore.getState();
    const result = await commitPlaceComponent(deps);
    const after = useAppStore.getState();
    expect(result?.ok).toBe(false);
    expect(after.assembly).toBe(before.assembly);
    expect(after.assemblyLibrary).toBe(before.assemblyLibrary);
    expect(after.assemblyUndoStack).toBe(before.assemblyUndoStack);
    expect(after.assemblyPlacement?.kind).toBe('ready');
  });

  it('読込失敗で文書・ライブラリ・履歴を変えない', async () => {
    openEmptyAssembly();
    const before = useAppStore.getState();
    const deps: PlaceComponentDeps = {
      ...dependencies(), read: () => Promise.reject(new Error('broken')),
    };
    await startPlaceComponent(deps);
    const after = useAppStore.getState();
    expect(after.assembly).toBe(before.assembly);
    expect(after.assemblyLibrary).toBe(before.assemblyLibrary);
    expect(after.assemblyUndoStack).toBe(before.assemblyUndoStack);
    expect(after.fileMessage?.failed).toBe(true);
  });

  it('取消後に届いた古いファイル選択結果を適用しない', async () => {
    openEmptyAssembly();
    const delayed = deferred<{ kind: 'pcad'; fileName: string; bytes: Uint8Array }>();
    const deps: PlaceComponentDeps = {
      ...dependencies(), choose: () => delayed.promise,
    };
    const operation = startPlaceComponent(deps);
    cancelPlaceComponent();
    delayed.settle({ kind: 'pcad', fileName: '遅い.pcad', bytes: new Uint8Array([1]) });
    await operation;
    expect(useAppStore.getState().assemblyPlacement).toBeNull();
    expect(useAppStore.getState().assembly?.components).toHaveLength(0);
  });

  it('文書切替後に届いた古いファイル選択結果を適用しない', async () => {
    openEmptyAssembly();
    const delayed = deferred<{ kind: 'pcad'; fileName: string; bytes: Uint8Array }>();
    const deps: PlaceComponentDeps = {
      ...dependencies(), choose: () => delayed.promise,
    };
    const operation = startPlaceComponent(deps);
    useAppStore.getState().openAssembly(createAssemblyDocument('別の組立'));
    delayed.settle({ kind: 'pcad', fileName: '遅い.pcad', bytes: new Uint8Array([1]) });
    await operation;
    expect(useAppStore.getState().assembly?.name).toBe('別の組立');
    expect(useAppStore.getState().assemblyPlacement).toBeNull();
  });

  async function verifySaveTargetAfterOpenFile(
    openFile: NonNullable<FileGateway['openFile']>,
    place: boolean,
    mode: 'parts' | 'legacy',
  ): Promise<void> {
    openEmptyAssembly();
    let targetIdentity: string | null = 'assembly-save-target-1';
    const reachedTargets: (string | null)[] = [];
    let cleared = 0;
    const write = vi.fn<FileGateway['savePcad']>((name) => {
      reachedTargets.push(targetIdentity);
      return Promise.resolve(name);
    });
    const savePcad = vi.fn<FileGateway['savePcad']>((...args) => write(...args));
    const savePcadParts = vi.fn<NonNullable<FileGateway['savePcadParts']>>(
      (name, parts, saveAs, kind) => write(name, concatZipParts(parts), saveAs, kind));
    const gateway: FileGateway = {
      ...useAppStore.getState().fileGateway,
      openFile,
      hasSaveTarget: () => targetIdentity !== null,
      clearSaveTarget: () => {
        cleared += 1;
        targetIdentity = null;
      },
      savePcad, savePcadParts: mode === 'parts' ? savePcadParts : undefined,
    };
    useAppStore.setState({ fileGateway: gateway });
    await startPlaceComponent();
    if (place) await commitPlaceComponent();
    const document = useAppStore.getState().assembly;
    // NodeにはWorkerがないため、実IOを公開された注入口へ明示する。
    await saveAssembly({ captureThumbnail: () => null, confirmDiscard: () => Promise.resolve(true), encodeSave: encodeSaveDocument }, false);
    expect(useAppStore.getState().fileGateway).toBe(gateway);
    expect(reachedTargets).toEqual(['assembly-save-target-1']);
    expect(targetIdentity).toBe('assembly-save-target-1');
    expect(cleared).toBe(0);
    expect(savePcad).toHaveBeenCalledTimes(mode === 'legacy' ? 1 : 0);
    expect(savePcadParts).toHaveBeenCalledTimes(mode === 'parts' ? 1 : 0);
    const [name, bytes, saveAs, kind] = write.mock.calls[0];
    expect([name, saveAs, kind]).toEqual(['組立.pcada', false, 'assembly']);
    expect(await readDocumentBundle(bytes, 'assembly')).toMatchObject({ ok: true, bundle: { document } });
    expect(useAppStore.getState().assemblyFileName).toBe(name);
  }

  it.each(['parts', 'legacy'] as const)('本番openFileThroughの成功後も同じアセンブリ保存先へ保存する (%s)', async (mode) => {
    const bytes = await writeDocumentBundle(createPartDocumentBundle(createEmptyPartDocument(), attachments));
    const requested: (readonly string[])[] = [];
    await verifySaveTargetAfterOpenFile((kinds) => {
      requested.push(kinds);
      return Promise.resolve({ kind: 'pcad', fileName: '箱.pcad', bytes });
    }, true, mode);
    expect(requested).toEqual([['pcad']]);
    expect(useAppStore.getState().assembly?.components).toHaveLength(1);
  });

  it.each(['parts', 'legacy'] as const)('本番openFileThroughの取消後も同じアセンブリ保存先へ保存する (%s)', async (mode) => {
    await verifySaveTargetAfterOpenFile(() => Promise.resolve(null), false, mode);
    expect(useAppStore.getState().assemblyPlacement).toBeNull();
  });

  it.each(['parts', 'legacy'] as const)('本番openFileThroughの失敗後も同じアセンブリ保存先へ保存する (%s)', async (mode) => {
    await verifySaveTargetAfterOpenFile(() => Promise.reject(new Error('picker failed')), false, mode);
    expect(useAppStore.getState().assemblyPlacement).toBeNull();
  });
});

describe('組立の中で空の部品を作る', () => {
  function start(): void {
    chooseAssemblyBuild('createPart');
  }

  it('同名の部品を別々に抱き込み、固定・連番・位置式と文書IDを保存する', async () => {
    openEmptyAssembly();
    const parent = useAppStore.getState();
    const firstName = createEmptyPartDocument().name;
    start();
    expect(useAppStore.getState().assemblyPlacement).toMatchObject({
      kind: 'ready', documentId: parent.activeDocumentId, fileName: firstName + '.pcad',
      sources: ['0', '0', '0'], attachments,
    });
    await commitPlaceComponent();
    const first = useAppStore.getState();
    expect(first.assemblyUndoStack?.past).toHaveLength(1);
    start();
    enterSources(['10*2', '3', '-4']);
    const commit = commitPlaceComponent();
    expect(await commitPlaceComponent()).toBeNull();
    await commit;
    const second = useAppStore.getState();
    const assembly = second.assembly;
    if (assembly === null) throw new Error('Missing assembly');
    const files = second.assemblyLibrary.partFiles;
    expect(files).toHaveLength(2);
    expect(new Set(files.map(file => file.ref)).size).toBe(2);
    expect(assembly.components.map(({ name, fixed, source }) => [name, fixed, source])).toEqual([
      [firstName + ':1', true, { kind: 'part', partRef: files[0].ref }],
      [firstName + ':2', false, { kind: 'part', partRef: files[1].ref }],
    ]);
    const parts = [...second.assemblyLibrary.parts.values()];
    expect(parts).toHaveLength(2);
    expect(new Set(parts.map(part => part.id)).size).toBe(2);
    for (const part of parts) expect(part).toMatchObject({ name: firstName, sketches: [{ features: [] }], solids: [] });
    const placed = assembly.components[1];
    expect(placed.placement.position.map(value => value.source)).toEqual(['10*2', '3', '-4']);
    expect(second.selection).toEqual([placed.id]);
    expect(second.assemblyUndoStack?.past).toHaveLength(2);
    second.undo();
    const undone = useAppStore.getState();
    expect(undone.assembly).toEqual(first.assembly);
    expect(undone.assemblyLibrary).toEqual(first.assemblyLibrary);
    expect(undone.assemblyUndoStack?.past).toHaveLength(1);
    undone.redo();
    const redone = useAppStore.getState();
    expect(redone.assembly).toEqual(assembly);
    expect(redone.assemblyLibrary).toEqual(second.assemblyLibrary);
    expect(redone.activeDocumentId).toBe(parent.activeDocumentId);
    expect(redone.assemblyFileName).toBe(parent.assemblyFileName);
    const bytes = await writeDocumentBundle(createAssemblyDocumentBundle(assembly, redone.assemblyLibrary));
    const result = await readDocumentBundle(bytes, 'assembly');
    if (!result.ok || result.bundle.kind !== 'assembly') throw new Error('Missing saved assembly');
    expect(result.bundle.document.components).toEqual(assembly.components);
    for (const file of files) {
      expect(result.bundle.embeddedDocuments.get(file.ref)?.document.id).toBe(second.assemblyLibrary.parts.get(file.ref)?.id);
    }
  });

  it('位置の入力中・入力の誤り・取消で、組立と履歴を変えない', async () => {
    openEmptyAssembly();
    const before = useAppStore.getState();
    start();
    const pending = useAppStore.getState().assemblyPlacement;
    expect(pending?.kind).toBe('ready');
    expect(assemblyBuildReadiness(useAppStore.getState(), 'createPart').ready).toBe(false);
    start();
    expect(useAppStore.getState().assemblyPlacement).toBe(pending);
    enterSources(['1/', '0', '0']);
    expect((await commitPlaceComponent())?.ok).toBe(false);
    expect(useAppStore.getState().assemblyPlacement?.kind).toBe('ready');
    cancelPlaceComponent();
    const after = useAppStore.getState();
    expect(after.assemblyPlacement).toBeNull();
    expect(after.assembly).toBe(before.assembly);
    expect(after.assemblyLibrary).toBe(before.assemblyLibrary);
    expect(after.assemblyUndoStack).toBe(before.assemblyUndoStack);
  });

  it('抱き込みの失敗で配置を確定しない', async () => {
    openEmptyAssembly();
    const before = useAppStore.getState();
    start();
    await commitPlaceComponent({ ...dependencies(), embed: () => Promise.reject(new Error('hash failed')) });
    const after = useAppStore.getState();
    expect(after.fileMessage?.failed).toBe(true);
    expect(after.assemblyPlacement).toBeNull();
    expect(after.assembly).toBe(before.assembly);
    expect(after.assemblyLibrary).toBe(before.assemblyLibrary);
    expect(after.assemblyUndoStack).toBe(before.assemblyUndoStack);
  });

  it.each(['cancel', 'switchDocument'] as const)('抱き込み待ちの %s 後に古い結果を確定しない', async action => {
    openEmptyAssembly();
    start();
    const wait = deferred<void>();
    const deps = dependencies();
    const commit = commitPlaceComponent({ ...deps, embed: async (...args) => {
      await wait.promise;
      return deps.embed(...args);
    } });
    if (action === 'cancel') cancelPlaceComponent();
    else openEmptyAssembly();
    start();
    const next = useAppStore.getState();
    expect(next.assemblyPlacement?.kind).toBe('ready');
    wait.settle();
    await commit;
    const after = useAppStore.getState();
    expect(after.assemblyPlacement).toBe(next.assemblyPlacement);
    expect(after.assembly).toBe(next.assembly);
    expect(after.assemblyLibrary).toBe(next.assemblyLibrary);
    expect(after.assemblyUndoStack).toBe(next.assemblyUndoStack);
  });

  it('作る部品も「3D で押して入れる」で回して押した向き(R-05)で置く', async () => {
    openEmptyAssembly();
    start();
    const state = () => useAppStore.getState();
    state().toggleComponentPick('placementPoint', [], { kind: 'partFile' });
    expect(state().turnPlacement({ axis: 0, angleDeg: -90 })).toBe(true);
    expect(state().answerComponentPickPoint([12.5, 0, 3])).toBe(true);
    await commitPlaceComponent();
    const placed = state().assembly?.components[0];
    expect(placed?.placement.position.map((value) => value.source)).toEqual(['12.5', '0', '3']);
    // X 軸の −90°: (sin(−45°), 0, 0, cos45°)。
    const expected = [-Math.SQRT1_2, 0, 0, Math.SQRT1_2];
    expected.forEach((value, index) => { expect(placed?.placement.rotation[index]).toBeCloseTo(value, 12); });
    expect(state().selection).toEqual([placed?.id]);
  });

  it('規格部品の窓を開いている間は位置欄を開かない', () => {
    openEmptyAssembly();
    useAppStore.getState().openStandardPartPicker();
    const before = useAppStore.getState();
    expect(before.standardPartPickerOpen).toBe(true);
    expect(assemblyBuildReadiness(before, 'createPart')).toEqual({ ready: false, reasonKey: 'assembly.tool.createPartBusy' });
    start();
    expect(useAppStore.getState()).toBe(before);
  });

  it('系譜IDを発行できないときは理由を示し、部品・配置・履歴を残さない', () => {
    openEmptyAssembly();
    const before = useAppStore.getState();
    vi.stubGlobal('crypto', {});
    try {
      start();
    } finally {
      vi.unstubAllGlobals();
    }
    const after = useAppStore.getState();
    expect(after.fileMessage).toMatchObject({ key: 'assembly.createPart.identityUnavailable', failed: true });
    expect(after.assemblyPlacement).toBeNull();
    expect(after.assembly).toBe(before.assembly);
    expect(after.assemblyLibrary).toBe(before.assemblyLibrary);
    expect(after.assemblyUndoStack).toBe(before.assemblyUndoStack);
  });
});

describe('選択部品の操作', () => {
  function openWithComponent(): string {
    let assembly = createAssemblyDocument('組立');
    const component = createComponentFor(assembly, { kind: 'part', partRef: 'part-1' });
    assembly = addComponent(assembly, component);
    useAppStore.getState().openAssembly(assembly);
    useAppStore.getState().setSelection([component.id]);
    return component.id;
  }

  it('複製をUndo/Redo 1回で往復する', () => {
    openWithComponent();
    duplicateSelectedComponent();
    expect(useAppStore.getState().assembly?.components).toHaveLength(2);
    expect(useAppStore.getState().assemblyUndoStack?.past).toHaveLength(1);
    useAppStore.getState().undo();
    expect(useAppStore.getState().assembly?.components).toHaveLength(1);
    useAppStore.getState().redo();
    expect(useAppStore.getState().assembly?.components).toHaveLength(2);
  });

  it('複製した外観と材質を保存往復後も保つ', async () => {
    const embedded = await embedPart(
      EMPTY_PART_LIBRARY,
      { ...createEmptyPartDocument(), name: '保存する部品' },
      '保存する部品.pcad',
      '',
      { attachments },
    );
    let assembly = createAssemblyDocument('組立');
    const placement = placementFromSources(assembly, ['10*2', '3', '-4']);
    if (!placement.ok) throw new Error('検査用の配置式を評価できません。');
    const component = {
      ...createComponentFor(
        assembly,
        { kind: 'part', partRef: embedded.partRef },
        { partName: '保存する部品', placement: placement.placement },
      ),
      appearance: { ...DEFAULT_APPEARANCE, color: '#112233' },
      materialId: 'steel',
    };
    assembly = addComponent(assembly, component);
    useAppStore.getState().openAssembly(assembly, embedded.library);
    useAppStore.getState().setSelection([component.id]);
    duplicateSelectedComponent();
    const state = useAppStore.getState();
    if (state.assembly === null) throw new Error('アセンブリがありません。');
    const bytes = await writeDocumentBundle(createAssemblyDocumentBundle(state.assembly, state.assemblyLibrary));
    const restored = await readDocumentBundle(bytes, 'assembly');
    expect(restored.ok).toBe(true);
    if (!restored.ok || restored.bundle.kind !== 'assembly') return;
    expect(restored.bundle.document.components[1]).toMatchObject({
      source: component.source,
      placement: component.placement,
      materialId: 'steel', appearance: { color: '#112233' },
    });
  });

  it('削除をUndo/Redo 1回で往復する', () => {
    const id = openWithComponent();
    useAppStore.getState().setHovered(id);
    deleteSelectedComponents();
    expect(useAppStore.getState().assembly?.components).toHaveLength(0);
    expect(useAppStore.getState().selection).toEqual([]);
    expect(useAppStore.getState().hoveredElementId).toBeNull();
    useAppStore.getState().undo();
    expect(useAppStore.getState().assembly?.components).toHaveLength(1);
    useAppStore.getState().redo();
    expect(useAppStore.getState().assembly?.components).toHaveLength(0);
  });

  it('固定切替をUndo/Redo 1回で往復する', () => {
    const id = openWithComponent();
    toggleSelectedFixed();
    expect(useAppStore.getState().assembly?.components[0].fixed).toBe(false);
    useAppStore.getState().undo();
    expect(useAppStore.getState().assembly?.components[0].fixed).toBe(true);
    useAppStore.getState().redo();
    expect(useAppStore.getState().assembly?.components[0].fixed).toBe(false);
    expect(id).toBe('component-1');
  });

  it('表示切替をUndo/Redo 1回で往復する', () => {
    openWithComponent();
    toggleSelectedVisible();
    expect(useAppStore.getState().assembly?.components[0].visible).toBe(false);
    useAppStore.getState().undo();
    expect(useAppStore.getState().assembly?.components[0].visible).toBe(true);
    useAppStore.getState().redo();
    expect(useAppStore.getState().assembly?.components[0].visible).toBe(false);
  });

  it('複写して置く頼み(R-05)は、部品を置く窓を開くと消え、窓を閉じても生き返らない', async () => {
    const id = openWithComponent();
    const document = useAppStore.getState().assembly;
    if (document === null) throw new Error('アセンブリがありません。');
    useAppStore.setState({ assemblyView: { sourceDocument: document, resolved: resolveAssembly(document), bodies: new Map(),
      appearances: new Map(), diagnosis: null, mateTargetErrors: new Map() } });
    useAppStore.getState().toggleComponentPick('placementPoint', [], { kind: 'copy', componentId: id });
    expect(useAppStore.getState().assemblyComponentPick?.placement).toEqual({ kind: 'copy', componentId: id });
    await ready();
    expect(useAppStore.getState().assemblyComponentPick).toBeNull();
    cancelPlaceComponent();
    expect(useAppStore.getState().assemblyComponentPick).toBeNull();
    expect(useAppStore.getState().selection).toEqual([id]);
  });

  it('複写して置く頼み(R-05)は、部品を編むと消え、編み終えて部品の選択が戻っても生き返らない', async () => {
    const embedded = await embedPart(EMPTY_PART_LIBRARY, createEmptyPartDocument(), '箱.pcad', '', { attachments });
    let document = createAssemblyDocument('組立');
    const component = createComponentFor(document, { kind: 'part', partRef: embedded.partRef });
    document = addComponent(document, component);
    const state = () => useAppStore.getState();
    state().openAssembly(document, embedded.library);
    state().setSelection([component.id]);
    useAppStore.setState({ assemblyView: { sourceDocument: document, resolved: resolveAssembly(document), bodies: new Map(),
      appearances: new Map(), diagnosis: null, mateTargetErrors: new Map() } });
    state().toggleComponentPick('placementPoint', [], { kind: 'copy', componentId: component.id });
    expect(state().assemblyComponentPick?.placement).toEqual({ kind: 'copy', componentId: component.id });
    expect(state().beginAssemblyPartEdit(component.id)).toBe(true);
    expect(state().assemblyComponentPick).toBeNull();
    // 編み終えると選択は部品に戻る(右の欄に釦が出る)が、頼みは消えたまま。
    state().endAssemblyPartEdit();
    expect(state().selection).toEqual([component.id]);
    expect(state().assemblyComponentPick).toBeNull();
  });

  it('別編集後に届いた古い抱き込み結果を適用しない', async () => {
    const id = openWithComponent();
    const base = await ready();
    const delayed = deferred<Awaited<ReturnType<typeof embedPart>>>();
    const deps: PlaceComponentDeps = {
      ...base, embed: () => delayed.promise,
    };
    const operation = commitPlaceComponent(deps);
    const state = useAppStore.getState();
    state.applyAssembly(setFixed(state.assembly!, id, false));
    const embedded = await embedPart(state.assemblyLibrary, createEmptyPartDocument(), '箱.pcad', '', { attachments });
    delayed.settle(embedded);
    await operation;
    expect(useAppStore.getState().assembly?.components).toHaveLength(1);
    expect(useAppStore.getState().assembly?.components[0].fixed).toBe(false);
  });
});
