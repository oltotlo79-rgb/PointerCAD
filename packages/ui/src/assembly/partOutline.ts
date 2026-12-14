/**
 * 規格部品の選ぶ窓の寸法の図(K-07c)の線図。私たちの形の台本が作った部品文書の、最初の押し出しの面のスケッチ(作図面の線と弧)を、
 * 窓の枠に収めた SVG の path と、外形の幅・高さの寸法線にする(資料の図は使わない。統括の決定 2026-11-18 の D2)。
 * 対応する押し出し・回転・ロフトを台本から読み、円錐頭つき軸も全操作が確認できる場合だけ描く。
 * 読み取れない形は寸法表のみを出す。
 * 縮尺は枠に合わせる(実寸ではない)。座標は px で作り、y は下向きへ直す。
 */
import {
  arcPointAt, curveEnd, curveStart, DEFAULT_WORK_PLANE_ID, distanceVec3, isFullCircle, resolveSketch,
  withinMagnitude, type PartDocument, type ResolvedArc, type ResolvedCurve, type Vec3,
} from '@pointercad/model';

/** 図の枠(px)。外形はこの中に収まる一番大きい縮尺(縦横同じ)で描く。 */
const FIGURE_BOX = { width: 220, height: 140 } as const;
/** 枠の外の余白(px)。下は幅の寸法線と数、右は高さの寸法線と数の分。 */
const MARGIN = { left: 8, top: 8, right: 64, bottom: 30 } as const;
/** 寸法線を外形から離す量と、端の短い線の長さ(px)。 */
const DIMENSION_GAP = 12;
const TICK = 4;
/** 覚えておく線図の数(窓で行を選び直す間だけ使う)。 */
const CACHE_SIZE = 8;
const QUARTER_TURN = Math.PI / 2;

type Loop = readonly ResolvedCurve[];

