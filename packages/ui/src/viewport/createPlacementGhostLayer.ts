/**
 * 置く途中の仮の姿の層(R-01)。置く点を選ぶ間、吸着した点に、置く前の回しを掛けた向きで印を出す。
 * - 向きの印: 部品の X・Y・Z の向きの 3 本の線(色は軸の色。長さは画面の上で一定)。出す時はいつも出す。
 * - 形の箱: 同じ形の部品が今の表示に在る時は、部品の座標の外接箱を、置く向きで回した実線の箱(色はアクセント色 track)。
 * - 見積もりの箱(R-06): 表示に無い部品の、部品の元から見積もった箱。実線の箱と同じ色の破線で描き、見積もりである事を形で示す
 *   (色だけに頼らない。破線の刻みは 1 辺 1 の立方体の辺の上の割合なので、箱の大きさに依らず 1 辺に同じ数)。
 * 文書の形ではない一時の印なので、部品の後ろでも見えるように深度を見ない(一筆書きの層と同じ)。断面で切らない(案内であって形ではない)。
 * 線(形と材質)は初めて仮の姿を出す時に作って足す(破線の箱は初めて見積もりの箱を出す時)。何も出していない場面には何も置かない
 * (接合チェック・伸縮の予告・穴の当たりの層と同じく、中身が無い間は場面から形と材質を辿れない)。作った後は点・向き・大きさだけを替える
 * (三角形を持たないので、描く重さはほとんど増えない)。同じ仮の姿なら何もしない。16 進の色はここに書かない(themeColors.ts の軸の色と track)。
 */
import type { PartBox, Quaternion, Vec3 } from '@pointercad/model';
import * as THREE from 'three';

import type { PlacementPreviewMesh } from '../assembly/placementPreviewGeometry.js';
import { LOCAL_DISPLAY_GPU_MESH_BUDGET, type GpuMeshBudget } from './solidMeshAdmission.js';
import { labelWorldHeight } from './cameraMath.js';
import { DEFAULT_THEME_COLORS, type ThemeColors } from './themeColors.js';

/**
 * 置く途中の仮の姿: 部品の原点が来る点(世界の座標、mm)、置く向き、部品の座標の外接箱(無ければ向きの印だけ)。
 * `estimated` は、箱が表示の網からではなく部品の元から見積もった物である印(R-06。破線で描く)。
 */
export interface PlacementGhost {
  readonly origin: Vec3;
  readonly rotation: Quaternion;
  readonly box: PartBox | null;
  readonly estimated?: true;
  readonly meshes?: readonly PlacementPreviewMesh[];
}

/**
 * 今描いている仮の姿(画面検査が読む)。箱の中心と大きさは部品の座標(置く向きを掛ける前)。箱が無い時は null。
 * 点と向きは、仮の姿を置いた点(世界の座標、mm)と置く向き(四元数 x・y・z・w)。仮の姿を出していない時は null(X-13)。
 */
export interface PlacementGhostView {
  readonly shown: boolean;
  readonly box: 'none' | 'solid' | 'dashed';
  readonly surface?: true;
  readonly center: Vec3 | null;
  readonly size: Vec3 | null;
  readonly origin: Vec3 | null;
  readonly rotation: Quaternion | null;
}

/** 層の口。3D の場面の層の束(viewportSceneResources.ts の createSceneLayers の戻り)に型の名で載るので書き出す。 */
export interface PlacementGhostLayer {
  readonly group: THREE.Group;
  /** 仮の姿を描く。null で隠す(作った線は破棄まで持つ)。 */
  update(ghost: PlacementGhost | null, budget?: GpuMeshBudget): void;
  /** 向きの印の長さを画面の上で一定に保つ(描くたびに呼ぶ。札の大きさと同じ計り方)。線を作る前に決めた長さも、作った線に掛かる。 */
  updateScreenScale(distance: number, viewportHeightPixels: number, uiScalePercent: number): void;
  setThemeColors(colors: ThemeColors): void;
  /** 今描いている仮の姿を、描いた線から読む。 */
  view(): PlacementGhostView;
  /** 作った線の形と材質を返す。まだ作っていない時は何もしない。 */
  dispose(): void;
}

