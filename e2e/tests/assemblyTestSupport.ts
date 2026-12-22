/// <reference lib="dom" />
import { expressionValueFromNumber } from '../../packages/expression/src/index.js';
import { readDocumentBundle, writeDocumentBundle, writePcadFile } from '../../packages/io/src/index.js';
import {
  addComponent,
  appendSolid,
  createAssemblyDocument,
  createAssemblyDocumentBundle,
  createComponentFor,
  createEmptyPartDocument,
  createPrimitiveFeature,
  DEFAULT_BOX_SIZE_MM,
  embedPart,
  EMPTY_PART_LIBRARY,
  joinRigidGroup,
  PRODUCT_CATALOG_REGISTRY,
  type AssemblyDocument,
  type Mate,
  type PartDocument,
  type Placement,
  type PrimitiveShapeKind,
} from '../../packages/model/src/index.js';
import { expect, type Locator, type Page } from '@playwright/test';
import type { FileGateway } from '../../packages/ui/src/file/fileGateway.js';
import { completeToolbarStartup } from './startupHealth.js';
import { uiMessage } from './uiMessages.js';

export function standardPartFamilyField(dialog: Locator): Locator {
  return dialog.locator('select[data-standard-part-field="family"]');
}

const SAVED_AT = '2026-09-09T00:00:00.000Z';

/**
 * 規格部品の分類の族の id と種類の名前の鍵(製品の登録の表 packages/model/src/assembly/catalog/registry.ts の並び)。
 * 画面検査が族の一覧を手で写さず、登録の表から作るための口(族を足しても画面検査を直さなくてよい)。
 */
export function catalogFamilyKinds(group: string): readonly (readonly [string, string])[] {
  return PRODUCT_CATALOG_REGISTRY.entries.filter((entry) => entry.group === group).map((entry) => [entry.id, entry.kindKey] as const);
}

export interface AssemblyBrowserStats {
  readonly components: readonly {
    readonly id: string;
    readonly name: string;
    readonly fixed: boolean;
    readonly sourceKind: string;
    readonly sourceRef: string;
    readonly resolved: { readonly position: readonly number[]; readonly rotation: readonly number[] } | null;
    readonly displayed: { readonly position: readonly number[]; readonly rotation: readonly number[] } | null;
  }[];
  readonly mateIds: readonly string[];
  readonly jointIds: readonly string[];
  readonly stepIds: readonly string[];
  readonly diagnosis: {
    readonly converged: boolean;
    readonly provenConflictMateIds: readonly string[];
    readonly suspectedConflictMateIds: readonly string[];
    readonly unresolvedMateIds: readonly string[];
  } | null;
  readonly jointValues: readonly { readonly key: string; readonly value: number }[];
  readonly interferenceSelectedKey: string | null;
}

declare global {
  interface Window {
    // ファイル口の形はアプリの実物(file/fileGateway.ts の FileGateway)そのもの。写しを持たない。
    pcadSetFileGateway?: (gateway: FileGateway) => void;
    pcadResetFileGateway?: () => void;
    pcadAssemblyStats?: () => AssemblyBrowserStats;
  }
}

interface GatewayDocument {
  readonly name: string;
  readonly bytes: readonly number[];
}

interface GatewayTypedFile {
  readonly kind: 'pcad';
  readonly fileName: string;
  readonly bytes: readonly number[];
}

