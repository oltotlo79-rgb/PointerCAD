import { useState } from 'react';
import { evaluateExpression } from '@pointercad/expression';
import { assemblyExpressionContext, findComponent, mateTargetOccurrencePath, PRODUCT_DRIVE_CATALOG, quaternionToAxisAngle,
  type ComponentSource, type Joint, type MechanismCoupling } from '@pointercad/model';
import { currentJointSliderValue, jointSliderBounds, jointSliderReference } from './jointSlider.js';
import { ReferenceRepairSection } from '../solid/referenceRepairPanel.js';
import { t, type MessageKey } from '../i18n/t.js';
import { useAppStore } from '../store/useAppStore.js';
import { assemblyPartEditRefusal } from '../store/partEditActions.js';
import { EmptyBoxIcon } from '../shell/icons.js';
import { JointSliderControls } from './AssemblyMotionControls.js';
import { WeldConstraintResumeControls } from './WeldConstraintResumeControls.js';
import { SavedSideSeatControls } from './SavedSideSeatControls.js';
import { ComponentRotationForm } from './ComponentRotationForm.js';
import { ComponentPoseForm } from './ComponentPoseForm.js';
import { ComponentLookForm } from './ComponentLookForm.js';
import { SeparatePartEditButton } from './SeparatePartEditButton.js';
import { ConfirmedP11LengthOptions, MeasuredSpringOptions, MeasuredSteelStockOptions, PulleyDimensionOptions, ShaftOrCouplingOptions } from './MeasuredSpringOptions.js';
import { ComponentRepresentationControls } from './ComponentRepresentationControls.js';
import { SteelToPartButton } from './SteelToPartButton.js';
import { CopyPlacePointButton } from './PlacePointButton.js';
import { AssemblyStabilitySection } from './AssemblyStabilitySection.js';
import { BomTable } from './BomTable.js';
import { AssemblyContextReferenceForm } from './AssemblyContextReferenceForm.js';
import { emptyInterferenceMessageKey, hasInternalInterferencePairFailure, interferenceRootFailureKey, interferenceRows,
  interferenceScopeText } from './interferenceView.js';
import { propertySectionKey } from '../shell/propertySectionKeys.js';
import { AssemblyParameterPanel } from '../parameters/AssemblyParameterPanel.js';
import { AssemblyRenderControls } from './AssemblyRenderControls.js';
import { SupportedSpurGearMeshControl } from './SupportedSpurGearMeshControl.js';
import { AssemblyCamCouplingForm } from './AssemblyCamCouplingForm.js';
import { AssemblyCrossLevelGearForm } from './AssemblyCrossLevelGearForm.js';
import { OccurrenceMotionNote } from './OccurrenceMotionNote.js';
import { AssemblyCrossLevelGearRepairs } from './AssemblyCrossLevelGearRepairs.js';
import { AssemblyCrossLevelCamForm } from './AssemblyCrossLevelCamForm.js';
import { SubAssemblyJointControls, subAssemblyOccurrencePathOf } from './SubAssemblyJointControls.js';
import { componentSourceLabel, NestedComponentSection } from './NestedComponentSection.js';
import { nestedComponentPathOf } from './nestedComponentEdit.js';
import { mateTargetComponentName } from './mateTargetOccurrence.js';
import { partEditViewReady } from './documentModeSwitch.js';

function eligibleCouplingPeer(joint: Joint, sourceId: string, kind: 'revolute' | 'slider'): boolean {
  return joint.id !== sourceId && joint.kind === kind && !joint.suppressed;
}

