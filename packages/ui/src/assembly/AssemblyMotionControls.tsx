import { useEffect, useRef, useState } from 'react';
import type { AssemblyDocument, Joint, JointCoordinate } from '@pointercad/model';
import { saveFileAsThrough } from '../file/fileGateway.js';
import { failureMessage } from '../i18n/failureMessage.js';
import { t, type MessageKey } from '../i18n/t.js';
import { useAppStore } from '../store/useAppStore.js';
import type { AssemblyJointDrive as AppStateJointDrive } from '../store/assemblySlice.js';
import { displayedAssemblyPlacements } from './dragComponentActions.js';
import { displayedJointAngleReference } from './assemblyPlacementNotices.js';
import { ExportIcon } from '../shell/icons.js';
import { animationExportNotice, createAnimationPlayer, exportAnimationPngSequence } from './animation.js';
import {
  currentJointSliderValue, jointSliderBounds, jointSliderCoordinates, jointSliderDomain,
} from './jointSlider.js';
import { shownJointFrames } from './shownJointFrames.js';

function jointValueKey(jointId: string, coordinate: JointCoordinate): string {
  return `${jointId}\u0000${coordinate}`;
}

function nextPaint(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => { resolve(); });
  });
}

function coordinateLabel(coordinate: JointCoordinate): string {
  return t(coordinate === 'angle' ? 'assembly.motion.angle' : 'assembly.motion.translation');
}

export function JointSliderControls(props: {
  readonly joint: Joint;
  readonly idPrefix: string;
}): React.JSX.Element | null {
  const document = useAppStore((state) => state.assembly);
  const view = useAppStore((state) => state.assemblyView);
  const values = useAppStore((state) => state.assemblyMotionJointValues);
  const placements = useAppStore(displayedAssemblyPlacements);
  const shownFrames = useAppStore(shownJointFrames);
  const referenceAngle = useAppStore((state) => {
    if (state.assembly === null || !jointSliderCoordinates(props.joint).includes('angle')) return undefined;
    const bounds = jointSliderBounds(state.assembly, props.joint, 'angle');
    return bounds.ok ? displayedJointAngleReference(state, displayedAssemblyPlacements(state), props.joint.id, bounds.bounds) : undefined;
  });
  const pending = useAppStore((state) => state.assemblyJointDrive);
  const requested = useRef<AppStateJointDrive | null>(null);
  // 外す時は、この部品自身が出した要求だけを止める(後の別の要求は持ち主が違うので残る)。
  useEffect(() => () => {
    const owner = requested.current;
    if (owner !== null) useAppStore.getState().cancelAssemblyJointDrive(owner);
  }, []);
  if (document === null || view === null || view.sourceDocument !== document) return null;
  const frames = shownFrames?.get(props.joint.id);
  const coordinates = jointSliderCoordinates(props.joint);
  if (coordinates.length === 0 || frames === undefined) return null;
  return (
    <div className="pcad-assembly-motion__joints">
      {coordinates.map((coordinate) => {
        const bounds = jointSliderBounds(document, props.joint, coordinate);
        const key = jointValueKey(props.joint.id, coordinate);
        if (!bounds.ok) return (
          <p key={`joint-error:${key}`} className="pcad-field__message pcad-field__message--error">
            {t('assembly.motion.invalidRange')}
          </p>
        );
        const waiting = pending !== null && pending.document === document && pending.path === undefined
          && pending.jointId === props.joint.id && pending.coordinate === coordinate;
        const driven = values.get(key);
        const actual = waiting || placements === undefined ? null : currentJointSliderValue({
          document, joint: props.joint, coordinate, placements, frames,
          referenceAngle: coordinate === 'angle' ? referenceAngle : undefined,
        });
        const value = waiting ? pending.value : actual === null ? driven ?? 0 : Number(actual.toFixed(7));
        const domain = jointSliderDomain(coordinate, value, bounds.bounds);
        if (domain === null) return (
          <p key={`joint-error:${key}`} className="pcad-field__message pcad-field__message--error">
            {t('assembly.motion.invalidRange')}
          </p>
        );
        const id = `${props.idPrefix}-${props.joint.id}-${coordinate}`;
        const apply = (source: string): void => {
          const next = Number(source);
          if (!Number.isFinite(next)) return;
          const store = useAppStore.getState();
          if (store.requestAssemblyJointDrive(props.joint.id, coordinate, next)) requested.current = useAppStore.getState().assemblyJointDrive;
        };
        return (
          <label key={`joint-slider:${key}`} className="pcad-assembly-motion__joint" htmlFor={id}>
            <span>{coordinateLabel(coordinate)}</span>
            <input id={id} title={t(coordinate === 'angle' ? 'assembly.motion.angleGuide' : 'assembly.motion.translationGuide')} type="range" min={domain.min} max={domain.max} step={domain.step}
              value={value} disabled={domain.disabled} onChange={(event) => { apply(event.currentTarget.value); }} />
            <input type="number" aria-label={coordinateLabel(coordinate)} title={t(coordinate === 'angle' ? 'assembly.motion.angleGuide' : 'assembly.motion.translationGuide')} className="pcad-field__input" value={value} step={domain.step}
              onChange={(event) => { apply(event.currentTarget.value); }} />
            <span className="pcad-field__unit">{coordinate === 'angle' ? '°' : 'mm'}</span>
            {waiting ? (
              <span className="pcad-field__message" role="status">
                {t('assembly.motion.pending').replace('{coordinate}', coordinateLabel(coordinate))}
                <button type="button" className="pcad-button" title={t('assembly.motion.cancelTooltip')}
                  onClick={(event) => { event.preventDefault(); if (pending !== null) useAppStore.getState().cancelAssemblyJointDrive(pending); }}>
                  {t('assembly.motion.cancel')}
                </button>
              </span>
            ) : null}
          </label>
        );
      })}
    </div>
  );
}

