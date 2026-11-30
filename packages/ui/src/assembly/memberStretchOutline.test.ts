import { expressionValueFromNumber } from '@pointercad/expression';
import {
  createAssemblyDocument, createCatalogItemSource, PRODUCT_CATALOG_REGISTRY, type AssemblyComponent, type AssemblyDocument, type Quaternion,
  type SolidBody, type Vec3,
} from '@pointercad/model';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AssemblyView } from '../store/assemblySlice.js';
import { resetTestStore } from '../store/testing/createTestStore.js';
import { useAppStore } from '../store/useAppStore.js';
import { memberStretchReady, previewMemberStretch, type MemberStretchDraft, type MemberStretchPreview } from './memberStretchDraft.js';
import { measuredStretchOutline, requestStretchOutline, type StretchOutlineMeasure } from './memberStretchOutline.js';

/*
 * 外形のサイズ変更(N-30 の F17)。枠 1 つ: 溝つきフレーム 20×20 の X の部材 2 本(長さ 1000。y = 0 と 500)と、その間の Y の部材 2 本
 * (長さ 480。手前の 1 本は x = middle の中心〔既定 10〕、向こうの 1 本は x = 990 の中心)。形は部品の座標の箱 [−10, 10] × [−10, 10] ×
 * [0, 長さ](部材の形と同じく Z へ押し出した向き)。
 * 期待は手で解いた値: Y のまわりに 90° 回すと部品の Z は世界の +X(X の部材は x 0〜1000・y ±10)、X のまわりに −90° 回すと部品の Z は
 * 世界の +Y(Y の部材は y 10〜490、x は中心 ±10)。外形は W 1000(x 0〜1000)・D 520(y −10〜510)・H 20(z ±10)。
 * +X・面 500・目標 1200 → 量 1200 − 1000 = 200。面をまたぐ X の部材 2 本が 1000 → 1200、向こうの Y の部材(x 980〜1000)が +200 動いて
 * x 1180〜1200、手前の Y の部材は動かない。見込みの W は 1200(目標と合う)。
 */
const HALF = Math.SQRT1_2;
const ALONG_X: Quaternion = [0, HALF, 0, HALF];
const ALONG_Y: Quaternion = [-HALF, 0, 0, HALF];
const registry = PRODUCT_CATALOG_REGISTRY;

beforeAll(async () => { await registry.ensure(['t-slot-frame-s6']); });
beforeEach(() => { resetTestStore(); });

function member(id: string, length: number, position: Vec3, rotation: Quaternion): AssemblyComponent {
  const family = registry.loaded('t-slot-frame-s6');
  const row = family?.rows.find((candidate) => candidate.key === 's6-20x20');
  if (family === undefined || row === undefined) throw new Error('frame family not loaded');
  return { id, name: id, source: createCatalogItemSource(family, row, { length: String(length) }), fixed: false, visible: true, suppressed: false,
    placement: { position: [expressionValueFromNumber(position[0]), expressionValueFromNumber(position[1]),
      expressionValueFromNumber(position[2])], rotation } };
}

/** 部品の座標の箱 [−10, 10] × [−10, 10] × [0, length] の 8 頂点(平面だけ。範囲は頂点そのもの)。 */
function memberBody(length: number): SolidBody {
  const points = [-10, 10].flatMap((x) => [-10, 10].flatMap((y) => [0, length].map((z) => [x, y, z])));
  return { featureId: 'body', mesh: { positions: new Float32Array(points.flat()), normals: new Float32Array(), indices: new Uint32Array(),
    edgePositions: new Float32Array(), triangleCount: 0 }, volume: 1, isValid: true,
  faces: [{ index: 0, surfaceKind: 'plane', area: 1, centroid: [0, 0, 0], axis: null, radius: null, triangleOffset: 0, triangleCount: 0 }],
  edges: [], vertices: [], threadMarks: [] };
}

/** 枠。middle は手前の Y の部材の中心の x、shapeless は形を持たせない部品の id(外形に入っていない部品にする)。 */
function frame(middle = 10, shapeless: readonly string[] = []): { readonly document: AssemblyDocument; readonly view: AssemblyView } {
  const components = [member('m0', 1000, [0, 0, 0], ALONG_X), member('m1', 1000, [0, 500, 0], ALONG_X),
    member('m2', 480, [middle, 10, 0], ALONG_Y), member('m3', 480, [990, 10, 0], ALONG_Y)];
  const document: AssemblyDocument = { ...createAssemblyDocument('枠'), components };
  const lengths = new Map([['m0', 1000], ['m1', 1000], ['m2', 480], ['m3', 480]]);
  const shaped = components.filter(({ id }) => !shapeless.includes(id));
  const view: AssemblyView = { sourceDocument: document, resolved: { parts: new Map(), errors: [],
    partKeys: new Map(components.map(({ id }) => [id, `key-${id}`])),
    placements: new Map(components.map(({ id, placement }) => [id, { position: [placement.position[0].value, placement.position[1].value,
      placement.position[2].value] as const, rotation: placement.rotation }])) },
  bodies: new Map(shaped.map(({ id }) => [`key-${id}`, [memberBody(lengths.get(id) ?? 0)]])), appearances: new Map(), diagnosis: null,
  mateTargetErrors: new Map() };
  return { document, view };
}

