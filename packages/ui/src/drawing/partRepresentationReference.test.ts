/**
 * 形の表し方を切り替えられる全部の規格部品(X-15h)で、図面の参照に選んだ時の表し方が入り、切り替えると「見つからない」と知らせて
 * 選び直しを求める事。族ごとに、組図の組み立て → 参照 → 保存と読み直し → 表し方の切り替え → 知らせ → 選び直しを通す。
 * 外ねじの族の細かい確かめは externalThreadReference.test.ts に在る。
 */
import type { DimensionTarget, DrawingDocument, DrawingViewConstruction } from '@pointercad/drawing';
import { expressionValueFromNumber } from '@pointercad/expression';
import { parseDrawing, serializeDrawing } from '@pointercad/io';
import {
  addComponent, createCatalogItemSource, createComponentFor, createStandardPartSource, drawingDimensionContext, drawingShapeTarget,
  isRepresentationOption, PRODUCT_CATALOG_REGISTRY, resolveDrawingAnnotationTarget, resolveDrawingDimensions, resolveDrawingGdt,
  resolveDrawingWelds, resolveViewConstructions, type AssemblyDocument, type ComponentSource, type DrawingDimensionInstance,
  type DrawingSourceResolution, type StandardCatalogId, type ThreadRepresentation,
} from '@pointercad/model';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { t, type MessageKey } from '../i18n/t.js';
import { beginReferenceRepair, commitReferenceRepair } from '../solid/referenceRepair.js';
import { currentRepairSlots } from '../solid/referenceRepairContext.js';
import { ReferenceRepairSection } from '../solid/referenceRepairPanel.js';
import { resetTestStore } from '../store/testing/createTestStore.js';
import { renderCurrentStore } from '../store/testing/renderCurrentStore.testSupport.js';
import { useAppStore } from '../store/useAppStore.js';
import {
  assemblyWith, dimensionOf, drawingWith, edgeTarget, openInStore, sourceOf, switched, view,
} from './assemblyDrawingReference.testSupport.js';
import { isDerivedThreadRepairPick, type DerivedThreadRepairPreview } from './derivedThreadReferenceEdit.js';

type Values = Readonly<Record<string, string>>;
type ShapeTarget = Extract<DimensionTarget, { kind: 'subShape' }>;

/** 族の行と、初めの値から替える欄(行と値は、形を確かめた model の検査と同じ物)。`item` が無い族は最初の行を使う。 */
interface CatalogCase {
  readonly id: string;
  readonly item?: string;
  readonly values?: Values;
}

const LEGACY_SCREW: Values = { length: '30', threadSeries: 'coarse' };
const LEGACY_EXTERNAL: readonly (readonly [StandardCatalogId, Values])[] = [
  ['hexBolt', { ...LEGACY_SCREW, dimensionSeries: 'annexJA' }], ['socketHeadCapScrew', LEGACY_SCREW], ['panHeadScrew', LEGACY_SCREW],
];
const LEGACY_NUT: readonly [StandardCatalogId, Values] = ['hexNut', { dimensionSeries: 'annexJA', threadSeries: 'coarse' }];

