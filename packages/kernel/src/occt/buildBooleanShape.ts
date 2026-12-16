import type {
  BRepAlgoAPI_BooleanOperation, Message_ProgressRange, OpenCascadeInstance, TopoDS_Shape,
} from 'opencascade.js/dist/opencascade.full.js';
import { conditionEllipseBoolean, type BooleanHistory } from './ellipseBoolean.js';
import type { BooleanOperation } from '../types.js';
import { createAllocations, type Allocations } from './allocations.js';

import { releaseGeometryOnError, SolidGeometryFailure } from './solidGeometryFailure.js';

const COMBINE_FAILED_MESSAGE = '2 つのソリッドを組み合わせられませんでした。位置や形を見直してください。';

/**
 * 演算前に非破壊モードを指定できるよう、空の maker を作る。
 * 2026-09-07 に固定 WASM で、引数なしの構築 → 入力指定 → Build を3演算とも実証。
 * 各節は return で閉じる(no-fallthrough)。
 */
function createBooleanMaker(
  oc: OpenCascadeInstance,
  operation: BooleanOperation,
): BRepAlgoAPI_BooleanOperation {
  switch (operation) {
    case 'union':
      return new oc.BRepAlgoAPI_Fuse_1();
    case 'subtract':
      return new oc.BRepAlgoAPI_Cut_1();
    case 'intersect':
      return new oc.BRepAlgoAPI_Common_1();
  }
}

type BooleanShapeObserver = (maker: BooleanHistory, shape: TopoDS_Shape) => void;

type SweptCylinderPhase =
  | 'cut-step-start' | 'cut-shape-ready'
  | 'boolean-build-start' | 'boolean-build-return'
  | 'shape-validation-start' | 'shape-validation-return'
  | 'world-display-start' | 'world-display-return'
  | 'local-display-start' | 'local-display-return';

export function recordSweptCylinderPhase(phase: SweptCylinderPhase, sharesTriangulation?: boolean): void {
  console.debug('[pcad:shaft-groove-phase]', JSON.stringify({
    phase, timeOrigin: performance.timeOrigin, atMs: performance.now(), sharesTriangulation,
  }));
}

interface BooleanShapeOptions {
  readonly onBuilt?: BooleanShapeObserver | undefined;
  readonly useOrientedBounds?: boolean;
}

/** 非破壊の実Booleanを作る。空結果の扱いは呼出し側の用途で判定する。 */
export function buildBooleanShape(
  oc: OpenCascadeInstance, operation: BooleanOperation, target: TopoDS_Shape,
  tools: readonly TopoDS_Shape[], range: Message_ProgressRange, allocations: Allocations,
  observerOrOptions?: BooleanShapeObserver | BooleanShapeOptions,
): TopoDS_Shape {
  const onBuilt = typeof observerOrOptions === 'function' ? observerOrOptions : observerOrOptions?.onBuilt;
  const useOrientedBounds = typeof observerOrOptions === 'object' && observerOrOptions.useOrientedBounds === true;
  const conditioning = conditionEllipseBoolean(oc, [target, ...tools], allocations);
  const actualTarget = conditioning?.inputs[0] ?? target;
  const actualTools = conditioning?.inputs.slice(1) ?? tools;
  const maker = allocations.keep(createBooleanMaker(oc, operation));
  const inputs = createAllocations();
  try {
    const argumentsList = inputs.keep(new oc.TopTools_ListOfShape_1());
    const toolsList = inputs.keep(new oc.TopTools_ListOfShape_1());
    // Append_1 は入力と別のラッパーを返す(2026-09-07 固定 WASM 実測)。
    // その戻りも解放するが、target / tool の所有は移さない。
    inputs.keep(argumentsList.Append_1(actualTarget));
    for (const tool of actualTools) inputs.keep(toolsList.Append_1(tool));
    maker.SetArguments(argumentsList);
    maker.SetTools(toolsList);
    // Build より前に立て、許容値や pcurve の更新をキャッシュの入力へ書き戻させない。
    maker.SetNonDestructive(true);
    if (useOrientedBounds) {
      maker.SetUseOBB(true);
      // Keep the same Boolean and its result checks; the focused grooving path has no history consumer.
      if (onBuilt === undefined && conditioning === null) maker.SetToFillHistory(false);
    }
    if (useOrientedBounds) recordSweptCylinderPhase('boolean-build-start');
    maker.Build(range);
    if (useOrientedBounds) recordSweptCylinderPhase('boolean-build-return');
  } catch (error) {
    releaseGeometryOnError(inputs.release, error);
  }
  inputs.release();

  // 成否は HasErrors() と IsDone() だけで見る。Error() の戻り値は
  // 型定義で空の型 `{}` になっており、比較に強制変換が要るため使わない
  // (makePlanarFace.ts と同じ理由)。
  const hasErrors = maker.HasErrors();
  const isDone = hasErrors ? undefined : maker.IsDone();
  if (hasErrors || isDone === false) {
    throw new SolidGeometryFailure('geometry-internal', COMBINE_FAILED_MESSAGE, undefined,
      { cause: { operation, phase: 'build', toolCount: tools.length, hasErrors, isDone } });
  }

  const shape = allocations.keep(maker.Shape());
  if (conditioning !== null) {
    const restored = conditioning.finish(maker, shape);
    onBuilt?.(restored.history, restored.shape);
    return restored.shape;
  }
  onBuilt?.(maker, shape);

  return shape;
}
