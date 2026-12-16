import { belowMagnitude } from './tolerances.js';
import { unitDirection as toUnit } from './normalizeDirection.js';
/**
 * ばね(コイルばね、FR-414)。
 *
 * らせんの掃引路(makeHelix.ts、ねじの実らせんと共用)を、円形の断面(線材の太さ)で
 * 掃引して作る。**対象を取らず、新しい形を作る**(押し出し・回転・縫合と同じ
 * 「作る」フィーチャーで、パターンの対象にもしない)。
 *
 * **掃引の向きの指定(実測、2026-09-04 に Node で確認)。**
 * D20/d2/p5/n4(コイル径20・線径2・ピッチ5・巻数4)で 3 通りを比べた(一時的な
 * 実測ファイルで確認。結果はここへ記録し、実測ファイルは削除した)。
 *
 * | 指定 | 体積(mm³) | 計算値 792.064406711 との相対誤差 |
 * |---|---|---|
 * | `SetMode_1(true)`(Frenet、採用) | 792.064607 | 0.0000% |
 * | `SetMode_2(gp_Ax2(始点, 軸))`(軸に固定した平面) | 4.984249 | **99.3707%(壊れる)** |
 * | `SetMode_3(gp_Dir(軸))`(副法線を軸へ固定) | 792.064631 | 0.0000% |
 *
 * **`SetMode_2` は使えない。** 断面の向きを空間に固定した平面へ縛ると、らせんが
 * 軸のまわりを回るにつれて断面が経路の接線に対して大きく傾き、掃引が自己交差した
 * ほぼ潰れた形になる(体積が計算値の 5mm³ ほどにしかならない)。
 * `SetMode_1`(Frenet)と `SetMode_3`(副法線を軸へ固定)はどちらも正しい体積になる
 * ——円の断面は接線まわりにどれだけ回っても同じ円のままなので、経路の接線に
 * 垂直な向きを保つ指定であればどちらでも成り立つ。**ここでは意味の読める
 * `SetMode_1(true)`(Frenet、法線面を保つ)を採る**(当初の推奨どおり)。
 *
 * **体積・所要の実測(makeSpring.test.ts に検査として残す。検算表 5 点):**
 * 計算値との相対誤差はすべて 0.0000%〜0.0002% ほど(掃引を B スプラインで
 * 近似する誤差、許容 0.5% に対して十分小さい)。巻数 4(D20/d2/p5)の所要は
 * 実測 200ms 前後で NFR-PF-2(500ms)に収まる。巻数 20 / 100 の所要は
 * makeSpring.test.ts が実測してログに残す(上限は無く実測を報告するだけ)。
 */

import type {
  OpenCascadeInstance,
  TopoDS_Shape,
  TopoDS_Wire,
} from 'opencascade.js/dist/opencascade.full.js';

import type { SpringStepSpec, Vec3Tuple } from '../types.js';
import type { SolidGeometryFailureCode } from './solidGeometryFailure.js';
import type { Allocations } from './allocations.js';
import { createAllocations } from './allocations.js';
import { helixStartFrame, makeHelixWire, type HelixSpec } from './makeHelix.js';
import type { OcctShapeHandle } from './makeBox.js';
import { hasSolid, isValidShape, measureVolume } from './solidMesh.js';

/** 巻数の上限。 */
const MAX_TURNS = 200;

/** これ未満の体積(mm³)は「立体にならなかった」とみなす(他の make*.ts と同じ下限)。 */
const MIN_SOLID_VOLUME_MM3 = 1e-9;

const COIL_DIAMETER_MESSAGE = 'コイル径は 0 より大きい数にしてください。';
const WIRE_DIAMETER_MESSAGE = '線径は 0 より大きい数にしてください。';
const WIRE_TOO_LARGE_MESSAGE = '線径はコイル径より小さくしてください。';
const PITCH_MESSAGE = 'ピッチは 0 より大きい数にしてください。';
const TURNS_MESSAGE = '巻数は 0 より大きく 200 以下にしてください。';

/** 隣り合う巻きの線材が交差するとき。実行する前に断る(NFR-UX-5)。 */
const PITCH_TOO_SMALL_MESSAGE = 'ピッチは線径より大きくしてください。隣どうしの線がぶつかります。';

/** 軸の向きが決まらないとき(長さ 0・非数)。 */
const AXIS_MESSAGE = 'ばねの軸の向きが決まりません。向きを選び直してください。';

