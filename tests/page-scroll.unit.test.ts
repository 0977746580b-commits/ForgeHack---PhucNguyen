import test from 'node:test';
import assert from 'node:assert/strict';
import { scrollPage } from '../src/content/pageScroller';
import { buildPersistentScrollChoices } from '../src/content/overlayViewModel';

type FakeElementOptions = {
  parentElement?: FakeElement | null;
  scrollHeight?: number;
  clientHeight?: number;
  scrollTop?: number;
  overflowY?: string;
};

class FakeElement {
  parentElement: FakeElement | null;
  scrollHeight: number;
  clientHeight: number;
  scrollTop: number;
  overflowY: string;

  constructor(options: FakeElementOptions = {}) {
    this.parentElement = options.parentElement ?? null;
    this.scrollHeight = options.scrollHeight ?? 0;
    this.clientHeight = options.clientHeight ?? 0;
    this.scrollTop = options.scrollTop ?? 0;
    this.overflowY = options.overflowY ?? 'visible';
  }

  closest(): null {
    return null;
  }
}

function installFakePage(options: {
  activeElement: FakeElement | null;
  scrollingElement: FakeElement;
  documentElement: FakeElement;
  body: FakeElement;
}): () => void {
  const previousWindow = (globalThis as Record<string, unknown>).window;
  const previousDocument = (globalThis as Record<string, unknown>).document;
  const previousHTMLElement = (globalThis as Record<string, unknown>).HTMLElement;

  (globalThis as Record<string, unknown>).HTMLElement = FakeElement;
  (globalThis as Record<string, unknown>).window = {
    innerHeight: 800,
    innerWidth: 1200,
    getComputedStyle: (element: FakeElement) => ({ overflowY: element.overflowY }),
  };
  (globalThis as Record<string, unknown>).document = {
    activeElement: options.activeElement,
    body: options.body,
    documentElement: options.documentElement,
    scrollingElement: options.scrollingElement,
    elementFromPoint: () => options.activeElement,
  };

  return () => {
    (globalThis as Record<string, unknown>).window = previousWindow;
    (globalThis as Record<string, unknown>).document = previousDocument;
    (globalThis as Record<string, unknown>).HTMLElement = previousHTMLElement;
  };
}

test('scrollPage moves the document and supports top/bottom', () => {
  const body = new FakeElement();
  const documentElement = new FakeElement({ scrollHeight: 2800, clientHeight: 800 });
  const restore = installFakePage({
    activeElement: null,
    body,
    documentElement,
    scrollingElement: documentElement,
  });

  try {
    assert.equal(scrollPage('down').amount, 520);
    assert.equal(documentElement.scrollTop, 520);
    assert.equal(scrollPage('bottom').handled, true);
    assert.equal(documentElement.scrollTop, 2000);
    assert.equal(scrollPage('top').handled, true);
    assert.equal(documentElement.scrollTop, 0);
  } finally {
    restore();
  }
});

test('scrollPage prefers the active nested scroll container', () => {
  const body = new FakeElement();
  const documentElement = new FakeElement({ scrollHeight: 2800, clientHeight: 800 });
  const panel = new FakeElement({
    parentElement: body,
    scrollHeight: 1400,
    clientHeight: 400,
    overflowY: 'auto',
  });
  const child = new FakeElement({ parentElement: panel });
  const restore = installFakePage({
    activeElement: child,
    body,
    documentElement,
    scrollingElement: documentElement,
  });

  try {
    const down = scrollPage('down');
    assert.equal(down.target, 'container');
    assert.equal(panel.scrollTop, 520);
    assert.equal(documentElement.scrollTop, 0);

    assert.equal(scrollPage('bottom').handled, true);
    assert.equal(panel.scrollTop, 1000);
    assert.equal(scrollPage('top').handled, true);
    assert.equal(panel.scrollTop, 0);
  } finally {
    restore();
  }
});

test('persistent scroll controls are available as gesture-selectable overlay cards', () => {
  const choices = buildPersistentScrollChoices('en');
  assert.deepEqual(
    choices.map((choice) => choice.id),
    [
      'persistent-scroll-up',
      'persistent-scroll-down',
      'persistent-scroll-top',
      'persistent-scroll-bottom',
    ]
  );
  assert.deepEqual(
    choices.map((choice) => choice.payload),
    [
      { kind: 'scroll', direction: 'up' },
      { kind: 'scroll', direction: 'down' },
      { kind: 'scroll', direction: 'top' },
      { kind: 'scroll', direction: 'bottom' },
    ]
  );
});
