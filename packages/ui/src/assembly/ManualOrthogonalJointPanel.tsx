import { useState } from 'react';

import {
  planManualOrthogonalJoint, registerManualOrthogonalJoint, swapManualOrthogonalJoint,
  type ManualOrthogonalEnd, type ManualOrthogonalJoint,
} from '@pointercad/model';

import { t, type MessageKey } from '../i18n/t.js';
import { useAppStore } from '../store/useAppStore.js';

interface EndFields {
  readonly end: ManualOrthogonalEnd['end'];
  readonly distance: string;
}

const INITIAL: EndFields = { end: 'end', distance: '' };

function EndInput({ title, value, update }: { readonly title: MessageKey; readonly value: EndFields;
  readonly update: (value: EndFields) => void }): React.JSX.Element {
  return <fieldset>
    <legend>{t(title)}</legend>
    <select aria-label={t(title)} title={t('assembly.manualJoint.endGuide')} value={value.end}
      onChange={(event) => update({ ...value, end: event.currentTarget.value === 'start' ? 'start' : 'end' })}>
      <option value="start">{t('assembly.manualJoint.start')}</option>
      <option value="end">{t('assembly.manualJoint.end')}</option>
    </select>
    <label>{t('assembly.manualJoint.setback')}
      <input type="number" min="0" step="any" title={t('assembly.manualJoint.setbackGuide')} value={value.distance}
        onChange={(event) => update({ ...value, distance: event.currentTarget.value })} />
    </label>
  </fieldset>;
}

export function ManualOrthogonalJointPanel(): React.JSX.Element | null {
  const document = useAppStore((state) => state.assembly);
  const selection = useAppStore((state) => state.selection);
  const [first, setFirst] = useState(INITIAL);
  const [second, setSecond] = useState(INITIAL);
  const [inverted, setInverted] = useState(false);
  const [refused, setRefused] = useState(false);
  if (!document) return null;
  const selected = document.components.filter(({ id }) => selection.includes(id));
  if (selected.length === 0 || selected.length > 2) return null;
  const ids = new Set(selected.map(({ id }) => id));
  const existing = document.manualOrthogonalJoints?.find(({ through, inserted }) => selected.length === 1
    ? ids.has(through.componentId) || ids.has(inserted.componentId)
    : ids.has(through.componentId) && ids.has(inserted.componentId));
  const canSwapFromSelection = !existing || selected.length === 2 || ids.has(existing.inserted.componentId);
  const names = new Map(document.components.map(({ id, name }) => [id, name]));
  const [a, b] = selected;
  if (!existing && (!a || !b || selected.some(({ source }) => source.kind !== 'standardPart'
    || source.catalog !== 'catalogItem' || source.options.family !== 'aluminum-square-pipe'))) return null;
  const selectedThrough = inverted ? b : a;
  const selectedInserted = inverted ? a : b;

  const submit = (operation: 'register' | 'swap' | 'remove'): void => {
    const state = useAppStore.getState();
    if (state.assembly !== document || state.selection !== selection || state.assemblyReplacementBusy) return;
    const request: ManualOrthogonalJoint | null = selectedThrough && selectedInserted ? {
      through: { componentId: selectedThrough.id, end: first.end, setback: Number(first.distance) },
      inserted: { componentId: selectedInserted.id, end: second.end, setback: Number(second.distance) },
    } : null;
    const next = operation === 'register' ? request && registerManualOrthogonalJoint(document, request)
      : existing === undefined ? null : operation === 'swap'
        ? canSwapFromSelection ? swapManualOrthogonalJoint(document, existing) : null
        : { ...document, manualOrthogonalJoints: document.manualOrthogonalJoints?.filter((entry) => entry !== existing) ?? [] };
    setRefused(next === null);
    if (!next) return;
    state.applyAssembly(next);
    useAppStore.getState().setSelection(selected.map(({ id }) => id));
  };
  const preview = existing && canSwapFromSelection ? planManualOrthogonalJoint(document, existing) : null;
  return <details open={existing !== undefined}>
    <summary>{t('assembly.manualJoint.title')}</summary>
    {existing ? <>
      <ul>{preview?.cuts.map(({ componentId, previousLength, length }) =>
        <li key={componentId}>{names.get(componentId)} {previousLength.toFixed(2)} → {length.toFixed(2)} mm</li>)}</ul>
      <button type="button" title={t('assembly.manualJoint.swapGuide')} disabled={!preview} onClick={() => submit('swap')}>
        {t(selected.length === 1 ? 'assembly.manualJoint.makeThrough' : 'assembly.manualJoint.swap')}
      </button>
      <button type="button" title={t('assembly.manualJoint.removeGuide')} onClick={() => submit('remove')}>
        {t('assembly.manualJoint.remove')}
      </button>
    </> : selectedThrough && selectedInserted && b ? <>
      <p>{t('assembly.manualJoint.instructions')}</p>
      <label>{t('assembly.manualJoint.first')}
        <select title={t('assembly.manualJoint.firstGuide')} value={selectedThrough.id}
          onChange={(event) => setInverted(event.currentTarget.value === b.id)}>
          {selected.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select>
      </label>
      <p>{t('assembly.manualJoint.second')} {selectedInserted.name}</p>
      <EndInput title="assembly.manualJoint.first" value={first} update={setFirst} />
      <EndInput title="assembly.manualJoint.second" value={second} update={setSecond} />
      <button type="button" title={t('assembly.manualJoint.registerGuide')} onClick={() => submit('register')}>
        {t('assembly.manualJoint.register')}
      </button>
    </> : null}
    {(refused || (existing && canSwapFromSelection && !preview)) && <p role="status">{t('assembly.manualJoint.invalid')}</p>}
  </details>;
}
