import { WORKER_HEIGHTS_MM, type WorkerJoint } from '@pointercad/model';

import { t, type MessageKey } from '../i18n/t.js';
import { validWorkerPoseNumber, type WorkerPoseInput } from './workerPoseInput.js';

const JOINT_KEYS: Readonly<Record<WorkerJoint, MessageKey>> = {
  neck: 'assembly.worker.neck',
  leftShoulder: 'assembly.worker.leftShoulder', leftElbow: 'assembly.worker.leftElbow',
  leftWrist: 'assembly.worker.leftWrist', leftHip: 'assembly.worker.leftHip',
  leftKnee: 'assembly.worker.leftKnee', leftAnkle: 'assembly.worker.leftAnkle',
  rightShoulder: 'assembly.worker.rightShoulder', rightElbow: 'assembly.worker.rightElbow',
  rightWrist: 'assembly.worker.rightWrist', rightHip: 'assembly.worker.rightHip',
  rightKnee: 'assembly.worker.rightKnee', rightAnkle: 'assembly.worker.rightAnkle',
};
const JOINT_GROUPS: readonly { readonly title: MessageKey; readonly joints: readonly WorkerJoint[] }[] = [
  { title: 'assembly.worker.leftArm', joints: ['leftShoulder', 'leftElbow', 'leftWrist'] },
  { title: 'assembly.worker.rightArm', joints: ['rightShoulder', 'rightElbow', 'rightWrist'] },
  { title: 'assembly.worker.leftLeg', joints: ['leftHip', 'leftKnee', 'leftAnkle'] },
  { title: 'assembly.worker.rightLeg', joints: ['rightHip', 'rightKnee', 'rightAnkle'] },
];
const AXES = ['assembly.place.x', 'assembly.place.y', 'assembly.place.z'] as const;
const SIDES = ['assembly.worker.bend', 'assembly.worker.twist'] as const;

function WorkerNumber({ label, value, unit, guide, onChange }: {
  readonly label: string; readonly value: string; readonly unit: string; readonly guide: MessageKey; readonly onChange: (value: string) => void;
}): React.JSX.Element {
  return <label className="pcad-field">
    <span className="pcad-field__label">{label}</span>
    <input inputMode="decimal" className="pcad-field__input" value={value} title={t(guide)}
      aria-invalid={!validWorkerPoseNumber(value)} onChange={(event) => onChange(event.currentTarget.value)} />
    <span className="pcad-field__unit">{unit}</span>
  </label>;
}

function AxisFields({ values, angles = false, onChange }: {
  readonly values: readonly [string, string, string];
  readonly angles?: boolean;
  readonly onChange: (values: readonly [string, string, string]) => void;
}): React.JSX.Element {
  return <div className="pcad-popover__fields">{([0, 1, 2] as const).map((axis) =>
    <WorkerNumber key={axis} label={t(AXES[axis])} unit={angles ? '°' : t('assembly.place.unit')} value={values[axis]}
      guide={angles ? 'assembly.worker.angleGuide' : 'assembly.worker.positionGuide'} onChange={(value) => {
        const next: [string, string, string] = [...values];
        next[axis] = value;
        onChange(next);
      }} />)}</div>;
}

function BodyFields({ values, onChange }: {
  readonly values: readonly [string, string]; readonly onChange: (values: readonly [string, string]) => void;
}): React.JSX.Element {
  return <div className="pcad-popover__fields">{([0, 1] as const).map((index) =>
    <WorkerNumber key={index} label={t(SIDES[index])} unit="°" value={values[index]} guide="assembly.worker.angleGuide"
      onChange={(value) => onChange(index === 0 ? [value, values[1]] : [values[0], value])} />)}</div>;
}

export function WorkerPoseFields({ value, onChange }: {
  readonly value: WorkerPoseInput; readonly onChange: (value: WorkerPoseInput) => void;
}): React.JSX.Element {
  const jointFields = (joint: WorkerJoint): React.JSX.Element => <fieldset key={joint}>
    <legend>{t(JOINT_KEYS[joint])}</legend>
    <AxisFields values={value.joints[joint]} angles onChange={(next) => onChange({ ...value, joints: { ...value.joints, [joint]: next } })} />
  </fieldset>;
  return <>
    <label className="pcad-field">
      <span className="pcad-field__label">{t('assembly.worker.height')}</span>
      <select className="pcad-field__input" value={value.heightMm} title={t('assembly.worker.heightGuide')}
        onChange={(event) => onChange({ ...value, heightMm: Number(event.currentTarget.value) })}>
        {WORKER_HEIGHTS_MM.map((heightMm) => <option key={heightMm} value={heightMm}>{heightMm / 10} cm</option>)}
      </select>
    </label>
    <details open name="worker-pose-section">
      <summary>{t('assembly.worker.wholeBody')}</summary>
      <fieldset><legend>{t('assembly.worker.position')}</legend>
        <AxisFields values={value.position} onChange={(position) => onChange({ ...value, position })} />
      </fieldset>
      <fieldset><legend>{t('assembly.worker.rotation')}</legend>
        <AxisFields values={value.rotation} angles onChange={(rotation) => onChange({ ...value, rotation })} />
      </fieldset>
    </details>
    <details name="worker-pose-section">
      <summary>{t('assembly.worker.upperBody')}</summary>
      <BodyFields values={value.upperBody} onChange={(upperBody) => onChange({ ...value, upperBody })} />
      {jointFields('neck')}
    </details>
    <details name="worker-pose-section">
      <summary>{t('assembly.worker.lowerBody')}</summary>
      <BodyFields values={value.lowerBody} onChange={(lowerBody) => onChange({ ...value, lowerBody })} />
    </details>
    {JOINT_GROUPS.map(({ title, joints }) => <details key={title} name="worker-pose-section">
      <summary>{t(title)}</summary>
      {joints.map((joint) => <details key={joint} name={title}>
        <summary>{t(JOINT_KEYS[joint])}</summary>
        <AxisFields values={value.joints[joint]} angles onChange={(next) => onChange({ ...value, joints: { ...value.joints, [joint]: next } })} />
      </details>)}
    </details>) }
  </>;
}
