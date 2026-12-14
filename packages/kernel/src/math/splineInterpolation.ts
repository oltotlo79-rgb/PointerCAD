/** Pure double-precision B-spline arithmetic; no model, OCCT, Worker or runtime imports. */
export type SplineVector3 = readonly [number, number, number];
export interface SplineNumericData {
  readonly poles: readonly SplineVector3[];
  readonly knots: readonly number[];
  readonly multiplicities: readonly number[];
  readonly degree: number;
  readonly periodic: boolean;
}
const MAX_DEGREE = 3;
export const SPLINE_MIN_SPAN_MM = 1e-9;
const MIN_PIVOT = 1e-14;

// Keep these two comparisons aligned with magnitude.ts while this module has zero imports.
function belowMagnitude(value: number, bound: number): boolean {
  return -bound < value && value < bound;
}

function exceedsMagnitude(value: number, bound: number): boolean {
  return value > bound || value < -bound;
}

function distanceSplinePoint(a: SplineVector3, b: SplineVector3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

export function splineDegree(pointCount: number): number {
  return Math.min(pointCount - 1, MAX_DEGREE);
}

export function hasDuplicateSplinePoint(points: readonly SplineVector3[], closed: boolean): boolean {
  for (let index = 1; index < points.length; index += 1) {
    if (distanceSplinePoint(points[index], points[index - 1]) < SPLINE_MIN_SPAN_MM) {
      return true;
    }
  }
  if (closed && points.length > 0) {
    return distanceSplinePoint(points[0], points[points.length - 1]) < SPLINE_MIN_SPAN_MM;
  }
  return false;
}

interface BasisDirection {
  readonly parameter: number;
  readonly knots: readonly number[];
  readonly result: number[];
}

export function basisValues(span: number, parameter: number, degree: number, knots: readonly number[]): number[] {
  return basisSweep(span, parameter, degree, knots);
}

function basisSweep(span: number, parameter: number, degree: number, knots: readonly number[],
  direction?: BasisDirection): number[] {
  const values = new Array<number>(degree + 1).fill(0);
  const left = new Array<number>(degree + 1).fill(0);
  const right = new Array<number>(degree + 1).fill(0);
  values[0] = 1;
  for (let step = 1; step <= degree; step += 1) {
    left[step] = parameter - knots[span + 1 - step];
    right[step] = knots[span + step] - parameter;
    let saved = 0, savedDirection = 0;
    for (let index = 0; index < step; index += 1) {
      const denominator = right[index + 1] + left[step - index];
      const share = values[index] / denominator;
      if (direction !== undefined) {
        const dLeft = direction.parameter - direction.knots[span + 1 - (step - index)];
        const dRight = direction.knots[span + index + 1] - direction.parameter;
        const shareDirection = (direction.result[index] - share * (dLeft + dRight)) / denominator;
        direction.result[index] = savedDirection + dRight * share + right[index + 1] * shareDirection;
        savedDirection = dLeft * share + left[step - index] * shareDirection;
      }
      values[index] = saved + right[index + 1] * share;
      saved = left[step - index] * share;
    }
    values[step] = saved;
    if (direction !== undefined) direction.result[step] = savedDirection;
  }
  return values;
}

export function findSpan(
  knots: readonly number[],
  degree: number,
  lastPole: number,
  parameter: number,
): number {
  if (parameter >= knots[lastPole + 1]) {
    return lastPole;
  }
  if (parameter <= knots[degree]) {
    return degree;
  }
  let low = degree;
  let high = lastPole + 1;
  let middle = Math.floor((low + high) / 2);
  while (parameter < knots[middle] || parameter >= knots[middle + 1]) {
    if (parameter < knots[middle]) {
      high = middle;
    } else {
      low = middle;
    }
    middle = Math.floor((low + high) / 2);
  }
  return middle;
}

function solveLinearSystem(
  matrix: readonly (readonly number[])[],
  rows: readonly SplineVector3[],
): SplineVector3[] | null {
  const size = matrix.length;
  const width = size + 3;
  const work: number[][] = matrix.map((row, index) => [...row, ...rows[index]]);

  for (let column = 0; column < size; column += 1) {
    let pivot = column;
    for (let row = column + 1; row < size; row += 1) {
      if (exceedsMagnitude(work[row][column], Math.abs(work[pivot][column]))) {
        pivot = row;
      }
    }
    if (belowMagnitude(work[pivot][column], MIN_PIVOT)) {
      return null;
    }
    if (pivot !== column) {
      const swapped = work[pivot];
      work[pivot] = work[column];
      work[column] = swapped;
    }
    const head = work[column][column];
    for (let index = column; index < width; index += 1) {
      work[column][index] /= head;
    }
    for (let row = 0; row < size; row += 1) {
      if (row === column) {
        continue;
      }
      const factor = work[row][column];
      if (factor === 0) {
        continue;
      }
      for (let index = column; index < width; index += 1) {
        work[row][index] -= factor * work[column][index];
      }
    }
  }

  return work.map((row): SplineVector3 => [row[size], row[size + 1], row[size + 2]]);
}

function compressKnots(fullKnots: readonly number[]): {
  knots: number[];
  multiplicities: number[];
} {
  const knots: number[] = [];
  const multiplicities: number[] = [];
  for (const value of fullKnots) {
    const last = knots.length - 1;
    if (last >= 0 && belowMagnitude(knots[last] - value, 1e-12)) {
      multiplicities[last] += 1;
    } else {
      knots.push(value);
      multiplicities.push(1);
    }
  }
  return { knots, multiplicities };
}

function chordLengths(points: readonly SplineVector3[]): number[] {
  const lengths = [0];
  let total = 0;
  for (let index = 1; index < points.length; index += 1) {
    total += distanceSplinePoint(points[index], points[index - 1]);
    lengths.push(total);
  }
  return lengths;
}

function averagedOpenKnots(parameters: readonly number[], degree: number, upper: number): number[] {
  const count = parameters.length;
  const last = count - 1;
  const fullKnots = new Array<number>(count + degree + 1).fill(0);
  for (let index = last + 1; index < fullKnots.length; index += 1) {
    fullKnots[index] = upper;
  }
  for (let start = 1; start <= last - degree; start += 1) {
    let sum = 0;
    for (let index = start; index <= start + degree - 1; index += 1) {
      sum += parameters[index];
    }
    fullKnots[start + degree] = sum / degree;
  }

  return fullKnots;
}

function openSystem(points: readonly SplineVector3[], degree: number) {
  const count = points.length, last = count - 1;
  const chords = chordLengths(points), total = chords[last];
  const parameters = chords.map(value => value / total);
  parameters[last] = 1;
  const fullKnots = averagedOpenKnots(parameters, degree, 1);
  const matrix: number[][] = [];
  for (let row = 0; row < count; row += 1) {
    const coefficients = new Array<number>(count).fill(0);
    const span = findSpan(fullKnots, degree, last, parameters[row]);
    const values = basisValues(span, parameters[row], degree, fullKnots);
    for (let offset = 0; offset <= degree; offset += 1) {
      coefficients[span - degree + offset] = values[offset];
    }
    matrix.push(coefficients);
  }

  return { matrix, parameters, fullKnots, total };
}

export function interpolateOpen(points: readonly SplineVector3[], degree: number): SplineNumericData | null {
  const { matrix, fullKnots } = openSystem(points, degree);
  const poles = solveLinearSystem(matrix, points);
  if (poles === null) return null;
  const { knots, multiplicities } = compressKnots(fullKnots);
  return { poles, knots, multiplicities, degree, periodic: false };
}

type Pair = readonly [number, number];

function coefficientDirection(span: number, parameter: number, degree: number, knots: readonly number[],
  moveParameter: number, moveKnots: readonly number[]): number[] {
  const result = [0];
  basisSweep(span, parameter, degree, knots, { parameter: moveParameter, knots: moveKnots, result });
  return result;
}

function endpointCoefficients(a: number, b: number, degree: number, da = 0, db = 0) {
  const u = degree / a, v = degree / b, w = (degree - 1) / a;
  const du = -u * da / a, dv = -v * db / b, dw = -w * da / a;
  const first = [-u, u, 0], second = [w * u, -w * (u + v), w * v];
  return { first, second, dFirst: [-du, du, 0],
    dSecond: [dw * u + w * du, -dw * (u + v) - w * (du + dv), dw * v + w * dv] };
}

function endpointIndices(count: number, degree: number, end: boolean) {
  return end
    ? { poles: [count - 1, count - 2, count - 3], span: count - 1, next: count - 2 }
    : { poles: [0, 1, 2], span: degree + 1, next: degree + 2 };
}

function parameterDirection(points: readonly SplineVector3[], system: ReturnType<typeof openSystem>,
  changed: number, axis: 0 | 1): number[] {
  const lengths = [0];
  let delta = 0;
  for (let index = 1; index < points.length; index += 1) {
    if (index === changed || index - 1 === changed) {
      const right = points[index], left = points[index - 1];
      const chord = distanceSplinePoint(right, left);
      delta += (index === changed ? 1 : -1) * (right[axis] - left[axis]) / chord;
    }
    lengths.push(delta);
  }
  const totalDirection = delta;
  return lengths.map((value, index) => (value - system.parameters[index] * totalDirection) / system.total);
}

function dotPoles(poles: readonly SplineVector3[], indices: readonly number[], weights: readonly number[]): Pair {
  return indices.reduce<Pair>((sum, pole, step) =>
    [sum[0] + weights[step] * poles[pole][0], sum[1] + weights[step] * poles[pole][1]], [0, 0]);
}

/** Planar endpoint jet and exact derivatives of chord-length interpolation w.r.t. all source coordinates.
 * For A P = Q, dP = A^-1(dQ - dA P). Two adjoint solves avoid refactoring A for each coordinate.
 */
export function openInterpolatedEndpoint(points: readonly SplineVector3[], degree: number, end: boolean) {
  if (points.length < 3 || degree < 2 || !points.every(point => point.every(Number.isFinite)) || hasDuplicateSplinePoint(points, false)) return null;
  const system = openSystem(points, degree);
  const { matrix, parameters, fullKnots } = system;
  const count = points.length;
  const origin = points[0];
  const centered = points.map((point): SplineVector3 => [point[0] - origin[0], point[1] - origin[1], 0]);
  const poles = solveLinearSystem(matrix, centered);
  if (poles === null || poles.some(pole => !pole.every(Number.isFinite))) return null;
  // The value path compresses knots. A collapsed interior interval has no stable derivative in this model.
  const compressed = compressKnots(fullKnots);
  if (compressed.multiplicities.slice(1, -1).some(multiplicity => multiplicity !== 1)
    || compressed.multiplicities[0] !== degree + 1 || compressed.multiplicities.at(-1) !== degree + 1) return null;
  const indices = endpointIndices(count, degree, end);
  const width = (knot: number): number => end ? 1 - knot : knot;
  const a = width(fullKnots[indices.span]), b = width(fullKnots[indices.next]);
  const coefficients = endpointCoefficients(a, b, degree);
  const last = count - 1;
  const spans = parameters.map(parameter => findSpan(fullKnots, degree, last, parameter));
  const reversed = matrix.map((_, column) => matrix.map(row => row[column]));
  const endpointRight = points.map((_, index): SplineVector3 => {
    const local = indices.poles.indexOf(index);
    return [coefficients.first[local] ?? 0, coefficients.second[local] ?? 0, 0];
  });
  const adjoint = solveLinearSystem(reversed, endpointRight);
  if (adjoint === null) return null;
  const argument = { system, indices, a, b, end, degree, poles, spans, adjoint };
  const jacobian = points.map((_, index) => ([0, 1] as const).map(axis =>
    endpointCoordinateDirection(points, index, axis, argument)));
  const first = dotPoles(poles, indices.poles, coefficients.first), second = dotPoles(poles, indices.poles, coefficients.second);
  return [...first, ...second, ...jacobian.flatMap(pair => pair.flatMap(value => [...value.first, ...value.second]))]
    .every(Number.isFinite) ? { first, second, jacobian } : null;
}

interface EndpointDirectionInput {
  readonly system: ReturnType<typeof openSystem>;
  readonly indices: ReturnType<typeof endpointIndices>;
  readonly a: number;
  readonly b: number;
  readonly end: boolean;
  readonly degree: number;
  readonly poles: readonly SplineVector3[];
  readonly spans: readonly number[];
  readonly adjoint: readonly SplineVector3[];
}

function endpointCoordinateDirection(points: readonly SplineVector3[], changed: number, axis: 0 | 1,
  input: EndpointDirectionInput): { readonly first: Pair; readonly second: Pair } {
  const { system, indices, a, b, end, degree, poles, spans, adjoint } = input;
  const { parameters, fullKnots } = system;
  const dParameters = parameterDirection(points, system, changed, axis);
  const dKnots = averagedOpenKnots(dParameters, degree, 0);
  const orientation = end ? -1 : 1;
  const { dFirst, dSecond } = endpointCoefficients(a, b, degree,
    orientation * dKnots[indices.span], orientation * dKnots[indices.next]);
  const first: [number, number] = [...dotPoles(poles, indices.poles, dFirst)];
  const second: [number, number] = [...dotPoles(poles, indices.poles, dSecond)];
  for (const [row, span] of spans.entries()) {
    const move = coefficientDirection(span, parameters[row], degree, fullKnots, dParameters[row], dKnots);
    const active = move.map((_, index) => span - degree + index);
    const dAP = dotPoles(poles, active, move);
    const direct = (row === changed ? 1 : 0) - (changed === 0 ? 1 : 0);
    for (const coordinate of [0, 1] as const) {
      const rhs = (axis === coordinate ? direct : 0) - dAP[coordinate];
      first[coordinate] += adjoint[row][0] * rhs;
      second[coordinate] += adjoint[row][1] * rhs;
    }
  }
  return { first, second };
}

export function interpolateClosed(points: readonly SplineVector3[], degree: number): SplineNumericData | null {
  const count = points.length;
  const chords = chordLengths(points);
  const period = chords[count - 1] + distanceSplinePoint(points[0], points[count - 1]);
  // 1 周ぶんの節点(先頭 0 から、1 周して period まで)。
  const knots = [...chords, period];

  const fullKnots = periodicFullKnots(knots, count, degree, period);

  const matrix: number[][] = [];
  for (let row = 0; row < count; row += 1) {
    const coefficients = new Array<number>(count).fill(0);
    const span = degree + row;
    const values = basisValues(span, knots[row], degree, fullKnots);
    for (let offset = 0; offset <= degree; offset += 1) {
      const pole = (((span - degree + offset) % count) + count) % count;
      coefficients[pole] += values[offset];
    }
    matrix.push(coefficients);
  }

  const poles = solveLinearSystem(matrix, points);
  if (poles === null) {
    return null;
  }
  return {
    poles,
    knots,
    multiplicities: knots.map(() => 1),
    degree,
    periodic: true,
  };
}

export function controlPointData(
  points: readonly SplineVector3[],
  degree: number,
  closed: boolean,
): SplineNumericData {
  const count = points.length;
  if (closed) {
    // 周期曲線は「節点の重なりがすべて 1、節点の数 = 極の数 + 1」。
    const knots: number[] = [];
    for (let index = 0; index <= count; index += 1) {
      knots.push(index);
    }
    return {
      poles: [...points],
      knots,
      multiplicities: knots.map(() => 1),
      degree,
      periodic: true,
    };
  }
  // 端を固定する曲線は「両端の重なりが 次数 + 1、内側は 1、重なりの合計 = 極の数 + 次数 + 1」。
  const interior = count - degree - 1;
  const knots: number[] = [];
  const multiplicities: number[] = [];
  for (let index = 0; index <= interior + 1; index += 1) {
    knots.push(index);
    multiplicities.push(index === 0 || index === interior + 1 ? degree + 1 : 1);
  }
  return { poles: [...points], knots, multiplicities, degree, periodic: false };
}

function periodicFullKnots(
  knots: readonly number[],
  count: number,
  degree: number,
  period: number,
): number[] {
  const fullKnots = new Array<number>(count + 1 + 2 * degree).fill(0);
  for (let index = 0; index <= count; index += 1) {
    fullKnots[index + degree] = knots[index];
  }
  for (let step = 1; step <= degree; step += 1) {
    fullKnots[degree - step] = knots[count - step] - period;
    fullKnots[count + degree + step] = knots[step] + period;
  }
  return fullKnots;
}

export function expandKnots(data: SplineNumericData): number[] {
  const count = data.poles.length;
  if (data.periodic) {
    const period = data.knots[data.knots.length - 1] - data.knots[0];
    return periodicFullKnots(data.knots, count, data.degree, period);
  }
  const fullKnots: number[] = [];
  for (let index = 0; index < data.knots.length; index += 1) {
    for (let repeat = 0; repeat < data.multiplicities[index]; repeat += 1) {
      fullKnots.push(data.knots[index]);
    }
  }
  return fullKnots;
}

/** Construct the already-validated explicit C1 cubic; each adapter owns its refusal semantics. */
export function explicitCubicData(points: readonly SplineVector3[], knots: readonly number[]): SplineNumericData {
  return { poles: [...points], knots: [...knots],
    multiplicities: knots.map((_, index) => (index === 0 || index === knots.length - 1 ? 4 : 2)),
    degree: 3, periodic: false };
}
