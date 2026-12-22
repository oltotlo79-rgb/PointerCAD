import type { MathInputDiagnostic } from './mathInputDiagnostics.js';
import type { MathDeclaration as TypeMathDeclaration } from './mathDeclarations.js';
import type { OdeSolutions as TypeOdeSolutions } from './differentialEquations.js';
import type { NumericalRootIntervals as TypeNumericalRootIntervals } from './numericalRootResult.js';
import type { EquationSystemSolutions as TypeEquationSystemSolutions } from './equationSystems.js';
import type { FourierSeries as TypeFourierSeries } from './fourierSeries.js';
import type { IntegralTransform as TypeIntegralTransform } from './integralTransforms.js';
import type { TaylorExpansion as TypeTaylorExpansion } from './taylorExpansion.js';
import { exceedsMagnitude } from './numericTolerance.js';
/** Shared numerical-input contract. Isolated implementation pending integration and canonical tests. */
export const MATH_INPUT_FORMAT = 'pointercad-math/1' as const;
export const MATH_INPUT_LIMITS = Object.freeze({
  sourceCodeUnits: 16_384,
  nodes: 4_096,
  depth: 64,
  arguments: 256,
  literalDigits: 2_048,
  decimalExponent: 10_000,
  matrixEntries: 4_096,
});

/**
 * The machine's current calculation pace (v1.0.2). Every wall-clock limit of a calculation (200ms per block, 1s or
 * 3s for special functions, 2s for a shape made from a function, the caller's Worker deadline) was measured on a
 * machine at its usual speed; on a slower or throttled PC the same correct formula took 3.1s and was refused
 * (2026-10-01, CPU at 24% of its rated speed). The calculation Worker therefore times a fixed reference workload
 * before each request and stretches its limits by `elapsed / referenceMs`: never below 1 (a fast machine keeps
 * exactly the stated limits) and never above `maximum` (a calculation still ends in finite time; cancelling still
 * stops it at once). The host's Worker deadline follows the same pace up to its absolute 30s ceiling.
 */
