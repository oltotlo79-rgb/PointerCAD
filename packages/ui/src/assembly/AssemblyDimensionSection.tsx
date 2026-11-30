import { useState } from 'react';
import type { AssemblyDimension } from '@pointercad/model';
import { isCompositionKey } from '../commands/compositionKey.js';
import { t, type MessageKey } from '../i18n/t.js';
import { ChevronRightIcon, DistanceConstraintIcon } from '../shell/icons.js';
import { displayNumber } from '../sketch/numericInputPresentation.js';
import { activeAssemblyDocument } from '../store/documentKind.js';
import { useAppStore } from '../store/useAppStore.js';
import { assemblyDimensionValues, type AssemblyDimensionValue } from './assemblyDimensionCommands.js';
import {
  ASSEMBLY_DIMENSION_ISSUE_KEYS,
  deleteAssemblyDimensionById,
  moveAssemblyDimensionLeaderById,
  renameAssemblyDimensionById,
} from './assemblyDimensionActions.js';

/**
 * モデルブラウザ(組立の木)の「3D の寸法」の節(N-30)。合致の節と同じ行の形で、名前・値(有効 6 桁。全部の桁は説明)・
 * 参照が外れた印(理由は説明)・削除を並べる。選んだ行の下に、名前と札の置き場所の欄を出す(確定は Enter か欄を離れた時に
 * 文書 1 回)。記入が 1 つも無い組立では節を出さない(今の木の見た目を変えない)。開閉だけは見た目の一時状態なので
 * コンポーネントに持つ(木の節と同じ)。
 */

const KIND_KEYS: Readonly<Record<AssemblyDimension['kind'], MessageKey>> = {
  pointDistance: 'measure.dimension3d.kind.pointDistance',
  planeDistance: 'measure.dimension3d.kind.planeDistance',
};
const LEADER_AXES = [0, 1, 2] as const;
const LEADER_KEYS: Readonly<Record<0 | 1 | 2, MessageKey>> = {
  0: 'measure.dimension3d.leaderX',
  1: 'measure.dimension3d.leaderY',
  2: 'measure.dimension3d.leaderZ',
};

/** Enter で確定(欄を離れる)、Esc で打つ前の文字へ戻して離れる。変換中のキーは欄に任せる。 */
function commitOnKey(event: React.KeyboardEvent<HTMLInputElement>): void {
  if (isCompositionKey(event.nativeEvent)) return;
  const input = event.currentTarget;
  if (event.key === 'Enter') {
    event.preventDefault();
    input.blur();
  } else if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    input.value = input.defaultValue;
    input.blur();
  }
}

function DimensionEditor(props: { readonly dimension: AssemblyDimension }): React.JSX.Element {
  const { dimension } = props;
  return (
    <div className="pcad-tree__hint">
      <label className="pcad-field">
        <span className="pcad-field__label">{t('measure.dimension3d.name')}</span>
        <input key={`dimension-name:${dimension.name}`} className="pcad-field__input" title={t('measure.dimension3d.nameHint')}
          defaultValue={dimension.name} onKeyDown={commitOnKey}
          onBlur={(event) => {
            const input = event.currentTarget;
            renameAssemblyDimensionById(dimension.id, input.value);
            input.value = input.defaultValue;
          }} />
      </label>
      {LEADER_AXES.map((axis) => (
        <label className="pcad-field" key={`dimension-leader-${String(axis)}`}>
          <span className="pcad-field__label">{t(LEADER_KEYS[axis])}</span>
          <input key={`dimension-leader-${String(axis)}:${String(dimension.leader[axis])}`} className="pcad-field__input"
            title={t('measure.dimension3d.leaderHint')} defaultValue={String(dimension.leader[axis])} onKeyDown={commitOnKey}
            onBlur={(event) => {
              const input = event.currentTarget;
              moveAssemblyDimensionLeaderById(dimension.id, axis, input.value);
              input.value = input.defaultValue;
            }} />
          <span className="pcad-field__unit">{t('numericInput.unit.mm')}</span>
        </label>
      ))}
    </div>
  );
}

function DimensionRow(props: {
  readonly dimension: AssemblyDimension; readonly value: AssemblyDimensionValue | undefined; readonly selected: boolean;
}): React.JSX.Element {
  const { dimension, value, selected } = props;
  const shown = value?.ok === true ? displayNumber(value.value) : null;
  const className = 'pcad-tree__row pcad-tree__row--child' + (selected ? ' pcad-tree__row--selected' : '')
    + (value?.ok === false ? ' pcad-tree__row--suppressed' : '');
  return (
    <li>
      <div className={className}>
        <button type="button" className="pcad-tree__select" style={{ paddingLeft: 44 }} aria-pressed={selected}
          title={t(KIND_KEYS[dimension.kind])} onClick={() => { useAppStore.getState().setSelection([dimension.id]); }}>
          <DistanceConstraintIcon size={14} className="pcad-tree__icon" />
          <span className="pcad-tree__label">{dimension.name}</span>
        </button>
        {shown === null ? null : (
          <span className="pcad-tree__count" title={t('measure.dimension3d.valueHint').replace('{value}', shown.full)}>
            {`${shown.text} ${t('numericInput.unit.mm')}`}
          </span>
        )}
        {value?.ok === false ? (
          <span className="pcad-tree__badge" title={t(ASSEMBLY_DIMENSION_ISSUE_KEYS[value.reason])}>{t('measure.dimension3d.detached')}</span>
        ) : null}
        <button type="button" className="pcad-button" title={t('measure.dimension3d.deleteHint')}
          onClick={() => { deleteAssemblyDimensionById(dimension.id); }}>
          {t('measure.dimension3d.delete')}
        </button>
      </div>
      {selected ? <DimensionEditor dimension={dimension} /> : null}
    </li>
  );
}

export function AssemblyDimensionSection(): React.JSX.Element | null {
  const assembly = useAppStore(activeAssemblyDocument);
  const view = useAppStore((state) => state.assemblyView);
  const selection = useAppStore((state) => state.selection);
  const [open, setOpen] = useState(true);
  const dimensions = assembly?.assemblyDimensions ?? [];
  if (assembly === null || dimensions.length === 0) return null;
  // 形を解き直している間(表示が今の文書の物でない間)は値を出さない(古い配置で測らない)。
  const current = view !== null && (view.sourceDocument === undefined || view.sourceDocument === assembly);
  const values = current ? assemblyDimensionValues(assembly, view) : null;
  return (
    <li>
      <div className="pcad-tree__section">
        <button type="button" className="pcad-tree__row pcad-tree__row--section" title={t('featureTree.toggleTooltip')}
          aria-expanded={open} onClick={() => { setOpen((value) => !value); }}>
          <ChevronRightIcon size={12} className={'pcad-tree__chevron' + (open ? ' pcad-tree__chevron--open' : '')} />
          <DistanceConstraintIcon size={14} className="pcad-tree__icon" />
          <span className="pcad-tree__label">{t('measure.dimension3d.section')}</span>
          <span className="pcad-tree__count">{dimensions.length}</span>
        </button>
      </div>
      {!open ? null : (
        <ul className="pcad-tree__children">
          {dimensions.map((dimension) => (
            <DimensionRow key={`dimension:${dimension.id}`} dimension={dimension} value={values?.get(dimension.id)}
              selected={selection.includes(dimension.id)} />
          ))}
        </ul>
      )}
    </li>
  );
}
