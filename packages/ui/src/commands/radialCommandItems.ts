import { placementTurnOf, type CommandDocumentKind, type CommandId } from './commandDefinitions.js';
import { EMPTY_RADIAL_COMMANDS, type EightCommands, type RadialCommands } from './radialCommandSettings.js';
import { toolbarCommand } from './toolbarCommandCatalog.js';
import { t, type MessageKey } from '../i18n/t.js';

/** Up, upper-right, right, lower-right, down, lower-left, left, upper-left. */
const RADIAL_COMMANDS = {
  part: ['toolbar.sketch.select', 'toolbar.sketch.line', 'toolbar.shape.circle', 'toolbar.shape.rectangle',
    'toolbar.solidCreate.extrude', 'toolbar.look.measure', 'toolbar.view.home', 'history.undo'],
  assembly: ['toolbar.assembly.placePart', 'toolbar.assembly.placeStandardPart', 'toolbar.mate.coincident',
    'toolbar.mate.distance', 'toolbar.assembly.toggleFixed', 'toolbar.assemblyUtility.bom', 'toolbar.view.home', 'history.undo'],
  drawing: ['toolbar.drawing.baseView', 'toolbar.drawing.dimension', 'toolbar.drawing.note',
    'toolbar.drawing.centerMark', 'toolbar.drawing.export', 'file.save', 'drawing.cancelTool', 'history.undo'],
} as const satisfies Readonly<Record<CommandDocumentKind, EightCommands>>;

/** 既定の 8 つ(利用者が選ばなかった種類と、「既定に戻す」で使う)。 */
export function defaultRadialCommandIds(kind: CommandDocumentKind): EightCommands {
  return RADIAL_COMMANDS[kind];
}

/**
 * 今の 8 つ。利用者が選んだ並び(B-08f)があればそれ、無ければ既定。部品で点を選んでいる時の 3 つの命令は、
 * 選んだ並びでも 2 番目(右上)に出す(既定の「線分」の場所。選択の文脈の命令を見つけやすい場所に保つ)。
 * 組立で部品を 1 つ選んでいる時(rotateComponent)の「選んだ部品を回す」(R-04)も、同じ 2 番目(既定の「規格部品を置く」の場所)に出す。
 */
export function radialCommandIds(kind: CommandDocumentKind, connectPoints = false, faceFromPoints = false,
  pointAtReference = false, custom: RadialCommands = EMPTY_RADIAL_COMMANDS, rotateComponent = false): EightCommands {
  const base = custom[kind] ?? RADIAL_COMMANDS[kind];
  const pointContextual = kind !== 'part' ? null : faceFromPoints ? 'sketch.faceFromPoints'
    : pointAtReference ? 'sketch.pointAtReference' : connectPoints ? 'sketch.connectPoints' : null;
  const contextual = kind === 'assembly' && rotateComponent ? 'assembly.rotateComponent' : pointContextual;
  if (contextual === null) return base;
  // Three or more selected points offer the face in the same place as the two-point connection; one selected part
  // reference point offers a sketch point that follows it, in the same place as the point commands.
  const [select, , ...rest] = base;
  return [select, contextual, ...rest];
}

/**
 * 置く途中(規格部品・族の行を点で置く間。R-03)の 8 つ。上・右上・右・右下・下・左下・左・左上の順で、向かい合う項目は逆の回し
 * (X・Y・Z の +90° と -90°、「角度を数で」と「向きを戻す」)。利用者の並びによらず、置く間はこの 8 つを出す。
 */
const PLACEMENT_RADIAL_COMMANDS = ['placement.turnXPlus', 'placement.turnYPlus', 'placement.turnZPlus', 'placement.angleInput',
  'placement.turnXMinus', 'placement.turnYMinus', 'placement.turnZMinus', 'placement.resetTurns'] as const satisfies EightCommands;

/** 置く途中の 8 つの短い名前(項目の幅に収める。命令の名前とキーは説明に出る)。 */
const PLACEMENT_RADIAL_LABELS: Readonly<Partial<Record<CommandId, MessageKey>>> = {
  'placement.turnXPlus': 'radial.placement.turnXPlus', 'placement.turnXMinus': 'radial.placement.turnXMinus',
  'placement.turnYPlus': 'radial.placement.turnYPlus', 'placement.turnYMinus': 'radial.placement.turnYMinus',
  'placement.turnZPlus': 'radial.placement.turnZPlus', 'placement.turnZMinus': 'radial.placement.turnZMinus',
  'placement.angleInput': 'radial.placement.angleInput', 'placement.resetTurns': 'radial.placement.resetTurns',
};

/** 置く途中の 8 つ(RadialCommandMenu が、置く前の回しを持てる頼みがある時に出す)。 */
export function placementRadialCommandIds(): EightCommands {
  return PLACEMENT_RADIAL_COMMANDS;
}

/** 輪の項目に書く名前。置く途中の 8 つは短い名前、ほかは命令の名前。 */
export function radialCommandLabel(id: CommandId, labelKey: MessageKey): string {
  return t(PLACEMENT_RADIAL_LABELS[id] ?? labelKey);
}

/** The same action explanation is visible with mouse movement and keyboard focus. */
export function radialCommandDescription(id: CommandId): string {
  if (placementTurnOf(id) !== null) return t('radial.placementTurnHint');
  if (id === 'placement.angleInput') return t('radial.placementAngleHint');
  if (id === 'placement.resetTurns') return t('radial.placementResetHint');
  if (id === 'sketch.connectPoints') return t('sketch.connect.hint');
  if (id === 'sketch.faceFromPoints') return t('sketch.facePoints.hint');
  if (id === 'sketch.pointAtReference') return t('radial.pointAtReferenceHint');
  if (id === 'assembly.rotateComponent') return t('radial.rotateComponentHint');
  const command = toolbarCommand(id);
  if (command !== null) return t(command.tooltipKey);
  if (id === 'history.undo') return t('radial.undoHint');
  if (id === 'drawing.cancelTool') return t('radial.cancelDrawingHint');
  return t('radial.unavailable');
}
