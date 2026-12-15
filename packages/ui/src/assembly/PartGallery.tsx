/**
 * 規格品の窓の 1 段目「絵で選ぶ」(X-03)。締結部品・軸受、鋼材の断面、配管・アルミフレーム・機械要素の札を、寸法の表から作った絵と
 * 名前で並べる(札の並びと絵は partGalleryTiles.ts)。札を押すと 2 段目(今までの欄の流れ。何も外さない)へ移り、その分類・断面を
 * 選んだ形で開く。今の選択のままなら「欄で選ぶ」で 2 段目へ移る。2 段目の「絵で選ぶ」で 1 段目へ戻る。
 * 段は窓の状態(useState)だけに持ち、店にも文書にも持たない(保存の形は変えない)。窓を閉じて開き直しても同じ回の中は段を覚える。
 * 札の中の Tab の止まりは 1 つ(今の選択の札、無ければ最初の札)で、↑↓←→・Home・End で札の間を動く(窓の Tab の数を増やさない)。
 */
import { useId, useLayoutEffect, useRef, useState, type RefObject } from 'react';

import { t } from '../i18n/t.js';
import type { PickerJumpTarget } from './catalogSearch.js';
import {
  isCurrentTile, PART_TILE_GROUPS, PART_GALLERY_TILES, partTileFigure, TILE_FIGURE, tileAction, type PartTile, type PickerSelection,
} from './partGalleryTiles.js';
import './partGallery.css';

/** 窓の段: 1 段目「絵で選ぶ」と 2 段目「欄で選ぶ」。 */
type PickerStage = 'gallery' | 'fields';
/** 1 段目を描く関数(引数は今の選択の名前)。2 段目の時は null。 */
export type PartGalleryRender = ((current: string) => React.JSX.Element) | null;

/** 絵の線の幅の半分が枠で切れないよう、札の絵の枠の外に足す余白(px)。 */
const FIGURE_PAD = 2;
/** 今の選択の札の右上の印(レ点)の大きさ(px)。 */
const CHECK_SIZE = 10;

function focusLost(): boolean {
  const active = document.activeElement;
  return active === null || active === document.body || !active.isConnected;
}

/**
 * 窓の段(初めは絵の段)。段が替わって焦点が消えた時(押した札・釦が段と一緒に外れた時)だけ、新しい段の最初の所へ焦点を移す
 * (2 段目は分類の欄、1 段目は Tab の止まりの札。札は規格品の窓の中から探す)。検索の行を選んで段が替わった時は焦点が検索の欄に残るので動かさない。
 * 段は窓の部品が生きている間(組立を開いている間)覚え、新しいアセンブリでも前の段で開く(統括の決定 案 A「段は同じ回の中で覚える」のまま)。
 */
export function usePickerStage(fieldsFirst: RefObject<HTMLElement | null>): readonly [PickerStage, (next: PickerStage) => void] {
  const [stage, setStage] = useState<PickerStage>('gallery');
  const previousStage = useRef(stage);
  useLayoutEffect(() => {
    if (previousStage.current === stage) return;
    previousStage.current = stage;
    if (!focusLost()) return;
    const target = stage === 'fields' ? fieldsFirst.current
      : document.querySelector<HTMLElement>('.pcad-popover--standard-part .pcad-part-gallery__tile[tabindex="0"]');
    target?.focus();
  }, [stage, fieldsFirst]);
  return [stage, setStage];
}

const TILE_KEYS: ReadonlyMap<string, (index: number, last: number) => number> = new Map([
  ['ArrowRight', (index: number, last: number) => Math.min(index + 1, last)], ['ArrowDown', (index: number, last: number) => Math.min(index + 1, last)],
  ['ArrowLeft', (index: number) => Math.max(index - 1, 0)], ['ArrowUp', (index: number) => Math.max(index - 1, 0)],
  ['Home', () => 0], ['End', (_index: number, last: number) => last],
]);

/** 札の間を ↑↓←→・Home・End で動く(並びは札の順。群をまたぐ)。 */
function moveTileFocus(event: React.KeyboardEvent<HTMLElement>): void {
  const move = TILE_KEYS.get(event.key);
  if (move === undefined) return;
  const tiles = [...event.currentTarget.querySelectorAll<HTMLElement>('.pcad-part-gallery__tile')];
  const index = tiles.findIndex((tile) => tile === document.activeElement);
  if (index < 0) return;
  event.preventDefault();
  tiles[move(index, tiles.length - 1)]?.focus();
}

