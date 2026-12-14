import { magnitudeAtLeast } from '../../numericTolerance.js';
import type { LinearizedRow } from './solve.js';

/** Linear accuracy only; nonlinear convergence still uses the original residuals in solve.ts. */
const SPARSE_LINEAR_RELATIVE_TOLERANCE = 1e-12;
/** Repeated Number increments stop changing the diagnostic count at 2^53. */
const PRODUCT_ENTRY_COUNT_LIMIT = Number.MAX_SAFE_INTEGER + 1;
/** Bound the optional factor to five stored diagonals, independent of system size. */
const MAX_DUAL_BAND_WIDTH = 4;

export interface SparseLinearOutcome {
  /** Only a strict or explicitly representation-bounded linear step is usable. */
  readonly step: Float64Array | null;
  readonly stop: 'converged' | 'roundoffLimited' | 'invalidInput' | 'breakdown' | 'maxIterations';
  readonly iterations: number;
  /** Infinity norm after symmetric diagonal scaling, relative to the scaled right-hand side. */
  readonly relativeResidual: number;
  /** Scaled |J|^T|J|q+lambda*q bound, present only for roundoffLimited. */
  readonly representationBound?: number;
}

export interface SparseNormalSystem {
  /** Optional budget may shorten, but not exceed, the fixed 2*n linear-iteration bound. */
  solve(damping: number, maxIterations?: number): SparseLinearOutcome;
  /** Preparation is already snapshotted; this job owns all mutable solve state. */
  createSolveJob(damping: number, maxIterations?: number): SparseLinearJob;
}

/** productEntries counts completed sparse operator visits, separately from scheduling units. */
export type SparseLinearProgress = { readonly productEntries: number } & (
  | { readonly status: 'pending' | 'cancelled'; readonly outcome: null; readonly work: number; readonly totalWork: number }
  | { readonly status: 'completed'; readonly outcome: SparseLinearOutcome; readonly work: number; readonly totalWork: number });

export interface SparseLinearJob {
  /** At most maxWork original scalar work units; returns even inside one matrix-vector product. */
  step(maxWork: number): SparseLinearProgress;
  /** Terminal and idempotent. A pending job never exposes a partial numerical step. */
  cancel(): void;
}

type SparseWork<T> = Generator<undefined, T, void>;

/** Shared by every nested numerical loop. A suspension costs no extra arithmetic unit. */
interface SparseWorkBudget {
  limit: number;
  used: number;
  productEntries: number;
}

/** Work counted before visiting a scalar keeps the boundary scalar for the next step. */
function* visitScalarBlocks(
  budget: SparseWorkBudget,
  length: number,
  visit: (begin: number, end: number) => void,
): SparseWork<void> {
  let begin = 0;
  let prepaid = 0;
  while (begin < length) {
    const count = Math.min(length - begin, budget.limit - budget.used - 1 + prepaid);
    const end = begin + count;
    if (count !== 0) visit(begin, end);
    budget.used += count - prepaid;
    begin = end;
    if (begin < length) {
      budget.used += 1;
      yield;
      prepaid = 1;
    }
  }
}

function createLinearJob(create: (budget: SparseWorkBudget) => SparseWork<SparseLinearOutcome>): SparseLinearJob {
  const budget: SparseWorkBudget = { limit: 0, used: 0, productEntries: 0 };
  let iterator: SparseWork<SparseLinearOutcome> | null = create(budget);
  let totalWork = 0;
  let terminal: SparseLinearProgress | null = null;
  return {
    step(maxWork): SparseLinearProgress {
      if (!Number.isSafeInteger(maxWork) || maxWork < 1) throw new RangeError('maxWork must be a positive safe integer');
      if (terminal !== null) return { ...terminal, work: 0 };
      // Cancellation drops the entire generator stack without executing another arithmetic operation.
      if (iterator === null) return { status: 'cancelled', outcome: null, work: 0, totalWork, productEntries: budget.productEntries };
      budget.limit = maxWork;
      budget.used = 0;
      const next = iterator.next();
      // The old iterator protocol also charged one unit for the terminal return.
      const used = budget.used + (next.done ? 1 : 0);
      totalWork += used;
      if (next.done) {
        terminal = { status: 'completed', outcome: next.value, work: used, totalWork, productEntries: budget.productEntries };
        iterator = null;
        return terminal;
      }
      return { status: 'pending', outcome: null, work: used, totalWork, productEntries: budget.productEntries };
    },
    cancel(): void {
      if (terminal !== null) return;
      iterator = null;
      terminal = { status: 'cancelled', outcome: null, work: 0, totalWork, productEntries: budget.productEntries };
    },
  };
}

