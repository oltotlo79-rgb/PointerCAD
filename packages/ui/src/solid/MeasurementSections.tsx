import { expressionErrorMessage } from '../sketch/expressionErrorText.js';
import { useId } from 'react';
import { magnitudeAtLeast, DENSITY_MATERIALS, formatMass, type AppearanceSpec } from '@pointercad/model';
import { AppearanceMenu } from '../appearance/AppearanceMenu.js';
import { t, type MessageKey } from '../i18n/t.js';
import { evaluateFieldSource, isPendingFieldError, useFieldUnits } from '../shell/propertyFieldUnits.js';
import type { PartMeasureReadiness } from '../sketch/sketchMeasure.js';
import { useAppStore } from '../store/useAppStore.js';
import { measureKindLabel, measurementProvenanceLabel } from './measure.js';
import {
  defaultDensityMaterialId, densityOf, describeMeasureKinds, describeMeasureTargets,
  formatMeasurePoint, formatMeasureValue, formatMoments, isValidDensity, massPropertiesView, shortNumber,
} from './measureCommands.js';
import { formatArea, formatVolume, AREA_UNIT_KEYS, VOLUME_UNIT_KEYS } from './measureFormatting.js';

/**
 * 質量の画面の文字(有効 6 桁。UI の点検の指摘 26)。kg と g の境目は model の formatMass と同じ 1000 g。
 * 全桁は formatMass(説明の title)で出す。計算の中の値は変えない。
 */
function massText(grams: number): string {
  return magnitudeAtLeast(grams, 1000) ? `${shortNumber(grams / 1000)} kg` : `${shortNumber(grams)} g`;
}

/**
 * 質量の材料 19 種の見出し(`densityMaterials.ts` の `DENSITY_MATERIALS` と同じ id)。
 *
 * **id は `string`**(木材が `wood-<樹種>` で作られる合成の id なので、model 側にも
 * 合併型が無い)ので、`Record<string, MessageKey>` で持ち、引けなかった id は
 * 呼び出し側が既定の材料へ落とす。文言は `ja.json` の `material.*`。
 */
const DENSITY_MATERIAL_LABEL_KEYS: Readonly<Record<string, MessageKey>> = {
  steel: 'material.steel',
  stainless: 'material.stainless',
  aluminum: 'material.aluminum',
  brass: 'material.brass',
  copper: 'material.copper',
  titanium: 'material.titanium',
  abs: 'material.abs',
  pc: 'material.pc',
  nylon: 'material.nylon',
  acrylic: 'material.acrylic',
  pla: 'material.pla',
  glass: 'material.glass',
  rubber: 'material.rubber',
  'wood-hinoki': 'material.wood-hinoki',
  'wood-sugi': 'material.wood-sugi',
  'wood-oak': 'material.wood-oak',
  'wood-walnut': 'material.wood-walnut',
  'wood-teak': 'material.wood-teak',
  'wood-maple': 'material.wood-maple',
};

/** 材料の見出しキー。知らない id は既定の材料(鋼)の見出しにする。溶接のビードの材質の選択(`FilletWeldPopover`)も使う。 */
export function densityMaterialLabelKey(id: string): MessageKey {
  return DENSITY_MATERIAL_LABEL_KEYS[id] ?? 'material.steel';
}

/**
 * 「測定」の節(FR-1102、要件§7.1)。
 *
 * 出すのは 3 つと 1 ボタン。**選んでいるもの / 測れるもの / 結果 / 「測り直す」**。
 * 測る 1 手はストアの `measureSelection`(判断は `solid/measureCommands.ts`)1 か所に
 * あるので、ツールバーの「測る」を押したときとまったく同じ道を通る。
 *
 * **結果はモデルを変えるまで残る**(FR-1102)ので、選び直しても消えない。
 * だから「選んでいるもの」と「結果」が食い違うことがあり、結果には**何を測った値か**
 * (種類の見出し)を必ず添える。消したいときは Esc。
 */
