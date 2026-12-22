/**
 * Sketch editing reasons for each failed condition. The UI translates the public reason.
 * `message` only names the condition for logs and thrown errors; it is never shown.
 */
const REASONS = {
  cannotExplode: 'unsupportedCurve',
  unresolvedFigure: 'missingElement',
  trimCurveUnsupported: 'unsupportedCurve',
  unresolvedLine: 'missingElement',
  noIntersection: 'noIntersection',
  singleIntersection: 'singleIntersection',
  wholeCurve: 'wholeCurve',
  extensionDirection: 'unsupportedCurve',
  noBoundary: 'noBoundary',
  closedCircle: 'unsupportedCurve',
  compoundPick: 'unsupportedCurve',
  missingEdge: 'missingElement',
  cornerCurveUnsupported: 'unsupportedCurve',
  sameElement: 'sameElement',
  differentPlanes: 'differentPlane',
  unjoinedEnds: 'noSharedEndpoint',
  straightCorner: 'straightCorner',
  filletRadius: 'invalidValue',
  filletOffPlane: 'notOnPlane',
  chamferDistance: 'invalidValue',
  kernelSizeFallback: 'tooLarge',
} as const;

const REFERENCES = {
  missingFigure: 'missingElement',
  missingPlane: 'missingElement',
  missingLine: 'missingElement',
} as const;

type MessageCode = keyof typeof REASONS;
type ReferenceCode = keyof typeof REFERENCES;

interface EditFailure<ReasonKey> {
  readonly ok: false;
  readonly reason: ReasonKey;
  readonly message: string;
}

export function sketchEditFailure<Code extends MessageCode>(
  code: Code,
): EditFailure<(typeof REASONS)[Code]>;
export function sketchEditFailure<Code extends ReferenceCode>(
  code: Code,
  id: string,
): EditFailure<(typeof REFERENCES)[Code]>;
export function sketchEditFailure(
  ...request: [code: MessageCode] | [code: ReferenceCode, id: string]
): EditFailure<string> {
  if (request.length === 1) {
    const [code] = request;
    return { ok: false, reason: REASONS[code], message: code };
  }
  const [code, id] = request;
  return { ok: false, reason: REFERENCES[code], message: `${code}: ${id}` };
}
