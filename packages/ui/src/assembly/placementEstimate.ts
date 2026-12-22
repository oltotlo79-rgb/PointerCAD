/**
 * 初めて置く部品の仮の姿の、見積もりの外形の箱(R-06)。置く物と同じ形の部品が今の組立の表示に無い時に、置く時と同じ選び方の部品の元を
 * 表示と同じ組み方(buildStandardPartFromSource)で文書にし、解決した段(resolvePart。形の計算 kernel は呼ばない)ごとに部品の座標の
 * 外接箱を見積もる。
 * - 押し出し: 断面の線の範囲と、それを向き × 長さだけ動かした範囲(内へ絞る傾きはこの中に入る。薄板の壁が外へ付く時はその分だけ広げる)。
 * - スイープ: 経路の範囲を、断面の、経路の始点から最も遠い距離だけ広げる(終わりの倍率が 1 を超える時はその倍)。
 * - 円柱・円錐・トーラス・ばね・回転: 軸のまわりの円柱の外接箱。球と、軸が Z の向きの箱はそのままの箱(軸が Z でない箱は軸のまわりの円柱)。
 * - 和: 2 つの箱を囲む。差・共通・穴・ねじ穴・外ねじ・丸め・面取り: 対象の箱のまま(材料を足さない)。
 * - 曲線: 線は両端、円弧・楕円は両端と極みの点、スプラインは極(制御点。曲線は極の凸包に入る)で囲む。
 * 画面に出るボディ(段の visible)の箱を全部囲んで返す。ほかの種類の段・外へ広がる傾きの押し出し・終端が次の面までや対象を貫く押し出し・
 * 案内の線つきのスイープ・閉じた制御点のスプラインで始まる経路のスイープ・解けないスプライン・立体の頂点を基準にした基本形状・並べた工具の和に
 * 頼るボディが 1 つでも出る時、解決に失敗が在る時、部品を組めない時は null(仮の姿は向きの印だけ)。見積もりは形の網の外接箱と同じか、
 * 少し大きい(円柱の外接箱・スプラインの極の箱で囲む所がある)。
 * 点の多い曲線(関数の曲線の極は 20 万まで)が来ても止まらないよう、点の並びは引数へ広げずに 1 つずつ見る。
 */
import {
  addVec3, arcPointAt, buildStandardPartFromSource, crossVec3, curveStart, distanceVec3, dotVec3, ellipsePointAt, resolvePart,
  scaleVec3, splineCurveData, subVec3, type PartBox, type PartDocument, type ResolvedCurve, type SolidStepPlan, type StandardPartSource, type Vec3,
} from '@pointercad/model';

type Axis = 0 | 1 | 2;
type StepPlan<K extends SolidStepPlan['kind']> = Extract<SolidStepPlan, { readonly kind: K }>;
/** 段の鍵ごとの見積もりの箱(見積もれない段は null)。 */
type StepBoxes = ReadonlyMap<string, PartBox | null>;

/** 曲線から遠さを測る点と、その点のまわりの余り(円弧・楕円は中心と半径、ほかは曲線を囲む点と 0)。 */
interface CurveSpread {
  readonly points: readonly Vec3[];
  readonly slack: number;
}

const TURN = 2 * Math.PI;
const AXES: readonly Axis[] = [0, 1, 2];

function perAxis(value: (axis: Axis) => number): Vec3 {
  return [value(0), value(1), value(2)];
}

/** 点の並びを囲む箱(点が無ければ null)。 */
function boxOfPoints(points: readonly Vec3[]): PartBox | null {
  if (points.length === 0) return null;
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const point of points) {
    for (const axis of AXES) {
      min[axis] = Math.min(min[axis], point[axis]);
      max[axis] = Math.max(max[axis], point[axis]);
    }
  }
  return { min, max };
}

function grown(box: PartBox, reach: Vec3): PartBox {
  return { min: subVec3(box.min, reach), max: addVec3(box.max, reach) };
}