/**
 * 動きの連番PNGの書き出し。文書が替わって止めた時はファイルの欄へ、ほかの失敗は書き出しを始めた文書を
 * 今も開いている時だけ onPanelFailure へ知らせる(animationExportNotice)。
 */
export async function exportAssemblyMotionFrames(document: AssemblyDocument,
  onPanelFailure: (key: MessageKey) => void): Promise<void> {
  const state = useAppStore.getState();
  const documentId = state.activeDocumentId;
  const snapshot = {
    assemblyMotionTime: state.assemblyMotionTime,
    assemblyMotionPlaying: false,
    assemblyMotionPlacements: state.assemblyMotionPlacements,
    assemblyMotionSourceDocument: state.assemblyMotionSourceDocument,
    assemblyPresentationPose: state.assemblyPresentationPose,
    assemblyMotionJointValues: state.assemblyMotionJointValues,
    assemblyMotionNotice: state.assemblyMotionNotice,
    assemblyOccurrenceDrives: state.assemblyOccurrenceDrives,
    assemblyCrossLevelMotionNotice: state.assemblyCrossLevelMotionNotice,
  };
  state.setAssemblyMotionPlaying(false);
  const result = await exportAnimationPngSequence({
    renderFrame: async (frameTime) => {
      const current = useAppStore.getState();
      if (current.activeDocumentId !== documentId || current.assembly !== document) return 'documentChanged';
      if (!current.setAssemblyMotionTime(frameTime)) return false;
      await nextPaint();
      return true;
    },
    reportException: (phase, cause) => {
      if (import.meta.env.DEV) console.error('PointerCAD animation export', phase, cause);
    },
    captureFrame: () => useAppStore.getState().capturePrintFrame?.() ?? null,
    restoreFrame: async () => {
      const current = useAppStore.getState();
      if (current.activeDocumentId === documentId && current.assembly === document) {
        useAppStore.setState(snapshot);
        await nextPaint();
      }
    },
    save: (bytes) => {
      const current = useAppStore.getState();
      if (current.activeDocumentId !== documentId || current.assembly !== document) return 'documentChanged';
      const base = document.name.trim() || t('assembly.untitled');
      return saveFileAsThrough(current.fileGateway,
        base.toLowerCase().endsWith('.zip') ? base : `${base}.zip`, 'zip', bytes);
    },
  });
  const current = useAppStore.getState();
  const notice = animationExportNotice(result, current.activeDocumentId === documentId && current.assembly === document);
  if (notice?.place === 'file') current.setFileMessage({ key: notice.key, failed: true });
  else if (notice !== null) onPanelFailure(notice.key);
}