/** 掃引が成立しなかったとき。 */
const SWEEP_FAILED_MESSAGE = 'ばねの形を作れませんでした。コイル径・線径・ピッチを見直してください。';

/** 掃引はできたが、結果が立体になっていないとき。 */
const NOT_SOLID_MESSAGE = 'ばねがソリッドになりませんでした。線径を小さくするか、ピッチを大きくしてください。';


type SpringInputCode = Exclude<Extract<SolidGeometryFailureCode, `geometry-spring-${string}`>,
  'geometry-spring-internal' | 'geometry-spring-interrupted'>;

const springInputCodes = new WeakMap<Error, SpringInputCode>();

function springError(code: SpringInputCode, message: string): Error {
  const error = new Error(message);
  springInputCodes.set(error, code);
  return error;
}

/** The direct maker still throws an ordinary Error. The Worker reads its reason by identity. */
export function springInputCode(error: Error): SpringInputCode | undefined {
  return springInputCodes.get(error);
}

/** 値を確かめる。断るときは日本語の Error。 */
export function checkSpringSpec(spec: SpringStepSpec): void {
  if (!Number.isFinite(spec.coilDiameter) || spec.coilDiameter <= 0) {
    throw springError('geometry-spring-coil', COIL_DIAMETER_MESSAGE);
  }
  if (!Number.isFinite(spec.wireDiameter) || spec.wireDiameter <= 0) {
    throw springError('geometry-spring-wire', WIRE_DIAMETER_MESSAGE);
  }
  if (spec.wireDiameter >= spec.coilDiameter) {
    throw springError('geometry-spring-wire-size', WIRE_TOO_LARGE_MESSAGE);
  }
  if (!Number.isFinite(spec.pitch) || spec.pitch <= 0) {
    throw springError('geometry-spring-pitch', PITCH_MESSAGE);
  }
  if (!Number.isFinite(spec.turns) || spec.turns <= 0 || spec.turns > MAX_TURNS) {
    throw springError('geometry-spring-turns', TURNS_MESSAGE);
  }
  if (spec.pitch <= spec.wireDiameter) {
    throw springError('geometry-spring-pitch-size', PITCH_TOO_SMALL_MESSAGE);
  }
  if (toUnit(spec.direction) === null) {
    throw springError('geometry-spring-axis', AXIS_MESSAGE);
  }
}

/** SpringStepSpec を、makeHelix.ts が受け取る HelixSpec へ詰め替える。掃引路の半径はコイル半径。 */
export function toHelixSpec(spec: SpringStepSpec): HelixSpec {
  return {
    origin: spec.origin,
    direction: spec.direction,
    radius: spec.coilDiameter / 2,
    pitch: spec.pitch,
    turns: spec.turns,
    handedness: spec.handedness,
  };
}

/**
 * ばねの断面(円)のワイヤ。始点に中心があり、接線に垂直な向きに置く。
 * 確保したものは keep へ積む(呼び出し側がまとめて解放する)。
 */
export function makeSpringProfile(
  oc: OpenCascadeInstance,
  point: Vec3Tuple,
  tangent: Vec3Tuple,
  wireDiameter: number,
  keep: Allocations['keep'],
): TopoDS_Wire {
  const centre = keep(new oc.gp_Pnt_3(point[0], point[1], point[2]));
  const normal = keep(new oc.gp_Dir_4(tangent[0], tangent[1], tangent[2]));
  // gp_Ax2_3(P, V) は第 1 軸を OCCT に任せる版(2 引数)。断面は円で軸対称なので
  // 第 1 軸をどちらへ向けても同じ形になり、ねじ(makeThread.ts)のように
  // 自分で第 1 軸を決める必要が無い。
  const axes = keep(new oc.gp_Ax2_3(centre, normal));
  const circle = keep(new oc.gp_Circ_2(axes, wireDiameter / 2));
  const edgeMaker = keep(new oc.BRepBuilderAPI_MakeEdge_8(circle));
  if (!edgeMaker.IsDone()) {
    throw springError('geometry-spring-build', SWEEP_FAILED_MESSAGE);
  }
  const edge = keep(edgeMaker.Edge());
  const wireMaker = keep(new oc.BRepBuilderAPI_MakeWire_2(edge));
  if (!wireMaker.IsDone()) {
    throw springError('geometry-spring-build', SWEEP_FAILED_MESSAGE);
  }
  return keep(wireMaker.Wire());
}

interface SpringSweepInput {
  readonly frame: ReturnType<typeof helixStartFrame>;
  readonly wireDiameter: number;
  readonly keep: Allocations['keep'];
}

