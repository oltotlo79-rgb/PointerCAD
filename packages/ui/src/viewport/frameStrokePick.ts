import {
  applyPlacementToPoint, DEFAULT_STANDARD_SECTION_LENGTH, placedFrameMembers, steelLength, steelProductFromSource, steelSectionBounds,
  type AssemblyDocument, type RigidPlacement, type Vec3, type WorkPlane,
} from '@pointercad/model';

import { addScaled, lerpVec3 } from '@pointercad/model/vec3';

import { frameStrokeLevelPlane, type FrameStrokeHit, type MemberDivision } from '../assembly/frameStroke.js';
import { snapStrokePointToGrid, type PlacementGridSnap } from '../assembly/placementGridSnap.js';
import type { FrameUp } from '../assembly/frameLayoutInput.js';
import { SUB_SHAPE_PICK_RADIUS_PIXELS } from '../solid/pickSubShape.js';
import { subShapeFrameOrigin, type SubShapeBody } from '../solid/subShapeSelection.js';

/**
 * Pick vertices first, then eligible linear-member division points, then the drawing plane.
 * Apply the fixed grid only to the drawing-plane fallback.
 */

/** 頂点を探す部品の並び(アセンブリの文書と表示から渡す)。 */
interface FrameStrokePickSource {
  readonly components: readonly { readonly id: string; readonly suppressed: boolean; readonly visible: boolean }[];
  readonly placements: ReadonlyMap<string, RigidPlacement>;
  readonly partKeys: ReadonlyMap<string, string>;
  readonly bodies: ReadonlyMap<string, readonly SubShapeBody[]>;
  readonly midpointSnap?: { readonly document: AssemblyDocument; readonly radiusPixels: number };
}

/** 画面の写し方と、作図面の上の点の求め方(3D の画面の scene の口)。 */
interface FrameStrokePickScene {
  worldToScreen(point: Vec3): readonly [number, number] | null;
  screenToPlanePoint?(x: number, y: number, plane: WorkPlane): Vec3 | null;
}

/** 画面で一番近い頂点のワールドの点(当たりの半径の外なら null)。 */
function nearestVertex(source: FrameStrokePickSource, scene: FrameStrokePickScene, pointer: readonly [number, number],
  radiusPixels: number): Vec3 | null {
  let best: { readonly point: Vec3; readonly distance: number } | null = null;
  for (const component of source.components) {
    if (component.suppressed || !component.visible) continue;
    const placement = source.placements.get(component.id);
    const partKey = source.partKeys.get(component.id);
    const bodies = partKey === undefined ? undefined : source.bodies.get(partKey);
    if (placement === undefined || bodies === undefined) continue;
    for (const body of bodies) {
      if (subShapeFrameOrigin(body) === null) continue;
      for (const vertex of body.vertices) {
        const point = applyPlacementToPoint(placement, vertex.position);
        const screen = scene.worldToScreen(point);
        if (screen === null) continue;
        const distance = Math.hypot(screen[0] - pointer[0], screen[1] - pointer[1]);
        if (distance <= radiusPixels && (best === null || distance < best.distance)) best = { point, distance };
      }
    }
  }
  return best?.point ?? null;
}

interface MemberSnapPoint {
  readonly point: Vec3;
  readonly division?: MemberDivision;
}

const MEMBER_RATIOS = [
  { ratio: 1 / 2 }, { ratio: 1 / 3, division: '1/3' }, { ratio: 2 / 3, division: '2/3' },
  { ratio: 1 / 4, division: '1/4' }, { ratio: 3 / 4, division: '3/4' },
] as const satisfies readonly { readonly ratio: number; readonly division?: MemberDivision }[];

function divisionPoints(start: Vec3, end: Vec3): MemberSnapPoint[] {
  const span = Math.hypot(end[0] - start[0], end[1] - start[1], end[2] - start[2]);
  if (!Number.isFinite(span) || span <= 0) return [];
  return MEMBER_RATIOS.map((entry) => ({
    point: lerpVec3(start, end, entry.ratio), ...('division' in entry ? { division: entry.division } : {}),
  }));
}

interface MemberPointCache {
  readonly placements: FrameStrokePickSource['placements'];
  readonly partKeys: FrameStrokePickSource['partKeys'];
  readonly bodies: FrameStrokePickSource['bodies'];
  readonly points: readonly MemberSnapPoint[];
}
const memberPointCache = new WeakMap<AssemblyDocument, MemberPointCache>();

