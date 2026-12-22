import React, { isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  addComponent, createAssemblyDocument, createComponentFor, FASTENING_NUT_KINDS, FASTENING_WASHER_VARIANTS,
  type BoltedJointPlan, type BoltedJointRecord, type SubShapeRef,
} from '@pointercad/model';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { t } from '../i18n/t.js';
import { resetTestStore } from '../store/testing/createTestStore.js';
import { useAppStore } from '../store/useAppStore.js';
import { boltedJointReasonKey, createBoltedJointDraft, createBoltedJointEditDraft } from './boltedJointDraft.js';
import { BoltedJointPopover } from './BoltedJointPopover.js';

const PLAN: BoltedJointPlan = {
  configuration: 'throughBoltWithNut', headSideComponentId: 'component-1', farSideComponentId: 'component-2',
  nominal: 'M8', pitch: 1.25, threadSeries: 'coarse', gripLength: 22, boltLength: 30,
  engagedLength: null, penetration: null, protrusion: 0, lengthBasis: 'perDiameterEvidence',
  lengthVerified: true, missingFacts: [], sourceIdentities: {}, operations: [],
  alignment: { movedComponentIds: [], delta: { position: [0, 0, 0], rotation: [0, 0, 0, 1] }, placementFingerprints: {} },
};

interface SelectProps {
  readonly title?: string;
  readonly value?: string;
  readonly onChange?: (event: { readonly currentTarget: { readonly value: string } }) => void;
  readonly children?: ReactNode;
}

function selectIn(node: ReactNode, title: string): SelectProps | null {
  if (Array.isArray(node)) {
    for (const child of node as readonly ReactNode[]) {
      const found = selectIn(child, title);
      if (found !== null) return found;
    }
    return null;
  }
  if (!isValidElement<SelectProps>(node)) return null;
  return node.type === 'select' && node.props.title === title ? node.props : selectIn(node.props.children, title);
}

/** 窓の選択の欄を説明の文で探し、値を選ぶ(Node の中で本物の部品を描き、欄の処理を呼ぶ)。 */
function choose(title: string, value: string): void {
  const fields: (SelectProps | null)[] = [];
  function Probe(): null {
    fields.push(selectIn(BoltedJointPopover(), title));
    return null;
  }
  renderToStaticMarkup(<Probe />);
  const onChange = fields[0]?.onChange;
  if (onChange === undefined) throw new Error(title);
  onChange({ currentTarget: { value } });
}

function draft() {
  const current = useAppStore.getState().assemblyBoltedJointDraft;
  if (current === null) throw new Error('draft');
  return current;
}

function showPlan(plan: BoltedJointPlan): string {
  useAppStore.setState({ assemblyBoltedJointPreview: { kind: 'plan', result: { ok: true, plan } } });
  return renderToStaticMarkup(<BoltedJointPopover />);
}

beforeEach(() => {
  resetTestStore();
  vi.spyOn(React, 'useSyncExternalStore').mockImplementation((_subscribe, getSnapshot) => getSnapshot());
  let document = createAssemblyDocument('assembly');
  for (const partRef of ['a', 'b']) document = addComponent(document, createComponentFor(document, { kind: 'part', partRef }));
  useAppStore.getState().openAssembly(document);
  expect(useAppStore.getState().beginBoltedJoint()).toBe(true);
});
afterEach(() => { vi.restoreAllMocks(); resetTestStore(); });