interface Bounds {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

/** 寸法線 1 本: 線の path(延長の線と端を含む)、数の位置、数(mm)。 */
interface DimensionLine {
  readonly path: string;
  readonly textX: number;
  readonly textY: number;
  readonly valueMm: number;
}

interface PartOutline {
  /** SVG の幅と高さ(px)。 */
  readonly viewWidth: number;
  readonly viewHeight: number;
  /** 輪 1 つにつき 1 本の path の d(外周と穴)。 */
  readonly paths: readonly string[];
  readonly widthLine: DimensionLine;
  readonly heightLine: DimensionLine;
}

/** ロフトの最初の断面の輪(断面の線が xy の作図面の線だけで閉じている時)。描けない時は null。 */
function loftFirstSection(document: PartDocument): Loop | null {
  const [solid] = document.solids;
  if (solid?.kind !== 'loft' || document.solids.length !== 1) return null;
  const [section] = solid.sections;
  if (section?.kind !== 'sketchCurves') return null;
  const source = document.sketches.find(sketch => sketch.id === section.ref.sketchId);
  if (source === undefined) return null;
  const order = new Map(section.ref.curveIds.map((id, index) => [id, index]));
  const features = source.features.filter(feature => order.has(feature.id))
    .sort((left, right) => (order.get(left.id) ?? Infinity) - (order.get(right.id) ?? Infinity));
  if (features.length < 3 || features.length !== order.size
    || features.some(feature => feature.kind !== 'line' || feature.planeId !== DEFAULT_WORK_PLANE_ID)) return null;
  const resolved = resolveSketch({ ...source, features });
  if (resolved.errors.length > 0 || resolved.segments.length !== features.length) return null;
  const loop = resolved.segments;
  const baseZ = loop[0].from[2];
  const tolerance = 1e-6;
  const closed = loop.every((segment, index) => withinMagnitude(segment.from[2] - baseZ, tolerance)
    && withinMagnitude(distanceVec3(segment.to, loop[(index + 1) % loop.length].from), tolerance));
  return closed ? loop : null;
}

function centeredCylinder(feature: PartDocument['solids'][number]) {
  if (feature.suppressed || feature.kind !== 'primitive' || feature.shape.kind !== 'cylinder'
    || feature.axis.kind !== 'world' || feature.axis.axis !== 'z' || feature.origin.kind !== 'coordinate'
    || feature.origin.value.mode !== 'absolute') return null;
  const { x, y, z } = feature.origin.value;
  const radius = feature.shape.radius.value, length = feature.shape.height.value;
  return x.value === 0 && y.value === 0 && [z.value, radius, length, z.value + length].every(Number.isFinite)
    && radius > 0 && length > 0 ? { radius, length, start: z.value, end: z.value + length } : null;
}

/** Side profile of the exact union of a cone head and a cylindrical shank. */
function countersunkUnionLoop(document: PartDocument): Loop | null {
  if (document.solids.length !== 3) return null;
  const [head, shaft, joined] = document.solids;
  if (head?.kind !== 'primitive' || head.suppressed || head.shape.kind !== 'cone'
    || head.axis.kind !== 'world' || head.axis.axis !== 'z' || head.origin.kind !== 'coordinate'
    || head.origin.value.mode !== 'absolute' || joined?.kind !== 'boolean'
    || joined.operation !== 'union' || joined.suppressed || joined.targetFeatureId !== head.id
    || shaft === undefined || joined.toolFeatureId !== shaft.id) return null;
  const cylinder = centeredCylinder(shaft);
  const { x, y, z } = head.origin.value;
  const bottom = head.shape.bottomRadius.value, top = head.shape.topRadius.value, height = head.shape.height.value;
  if (cylinder === null || x.value !== 0 || y.value !== 0 || z.value !== 0
    || ![bottom, top, height].every(Number.isFinite) || height <= 0 || top <= 0 || bottom <= top
    || !withinMagnitude(cylinder.start - height, 1e-7) || cylinder.radius !== top) return null;
  const points: readonly Vec3[] = [[-bottom, 0, 0], [bottom, 0, 0], [top, height, 0],
    [top, cylinder.end, 0], [-top, cylinder.end, 0], [-top, height, 0]];
  return points.map((from, index) => ({ kind: 'segment', featureId: String(index), from, to: points[(index + 1) % points.length] }));
}

function primitiveProfileLoops(document: PartDocument): readonly Loop[] | null {
  const side = countersunkUnionLoop(document);
  return side === null ? null : [side];
}

function obscuredKeywayCut(document: PartDocument): boolean {
  if (document.solids.length !== 4) return false;
  const [blank, cutter, moved, cut] = document.solids;
  if (blank?.kind !== 'revolve' || blank.suppressed || cutter?.kind !== 'extrude' || cutter.suppressed
    || moved?.kind !== 'transform' || moved.suppressed || moved.targetFeatureId !== cutter.id
    || moved.rotationAxis !== null || moved.rotationAngle.value !== 0 || moved.translation[0].value !== 0
    || moved.translation[1].value !== 0 || !Number.isFinite(moved.translation[2].value)
    || cut?.kind !== 'boolean' || cut.suppressed || cut.operation !== 'subtract'
    || cut.targetFeatureId !== blank.id || cut.toolFeatureId !== moved.id) return false;
  const sketch = document.sketches.find(candidate => candidate.id === cutter.profile.sketchId);
  if (sketch === undefined || sketch.features.some(feature => feature.planeId !== DEFAULT_WORK_PLANE_ID)) return false;
  const resolved = resolveSketch(sketch);
  const face = resolved.faces.find(candidate => candidate.featureId === cutter.profile.faceFeatureId);
  if (resolved.errors.length > 0 || face === undefined || face.curves.length === 0
    || face.curves.some(curve => curve.kind !== 'segment' && curve.kind !== 'arc')) return false;
  // The side view looks from -X. A cutter entirely on +X leaves the visible silhouette and far-side hidden edge unchanged.
  return loopBounds([face.curves]).minX > 0;
}

function solidMeridianLoop(curves: readonly ResolvedCurve[]): Loop | null {
  const axis: number[] = [];
  for (const [index, curve] of curves.entries()) {
    if (curve.kind !== 'segment' || curve.from[0] < 0 || curve.to[0] < 0) return null;
    if (curve.from[0] === 0 && curve.to[0] === 0) axis.push(index);
  }
  if (axis.length !== 1) return null;
  const ordered = [...curves.slice(axis[0] + 1), ...curves.slice(0, axis[0])];
  const mirror = (point: Vec3, side: number): Vec3 => [side * point[0], point[2], 0];
  const side: ResolvedCurve[] = [], reflected: ResolvedCurve[] = [];
  for (const curve of ordered) {
    if (curve.kind !== 'segment') return null;
    side.push({ ...curve, from: mirror(curve.from, 1), to: mirror(curve.to, 1) });
    reflected.push({ ...curve, from: mirror(curve.to, -1), to: mirror(curve.from, -1) });
  }
  const result = [...side, ...reflected.reverse()];
  return result.length > 0 && result.every((curve, index) =>
    withinMagnitude(distanceVec3(curveEnd(curve), curveStart(result[(index + 1) % result.length])), 1e-7)) ? result : null;
}

/** 最初の押し出しの面のスケッチを解いた輪(外周と穴)。描けない時は null。 */
function profileLoops(document: PartDocument): readonly Loop[] | null {
  const first = document.solids[0];
  if (first?.kind === 'primitive') return primitiveProfileLoops(document);
  if (first?.kind === 'loft') {
    const section = loftFirstSection(document);
    return section === null ? null : [section];
  }
  if (first?.kind === 'revolve' && !first.suppressed && (document.solids.length === 1 || obscuredKeywayCut(document))
    && first.axis.kind === 'world' && first.axis.axis === 'z' && first.angle.value === 360) {
    const sketch = document.sketches.find((candidate) => candidate.id === first.profile.sketchId);
    if (sketch === undefined || sketch.features.some((feature) => feature.planeId !== 'xz')) return null;
    const resolved = resolveSketch(sketch);
    const face = resolved.faces.find((candidate) => candidate.featureId === first.profile.faceFeatureId);
    if (resolved.errors.length > 0 || face === undefined || (face.holes?.length ?? 0) !== 0) return null;
    const meridian = solidMeridianLoop(face.curves);
    if (meridian !== null) return [meridian];
    const loops: ResolvedCurve[][] = [[], []];
    const sectionPoint = (point: Vec3, direction: number): Vec3 => [direction * point[0], point[2], 0];
    for (const curve of face.curves) {
      if (curve.kind !== 'segment' || curve.from[0] <= 0 || curve.to[0] <= 0) return null;
      loops[0]?.push({ ...curve, from: sectionPoint(curve.from, 1), to: sectionPoint(curve.to, 1) });
      loops[1]?.push({ ...curve, from: sectionPoint(curve.from, -1), to: sectionPoint(curve.to, -1) });
    }
    return face.curves.length > 0 ? loops : null;
  }
  if (first?.kind !== 'extrude') return null;
  const sketch = document.sketches.find((candidate) => candidate.id === first.profile.sketchId);
  if (sketch === undefined || sketch.features.some((feature) => feature.planeId !== DEFAULT_WORK_PLANE_ID)) return null;
  const resolved = resolveSketch(sketch);
  // 途中まで描いて形を取り違えさせない(誤りが 1 つでもあれば描かない)。
  if (resolved.errors.length > 0) return null;
  const loops = resolved.faces.flatMap((face) => [face.curves, ...(face.holes ?? [])]).filter((loop) => loop.length > 0);
  const drawable = loops.every((loop) => loop.every((curve) => curve.kind === 'segment' || curve.kind === 'arc'));
  return loops.length > 0 && drawable ? loops : null;
}

/** 円弧の端と、円弧が通る 0・90・180・270 度の点(外形の範囲に使う。標本は取らない)。 */
function arcExtremes(arc: ResolvedArc): Vec3[] {
  const low = Math.min(arc.startAngle, arc.endAngle);
  const high = Math.max(arc.startAngle, arc.endAngle);
  const points = [arcPointAt(arc, arc.startAngle), arcPointAt(arc, arc.endAngle)];
  for (let quarter = Math.ceil(low / QUARTER_TURN); quarter * QUARTER_TURN <= high; quarter += 1) {
    points.push(arcPointAt(arc, quarter * QUARTER_TURN));
  }
  return points;
}

function loopBounds(loops: readonly Loop[]): Bounds {
  const points = loops.flat().flatMap((curve) => curve.kind === 'arc' ? arcExtremes(curve) : [curveStart(curve), curveEnd(curve)]);
  const xs = points.map((point) => point[0]);
  const ys = points.map((point) => point[1]);
  return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
}

/** 画面の数(px)を短く書く(0.01 px まで)。 */
function px(value: number): string {
  return String(Math.round(value * 100) / 100);
}

/** 輪の最初の曲線の、次の曲線へつながらない側の端(輪を描き始める点)。 */
function loopStart(loop: Loop): Vec3 | undefined {
  const [first, next] = loop;
  if (first === undefined) return undefined;
  if (next === undefined) return curveStart(first);
  const touch = (point: Vec3): number => Math.min(distanceVec3(point, curveStart(next)), distanceVec3(point, curveEnd(next)));
  return touch(curveEnd(first)) <= touch(curveStart(first)) ? curveStart(first) : curveEnd(first);
}

/** 円弧の 1 区間の SVG の A の命令。y を下向きへ直すので、反時計回り(掃く量が正)は SVG の負の向き(sweep 0)になる。 */
function arcCommand(arc: ResolvedArc, from: number, to: number, place: (point: Vec3) => string, radius: string): string {
  const sweep = to - from;
  const large = sweep > Math.PI || sweep < -Math.PI ? '1' : '0';
  return `A ${radius} ${radius} 0 ${large} ${sweep > 0 ? '0' : '1'} ${place(arcPointAt(arc, to))}`;
}

/** 曲線 1 つを、今の点から遠い側の端へ描く命令(輪の中で向きが逆の曲線も描ける)。全周の円は半円 2 つに分ける。 */
function curveCommands(curve: ResolvedCurve, current: Vec3, place: (point: Vec3) => string, scale: number):
{ readonly commands: readonly string[]; readonly end: Vec3 } {
  const forward = distanceVec3(current, curveStart(curve)) <= distanceVec3(current, curveEnd(curve));
  const end = forward ? curveEnd(curve) : curveStart(curve);
  if (curve.kind !== 'arc') return { commands: [`L ${place(end)}`], end };
  const radius = px(curve.radius * scale);
  const [from, to] = forward ? [curve.startAngle, curve.endAngle] : [curve.endAngle, curve.startAngle];
  if (!isFullCircle(curve)) return { commands: [arcCommand(curve, from, to, place, radius)], end };
  const middle = from + (to - from) / 2;
  return { commands: [arcCommand(curve, from, middle, place, radius), arcCommand(curve, middle, to, place, radius)], end };
}

function loopPath(loop: Loop, place: (point: Vec3) => string, scale: number): string {
  let current = loopStart(loop);
  if (current === undefined) return '';
  const parts = [`M ${place(current)}`];
  for (const curve of loop) {
    const drawn = curveCommands(curve, current, place, scale);
    parts.push(...drawn.commands);
    current = drawn.end;
  }
  return [...parts, 'Z'].join(' ');
}

/** 外形の幅(下)と高さ(右)の寸法線。外形の箱は px。 */
function dimensionLines(box: { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number },
  widthMm: number, heightMm: number): { readonly widthLine: DimensionLine; readonly heightLine: DimensionLine } {
  const { x0, y0, x1, y1 } = box;
  const y = y1 + DIMENSION_GAP;
  const x = x1 + DIMENSION_GAP;
  return {
    widthLine: { valueMm: widthMm, textX: (x0 + x1) / 2, textY: y + 14, path: [
      `M ${px(x0)} ${px(y1 + TICK)} L ${px(x0)} ${px(y + TICK)}`, `M ${px(x1)} ${px(y1 + TICK)} L ${px(x1)} ${px(y + TICK)}`,
      `M ${px(x0)} ${px(y)} L ${px(x1)} ${px(y)}`].join(' ') },
    heightLine: { valueMm: heightMm, textX: x + 6, textY: (y0 + y1) / 2 + 4, path: [
      `M ${px(x1 + TICK)} ${px(y0)} L ${px(x + TICK)} ${px(y0)}`, `M ${px(x1 + TICK)} ${px(y1)} L ${px(x + TICK)} ${px(y1)}`,
      `M ${px(x)} ${px(y0)} L ${px(x)} ${px(y1)}`].join(' ') },
  };
}

/** 輪の外形を幅 width・高さ height(px)の枠に収める縮尺(縦横同じ)と外形の大きさ(mm)。収められない時は null。 */
function fitScale(bounds: Bounds, width: number, height: number):
{ readonly scale: number; readonly widthMm: number; readonly heightMm: number } | null {
  const widthMm = bounds.maxX - bounds.minX;
  const heightMm = bounds.maxY - bounds.minY;
  const scale = Math.min(widthMm > 0 ? width / widthMm : Infinity, heightMm > 0 ? height / heightMm : Infinity);
  return Number.isFinite(scale) ? { scale, widthMm, heightMm } : null;
}

/** 外形の左上を (left, top) px に置く点の書き方(y は下向きへ直す)。 */
function placer(bounds: Bounds, scale: number, left: number, top: number): (point: Vec3) => string {
  return (point) => `${px(left + (point[0] - bounds.minX) * scale)} ${px(top + (bounds.maxY - point[1]) * scale)}`;
}

/** 部品文書の線図。描けない時は null。 */
function partOutline(document: PartDocument): PartOutline | null {
  const loops = profileLoops(document);
  if (loops === null) return null;
  const bounds = loopBounds(loops);
  const fit = fitScale(bounds, FIGURE_BOX.width, FIGURE_BOX.height);
  if (fit === null) return null;
  const { scale, widthMm, heightMm } = fit;
  const place = placer(bounds, scale, MARGIN.left, MARGIN.top);
  const box = { x0: MARGIN.left, y0: MARGIN.top, x1: MARGIN.left + widthMm * scale, y1: MARGIN.top + heightMm * scale };
  return {
    viewWidth: Math.ceil(box.x1 + MARGIN.right), viewHeight: Math.ceil(box.y1 + MARGIN.bottom),
    paths: loops.map((loop) => loopPath(loop, place, scale)), ...dimensionLines(box, widthMm, heightMm),
  };
}

/**
 * 規格品の窓の札の絵(X-03): 線図と同じ輪(最初の押し出しの面のスケッチ)を、幅 width・高さ height(px)の枠の中央に収めた path。
 * 寸法線は付けない。描けない部品(線図と同じ条件)は null。
 */
export function profileOutlinePaths(document: PartDocument, width: number, height: number): readonly string[] | null {
  const loops = profileLoops(document);
  if (loops === null) return null;
  const bounds = loopBounds(loops);
  const fit = fitScale(bounds, width, height);
  if (fit === null) return null;
  const place = placer(bounds, fit.scale, (width - fit.widthMm * fit.scale) / 2, (height - fit.heightMm * fit.scale) / 2);
  return loops.map((loop) => loopPath(loop, place, fit.scale));
}

const outlines = new Map<string, PartOutline | null>();

/**
 * 鍵ごとに 1 回だけ部品文書を作って線図にする(窓は描き直すたびに呼ぶ)。最後の数件だけを覚える。
 * 鍵は、同じ鍵なら同じ部品文書になる物(族・行・指定の値、または分類・呼び・寸法系・ねじの系)にする。
 */
export function cachedPartOutline(key: string, build: () => PartDocument | null): PartOutline | null {
  if (outlines.has(key)) return outlines.get(key) ?? null;
  const document = build();
  const outline = document === null ? null : partOutline(document);
  outlines.set(key, outline);
  const oldest = outlines.size > CACHE_SIZE ? outlines.keys().next().value : undefined;
  if (oldest !== undefined) outlines.delete(oldest);
  return outline;
}
