/**
 * ベルト・チェーンを掛ける(Q-04)の窓(モーダルにしない。確定だけが文書を変える)。種類・呼び・幅かリブの数・輪ごとの軸と大きさ・長さ・
 * 動かす輪を入れると、今の中心距離・選んだ長さに合う中心距離と差・作る部品の数を予告し、断る時は理由を出す。予告が通るまで確定を押せない。
 * 長さは、今の中心距離に近い候補(短い方・長い方)の釦でも入れられる。
 */
import { useId, useRef } from 'react';
import { PRODUCT_DRIVE_CATALOG } from '@pointercad/model';

import { isCompositionKey } from '../commands/compositionKey.js';
import { t, type MessageKey } from '../i18n/t.js';
import { useDialogFocus } from '../shell/dialogFocus.js';
import { DraggableWindowTitle } from '../sketch/DraggableWindowTitle.js';
import { useAppStore } from '../store/useAppStore.js';
import {
  DRIVE_BELT_AXES, DRIVE_BELT_MOVES, driveBeltCandidate, driveBeltKinds, driveBeltPaths, driveBeltProfile, driveBeltProfiles, driveBeltReady,
  driveBeltToothed, withDriveBeltWheel, type DriveBeltAxis, type DriveBeltDraft, type DriveBeltDraftPatch, type DriveBeltKind, type DriveBeltMove,
  type DriveBeltPreview,
} from './driveBeltDraft.js';
import { driveBeltNumber, driveBeltPreviewText, driveBeltRefused } from './driveBeltText.js';
import { occurrenceComponentName } from './mateTargetOccurrence.js';

/** 種類 → 名前の鍵。 */
const KIND_KEYS: Readonly<Record<DriveBeltKind, MessageKey>> = {
  timingBelt: 'assembly.drive.kinds.timingBelt', vBelt: 'assembly.drive.kinds.vBelt', vRibbedBelt: 'assembly.drive.kinds.vRibbedBelt',
  rollerChain: 'assembly.drive.kinds.rollerChain',
};
/** 輪の軸 → 名前の鍵。 */
const AXIS_KEYS: Readonly<Record<DriveBeltAxis, MessageKey>> = {
  catalog: 'assembly.drive.axes.catalog', x: 'assembly.drive.axes.x', y: 'assembly.drive.axes.y', z: 'assembly.drive.axes.z',
};
/** 動かす輪 → 名前の鍵(輪は 1 から数えて見せる)。 */
const MOVE_KEYS: Readonly<Record<DriveBeltMove, MessageKey>> = {
  none: 'assembly.drive.moves.none', '0': 'assembly.drive.moves.wheel1', '1': 'assembly.drive.moves.wheel2',
};
/** 長さの欄の名前(歯付きベルトは歯数、チェーンはリンク数、ほかは長さ mm)。 */
const SELECTION_KEYS: Readonly<Record<DriveBeltKind, MessageKey>> = {
  timingBelt: 'assembly.drive.selection.teeth', vBelt: 'assembly.drive.selection.length', vRibbedBelt: 'assembly.drive.selection.length',
  rollerChain: 'assembly.drive.selection.links',
};

interface FieldsProps {
  readonly draft: DriveBeltDraft;
  readonly update: (patch: DriveBeltDraftPatch) => void;
}

/** 呼び・幅(歯付きベルト)・リブの数(V リブドベルト)。 */
function ProfileFields({ draft, update }: FieldsProps): React.JSX.Element {
  const profiles = driveBeltProfiles(PRODUCT_DRIVE_CATALOG, draft.kind);
  const profile = driveBeltProfile(PRODUCT_DRIVE_CATALOG, draft);
  const widths = draft.kind === 'timingBelt' ? profile?.widths ?? [] : [];
  return (<>
    <label className="pcad-field">
      <span className="pcad-field__label">{t('assembly.drive.profile')}</span>
      <select className="pcad-field__input" value={draft.profileKey} name="profile" data-testid="drive-belt-profile" title={t('assembly.drive.profileTooltip')}
        onChange={(event) => { update({ profileKey: event.currentTarget.value }); }}>
        {profiles.map((profile) => <option key={profile.row.key} value={profile.row.key}>{profile.row.size}</option>)}
      </select>
    </label>
    {profile?.row.note ? <p className="pcad-popover__hint">{profile.row.note}</p> : null}
    {draft.kind === 'timingBelt' ? (
      <label className="pcad-field">
        <span className="pcad-field__label">{t('assembly.drive.width')}</span>
        <select className="pcad-field__input" value={draft.widthKey} data-testid="drive-belt-width" title={t('assembly.drive.widthTooltip')}
          onChange={(event) => { update({ widthKey: event.currentTarget.value }); }}>
          {widths.map((width) => <option key={width.key} value={width.key}>{driveBeltNumber(width.width)}</option>)}
        </select>
      </label>) : null}
    {widths.length > 0 ? <p className="pcad-popover__hint">{t('assembly.drive.referenceWidthCombination')}</p> : null}
    {draft.kind === 'vRibbedBelt' ? (
      <label className="pcad-field">
        <span className="pcad-field__label">{t('assembly.drive.ribCount')}</span>
        <input className="pcad-field__input" value={draft.ribCount} data-testid="drive-belt-rib-count" title={t('assembly.drive.ribCountTooltip')}
          onChange={(event) => { update({ ribCount: event.currentTarget.value }); }} />
      </label>) : null}
  </>);
}

