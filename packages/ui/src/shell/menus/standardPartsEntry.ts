import type { MessageKey } from '../../i18n/t.js';

/**
 * 規格品の入口(X-01)。部品・組立のツールバーに文字のまま常に出す 1 つの命令の名前と説明。
 * 命令の目録(toolbarCommandCatalog)とツールバーの釦が同じ記述を読む。設定の窓が読むので、ストアを読まない純粋な記述にする。
 * 既定のキーは持たない(割当の窓とコマンドの語から呼べる)。
 */
export const STANDARD_PARTS_ENTRY: { readonly id: 'standardParts'; readonly labelKey: MessageKey; readonly tooltipKey: MessageKey } = {
  id: 'standardParts', labelKey: 'toolbar.catalog.standardParts', tooltipKey: 'toolbar.catalog.standardPartsTooltip',
};
