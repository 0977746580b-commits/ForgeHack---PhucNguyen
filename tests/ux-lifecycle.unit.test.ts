import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { SignalTriggerDetector } from '../src/shared/filters';
import { ClusterKeyboardState } from '../src/content/clusterKeyboard';
import { OverlayUI, type OverlayRenderState } from '../src/content/overlayUI';
import {
  buildBrowseGroupChoices,
  buildHomeChoices,
  buildPowerMenuChoices,
  buildUtilitiesChoices,
} from '../src/content/overlayViewModel';
import { TabCompanionSyncCoordinator } from '../src/background/tabSync';
import { BrowserConfirmationStore } from '../src/background/intentAuthorization';
import { handleBackgroundMessage } from '../src/background/serviceWorker';
import { routeUserIntent } from '../src/shared/intentRouter';
import {
  loadCameraConsentGranted,
  loadOnboardingState,
  loadVoiceSettings,
  saveCameraConsentGranted,
  saveVoiceSettings,
} from '../src/shared/storage';
import { evaluateVoiceGestureConflict } from '../src/shared/voiceParser';
import type {
  ActionGroup,
  AdaptiveActionItem,
  DomSnapshot,
  GestureFeedbackSnapshot,
} from '../src/shared/types';

function makeActionItem(
  idx: number,
  overrides: Partial<AdaptiveActionItem> = {}
): AdaptiveActionItem {
  return {
    nudgeId: `nudge-${idx}`,
    label: `Action ${idx}`,
    category: 'primary',
    kind: 'button',
    score: 50,
    isRisky: false,
    ...overrides,
  };
}