/** The actual form keeps authored expressions; all commits use the validated immutable store action. */
export function AssemblyGearCouplingForm(props: {
  readonly jointId: string;
  readonly coupling?: MechanismCoupling;
  readonly linear?: boolean;
}): React.JSX.Element | null {
  const document = useAppStore(state => state.assembly);
  const view = useAppStore(state => state.assemblyView);
  const computing = useAppStore(state => state.isComputing);
  const aId = props.coupling?.jointAId ?? props.jointId;
  const linear = props.linear === true || (props.coupling !== undefined && props.coupling.kind !== 'gear');
  const original = props.coupling;
  const peers = document?.joints.filter(peer => eligibleCouplingPeer(peer, aId, linear ? 'slider' : 'revolute')) ?? [];
  const [peerId, setPeerId] = useState(props.coupling?.jointBId ?? peers[0]?.id ?? '');
  const [kind, setKind] = useState(original === undefined || original.kind === 'gear' ? 'rackPinion' : original.kind);
  const [direction, setDirection] = useState<1 | -1>(original === undefined || original.kind === 'gear' ? 1 : original.direction);
  const [ratioSource, setRatioSource] = useState(original === undefined ? (linear ? '' : '-2')
    : original.kind === 'gear' ? original.ratio.source : original.pitchOrRadiusMm.source);
  const [phaseSource, setPhaseSource] = useState(original === undefined ? '0' : original.kind === 'gear' ? original.phaseDeg.source : original.offsetMm.source);
  const [error, setError] = useState(false);
  const joint = document?.joints.find(j => j.id === aId);
  if (document === null || joint === undefined || joint.kind !== 'revolute' || joint.suppressed) return null;
  const ready = view?.sourceDocument === document && !computing;
  const commit = (): void => {
    const state = useAppStore.getState();
    if (state.assembly !== document || view === null || state.assemblyView !== view || view.sourceDocument !== document || state.isComputing) { setError(true); return; }
    // Keep the saved expressions and Undo history when an existing linear coupling was not edited.
    if (original !== undefined && original.kind !== 'gear' && original.kind === kind
        && original.jointBId === peerId && original.direction === direction
        && original.pitchOrRadiusMm.source === ratioSource && original.offsetMm.source === phaseSource) {
      setError(false);
      return;
    }
    const ratio = evaluateExpression(ratioSource, assemblyExpressionContext(document));
    const phaseDeg = evaluateExpression(phaseSource, assemblyExpressionContext(document));
    const bounds = jointSliderBounds(document, joint, 'angle'), frames = view.jointFrames?.get(aId);
    const referenceAngleA = props.coupling?.referenceAngleA ?? (bounds.ok && frames !== undefined
      ? currentJointSliderValue({ document, joint, coordinate: 'angle', frames, placements: view.resolved.placements,
        referenceAngle: jointSliderReference(bounds.bounds) }) : null);
    if (!ratio.ok || !phaseDeg.ok || referenceAngleA === null) { setError(true); return; }
    const previous = document.mechanismCouplings ?? [];
    let serial = 1;
    const prefix = linear ? 'linear' : 'gear';
    while (previous.some(c => c.id === `${prefix}-${String(serial)}`)) serial += 1;
    const common = { id: original?.id ?? `${prefix}-${String(serial)}`,
      jointAId: aId, jointBId: peerId, referenceAngleA, suppressed: original?.suppressed ?? false };
    const next: MechanismCoupling = linear
      ? { ...common, kind, pitchOrRadiusMm: ratio.value, offsetMm: phaseDeg.value, direction }
      : { ...common, kind: 'gear', ratio: ratio.value, phaseDeg: phaseDeg.value };
    const rows = props.coupling === undefined ? [...previous, next]
      : previous.map(c => c.id === props.coupling?.id ? next : c);
    setError(!state.setAssemblyMechanismCouplings(rows));
  };
  const remove = (): void => {
    const state = useAppStore.getState();
    if (state.assembly !== document || props.coupling === undefined || state.isComputing) { setError(true); return; }
    setError(!state.setAssemblyMechanismCouplings((document.mechanismCouplings ?? [])
      .filter(c => c.id !== props.coupling?.id)));
  };
  return (
    <form className="pcad-coupling-form" aria-label={t(linear ? 'assembly.linear.title' : 'assembly.gear.title')}
      data-testid={linear ? 'assembly-linear-form' : 'assembly-gear-form'} onSubmit={event => { event.preventDefault(); commit(); }}>
      {linear ? <>
        <label className="pcad-field"><span>{t('assembly.linear.kind')}</span>
          <select className="pcad-field__input" value={kind} disabled={!ready} title={t('assembly.linear.kind')}
            onChange={(event) => { setKind(event.currentTarget.value === 'leadScrew' ? 'leadScrew' : 'rackPinion'); }}>
            <option value="rackPinion">{t('assembly.linear.rack')}</option>
            <option value="leadScrew">{t('assembly.linear.screw')}</option>
          </select>
        </label>
        <label className="pcad-field"><span>{t('assembly.linear.direction')}</span>
          <select className="pcad-field__input" value={direction} disabled={!ready} title={t('assembly.linear.direction')}
            onChange={(event) => { setDirection(event.currentTarget.value === '-1' ? -1 : 1); }}>
            <option value={1}>{t('assembly.linear.forward')}</option>
            <option value={-1}>{t('assembly.linear.reverse')}</option>
          </select>
        </label>
      </> : null}
      <label className="pcad-field"><span className="pcad-field__label">{t(linear ? 'assembly.linear.peer' : 'assembly.gear.peer')}</span>
        <select className="pcad-field__input" value={peerId} disabled={!ready}
          onChange={event => { setPeerId(event.currentTarget.value); }} title={t(linear ? 'assembly.guide.linearPeer' : 'assembly.guide.gearPeer')}>
          {peers.map(peer => <option key={peer.id} value={peer.id}>{peer.name}</option>)}
        </select></label>
      <label className="pcad-field"><span className="pcad-field__label">{t(linear ? kind === 'rackPinion' ? 'assembly.linear.radius' : 'assembly.linear.advance' : 'assembly.gear.ratio')}</span>
        <input className="pcad-field__input" value={ratioSource} disabled={!ready}
          onChange={event => { setRatioSource(event.currentTarget.value); }} title={t(linear ? kind === 'rackPinion' ? 'assembly.linear.radius' : 'assembly.linear.advance' : 'assembly.guide.gearRatio')} />
        {linear ? <span>{t('numericInput.unit.mm')}</span> : null}</label>
      <label className="pcad-field"><span className="pcad-field__label">{t(linear ? 'assembly.linear.offset' : 'assembly.gear.phase')}</span>
        <input className="pcad-field__input" value={phaseSource} disabled={!ready}
          onChange={event => { setPhaseSource(event.currentTarget.value); }} title={t(linear ? 'assembly.linear.offset' : 'assembly.guide.gearPhase')} /><span>{linear ? t('numericInput.unit.mm') : '°'}</span></label>
      <button type="submit" className="pcad-button" disabled={!ready || peers.length === 0} title={t(linear ? 'assembly.guide.linearCommit' : 'assembly.guide.gearCommit')}>
        {t(props.coupling === undefined ? 'assembly.gear.create' : 'assembly.gear.update')}</button>
      {props.coupling === undefined ? null : <button type="button" className="pcad-button"
        data-testid="assembly-gear-remove" disabled={computing} onClick={remove} title={t(linear ? 'assembly.guide.linearRemove' : 'assembly.guide.gearRemove')}>{t('assembly.gear.remove')}</button>}
      {error ? <p role="alert">{t('assembly.gear.invalid')}</p> : null}
    </form>
  );
}

