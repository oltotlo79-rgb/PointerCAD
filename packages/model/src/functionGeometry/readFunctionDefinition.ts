import { isRecord } from '../valueGuards.js';
/** Reconstruct a function DTO through the same expression readers used for normal CAD fields. */
import type { ExpressionValue, StoredMathExpression } from '@pointercad/expression';
import type { MathNode, MathParameter } from '@pointercad/expression/math/contracts';
import { FUNCTION_PLOT_AXES, FunctionPlotBounds, type FunctionPlotAxis } from './functionPlotBounds.js';
import { FUNCTION_DEFINITION_FORMAT, type FunctionDefinition, type FunctionFormula, type FunctionInputRange } from './functionDefinitionTypes.js';

export interface FunctionExpressionScope {
  readonly axes: readonly FunctionPlotAxis[];
  readonly parameters: readonly MathParameter[];
}
interface FunctionDefinitionReader {
  /** Decode source/units/structure. A saved numeric cache is not authority for later recomputation. */
  readonly scalar: (input: unknown, field: string) => ExpressionValue;
  /** The Worker reader also reparses visible source and proves AST equivalence in this closed scope. */
  readonly math: (input: unknown, field: string, scope: FunctionExpressionScope) => StoredMathExpression;
}
export class FunctionDefinitionProblem extends Error {
  constructor(readonly field: string, message: string) { super(message); this.name = 'FunctionDefinitionProblem'; }
}
/** 断る条件の名。画面は field ごとの文を持つので、ここは文を持たない。保存の時は画面の側が理由の名から文を引く。 */
type FunctionDefinitionProblemReason = 'expectedRecord' | 'unsupportedFields' | 'invalidAxis' | 'expressionTooComplex'
  | 'outsideIndependentScope' | 'unsupportedFormat' | 'nonFiniteScalar' | 'invalidRange'
  | 'invalidPlotBounds' | 'invalidTolerance' | 'unsupportedFormula';

function functionDefinitionProblem(field: string, reason: FunctionDefinitionProblemReason): FunctionDefinitionProblem {
  return new FunctionDefinitionProblem(field, reason);
}

function record(input: unknown, field: string): Record<string, unknown> {
  if (!isRecord(input)) {
    throw functionDefinitionProblem(field, 'expectedRecord');
  }
  return input;
}
function exactKeys(value: Record<string, unknown>, expected: readonly string[], field: string): void {
  if (Object.keys(value).length !== expected.length || expected.some(key => !Object.hasOwn(value, key))) {
    throw functionDefinitionProblem(field, 'unsupportedFields');
  }
}
function axis(input: unknown, field: string): FunctionPlotAxis {
  if (input === 'X' || input === 'Y' || input === 'Z') return input;
  throw functionDefinitionProblem(field, 'invalidAxis');
}
function assertScope(node: MathNode, scope: FunctionExpressionScope, field: string): void {
  const pending = [node]; let remaining = 4096;
  while (pending.length > 0) {
    const current = pending.pop(); if (current === undefined) break;
    if (--remaining < 0) throw functionDefinitionProblem(field, 'expressionTooComplex');
    if (current.kind === 'symbol') {
      const ref = current.reference;
      if ((ref.role === 'axis' && !scope.axes.includes(ref.name))
        || (ref.role === 'parameter' && !scope.parameters.includes(ref.name))) {
        throw functionDefinitionProblem(field, 'outsideIndependentScope');
      }
    } else if (current.kind === 'operation') pending.push(...current.operands);
    else if (current.kind === 'binder') {
      pending.push(current.body);
      for (const binding of current.bindings) {
        if (binding.domain.kind === 'set') pending.push(binding.domain.value);
        else if (binding.domain.kind === 'range') {
          pending.push(binding.domain.lower, binding.domain.upper);
          if (binding.domain.step !== null) pending.push(binding.domain.step);
        }
      }
    }
  }
}