/** 輪 1 つの軸と大きさ(見出しは輪の番号と部品の名前)。 */
function WheelFields({ draft, update, index, name }: FieldsProps & { readonly index: 0 | 1; readonly name: string }): React.JSX.Element {
  const wheel = draft.wheels[index];
  const number = String(index + 1);
  return (
    <fieldset className="pcad-field" data-testid={`drive-belt-wheel-${number}`}>
      <legend className="pcad-field__label">{t('assembly.drive.wheel').split('{wheel}').join(number).split('{name}').join(name)}</legend>
      <label className="pcad-field">
        <span className="pcad-field__label">{t('assembly.drive.axis')}</span>
        <select className="pcad-field__input" value={wheel.axis} data-testid={`drive-belt-axis-${number}`} title={t('assembly.drive.axisTooltip')}
          onChange={(event) => {
            const picked = DRIVE_BELT_AXES.find((axis) => axis === event.currentTarget.value);
            if (picked !== undefined) update({ wheels: withDriveBeltWheel(draft.wheels, index, { axis: picked }) });
          }}>
          {DRIVE_BELT_AXES.map((axis) => <option key={axis} value={axis}>{t(AXIS_KEYS[axis])}</option>)}
        </select>
      </label>
      <label className="pcad-field">
        <span className="pcad-field__label">{t(driveBeltToothed(draft.kind) ? 'assembly.drive.sizeTeeth' : 'assembly.drive.sizeDiameter')}</span>
        <input className="pcad-field__input" value={wheel.size} data-testid={`drive-belt-size-${number}`} title={t('assembly.drive.sizeTooltip')}
          onChange={(event) => { update({ wheels: withDriveBeltWheel(draft.wheels, index, { size: event.currentTarget.value }) }); }} />
      </label>
    </fieldset>
  );
}

/** 長さ(候補の釦つき)と動かす輪。 */
function SelectionFields({ draft, update, preview }: FieldsProps & { readonly preview: DriveBeltPreview | null }): React.JSX.Element {
  const listId = useId();
  const callouts = driveBeltProfile(PRODUCT_DRIVE_CATALOG, draft)?.timingLengthCallouts;
  const calloutText = (teeth: number): string => {
    const size = callouts?.[teeth];
    return size === undefined ? driveBeltNumber(teeth) : t('assembly.drive.selection.catalogSize')
      .replace('{callout}', size.callout).replace('{length}', driveBeltNumber(size.pitchLengthMm))
      .replace('{teeth}', driveBeltNumber(teeth));
  };
  const candidate = (which: 'shorter' | 'longer', key: MessageKey, tooltip: MessageKey): React.JSX.Element => {
    const value = driveBeltCandidate(preview, which);
    return (
      <button type="button" className="pcad-button" disabled={value === null} data-testid={`drive-belt-${which}`} title={t(tooltip)}
        onClick={() => { if (value !== null) update({ selection: String(value) }); }}>
        {value === null ? t(key) : `${t(key)} ${calloutText(value)}`}</button>
    );
  };
  return (<>
    <label className="pcad-field">
      <span className="pcad-field__label">{t(SELECTION_KEYS[draft.kind])}</span>
      <input className="pcad-field__input" value={draft.selection} data-testid="drive-belt-selection" title={t('assembly.drive.selectionTooltip')}
        list={callouts === undefined ? undefined : listId}
        onChange={(event) => { update({ selection: event.currentTarget.value }); }} />
      {callouts === undefined ? null : <datalist id={listId}>
        {Object.keys(callouts).map((teeth) => <option key={teeth} value={teeth} label={calloutText(Number(teeth))} />)}
      </datalist>}
    </label>
    <div className="pcad-popover__actions">
      {candidate('shorter', 'assembly.drive.selection.shorter', 'assembly.drive.selection.shorterTooltip')}
      {candidate('longer', 'assembly.drive.selection.longer', 'assembly.drive.selection.longerTooltip')}
    </div>
    <label className="pcad-field">
      <span className="pcad-field__label">{t('assembly.drive.move')}</span>
      <select className="pcad-field__input" value={draft.move} data-testid="drive-belt-move" title={t('assembly.drive.moveTooltip')}
        onChange={(event) => {
          const picked = DRIVE_BELT_MOVES.find((move) => move === event.currentTarget.value);
          if (picked !== undefined) update({ move: picked });
        }}>
        {DRIVE_BELT_MOVES.map((move) => <option key={move} value={move}>{t(MOVE_KEYS[move])}</option>)}
      </select>
    </label>
  </>);
}

