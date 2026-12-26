import { driveTransmission, type DriveRecord } from '@pointercad/model';
import { useState } from 'react';
import { driveOccurrences } from '../assembly/driveOccurrences.js';
import { occurrenceComponentName } from '../assembly/mateTargetOccurrence.js';
import { t } from '../i18n/t.js';
import { displayNumber } from '../sketch/numericInputPresentation.js';
import { useAppStore } from '../store/useAppStore.js';
import type { BeamSession } from './beamSession.js';
import { beamSourceIsCurrent, captureBeamSource } from './beamSource.js';
import { replacedEndForce } from './transmissionReplacement.js';

function numeric(text: string): number | null {
  if (text.trim() === '') return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

/** 有効 6 桁の表示(利用者の決定 2026-11-14。1 か所の displayNumber)。 */
function display(value: number): string {
  return displayNumber(value).text;
}

/** 値の欄。全部の桁はマウスを載せた時の説明に出す。 */
function Shown({ values }: { readonly values: readonly number[] }): React.JSX.Element {
  return <dd title={values.map(value => displayNumber(value).full).join(' / ')}>{values.map(display).join(' / ')}</dd>;
}

export function BeamTransmissionLoad({ session }: { readonly session: BeamSession }): React.JSX.Element {
  const state = useAppStore();
  const [recordId, setRecordId] = useState('');
  const [driver, setDriver] = useState<0 | 1>(0);
  const [shaft, setShaft] = useState<0 | 1>(0);
  const [rpm, setRpm] = useState('');
  const [power, setPower] = useState('');
  const [slack, setSlack] = useState('');
  const [tightSpan, setTightSpan] = useState<0 | 1 | null>(null);
  const [memberId, setMemberId] = useState('');
  const [end, setEnd] = useState<'start' | 'end' | ''>('');
  const [replaced, setReplaced] = useState<readonly [string, string, string] | null>(null);
  const document = state.assembly;
  const snapshot = captureBeamSource(state);
  const records = document?.drives ?? [];
  const record = records.find(entry => entry.id === recordId);
  const driverRpm = numeric(rpm);
  const result = snapshot !== null && record !== undefined && driverRpm !== null
    ? driveTransmission(snapshot.document, snapshot.resolved.placements, record,
      { driver, driverRpm, shaft, powerKw: numeric(power), slackTensionN: numeric(slack), tightSpan },
      driveOccurrences(snapshot.resolved, snapshot.library)) : null;
  const member = session.members.find(entry => entry.id === memberId);
  const chain = record?.kind === 'rollerChain';
  function wheelLabel({ componentId, path }: DriveRecord['members'][number]): string {
    return occurrenceComponentName(document, state.assemblyView?.resolved, [componentId, ...(path ?? [])]);
  }
  function transfer(): void {
    const current = useAppStore.getState();
    if (snapshot === null || !beamSourceIsCurrent(snapshot, current) || current.beamSession !== session
      || result?.force == null || member === undefined || end === '') return;
    const values = member.values;
    setReplaced(replacedEndForce([values[`${end}Fx`], values[`${end}Fy`], values[`${end}Fz`]], result.force));
    current.editBeam({ kind: 'transmission-force', memberId, end, force: result.force });
  }
  return <fieldset>
    <legend>{t('beam.transmission.title')}</legend>
    <label>{t('beam.transmission.drive')}<select title={t('beam.transmission.drive')} value={recordId} onChange={event => {
      setRecordId(event.target.value);
      setTightSpan(null);
    }}>
      <option value="">{t('beam.transmission.choose')}</option>
      {records.map(entry => <option key={entry.id} value={entry.id}>
        {entry.members.map(wheelLabel).join(' / ')} · {entry.designation.profile}
      </option>)}
    </select></label>
    {record === undefined ? null : <>
      <label>{t('beam.transmission.driver')}<select title={t('beam.transmission.driver')} value={driver} onChange={event => {
        setDriver(event.target.value === '1' ? 1 : 0);
        setTightSpan(null);
      }}>
        {record.members.map((wheel, index) => <option key={index} value={index}>{wheelLabel(wheel)}</option>)}
      </select></label>
      <label>{t('beam.transmission.rpm')}<input type="number" title={t('beam.transmission.rpm')} step="any" min="0" value={rpm}
        onChange={event => setRpm(event.target.value)} /></label>
      {chain ? <p>{t('beam.transmission.chain')}</p> : <>
        <p>{t('beam.transmission.help')}</p>
        <label>{t('beam.transmission.power')}<input type="number" title={t('beam.transmission.power')} step="any" min="0" value={power}
          onChange={event => setPower(event.target.value)} /></label>
        <label>{t('beam.transmission.slack')}<input type="number" title={t('beam.transmission.slack')} step="any" min="0" value={slack}
          onChange={event => setSlack(event.target.value)} /></label>
        <label>{t('beam.transmission.shaft')}<select title={t('beam.transmission.shaft')} value={shaft} onChange={event => {
          setShaft(event.target.value === '1' ? 1 : 0);
          setTightSpan(null);
        }}>
          {record.members.map((wheel, index) => <option key={index} value={index}>{wheelLabel(wheel)}</option>)}
        </select></label>
        <label>{t('beam.transmission.tight')}<select title={t('beam.transmission.tight')} value={tightSpan ?? ''} onChange={event => {
          const value = event.target.value;
          setTightSpan(value === '' ? null : value === '1' ? 1 : 0);
        }}>
          <option value="">{t('beam.transmission.choose')}</option>
          {result?.spans.map((span, index) => span === null ? null
            : <option key={index} value={index}>{t(index === 0 ? 'beam.transmission.spanOne' : 'beam.transmission.spanTwo')}
              {' · ('}{span.contact.map(display).join(' / ')}{') → ('}{span.otherContact.map(display).join(' / ')}{')'}
            </option>)}
        </select></label>
      </>}
      {result === null ? <p>{t('beam.transmission.missing')}</p> : <dl>
        <dt>{t('beam.transmission.ratio')}</dt><Shown values={[result.ratio]} />
        <dt>{t('beam.transmission.driven')}</dt><Shown values={[result.drivenRpm]} />
        <dt>{t('beam.transmission.speed')}</dt><Shown values={[result.speedMps]} />
        {result.effectiveTensionN === null ? null : <><dt>{t('beam.transmission.effective')}</dt><Shown values={[result.effectiveTensionN]} /></>}
        {result.force === null ? null : <><dt>{t('beam.transmission.force')}</dt><Shown values={result.force} /></>}
      </dl>}
      {chain ? null : <>
        <label>{t('beam.transmission.member')}<select title={t('beam.transmission.member')} value={memberId} onChange={event => {
          setMemberId(event.target.value);
          setEnd('');
          setReplaced(null);
        }}>
          <option value="">{t('beam.transmission.choose')}</option>
          {session.members.map(entry => <option key={entry.id} value={entry.id}>{entry.occurrence.label}</option>)}
        </select></label>
        <label>{t('beam.transmission.end')}<select title={t('beam.transmission.end')} value={end} onChange={event => {
          const value = event.target.value;
          setEnd(value === 'start' || value === 'end' ? value : '');
          setReplaced(null);
        }}>
          <option value="">{t('beam.transmission.choose')}</option>
          <option value="start">{t('beam.transmission.startPoint')}</option>
          <option value="end">{t('beam.transmission.endPoint')}</option>
        </select></label>
        <button type="button" disabled={result?.force == null || member === undefined || end === ''} onClick={transfer}
          title={t('beam.transmission.guide.transfer')}>{t('beam.transmission.transfer')}</button>
        {replaced === null ? null : <p role="status" data-testid="beam-transmission-replaced">
          {t('beam.transmission.replaced').replace('{previous}', replaced.join(' / '))}</p>}
      </>}
    </>}
  </fieldset>;
}
