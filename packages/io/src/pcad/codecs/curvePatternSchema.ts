import { isCurveStationRole, PART_EXTRUDE_SPAN_SCHEMA, retainUnavailableCurvePatternPaths, type PartDocument } from '@pointercad/model';
import { type Checked, fieldProblem, isRecord, isUnknownArray, readNumber } from '../guards.js';
import { PCAD_MAX_SCHEMA_VERSION, PCAD_SCHEMA_VERSION } from '../schema.js';

export const PART_CURVE_PATTERN_SCHEMA = 34;
const PRIOR_FIELD = 'priorCurvePatternSchemaVersion';
const PRIOR_PATH = `document.${PRIOR_FIELD}`;

interface PackedPart {
  readonly schema: number;
  readonly document: PartDocument;
}

function usesCurvePattern(document: PartDocument): boolean {
  if (document.solids.some(feature => feature.kind === 'pattern' && feature.placement.kind === 'curve')) return true;
  // A downstream reference can outlive its producer. Preserve its identity and its required format too.
  const remaining: unknown[] = [document];
  const seen = new WeakSet<object>();
  while (remaining.length > 0) {
    const value = remaining.pop();
    if (typeof value !== 'object' || value === null || seen.has(value)) continue;
    seen.add(value);
    if (isUnknownArray(value)) value.forEach(candidate => remaining.push(candidate));
    else if (isRecord(value)) {
      if (value['kind'] === 'hole-face' && isCurveStationRole(value['placement'])) return true;
      Object.values(value).forEach(candidate => remaining.push(candidate));
    }
  }
  return false;
}

/** Keep the existing base document version, including a simultaneous version 32 envelope. */
export function packCurvePattern(saved: PackedPart): PackedPart {
  if (!usesCurvePattern(saved.document)) return saved;
  const document = {
    ...saved.document,
    schemaVersion: PART_CURVE_PATTERN_SCHEMA,
    [PRIOR_FIELD]: saved.schema,
  };
  return { schema: PART_CURVE_PATTERN_SCHEMA, document };
}

export function curvePatternInnerSchema(raw: unknown, schema: number): Checked<number> {
  if (schema !== PART_CURVE_PATTERN_SCHEMA) {
    return isRecord(raw) && Object.hasOwn(raw, PRIOR_FIELD) ? fieldProblem(PRIOR_PATH, 'type') : { ok: true, value: schema };
  }
  if (!isRecord(raw)) return fieldProblem('document', 'type');
  const prior = readNumber(raw, PRIOR_FIELD, 'document');
  if (!prior.ok) return prior;
  const value = prior.value;
  const supported = value === PART_EXTRUDE_SPAN_SCHEMA || (value >= PCAD_SCHEMA_VERSION && value <= PCAD_MAX_SCHEMA_VERSION);
  return Number.isSafeInteger(value) && supported ? prior : fieldProblem(PRIOR_PATH, 'type');
}

/** Validate the version-to-feature relationship before returning the normal editable part. */
export function unpackCurvePattern(decoded: PartDocument, schema: number, inner: number): Checked<PartDocument> {
  if (usesCurvePattern(decoded) !== (schema === PART_CURVE_PATTERN_SCHEMA)) {
    return fieldProblem('document.schemaVersion', 'type');
  }
  const document = schema === PART_CURVE_PATTERN_SCHEMA ? retainUnavailableCurvePatternPaths(decoded) : decoded;
  return { ok: true, value: inner === schema ? document : { ...document, schemaVersion: inner } };
}
