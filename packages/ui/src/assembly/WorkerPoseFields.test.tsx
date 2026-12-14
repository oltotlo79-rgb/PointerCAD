import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { neutralWorkerPose, WORKER_HEIGHTS_MM, WORKER_JOINTS, type WorkerJoint } from '@pointercad/model';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ImportedJsxRuntimeTypes from 'react/jsx-runtime';
import type * as ImportedJsxDevRuntimeTypes from 'react/jsx-dev-runtime';

import { t, type MessageKey } from '../i18n/t.js';
import { WorkerPoseFields } from './WorkerPoseFields.js';
import { workerPoseInput, type WorkerPoseInput } from './workerPoseInput.js';

// 描いた要素の props を拾う(DrawingSheetPanel.test.tsx と同じ形)。
const rendered = vi.hoisted(() => ({ tags: [] as { tag: string; props: Record<string, unknown> }[] }));
vi.mock('react/jsx-runtime', async importOriginal => {
  const runtime = await importOriginal<typeof ImportedJsxRuntimeTypes>();
  const capture = (factory: typeof runtime.jsx): typeof runtime.jsx => (type, props, key) => {
    if (typeof type === 'string' && props !== null && typeof props === 'object') {
      rendered.tags.push({ tag: type, props: props as Record<string, unknown> });
    }
    return factory(type, props, key);
  };
  return { ...runtime, jsx: capture(runtime.jsx), jsxs: capture(runtime.jsxs) };
});
vi.mock('react/jsx-dev-runtime', async importOriginal => {
  const runtime = await importOriginal<typeof ImportedJsxDevRuntimeTypes>();
  const jsxDEV: typeof runtime.jsxDEV = (type, props, key, isStatic, source, self) => {
    if (typeof type === 'string' && props !== null && typeof props === 'object') {
      rendered.tags.push({ tag: type, props: props as Record<string, unknown> });
    }
    return runtime.jsxDEV(type, props, key, isStatic, source, self);
  };
  return { ...runtime, jsxDEV };
});

afterEach(() => { vi.restoreAllMocks(); });

function heightSelect(value: WorkerPoseInput, onChange: (next: WorkerPoseInput) => void): Record<string, unknown> {
  rendered.tags = [];
  renderToStaticMarkup(<WorkerPoseFields value={value} onChange={onChange} />);
  const select = rendered.tags.find((tag) => tag.tag === 'select' && tag.props.title === t('assembly.worker.heightGuide'));
  if (select === undefined) throw new Error('missing height select');
  return select.props;
}
const optionText = (children: unknown): string => Array.isArray(children) ? children.join('') : String(children);

describe('作業員の身長の欄(X-12)', () => {
  it('100〜200 cmを5 cm刻みの21通りで出し、今の身長を選んでおく', () => {
    const value = workerPoseInput(neutralWorkerPose(1700));
    expect(heightSelect(value, vi.fn()).value).toBe(1700);
    // 身長の欄は作業員の欄で唯一の選ぶ欄なので、option はこの欄の物だけ(WorkerPoseFields.tsx:67-69)。
    const options = rendered.tags.filter((tag) => tag.tag === 'option');
    expect(options.map((tag) => tag.props.value)).toEqual(Array.from({ length: 21 }, (_, index) => 1000 + 50 * index));
    expect(options.map((tag) => optionText(tag.props.children))).toEqual(WORKER_HEIGHTS_MM.map((heightMm) => `${String(heightMm / 10)} cm`));
  });
  it.each(['1000', '1750', '2000'])('%s mmを選ぶと、ほかの欄を変えずに身長だけを替える', (choice) => {
    const value = workerPoseInput(neutralWorkerPose(1700));
    const onChange = vi.fn<(next: WorkerPoseInput) => void>();
    const change = heightSelect(value, onChange).onChange as React.ChangeEventHandler<HTMLSelectElement> | undefined;
    change?.({ currentTarget: { value: choice } } as React.ChangeEvent<HTMLSelectElement>);
    expect(onChange.mock.calls).toEqual([[{ ...value, heightMm: Number(choice) }]]);
  });
});

// 位置・角度・上半身・下半身・13 関節の欄が、WorkerPoseInput のどの鍵と軸を書くか(X-12。WorkerPoseFields.tsx:62・:75・:78・:83・:88・:94)。
type Triple = readonly [string, string, string];
type Pair = readonly [string, string];
type Slot =
  | { readonly group: 'position'; readonly index: 0 | 1 | 2 }
  | { readonly group: 'rotation'; readonly index: 0 | 1 | 2 }
  | { readonly group: 'upperBody'; readonly index: 0 | 1 }
  | { readonly group: 'lowerBody'; readonly index: 0 | 1 }
  | { readonly group: 'joints'; readonly joint: WorkerJoint; readonly index: 0 | 1 | 2 };

