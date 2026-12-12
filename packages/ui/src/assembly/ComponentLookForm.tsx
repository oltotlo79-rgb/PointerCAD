/**
 * 置いた部品の材質と色の欄(W-03)。プロパティ区画の部品の節に置く。材質を選ぶ・色見本を押す・「部品の色に戻す」を押すと、
 * その 1 回で文書を入れる(元に戻す 1 回で戻る。部品表の材質と体積から出す質量、3D の色がそのまま替わる)。中身の計算は
 * componentLook.ts。材質の欄は、部分組立と、族が 1 個の質量を持つ部品(密度が質量に効かない)には出さない(componentMaterialEditable)。
 * ほかの操作の途中(計算・置く・合わせる・引っぱる)は押せない(部品を回す欄と同じ条件)。
 */
import { DENSITY_MATERIALS, type AssemblyComponent, type AssemblyDocument } from '@pointercad/model';

import { FACE_COLORS } from '../appearance/appearancePropertyValues.js';
import { t } from '../i18n/t.js';
import { densityMaterialLabelKey } from '../solid/MeasurementSections.js';
import { useAppStore } from '../store/useAppStore.js';
import { applyComponentLook, componentMaterialEditable, type ComponentLookChange } from './componentLook.js';
import { componentRotationBusy } from './componentRotationOpen.js';

interface LookProps {
  readonly document: AssemblyDocument;
  readonly component: AssemblyComponent;
}

export function ComponentLookForm({ document, component }: LookProps): React.JSX.Element {
  const busy = useAppStore(componentRotationBusy);
  const color = component.appearance?.color ?? null;
  const apply = (change: ComponentLookChange): void => { applyComponentLook(document, component.id, change); };
  return (
    <div className="pcad-coupling-form" role="group" aria-label={t('propertyPanel.assemblyLook.title')}>
      {componentMaterialEditable(component) ? <label className="pcad-field">
        <span className="pcad-field__label">{t('propertyPanel.assemblyLook.material')}</span>
        <select className="pcad-field__input" data-testid="assembly-component-material" disabled={busy}
          title={t('propertyPanel.assemblyLook.materialGuide')} value={component.materialId ?? ''}
          onChange={(event) => {
            const value = event.currentTarget.value;
            apply({ kind: 'material', materialId: value === '' ? null : value });
          }}>
          <option value="">{t('propertyPanel.assemblyLook.materialInherit')}</option>
          {DENSITY_MATERIALS.map((material) => <option key={material.id} value={material.id}>
            {t(densityMaterialLabelKey(material.id))}</option>)}
        </select>
      </label> : null}
      <div className="pcad-choice">
        <span className="pcad-choice__label">{t('propertyPanel.assemblyLook.color')}</span>
        <div className="pcad-swatches" role="group" aria-label={t('propertyPanel.assemblyLook.color')}>
          {FACE_COLORS.map((swatch, index) => <button key={swatch} type="button" className={`pcad-swatch pcad-swatch--${String(index + 1)}`}
            data-testid="assembly-component-color" aria-pressed={color === swatch} aria-label={swatch} disabled={busy}
            title={t('propertyPanel.assemblyLook.colorGuide')}
            onClick={() => { apply({ kind: 'color', color: swatch }); }} />)}
        </div>
        <button type="button" className="pcad-button" data-testid="assembly-component-color-clear" disabled={busy || color === null}
          title={t('propertyPanel.assemblyLook.colorClearGuide')}
          onClick={() => { apply({ kind: 'color', color: null }); }}>
          {t('propertyPanel.assemblyLook.colorClear')}</button>
      </div>
    </div>
  );
}
