import type { AssemblyComponent, AssemblyDocument } from '@pointercad/model';
import type { MessageKey } from '../i18n/t.js';
import type { AppState } from '../store/appState.js';
import type { AssemblyView } from '../store/assemblySlice.js';
import { shownOccurrencePlacements } from '../store/assemblyOccurrenceDriveSlice.js';
import { flattenAssemblyGeometry } from '../viewport/createAssemblyLayer.js';
import { displayedAssemblyPlacements } from './assemblyDisplayPlacements.js';

export type InterferenceScope = 'all' | 'selection';
type OccurrencePair = readonly [string, string];

/** 受付時の名前と配置ID。検査後に選び直しても、調べた組は変わらない。 */
export interface InterferenceTarget {
  readonly pair: OccurrencePair | null;
  readonly names: ReadonlyMap<string, string>;
  readonly displayIds?: ReadonlyMap<string, string>;
}

function isCheckable(component: AssemblyComponent): boolean {
  return component.visible && !component.suppressed;
}

/** 未解決の配置も数える。測定できなければ worker が組ごとに理由を返す。 */
export function hasInterferenceComponents(document: AssemblyDocument, view: AssemblyView | null): boolean {
  let count = 0;
  function visit(assembly: AssemblyDocument, resolved: AssemblyView['resolved'] | undefined): boolean {
    for (const component of assembly.components) {
      if (!isCheckable(component)) continue;
      const nested = component.source.kind === 'subAssembly' ? resolved?.subAssemblies?.get(component.id) : undefined;
      if (nested === undefined ? ++count >= 2 : visit(nested.assembly, nested.resolved)) return true;
    }
    return false;
  }
  return visit(document, view?.sourceDocument === document ? view.resolved : undefined);
}

/** 表示の所有を取り直しただけの wrapper 更新を除き、配置・形の変化で検査を失効させる。 */
export function sameInterferenceInputs(previous: AppState, next: AppState): boolean {
  if (previous.activeDocumentId !== next.activeDocumentId || previous.documentVersion !== next.documentVersion
    || previous.assembly !== next.assembly || previous.assemblyInterferenceRunner !== next.assemblyInterferenceRunner
    || previous.assemblyView?.sourceDocument !== next.assemblyView?.sourceDocument
    || previous.assemblyView?.resolved !== next.assemblyView?.resolved || previous.assemblyView?.bodies !== next.assemblyView?.bodies
    || displayedAssemblyPlacements(previous) !== displayedAssemblyPlacements(next)) return false;
  if (previous.assemblyOccurrenceDrives === next.assemblyOccurrenceDrives && previous.assemblyView === next.assemblyView) return true;
  const before = shownOccurrencePlacements(previous), after = shownOccurrencePlacements(next);
  return before.size === after.size && [...before].every(([key, placements]) => after.get(key) === placements);
}

export function interferenceGeometry(document: AssemblyDocument, resolved: AssemblyView['resolved'], state?: AppState) {
  const placements = (state === undefined ? undefined : displayedAssemblyPlacements(state)) ?? resolved.placements;
  if (resolved.subAssemblies === undefined || resolved.subAssemblies.size === 0) {
    return { components: document.components, placements, partKeys: resolved.partKeys, occurrencePaths: undefined, displayIds: undefined };
  }
  return flattenAssemblyGeometry(document, resolved, placements,
    state === undefined ? undefined : shownOccurrencePlacements(state), true);
}

export function interferenceSelection(
  selection: readonly string[], geometry: () => ReturnType<typeof interferenceGeometry>,
): { readonly pair: OccurrencePair; readonly reasonKey: null } | { readonly pair: null; readonly reasonKey: MessageKey } {
  const [a, b] = selection;
  if (selection.length !== 2) return { pair: null, reasonKey: 'assembly.interference.selectionCount' };
  if (a === b) return { pair: null, reasonKey: 'assembly.interference.sameOccurrence' };
  const { components, occurrencePaths } = geometry();
  const first = components.find((component) => component.id === a);
  const second = components.find((component) => component.id === b);
  if (first === undefined || second === undefined || occurrencePaths?.get(a) === null || occurrencePaths?.get(b) === null) {
    return { pair: null, reasonKey: 'assembly.interference.selectionUnavailable' };
  }
  if (!isCheckable(first) || !isCheckable(second)) {
    return { pair: null, reasonKey: 'assembly.interference.selectionExcluded' };
  }
  return { pair: [a, b], reasonKey: null };
}
