import { t } from '../i18n/t.js';
import { commandDefinition, PLACEMENT_TURNS, type CommandDocumentKind, type CommandId } from './commandDefinitions.js';
import { effectiveBindings, type ShortcutAssignments } from './shortcutAssignments.js';

/** Derive tooltips from the bindings actually used in this document, including unassigned commands. */
export function currentCommandLabel(id: CommandId, assignments: ShortcutAssignments, documentKind: CommandDocumentKind): string {
  const definition = commandDefinition(id);
  if (definition === null) return t('settings.shortcuts.unknown');
  const keys = [...new Set(effectiveBindings(definition, assignments)
    .filter(binding => binding.documentKinds.includes(documentKind)).map(binding => binding.display))];
  return t(definition.labelKey) + (keys.length === 0 ? '' : ` (${keys.join(' / ')})`);
}

/**
 * 置く前に回すキーの案内(R-02。部品の窓)。今効くキー(利用者の割当を含む)を X・Y・Z の順に、+ と逆向きに分けて並べる。
 * キーの無い命令は「割当なし」と出す。
 */
export function placementTurnHint(assignments: ShortcutAssignments): string {
  const keysOf = (forward: boolean): string => Object.entries(PLACEMENT_TURNS)
    .filter(([, turn]) => (turn.angleDeg > 0) === forward)
    .map(([id]) => {
      const definition = commandDefinition(id);
      const keys = definition === null ? [] : [...new Set(effectiveBindings(definition, assignments).map(binding => binding.display))];
      return keys.length === 0 ? t('settings.shortcuts.unassigned') : keys.join(' / ');
    })
    .join(t('command.document.separator'));
  return t('command.placement.turnHint').replace('{forward}', keysOf(true)).replace('{reverse}', keysOf(false));
}