function drainLinearJob(job: SparseLinearJob): SparseLinearOutcome {
  for (;;) {
    const progress = job.step(Number.MAX_SAFE_INTEGER);
    if (progress.status === 'completed') return progress.outcome;
    if (progress.status === 'cancelled') throw new Error('Private synchronous job was cancelled');
  }
}

interface SparseRows {
  readonly offsets: readonly number[];
  readonly columns: readonly number[];
  readonly values: readonly number[];
  readonly residualValues: readonly number[];
  readonly dualWidth: number;
  /** Exact opposite-gradient entries share a difference before multiplication. */
  readonly opposite: readonly number[];
}

/** Use the row-space factor only when its extra work and storage are bounded by the sparse input. */
function usefulDualWidth(m: number, n: number, nonzeros: number, width: number): number {
  if (m > n || m < 2 || width === 0) return 0;
  const operatorWork = 3 * n + m + 2 * nonzeros;
  const band = width + 1;
  const trialWork = (2 * band + 3) * nonzeros + m * band * (band + 5) + 8 * n + m + band;
  // A diagonal system already needs little CG work. Limit the optional trial to a modest
  // fixed number of sparse products and a fraction of the existing default iteration ceiling.
  // In one old CG iteration, two full component checks and an envelope pass are mutually
  // exclusive. The n-unit difference from the conservative ceiling across 2*n iterations
  // pays for the optional trial without reducing the fallback iteration limit.
  return trialWork <= 2 * n * n && trialWork <= 8 * operatorWork && 8 * trialWork < 2 * n * operatorWork ? width : 0;
}

/**
 * Snapshot sparse J and prepare -J^T f and diag(J^T J), never J^T J itself.
 * Column ordering is canonical within each row; row ordering remains the caller's ordering.
 * The type-only import of LinearizedRow introduces no runtime import cycle.
 */
export function prepareSparseNormalSystem(
  rows: readonly LinearizedRow[],
  variableCount: number,
): SparseNormalSystem | null {
  if (!Number.isSafeInteger(variableCount) || variableCount < 0 || variableCount > 0xffffffff) {
    return null;
  }
  const offsets = [0];
  const columns: number[] = [];
  const values: number[] = [];
  const residualValues: number[] = [];
  const rhs = new Float64Array(variableCount);
  const diagonal = new Float64Array(variableCount);
  let firstDualRow = variableCount >= 2 ? new Map<number, number>() : null;
  let dualWidth = 0;
  for (const row of rows) {
    const residualValue = row.value;
    if (!Number.isFinite(residualValue)) return null;
    const rowIndex = offsets.length - 1;
    if (firstDualRow !== null) {
      if (rowIndex < variableCount) residualValues.push(residualValue);
      else {
        firstDualRow = null;
        residualValues.length = 0;
      }
    }
    const entries = [...row.gradient].sort(([a], [b]) => a - b);
    for (const [column, value] of entries) {
      if (!Number.isInteger(column) || column < 0 || column >= variableCount || !Number.isFinite(value)) {
        return null;
      }
      if (value === 0) continue;
      columns.push(column);
      values.push(value);
      const residual = row.value;
      rhs[column] -= value * residual;
      diagonal[column] += value * value;
      if (firstDualRow !== null) {
        const start = firstDualRow.get(column);
        if (start === undefined) firstDualRow.set(column, rowIndex);
        else dualWidth = Math.max(dualWidth, rowIndex - start);
        if (dualWidth > MAX_DUAL_BAND_WIDTH || !Object.is(residual, residualValue)) {
          firstDualRow = null;
          residualValues.length = 0;
        }
      }
    }
    offsets.push(columns.length);
  }
  for (let i = 0; i < variableCount; i += 1) {
    if (!Number.isFinite(rhs[i]) || !Number.isFinite(diagonal[i])) return null;
  }
  const opposite = new Array<number>(values.length).fill(-1);
  for (let row = 0; row + 1 < offsets.length; row += 1) {
    for (let entry = offsets[row]; entry < offsets[row + 1]; entry += 1) {
      if (opposite[entry] !== -1) continue;
      for (let other = entry + 1; other < offsets[row + 1]; other += 1) {
        if (opposite[other] === -1 && values[other] === -values[entry]) {
          opposite[entry] = other; opposite[other] = entry; break;
        }
      }
    }
  }
  const dualTrialWidth = firstDualRow === null ? 0 : usefulDualWidth(offsets.length - 1, variableCount, values.length, dualWidth);
  const sparse = { offsets, columns, values, opposite, residualValues, dualWidth: dualTrialWidth };
  const createSolveJob = (damping: number, maxIterations?: number): SparseLinearJob =>
    createLinearJob(budget => solvePrepared(budget, sparse, rhs, diagonal, damping, maxIterations));
  return { createSolveJob, solve: (damping, maxIterations) => drainLinearJob(createSolveJob(damping, maxIterations)) };
}