describe('締結の窓のナット・座金の種類(P-11)', () => {
  it('開いた時は六角ナットで、種類の欄を下書きに持たず、提案のナットの行は今までの字のまま', () => {
    for (const field of ['nutKind', 'headWasherVariant', 'nutWasherVariant']) {
      expect(createBoltedJointDraft('assembly')).not.toHaveProperty(field);
    }
    const markup = showPlan(PLAN);
    expect(markup).toContain(`data-testid="bolted-joint-nut">${t('assembly.boltedJoint.nut')} M8</p>`);
    expect(markup).toContain(`<option value="hex" selected="">${t('assembly.boltedJoint.nutKind.hex')}</option>`);
  });

  it('全部の種類を一般の呼び方で選べ、選んだナットの名を提案に添える', () => {
    const markup = showPlan({ ...PLAN, nutKind: 'flange' });
    for (const kind of FASTENING_NUT_KINDS) {
      expect(markup).toContain(`<option value="${kind}">${t(`assembly.boltedJoint.nutKind.${kind}`)}</option>`);
    }
    for (const variant of FASTENING_WASHER_VARIANTS) {
      expect(markup.split(`<option value="${variant}">${t(`assembly.boltedJoint.washer.${variant}`)}</option>`)).toHaveLength(3);
    }
    expect(markup).toContain(`${t('assembly.boltedJoint.nut')} M8 ${t('assembly.boltedJoint.nutKind.flange')}</p>`);
  });

  it('座金の欄は列と種類を一緒に決め、今までの座金か「なし」へ戻すと種類を空にする', () => {
    choose(t('assembly.guide.boltedNutWasher'), 'springNumber3');
    expect(draft()).toMatchObject({ headWashers: [], nutWashers: ['springWasher'], nutWasherVariant: 'springNumber3' });
    choose(t('assembly.guide.boltedHeadWasher'), 'plainLarge');
    expect(draft()).toMatchObject({ headWashers: ['plainWasher'], headWasherVariant: 'plainLarge', nutWasherVariant: 'springNumber3' });
    choose(t('assembly.guide.boltedNutWasher'), 'springWasher');
    expect([draft().nutWashers, draft().nutWasherVariant]).toEqual([['springWasher'], undefined]);
    choose(t('assembly.guide.boltedHeadWasher'), 'none');
    expect([draft().headWashers, draft().headWasherVariant]).toEqual([[], undefined]);
  });

  it('ナットの種類は選べて、六角ナットへ戻すと空になる', () => {
    choose(t('assembly.guide.boltedNutKind'), 'thin');
    expect(draft().nutKind).toBe('thin');
    choose(t('assembly.guide.boltedNutKind'), 'hex');
    expect(draft().nutKind).toBeUndefined();
  });

  it('直す時の下書きは記録した種類を欄へ入れる', () => {
    const face: SubShapeRef = { bodyFeatureId: 'hole-1', index: 1,
      fingerprint: { kind: 'face', surfaceKind: 'plane', area: 1, position: [0, 0, 0], axis: [0, 0, 1], radius: null } };
    const record: BoltedJointRecord = { id: 'bolted-joint-1', componentIds: ['component-3'],
      first: { componentId: 'component-1', holeFeatureId: 'hole-1', holeFace: face, matingFace: face },
      second: { componentId: 'component-2', holeFeatureId: 'hole-1', holeFace: face, matingFace: face },
      choices: { dimensionSeries: 'main', headWashers: ['plainWasher'], nutWashers: [], nutKind: 'style2', headWasherVariant: 'plainSmall' } };
    expect(createBoltedJointEditDraft('assembly', record)).toMatchObject({ nutKind: 'style2', headWasherVariant: 'plainSmall' });
  });

  it('種類の行が無い断りと、記録と違う部品の断りは、ほかの同じ符号の断りと別の案内にする', () => {
    expect(boltedJointReasonKey({ code: 'nutRowMissing', detail: { reason: 'nutKindRow' } })).toBe('assembly.boltedJoint.detail.nutKindRow');
    expect(boltedJointReasonKey({ code: 'nutRowMissing', detail: {} })).toBe('assembly.boltedJoint.reason.nutRowMissing');
    expect(boltedJointReasonKey({ code: 'staleSource', detail: { reason: 'hardwareKindMismatch' } }))
      .toBe('assembly.boltedJoint.detail.hardwareKindMismatch');
    expect(boltedJointReasonKey({ code: 'staleSource', detail: { reason: 'previewChanged' } })).toBe('assembly.boltedJoint.reason.staleSource');
  });
});
