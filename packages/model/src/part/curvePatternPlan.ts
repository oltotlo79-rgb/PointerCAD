import { toCurveSpec } from '../kernelBridge/curveConversions.js';
import { isFullEllipse } from '../sketch/resolveSketch.js';
import type { ResolvedCurve } from '../sketch/types.js';
import { curvePatternPathFeature } from './curvePatternPath.js';
import { MAX_PATTERN_COUNT } from './createPartDocument.js';
import {
  type CurveProfileContext,
  findResolvedCurves,
  isPositiveFinite,
  type ResolvedPartSketch,
} from './resolvedPlanGeometry.js';
import type { CurvePatternPlacement } from './types.js';

/** Selection and entered values shared by the machining preview and the final operation. */
export type CurvePatternPlanInput = Omit<CurvePatternPlacement, 'kind'>;

type CurvePatternDistribution =
  | { readonly kind: 'count'; readonly count: number }
  | { readonly kind: 'pitch'; readonly pitch: number };

export interface CurvePatternPlan {
  readonly curve: ReturnType<typeof toCurveSpec>;
  readonly sketchId: string;
  readonly curveId: string;
  readonly attachmentId?: string;
  readonly plane: Pick<NonNullable<ReturnType<CurveProfileContext['workPlane']>>, 'origin' | 'normal'>;
  readonly distribution: CurvePatternDistribution;
  readonly reverse: boolean;
  readonly orientation: CurvePatternPlanInput['orientation'];
}

type CurvePatternPlanResult =
  | { readonly ok: true; readonly plan: CurvePatternPlan }
  | { readonly ok: false; readonly reason: 'path' | 'plane' | 'count' | 'spacing' };

/** The standard ellipse request has no seam. A pattern over its full turn still has an authored start and sense. */
function patternCurveSpec(curve: ResolvedCurve): ReturnType<typeof toCurveSpec> {
  const spec = toCurveSpec(curve);
  if (curve.kind !== 'ellipse' || spec.kind !== 'ellipse' || !isFullEllipse(curve)) return spec;
  const turn = 2 * Math.PI;
  const startAngle = ((curve.startAngle % turn) + turn) % turn;
  return { ...spec, startAngle, endAngle: startAngle + (curve.endAngle > curve.startAngle ? turn : -turn) };
}

function patternDistribution(input: CurvePatternPlacement['distribution']): CurvePatternDistribution | null {
  switch (input.kind) {
    case 'count': {
      const count = input.count.value;
      return Number.isSafeInteger(count) && count >= 2 && count <= MAX_PATTERN_COUNT ? { kind: 'count', count } : null;
    }
    case 'pitch': {
      const pitch = input.pitch.value;
      return isPositiveFinite(pitch) ? { kind: 'pitch', pitch } : null;
    }
  }
}

/** Resolve the selected authored curve; grouped figure and free-3D picks do not stand in for its plane. */
export function planCurvePattern(input: CurvePatternPlanInput, sketches: readonly ResolvedPartSketch[],
  context: CurveProfileContext): CurvePatternPlanResult {
  const distribution = patternDistribution(input.distribution);
  if (distribution === null) return { ok: false, reason: input.distribution.kind === 'count' ? 'count' : 'spacing' };
  const { path } = input;
  const feature = curvePatternPathFeature(context.sketchDocuments, path);
  if (feature === null) return { ok: false, reason: 'path' };
  const owners = sketches.filter((candidate) => candidate.sketchId === path.sketchId);
  if (owners.length !== 1) return { ok: false, reason: 'path' };
  const curves = findResolvedCurves(owners, path);
  const curve = curves?.[0];
  if (curves?.length !== 1 || curve === undefined) return { ok: false, reason: 'path' };
  const plane = context.workPlane(feature.planeId);
  if (plane === null) return { ok: false, reason: 'plane' };
  const { attachmentId } = path;
  return { ok: true, plan: { curve: patternCurveSpec(curve), sketchId: path.sketchId, curveId: feature.id,
    ...(attachmentId === undefined ? {} : { attachmentId }),
    plane: { origin: plane.origin, normal: plane.normal }, distribution, reverse: input.reverse,
    orientation: input.orientation } };
}
