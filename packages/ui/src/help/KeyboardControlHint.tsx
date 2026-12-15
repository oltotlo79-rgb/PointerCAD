import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { commandsUsingChord, type ShortcutAssignments } from '../commands/shortcutAssignments.js';
import { currentShortcutAssignments } from '../settings/shortcutSettings.js';
import { t } from '../i18n/t.js';
import { containWindow } from '../sketch/draggableWindow.js';
import { visibleViewportBounds, watchViewport } from '../sketch/draggableWindowLayout.js';
import { useAppStore } from '../store/useAppStore.js';
import { createHoverHintTimer, HOVER_HINT_DELAY_MS } from './controlHintHover.js';
import './keyboardControlHint.css';

interface ControlHint {
  readonly control: HTMLElement;
  readonly titleOwner: HTMLElement;
  readonly text: string;
  readonly host: HTMLElement;
}

function controlName(control: HTMLElement, labels: readonly HTMLLabelElement[]): string {
  const references = (control.getAttribute('aria-labelledby') ?? '').split(/\s+/u).filter(Boolean)
    .map(id => control.ownerDocument.getElementById(id)?.textContent?.trim() ?? '').filter(Boolean).join(' ');
  const labelText = labels.map(label => {
    const copy = label.cloneNode(true);
    if (!(copy instanceof HTMLElement)) return label.textContent?.trim() ?? '';
    // A select's option list is not its field name. Keep only the visible caption.
    for (const child of copy.querySelectorAll('input, select, textarea, button, math-field, [aria-hidden="true"]')) child.remove();
    return copy.textContent?.trim() ?? '';
  }).filter(Boolean).join(' ');
  return references || control.getAttribute('aria-label')?.trim() || labelText || control.textContent?.trim() || '';
}

/** The icon-only toolbar controls whose description box also follows a resting mouse (after HOVER_HINT_DELAY_MS). */
const HOVER_HINT_TARGETS = '.pcad-toolbar button[title], .pcad-toolbar [role="img"][title]';

function hoverHintTarget(target: EventTarget | null): HTMLElement | null {
  return target instanceof Element ? target.closest<HTMLElement>(HOVER_HINT_TARGETS) : null;
}

function overBox(point: Pick<PointerEvent, 'clientX' | 'clientY'>, box: DOMRect): boolean {
  return point.clientX >= box.left && point.clientX <= box.right && point.clientY >= box.top && point.clientY <= box.bottom;
}

function scrollableHint(element: HTMLDivElement | null): element is HTMLDivElement {
  return element !== null && element.clientHeight > 0 && element.scrollHeight > element.clientHeight;
}

/** The gap between the anchor and the explanation remains hoverable without a pointer-active surface. */
function overHintOrGap(point: PointerEvent, anchor: HTMLElement, element: HTMLDivElement): boolean {
  const trigger = anchor.getBoundingClientRect(), box = element.getBoundingClientRect();
  if (overBox(point, trigger) || overBox(point, box)) return true;
  const left = Math.max(trigger.left, box.left), right = Math.min(trigger.right, box.right);
  const top = Math.min(trigger.bottom, box.bottom), bottom = Math.max(trigger.top, box.top);
  return point.clientX >= left && point.clientX <= right && point.clientY >= top && point.clientY <= bottom;
}

function scrollByAvailable(element: HTMLDivElement, delta: number): boolean {
  if (!Number.isFinite(delta) || delta === 0) return false;
  const before = element.scrollTop;
  element.scrollTop += delta;
  return element.scrollTop !== before;
}

type HintScrollMode = 'alt' | 'alt-shift';

function hintScrollMode(assignments: ShortcutAssignments): HintScrollMode | null {
  for (const mode of ['alt', 'alt-shift'] as const) {
    const free = (['PageUp', 'PageDown'] as const).every(code => commandsUsingChord({ code, label: code,
      primary: false, shift: mode === 'alt-shift', alt: true }, assignments).length === 0);
    if (free) return mode;
  }
  return null;
}

/**
 * Keyboard users read the same title as mouse users; no second description dictionary is maintained. A mouse resting
 * on an icon-only toolbar control gets the same box after 0.3 s (the native title tooltip stays as well); keyboard focus
 * takes precedence over the hovered control.
 */
