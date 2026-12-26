import { useRevealNamedTreeRow } from './useRevealNamedTreeRow.js';
import { useEffect, useRef, useState } from 'react';
import { DocumentNameSearch } from './DocumentNameSearch.js';
import { assemblyNameSearchEntries } from './nameSearch.js';
import { nextHighlightIndex } from './menus/menuItem.js';

import {
  findComponent,
  nestedComponentEditScope,
  type AssemblyComponent,
  type AssemblyDocument,
  type PartLibrary,
} from '@pointercad/model';

import { refreshPartReadiness, startRefreshPartSource, startReplaceSelectedComponent } from '../assembly/replaceActions.js';
import { nestedComponentPathOf, toggleNestedComponentSuppressed, toggleNestedComponentVisible } from '../assembly/nestedComponentEdit.js';
import { assemblyToolbarIdle } from './menus/assemblyToolActions.js';
import { t } from '../i18n/t.js';
import { mateDiagnosisText } from '../assembly/mateTargetMessage.js';
import {
  deleteAssemblyComponents,
  duplicateAssemblyComponent,
  toggleAssemblyComponentFixed,
  toggleAssemblyComponentSuppressed,
  toggleAssemblyComponentVisible,
} from '../assembly/placeComponentActions.js';
import { deleteAssemblyMate, editAssemblyMate, flipAssemblyMate } from '../assembly/mateActions.js';
import { activeAssemblyDocument } from '../store/documentKind.js';
import { AccessoryDetachItem } from '../assembly/AccessoryDetachItem.js';
import { AssemblyDimensionSection } from '../assembly/AssemblyDimensionSection.js';
import { NestedSubAssemblyRefreshItem, SubAssemblyRefreshItem } from '../assembly/SubAssemblyRefreshItem.js';
import { addsToSelection, LOCAL_SELECTION_MODIFIERS } from '../settings/selectionModifierSetting.js';
import type { WindowBounds } from '../sketch/draggableWindow.js';
import { elementAnchor, pointerAnchor, useViewportFit } from '../sketch/useViewportFit.js';
import { useAppStore } from '../store/useAppStore.js';
import type { AssemblyView } from '../store/assemblySlice.js';
import {
  assemblyTreeRows,
  ASSEMBLY_BADGE_LABEL_KEYS,
  ASSEMBLY_BADGE_TOOLTIP_KEYS,
  type AssemblyRowKind,
  type AssemblyTreeRow,
  type AssemblyTreeSectionKey,
} from './assemblyTreeRows.js';
import {
  AlertIcon,
  AngleConstraintIcon,
  ChevronRightIcon,
  CoincidentConstraintIcon,
  ConcentricConstraintIcon,
  ConstraintGroupIcon,
  CubeIcon,
  CylinderIcon,
  DistanceConstraintIcon,
  EmptyBoxIcon,
  GearIcon,
  LayersIcon,
  ParallelConstraintIcon,
  PerpendicularConstraintIcon,
  RevolveIcon,
  ShapeGroupIcon,
  SphereIcon,
  SymmetricConstraintIcon,
  TangentConstraintIcon,
  ThreadShaftIcon,
  TransformIcon,
  WidthCenterConstraintIcon,
  type IconProps,
} from './icons.js';

/**
 * 行の頭に出す種類の絵。**道具のボタンと同じ図柄**にして、作ったものと道具を結び付ける
 * (部品の木 `FeatureTree.tsx` の `KIND_ICONS` と同じ考え方)。
 *
 * 分解(部品を向きへ離す)とスライドのジョイントは、どちらも「決めた向きへまっすぐ
 * 動かす」ことなので同じ移動の絵にしてある。どちらの節の行かは束の見出しの絵で分かる。
 */
const KIND_ICONS: Readonly<Record<AssemblyRowKind, (props: IconProps) => React.JSX.Element>> = {
  part: CubeIcon,
  subAssembly: LayersIcon,
  standardPart: ThreadShaftIcon,
  coincident: CoincidentConstraintIcon,
  concentric: ConcentricConstraintIcon,
  distance: DistanceConstraintIcon,
  angle: AngleConstraintIcon,
  parallel: ParallelConstraintIcon,
  perpendicular: PerpendicularConstraintIcon,
  symmetric: SymmetricConstraintIcon,
  width: WidthCenterConstraintIcon,
  tangent: TangentConstraintIcon,
  revolute: RevolveIcon,
  slider: TransformIcon,
  cylindrical: CylinderIcon,
  ball: SphereIcon,
  explode: TransformIcon,
  jointStep: GearIcon,
};