function makeFakeDomEnvironment() {
  class FakeElement {
    tagName: string;
    id = '';
    className = '';
    type = '';
    textContent: string | null = '';
    style: Record<string, string> = {};
    dataset: Record<string, string> = {};
    attributes = new Map<string, string>();
    children: FakeElement[] = [];
    parentNode: FakeElement | null = null;
    shadowRoot: FakeElement | null = null;
    onclick: (() => void) | null = null;
    classList = {
      add: (...tokens: string[]) => {
        const set = new Set(this.className.split(/\s+/).filter(Boolean));
        tokens.forEach((t) => t && set.add(t));
        this.className = Array.from(set).join(' ');
      },
      remove: (...tokens: string[]) => {
        const removeSet = new Set(tokens);
        this.className = this.className
          .split(/\s+/)
          .filter((t) => t && !removeSet.has(t))
          .join(' ');
      },
      toggle: (token: string, force?: boolean) => {
        const has = this.classList.contains(token);
        const next = force ?? !has;
        if (next) this.classList.add(token);
        else this.classList.remove(token);
        return next;
      },
      contains: (token: string) => this.className.split(/\s+/).includes(token),
    };

    constructor(tagName: string) {
      this.tagName = tagName.toUpperCase();
    }

    scrollIntoView(): void {}

    setAttribute(k: string, v: string): void {
      this.attributes.set(k, v);
      if (k === 'id') this.id = v;
      if (k === 'class') this.className = v;
    }

    getAttribute(k: string): string | null {
      return this.attributes.get(k) ?? null;
    }

    get parentElement(): FakeElement | null {
      return this.parentNode;
    }

    append(...nodes: Array<FakeElement | string>): void {
      for (const n of nodes) {
        if (typeof n === 'string') {
          this.textContent = `${this.textContent ?? ''}${n}`;
        } else {
          this.appendChild(n);
        }
      }
    }

    appendChild(node: FakeElement): FakeElement {
      if (node.parentNode) node.parentNode.removeChild(node);
      node.parentNode = this;
      this.children.push(node);
      return node;
    }

    after(...nodes: Array<FakeElement | string>): void {
      if (!this.parentNode) return;
      const parent = this.parentNode;
      const idx = parent.children.indexOf(this);
      if (idx < 0) return;
      const inserted: FakeElement[] = [];
      for (const n of nodes) {
        if (typeof n !== 'string') {
          if (n.parentNode) n.parentNode.removeChild(n);
          n.parentNode = parent;
          inserted.push(n);
        }
      }
      parent.children.splice(idx + 1, 0, ...inserted);
    }

    insertBefore(newNode: FakeElement, refNode: FakeElement | null): FakeElement {
      if (!refNode) return this.appendChild(newNode);
      const idx = this.children.indexOf(refNode);
      if (idx < 0) return this.appendChild(newNode);
      if (newNode.parentNode) newNode.parentNode.removeChild(newNode);
      newNode.parentNode = this;
      this.children.splice(idx, 0, newNode);
      return newNode;
    }

    removeChild(node: FakeElement): void {
      const idx = this.children.indexOf(node);
      if (idx >= 0) {
        this.children.splice(idx, 1);
        node.parentNode = null;
      }
    }

    replaceWith(...nodes: Array<FakeElement | string>): void {
      if (!this.parentNode) return;
      const parent = this.parentNode;
      const idx = parent.children.indexOf(this);
      if (idx < 0) return;
      const inserted: FakeElement[] = [];
      for (const n of nodes) {
        if (typeof n !== 'string') {
          if (n.parentNode) n.parentNode.removeChild(n);
          n.parentNode = parent;
          inserted.push(n);
        }
      }
      parent.children.splice(idx, 1, ...inserted);
      this.parentNode = null;
    }

    insertAdjacentElement(position: 'beforebegin' | 'afterend', el: FakeElement): FakeElement | null {
      if (!this.parentNode) return null;
      const parent = this.parentNode;
      const idx = parent.children.indexOf(this);
      if (idx < 0) return null;
      if (el.parentNode) el.parentNode.removeChild(el);
      el.parentNode = parent;
      parent.children.splice(position === 'beforebegin' ? idx : idx + 1, 0, el);
      return el;
    }

    remove(): void {
      this.parentNode?.removeChild(this);
    }

    attachShadow(_opts: { mode: 'open' | 'closed' }): FakeElement {
      const root = new FakeElement('shadow-root');
      this.shadowRoot = root;
      return root;
    }

    get innerHTML(): string {
      return '';
    }

    set innerHTML(val: string) {
      if (val === '') this.children = [];
      this.textContent = '';
    }

    getElementById(id: string): FakeElement | null {
      return this.querySelector(`#${id}`);
    }

    contains(target: FakeElement | null): boolean {
      if (!target) return false;
      if (target === this) return true;
      return this.children.some((c) => c.contains(target));
    }

    querySelector(sel: string): FakeElement | null {
      if (sel.startsWith('.')) {
        const classes = sel.slice(1).split('.').filter(Boolean);
        let found: FakeElement | null = null;
        const visit = (node: FakeElement) => {
          if (found) return;
          const nodeClasses = node.className.split(/\s+/).filter(Boolean);
          if (classes.every((cls) => nodeClasses.includes(cls))) {
            found = node;
            return;
          }
          for (const c of node.children) visit(c);
        };
        visit(this);
        return found;
      }
      if (sel.startsWith('#')) {
        const targetId = sel.slice(1);
        let found: FakeElement | null = null;
        const visit = (node: FakeElement) => {
          if (found) return;
          if (node.id === targetId) {
            found = node;
            return;
          }
          for (const c of node.children) visit(c);
        };
        visit(this);
        return found;
      }
      return null;
    }

    querySelectorAll(sel: string): FakeElement[] {
      if (sel.startsWith('.')) {
        return this.querySelectorAllByClass(sel.slice(1));
      }
      return [];
    }

    querySelectorAllByClass(cls: string): FakeElement[] {
      const out: FakeElement[] = [];
      const visit = (node: FakeElement) => {
        if (node.className.split(/\s+/).includes(cls)) out.push(node);
        for (const c of node.children) visit(c);
      };
      visit(this);
      return out;
    }

    collectText(): string {
      const parts: string[] = [];
      if (this.textContent) parts.push(this.textContent);
      for (const c of this.children) {
        const t = c.collectText();
        if (t) parts.push(t);
      }
      return parts.join(' ').replace(/\s+/g, ' ').trim();
    }
  }

  const body = new FakeElement('body');
  const fakeDoc = {
    body,
    createElement: (tag: string) => new FakeElement(tag),
    querySelectorAll: (sel: string): FakeElement[] => {
      const id = sel.startsWith('#') ? sel.slice(1) : sel;
      const hits: FakeElement[] = [];
      const visit = (node: FakeElement) => {
        if (node.id === id) hits.push(node);
        for (const c of node.children) visit(c);
      };
      visit(body);
      return hits;
    },
  };

  return { FakeElement, body, fakeDoc };
}

