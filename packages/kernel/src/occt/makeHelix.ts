import { unitDirectionCleanZero as toUnit } from './normalizeDirection.js';
import { crossVec, dotVec as dot } from './sketchCorner.js';
import { withinMagnitude } from './tolerances.js';
/**
 * らせん。
 *
 * **ねじの実らせん(FR-406)とばね(FR-414)が共用する部品**で、同じらせんの式を
 * 2 か所に書かないためにここへ切り出してある。したがって
 * **ねじ側の都合(有効半径の決め方、右ねじ固定)も、ばね側の都合(線径、座巻き)も
 * 持ち込まない。** 巻き方向は引数で受け取る。
 *
 * 作り方は「円柱面の上に 2D の直線を引き、その直線を辺にする」というもので、
 * 円柱面 `Geom_CylindricalSurface` の (u, v) は
 *   P(u, v) = 原点 + 半径·(cos u · x̂ + sin u · ŷ) + v · ẑ
 * なので、(u, v) 平面での直線 `(0,0) + t·(±1, pitch/2π)` がそのままらせんになる。
 */

import type {
  OpenCascadeInstance,
  TopoDS_Edge,
  TopoDS_Wire,
} from 'opencascade.js/dist/opencascade.full.js';

import type { Vec3Tuple } from '../types.js';
import type { Allocations } from './allocations.js';

const TWO_PI = Math.PI * 2;

/** 軸の向きが決まらないとき(長さ 0・非数)。呼び出し側が先に断る前提の網。 */
const NO_AXIS_MESSAGE = 'らせんの軸の向きが決まりません。向きを選び直してください。';

/** 半径・ピッチ・巻数が使えないとき。呼び出し側(ねじ・ばね)が先に断る前提の網。 */
const BAD_SIZE_MESSAGE = 'らせんの半径・ピッチ・巻数は 0 より大きい数にしてください。';

/** 辺・ワイヤを作れなかったとき。 */
const BUILD_FAILED_MESSAGE = 'らせんの形を作れませんでした。';

/**
 * 1 本の辺で作る巻数の上限。これ以下のらせんは、公開済みの版と同じ 1 本の辺のワイヤにする(作り方を変えない)。
 *
 * 長いらせんを 1 本の辺のまま掃いた管で円柱を削ると、形によって 15〜60 巻あたりから、管を全部削る・溝が途中で切れる、
 * 誤った形が妥当(BRepCheck は真)のまま出る(2026-12-19 の測り: 円柱 φ20 を線径 2・ピッチ 5 の管で削る溝は 18・20 巻で誤り、
 * 呼び 6・ピッチ 1 のおねじとめねじは 60 巻で溝が途中で切れた)。近似の区間の上限を上げても直らず(3D 曲線の精度 1e-5・
 * 掃引の面の誤差 1.8e-5 は既定のままで足りていた)、辺を分けると直った。10 巻以下で誤る形が無い事は、測った 2 系統の形
 * (その溝とねじ)でしか見ていない。
 */
const SINGLE_EDGE_MAX_TURNS = 10;

/**
 * 分けた時の 1 本の辺の巻数の上限。どの辺も整数の巻(u = 0 の点)から始まるので、継ぎ目の点と接線は 1 本の辺の
 * らせんの同じ所の点と接線に一致する。5 は試した 1 つの値で(上の溝の 20 巻・おねじの 60 巻で正しかった)、
 * ほかの値と比べて選んだものではない。
 */
const PIECE_MAX_TURNS = 5;

/**
 * 巻数を 10 ちょうどとみなす幅。巻数は呼び出し側で「長さ ÷ ピッチ」から出る事があり(ねじ)、10 ちょうどの筈の値が
 * 浮動小数の丸めで 10.000000000000002 になっても、分けずに今までの 1 本の辺で作る(公開済みの版の形を保つ)。
 */
const TURN_COUNT_TOLERANCE = 1e-9;

/** らせん 1 本の指定。単位は mm(NFR-RE-3)、角度は使わない。 */
export interface HelixSpec {
  /** らせんの軸の始点(mm)。 */
  readonly origin: Vec3Tuple;
  /** 軸の向き(単位ベクトルでなくてよい。長さは無視する)。 */
  readonly direction: Vec3Tuple;
  /** らせんの半径(mm)。中心線が通る円の半径。 */
  readonly radius: number;
  /** 1 巻きあたりの軸方向の進み(mm)。 */
  readonly pitch: number;
  /** 巻数。0 より大きい。整数でなくてよい。 */
  readonly turns: number;
  readonly handedness: 'right' | 'left';
}