function grownBy(box: PartBox, length: number): PartBox {
  return grown(box, [length, length, length]);
}

/** 箱の並びを囲む箱(1 つでも見積もれない箱が在る・箱が無い時は null)。 */
function unionOf(boxes: readonly (PartBox | null)[]): PartBox | null {
  const corners: Vec3[] = [];
  for (const box of boxes) {
    if (box === null) return null;
    corners.push(box.min, box.max);
  }
  return boxOfPoints(corners);
}

/** 点 base から向き axis(長さ 1)へ from〜to の線分を軸にした、半径 radius の円柱の外接箱。 */
function cylinderBox(base: Vec3, axis: Vec3, from: number, to: number, radius: number): PartBox | null {
  const ends = boxOfPoints([addVec3(base, scaleVec3(axis, from)), addVec3(base, scaleVec3(axis, to))]);
  return ends === null ? null : grown(ends, perAxis((index) => radius * Math.sqrt(Math.max(0, 1 - axis[index] * axis[index]))));
}

/** 弧(start から正の向きに span だけ)の中に入る角か。 */
function withinArc(angle: number, start: number, span: number): boolean {
  return (((angle - start) % TURN) + TURN) % TURN <= span;
}

/** 弧 P(θ) = 中心 + cosθ·u + sinθ·v の両端と、弧の中に入る各軸の極みの点(円弧・楕円の外接箱はこの点で決まる)。 */
function conicPoints(at: (angle: number) => Vec3, u: Vec3, v: Vec3, start: number, end: number): readonly Vec3[] {
  const span = end > start ? end - start : end - start + TURN;
  const extremes = AXES.flatMap((axis) => {
    const angle = Math.atan2(v[axis], u[axis]);
    return [angle, angle + Math.PI];
  });
  return [at(start), at(end), ...extremes.filter((angle) => withinArc(angle, start, span)).map(at)];
}

/**
 * 曲線を囲む点(線は両端、円弧・楕円は両端と極み、スプラインは極)。スプラインは、本物の曲線と同じ極・節点の重みの無い B スプラインで、
 * 各点は極の重み付きの平均(重みは負でなく和が 1)なので、極の凸包に入る。解けないスプライン(本物の曲線も作れない)は null。
 */
function curvePoints(curve: ResolvedCurve): readonly Vec3[] | null {
  switch (curve.kind) {
    case 'segment':
      return [curve.from, curve.to];
    case 'arc':
      return conicPoints((angle) => arcPointAt(curve, angle), scaleVec3(curve.xAxis, curve.radius),
        scaleVec3(crossVec3(curve.normal, curve.xAxis), curve.radius), curve.startAngle, curve.endAngle);
    case 'ellipse':
      return conicPoints((angle) => ellipsePointAt(curve, angle), scaleVec3(curve.majorAxis, curve.majorRadius),
        scaleVec3(crossVec3(curve.normal, curve.majorAxis), curve.minorRadius), curve.startAngle, curve.endAngle);
    case 'spline':
      return splineCurveData(curve)?.poles ?? null;
  }
}

/** 曲線の並びを囲む点(1 本でも囲めない曲線が在れば null)。 */
function pointsOf(curves: readonly ResolvedCurve[]): readonly Vec3[] | null {
  const points: Vec3[] = [];
  for (const curve of curves) {
    const own = curvePoints(curve);
    if (own === null) return null;
    for (const point of own) points.push(point);
  }
  return points;
}

/**
 * 遠さを測る点と余り。点からの距離・軸からの距離は凸なので、凸包の上の最も遠い所は囲む点の 1 つ(線の両端・スプラインの極)。
 * 囲めない曲線は null。
 */
function curveSpread(curve: ResolvedCurve): CurveSpread | null {
  if (curve.kind === 'arc') return { points: [curve.center], slack: curve.radius };
  if (curve.kind === 'ellipse') return { points: [curve.center], slack: curve.majorRadius };
  const points = curvePoints(curve);
  return points === null ? null : { points, slack: 0 };
}