type GhostLine = THREE.LineSegments<THREE.BufferGeometry, THREE.LineBasicMaterial>;
type DashedGhostLine = THREE.LineSegments<THREE.BufferGeometry, THREE.LineDashedMaterial>;

/** 作った線: 部品の X・Y・Z の向きの 3 本と、形の箱(初めて仮の姿を出す時に作る)。 */
interface GhostLines {
  readonly axisLines: readonly GhostLine[];
  readonly boxLines: GhostLine;
}

/** 向きの印の 1 本の長さ(画素)。 */
const TRIAD_PIXELS = 48;
/** 描く順。深度を見ないので前後はこの数で決まる。一筆書きの層と同じ(接合チェックの印より後)。 */
const GHOST_RENDER_ORDER = 4;
/** 箱の線の不透明度(部品の線と見分ける)。 */
const BOX_OPACITY = 0.85;
/** 見積もりの箱の破線の長さと間(1 辺 1 の立方体の辺の上の長さ。1 辺に破線 5 つ)。 */
const ESTIMATE_DASH = 0.12;
const ESTIMATE_GAP = 0.08;
/** 部品の X・Y・Z の向きの線の先(長さ 1。層が画面の上の長さへ伸ばす)。 */
const AXIS_ENDS: readonly Vec3[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];

function axisColors(colors: ThemeColors): readonly number[] {
  return [colors.axisX, colors.axisY, colors.axisZ];
}

function overlayMaterial(color: number, opacity = 1): THREE.LineBasicMaterial {
  return new THREE.LineBasicMaterial({ color, opacity, depthTest: false, depthWrite: false, transparent: true });
}

/** 一時の印の線の共通の設定(描く順と、視錐台の外し込みを省く。印は常に描く)。 */
function asOverlay<T extends GhostLine>(object: T, name: string): T {
  object.name = name;
  object.renderOrder = GHOST_RENDER_ORDER;
  object.frustumCulled = false;
  return object;
}

/** 1 辺 1 の立方体の辺の線の形(層が点・向き・大きさを掛ける)。 */
function unitBoxEdges(): THREE.EdgesGeometry {
  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  const edges = new THREE.EdgesGeometry(unitBox);
  unitBox.dispose();
  return edges;
}

/** 見積もりの箱の破線を今の色で作る(実線の箱と同じ色・不透明度・深度の扱い)。初めは隠す。 */
function createEstimateLines(colors: ThemeColors): DashedGhostLine {
  const material = new THREE.LineDashedMaterial({ color: colors.track, opacity: BOX_OPACITY, dashSize: ESTIMATE_DASH, gapSize: ESTIMATE_GAP,
    depthTest: false, depthWrite: false, transparent: true });
  const dashed = asOverlay(new THREE.LineSegments(unitBoxEdges(), material), 'placement-ghost:estimate-box');
  dashed.computeLineDistances();
  dashed.visible = false;
  return dashed;
}

/** 箱の線を、部品の座標の外接箱の中心へ置き、大きさを掛ける。 */
function placeBoxLines(object: GhostLine, box: PartBox): void {
  object.position.set((box.min[0] + box.max[0]) / 2, (box.min[1] + box.max[1]) / 2, (box.min[2] + box.max[2]) / 2);
  object.scale.set(box.max[0] - box.min[0], box.max[1] - box.min[1], box.max[2] - box.min[2]);
}

/** 線を今の色で作る。軸の線は長さ 1、箱は 1 辺 1 の立方体の辺(層が点・向き・大きさを掛ける)。箱は初めは隠す。 */
function createGhostLines(colors: ThemeColors): GhostLines {
  const palette = axisColors(colors);
  const axisLines = AXIS_ENDS.map((end, index) => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, end[0], end[1], end[2]], 3));
    return asOverlay(new THREE.LineSegments(geometry, overlayMaterial(palette[index] ?? colors.track)), `placement-ghost:axis-${String(index)}`);
  });
  const boxLines = asOverlay(new THREE.LineSegments(unitBoxEdges(), overlayMaterial(colors.track, BOX_OPACITY)), 'placement-ghost:box');
  boxLines.visible = false;
  return { axisLines, boxLines };
}