/** (J^T J + damping I)v using two passes over each row; O(n + nnz(J)) storage. */
function* multiply(
  budget: SparseWorkBudget,
  rows: SparseRows,
  damping: number,
  vector: Float64Array,
  output: Float64Array,
  correction: Float64Array,
  absoluteProduct?: Float64Array,
): SparseWork<void> {
  yield* visitScalarBlocks(budget, correction.length, (begin, end) => { correction.fill(0, begin, end); });
  yield* visitScalarBlocks(budget, vector.length, (begin, end) => {
    for (let i = begin; i < end; i += 1) {
      output[i] = damping * vector[i];
      if (absoluteProduct !== undefined) absoluteProduct[i] = Math.abs(output[i]);
    }
  });
  const { offsets, columns, values, opposite } = rows;
  for (let row = 0; row + 1 < offsets.length; row += 1) {
    if (++budget.used === budget.limit) yield;
    const begin = offsets[row], end = offsets[row + 1];
    let product = 0, productCorrection = 0, absolute = 0;
    // Entry work was charged after visiting an entry. Each block ends at that same boundary.
    for (let entry = begin; entry < end;) {
      const count = Math.min(end - entry, budget.limit - budget.used);
      const stop = entry + count;
      for (; entry < stop; entry += 1) {
        const other = opposite[entry];
        const raw = absoluteProduct === undefined ? undefined : values[entry] * vector[columns[entry]];
        if (raw !== undefined) absolute += Math.abs(raw);
        if (other >= 0 && other < entry) continue;

        // Exact opposite gradients retain rigid-translation cancellation before rounding two products.
        // The individual products only contribute for unmatched entries, overflow, or the absolute bound.
        const left = vector[columns[entry]];
        const value = values[entry];
        const difference = other < 0 ? 0 : left - vector[columns[other]];
        const term = other < 0 ? (raw ?? value * left) : Number.isFinite(difference)
          ? value * difference : (raw ?? value * left) + values[other] * vector[columns[other]];
        const next = product + term;
        productCorrection += magnitudeAtLeast(product, Math.abs(term))
          ? (product - next) + term : (term - next) + product;
        product = next;
      }
      budget.productEntries = Math.min(PRODUCT_ENTRY_COUNT_LIMIT, budget.productEntries + count);
      budget.used += count;
      if (budget.used === budget.limit) yield;
    }
    product += productCorrection;
    for (let entry = begin; entry < end;) {
      const count = Math.min(end - entry, budget.limit - budget.used);
      const stop = entry + count;
      for (; entry < stop; entry += 1) {
        const column = columns[entry], term = values[entry] * product;
        const previous = output[column], next = previous + term;
        correction[column] += magnitudeAtLeast(previous, Math.abs(term))
          ? (previous - next) + term : (term - next) + previous;
        output[column] = next;
        if (absoluteProduct !== undefined) absoluteProduct[column] += Math.abs(values[entry]) * absolute;
      }
      budget.productEntries = Math.min(PRODUCT_ENTRY_COUNT_LIMIT, budget.productEntries + count);
      budget.used += count;
      if (budget.used === budget.limit) yield;
    }
  }
  yield* visitScalarBlocks(budget, output.length, (begin, end) => {
    for (let i = begin; i < end; i += 1) output[i] += correction[i];
  });
}
function* maxMagnitude(budget: SparseWorkBudget, vector: Float64Array): SparseWork<number> {
  let maximum = 0;
  yield* visitScalarBlocks(budget, vector.length, (begin, end) => {
    for (let i = begin; i < end; i += 1) maximum = Math.max(maximum, Math.abs(vector[i]));
  });
  return maximum;
}

