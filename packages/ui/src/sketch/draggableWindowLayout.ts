import { attachWindowDrag, fitWindowPlacement, type WindowBounds, type WindowPlacement } from './draggableWindow.js';

const MARGIN = 8;
const CLIPPING_OVERFLOW = new Set(['auto', 'scroll', 'hidden', 'clip', 'overlay']);
/** Visible screen in the same client coordinates as getBoundingClientRect(). */
export function visibleViewportBounds(view: Window): WindowBounds {
  const visual = view.visualViewport;
  const root = view.document.documentElement;
  return { left: visual?.offsetLeft ?? 0, top: visual?.offsetTop ?? 0,
    width: visual?.width ?? root.clientWidth, height: visual?.height ?? root.clientHeight };
}

/** Keep anchored elements synchronized as either the page or the visible viewport moves. */
export function watchViewport(view: Window, refresh: () => void): () => void {
  view.addEventListener('resize', refresh);
  view.addEventListener('scroll', refresh, true);
  view.visualViewport?.addEventListener('resize', refresh);
  view.visualViewport?.addEventListener('scroll', refresh);
  return () => {
    view.removeEventListener('resize', refresh);
    view.removeEventListener('scroll', refresh, true);
    view.visualViewport?.removeEventListener('resize', refresh);
    view.visualViewport?.removeEventListener('scroll', refresh);
  };
}

const CONTROLS = 'input, textarea, select, button, a, summary, [role="button"], [contenteditable]:not([contenteditable="false"]), math-field';

/** Padding and border outside a content-box element's max size (windows are border-box: 0). */
function frameOf(style: CSSStyleDeclaration): { readonly x: number; readonly y: number } {
  if (style.boxSizing === 'border-box') return { x: 0, y: 0 };
  const sum = (...values: readonly string[]): number => values.reduce((total, value) => total + (Number.parseFloat(value) || 0), 0);
  return { x: sum(style.paddingLeft, style.paddingRight, style.borderLeftWidth, style.borderRightWidth),
    y: sum(style.paddingTop, style.paddingBottom, style.borderTopWidth, style.borderBottomWidth) };
}

/**
 * Keep one floating element (window, popover, menu) inside the visible screen: it is moved back from an edge by a translation,
 * its largest size is the visible area, and it scrolls only when its contents are larger than that. The element keeps its own
 * CSS anchor (absolute, fixed or a native dialog). With `anchor`, a fixed menu is placed below (or above) that rectangle with the
 * right edges lined up. Draggable popovers retain their containing viewport. Menus use the intersection of the screen and
 * their CSS clipping ancestors; their small relative anchor does not itself limit their size. The optional `keepCssLimits`
 * keeps a smaller maximum from the style sheet (such as the settings list's 70dvh).
 */
