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
    update(views: readonly WorkerFigureView[], budget = LOCAL_DISPLAY_GPU_MESH_BUDGET): void {
      const active = new Map(views.map((view) => [view.id, view]));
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
    },
    bounds(): ViewBounds | null {
      const box = new THREE.Box3().setFromObject(group);
      return box.isEmpty() ? null : { min: box.min.toArray(), max: box.max.toArray() };
    },
    dispose(): void {
      for (const [id, figure] of figures) drop(id, figure);
      prune(new Set());
    },
  };
}
