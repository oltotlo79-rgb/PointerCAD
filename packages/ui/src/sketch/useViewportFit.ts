import { useLayoutEffect, useRef, type RefObject } from 'react';

import type { WindowBounds } from './draggableWindow.js';
import { attachViewportFit } from './draggableWindowLayout.js';

/** The anchor of a menu opened by a right click: the pointer as a rectangle of size 0. */
export function pointerAnchor(event: { readonly clientX: number; readonly clientY: number }): WindowBounds {
  return { left: event.clientX, top: event.clientY, width: 0, height: 0 };
}

/** The anchor of a menu opened by a button (the model browser's ⋮). */
export function elementAnchor(element: Element): WindowBounds {
  const { left, top, width, height } = element.getBoundingClientRect();
  return { left, top, width, height };
}

/**
 * Keep an open menu or panel inside the screen (X-11): it moves back from an edge and scrolls only when it is larger than the
 * screen. Absolutely positioned menus also respect the scrollports and other clipping boxes that contain their anchor.
 * With an anchor (a row menu's ⋮ button or right-click point), the menu opens below or above it with the right edges lined up. A smaller
 * largest size written in the menu's style sheet is kept.
 */
export function useViewportFit(ref: RefObject<HTMLElement | null>, open: boolean, anchor?: WindowBounds): void {
  const left = anchor?.left, top = anchor?.top, width = anchor?.width, height = anchor?.height;
  useLayoutEffect(() => {
    const element = ref.current;
    if (!open || element === null) return undefined;
    const placed = left === undefined || top === undefined || width === undefined || height === undefined ? undefined
      : { left, top, width, height };
    const fit = attachViewportFit(element,
      { boundary: 'scrollports', keepCssLimits: true, ...(placed === undefined ? {} : { anchor: placed }) });
    return fit.dispose;
  }, [ref, open, left, top, width, height]);
}

/** A panel that is on screen for as long as it is mounted (the file menu's import and export forms), kept inside the screen. */
export function useMountedPanelFit<T extends HTMLElement>(): RefObject<T | null> {
  const ref = useRef<T>(null);
  useViewportFit(ref, true);
  return ref;
}
