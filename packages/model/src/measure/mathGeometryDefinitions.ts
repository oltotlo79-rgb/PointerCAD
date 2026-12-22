/**
 * 図形の測定値の追加・選び直し・角度単位・削除・定義ごとの比較幅編集を行う純関数。
 * 利用者仕様の比較幅編集は docs/requirements.md の FR-210/FR-211 注記に対応する。
 * `PartDocument` から新しい文書を返し、変更がない場合は同じ参照を返す。
 * `part/documentChange.ts` の `affectsShape` はこの同一性で不要な再計算を避ける。
 * 形の計算部やWorkerを呼ばず、測定もしない。名前衝突・係数IDの名前空間・既定比較幅・使用先は
 * `mathGeometryIdentity.ts` に集約し、ここで規則を作り直さない。
 *
 * `validateMathGeometryTolerance` は画面の長さ・角度の各欄に対応した検査と理由を返す。
 * 拒否はどれも、理由の符号と、画面の文の鍵・差し込む値を返す。比較幅の拒否の鍵は欄ごとに分かれる。
 */
import type { FailureText } from '../failureText.js';
import type { PartDocument } from '../part/types.js';
import {
  checkMathGeometryName,
  DEFAULT_MATH_GEOMETRY_TOLERANCE,
  mathGeometryUsage,
  type MathGeometryNameIssue,
} from './mathGeometryIdentity.js';
import type { MathGeometryDefinition, MathGeometryQuantity, MathGeometryTolerance } from './mathGeometryTypes.js';

/** What a new definition needs. `tolerance` defaults to `DEFAULT_MATH_GEOMETRY_TOLERANCE` when omitted. */
interface MathGeometryDefinitionInput {
  readonly name: string;
  readonly quantity: MathGeometryQuantity;
  readonly tolerance?: MathGeometryTolerance;
}

/**
 * Every way one of this file's commands can refuse. Name issues are `MathGeometryNameIssue` verbatim
 * (`checkMathGeometryName`, reused rather than re-derived). The rest are specific to this file:
 * - `duplicateId`: `newId` already names a definition in this document (`addMathGeometryDefinition`).
 * - `notFound`: no definition with that ID (every other command).
 * - `kindMismatch`: a re-select changed the quantity's `kind` (`replaceMathGeometryQuantity`). The screen's
 *   row only ever offers a same-kind re-select, but this function is the actual gate (NFR-UX-5).
 * - `unitMismatch`: a re-select kept the `kind` but changed an angle's `unit` (`replaceMathGeometryQuantity`).
 * - `notAngle`: an angle-unit edit on a definition whose quantity carries no unit (`setMathGeometryAngleUnit`).
 * - `inUse`: a delete on a definition some coefficient/configuration/unresolved problem still references
 *   (`removeMathGeometryDefinition`); `mathGeometryUsage` names them in the text's `names`.
 * - `invalidTolerance`: outside the range shared with `measure/mathGeometry.ts`'s request validation and
 *   io's `readMathGeometry` (`addMathGeometryDefinition` with an explicit `tolerance`, `setMathGeometryTolerance`).
 *   The text's key names the offending field (`validateMathGeometryTolerance`); the code is the same for both.
 */
export type MathGeometryDefinitionReason = MathGeometryNameIssue
  | 'duplicateId' | 'notFound' | 'kindMismatch' | 'unitMismatch' | 'notAngle' | 'inUse' | 'invalidTolerance';

export type MathGeometryDefinitionResult =
  | { readonly ok: true; readonly document: PartDocument }
  | { readonly ok: false; readonly reason: MathGeometryDefinitionReason; readonly text: FailureText };

/** The message-table key of each refusal; name issues share the coefficient table's keys. The comparison margin has one key per field. */
const DEFINITION_TEXT_KEYS = {
  empty: 'parameter.error.empty',
  startsWithDigit: 'parameter.error.startsWithDigit',
  reserved: 'parameter.error.reserved',
  invalidCharacter: 'parameter.error.invalidCharacter',
  whitespace: 'parameter.error.invalidCharacter',
  duplicateName: 'parameter.error.duplicateName',
  lengthUnitName: 'mathGeometry.error.definitionLengthUnitName',
  tooLong: 'mathGeometry.error.definitionNameTooLong',
  duplicateId: 'mathGeometry.error.definitionDuplicateId',
  notFound: 'mathGeometry.error.definitionNotFound',
  kindMismatch: 'mathGeometry.error.definitionKindMismatch',
  unitMismatch: 'mathGeometry.error.definitionUnitMismatch',
  notAngle: 'mathGeometry.error.definitionNotAngle',
  inUse: 'mathGeometry.error.definitionInUse',
} as const satisfies Record<Exclude<MathGeometryDefinitionReason, 'invalidTolerance'>, string>;

