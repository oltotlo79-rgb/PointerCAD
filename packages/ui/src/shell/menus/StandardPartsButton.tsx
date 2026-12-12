import { currentCommandLabel } from '../../commands/commandLabels.js';
import { executeCommand } from '../../commands/commandRegistry.js';
import { toolbarCommand, toolbarCommandId } from '../../commands/toolbarCommandCatalog.js';
import { t } from '../../i18n/t.js';
import { currentShortcutAssignments } from '../../settings/shortcutSettings.js';
import { activeDocumentKind } from '../../store/documentKind.js';
import { useAppStore } from '../../store/useAppStore.js';
import { STANDARD_PARTS_ENTRY } from './standardPartsEntry.js';
import { LABEL_SEPARATOR, unavailableTooltip } from './toolbarShared.js';

const COMMAND_ID = toolbarCommandId('catalog', STANDARD_PARTS_ENTRY.id);

/**
 * 規格品の入口(X-01)。部品・組立の両方で、モードの札の右に文字の釦で常に出す(図柄だけにしない)。
 * 押すと共通の命令の入口を通る(割当のキー・コマンドの語と同じ動き)。部品では新しいアセンブリを作ってから窓を開く。
 * 組立の中の部品を編集している間は、焦点の入る aria-disabled にして、断る理由をツールチップに出す。
 */
export function StandardPartsButton(): React.JSX.Element {
  const editing = useAppStore((state) => state.partEdit !== null);
  const documentKind = useAppStore(state => activeDocumentKind(state));
  const assignments = useAppStore((state) => currentShortcutAssignments(state.displaySettings));
  return (
    <button type="button" className="pcad-button pcad-toolbar__catalog" data-command-id={COMMAND_ID}
      data-help-topic={toolbarCommand(COMMAND_ID)?.helpTopic}
      aria-disabled={editing ? true : undefined}
      title={editing ? unavailableTooltip(STANDARD_PARTS_ENTRY.labelKey, 'command.unavailable.partEditCatalog')
        : `${currentCommandLabel(COMMAND_ID, assignments, documentKind)}${LABEL_SEPARATOR}${t(STANDARD_PARTS_ENTRY.tooltipKey)}`}
      onClick={() => { executeCommand(COMMAND_ID); }}>
      {t(STANDARD_PARTS_ENTRY.labelKey)}
    </button>
  );
}
