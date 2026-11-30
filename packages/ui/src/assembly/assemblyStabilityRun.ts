/**
 * 組立の外形・重心・転倒の角度を求める流れ(N-30)。
 * - 入れ子の組の中の部品も、表示と同じ展開(viewport/createAssemblyLayer.ts の flattenAssemblyGeometry。表示は
 *   viewportCanvasStoreViews.ts の assemblyBundleOf が同じ引数で呼ぶ)で葉の部品にして数える。配置は画面に見えている配置
 *   (関節の操作・動きの再生の配置が在ればそれ。干渉の検査 assemblySlice.ts の runAssemblyInterference と同じ選び方)。
 * - 展開できなかった部品・形の無い部品は「外形に入っていない部品」として数え、外形はそれを含まない値と分かる形にし、重心と角度は求めない。
 * - 重心は部品の形の鍵ごとに 1 回だけボディの体積と重心を聞き(カーネルの測る口)、組立の質量の足し算(model の assemblyMassProperties)
 *   へ渡す(二重に作らない)。質量の決まらない部品が 1 つでも在れば、重心と転倒の角度は求めず、その部品の数を返す(0 と見なさない)。
 * - 主スレッドを長く止めないよう、部品ごとと手順の止まる所ごとに時間を見て譲る(SLICE_BUDGET_MS)。譲る時に進み具合を知らせる。
 *   shouldCancel が真になったら、そこで止めて結果を返さない。結果は保存しない。
 */
import {
  assemblyMassProperties, type AssemblyDocument, type AssemblyMassBody, type PartDocument, type ResolvedAssembly, type RigidPlacement,
  type SolidBody, type Vec3,
} from '@pointercad/model';

import { flattenAssemblyGeometry } from '../viewport/createAssemblyLayer.js';
import {
  componentFloorSteps, componentReachSteps, componentSlack, floorHull, floorTolerance, mergeOutline, tippingAngles,
  type AssemblyOutline, type ComponentReach, type FloorPoint, type StabilitySteps, type StabilityView, type TippingResult,
} from './assemblyStability.js';

/** 1 回で続けて回す時間の目安(ms)。超えたら譲る(統括の決定: 50ms を超える塊を作らない)。 */
const SLICE_BUDGET_MS = 16;
/** 組立の床の点(部品ごとの凸包の頂点)をこれより多く溜めたら、凸包の頂点へ減らす。 */
const HULL_REDUCE_POINTS = 4096;
/** 進み具合の全部の数: 葉の部品ごとに、外形・質量・床の点の 3 段。 */
const PASSES = 3;

/** ボディ 1 つの体積と重心を部品の座標で聞く口(測れなければ null)。 */
type StabilityBodyMeasure = (featureId: string, bodyKey: string) => Promise<AssemblyMassBody | null>;

/** 部品の形の鍵ごとの、表示している立体のボディの一覧(解決した部品の欄のうち読む物だけ)。 */
interface StabilityPartSteps {
  readonly liveBodyIds: readonly string[];
  readonly steps: readonly { readonly featureId: string; readonly visible: boolean; readonly key: string }[];
}

/** 画面に見えている組立を、葉の部品へ展開した一式(行の id は親からの経路、配置は世界座標)。 */
interface StabilityScene {
  /** components は葉の部品(抑制した部品と入れ子の組そのものは入らない)。 */
  readonly document: AssemblyDocument;
  readonly partKeys: ReadonlyMap<string, string>;
  readonly placements: ReadonlyMap<string, RigidPlacement>;
  /** 抑制していないのに葉の部品へ展開できなかった部品の数(中身か配置が引けない部品、中身の解けない入れ子の組は 1 つ)。 */
  readonly unresolved: number;
}

/** 抑制していない葉の部品の数(展開と同じ道: 入れ子の組は中の部品を数え、中身の解けない組は 1 つと数える)。 */
function leafCount(assembly: AssemblyDocument, resolved: ResolvedAssembly): number {
  let count = 0;
  for (const component of assembly.components) {
    if (component.suppressed) continue;
    const nested = component.source.kind === 'subAssembly' ? resolved.subAssemblies?.get(component.id) : undefined;
    count += nested === undefined ? 1 : leafCount(nested.assembly, nested.resolved);
  }
  return count;
}

/**
 * 画面に見えている組立の一式。rootPlacements は根の配置(動きの配置が在ればそれ、無ければ解いた配置)、occurrencePlacements は入れ子の組の
 * 動きの配置(store の shownOccurrencePlacements)。展開は表示と同じ flattenAssemblyGeometry。
 */
export function stabilityScene(document: AssemblyDocument, resolved: ResolvedAssembly, rootPlacements: ReadonlyMap<string, RigidPlacement>,
  occurrencePlacements: ReadonlyMap<string, ReadonlyMap<string, RigidPlacement>>): StabilityScene {
  const flat = flattenAssemblyGeometry(document, resolved, rootPlacements, occurrencePlacements);
  return { document: { ...document, components: flat.components }, partKeys: flat.partKeys, placements: flat.placements,
    unresolved: Math.max(0, leafCount(document, resolved) - flat.components.length) };
}