/** Dot products of independently normalized vectors cannot overflow by squaring a scale. */
function* normalizedDot(budget: SparseWorkBudget, a: Float64Array, aScale: number, b: Float64Array, bScale: number): SparseWork<number> {
  let sum = 0, correction = 0;
  yield* visitScalarBlocks(budget, a.length, (begin, end) => {
    for (let i = begin; i < end; i += 1) {
      const term = (a[i] / aScale) * (b[i] / bScale);
      const next = sum + term;
      correction += magnitudeAtLeast(sum, Math.abs(term)) ? (sum - next) + term : (term - next) + sum;
      sum = next;
    }
  });
  return sum + correction;
}

/** Positive a*b/(c*d), without an overflowing/underflowing intermediate ratio. */
function positiveRatio(a: number, b: number, c: number, d: number): number {
  const exponent = (value: number): number => Math.min(1023, Math.floor(Math.log2(value)));
  const ea = exponent(a), eb = exponent(b), ec = exponent(c), ed = exponent(d);
  let power = ea + eb - ec - ed;
  let fraction = ((a / 2 ** ea) * (b / 2 ** eb)) / ((c / 2 ** ec) * (d / 2 ** ed));
  while (fraction >= 2) { fraction /= 2; power += 1; }
  while (fraction < 1) { fraction *= 2; power -= 1; }
  if (power > 1023) return Infinity;
  if (power < -1075) return 0;
  // Form subnormals in two stages: 2**-1075 alone rounds to zero too early.
  return power < -1022 ? (fraction * 2 ** (power + 1022)) * 2 ** -1022 : fraction * 2 ** power;
}

/** ||D^(-1/2)r||_infinity avoids squaring residual magnitudes just to check convergence. */
function* scaledNorm(budget: SparseWorkBudget, vector: Float64Array, diagonalScale: Float64Array): SparseWork<number> {
  let norm = 0;
  for (let i = 0; i < vector.length; i += 1) {
    if (++budget.used === budget.limit) yield;
    const magnitude = Math.abs(vector[i]) / diagonalScale[i];
    // A nonzero component disappearing during scaling is not evidence of a zero residual.
    if (magnitude === 0 && vector[i] !== 0) return Infinity;
    norm = Math.max(norm, magnitude);
  }
  return norm;
}

/** Prevent a large equation from hiding an unsolved, independently small coordinate. */
function* componentwiseConverged(budget: SparseWorkBudget, rhs: Float64Array, residual: Float64Array, absoluteProduct: Float64Array): SparseWork<boolean> {
  for (let i = 0; i < rhs.length; i += 1) {
    if (++budget.used === budget.limit) yield;
    const scale = Math.max(Math.abs(rhs[i]), absoluteProduct[i]);
    if (!Number.isFinite(scale) || !Number.isFinite(residual[i])) return false;
    if (scale === 0) {
      if (residual[i] !== 0) return false;
    } else if (Math.abs(residual[i]) / scale > SPARSE_LINEAR_RELATIVE_TOLERANCE
      * (Math.abs(rhs[i]) / scale + absoluteProduct[i] / scale)) {
      return false;
    }
  }
  return true;
}

/** Next greater nonnegative double; used only to bound positive arithmetic outward. */
function upward(value: number, bits: DataView): number {
  if (!Number.isFinite(value)) return value;
  if (value === 0) return Number.MIN_VALUE;
  bits.setFloat64(0, value);
  const low = bits.getUint32(4), high = bits.getUint32(0);
  bits.setUint32(4, (low + 1) >>> 0);
  bits.setUint32(0, high + (low === 0xffffffff ? 1 : 0));
  return bits.getFloat64(0);
}

/**
 * For rounding a real vector to x, |delta_j| <= q_j, where q is half the larger
 * neighboring spacing (one minimum subnormal when half is unrepresentable).
 * Thus |A delta| <= lambda*q + |J|^T |J| q. All positive operations round outward.
 * This is a representation bound, not a condition-number-dependent tolerance.
 */
