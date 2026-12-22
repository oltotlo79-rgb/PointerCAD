/** ファイルを読む時に外した平面の結び付け(アセンブリの中の参照)を、作図面の名を添えて 1 回知らせる。 */
import type { ReadDocumentBundleResult } from '@pointercad/io';

import { messageText } from '../i18n/failureMessage.js';
import type { FileMessage } from '../store/fileSlice.js';
import { useAppStore } from '../store/useAppStore.js';

type DroppedPlaneLinks = Extract<ReadDocumentBundleResult, { readonly ok: true }>['droppedPlaneLinks'];

/** 知らせの文。外した物が無ければ null。作図面の名が引けない時は、部品の名だけを出す。 */
export function planeLinkNotice(dropped: DroppedPlaneLinks): FileMessage | null {
  if (dropped === undefined) return null;
  const planes = dropped.map(({ componentName: component, planeName: plane }) => messageText(plane === undefined
    ? { key: 'file.planeLinksDropped.component', parameters: { component } }
    : { key: 'file.planeLinksDropped.plane', parameters: { component, plane } }));
  return { key: 'file.planeLinksDropped', failed: false, parameters: { count: String(planes.length), planes: planes.join('、') } };
}

/** 文書を入れた後に呼ぶ。`other` は同じ時に出す別の知らせ。知らせの欄は 1 つなので、両方在る時は 1 つの文にまとめる。 */
export function showPlaneLinkNotice(dropped: DroppedPlaneLinks, other: FileMessage | null = null): void {
  const notice = planeLinkNotice(dropped);
  const message: FileMessage | null = notice === null || other === null ? notice ?? other
    : { key: 'file.openNotices', failed: false, parameters: { first: messageText(other), second: messageText(notice) } };
  if (message !== null) useAppStore.getState().setFileMessage(message);
}