export function DriveBeltPopover(): React.JSX.Element | null {
  const draft = useAppStore((state) => state.assemblyDriveBeltDraft);
  const preview = useAppStore((state) => state.assemblyDriveBeltPreview);
  const document = useAppStore((state) => state.assembly);
  const resolved = useAppStore((state) => state.assemblyView?.resolved);
  const root = useRef<HTMLFormElement>(null);
  const first = useRef<HTMLSelectElement>(null);
  // 開いた時は最初の欄(種類)へ、閉じた時は開いた元(「組む」のメニューの釦)へ焦点を戻す(C-03)。
  useDialogFocus(() => root.current, draft !== null, { initial: () => draft?.editingRecord === undefined ? first.current
    : root.current?.querySelector<HTMLSelectElement>('select[name=profile]') ?? null });
  if (draft === null) return null;
  const title = t('assembly.drive.title');
  const update = useAppStore.getState().updateDriveBeltDraft;
  const kinds = driveBeltKinds(PRODUCT_DRIVE_CATALOG);
  const wheelName = (index: 0 | 1): string => occurrenceComponentName(document, resolved, driveBeltPaths(draft)[index]);
  return (
    <form ref={root} className="pcad-popover pcad-popover--frame-slot" role="dialog" aria-label={title} data-testid="drive-belt"
      onSubmit={(event) => { event.preventDefault(); useAppStore.getState().commitDriveBelt(); }}
      onKeyDown={(event) => {
        // Esc で閉じる(ほかの組立の窓と同じ。字の変換を確定する Esc では閉じない)。
        if (event.key !== 'Escape' || isCompositionKey(event.nativeEvent)) return;
        event.preventDefault(); event.stopPropagation(); useAppStore.getState().cancelDriveBelt();
      }}>
      <DraggableWindowTitle className="pcad-popover__title">{title}</DraggableWindowTitle>
      <p role="status">{t(draft.editingRecord === undefined ? 'assembly.drive.prompt' : 'assembly.drive.editPrompt')}</p>
      <div className="pcad-popover__fields">
        <label className="pcad-field">
          <span className="pcad-field__label">{t('assembly.drive.kind')}</span>
          <select ref={first} className="pcad-field__input" value={draft.kind} data-testid="drive-belt-kind" disabled={draft.editingRecord !== undefined} title={t('assembly.drive.kindTooltip')}
            onChange={(event) => {
              const picked = kinds.find((kind) => kind === event.currentTarget.value);
              if (picked !== undefined) update({ kind: picked });
            }}>
            {kinds.map((kind) => <option key={kind} value={kind}>{t(KIND_KEYS[kind])}</option>)}
          </select>
        </label>
        <ProfileFields draft={draft} update={update} />
        <WheelFields draft={draft} update={update} index={0} name={wheelName(0)} />
        <WheelFields draft={draft} update={update} index={1} name={wheelName(1)} />
        <SelectionFields draft={draft} update={update} preview={preview} />
      </div>
      <p role={driveBeltRefused(preview) ? 'alert' : 'status'} data-testid="drive-belt-preview">{driveBeltPreviewText(preview)}</p>
      <div className="pcad-popover__actions">
        <button type="submit" className="pcad-button" disabled={!driveBeltReady(preview)} data-testid="drive-belt-commit"
          title={t('assembly.drive.commitTooltip')}>{t('assembly.drive.commit')}</button>
        <button type="button" className="pcad-button" title={t('assembly.drive.cancelTooltip')}
          onClick={() => { useAppStore.getState().cancelDriveBelt(); }}>
          {t('assembly.drive.cancel')}</button>
      </div>
    </form>
  );
}