/** 束(節)の頭に出す絵。部品は立体、合致は拘束、ジョイントは可動、分解は形のまとまり。 */
const SECTION_ICONS: Readonly<
  Record<AssemblyTreeSectionKey, (props: IconProps) => React.JSX.Element>
> = {
  component: CubeIcon,
  mate: ConstraintGroupIcon,
  joint: GearIcon,
  step: ShapeGroupIcon,
};

/**
 * 行から開く小さな一覧と、開いた元の矩形(画面座標、画素。「⋮」の釦か、右クリックした点の大きさ 0 の矩形)。
 * 一覧の置き場所は、開いた後に実物の大きさを測って共通の補助(useViewportFit)が決める: 元の下(入らなければ上)へ、
 * 右端をそろえて出し、画面の端からはみ出す分は寄せ、画面より大きい分は中で送る(X-11。部品の木と同じ)。
 */
interface RowMenuState {
  readonly rowId: string;
  readonly kind: 'component' | 'mate';
  readonly anchor: WindowBounds;
}

/**
 * 品書きを開いた部品の行。根の部品か、部分組立の中の部品(X-07 C。道 `path` の配置だけを変える。`component` はそれを
 * 持つ下の組立の行)。
 */
type RowMenuComponent =
  | { readonly nested: false; readonly component: AssemblyComponent }
  | { readonly nested: true; readonly component: AssemblyComponent; readonly path: readonly string[] };

function rowMenuComponentOf(assembly: AssemblyDocument, view: AssemblyView | null, library: PartLibrary,
  rowId: string): RowMenuComponent | undefined {
  const component = findComponent(assembly, rowId);
  if (component !== undefined) return { nested: false, component };
  const path = nestedComponentPathOf(assembly, view, rowId);
  const scope = path === null ? null : nestedComponentEditScope(assembly, library, path);
  return path === null || scope === null ? undefined : { nested: true, component: scope.component, path };
}

/**
 * 部分組立の中の部品の行の品書き(X-07 C)。表示・抑制は根の部品の品書きと同じ語で、その配置だけを変える。差し替えは行を選んで
 * 根の部品と同じ差し替えの流れ(部品ファイルを選ぶ)へ進む。ほかの操作の途中・形を計算する口が無い時は押せない(道具の
 * 「差し替え」と同じ条件)。付属の部品を付けた本体の行には、その配置だけから付属を外す項目も出す(X-20)。固定・複製・削除・
 * 取り込み直しは出さない(根の部品だけの操作)。部分組立の行には、どの段のファイルから取り込み直すかの案内だけを出す(X-17)。
 */
function NestedComponentMenuItems(props: {
  readonly path: readonly string[]; readonly component: AssemblyComponent; readonly close: () => void;
}): React.JSX.Element {
  const replaceReady = useAppStore(state => assemblyToolbarIdle(state) && state.assemblyReplacementRunner !== null);
  return <>
    <button title={t('controlGuide.button.assemblyVisible')} type="button" role="menuitem" className="pcad-button pcad-menu__item"
      onClick={() => { toggleNestedComponentVisible(props.path); props.close(); }}>
      {t(props.component.visible ? 'featureTree.hide' : 'featureTree.show')}
    </button>
    <button title={t('controlGuide.button.assemblySuppress')} type="button" role="menuitem" className="pcad-button pcad-menu__item"
      onClick={() => { toggleNestedComponentSuppressed(props.path); props.close(); }}>
      {t(props.component.suppressed ? 'featureTree.unsuppress' : 'featureTree.suppress')}
    </button>
    <button title={t('propertyPanel.assemblyNested.replaceGuide')} type="button" role="menuitem" className="pcad-button pcad-menu__item"
      disabled={!replaceReady}
      onClick={() => {
        useAppStore.getState().setSelection([props.path.join('/')]);
        props.close();
        void startReplaceSelectedComponent();
      }}>
      {t('assembly.tool.replacePart')}
    </button>
    <AccessoryDetachItem componentId={props.component.id} path={props.path} onDone={props.close} />
    {props.component.source.kind === 'subAssembly' ? <NestedSubAssemblyRefreshItem path={props.path} /> : null}
  </>;
}

