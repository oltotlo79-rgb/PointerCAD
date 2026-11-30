import {
  addVec3, applyPlacementToDirection, applyPlacementToPoint, distanceVec3, dotVec3, exceedsMagnitude, normalizeVec3,
  placedFrameMembers, planFrameMembers, scaleVec3, steelBendSection, steelLength, steelProductFromSource, steelSectionBounds,
  subVec3, withinMagnitude, type AssemblyDocument, type FrameLine, type Vec3,
} from '@pointercad/model';

/** 外形の箱の 1 面に乗る、断面の外の輪の直線の辺の区間(面に沿う相手の局所の座標の低い端と高い端。X の面は y、Y の面は x)。 */
type SeatSpan = readonly [low: number, high: number];
/** 外形の箱の 4 面ごとの座れる区間(N-28)。面の上に直線の辺が無ければ空で、その面には座らせない。 */
interface SeatSpans {
  readonly minX: readonly SeatSpan[];
  readonly maxX: readonly SeatSpan[];
  readonly minY: readonly SeatSpan[];
  readonly maxY: readonly SeatSpan[];
}
type Host = Pick<ReturnType<typeof placedFrameMembers>[number],
  'componentId' | 'start' | 'end' | 'xAxis' | 'yAxis' | 'bounds' | 'slotLines' | 'slotSpec'> & {
  /** 座れる面の区間。無い相手(族の部材・丸鋼・鋼管)は今までどおり外形の箱の面(丸い断面は円に接する平面)に座る。 */
  readonly seatSpans?: SeatSpans;
};
type Placements = Parameters<typeof placedFrameMembers>[1];
/** 座る側(新しい材)の断面の外形と向きの入力。線に沿って並べる時と同じ欄(planFrameMembers)。 */
type SeatingMember = Pick<Parameters<typeof planFrameMembers>[1], 'section' | 'up' | 'quarterTurns'>;
/** 新しい材の断面の外形の中心から見た、世界の向きへの広がり(低い側・高い側)。 */
type SeatingExtent = (direction: Vec3) => readonly [number, number];
type Outline = NonNullable<ReturnType<typeof steelBendSection>>['loops'][number];
const ANGLE_TOLERANCE = 1e-6;
const POSITION_TOLERANCE_MM = 0.01;
const FAMILY = 't-slot-frame-series';

export function slottedPlacementHosts(document: AssemblyDocument, placements: Placements): readonly Host[] {
  const allowed = new Set(document.components.filter(({ source }) => source.kind === 'standardPart'
    && source.catalog === 'catalogItem' && source.options.family === FAMILY
    && (source.options.startMiter ?? 'none') === 'none' && (source.options.endMiter ?? 'none') === 'none')
    .map(({ id }) => id));
  return placedFrameMembers(document, placements).filter(({ componentId, slotSpec }) =>
    allowed.has(componentId) && slotSpec !== null);
}

/**
 * 断面の外の輪(steelBendSection の 1 つ目の輪。形の台本が押し出す輪と同じ)の直線の辺のうち、外形の箱の面の上に乗る辺の区間。
 * 円弧の辺は入れない。直線の辺が 1 つも無い輪(丸鋼・鋼管の円)は null で、円に接する平面(接する線)に座る今の決まりのまま。
 */
function seatSpansOf(outline: Outline, bounds: Host['bounds']): SeatSpans | null {
  const lines = outline.flatMap((segment) => segment.kind === 'line' ? [segment] : []);
  if (lines.length === 0) return null;
  const on = (value: number, face: number): boolean => withinMagnitude(value - face, POSITION_TOLERANCE_MM);
  const span = (a: number, b: number): SeatSpan => [Math.min(a, b), Math.max(a, b)];
  const xFace = (face: number): readonly SeatSpan[] => lines
    .filter(({ from, to }) => on(from[0], face) && on(to[0], face)).map(({ from, to }) => span(from[1], to[1]));
  const yFace = (face: number): readonly SeatSpan[] => lines
    .filter(({ from, to }) => on(from[1], face) && on(to[1], face)).map(({ from, to }) => span(from[0], to[0]));
  return { minX: xFace(bounds.minX), maxX: xFace(bounds.maxX), minY: yFace(bounds.minY), maxY: yFace(bounds.maxY) };
}