const EXTERNAL_THREADS: readonly CatalogCase[] = [
  { id: 'hex-bolt-main', item: 'M6', values: { length: '20' } }, { id: 'socket-head-cap-screw', item: 'M5', values: { length: '12' } },
  { id: 'button-head-socket-screw', item: 'M5', values: { length: '12' } },
  { id: 'countersunk-socket-screw', item: 'M5', values: { length: '12' } },
  { id: 'cross-recessed-pan-head-screw', item: 'M3', values: { length: '12' } },
  { id: 'cross-recessed-countersunk-screw', item: 'M2', values: { length: '25' } },
  { id: 'cross-recessed-cheese-head-screw', item: 'M4', values: { length: '10' } },
  { id: 'set-screw-cup-point', item: 'M5', values: { length: '8' } }, { id: 'set-screw-flat-point', item: 'M5', values: { length: '8' } },
  { id: 'set-screw-cone-point', item: 'M5', values: { length: '8' } }, { id: 'set-screw-dog-point', item: 'M5', values: { length: '10' } },
  { id: 't-slot-stud', item: 's8-16.3x7.8-m5-l15.5-steel' }, { id: 't-slot-adjuster', item: 'm8-d20-l15-nylon' },
  { id: 'cam-follower-stud-metric', item: 'D16' },
];
const INTERNAL_THREADS: readonly CatalogCase[] = [
  { id: 'hex-nut-style1-extended', item: 'S1-M22' }, { id: 'hex-nut-style2', item: 'S2-M8' }, { id: 'hex-nut-thin', item: 'T-M8' },
  { id: 'square-nut-jis-b1163', item: 'M6' }, { id: 'flange-nut', item: 'M8' }, { id: 't-slot-nut', item: 's8-m6-pre-steel' },
  { id: 't-slot-joint-bar', item: 's6-120x10x4.1-m5x4-steel' }, { id: 't-slot-knurled-nut', item: 's8-d12-h9-m5-brass' },
  { id: 'slot-nut-specified', item: 'specified' },
];
const BALL_SCREW: CatalogCase = { id: 'ball-screw-specified', values: { shaftDiameter: '20', shaftLength: '60*2', lead: '5',
  grooveDepth: '1', endMargin: '10', nutDiameter: '34', nutBore: '20.5', nutLength: '24', nutStart: '37' } };
/** 歯車の包みの登録の並び(catalogFamilyListsPolicy.test.ts が登録の表と照らす)。 */
const GEARS: readonly CatalogCase[] = [
  { id: 'spur-gear-specified' }, { id: 'helical-gear-specified' }, { id: 'rack-gear-specified' },
  { id: 'spur-gear-jis-normal' }, { id: 'helical-gear-jis-normal' }, { id: 'rack-gear-jis-normal' },
];
/** 実際の形が既定の族(歯車・スプロケット・プーリー・ばね・歯付きベルト・ボールねじ)。 */
const DRIVE_PARTS: readonly CatalogCase[] = [
  ...GEARS,
  { id: 'roller-chain-sprocket-measured', values: { teeth: '15', pitch: '6.35*2', tipDiameter: '66', rootDiameter: '50', seatRadius: '4',
    seatAngle: '110', tipChord: '2', faceWidth: '8', boreDiameter: '16' } },
  { id: 'timing-pulley-trapezoidal' }, { id: 'timing-pulley-jis-h' }, { id: 'compression-spring' },
  { id: 'drive-timing-belt-trapezoidal', values: { pulleyTeeth0: '20', pulleyTeeth1: '40', teeth: '90', width: '12' } },
  { id: 'drive-timing-belt-jis-h' }, BALL_SCREW,
];
const CATALOG_CASES = [...EXTERNAL_THREADS, ...INTERNAL_THREADS, ...DRIVE_PARTS];

function familyRow({ id, item }: CatalogCase) {
  const family = PRODUCT_CATALOG_REGISTRY.loaded(id);
  const row = item === undefined ? family?.rows[0] : family?.rows.find(({ key }) => key === item);
  if (family === undefined || row === undefined) throw new Error(`族か行が無い: ${id}`);
  return { family, row };
}

/** `values` に無い欄は族の初めの値(表し方も族の既定)。 */
function catalogSource(part: CatalogCase): ComponentSource {
  const { family, row } = familyRow(part);
  return createCatalogItemSource(family, row, part.values);
}

interface ReferenceCase {
  readonly name: string;
  readonly external: boolean;
  readonly initial: ThreadRepresentation;
  readonly source: () => ComponentSource;
}

const legacyCase = ([catalog, options]: readonly [StandardCatalogId, Values], external: boolean): ReferenceCase =>
  ({ name: catalog, external, initial: 'simplified', source: () => createStandardPartSource(catalog, 'M8', options) });
