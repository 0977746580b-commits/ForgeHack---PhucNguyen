export type PageScrollDirection = 'up' | 'down' | 'top' | 'bottom';

export type PageScrollTarget = 'document' | 'container';

export interface PageScrollResult {
  handled: boolean;
  target: PageScrollTarget;
  direction: PageScrollDirection;
  amount: number;
}

const OVERLAY_HOST_ID = 'nudge-companion-host';
const SCROLL_STEP_RATIO = 0.65;

function isOverlayElement(element: Element | null): boolean {
  return Boolean(element?.closest(`#${OVERLAY_HOST_ID}`));
}

function canScrollElement(element: HTMLElement, direction: PageScrollDirection): boolean {
  if (element.scrollHeight <= element.clientHeight + 1) return false;
  if (direction === 'top') return element.scrollTop > 0;
  if (direction === 'bottom') {
    return element.scrollTop + element.clientHeight < element.scrollHeight - 1;
  }
  if (direction === 'up') return element.scrollTop > 0;
  return element.scrollTop + element.clientHeight < element.scrollHeight - 1;
}

function isScrollableContainer(element: HTMLElement, direction: PageScrollDirection): boolean {
  if (isOverlayElement(element)) return false;
  const style = window.getComputedStyle(element);
  if (!/(auto|scroll|overlay)/i.test(style.overflowY)) return false;
  return canScrollElement(element, direction);
}

function findScrollableAncestor(
  start: Element | null,
  direction: PageScrollDirection
): HTMLElement | null {
  let current: Element | null = start;
  while (current && current !== document.body && current !== document.documentElement) {
    if (current instanceof HTMLElement && isScrollableContainer(current, direction)) {
      return current;
    }
    current = current.parentElement;
  }
  return null;
}

function getViewportScrollStart(): Element | null {
  if (typeof document.elementFromPoint !== 'function') return null;
  const x = Math.max(0, Math.min(window.innerWidth - 1, Math.round(window.innerWidth / 2)));
  const y = Math.max(0, Math.min(window.innerHeight - 1, Math.round(window.innerHeight / 2)));
  const element = document.elementFromPoint(x, y);
  return isOverlayElement(element) ? null : element;
}

function getDocumentScrollElement(): HTMLElement | null {
  const scrolling = document.scrollingElement;
  return scrolling instanceof HTMLElement ? scrolling : document.documentElement;
}

function getDocumentScrollTop(): number {
  const scrolling = getDocumentScrollElement();
  return scrolling?.scrollTop ?? window.scrollY;
}

function getDocumentMaxScroll(): number {
  const scrolling = getDocumentScrollElement();
  if (!scrolling) return Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
  return Math.max(0, scrolling.scrollHeight - scrolling.clientHeight);
}

function applyScroll(
  element: HTMLElement,
  direction: PageScrollDirection,
  step: number
): number {
  const before = element.scrollTop;
  const max = Math.max(0, element.scrollHeight - element.clientHeight);
  const target =
    direction === 'top'
      ? 0
      : direction === 'bottom'
        ? max
        : Math.max(0, Math.min(max, before + (direction === 'down' ? step : -step)));
  element.scrollTop = target;
  return Math.abs(element.scrollTop - before);
}

/**
 * Scroll the page or the nearest usable nested scroll container without changing
 * Nudge's focused card, active goal, or current workspace.
 */
export function scrollPage(direction: PageScrollDirection): PageScrollResult {
  const step = Math.max(1, Math.round(window.innerHeight * SCROLL_STEP_RATIO));
  const start = document.activeElement && !isOverlayElement(document.activeElement)
    ? document.activeElement
    : getViewportScrollStart();
  const nested = findScrollableAncestor(start, direction);

  if (nested) {
    const amount = applyScroll(nested, direction, step);
    return { handled: amount > 0, target: 'container', direction, amount };
  }

  const documentElement = getDocumentScrollElement();
  if (!documentElement) {
    return { handled: false, target: 'document', direction, amount: 0 };
  }

  const before = getDocumentScrollTop();
  const max = getDocumentMaxScroll();
  const target =
    direction === 'top'
      ? 0
      : direction === 'bottom'
        ? max
        : Math.max(0, Math.min(max, before + (direction === 'down' ? step : -step)));
  documentElement.scrollTop = target;
  const amount = Math.abs(getDocumentScrollTop() - before);
  return { handled: amount > 0, target: 'document', direction, amount };
}
