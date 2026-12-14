import { workerMeshes, workerSegmentPlacements, type RigidPlacement, type WorkerPose, type WorkerSegment } from '@pointercad/model';
import * as THREE from 'three';

import { LOCAL_DISPLAY_GPU_MESH_BUDGET, type GpuMeshBudget } from './solidMeshAdmission.js';
import type { ViewBounds } from './viewFit.js';

export interface WorkerFigureView {
  readonly id: string;
  readonly pose: WorkerPose;
  readonly preview?: boolean;
  readonly frame?: RigidPlacement;
}

/** 表示の予算で描けなかった作業員(X-12)。層は理由の符号だけを返し、知らせの文は画面の側の一覧(i18n)が持つ。 */
export interface WorkerFigureRefusal {
  readonly id: string;
  readonly reason: 'gpuBudget';
}

/** 検査専用の口(`window.pcadViewportWorkers`)が読む、描いている作業員(id と予告か)と、最後の更新で描けなかった作業員。 */
export interface WorkerFigureLayerView {
  readonly drawn: readonly { readonly id: string; readonly preview: boolean }[];
  readonly refused: readonly WorkerFigureRefusal[];
}

interface Shape {
  readonly segment: WorkerSegment;
  readonly geometry: THREE.BufferGeometry;
  readonly color: string;
}

interface Figure {
  readonly group: THREE.Group;
  readonly segments: ReadonlyMap<WorkerSegment, THREE.Group>;
  readonly materials: readonly THREE.MeshStandardMaterial[];
  readonly heightMm: number;
  readonly preview: boolean;
  pose: WorkerPose | null;
}

function createShapes(heightMm: number): readonly Shape[] {
  return workerMeshes(heightMm).map(({ segment, color, mesh }) => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(mesh.positions, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(mesh.normals, 3));
    geometry.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
    geometry.computeBoundingBox();
    return { segment, geometry, color };
  });
}

function createFigure(shapes: readonly Shape[], heightMm: number, preview: boolean): Figure {
  const group = new THREE.Group();
  const segments = new Map<WorkerSegment, THREE.Group>();
  const materials = new Map<string, THREE.MeshStandardMaterial>();
  for (const shape of shapes) {
    let assembly = segments.get(shape.segment);
    if (assembly === undefined) {
      assembly = new THREE.Group();
      group.add(assembly);
      segments.set(shape.segment, assembly);
    }
    let material = materials.get(shape.color);
    if (material === undefined) {
      material = new THREE.MeshStandardMaterial({ color: shape.color, roughness: 0.76,
        transparent: preview, opacity: preview ? 0.7 : 1, depthWrite: !preview });
      materials.set(shape.color, material);
    }
    assembly.add(new THREE.Mesh(shape.geometry, material));
  }
  return { group, segments, materials: [...materials.values()], heightMm, preview, pose: null };
}

function updateFigure(figure: Figure, pose: WorkerPose): void {
  if (figure.pose === pose) return;
  const placements = workerSegmentPlacements(pose);
  if (placements === null) return;
  for (const [id, segment] of figure.segments) {
    const placement = placements.get(id);
    if (placement === undefined) continue;
    segment.position.set(...placement.position);
    segment.quaternion.set(...placement.rotation);
  }
  figure.pose = pose;
}

export function createWorkerLayer() {
  const group = new THREE.Group();
  const figures = new Map<string, Figure>();
  const geometries = new Map<number, { readonly shapes: readonly Shape[]; readonly owner: symbol; readonly budget: GpuMeshBudget }>();
  let planes: THREE.Plane[] = [];
  let lastRefused: readonly WorkerFigureRefusal[] = [];
  const drop = (id: string, figure: Figure): void => {
    group.remove(figure.group);
    for (const material of figure.materials) material.dispose();
    figures.delete(id);
  };
  const prune = (live: ReadonlySet<number>): void => {
    for (const [height, shapes] of geometries) {
      if (live.has(height)) continue;
      for (const { geometry } of shapes.shapes) geometry.dispose();
      shapes.budget.release(shapes.owner);
      geometries.delete(height);
    }
  };
  return {
    group,
    setSectionPlanes(next: THREE.Plane[]): void {
      planes = next;
      for (const figure of figures.values()) for (const material of figure.materials) material.clippingPlanes = planes;
    },
    update(views: readonly WorkerFigureView[], budget = LOCAL_DISPLAY_GPU_MESH_BUDGET): readonly WorkerFigureRefusal[] {
      const active = new Map(views.map((view) => [view.id, view]));
      const refused: WorkerFigureRefusal[] = [];
      for (const [id, figure] of figures) {
        const next = active.get(id);
        if (next === undefined || next.pose.heightMm !== figure.heightMm || (next.preview === true) !== figure.preview) drop(id, figure);
      }
      const heights = new Set<number>();
      for (const { id, pose, preview, frame } of views) {
        heights.add(pose.heightMm);
        let figure = figures.get(id);
        if (figure === undefined) {
          let catalog = geometries.get(pose.heightMm);
          if (catalog === undefined) {
            const shapes = createShapes(pose.heightMm);
            const owner = Symbol('worker-mesh');
            const bytes = shapes.reduce((total, { geometry }) => total + (geometry.getAttribute('position')?.array.byteLength ?? 0)
              + (geometry.getAttribute('normal')?.array.byteLength ?? 0) + (geometry.index?.array.byteLength ?? 0), 0);
            if (!budget.reserve(owner, bytes)) {
              for (const { geometry } of shapes) geometry.dispose();
              refused.push({ id, reason: 'gpuBudget' });
              continue;
            }
            catalog = { shapes, owner, budget };
            geometries.set(pose.heightMm, catalog);
          }
          figure = createFigure(catalog.shapes, pose.heightMm, preview === true);
          for (const material of figure.materials) material.clippingPlanes = planes;
          figures.set(id, figure);
          group.add(figure.group);
        }
        if (frame === undefined) {
          figure.group.position.set(0, 0, 0);
          figure.group.quaternion.identity();
        } else {
          figure.group.position.set(...frame.position);
          figure.group.quaternion.set(...frame.rotation);
        }
        updateFigure(figure, pose);
      }
      prune(heights);
      lastRefused = refused;
      return refused;
    },
    view(): WorkerFigureLayerView {
      return { drawn: [...figures].map(([id, figure]) => ({ id, preview: figure.preview })), refused: lastRefused };
    },
    bounds(): ViewBounds | null {
      const box = new THREE.Box3().setFromObject(group);
      return box.isEmpty() ? null : { min: box.min.toArray(), max: box.max.toArray() };
    },
    dispose(): void {
      for (const [id, figure] of figures) drop(id, figure);
      prune(new Set());
      lastRefused = [];
    },
  };
}