const catalogCases = (parts: readonly CatalogCase[], external: boolean, initial: ThreadRepresentation): readonly ReferenceCase[] =>
  parts.map((part) => ({ name: part.id, external, initial, source: () => catalogSource(part) }));

const CASES: readonly ReferenceCase[] = [
  ...LEGACY_EXTERNAL.map((part) => legacyCase(part, true)), legacyCase(LEGACY_NUT, false),
  ...catalogCases(EXTERNAL_THREADS, true, 'simplified'), ...catalogCases(INTERNAL_THREADS, false, 'simplified'),
  ...catalogCases(DRIVE_PARTS, false, 'modeled'),
];
const ROWS = CASES.map((entry) => [entry.name, entry] as const);

const otherForm = (form: ThreadRepresentation): ThreadRepresentation => form === 'modeled' ? 'simplified' : 'modeled';
const instancesOf = (source: DrawingSourceResolution): readonly DrawingDimensionInstance[] => source.dimensionInstances ?? [];
const bodyIdsOf = (source: DrawingSourceResolution): readonly string[] => instancesOf(source).map(({ body }) => body.featureId);

/** 同じ部品の今の形と、表し方を切り替えた後の形。 */
async function bothForms({ source, initial }: Pick<ReferenceCase, 'source' | 'initial'>) {
  const assembly = assemblyWith(source());
  return { before: await sourceOf(assembly), after: await sourceOf(switched(assembly, otherForm(initial))) };
}

function saved(document: DrawingDocument): { readonly schema: number; readonly drawingThreadBaseSchema?: number } {
  const text = serializeDrawing(document, { savedAt: '2026-12-22T00:00:00.000Z' });
  expect(parseDrawing(text)).toEqual({ ok: true, document, savedAt: '2026-12-22T00:00:00.000Z', kind: 'drawing' });
  return JSON.parse(text) as { schema: number; drawingThreadBaseSchema?: number };
}

/** 足す面の向き。正面の図の上下とも奥行きとも平行でないので、断面にも補助の図にも使える。 */
const FACE_NORMAL = [1, 0, 0] as const;

/** 平らな面 1 枚を足した形(断面の面に選べるようにする)。 */
function withFace(source: DrawingSourceResolution): DrawingSourceResolution {
  return { ...source, dimensionInstances: instancesOf(source).map((instance): DrawingDimensionInstance => ({ ...instance,
    body: { ...instance.body, faces: [{ index: 0, surfaceKind: 'plane', area: 400, centroid: [10, 0, 0], axis: FACE_NORMAL,
      radius: null, triangleOffset: 0, triangleCount: 0 }] } })) };
}

function faceTarget(instance: DrawingDimensionInstance): ShapeTarget {
  return drawingShapeTarget(instance, view.id, { bodyFeatureId: instance.body.featureId, index: 0,
    fingerprint: { kind: 'face', surfaceKind: 'plane', area: 400, position: [10, 0, 0], axis: FACE_NORMAL, radius: null } });
}

/** 選んだ面で切った断面図を持つ図面。 */
function drawingCutBy(target: DimensionTarget): DrawingDocument {
  const construction: DrawingViewConstruction = { kind: 'section', plane: { kind: 'face', target, offset: expressionValueFromNumber(0) },
    mode: 'full', keepSide: 'positive', reversed: false, label: 'A' };
  return { ...drawingWith(target), dimensions: [], views: [view, { ...view, id: 'cut', name: '断面', kind: 'section', construction }] };
}

function repairPlan(document: DrawingDocument, source: DrawingSourceResolution) {
  const failed = resolveViewConstructions(document, withFace(source));
  if (failed.ok || failed.threadReferenceRepair === undefined) throw new Error('選び直しの案内が無い');
  return failed.threadReferenceRepair;
}

beforeAll(async () => {
  await PRODUCT_CATALOG_REGISTRY.ensure(PRODUCT_CATALOG_REGISTRY.entries.map(({ id }) => id));
});
beforeEach(resetTestStore);
afterEach(() => {
  vi.restoreAllMocks();
  resetTestStore();
});