export function MeasureSection({
  readiness,
}: {
  readonly readiness: PartMeasureReadiness;
}): React.JSX.Element {
  const measurement = useAppStore((state) => state.measurement);
  const unit = useAppStore(state => state.displaySettings.lengthUnit);
  const request = useAppStore(state => state.measurementRequest);
  return (
    <div className="pcad-section">
      <h3 className="pcad-section__title">{t('propertyPanel.sectionMeasure')}</h3>
      <dl className="pcad-properties">
        <dt className="pcad-properties__key">{t('propertyPanel.measureTargets')}</dt>
        <dd className="pcad-properties__value">
          {readiness.ready
            ? describeMeasureTargets(readiness.targets)
            : (readiness.message ?? '')}
        </dd>
        <dt className="pcad-properties__key">{t('propertyPanel.measureKinds')}</dt>
        <dd className="pcad-properties__value">
          {readiness.ready ? describeMeasureKinds(readiness.kinds) : ''}
        </dd>
        <dt className="pcad-properties__key">{t('propertyPanel.measureResult')}</dt>
        <dd className="pcad-properties__value"
          title={measurement === null ? undefined : formatMeasureValue(measurement.result, unit, 'full')}>
          {measurement === null
            ? t('propertyPanel.measureNotYet')
            : `${measureKindLabel(measurement.result.kind)}: ${formatMeasureValue(measurement.result, unit)}`}
        </dd>
        {measurement?.targetNames !== undefined && <>
          <dt className="pcad-properties__key">{t('propertyPanel.measureResultTargets')}</dt>
          <dd className="pcad-properties__value">{measurement.targetNames.join(' / ')}</dd>
        </>}
      </dl>
      {measurement !== null && <p className="pcad-panel__note" data-measure-provenance={measurement.result.provenance ?? 'unknown'}>
        {t('measureProvenance.label')}: {measurementProvenanceLabel(measurement.result.provenance)}
      </p>}
      <p className="pcad-panel__note">{t('propertyPanel.measurePrecisionSource')}</p>
      <p className="pcad-panel__note">{t('propertyPanel.measurePrecisionLimits')}</p>
      {request !== null && <p className="pcad-panel__note" role="status">{t('propertyPanel.measurePending')}</p>}
      <div className="pcad-appearance__actions">
        {request !== null && <button type="button" className="pcad-button"
          title={t('propertyPanel.measureCancelTooltip')}
          onClick={() => { useAppStore.getState().clearMeasurement(); }}>
          {t('propertyPanel.measureCancel')}
        </button>}
        <button
          type="button"
          className="pcad-button"
          title={t('propertyPanel.measureAgainTooltip')}
          disabled={!readiness.ready}
          onClick={() => {
            useAppStore.getState().measureSelection();
          }}
        >
          {t('propertyPanel.measureAgain')}
        </button>
      </div>
    </div>
  );
}

/**
 * 「質量特性」の節(FR-1101)。立体を 1 つ選んで
 * いるときだけ出す。
 *
 * **材料と密度はストアの一時入力が持つ**(文書には保存しない)。密度を変えるたびに文書が変わると
 * 取り消しの段が積まれ、形が変わっていないのに再計算の判定を通ることになるため
 * (rules/04-設計の規律.md「導出できるものは保存しない」)。一時入力は文書と立体に
 * ひも付き、別の立体ではその外観のプリセットに対応する材料から始まる。
 *
 * 体積・重心・慣性モーメントはカーネルが測った密度なしの値で、**密度の掛け算は model の
 * 関数だけ**を通す(`massPropertiesView` → `massFromVolume` / `inertiaWithDensity`。
 * 密度の掛け算は model の 1 か所)。
 */