export const CALCULATION_PACE_LIMITS = Object.freeze({
  maximum: 4,
  /** The reference workload's fastest run (ms) on the machine and speed the stated limits were measured at: the
   * check machine's Chromium Worker took 7.3–10.9ms at 55–75% of its rated speed (2026-10-01), where the limits pass. */
  referenceMs: 10,
  /** Rounds of the reference workload in one run. */
  rounds: 800,
  /** Runs in one measurement; the middle of the three valid elapsed times determines the pace. */
  runs: 3,
  /** A measurement is reused by the next requests for this long. */
  reuseMs: 5_000,
});
let currentCalculationPace = 1;
/** True for a pace a calculation may use: finite, from 1 to `CALCULATION_PACE_LIMITS.maximum`. */
export function isCalculationPace(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 1 && value <= CALCULATION_PACE_LIMITS.maximum;
}
/** The pace of the request this Worker is calculating; 1 outside a calculation Worker. */
export function calculationPace(): number { return currentCalculationPace; }
/** A stated wall-clock limit (ms) at the current pace. */
export function pacedCalculationMs(milliseconds: number): number { return milliseconds * currentCalculationPace; }
/** Set by the calculation Worker before each request, outside every limit of that request. */
export function setCalculationPace(pace: number): void {
  if (!isCalculationPace(pace)) throw new RangeError('Invalid calculation pace');
  currentCalculationPace = pace;
}
/** The pace for the reference workload measurement. An unusable time keeps the stated limits. */
export function calculationPaceFromElapsed(elapsedMs: number): number {
  if (!Number.isFinite(elapsedMs) || elapsedMs <= 0) return 1;
  return Math.min(CALCULATION_PACE_LIMITS.maximum, Math.max(1, elapsedMs / CALCULATION_PACE_LIMITS.referenceMs));
}
let paceWorkloadSink = 0;
function paceWorkload(rounds: number): number {
  const values = new Float64Array(256);
  let x = 0.5, sum = 0;
  for (let round = 0; round < rounds; round += 1) {
    for (let index = 0; index < values.length; index += 1) {
      x = Math.sin(x * 1.0001 + index * 1e-3) + Math.sqrt(x * x + 1) * 0.5;
      values[index] = values[(index * 7 + round) & 255] * 0.25 + x;
      sum += values[index];
    }
  }
  return sum;
}
/** Median of three usable runs (ms). Unusable samples retain the previous minimum rule. */
export function measureCalculationReferenceMs(now: () => number = () => performance.now()): number {
  const samples: number[] = [];
  for (let run = 0; run < CALCULATION_PACE_LIMITS.runs; run += 1) {
    const started = now();
    paceWorkloadSink += paceWorkload(CALCULATION_PACE_LIMITS.rounds);
    samples.push(now() - started);
  }
  // The sink keeps the workload observable; it never affects the time.
  if (Number.isNaN(paceWorkloadSink)) paceWorkloadSink = 0;
  if (samples.some((elapsedMs) => !Number.isFinite(elapsedMs) || elapsedMs <= 0)) return Math.min(...samples);
  samples.sort((left, right) => left - right);
  return samples[1] ?? NaN;
}
/** Reuses one measurement for `CALCULATION_PACE_LIMITS.reuseMs`; a Worker measures again after that. */
export function createCalculationPaceMeter(now: () => number = () => performance.now(),
  measure: () => number = () => measureCalculationReferenceMs(now)) {
  let elapsedMs = measure(), measuredAt = now();
  return {
    /** The pace for the next request, measured again once the previous measurement is too old. */
    current(): number {
      if (!(now() - measuredAt < CALCULATION_PACE_LIMITS.reuseMs)) { elapsedMs = measure(); measuredAt = now(); }
      return calculationPaceFromElapsed(elapsedMs);
    },
    /** The reference workload's time behind the current pace (for diagnostics). */
    get elapsedMs(): number { return elapsedMs; },
  };
}
const CALCULATION_PACE_KIND = 'math-pace';
/** The Worker tells the host the pace of the request it starts, before calculating it. */
export function createCalculationPaceMessage(pace: number): { readonly kind: 'math-pace'; readonly pace: number } {
  if (!isCalculationPace(pace)) throw new RangeError('Invalid calculation pace');
  return { kind: CALCULATION_PACE_KIND, pace };
}
/** Marker only (a shared transport keeps the request active); the receiving client validates every field. */
export function isCalculationPaceMessage(value: unknown): boolean {
  if (value === null || typeof value !== 'object') return false;
  const descriptor = Object.getOwnPropertyDescriptor(value, 'kind');
  return descriptor !== undefined && Object.hasOwn(descriptor, 'value') && descriptor.value === CALCULATION_PACE_KIND;
}
/** The pace of a pace message, or null for any other message. A malformed pace message throws. */
export function readCalculationPaceMessage(value: unknown): number | null {
  if (!isCalculationPaceMessage(value) || value === null || typeof value !== 'object') return null;
  if (Array.isArray(value)) throw new Error('Invalid pace message');
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) throw new Error('Invalid pace message prototype');
  const keys = Reflect.ownKeys(value);
  if (keys.length !== 2 || !keys.includes('kind') || !keys.includes('pace')) throw new Error('Invalid pace message fields');
  const pace = Object.getOwnPropertyDescriptor(value, 'pace');
  if (pace === undefined || !Object.hasOwn(pace, 'value') || !pace.enumerable) throw new Error('Invalid pace message property');
  const paceValue: unknown = pace.value;
  if (!isCalculationPace(paceValue)) throw new Error('Invalid calculation pace');
  return paceValue;
}

export type MathAxis = 'X' | 'Y' | 'Z';
export type MathParameter = 'T' | 'U' | 'V';
export type MathSymbolReference =
  | { readonly role: 'axis'; readonly name: MathAxis }
  | { readonly role: 'parameter'; readonly name: MathParameter }
  | { readonly role: 'coefficient'; readonly id: string; readonly label: string }
  | { readonly role: 'bound'; readonly id: string; readonly label: string }
  | { readonly role: 'declared'; readonly id: string; readonly label: string };

export type MathValueKind =
  | 'real' | 'complex' | 'boolean' | 'vector' | 'matrix' | 'tensor'
  | 'infinite-bound' | 'set' | 'interval' | 'function' | 'distribution' | 'symbolic' | 'series' | 'transform' | 'fourier-series' | 'equation-system' | 'root-intervals' | 'ode-solutions';

export interface MathOperationDefinition {
  readonly id: string;
  readonly engineHead: string;
  readonly minimumArguments: number;
  readonly maximumArguments: number;
  /** Structural nodes are accepted only while transforming a validated enclosing operation. */
  readonly structural?: boolean;
  readonly pure: true;
}