/** らせんの軸まわりの座標系。x̂ が u = 0 の向き、ŷ = ẑ × x̂、ẑ が軸の向き。 */
export interface HelixAxisFrame {
  readonly xAxis: Vec3Tuple;
  readonly yAxis: Vec3Tuple;
  readonly zAxis: Vec3Tuple;
}

function normalizeZero(value: number): number {
  return value === 0 ? 0 : value;
}


function cross(a: Vec3Tuple, b: Vec3Tuple): Vec3Tuple {
  const value = crossVec(a, b);
  return [normalizeZero(value[0]), normalizeZero(value[1]), normalizeZero(value[2])];
}

/**
 * 軸の向きから、らせんの座標系を決める(OCCT を使わない)。
 *
 * **第 1 軸(x̂)を自分で決めるのは、同じ式を Node でも検算できるようにするためである。**
 * `gp_Ax3(点, 向き)` は OCCT が第 1 軸を自動で決めるが、その決め方は公開された
 * 約束ではないので、こちらで決めた x̂ を `gp_Ax3_3(点, 向き, 第 1 軸)` へ渡す
 * (`makeHelixEdge`)。こうすれば `helixStartFrame` が返す始点・接線と、
 * OCCT が作るらせんの始点・接線が必ず一致する。
 *
 * 決め方: ワールドの 3 軸のうち**軸との内積の絶対値が最も小さいもの**を選び、
 * 軸に直交する成分だけを残して長さ 1 にする。同じ軸なら必ず同じ x̂ になる(決定性)。
 * 同点のときは X → Y → Z の順に先に出るほうを採る。
 */
export function helixAxisFrame(direction: Vec3Tuple): HelixAxisFrame | null {
  const zAxis = toUnit(direction);
  if (zAxis === null) {
    return null;
  }
  const world: readonly Vec3Tuple[] = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];
  let chosen = world[0];
  let smallest = Math.abs(dot(zAxis, world[0]));
  for (let index = 1; index < world.length; index += 1) {
    const size = Math.abs(dot(zAxis, world[index]));
    // 差がごく小さいときは先に出たほうを保つ(同点の決め方を固定する)。
    if (size < smallest - 1e-12) {
      smallest = size;
      chosen = world[index];
    }
  }
  const along = dot(chosen, zAxis);
  const xAxis = toUnit([
    chosen[0] - along * zAxis[0],
    chosen[1] - along * zAxis[1],
    chosen[2] - along * zAxis[2],
  ]);
  if (xAxis === null) {
    // ワールドの 3 軸のうち最も直交するものを選んでいるので、ここへは来ない。
    return null;
  }
  return { xAxis, yAxis: cross(zAxis, xAxis), zAxis };
}

/**
 * 円柱面の上に引く 2D 直線のパラメータ長。**巻数 × 2π × √(1 + (pitch/2π)²)。半径に依らない。**
 *
 * u は角度(長さではない)なので、1 巻きで u が 2π 進む。直線の向きは
 * `gp_Dir2d` が長さ 1 へ揃えるため、パラメータ t が 1 進むと u は
 * `1/√(1 + (pitch/2π)²)` だけ進む。逆に u を 2π 進めるにはこの式の長さが要る。
 *
 * **0 や負を渡しても式をそのまま評価して返す**(`helixParameterLength(0, 1) = 2π`、
 * 巻数 0 なら 0、負の巻数なら負)。値の妥当性は呼び出し側(`makeHelixEdge`・
 * ねじ・ばね)が断る決めにしてある。純関数として検算できることを優先した。
 */
export function helixParameterLength(pitch: number, turns: number): number {
  return turns * TWO_PI * Math.sqrt(1 + (pitch / TWO_PI) ** 2);
}

/**
 * らせんの 3D の長さ(mm)。**巻数 × √((2π·半径)² + pitch²)。**
 * 掃引した管の体積 `π r² L` の検算に使う。
 *
 * `helixParameterLength` と同じく、0 や負も式のまま返す(巻数 0 なら 0)。
 */
export function helixArcLength(radius: number, pitch: number, turns: number): number {
  return turns * Math.hypot(TWO_PI * radius, pitch);
}

/**
 * らせんの始点(mm)と、そこでの接線(単位ベクトル)。断面を置く座標系に使う。
 *
 * 局所座標で右巻きのらせんは `(R cos u, R sin u, p·u/2π)` なので、
 * u = 0 の点は `origin + R·x̂`、接線は `R·ŷ + (p/2π)·ẑ` を長さ 1 にしたもの。
 * 左巻きは ŷ の符号が反転する。
 *
 * 軸の向きが決まらないときは日本語の `Error`。
 */
