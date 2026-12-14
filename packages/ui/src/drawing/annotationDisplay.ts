import { createSubShapeReference, drawingDimensionContext, resolveSubShapeReference, withinMagnitude, type SolidBody } from '@pointercad/model';
import { createArrowTriangle, drawingSymbol, surfaceFinish, type Annotation, type DimensionTarget, type DrawingDocument,
  type DrawingRenderCurve, type DrawingRenderElement, type OutlinedText, type Point2, type RenderSubpath } from '@pointercad/drawing';
import { evaluateExpression } from '@pointercad/expression';
import { analyzeParameters, machiningSymbols, reevaluatePartDocument, resolveDrawingAnnotationTarget,
  type DrawingSourceLibrary, type DrawingSourceResolution, type MachiningNote } from '@pointercad/model';

import { displayDrawingNote } from './noteDisplay.js';
import { drawingNoteFields } from './drawingNoteFields.js';

function machiningTarget(target: Extract<DimensionTarget, { kind: 'subShape' }>, source: DrawingSourceResolution) {
  const matches = drawingDimensionContext(source).instances.filter((item) => item.sourceRef === target.sourceRef
    && item.componentId === target.componentId && item.body.featureId === target.ref.bodyFeatureId);
  if (matches.length !== 1 || !matches[0].body.isValid) return null;
  const { body } = matches[0];
  const result = resolveSubShapeReference(body, target.ref);
  if (result.status !== 'matched') return null;
  const reference = result.match.reference;
  const faces = reference.fingerprint.kind === 'face' ? [reference.index] : reference.fingerprint.kind === 'edge'
    ? body.faces.filter((face) => face.boundaryEdgeIndices?.includes(reference.index)).map((face) => face.index) : [];
  const machiningFaces = faces.flatMap((index) => {
    const reference = createSubShapeReference(body, 'face', index);
    const identity = reference?.origin?.shapeKind === 'face' ? reference.origin.identity : undefined;
    return identity?.kind === 'hole-face' || (identity?.kind === 'blend-face' && identity.operation === 'chamfer')
      ? [{ index, identity }] : [];
  });
  const ids = new Set(machiningFaces.map(({ identity }) => identity.featureId));
  const id = ids.size === 1 ? machiningFaces[0].identity.featureId : undefined;
  const bevels = machiningFaces.filter(({ identity }) => identity.kind === 'blend-face');
  const chamferAngleDegrees = bevels.length === 1 && isRightAngleChamfer(body, bevels[0].index, faces) ? 45 : undefined;
  return { id, ambiguous: ids.size > 1, chamferAngleDegrees, tracked: body.origins?.state === 'tracked' };
}

function isRightAngleChamfer(body: SolidBody, index: number, pickedFaces: readonly number[]): boolean {
  const bevel = body.faces.find((face) => face.index === index);
  if (bevel?.surfaceKind !== 'plane' || bevel.axis === null || bevel.boundaryEdgeIndices === undefined) return false;
  const bevelAxis = bevel.axis;
  const adjacencies = bevel.boundaryEdgeIndices;
  const normals = body.faces.flatMap((face) => {
    if (face.index === index || face.surfaceKind !== 'plane' || face.axis === null
      || !face.boundaryEdgeIndices?.some((edge) => adjacencies.includes(edge))) return [];
    const angleCosine = absoluteCosine(bevelAxis, face.axis);
    return withinMagnitude(angleCosine - Math.SQRT1_2, 1e-9) ? [{ index: face.index, axis: face.axis }] : [];
  });
  return normals.length === 2 && (pickedFaces.length === 1 || normals.some((face) => pickedFaces.includes(face.index)))
    && withinMagnitude(absoluteCosine(normals[0].axis, normals[1].axis), 1e-9);
}

function absoluteCosine(a: readonly [number, number, number], b: readonly [number, number, number]): number {
  return Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (Math.hypot(...a) * Math.hypot(...b));
}

