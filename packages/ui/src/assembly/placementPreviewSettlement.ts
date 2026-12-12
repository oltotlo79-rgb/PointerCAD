import type { SolidBody } from '@pointercad/model';
import type { AssemblyReplacementRunner } from './replaceCommands.js';

type Preview = NonNullable<AssemblyReplacementRunner['resolvePlacementPreview']>;
type Settlement = NonNullable<AssemblyReplacementRunner['settlePlacementPreviews']>;

// Closing or replacing a UI attachment does not release the worker owner.
// Keep the actual issuer until its own exact return completes.
const issued = new Map<AssemblyReplacementRunner, Settlement>();
let issuedGeneration = Symbol();

export function issuePlacementPreview(runner: AssemblyReplacementRunner, ...input: Parameters<Preview>): Promise<readonly SolidBody[]> {
  if (runner.resolvePlacementPreview === undefined) return Promise.resolve([]);
  const settle = runner.settlePlacementPreviews;
  if (settle === undefined) return Promise.reject(new Error('Preview runner cannot prove ownership settlement'));
  const settleIssued: Settlement = async mode => {
    const returned = await settle(mode);
    if (returned && issued.get(runner) === settleIssued) issued.delete(runner);
    return returned;
  };
  issuedGeneration = Symbol();
  issued.set(runner, settleIssued);
  const result = runner.resolvePlacementPreview(...input);
  const observeReturned = () => settleIssued('observe');
  void result.then(observeReturned, observeReturned).catch(() => undefined);
  return result;
}

export async function settleIssuedPlacementPreviews(): Promise<symbol | null> {
  const generation = issuedGeneration;
  const returned = await Promise.all([...issued.values()].map(settle => settle('confirm-return')));
  return returned.every(Boolean) && placementPreviewSettlementIsCurrent(generation) ? generation : null;
}

export function placementPreviewSettlementIsCurrent(generation: symbol | null): boolean {
  return generation === issuedGeneration && issued.size === 0;
}