export function helixStartFrame(spec: HelixSpec): {
  readonly point: Vec3Tuple;
  readonly tangent: Vec3Tuple;
} {
  const frame = helixAxisFrame(spec.direction);
  if (frame === null) {
    throw new Error(NO_AXIS_MESSAGE);
  }
  const { xAxis, yAxis, zAxis } = frame;
  const sign = spec.handedness === 'left' ? -1 : 1;
  const rise = spec.pitch / TWO_PI;
  const tangent = toUnit([
    sign * spec.radius * yAxis[0] + rise * zAxis[0],
    sign * spec.radius * yAxis[1] + rise * zAxis[1],
    sign * spec.radius * yAxis[2] + rise * zAxis[2],
  ]);
  if (tangent === null) {
    throw new Error(BAD_SIZE_MESSAGE);
  }
  return {
    point: [
      normalizeZero(spec.origin[0] + spec.radius * xAxis[0]),
      normalizeZero(spec.origin[1] + spec.radius * xAxis[1]),
      normalizeZero(spec.origin[2] + spec.radius * xAxis[2]),
    ],
    tangent,
  };
}

/** 半径・ピッチ・巻数・始点が使えるか。使えなければ日本語の Error。 */
function checkSpec(spec: HelixSpec): HelixAxisFrame {
  if (
    !Number.isFinite(spec.radius) ||
    spec.radius <= 0 ||
    !Number.isFinite(spec.pitch) ||
    spec.pitch <= 0 ||
    !Number.isFinite(spec.turns) ||
    spec.turns <= 0
  ) {
    throw new Error(BAD_SIZE_MESSAGE);
  }
  if (
    !Number.isFinite(spec.origin[0]) ||
    !Number.isFinite(spec.origin[1]) ||
    !Number.isFinite(spec.origin[2])
  ) {
    throw new Error(BAD_SIZE_MESSAGE);
  }
  const frame = helixAxisFrame(spec.direction);
  if (frame === null) {
    throw new Error(NO_AXIS_MESSAGE);
  }
  return frame;
}

/**
 * らせんの辺を作る(3D 曲線つき)。確保したものは `keep` へ積む。
 *
 * 手順(いずれも実在を確認済み):
 *   1. `gp_Ax3_3(始点, 軸, 第 1 軸)` … 第 1 軸は `helixAxisFrame` が決める
 *   2. `Geom_CylindricalSurface_1(ax3, 半径)` → `Handle_Geom_Surface_2`
 *   3. `Geom2d_Line_3((0,0), (±1, pitch/2π))` → `Handle_Geom2d_Curve_2`
 *   4. `BRepBuilderAPI_MakeEdge_31(曲線, 面, 0, helixParameterLength(...))`
 *   5. `BRepLib.BuildCurves3d_2(辺)` … 3D 曲線を付ける(付けないと掃引できない)
 *
 * **`Handle_Geom2d_Line` は `Handle_Geom2d_Curve` を継承していない**ので、
 * 親の Handle(`Handle_Geom2d_Curve_2` / `Handle_Geom_Surface_2`)を直に作る。
 */
export function makeHelixEdge(
  oc: OpenCascadeInstance,
  spec: HelixSpec,
  keep: Allocations['keep'],
): TopoDS_Edge {
  const { xAxis, zAxis } = checkSpec(spec);

  const origin = keep(new oc.gp_Pnt_3(spec.origin[0], spec.origin[1], spec.origin[2]));
  const axisDirection = keep(new oc.gp_Dir_4(zAxis[0], zAxis[1], zAxis[2]));
  const firstDirection = keep(new oc.gp_Dir_4(xAxis[0], xAxis[1], xAxis[2]));
  const axes = keep(new oc.gp_Ax3_3(origin, axisDirection, firstDirection));

  const surface = keep(new oc.Geom_CylindricalSurface_1(axes, spec.radius));
  const surfaceHandle = keep(new oc.Handle_Geom_Surface_2(surface));

  const start = keep(new oc.gp_Pnt2d_3(0, 0));
  const sign = spec.handedness === 'left' ? -1 : 1;
  // gp_Dir2d は向きを長さ 1 へ揃えるので、左右でパラメータ長の式は変わらない。
  const slope = keep(new oc.gp_Dir2d_4(sign, spec.pitch / TWO_PI));
  const line = keep(new oc.Geom2d_Line_3(start, slope));
  const curveHandle = keep(new oc.Handle_Geom2d_Curve_2(line));

  const maker = keep(
    new oc.BRepBuilderAPI_MakeEdge_31(
      curveHandle,
      surfaceHandle,
      0,
      helixParameterLength(spec.pitch, spec.turns),
    ),
  );
  if (!maker.IsDone()) {
    throw new Error(BUILD_FAILED_MESSAGE);
  }
  const edge = keep(maker.Edge());
  if (!oc.BRepLib.BuildCurves3d_2(edge)) {
    throw new Error(BUILD_FAILED_MESSAGE);
  }
  return edge;
}