interface PartGalleryProps {
  /** 今の選択の名前(分類と呼び)。 */
  readonly current: string;
  readonly selection: PickerSelection;
  /** 分類の札を押した時(分類の欄で選んだ時と同じ受け口)。 */
  readonly onCategory: (value: string) => void;
  /** 鋼材の断面の札を押した時(検索の行を選んだ時と同じ受け口)。 */
  readonly onJump: (target: PickerJumpTarget) => void;
  /** 2 段目へ移る。 */
  readonly onFields: () => void;
}

function TileButton({ tile, current, tabbable, onPick }: {
  readonly tile: PartTile; readonly current: boolean; readonly tabbable: boolean; readonly onPick: (tile: PartTile) => void;
}): React.JSX.Element {
  const paths = partTileFigure(tile);
  return <button type="button" className="pcad-button pcad-part-gallery__tile" aria-current={current ? true : undefined}
    tabIndex={tabbable ? 0 : -1} title={t('assembly.standardPart.gallery.pickGuide')} onClick={() => { onPick(tile); }}>
    <svg className="pcad-part-gallery__figure" aria-hidden="true" width={TILE_FIGURE.width + 2 * FIGURE_PAD}
      height={TILE_FIGURE.height + 2 * FIGURE_PAD}
      viewBox={`${-FIGURE_PAD} ${-FIGURE_PAD} ${TILE_FIGURE.width + 2 * FIGURE_PAD} ${TILE_FIGURE.height + 2 * FIGURE_PAD}`}>
      {paths.map((path, index) => <path key={index} d={path} />)}
    </svg>
    <span className="pcad-part-gallery__label">{t(tile.labelKey)}</span>
    {/* 今の選択の印(レ点)。縁の色だけに頼らず形でも示す(読み上げは aria-current が持つ)。 */}
    {current ? <svg className="pcad-part-gallery__check" aria-hidden="true" width={CHECK_SIZE} height={CHECK_SIZE}
      viewBox="0 0 10 10"><path d="M 1.5 5.5 L 4 8 L 8.5 2" /></svg> : null}
  </button>;
}

export function PartGallery({ current, selection, onCategory, onJump, onFields }: PartGalleryProps): React.JSX.Element {
  const id = useId();
  const currentKey = PART_GALLERY_TILES.find((tile) => isCurrentTile(tile, selection))?.key ?? PART_GALLERY_TILES[0].key;
  const pick = (tile: PartTile): void => {
    const action = tileAction(tile, selection);
    if (action.kind === 'category') onCategory(action.value);
    else if (action.kind === 'jump') onJump(action.target);
    onFields();
  };
  // 今の選択の名前は 1 行に切り詰め、全文を title に出す(族の表を読み終えて名前に呼びが付いても、札の並びを動かさない)。
  const currentText = t('assembly.standardPart.gallery.current').replace('{name}', current);
  return <div className="pcad-part-gallery" role="group" aria-label={t('assembly.standardPart.gallery.label')}>
    <div className="pcad-part-gallery__head">
      <span className="pcad-part-gallery__current" title={currentText}>{currentText}</span>
      <button type="button" className="pcad-button" title={t('assembly.standardPart.gallery.fieldsGuide')} onClick={onFields}>
        {t('assembly.standardPart.gallery.fields')}</button>
    </div>
    <div className="pcad-part-gallery__body" onKeyDown={moveTileFocus}>
      {PART_TILE_GROUPS.map(({ group, labelKey }) => <div key={group} className="pcad-part-gallery__group" role="group"
        aria-labelledby={`${id}-${group}`}>
        <span id={`${id}-${group}`} className="pcad-part-gallery__heading">{t(labelKey)}</span>
        <div className="pcad-part-gallery__tiles">
          {PART_GALLERY_TILES.filter((tile) => tile.group === group).map((tile) => <TileButton key={tile.key} tile={tile}
            current={tile.key === currentKey && isCurrentTile(tile, selection)} tabbable={tile.key === currentKey} onPick={pick} />)}
        </div>
      </div>)}
    </div>
  </div>;
}

/** 2 段目の「絵で選ぶ」の釦(1 段目へ戻る)。 */
export function PartGalleryButton({ onClick }: { readonly onClick: () => void }): React.JSX.Element {
  return <button type="button" className="pcad-button" title={t('assembly.standardPart.gallery.showGuide')} onClick={onClick}>
    {t('assembly.standardPart.gallery.show')}</button>;
}