/** 曲線の並びの上の点が点 from から離れる距離の上限(1 本でも遠さを決められない曲線が在れば null)。 */
function farthest(from: Vec3, curves: readonly ResolvedCurve[]): number | null {
  let reach = 0;
  for (const curve of curves) {
    const spread = curveSpread(curve);
    if (spread === null) return null;
    for (const point of spread.points) reach = Math.max(reach, distanceVec3(from, point) + spread.slack);
  }
  return reach;
}

/**
 * 押し出し: 断面と、向き × 長さで動かした断面の範囲(内へ絞る傾きは、この角柱の中に入る)。外へ広がる傾きは平らな面を倒すので、内角 θ の角が
 * 長さ × tan / sin(θ/2) だけ外へ動き(鋭い角ほど遠い)、一様に広げても囲めるとは言えないので見積もらない。傾けは角が 0 より大きい時だけ掛かる。
 */
function extrudeBox(plan: StepPlan<'extrude'>): PartBox | null {
  if (plan.end?.kind === 'toNext' || plan.end?.kind === 'throughTarget') return null;
  if (plan.taperOutward === true && (plan.taperAngle ?? 0) > 0) return null;
  const points = pointsOf(plan.profile);
  if (points === null) return null;
  const shift = scaleVec3(plan.direction, plan.distance);
  const swept = boxOfPoints([...points, ...points.map((point) => addVec3(point, shift))]);
  const thin = plan.thin ?? null;
  const wall = thin === null || thin.side === 'inner' ? 0 : thin.thickness;
  return swept === null ? null : grownBy(swept, wall);
}

/** 回転: 断面の、軸の上の位置の範囲と軸から最も遠い距離の円柱(回す角が一回りより小さくても、この円柱に入る)。 */
function revolveBox(plan: StepPlan<'revolve'>): PartBox | null {
  let low = Infinity, high = -Infinity, radius = 0;
  for (const curve of plan.profile) {
    const spread = curveSpread(curve);
    if (spread === null) return null;
    for (const point of spread.points) {
      const offset = subVec3(point, plan.axisOrigin), position = dotVec3(offset, plan.axisDirection);
      low = Math.min(low, position - spread.slack);
      high = Math.max(high, position + spread.slack);
      radius = Math.max(radius, distanceVec3(offset, scaleVec3(plan.axisDirection, position)) + spread.slack);
    }
  }
  if (low > high) return null;
  return cylinderBox(plan.axisOrigin, plan.axisDirection, low, high, radius);
}

/**
 * 経路の始点(断面はこの点に対して形を保って動く)。閉じた制御点のスプラインは周期の曲線で、点の並びの最初の点(curveStart が返す点)を
 * 通るとは限らないので、始点を決めない。
 */
function pathStart(curve: ResolvedCurve): Vec3 | null {
  return curve.kind === 'spline' && curve.mode === 'control' && curve.closed ? null : curveStart(curve);
}

/** スイープ: 断面は経路に沿って形を保ったまま動くので、経路の始点からの断面の遠さだけ経路の範囲を広げれば囲める。 */
function sweepBox(plan: StepPlan<'sweep'>): PartBox | null {
  if (plan.guide !== undefined || plan.path.length === 0 || plan.profile.length === 0) return null;
  const pathPoints = pointsOf(plan.path), start = pathStart(plan.path[0]);
  const path = pathPoints === null ? null : boxOfPoints(pathPoints);
  const reach = start === null ? null : farthest(start, plan.profile);
  return path === null || reach === null ? null : grownBy(path, reach * Math.max(1, plan.endScale ?? 1));
}

