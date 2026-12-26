import { useState } from 'react';
import { expressionValueFromNumber } from '@pointercad/expression';
import {
  catalogItemRejection, componentReferenceCount, dotVec3, findComponent, lengthVec3, sameMateTargetOccurrence, scaleVec3, subVec3,
  withinMagnitude, type AssemblyComponent, type AssemblyDocument, type Mate,
} from '@pointercad/model';

import { t } from '../i18n/t.js';
import type { AssemblyView } from '../store/assemblySlice.js';
import { useAppStore } from '../store/useAppStore.js';
import { commitMate, editMateDraft, refreshMateDraft } from './mateCommands.js';
import { mateTargetComponentName } from './mateTargetOccurrence.js';
import {
  currentSideSeatFace, sideSeatDistance, sideSeatFrameMember, sideSeatGeometry, supportsFixedSideSeat, supportsSideSeat,
} from './sideSeatMount.js';

const TOLERANCE = 1e-6;

function matchedStation(document: AssemblyDocument, view: AssemblyView, component: AssemblyComponent) {
  const { id, source } = component;
  if (view.sourceDocument !== document || view.meshOwnership?.publicationCurrent() === false || findComponent(document, id) !== component
    || source.kind !== 'standardPart' || source.catalog !== 'catalogItem' || component.fixed
    || component.suppressed || component.rigidGroupId !== undefined) return null;
  const { family, item } = source.options;
  if (family === undefined || item === undefined || !supportsSideSeat(family, item) || supportsFixedSideSeat(family, item)
    || catalogItemRejection(source) !== null) return null;
  const mates = document.mates.filter(mate => mate.a.componentId === id || mate.b.componentId === id);
  if (mates.length !== 2 || componentReferenceCount(document, [id]) !== 2
    || document.accessorySets?.some(set => set.hostComponentId === id || set.accessories.some(entry => entry.componentId === id))
    || document.frameJoints?.some(joint => joint.members.some(member => member.componentId === id)
      || joint.bracket.componentId === id || joint.fastenerIds.includes(id)
      || joint.bracket.faces.some(face => face.componentId === id))
    || document.manualOrthogonalJoints?.some(joint => joint.through.componentId === id || joint.inserted.componentId === id)) return null;
  const match = (mate: Mate, element: 'xy' | 'yz'): boolean => !mate.suppressed && !mate.flipped
    && mate.kind === 'coincident' && mate.a.kind === 'origin' && mate.a.componentId === id && mate.a.element === element
    && mate.b.componentId !== id && mate.b.kind === 'subShape';
  const seat = mates.find(mate => match(mate, 'xy'));
  const station = mates.find(mate => match(mate, 'yz'));
  if (seat === undefined || station === undefined || seat.alignmentSign !== 1 || seat.value?.value !== 0
    || (station.alignmentSign !== 1 && station.alignmentSign !== -1) || station.value === undefined
    || !sameMateTargetOccurrence(seat.b, station.b) || !currentSideSeatFace(document, view, seat.b)
    || !currentSideSeatFace(document, view, station.b)) return null;
  const host = findComponent(document, seat.b.componentId);
  if (host === undefined || !host.fixed || host.suppressed) return null;
  const signed = station.value.value;
  const distance = sideSeatDistance(station.value.source.trim().replace(/^-/u, ''));
  if (distance === null || distance * station.alignmentSign !== signed) return null;
  const geometry = sideSeatGeometry(document, view, seat.b, station.b, distance);
  if (geometry === null || geometry.endSign !== station.alignmentSign) return null;
  const member = sideSeatFrameMember(document, view, seat.b);
  if (member === undefined) return null;
  const travel = subVec3(member.end, member.start);
  const length = lengthVec3(travel);
  if (!Number.isFinite(length) || length <= TOLERANCE || distance > length || !geometry.origin.every(Number.isFinite)) return null;
  const axis = scaleVec3(travel, 1 / length);
  const origin = sideSeatGeometry(document, view, seat.b, station.b, 0)?.origin;
  if (origin === undefined) return null;
  const fromStart = dotVec3(subVec3(origin, member.start), axis);
  const fromFirstEnd = withinMagnitude(fromStart, TOLERANCE);
  if (!fromFirstEnd && !withinMagnitude(fromStart - length, TOLERANCE)) return null;
  const shift = dotVec3(subVec3(geometry.origin, origin), axis);
  if (!withinMagnitude(shift - (fromFirstEnd ? distance : -distance), TOLERANCE)) return null;
  return { station, seat: seat.b, end: station.b, hostName: mateTargetComponentName(document, view.resolved, seat.b),
    length, distance, fromFirstEnd };
}