/** ビューポート内の共通時間軸。分解とジョイントの全ステップがこの t を共有する。 */
export function AssemblyMotionControls(): React.JSX.Element | null {
  const document = useAppStore((state) => state.assembly);
  const [exportFailure, setExportFailure] = useState<{ readonly document: typeof document; readonly key: MessageKey } | null>(null);
  const time = useAppStore((state) => state.assemblyMotionTime);
  const playing = useAppStore((state) => state.assemblyMotionPlaying);
  const internalFailure = useAppStore((state) => state.assemblyMotionNotice?.kind === 'internal'
    ? state.assemblyMotionNotice.text : null);
  const view = useAppStore((state) => state.assemblyView);
  const selection = useAppStore((state) => state.selection);
  const capture = useAppStore((state) => state.capturePrintFrame);
  const selectedJoint = document?.joints.find((joint) => selection.includes(joint.id));

  useEffect(() => {
    if (!playing || document === null) return undefined;
    const startTime = useAppStore.getState().assemblyMotionTime;
    const player = createAnimationPlayer({
      from: startTime >= 1 ? 0 : startTime,
      onFrame: (next) => {
        if (!useAppStore.getState().setAssemblyMotionTime(next)) throw new Error('motion');
      },
      onStopped: () => { useAppStore.getState().setAssemblyMotionPlaying(false); },
    });
    player.start();
    return () => { player.stop(); };
  }, [playing, document]);

  if (document === null) return null;
  const hasSteps = document.presentation.length > 0;
  const ready = view?.sourceDocument === document;
  const exportFrames = (): Promise<void> => {
    setExportFailure(null);
    return exportAssemblyMotionFrames(document, (key) => { setExportFailure({ document, key }); });
  };

  return (
    <div className="pcad-assembly-motion" role="group" aria-label={t('assembly.motion.title')}>
      <button type="button" className="pcad-button" disabled={!hasSteps || !ready}
        title={t(playing ? 'assembly.motion.pauseTooltip' : 'assembly.motion.playTooltip')}
        aria-label={t(playing ? 'assembly.motion.pause' : 'assembly.motion.play')}
        onClick={() => { useAppStore.getState().setAssemblyMotionPlaying(!playing); }}>
        <span aria-hidden="true">{playing ? 'Ⅱ' : '▶'}</span>
      </button>
      <input type="range" min={0} max={1} step={1 / 30} value={time} disabled={!hasSteps || !ready}
        aria-label={t('assembly.motion.timeline')} title={t('assembly.motion.timelineGuide')}
        onChange={(event) => { useAppStore.getState().setAssemblyMotionPlaying(false);
          useAppStore.getState().setAssemblyMotionTime(Number(event.currentTarget.value)); }} />
      <output aria-label={t('assembly.motion.time')}>{Math.round(time * 100)}%</output>
      <button type="button" className="pcad-button" disabled={!hasSteps || !ready || capture === null}
        title={t('assembly.motion.exportTooltip')} aria-label={t('assembly.motion.export')}
        onClick={() => { void exportFrames(); }}><ExportIcon /></button>
      {selectedJoint === undefined ? null : <JointSliderControls joint={selectedJoint} idPrefix="viewport" />}
      {exportFailure === null || exportFailure.document !== document ? null
        : <span className="pcad-field__message pcad-field__message--error" role="alert">{t(exportFailure.key)}</span>}
      {internalFailure === null ? null : <span className="pcad-field__message pcad-field__message--error" role="alert">
        {failureMessage(internalFailure)}
      </span>}
    </div>
  );
}
