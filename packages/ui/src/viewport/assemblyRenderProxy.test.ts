/**
 * 大きな組立の簡略表示(V-05)。切り替えで、表示の三角形の数が減る事を測る。
 *
 * 製品の鎖をそのまま通す: 簡略にする部品(simpleComponents)→ buildAssemblyGeometry が規格部品ごとに円柱か箱を決める
 * (createAssemblyLayer.ts の proxyForCatalog)→ 層が元の体の代わりに外形の形を描く(fillProxy と assemblyProxyGeometry)。
 * 数えるのは層の中の面(Mesh)の三角形。期待は入力と幾何から決める(製品の数を写さない)。
 */
import {
  createAssemblyDocument,
  DEFAULT_COMPONENT_PLACEMENT,
  EMPTY_PART_LIBRARY,
  IDENTITY_PLACEMENT,
  type AssemblyComponent,
  type SolidBody,
  type StandardCatalogId,
} from '@pointercad/model';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { resetTestStore } from '../store/testing/createTestStore.js';
import { useAppStore } from '../store/useAppStore.js';
import { AssemblyUiBackingLedger } from './assemblyMeshAdmission.js';
import { buildAssemblyGeometry, createAssemblyLayer, type AssemblyGeometryInput } from './createAssemblyLayer.js';
import { assemblyBundleOf, type SimpleRenderingInputs } from './viewportCanvasStoreViews.js';

/** three の形から体を作る(createAssemblyLayer.test.ts の makeBoxBody と同じ形)。三角形の数は添字の数 / 3。 */
function meshBody(geometry: THREE.BufferGeometry): SolidBody {
  const edges = new THREE.EdgesGeometry(geometry);
  try {
    const indices = geometry.getIndex();
    if (indices === null) throw new Error('三角形がありません。');
    return {
      featureId: 'body-1',
      mesh: {
        positions: new Float32Array(geometry.getAttribute('position').array),
        normals: new Float32Array(geometry.getAttribute('normal').array),
        indices: new Uint32Array(indices.array),
        edgePositions: new Float32Array(edges.getAttribute('position').array),
        triangleCount: indices.count / 3,
      },
      volume: 1,
      isValid: true,
      faces: [],
      edges: [],
      vertices: [],
      threadMarks: [],
    };
  } finally {
    edges.dispose();
    geometry.dispose();
  }
}

/** 半径 5・高さ 20・周 64 分割の円柱を Z に立て、中心を (30, -4, 7) へ動かした体。三角形は側面 64 × 2 と蓋 64 × 2 で 256。 */
const cylinderBody = (): SolidBody => meshBody(new THREE.CylinderGeometry(5, 5, 20, 64).rotateX(Math.PI / 2).translate(30, -4, 7));
/** 20 × 10 × 6 の箱の体。三角形は 6 面 × 2 で 12。 */
const boxBody = (): SolidBody => meshBody(new THREE.BoxGeometry(20, 10, 6));

/** 規格部品 1 つを置いた材料。simple が真なら、その部品を簡略表示にする。 */
function inputFor(catalog: StandardCatalogId, body: SolidBody, simple: boolean): AssemblyGeometryInput {
  const component: AssemblyComponent = {
    id: 'component-1',
    name: 'component-1',
    source: { kind: 'standardPart', catalog, size: 'test', options: {}, catalogRevision: 'test', generatorRevision: 'test' },
    placement: DEFAULT_COMPONENT_PLACEMENT,
    fixed: false,
    visible: true,
    suppressed: false,
  };
  return {
    components: [component],
    placements: new Map([['component-1', IDENTITY_PLACEMENT]]),
    partKeys: new Map([['component-1', 'part-1']]),
    bodies: new Map([['part-1', [body]]]),
    hoveredComponentId: null,
    selectedComponentIds: [],
    ...(simple ? { simpleComponents: new Set(['component-1']) } : {}),
  };
}

/**
 * 描く面(Mesh)か。素の instanceof THREE.Mesh は Mesh<any, any, any> になるので、形まで見て THREE.Mesh に絞る
 * (createViewportScene.test.ts の isOverlayMesh と同じ形)。
 */
function isDrawnMesh(object: THREE.Object3D): object is THREE.Mesh {
  return object instanceof THREE.Mesh && object.visible && object.geometry instanceof THREE.BufferGeometry;
}

function drawnMeshes(root: THREE.Object3D): THREE.Mesh[] {
  const meshes: THREE.Mesh[] = [];
  root.traverse((object) => {
    if (isDrawnMesh(object)) meshes.push(object);
  });
  return meshes;
}

/** 層が描く三角形の数(面の形の添字の数 / 3 × 描く個数)。 */
function drawnTriangles(root: THREE.Object3D): number {
  return drawnMeshes(root).reduce((total, mesh) => {
    const index = mesh.geometry.getIndex();
    const corners = index === null ? mesh.geometry.getAttribute('position').count : index.count;
    return total + corners / 3 * (mesh instanceof THREE.InstancedMesh ? mesh.count : 1);
  }, 0);
}