export function resolveMachiningAnnotation(document: DrawingDocument, library: DrawingSourceLibrary,
  target: DimensionTarget, source: DrawingSourceResolution, { featureId, expectedKind, requireTypedOrigin = false }: {
    readonly featureId?: string | undefined; readonly expectedKind?: Annotation['machiningNoteKind']; readonly requireTypedOrigin?: boolean;
  } = {}): (MachiningNote & Pick<Annotation, 'machiningNoteKind'>) | null {
  if (target.kind !== 'subShape' || target.sourceRef !== document.source.sourceRef || target.componentId !== undefined) return null;
  const embedded = library.sources.find((entry) => entry.metadata.sourceRef === target.sourceRef
    && entry.metadata.contentHash === document.source.contentHash);
  if (embedded === undefined || !('sketches' in embedded.document)) return null;
  const selected = machiningTarget(target, source);
  if (selected === null || selected.ambiguous || (requireTypedOrigin && selected.id === undefined)
    || (featureId !== undefined && selected.id !== undefined && selected.id !== featureId)) return null;
  const id = selected.id ?? featureId ?? target.ref.bodyFeatureId;
  const analysis = analyzeParameters(embedded.document.parameters, []);
  const evaluation = reevaluatePartDocument(embedded.document, analysis.variables, analysis);
  if (evaluation.failures.some((failure) => failure.ownerId === id)) return null;
  const feature = evaluation.document.solids.find((item) => item.id === id);
  if (feature?.kind !== 'hole' && feature?.kind !== 'threadHole' && feature?.kind !== 'threadShaft' && feature?.kind !== 'chamfer') return null;
  if (selected.id === undefined && feature.kind !== 'threadShaft' && (featureId === undefined || selected.tracked)) return null;
  const machiningNoteKind = feature.kind === 'chamfer' ? 'chamfer' : feature.kind === 'threadShaft' ? undefined : 'hole';
  if (requireTypedOrigin && machiningNoteKind === undefined) return null;
  if (expectedKind !== undefined && (machiningNoteKind !== expectedKind || selected.id === undefined)) return null;
  const note = machiningSymbols(feature, selected.chamferAngleDegrees === undefined ? {} : { chamferAngleDegrees: selected.chamferAngleDegrees });
  if (note === null) return null;
  return machiningNoteKind === undefined ? note : { ...note, machiningNoteKind };
}

function arrowFill(tip: Point2, from: Point2): { readonly subpaths: readonly RenderSubpath[]; readonly fillRule: 'nonzero' } {
  const points = createArrowTriangle(tip, [tip[0] - from[0], tip[1] - from[1]]).points;
  return { subpaths: [{ commands: [{ kind: 'M', to: points[0] }, { kind: 'L', to: points[1] }, { kind: 'L', to: points[2] }, { kind: 'Z' }] }], fillRule: 'nonzero' };
}

/** 注記も寸法と同じ保存参照・最新の式から解決し、画面と書き出しへ共通の図形を渡す。 */
export function displayDrawingAnnotations(document: DrawingDocument, source: DrawingSourceResolution, library: DrawingSourceLibrary,
  outline: (text: string, sizeMm: number) => OutlinedText): readonly DrawingRenderElement[] {
  const context = drawingDimensionContext(source);
  const analysis = analyzeParameters(document.parameters, []);
  const fields = drawingNoteFields(document, library);
  return document.annotations.flatMap((annotation): DrawingRenderElement[] => {
    if (annotation.sourceTarget === undefined) {
      const display = displayDrawingNote(annotation, outline, fields);
      return display === null ? [] : [display];
    }
    const target = resolveDrawingAnnotationTarget(annotation.sourceTarget, document, context);
    const common = { ownerId: annotation.id, layerId: annotation.layerId, style: annotation.style };
    const unresolved = (): DrawingRenderElement[] => [{ ...common, style: { ...annotation.style, color: '#c2410c' },
      texts: [{ text: '？', position: annotation.position, sizeMm: annotation.height }] }];
    if (target === null) return unresolved();
    if (annotation.surfaceFinish !== undefined) {
      const evaluated = evaluateExpression(annotation.surfaceFinish.value.source, analysis);
      if (!evaluated.ok) return unresolved();
      const symbol = surfaceFinish({ ...annotation.surfaceFinish, value: evaluated.value.value, position: annotation.position, target, sizeMm: annotation.height });
      if (symbol === null) return unresolved();
      const arrow = symbol.leaderLines[0];
      return [{ ...common, curves: [...symbol.lines, ...symbol.leaderLines].map((line) => ({ kind: 'segment', ...line })),
        texts: symbol.texts, fills: arrow === undefined ? [] : [arrowFill(arrow.from, arrow.to)] },
        { ...common, curves: symbol.arcs.map((arc) => ({ kind: 'arc', ...arc })) }];
    }
    if (annotation.machiningFeatureId !== undefined) {
      const note = resolveMachiningAnnotation(document, library, annotation.sourceTarget, source,
        { featureId: annotation.machiningFeatureId, expectedKind: annotation.machiningNoteKind });
      if (note === null) return unresolved();
      const curves: DrawingRenderCurve[] = [{ kind: 'segment', from: target, to: annotation.position }];
      const texts: NonNullable<DrawingRenderElement['texts']>[number][] = [];
      let x = annotation.position[0];
      for (const token of note.tokens) {
        if (token.kind === 'text') {
          const metrics = outline(token.text, annotation.height).metrics;
          if (metrics === null) return unresolved();
          texts.push({ text: token.text, position: [x, annotation.position[1] + 1], sizeMm: annotation.height });
          x += metrics.advanceMm + 1;
        } else {
          const symbol = drawingSymbol(token.symbol, annotation.height, [x, annotation.position[1] + 1]);
          if (symbol === null) return unresolved();
          curves.push(...symbol.lines.map((line): DrawingRenderCurve => ({ kind: 'segment', ...line })),
            ...symbol.arcs.map((arc): DrawingRenderCurve => ({ kind: 'arc', ...arc })));
          x += annotation.height + 1;
        }
      }
      return [{ ...common, curves, texts, fills: [arrowFill(target, annotation.position)] }];
    }
    return [];
  });
}
