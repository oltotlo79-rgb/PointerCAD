import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { firstFittingPopover } from '../shell/popoverPlacement.js';
import { visibleViewportBounds, watchViewport } from './draggableWindowLayout.js';
import type { expressionCandidates } from './expressionCompletion.js';

/** The list touches its field, is at least as wide as the field and scrolls beyond this height (CSS pixels). */
const LIST_MAX_HEIGHT = 220;
const LIST_MIN_WIDTH = 180;
const ATTACHED = { inset: { left: 0, top: 0 }, gap: 0 };

interface SuggestionListProps {
  readonly input: HTMLInputElement;
  readonly id: string;
  readonly label: string;
  readonly candidates: ReturnType<typeof expressionCandidates>;
  readonly selected: number;
  readonly accept: (index: number) => void;
}

/** Below the field when the whole list fits, else above; when neither fits, the roomier side scrolls. */
interface ListPlacement {
  readonly left: number;
  readonly width: number;
  readonly top: number;
  readonly maxHeight: number;
}

function samePosition(before: ListPlacement, after: ListPlacement): boolean {
  return before.left === after.left && before.top === after.top
    && before.width === after.width && before.maxHeight === after.maxHeight;
}

function listPosition(input: HTMLInputElement, contentHeight: number): ListPlacement {
  const field = input.getBoundingClientRect();
  const { documentElement, defaultView } = input.ownerDocument;
  const viewport = defaultView === null ? { left: 0, top: 0, width: documentElement.clientWidth, height: documentElement.clientHeight }
    : visibleViewportBounds(defaultView);
  const rect = { left: field.left - viewport.left, right: field.right - viewport.left, width: field.width,
    top: field.top - viewport.top, bottom: field.bottom - viewport.top };
  const width = Math.min(viewport.width, Math.max(LIST_MIN_WIDTH, rect.width));
  const left = Math.max(0, Math.min(rect.left, viewport.width - width));
  const height = Math.min(LIST_MAX_HEIGHT, contentHeight);
  const fit = firstFittingPopover(['below', 'above'], rect, { left, top: rect.bottom }, { width, height }, viewport, ATTACHED);
  const x = left + viewport.left;
  if (fit !== null) return { left: x, width, top: fit.top + viewport.top, maxHeight: height };
  const topEdge = Math.max(0, Math.min(viewport.height, rect.top));
  const bottomEdge = Math.max(0, Math.min(viewport.height, rect.bottom));
  const below = viewport.height - bottomEdge;
  const maxHeight = Math.min(height, Math.max(topEdge, below));
  const top = below >= topEdge ? bottomEdge : topEdge - maxHeight;
  return { left: x, width, top: top + viewport.top, maxHeight };
}

/** The border-box height the list needs to show every option without scrolling. */
function contentHeightOf(list: HTMLDivElement | null): number {
  return list === null ? LIST_MAX_HEIGHT : list.scrollHeight + list.offsetHeight - list.clientHeight;
}

function scrollSelectedOption(list: HTMLDivElement | null, selected: number): void {
  const option = list?.children.item(selected);
  if (list === null || option === null || option === undefined) return;
  const { top, bottom } = option.getBoundingClientRect();
  const start = list.getBoundingClientRect().top + list.clientTop;
  const end = start + list.clientHeight;
  if (top < start) list.scrollTop -= start - top;
  else if (bottom > end) list.scrollTop += bottom - end;
}

export function ExpressionSuggestions({ input, id, label, candidates, selected, accept }: SuggestionListProps): React.JSX.Element {
  const [style, setStyle] = useState(() => listPosition(input, LIST_MAX_HEIGHT));
  const list = useRef<HTMLDivElement>(null);
  const host = input.closest('dialog[open], [role="dialog"]') ?? input.closest('.pcad-shell') ?? input.ownerDocument.body;
  useLayoutEffect(() => {
    const popup = list.current;
    if (popup === null) return;
    // Keep the dialog ancestry without inheriting the translated dialog's fixed containing block or its overflow clip.
    popup.showPopover();
    return () => { if (popup.matches(':popover-open')) popup.hidePopover(); };
  }, [host]);
  useLayoutEffect(() => {
    const field = input.closest('.pcad-field') ?? input;
    const popup = list.current;
    const refresh = (): void => {
      const placement = listPosition(input, contentHeightOf(popup));
      setStyle(current => samePosition(current, placement) ? current : placement);
    };
    const view = input.ownerDocument.defaultView;
    const size = new ResizeObserver(refresh);
    size.observe(input);
    size.observe(field);
    size.observe(host);
    if (popup !== null) size.observe(popup);
    const placement = new MutationObserver(refresh);
    placement.observe(host, { attributes: true, attributeFilter: ['style', 'class'] });
    const stopWatching = view === null ? undefined : watchViewport(view, refresh);
    refresh();
    return () => { size.disconnect(); placement.disconnect(); stopWatching?.(); };
  }, [input, host, candidates]);
  useLayoutEffect(() => { scrollSelectedOption(list.current, selected); }, [selected, style, candidates]);
  return createPortal(<div id={id} ref={list} popover="manual" role="listbox" aria-label={label}
    style={style} className="pcad-field__suggestions">
    {candidates.map((candidate, index) => <div key={candidate.name} id={id + '-' + String(index)}
      role="option" aria-selected={selected === index} onMouseDown={event => event.preventDefault()}
      onClick={() => accept(index)}>{candidate.name}{candidate.detail === '' ? '' : ' · ' + candidate.detail}</div>)}
  </div>, host);
}