/** 線の色を替える(軸の色と案内線の色)。 */
function paintGhostLines(lines: GhostLines, colors: ThemeColors): void {
  const palette = axisColors(colors);
  lines.axisLines.forEach((line, index) => { line.material.color.setHex(palette[index] ?? colors.track); });
  lines.boxLines.material.color.setHex(colors.track);
}

/** 仮の姿を置いた点と向き(入れ物の位置と回転。update が仮の姿の origin・rotation をそのまま入れる)。出していない時は null。 */
function ghostPose(shown: boolean, pose: THREE.Group): Pick<PlacementGhostView, 'origin' | 'rotation'> {
  if (!shown) return { origin: null, rotation: null };
  const { position, quaternion } = pose;
  return { origin: [position.x, position.y, position.z], rotation: [quaternion.x, quaternion.y, quaternion.z, quaternion.w] };
}

export function createPlacementGhostLayer(): PlacementGhostLayer {
  const group = new THREE.Group();
  group.name = 'placement-ghost';
  group.visible = false;
  // 置く点と向きを持つ入れ物と、向きの印の入れ物(どちらも形と材質を持たない)。線は、この中の部品の座標で描く。
  const pose = new THREE.Group();
  pose.name = 'placement-ghost:pose';
  group.add(pose);
  const axes = new THREE.Group();
  axes.name = 'placement-ghost:axes';
  pose.add(axes);
  let colors: ThemeColors = DEFAULT_THEME_COLORS;
  let lines: GhostLines | null = null;
  /** 見積もりの箱の破線(初めて見積もりの箱を出す時に作る)。 */
  let estimateLines: DashedGhostLine | null = null;
  let last: PlacementGhost | null = null;
  const surfaces = createPlacementSurfaces(pose);
  /** 線を返す。初めての時だけ、今の色で作って入れ物へ足す。 */
  const ensureLines = (): GhostLines => {
    if (lines !== null) return lines;
    const made = createGhostLines(colors);
    axes.add(...made.axisLines);
    pose.add(made.boxLines);
    lines = made;
    return made;
  };
  /** 見積もりの箱の破線を返す。初めての時だけ、今の色で作って入れ物へ足す。 */
  const ensureEstimateLines = (): DashedGhostLine => {
    if (estimateLines !== null) return estimateLines;
    const made = createEstimateLines(colors);
    pose.add(made);
    estimateLines = made;
    return made;
  };

  return {
    group,
    update(ghost, budget): void {
      if (ghost === last) return;
      last = ghost;
      group.visible = ghost !== null;
      const drawSurface = surfaces.update(ghost?.meshes, colors.track, budget ?? LOCAL_DISPLAY_GPU_MESH_BUDGET);
      if (ghost === null) return;
      const { boxLines } = ensureLines();
      pose.position.set(...ghost.origin);
      pose.quaternion.set(...ghost.rotation);
      const box = ghost.box;
      // 見積もりの箱は破線、表示の網からの箱は実線。描かない方の箱は隠す。
      const drawn = box === null || drawSurface ? null : ghost.estimated === true ? ensureEstimateLines() : boxLines;
      boxLines.visible = drawn === boxLines;
      if (estimateLines !== null) estimateLines.visible = drawn === estimateLines;
      if (drawn !== null && box !== null) placeBoxLines(drawn, box);
    },
    view(): PlacementGhostView {
      const solid = lines?.boxLines.visible === true ? lines.boxLines : null;
      const dashed = estimateLines?.visible === true ? estimateLines : null;
      const drawn = group.visible ? dashed ?? solid : null;
      const at = ghostPose(group.visible, pose);
      if (drawn === null) {
        const surface = group.visible ? surfaces.bounds() : null;
        if (surface !== null) return { shown: true, box: 'none', surface: true, ...surface, ...at };
        return { shown: group.visible, box: 'none', center: null, size: null, ...at };
      }
      const { position, scale } = drawn;
      return { shown: true, box: drawn === dashed ? 'dashed' : 'solid', center: [position.x, position.y, position.z],
        size: [scale.x, scale.y, scale.z], ...at };
    },
    updateScreenScale(distance, viewportHeightPixels, uiScalePercent): void {
      const length = labelWorldHeight(TRIAD_PIXELS, distance, viewportHeightPixels, uiScalePercent);
      // 区画の高さが 0 の時など、長さが決まらない時は前の長さのまま。
      if (Number.isFinite(length) && length > 0) axes.scale.setScalar(length);
    },
    setThemeColors(next): void {
      colors = next;
      if (lines !== null) paintGhostLines(lines, next);
      estimateLines?.material.color.setHex(next.track);
      surfaces.setColor(next.track);
    },
    dispose(): void {
      // まだ作っていない時は返す物が無い(破線の箱は、線を作った後にだけ作る)。
      surfaces.dispose();
      if (lines === null) return;
      axes.remove(...lines.axisLines);
      pose.remove(lines.boxLines);
      const made: GhostLine[] = [...lines.axisLines, lines.boxLines];
      if (estimateLines !== null) {
        pose.remove(estimateLines);
        made.push(estimateLines);
      }
      for (const line of made) {
        line.geometry.dispose();
        line.material.dispose();
      }
      lines = null;
      estimateLines = null;
    },
  };
}