export function assemblyRowMenuTarget(section: AssemblyTreeSectionKey, rowId: string):
{ readonly kind: 'component' | 'mate'; readonly rowId: string } | null {
  return section === 'component' || section === 'mate' ? { kind: section, rowId } : null;
}

/** メニューを開いた行だけを展開状態として読み上げる。 */
export function assemblyRowMenuExpanded(
  menu: Pick<RowMenuState, 'kind' | 'rowId'> | null,
  section: AssemblyTreeSectionKey,
  rowId: string,
): boolean {
  return menu !== null && menu.kind === section && menu.rowId === rowId;
}

/** 実診断を行IDで引く。部品が残っている場合の部分形状消失も理由として残す。 */
export function assemblyMateRowDetails(rowId: string, view: AssemblyView | null | undefined): {
  readonly missing: boolean; readonly suspected: boolean; readonly unresolved: boolean; readonly message: string | null;
} {
  const errors = view?.mateTargetErrors.get(rowId) ?? [];
  const messages = view?.diagnosis?.messages.filter((message) => message.mateIds.includes(rowId)).map(mateDiagnosisText) ?? [];
  return { missing: errors.length > 0, suspected: view?.diagnosis?.suspectedConflictMateIds.includes(rowId) ?? false,
    unresolved: view?.diagnosis?.unresolvedMateIds.includes(rowId) ?? false,
    message: errors.length + messages.length === 0 ? null : [...new Set([...errors, ...messages])].join(' ') };
}

/**
 * 左のモデルブラウザの**アセンブリ版**(要件§7.1、FR-501)。
 *
 * 「アセンブリ → 部品 / 合致 / ジョイント / 分解ステップの 4 つの束 → その中身」の親子で、
 * 置いた順(文書の順)に並べる。**区画は増やさない**(`rules/04-設計の規律.md`)——
 * 部品を開いているときの `FeatureTree` と同じ場所に、同じ見た目で入れ替わって出る
 * (どちらを出すかは `AppShell.tsx` が文書の種類で決める)。
 *
 * **行の組み立ては純関数**(`assemblyTreeRows.ts`)に置き、ここは並べるだけにしてある。
 * 行をクリックで選び、修飾キー付きクリックで足し外しする(FR-106)。指を乗せるとビューポート側も光る
 * (アセンブリの層がストアの `selection` / `hoveredElementId` をそのまま読む)。
 *
 * 部品の行は「⋮」ボタンか右クリックで小さな一覧を開き、固定(FR-602)・表示(FR-605)・
 * 抑制(FR-503)を切り替えられる。合致・ジョイント・分解ステップの行の操作は、
 * それぞれを作る段が同じ一覧へ足す。
 *
 * 開いているかどうか・一覧を出しているかどうかは見た目だけの一時状態なのでコンポーネントに
 * 持つ(`FeatureTree` と同じ)。形の正本はストアの `assembly` だけ。
 */
interface AssemblyTreeRowDisplay {
  readonly view: AssemblyView | null | undefined;
  readonly selectedIds: ReadonlySet<string>;
  readonly collapsedComponents: readonly string[];
  readonly hoveredElementId: string | null;
  readonly menu: RowMenuState | null;
  readonly menuTriggerRef: { current: HTMLButtonElement | null };
  readonly setMenu: (menu: RowMenuState | null) => void;
  readonly setCollapsedComponents: (reduce: (ids: readonly string[]) => readonly string[]) => void;
}