export function attachViewportFit(element: HTMLElement,
  options: { readonly anchor?: WindowBounds; readonly boundary?: 'scrollports'; readonly keepCssLimits?: boolean } = {}):
{ refresh: () => void; moveTo: (point: { readonly left: number; readonly top: number }) => void; dispose: () => void } {
  const view = element.ownerDocument.defaultView;
  if (view === null) return { refresh: () => {}, moveTo: () => {}, dispose: () => {} };
  const original = { translate: element.style.translate, maxWidth: element.style.maxWidth,
    maxHeight: element.style.maxHeight, minWidth: element.style.minWidth, minHeight: element.style.minHeight,
    overflowX: element.style.overflowX, overflowY: element.style.overflowY };
  let placement: WindowPlacement = { translation: { left: 0, top: 0 }, draggedPosition: null };
  let disposed = false;
  let frame: number | null = null;
  const parent = view.getComputedStyle(element).position === 'fixed' ? null : element.offsetParent;
  const boundaries: { readonly node: HTMLElement; readonly x: boolean; readonly y: boolean }[] = [];
  const body = element.ownerDocument.body;
  if (parent instanceof HTMLElement && parent !== body) {
    if (options.boundary === 'scrollports') {
      // An absolutely positioned element escapes overflow between itself and its containing block.
      for (let node: HTMLElement | null = parent; node !== null && node !== body; node = node.parentElement) {
        const style = view.getComputedStyle(node);
        const x = CLIPPING_OVERFLOW.has(style.overflowX), y = CLIPPING_OVERFLOW.has(style.overflowY);
        if (x || y) boundaries.push({ node, x, y });
      }
    } else {
      boundaries.push({ node: parent, x: true, y: true });
    }
  }
  const bounds = (): WindowBounds => {
    const visible = visibleViewportBounds(view);
    let { left, top } = visible;
    let right = left + visible.width, bottom = top + visible.height;
    for (const { node, x, y } of boundaries) {
      const rect = node.getBoundingClientRect();
      if (x) {
        const innerLeft = rect.left + node.clientLeft;
        left = Math.max(left, innerLeft);
        right = Math.min(right, innerLeft + node.clientWidth);
      }
      if (y) {
        const innerTop = rect.top + node.clientTop;
        top = Math.max(top, innerTop);
        bottom = Math.min(bottom, innerTop + node.clientHeight);
      }
    }
    const insetX = Math.min(MARGIN, Math.max(0, right - left) / 4);
    const insetY = Math.min(MARGIN, Math.max(0, bottom - top) / 4);
    return { left: left + insetX, top: top + insetY,
      width: Math.max(0, right - left - insetX * 2), height: Math.max(0, bottom - top - insetY * 2) };
  };
  /** The style sheet's own largest size in pixels (no limit when it is `none` or relative), read with the inline value removed. */
  const sheetLimit = (property: 'maxWidth' | 'maxHeight'): number => {
    if (options.keepCssLimits !== true) return Number.POSITIVE_INFINITY;
    element.style[property] = original[property];
    const value = view.getComputedStyle(element)[property];
    return value.endsWith('px') ? Number.parseFloat(value) : Number.POSITIVE_INFINITY;
  };
  const refresh = (): void => {
    if (disposed || element.getClientRects().length === 0) return;
    const area = bounds();
    const edge = frameOf(view.getComputedStyle(element));
    const width = Math.min(sheetLimit('maxWidth'), Math.max(0, area.width - edge.x));
    const height = Math.min(sheetLimit('maxHeight'), Math.max(0, area.height - edge.y));
    element.style.maxWidth = `${String(width)}px`;
    element.style.maxHeight = `${String(height)}px`;
    // A CSS minimum can override the maximum even for a native or draggable window.
    element.style.minWidth = original.minWidth;
    element.style.minHeight = original.minHeight;
    const measured = element.getBoundingClientRect();
    if (measured.width > area.width) element.style.minWidth = `${String(width)}px`;
    if (measured.height > area.height) element.style.minHeight = `${String(height)}px`;
    const rect = element.getBoundingClientRect();
    placement = fitWindowPlacement(placement, rect, area, options.anchor);
    element.style.translate = `${String(placement.translation.left)}px ${String(placement.translation.top)}px`;
    // Preserve ordinary popup menus when the contents fit; scroll oversized forms and dialogs.
    const scroll = element.scrollHeight > element.clientHeight + 1 || element.scrollWidth > element.clientWidth + 1;
    element.style.overflowX = scroll ? 'auto' : original.overflowX;
    element.style.overflowY = scroll ? 'auto' : original.overflowY;
  };
  // Resizing an observed form inside the notification itself can produce a ResizeObserver loop.
  const observer = new ResizeObserver(() => {
    if (frame !== null || disposed) return;
    frame = view.requestAnimationFrame(() => { frame = null; refresh(); });
  });
  observer.observe(element);
  for (const { node } of boundaries) observer.observe(node);
  const stopWatching = watchViewport(view, refresh);
  refresh();
  return { refresh, moveTo: point => { placement = { ...placement, draggedPosition: point }; refresh(); }, dispose: () => {
    disposed = true;
    if (frame !== null) view.cancelAnimationFrame(frame);
    observer.disconnect();
    stopWatching();
    Object.assign(element.style, original);
  } };
}

/** Retain existing absolute/fixed/modal placement; translation belongs only to this open window. */
export function attachDraggableWindow(element: HTMLElement, handle: HTMLElement): { refresh: () => void; dispose: () => void } {
  const view = element.ownerDocument.defaultView;
  if (view === null) return { refresh: () => {}, dispose: () => {} };
  // The class (border-box, no minimum size) must be in place before the first measurement.
  element.classList.add('pcad-draggable-window');
  const fit = attachViewportFit(element);
  const detach = attachWindowDrag(handle, {
    view,
    position: () => element.getBoundingClientRect(),
    move: fit.moveTo,
    interactive: target => target instanceof Element && target.closest(CONTROLS) !== null,
    dragging: active => handle.classList.toggle('pcad-window-title--dragging', active),
  });
  return { refresh: fit.refresh, dispose: () => {
    detach(); fit.dispose();
    element.classList.remove('pcad-draggable-window');
  } };
}