/**
 * らせんを辺に分けて作るか。分ける・分けないの判定はここ 1 か所だけに置く。
 * 端の形を測ったばね(makeMeasuredSpring.ts)は makeHelixEdge を直に使うので、この判定の外にある。
 * model は、前の版で保存した参照に選び直しの印を付ける時に、同じ判定を使う(1 本の辺で作った形で選んだ参照を見分けるため)。
 */
export function splitsHelix(turns: number): boolean {
  return turns > SINGLE_EDGE_MAX_TURNS && !withinMagnitude(turns - SINGLE_EDGE_MAX_TURNS, TURN_COUNT_TOLERANCE);
}

/**
 * 分けた辺の [始まりの巻, 巻数] を、軸に沿った順に返す。辺の数は ⌈巻数 / 5⌉ で、整数の巻をなるべく均等に配り、
 * 端数は最後の辺に付ける(例: 20 巻 → 5・5・5・5、24.29 巻 → 5・5・5・5・4.29、10.5 巻 → 4・3・3.5)。
 * 10 巻を超える時だけ呼ばれ、どの辺も 3 巻以上 5 巻以下になる。
 */
function helixPieces(turns: number): readonly (readonly [number, number])[] {
  const count = Math.ceil(turns / PIECE_MAX_TURNS);
  const whole = Math.floor(turns);
  const pieces: (readonly [number, number])[] = [];
  let start = 0;
  for (let index = 0; index < count; index += 1) {
    const share = Math.floor(whole / count) + (index < whole % count ? 1 : 0);
    pieces.push([start, index === count - 1 ? turns - start : share]);
    start += share;
  }
  return pieces;
}

/** 辺をつなぐ場合と区間ごとに掃引する場合で、位相の連続する区間を共用する。 */
export function helixSweepSpans(spec: HelixSpec): readonly HelixSpec[] {
  if (!splitsHelix(spec.turns)) return [spec];
  const { zAxis } = checkSpec(spec);
  return helixPieces(spec.turns).map(([start, turns]) => {
    const rise = start * spec.pitch;
    const origin: Vec3Tuple = [
      spec.origin[0] + rise * zAxis[0],
      spec.origin[1] + rise * zAxis[1],
      spec.origin[2] + rise * zAxis[2],
    ];
    return { ...spec, origin, turns };
  });
}

/** 10 巻を超えるらせんを、整数の巻から始まる 5 巻以下の辺に分けてつないだワイヤにする。 */
function makeSplitHelixWire(
  oc: OpenCascadeInstance,
  spec: HelixSpec,
  keep: Allocations['keep'],
): TopoDS_Wire {
  const spans = helixSweepSpans(spec);
  const maker = keep(new oc.BRepBuilderAPI_MakeWire_1());
  for (const span of spans) {
    maker.Add_1(makeHelixEdge(oc, span, keep));
    if (!maker.IsDone()) {
      throw new Error(BUILD_FAILED_MESSAGE);
    }
  }
  return keep(maker.Wire());
}

/**
 * らせんのワイヤ(掃引路)を作る。確保したものは `keep` へ積む。
 *
 * 10 巻以下(`splitsHelix` が偽)は、公開済みの版と同じ 1 本の辺のワイヤ。10 巻を超える時は、軸に沿って
 * 始まりの巻 × ピッチだけ進めた始点から 5 巻以下の辺を順につなぐ(`makeSplitHelixWire`。上の定数の注)。
 * 掃引した面は辺ごとに分かれる(10 巻を超える形は、面の数と並びが 1 本の辺の時と変わる)。
 */
export function makeHelixWire(
  oc: OpenCascadeInstance,
  spec: HelixSpec,
  keep: Allocations['keep'],
): TopoDS_Wire {
  if (splitsHelix(spec.turns)) {
    return makeSplitHelixWire(oc, spec, keep);
  }
  const edge = makeHelixEdge(oc, spec, keep);
  const maker = keep(new oc.BRepBuilderAPI_MakeWire_2(edge));
  if (!maker.IsDone()) {
    throw new Error(BUILD_FAILED_MESSAGE);
  }
  return keep(maker.Wire());
}