export function updateSavedSideSeat(document: AssemblyDocument, view: AssemblyView, component: AssemblyComponent,
  documentId: string, distance: number): AssemblyDocument | null {
  const match = matchedStation(document, view, component);
  if (match === null || !Number.isFinite(distance) || distance < 0 || distance > match.length || distance === match.distance) return null;
  const geometry = sideSeatGeometry(document, view, match.seat, match.end, distance);
  if (geometry === null || geometry.endSign !== match.station.alignmentSign) return null;
  const draft = refreshMateDraft(document, view, editMateDraft(documentId, match.station));
  const committed = commitMate(document, { ...draft, source: expressionValueFromNumber(geometry.offset).source });
  return committed.ok ? committed.document : null;
}

export function SavedSideSeatControls({ document, view, component }: {
  readonly document: AssemblyDocument; readonly view: AssemblyView; readonly component: AssemblyComponent;
}): React.JSX.Element | null {
  const computing = useAppStore(state => state.isComputing);
  const match = matchedStation(document, view, component);
  if (match === null) return null;
  return <StationForm key={match.station.value?.source} document={document} view={view} component={component}
    hostName={match.hostName} fromFirstEnd={match.fromFirstEnd} distance={match.distance}
    length={match.length} computing={computing} />;
}

function StationForm({ document, view, component, hostName, fromFirstEnd, distance, length, computing }: {
  readonly document: AssemblyDocument; readonly view: AssemblyView; readonly component: AssemblyComponent;
  readonly hostName: string; readonly fromFirstEnd: boolean; readonly distance: number;
  readonly length: number; readonly computing: boolean;
}): React.JSX.Element {
  const [text, setText] = useState(String(distance));
  const nextDistance = sideSeatDistance(text);
  const valid = nextDistance !== null && nextDistance <= length && distance !== nextDistance;
  return <form onSubmit={event => {
    event.preventDefault();
    if (!valid || nextDistance === null) return;
    const state = useAppStore.getState();
    if (state.isComputing || state.assembly !== document || state.assemblyView !== view
      || state.selection.length !== 1 || state.selection[0] !== component.id) return;
    const next = updateSavedSideSeat(document, view, component, state.activeDocumentId, nextDistance);
    if (next === null) {
      state.setFileMessage({ key: 'assembly.sideSeat.invalid', failed: true });
      return;
    }
    state.applyAssembly(next);
    useAppStore.getState().setSelection([component.id]);
  }}>
    <p>{t('assembly.property.targets')} {hostName} / {t(fromFirstEnd ? 'assembly.manualJoint.start' : 'assembly.manualJoint.end')}</p>
    <label>{t('assembly.sideSeat.distance')}
      <input className="pcad-field__input" inputMode="decimal" value={text} title={t('assembly.sideSeat.distance')}
        onChange={event => setText(event.currentTarget.value)} />
    </label>
    <button type="submit" className="pcad-button" disabled={computing || !valid} title={t('assembly.sideSeat.updateGuide')}>{t('assembly.mate.update')}</button>
    <button type="button" className="pcad-button" disabled={text === String(distance)} title={t('assembly.sideSeat.resetGuide')}
      onClick={() => setText(String(distance))}>{t('assembly.mate.cancel')}</button>
  </form>;
}