export type MathNode =
  | { readonly kind: 'number'; readonly decimal: string }
  | { readonly kind: 'constant'; readonly name: 'pi' | 'e' | 'imaginary-unit' | 'infinity' | 'true' | 'false'
      | 'real-numbers' | 'complex-numbers' | 'integers' | 'naturals' | 'rationals' | 'empty-set' }
  | { readonly kind: 'symbol'; readonly reference: MathSymbolReference }
  | { readonly kind: 'operation'; readonly operation: string; readonly operands: readonly MathNode[] }
  | { readonly kind: 'binder'; readonly operation: string; readonly bindings: readonly MathBinding[];
      readonly body: MathNode };

/** Each domain is resolved before its own variable is bound; earlier bindings are visible. */
export interface MathBinding {
  readonly variable: Extract<MathSymbolReference, { readonly role: 'bound' }>;
  readonly domain:
    | { readonly kind: 'range'; readonly lower: MathNode; readonly upper: MathNode; readonly step: MathNode | null }
    | { readonly kind: 'set'; readonly value: MathNode }
    | { readonly kind: 'unrestricted' };
}

export interface StoredMathExpression {
  readonly format: typeof MATH_INPUT_FORMAT;
  readonly source: string;
  readonly inputNotation: 'text' | 'latex';
  readonly angleUnit: 'degree' | 'radian';
  readonly expression: MathNode;
  /** Local definitions travel with the original formula, including their stable IDs and meanings. */
  readonly declarations?: readonly TypeMathDeclaration[];
}

export type MathEvaluation =
  | { readonly status: 'value'; readonly kind: 'real'; readonly exact: MathNode | null;
      /** Decimal text at the configured precision; rationals such as "16/3" are never stored here. */
      readonly decimal: string; readonly coordinate: number;
      readonly approximation: { readonly absoluteError: number | null;
        /** A quadrature estimate is not a proved bound and cannot authorize a CAD coordinate. */
        readonly estimatedAbsoluteError?: number } | null }
  | { readonly status: 'value'; readonly kind: Exclude<MathValueKind, 'real' | 'series' | 'transform' | 'fourier-series' | 'equation-system' | 'root-intervals' | 'ode-solutions'>; readonly expression: MathNode }
  | { readonly status: 'value'; readonly kind: 'ode-solutions'; readonly expression: MathNode;
      readonly solutions: TypeOdeSolutions }
  | { readonly status: 'value'; readonly kind: 'root-intervals'; readonly expression: MathNode;
      readonly intervals: TypeNumericalRootIntervals }
  | { readonly status: 'value'; readonly kind: 'equation-system'; readonly expression: MathNode;
      readonly solutions: TypeEquationSystemSolutions }
  | { readonly status: 'value'; readonly kind: 'fourier-series'; readonly expression: MathNode;
      readonly series: TypeFourierSeries }
  | { readonly status: 'value'; readonly kind: 'transform'; readonly expression: MathNode;
      readonly transform: TypeIntegralTransform }
  | { readonly status: 'value'; readonly kind: 'series'; readonly expression: MathNode;
      readonly expansion: TypeTaylorExpansion }
  | { readonly status: 'unresolved'; readonly reason: 'unknown-symbol' | 'missing-condition' | 'unevaluated'; readonly names: readonly string[] }
  | { readonly status: 'invalid'; readonly reason: 'syntax' | 'domain' | 'non-finite' | 'dimension' | 'unit' | 'unsupported' | 'divergent' | 'no-limit' | 'empty-set' | 'no-extremum'; readonly detail: string;
      readonly diagnostic?: MathInputDiagnostic }
  | { readonly status: 'multiple'; readonly candidates: readonly MathNode[]; readonly exhaustive: boolean }
  | { readonly status: 'stopped'; readonly reason: 'cancelled' | 'deadline' | 'budget'; readonly diagnostic?: MathInputDiagnostic };

export class MathInputProblem extends Error {
  readonly code: 'syntax' | 'domain' | 'budget' | 'forbidden' | 'unsupported';
  constructor(code: MathInputProblem['code'], message: string, readonly diagnostic?: MathInputDiagnostic) {
    super(message);
    this.name = 'MathInputProblem';
    this.code = code;
  }
}