/**
 * 連動の種類ごとの畳める見出し(UI の点検の指摘 14)。作った連動と新しい連動の form を 1 つの見出しの下に
 * まとめ(form の中には見出しを置かない)、式の説明は見出しのツールチップへ出す。既定は開く
 * (今の見え方と、作る・直す操作の手順を変えない)。
 */
function CouplingGroup(props: {
  readonly title: string;
  readonly hint: string;
  readonly children: React.ReactNode;
}): React.JSX.Element {
  return (
    <details className="pcad-coupling-group" open>
      <summary className="pcad-section__title" title={props.hint}>{props.title}</summary>
      {props.children}
    </details>
  );
}

export function assemblyPropertyKey(kind: 'component' | 'mate' | 'joint' | 'step', id: string): string {
  return `${kind}:${id}`;
}

const MATE_KIND_LABELS: Readonly<Record<'coincident' | 'concentric' | 'distance' | 'angle' | 'parallel' | 'perpendicular' | 'symmetric' | 'width' | 'tangent', MessageKey>> = {
  coincident: 'assembly.tool.mateCoincident', concentric: 'assembly.tool.mateConcentric',
  distance: 'assembly.tool.mateDistance', angle: 'assembly.tool.mateAngle',
  parallel: 'assembly.tool.mateParallel', perpendicular: 'assembly.tool.matePerpendicular', symmetric: 'assembly.tool.mateSymmetric',
  width: 'assembly.tool.mateWidth', tangent: 'assembly.tool.mateTangent',
};