function* representationEnvelope(budget: SparseWorkBudget, rows: SparseRows, damping: number, step: Float64Array): SparseWork<Float64Array> {
  const bits = new DataView(new ArrayBuffer(8));
  const radii = new Float64Array(step.length), envelope = new Float64Array(step.length);
  const product = (a: number, b: number): number => a === 0 || b === 0 ? 0 : upward(a * b, bits);
  const sum = (a: number, b: number): number => a === 0 ? b : b === 0 ? a : upward(a + b, bits);
  for (let i = 0; i < step.length; i += 1) {
    if (++budget.used === budget.limit) yield;
    bits.setFloat64(0, Math.abs(step[i]));
    const exponent = (bits.getUint32(0) >>> 20) & 0x7ff;
    radii[i] = exponent <= 1 ? Number.MIN_VALUE : 2 ** (exponent - 1076);
    envelope[i] = product(damping, radii[i]);
  }
  for (let row = 0; row + 1 < rows.offsets.length; row += 1) {
    if (++budget.used === budget.limit) yield;
    const begin = rows.offsets[row], end = rows.offsets[row + 1];
    let rowRadius = 0;
    for (let entry = begin; entry < end; entry += 1) {
      if (++budget.used === budget.limit) yield;
      rowRadius = sum(rowRadius, product(Math.abs(rows.values[entry]), radii[rows.columns[entry]]));
    }
    for (let entry = begin; entry < end; entry += 1) {
      if (++budget.used === budget.limit) yield;
      const column = rows.columns[entry];
      envelope[column] = sum(envelope[column], product(Math.abs(rows.values[entry]), rowRadius));
    }
  }
  return envelope;
}

/** Keep the original global residual target after explicitly accounting for representation. */
function* representationConverged(
  budget: SparseWorkBudget,
  residual: Float64Array, envelope: Float64Array, diagonalScale: Float64Array, rhsNorm: number,
): SparseWork<boolean> {
  for (let i = 0; i < residual.length; i += 1) {
    if (++budget.used === budget.limit) yield;
    if (!Number.isFinite(envelope[i]) || !Number.isFinite(residual[i])) return false;
    const excess = Math.max(0, Math.abs(residual[i]) - envelope[i]);
    const scaled = excess / diagonalScale[i];
    if ((scaled === 0 && excess !== 0) || scaled / rhsNorm > SPARSE_LINEAR_RELATIVE_TOLERANCE) return false;
  }
  return true;
}

/** Compact lower bands of J J^T. The original columns are already sorted within each row. */
function* assembleDualBand(budget: SparseWorkBudget, rows: SparseRows, damping: number): SparseWork<Float64Array[] | null> {
  const { offsets, columns, values, dualWidth: width, residualValues } = rows;
  const matrix: Float64Array[] = [];
  for (let gap = 0; gap <= width; gap += 1) {
    if (++budget.used === budget.limit) yield;
    matrix.push(new Float64Array(residualValues.length));
  }
  for (let row = 0; row < residualValues.length; row += 1) {
    for (let other = Math.max(0, row - width); other <= row; other += 1) {
      if (++budget.used === budget.limit) yield;
      let left = offsets[row], right = offsets[other];
      let sum = 0, correction = 0;
      while (left < offsets[row + 1] && right < offsets[other + 1]) {
        if (++budget.used === budget.limit) yield;
        const a = columns[left], b = columns[right];
        if (a === b) {
          const term = values[left] * values[right];
          const next = sum + term;
          correction += magnitudeAtLeast(sum, Math.abs(term)) ? (sum - next) + term : (term - next) + sum;
          sum = next;
        }
        if (a <= b) left += 1;
        if (b <= a) right += 1;
      }
      const dot = sum + correction;
      const entry = row === other ? dot + damping : dot;
      if (!Number.isFinite(entry) || (row === other && entry <= dot)) return null;
      matrix[row - other][row] = entry;
    }
  }
  return matrix;
}

