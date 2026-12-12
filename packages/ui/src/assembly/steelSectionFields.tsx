import type { SteelSectionCatalog } from '@pointercad/model';

import { t } from '../i18n/t.js';
import { STEEL_SECTION_ENTRIES, structuralPartChoices, type StructuralMaterialChoice } from './standardPartPicker.js';

/** 鋼材の窓の断面と鋼種の欄が読む値と受け口（StandardPartPicker の今の 2 つの状態のまま。保存の形は変えない）。 */
interface SteelSectionFieldsProps {
  readonly steelMaterial: StructuralMaterialChoice;
  readonly activeShape: SteelSectionCatalog | undefined;
  readonly setSteelMaterial: (next: StructuralMaterialChoice) => void;
  readonly setSteelShape: (next: SteelSectionCatalog) => void;
  readonly setChoiceKey: (key: string) => void;
  readonly setError: (error: null) => void;
}

const UNSPECIFIED = 'unspecified' as const;

/**
 * 鋼材の窓の断面形状と鋼種の欄（X-01）。断面を先に選び、鋼種はその断面の行を持つ物だけを後の欄に並べる（1 つなら決まる）。
 * 鋼管は名前で分けた行（配管用〔ガス管〕・一般構造用・ステンレス）なので、鋼種は 1 つに決まる。
 * 鋼種を指定しない今までの形鋼の行は、断面の欄の最後の選択肢から選ぶ（鋼種の欄は出さない）。
 * 単体の検査が欄をたどれるよう、部品ではなく描く関数にする（renderStandardPartFields と同じ形）。
 */
export function steelSectionFields({ steelMaterial, activeShape, setSteelMaterial, setSteelShape, setChoiceKey, setError }:
SteelSectionFieldsProps): React.JSX.Element {
  const entry = steelMaterial === UNSPECIFIED ? undefined
    : STEEL_SECTION_ENTRIES.find((item) => item.catalog === activeShape && item.grades.some((grade) => grade === steelMaterial));
  const choose = (material: StructuralMaterialChoice, shape: SteelSectionCatalog | undefined): void => {
    setSteelMaterial(material);
    if (shape !== undefined) setSteelShape(shape);
    setChoiceKey(structuralPartChoices(material, shape)[0].key);
    setError(null);
  };
  return <>
    <label className="pcad-field">
      <span className="pcad-field__label">{t('assembly.steel.shape')}</span>
      <select className="pcad-field__input" title={t('assembly.steel.shapeGuide')} value={entry?.value ?? UNSPECIFIED}
        onChange={(event) => {
          const value = event.currentTarget.value;
          if (value === UNSPECIFIED) { choose(UNSPECIFIED, undefined); return; }
          const next = STEEL_SECTION_ENTRIES.find((item) => item.value === value);
          const grade = next?.grades.find((item) => item === steelMaterial) ?? next?.grades[0];
          if (next !== undefined && grade !== undefined) choose(grade, next.catalog);
        }}>
        {STEEL_SECTION_ENTRIES.map((item) => <option key={item.value} value={item.value}>{t(item.labelKey)}</option>)}
        <option value={UNSPECIFIED}>{t('assembly.steel.unspecified')}</option>
      </select>
    </label>
    {entry === undefined ? null : <label className="pcad-field">
      <span className="pcad-field__label">{t('assembly.steel.material')}</span>
      <select className="pcad-field__input" title={t('assembly.steel.materialGuide')} value={steelMaterial}
        onChange={(event) => {
          const next = entry.grades.find((grade) => grade === event.currentTarget.value);
          if (next !== undefined) choose(next, entry.catalog);
        }}>
        {entry.grades.map((grade) => <option key={grade} value={grade}>{grade}</option>)}
      </select>
    </label>}
  </>;
}
