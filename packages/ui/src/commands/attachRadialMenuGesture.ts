import { addsToSelection, LOCAL_SELECTION_MODIFIERS, selectionUsesMeta, type SelectionModifier } from '../settings/selectionModifierSetting.js';
import { visibleViewportBounds, watchViewport } from '../sketch/draggableWindowLayout.js';
import { belowMagnitude } from '@pointercad/model';
import { beginRadialMenuGesture, finishRadialMenuGesture, moveRadialMenuGesture, type RadialMenuGesture } from './radialMenuGesture.js';
import { placeRadialMenu, type RadialMenuSlot, type ScreenBounds, type ScreenPoint } from './radialMenuGeometry.js';
import { exceedsRightDragThreshold, isPlainRightPointer } from '../viewport/rightPointerGesture.js';

interface RadialMenuAttachmentOptions {
  /** Reference identity of the current document; an edit or switch cancels a held gesture. */
  readonly owner: () => object;
  readonly blocked: () => boolean;
  readonly show: (gesture: RadialMenuGesture | null, latched?: boolean, preserveFocus?: boolean, compact?: ScreenBounds) => void;
  readonly bottomControl?: () => Element | null;
  readonly choose: (slot: RadialMenuSlot) => void;
  /** Opened buttons use their visible hit area; a held right gesture uses sectors. */
  readonly clickSlot?: (point: ScreenPoint) => RadialMenuSlot | null;
  /** Latched DOM buttons retain their ordinary pointer and click sequence. */
  readonly nativeClickTarget?: (target: EventTarget | null) => boolean;
  readonly scale?: () => number;
  /** In 3D, the camera owns right drags; open only after a stationary right release. */
  readonly clickOnly?: boolean;
  /** Drawing navigation consumes ancestor capture events; observe a click before that ancestor. */
  readonly observeDrawingDown?: boolean;
  readonly allowSelectionModifiers?: () => boolean;
  readonly selectionModifier?: () => SelectionModifier;
}

/** A latched command accepts a held selection shortcut only when it can act on those points. */
function acceptsMenuModifiers(event: MouseEvent, options: RadialMenuAttachmentOptions): boolean {
  if (event.altKey) return false;
  if (!event.shiftKey && !event.ctrlKey && !event.metaKey) return true;
  const modifier = options.selectionModifier?.();
  return (!event.metaKey || selectionUsesMeta(modifier)) && addsToSelection(modifier, event, LOCAL_SELECTION_MODIFIERS.radialMenu)
    && options.allowSelectionModifiers?.() === true;
}

function menuPlacement(point: ScreenPoint, bounds: ScreenBounds, scale: number, allowCompact: boolean) {
  if (!Number.isFinite(scale) || scale <= 0 || bounds.width <= 0 || bounds.height <= 0) return null;
  const outerRadius = 152 * scale, cancelRadius = 32 * scale;
  const geometry = placeRadialMenu(point, bounds, outerRadius, cancelRadius);
  if (geometry !== null) return { geometry };
  return allowCompact ? { geometry: { center: point, outerRadius, cancelRadius }, compact: bounds } : null;
}

function sameBounds(left: ScreenBounds, right: ScreenBounds): boolean {
  return left.left === right.left && left.top === right.top && left.width === right.width && left.height === right.height;
}

interface RadialMenuInputHandlers {
  readonly down: (event: PointerEvent) => void;
  readonly context: (event: MouseEvent) => void;
  readonly viewDown: (event: PointerEvent) => void;
  readonly move: (event: PointerEvent) => void;
  readonly up: (event: PointerEvent) => void;
  readonly cancelled: (event: PointerEvent) => void;
  readonly key: (event: KeyboardEvent) => void;
  readonly wheel: (event: WheelEvent) => void;
  readonly cancel: () => void;
}

