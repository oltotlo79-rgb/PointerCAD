/**
 * 部分組立の中だけの動きで根の部品かジョイントの枠が動いて見える間、動く前の位置で計算する操作の横に出す注意の行。
 * 文書へ入れると中の動きの表示は終わるので、確定した後の値はこの計算と合う。見えている所の値ではない事だけを知らせる。
 */
import { t, type MessageKey } from '../i18n/t.js';
import { useAppStore } from '../store/useAppStore.js';
import { occurrenceMotionShifted } from './shownJointFrames.js';

interface OccurrenceMotionNoteProps {
  /** 動く前の位置で計算する物が、その欄の一部だけの時の文。 */
  readonly messageKey?: MessageKey;
}

export function OccurrenceMotionNote({ messageKey = 'assembly.motion.beforeOccurrenceMotion' }: OccurrenceMotionNoteProps = {}):
  React.JSX.Element | null {
  const shifted = useAppStore(occurrenceMotionShifted);
  return shifted ? <p role="status">{t(messageKey)}</p> : null;
}