/** Structural validation is separate from resolving expressions against the current coefficient generation. */
export function readFunctionDefinition(input: unknown, reader: FunctionDefinitionReader): FunctionDefinition {
  const value = record(input, 'definition'); exactKeys(value, ['format', 'bounds', 'formula', 'tolerance'], 'definition');
  if (value.format !== FUNCTION_DEFINITION_FORMAT) throw functionDefinitionProblem('format', 'unsupportedFormat');
  const readScalar = (input: unknown, field: string): ExpressionValue => {
    const scalar = reader.scalar(input, field);
    if (!Number.isFinite(scalar.value)) throw functionDefinitionProblem(field, 'nonFiniteScalar');
    if (scalar.mathDefinition !== undefined) assertScope(scalar.mathDefinition.expression, { axes: [], parameters: [] }, field);
    return scalar;
  };
  const range = (input: unknown, field: string): FunctionInputRange => {
    const limits = record(input, field); exactKeys(limits, ['min', 'max'], field);
    const min = readScalar(limits.min, `${field}.min`), max = readScalar(limits.max, `${field}.max`);
    if (!(min.value < max.value) || !Number.isFinite(max.value - min.value)) {
      throw functionDefinitionProblem(field, 'invalidRange');
    }
    return { min, max };
  };
  const rawBounds = record(value.bounds, 'bounds'); exactKeys(rawBounds, FUNCTION_PLOT_AXES, 'bounds');
  const bounds = { X: range(rawBounds.X, 'bounds.X'), Y: range(rawBounds.Y, 'bounds.Y'), Z: range(rawBounds.Z, 'bounds.Z') };
  // Use the same all-axis contract at file, editor, and later recomputation boundaries.
  const checked = FunctionPlotBounds.read(Object.fromEntries(FUNCTION_PLOT_AXES.map(axis =>
    [axis, { min: bounds[axis].min.value, max: bounds[axis].max.value }])));
  if (!checked.ok) throw functionDefinitionProblem('bounds', 'invalidPlotBounds');
  const tolerance = readScalar(value.tolerance, 'tolerance');
  if (!(tolerance.value > 0)) throw functionDefinitionProblem('tolerance', 'invalidTolerance');
  const readMath = (input: unknown, field: string, axes: readonly FunctionPlotAxis[], parameters: readonly MathParameter[] = []) => {
    const scope = { axes, parameters }, math = reader.math(input, field, scope);
    assertScope(math.expression, scope, field);
    return math;
  };
  const raw = record(value.formula, 'formula');
  const output = (names: readonly FunctionPlotAxis[], axes: readonly FunctionPlotAxis[], parameters: readonly MathParameter[] = []) => {
    const values = record(raw.outputs, 'formula.outputs'); exactKeys(values, names, 'formula.outputs');
    return (name: FunctionPlotAxis) => readMath(values[name], `formula.outputs.${name}`, axes, parameters);
  };
  let formula: FunctionFormula;
  switch (raw.kind) {
    case 'coordinate-curve': {
      exactKeys(raw, ['kind', 'independent', 'outputs'], 'formula');
      const independent = axis(raw.independent, 'formula.independent');
      const read = output(FUNCTION_PLOT_AXES.filter(name => name !== independent), [independent]);
      formula = independent === 'X' ? { kind: raw.kind, independent, outputs: { Y: read('Y'), Z: read('Z') } }
        : independent === 'Y' ? { kind: raw.kind, independent, outputs: { X: read('X'), Z: read('Z') } }
          : { kind: raw.kind, independent, outputs: { X: read('X'), Y: read('Y') } };
      break;
    }
    case 'parametric-curve': {
      exactKeys(raw, ['kind', 'outputs', 'T'], 'formula'); const read = output(FUNCTION_PLOT_AXES, [], ['T']);
      formula = { kind: raw.kind, T: range(raw.T, 'formula.T'), outputs: { X: read('X'), Y: read('Y'), Z: read('Z') } }; break;
    }
    case 'implicit-curve': {
      exactKeys(raw, ['kind', 'expression', 'fixedAxis', 'fixedCoordinate'], 'formula');
      const fixedAxis = axis(raw.fixedAxis, 'formula.fixedAxis');
      formula = { kind: raw.kind, fixedAxis, fixedCoordinate: readScalar(raw.fixedCoordinate, 'formula.fixedCoordinate'),
        expression: readMath(raw.expression, 'formula.expression', FUNCTION_PLOT_AXES.filter(name => name !== fixedAxis)) }; break;
    }
    case 'coordinate-surface': {
      exactKeys(raw, ['kind', 'output', 'expression'], 'formula'); const output = axis(raw.output, 'formula.output');
      formula = { kind: raw.kind, output, expression: readMath(raw.expression, 'formula.expression', FUNCTION_PLOT_AXES.filter(name => name !== output)) }; break;
    }
    case 'parametric-surface': {
      exactKeys(raw, ['kind', 'outputs', 'U', 'V'], 'formula'); const read = output(FUNCTION_PLOT_AXES, [], ['U', 'V']);
      formula = { kind: raw.kind, U: range(raw.U, 'formula.U'), V: range(raw.V, 'formula.V'),
        outputs: { X: read('X'), Y: read('Y'), Z: read('Z') } }; break;
    }
    case 'implicit-surface':
      exactKeys(raw, ['kind', 'expression'], 'formula');
      formula = { kind: raw.kind, expression: readMath(raw.expression, 'formula.expression', FUNCTION_PLOT_AXES) }; break;
    default: throw functionDefinitionProblem('formula.kind', 'unsupportedFormula');
  }
  return { format: FUNCTION_DEFINITION_FORMAT, bounds, formula, tolerance };
}