/** 切り替えを 切 → 入 → 切 の順に層へ渡し、そのたびに描く三角形の数を返す。 */
function trianglesWhileToggling(catalog: StandardCatalogId, body: SolidBody): readonly number[] {
  const layer = createAssemblyLayer(undefined, { uiBackings: new AssemblyUiBackingLedger() });
  try {
    return [false, true, false].map((simple) => {
      layer.update(buildAssemblyGeometry(inputFor(catalog, body, simple)), 'shadedWithEdges');
      return drawnTriangles(layer.group);
    });
  } finally {
    layer.dispose();
  }
}

describe('大きな組立の簡略表示(V-05)', () => {
  it('軸受(円柱で表す規格部品)は、簡略表示で三角形が 256 から減り、戻すと 256 に戻る', () => {
    const body = cylinderBody();
    expect(body.mesh.triangleCount).toBe(64 * 2 + 64 * 2);
    const [detailed, simplified, restored] = trianglesWhileToggling('deepGrooveBallBearing', body);
    expect(detailed).toBe(256);
    expect(simplified).toBeGreaterThan(0);
    expect(simplified).toBeLessThan(detailed);
    expect(restored).toBe(256);
  });
  it('ボルト(箱で表す規格部品)は、簡略表示で箱の 12 三角形になり、箱は元の体の各軸の最小と最大に合う', () => {
    const body = cylinderBody();
    const layer = createAssemblyLayer(undefined, { uiBackings: new AssemblyUiBackingLedger() });
    try {
      layer.update(buildAssemblyGeometry(inputFor('hexBolt', body, false)), 'shadedWithEdges');
      expect(drawnTriangles(layer.group)).toBe(256);
      layer.update(buildAssemblyGeometry(inputFor('hexBolt', body, true)), 'shadedWithEdges');
      expect(drawnTriangles(layer.group)).toBe(6 * 2);
      const meshes = drawnMeshes(layer.group);
      expect(meshes).toHaveLength(1);
      const [mesh] = meshes;
      mesh.geometry.computeBoundingBox();
      const bounds = mesh.geometry.boundingBox;
      // 元の体の外形: 中心 (30, -4, 7)、半径 5、高さ 20(Z)。
      expect(bounds?.min.toArray().map((value) => Number(value.toFixed(4)))).toEqual([25, -9, -3]);
      expect(bounds?.max.toArray().map((value) => Number(value.toFixed(4)))).toEqual([35, 1, 17]);
    } finally {
      layer.dispose();
    }
  });
  it.each([
    ['deepGrooveBallBearing', '円柱'],
    ['hexBolt', '箱'],
  ] as const)('元の体が 12 三角形の箱なら、%s(%s)の簡略表示でも 12 のまま(増やさない)', (...[catalog, proxyShape]) => {
    expect(trianglesWhileToggling(catalog, boxBody()), proxyShape).toEqual([12, 12, 12]);
  });
});

/** 層の中の面の形を、三角形の数ごとに引く(数の違う形だけを並べる時に使う)。 */
function shapesByTriangles(root: THREE.Object3D): ReadonlyMap<number, THREE.BufferGeometry> {
  return new Map(drawnMeshes(root).map((mesh) => {
    const index = mesh.geometry.getIndex();
    return [(index === null ? mesh.geometry.getAttribute('position').count : index.count) / 3, mesh.geometry] as const;
  }));
}

describe('簡略表示の切り替えで、変わっていない部品の形を作り直さない(V-05 の「形の作り直しを減らす」)', () => {
  it('軸受だけを切り替えても、ボルト(12 三角形)の形は同じ物のまま。入のまま描き直しても、軸受の代わりの形は同じ物のまま', () => {
    // 体の並びは 1 回だけ作る(層は同じ並びを渡し直した時に形を作り直さない。createAssemblyLayer.ts の AssemblyPartShape の注)。
    const bearingBodies = [cylinderBody()], boltBodies = [boxBody()];
    const bolt: AssemblyComponent = { ...inputFor('hexBolt', boltBodies[0], false).components[0], id: 'component-2', name: 'component-2' };
    const twoParts = (simple: boolean): AssemblyGeometryInput => {
      const bearing = inputFor('deepGrooveBallBearing', bearingBodies[0], simple);
      return { ...bearing, components: [...bearing.components, bolt],
        placements: new Map([['component-1', IDENTITY_PLACEMENT], ['component-2', IDENTITY_PLACEMENT]]),
        partKeys: new Map([['component-1', 'part-1'], ['component-2', 'part-2']]),
        bodies: new Map([['part-1', bearingBodies], ['part-2', boltBodies]]) };
    };
    const layer = createAssemblyLayer(undefined, { uiBackings: new AssemblyUiBackingLedger() });
    try {
      const shapesAt = (simple: boolean): ReadonlyMap<number, THREE.BufferGeometry> => {
        layer.update(buildAssemblyGeometry(twoParts(simple)), 'shadedWithEdges');
        return shapesByTriangles(layer.group);
      };
      const off = shapesAt(false);
      expect([...off.keys()].sort((a, b) => a - b)).toEqual([12, 256]);
      const on = shapesAt(true);
      const proxyTriangles = [...on.keys()].filter((count) => count !== 12);
      expect(proxyTriangles).toHaveLength(1);
      expect(proxyTriangles[0]).toBeLessThan(256);
      expect(on.get(12)).toBe(off.get(12));
      const onAgain = shapesAt(true);
      expect(onAgain.get(proxyTriangles[0])).toBe(on.get(proxyTriangles[0]));
      expect(onAgain.get(12)).toBe(off.get(12));
      expect(shapesAt(false).get(12)).toBe(off.get(12));
    } finally {
      layer.dispose();
    }
  });
});