interface FieldRow {
  readonly slot: Slot;
  /** その欄を囲む fieldset・details の見出し(legend・summary)。 */
  readonly sections: readonly MessageKey[];
  readonly label: MessageKey;
  readonly unit: string;
  readonly guide: MessageKey;
}

const DEGREES = '°';
const AXIS_LABELS = [[0, 'assembly.place.x'], [1, 'assembly.place.y'], [2, 'assembly.place.z']] as const;
const SIDE_LABELS = [[0, 'assembly.worker.bend'], [1, 'assembly.worker.twist']] as const;
// 関節の見出しと、それを入れる区分(首は上半身、肩・ひじ・手首は腕、股・ひざ・足首は脚)。
const JOINT_SECTIONS: readonly { readonly joint: WorkerJoint; readonly section: MessageKey; readonly title: MessageKey }[] = [
  { joint: 'neck', section: 'assembly.worker.upperBody', title: 'assembly.worker.neck' },
  { joint: 'leftShoulder', section: 'assembly.worker.leftArm', title: 'assembly.worker.leftShoulder' },
  { joint: 'leftElbow', section: 'assembly.worker.leftArm', title: 'assembly.worker.leftElbow' },
  { joint: 'leftWrist', section: 'assembly.worker.leftArm', title: 'assembly.worker.leftWrist' },
  { joint: 'rightShoulder', section: 'assembly.worker.rightArm', title: 'assembly.worker.rightShoulder' },
  { joint: 'rightElbow', section: 'assembly.worker.rightArm', title: 'assembly.worker.rightElbow' },
  { joint: 'rightWrist', section: 'assembly.worker.rightArm', title: 'assembly.worker.rightWrist' },
  { joint: 'leftHip', section: 'assembly.worker.leftLeg', title: 'assembly.worker.leftHip' },
  { joint: 'leftKnee', section: 'assembly.worker.leftLeg', title: 'assembly.worker.leftKnee' },
  { joint: 'leftAnkle', section: 'assembly.worker.leftLeg', title: 'assembly.worker.leftAnkle' },
  { joint: 'rightHip', section: 'assembly.worker.rightLeg', title: 'assembly.worker.rightHip' },
  { joint: 'rightKnee', section: 'assembly.worker.rightLeg', title: 'assembly.worker.rightKnee' },
  { joint: 'rightAnkle', section: 'assembly.worker.rightLeg', title: 'assembly.worker.rightAnkle' },
];
const ROWS: readonly FieldRow[] = [
  ...AXIS_LABELS.map(([index, label]): FieldRow => ({ slot: { group: 'position', index },
    sections: ['assembly.worker.wholeBody', 'assembly.worker.position'], label, unit: t('assembly.place.unit'),
    guide: 'assembly.worker.positionGuide' })),
  ...AXIS_LABELS.map(([index, label]): FieldRow => ({ slot: { group: 'rotation', index },
    sections: ['assembly.worker.wholeBody', 'assembly.worker.rotation'], label, unit: DEGREES, guide: 'assembly.worker.angleGuide' })),
  ...SIDE_LABELS.map(([index, label]): FieldRow => ({ slot: { group: 'upperBody', index },
    sections: ['assembly.worker.upperBody'], label, unit: DEGREES, guide: 'assembly.worker.angleGuide' })),
  ...SIDE_LABELS.map(([index, label]): FieldRow => ({ slot: { group: 'lowerBody', index },
    sections: ['assembly.worker.lowerBody'], label, unit: DEGREES, guide: 'assembly.worker.angleGuide' })),
  ...JOINT_SECTIONS.flatMap(({ joint, section, title }) => AXIS_LABELS.map(([index, label]): FieldRow => ({
    slot: { group: 'joints', joint, index }, sections: [section, title], label, unit: DEGREES, guide: 'assembly.worker.angleGuide' }))),
];

const tripleWith = (fields: Triple, index: number, text: string): Triple =>
  [index === 0 ? text : fields[0], index === 1 ? text : fields[1], index === 2 ? text : fields[2]];
const pairWith = (fields: Pair, index: number, text: string): Pair => [index === 0 ? text : fields[0], index === 1 ? text : fields[1]];

/** 1 つの欄の鍵と軸だけを text に替えた入力。期待の側で、入力の形から作る。 */
function withSlot(value: WorkerPoseInput, slot: Slot, text: string): WorkerPoseInput {
  switch (slot.group) {
    case 'position': return { ...value, position: tripleWith(value.position, slot.index, text) };
    case 'rotation': return { ...value, rotation: tripleWith(value.rotation, slot.index, text) };
    case 'upperBody': return { ...value, upperBody: pairWith(value.upperBody, slot.index, text) };
    case 'lowerBody': return { ...value, lowerBody: pairWith(value.lowerBody, slot.index, text) };
    case 'joints':
      return { ...value, joints: { ...value.joints, [slot.joint]: tripleWith(value.joints[slot.joint], slot.index, text) } };
  }
}