/** Use the same section bounding center as linear-member placement, including off-center steel sections. */
function memberPoints(document: AssemblyDocument, source: FrameStrokePickSource): readonly MemberSnapPoint[] {
  const { placements, partKeys, bodies } = source;
  const cached = memberPointCache.get(document);
  if (cached?.placements === placements && cached.partKeys === partKeys && cached.bodies === bodies) return cached.points;
  const hasBody = (id: string): boolean => {
    const key = partKeys.get(id);
    return key !== undefined && bodies.get(key)?.some((body) => body.isValid !== false && subShapeFrameOrigin(body) !== null) === true;
  };
  const points = placedFrameMembers(document, placements).flatMap(({ componentId, start, end, bounds, xAxis, yAxis }): MemberSnapPoint[] => {
    if (!hasBody(componentId)) return [];
    const faceCenter = (point: Vec3): Vec3 =>
      addScaled(addScaled(point, xAxis, (bounds.minX + bounds.maxX) / 2), yAxis, (bounds.minY + bounds.maxY) / 2);
    return divisionPoints(faceCenter(start), faceCenter(end));
  });
  for (const component of document.components) {
    if (component.suppressed || !component.visible || component.source.kind !== 'standardPart' || !hasBody(component.id)) continue;
    const { source: part } = component;
    const placement = placements.get(component.id);
    const product = steelProductFromSource(part);
    const bounds = product === undefined ? null : steelSectionBounds(product);
    if (placement === undefined || bounds === null) continue;
    const length = steelLength(part.options.length ?? DEFAULT_STANDARD_SECTION_LENGTH)?.value;
    if (length !== undefined) {
      const x = (bounds.minX + bounds.maxX) / 2, y = (bounds.minY + bounds.maxY) / 2;
      points.push(...divisionPoints(applyPlacementToPoint(placement, [x, y, 0]), applyPlacementToPoint(placement, [x, y, length])));
    }
  }
  memberPointCache.set(document, { placements, partKeys, bodies, points });
  return points;
}

function nearestMemberPoint(points: readonly MemberSnapPoint[], scene: FrameStrokePickScene, pointer: readonly [number, number],
  radiusPixels: number): MemberSnapPoint | null {
  let bestPoint: MemberSnapPoint | null = null;
  let bestDistance = radiusPixels;
  for (const candidate of points) {
    const screen = scene.worldToScreen(candidate.point);
    if (screen === null) continue;
    const distance = Math.hypot(screen[0] - pointer[0], screen[1] - pointer[1]);
    if (!Number.isFinite(distance) || distance > bestDistance || (distance === bestDistance && bestPoint !== null)) continue;
    bestPoint = candidate;
    bestDistance = distance;
  }
  return bestPoint;
}

/** Pick a vertex, a linear-member midpoint, or a point on the drawing plane. */
export function frameStrokeHitAt(source: FrameStrokePickSource, scene: FrameStrokePickScene, pointer: readonly [number, number],
  stroke: { readonly points: readonly Vec3[]; readonly closed: boolean; readonly up: FrameUp },
  radiusPixels: number | null = SUB_SHAPE_PICK_RADIUS_PIXELS, grid: PlacementGridSnap | null = null): FrameStrokeHit | null {
  const vertex = radiusPixels === null ? null : nearestVertex(source, scene, pointer, radiusPixels);
  if (vertex !== null) return { kind: 'vertex', point: vertex };
  const { midpointSnap } = source;
  const memberPoint = midpointSnap === undefined ? null
    : nearestMemberPoint(memberPoints(midpointSnap.document, source), scene, pointer, midpointSnap.radiusPixels);
  if (memberPoint !== null) return { kind: 'midpoint', ...memberPoint };
  const plane = frameStrokeLevelPlane(stroke, stroke.up);
  const point = scene.screenToPlanePoint?.(pointer[0], pointer[1], plane) ?? null;
  if (point === null) return null;
  // 固定の方眼の時は、格子点へ吸い付ける(頂点が先。方眼は面の上の点だけ)。
  const snapped = grid === null ? point : snapStrokePointToGrid(plane, point, grid, (world) => scene.worldToScreen(world), pointer);
  return { kind: snapped === point ? 'level' : 'grid', point: snapped };
}