function createAssemblyTreeRowRenderer(display: AssemblyTreeRowDisplay) {
  const { view, selectedIds, collapsedComponents, hoveredElementId, menu, menuTriggerRef, setMenu, setCollapsedComponents } = display;
  const renderRow = (row: AssemblyTreeRow, sectionKey: AssemblyTreeSectionKey, depth = 0): React.JSX.Element => {
    const details = sectionKey === 'mate' ? assemblyMateRowDetails(row.id, view) : null;
    const errorMessage = details?.message ?? row.errorMessage;
    const KindIcon = KIND_ICONS[row.kind];
    const selected = selectedIds.has(row.id);
    const hasChildren = (row.children?.length ?? 0) > 0;
    const childrenOpen = !collapsedComponents.includes(row.id);
    // 部品の節は入れ子の行(部分組立の中の部品。X-07 C)にも品書きを出す。ほかの節は根の行だけ。
    const menuRow = sectionKey === 'component' || !row.id.includes('/');
    const rowClassName =
      'pcad-tree__row pcad-tree__row--child' +
      (selected ? ' pcad-tree__row--selected' : '') +
      (hoveredElementId === row.id ? ' pcad-tree__row--hovered' : '') +
      // 抑制中・指し先が引けない行は薄く出す(部品の木の抑制と同じ薄さ)。
      (row.dimmed || details?.missing === true ? ' pcad-tree__row--suppressed' : '');
    return (
      <li key={row.key}>
        <div
          className={rowClassName}
          data-name-search-key={row.key}
          onPointerEnter={() => {
            useAppStore.getState().setHovered(row.id);
          }}
          onPointerLeave={() => {
            const store = useAppStore.getState();
            if (store.hoveredElementId === row.id) {
              store.setHovered(null);
            }
          }}
          onContextMenu={(event) => {
            if (!menuRow) return;
            const target = assemblyRowMenuTarget(sectionKey, row.id);
            if (target === null) return;
            event.preventDefault();
            menuTriggerRef.current = event.currentTarget.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]');
            useAppStore.getState().setSelection([row.id]);
            setMenu({ ...target, anchor: pointerAnchor(event) });
          }}
        >
          {hasChildren ? (
            <button
              type="button"
              className="pcad-tree__branch-toggle"
              style={{ paddingLeft: 26 + depth * 12 }}
              title={t('featureTree.toggleTooltip')}
              aria-label={t('featureTree.toggleTooltip')}
              aria-expanded={childrenOpen}
              onClick={() => {
                setCollapsedComponents((ids) => ids.includes(row.id)
                  ? ids.filter((id) => id !== row.id)
                  : [...ids, row.id]);
              }}
            >
              <ChevronRightIcon size={12} className={'pcad-tree__chevron' + (childrenOpen ? ' pcad-tree__chevron--open' : '')} />
            </button>
          ) : null}
          <button
            type="button"
            className="pcad-tree__select"
            style={hasChildren ? { paddingLeft: 0 } : { paddingLeft: 44 + depth * 12 }}
            aria-pressed={selected}
            title={t(row.kindLabelKey)}
            onClick={(event) => {
              const store = useAppStore.getState();
              if (addsToSelection(store.displaySettings.selectionModifier, event, LOCAL_SELECTION_MODIFIERS.assemblyTree)) {
                store.toggleSelection(row.id);
                return;
              }
              store.setSelection([row.id]);
            }}
          >
            <KindIcon size={14} className="pcad-tree__icon" />
            <span className="pcad-tree__label">{row.name}</span>
          </button>
          {row.badges.map((badge) => (
            <span
              key={`${row.key}/${badge}`}
              className="pcad-tree__badge"
              title={t(ASSEMBLY_BADGE_TOOLTIP_KEYS[badge])}
            >
              {t(ASSEMBLY_BADGE_LABEL_KEYS[badge])}
            </span>
          ))}
          {details?.missing === true && !row.badges.includes('unresolved') ?
            <span className="pcad-tree__badge" title={errorMessage ?? undefined}>{t('assembly.tree.unresolved')}</span> : null}
          {details?.suspected === true ? <span className="pcad-tree__badge" title={t('assembly.mate.suspectedTooltip')}>{t('assembly.mate.suspected')}</span> : null}
          {details?.unresolved === true ? <span className="pcad-tree__badge" title={errorMessage ?? undefined}>{t('assembly.mate.unresolved')}</span> : null}
          {errorMessage === null ? null : (
            <span
              className="pcad-tree__alert"
              title={`${errorMessage} ${t('featureTree.errorTooltip')}`}
            >
              <AlertIcon size={12} />
            </span>
          )}
          {!menuRow || (sectionKey !== 'component' && sectionKey !== 'mate') ? null : (
            <button
              type="button"
              className="pcad-tree__more"
              title={t('featureTree.menuTooltip')}
              aria-label={t('featureTree.menuTooltip')}
              aria-haspopup="menu"
              aria-expanded={assemblyRowMenuExpanded(menu, sectionKey, row.id)}
              onClick={(event) => {
                const target = assemblyRowMenuTarget(sectionKey, row.id);
                if (target === null) return;
                menuTriggerRef.current = event.currentTarget;
                setMenu({ ...target, anchor: elementAnchor(event.currentTarget) });
              }}
            >
              {t('featureTree.menuMark')}
            </button>
          )}
        </div>
        {!hasChildren || !childrenOpen ? null : (
          <ul className="pcad-tree__children pcad-tree__children--assembly-nested">
            {row.children?.map((child) => renderRow(child, sectionKey, depth + 1))}
          </ul>
        )}
      </li>
    );
  };

  return renderRow;
}