test('Gesture Feedback Telemetry: SignalTriggerDetector emits ready, arming, cancelled, holding_short/long, triggered, and release_to_rearm', () => {
  const detector = new SignalTriggerDetector();
  assert.equal(detector.getTelemetry().phase, 'ready');

  // 1. Sub-sustain twitch -> arming then cancelled
  detector.update(0.8, 0.4, 200, 700, 1400, 0, 1000);
  assert.equal(detector.getTelemetry().phase, 'arming');
  detector.update(0.8, 0.4, 200, 700, 1400, 0, 1100);
  const tArm = detector.getTelemetry();
  assert.equal(tArm.phase, 'arming');
  assert.ok(tArm.progress > 0 && tArm.progress < 1);
  detector.update(0.1, 0.4, 200, 700, 1400, 0, 1150);
  assert.equal(detector.getTelemetry().phase, 'cancelled');

  // 2. Sustained hold past 200ms then release before 1400ms -> holding_long -> triggered(short) -> ready
  detector.update(0.8, 0.4, 200, 700, 1400, 0, 2000);
  detector.update(0.8, 0.4, 200, 700, 1400, 0, 2300);
  const tHold = detector.getTelemetry();
  assert.equal(tHold.phase, 'holding_long');
  assert.equal(tHold.shortReady, true);
  assert.equal(tHold.targetMs, 1400);

  const shortEv = detector.update(0.05, 0.4, 200, 700, 1400, 0, 2400);
  assert.equal(shortEv.fired, true);
  assert.equal(detector.getTelemetry().phase, 'triggered');
  assert.equal(detector.getTelemetry().triggeredKind, 'short');

  // 3. Single-threshold short hold (holdMs = MAX_SAFE_INTEGER) -> holding_short
  detector.update(0.8, 0.4, 300, 700, Number.MAX_SAFE_INTEGER, 0, 3500);
  detector.update(0.8, 0.4, 300, 700, Number.MAX_SAFE_INTEGER, 0, 3850);
  assert.equal(detector.getTelemetry().phase, 'holding_short');
  detector.update(0.05, 0.4, 300, 700, Number.MAX_SAFE_INTEGER, 0, 3950);
  assert.equal(detector.getTelemetry().phase, 'triggered');

  // 4. Long hold >= 1400ms -> triggered(long) -> release_to_rearm while held -> ready on neutral release
  detector.update(0.8, 0.4, 200, 700, 1400, 0, 5000);
  const longEv = detector.update(0.8, 0.4, 200, 700, 1400, 0, 6450);
  assert.equal(longEv.heldLong, true);
  assert.equal(detector.getTelemetry().phase, 'triggered');
  assert.equal(detector.getTelemetry().triggeredKind, 'long');

  detector.update(0.8, 0.4, 200, 700, 1400, 0, 6550);
  assert.equal(detector.getTelemetry().phase, 'release_to_rearm');

  detector.update(0.05, 0.4, 200, 700, 1400, 0, 6650);
  assert.equal(detector.getTelemetry().phase, 'ready');

  // 5. Tracking recovery neutral gate puts detector in release_to_rearm until signal releases
  detector.waitForNeutral();
  assert.equal(detector.getTelemetry().phase, 'release_to_rearm');
  detector.update(0.7, 0.4, 200, 700, 1400, 0, 7000);
  assert.equal(detector.getTelemetry().phase, 'release_to_rearm');
  detector.update(0.05, 0.4, 200, 700, 1400, 0, 7100);
  assert.equal(detector.getTelemetry().phase, 'ready');
});