/** 基本形状: 球・箱・トーラスの基準点は中心、円柱・円錐は底面の中心。軸が Z の向きの箱は辺が世界の X・Y・Z に沿う(生成の部品も同じ前提)。 */
function primitiveBox(plan: StepPlan<'primitive'>): PartBox | null {
  if (plan.originQuery !== null) return null;
  const { origin, axis, shape } = plan;
  const point: PartBox = { min: origin, max: origin };
  switch (shape.kind) {
    case 'sphere':
      return grownBy(point, shape.radius);
    case 'box':
      return axis[0] === 0 && axis[1] === 0 ? grown(point, [shape.sizeX / 2, shape.sizeY / 2, shape.sizeZ / 2])
        : cylinderBox(origin, axis, -shape.sizeZ / 2, shape.sizeZ / 2, Math.hypot(shape.sizeX, shape.sizeY) / 2);
    case 'cylinder':
      return cylinderBox(origin, axis, 0, shape.height, shape.radius);
    case 'cone':
      return cylinderBox(origin, axis, 0, shape.height, Math.max(shape.bottomRadius, shape.topRadius));
    case 'torus':
      return cylinderBox(origin, axis, -shape.minorRadius, shape.minorRadius, shape.majorRadius + shape.minorRadius);
  }
}

function booleanBox(plan: StepPlan<'boolean'>, boxes: StepBoxes): PartBox | null {
  const target = boxes.get(plan.targetKey) ?? null;
  if (plan.operation !== 'union') return target;
  // 曲線に沿った配列は transforms が空で、写しの位置は形の計算で決まる。
  if ((plan.transforms?.length ?? 0) > 0 || plan.curvePattern !== undefined || plan.patternTool !== undefined) return null;
  return unionOf([target, boxes.get(plan.toolKey) ?? null]);
}

function stepBox(plan: SolidStepPlan, boxes: StepBoxes): PartBox | null {
  switch (plan.kind) {
    case 'raisedExpandedMetal': {
      const { longMm, shortMm, strandWidth, strandThickness, tiltDegrees } = plan.recipe;
      const alpha = tiltDegrees * Math.PI / 180;
      const halfDepth = strandWidth * Math.cos(alpha) + strandThickness / 2 * Math.sin(alpha);
      return { min: [0, 0, -halfDepth], max: [longMm, shortMm, halfDepth] };
    }
    case 'extrude':
      return extrudeBox(plan);
    case 'revolve':
      return revolveBox(plan);
    case 'sweep':
      return sweepBox(plan);
    case 'primitive':
      return primitiveBox(plan);
    case 'spring':
      return cylinderBox(plan.origin, plan.direction, -plan.wireDiameter / 2, plan.pitch * plan.turns + plan.wireDiameter / 2,
        (plan.coilDiameter + plan.wireDiameter) / 2);
    case 'boolean':
      return booleanBox(plan, boxes);
    case 'hole':
    case 'thread':
    case 'threadShaft':
    case 'fillet':
    case 'chamfer':
      return boxes.get(plan.targetKey) ?? null;
    default:
      return null;
  }
}

/**
 * 形の誤り(StandardPartGeometryError)で組めない時の知らせ口。見積もりでは利用者へ知らせず null にする(model は診断の console.error を
 * 出す。見積もりは置く物ごとに 1 回)。表に無い呼びなどは例外でなく null が返り、形の誤りでない例外は model が投げ直す。
 */
const quietFailure = (): undefined => undefined;

/** 部品の元から、部品の座標の外接箱を見積もる(見積もれない時は null)。 */
export function estimatedPartBox(source: StandardPartSource): PartBox | null {
  const document = buildStandardPartFromSource(source, quietFailure);
  return document === null ? null : estimatedDocumentBox(document);
}

export function estimatedDocumentBox(document: PartDocument): PartBox | null {
  const resolved = resolvePart(document);
  if (resolved.errors.length > 0 || resolved.meshBodies.length > 0) return null;
  const boxes = new Map<string, PartBox | null>();
  const shown: (PartBox | null)[] = [];
  for (const step of resolved.steps) {
    const box = stepBox(step.plan, boxes);
    boxes.set(step.key, box);
    if (step.visible) shown.push(box);
  }
  const whole = unionOf(shown);
  // 点の無い曲線などで数が決まらない時も見積もらない。
  return whole !== null && [...whole.min, ...whole.max].every(Number.isFinite) ? whole : null;
}