describe('表し方を切り替えられる規格部品を指す図面の参照(X-15h)', () => {
  it('下の一覧は、表し方の欄を持つ族の全部と同じ', () => {
    const switchable = PRODUCT_CATALOG_REGISTRY.entries.map(({ id }) => id)
      .filter((id) => PRODUCT_CATALOG_REGISTRY.loaded(id)?.options.some((spec) => isRepresentationOption(spec)) === true);
    expect([...switchable].sort()).toEqual(CATALOG_CASES.map(({ id }) => id).sort());
  });

  it.each(ROWS)('%s: 参照に表し方が入り、保存して読み直しても同じ', async (_name, part) => {
    const { before, after } = await bothForms(part);
    for (const [source, form] of [[before, part.initial], [after, otherForm(part.initial)]] as const) {
      expect(instancesOf(source).length).toBeGreaterThan(0);
      for (const instance of instancesOf(source)) {
        expect(instance.threadRepresentation).toBe(form);
        expect(instance.representationSwitch?.()).toEqual({ differs: true, externalThread: part.external });
        const target = edgeTarget(instance);
        expect(target.threadRepresentation).toBe(form);
        expect(Object.keys(target).sort()).toEqual(['componentId', 'kind', 'ref', 'sourceRef', 'threadRepresentation', 'viewId']);
        const document = drawingWith(target);
        expect(saved(document)).toMatchObject({ schema: 33, drawingThreadBaseSchema: document.schemaVersion });
      }
    }
  });

  it.each(ROWS)('%s: 表し方を替えると見つからないと知らせ、選び直すと解ける', async (_name, part) => {
    const { before, after } = await bothForms(part);
    const document = drawingWith(edgeTarget(instancesOf(before)[0]));
    expect(dimensionOf(document, before)).toMatchObject({ status: 'resolved', value: 20 });
    expect(dimensionOf(document, after)).toMatchObject({ status: 'unresolved', value: null, reason: 'target' });

    openInStore(document, after);
    const slot = currentRepairSlots(useAppStore.getState())[0];
    expect(slot.requiresReselection).toBe(true);
    const notice = part.external ? 'propertyPanel.repair.threadReferenceMissing' : 'propertyPanel.repair.representationReferenceMissing';
    expect(slot.reselectionNotice).toBe(notice);
    expect(renderCurrentStore(ReferenceRepairSection)).toContain(t(notice));
    const session = beginReferenceRepair(slot.key);
    if (session === null) throw new Error('参照の修復を始められません');
    // どの形も辺は 1 本ずつなので、候補は今の形のボディの数だけ在る。
    expect(session.candidates.map(({ body, selectable }) => [body.featureId, selectable]))
      .toEqual(bodyIdsOf(after).map((id) => [id, true]));
    expect(commitReferenceRepair(session, session.candidates[0])).toBe('applied');
    const repaired = useAppStore.getState().drawing;
    if (repaired === null) throw new Error('図面なし');
    expect(repaired.dimensions[0].targets).toEqual([edgeTarget(instancesOf(after)[0])]);
    expect(dimensionOf(repaired, after)).toMatchObject({ status: 'resolved', value: 20 });
  });

  it('表し方の欄が無い旧い参照は、表し方を替えた後も形の照合で解き、選び直しを求めず、保存の版も上がらない', async () => {
    const { before, after } = await bothForms({ source: () => catalogSource({ id: 'flange-nut', item: 'M8' }), initial: 'simplified' });
    expect(bodyIdsOf(after)).toEqual(bodyIdsOf(before));
    const { threadRepresentation, ...old } = edgeTarget(instancesOf(before)[0]);
    expect(threadRepresentation).toBe('simplified');
    const document = drawingWith(old);
    expect(dimensionOf(document, after)).toMatchObject({ status: 'resolved', value: 20 });
    openInStore(document, after);
    const slot = currentRepairSlots(useAppStore.getState())[0];
    expect([slot.requiresReselection, slot.reselectionNotice]).toEqual([undefined, undefined]);
    expect(saved(document).schema).toBe(document.schemaVersion);
  });

  it('表し方の無い部品へ替わった時は、選び直しを求めず形の照合に任せる', async () => {
    const before = await sourceOf(assemblyWith(catalogSource({ id: 'flange-nut', item: 'M8' })));
    const document = drawingWith(edgeTarget(instancesOf(before)[0]));
    const plain: DrawingSourceResolution = { ...before,
      dimensionInstances: instancesOf(before).map((instance) => ({ ...instance, threadRepresentation: undefined })) };
    expect(dimensionOf(document, plain)).toMatchObject({ status: 'resolved', value: 20 });
    openInStore(document, plain);
    expect(currentRepairSlots(useAppStore.getState())[0].requiresReselection).toBeUndefined();
  });

  it.each([
    ['表し方の欄を持たない族', () => catalogSource({ id: 't-slot-round-nut' })],
    ['旧い形式の座金', () => createStandardPartSource('plainWasher', 'M8')],
  ])('%s: 参照に欄を付けず、保存の版も上がらない', async (_name, source) => {
    const [instance] = instancesOf(await sourceOf(assemblyWith(source())));
    const document = drawingWith(edgeTarget(instance));
    expect(document.dimensions[0].targets[0]).not.toHaveProperty('threadRepresentation');
    expect(saved(document).schema).toBe(document.schemaVersion);
  });

  it('表し方を替えても同じ形になる部品の参照は、欄が付いても今までどおり解き、選び直しを求めない', async () => {
    const part = { id: 'flange-nut', item: 'M8' };
    const { family } = familyRow(part);
    const build = family.build.bind(family);
    vi.spyOn(family, 'build').mockImplementation((row, values) => build(row, { ...values, representation: 'simplified' }));
    const { before, after } = await bothForms({ source: () => catalogSource(part), initial: 'simplified' });
    const [instance] = instancesOf(before), [replaced] = instancesOf(after);
    expect([instance.threadRepresentation, replaced.threadRepresentation]).toEqual(['simplified', 'modeled']);
    expect(replaced.representationSwitch?.()).toEqual({ differs: false, externalThread: false });
    const document = drawingWith(edgeTarget(instance));
    expect(saved(document).schema).toBe(33);
    expect(dimensionOf(document, after)).toMatchObject({ status: 'resolved', value: 20 });
    expect(resolveViewConstructions(drawingCutBy(faceTarget(instance)), withFace(after)).ok).toBe(true);
    openInStore(document, after);
    const slot = currentRepairSlots(useAppStore.getState())[0];
    expect([slot.requiresReselection, slot.reselectionNotice]).toEqual([undefined, undefined]);
  });

  it.each(ROWS)('%s: 断面の面に選んだ参照も選び直しを案内し、外ねじの時だけ外ねじの文を選ぶ印を持つ', async (_name, part) => {
    const { before, after } = await bothForms(part);
    const document = drawingCutBy(faceTarget(instancesOf(before)[0]));
    expect(resolveViewConstructions(document, withFace(before)).ok).toBe(true);
    expect(repairPlan(document, after)).toEqual({ viewId: 'cut', parentViewId: 'front', parentViewIds: ['front'], targetIndices: [0],
      remainingCount: 1, ...(part.external ? { externalThread: true } : {}) });
  });

  describe('立体の段の名も替わるボールねじ', () => {
    const forms = () => bothForms({ source: () => catalogSource(BALL_SCREW), initial: 'modeled' });

    it('2 つの形でボディの名が違い、省いた形で作った参照も実際の形へ選び直せる', async () => {
      const { before: modeled, after: simplified } = await forms();
      expect([bodyIdsOf(modeled).length, bodyIdsOf(simplified).length]).toEqual([2, 2]);
      expect(bodyIdsOf(modeled)).not.toEqual(bodyIdsOf(simplified));
      for (const instance of instancesOf(simplified)) {
        resetTestStore();
        openInStore(drawingWith(edgeTarget(instance)), modeled);
        const slot = currentRepairSlots(useAppStore.getState())[0];
        expect(slot.reselectionNotice).toBe('propertyPanel.repair.representationReferenceMissing');
        const session = beginReferenceRepair(slot.key);
        if (session === null) throw new Error('参照の修復を始められません');
        expect(session.candidates.map(({ body }) => body.featureId)).toEqual(bodyIdsOf(modeled));
        expect(commitReferenceRepair(session, session.candidates[1])).toBe('applied');
        expect(useAppStore.getState().drawing?.dimensions[0].targets).toEqual([edgeTarget(instancesOf(modeled)[1])]);
      }
    });

    it('断面の面の選び直しは、替わった後のどのボディの面でも受け取る', async () => {
      const { before, after } = await forms();
      const original = faceTarget(instancesOf(before)[0]);
      const document = drawingCutBy(original);
      const plan = repairPlan(document, after);
      const preview: DerivedThreadRepairPreview = { offer: { plan, document, documentId: 'drawing', documentVersion: 1 }, plan,
        working: document, document: { ...document, views: [view] }, source: withFace(after),
        projection: { ok: true, views: [], failures: [], cancelled: false } };
      for (const instance of instancesOf(after)) expect(isDerivedThreadRepairPick(preview, 0, faceTarget(instance))).toBe(true);
      expect(isDerivedThreadRepairPick(preview, 0, original)).toBe(false);
    });
  });
});