test('OverlayUI Gesture Meter: anchors directly near focused card and sleep pill, and updates in-place at 15Hz', () => {
  const prevDoc = (globalThis as { document?: unknown }).document;
  const { FakeElement, fakeDoc } = makeFakeDomEnvironment();
  (globalThis as { document?: unknown }).document = fakeDoc;

  try {
    const ui = new OverlayUI(
      () => {},
      () => {},
      () => {}
    );
    const choices = buildHomeChoices({
      priorityItems: [makeActionItem(1, { label: 'Search products' })],
      groups: [{ id: 'g1', title: 'Links', icon: '🔗', items: [makeActionItem(2)] }],
      hasActiveIntent: false,
    });
    const baseState: OverlayRenderState = {
      enabled: true,
      compact: false,
      sleeping: false,
      uiLang: 'en',
      viewMode: 'home',
      viewHeading: 'Page actions',
      pageIntent: 'Shopping',
      controlMode: 'two_motion',
      scanProgress: 0,
      focusIndex: 1,
      activeChoices: choices,
      keyboard: new ClusterKeyboardState(),
      keyboardOptions: [],
      riskPending: null,
      autoFillPending: null,
      activeIntentPlan: null,
      activeRoutingDecision: null,
      optionPickerPending: null,
      formReviewPending: null,
      gestureFeedback: {
        phase: 'ready',
        controlMode: 'two_motion',
        progress: 0,
        signalRatio: 0,
        label: 'Ready',
        actionLabel: 'Ready',
        detail: 'Neutral pose — ready',
        timestamp: 1000,
      },
      metrics: {
        totalActionsOnPage: 10,
        visibleChoices: 4,
        reductionPct: 60,
        motionsUsed: 0,
        actionsCompleted: 0,
        estimatedStepSavingsPct: 0,
      },
      toastMessage: '',
    };

    ui.render(baseState);
    const host = fakeDoc.querySelectorAll('#nudge-companion-host')[0] as unknown as InstanceType<
      typeof FakeElement
    >;
    const shadow = host.shadowRoot!;
    const body = shadow.querySelector('.nudge-body')!;
    const cardsBefore = shadow.querySelectorAllByClass('nudge-card');
    const meterIdx = body.children.findIndex((el) =>
      el.className.split(/\s+/).includes('nudge-gesture-meter')
    );
    const focusedIdx = body.children.indexOf(cardsBefore[1]);
    assert.equal(
      meterIdx,
      focusedIdx + 1,
      'Gesture feedback meter must sit immediately after the focused card'
    );

    const holdFeedback: GestureFeedbackSnapshot = {
      phase: 'holding_long',
      channel: 'secondary',
      controlMode: 'two_motion',
      progress: 0.5,
      signalRatio: 1,
      elapsedMs: 2000,
      targetMs: 4000,
      label: 'Blink Hold',
      actionLabel: 'Back',
      detail: 'Hold 2.0s for Back',
      timestamp: 1500,
    };
    assert.equal(ui.updateGestureFeedback(holdFeedback, 'en'), true);
    const cardsAfter = shadow.querySelectorAllByClass('nudge-card');
    assert.equal(
      cardsAfter[1],
      cardsBefore[1],
      'In-place gesture feedback update must NOT tear down or recreate card DOM nodes'
    );
    const meterAfter = shadow.querySelector('.nudge-gesture-meter')!;
    assert.equal(meterAfter.className.includes('is-holding_long'), true);
    assert.equal(shadow.querySelector('.nudge-gesture-meter-fill')!.style.width, '50%');
    assert.match(meterAfter.collectText(), /Hold 2\.0s for Back/);

    // Verify all terminal/error phases render legible status feedback
    for (const phase of [
      'triggered',
      'cancelled',
      'release_to_rearm',
      'tracking_lost',
    ] as const) {
      assert.equal(
        ui.updateGestureFeedback(
          {
            phase,
            controlMode: 'two_motion',
            progress: phase === 'triggered' ? 1 : 0,
            signalRatio: 0.5,
            label: phase,
            actionLabel: phase,
            detail: `detail-${phase}`,
            timestamp: 2000,
          },
          'en'
        ),
        true
      );
      assert.equal(shadow.querySelector('.nudge-gesture-meter')!.className.includes(`is-${phase}`), true);
    }

    // Sleep mode keeps compact single pill when neutral, then attaches wake meter under pill on hold
    ui.render({ ...baseState, sleeping: true });
    const sleepWrap = shadow.querySelector('.nudge-sleep-wrap')!;
    assert.ok(sleepWrap);
    assert.equal(sleepWrap.children.length, 1);
    assert.equal(sleepWrap.children[0].className.includes('nudge-sleep-pill'), true);
    assert.equal(
      ui.updateGestureFeedback(
        {
          phase: 'holding_long',
          controlMode: 'two_motion',
          progress: 0.75,
          signalRatio: 1,
          elapsedMs: 3000,
          targetMs: 4000,
          label: 'Hold',
          actionLabel: 'Wake',
          detail: 'Hold 1.0s for Wake',
          timestamp: 3000,
        },
        'en'
      ),
      true
    );
    assert.equal(sleepWrap.children.length, 2);
    assert.equal(sleepWrap.children[1].className.includes('nudge-gesture-meter'), true);
    assert.equal(shadow.querySelector('.nudge-gesture-meter-fill')!.style.width, '75%');
  } finally {
    if (prevDoc === undefined) delete (globalThis as { document?: unknown }).document;
    else (globalThis as { document?: unknown }).document = prevDoc;
  }
});