/** Factor the damped symmetric band without changing row order or accepting a doubtful pivot. */
function* solveDualBand(
  budget: SparseWorkBudget, matrix: readonly Float64Array[], residualValues: readonly number[], damping: number,
): SparseWork<Float64Array | null> {
  const width = matrix.length - 1;
  const m = residualValues.length;
  const result = new Float64Array(m);
  const pivotAllowance = 2 * (width + 1) * Number.EPSILON;
  for (let row = 0; row < m; row += 1) {
    const first = Math.max(0, row - width);
    for (let column = first; column <= row; column += 1) {
      if (++budget.used === budget.limit) yield;
      const band = matrix[row - column];
      const entry = band[row];
      let value = entry;
      for (let k = first; k < column; k += 1) {
        if (++budget.used === budget.limit) yield;
        value -= matrix[row - k][row] * matrix[column - k][column];
      }
      if (row === column && (value < damping || value <= pivotAllowance * entry)) return null;
      const factor = row === column ? Math.sqrt(value) : value / matrix[0][column];
      if (!Number.isFinite(factor)) return null;
      band[row] = factor;
    }
    if (++budget.used === budget.limit) yield;
    let value = -residualValues[row];
    for (let column = first; column < row; column += 1) {
      if (++budget.used === budget.limit) yield;
      value -= matrix[row - column][row] * result[column];
    }
    result[row] = value / matrix[0][row];
    if (!Number.isFinite(result[row])) return null;
  }
  for (let row = m - 1; row >= 0; row -= 1) {
    if (++budget.used === budget.limit) yield;
    let value = result[row];
    for (let column = row + 1; column < Math.min(m, row + width + 1); column += 1) {
      if (++budget.used === budget.limit) yield;
      value -= matrix[column - row][column] * result[column];
    }
    result[row] = value / matrix[0][row];
    if (!Number.isFinite(result[row])) return null;
  }
  return result;
}

/** Project through J^T so the trial cannot introduce an arbitrary nullspace displacement. */
function* liftDualTrial(
  budget: SparseWorkBudget, rows: SparseRows, dual: Float64Array, n: number,
): SparseWork<Float64Array | null> {
  const step = new Float64Array(n);
  const correction = new Float64Array(n);
  const absolute = new Float64Array(n);
  const bits = new DataView(new ArrayBuffer(8));
  const { offsets, columns, values } = rows;
  for (let row = 0; row < dual.length; row += 1) {
    for (let entry = offsets[row]; entry < offsets[row + 1]; entry += 1) {
      if (++budget.used === budget.limit) yield;
      const column = columns[entry];
      const term = values[entry] * dual[row];
      const previous = step[column], next = previous + term;
      if (!Number.isFinite(next)) return null;
      correction[column] += magnitudeAtLeast(previous, Math.abs(term)) ? (previous - next) + term : (term - next) + previous;
      step[column] = next;
      absolute[column] = upward(absolute[column] + Math.abs(term), bits);
    }
  }
  let maximum = 0;
  for (let i = 0; i < n; i += 1) {
    if (++budget.used === budget.limit) yield;
    step[i] += correction[i];
    if (!Number.isFinite(step[i])) return null;
    maximum = Math.max(maximum, Math.abs(step[i]));
  }
  const terms = rows.dualWidth + 1;
  // A scalar projection uses at most one term per row in the band. Bound each
  // product and compensated sum outward, including possible subnormal losses.
  const errorScale = (4 * terms + 2) * Number.EPSILON;
  const subnormalAllowance = terms * Number.MIN_VALUE;
  const budgetLimit = maximum * SPARSE_LINEAR_RELATIVE_TOLERANCE;
  for (let i = 0; i < n; i += 1) {
    if (++budget.used === budget.limit) yield;
    const bound = upward(absolute[i] * errorScale + subnormalAllowance, bits);
    if (bound > budgetLimit) return null;
  }
  return step;
}

/**
 * Zero-start CG in the ORIGINAL Euclidean coordinates, for the same SPD system as dense LM.
 * Reference: Barrett et al., Templates (SIAM), sections 2.3.1 and 4.2:
 * https://www.netlib.org/templates/templates.html
 *
 * b=-J^T f and A=J^T J+lambda I preserve Range(J^T). Thus zero-start Krylov steps do not
 * add an arbitrary nullspace displacement. Diagonal preconditioning would change that
 * subspace and can pass a backward-residual test with a large, wrong nullspace step.
 * Only whole VECTOR magnitudes are normalized; neither equations nor coordinates are weighted.
 *
 * For unit-infinity direction p and q=Ap, t=(p^T r)/(p^T q). The next direction is the
 * A-orthogonalization of the normalized new residual against p. This is the ordinary CG
 * three-term recurrence in exact arithmetic, without ever forming r^T r or its ratio.
 * The recursive residual is only a trigger: every successful return recomputes b-Ax.
 * Strict convergence requires the original scaled residual and componentwise error at1e-12.
 * A separate roundoffLimited outcome admits only the explicitly bounded representation
 * residual after a recursive1e-12 trigger and the unchanged componentwise check. The raw
 * residual is reported honestly. Otherwise restart within the SAME total iteration budget.
 * Poor conditioning/roundoff can still prevent convergence; failure returns no usable step.
 */