describe('別の表し方の部品を作る時(X-15h)', () => {
  const NUT = { id: 'flange-nut', item: 'M8' };

  /** 違いを調べる関数が呼ばれた回数を数えられる形。 */
  function watched(source: DrawingSourceResolution) {
    const asked = vi.fn();
    const dimensionInstances = instancesOf(source).map((instance): DrawingDimensionInstance => ({ ...instance, representationSwitch: () => {
      asked();
      return instance.representationSwitch?.() ?? { differs: true, externalThread: false };
    } }));
    return { asked, source: { ...source, dimensionInstances } };
  }

  /** 同じ規格部品を 2 つ置いた組立。 */
  function twoOf(source: ComponentSource): AssemblyDocument {
    const one = assemblyWith(source);
    return addComponent(one, createComponentFor(one, source));
  }

  it.each(ROWS)('%s: 選んだ時と同じ表し方の間は、違いを 1 度も調べない', async (_name, part) => {
    const { asked, source } = watched(await sourceOf(assemblyWith(part.source())));
    const [instance] = instancesOf(source);
    const document = drawingWith(edgeTarget(instance));
    expect(dimensionOf(document, source)).toMatchObject({ status: 'resolved', value: 20 });
    openInStore(document, source);
    expect(currentRepairSlots(useAppStore.getState())[0].requiresReselection).toBeUndefined();
    expect(resolveViewConstructions(drawingCutBy(faceTarget(instance)), withFace(source)).ok).toBe(true);
    expect(asked).not.toHaveBeenCalled();
  });

  it('表し方が違う参照を解く時に初めて 1 回だけ作り、同じ部品の 2 つ目の配置と 2 回目からは控えを使う', async () => {
    const assembly = twoOf(catalogSource(NUT));
    const build = vi.spyOn(familyRow(NUT).family, 'build');
    const builtForms = () => build.mock.calls.map(([, values]) => values.representation);
    const before = await sourceOf(assembly);
    expect(instancesOf(before)).toHaveLength(2);
    const base = drawingWith(edgeTarget(instancesOf(before)[0]));
    const document: DrawingDocument = { ...base, dimensions: instancesOf(before).map((instance, index) =>
      ({ ...base.dimensions[0], id: `dim-${index + 1}`, targets: [edgeTarget(instance)] })) };
    const statuses = (source: DrawingSourceResolution) =>
      resolveDrawingDimensions(document, drawingDimensionContext(source)).map(({ status }) => status);
    expect(statuses(before)).toEqual(['resolved', 'resolved']);
    expect(new Set(builtForms())).toEqual(new Set(['simplified']));

    build.mockClear();
    const after = await sourceOf(switched(assembly, 'modeled'));
    expect(new Set(builtForms())).toEqual(new Set(['modeled']));

    build.mockClear();
    expect(statuses(after)).toEqual(['unresolved', 'unresolved']);
    expect(builtForms()).toEqual(['simplified']);
    expect(statuses(after)).toEqual(['unresolved', 'unresolved']);
    openInStore(document, after);
    expect(currentRepairSlots(useAppStore.getState()).map(({ requiresReselection }) => requiresReselection)).toEqual([true, true]);
    expect(builtForms()).toEqual(['simplified']);
  });

  it('旧い形式の六角ボルトも、同じ部品の 2 つの配置で 1 つの控えを使う', async () => {
    const [catalog, options] = LEGACY_EXTERNAL[0];
    const [first, second] = instancesOf(await sourceOf(twoOf(createStandardPartSource(catalog, 'M8', options))));
    expect(second.componentId).not.toBe(first.componentId);
    const compared = first.representationSwitch?.();
    expect(compared).toEqual({ differs: true, externalThread: true });
    expect(second.representationSwitch?.()).toBe(compared);
  });

  it('別の表し方で作れない部品は、違う物として選び直しを求める', async () => {
    const { before, after } = await bothForms({ source: () => catalogSource(NUT), initial: 'simplified' });
    const document = drawingWith(edgeTarget(instancesOf(before)[0]));
    vi.spyOn(familyRow(NUT).family, 'build').mockReturnValue(null);
    expect(dimensionOf(document, after)).toMatchObject({ status: 'unresolved', value: null, reason: 'target' });
    openInStore(document, after);
    expect(currentRepairSlots(useAppStore.getState())[0].reselectionNotice).toBe('propertyPanel.repair.representationReferenceMissing');
  });
});