const JOINT_KIND_LABELS: Readonly<Record<'revolute' | 'slider' | 'cylindrical' | 'ball', MessageKey>> = {
  revolute: 'assembly.tool.jointRevolute', slider: 'assembly.tool.jointSlider',
  cylindrical: 'assembly.tool.jointCylindrical', ball: 'assembly.tool.jointBall',
};

interface MatePropertyDiagnosis {
  readonly provenConflictMateIds: readonly string[];
  readonly suspectedConflictMateIds: readonly string[];
  readonly unresolvedMateIds: readonly string[];
}

/** 数学的な証明と未収束の疑いを混同せず、木と同じ状態名をプロパティへ出す。 */
export function assemblyMatePropertyState(
  mateId: string,
  hasTargetError: boolean,
  diagnosis: MatePropertyDiagnosis | null | undefined,
): MessageKey {
  if (hasTargetError || diagnosis?.unresolvedMateIds.includes(mateId) === true) {
    return 'assembly.property.unresolved';
  }
  if (diagnosis?.provenConflictMateIds.includes(mateId) === true) {
    return 'assembly.property.conflicting';
  }
  if (diagnosis?.suspectedConflictMateIds.includes(mateId) === true) {
    return 'assembly.mate.suspected';
  }
  return 'assembly.property.resolved';
}