/** Names forbid all C0 characters; expression bodies may contain tabs and line breaks. */
export function hasMathControlCharacters(value: string, allowLineBreaks = false): boolean {
  for (const character of value) {
    const code = character.charCodeAt(0);
    if ((code < 32 || code === 127) && !(allowLineBreaks && (code === 9 || code === 10 || code === 13))) return true;
  }
  return false;
}

/** Validate before calling any parser. This does not reinterpret LaTeX grouping as a complete grammar. */
export function validateMathSource(source: string): void {
  if (source.length === 0) throw new MathInputProblem('syntax', '式を入力してください。', { key: 'math.input.emptySource', parameters: {} });
  if (source.length > MATH_INPUT_LIMITS.sourceCodeUnits) {
    throw new MathInputProblem('budget', '式が長すぎます。定義を分けてください。', { key: 'math.input.sourceLength', parameters: { count: String(source.length), limit: String(MATH_INPUT_LIMITS.sourceCodeUnits) } });
  }
  if (hasMathControlCharacters(source, true)) {
    throw new MathInputProblem('syntax', '数式に使えない制御文字が含まれています。', { key: 'math.input.controlCharacter', parameters: {} });
  }
  let depth = 0;
  let digits = 0;
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    // The only purpose is to cap raw syntactic nesting before the third-party parser.
    // Escaped LaTeX braces still consume the conservative resource budget.
    if (character === '(' || character === '[' || character === '{') {
      depth += 1;
      if (depth > MATH_INPUT_LIMITS.depth) throw new MathInputProblem('budget', '括弧の入れ子が深すぎます。', { key: 'math.input.bracketDepth', parameters: { position: String(index + 1), limit: String(MATH_INPUT_LIMITS.depth) } });
    } else if (character === ')' || character === ']' || character === '}') {
      depth = Math.max(0, depth - 1);
    }
    digits = character !== undefined && /[0-9０-９]/u.test(character) ? digits + 1 : 0;
    if (digits > MATH_INPUT_LIMITS.literalDigits) throw new MathInputProblem('budget', '数値の桁数が多すぎます。', { key: 'math.input.sourceDigits', parameters: { position: String(index + 1), limit: String(MATH_INPUT_LIMITS.literalDigits) } });
  }
}

const DECIMAL = /^[+-]?([0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE]([+-]?[0-9]+))?$/u;

export function validateMathDecimal(value: string): void {
  if (value.length > MATH_INPUT_LIMITS.literalDigits + 16) {
    throw new MathInputProblem('budget', '数値の桁数が多すぎます。', { key: 'math.input.decimalDigits', parameters: { limit: String(MATH_INPUT_LIMITS.literalDigits) } });
  }
  const match = DECIMAL.exec(value);
  if (!match) throw new MathInputProblem('syntax', '数値の表記が正しくありません。', { key: 'math.input.decimalFormat', parameters: { value: value } });
  if ((match[1]?.replace('.', '').length ?? Infinity) > MATH_INPUT_LIMITS.literalDigits) {
    throw new MathInputProblem('budget', '数値の桁数が多すぎます。', { key: 'math.input.decimalDigits', parameters: { limit: String(MATH_INPUT_LIMITS.literalDigits) } });
  }
  const exponent = Number(match[2] ?? 0);
  if (!Number.isSafeInteger(exponent) || exceedsMagnitude(exponent, MATH_INPUT_LIMITS.decimalExponent)) {
    throw new MathInputProblem('budget', '指数が大きすぎます。', { key: 'math.input.decimalExponent', parameters: { value: match[2] ?? '0', limit: String(MATH_INPUT_LIMITS.decimalExponent) } });
  }
}

// Public math inputs are expressions. The application owns definitions and coefficient assignment.
const FORBIDDEN_HEADS = new Set([
  'Assign', 'AssignDelayed', 'Declare', 'Assume', 'Forget', 'Block', 'Module',
  'Loop', 'While', 'For', 'Do', 'Break', 'Continue', 'Return', 'Exit',
  'Evaluate', 'EvaluateExpression', 'Parse', 'Compile', 'Apply', 'Call',
  'Random', 'RandomExpression', 'RandomInteger', 'RandomReal', 'SeedRandom',
  'Time', 'Date', 'Now', 'Read', 'Write', 'Print', 'Import', 'Export',
]);

export interface RawMathValidation {
  readonly nodes: number;
  readonly heads: ReadonlySet<string>;
  readonly symbols: ReadonlySet<string>;
}

