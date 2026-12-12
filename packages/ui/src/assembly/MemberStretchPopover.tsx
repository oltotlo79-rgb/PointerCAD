/**
 * 伸縮(E-13)の窓(モーダルにしない。確定だけが文書を変える)。向き・面の位置・量を入れると、伸び縮みする部材の数と動く部品の数を予告し、
 * 断る時は理由と部品の数(部品の名前の初めの 3 つ)を出す。予告が通るまで確定を押せない。
 * 外形を目標の値に(N-30 の F17): 目標の欄に字が在る間は量の欄を押せなくして、目標から出した量を見せ、今の外形・見込み・理由を予告に添える。
 */
import { useMemo, useRef } from 'react';
import type { MemberStretchPlan } from '@pointercad/model';

import { isCompositionKey } from '../commands/compositionKey.js';
import { t, type MessageKey } from '../i18n/t.js';
import { useDialogFocus } from '../shell/dialogFocus.js';
import { DraggableWindowTitle } from '../sketch/DraggableWindowTitle.js';
import { displayNumber } from '../sketch/numericInputPresentation.js';
import { useAppStore } from '../store/useAppStore.js';
import { MEMBER_STRETCH_DIRECTIONS, memberStretchReady, memberStretchTargeting, type MemberStretchPreview } from './memberStretchDraft.js';
import type { StretchOutlineCheck, StretchOutlineReason } from './memberStretchOutline.js';

/** 断る理由に添える部品の名前の数。 */
const NAMED_PARTS = 3;
/** 外形の理由の符号 → 文の鍵(符号の数え漏れは型で落ちる)。 */
const OUTLINE_REASON_KEYS: Readonly<Record<StretchOutlineReason, MessageKey>> = {
  target: 'assembly.memberStretch.outline.reason.target', noOutline: 'assembly.memberStretch.outline.reason.noOutline',
  partial: 'assembly.memberStretch.outline.reason.partial', noMember: 'assembly.memberStretch.outline.reason.noMember',
  mismatch: 'assembly.memberStretch.outline.reason.mismatch',
};
/** 向きの軸 → 外形の幅の名前の鍵(X は幅 W・Y は奥行 D・Z は高さ H。組立の外形の W × D × H と同じ)。 */
const OUTLINE_AXIS_KEYS: Readonly<Record<0 | 1 | 2, MessageKey>> = {
  0: 'assembly.memberStretch.outline.axis.x', 1: 'assembly.memberStretch.outline.axis.y', 2: 'assembly.memberStretch.outline.axis.z',
};

const shown = (value: number): string => displayNumber(value).text;
const fill = (key: MessageKey, values: Readonly<Record<string, string>>): string =>
  Object.entries(values).reduce((text, [name, value]) => text.split(`{${name}}`).join(value), t(key));

/** 計画の文(通る時は数、断る時は理由と数と名前)。 */
function planText(plan: MemberStretchPlan, names: ReadonlyMap<string, string>): string {
  if (plan.ok) {
    return t('assembly.memberStretch.summary').replace('{stretched}', String(plan.stretched.length)).replace('{moved}', String(plan.moved.length));
  }
  const named = plan.componentIds.slice(0, NAMED_PARTS).map((id) => names.get(id) ?? id).join(t('display.listSeparator'));
  return t(`assembly.memberStretch.reason.${plan.reason}`).replace('{count}', String(plan.count)).replace('{names}', named);
}

/** 外形の文: 今の幅と見込み(見込みが無ければ今の幅だけ)、理由(外形に入っていない部品の数つき)、近い値の印。部分の間は空白 1 つ。 */
function outlineText(check: StretchOutlineCheck): string {
  const axis = t(OUTLINE_AXIS_KEYS[check.axis]);
  const { current, target, predicted } = check;
  const value = current === null ? null : predicted !== null && target !== null
    ? fill('assembly.memberStretch.outline.planned', { axis, current: shown(current), predicted: shown(predicted), target: shown(target) })
    : fill('assembly.memberStretch.outline.now', { axis, current: shown(current) });
  return [value, check.reason === null ? null : fill(OUTLINE_REASON_KEYS[check.reason], { count: String(check.excluded) }),
    check.approximate ? t('assembly.memberStretch.outline.approximate') : null]
    .filter((part): part is string => part !== null).join(' ');
}

/** 予告の文(入力が読めない・外形を測っている時はその文。目標で伸ばす時は計画の文に外形の文を添える)。 */
function previewText(preview: MemberStretchPreview | null, names: ReadonlyMap<string, string>): string {
  if (preview === null) return '';
  if (preview.kind === 'issue') return t(`assembly.memberStretch.issue.${preview.issue}`);
  if (preview.kind === 'measuring') return t('assembly.memberStretch.outline.measuring');
  if (preview.kind === 'outline') return outlineText(preview.outline);
  const text = planText(preview.plan, names);
  return preview.outline === undefined ? text : `${text} ${outlineText(preview.outline)}`;
}

