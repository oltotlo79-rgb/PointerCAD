/**
 * 接合チェックの一覧の「ベルト・チェーン」の塊(Q-05)。店は文書を入れるたびに、掛けたベルト・チェーンを輪の今の位置へ作り直すが、
 * 作り直せない時(軸が平行でない・同じ面に無い・選んだ長さが今の中心距離に合わない・輪や呼びが無い など)は元の形のまま入れるので、
 * ここに輪の名前と理由を出す。作り直した物の計画の知らせ(系列に無い長さなど)も出す。欄・釦は無い(付属の塊 AccessoryIssueRows と同じ形)。
 * 輪の位置は、この文書を解いた後の所(部分組立の中だけの動きの間は、その動きも重ねた所)で照らす。解き終わるまでの間は保存した位置。
 */
import { driveChecks, type AssemblyDocument } from '@pointercad/model';
import { useMemo } from 'react';

import { t } from '../i18n/t.js';
import { useAppStore } from '../store/useAppStore.js';
import { driveCheckText } from './driveBeltText.js';
import { driveOccurrences } from './driveOccurrences.js';
import { shownResolvedAssembly } from './shownJointFrames.js';

export function DriveIssueRows({ document, nameOf }: { readonly document: AssemblyDocument; readonly nameOf: (componentId: string) => string }):
React.JSX.Element | null {
  const library = useAppStore((state) => state.assemblyLibrary);
  const resolved = useAppStore((state) => state.assemblyView?.sourceDocument === document ? shownResolvedAssembly(state) : undefined);
  const checks = useMemo(() => driveChecks(document, undefined, driveOccurrences(resolved, library)), [document, library, resolved]);
  if (checks.length === 0) return null;
  return (<div className="pcad-interference__rows" aria-label={t('assembly.drive.check.title')} data-testid="joint-check-drive">
    <strong>{t('assembly.drive.check.title')}</strong>
    {checks.map((check) => <p key={`${check.recordId}:${check.code}`} className="pcad-interference__summary">
      {`${check.memberIds.map((id) => nameOf(id)).join(' × ')}: ${driveCheckText(check)}`}</p>)}
  </div>);
}
