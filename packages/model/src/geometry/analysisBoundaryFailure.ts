import type { FailureText } from '../failureText.js';

/** Local analysis-boundary refusals: the public code and the key of the displayed reason. */
const FAILURES = {
  options: { code: 'invalid-options', key: 'partError.analysisBoundary.options' },
  invalidBody: { code: 'invalid-body', key: 'partError.analysisBoundary.invalidBody' },
  meshBody: { code: 'unsupported-body', key: 'partError.analysisBoundary.meshBody' },
  otherBodyReply: { code: 'invalid-reply', key: 'partError.analysisBoundary.otherBodyReply' },
  freeformMaterial: { code: 'invalid-reply', key: 'partError.analysisBoundary.freeformMaterial' },
  shellEvidencePresence: { code: 'invalid-reply', key: 'partError.analysisBoundary.shellEvidencePresence' },
  shellEvidenceBounds: { code: 'invalid-reply', key: 'partError.analysisBoundary.shellEvidenceBounds' },
  refinementDeflection: { code: 'invalid-reply', key: 'partError.analysisBoundary.refinementDeflection' },
  'missing-body': { code: 'missing-body', key: 'partError.analysisBoundary.missingBody' },
  'ambiguous-body': { code: 'ambiguous-body', key: 'partError.analysisBoundary.ambiguousBody' },
} as const;

const REPLY_DETAILS = {
  units: 'units',
  boundaryMode: 'boundary mode',
  counts: 'counts',
  coordinates: 'coordinates',
  nodeKinds: 'node kinds',
  triangles: 'triangles',
  triangleFaces: 'triangle faces',
  faceCount: 'face count differs from the current body',
  triangleFaceAddress: 'triangle face address',
  faceTable: 'face table',
  nodeIndex: 'node index',
  nonfiniteCoordinate: 'nonfinite coordinate',
  shellTable: 'shell table',
  freeformDistance: 'freeform distance table',
} as const;

export type AnalysisReplyDetail = keyof typeof REPLY_DETAILS;

/** The outcome has no text field, so its message carries the name of the reason; `analysisBoundaryFailureText` reads it back. */
export function analysisBoundaryFailure(reason: keyof typeof FAILURES) {
  const { code, key } = FAILURES[reason];
  return { kind: 'failed' as const, code, message: key, faceIndex: null };
}

const INCOMPATIBLE_KEY = 'partError.analysisBoundary.incompatible';

function incompatibleReason(detail: string): string {
  return `${INCOMPATIBLE_KEY}(${detail})`;
}

export function incompatibleAnalysisBoundary(reason: AnalysisReplyDetail) {
  return {
    kind: 'failed' as const,
    code: 'invalid-reply',
    message: incompatibleReason(REPLY_DETAILS[reason]),
    faceIndex: null,
  };
}

const TEXT_BY_REASON: ReadonlyMap<string, FailureText> = new Map<string, FailureText>([
  ...Object.values(FAILURES).map(({ key }): [string, FailureText] => [key, { key, parameters: {} }]),
  ...Object.values(REPLY_DETAILS).map((detail): [string, FailureText] =>
    [incompatibleReason(detail), { key: INCOMPATIBLE_KEY, parameters: { detail } }]),
  ['workerBroken', { key: 'partError.sketchKernel.workerBroken', parameters: {} }],
]);

/** The displayed reason of a refusal made here or by the bridge; null for a message that the kernel itself wrote. */
export function analysisBoundaryFailureText(message: string): FailureText | null {
  return TEXT_BY_REASON.get(message) ?? null;
}
