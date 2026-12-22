/** Function definitions use the same strict scalar and mathematical readers as other document inputs. */
import { decodeMathExpressionStorage, FREE_WORK_PLANE_ID, FunctionDefinitionProblem, mapFunctionDefinition, readFunctionDefinition,
  type FunctionDefinition, type SketchFunctionCurveFeature } from '@pointercad/model';
import { checkRecord, fieldProblem, joinPath, readExpressionItem, readString, type Checked } from '../guards.js';
import { recordFunctionDefinitionWriteFailure } from '../writeDiagnostic.js';
import { serializeExpression } from './fields.js';
import { readConstructionFlag, type SketchFeatureBase } from './sketchBase.js';

type FunctionCodecFailureReason =
  | 'invalidScalarSource'
  | 'invalidMathSourceRecord'
  | 'missingMathSource'
  | 'invalidMathDefinition'
  | 'invalidSurfaceFormula';

export function functionCodecProblem(field: string, reason: FunctionCodecFailureReason): FunctionDefinitionProblem {
  const problem = new FunctionDefinitionProblem(field, reason);
  recordFunctionDefinitionWriteFailure(problem);
  return problem;
}

export function functionDefinitionFieldProblem(definitionPath: string, error: unknown): Checked<never> {
  return fieldProblem(error instanceof FunctionDefinitionProblem ? joinPath(definitionPath, error.field) : definitionPath, 'type');
}

export function decodeFunctionDefinition(value: unknown): FunctionDefinition {
  return readFunctionDefinition(value, {
    scalar: (input, field) => {
      const read = readExpressionItem(input, field);
      if (!read.ok) throw functionCodecProblem(read.problem.path, 'invalidScalarSource');
      return read.value;
    },
    math: (input, field) => {
      const record = checkRecord(input, field);
      if (!record.ok) throw functionCodecProblem(field, 'invalidMathSourceRecord');
      const source = readString(record.value, 'source', field);
      if (!source.ok) throw functionCodecProblem(joinPath(field, 'source'), 'missingMathSource');
      try { return decodeMathExpressionStorage(input, source.value); }
      catch { throw functionCodecProblem(field, 'invalidMathDefinition'); }
    },
  });
}

export function serializeFunctionDefinition(definition: FunctionDefinition): FunctionDefinition {
  try {
    return decodeFunctionDefinition(mapFunctionDefinition(definition, serializeExpression,
      expression => decodeMathExpressionStorage(expression, expression.source)));
  } catch (error) {
    if (error instanceof FunctionDefinitionProblem) recordFunctionDefinitionWriteFailure(error);
    throw error;
  }
}

export function readFunctionCurveFeature(record: Record<string, unknown>, path: string,
  base: SketchFeatureBase): Checked<SketchFunctionCurveFeature> {
  if (base.planeId !== FREE_WORK_PLANE_ID) return fieldProblem(joinPath(path, 'planeId'), 'type');
  const construction = readConstructionFlag(record, path);
  if (!construction.ok) return construction;
  const definitionPath = joinPath(path, 'definition');
  try {
    const definition = decodeFunctionDefinition(record.definition);
    if (definition.formula.kind !== 'coordinate-curve' && definition.formula.kind !== 'parametric-curve'
      && definition.formula.kind !== 'implicit-curve') return fieldProblem(joinPath(definitionPath, 'formula.kind'), 'type');
    return { ok: true, value: { ...base, kind: 'functionCurve', construction: construction.value, definition } };
  } catch (error) {
    return functionDefinitionFieldProblem(definitionPath, error);
  }
}