/*
 * 切り替えの口: 店の assemblyRendering の入・切が、描く一式で規格部品を外形の形に替えるかを決める。
 * 条件の関数(viewportCanvasStoreViews.ts の simpleRootsForRendering)は書き出されていないので、製品の入口
 * assemblyBundleOf を通し、一式の部品が代わりの形(proxy)を持つかで見る。条件が読む欄の表と作り直しの合図は
 * simpleRenderingInputs.test.ts が見るので、ここでは見ない。条件のうち、置く間(assemblyPlacement)と部品を拾う間
 * (assemblyComponentPick)に元の形へ戻す事は、ここの 3 本目で見る(値の形は、その単体の CHANGED の型つきの値と同じ)。
 */
function openBearing(): string {
  resetTestStore();
  const bearing = inputFor('deepGrooveBallBearing', cylinderBody(), false);
  useAppStore.getState().openAssembly({ ...createAssemblyDocument('simple-display'), components: bearing.components },
    EMPTY_PART_LIBRARY);
  const { assembly, activeDocumentId } = useAppStore.getState();
  if (assembly === null) throw new Error('組立が開いていません。');
  useAppStore.setState({
    requestedGeneration: 0, completedGeneration: 0, recomputeCancelled: false,
    assemblyView: { sourceDocument: assembly,
      resolved: { parts: new Map(), placements: bearing.placements, partKeys: bearing.partKeys, errors: [] },
      bodies: bearing.bodies, appearances: new Map(), diagnosis: null, mateTargetErrors: new Map() },
  });
  return activeDocumentId;
}

const proxiesNow = (): readonly string[] => assemblyBundleOf(useAppStore.getState()).parts.map((part) => part.proxy ?? 'real');

describe('簡略表示の切り替えの口(V-05)', () => {
  it('組立全体の入・切と部品ごとの上書きで、軸受を円柱の形に替えるかが変わる', () => {
    const documentId = openBearing();
    expect(proxiesNow()).toEqual(['real']);
    const cases: readonly (readonly ['real' | 'simple', ReadonlyMap<string, 'real' | 'simple'>, string])[] = [
      ['simple', new Map(), 'cylinder'],
      ['real', new Map(), 'real'],
      ['simple', new Map([['component-1', 'real']]), 'real'],
      ['real', new Map([['component-1', 'simple']]), 'cylinder'],
    ];
    for (const [all, overrides, expected] of cases) {
      useAppStore.setState({ assemblyRendering: { documentId, all, overrides } });
      expect(proxiesNow(), `${all} / ${JSON.stringify([...overrides])}`).toEqual([expected]);
    }
  });
  it('別の文書の切り替えは効かず、体でない物(面)を選ぶ間は入でも元の形に戻す', () => {
    const documentId = openBearing();
    useAppStore.setState({ assemblyRendering: { documentId: `${documentId}-other`, all: 'simple', overrides: new Map() } });
    expect(proxiesNow()).toEqual(['real']);
    useAppStore.setState({ assemblyRendering: { documentId, all: 'simple', overrides: new Map() } });
    expect(proxiesNow()).toEqual(['cylinder']);
    useAppStore.setState({ selectionKind: 'face' });
    expect(proxiesNow()).toEqual(['real']);
    useAppStore.setState({ selectionKind: 'body' });
    expect(proxiesNow()).toEqual(['cylinder']);
  });
  it('置く間と部品を拾う間は入でも元の形に戻し、終われば円柱に戻す', () => {
    const documentId = openBearing();
    useAppStore.setState({ assemblyRendering: { documentId, all: 'simple', overrides: new Map() } });
    expect(proxiesNow()).toEqual(['cylinder']);
    // 置く物を選んでいる間(置く操作の始まり)と、置く点の部品を拾う間。開いた組立の文書の物にする。
    const placing: SimpleRenderingInputs['assemblyPlacement'] = { kind: 'choosing', requestId: 'request-1', documentId };
    const picking: SimpleRenderingInputs['assemblyComponentPick'] = {
      documentId, purpose: 'placementPoint', candidates: [], placement: { kind: 'partFile' }, notice: null };
    useAppStore.setState({ assemblyPlacement: placing });
    expect(proxiesNow()).toEqual(['real']);
    useAppStore.setState({ assemblyPlacement: null });
    expect(proxiesNow()).toEqual(['cylinder']);
    useAppStore.setState({ assemblyComponentPick: picking });
    expect(proxiesNow()).toEqual(['real']);
    useAppStore.setState({ assemblyComponentPick: null });
    expect(proxiesNow()).toEqual(['cylinder']);
  });
});