function* solvePrepared(
  budget: SparseWorkBudget,
  rows: SparseRows,
  rhs: Float64Array,
  undampedDiagonal: Float64Array,
  damping: number,
  requestedMaxIterations?: number,
): SparseWork<SparseLinearOutcome> {
  const n = rhs.length;
  const useDefaultBudget = requestedMaxIterations === undefined;
  const maxIterations = requestedMaxIterations === undefined ? 2 * n : requestedMaxIterations;
  const failure = (stop: SparseLinearOutcome['stop'], iterations: number, relativeResidual = Infinity): SparseLinearOutcome =>
    ({ step: null, stop, iterations, relativeResidual });
  if (!Number.isFinite(damping) || damping <= 0 || !Number.isSafeInteger(maxIterations)
    || maxIterations < 0 || maxIterations > 2 * n) {
    return failure('invalidInput', 0);
  }
  // Damping is fixed for this linear job; reuse the same square root in each residual check.
  const diagonalScale = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    if (++budget.used === budget.limit) yield;
    const diagonal = undampedDiagonal[i] + damping;
    if (!Number.isFinite(diagonal) || diagonal <= 0) return failure('breakdown', 0);
    diagonalScale[i] = Math.sqrt(diagonal);
  }
  const step = new Float64Array(n);
  const residual = new Float64Array(n);
  yield* visitScalarBlocks(budget, n, (begin, end) => {
    for (let i = begin; i < end; i += 1) residual[i] = rhs[i];
  });
  const rhsNorm = yield* scaledNorm(budget, rhs, diagonalScale);
  if (!Number.isFinite(rhsNorm)) return failure('breakdown', 0);
  if (rhsNorm === 0) return { step, stop: 'converged', iterations: 0, relativeResidual: 0 };
  const direction = new Float64Array(n);
  const product = new Float64Array(n);
  const trueProduct = new Float64Array(n);
  const productCorrection = new Float64Array(n);
  const absoluteProduct = new Float64Array(n);
  // (J J^T + lambda I)y = -f gives x = J^T y in the original Krylov subspace's
  // row space. The same primal operator still decides acceptance. Every failed
  // trial leaves the old zero-start CG solution, residual and iteration cap intact.
  if (useDefaultBudget && rows.dualWidth > 0) {
    const matrix = yield* assembleDualBand(budget, rows, damping);
    const dual = matrix === null ? null : yield* solveDualBand(budget, matrix, rows.residualValues, damping);
    const trial = dual === null ? null : yield* liftDualTrial(budget, rows, dual, n);
    if (trial !== null) {
      yield* multiply(budget, rows, damping, trial, trueProduct, productCorrection, absoluteProduct);
      yield* visitScalarBlocks(budget, n, (begin, end) => {
        for (let i = begin; i < end; i += 1) product[i] = rhs[i] - trueProduct[i];
      });
      const relativeResidual = (yield* scaledNorm(budget, product, diagonalScale)) / rhsNorm;
      if (Number.isFinite(relativeResidual) && relativeResidual <= SPARSE_LINEAR_RELATIVE_TOLERANCE
          && (yield* componentwiseConverged(budget, rhs, product, absoluteProduct))) {
        // One admitted direct solve is one linear step. Every scalar visit is still counted above.
        return { step: trial, stop: 'converged', iterations: 1, relativeResidual };
      }
    }
  }
  let residualScale = yield* maxMagnitude(budget, residual);
  yield* visitScalarBlocks(budget, n, (begin, end) => {
    for (let i = begin; i < end; i += 1) direction[i] = residual[i] / residualScale;
  });
  let relativeResidual = 1;
  let refining = false;

  const recomputeResidual = function* (): SparseWork<number> {
    yield* multiply(budget, rows, damping, step, trueProduct, productCorrection, absoluteProduct);
    yield* visitScalarBlocks(budget, n, (begin, end) => {
      for (let i = begin; i < end; i += 1) residual[i] = rhs[i] - trueProduct[i];
    });
    return (yield* scaledNorm(budget, residual, diagonalScale)) / rhsNorm;
  };

  for (let iteration = 1; iteration <= maxIterations; iteration += 1) {
    if (++budget.used === budget.limit) yield;
    yield* multiply(budget, rows, damping, direction, product, productCorrection);
    const productScale = yield* maxMagnitude(budget, product);
    if (!Number.isFinite(productScale) || productScale <= 0) return failure('breakdown', iteration - 1);
    const curvature = yield* normalizedDot(budget, direction, 1, product, productScale);
    const slope = yield* normalizedDot(budget, direction, 1, residual, residualScale);
    if (!Number.isFinite(curvature) || curvature <= 0 || !Number.isFinite(slope) || slope <= 0) {
      return failure('breakdown', iteration - 1);
    }
    const alpha = positiveRatio(residualScale, slope, productScale, curvature);
    if (!Number.isFinite(alpha) || alpha <= 0) return failure('breakdown', iteration - 1);
    for (let i = 0; i < n; i += 1) {
      if (++budget.used === budget.limit) yield;
      step[i] += alpha * direction[i];
      residual[i] -= alpha * product[i];
      if (!Number.isFinite(step[i]) || !Number.isFinite(residual[i])) return failure('breakdown', iteration);
    }
    relativeResidual = (yield* scaledNorm(budget, residual, diagonalScale)) / rhsNorm;
    const recursiveConverged = relativeResidual <= SPARSE_LINEAR_RELATIVE_TOLERANCE;
    // After a failed true-residual check, solve the correction until its
    // small components are also resolved. The last absolute product is only
    // a trigger; acceptance always recomputes it for the current step below.
    // Restarting on the global norm alone discards conjugacy every iteration
    // when a small tail has not yet met the componentwise accuracy target.
    const verify = (recursiveConverged && (!refining
      || (yield* componentwiseConverged(budget, rhs, residual, absoluteProduct))))
      || iteration === maxIterations;
    if (verify) {
      relativeResidual = yield* recomputeResidual();
      if (Number.isFinite(relativeResidual) && relativeResidual <= SPARSE_LINEAR_RELATIVE_TOLERANCE
        && (yield* componentwiseConverged(budget, rhs, residual, absoluteProduct))) {
        return { step, stop: 'converged', iterations: iteration, relativeResidual };
      }
      if (recursiveConverged && Number.isFinite(relativeResidual)
        && (yield* componentwiseConverged(budget, rhs, residual, absoluteProduct))) {
        const envelope = yield* representationEnvelope(budget, rows, damping, step);
        const representationBound = (yield* scaledNorm(budget, envelope, diagonalScale)) / rhsNorm;
        if (Number.isFinite(representationBound) && (yield* representationConverged(budget, residual, envelope, diagonalScale, rhsNorm))) {
          return { step, stop: 'roundoffLimited', iterations: iteration, relativeResidual, representationBound };
        }
      }
      refining = true;
    }
    if (!Number.isFinite(relativeResidual)) return failure('breakdown', iteration);
    residualScale = yield* maxMagnitude(budget, residual);
    if (!Number.isFinite(residualScale) || residualScale <= 0) return failure('breakdown', iteration);
    const beta = verify ? 0 : -(yield* normalizedDot(budget, residual, residualScale, product, productScale)) / curvature;
    if (!Number.isFinite(beta)) return failure('breakdown', iteration);
    yield* visitScalarBlocks(budget, n, (begin, end) => {
      for (let i = begin; i < end; i += 1) direction[i] = residual[i] / residualScale + beta * direction[i];
    });
    const directionScale = yield* maxMagnitude(budget, direction);
    if (!Number.isFinite(directionScale) || directionScale <= 0) return failure('breakdown', iteration);
    yield* visitScalarBlocks(budget, n, (begin, end) => {
      for (let i = begin; i < end; i += 1) direction[i] /= directionScale;
    });
  }
  return failure('maxIterations', maxIterations, relativeResidual);
}