function cssString(value: string): string {
  return `"${value.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;
}

/** ツールバーの同名外枠を除き、実際に開いている浮動メニューだけを返す。 */
export function toolMenuPanel(page: Page, menu: string): Locator {
  return page.locator(
    `.pcad-toolbar .pcad-menu__panel[role="group"][aria-label=${cssString(menu)}]`,
  );
}

export async function openToolMenu(page: Page, menu: string): Promise<void> {
  await completeToolbarStartup(page);
  const panel = toolMenuPanel(page, menu);
  if ((await panel.count()) === 0) {
    const trigger = page.locator('.pcad-toolbar')
      .getByRole('button', { name: new RegExp(`^${menu}`, 'u') }).first();
    // 廃止済みのメニュー名を使った場合にテスト全体のタイムアウトまで待たせない。
    await expect(trigger, `ツールバーに「${menu}」メニューがありません。`).toBeVisible({ timeout: 5_000 });
    await trigger.click();
  }
  await expect(panel).toBeVisible();
}

/** メニューの開閉と項目選択を一か所に集め、外枠の同名ARIA要素を誤って選ばない。 */
export async function chooseToolMenuItem(page: Page, menu: string, item: string): Promise<void> {
  await openToolMenu(page, menu);
  const button = toolMenuPanel(page, menu).getByRole('button', { name: item, exact: true });
  // メニューは存在しても項目名だけが古い場合に、試験全体の180秒上限まで待たせない。
  await expect(button, `「${menu}」メニューに「${item}」がありません。`).toBeVisible({ timeout: 5_000 });
  await button.click();
}

/**
 * 規格品の窓は、開いた直後が 1 段目「絵で選ぶ」(X-03。段は同じ回の中で覚える)。欄を使う画面検査は、窓を開いた後にこの 1 か所で
 * 2 段目(欄)へ移す: 「欄で選ぶ」が在れば押し(既に 2 段目なら押さない)、分類の欄が出るまで待つ。返すのは窓。
 */
export async function showStandardPartFields(page: Page): Promise<Locator> {
  const dialog = page.getByRole('dialog', { name: uiMessage('assembly', 'assembly.standardPart.title'), exact: true });
  await expect(dialog).toBeVisible();
  const fields = dialog.getByRole('button', { name: uiMessage('assembly', 'assembly.standardPart.gallery.fields'), exact: true });
  if ((await fields.count()) > 0) await fields.click();
  await expect(fields).toHaveCount(0);
  await expect(dialog.getByRole('combobox', { name: uiMessage('assembly', 'assembly.standardPart.category'), exact: true })).toBeVisible();
  return dialog;
}

/**
 * `window.pcadSetFileGateway` は `PointerCadApp.tsx` の useEffect が登録する(検査専用)。
 * ページ遷移の直後はまだ登録前のことがあり(rules/06 §10.302と同じ理由: 同じuseEffect内の
 * `pcadRecomputeStats` でも同様の遅れが起きた)、実際に関数になるまで上限付きで待つ。
 * 固定秒数のsleepや偽物の関数で代用しない。上限は、同じuseEffect内で数行前に登録される
 * `pcadRecomputeStats` の待ち(`recompute.ts` の `readRecomputeStats`)と同じ15秒とする
 * (両者は同期的に連続登録されるため、待つ理由・現れるまでの時間帯は同一とみなせる)。
 */
const FILE_GATEWAY_ENTRANCE_TIMEOUT_MS = 15_000;

async function waitForFileGatewayEntrance(page: Page): Promise<void> {
  try {
    await page.waitForFunction(
      () => typeof window.pcadSetFileGateway === 'function',
      undefined,
      { timeout: FILE_GATEWAY_ENTRANCE_TIMEOUT_MS },
    );
  } catch (error: unknown) {
    throw new Error(
      `検査専用の口 window.pcadSetFileGateway が ${String(FILE_GATEWAY_ENTRANCE_TIMEOUT_MS / 1_000)}` +
        '秒待っても現れませんでした(PointerCadAppのuseEffect登録待ち)。',
      { cause: error },
    );
  }
}

export async function installAssemblyFileGateway(page: Page, input: {
  readonly documents?: readonly { readonly name: string; readonly bytes: Uint8Array }[];
  readonly parts?: readonly { readonly fileName: string; readonly bytes: Uint8Array }[];
}): Promise<void> {
  const documents: GatewayDocument[] = (input.documents ?? []).map((file) => ({
    name: file.name,
    bytes: [...file.bytes],
  }));
  const parts: GatewayTypedFile[] = (input.parts ?? []).map((file) => ({
    kind: 'pcad',
    fileName: file.fileName,
    bytes: [...file.bytes],
  }));
  await waitForFileGatewayEntrance(page);
  await page.evaluate(({ documents: queuedDocuments, parts: queuedParts }) => {
    const install = window.pcadSetFileGateway;
    if (install === undefined) throw new Error('検査専用の口 pcadSetFileGateway が見つかりません。');
    const documents = queuedDocuments.map((file) => ({
      name: file.name,
      bytes: new Uint8Array(file.bytes),
      saveTargetToken: null,
    }));
    const parts = queuedParts.map((file) => ({
      kind: file.kind,
      fileName: file.fileName,
      bytes: new Uint8Array(file.bytes),
    }));
    install({
      openPcad: () => Promise.resolve(documents.shift() ?? null),
      savePcad: (suggestedName) => Promise.resolve(suggestedName),
      hasSaveTarget: () => false,
      confirmSaveTarget: () => Promise.resolve(),
      clearSaveTarget: () => undefined,
      openFile: () => Promise.resolve(parts.shift() ?? null),
      saveFileAs: () => Promise.resolve(true),
    });
  }, { documents, parts });
}

export async function resetAssemblyFileGateway(page: Page): Promise<void> {
  if (page.isClosed()) return;
  await page.evaluate(() => { window.pcadResetFileGateway?.(); });
}

export async function readAssemblyStats(page: Page): Promise<AssemblyBrowserStats> {
  return page.evaluate(() => {
    const read = window.pcadAssemblyStats;
    if (read === undefined) throw new Error('検査専用の口 pcadAssemblyStats が見つかりません。');
    return read();
  });
}

function primitivePart(name: string, kind: PrimitiveShapeKind): PartDocument {
  const empty = { ...createEmptyPartDocument(), name };
  return appendSolid(empty, createPrimitiveFeature(empty, kind));
}

export function boxPartFile(name = '箱'): Uint8Array {
  return writePcadFile(primitivePart(name, 'box'), { savedAt: SAVED_AT });
}

export function spherePartFile(name = '球'): Uint8Array {
  return writePcadFile(primitivePart(name, 'sphere'), { savedAt: SAVED_AT });
}

function placement(x: number, y = 0, z = 0): Placement {
  return {
    position: [expressionValueFromNumber(x), expressionValueFromNumber(y), expressionValueFromNumber(z)],
    rotation: [0, 0, 0, 1],
  };
}

async function embeddedAssembly(
  name: string,
  parts: readonly { readonly name: string; readonly kind: PrimitiveShapeKind }[],
  putComponents: (document: AssemblyDocument, refs: readonly string[]) => AssemblyDocument,
): Promise<Uint8Array> {
  let library = EMPTY_PART_LIBRARY;
  const refs: string[] = [];
  for (const part of parts) {
    const result = await embedPart(
      library,
      primitivePart(part.name, part.kind),
      `${part.name}.pcad`,
      '',
      { importedAt: SAVED_AT },
    );
    library = result.library;
    refs.push(result.partRef);
  }
  const document = putComponents(createAssemblyDocument(name), refs);
  return writeDocumentBundle(createAssemblyDocumentBundle(document, library), { savedAt: SAVED_AT });
}

export function twoBoxAssemblyFile(secondX = 40): Promise<Uint8Array> {
  return embeddedAssembly('2部品', [{ name: '箱', kind: 'box' }], (empty, refs) => {
    const partRef = refs[0];
    if (partRef === undefined) throw new Error('箱の参照を作れませんでした。');
    let document = addComponent(empty, createComponentFor(empty,
      { kind: 'part', partRef }, { partName: '箱', placement: placement(0) }));
    document = addComponent(document, createComponentFor(document,
      { kind: 'part', partRef }, { partName: '箱', placement: placement(secondX) }));
    return document;
  });
}

/**
 * 箱 1 つの部分組立「箱の組」を 2 か所に置いた組立(X-07)。箱は 1 辺 20 mm で中心が部品の原点。
 * 「固定の組」は (0, 0, 0)(最初に置いたので固定)、「動く組」は (-40, 0, 0)。
 */
export async function nestedBoxAssemblyFile(): Promise<Uint8Array> {
  const embedded = await embedPart(EMPTY_PART_LIBRARY, primitivePart('箱', 'box'), '箱.pcad', '', { importedAt: SAVED_AT });
  const empty = createAssemblyDocument('箱の組');
  const unit = addComponent(empty, createComponentFor(empty, { kind: 'part', partRef: embedded.partRef }, { name: '箱' }));
  let document = createAssemblyDocument('部分組立2つ');
  for (const [name, x] of [['固定の組', 0], ['動く組', -40]] as const) {
    document = addComponent(document, createComponentFor(document, { kind: 'subAssembly', assemblyRef: 'box-unit' }, { name, placement: placement(x) }));
  }
  const library = { ...embedded.library, assemblies: new Map([['box-unit', unit]]) };
  return writeDocumentBundle(createAssemblyDocumentBundle(document, library), { savedAt: SAVED_AT });
}

/**
 * 締結で 1 つの組になった箱の組立(X-04 の「位置と向きを打つ」の画面検査)。箱は boxPartFile と同じ 1 辺 20 mm で中心が部品の原点。
 * 組は製品の joinRigidGroup(rigidGroups.ts)で、並びの 2 つずつを 1 つにする。名前と配置:
 * - 「固定の箱」(0, 0, 0)と「相手の箱」(40, 0, 0)。固定の箱は最初に置いたので固定(createComponentFor)。
 * - 「動く箱」(0, 60, 0)と「回した箱」(40, 60, 0。Z 軸のまわりに 90°)。固定の無い組。
 * - `farX` を渡した時だけ「近い箱」(0, −60, 0)と「遠い箱」(farX, −60, 0)を足す。遠い箱は描かない(visible: false。
 *   createAssemblyLayer.ts は見えない部品を描く物に入れない)。
 */
export function fastenedBoxesAssemblyFile(farX?: number): Promise<Uint8Array> {
  return embeddedAssembly('締結した箱', [{ name: '箱', kind: 'box' }], (empty, refs) => {
    const partRef = refs[0];
    if (partRef === undefined) throw new Error('箱の参照を作れませんでした。');
    const boxes: (readonly [string, Placement])[] = [['固定の箱', placement(0)], ['相手の箱', placement(40)],
      ['動く箱', placement(0, 60)], ['回した箱', { ...placement(40, 60), rotation: [0, 0, Math.SQRT1_2, Math.SQRT1_2] }]];
    if (farX !== undefined) boxes.push(['近い箱', placement(0, -60)], ['遠い箱', placement(farX, -60)]);
    let document = empty;
    for (const [name, at] of boxes) {
      const component = createComponentFor(document, { kind: 'part', partRef }, { name, partName: '箱', placement: at });
      document = addComponent(document, name === '遠い箱' ? { ...component, visible: false } : component);
    }
    for (let index = 0; index + 1 < document.components.length; index += 2) {
      const first = document.components[index], second = document.components[index + 1];
      if (first === undefined || second === undefined) throw new Error('締結する箱を作れませんでした。');
      document = joinRigidGroup(document, [first.id, second.id]);
    }
    return document;
  });
}

/** 保存済みの同じ参照と配置IDを保持したまま3個目を追加する。 */
export async function addThirdBoxAssemblyFile(bytes: Uint8Array): Promise<Uint8Array> {
  const read = await readDocumentBundle(bytes, 'assembly');
  if (!read.ok || read.bundle.kind !== 'assembly') throw new Error('追加元の組立なし');
  const bundle = read.bundle, first = bundle.document.components[0];
  if (first?.source.kind !== 'part') throw new Error('追加元の部品参照なし');
  const document = addComponent(bundle.document, createComponentFor(bundle.document,
    { kind: 'part', partRef: first.source.partRef }, { partName: '箱', placement: placement(80) }));
  return writeDocumentBundle({ ...bundle, document }, { savedAt: SAVED_AT });
}

export function replacementAssemblyFile(): Promise<Uint8Array> {
  return embeddedAssembly('差し替え', [{ name: '箱', kind: 'box' }], (empty, refs) => {
    const partRef = refs[0];
    if (partRef === undefined) throw new Error('箱の参照を作れませんでした。');
    let document = addComponent(empty, createComponentFor(empty,
      { kind: 'part', partRef }, { partName: '箱', placement: placement(0) }));
    document = addComponent(document, createComponentFor(document,
      { kind: 'part', partRef }, { partName: '箱', placement: placement(40) }));
    const [first, second] = document.components;
    if (first === undefined || second === undefined) throw new Error('差し替え用の2部品を作れませんでした。');
    const valid: Mate = {
      id: 'mate-1', name: '原点の一致', kind: 'coincident',
      a: { kind: 'origin', componentId: first.id, element: 'origin' },
      b: { kind: 'origin', componentId: second.id, element: 'origin' },
      flipped: false, suppressed: false,
    };
    const unmatched: Mate = {
      id: 'mate-2', name: '選び直せない面', kind: 'coincident',
      a: { kind: 'subShape', componentId: first.id, ref: {
        bodyFeatureId: 'box-1', index: 999,
        fingerprint: { kind: 'face', surfaceKind: 'plane', area: 1_000_000,
          position: [1_000_000, 1_000_000, 1_000_000], axis: [0, 0, 1], radius: null },
      } },
      b: { kind: 'origin', componentId: second.id, element: 'xy' },
      flipped: false, suppressed: false,
    };
    return { ...document, mates: [valid, unmatched] };
  });
}

export function distinctFiftyPartAssemblyFile(): Promise<Uint8Array> {
  const kinds: readonly PrimitiveShapeKind[] = ['box', 'sphere', 'cylinder', 'cone', 'torus'];
  const parts = Array.from({ length: 10 }, (_, index) => ({
    name: `性能部品${String(index + 1)}`,
    kind: kinds[index % kinds.length] ?? 'box',
  }));
  return embeddedAssembly('異なる10種50個', parts, (empty, refs) => {
    let document = empty;
    for (let partIndex = 0; partIndex < refs.length; partIndex += 1) {
      const partRef = refs[partIndex];
      if (partRef === undefined) continue;
      for (let instance = 0; instance < 5; instance += 1) {
        const ordinal = partIndex * 5 + instance;
        document = addComponent(document, createComponentFor(document,
          { kind: 'part', partRef }, {
            name: `性能部品${String(partIndex + 1)}:${String(instance + 1)}`,
            placement: placement((ordinal % 10) * 60, Math.floor(ordinal / 10) * 60),
          }));
      }
    }
    return document;
  });
}

/** Read the same saved archive used by the weld placement comparisons. */
export async function readWeldPlacementAssembly(bytes: Uint8Array) {
  const loaded = await readDocumentBundle(bytes, 'assembly');
  if (!loaded.ok || loaded.bundle.kind !== 'assembly') throw new Error('Saved mesh replacement assembly did not decode');
  return loaded.bundle.document;
}

export async function sameNamedWeldParts(meshFile: Uint8Array, rearOffset: readonly [number, number, number]) {
  const loaded = await readDocumentBundle(meshFile, 'part');
  if (!loaded.ok || loaded.bundle.kind !== 'part') throw new Error('The captured weld mesh is not a part');
  const document = { ...loaded.bundle.document, name: '箱' };
  expect(document.solids).toHaveLength(1);
  const exactBehind = createPrimitiveFeature(document, 'box', { kind: 'coordinate', value: {
    mode: 'absolute', x: expressionValueFromNumber(rearOffset[0]),
    y: expressionValueFromNumber(rearOffset[1]), z: expressionValueFromNumber(rearOffset[2]),
  } });
  const mixed = appendSolid(document, exactBehind);
  expect(mixed.solids).toEqual([...document.solids, exactBehind]);
  return {
    mesh: await writeDocumentBundle({ ...loaded.bundle, document }),
    mixed: await writeDocumentBundle({ ...loaded.bundle, document: mixed }),
    exact: boxPartFile(),
    boxSizeMm: DEFAULT_BOX_SIZE_MM,
  };
}
