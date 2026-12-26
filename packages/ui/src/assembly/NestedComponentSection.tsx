/**
 * 部品の一覧で、部分組立の中の部品の行を選んだ時の区画の節(X-07 C)。名前・表示・材質・元を出し、材質と色の欄
 * (ComponentLookForm に道を渡す)で、その配置の部品だけを変える(同じ部分組立のほかの配置は変わらない)。規格部品なら、根の部品と
 * 同じ寸法の欄(その配置だけの寸法を変える)と、組立の全部の形の表し方を替える釦も出す(X-20)。ほかの部品の面に結び付けた
 * 作図面が在れば、その更新・置き換え・解除の欄も出す。表示・抑制・差し替えと付属の部品の取り外しは行の品書き(AssemblyTree.tsx)
 * から選ぶ。部分組立の行なら、その配置の動きの欄(SubAssemblyJointControls)は区画(AssemblyPropertyPanel.tsx)が続けて出す。
 */
import {
  contextTargetsOccurrence, jointOccurrencePath, nestedComponentEditScope, partFileOf, type ComponentSource, type PartLibrary,
} from '@pointercad/model';

import { t } from '../i18n/t.js';
import { useAppStore } from '../store/useAppStore.js';
import { AssemblyContextReferenceForm } from './AssemblyContextReferenceForm.js';
import { catalogSourceLabel } from './catalogFamilyChoices.js';
import { ComponentLookForm } from './ComponentLookForm.js';
import { ComponentRepresentationControls } from './ComponentRepresentationControls.js';
import { ConfirmedP11LengthOptions, MeasuredSpringOptions, MeasuredSteelStockOptions, PulleyDimensionOptions,
  ShaftOrCouplingOptions } from './MeasuredSpringOptions.js';

/** 区画の「元のファイル」の欄。部品はファイル名、規格部品は族と呼び、部分組立は定義の名前(無ければ参照の名)。 */
export function componentSourceLabel(library: PartLibrary, source: ComponentSource): string {
  return source.kind === 'part'
    ? partFileOf(library, source.partRef)?.fileName ?? source.partRef
    : source.kind === 'standardPart'
      ? catalogSourceLabel(source)
      : library.assemblies?.get(source.assemblyRef)?.name ?? source.assemblyRef;
}

export function NestedComponentSection(props: { readonly path: readonly string[] }): React.JSX.Element | null {
  const document = useAppStore(state => state.assembly);
  const library = useAppStore(state => state.assemblyLibrary);
  const scope = document === null ? null : nestedComponentEditScope(document, library, props.path);
  if (document === null || scope === null) return null;
  const { component } = scope;
  const { source } = component;
  const path = jointOccurrencePath(props.path);
  return (
    <section className="pcad-section" data-testid="assembly-nested-component" data-nested-path={props.path.join('/')}>
      <h3 className="pcad-section__title">{t('assembly.property.componentSection')}</h3>
      <p>{t('propertyPanel.assemblyNested.scope')}</p>
      <p>{t('propertyPanel.assemblyNested.openGuide')}</p>
      <dl className="pcad-property-list">
        <dt>{t('assembly.property.name')}</dt><dd>{component.name}</dd>
        <dt>{t('assembly.property.visible')}</dt><dd>{t(component.visible ? 'assembly.property.yes' : 'assembly.property.no')}</dd>
        <dt>{t('assembly.property.material')}</dt><dd>{component.materialId ?? t('assembly.property.unset')}</dd>
        <dt>{t('assembly.property.sourceFile')}</dt><dd>{componentSourceLabel(library, component.source)}</dd>
      </dl>
      <ComponentLookForm document={document} component={component} path={props.path} />
      {path === null || document.contextReferences?.some(link => contextTargetsOccurrence(link, path)) !== true ? null
        : <AssemblyContextReferenceForm key={`context:${JSON.stringify(path)}`} componentId={path[0]} path={path} />}
      {source.kind !== 'standardPart' ? null : <>
        <MeasuredSpringOptions componentId={component.id} source={source} path={props.path} />
        <MeasuredSteelStockOptions componentId={component.id} source={source} path={props.path} />
        <ShaftOrCouplingOptions componentId={component.id} source={source} path={props.path} />
        <ConfirmedP11LengthOptions componentId={component.id} source={source} path={props.path} />
        <PulleyDimensionOptions componentId={component.id} source={source} path={props.path} />
        <ComponentRepresentationControls component={component} allOnly />
      </>}
    </section>
  );
}