/**
 * 求める結果を変え得る物の組(組立の文書・表示の解と形・部品の文書〔材質〕・画面の配置)。表示の所有(meshOwnership)だけを差し替えた
 * 表示は、解(resolved)と形(bodies)が同じ物なので同じ組とみなす(attachAssemblyInterference.ts の sameGapInputs と同じ考え方。
 * 測る頼みが受領の世代を進め、表示が所有を取り直して assemblyView を差し替えても、求めている途中と求めた結果を捨てない)。
 * 関節の操作・動きの再生で画面の配置が変われば別の組(干渉の検査の inputsCurrent と同じ)。
 */
export interface StabilitySource {
  readonly document: AssemblyDocument;
  readonly view: StabilityView & { readonly sourceDocument?: AssemblyDocument };
  /** 部品の形の鍵ごとの部品文書(材質。部品表と同じ assemblyLibrary.parts)。 */
  readonly documents: ReadonlyMap<string, PartDocument>;
  /** 画面の根の配置(動きの配置が在ればそれ、無ければ解いた配置)。 */
  readonly placements: ReadonlyMap<string, RigidPlacement>;
  /** 画面の入れ子の組の動きの配置(組の経路の鍵 → 配置)。 */
  readonly occurrencePlacements: ReadonlyMap<string, ReadonlyMap<string, RigidPlacement>>;
}

/** 2 つの組が同じ結果を出すか(どれも同じ物か)。違えば、求めている途中の結果も求めた結果も古い。 */
export function sameStabilitySource(left: StabilitySource, right: StabilitySource): boolean {
  const occurrences = left.occurrencePlacements, others = right.occurrencePlacements;
  return left.document === right.document && left.view.sourceDocument === right.view.sourceDocument
    && left.view.resolved === right.view.resolved && left.view.bodies === right.view.bodies && left.documents === right.documents
    && left.placements === right.placements && occurrences.size === others.size
    && [...occurrences].every(([key, placements]) => others.get(key) === placements);
}

interface StabilityRunInput {
  readonly scene: StabilityScene;
  readonly bodies: ReadonlyMap<string, readonly SolidBody[]>;
  /** 部品の形の鍵ごとの解いた部品(入れ子の組の部品も入る。resolveAssembly.ts が親の parts へ写す)。 */
  readonly parts: ReadonlyMap<string, StabilityPartSteps>;
  readonly documents: ReadonlyMap<string, PartDocument>;
  readonly measure: StabilityBodyMeasure;
}

interface StabilityRunControl {
  readonly shouldCancel: () => boolean;
  readonly yieldNow: () => Promise<void>;
  readonly now: () => number;
  /** 済んだ数と全部の数(葉の部品ごとに 3 段)。譲る時に呼ぶ。 */
  readonly progress?: (done: number, total: number) => void;
}

type StabilityMass =
  | { readonly ok: true; readonly mass: number; readonly centroid: Vec3 }
  | { readonly ok: false; readonly reason: 'massUnknown' | 'excluded'; readonly count: number };

export interface StabilityResult {
  readonly outline: AssemblyOutline | null;
  /** 外形に入っていない部品の数(展開できなかった部品と形の無い部品)。0 でなければ外形はそれを含まない値。 */
  readonly excluded: number;
  readonly mass: StabilityMass | null;
  readonly tipping: (TippingResult & { readonly approximate: boolean }) | null;
}

/** 流れ全体で 1 つの、譲る時を決める時計(最後に譲った時刻。段の境目の計算も、次に時間を見る時に同じ塊として数える)と進み具合。 */
interface Slicer {
  readonly control: StabilityRunControl;
  started: number;
  done: number;
  readonly total: number;
}

/**
 * 部品ごとに work を当て、最後に譲ってから時間の目安を超えるたびに譲る。work が手順(StabilitySteps)を返す時は、手順が止まる所
 * (大きな網の部品の途中)ごとにも時間を見る。譲る時に進み具合を知らせる。止められたら false。
 */
async function sliced<T>(items: readonly T[], work: (item: T) => StabilitySteps<void> | undefined, slicer: Slicer): Promise<boolean> {
  const { control } = slicer;
  for (const item of items) {
    const steps = work(item);
    let done = false;
    while (!done) {
      if (control.shouldCancel()) return false;
      done = steps === undefined || steps.next().done === true;
      if (done) slicer.done += 1;
      if (control.now() - slicer.started > SLICE_BUDGET_MS) {
        control.progress?.(slicer.done, slicer.total);
        await control.yieldNow();
        slicer.started = control.now();
      }
    }
  }
  return !control.shouldCancel();
}