function validatedSpringSweep(oc: OpenCascadeInstance, spine: TopoDS_Wire,
  { frame, wireDiameter, keep }: SpringSweepInput): { readonly shape: TopoDS_Shape; readonly volume: number } {
  const profile = makeSpringProfile(oc, frame.point, frame.tangent, wireDiameter, keep);

  const pipe = keep(new oc.BRepOffsetAPI_MakePipeShell(spine));
  // Frenet(法線面を保つ)。SetMode_3(副法線を軸へ固定)でも同じ体積になるが、
  // SetMode_2(軸に固定した平面)は断面が接線から大きく傾いて自己交差した
  // ほぼ潰れた形になる(このファイル冒頭の注釈、実測)。
  pipe.SetMode_1(true);
  // 断面はすでに正しい位置と向きにあるので補正しない(makeSpringProfile が
  // 接線に垂直な向きへ置いている)。
  pipe.Add_1(profile, false, false);
  if (!pipe.IsReady()) {
    throw springError('geometry-spring-build', SWEEP_FAILED_MESSAGE);
  }
  pipe.Build(keep(new oc.Message_ProgressRange_1()));
  // IsDone() を見る前に Shape() を呼ぶと C++ 例外が飛ぶ
  // (makeThread.ts と同じ扱い)。
  if (!pipe.IsDone()) {
    throw springError('geometry-spring-build', SWEEP_FAILED_MESSAGE);
  }

  let shape: TopoDS_Shape;
  if (pipe.MakeSolid()) {
    shape = keep(pipe.Shape());
  } else {
    // 掃引した殻が閉じていなかったとき。殻をソリッドで包む。
    const shell = keep(oc.TopoDS.Shell_1(keep(pipe.Shape())));
    const solidMaker = keep(new oc.BRepBuilderAPI_MakeSolid_3(shell));
    if (!solidMaker.IsDone()) {
      throw springError('geometry-spring-build', SWEEP_FAILED_MESSAGE);
    }
    shape = keep(solidMaker.Shape());
  }

  if (!hasSolid(oc, shape)) {
    throw springError('geometry-spring-not-solid', NOT_SOLID_MESSAGE);
  }
  const volume = measureVolume(oc, shape);
  if (belowMagnitude(volume, MIN_SOLID_VOLUME_MM3) || !isValidShape(oc, shape)) {
    throw springError('geometry-spring-not-solid', NOT_SOLID_MESSAGE);
  }
  return { shape, volume };
}

/** Apply the existing constant circular profile and native solid acceptance to the supplied spine. */
export function sweepSpringWire(oc: OpenCascadeInstance, spine: TopoDS_Wire,
  frame: ReturnType<typeof helixStartFrame>, wireDiameter: number, keep: Allocations['keep']): TopoDS_Shape {
  return validatedSpringSweep(oc, spine, { frame, wireDiameter, keep }).shape;
}

/**
 * ばね(FR-414)。対象を取らず、新しい形を作る。
 *
 * 手順: ①値の検査 → ②`makeHelixWire` で掃引路 →
 * ③`helixStartFrame` で始点と接線を取り `makeSpringProfile` で断面 →
 * ④`BRepOffsetAPI_MakePipeShell` で掃引 → ⑤`MakeSolid()` が false ならソリッドで包む →
 * ⑥`isValidShape` / `hasSolid` / 体積 0 の検査。
 *
 * 当初の見出しは `options?: TessellationOptions` を持つが、掃引そのものは
 * テッセレーションの粗さを使わないので受け取らない(`makeHole.ts` が
 * `options` を未使用引数として外したのと同じ判断。)。
 */
export function makeSpring(oc: OpenCascadeInstance, spec: SpringStepSpec): OcctShapeHandle & { readonly volume: number } {
  checkSpringSpec(spec);

  const { keep, release } = createAllocations();
  try {
    const helixSpec = toHelixSpec(spec);
    const spine = makeHelixWire(oc, helixSpec, keep);
    const frame = helixStartFrame(helixSpec);
    const result = validatedSpringSweep(oc, spine, { frame, wireDiameter: spec.wireDiameter, keep });
    return { ...result, delete: release };
  } catch (error) {
    release();
    // OCCT の C++ 例外は数値で飛んでくる(makeFillet.ts / makeThread.ts と同じ)。
    throw error instanceof Error ? error : new Error(SWEEP_FAILED_MESSAGE, { cause: error });
  }
}