/** Register and release the matching DOM listeners in one place. */
function attachRadialMenuInput(surface: HTMLElement | SVGElement, view: Window, observeDrawingDown: boolean,
  handlers: RadialMenuInputHandlers, onViewportChange: () => void): () => void {
  // HTML and SVG share these typed DOM events; keep one registration contract.
  const surfaceEvents: GlobalEventHandlers = surface;
  const captureOptions = { capture: true };
  const wheelOptions = { capture: true, passive: false };
  const { down, context, viewDown, move, up, cancelled, key, wheel, cancel } = handlers;
  if (!observeDrawingDown) surfaceEvents.addEventListener('pointerdown', down, captureOptions);
  surfaceEvents.addEventListener('contextmenu', context);
  view.addEventListener('pointerdown', viewDown, captureOptions);
  view.addEventListener('pointermove', move, captureOptions);
  view.addEventListener('pointerup', up, captureOptions);
  view.addEventListener('pointercancel', cancelled, captureOptions);
  surfaceEvents.addEventListener('lostpointercapture', cancelled);
  view.addEventListener('keydown', key, captureOptions);
  view.addEventListener('wheel', wheel, wheelOptions);
  view.addEventListener('blur', cancel);
  view.addEventListener('resize', cancel);
  const stopWatching = watchViewport(view, onViewportChange);
  return () => {
    cancel();
    if (!observeDrawingDown) surfaceEvents.removeEventListener('pointerdown', down, captureOptions);
    surfaceEvents.removeEventListener('contextmenu', context);
    view.removeEventListener('pointerdown', viewDown, captureOptions);
    view.removeEventListener('pointermove', move, captureOptions);
    view.removeEventListener('pointerup', up, captureOptions);
    view.removeEventListener('pointercancel', cancelled, captureOptions);
    surfaceEvents.removeEventListener('lostpointercapture', cancelled);
    view.removeEventListener('keydown', key, captureOptions);
    view.removeEventListener('wheel', wheel, wheelOptions);
    view.removeEventListener('blur', cancel);
    stopWatching();
    view.removeEventListener('resize', cancel);
  };
}

function usableRadialBounds(rect: ScreenBounds, viewport: ScreenBounds, control?: DOMRect): ScreenBounds {
  const left = Math.max(rect.left, viewport.left), top = Math.max(rect.top, viewport.top);
  const right = Math.min(rect.left + rect.width, viewport.left + viewport.width);
  let bottom = Math.min(rect.top + rect.height, viewport.top + viewport.height);
  if (control !== undefined && control.width > 0 && control.height > 0
    && control.left < right && control.right > left && control.top < bottom && control.bottom > top) {
    bottom = Math.max(top, control.top);
  }
  return { left, top, width: right - left, height: bottom - top };
}

interface Opening {
  readonly gesture: RadialMenuGesture;
  readonly owner: object;
  readonly start: ScreenPoint;
  readonly compact?: ScreenBounds;
}

function createRadialOpening(point: ScreenPoint, pointerId: number, allowCompact: boolean,
  bounds: ScreenBounds, options: RadialMenuAttachmentOptions): Opening | null {
  const placement = menuPlacement(point, bounds, options.scale?.() ?? 1, allowCompact);
  if (placement === null) return null;
  return { gesture: beginRadialMenuGesture(point, pointerId, placement.geometry), owner: options.owner(), start: point,
    ...('compact' in placement ? { compact: placement.compact } : {}) };
}

function fitRenderedRadialGeometry(previous: RadialMenuGesture['geometry'], box: ScreenBounds, bounds: ScreenBounds) {
  const radius = previous.outerRadius;
  const extraLeft = Math.max(0, previous.center.x - radius - box.left);
  const extraTop = Math.max(0, previous.center.y - radius - box.top);
  const extraRight = Math.max(0, box.left + box.width - previous.center.x - radius);
  const extraBottom = Math.max(0, box.top + box.height - previous.center.y - radius);
  return placeRadialMenu(previous.center,
    { left: bounds.left + extraLeft, top: bounds.top + extraTop,
      width: bounds.width - extraLeft - extraRight, height: bounds.height - extraTop - extraBottom },
    radius, previous.cancelRadius);
}

