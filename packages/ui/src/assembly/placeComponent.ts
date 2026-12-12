import { evaluateExpression, expressionValueFromNumber, type ExpressionError, type ExpressionValue } from '@pointercad/expression';
import {
  addComponent,
  assemblyExpressionContext,
  createComponentFor,
  DEFAULT_COMPONENT_PLACEMENT,
  findComponent,
  removeComponent,
  type AssemblyComponent,
  type AssemblyDocument,
  type Placement,
  type Quaternion,
  type Vec3,
} from '@pointercad/model';

export type PlacementSources = readonly [string, string, string];

export const ZERO_PLACEMENT_SOURCES: PlacementSources = ['0', '0', '0'];

export function placementNumbers(placement: Placement): Vec3 {
  const [x, y, z] = placement.position;
  return [x.value, y.value, z.value];
}

export type PlacementInputOutcome =
  | { readonly ok: true; readonly placement: Placement }
  | { readonly ok: false; readonly errors: readonly [ExpressionError | null, ExpressionError | null, ExpressionError | null] };

/** XYZ欄をアセンブリ自身のパラメータだけで評価し、式と値を一緒に保存する形へ直す。 */
export function placementFromSources(
  assembly: AssemblyDocument,
  sources: PlacementSources,
): PlacementInputOutcome {
  const context = assemblyExpressionContext(assembly);
  const values: (ExpressionValue | null)[] = [];
  const errors: (ExpressionError | null)[] = [];
  for (const entered of sources) {
    const source = entered.trim() === '' ? '0' : entered;
    const result = evaluateExpression(source, context);
    values.push(result.ok ? result.value : null);
    errors.push(result.ok ? null : result.error);
  }
  const [x, y, z] = values;
  if (x === null || y === null || z === null) {
    return {
      ok: false,
      errors: [errors[0] ?? null, errors[1] ?? null, errors[2] ?? null],
    };
  }
  return { ok: true, placement: { position: [x, y, z], rotation: [0, 0, 0, 1] } };
}

/**
 * 押した点に部品の原点が来る置き方(G1)。向きは置く前の回しの向き(R-01・R-05)。省くと今の「置く」と同じく回さない。
 * 規格部品・族の行を押して置く時と、部品を複写して置く時が使う。
 */
export function placementAtPoint(point: Vec3, rotation: Quaternion = DEFAULT_COMPONENT_PLACEMENT.rotation): Placement {
  return { ...DEFAULT_COMPONENT_PLACEMENT, rotation,
    position: [expressionValueFromNumber(point[0]), expressionValueFromNumber(point[1]), expressionValueFromNumber(point[2])] };
}

/** 抱き込み済みの参照を1インスタンスとして置く。材質(質量の材料の id)を渡した時だけ部品に付ける(K-06。省くと前と同じ形)。 */
export function placePart(
  document: AssemblyDocument,
  partRef: string,
  partName: string,
  placement: Placement,
  materialId?: string,
): { readonly document: AssemblyDocument; readonly component: AssemblyComponent } {
  const created = createComponentFor(
    document,
    { kind: 'part', partRef },
    { partName, placement },
  );
  const component = materialId === undefined ? created : { ...created, materialId };
  return { document: addComponent(document, component), component };
}

/**
 * 同じ部品参照・配置・外観で新しいインスタンスを作る。ライブラリは触らない。
 * 置き方を渡すとその置き方で作る(R-05 の複写して置く。押した点と、元の向きに回しを重ねた向き)。省くと元と同じ置き方。
 */
export function duplicateComponent(
  document: AssemblyDocument,
  componentId: string,
  placement?: Placement,
): { readonly document: AssemblyDocument; readonly component: AssemblyComponent | null } {
  const source = findComponent(document, componentId);
  if (source === undefined) return { document, component: null };
  const component: AssemblyComponent = {
    ...createComponentFor(document, source.source, {
      partName: source.name.replace(/:\d+$/u, ''),
      placement: placement ?? source.placement,
    }),
    // 新しいid・名前と、新規配置のfixed/visible/suppressed規則はcreateComponentForへ任せる。
    // 利用者が指定した外観と材質は同じ部品を複製する操作で失わない。
    appearance: source.appearance,
    materialId: source.materialId,
  };
  return { document: addComponent(document, component), component };
}

/** 選択順に部品を消し、依存する合致などの掃除はmodelの既存APIへ任せる。 */
export function removeComponents(
  document: AssemblyDocument,
  componentIds: readonly string[],
): AssemblyDocument {
  return componentIds.reduce(removeComponent, document);
}
