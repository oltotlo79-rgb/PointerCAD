/** ファイルを読む時に外した結び付け(アセンブリの中の参照)を、作図面・基準点の名を添えて 1 回知らせる。 */
import type { ReadDocumentBundleResult } from '@pointercad/io';

import { messageText } from '../i18n/failureMessage.js';
import type { FileMessage } from '../store/fileSlice.js';
import { useAppStore } from '../store/useAppStore.js';
import { listedNames } from './lostReferenceNotice.js';

type DroppedPlaneLinks = Extract<ReadDocumentBundleResult, { readonly ok: true }>['droppedPlaneLinks'];

function droppedName({ componentName, planeName, pointName }: NonNullable<DroppedPlaneLinks>[number]): string {
  const component = componentName ?? messageText({ key: 'file.contextLinksDropped.missingComponent' });
  const plane = planeName ?? pointName ?? undefined;
  if (plane !== undefined) return messageText({ key: 'file.planeLinksDropped.plane', parameters: { component, plane } });
  return messageText({ key: pointName === undefined ? 'file.planeLinksDropped.component' : 'file.contextLinksDropped.point',
    parameters: { component } });
}

/**
 * 知らせの文。外した物が無ければ null。作図面・基準点の名が引けない時は、部品の名だけを出す。今の部品に残る作図面だけの時は
 * 作図面の文、残らない作図面・ほかの理由(相手が無い・重なり・循環)の作図面・基準点が混ざる時は、合わせて 1 つの文にする。
 */
export function planeLinkNotice(dropped: DroppedPlaneLinks): FileMessage | null {
  if (dropped === undefined) return null;
  const names = listedNames(dropped.map(droppedName)), count = String(dropped.length);
  return dropped.every(({ componentName, pointName, otherCause }) =>
    componentName !== null && pointName === undefined && otherCause === undefined)
    ? { key: 'file.planeLinksDropped', failed: false, parameters: { count, planes: names } }
    : { key: 'file.contextLinksDropped', failed: false, parameters: { count, references: names } };
}

/** 文書を入れた後に呼ぶ。`other` は同じ時に出す別の知らせ。知らせの欄は 1 つなので、両方在る時は 1 つの文にまとめる。 */
export function showPlaneLinkNotice(dropped: DroppedPlaneLinks, other: FileMessage | null = null): void {
  const notice = planeLinkNotice(dropped);
  const message: FileMessage | null = notice === null || other === null ? notice ?? other
    : { key: 'file.openNotices', failed: false, parameters: { first: messageText(other), second: messageText(notice) } };
  if (message !== null) useAppStore.getState().setFileMessage(message);
}