/**
 * 先に置いた鋼材の相手(N-28): 断面の外形(steelSectionBounds。線に沿って並べる時と同じ計算)と断面の外の輪(steelBendSection)を持つ、
 * 見えている・抑制していない・留めの無い・長さを持つ直線の規格部品の鋼材の全部。断面の種類では分けない。座る面は、外形の箱の面の上に乗る
 * 輪の直線の辺の区間だけ(seatSpansOf。開いた断面の先端の辺は、その短い区間だけ)。丸鋼・鋼管は円に接する平面(接する線)。
 * 古い生成器で作った開いた断面(輪を持たない)は相手にしない。
 */
export function steelPlacementHosts(document: AssemblyDocument, placements: Placements): readonly Host[] {
  return document.components.flatMap(({ id, source, visible, suppressed }): readonly Host[] => {
    const placement = placements.get(id);
    if (!visible || suppressed || placement === undefined || source.kind !== 'standardPart'
      || source.options.startMiter !== undefined || source.options.endMiter !== undefined) return [];
    const row = steelProductFromSource(source);
    const length = source.options.length === undefined ? null : steelLength(source.options.length);
    const bounds = row === undefined ? null : steelSectionBounds(row);
    const outline = row === undefined ? undefined : steelBendSection(row)?.loops[0];
    if (length === null || bounds === null || outline === undefined) return [];
    const seatSpans = seatSpansOf(outline, bounds);
    return [{
      componentId: id,
      start: applyPlacementToPoint(placement, [0, 0, 0]),
      end: applyPlacementToPoint(placement, [0, 0, length.value]),
      xAxis: applyPlacementToDirection(placement, [1, 0, 0]),
      yAxis: applyPlacementToDirection(placement, [0, 1, 0]),
      bounds, slotLines: [], slotSpec: null, ...(seatSpans === null ? {} : { seatSpans }),
    }];
  });
}

/** 新しい材の端が向く相手の面(外向きの法線が、相手の局所 X か Y のどちらの符号に沿うか)の区間。 */
function facedSpans(spans: SeatSpans, alignedX: boolean, facing: number): readonly SeatSpan[] {
  if (alignedX) return facing > 0 ? spans.maxX : spans.minX;
  return facing > 0 ? spans.maxY : spans.minY;
}

/**
 * 区間を持つ相手(N-28): 向いた面の直線の辺の区間に、新しい材の当たる範囲(外形の中心の線の位置に、新しい材の断面の広がりを、面に沿う
 * 相手の局所の軸へ写して足した範囲)が、位置の許容差より長く重なる時だけ座らせる。重ならない時はその相手に座らない(相手にならない時と同じ)。
 */
function seatsOnSpans(host: Host, spans: SeatSpans, alignedX: boolean, facing: number, extent: SeatingExtent | null): boolean {
  if (extent === null) return false;
  const { minX, minY, maxX, maxY } = host.bounds;
  const middle = alignedX ? (minY + maxY) / 2 : (minX + maxX) / 2;
  const [low, high] = extent(alignedX ? host.yAxis : host.xAxis);
  return facedSpans(spans, alignedX, facing).some(([from, to]) => {
    const overlap = Math.min(to, middle + high) - Math.max(from, middle + low);
    return overlap > 0 && exceedsMagnitude(overlap, POSITION_TOLERANCE_MM);
  });
}