interface ReferenceKind {
  readonly documentWith: (target: ShapeTarget) => DrawingDocument;
  readonly resolves: (document: DrawingDocument, source: DrawingSourceResolution) => boolean;
}

const MARK = { position: [10, 20], height: 3.5, layerId: 'layer-1' } as const;
const withoutDimensions = (target: ShapeTarget): DrawingDocument => ({ ...drawingWith(target), dimensions: [] });
const anchorResolves = (target: DimensionTarget | undefined, document: DrawingDocument, source: DrawingSourceResolution): boolean =>
  target !== undefined && resolveDrawingAnnotationTarget(target, document, drawingDimensionContext(source)) !== null;

/** 寸法と断面の面のほかに、図面が形の参照を持つ物(補助の面は下で別に通す)。 */
const REFERENCE_KINDS: readonly (readonly [string, ReferenceKind])[] = [
  ['注記', {
    documentWith: (target) => ({ ...withoutDimensions(target),
      annotations: [{ ...MARK, id: 'note', kind: 'leaderNote', text: '注', sourceTarget: target }] }),
    resolves: (document, source) => anchorResolves(document.annotations[0].sourceTarget, document, source),
  }],
  ['風船', {
    documentWith: (target) => ({ ...withoutDimensions(target), balloons: [{ id: 'balloon', itemNumber: 1,
      componentIds: target.componentId === undefined ? [] : [target.componentId], position: MARK.position, leader: [], layerId: MARK.layerId,
      sourceTarget: target }] }),
    resolves: (document, source) => anchorResolves(document.balloons[0].sourceTarget, document, source),
  }],
  ['溶接記号', {
    documentWith: (target) => ({ ...withoutDimensions(target), weldSymbols: [{ ...MARK, id: 'weld', system: 'B', target, sides: [],
      allAround: false, fieldWeld: false, tail: '' }] }),
    resolves: (document, source) => resolveDrawingWelds(document, drawingDimensionContext(source))[0].feature !== null,
  }],
  ['データム', {
    documentWith: (target) => ({ ...withoutDimensions(target), datums: [{ ...MARK, id: 'datum', label: 'A', feature: { kind: 'line', target } }] }),
    resolves: (document, source) => resolveDrawingGdt(document, drawingDimensionContext(source)).datums[0].feature !== null,
  }],
  ['幾何公差の枠', {
    documentWith: (target) => ({ ...withoutDimensions(target), gdtFrames: [{ ...MARK, id: 'frame', feature: { kind: 'line', target }, segments: [{
      characteristic: 'straightness', tolerance: { expression: expressionValueFromNumber(0.1), unit: 'mm' }, zone: 'betweenLines',
      material: 'none', datums: [], basicDimensionIds: [] }] }] }),
    resolves: (document, source) => resolveDrawingGdt(document, drawingDimensionContext(source)).frames[0].feature !== null,
  }],
];