test('Home & Developer Isolation: Home prioritizes Speak/Browse/Search/Settings and isolates dev tools in collapsed drawers', () => {
  const home = buildHomeChoices({
    priorityItems: [makeActionItem(1, { label: 'Buy headphones' }), makeActionItem(2)],
    groups: [{ id: 'grp-main', title: 'Primary', icon: '⚡', items: [makeActionItem(3)] }],
    hasActiveIntent: false,
  });

  assert.deepEqual(
    home.map((c) => c.id),
    ['home-speak-goal', 'home-browse', 'home-web-search', 'home-settings']
  );
  // Developer / calibration / power controls are NOT on Home
  assert.equal(
    home.some((c) =>
      ['calibrate', 'hide_local', 'disable_global', 'toggle_compact'].includes(c.payload.kind)
    ),
    false
  );

  // Browse this page surfaces all priorityItems when Home no longer steals item 0
  const browse = buildBrowseGroupChoices({
    priorityItems: [makeActionItem(1, { label: 'Only Priority' })],
    groups: [{ id: 'grp-main', title: 'Primary', icon: '⚡', items: [makeActionItem(2)] }],
    page: 0,
  });
  assert.equal(browse.choices.some((c) => c.id === 'grp-priority-rest'), true);

  // Utilities and Power Menu cleanly separate Pause vs Hide vs Global Shut Down
  const utils = buildUtilitiesChoices({ controlMode: 'two_motion', compact: false });
  assert.deepEqual(
    utils.map((c) => c.id),
    ['util-back', 'util-open-settings', 'util-goals', 'util-mode', 'util-power']
  );
  const power = buildPowerMenuChoices({ compact: false });
  assert.equal(power.some((c) => c.payload.kind === 'sleep' && /Pause/i.test(c.label)), true);
  assert.equal(power.some((c) => c.payload.kind === 'hide_local' && !c.isRisky), true);
  assert.equal(
    power.some((c) => c.payload.kind === 'disable_global' && c.isRisky && /Shut down/i.test(c.label)),
    true
  );

  // Verify Side Panel HTML keeps meters & developer simulator isolated inside collapsed <details> drawers
  const html = readFileSync(resolve('sidepanel.html'), 'utf8');
  const homeMatch = html.match(/<main id="view-home"[\s\S]*?<\/main>/);
  assert.ok(homeMatch, 'view-home section must exist');
  const homeHtml = homeMatch[0];
  assert.equal(homeHtml.includes('id="btn-voice-mic"'), true);
  assert.equal(homeHtml.includes('id="btn-home-browse"'), true);
  assert.equal(homeHtml.includes('id="btn-home-web-search"'), true);
  assert.equal(homeHtml.includes('id="btn-home-settings"'), true);
  assert.equal(homeHtml.includes('id="sim-select"'), false);
  assert.equal(homeHtml.includes('id="btn-open-sandbox"'), false);
  assert.equal(homeHtml.includes('id="chk-mock-ai"'), false);
  assert.equal(homeHtml.includes('id="signal-meters-panel"'), false);

  // Setup meters drawer and Settings developer drawer must exist and default collapsed (no open attribute)
  assert.match(html, /<details id="setup-meters-drawer" class="details-drawer">/);
  assert.match(html, /<details id="settings-dev-drawer" class="card details-drawer">/);
  const devDrawerMatch = html.match(/<details id="settings-dev-drawer"[\s\S]*?<\/details>/);
  assert.ok(devDrawerMatch);
  assert.equal(devDrawerMatch[0].includes('id="sim-select"'), true);
  assert.equal(devDrawerMatch[0].includes('id="btn-open-sandbox"'), true);
  assert.equal(devDrawerMatch[0].includes('id="chk-mock-ai"'), true);
  assert.equal(devDrawerMatch[0].includes('id="settings-meters-slot"'), true);
});

