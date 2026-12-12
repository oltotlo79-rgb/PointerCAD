import { executeCommand } from '../../commands/commandRegistry.js';
import { toolbarCommand, toolbarCommandId } from '../../commands/toolbarCommandCatalog.js';
import { currentCommandLabel } from '../../commands/commandLabels.js';
import { currentShortcutAssignments } from '../../settings/shortcutSettings.js';
/**
 * 吸い付きの種類の一覧(FR-107、FR-322)。一覧ごとに 1 ファイルへ分けた。
 */

import { useEffect, useRef, useState } from 'react';
import { t } from '../../i18n/t.js';
import type { SnapKind } from '../../sketch/snapMath.js';
import { TRACK_ANGLE_STEPS } from '../../sketch/trackMath.js';
import { useViewportFit } from '../../sketch/useViewportFit.js';
import { editingDocumentKind } from '../../store/documentKind.js';
import { useAppStore } from '../../store/useAppStore.js';
import { ChevronRightIcon } from '../icons.js';
import { angleStepLabel, selectTrackAngleStep, SNAP_KINDS_UI } from './sketchToolTables.js';
import { LABEL_SEPARATOR, NAME_SEPARATOR } from './toolbarShared.js';

interface SnapKindsMenuProps {
  readonly snapEnabled: boolean;
  readonly snapKinds: readonly SnapKind[];
  /** 向きの吸着の角度の刻み(度)。`settings.ts` が端末に覚える(FR-110)。 */
  readonly trackAngleStep: number;
}

/**
 * 吸着の種別の畳んだ一覧。
 *
 * モーダルにしないので、開いている間も背後の視点操作と作図はそのまま効く。
 * 開いているかどうかは見た目だけの一時状態なので、ここでだけ持つ
 * (rules/04-設計の規律.md「useState は表示専用の一時状態だけ」)。
 * 吸着の入り切りと種別そのものはストアが正本。
 */
export function SnapKindsMenu({
  snapEnabled,
  snapKinds,
  trackAngleStep,
}: SnapKindsMenuProps): React.JSX.Element {
  const documentKind = useAppStore(editingDocumentKind);
  const assignments = useAppStore(state => currentShortcutAssignments(state.displaySettings));
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  // 開いた一覧を画面の中へ収める(端から寄せ、画面より大きい分は中で送る。X-11)。
  useViewportFit(panelRef, open);

  useEffect(() => {
    if (!open) {
      return;
    }
    // 外を押したら閉じる。モーダルの覆いを作らないので、押した先の操作はそのまま通る。
    const onPointerDown = (event: PointerEvent): void => {
      const container = containerRef.current;
      if (container !== null && event.target instanceof Node && !container.contains(event.target)) {
        setOpen(false);
      }
    };
    globalThis.addEventListener('pointerdown', onPointerDown);
    return () => {
      globalThis.removeEventListener('pointerdown', onPointerDown);
    };
  }, [open]);

  const kinds = SNAP_KINDS_UI.filter((entry) => toolbarCommand(toolbarCommandId('snap', entry.kind))
    ?.documentKinds.includes(documentKind) === true);
  const memberDivisionLabel = (kind: SnapKind): boolean => documentKind === 'assembly' && kind === 'midpoint';
  const activeNames = kinds.filter((entry) => snapKinds.includes(entry.kind)).map((entry) =>
    t(memberDivisionLabel(entry.kind) ? 'toolbar.snap.memberDivision' : entry.labelKey),
  );
  // 畳んでいても何が効いているかを読めるようにし、続けて開き方を伝える(NFR-UX-7)。
  const summary = `${t('toolbar.snap.kindsLabel')}${LABEL_SEPARATOR}${
    activeNames.length === 0 ? t('toolbar.snap.kindsNone') : activeNames.join(NAME_SEPARATOR)
  }\n${t('toolbar.snap.kindsHint')}`;

  return (
    <div
      className="pcad-menu"
      ref={containerRef}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) {
          event.stopPropagation();
          setOpen(false);
        }
      }}
    >
      <button
        type="button"
        className="pcad-button pcad-menu__trigger"
        title={summary}
        aria-label={t('toolbar.snap.kindsLabel')}
        aria-haspopup="true"
        aria-expanded={open}
        aria-disabled={!snapEnabled}
        data-menu-trigger=""
        onClick={() => {
          // 吸着が切のときは種別を選ぶ意味がないので開かない(NFR-UX-5)。
          if (snapEnabled) {
            setOpen(!open);
          }
        }}
      >
        <span className="pcad-menu__count">
          {`${String(activeNames.length)}/${String(kinds.length)}`}
        </span>
        <ChevronRightIcon className="pcad-menu__chevron" />
      </button>
      {open ? (
        <div ref={panelRef} className="pcad-menu__panel" role="group" aria-label={t('toolbar.snap.kindsLabel')}>
          {kinds.map((entry) => (
            <button
              key={entry.kind}
              type="button"
              className="pcad-button pcad-menu__item"
              data-command-id={toolbarCommandId('snap', entry.kind)} data-help-topic="snap"
              title={`${currentCommandLabel(toolbarCommandId('snap', entry.kind), assignments, documentKind)}: ${t(memberDivisionLabel(entry.kind) ? 'toolbar.snap.memberDivisionTooltip' : entry.tooltipKey)}`}
              aria-pressed={snapKinds.includes(entry.kind)}
              onClick={() => {
                executeCommand(toolbarCommandId('snap', entry.kind));
              }}
            >
              <entry.Icon />
              {t(memberDivisionLabel(entry.kind) ? 'toolbar.snap.memberDivision' : entry.labelKey)}
            </button>
          ))}
          {/*
            角度の刻み(FR-110)。**「角度」の入切のすぐ下**へ置く。この値が効くのは
            「角度」だけなので、設定パネル(テーマ・拡大率)へ離して置くより、切り替える札の
            隣にあるほうが結び付きが分かる(NFR-UX-1)。値そのものは表示設定と同じ 1 つの鍵で
            端末に覚える(`settings.ts`)。
          */}
          {documentKind === 'part' ? <>
            <span className="pcad-menu__section">{t('toolbar.snap.angleStepLabel')}</span>
            <div
              className="pcad-segmented pcad-menu__steps"
              role="group"
              aria-label={t('toolbar.snap.angleStepLabel')}
            >
              {TRACK_ANGLE_STEPS.map((step) => (
                <button
                  key={step}
                  type="button"
                  className="pcad-button"
                  title={t('toolbar.snap.angleStepTooltip')}
                  aria-pressed={step === trackAngleStep}
                  onClick={() => {
                    selectTrackAngleStep(step);
                  }}
                >
                  {angleStepLabel(step)}
                </button>
              ))}
            </div>
          </> : null}
        </div>
      ) : null}
    </div>
  );
}