function renderAssemblyRowMenu(menu: RowMenuState | null, menuComponent: RowMenuComponent | undefined,
  hasMate: boolean, menuRef: React.RefObject<HTMLDivElement | null>,
  menuTriggerRef: React.RefObject<HTMLButtonElement | null>,
  setMenu: (menu: RowMenuState | null) => void): React.JSX.Element | null {
  return menu === null || (menuComponent === undefined && !hasMate) ? null : (
    <div
      ref={menuRef}
      className="pcad-menu__panel pcad-tree__menu"
      role="menu"
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          setMenu(null);
          menuTriggerRef.current?.focus();
          return;
        }
        const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]:not(:disabled)'));
        const current = Math.max(0, items.findIndex(item => item === event.currentTarget.ownerDocument.activeElement));
        const next = nextHighlightIndex(current, event.key, items.length);
        if (next !== null) {
          event.preventDefault();
          event.stopPropagation();
          items[next]?.focus();
        }
      }}
    >
      {menuComponent === undefined ? null : menuComponent.nested
        ? <NestedComponentMenuItems path={menuComponent.path} component={menuComponent.component} close={() => { setMenu(null); }} />
        : <>
      {menuComponent.component.source.kind === 'subAssembly'
        ? <SubAssemblyRefreshItem componentId={menu.rowId} close={() => setMenu(null)} />
        : <AssemblyPartRefreshItem componentId={menu.rowId} close={() => setMenu(null)} />}
      <button title={t('controlGuide.button.assemblyDuplicate')}
        type="button"
        role="menuitem"
        className="pcad-button pcad-menu__item"
        onClick={() => {
          duplicateAssemblyComponent(menu.rowId);
          setMenu(null);
        }}
      >
        {t('assembly.tool.duplicate')}
      </button>
      <button title={t('controlGuide.button.assemblyDelete')}
        type="button" role="menuitem"
        className="pcad-button pcad-menu__item"
        onClick={() => {
          deleteAssemblyComponents([menu.rowId]);
          setMenu(null);
        }}
      >
        {t('assembly.tool.delete')}
      </button>
      <button title={t('controlGuide.button.assemblyFixed')}
        type="button"
        role="menuitem"
        className="pcad-button pcad-menu__item"
        onClick={() => {
          toggleAssemblyComponentFixed(menu.rowId);
          setMenu(null);
        }}
      >
        {t(menuComponent.component.fixed ? 'assembly.tree.unfix' : 'assembly.tool.fixComponent')}
      </button>
      <button title={t('controlGuide.button.assemblyVisible')}
        type="button"
        role="menuitem"
        className="pcad-button pcad-menu__item"
        onClick={() => {
          toggleAssemblyComponentVisible(menu.rowId);
          setMenu(null);
        }}
      >
        {t(menuComponent.component.visible ? 'featureTree.hide' : 'featureTree.show')}
      </button>
      <button title={t('controlGuide.button.assemblySuppress')}
        type="button"
        role="menuitem"
        className="pcad-button pcad-menu__item"
        onClick={() => {
          toggleAssemblyComponentSuppressed(menu.rowId);
          setMenu(null);
        }}
      >
        {t(menuComponent.component.suppressed ? 'featureTree.unsuppress' : 'featureTree.suppress')}
      </button>
      <AccessoryDetachItem componentId={menu.rowId} onDone={() => { setMenu(null); }} /></>}
      {!hasMate ? null : <>
        <button title={t('controlGuide.button.mateEdit')} type="button" role="menuitem" className="pcad-button pcad-menu__item"
          onClick={() => { editAssemblyMate(menu.rowId); setMenu(null); }}>
          {t('assembly.mate.edit')}
        </button>
        <button title={t('controlGuide.button.mateFlip')} type="button" role="menuitem" className="pcad-button pcad-menu__item"
          onClick={() => { flipAssemblyMate(menu.rowId); setMenu(null); }}>
          {t('assembly.mate.flip')}
        </button>
        <button title={t('controlGuide.button.mateDelete')} type="button" role="menuitem" className="pcad-button pcad-menu__item"
          onClick={() => { deleteAssemblyMate(menu.rowId); setMenu(null); }}>
          {t('assembly.mate.delete')}
        </button>
      </>}
    </div>
  );
}