test('Consent, Lifecycle, & Intent Routing: preserves explicit consent, full shutdown, and web search routing', async () => {
  const prevStorage = (globalThis as { localStorage?: unknown }).localStorage;
  const mem = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => {
      mem.set(k, v);
    },
    removeItem: (k: string) => {
      mem.delete(k);
    },
  };

  try {
    // Camera consent defaults false and onboarding defaults not completed
    assert.equal(await loadCameraConsentGranted(), false);
    const initialOnb = await loadOnboardingState();
    assert.equal(initialOnb.completed, false);
    assert.equal(initialOnb.skipped, false);
    await saveCameraConsentGranted(true);
    assert.equal(await loadCameraConsentGranted(), true);
  } finally {
    if (prevStorage === undefined) delete (globalThis as { localStorage?: unknown }).localStorage;
    else (globalThis as { localStorage?: unknown }).localStorage = prevStorage;
  }

  // Background FULL_SHUTDOWN disables globalCompanionEnabled and syncs tabs off
  let globalEnabled = true;
  let tabOverlayActive = true;
  const coordinator = new TabCompanionSyncCoordinator({
    getGlobalEnabled: async () => globalEnabled,
    getExtensionOrigin: () => 'chrome-extension://ext-id',
    contentScriptFiles: ['content.js'],
    tabs: {
      get: async () => ({ id: 1, url: 'https://example.com/', active: true, status: 'complete' }),
      query: async () => [{ id: 1, url: 'https://example.com/', active: true, status: 'complete' }],
      sendMessage: async (_tabId, msg) => {
        if (msg.type === 'PING') return { ok: true, status: { enabled: tabOverlayActive } };
        if (msg.type === 'SYNC_GLOBAL_COMPANION') {
          tabOverlayActive = Boolean(msg.enabled);
          return { ok: true, status: { enabled: tabOverlayActive } };
        }
        return { ok: false };
      },
    },
    scripting: { executeScript: async () => {} },
  });

  const shutdownRes = await handleBackgroundMessage(
    { type: 'FULL_SHUTDOWN' },
    { id: 'ext-id', tab: { id: 1, url: 'https://example.com/' } },
    {
      runtimeId: 'ext-id',
      extensionBaseUrl: 'chrome-extension://ext-id/',
      confirmationStore: new BrowserConfirmationStore(),
      syncCoordinator: coordinator,
      setGlobalCompanionEnabled: async (val) => {
        globalEnabled = val;
      },
    }
  );
  assert.equal(shutdownRes.ok, true);
  assert.equal(shutdownRes.shutdown, true);
  assert.equal(globalEnabled, false);
  assert.equal(tabOverlayActive, false);

  // Gesture-requested Voice Toggle opens mic permission tab when consent has not been granted
  const openedTabs: string[] = [];
  const voiceReqNoConsent = await handleBackgroundMessage(
    { type: 'REQUEST_VOICE_TOGGLE', enabled: true },
    { id: 'ext-id', tab: { id: 1, url: 'https://example.com/' } },
    {
      runtimeId: 'ext-id',
      extensionBaseUrl: 'chrome-extension://ext-id/',
      confirmationStore: new BrowserConfirmationStore(),
      isSidePanelOpen: async () => false,
      tabsApi: {
        create: async (opts) => {
          if (opts.url) openedTabs.push(opts.url);
          return { id: 2, url: opts.url };
        },
      },
    }
  );
  assert.equal(voiceReqNoConsent.ok, false);
  assert.equal(voiceReqNoConsent.reason, 'mic_permission_required');
  assert.equal(openedTabs[0], 'chrome-extension://ext-id/permission.html?mode=mic');

  // Search the web query routes automatically to browser_intent web_search without manual category UI
  const emptySnapshot: DomSnapshot = {
    snapshotId: 'snap-1',
    url: 'https://example.com/',
    title: 'Example',
    hostname: 'example.com',
    capturedAt: Date.now(),
    actions: [makeActionItem(1, { label: 'Search' })],
  };
  const webDecision = await routeUserIntent('web search for ergonomic keyboard', emptySnapshot, undefined, 'en');
  assert.equal(webDecision.routeKind, 'browser_intent');
  assert.equal(webDecision.browserAction?.kind, 'web_search');
  assert.match(webDecision.browserAction?.targetUrl ?? '', /google\.com\/search\?q=ergonomic\+keyboard/);
});

