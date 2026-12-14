import { DRAWING_FEATURE_SCHEMA, type DrawingDocument } from './types.js';

export function drawingUsesSchema32(document: Pick<DrawingDocument, 'sheet' | 'annotations' | 'dimensions' | 'views'>): boolean {
  return document.sheet.projectionMethod === 'first'
    || document.annotations.some((annotation) => annotation.machiningNoteKind !== undefined)
    || document.views.some((view) => view.explodedStepId !== undefined)
    || document.dimensions.some((dimension) => ['chordLength', 'slope', 'taper', 'symmetricHalf', 'keyway', 'keywayDepth'].includes(dimension.kind));
}

export function isPriorDrawingSchemaVersion(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 2 && value < DRAWING_FEATURE_SCHEMA;
}

function hasSavedOrigin(document: DrawingDocument): boolean {
  const pending: unknown[] = [document];
  const seen = new WeakSet<object>();
  while (pending.length > 0) {
    const value = pending.pop();
    if (typeof value !== 'object' || value === null || seen.has(value)) continue;
    seen.add(value);
    if ('bodyFeatureId' in value && 'fingerprint' in value && Object.hasOwn(value, 'origin')) return true;
    for (const child of Object.values(value)) pending.push(child);
  }
  return false;
}

export function withDrawingFeatureSchema(document: DrawingDocument, standardSchema: number): DrawingDocument {
  const usesFeature = drawingUsesSchema32(document);
  if (usesFeature) {
    if (document.schemaVersion === DRAWING_FEATURE_SCHEMA) return document;
    return { ...document, schemaVersion: DRAWING_FEATURE_SCHEMA, priorDrawingSchemaVersion: document.schemaVersion };
  }
  if (document.schemaVersion !== DRAWING_FEATURE_SCHEMA) return document;
  const { priorDrawingSchemaVersion, ...prior } = document;
  let schemaVersion = priorDrawingSchemaVersion ?? standardSchema;
  if (schemaVersion < 18 && hasSavedOrigin(prior)) schemaVersion = 18;
  if (prior.tables.some((table) => table.options.stockList === true)) schemaVersion = Math.max(schemaVersion, 19);
  if (prior.tables.some((table) => table.kind === 'parameter')) schemaVersion = Math.max(schemaVersion, 24);
  return { ...prior, schemaVersion };
}