/** 断る予告か(計画が断る・外形に理由がある)。 */
function previewRefused(preview: MemberStretchPreview | null): boolean {
  if (preview?.kind === 'outline') return true;
  return preview?.kind === 'plan' && (!preview.plan.ok || (preview.outline !== undefined && preview.outline.reason !== null));
}

/** 量の欄に見せる字(目標で伸ばす時は目標から出した量。まだ出せない時は空)。 */
function amountText(preview: MemberStretchPreview | null, typed: string, targeting: boolean): string {
  if (!targeting) return typed;
  const amount = preview?.kind === 'plan' ? preview.outline?.amount ?? null : null;
  return amount === null ? '' : shown(amount);
}

export function MemberStretchPopover(): React.JSX.Element | null {
  const draft = useAppStore((state) => state.assemblyMemberStretchDraft);
  const preview = useAppStore((state) => state.assemblyMemberStretchPreview);
  const document = useAppStore((state) => state.assembly);
  const names = useMemo(() => new Map(document?.components.map((component): readonly [string, string] => [component.id, component.name]) ?? []),
    [document]);
  const root = useRef<HTMLFormElement>(null);
  const first = useRef<HTMLSelectElement>(null);
  // 開いた時は最初の欄(向き)へ、閉じた時は開いた元(「組む」のメニューの釦)へ焦点を戻す(C-03)。
  useDialogFocus(() => root.current, draft !== null, { initial: () => first.current });
  if (draft === null) return null;
  const title = t('assembly.memberStretch.title');
  const ready = memberStretchReady(preview);
  const targeting = memberStretchTargeting(draft);
  const update = useAppStore.getState().updateMemberStretchDraft;
  return (
    <form ref={root} className="pcad-popover pcad-popover--frame-slot" role="dialog" aria-label={title} data-testid="member-stretch"
      onSubmit={(event) => { event.preventDefault(); useAppStore.getState().commitMemberStretch(); }}
      onKeyDown={(event) => {
        // Esc で閉じる(ほかの組立の窓と同じ。字の変換を確定する Esc では閉じない)。
        if (event.key !== 'Escape' || isCompositionKey(event.nativeEvent)) return;
        event.preventDefault(); event.stopPropagation(); useAppStore.getState().cancelMemberStretch();
      }}>
      <DraggableWindowTitle className="pcad-popover__title">{title}</DraggableWindowTitle>
      <p role="status">{t('assembly.memberStretch.prompt')}</p>
      <div className="pcad-popover__fields">
        <label className="pcad-field">
          <span className="pcad-field__label">{t('assembly.memberStretch.direction')}</span>
          <select ref={first} className="pcad-field__input" value={draft.direction} data-testid="member-stretch-direction"
            title={t('assembly.memberStretch.directionTooltip')}
            onChange={(event) => {
              const picked = MEMBER_STRETCH_DIRECTIONS.find((entry) => entry.direction === event.currentTarget.value);
              if (picked !== undefined) update({ direction: picked.direction });
            }}>
            {MEMBER_STRETCH_DIRECTIONS.map((entry) => (
              <option key={entry.direction} value={entry.direction}>{t(`assembly.memberStretch.directions.${entry.name}`)}</option>))}
          </select>
        </label>
        <label className="pcad-field">
          <span className="pcad-field__label">{t('assembly.memberStretch.plane')}</span>
          <input className="pcad-field__input" value={draft.plane} data-testid="member-stretch-plane" title={t('assembly.memberStretch.planeTooltip')}
            onChange={(event) => { update({ plane: event.currentTarget.value }); }} />
        </label>
        <label className="pcad-field">
          <span className="pcad-field__label">{t('assembly.memberStretch.amount')}</span>
          <input className="pcad-field__input" value={amountText(preview, draft.amount, targeting)} disabled={targeting}
            data-testid="member-stretch-amount" title={t('assembly.memberStretch.amountTooltip')}
            onChange={(event) => { update({ amount: event.currentTarget.value }); }} />
        </label>
        <label className="pcad-field">
          <span className="pcad-field__label">{t('assembly.memberStretch.outline.target')}</span>
          <input className="pcad-field__input" value={draft.target} data-testid="member-stretch-target"
            title={t('assembly.memberStretch.outline.targetTooltip')}
            onChange={(event) => { update({ target: event.currentTarget.value }); }} />
        </label>
      </div>
      <p role={previewRefused(preview) ? 'alert' : 'status'} data-testid="member-stretch-preview">
        {previewText(preview, names)}</p>
      <div className="pcad-popover__actions">
        <button type="submit" className="pcad-button" disabled={!ready} data-testid="member-stretch-commit"
          title={t('assembly.memberStretch.commitTooltip')}>{t('assembly.memberStretch.commit')}</button>
        <button type="button" className="pcad-button" title={t('assembly.memberStretch.cancelTooltip')}
          onClick={() => { useAppStore.getState().cancelMemberStretch(); }}>
          {t('assembly.memberStretch.cancel')}</button>
      </div>
    </form>
  );
}