const slotName = (slot: Slot): string =>
  slot.group === 'joints' ? `joints.${slot.joint}[${String(slot.index)}]` : `${slot.group}[${String(slot.index)}]`;
// 欄ごとに違う値('101'〜'149')を入れ、どの input がどの鍵を出しているかを値で見分ける。
const CASES: readonly { readonly name: string; readonly row: FieldRow; readonly seed: string }[] =
  ROWS.map((row, index) => ({ name: slotName(row.slot), row, seed: String(101 + index) }));
const SEEDED = CASES.reduce((value, { row, seed }) => withSlot(value, row.slot, seed), workerPoseInput(neutralWorkerPose(1700)));

interface RenderedElement { readonly type: unknown; readonly props: Record<string, unknown> }
const elementOf = (node: unknown): RenderedElement | null =>
  typeof node === 'object' && node !== null && React.isValidElement<Record<string, unknown>>(node) ? { type: node.type, props: node.props } : null;
/** 子の要素を、孫以下まで(部品の要素は props だけ。中身は描かない)。 */
function elementsIn(children: unknown): RenderedElement[] {
  if (Array.isArray(children)) return children.flatMap((child: unknown) => elementsIn(child));
  const element = elementOf(children);
  return element === null ? [] : [element, ...elementsIn(element.props.children)];
}
function headingOf(children: unknown): unknown {
  const direct: readonly unknown[] = Array.isArray(children) ? children : [children];
  return direct.map((child) => elementOf(child)).find((element) => element?.type === 'legend' || element?.type === 'summary')?.props.children;
}
const holds = (element: RenderedElement, seed: string): boolean => {
  const values = element.props.values;
  return Array.isArray(values) && values.includes(seed);
};
function renderFields(value: WorkerPoseInput, onChange: (next: WorkerPoseInput) => void): void {
  rendered.tags = [];
  renderToStaticMarkup(<WorkerPoseFields value={value} onChange={onChange} />);
}

describe('作業員の位置・角度・上半身・下半身・関節の欄(X-12)', () => {
  it('数値の欄は 49 個(位置 3・角度 3・上半身 2・下半身 2・13 関節 × 3)で、関節は姿勢の 13 関節と同じ', () => {
    expect(JOINT_SECTIONS).toHaveLength(13);
    expect(new Set(JOINT_SECTIONS.map(({ joint }) => joint))).toEqual(new Set(WORKER_JOINTS));
    expect(ROWS).toHaveLength(3 + 3 + 2 + 2 + 13 * 3);
    renderFields(SEEDED, vi.fn());
    expect(rendered.tags.filter(({ tag }) => tag === 'input')).toHaveLength(ROWS.length);
  });
  it.each(CASES)('$name の欄は、自分の見出し・ラベル・単位で出て、その鍵とその軸だけを書く', ({ row, seed }) => {
    const onChange = vi.fn<(next: WorkerPoseInput) => void>();
    renderFields(SEEDED, onChange);
    const inputs = rendered.tags.filter(({ tag, props }) => tag === 'input' && props.value === seed);
    expect(inputs).toHaveLength(1);
    const [input] = inputs;
    expect(input.props.title).toBe(t(row.guide));
    const labels = rendered.tags.filter(({ tag, props }) => tag === 'label'
      && elementsIn(props.children).some((element) => element.type === 'input' && element.props.value === seed));
    expect(labels).toHaveLength(1);
    const [label] = labels;
    const spanText = (className: string): unknown => elementsIn(label.props.children)
      .find((element) => element.type === 'span' && element.props.className === className)?.props.children;
    expect(spanText('pcad-field__label')).toBe(t(row.label));
    expect(spanText('pcad-field__unit')).toBe(row.unit);
    const sections = rendered.tags.filter(({ tag, props }) => (tag === 'fieldset' || tag === 'details')
      && elementsIn(props.children).some((element) => holds(element, seed))).map(({ props }) => headingOf(props.children));
    expect(sections).toHaveLength(row.sections.length);
    expect(sections).toEqual(expect.arrayContaining(row.sections.map((key) => t(key))));
    const change = input.props.onChange as React.ChangeEventHandler<HTMLInputElement> | undefined;
    change?.({ currentTarget: { value: '7.5' } } as React.ChangeEvent<HTMLInputElement>);
    expect(onChange.mock.calls).toEqual([[withSlot(SEEDED, row.slot, '7.5')]]);
  });
});
