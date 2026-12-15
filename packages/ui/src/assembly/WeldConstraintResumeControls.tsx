import {
  resumeWeldConstraint, suspendedWeldConstraints,
  type AssemblyDocument, type WeldConstraintConflict, type WeldConstraintKind, type WeldConstraintRef,
} from '@pointercad/model';
import { useState } from 'react';

import { t } from '../i18n/t.js';
import { useAppStore } from '../store/useAppStore.js';
import type { AppState } from '../store/appState.js';

const KIND_LABELS = {
  mate: 'assembly.property.mateSection',
  joint: 'assembly.property.jointSection',
  gear: 'assembly.gear.title',
  rackPinion: 'assembly.linear.rack',
  leadScrew: 'assembly.linear.screw',
  cam: 'assembly.cam.title',
  crossLevelGear: 'assembly.crossGear.title',
  crossLevelCam: 'assembly.crossCam.title',
} as const satisfies Record<WeldConstraintKind, string>;

export function weldConstraintCaption(ref: WeldConstraintConflict): string {
  return `${t(KIND_LABELS[ref.kind])} ${ref.names.join(' / ')}`;
}

type Problem = 'assembly.weldConstraints.resumeUnavailable' | 'assembly.weldConstraints.releaseFirst';

function resume(
  expected: AssemblyDocument, documentId: AppState['activeDocumentId'], version: number, ref: WeldConstraintRef,
): Problem | null {
  const state = useAppStore.getState();
  if (state.assembly !== expected || state.activeDocumentId !== documentId
      || state.documentVersion !== version || state.isComputing
      || state.assemblyView?.sourceDocument !== expected || state.assemblyDrag !== null || state.assemblyMotionPlaying) {
    return 'assembly.weldConstraints.resumeUnavailable';
  }
  const result = resumeWeldConstraint(expected, ref);
  if (!result.ok) {
    return result.reason === 'rigid-group' ? 'assembly.weldConstraints.releaseFirst' : 'assembly.weldConstraints.resumeUnavailable';
  }
  const next = result.document;
  if (state.pruneAssemblyCrossLevelCouplings(next, state.assemblyLibrary.assemblies ?? new Map()).document !== next) {
    return 'assembly.weldConstraints.resumeUnavailable';
  }
  let applied: boolean;
  switch (ref.kind) {
    case 'gear':
    case 'rackPinion':
    case 'leadScrew': applied = state.setAssemblyMechanismCouplings(next.mechanismCouplings ?? []); break;
    case 'cam': applied = state.setAssemblyCamCouplings(next.camCouplings ?? []); break;
    case 'crossLevelGear': applied = state.setAssemblyCrossLevelGears(next.crossLevelGearCouplings ?? []); break;
    case 'crossLevelCam': applied = state.setAssemblyCrossLevelCams(next.crossLevelCamCouplings ?? []); break;
    default:
      state.applyAssembly(next);
      applied = useAppStore.getState().assembly !== expected;
      break;
  }
  return applied ? null : 'assembly.weldConstraints.resumeUnavailable';
}

interface Props {
  readonly document: AssemblyDocument;
  readonly kind: 'mate' | 'joint';
  readonly id: string;
}

/** A pause is a saved row. The user can explicitly resume that exact row after releasing the rigid connection. */
export function WeldConstraintResumeControls({ document, kind, id }: Props): React.JSX.Element | null {
  const documentId = useAppStore((state) => state.activeDocumentId);
  const version = useAppStore((state) => state.documentVersion);
  const computing = useAppStore((state) => state.isComputing || state.assemblyView?.sourceDocument !== document);
  const [problem, setProblem] = useState<Problem | null>(null);
  const held = suspendedWeldConstraints(document, { kind, id });
  if (held.length === 0) return null;
  return (
    <section className="pcad-section" aria-label={t('assembly.weldConstraints.paused')}>
      <h4 className="pcad-section__title">{t('assembly.weldConstraints.paused')}</h4>
      <ul>
        {held.map((ref) => {
          const label = weldConstraintCaption(ref);
          return (
            <li key={`${ref.kind}:${ref.id}`}>
              <span>{label}</span>{' '}
              <button type="button" className="pcad-button" disabled={computing}
                title={t('assembly.weldConstraints.resume')} aria-label={`${label} ${t('assembly.weldConstraints.resume')}`}
                onClick={() => setProblem(resume(document, documentId, version, ref))}>{t('assembly.weldConstraints.resume')}</button>
            </li>
          );
        })}
      </ul>
      {problem === null ? null : <p role="status">{t(problem)}</p>}
    </section>
  );
}