/** Own only GPU copies; the mesh arrays stay owned by the source publication. */
function createPlacementSurfaces(parent: THREE.Group) {
  const owner = Symbol('placement-ghost-surfaces');
  type Surface = THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  let current: readonly PlacementPreviewMesh[] | undefined;
  let budget: GpuMeshBudget | undefined;
  let active: Surface[] = [];
  const dispose = (): void => {
    for (const mesh of active) {
      parent.remove(mesh);
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
    active = [];
    current = undefined;
    budget?.release(owner);
    budget = undefined;
  };
  return {
    update(meshes: readonly PlacementPreviewMesh[] | undefined, color: number, nextBudget: GpuMeshBudget): boolean {
      if (current === meshes && budget === nextBudget) return active.length > 0;
      dispose();
      if (meshes === undefined || meshes.length === 0) return false;
      const bytes = meshes.reduce((sum, mesh) => sum + mesh.positions.byteLength + mesh.indices.byteLength, 0);
      if (!nextBudget.reserve(owner, bytes)) return false;
      budget = nextBudget;
      current = meshes;
      try {
        for (const source of meshes) {
          const geometry = new THREE.BufferGeometry();
          const material = new THREE.MeshBasicMaterial({ color, opacity: 0.43, transparent: true, depthWrite: false });
          const mesh = new THREE.Mesh(geometry, material);
          mesh.name = 'placement-ghost:surface';
          active.push(mesh);
          geometry.setAttribute('position', new THREE.BufferAttribute(source.positions, 3));
          geometry.setIndex(new THREE.BufferAttribute(source.indices, 1));
          mesh.position.set(...source.origin);
          parent.add(mesh);
        }
      } catch {
        dispose();
        return false;
      }
      return active.length > 0;
    },
    bounds(): { center: Vec3; size: Vec3 } | null {
      const bounds = new THREE.Box3();
      const local = new THREE.Box3();
      for (const mesh of active) {
        if (mesh.geometry.boundingBox === null) mesh.geometry.computeBoundingBox();
        const meshBounds = mesh.geometry.boundingBox;
        if (meshBounds !== null) bounds.union(local.copy(meshBounds).translate(mesh.position));
      }
      if (bounds.isEmpty()) return null;
      const center = bounds.getCenter(new THREE.Vector3());
      const size = bounds.getSize(new THREE.Vector3());
      return { center: [center.x, center.y, center.z], size: [size.x, size.y, size.z] };
    },
    setColor(color: number): void {
      for (const mesh of active) mesh.material.color.setHex(color);
    },
    dispose,
  };
}
