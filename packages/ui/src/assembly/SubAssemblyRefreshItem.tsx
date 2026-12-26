/** 部品の一覧の行の品書きに出す、部分組立の取り込み直しの項目(X-17)。 */
import { findComponent, type AssemblyComponent, type AssemblyDocument, type PartLibrary } from '@pointercad/model';

import { messageText } from '../i18n/failureMessage.js';
import { t } from '../i18n/t.js';
import { useAppStore } from '../store/useAppStore.js';
import { refreshSubAssemblyReadiness, startRefreshSubAssembly } from './refreshSubAssemblyActions.js';

/** 根に置いた部分組立の行の項目。 */
export function SubAssemblyRefreshItem(props: { readonly componentId: string; readonly close: () => void }): React.JSX.Element {
  const state = useAppStore();
  const readiness = refreshSubAssemblyReadiness(state, props.componentId);
  return <>
    <button type="button" role="menuitem" className="pcad-button pcad-menu__item"
      aria-disabled={!readiness.ready} aria-describedby="assembly-refresh-sub-reason"
      title={t('assembly.refreshSub.hint')} data-help-topic="replace-subassembly"
      onClick={() => {
        if (!refreshSubAssemblyReadiness(useAppStore.getState(), props.componentId).ready) return;
        void startRefreshSubAssembly(props.componentId);
        props.close();
      }}>
      {t('assembly.refreshSub.action')}
    </button>
    <p id="assembly-refresh-sub-reason">{t(readiness.reasonKey ?? 'assembly.refreshSub.shared')}</p>
  </>;
}

/** 道の各段の部品の名前。途中で切れる道は null。 */
function namesAlong(document: AssemblyDocument, library: PartLibrary, path: readonly string[]): readonly string[] | null {
  const names: string[] = [];
  let owner: AssemblyDocument | undefined = document;
  for (const id of path) {
    const component: AssemblyComponent | undefined = owner === undefined ? undefined : findComponent(owner, id);
    if (component === undefined) return null;
    names.push(component.name);
    owner = component.source.kind === 'subAssembly' ? library.assemblies?.get(component.source.assemblyRef) : undefined;
  }
  return names;
}

/**
 * 部分組立の中の部分組立の行に出す、押せない項目と、どの段から直すかの案内。間の部分組立のファイルに保存されている中身が
 * 入るので、内側のファイルから順に取り込み直して保存し、最後にこの組立で根の行を取り込み直す。
 */
export function NestedSubAssemblyRefreshItem(props: { readonly path: readonly string[] }): React.JSX.Element | null {
  const document = useAppStore((state) => state.assembly);
  const library = useAppStore((state) => state.assemblyLibrary);
  const names = document === null ? null : namesAlong(document, library, props.path);
  if (names === null || names.length < 2) return null;
  // 内側の段から: 「持ち主」のファイルの中で「中の部分組立」を取り込み直す。
  const steps = names.slice(1).map((inner, index) => messageText({ key: 'assembly.refreshSub.nestedStep',
    parameters: { owner: names[index], inner } })).reverse();
  return <>
    <button type="button" role="menuitem" className="pcad-button pcad-menu__item"
      aria-disabled="true" aria-describedby="assembly-refresh-nested-reason"
      title={t('assembly.refreshSub.hint')} data-help-topic="replace-subassembly">
      {t('assembly.refreshSub.action')}
    </button>
    <p id="assembly-refresh-nested-reason">
      {messageText({ key: 'assembly.refreshSub.nestedGuide', parameters: { steps: steps.join(''), root: names[0] } })}
    </p>
  </>;
}