/** アセンブリを開いたとき、右の既存区画へ選択内容を表示する。 */
export function AssemblyPropertyPanel(): React.JSX.Element {
  const document = useAppStore((state) => state.assembly);
  const selection = useAppStore((state) => state.selection);
  const library = useAppStore((state) => state.assemblyLibrary);
  const view = useAppStore((state) => state.assemblyView);
  const interference = useAppStore((state) => state.assemblyInterferenceResult);
  const interferenceTarget = useAppStore((state) => state.assemblyInterferenceTarget);
  const id = selection.length === 1 ? selection[0] : undefined;
  const component = document === null || id === undefined ? undefined : findComponent(document, id);
  const mate = document?.mates.find((item) => item.id === id);
  const joint = document?.joints.find((item) => item.id === id);
  const linearCouplings = (document?.mechanismCouplings ?? []).filter(coupling => coupling.kind !== 'gear' && coupling.jointAId === joint?.id);
  const canCreateLinear = joint !== undefined && document?.joints.some(peer => eligibleCouplingPeer(peer, joint.id, 'slider')) === true;
  const step = document?.presentation.find((item) => item.id === id);
  // A nested subassembly row (ids joined by '/') has no top-level component; its path comes from the resolved tree.
  const nestedPath = component === undefined && id !== undefined && document !== null ? subAssemblyOccurrencePathOf(document, view, id) : null;
  // Any nested component row (X-07 C): this placement only can change its look, visibility, suppression and part.
  const nestedPartPath = component === undefined && id !== undefined && document !== null ? nestedComponentPathOf(document, view, id) : null;
  const nestedSection = nestedPath === null && nestedPartPath === null ? null : <>
    {nestedPartPath === null ? null : <NestedComponentSection key={`nestedComponent:${nestedPartPath.join('/')}`} path={nestedPartPath} />}
    {nestedPath === null ? null : <SubAssemblyJointControls key={`subJoints:${nestedPath.join('/')}`} path={nestedPath} />}
  </>;
  const componentName = (componentId: string): string => document?.components.find((item) => item.id === componentId)?.name ?? componentId;
  const section = component === undefined ? mate === undefined ? joint === undefined ? step === undefined ? null : (
    <dl key={assemblyPropertyKey('step', step.id)} className="pcad-property-list">
      <dt>{t('assembly.property.name')}</dt><dd>{step.name}</dd>
      <dt>{t('assembly.property.interval')}</dt><dd>{String(step.start)}–{String(step.end)}</dd>
      {step.body.kind === 'explode' ? <><dt>{t('assembly.explode.distance')}</dt><dd>{step.body.distance.source}</dd></> : null}
    </dl>
  ) : (
    <section key={propertySectionKey('joint', joint.id)} className="pcad-section">
      <h3 className="pcad-section__title">{t('assembly.property.jointSection')}</h3>
      <dl className="pcad-property-list">
        <dt>{t('assembly.property.name')}</dt><dd>{joint.name}</dd>
        <dt>{t('assembly.property.kind')}</dt><dd>{t(JOINT_KIND_LABELS[joint.kind])}</dd>
        <dt>{t('assembly.property.targets')}</dt><dd>
          {mateTargetComponentName(document, view?.resolved, joint.a)}
          {[joint.a, joint.b].some((target) => mateTargetOccurrencePath(target).length > 1) ? <br /> : ' / '}
          {joint.fixedDatumId === undefined ? mateTargetComponentName(document, view?.resolved, joint.b) : t('assembly.gearMesh.documentAxis')}
        </dd>
        <dt>{t('assembly.property.range')}</dt><dd>{joint.minValue?.source ?? t('assembly.property.unlimited')} – {joint.maxValue?.source ?? t('assembly.property.unlimited')}</dd>
      </dl>
      <JointSliderControls joint={joint} idPrefix="property" />
      {document === null ? null : <WeldConstraintResumeControls document={document} kind="joint" id={joint.id} />}
      {joint.kind === 'revolute' && !joint.suppressed ? <>
        <OccurrenceMotionNote messageKey="assembly.motion.defaultAnglesBeforeOccurrenceMotion" />
        <CouplingGroup title={t('assembly.gear.title')} hint={t('assembly.gear.equation').replace('{a}', joint.name)}>
          {(document?.mechanismCouplings ?? []).filter(c => c.kind === 'gear').filter(c => c.jointAId === joint.id || c.jointBId === joint.id)
            .map(c => <AssemblyGearCouplingForm key={JSON.stringify([c.id, c.jointAId, c.jointBId, c.ratio.source, c.phaseDeg.source, c.referenceAngleA, c.suppressed])}
              jointId={joint.id} coupling={c} />)}
          <AssemblyGearCouplingForm key={`new:${joint.id}`} jointId={joint.id} />
        </CouplingGroup>
        {canCreateLinear || linearCouplings.length > 0 ? (
          <CouplingGroup title={t('assembly.linear.title')} hint={t('assembly.linear.hint')}>
            {linearCouplings.map(c => <AssemblyGearCouplingForm key={JSON.stringify(c)} jointId={joint.id} coupling={c} linear />)}
            {canCreateLinear ? <AssemblyGearCouplingForm key={`newLinear:${joint.id}`} jointId={joint.id} linear /> : null}
          </CouplingGroup>
        ) : null}
        <CouplingGroup title={t('assembly.cam.title')} hint={t('assembly.cam.law')}>
          <p>{t('assembly.cam.validity')}</p>
          {(document?.camCouplings ?? []).filter(c => c.camJointId === joint.id)
            .map(c => <AssemblyCamCouplingForm key={JSON.stringify([c.id, c.followerJointId, c.discRadiusMm.source, c.eccentricityMm.source,
              c.rollerRadiusMm.source, c.phaseDeg.source, c.referenceAngleCam, c.suppressed])} jointId={joint.id} coupling={c} />)}
          <AssemblyCamCouplingForm key={`newCam:${joint.id}`} jointId={joint.id} />
        </CouplingGroup>
        <CouplingGroup title={t('assembly.crossGear.title')} hint={t('assembly.crossGear.equation').replace('{a}', joint.name)}>
          {(document?.crossLevelGearCouplings ?? []).filter(c => c.parentJointId === joint.id)
            .map(c => <AssemblyCrossLevelGearForm key={JSON.stringify([c.id, c.childPath, c.childJointId, c.ratio.source,
              c.phaseDeg.source, c.suppressed])} jointId={joint.id} coupling={c} />)}
          <AssemblyCrossLevelGearForm key={`newCross:${joint.id}`} jointId={joint.id} />
          <p>{t('assembly.crossGear.camPending')}</p>
        </CouplingGroup>
        <CouplingGroup title={t('assembly.crossCam.title')} hint={t('assembly.crossCam.law').replace('{a}', joint.name)}>
          <p>{t('assembly.crossCam.authoredLaw')}</p>
          {(document?.crossLevelCamCouplings ?? []).filter(c => c.camJointId === joint.id)
            .map(c => <AssemblyCrossLevelCamForm key={JSON.stringify([c.id, c.childPath, c.childJointId, c.discRadiusMm.source,
              c.eccentricityMm.source, c.rollerRadiusMm.source, c.phaseDeg.source, c.offsetMm.source, c.direction, c.suppressed])}
              jointId={joint.id} cam={c} />)}
          <AssemblyCrossLevelCamForm key={`newCrossCam:${joint.id}`} jointId={joint.id} />
        </CouplingGroup>
      </> : null}
    </section>
  ) : (
    <section key={propertySectionKey('mate', mate.id)} className="pcad-section">
      <h3 className="pcad-section__title">{t('assembly.property.mateSection')}</h3>
      <dl className="pcad-property-list">
        <dt>{t('assembly.property.name')}</dt><dd>{mate.name}</dd>
        <dt>{t('assembly.property.kind')}</dt><dd>{t(MATE_KIND_LABELS[mate.kind])}</dd>
        <dt>{t('assembly.property.targets')}</dt><dd>
          {mateTargetComponentName(document, view?.resolved, mate.a)}
          {/* 部分組立の中の部品の名は「外 / 中」なので、相手との間は行を分ける。 */}
          {[mate.a, mate.b].some((target) => mateTargetOccurrencePath(target).length > 1) ? <br /> : ' / '}
          {mateTargetComponentName(document, view?.resolved, mate.b)}
        </dd>
        <dt>{t('assembly.property.value')}</dt><dd>{mate.value?.source ?? '0'}</dd>
        <dt>{t('assembly.property.state')}</dt><dd>{t(assemblyMatePropertyState(
          mate.id,
          (view?.mateTargetErrors.get(mate.id)?.length ?? 0) > 0,
          view?.diagnosis,
        ))}</dd>
      </dl>
      {document === null ? null : <WeldConstraintResumeControls document={document} kind="mate" id={mate.id} />}
    </section>
  ) : (
    <section key={propertySectionKey('component', component.id)} className="pcad-section">
      <h3 className="pcad-section__title">{t('assembly.property.componentSection')}</h3>
      <dl className="pcad-property-list">
        <dt>{t('assembly.property.name')}</dt><dd>{component.name}</dd>
        <dt>{t('assembly.property.fixed')}</dt><dd>{t(component.fixed ? 'assembly.property.yes' : 'assembly.property.no')}</dd>
        <dt>{t('assembly.property.visible')}</dt><dd>{t(component.visible ? 'assembly.property.yes' : 'assembly.property.no')}</dd>
        <dt>{t('assembly.property.material')}</dt><dd>{component.materialId ?? t('assembly.property.unset')}</dd>
        <dt>{t('assembly.property.position')}</dt><dd>{component.placement.position.map((value) => value.source).join(', ')}</dd>
        <dt>{t('assembly.property.orientation')}</dt><dd>{(() => {
          const value = quaternionToAxisAngle(component.placement.rotation);
          return `${(value.angleRadians * 180 / Math.PI).toFixed(2)}° (${value.axis.map((item) => item.toFixed(2)).join(', ')})`;
        })()}</dd>
        <dt>{t('assembly.property.sourceFile')}</dt><dd>{componentSourceLabel(library, component.source)}</dd>
      </dl>
      {document !== null && view !== null ? <SavedSideSeatControls document={document} view={view} component={component} /> : null}
      {document !== null && view !== null ? <ComponentRotationForm document={document} view={view} component={component} /> : null}
      {document !== null ? <ComponentPoseForm document={document} component={component} /> : null}
      {document !== null ? <ComponentLookForm document={document} component={component} /> : null}
      {document !== null && view !== null ? <CopyPlacePointButton componentId={component.id} /> : null}
      {component.source.kind === 'part'
        ? <><BeginPartEditButton componentId={component.id} />
          <SeparatePartEditButton componentId={component.id} partRef={component.source.partRef} />
          <AssemblyContextReferenceForm key={`context:${component.id}`} componentId={component.id} /></> : null}
      {component.source.kind === 'standardPart' ? <>
        <SteelToPartButton componentId={component.id} source={component.source} />
        <MeasuredSpringOptions componentId={component.id} source={component.source} />
        <MeasuredSteelStockOptions componentId={component.id} source={component.source} />
        <ShaftOrCouplingOptions componentId={component.id} source={component.source} />
        <ConfirmedP11LengthOptions componentId={component.id} source={component.source} />
        <PulleyDimensionOptions componentId={component.id} source={component.source} />
        <ComponentRepresentationControls component={component} />
        <DrivePartNote source={component.source} />
      </> : null}
      {component.source.kind === 'subAssembly'
        ? <SubAssemblyJointControls key={`subJoints:${component.id}`} path={[component.id]} /> : null}
    </section>
  );
  const interferenceEmptyKey = interference === null ? null : emptyInterferenceMessageKey(interference)
    ?? (interference.failure === null ? null : interferenceRootFailureKey(interference.failure.code));
  const interferenceSection = interference === null ? null : (
    <section key={propertySectionKey('interference')} className="pcad-section">
      <h3 className="pcad-section__title">{t('assembly.property.interferenceSection')}</h3>
      {interferenceTarget === null ? null : <p>{interferenceScopeText(interferenceTarget)}</p>}
      {interferenceEmptyKey === null ? null : <p>{t(interferenceEmptyKey)}</p>}
      {interferenceEmptyKey !== 'assembly.error.internal' && hasInternalInterferencePairFailure(interference)
        ? <p>{t('assembly.error.internal')}</p> : null}
      {interference.pairs.length === 0 ? null : (
        <dl className="pcad-property-list">
          {interferenceRows(interference, (id) => interferenceTarget?.names.get(id) ?? componentName(id)).map((row) => (
            <div key={row.key} className="pcad-property-list__pair">
              <dt>{row.aName} × {row.bName}</dt><dd>{row.volumeText}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
  return (
    <section className="pcad-panel pcad-panel--right">
      <h2 className="pcad-panel__title">{t('propertyPanel.title')}</h2>
      <div className="pcad-panel__body">
        <ReferenceRepairSection />
        <AssemblyCrossLevelGearRepairs />
        <SupportedSpurGearMeshControl />
        <AssemblyRenderControls componentId={component?.id} />
        {section ?? nestedSection ?? <div className="pcad-panel__empty"><EmptyBoxIcon size={28} />
          <p className="pcad-panel__empty-text">{t('propertyPanel.empty')}</p></div>}
        <AssemblyParameterPanel />
        {interferenceSection}
        <div key={propertySectionKey('bom')}><BomTable /></div>
        <AssemblyStabilitySection />
      </div>
    </section>
  );
}

function BeginPartEditButton({ componentId }: { readonly componentId: string }): React.JSX.Element {
  // ツールバーの「部品」のタブ(X-01)と同じ条件。
  const ready = useAppStore(state => partEditViewReady(state, componentId));
  return <button type="button" className="pcad-button" disabled={!ready} title={t('assembly.guide.partEditBegin')} onClick={() => {
    const state = useAppStore.getState();
    // 断った時は理由の文を出す(W-01)。理由を決められない時(照らした後に状態が替わった)だけ、今までの文。
    if (!state.beginAssemblyPartEdit(componentId)) {
      state.setFileMessage({ key: assemblyPartEditRefusal(state, componentId) ?? 'assembly.partEdit.unavailable', failed: true });
    }
  }}>{t('assembly.partEdit.begin')}</button>;
}

/** 掛けたベルト・チェーンの行の注(チェーンは規格の限度の寸法で描いた事)。掛ける窓と同じ文を、置いた後の部品にも出す。 */
function DrivePartNote({ source }: { readonly source: ComponentSource }): React.JSX.Element | null {
  if (source.kind !== 'standardPart' || source.catalog !== 'catalogItem') return null;
  const { family, item } = source.options;
  const note = PRODUCT_DRIVE_CATALOG.profiles.find((profile) => profile.family.id === family && profile.row.key === item)?.row.note ?? '';
  return note === '' ? null : <p className="pcad-panel__note" role="note">{note}</p>;
}