/** Right drag chooses on release; a short right click leaves the menu for a subsequent left click. */
export function attachRadialMenuGesture(
  surface: HTMLElement | SVGElement, options: RadialMenuAttachmentOptions,
): { readonly cancel: () => void; readonly choose: (slot: RadialMenuSlot) => void;
  readonly fit: (bounds: ScreenBounds) => void; readonly detach: () => void } {
  const view = surface.ownerDocument.defaultView;
  if (view === null) return { cancel: () => {}, choose: () => {}, fit: () => {}, detach: () => {} };
  const surfaceBounds = (): ScreenBounds => usableRadialBounds(surface.getBoundingClientRect(),
    visibleViewportBounds(view), options.bottomControl?.()?.getBoundingClientRect());
  const observeDrawingDown = options.clickOnly === true && options.observeDrawingDown === true;
  let active: (Opening & { readonly holding: 'right' | 'left' | 'native' | null; readonly moved: boolean;
    readonly clicked?: RadialMenuSlot | null; readonly nativeTarget?: EventTarget | null }) | null = null;
  let rendered: ScreenBounds | null = null;
  let pending: Opening | null = null;

  const openingAt = (point: ScreenPoint, pointerId: number, allowCompact: boolean): Opening | null =>
    createRadialOpening(point, pointerId, allowCompact, surfaceBounds(), options);

  const showActive = (preserveFocus = false): void => {
    if (active === null) return;
    const latched = active.holding === null;
    if (active.compact !== undefined) options.show(active.gesture, latched, preserveFocus, active.compact);
    else if (preserveFocus) options.show(active.gesture, latched, true);
    else options.show(active.gesture, latched);
  };

  const cancel = (): void => {
    pending = null;
    rendered = null;
    const previous = active;
    active = null;
    if (previous === null) return;
    options.show(null);
    if (surface.hasPointerCapture(previous.gesture.pointerId)) surface.releasePointerCapture(previous.gesture.pointerId);
    if (surface.isConnected) surface.focus({ preventScroll: true });
  };
  const stop = (event: Event): void => { event.preventDefault(); event.stopImmediatePropagation(); };
  const changed = (): boolean => active !== null && (options.blocked() || options.owner() !== active.owner);
  const choose = (slot: RadialMenuSlot): void => {
    const allowed = active !== null && !changed();
    cancel();
    if (allowed) options.choose(slot);
  };
  const down = (event: PointerEvent): void => {
    const modifiedClick = options.clickOnly === true && event.button === 2 && event.buttons === 2
      && event.pointerType === 'mouse' && acceptsMenuModifiers(event, options);
    if ((!isPlainRightPointer(event) && !modifiedClick) || options.blocked()) return;
    cancel();
    const opening = openingAt({ x: event.clientX, y: event.clientY }, event.pointerId, options.clickOnly === true);
    if (opening === null) return;
    if (options.clickOnly === true) {
      pending = opening;
      return;
    }
    stop(event);
    active = { ...opening, holding: 'right', moved: false };
    surface.setPointerCapture(event.pointerId);
    surface.focus({ preventScroll: true });
    options.show(opening.gesture);
  };
  const nextDown = (event: PointerEvent): void => {
    if (pending !== null && event.pointerId === pending.gesture.pointerId) pending = null;
    if (active === null || event.pointerId !== active.gesture.pointerId) return;
    if (active.holding !== null) { cancel(); return; }
    if (event.button !== 0 || event.buttons !== 1 || !acceptsMenuModifiers(event, options)) {
      cancel(); return;
    }
    if (changed()) { cancel(); return; }
    if (options.nativeClickTarget?.(event.target)) {
      active = { ...active, holding: 'native', nativeTarget: event.target };
      return;
    }
    stop(event);
    // A deliberate click on the visible menu needs no centre-crossing gesture at a screen edge.
    const gesture = moveRadialMenuGesture({ ...active.gesture, armed: true }, event.pointerId, { x: event.clientX, y: event.clientY });
    active = { ...active, gesture, holding: 'left', moved: true,
      ...(options.clickSlot === undefined ? {} : { clicked: options.clickSlot({ x: event.clientX, y: event.clientY }) }) };
    surface.setPointerCapture(event.pointerId);
    if (active.compact === undefined) options.show(gesture);
    else showActive();
  };
  const viewDown = (event: PointerEvent): void => {
    // Cancel or handle the previous gesture before creating this click's pending state.
    nextDown(event);
    if (observeDrawingDown && event.composedPath().includes(surface)) down(event);
  };
  const move = (event: PointerEvent): void => {
    if (pending !== null && event.pointerId === pending.gesture.pointerId) {
      if (options.blocked() || options.owner() !== pending.owner || event.buttons !== 2
        || exceedsRightDragThreshold(pending.start, event)) pending = null;
      return;
    }
    if (active === null || event.pointerId !== active.gesture.pointerId) return;
    if (active.holding === 'native') {
      if (changed() || event.buttons !== 1) cancel();
      return;
    }
    stop(event);
    const expectedButtons = active.holding === 'right' ? 2 : active.holding === 'left' ? 1 : 0;
    if (changed() || event.buttons !== expectedButtons) { cancel(); return; }
    let gesture = moveRadialMenuGesture(active.gesture, event.pointerId, { x: event.clientX, y: event.clientY });
    if (active.holding !== 'right' && options.clickSlot !== undefined) {
      gesture = { ...gesture, selected: options.clickSlot({ x: event.clientX, y: event.clientY }) };
    }
    active = { ...active, gesture, moved: active.moved || exceedsRightDragThreshold(active.start, event) };
    showActive();
  };
  const up = (event: PointerEvent): void => {
    if (pending !== null && event.pointerId === pending.gesture.pointerId) {
      const click = pending;
      pending = null;
      if (!options.blocked() && options.owner() === click.owner && event.button === 2 && event.buttons === 0
        && !exceedsRightDragThreshold(click.start, event)) {
        active = { ...click, holding: null, moved: false };
        showActive();
      }
      // Do not consume the release: the camera still owns pointer capture.
      return;
    }
    if (active === null || event.pointerId !== active.gesture.pointerId) return;
    if (active.holding === 'native') {
      if (changed() || event.button !== 0 || event.buttons !== 0 || event.target !== active.nativeTarget) cancel();
      else active = { ...active, holding: null };
      return;
    }
    stop(event);
    if (active.holding === null) return;
    if (!changed() && active.holding === 'right' && !active.moved && event.button === 2 && event.buttons === 0
      && !exceedsRightDragThreshold(active.start, event)) {
      // Keep the visible menu after a click, but release native pointer ownership.
      active = { ...active, holding: null };
      if (surface.hasPointerCapture(event.pointerId)) surface.releasePointerCapture(event.pointerId);
      showActive();
      return;
    }
    const invalid = changed() || event.button !== (active.holding === 'right' ? 2 : 0) || event.buttons !== 0;
    const released = active.holding === 'left' ? options.clickSlot?.({ x: event.clientX, y: event.clientY }) : undefined;
    const slot = released !== undefined ? !invalid && released === active.clicked ? released : null
      : finishRadialMenuGesture(active.gesture, event.pointerId,
        { x: event.clientX, y: event.clientY }, invalid);
    cancel();
    if (slot !== null) options.choose(slot);
  };
  const cancelled = (event: PointerEvent): void => {
    if (event.pointerId === pending?.gesture.pointerId) pending = null;
    if (event.pointerId === active?.gesture.pointerId && (event.type !== 'lostpointercapture' || active.holding !== null)) cancel();
  };
  const key = (event: KeyboardEvent): void => {
    if ((event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) && event.target === surface
      && !event.ctrlKey && !event.metaKey && !event.altKey && !event.isComposing && !event.repeat && !options.blocked()) {
      cancel();
      const bounds = surfaceBounds();
      const centre = { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 };
      const opening = openingAt(centre, -1, true);
      if (opening === null) return;
      stop(event);
      active = { ...opening, holding: null, moved: false };
      showActive();
      return;
    }
    pending = null;
    if (active === null) return;
    // The opened menu retains ordinary keyboard navigation and activation.
    if (event.key === 'Escape') stop(event);
    else if (active.holding === null && event.target instanceof Element && event.target.closest('.pcad-radial-menu') !== null) return;
    cancel();
  };
  const wheel = (event: WheelEvent): void => {
    pending = null;
    if (active?.compact !== undefined && options.nativeClickTarget?.(event.target)) return;
    if (active !== null) stop(event);
  };
  const context = (event: MouseEvent): void => {
    if (acceptsMenuModifiers(event, options) && !options.blocked()) event.preventDefault();
  };
  // The translated hint can be taller than the initial allowance. Move both visible geometry
  // and gesture sectors together, using the rendered menu and the actual owning surface.
  const fit = (box: ScreenBounds): void => {
    if (active === null) return;
    rendered = box;
    const bounds = surfaceBounds();
    if (bounds.width <= 0 || bounds.height <= 0) { cancel(); return; }
    if (active.compact !== undefined) {
      if (!sameBounds(active.compact, bounds)) {
        active = { ...active, compact: bounds };
        showActive(true);
      }
      return;
    }
    const previous = active.gesture.geometry;
    const geometry = fitRenderedRadialGeometry(previous, box, bounds);
    if (geometry === null) {
      if (active.holding !== null) { cancel(); return; }
      active = { ...active, compact: bounds, gesture: { ...active.gesture, selected: null } };
      showActive(true);
      return;
    }
    if (belowMagnitude(geometry.center.x - previous.center.x, 0.5) && belowMagnitude(geometry.center.y - previous.center.y, 0.5)) return;
    active = { ...active, gesture: { ...active.gesture, geometry, selected: null } };
    showActive(true);
  };

  const detach = attachRadialMenuInput(surface, view, observeDrawingDown,
    { down, context, viewDown, move, up, cancelled, key, wheel, cancel },
    () => { if (rendered !== null) fit(rendered); });
  return { cancel, choose, fit, detach };
}