/** 部品の形の鍵ごとの、表示している立体のボディ(フィーチャーの id と段の鍵)。干渉の隙間の測りと同じ選び方。 */
function partBodies(parts: StabilityRunInput['parts'], partKey: string): readonly { featureId: string; bodyKey: string }[] | null {
  const part = parts.get(partKey);
  if (part === undefined) return null;
  const bodies: { featureId: string; bodyKey: string }[] = [];
  for (const featureId of part.liveBodyIds) {
    const step = part.steps.find((candidate) => candidate.featureId === featureId && candidate.visible);
    if (step === undefined) return null;
    bodies.push({ featureId, bodyKey: step.key });
  }
  return bodies.length === 0 ? null : bodies;
}

/** 部品の形の鍵ごとに 1 回だけ聞いた体積と重心(1 つでも測れないボディがある形の鍵は入れない)。止められたら null。 */
async function measuredBodies(input: StabilityRunInput, keys: readonly string[], control: StabilityRunControl):
Promise<ReadonlyMap<string, readonly AssemblyMassBody[]> | null> {
  const measured = new Map<string, readonly AssemblyMassBody[]>();
  for (const key of keys) {
    const bodies = partBodies(input.parts, key);
    if (bodies === null) continue;
    const values: AssemblyMassBody[] = [];
    for (const body of bodies) {
      if (control.shouldCancel()) return null;
      const value = await input.measure(body.featureId, body.bodyKey);
      if (value === null) break;
      values.push(value);
    }
    if (values.length === bodies.length) measured.set(key, values);
  }
  return control.shouldCancel() ? null : measured;
}

/**
 * 重心と質量(葉の部品)。質量の決まらない部品(同じ足し算で質量が出ない物)を 1 つずつ数える。
 * 全部の部品の質量が 0(面だけの形など)で重心が決まらない時は、全部の部品を数える。
 */
async function massOf(input: StabilityRunInput, slicer: Slicer): Promise<StabilityMass | null> {
  const { document, partKeys, placements } = input.scene;
  const active = document.components;
  const bodies = await measuredBodies(input, [...new Set(partKeys.values())], slicer.control);
  if (bodies === null) return null;
  const data = { partKeys, bodies, documents: input.documents };
  let count = 0;
  // 部品 1 つの足し算は短いので手順にしない(返すのは undefined)。
  const completed = await sliced(active, (component) => {
    if (assemblyMassProperties({ ...document, components: [component] }, data, placements).partial) count += 1;
    return undefined;
  }, slicer);
  if (!completed) return null;
  const total = assemblyMassProperties(document, data, placements);
  if (count > 0 || total.mass === null || total.centroid === null) {
    return { ok: false, reason: 'massUnknown', count: count > 0 ? count : active.length };
  }
  return { ok: true, mass: total.mass, centroid: total.centroid };
}

/** 外形・重心・転倒の角度を求める。止められたら null(古い結果を出さない)。 */
export async function runAssemblyStability(input: StabilityRunInput, control: StabilityRunControl): Promise<StabilityResult | null> {
  const { scene } = input;
  const document = scene.document;
  const view: StabilityView = { bodies: input.bodies, resolved: { partKeys: scene.partKeys, placements: scene.placements } };
  const ids = document.components.map((component) => component.id);
  const slicer: Slicer = { control, started: control.now(), done: 0, total: PASSES * ids.length };
  control.progress?.(0, slicer.total);
  const reaches: ComponentReach[] = [];
  let slack = 0, shapeless = 0;
  const reached = await sliced(ids, function* (id) {
    const reach = yield* componentReachSteps(document, view, id);
    if (reach === null) shapeless += 1;
    else reaches.push(reach);
    slack = Math.max(slack, componentSlack(document, view, id));
  }, slicer);
  if (!reached) return null;
  const excluded = scene.unresolved + shapeless;
  const outline = mergeOutline(reaches);
  if (outline === null) return { outline: null, excluded, mass: null, tipping: null };
  // 外形に入っていない部品が在れば、重心と角度は一部を含まない値になるので求めない。
  if (excluded > 0) return { outline, excluded, mass: { ok: false, reason: 'excluded', count: excluded }, tipping: null };
  const mass = await massOf(input, slicer);
  if (mass === null) return null;
  if (!mass.ok) return { outline, excluded, mass, tipping: null };
  const floor = { z: outline.min[2], tolerance: floorTolerance(slack) };
  let points: FloorPoint[] = [];
  let approximate = outline.approximateFloor;
  const collected = await sliced(ids, function* (id) {
    // 部品ごとの凸包の頂点を足し、長くなったら凸包の頂点へ減らす(組立の凸包は変わらない。最後の 1 回の凸包の塊を小さく保つ)。
    const found = yield* componentFloorSteps(document, view, id, floor);
    for (const point of found.hull) points.push(point);
    if (points.length > HULL_REDUCE_POINTS) points = [...floorHull(points, floor.tolerance)];
    approximate ||= found.approximate;
  }, slicer);
  if (!collected) return null;
  const tipping = tippingAngles(floorHull(points, floor.tolerance), mass.centroid, floor.z, floor.tolerance);
  return { outline, excluded, mass, tipping: { ...tipping, approximate } };
}