export function KeyboardControlHint(): React.JSX.Element | null {
  const id = useId(), hintElement = useRef<HTMLDivElement>(null);
  const [hint, setHint] = useState<ControlHint | null>(null);
  const [position, setPosition] = useState<{ readonly left: number; readonly top: number } | null>(null);
  const [overflow, setOverflow] = useState(false);
  const scale = useAppStore(state => state.displaySettings.uiScale);
  const assignments = useAppStore(state => currentShortcutAssignments(state.displaySettings));
  const mode = useMemo(() => overflow ? hintScrollMode(assignments) : null, [assignments, overflow]);
  useEffect(() => {
    let keyboard = false, scheduled = 0, owner: HTMLElement | null = null, hovered: HTMLElement | null = null;
    const clear = (): void => { owner = null; setHint(null); };
    const refresh = (): void => {
      scheduled = 0;
      const active = keyboard ? document.activeElement : hovered;
      if (document.hidden || !(active instanceof HTMLElement)) { clear(); return; }
      const labels = active instanceof HTMLInputElement || active instanceof HTMLSelectElement || active instanceof HTMLTextAreaElement
        ? [...(active.labels ?? [])] : [];
      const titleOwner = active.hasAttribute('title') ? active : labels.find(label => label.hasAttribute('title')) ?? null;
      const title = titleOwner?.getAttribute('title')?.trim() ?? '';
      if (titleOwner === null || !active.isConnected || title === '' || active.getClientRects().length === 0) { clear(); return; }
      const control = active;
      const label = controlName(active, labels);
      const text = label === '' || title.includes(label) ? title : `${label}: ${title}`;
      const host = active.closest<HTMLDialogElement>('dialog[open]') ?? document.body;
      owner = control;
      setHint(previous => previous?.control === control && previous.titleOwner === titleOwner && previous.text === text && previous.host === host
        ? previous : { control, titleOwner, text, host });
    };
    const schedule = (): void => { if (!scheduled) scheduled = requestAnimationFrame(refresh); };
    const hover = createHoverHintTimer<HTMLElement>({ delayMs: HOVER_HINT_DELAY_MS,
      show: control => { hovered = control; schedule(); }, hide: () => { hovered = null; schedule(); } });
    const readingHover = (event: PointerEvent): boolean => {
      const element = hintElement.current;
      return hovered !== null && !keyboard && scrollableHint(element) && overHintOrGap(event, hovered, element);
    };
    const pointerOver = (event: PointerEvent): void => {
      const control = event.pointerType === 'mouse' ? hoverHintTarget(event.target) : null;
      if (control !== null && !readingHover(event)) hover.enter(control);
    };
    const pointerOut = (event: PointerEvent): void => {
      const control = hoverHintTarget(event.target);
      if (control !== null && !(event.relatedTarget instanceof Node && control.contains(event.relatedTarget))
          && !readingHover(event)) hover.leave(control);
    };
    const pointerMove = (event: PointerEvent): void => {
      if (event.pointerType !== 'mouse' || hovered === null || keyboard
          || (event.target instanceof Node && hovered.contains(event.target)) || readingHover(event)) return;
      hover.leave(hovered);
      pointerOver(event);
    };
    const keydown = (event: KeyboardEvent): void => {
      if (event.isComposing) return;
      if (event.key === 'Escape') { keyboard = false; hover.cancel(); clear(); return; }
      const element = hintElement.current, code = event.code;
      if (!event.defaultPrevented && event.altKey && !event.ctrlKey && !event.metaKey
          && (code === 'PageUp' || code === 'PageDown') && keyboard && owner === document.activeElement
          && scrollableHint(element)) {
        const scrollMode = hintScrollMode(currentShortcutAssignments(useAppStore.getState().displaySettings));
        if (scrollMode === null || event.shiftKey !== (scrollMode === 'alt-shift')) return;
        const page = Math.max(1, element.clientHeight - 16);
        if (scrollByAvailable(element, code === 'PageUp' ? -page : page)) {
          event.preventDefault();
          event.stopPropagation();
        }
        return;
      }
      if (['Tab', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) {
        keyboard = true; schedule();
      }
    };
    const pointer = (): void => { keyboard = false; hover.press(); clear(); };
    const blur = (): void => { keyboard = false; hover.cancel(); clear(); };
    const observer = new MutationObserver(records => {
      // The update returns the same hint object when text/owner are unchanged, including changes caused by the tooltip itself.
      if (owner !== null && records.length > 0) schedule();
    });
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['title', 'aria-label', 'aria-labelledby', 'hidden'] });
    document.addEventListener('keydown', keydown, true);
    document.addEventListener('pointerdown', pointer, true);
    document.addEventListener('pointerover', pointerOver, true);
    document.addEventListener('pointerout', pointerOut, true);
    document.addEventListener('pointermove', pointerMove, true);
    document.addEventListener('focusin', schedule, true);
    document.addEventListener('focusout', schedule, true);
    document.addEventListener('visibilitychange', schedule);
    window.addEventListener('blur', blur);
    return () => {
      if (scheduled) cancelAnimationFrame(scheduled);
      hover.cancel();
      observer.disconnect();
      document.removeEventListener('keydown', keydown, true);
      document.removeEventListener('pointerdown', pointer, true);
      document.removeEventListener('pointerover', pointerOver, true);
      document.removeEventListener('pointerout', pointerOut, true);
      document.removeEventListener('pointermove', pointerMove, true);
      document.removeEventListener('focusin', schedule, true);
      document.removeEventListener('focusout', schedule, true);
      document.removeEventListener('visibilitychange', schedule);
      window.removeEventListener('blur', blur);
    };
  }, []);
  useEffect(() => {
    const element = hintElement.current;
    if (hint === null || !overflow || element === null) return;
    const owner = hint.control.ownerDocument;
    const wheel = (event: WheelEvent): void => {
      if (!event.cancelable || event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey
          || !overBox(event, element.getBoundingClientRect())) return;
      const line = Number.parseFloat(getComputedStyle(element).lineHeight);
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? element.clientHeight
        : event.deltaMode === WheelEvent.DOM_DELTA_LINE && Number.isFinite(line) ? line : 1;
      if (scrollByAvailable(element, event.deltaY * unit)) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    owner.addEventListener('wheel', wheel, { capture: true, passive: false });
    return () => { owner.removeEventListener('wheel', wheel, true); };
  }, [hint, overflow]);
  useEffect(() => {
    if (hint === null) return;
    const control = hint.control;
    const original = control.getAttribute('aria-describedby')?.split(/\s+/u).filter(Boolean) ?? [];
    if (!original.includes(id)) control.setAttribute('aria-describedby', [...original, id].join(' '));
    return () => {
      const current = control.getAttribute('aria-describedby')?.split(/\s+/u).filter(value => value !== id) ?? [];
      if (current.length > 0) control.setAttribute('aria-describedby', current.join(' '));
      else control.removeAttribute('aria-describedby');
    };
  }, [hint, id]);
  useLayoutEffect(() => {
    if (hint === null) { setPosition(null); setOverflow(false); return; }
    const element = hintElement.current;
    const view = hint.control.ownerDocument.defaultView;
    if (element === null || view === null) return;
    element.scrollTop = 0;
    const place = (): void => {
      const margin = 8;
      const viewport = visibleViewportBounds(view);
      const area = { left: viewport.left + margin, top: viewport.top + margin,
        width: Math.max(0, viewport.width - margin * 2), height: Math.max(0, viewport.height - margin * 2) };
      element.style.maxWidth = `min(calc(360px * var(--pcad-scale, 1)), ${String(area.width)}px)`;
      element.style.maxHeight = `${String(area.height)}px`;
      const box = element.getBoundingClientRect(), control = hint.control.getBoundingClientRect();
      const content = element.querySelector('.pcad-keyboard-control-hint__text')?.getBoundingClientRect().height ?? 0;
      const style = getComputedStyle(element);
      setOverflow(content + Number.parseFloat(style.paddingTop) + Number.parseFloat(style.paddingBottom) > element.clientHeight + 1);
      const below = control.bottom + margin;
      const preferred = { left: control.left + (control.width - box.width) / 2,
        top: below + box.height <= area.top + area.height ? below : control.top - box.height - margin };
      const { left, top } = containWindow(preferred, box, area);
      setPosition(previous => previous?.left === left && previous.top === top ? previous : { left, top });
    };
    place();
    return watchViewport(view, place);
  }, [hint, overflow, scale]);
  if (hint === null) return null;
  return createPortal(<div ref={hintElement} id={id} role="tooltip" className="pcad-keyboard-control-hint"
    style={{ left: position?.left ?? 0, top: position?.top ?? 0, visibility: position === null ? 'hidden' : 'visible' }}>
    {overflow ? <small className="pcad-keyboard-control-hint__scroll" aria-hidden="true">
      {t(mode === 'alt' ? 'help.controlHint.scrollAlt' : mode === 'alt-shift' ? 'help.controlHint.scrollAltShift' : 'help.controlHint.scroll')}
    </small> : null}
    <span className="pcad-keyboard-control-hint__text">{hint.text}</span>
  </div>, hint.host);
}
