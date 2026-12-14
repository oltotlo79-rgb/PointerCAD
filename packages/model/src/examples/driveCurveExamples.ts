import { expressionValueFromNumber } from '@pointercad/expression';
import type { StoredMathExpression } from '@pointercad/expression';

import { createFunctionCurve } from '../functionGeometry/createFunctionCurve.js';
import { FUNCTION_DEFINITION_FORMAT } from '../functionGeometry/functionDefinitionTypes.js';
import { createEmptyPartDocument, replaceSketch } from '../part/createPartDocument.js';
import type { PartDocument } from '../part/types.js';
import { appendFeature } from '../sketch/createSketchDocument.js';
import type { PartExample } from './partExample.js';

type Node = StoredMathExpression['expression'];
interface FormulaTerm {
  readonly source: string;
  readonly expression: Node;
}

const parameter: FormulaTerm = {
  source: 'T', expression: { kind: 'symbol', reference: { role: 'parameter', name: 'T' } },
};

function number(value: number): FormulaTerm {
  const decimal = String(value);
  return { source: decimal, expression: { kind: 'number', decimal } };
}

function trig(operation: 'sin' | 'cos'): FormulaTerm {
  return { source: `${operation}(T)`, expression: { kind: 'operation', operation, operands: [parameter.expression] } };
}

const OPERATIONS = { '+': 'add', '-': 'subtract', '*': 'multiply' } as const;

function binary(operator: keyof typeof OPERATIONS, left: FormulaTerm, right: FormulaTerm): FormulaTerm {
  return { source: `(${left.source}${operator}${right.source})`,
    expression: { kind: 'operation', operation: OPERATIONS[operator], operands: [left.expression, right.expression] } };
}

interface DriveCurveSpec {
  readonly id: Extract<PartExample['id'], 'involuteCurve' | 'cycloidCurve' | 'camCurve'>;
  readonly labelKey: 'functionPlot.presetInvolute' | 'functionPlot.presetCycloid' | 'functionPlot.presetCam';
  readonly angleUnit: StoredMathExpression['angleUnit'];
  readonly range: readonly [number, number];
  readonly bounds: Readonly<Record<'X' | 'Y' | 'Z', readonly [number, number]>>;
  readonly outputs: Readonly<Record<'X' | 'Y' | 'Z', FormulaTerm>>;
}

const cosine = trig('cos');
const sine = trig('sin');
const camRadius = binary('-', number(24), binary('*', number(4), cosine));
const planarBounds = [-1, 1] as const;

/** Shared by the editable example documents and the function form templates. */
export const DRIVE_CURVE_SPECS: readonly DriveCurveSpec[] = [
  { id: 'involuteCurve', labelKey: 'functionPlot.presetInvolute', angleUnit: 'radian', range: [0.05, 1.15],
    bounds: { X: [19, 32], Y: [-1, 11], Z: planarBounds },
    outputs: { X: binary('*', number(20), binary('+', cosine, binary('*', parameter, sine))),
      Y: binary('*', number(20), binary('-', sine, binary('*', parameter, cosine))), Z: number(0) } },
  { id: 'cycloidCurve', labelKey: 'functionPlot.presetCycloid', angleUnit: 'radian', range: [0.05, 6.23],
    bounds: { X: [-1, 64], Y: [-1, 21], Z: planarBounds },
    outputs: { X: binary('*', number(10), binary('-', parameter, sine)),
      Y: binary('*', number(10), binary('-', number(1), cosine)), Z: number(0) } },
  { id: 'camCurve', labelKey: 'functionPlot.presetCam', angleUnit: 'degree', range: [0, 360],
    bounds: { X: [-29, 29], Y: [-29, 29], Z: planarBounds },
    outputs: { X: binary('*', camRadius, cosine), Y: binary('*', camRadius, sine), Z: number(0) } },
];

function createDriveCurve(spec: DriveCurveSpec): PartDocument {
  const part = createEmptyPartDocument();
  const sketch = part.sketches[0];
  const interval = ([min, max]: readonly [number, number]) =>
    ({ min: expressionValueFromNumber(min), max: expressionValueFromNumber(max) });
  const stored = ({ source, expression }: FormulaTerm): StoredMathExpression =>
    ({ format: 'pointercad-math/1', source, expression, angleUnit: spec.angleUnit, inputNotation: 'text' });
  const curve = createFunctionCurve(sketch, {
    format: FUNCTION_DEFINITION_FORMAT,
    bounds: { X: interval(spec.bounds.X), Y: interval(spec.bounds.Y), Z: interval(spec.bounds.Z) },
    tolerance: expressionValueFromNumber(0.01),
    formula: { kind: 'parametric-curve', T: interval(spec.range),
      outputs: { X: stored(spec.outputs.X), Y: stored(spec.outputs.Y), Z: stored(spec.outputs.Z) } },
  });
  return replaceSketch(part, appendFeature(sketch, curve));
}

export const driveCurveExamples: readonly PartExample[] =
  DRIVE_CURVE_SPECS.map(spec => ({ id: spec.id, create: () => createDriveCurve(spec) }));