function refuse(reason: keyof typeof DEFINITION_TEXT_KEYS, parameters: FailureText['parameters'] = {}): MathGeometryDefinitionResult {
  return { ok: false, reason, text: { key: DEFINITION_TEXT_KEYS[reason], parameters } };
}

/** A field of `MathGeometryTolerance` (`linearMm` / `angularRadians`), as the screen's two tolerance fields name them. */
export type MathGeometryToleranceField = 'linear' | 'angular';

/**
 * The field of `tolerance` that breaks the rule, or `null` when both fields are valid. The rule is
 * the one `measure/mathGeometry.ts`'s `evaluateMathGeometry` enforces on every request (its local `valid`
 * check) and `packages/io/src/pcad/codecs/mathGeometry.ts`'s `readMathGeometry` enforces on every saved
 * definition, unchanged: `linearMm` is finite and strictly positive; `angularRadians` is finite, strictly
 * positive and strictly below `Math.PI / 4` (45°). Lines are compared unoriented within 0〜90°, so a margin of
 * 45° or more would let one pair of lines count as parallel and perpendicular at the same time.
 *
 * The length field is checked first: when both fields are wrong, `'linear'` (the first field) is reported.
 * The screen converts its degree input to radians before calling this, so the rule is never
 * restated in `packages/ui`. `mathGeometryTypes.ts` holds only the `MathGeometryTolerance` shape, model
 * cannot import io (dependency direction), and `mathGeometry.ts` keeps its check private, so this is the
 * model's one exported form of the rule.
 */
export function validateMathGeometryTolerance(tolerance: MathGeometryTolerance): MathGeometryToleranceField | null {
  const linearValid = Number.isFinite(tolerance.linearMm) && tolerance.linearMm > 0;
  if (!linearValid) return 'linear';
  const angularValid = Number.isFinite(tolerance.angularRadians) && tolerance.angularRadians > 0
    && tolerance.angularRadians < Math.PI / 4;
  return angularValid ? null : 'angular';
}

/** Preserve which comparison field failed when the UI renders the refusal. */
function toleranceRefusal(tolerance: MathGeometryTolerance): MathGeometryDefinitionResult | null {
  const field = validateMathGeometryTolerance(tolerance);
  return field === null ? null : { ok: false, reason: 'invalidTolerance',
    text: { key: `mathGeometry.error.definitionTolerance.${field}`, parameters: {} } };
}

function sameTolerance(a: MathGeometryTolerance, b: MathGeometryTolerance): boolean {
  return a.linearMm === b.linearMm && a.angularRadians === b.angularRadians;
}

/** `document.mathGeometry`'s index of `id`, or -1. A tiny helper so every command spells this the same way. */
function indexOf(document: PartDocument, id: string): number {
  return (document.mathGeometry ?? []).findIndex((definition) => definition.id === id);
}

/**
 * Adds a definition built from `input` under `newId` (minted by the caller — `crypto.randomUUID()` from
 * the UI, per the identifier contract; this function only guards against an already-issued ID, it
 * does not mint one). Refuses a name `checkMathGeometryName` rejects, an already-used `newId`, or an
 * explicit `tolerance` that `validateMathGeometryTolerance` rejects. Omitting `tolerance` always succeeds
 * (name/id permitting) — `DEFAULT_MATH_GEOMETRY_TOLERANCE` is valid by construction.
 */
export function addMathGeometryDefinition(
  document: PartDocument,
  input: MathGeometryDefinitionInput,
  newId: string,
): MathGeometryDefinitionResult {
  if (indexOf(document, newId) !== -1) return refuse('duplicateId');
  const nameIssue = checkMathGeometryName(document, input.name);
  if (nameIssue !== null) return refuse(nameIssue);
  const refusal = input.tolerance === undefined ? null : toleranceRefusal(input.tolerance);
  if (refusal !== null) return refusal;
  const tolerance = input.tolerance ?? DEFAULT_MATH_GEOMETRY_TOLERANCE;
  const definition: MathGeometryDefinition = { id: newId, documentId: document.id, name: input.name, quantity: input.quantity, tolerance };
  return { ok: true, document: { ...document, mathGeometry: [...(document.mathGeometry ?? []), definition] } };
}

/** A quantity with an explicit angular unit; new angle kinds are included structurally. */
export type MathGeometryAngleQuantity = Extract<MathGeometryQuantity, { readonly unit: 'degree' | 'radian' }>;