/** 外形を測り終えるまで待つ(店と同じ requestStretchOutline の口)。 */
function measureNow(document: AssemblyDocument, view: AssemblyView): Promise<StretchOutlineMeasure> {
  return new Promise((resolve, reject) => {
    requestStretchOutline(document, view, { isCurrent: () => true, stopped: () => { reject(new Error('止まった')); },
      failed: () => { reject(new Error('測れない')); },
      measured: () => { const measure = measuredStretchOutline(view); if (measure === undefined) reject(new Error('無い')); else resolve(measure); } });
  });
}
const draftOf = (patch: Partial<MemberStretchDraft>): MemberStretchDraft =>
  ({ documentId: 'doc', direction: '+x', plane: '500', amount: '', target: '1200', ...patch });

async function measuredFrame(middle = 10, shapeless: readonly string[] = []) {
  const { document, view } = frame(middle, shapeless);
  return { document, view, measure: await measureNow(document, view) };
}

function planOf(preview: MemberStretchPreview) {
  if (preview.kind !== 'plan') throw new Error(`計画が無い: ${JSON.stringify(preview)}`);
  return preview;
}
const lengthOf = (document: AssemblyDocument, id: string): string | undefined => {
  const source = document.components.find((item) => item.id === id)?.source;
  return source?.kind === 'standardPart' ? source.options.length : undefined;
};
const xOf = (document: AssemblyDocument, id: string): number | undefined =>
  document.components.find((item) => item.id === id)?.placement.position[0].value;

/** 店で窓を開き、欄を入れて、外形を測り終えた予告まで進める。 */
async function openedStore(view: AssemblyView, document: AssemblyDocument, patch: Partial<MemberStretchDraft>): Promise<void> {
  useAppStore.getState().openAssembly(document);
  useAppStore.setState({ assemblyView: view, isComputing: false });
  expect(useAppStore.getState().beginMemberStretch()).toBe(true);
  useAppStore.getState().updateMemberStretchDraft(patch);
  expect(useAppStore.getState().assemblyMemberStretchPreview).toEqual({ kind: 'measuring' });
  await vi.waitFor(() => { expect(useAppStore.getState().assemblyMemberStretchPreview?.kind).toBe('plan'); });
}

