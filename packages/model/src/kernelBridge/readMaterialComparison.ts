import type { MaterialComparisonOutcome } from '@pointercad/kernel';
import type { FailureText } from '../failureText.js';
import { withinMagnitude } from '../numericTolerance.js';
import { isRecord as record } from '../valueGuards.js';
import type { MaterialComparisonResult, MaterialDifferenceRegion } from './materialComparisonContracts.js';

type Diagnostic = NonNullable<Extract<MaterialComparisonOutcome, { kind: 'failed' }>['diagnostic']>;
const keys: Readonly<Record<Diagnostic, FailureText['key']>> = {
  invalidRequest: 'materialDiff.invalidRequest',
  solidLimit: 'materialDiff.solidLimit',
  triangleLimit: 'materialDiff.triangleLimit',
  expired: 'materialDiff.expired',
  requiresSolid: 'materialDiff.requiresSolid',
  internal: 'assembly.error.internal',
};
const diagnosticKeys = new Map<string, FailureText['key']>(Object.entries(keys));
export const internalMaterialComparisonFailure = (): Extract<MaterialComparisonResult, { kind: 'failed' }> => ({
  kind: 'failed', message: 'internal',
  text: { key: keys.internal, parameters: {} },
});

const nonnegative = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;
function invalid(reason: string): MaterialComparisonResult {
  console.error('PointerCAD material comparison reply', reason);
  return internalMaterialComparisonFailure();
}

/** 通信で壊れた三角形や不完全な差分を、描画や「変更なし」の結果へ渡さない。 */
export function readMaterialComparison(value: unknown): MaterialComparisonResult {
  if (!record(value)) return invalid('reply is not a record');
  if (value.kind === 'cancelled') return { kind: 'cancelled' };
  if (value.kind === 'failed') {
    if (typeof value.message !== 'string' || value.message.length === 0 || value.message.length > 4096) {
      return invalid('invalid failed reply message');
    }
    if (!Object.hasOwn(value, 'diagnostic')) return { kind: 'failed', message: value.message };
    const key = typeof value.diagnostic === 'string' ? diagnosticKeys.get(value.diagnostic) : undefined;
    if (key === undefined) return invalid('unknown failed reply diagnostic');
    if (value.diagnostic === 'internal') return internalMaterialComparisonFailure();
    return { kind: 'failed', message: value.message, text: { key, parameters: {} } };
  }
  if (value.kind !== 'compared' || !record(value.result)) return invalid('invalid result envelope');
  const result = value.result;
  if (!nonnegative(result.beforeVolume) || !nonnegative(result.afterVolume)) return invalid('invalid input volumes');
  let totalTriangleCount = 0;
  function region(item: unknown): MaterialDifferenceRegion | null {
    if (!record(item)) return null;
    if (item.kind === 'empty') return item.volume === 0 && item.mesh === null ? { kind: 'empty', volume: 0, mesh: null } : null;
    if (item.kind !== 'material' || !nonnegative(item.volume) || item.volume === 0 || !record(item.mesh)) return null;
    const { positions, normals, indices, triangleCount } = item.mesh;
    if (!(positions instanceof Float32Array) || !(normals instanceof Float32Array) || !(indices instanceof Uint32Array)
      || typeof triangleCount !== 'number' || !Number.isInteger(triangleCount) || triangleCount <= 0
      || triangleCount > 2_000_000 || (totalTriangleCount += triangleCount) > 2_000_000
      || indices.length !== triangleCount * 3 || positions.length < 9 || positions.length % 3 !== 0
      || positions.length > 18_000_000 || normals.length !== positions.length) return null;
    for (const coordinate of positions) if (!Number.isFinite(coordinate)) return null;
    for (const normal of normals) if (!Number.isFinite(normal)) return null;
    for (const index of indices) if (index >= positions.length / 3) return null;
    return { kind: 'material', volume: item.volume, mesh: { positions, normals, indices, triangleCount } };
  }
  const added = region(result.added), removed = region(result.removed), common = region(result.common);
  if (added === null || removed === null || common === null) return invalid('invalid material region');
  const conserved = (whole: number, first: number, second: number): boolean =>
    withinMagnitude(whole - first - second, Math.max(1e-9, whole * 1e-6));
  if (!conserved(result.beforeVolume, removed.volume, common.volume) || !conserved(result.afterVolume, added.volume, common.volume)) {
    return invalid('volumes do not conserve material');
  }
  return { kind: 'compared', result: { added, removed, common, beforeVolume: result.beforeVolume, afterVolume: result.afterVolume } };
}