/**
 * Validate noncanonical MathJSON before canonicalizing or evaluating it.
 * A positive registry is required; adding an engine function does not grant input permission.
 * Container nodes (tuple/list) still need their semantic type checked by the AST conversion.
 */
export function validateRawMath(
  input: unknown,
  operations: ReadonlyMap<string, MathOperationDefinition>,
): RawMathValidation {
  const pending: { value: unknown; depth: number }[] = [{ value: input, depth: 0 }];
  const heads = new Set<string>();
  const symbols = new Set<string>();
  let nodes = 0;
  while (pending.length > 0) {
    const item = pending.pop();
    if (!item) break;
    nodes += 1;
    if (nodes > MATH_INPUT_LIMITS.nodes || item.depth > MATH_INPUT_LIMITS.depth) {
      throw new MathInputProblem('budget', '数式の構造が複雑すぎます。', { key: 'math.input.rawStructure', parameters: { nodes: String(MATH_INPUT_LIMITS.nodes), depth: String(MATH_INPUT_LIMITS.depth) } });
    }
    const value = item.value;
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) throw new MathInputProblem('syntax', '有限でない数値は定数として明示してください。', { key: 'math.input.nonFiniteLiteral', parameters: {} });
      continue;
    }
    if (typeof value === 'string') {
      if (value.length === 0 || value.length > MATH_INPUT_LIMITS.sourceCodeUnits) {
        throw new MathInputProblem('budget', '記号名の長さが上限を超えています。', { key: 'math.input.symbolLength', parameters: { count: String(value.length), limit: String(MATH_INPUT_LIMITS.sourceCodeUnits) } });
      }
      symbols.add(value);
      continue;
    }
    if (Array.isArray(value)) {
      const head: unknown = value[0];
      if (typeof head !== 'string') throw new MathInputProblem('syntax', '演算名を確認できません。', { key: 'math.input.operationName', parameters: {} });
      if (FORBIDDEN_HEADS.has(head)) throw new MathInputProblem('forbidden', 'この欄には値を求める数式を入力してください。', { key: 'math.input.forbiddenOperation', parameters: {} });
      const operation = operations.get(head);
      if (!operation || operation.pure !== true) throw new MathInputProblem('unsupported', `演算「${head}」の定義を確認してください。`, { key: 'math.input.unsupportedOperation', parameters: { name: head } });
      const count = value.length - 1;
      if (count > MATH_INPUT_LIMITS.arguments || count < operation.minimumArguments || count > operation.maximumArguments) {
        throw new MathInputProblem('syntax', `演算「${head}」の引数の数を確認してください。`, { key: 'math.input.operationArity', parameters: { name: head, count: String(count), min: String(operation.minimumArguments), max: String(Math.min(MATH_INPUT_LIMITS.arguments, operation.maximumArguments)) } });
      }
      heads.add(head);
      for (let index = value.length - 1; index >= 1; index -= 1) {
        pending.push({ value: value[index], depth: item.depth + 1 });
      }
      continue;
    }
    if (value !== null && typeof value === 'object') {
      const prototype: unknown = Object.getPrototypeOf(value);
      const keys = Object.keys(value);
      if ((prototype !== Object.prototype && prototype !== null) || keys.length !== 1) {
        throw new MathInputProblem('syntax', '数式データの形式が正しくありません。', { key: 'math.input.dataFormat', parameters: {} });
      }
      const data = value as Record<string, unknown>;
      if (typeof data.num === 'string') validateMathDecimal(data.num);
      else if (typeof data.sym === 'string' || typeof data.str === 'string') {
        pending.push({ value: data.sym ?? data.str, depth: item.depth + 1 });
      } else if (Array.isArray(data.fn)) pending.push({ value: data.fn, depth: item.depth + 1 });
      else throw new MathInputProblem('syntax', '数式データの種類を確認できません。', { key: 'math.input.dataKind', parameters: {} });
      continue;
    }
    throw new MathInputProblem('syntax', '数式データに無効な値が含まれています。', { key: 'math.input.dataValue', parameters: {} });
  }
  return { nodes, heads, symbols };
}

/** The last, explicit boundary. It must never convert the first component or drop an imaginary part. */
export function coordinateFromMath(result: MathEvaluation): number {
  if (result.status !== 'value' || result.kind !== 'real' || !Number.isFinite(result.coordinate)) {
    throw new MathInputProblem('syntax', 'この座標には有限の実数になる式を指定してください。');
  }
  return result.coordinate;
}