export function isMathGeometryAngleQuantity(quantity: MathGeometryQuantity): quantity is MathGeometryAngleQuantity {
  return 'unit' in quantity && (quantity.unit === 'degree' || quantity.unit === 'radian');
}

/** The definition's angular unit, or null for quantities that do not measure an angle. */
export function mathGeometryAngleUnitOf(quantity: MathGeometryQuantity): 'degree' | 'radian' | null {
  return isMathGeometryAngleQuantity(quantity) ? quantity.unit : null;
}

/**
 * Re-selects what `id` measures. The screen only offers this when the current selection yields the same
 * `quantity.kind` (and, for an angle, the same `unit`) as the existing definition, but this function is
 * the actual gate: it refuses `kindMismatch`/`unitMismatch` itself rather than trusting the caller. The
 * definition's `id`, `name` and `tolerance` are always kept (only `quantity` changes) — per the screen's
 * "識別番号・名前・比べる幅は保つ".
 */
export function replaceMathGeometryQuantity(document: PartDocument, id: string, quantity: MathGeometryQuantity): MathGeometryDefinitionResult {
  const index = indexOf(document, id);
  if (index === -1) return refuse('notFound');
  const existing = (document.mathGeometry ?? [])[index];
  if (existing.quantity.kind !== quantity.kind) return refuse('kindMismatch');
  if (mathGeometryAngleUnitOf(existing.quantity) !== mathGeometryAngleUnitOf(quantity)) {
    return refuse('unitMismatch');
  }
  const next = [...(document.mathGeometry ?? [])];
  next[index] = { ...existing, quantity };
  return { ok: true, document: { ...document, mathGeometry: next } };
}

/**
 * Toggles an angle definition's display unit (度/ラジアン). Quantities without an angular unit
 * refuse `notAngle`. Setting the unit already in effect is a
 * no-op that returns `document` by the same reference (no pointless recomputation; mirrors
 * `part/configurations.ts`'s "nothing changed → same document" convention).
 */
export function setMathGeometryAngleUnit(document: PartDocument, id: string, unit: 'degree' | 'radian'): MathGeometryDefinitionResult {
  const index = indexOf(document, id);
  if (index === -1) return refuse('notFound');
  const existing = (document.mathGeometry ?? [])[index];
  if (!isMathGeometryAngleQuantity(existing.quantity)) return refuse('notAngle');
  if (existing.quantity.unit === unit) return { ok: true, document };
  const next = [...(document.mathGeometry ?? [])];
  next[index] = { ...existing, quantity: { ...existing.quantity, unit } };
  return { ok: true, document: { ...document, mathGeometry: next } };
}

/**
 * Changes `id`'s comparison margin (the per-definition edit). Refuses `invalidTolerance` under the
 * same rule `addMathGeometryDefinition` checks an explicit tolerance against (`validateMathGeometryTolerance`),
 * with the offending field's sentence. Setting the same value already stored is a no-op that returns
 * `document` unchanged by reference.
 */
export function setMathGeometryTolerance(document: PartDocument, id: string, tolerance: MathGeometryTolerance): MathGeometryDefinitionResult {
  const index = indexOf(document, id);
  if (index === -1) return refuse('notFound');
  const refusal = toleranceRefusal(tolerance);
  if (refusal !== null) return refusal;
  const existing = (document.mathGeometry ?? [])[index];
  if (sameTolerance(existing.tolerance, tolerance)) return { ok: true, document };
  const next = [...(document.mathGeometry ?? [])];
  next[index] = { ...existing, tolerance };
  return { ok: true, document: { ...document, mathGeometry: next } };
}

/**
 * Removes definition `id`, refusing `inUse` (naming every referencing coefficient/configuration/unresolved
 * problem, via `mathGeometryUsage`) rather than deleting out from under a live reference —
 * NFR-UX-5, and the same "先にそちらを直してください" shape as the screen's own message.
 */
export function removeMathGeometryDefinition(document: PartDocument, id: string): MathGeometryDefinitionResult {
  if (indexOf(document, id) === -1) return refuse('notFound');
  const usage = mathGeometryUsage(document).get(id);
  if (usage !== undefined) {
    const names = [...usage.parameterNames, ...usage.configurationNames, ...usage.unresolvedProblemNames].join('、');
    return refuse('inUse', { names });
  }
  return { ok: true, document: { ...document, mathGeometry: (document.mathGeometry ?? []).filter((definition) => definition.id !== id) } };
}