/** One focusable explicit source-update entry, shared by the actual row menu and tests. */
export function AssemblyPartRefreshItem(props: {
  readonly componentId: string; readonly close: () => void;
}): React.JSX.Element {
  const state = useAppStore(current => current);
  const readiness = refreshPartReadiness(state, props.componentId);
  return <>
    <button type="button" role="menuitem" className="pcad-button pcad-menu__item"
      aria-disabled={!readiness.ready} aria-describedby="assembly-refresh-source-reason"
      title={t('assembly.refresh.hint')}
      data-help-topic="replace-subassembly"
      onClick={() => {
        if (!refreshPartReadiness(useAppStore.getState(), props.componentId).ready) return;
        void startRefreshPartSource(props.componentId);
        props.close();
      }}>
      {t('assembly.refresh.action')}
    </button>
    <p id="assembly-refresh-source-reason">
      {readiness.reasonKey === null ? t('assembly.refresh.sharedSource') : t(readiness.reasonKey)}
    </p>
  </>;
}

export function AssemblyTree(): React.JSX.Element {
  const searchReveal = useRevealNamedTreeRow();
  const assembly = useAppStore(activeAssemblyDocument);
  const view = useAppStore((state) => state.assemblyView);
  const library = useAppStore((state) => state.assemblyLibrary);
  const selection = useAppStore((state) => state.selection);
  const hoveredElementId = useAppStore((state) => state.hoveredElementId);
  const [isExpanded, setIsExpanded] = useState(true);
  const [collapsed, setCollapsed] = useState<readonly AssemblyTreeSectionKey[]>([]);
  const [collapsedComponents, setCollapsedComponents] = useState<readonly string[]>([]);
  const [menu, setMenu] = useState<RowMenuState | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuTriggerRef = useRef<HTMLButtonElement | null>(null);
  // 開いた一覧は実物の大きさで画面の中へ置く(X-11)。
  useViewportFit(menuRef, menu !== null, menu?.anchor);

  // 一覧の外を押したとき・Esc を押したときに閉じる。開いている間だけ見張る。
  useEffect(() => {
    if (menu === null) {
      return undefined;
    }
    const onPointerDown = (event: PointerEvent): void => {
      const node = menuRef.current;
      if (node !== null && event.target instanceof Node && node.contains(event.target)) {
        return;
      }
      setMenu(null);
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !event.isComposing && event.keyCode !== 229) {
        setMenu(null);
        menuTriggerRef.current?.focus();
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [menu]);

  // 開いた直後は先頭の項目へ焦点を移し、キーボードだけでも選べるようにする(NFR-UX-7)。
  useEffect(() => {
    if (menu === null) {
      return;
    }
    menuRef.current?.querySelector<HTMLButtonElement>('button[role="menuitem"]:not(:disabled)')?.focus();
  }, [menu]);

  if (assembly === null) {
    /*
      アセンブリを開いていないときは出さない(`AppShell` が部品の木の側を出す)。
      それでも空の区画を返すのは、種類が入れ替わる一瞬に区画そのものが消えて
      幅が動かないようにするため。
    */
    return (
      <section ref={searchReveal.ref} className="pcad-panel pcad-panel--left">
        <h2 className="pcad-panel__title">{t('featureTree.title')}</h2>
        <div className="pcad-panel__body">
          <div className="pcad-panel__empty">
            <EmptyBoxIcon size={28} />
            <p className="pcad-panel__empty-text">{t('featureTree.empty')}</p>
          </div>
        </div>
      </section>
    );
  }

  const conflictingIds = new Set([
    ...(view?.diagnosis?.provenConflictMateIds ?? []),
  ]);
  const sections = assemblyTreeRows(assembly, view === null || view === undefined ? undefined : {
    ...view.resolved,
    conflictingIds,
  });
  const selectedIds = new Set(selection);
  const menuComponent = menu?.kind === 'component' ? rowMenuComponentOf(assembly, view, library, menu.rowId) : undefined;
  const menuMate = menu?.kind === 'mate' ? assembly.mates.find((mate) => mate.id === menu.rowId) : undefined;
  const chevronClassName = 'pcad-tree__chevron' + (isExpanded ? ' pcad-tree__chevron--open' : '');

  const renderRow = createAssemblyTreeRowRenderer({
    view, selectedIds, collapsedComponents, hoveredElementId, menu, menuTriggerRef, setMenu, setCollapsedComponents,
  });

  return (
    <section ref={searchReveal.ref} className="pcad-panel pcad-panel--left">
      <h2 className="pcad-panel__title">{t('featureTree.title')}</h2>
      <DocumentNameSearch key={assembly.id} helpTopic="assembly" getEntries={() => assemblyNameSearchEntries(sections)}
        onSelect={entry => {
          setIsExpanded(true);
          const reveal = entry.assemblyReveal;
          if (reveal !== undefined) {
            setCollapsed(previous => previous.filter(section => section !== reveal.section));
            setCollapsedComponents(previous => previous.filter(id => !reveal.parents.includes(id)));
          }
          searchReveal.reveal(entry.key);
          useAppStore.getState().setSelection(entry.selectionId === null ? [] : [entry.selectionId]);
        }} />
      <div className="pcad-panel__body">
        <ul className="pcad-tree">
          <li>
            <button
              type="button"
              className="pcad-tree__row"
              title={t('featureTree.toggleTooltip')}
              aria-expanded={isExpanded}
              onClick={() => {
                setIsExpanded((expanded) => !expanded);
              }}
            >
              <ChevronRightIcon size={12} className={chevronClassName} />
              <LayersIcon size={14} className="pcad-tree__icon" />
              <span className="pcad-tree__label">{assembly.name}</span>
            </button>
            {isExpanded ? (
              <ul className="pcad-tree__sections">
                {sections.map((section) => {
                  const SectionIcon = SECTION_ICONS[section.key];
                  const open = !collapsed.includes(section.key);
                  return (
                    <li key={section.key}>
                      <div className="pcad-tree__section">
                        <button
                          type="button"
                          className="pcad-tree__row pcad-tree__row--section"
                          title={t('featureTree.toggleTooltip')}
                          aria-expanded={open}
                          onClick={() => {
                            setCollapsed((keys) =>
                              keys.includes(section.key)
                                ? keys.filter((key) => key !== section.key)
                                : [...keys, section.key],
                            );
                          }}
                        >
                          <ChevronRightIcon
                            size={12}
                            className={
                              'pcad-tree__chevron' + (open ? ' pcad-tree__chevron--open' : '')
                            }
                          />
                          <SectionIcon size={14} className="pcad-tree__icon" />
                          <span className="pcad-tree__label">{t(section.titleKey)}</span>
                          <span className="pcad-tree__count">{section.rows.length}</span>
                        </button>
                      </div>
                      {!open ? null : section.rows.length === 0 ? (
                        /*
                          束ごとの短い案内。部品を 1 つも置いていないアセンブリ全体の案内
                          (`assembly.emptyState`)はビューポートの側に `AppShell` が出すので、
                          ここでは二重に出さない。
                        */
                        <p className="pcad-tree__hint">{t(section.emptyKey)}</p>
                      ) : (
                        <ul className="pcad-tree__children">
                          {section.rows.map((row) => renderRow(row, section.key))}
                        </ul>
                      )}
                    </li>
                  );
                })}
                {/* 3D の寸法記入(N-30)。記入が在る組立だけに出す節(合致の節と同じ行の形)。 */}
                <AssemblyDimensionSection key="dimension3d:section" />
              </ul>
            ) : null}
          </li>
        </ul>
      </div>

      {/*
        部品の行の一覧(FR-602、FR-605、FR-503)。指し先が消えている間は開かない
        (部品の木の「⋮」と同じ約束)。
      */}
      {renderAssemblyRowMenu(menu, menuComponent, menuMate !== undefined, menuRef, menuTriggerRef, setMenu)}
    </section>
  );
}
