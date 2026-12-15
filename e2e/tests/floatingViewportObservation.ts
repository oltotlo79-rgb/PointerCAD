import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { test as base, type TestInfo } from '@playwright/test';

function emitCiAttachment(info: TestInfo, record: { name: string; project: string; testId: string;
  spec: string; path: string; sha256: string }, raw: string): void {
  if (process.env.GITHUB_ACTIONS !== 'true' || process.env.CI !== 'true') return;
  const bytes = Buffer.from(raw, 'utf8');
  const encoded = gzipSync(bytes).toString('base64');
  const chunkSize = 3072;
  const chunks = Math.ceil(encoded.length / chunkSize);
  if (bytes.length > 1048576 || chunks > 384) throw new Error('X11 CI attachment exceeds the evidence transport bound');
  const id = createHash('sha256').update(record.path + '\0' + record.sha256, 'utf8').digest('hex');
  const title = info.titlePath.slice(1).join(' › ');
  const tags = info.tags.filter(tag => !title.includes(tag) && !info.config.tags.includes(tag));
  const caseTitle = tags.length ? title + ' ' + tags.join(' ') : title;
  console.log('[pcad-x11-ci-file] ' + JSON.stringify({ ...record, id, bytes: bytes.length,
    chunks, line: info.line, column: info.column, title: caseTitle, retry: info.retry }));
  for (let index = 0; index < chunks; index += 1) {
    const data = encoded.slice(index * chunkSize, (index + 1) * chunkSize);
    console.log('[pcad-x11-ci-part] ' + JSON.stringify({ id, index, data }));
  }
}

export async function attachFloatingViewport(info: TestInfo, name: string, data: object): Promise<void> {
  const raw = JSON.stringify(data);
  const path = info.outputPath(`${name}-${info.attachments.length}.json`);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, raw, { encoding: 'utf8', flag: 'wx' });
  await info.attach(name, { path, contentType: 'application/json' });
  const spec = info.file.replaceAll('\\', '/').split('/e2e/tests/').at(-1);
  if (spec === undefined) throw new Error('The current Playwright specification is missing');
  const hash = createHash('sha256').update(raw, 'utf8').digest('hex');
  const record = { name, project: info.project.name, testId: info.testId,
    spec: 'e2e/tests/' + spec, path: path.replaceAll('\\', '/'), sha256: hash };
  console.log('[pcad-x11-attachment] ' + JSON.stringify(record));
  emitCiAttachment(info, record, raw);
}


// Restored only in the already registered browser tests. The application is unaware of the recorder.
const surfaces = [
  ['catalog-family', '.pcad-popover--catalog-family'],
  ['placement-angle', '.pcad-popover--placement-angle'],
  ['tree-menu', '.pcad-tree__menu'],
  ['tool-menu', '.pcad-menu__panel'],
  ['placement-or-input', '.pcad-popover'],
  ['native-dialog', 'dialog[open]'],
  ['drawing-floating-input', '.pcad-drawing-input'],
  ['keyboard-hint', '.pcad-keyboard-control-hint'],
  ['expression-suggestions', '.pcad-field__suggestions'],
  ['command-suggestions', '.pcad-commandline__suggestions'],
  ['radial-menu', '.pcad-radial-menu'],
  ['tutorial', '.pcad-tutorial'],
  ['coach-note', '.pcad-coach-note'],
  ['cam-handoff', '.pcad-cam-handoff'],
  ['assembly-interference-or-check', '.pcad-interference'],
  ['assembly-motion', '.pcad-assembly-motion'],
  ['empty-state', '.pcad-viewport__empty-state'],
  ['working-notice', '.pcad-viewport__overlay .pcad-card:has(.pcad-spinner)'],
  ['drawing-notice', '.pcad-drawing-notices:not(:empty)'],
] as const;

