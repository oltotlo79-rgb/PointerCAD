import type { FailureText } from '../failureText.js';

export type DrawingManufacturingIssueKey =
  | 'drawing.gdt.issue.unexpectedSize'
  | 'drawing.gdt.issue.sizeRequired'
  | 'drawing.gdt.issue.unresolvedBasic'
  | 'drawing.gdt.issue.angleBasicRequired'
  | 'drawing.gdt.issue.placement'
  | 'drawing.gdt.issue.uniqueLabel'
  | 'drawing.gdt.issue.datumTarget'
  | 'drawing.gdt.issue.frameTarget'
  | 'drawing.gdt.issue.segmentCount'
  | 'drawing.gdt.issue.chooseCharacteristic'
  | 'drawing.gdt.issue.featureCharacteristic'
  | 'drawing.gdt.issue.zone'
  | 'drawing.gdt.issue.materialFeature'
  | 'drawing.gdt.issue.commonCount'
  | 'drawing.gdt.issue.duplicateDatum'
  | 'drawing.gdt.issue.unresolvedDatum'
  | 'drawing.gdt.issue.targetAsDatum'
  | 'drawing.gdt.issue.materialDatum'
  | 'drawing.gdt.issue.commonGeometry'
  | 'drawing.gdt.issue.axisRequired'
  | 'drawing.gdt.issue.invalidBasic'
  | 'drawing.gdt.issue.angleUnit'
  | 'drawing.gdt.issue.positiveValue'
  | 'drawing.gdt.issue.datumForbidden'
  | 'drawing.gdt.issue.datumRequired'
  | 'drawing.weld.issue.target'
  | 'drawing.weld.issue.placement'
  | 'drawing.weld.issue.sideCount'
  | 'drawing.weld.issue.allAround'
  | 'drawing.weld.issue.changed'
  | 'drawing.weld.issue.centerKind'
  | 'drawing.weld.issue.size'
  | 'drawing.weld.issue.length'
  | 'drawing.weld.issue.pitchDistance'
  | 'drawing.weld.issue.count'
  | 'drawing.weld.issue.intermittent'
  | 'drawing.weld.issue.rootGap'
  | 'drawing.weld.issue.grooveDepth'
  | 'drawing.weld.issue.grooveAngle'
  | 'drawing.weld.issue.contourRequired'
  | 'drawing.weld.issue.contactFinish'
  | 'drawing.gdt.issue.datumChanged'
  | 'drawing.gdt.issue.datumUnavailable'
  | 'drawing.gdt.issue.frameChanged'
  | 'drawing.gdt.issue.frameUnavailable'
  | 'drawing.gdt.issue.copyLocation'
  | 'drawing.gdt.issue.labelsUsed';

interface ManufacturingIssueLocation {
  readonly segmentIndex?: number;
  readonly sideIndex?: number;
}

interface ManufacturingIssue<Code extends string> extends ManufacturingIssueLocation {
  readonly code: Code;
  readonly message: string;
  readonly diagnostic?: FailureText;
}

export function manufacturingIssue<Code extends string>(code: Code, key: DrawingManufacturingIssueKey,
  location?: ManufacturingIssueLocation): ManufacturingIssue<Code> {
  const issue: ManufacturingIssue<Code> = { code, message: key, ...location };
  // Older callers compare, spread, and serialize this result. The current UI reads the key in process.
  const diagnostic: FailureText = { key, parameters: {} };
  Object.defineProperty(issue, 'diagnostic', { value: diagnostic });
  return issue;
}