test('Voice UX Regression: explicit Goal activation, clear listening purpose, warning toasts, and closed Side Panel gesture nav', async () => {
  const prevStorage = (globalThis as { localStorage?: unknown }).localStorage;
  const mem = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => {
      mem.set(k, v);
    },
    removeItem: (k: string) => {
      mem.delete(k);
    },
  };

  try {
    // 1. Background REQUEST_VOICE_TOGGLE with voiceMode: 'intent' overrides previous 'command' mode even before mic permission is granted
    await saveVoiceSettings({ mode: 'command', language: 'en-US', micPermissionGranted: false });
    const openedTabs: string[] = [];
    const reqPermRes = await handleBackgroundMessage(
      { type: 'REQUEST_VOICE_TOGGLE', enabled: true, voiceMode: 'intent', voiceLanguage: 'en-US' },
      { id: 'ext-id', tab: { id: 1, url: 'https://example.com/' } },
      {
        runtimeId: 'ext-id',
        extensionBaseUrl: 'chrome-extension://ext-id/',
        confirmationStore: new BrowserConfirmationStore(),
        isSidePanelOpen: async () => false,
        tabsApi: {
          create: async (opts) => {
            if (opts.url) openedTabs.push(opts.url);
            return { id: 2, url: opts.url };
          },
        },
      }
    );
    assert.equal(reqPermRes.reason, 'mic_permission_required');
    assert.equal(openedTabs[0], 'chrome-extension://ext-id/permission.html?mode=mic');
    assert.equal((await loadVoiceSettings()).mode, 'intent');

    // Also preserves explicit voiceMode: 'intent' when mic permission is already granted & Side Panel is closed
    await saveVoiceSettings({ mode: 'dictation', language: 'en-US', micPermissionGranted: true });
    const sentToTab: Array<{ type?: string; voiceStatus?: { mode?: string } }> = [];
    const reqClosedPanelRes = await handleBackgroundMessage(
      { type: 'REQUEST_VOICE_TOGGLE', enabled: true, voiceMode: 'intent' },
      { id: 'ext-id', tab: { id: 1, url: 'https://example.com/' } },
      {
        runtimeId: 'ext-id',
        extensionBaseUrl: 'chrome-extension://ext-id/',
        confirmationStore: new BrowserConfirmationStore(),
        isSidePanelOpen: async () => false,
        openSidePanel: async () => false,
        tabsApi: {
          sendMessage: async (_tabId, msg) => {
            sentToTab.push(msg as { type?: string; voiceStatus?: { mode?: string } });
            return { ok: true };
          },
        },
      }
    );
    assert.equal(reqClosedPanelRes.reason, 'sidepanel_closed');
    assert.equal((await loadVoiceSettings()).mode, 'intent');
    assert.equal(sentToTab[0]?.type, 'VOICE_STATUS');
    assert.equal(sentToTab[0]?.voiceStatus?.mode, 'intent');
  } finally {
    if (prevStorage === undefined) delete (globalThis as { localStorage?: unknown }).localStorage;
    else (globalThis as { localStorage?: unknown }).localStorage = prevStorage;
  }

  // 2. OverlayUI renders clear listening purpose per mode & amber warning toast (not green) on unrecognized commands
  const prevDoc = (globalThis as { document?: unknown }).document;
  const { fakeDoc } = makeFakeDomEnvironment();
  (globalThis as { document?: unknown }).document = fakeDoc;
  try {
    const ui = new OverlayUI(() => {}, () => {}, () => {});
    const renderMode = (
      mode: 'intent' | 'command' | 'dictation',
      toastMessage = '',
      toastTone?: 'info' | 'success' | 'warning' | 'error'
    ) => {
      ui.render({
        enabled: true,
        compact: false,
        sleeping: false,
        viewMode: 'home',
        viewHeading: 'Home',
        pageIntent: 'Test',
        controlMode: 'two_motion',
        scanProgress: 0,
        focusIndex: 0,
        activeChoices: buildHomeChoices({
          priorityItems: [],
          groups: [],
          hasActiveIntent: false,
          uiLang: 'en',
        }),
        keyboard: new ClusterKeyboardState(),
        keyboardOptions: [],
        riskPending: null,
        autoFillPending: null,
        activeIntentPlan: null,
        activeRoutingDecision: null,
        optionPickerPending: null,
        formReviewPending: null,
        voiceStatus: {
          state: 'listening',
          mode,
          language: 'en-US',
          permissionGranted: true,
          supported: true,
          sessionId: 'sess-1',
          interimText: '',
          speechActive: false,
        },
        metrics: {
          totalActionsOnPage: 4,
          visibleChoices: 4,
          reductionPct: 0,
          motionsUsed: 0,
          actionsCompleted: 0,
          estimatedStepSavingsPct: 0,
        },
        toastMessage,
        toastTone,
        uiLang: 'en',
      });
      const host = fakeDoc.querySelectorAll('#nudge-companion-host')[0];
      return host?.shadowRoot?.querySelector('#nudge-root') ?? null;
    };

    const intentRoot = renderMode('intent');
    const intentBanner = intentRoot?.querySelector('.nudge-voice-banner');
    assert.ok(intentBanner);
    assert.equal(intentBanner.getAttribute('data-voice-mode'), 'intent');
    assert.match(intentBanner.collectText(), /Listening · Goal/i);
    assert.match(intentBanner.collectText(), /Speak a goal/i);

    const cmdRoot = renderMode('command', '⚠️ Unrecognized command: "track my order"', 'warning');
    const cmdBanner = cmdRoot?.querySelector('.nudge-voice-banner');
    assert.ok(cmdBanner);
    assert.equal(cmdBanner.getAttribute('data-voice-mode'), 'command');
    assert.match(cmdBanner.collectText(), /Listening · Command/i);
    assert.match(cmdBanner.collectText(), /Say "down", "select", "back"/i);

    const warnToast = cmdRoot?.querySelector('.nudge-toast');
    assert.ok(warnToast);
    assert.equal(warnToast.classList.contains('is-warning'), true);
    assert.equal(warnToast.classList.contains('is-success'), false);
    assert.equal(warnToast.getAttribute('data-tone'), 'warning');
    assert.equal(warnToast.getAttribute('role'), 'alert');

    const dictRoot = renderMode('dictation');
    const dictBanner = dictRoot?.querySelector('.nudge-voice-banner');
    assert.ok(dictBanner);
    assert.equal(dictBanner.getAttribute('data-voice-mode'), 'dictation');
    assert.match(dictBanner.collectText(), /Listening · Dictate/i);
    assert.match(dictBanner.collectText(), /Mouth gestures locked/i);
  } finally {
    if (prevDoc === undefined) delete (globalThis as { document?: unknown }).document;
    else (globalThis as { document?: unknown }).document = prevDoc;
  }

  // 3. Source invariants: Speak a goal forces Intent mode, clears stale form scoping, & warning CSS is amber (not green)
  const overlayUiSrc = readFileSync(resolve('src/content/overlayUI.ts'), 'utf8');
  assert.match(overlayUiSrc, /\.nudge-toast\.is-warning\s*\{[\s\S]*?#78350f[\s\S]*?#f59e0b/);

  const contentSrc = readFileSync(resolve('src/content/index.ts'), 'utf8');
  const setGoalIdx = contentSrc.indexOf('public async setIntentGoal(');
  const setGoalEnd = contentSrc.indexOf('const reqSeq = ++this.intentRequestSeq;', setGoalIdx);
  assert.ok(setGoalIdx > 0 && setGoalEnd > setGoalIdx);
  assert.equal(
    contentSrc.slice(setGoalIdx, setGoalEnd).includes('this.resetActiveFormScoping({ clearFocusedHostInput: true })'),
    true
  );

  const sidepanelSrc = readFileSync(resolve('src/sidepanel/main.ts'), 'utf8');
  const btnMicIdx = sidepanelSrc.indexOf('btnVoiceMic.onclick = () =>');
  const btnMicEnd = sidepanelSrc.indexOf('btnHomeBrowse.onclick =', btnMicIdx);
  assert.ok(btnMicIdx > 0 && btnMicEnd > btnMicIdx);
  assert.equal(sidepanelSrc.slice(btnMicIdx, btnMicEnd).includes("'intent'"), true);
  assert.equal(sidepanelSrc.includes("void toggleVoiceListening(msg.enabled, msg.voiceMode)"), true);

  // 4. Gesture navigation remains active after closing Side Panel (pagehide only stops voice, never FULL_SHUTDOWN)
  const pagehideIdx = sidepanelSrc.indexOf("window.addEventListener('pagehide'");
  assert.ok(pagehideIdx > 0);
  const pagehideBlock = sidepanelSrc.slice(pagehideIdx, pagehideIdx + 120);
  assert.equal(pagehideBlock.includes('stopVoiceSafe()'), true);
  assert.equal(pagehideBlock.includes('FULL_SHUTDOWN'), false);

  const globalEnabled = true;
  let overlayOpenAfterPanelClose = true;
  const syncAfterClose = new TabCompanionSyncCoordinator({
    getGlobalEnabled: async () => globalEnabled,
    getExtensionOrigin: () => 'chrome-extension://ext-id',
    contentScriptFiles: ['content.js'],
    tabs: {
      get: async () => ({ id: 1, url: 'https://shop.example.test/', active: true, status: 'complete' }),
      query: async () => [{ id: 1, url: 'https://shop.example.test/', active: true, status: 'complete' }],
      sendMessage: async (_tabId, msg) => {
        if (msg.type === 'PING' || msg.type === 'SYNC_GLOBAL_COMPANION') {
          return { ok: true, status: { enabled: overlayOpenAfterPanelClose, globalEnabled } };
        }
        return { ok: false };
      },
    },
    scripting: { executeScript: async () => {} },
  });
  const syncStatus = await syncAfterClose.syncTab(1);
  assert.equal(syncStatus.state, 'synced');
  assert.equal(overlayOpenAfterPanelClose, true);
  const gestureConflict = evaluateVoiceGestureConflict({
    voiceState: 'stopped',
    voiceMode: 'command',
    speechActive: false,
    profile: {
      modality: 'face',
      primarySignal: 'mouth_open',
      prevSignal: 'head_turn_left',
      secondarySignal: 'blink',
      modeSwitchSignal: 'brow_raise',
    },
  });
  assert.equal(gestureConflict.suppressMouthGestures, false);
  assert.equal(gestureConflict.allowNonMouthGestures, true);
});