function observeFloatingViewport(classes: typeof surfaces): void {
  const selectors = classes.map(([, selector]) => selector).join(', ');
  const records = new Map<string, unknown>();
  interface Opener {
    readonly event: string;
    readonly command: string;
    readonly row: string | null;
    readonly control: string | null;
  }
  interface MeasuredRect { left: number; top: number; right: number; bottom: number }
  const owners = new WeakMap<Element, Opener | null>();
  const frameSamples = new WeakMap<Element, string>();
  let owner: Opener | null = null;
  let pending = false, overflow = false;

  function rect(element: Element) {
    const box = element.getBoundingClientRect();
    return { left: box.left, top: box.top, right: box.right, bottom: box.bottom };
  }

  function identity(element: Element): string {
    return element.getAttribute('data-command-id') ?? element.getAttribute('aria-label')
      ?? element.getAttribute('title') ?? (element.id || element.tagName.toLowerCase());
  }

  function visible(element: Element): boolean {
    const area = element.getBoundingClientRect();
    return area.width > 0 && area.height > 0 && getComputedStyle(element).visibility === 'visible'
      && element.closest('[hidden], [aria-hidden="true"]') === null;
  }

  function label(surface: Element): string {
    const by = surface.getAttribute('aria-labelledby');
    return surface.getAttribute('aria-label')
      ?? (by === null ? null : document.getElementById(by)?.textContent?.trim())
      ?? surface.querySelector('h2,h3,.pcad-popover__title,.pcad-window-title')?.textContent?.trim()
      ?? surface.getAttribute('data-testid') ?? surface.className.toString();
  }

  function lastText(surface: Element): { text: string; box: MeasuredRect; element: Element } | null {
    const walk = document.createTreeWalker(surface, NodeFilter.SHOW_TEXT);
    let result: { text: string; box: MeasuredRect; element: Element } | null = null;
    for (let node = walk.nextNode(); node !== null; node = walk.nextNode()) {
      const text = node.textContent?.trim();
      if (!text || node.parentElement === null || !visible(node.parentElement)) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const boxes = range.getClientRects(), bounds = boxes[boxes.length - 1];
      if (bounds === undefined || bounds.width === 0 || bounds.height === 0) continue;
      result = { text, element: node.parentElement,
        box: { left: bounds.left, top: bounds.top, right: bounds.right, bottom: bounds.bottom } };
    }
    return result;
  }

  function inside(item: ReturnType<typeof rect>, boundary: ReturnType<typeof rect>): boolean {
    return item.left >= boundary.left - 1 && item.top >= boundary.top - 1
      && item.right <= boundary.right + 1 && item.bottom <= boundary.bottom + 1;
  }

  function immediateClips(element: Element, panel: Element, viewport: MeasuredRect): MeasuredRect {
    const visibleBounds = { ...viewport };
    for (let node: Element | null = element; node !== null && panel.contains(node); node = node.parentElement) {
      const style = getComputedStyle(node);
      const bounds = node.getBoundingClientRect();
      if (/(?:auto|scroll|hidden|clip|overlay)/u.test(style.overflowX)) {
        visibleBounds.left = Math.max(visibleBounds.left, bounds.left + node.clientLeft);
        visibleBounds.right = Math.min(visibleBounds.right, bounds.left + node.clientLeft + node.clientWidth);
      }
      if (/(?:auto|scroll|hidden|clip|overlay)/u.test(style.overflowY)) {
        visibleBounds.top = Math.max(visibleBounds.top, bounds.top + node.clientTop);
        visibleBounds.bottom = Math.min(visibleBounds.bottom, bounds.top + node.clientTop + node.clientHeight);
      }
    }
    return visibleBounds;
  }

  function capture(surface: Element) {
    const kind = classes.find(([, selector]) => surface.matches(selector))?.[0];
    const mode = document.querySelector('.pcad-shell')?.getAttribute('data-document-kind');
    const view = visualViewport, startX = view?.offsetLeft ?? 0, startY = view?.offsetTop ?? 0;
    const viewport = { left: startX, top: startY, right: startX + (view?.width ?? document.documentElement.clientWidth),
      bottom: startY + (view?.height ?? document.documentElement.clientHeight) };
    const name = label(surface), box = rect(surface), terminal = lastText(surface);
    const active = document.activeElement;
    const focus = active === null ? null : { element: identity(active), inside: surface.contains(active) };
    const endControl = Array.from(surface.querySelectorAll('button,select,textarea,a[href],input,[role="option"]'))
      .filter(visible).at(-1);
    const start = owners.get(surface);
    const last = terminal === null ? null : { text: terminal.text, box: terminal.box,
      clip: immediateClips(terminal.element, surface, viewport) };
    return { kind, mode, name, opener: start?.command ?? '', operation: start?.event, row: start?.row, control: start?.control,
      box, viewport, terminal: last, focus, insideViewport: inside(box, viewport),
      terminalVisible: last !== null && inside(last.box, box) && inside(last.box, last.clip),
      endControl: endControl === undefined ? null : { identity: identity(endControl), box: rect(endControl),
        visible: inside(rect(endControl), box) && inside(rect(endControl), immediateClips(endControl, surface, viewport)) },
      scroll: { left: surface.scrollLeft, top: surface.scrollTop, clientWidth: surface.clientWidth,
        clientHeight: surface.clientHeight, width: surface.scrollWidth, height: surface.scrollHeight },
      uiScale: getComputedStyle(surface).getPropertyValue('--pcad-scale').trim(), ratio: devicePixelRatio,
      visualScale: view?.scale ?? 1 };
  }

  function record(): void {
    pending = false;
    const fresh: unknown[] = [];
    let anotherFrame = false;
    for (const surface of Array.from(document.querySelectorAll(selectors))) {
      if (!visible(surface)) {
        owners.delete(surface);
        frameSamples.delete(surface);
        continue;
      }
      if (!owners.has(surface)) owners.set(surface, owner);
      const observed = capture(surface);
      const key = JSON.stringify(observed);
      if (frameSamples.get(surface) !== key) {
        frameSamples.set(surface, key);
        anotherFrame = true;
        continue;
      }
      if (records.has(key)) continue;
      if (records.size >= 1000) { overflow = true; break; }
      const stable = { ...observed, stable: true };
      records.set(key, stable);
      fresh.push(stable);
    }
    const publish: unknown = Reflect.get(window, 'pcadPublishFloatingViewportObservations');
    if ((fresh.length > 0 || overflow) && typeof publish === 'function') {
      const pendingPublication: unknown = Reflect.apply(publish, window, [fresh, overflow]);
      if (pendingPublication instanceof Promise) void pendingPublication.catch(() => {});
    }
    if (anotherFrame && !overflow) schedule();
  }

  function schedule(): void {
    if (pending) return;
    pending = true;
    requestAnimationFrame(record);
  }

  function input(event: Event): void {
    const target = event.target;
    if (target instanceof Element) {
      const nearest = target.closest('button,[role="button"],summary,input,select,textarea') ?? target;
      const contextRow = target.closest('.pcad-tree__row');
      const control = nearest.matches('.pcad-tree__more') ? 'tree-more' : nearest.matches('.pcad-tree__select') ? 'tree-select' : null;
      const action = event instanceof KeyboardEvent ? event.key : event.type;
      owner = { event: action, command: identity(nearest), row: contextRow?.getAttribute('data-name-search-key') ?? null, control };
    }
    schedule();
  }

  const observer = new MutationObserver(changes => {
    if (changes.some(change => {
      const node = change.target;
      if (node instanceof Element && node.closest(selectors) !== null) return true;
      if (node.parentElement?.closest(selectors)) return true;
      return Array.from(change.addedNodes).some(added => added instanceof Element
        && (added.matches(selectors) || added.querySelector(selectors) !== null));
    })) schedule();
  });
  observer.observe(document, { subtree: true, childList: true, attributes: true, characterData: true,
    attributeFilter: ['open', 'class', 'style', 'hidden', 'aria-expanded', 'aria-hidden'] });
  document.addEventListener('pointerdown', input, true);
  document.addEventListener('contextmenu', input, true);
  document.addEventListener('keydown', input, true);
  document.addEventListener('focusin', schedule, true);
  document.addEventListener('scroll', schedule, { capture: true, passive: true });
  window.addEventListener('resize', schedule);
  visualViewport?.addEventListener('resize', schedule);
  visualViewport?.addEventListener('scroll', schedule);
  Object.defineProperty(window, 'pcadReadFloatingViewportObservations', {
    value: () => ({ version: 1, overflow, records: Array.from(records.values()) }),
  });
  schedule();
}

export const test = base.extend({
  page: async ({ page }, use, info) => {
    const acrossNavigation = new Map<string, unknown>();
    let incomplete = false;
    await page.exposeFunction('pcadPublishFloatingViewportObservations', (fresh: unknown[], overflow: boolean) => {
      if (overflow) incomplete = true;
      for (const observation of fresh) {
        if (acrossNavigation.size >= 2000) { incomplete = true; break; }
        acrossNavigation.set(JSON.stringify(observation), observation);
      }
    });
    await page.addInitScript(observeFloatingViewport, surfaces);
    await use(page);
    const lastDocument: unknown = page.isClosed() ? null : await page.evaluate(() => {
      const read: unknown = Reflect.get(window, 'pcadReadFloatingViewportObservations');
      return typeof read === 'function' ? Reflect.apply(read, window, []) : null;
    });
    await attachFloatingViewport(info, 'x11-observed-floating-surfaces',
      { project: info.project.name, test: info.title, incomplete, lastDocument,
        records: Array.from(acrossNavigation.values()) });
  },
});
