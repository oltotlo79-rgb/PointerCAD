import { PRODUCT_CATALOG_REGISTRY } from '@pointercad/model';

import { t } from '../i18n/t.js';
import { familyKindKey } from './catalogFamilyChoices.js';

const registeredKinds = new Map([
  ['hex-bolt-main', 'hexBolt'],
  ['socket-head-cap-screw', 'socketHeadCapScrew'],
  ['cross-recessed-pan-head-screw', 'panHeadScrew'],
  ['spring-washer-number2', 'springWasher'],
  ['spring-washer-number3', 'springWasher'],
] as const);

export function standardKindForFamily(id: string): string | undefined {
  for (const [family, kind] of registeredKinds) {
    if (family === id) return kind;
  }
  return undefined;
}

export function StandardPartVariant({ category, familyId, onChange }: {
  readonly category: string;
  readonly familyId?: string;
  readonly onChange: (familyId: string | null) => void;
}): React.JSX.Element | null {
  const entries = PRODUCT_CATALOG_REGISTRY.entries.filter(({ id }) => standardKindForFamily(id) === category);
  if (entries.length === 0) return null;
  return <label className="pcad-field">
    <span className="pcad-field__label">{t('assembly.standardPart.variant')}</span>
    <select className="pcad-field__input" data-standard-part-variant value={familyId ?? ''} title={t('assembly.standardPart.variantGuide')}
      onChange={(event) => {
        const id = event.currentTarget.value;
        if (id === '' || entries.some((entry) => entry.id === id)) onChange(id || null);
      }}>
      <option value="">{t('assembly.standardPart.legacyVariant')}</option>
      {entries.map(({ id, kindKey }) => <option key={id} value={id}>
        {t('assembly.standardPart.registeredVariant').replace('{kind}', t(familyKindKey(kindKey)))}
      </option>)}
    </select>
  </label>;
}