/** 2 つの形でボディの名が同じ族(名の違いではなく、表し方の違いで見つける事を確かめる)。 */
const KIND_PARTS: readonly (readonly [string, CatalogCase, boolean, MessageKey])[] = [
  ['外ねじの六角ボルト', { id: 'hex-bolt-main', item: 'M6', values: { length: '20' } }, true, 'propertyPanel.repair.threadReferenceMissing'],
  ['フランジ付き六角ナット', { id: 'flange-nut', item: 'M8' }, false, 'propertyPanel.repair.representationReferenceMissing'],
];

describe.each(KIND_PARTS)('寸法のほかの参照(X-15h): %s', (_part, part, external, notice) => {
  const forms = () => bothForms({ source: () => catalogSource(part), initial: 'simplified' });

  it.each(REFERENCE_KINDS)('%s: 表し方を替えると見つからないと知らせ、選び直すと解ける', async (_name, { documentWith, resolves }) => {
    const { before, after } = await forms();
    expect(bodyIdsOf(after)).toEqual(bodyIdsOf(before));
    const document = documentWith(edgeTarget(instancesOf(before)[0]));
    expect([resolves(document, before), resolves(document, after)]).toEqual([true, false]);

    openInStore(document, after);
    const slots = currentRepairSlots(useAppStore.getState());
    expect(slots.map(({ requiresReselection, reselectionNotice }) => [requiresReselection, reselectionNotice])).toEqual([[true, notice]]);
    const session = beginReferenceRepair(slots[0].key);
    if (session === null) throw new Error('参照の修復を始められません');
    expect(commitReferenceRepair(session, session.candidates[0])).toBe('applied');
    const repaired = useAppStore.getState().drawing;
    if (repaired === null) throw new Error('図面なし');
    expect(resolves(repaired, after)).toBe(true);
  });

  it('補助の面: 表し方を替えると選び直しを案内し、今の形の面を選ぶと解ける', async () => {
    const { before, after } = await forms();
    const projectedFrom = (target: ShapeTarget): DrawingDocument => ({ ...withoutDimensions(target), views: [view, { ...view, id: 'aux',
      name: '補助', kind: 'auxiliary', construction: { kind: 'auxiliary', sourceViewId: view.id,
        plane: { kind: 'face', target, offset: expressionValueFromNumber(0) } } }] });
    const document = projectedFrom(faceTarget(instancesOf(before)[0]));
    expect(resolveViewConstructions(document, withFace(before)).ok).toBe(true);
    expect(repairPlan(document, after)).toEqual({ viewId: 'aux', parentViewId: 'front', parentViewIds: ['front'], targetIndices: [0],
      remainingCount: 1, ...(external ? { externalThread: true } : {}) });
    expect(resolveViewConstructions(projectedFrom(faceTarget(instancesOf(after)[0])), withFace(after)).ok).toBe(true);
  });
});
