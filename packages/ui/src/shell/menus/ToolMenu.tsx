import { executeCommand } from '../../commands/commandRegistry.js';
import { commandDefinition } from '../../commands/commandDefinitions.js';
import { currentCommandLabel } from '../../commands/commandLabels.js';
import { toolbarCommandId, type ToolbarCommandGroup } from '../../commands/toolbarCommandCatalog.js';
import { currentShortcutAssignments } from '../../settings/shortcutSettings.js';
import { activeDocumentKind } from '../../store/documentKind.js';
import { useAppStore } from '../../store/useAppStore.js';
/**
 * 畳んだ一覧の共通の見た目(FR-904、NFR-UX-7)。中身の表は `toolbarMenus.ts` にある。
 * 一覧ごとに 1 ファイルへ分けた。
 */

import { type FocusEvent, type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { type MessageKey, t } from '../../i18n/t.js';
import type { EditToolReadiness } from '../../sketch/editCommands.js';
import { useViewportFit } from '../../sketch/useViewportFit.js';
import { useMenuOpenerTracking } from '../dialogFocus.js';
import { ChevronRightIcon, type IconComponent } from '../icons.js';
import {
  nextHighlightIndex,
  rememberRecentTool,
  type ToolMenuItem,
  triggerItemOf,
} from '../toolbarMenus.js';
import { LABEL_SEPARATOR, TOOLTIP_LINE_BREAK, unavailableTooltip } from './toolbarShared.js';

interface ToolMenuProps<Id extends string> {
  /** 一覧に並べる道具(`toolbarMenus.ts` の表)。項目を足すときは表へ 1 行足すだけ。 */
  readonly items: readonly ToolMenuItem<Id>[];
  /** 区画の名前と説明。畳んだボタンの読み上げ名とツールチップの頭に出る。 */
  readonly groupLabelKey: MessageKey;
  readonly groupTooltipKey: MessageKey;
  /** まだ一度もこの一覧を使っていないときに、ボタンへ出す図柄。 */
  readonly GroupIcon: IconComponent;
  /**
   * いま選んでいる道具の id。畳んだボタンの図柄と `aria-pressed` を決めるためだけに使う
   * ので、道具 id の型ではなく**文字列**で受ける(「拘束」の一覧もあり、
   * 拘束の種類は `NumericInputToolId` ではなく `SketchConstraintKind` で、
   * `triggerItemOf` もこの用途のために `string` を受ける形になっている)。
   */
  readonly activeTool: string;
  /**
   * 道具ごとの押せる条件(NFR-UX-5「実行前に理由提示」)。渡さなければ常に押せる。
   * 道具ごとに違う条件を足すときは、ここを id で振り分ける。
   */
  readonly readinessOf?: (id: Id) => EditToolReadiness;
  /**
   * 畳んだボタンに「押されている」見た目(`aria-pressed`)を出すか。既定は出す。
   *
   * **「投影」の一覧だけは出さない。** 透視投影か平行投影かは**必ずどちらかが効いている**
   * ので、押下表示が常に点いたままになり「押しっぱなしのボタン」に見える(2026-09-05 の
   * 実装で分かった件)。いま効いているほうは畳んだボタンの図柄(`triggerItemOf`)が
   * 示しているので、押下表示が無くても今の見え方は読み取れる。
   * 一覧の中の項目の `aria-pressed` は**この props に関わらず出す**(どちらが選ばれて
   * いるかは一覧を開いた人が知りたいことなので、NFR-UX-7)。
   */
  readonly showPressed?: boolean;
  /** 項目を選んだときの処理。`pressed` は「同じ道具をもう一度押した」かどうか。 */
  readonly commandGroup?: ToolbarCommandGroup;
  readonly onChoose?: (id: Id, pressed: boolean) => void;
  /** 最初の表示後に読む行がある一覧へ、実際の開閉を知らせる。 */
  readonly onOpenChange?: (open: boolean) => void;
  readonly onItemIntent?: (id: Id, button: HTMLButtonElement) => void;
}

interface FocusedMenuItem<Id extends string> {
  readonly id: Id;
  readonly button: HTMLButtonElement;
  index: number;
}

function useToolMenuFocus<Id extends string>(open: boolean, items: readonly ToolMenuItem<Id>[],
  trigger: RefObject<HTMLButtonElement | null>) {
  const buttons = useRef(new Map<Id, HTMLButtonElement>());
  const focused = useRef<FocusedMenuItem<Id> | null>(null);
  const opening = useRef<string | null>(null);
  const availableAt = (item: ToolMenuItem<Id> | undefined): HTMLButtonElement | undefined => {
    const button = item === undefined ? undefined : buttons.current.get(item.id);
    return button?.getAttribute('aria-disabled') === 'false' ? button : undefined;
  };

  useLayoutEffect(() => {
    if (!open) return;
    if (opening.current !== null) {
      const preferred = items.find(item => item.id === opening.current);
      opening.current = null;
      (availableAt(preferred) ?? items.map(availableAt).find(Boolean) ?? trigger.current)?.focus();
      return;
    }
    const previous = focused.current;
    if (previous === null) return;
    const page = previous.button.ownerDocument;
    const index = items.findIndex(item => item.id === previous.id);
    if (page.activeElement === previous.button && index >= 0) {
      previous.index = index;
      return;
    }
    if (previous.button.isConnected || page.activeElement !== page.body || !page.hasFocus()) return;
    focused.current = null;
    const after = items.slice(previous.index).map(availableAt).find(Boolean);
    const before = items.slice(0, previous.index).reverse().map(availableAt).find(Boolean);
    (availableAt(items[index]) ?? after ?? before ?? trigger.current)?.focus();
  });

  function move(key: string): boolean {
    const active = trigger.current?.ownerDocument.activeElement;
    const current = items.findIndex(item => buttons.current.get(item.id) === active);
    const candidate = nextHighlightIndex(current < 0 && key === 'ArrowUp' ? 0 : current, key, items.length);
    if (candidate === null) return false;
    const direction = key === 'ArrowUp' || key === 'End' ? 'ArrowUp' : 'ArrowDown';
    let index = candidate;
    for (let remaining = items.length; remaining > 0; remaining -= 1) {
      const button = availableAt(items[index]);
      if (button !== undefined) { button.focus(); break; }
      index = nextHighlightIndex(index, direction, items.length) ?? index;
    }
    return true;
  }

  function leave(event: FocusEvent<HTMLDivElement>): void {
    if (event.relatedTarget !== null) {
      if (!event.currentTarget.contains(event.relatedTarget)) focused.current = null;
      return;
    }
    // Removal may blur the old button during commit. Restore in layout before clearing a genuine blur.
    const previous = focused.current;
    queueMicrotask(() => {
      if (focused.current === previous && previous?.button.isConnected
        && previous.button.ownerDocument.activeElement !== previous.button) focused.current = null;
    });
  }

  return { buttons, focused, opening, move, leave };
}

/**
 * 図柄つきの畳んだ一覧(「作図」「編集」)。
 *
 * **1 段に戻すための形**(利用者の決定 2026-09-04)。基本の 6 道具と同じ溝の中に、
 * 図柄+小さな ▾ のボタンとして並ぶ。以前は名前つきのボタンが基本の道具の
 * 下へ積まれ、ツールバーが 1440 画素で 2〜3 段相当(実測 97.5〜126.5px)になっていた。
 *
 * 作り(非モーダル、外を押すと閉じる、Esc で閉じる)は `PlaneMenu` と同じ。加えて
 * ①項目は**図柄+名前**で並べ、②↑↓ Home End で選べ(`nextHighlightIndex`)、
 * ③選ぶと一覧が閉じ、ボタンの図柄が最後に使った道具のものへ変わる(`triggerItemOf`)。
 * ③は「よく使う道具は 1 クリック、それ以外は 2 クリック」にするための工夫。
 *
 * 開いているかどうかと「最後に使った道具」は見た目だけの一時状態なのでここで持つ
 * (道具そのものの正本はストア、rules/04-設計の規律.md)。
 */
export function ToolMenu<Id extends string>({
  items,
  groupLabelKey,
  groupTooltipKey,
  GroupIcon,
  activeTool,
  readinessOf,
  showPressed = true,
  onChoose,
  commandGroup,
  onOpenChange,
  onItemIntent,
}: ToolMenuProps<Id>): React.JSX.Element {
  const documentKind = useAppStore(state => activeDocumentKind(state));
  const assignments = useAppStore(state => currentShortcutAssignments(state.displaySettings));
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const { buttons, focused, opening, move, leave } = useToolMenuFocus(open, items, triggerRef);
  const setMenuOpen = useCallback((next: boolean): void => {
    if (!next) { focused.current = null; opening.current = null; }
    setOpen(next);
    onOpenChange?.(next);
  }, [focused, onOpenChange, opening]);
  const [recentId, setRecentId] = useState<Id | null>(null);
  // 項目から開いた窓を閉じた時に、この釦へ焦点を戻せるよう、項目の押下を見張る(C-03)。
  useMenuOpenerTracking();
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
        setMenuOpen(false);
      }
    };
    globalThis.addEventListener('pointerdown', onPointerDown);
    return () => {
      globalThis.removeEventListener('pointerdown', onPointerDown);
    };
  }, [open, setMenuOpen]);

  const groupLabel = t(groupLabelKey);
  const shown = triggerItemOf(items, activeTool, recentId);
  /*
   * 行に出す名前。**利用者が付けた名前を持つ行だけ**が `label` を持ち(保存したひな形と
   * 最近使ったファイル)、持たない行は今までどおり `ja.json` から引く
   * (NFR-MA-5)。読み替えをここ 1 か所に閉じておくと、ツールチップ・読み上げ名・行の
   * 見出しの 3 か所が必ず同じ名前になる。
   */
  const nameOf = (item: ToolMenuItem<Id>): string => item.label ?? t(item.labelKey);
  const commandOf = (id: Id) => commandGroup === undefined ? null : commandDefinition(toolbarCommandId(commandGroup, id));
  const shortcutNameOf = (item: ToolMenuItem<Id>): string => {
    const command = commandOf(item.id);
    if (command === null || item.label !== undefined) return nameOf(item);
    // Preserve context-specific labels (e.g. drawing from an assembly) and append only current keys.
    const caption = currentCommandLabel(command.id, assignments, documentKind);
    return caption.replace(t(command.labelKey), nameOf(item));
  };
  const helpItem = shown ?? items[0];
  const activeHere = items.some((item) => item.id === activeTool);

  function openMenu(): void {
    opening.current = activeTool;
    setMenuOpen(true);
  }

  // ツールチップは「名前: 説明」を重ねる(FR-904)。畳んだ図柄が何の道具なのかと、
  // 一覧の開き方・選び方をここだけで読み切れるようにする(NFR-UX-7)。
  const tooltip = [
    `${groupLabel}${LABEL_SEPARATOR}${t(groupTooltipKey)}`,
    shown === null ? null : `${shortcutNameOf(shown)}${LABEL_SEPARATOR}${t(shown.tooltipKey)}`,
    t('toolbar.menu.keyboardHint'),
  ]
    .filter((line) => line !== null)
    .join(TOOLTIP_LINE_BREAK);

  return (
    <div
      className="pcad-menu"
      data-help-topic={helpItem === undefined ? undefined : commandOf(helpItem.id)?.helpTopic}
      ref={containerRef}
      onBlur={leave}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) {
          event.stopPropagation();
          setMenuOpen(false);
          triggerRef.current?.focus();
          return;
        }
        if (!open) {
          // 畳んだボタンに焦点があるときの ↓ で開く(世の中の畳んだ一覧と同じ)。
          if (event.key === 'ArrowDown') {
            event.preventDefault();
            openMenu();
          }
          return;
        }
        if (move(event.key)) event.preventDefault();
      }}
    >
      <button
        type="button"
        ref={triggerRef}
        className="pcad-button pcad-menu__trigger pcad-menu__trigger--icon"
        title={tooltip}
        aria-label={
          shown === null ? groupLabel : `${groupLabel}${LABEL_SEPARATOR}${nameOf(shown)}`
        }
        aria-haspopup="true"
        aria-expanded={open}
        aria-pressed={showPressed ? activeHere : undefined}
        data-menu-trigger=""
        data-guide-group={groupLabel}
        data-guide-commands={commandGroup && items.map(item => toolbarCommandId(commandGroup, item.id)).join(' ')}
        onClick={() => {
          if (open) {
            setMenuOpen(false);
            return;
          }
          openMenu();
        }}
      >
        {shown === null ? <GroupIcon /> : <shown.Icon />}
        <ChevronRightIcon className="pcad-menu__chevron pcad-menu__chevron--small" />
      </button>
      {open ? (
        <div ref={panelRef} className="pcad-menu__panel" role="group" aria-label={groupLabel}>
          {items.map((item, index) => {
            const readiness = readinessOf?.(item.id) ?? null;
            const ready = readiness === null || readiness.ready;
            // A heading starts each run of rows that share a section (saved templates, recent files).
            const heading = item.sectionKey !== undefined && items[index - 1]?.sectionKey !== item.sectionKey
              ? <span key={`${item.id}:section`} className="pcad-menu__section">{t(item.sectionKey)}</span> : null;
            return [heading,
              <button
                key={item.id}
                type="button"
                ref={(element) => {
                  if (element === null) buttons.current.delete(item.id);
                  else buttons.current.set(item.id, element);
                }}
                className="pcad-button pcad-menu__item"
                title={
                  ready
                    ? `${shortcutNameOf(item)}${LABEL_SEPARATOR}${t(item.tooltipKey)}`
                    : unavailableTooltip(item.labelKey, readiness?.reasonKey ?? null)
                }
                data-command-id={commandOf(item.id)?.id}
                data-help-topic={commandOf(item.id)?.helpTopic}
                aria-pressed={activeTool === item.id}
                aria-disabled={!ready}
                onPointerEnter={onItemIntent === undefined ? undefined : (event) => {
                  onItemIntent(item.id, event.currentTarget);
                }}
                onFocus={(event) => {
                  focused.current = { id: item.id, button: event.currentTarget, index };
                  onItemIntent?.(item.id, event.currentTarget);
                }}
                onClick={() => {
                  const command = commandOf(item.id);
                  if (command !== null) {
                    if (executeCommand(command.id).status === 'executed') {
                      setRecentId(rememberRecentTool(items, recentId, item.id));
                    }
                  } else if (onChoose !== undefined) {
                    onChoose(item.id, activeTool === item.id);
                    if (ready) setRecentId(rememberRecentTool(items, recentId, item.id));
                  }
                  setMenuOpen(false);
                }}
              >
                <item.Icon />
                {nameOf(item)}
              </button>,
            ];
          })}
        </div>
      ) : null}
    </div>
  );
}