export function MassPropertiesSection({
  spec,
}: {
  readonly spec: AppearanceSpec;
}): React.JSX.Element {
  const massProperties = useAppStore((state) => state.massProperties);
  const units = useFieldUnits();
  const documentId = useAppStore(state => state.document.id);
  const selectedId = useAppStore(state => state.selection.length === 1 ? state.selection[0] : null);
  const draft = useAppStore(state => state.massDensityDraft);
  const bodyFeatureId = selectedId ?? massProperties?.bodyFeatureId ?? null;
  const currentDraft = draft?.documentId === documentId && draft.bodyFeatureId === bodyFeatureId ? draft : null;
  const materialId = currentDraft?.materialId
    ?? defaultDensityMaterialId(spec.preset, spec.pattern.kind === 'woodGrain' ? spec.pattern.species : null);
  const densitySource = currentDraft?.source ?? String(densityOf(materialId));
  const densityId = useId();
  const messageId = useId();
  const otherTarget = massProperties !== null && bodyFeatureId !== massProperties.bodyFeatureId;

  const evaluated = evaluateFieldSource(densitySource, 'ratio', false, units);
  const pending = !evaluated.ok && isPendingFieldError(evaluated.error);
  const density = evaluated.ok && isValidDensity(evaluated.value.value) ? evaluated.value.value : null;
  const hasError = density === null && !pending;
  const view = massProperties === null || otherTarget || density === null ? null : massPropertiesView(massProperties, density);

  return (
    <div className="pcad-section">
      <h3 className="pcad-section__title">{t('propertyPanel.sectionMassProperties')}</h3>
      <AppearanceMenu
        groupLabelKey="propertyPanel.massMaterial"
        value={materialId}
        options={DENSITY_MATERIALS.map((material) => ({
          value: material.id,
          labelKey: densityMaterialLabelKey(material.id),
        }))}
        onChoose={(value) => {
          // 材料を選び直したら、密度の欄もその材料の値へ戻す(打った式は上書きされる)。
          useAppStore.getState().setMassDensityDraft({ documentId, bodyFeatureId, materialId: value, source: String(densityOf(value)) });
        }}
      />
      <div className="pcad-coordinate__fields">
        <div className={hasError ? 'pcad-field pcad-field--error' : 'pcad-field'}>
          <label htmlFor={densityId} className="pcad-field__label" title={t('propertyPanel.massDensity')}>
            {t('propertyPanel.massDensity')}
          </label>
          <input
            id={densityId}
            aria-describedby={messageId}
            className="pcad-field__input"
            type="text"
            inputMode="text"
            autoComplete="off"
            spellCheck={false}
            value={densitySource}
            aria-invalid={hasError}
            title={t('propertyPanel.massDensity')}
            onChange={(event) => {
              useAppStore.getState().setMassDensityDraft({ documentId, bodyFeatureId, materialId, source: event.target.value });
            }}
          />
          <span className="pcad-field__unit">
            {t('propertyPanel.unitGramPerCubicCentimeter')}
          </span>
          <p
            id={messageId}
            className={
              hasError ? 'pcad-field__message pcad-field__message--error' : 'pcad-field__message'
            }
          >
            {!evaluated.ok ? expressionErrorMessage(evaluated.error) : density === null
              ? t('propertyPanel.massDensityPositive') : `= ${evaluated.value.display}`}
          </p>
        </div>
      </div>
      {massProperties === null || otherTarget ? (
        <p className="pcad-panel__note">{t(otherTarget ? 'propertyPanel.massOtherTarget' : 'propertyPanel.massNotYet')}</p>
      ) : (<>
        <p className="pcad-panel__note" data-measure-provenance={massProperties.provenance ?? 'unknown'}>
          {t('measureProvenance.label')}: {measurementProvenanceLabel(massProperties.provenance)}
        </p>
        <dl className="pcad-properties">
          <dt className="pcad-properties__key">{t('propertyPanel.massVolume')}</dt>
          <dd className="pcad-properties__value"
            title={`${formatVolume(massProperties.volume, units.lengthUnit, 'full')} ${t(VOLUME_UNIT_KEYS[units.lengthUnit])}`}>
            {`${formatVolume(massProperties.volume, units.lengthUnit, shortNumber)} ${t(VOLUME_UNIT_KEYS[units.lengthUnit])}`}
          </dd>
          <dt className="pcad-properties__key">{t('propertyPanel.massArea')}</dt>
          <dd className="pcad-properties__value"
            title={`${formatArea(massProperties.area, units.lengthUnit, 'full')} ${t(AREA_UNIT_KEYS[units.lengthUnit])}`}>
            {`${formatArea(massProperties.area, units.lengthUnit, shortNumber)} ${t(AREA_UNIT_KEYS[units.lengthUnit])}`}
          </dd>
          <dt className="pcad-properties__key">{t('propertyPanel.massMass')}</dt>
          <dd className="pcad-properties__value" title={view === null ? undefined : formatMass(view.mass)}>
            {view === null ? t('propertyPanel.massUncomputed') : massText(view.mass)}
          </dd>
          <dt className="pcad-properties__key">{t('propertyPanel.massCentre')}</dt>
          <dd className="pcad-properties__value" title={formatMeasurePoint(massProperties.centreOfMass, units.lengthUnit, 'full')}>
            {formatMeasurePoint(massProperties.centreOfMass, units.lengthUnit)}
          </dd>
          <dt className="pcad-properties__key">{t('propertyPanel.massInertia')}</dt>
          <dd className="pcad-properties__value" title={view === null ? undefined : formatMoments(view.moments, 'full')}>
            {view === null ? t('propertyPanel.massUncomputed') : formatMoments(view.moments)}
          </dd>
        </dl>
      </>)}
      {density === null && <p className="pcad-panel__note" role="status">
        {t(pending ? 'mathGeometry.status.pending' : 'propertyPanel.massDensityInvalid')}
      </p>}
    </div>
  );
}