describe('外形のサイズ変更(N-30 の F17。伸縮の窓の「外形を目標の値に」)', () => {
  it('外形は W 1000・D 520・H 20。+X・面 500・目標 1200 で量 200、X の部材 2 本が 1200 に伸び、向こうの Y の部材が x 1190 へ動き、見込み 1200', async () => {
    const { document, view, measure } = await measuredFrame();
    expect(measure.excluded).toBe(0);
    expect(measure.outline?.size[0]).toBeCloseTo(1000, 9);
    expect(measure.outline?.size[1]).toBeCloseTo(520, 9);
    expect(measure.outline?.size[2]).toBeCloseTo(20, 9);
    const preview = planOf(previewMemberStretch(document, view, draftOf({}), measure));
    expect(preview.outline).toMatchObject({ axis: 0, amount: 200, reason: null, approximate: false, excluded: 0 });
    expect(preview.outline?.current).toBeCloseTo(1000, 9);
    expect(preview.outline?.predicted).toBeCloseTo(1200, 9);
    const plan = preview.plan;
    if (!plan.ok) throw new Error(plan.reason);
    expect(plan.stretched.map((item) => [item.componentId, item.previous, item.length])).toEqual([['m0', 1000, 1200], ['m1', 1000, 1200]]);
    expect(plan.moved).toEqual(['m3']);
    expect([lengthOf(plan.document, 'm0'), lengthOf(plan.document, 'm1'), lengthOf(plan.document, 'm2')]).toEqual(['1200', '1200', '480']);
    expect([xOf(plan.document, 'm2'), xOf(plan.document, 'm3')]).toEqual([10, 1190]);
    expect(memberStretchReady(preview)).toBe(true);
  });

  it('縮める向きの目標も同じ: −X・面 500・目標 900 → 量 −100、手前(+X の側)は動かず、見込み 900', async () => {
    const { document, view, measure } = await measuredFrame();
    const preview = planOf(previewMemberStretch(document, view, draftOf({ direction: '-x', target: '900' }), measure));
    expect(preview.outline).toMatchObject({ amount: -100, reason: null });
    expect(preview.outline?.predicted).toBeCloseTo(900, 9);
    const plan = preview.plan;
    if (!plan.ok) throw new Error(plan.reason);
    expect(plan.stretched.map((item) => item.length)).toEqual([900, 900]);
    expect(plan.moved).toEqual(['m2']);
    expect([xOf(plan.document, 'm2'), xOf(plan.document, 'm3')]).toEqual([110, 990]);
  });

  it('断る: 目標が読めない・正でない → target、形のある部品が無い → noOutline、部材が伸びない → noMember、伸縮が断る → 計画の理由のまま', async () => {
    const { document, view, measure } = await measuredFrame();
    for (const target of ['abc', '0', '-5']) {
      expect(previewMemberStretch(document, view, draftOf({ target }), measure)).toMatchObject({ kind: 'outline', outline: { reason: 'target' } });
    }
    const empty = await measureNow(document, { ...view, bodies: new Map() });
    expect(empty).toMatchObject({ outline: null, excluded: 4 });
    expect(previewMemberStretch(document, view, draftOf({}), empty)).toMatchObject({ kind: 'outline', outline: { reason: 'noOutline', current: null } });
    // +Z・面 −50 は全部の部品が向こうで、面をまたぐ部材が無い(高さ 20 → 目標 100 で量 80 だけ動く)。
    const lifted = planOf(previewMemberStretch(document, view, draftOf({ direction: '+z', plane: '-50', target: '100' }), measure));
    expect(lifted.outline).toMatchObject({ axis: 2, amount: 80, predicted: null, reason: 'noMember' });
    expect(memberStretchReady(lifted)).toBe(false);
    // 面 990 は向こうの Y の部材(x 980〜1000)をまたぐ: 伸縮の計画が notParallel で断り、外形の理由は付けない。
    const crossing = planOf(previewMemberStretch(document, view, draftOf({ plane: '990' }), measure));
    expect(crossing.plan).toMatchObject({ ok: false, reason: 'notParallel', componentIds: ['m3'] });
    expect(crossing.outline).toMatchObject({ amount: 200, predicted: null, reason: null });
    expect(memberStretchReady(crossing)).toBe(false);
  });

  it('外形に入っていない部品が在る(形の無い m2)と、目標からは partial で断る。量の欄からの伸縮は今のまま通る', async () => {
    const { document, view, measure } = await measuredFrame(10, ['m2']);
    expect(measure.excluded).toBe(1);
    expect(previewMemberStretch(document, view, draftOf({}), measure))
      .toMatchObject({ kind: 'outline', outline: { reason: 'partial', amount: null, excluded: 1 } });
    // 量の欄(目標が空): 形の無い m2 は配置の原点 x 10 の 1 点で手前と分けられ、今と同じ計画が通る。
    const byAmount = planOf(previewMemberStretch(document, view, draftOf({ target: '', amount: '200' }), measure));
    expect(byAmount.outline).toBeUndefined();
    expect(byAmount.plan).toMatchObject({ ok: true, moved: ['m3'] });
    expect(memberStretchReady(byAmount)).toBe(true);
  });

  it('面のすぐ向こうの部品が量だけ戻って外形の端を越えると mismatch で確定が止まる: m2 を x 100〜120、+X・面 100・目標 150', async () => {
    // 量 150 − 1000 = −850。m0・m1 は 1000 → 150(面から向こうの端まで 900 なので縮められる)、m2 は x 100〜120 → −750〜−730、
    // m3 は 980〜1000 → 130〜150。見込みの外形は x −750〜150 で W 900 ≠ 150。
    const { document, view, measure } = await measuredFrame(110);
    const preview = planOf(previewMemberStretch(document, view, draftOf({ plane: '100', target: '150' }), measure));
    expect(preview.plan).toMatchObject({ ok: true, moved: ['m2', 'm3'] });
    expect(preview.outline).toMatchObject({ amount: -850, reason: 'mismatch' });
    expect(preview.outline?.predicted).toBeCloseTo(900, 9);
    expect(memberStretchReady(preview)).toBe(false);
    const fresh = frame(110);
    await openedStore(fresh.view, fresh.document, { plane: '100', target: '150' });
    expect(useAppStore.getState().assemblyMemberStretchPreview).toMatchObject({ outline: { reason: 'mismatch' } });
    expect(useAppStore.getState().commitMemberStretch()).toBe(false);
    expect(useAppStore.getState().assembly).toBe(fresh.document);
  });

  it('店: 目標を入れると外形を測る間は「測っている」、測り終えると予告し、確定は文書を 1 回入れ(元に戻す 1 回で戻る)、窓を閉じる', async () => {
    const { document, view } = frame();
    await openedStore(view, document, { plane: '500', target: '1200' });
    expect(memberStretchReady(useAppStore.getState().assemblyMemberStretchPreview)).toBe(true);
    expect(useAppStore.getState().commitMemberStretch()).toBe(true);
    const stretched = useAppStore.getState().assembly;
    if (stretched === null) throw new Error('文書が無い');
    expect([lengthOf(stretched, 'm0'), lengthOf(stretched, 'm1'), xOf(stretched, 'm3')]).toEqual(['1200', '1200', 1190]);
    expect(useAppStore.getState().assemblyMemberStretchDraft).toBeNull();
    useAppStore.getState().undo();
    expect(useAppStore.getState().assembly).toBe(document);
  });
});