function hostSetback(host: Host, contact: Vec3, away: Vec3, extent: SeatingExtent | null): number | null {
  const spine = subVec3(host.end, host.start);
  if (withinMagnitude(distanceVec3(host.end, host.start), POSITION_TOLERANCE_MM)) return null;
  const axis = normalizeVec3(spine);
  if (!withinMagnitude(dotVec3(axis, away), ANGLE_TOLERANCE)) return null;
  const faceX = dotVec3(host.xAxis, away);
  const faceY = dotVec3(host.yAxis, away);
  const alignedX = withinMagnitude(Math.abs(faceX) - 1, ANGLE_TOLERANCE);
  if (!alignedX && !withinMagnitude(Math.abs(faceY) - 1, ANGLE_TOLERANCE)) return null;
  const { minX, minY, maxX, maxY } = host.bounds;
  const center = addVec3(host.start,
    addVec3(scaleVec3(host.xAxis, (minX + maxX) / 2), scaleVec3(host.yAxis, (minY + maxY) / 2)));
  const along = dotVec3(subVec3(contact, center), axis);
  if (host.slotSpec === null && (along <= POSITION_TOLERANCE_MM
    || along >= dotVec3(spine, axis) - POSITION_TOLERANCE_MM)) return null;
  if (along < -POSITION_TOLERANCE_MM || along > dotVec3(spine, axis) + POSITION_TOLERANCE_MM
    || !withinMagnitude(distanceVec3(addVec3(center, scaleVec3(axis, along)), contact), POSITION_TOLERANCE_MM)) return null;
  if (host.seatSpans !== undefined
    && !seatsOnSpans(host, host.seatSpans, alignedX, alignedX ? faceX : faceY, extent)) return null;
  return (alignedX ? maxX - minX : maxY - minY) / 2;
}

/**
 * 新しい材を線に沿って置いた時の向き(planFrameMembers の配置。位置と端の伸び縮みは向きを変えないので見ない)で、断面の外形の 4 隅を
 * 外形の中心から世界の向きへ写した広がり。線の向き・上の向きで向きが決まらない時は null。
 */
function seatingExtent(line: FrameLine, member: SeatingMember): SeatingExtent | null {
  const plan = planFrameMembers([line], { ...member, startExtension: 0, endExtension: 0, corners: 'none' });
  const placement = plan.ok ? plan.members[0]?.placement : undefined;
  if (placement === undefined) return null;
  const { minX, minY, maxX, maxY } = member.section;
  const middleX = (minX + maxX) / 2, middleY = (minY + maxY) / 2;
  const square: readonly (readonly [number, number])[] = [[minX, minY], [maxX, minY], [maxX, maxY], [minX, maxY]];
  const corners = square.map(([x, y]) => applyPlacementToDirection(placement, [x - middleX, y - middleY, 0]));
  return (direction) => {
    const reach = corners.map((corner) => dotVec3(corner, direction));
    return [Math.min(...reach), Math.max(...reach)];
  };
}

/**
 * 一筆書きの突き当てで、線の端を先に置いた材の面に座らせる量。始点・終点の両方を、相手の並びの先頭から探して最初に座れた相手で決める。
 * `member` は新しい材の断面と向きで、区間を持つ相手(鋼材の直線の辺)に当たる範囲を測る(N-28)。座れない端は伸ばす量のまま。
 */
export function seatOnPlacedSlottedMembers(line: FrameLine, hosts: readonly Host[], startExtension: number, endExtension: number,
  member: SeatingMember) {
  const axis = normalizeVec3(subVec3(line.end, line.start));
  const extent = seatingExtent(line, member);
  const firstSeat = (point: Vec3, away: Vec3): number | null => {
    for (const host of hosts) {
      const setback = hostSetback(host, point, away, extent);
      if (setback !== null) return setback;
    }
    return null;
  };
  const start = firstSeat(line.start, axis);
  const end = firstSeat(line.end, scaleVec3(axis, -1));
  return { startSeated: start !== null, endSeated: end !== null,
    startExtension: start === null ? startExtension : -start,
    endExtension: end === null ? endExtension : -end };
}
