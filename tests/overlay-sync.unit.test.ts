import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  GROUP_BUCKET_SIZE,
  GROUP_BUCKET_THRESHOLD,
  OVERLAY_SLICE_LIMIT,
  buildBrowseGroupChoices,
  buildGroupSliceChoices,
  buildHomeChoices,
  buildIntentPickerChoices,
  buildOptionPickerChoices,
  buildPowerMenuChoices,
  buildUtilitiesChoices,
  buildWorkspaceChoices,
} from '../src/content/overlayViewModel';
import { ClusterKeyboardState } from '../src/content/clusterKeyboard';
import {
  HIGHLIGHT_RING_ID,
  HOST_ID,
  OverlayUI,
  type OverlayRenderState,
} from '../src/content/overlayUI';
import { TabCompanionSyncCoordinator } from '../src/background/tabSync';
import { BrowserConfirmationStore } from '../src/background/intentAuthorization';
import { handleBackgroundMessage } from '../src/background/serviceWorker';
import { classifyInjectionError, evaluateTabEligibility } from '../src/shared/tabEligibility';
import { DEFAULT_UI_LANGUAGE, SIDEPANEL_STRINGS } from '../src/shared/i18n';
import { DEFAULT_VOICE_SETTINGS, loadUiLanguage, saveUiLanguage } from '../src/shared/storage';
import {
  classifySidePanelSyncResponse,
  directRecoveryFailureMessage,
  recoverSidePanelEnableSync,
  resolveActiveTabStatusSync,
  resolveSidePanelRetry,
  type SidePanelDirectRecoveryResult,
  type SidePanelSyncResponse,
} from '../src/sidepanel/syncRecovery';
import { getMotionTransition, getScrollBehavior, prefersReducedMotion } from '../src/shared/reducedMotion';
import type { ActionGroup, AdaptiveActionItem, ExtensionMessage } from '../src/shared/types';
import type { WorkspaceEntry } from '../src/content/restructurer';
import type { GoalPreset } from '../src/shared/intentTypes';

function makeActionItem(index: number, overrides: Partial<AdaptiveActionItem> = {}): AdaptiveActionItem {
  return {
    nudgeId: `nudge-${index}`,
    label: `Item ${index}`,
    hint: `Description ${index}`,
    category: 'navigation',
    kind: 'link',
    score: 50 - index,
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
    textContent = '';
    style: Record<string, string> = {};
    attributes = new Map<string, string>();
    children: FakeElement[] = [];
    parentElement: FakeElement | null = null;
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
    private _innerHtml = '';

    constructor(tagName: string) {
      this.tagName = tagName.toUpperCase();
    }

    get innerHTML(): string {
      return this._innerHtml;
    }

    set innerHTML(val: string) {
      this._innerHtml = val;
      if (val === '') {
        this.children.forEach((c) => {
          c.parentElement = null;
        });
        this.children = [];
      }
    }

    setAttribute(name: string, value: string): void {
      this.attributes.set(name, value);
    }

    getAttribute(name: string): string | null {
      return this.attributes.get(name) ?? null;
    }

    append(...nodes: Array<FakeElement | string>): void {
      for (const n of nodes) {
        if (typeof n === 'string') {
          const textNode = new FakeElement('#text');
          textNode.textContent = n;
          this.appendChild(textNode);
        } else {
          this.appendChild(n);
        }
      }
    }

    appendChild(child: FakeElement): FakeElement {
      child.parentElement = this;
      this.children.push(child);
      return child;
    }

    remove(): void {
      if (!this.parentElement) return;
      this.parentElement.children = this.parentElement.children.filter((c) => c !== this);
      this.parentElement = null;
    }

    contains(node: FakeElement | null): boolean {
      if (!node) return false;
      if (node === this) return true;
      return this.children.some((c) => c.contains(node));
    }

    attachShadow(): FakeElement {
      const shadow = new FakeElement('#shadow-root');
      this.shadowRoot = shadow;
      return shadow;
    }

    getElementById(id: string): FakeElement | null {
      if (this.id === id) return this;
      for (const c of this.children) {
        const hit = c.getElementById(id);
        if (hit) return hit;
      }
      return null;
    }

    querySelectorAllByClass(cls: string, out: FakeElement[] = []): FakeElement[] {
      if (this.className.split(/\s+/).includes(cls)) out.push(this);
      for (const c of this.children) {
        c.querySelectorAllByClass(cls, out);
      }
      return out;
    }

    collectText(): string {
      const own = this.tagName === 'STYLE' ? '' : this.textContent;
      return [own, ...this.children.map((c) => c.collectText())].filter(Boolean).join(' ');
    }
  }

  const body = new FakeElement('BODY');
  const fakeDoc = {
    body,
    createElement: (tag: string) => new FakeElement(tag),
    querySelectorAll: (selector: string) => {
      if (!selector.startsWith('#')) return [];
      const targetId = selector.slice(1);
      const hits: FakeElement[] = [];
      const visit = (node: FakeElement) => {
        if (node.id === targetId) hits.push(node);
        for (const c of node.children) visit(c);
      };
      visit(body);
      return hits;
    },
  };

  return { FakeElement, body, fakeDoc };
}

test('Task 1 ViewModel: Home limits to <=5 task-first choices and prioritizes active intent resume', () => {
  const groups: ActionGroup[] = [
    {
      id: 'grp-links',
      title: 'Liên kết chính',
      icon: '🔗',
      items: [makeActionItem(2), makeActionItem(3)],
    },
    {
      id: 'grp-nudge-settings',
      title: 'Cài đặt Nudge',
      icon: '⚙️',
      items: [makeActionItem(99)],
    },
  ];

  const defaultHome = buildHomeChoices({
    priorityItems: [makeActionItem(1, { label: 'Search products' })],
    groups,
    hasActiveIntent: false,
  });
  assert.ok(defaultHome.length >= 4 && defaultHome.length <= 5);
  assert.equal(defaultHome[0].id, 'home-speak-goal');
  assert.equal(defaultHome[0].payload.kind, 'voice_toggle');
  assert.equal(defaultHome[0].label, 'Speak a goal');
  assert.equal(defaultHome[1].id, 'home-browse');
  assert.equal(defaultHome[1].label, 'Browse this page');
  assert.equal(defaultHome[2].id, 'home-web-search');
  assert.equal(defaultHome[2].payload.kind, 'open_web_search');
  assert.equal(defaultHome[3].id, 'home-settings');
  assert.equal(defaultHome[3].payload.kind, 'open_view');

  const viHome = buildHomeChoices({
    priorityItems: [makeActionItem(1, { label: 'Tìm kiếm sản phẩm' })],
    groups,
    hasActiveIntent: false,
    uiLang: 'vi',
  });
  assert.equal(viHome[0].label, 'Nói mục tiêu');
  assert.equal(viHome[1].label, 'Duyệt trang này');

  const activeIntentHome = buildHomeChoices({
    priorityItems: [makeActionItem(1)],
    groups,
    hasActiveIntent: true,
    activeIntentSummary: 'Find affordable headphones',
  });
  assert.ok(activeIntentHome.length <= 5);
  assert.equal(activeIntentHome[0].id, 'home-resume-intent');
  assert.match(activeIntentHome[0].label, /Resume: Find affordable headphones/);
});

test('Task 1 ViewModel: Intent picker and workspace stay compact and prioritize intent steps before chips', () => {
  const presets: GoalPreset[] = [
    { id: 'p1', label: 'Tìm kiếm trên trang', hint: 'Tìm nội dung', goalText: 'tìm kiếm', category: 'search' },
    { id: 'p2', label: 'Lọc kết quả', hint: 'Thu hẹp kết quả', goalText: 'lọc', category: 'filter' },
    { id: 'p3', label: 'Điền biểu mẫu', hint: 'Điền nhanh', goalText: 'điền biểu mẫu', category: 'form' },
    { id: 'p4', label: 'Đọc phần chính', hint: 'Đi thẳng bài viết', goalText: 'đọc nội dung', category: 'navigate' },
  ];

  const p0 = buildIntentPickerChoices({ presets, page: 0, hasActiveIntent: true });
  assert.ok(p0.choices.length <= OVERLAY_SLICE_LIMIT + 2);
  assert.equal(p0.choices[0].isBack, true);
  assert.equal(p0.choices.at(-1)?.payload.kind, 'page_nav');

  const p1 = buildIntentPickerChoices({ presets, page: 1, hasActiveIntent: true });
  assert.ok(p1.choices.length <= OVERLAY_SLICE_LIMIT + 2);
  assert.equal(p1.choices[0].payload.kind, 'page_nav');

  const entries: WorkspaceEntry[] = [
    {
      id: 'chip-1',
      kind: 'quick_chip',
      label: 'Chip phụ 1',
      pill: 'Lọc',
    },
    {
      id: 'step-fill',
      kind: 'intent_step',
      label: 'Điền "tai nghe" vào ô tìm kiếm',
      pill: 'Điền',
      targetNudgeId: 'n-search',
      step: {
        id: 's1',
        type: 'fill_input',
        label: 'Điền tìm kiếm',
        targetNudgeId: 'n-search',
        suggestedValue: 'tai nghe',
        isRisky: false,
      },
    },
    {
      id: 'step-submit',
      kind: 'intent_step',
      label: 'Nhấn Tìm kiếm',
      pill: 'Chạy',
      targetNudgeId: 'n-submit',
    },
  ];

  const ws = buildWorkspaceChoices({ entries, page: 0 });
  assert.equal(ws.choices[0].isBack, true);
  assert.equal(ws.choices[1].id, 'step-fill', 'Primary suggested fill step should come ahead of quick_chip');
  assert.equal(ws.choices[2].id, 'step-submit');
  assert.ok(ws.choices.length <= 5);
});

test('Task 1 Progressive Disclosure: 150-link Wikipedia-scale group splits into top slice + buckets of 12', () => {
  const manyItems = Array.from({ length: 150 }, (_, i) => makeActionItem(i + 1));
  const largeGroup: ActionGroup = {
    id: 'grp-wiki-links',
    title: 'Liên kết bài viết',
    icon: '🔗',
    items: manyItems,
  };

  assert.equal(GROUP_BUCKET_THRESHOLD, 12);
  assert.equal(GROUP_BUCKET_SIZE, 12);

  // Level 1: Top 3 items + bucket entry + back (5 total cards, never 150!)
  const level1 = buildGroupSliceChoices({
    group: largeGroup,
    page: 0,
    rangeStart: null,
    rangeEnd: null,
    bucketMode: false,
  });
  assert.equal(level1.choices.length, 5);
  assert.equal(level1.choices[0].isBack, true);
  assert.equal(level1.choices[1].label, 'Item 1');
  assert.equal(level1.choices[3].label, 'Item 3');
  assert.equal(level1.choices[4].payload.kind, 'open_bucket_index');
  assert.match(level1.choices[4].label, /147 remaining/);

  // Level 2: Bucket index paginated 3 buckets per view (each bucket covers 12 items)
  const level2 = buildGroupSliceChoices({
    group: largeGroup,
    page: 0,
    rangeStart: null,
    rangeEnd: null,
    bucketMode: true,
  });
  assert.equal(level2.choices.length, 5);
  assert.equal(level2.choices[0].isBack, true);
  assert.equal(level2.choices[1].payload.kind, 'open_bucket');
  assert.equal(level2.choices[1].label, 'Items 4 – 15');
  assert.equal(level2.choices[2].label, 'Items 16 – 27');
  assert.equal(level2.choices[3].label, 'Items 28 – 39');
  assert.equal(level2.choices[4].payload.kind, 'page_nav');

  // Level 3: Inside bucket [3..15], items sliced 3 per page with Back to buckets
  const level3 = buildGroupSliceChoices({
    group: largeGroup,
    page: 0,
    rangeStart: 3,
    rangeEnd: 15,
    bucketMode: false,
  });
  assert.equal(level3.choices.length, 5);
  assert.equal(level3.choices[0].label, '← Other slices');
  assert.equal(level3.choices[1].label, 'Item 4');
  assert.equal(level3.choices[3].label, 'Item 6');
  assert.equal(level3.totalPages, 4);

  // Optional Vietnamese secondary localization preserved
  const level1Vi = buildGroupSliceChoices({
    group: largeGroup,
    page: 0,
    rangeStart: null,
    rangeEnd: null,
    bucketMode: false,
    uiLang: 'vi',
  });
  assert.match(level1Vi.choices[4].label, /147 mục còn lại/);
});

test('Task 1 ViewModel: Utilities, Power Menu, Browse Groups, and Option Picker keep clear Back and local/global separation', () => {
  const utils = buildUtilitiesChoices({ controlMode: 'two_motion', compact: false });
  assert.equal(utils.length, 5);
  assert.equal(utils[0].isBack, true);
  assert.equal(utils[4].payload.kind, 'open_view');

  const power = buildPowerMenuChoices({ compact: false });
  assert.equal(power.length, 5);
  assert.equal(power[0].isBack, true);
  const localHide = power.find((c) => c.payload.kind === 'hide_local');
  const globalDisable = power.find((c) => c.payload.kind === 'disable_global');
  assert.ok(localHide && !localHide.isRisky);
  assert.ok(globalDisable && globalDisable.isRisky);

  const browse = buildBrowseGroupChoices({
    priorityItems: [makeActionItem(1), makeActionItem(2)],
    groups: [
      { id: 'grp-1', title: 'Tìm kiếm', icon: '🔎', items: [makeActionItem(3)] },
      { id: 'grp-nudge-settings', title: 'Hidden', icon: '⚙️', items: [makeActionItem(4)] },
    ],
    page: 0,
  });
  assert.equal(browse.choices.some((c) => c.id === 'grp-nudge-settings'), false);
  assert.equal(browse.choices.some((c) => c.id === 'grp-priority-rest'), true);

  const opts = buildOptionPickerChoices({
    options: [
      { index: 0, value: 'a', label: 'Tất cả', selected: true, disabled: false },
      { index: 1, value: 'b', label: 'Âm thanh', selected: false, disabled: false },
      { index: 2, value: 'c', label: 'Bàn phím', selected: false, disabled: false },
      { index: 3, value: 'd', label: 'Bị ẩn', selected: false, disabled: true },
    ],
    page: 0,
  });
  assert.equal(opts.choices.length, 4);
  assert.equal(opts.choices[1].isActive, true);
  assert.equal(opts.choices.some((c) => c.label.includes('Bị ẩn')), false);
});

test('Task 1 OverlayUI: removes percentage/dev metrics, shows active selection, handles local hide, and deduplicates Shadow DOM hosts', () => {
  const prevDoc = (globalThis as { document?: unknown }).document;
  const { FakeElement, body, fakeDoc } = makeFakeDomEnvironment();
  (globalThis as { document?: unknown }).document = fakeDoc;

  try {
    // Plant stale duplicate hosts/rings left behind by an orphaned script
    const staleHost = fakeDoc.createElement('div');
    staleHost.id = HOST_ID;
    body.appendChild(staleHost);
    const staleRing = fakeDoc.createElement('div');
    staleRing.id = HIGHLIGHT_RING_ID;
    body.appendChild(staleRing);

    let hideCalls = 0;
    const selectedIndices: number[] = [];
    const ui = new OverlayUI(
      (idx) => selectedIndices.push(idx),
      () => {
        hideCalls++;
      },
      () => {}
    );

    const choices = buildHomeChoices({
      priorityItems: [makeActionItem(1, { label: 'Tìm kiếm' })],
      groups: [{ id: 'g1', title: 'Liên kết', icon: '🔗', items: [makeActionItem(2)] }],
      hasActiveIntent: false,
    });

    const state: OverlayRenderState = {
      enabled: true,
      compact: false,
      sleeping: false,
      viewMode: 'home',
      viewHeading: 'Việc cần làm trên trang',
      viewSubtitle: 'Chọn 1 trong 5 thao tác nhanh',
      pageIntent: 'Mua sắm',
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
      metrics: {
        totalActionsOnPage: 40,
        visibleChoices: 5,
        reductionPct: 88,
        motionsUsed: 3,
        actionsCompleted: 1,
        estimatedStepSavingsPct: 75,
      },
      toastMessage: '',
    };

    ui.render(state);

    const hosts = fakeDoc.querySelectorAll(`#${HOST_ID}`);
    assert.equal(hosts.length, 1, 'Stale duplicate host must be removed so only 1 overlay exists');
    const rings = fakeDoc.querySelectorAll(`#${HIGHLIGHT_RING_ID}`);
    assert.equal(rings.length, 0, 'Stale orphan highlight ring must be cleaned up');

    const shadow = (hosts[0] as unknown as InstanceType<typeof FakeElement>).shadowRoot!;
    const renderedText = shadow.collectText();

    // No developer telemetry or estimated percentage savings in user-facing UI
    assert.equal(renderedText.includes('Hiển thị:'), false);
    assert.equal(renderedText.includes('Lệnh:'), false);
    assert.equal(renderedText.includes('Ước tính gọn'), false);
    assert.equal(renderedText.includes('Ước tính bước'), false);
    assert.equal(/-\d+%/.test(renderedText), false);
    assert.equal(shadow.querySelectorAllByClass('nudge-metrics').length, 0);

    // Clear active selection indicator & focus position
    const cards = shadow.querySelectorAllByClass('nudge-card');
    assert.equal(cards.length, choices.length);
    assert.equal(cards[1].className.includes('is-focused'), true);
    assert.equal(cards[1].getAttribute('aria-current'), 'true');
    assert.match(cards[1].collectText(), /▶/);
    assert.match(renderedText, new RegExp(`2/${choices.length}`));

    // Clicking footer close button calls local hide handler (not global disable)
    const hideBtn = shadow.querySelectorAllByClass('nudge-hide-btn')[0];
    assert.ok(hideBtn);
    assert.equal(hideBtn.textContent, 'Hide here');
    hideBtn.onclick?.();
    assert.equal(hideCalls, 1);

    cards[2].onclick?.();
    assert.deepEqual(selectedIndices, [2]);

    // Optional Vietnamese mode renders Vietnamese footer hide button
    ui.render({ ...state, uiLang: 'vi' });
    const shadowVi = (hosts[0] as unknown as InstanceType<typeof FakeElement>).shadowRoot!;
    assert.equal(shadowVi.querySelectorAllByClass('nudge-hide-btn')[0]?.textContent, 'Ẩn trang này');
  } finally {
    if (prevDoc === undefined) delete (globalThis as { document?: unknown }).document;
    else (globalThis as { document?: unknown }).document = prevDoc;
  }
});

test('Task 2 Eligibility & Error Classification: distinguishes normal sites, sandbox, file URLs, and restricted pages', () => {
  const ownOrigin = 'chrome-extension://abcdef123456';

  assert.equal(evaluateTabEligibility('https://vi.wikipedia.org/wiki/Vietnam', ownOrigin).supported, true);
  assert.equal(evaluateTabEligibility('http://localhost:5173/sandbox.html', ownOrigin).supported, true);
  assert.equal(evaluateTabEligibility(`${ownOrigin}/sandbox.html`, ownOrigin).reasonCode, 'sandbox');
  assert.equal(evaluateTabEligibility(`${ownOrigin}/sidepanel.html`, ownOrigin).supported, false);

  const fileRes = evaluateTabEligibility('file:///C:/Users/demo/page.html', ownOrigin);
  assert.equal(fileRes.supported, true);
  assert.equal(fileRes.reasonCode, 'file_url');

  for (const restricted of [
    'chrome://extensions/',
    'chrome://settings/',
    'edge://settings/',
    'about:blank',
    'view-source:https://example.com',
    'https://chromewebstore.google.com/detail/example',
    'https://chrome.google.com/webstore/detail/example',
    'https://microsoftedge.microsoft.com/addons/detail/example',
    'chrome-extension://otherextension/page.html',
    '',
  ]) {
    const res = evaluateTabEligibility(restricted, ownOrigin);
    assert.equal(res.supported, false, `Expected ${restricted} to be unsupported`);
    assert.ok(res.userMessage.length > 10);
  }

  const fileErr = classifyInjectionError(
    new Error('Cannot access contents of url "file:///C:/a.html". Extension manifest must request permission.'),
    'file:///C:/a.html'
  );
  assert.equal(fileErr.reasonCode, 'file_access_denied');
  assert.match(fileErr.userMessage, /Allow access to file URLs/);

  const fileErrVi = classifyInjectionError(
    new Error('Cannot access contents of url "file:///C:/a.html". Extension manifest must request permission.'),
    'file:///C:/a.html',
    'vi'
  );
  assert.match(fileErrVi.userMessage, /Cho phép truy cập URL tệp/);

  const chromeErr = classifyInjectionError(new Error('Cannot access a chrome:// URL'), 'chrome://extensions/');
  assert.equal(chromeErr.reasonCode, 'script_blocked');
});

test('Task 2 Cross-Tab Sync Coordinator covers all 8 activation, navigation, recovery, lock, and global-vs-local lifecycle scenarios', async () => {
  interface MockTabState {
    id: number;
    url: string;
    active: boolean;
    hasScript: boolean;
    overlayActive: boolean;
    hiddenLocally: boolean;
  }

  let globalEnabled = false;
  let nextInjectDelayMs = 0;
  const scriptInjections: number[] = [];
  const syncMessages: Array<{ tabId: number; enabled: boolean }> = [];
  const tabsMap = new Map<number, MockTabState>([
    [1, { id: 1, url: 'https://site-a.example.com/', active: true, hasScript: false, overlayActive: false, hiddenLocally: false }],
    [2, { id: 2, url: 'https://preexisting-before-reload.example.org/', active: false, hasScript: false, overlayActive: false, hiddenLocally: false }],
    [3, { id: 3, url: 'chrome://extensions/', active: false, hasScript: false, overlayActive: false, hiddenLocally: false }],
  ]);

  const coordinator = new TabCompanionSyncCoordinator({
    getGlobalEnabled: async () => globalEnabled,
    getExtensionOrigin: () => 'chrome-extension://nudge-ext-id',
    contentScriptFiles: ['content.js'],
    tabs: {
      get: async (tabId) => {
        const t = tabsMap.get(tabId);
        if (!t) throw new Error('No tab');
        return { id: t.id, url: t.url, active: t.active, status: 'complete' };
      },
      query: async (q) => {
        return Array.from(tabsMap.values())
          .filter((t) => (q.active ? t.active : true))
          .map((t) => ({ id: t.id, url: t.url, active: t.active, status: 'complete' }));
      },
      sendMessage: async (tabId, message) => {
        const t = tabsMap.get(tabId);
        if (!t || !t.hasScript) throw new Error('Receiving end does not exist');
        if (message.type === 'PING') {
          return { ok: true, enabled: t.overlayActive, globalEnabled, hiddenLocally: t.hiddenLocally };
        }
        if (message.type === 'SYNC_GLOBAL_COMPANION') {
          const target = Boolean(message.enabled);
          syncMessages.push({ tabId, enabled: target });
          if (!target) {
            t.hiddenLocally = false;
            t.overlayActive = false;
          } else if (!t.hiddenLocally) {
            t.overlayActive = true;
          }
          return {
            ok: true,
            status: {
              enabled: t.overlayActive,
              globalEnabled: target,
              hiddenLocally: t.hiddenLocally,
              sleeping: false,
              actionsCount: 5,
              url: t.url,
              tabScopeId: `scope-${t.id}`,
              dictationTargetValid: false,
            },
          };
        }
        return { ok: false };
      },
    },
    scripting: {
      executeScript: async ({ target, files }) => {
        assert.deepEqual(files, ['content.js']);
        scriptInjections.push(target.tabId);
        if (nextInjectDelayMs > 0) {
          await new Promise((r) => setTimeout(r, nextInjectDelayMs));
        }
        const t = tabsMap.get(target.tabId);
        if (t) t.hasScript = true;
      },
    },
  });

  // Scenario 1: Enable on website A via background message handler (persists & injects)
  const bgTabsApi = {
    query: async () => [{ id: 1, url: 'https://site-a.example.com/', active: true }],
    get: async (tabId: number) => {
      const t = tabsMap.get(tabId)!;
      return { id: t.id, url: t.url, active: t.active, status: 'complete' };
    },
  } as unknown as typeof chrome.tabs;

  const enableRes = await handleBackgroundMessage(
    { type: 'SYNC_GLOBAL_COMPANION', enabled: true, tabId: 1 },
    { id: 'nudge-ext-id', url: 'chrome-extension://nudge-ext-id/sidepanel.html' },
    {
      runtimeId: 'nudge-ext-id',
      extensionBaseUrl: 'chrome-extension://nudge-ext-id/',
      confirmationStore: new BrowserConfirmationStore(),
      tabsApi: bgTabsApi,
      syncCoordinator: coordinator,
      setGlobalCompanionEnabled: async (val) => {
        globalEnabled = val;
      },
    }
  );
  await new Promise((r) => setTimeout(r, 10)); // allow background syncAllEligibleTabs
  assert.equal(enableRes.ok, true);
  assert.equal(globalEnabled, true);
  assert.equal(tabsMap.get(1)?.overlayActive, true);
  // Scenario 4 (pre-existing tab 2 opened before reload) was auto-recovered in background too!
  assert.equal(tabsMap.get(2)?.hasScript, true);
  assert.equal(tabsMap.get(2)?.overlayActive, true);
  // Restricted tab 3 (chrome://extensions/) was never injected
  assert.equal(scriptInjections.includes(3), false);

  // Security check: content scripts cannot spoof SYNC_GLOBAL_COMPANION
  const spoofRes = await handleBackgroundMessage(
    { type: 'SYNC_GLOBAL_COMPANION', enabled: false },
    { id: 'nudge-ext-id', tab: { id: 1, url: 'https://site-a.example.com/' } },
    {
      runtimeId: 'nudge-ext-id',
      extensionBaseUrl: 'chrome-extension://nudge-ext-id/',
      confirmationStore: new BrowserConfirmationStore(),
      syncCoordinator: coordinator,
    }
  );
  assert.equal(spoofRes.ok, false);
  assert.equal(spoofRes.reason, 'privileged_extension_page_required');

  // Scenario 2: Navigate to website B in same tab 1 (full reload drops content script -> safe re-inject)
  const tab1 = tabsMap.get(1)!;
  tab1.url = 'https://site-b.example.com/articles';
  tab1.hasScript = false;
  tab1.overlayActive = false;
  const navRes = await coordinator.syncTab(1);
  assert.equal(navRes.ok, true);
  assert.equal(navRes.state, 'injected_and_synced');
  assert.equal(tab1.overlayActive, true);

  // Scenario 3: Open website C in new tab 4 while globalEnabled === true
  tabsMap.set(4, {
    id: 4,
    url: 'https://site-c.example.net/',
    active: true,
    hasScript: false,
    overlayActive: false,
    hiddenLocally: false,
  });
  // Simulate concurrent onActivated + onUpdated firing together (Scenario 8: zero duplicate injection)
  nextInjectDelayMs = 15;
  const injectionsBefore4 = scriptInjections.filter((id) => id === 4).length;
  const [r4a, r4b] = await Promise.all([coordinator.syncTab(4), coordinator.syncTab(4)]);
  nextInjectDelayMs = 0;
  assert.equal(r4a.ok && r4b.ok, true);
  assert.equal(
    scriptInjections.filter((id) => id === 4).length - injectionsBefore4,
    1,
    'Serialized per-tab lock + PING check must inject content.js at most once'
  );
  assert.equal(tabsMap.get(4)?.overlayActive, true);

  // Scenario 6: Temporarily hide overlay on tab 4 (local only) -> globalEnabled stays true!
  const tab4 = tabsMap.get(4)!;
  tab4.hiddenLocally = true;
  tab4.overlayActive = false;
  const syncAfterLocalHide = await coordinator.syncTab(4);
  assert.equal(syncAfterLocalHide.ok, true);
  assert.equal(tabsMap.get(4)?.overlayActive, false, 'Local hide must persist while staying on same URL');
  assert.equal(globalEnabled, true, 'Local hide must NOT turn off global Nudge');

  // Scenario 5: Reloading webpage 4 creates a fresh page state (hiddenLocally resets -> overlay auto-restores)
  tab4.hasScript = false;
  tab4.hiddenLocally = false;
  const reloadRes = await coordinator.syncTab(4);
  assert.equal(reloadRes.ok, true);
  assert.equal(tabsMap.get(4)?.overlayActive, true);

  // Unsupported page returns clear state without injecting (English default + optional Vietnamese)
  const restrictedRes = await coordinator.syncTab(3);
  assert.equal(restrictedRes.ok, false);
  assert.equal(restrictedRes.state, 'unsupported');
  assert.match(restrictedRes.errorMessage || '', /Browser internal pages/);
  assert.match(
    evaluateTabEligibility('chrome://settings', undefined, 'vi').userMessage || '',
    /Trang nội bộ của trình duyệt/
  );

  // Scenario 7: Disable Nudge globally -> turns off active tabs and does NOT inject idle tabs
  tabsMap.set(5, {
    id: 5,
    url: 'https://idle-never-injected.example.com/',
    active: false,
    hasScript: false,
    overlayActive: false,
    hiddenLocally: false,
  });
  globalEnabled = false;
  const allOff = await coordinator.syncAllEligibleTabs(false);
  assert.equal(tabsMap.get(1)?.overlayActive, false);
  assert.equal(tabsMap.get(2)?.overlayActive, false);
  assert.equal(tabsMap.get(4)?.overlayActive, false);
  const tab5Result = allOff.find((r) => r.tabId === 5);
  assert.equal(tab5Result?.state, 'disabled_idle');
  assert.equal(scriptInjections.includes(5), false, 'Disabled state must never inject idle tabs');
});

test('Cross-tab sync fails when a live content script does not acknowledge the request', async () => {
  const existingScriptCoordinator = new TabCompanionSyncCoordinator({
    getGlobalEnabled: async () => false,
    getExtensionOrigin: () => 'chrome-extension://nudge-ext-id',
    tabs: {
      get: async () => ({ id: 42, url: 'https://sync-failure.example/', status: 'complete' }),
      sendMessage: async (_tabId, message) => {
        if (message.type === 'PING') return { ok: true };
        throw new Error('Receiving end disconnected during sync');
      },
    },
  });

  const existingResult = await existingScriptCoordinator.syncTab(42, {
    overrideGlobalEnabled: true,
  });
  assert.equal(existingResult.ok, false);
  assert.equal(existingResult.state, 'sync_failed');
  assert.equal(existingResult.injected, false);
  assert.match(existingResult.errorMessage ?? '', /did not acknowledge/);

  let injected = false;
  const injectedScriptCoordinator = new TabCompanionSyncCoordinator({
    getGlobalEnabled: async () => false,
    getExtensionOrigin: () => 'chrome-extension://nudge-ext-id',
    tabs: {
      get: async () => ({ id: 43, url: 'https://sync-failure-after-injection.example/', status: 'complete' }),
      sendMessage: async (_tabId, message) => {
        if (message.type === 'PING') return injected ? { ok: true } : undefined;
        return undefined;
      },
    },
    scripting: {
      executeScript: async () => {
        injected = true;
      },
    },
  });

  const injectedResult = await injectedScriptCoordinator.syncTab(43, {
    overrideGlobalEnabled: true,
  });
  assert.equal(injectedResult.ok, false);
  assert.equal(injectedResult.state, 'sync_failed');
  assert.equal(injectedResult.injected, true);
  assert.match(injectedResult.errorMessage ?? '', /did not acknowledge/);
});

test('Side Panel sync_failed recovery: runs 1 bounded direct injection/sync without misclassifying eligible tabs as restricted', async () => {
  // 1. Transient sync_failed on an eligible page (background pinged old script, sync threw)
  //    must recover via 1 direct Side Panel injection + command, preserving globalEnabled.
  let persistedGlobalEnabled = true;
  let injected = false;
  let directRecoveryCalls = 0;

  const coordinator = new TabCompanionSyncCoordinator({
    getGlobalEnabled: async () => persistedGlobalEnabled,
    getExtensionOrigin: () => 'chrome-extension://nudge-ext-id',
    tabs: {
      get: async () => ({ id: 51, url: 'https://eligible.example.com/', status: 'complete' }),
      sendMessage: async (_tabId, message) => {
        if (message.type === 'PING') return { ok: true };
        throw new Error('Transient disconnect during background sync');
      },
    },
  });

  const syncRes = (await handleBackgroundMessage(
    { type: 'SYNC_GLOBAL_COMPANION', tabId: 51 },
    { id: 'nudge-ext-id', url: 'chrome-extension://nudge-ext-id/sidepanel.html' },
    {
      runtimeId: 'nudge-ext-id',
      extensionBaseUrl: 'chrome-extension://nudge-ext-id/',
      confirmationStore: new BrowserConfirmationStore(),
      syncCoordinator: coordinator,
      setGlobalCompanionEnabled: async (val) => {
        persistedGlobalEnabled = val;
      },
    }
  )) as SidePanelSyncResponse;

  assert.equal(syncRes.ok, false);
  assert.equal(syncRes.syncResult?.state, 'sync_failed');
  assert.equal(classifySidePanelSyncResponse(syncRes, 'en').disposition, 'recover');
  assert.equal(classifySidePanelSyncResponse(syncRes, 'vi').disposition, 'recover');

  const recoveredStatus: ExtensionMessage['status'] = {
    enabled: true,
    globalEnabled: true,
    hiddenLocally: false,
    sleeping: false,
    compact: true,
    viewMode: 'home',
    url: 'https://eligible.example.com/',
    activeGoal: null,
  };

  const resolvedRecovered = await resolveActiveTabStatusSync(syncRes, 'en', async () => {
    directRecoveryCalls += 1;
    injected = true;
    return { ok: true, status: recoveredStatus };
  });

  assert.equal(directRecoveryCalls, 1);
  assert.equal(injected, true);
  assert.equal(resolvedRecovered.recoveryAttempted, true);
  assert.equal(resolvedRecovered.restrictionMessage, null);
  assert.equal(resolvedRecovered.syncErrorMessage, null);
  assert.equal(resolvedRecovered.status?.enabled, true);
  assert.equal(persistedGlobalEnabled, true);

  // 2. If the single direct recovery attempt also fails during Enable, fail truthfully in
  //    EN and VI, keep globalEnabled intact, never mark the page Restricted, and do not retry.
  let enableRecoveryCalls = 0;
  const enableSyncRes = (await handleBackgroundMessage(
    { type: 'SYNC_GLOBAL_COMPANION', enabled: true, tabId: 51 },
    { id: 'nudge-ext-id', url: 'chrome-extension://nudge-ext-id/sidepanel.html' },
    {
      runtimeId: 'nudge-ext-id',
      extensionBaseUrl: 'chrome-extension://nudge-ext-id/',
      confirmationStore: new BrowserConfirmationStore(),
      syncCoordinator: coordinator,
      setGlobalCompanionEnabled: async (val) => {
        persistedGlobalEnabled = val;
      },
    }
  )) as SidePanelSyncResponse;

  const failedRecoveryEn = await recoverSidePanelEnableSync(enableSyncRes, 'en', async () => {
    enableRecoveryCalls += 1;
    return {
      ok: false,
      restricted: false,
      temporaryFailure: true,
      errorMessage: 'Could not connect to the page content. Reload the page and try again.',
    } satisfies SidePanelDirectRecoveryResult;
  });

  assert.equal(enableRecoveryCalls, 1);
  assert.equal(failedRecoveryEn.recoveryAttempted, true);
  assert.equal(failedRecoveryEn.status, undefined);
  assert.equal(failedRecoveryEn.restrictionMessage, null);
  assert.equal(failedRecoveryEn.syncErrorMessage, directRecoveryFailureMessage('en'));
  assert.match(failedRecoveryEn.syncErrorMessage ?? '', /remains enabled/i);
  assert.match(failedRecoveryEn.syncErrorMessage ?? '', /try again/i);
  assert.equal(persistedGlobalEnabled, true);

  const failedRecoveryVi = await recoverSidePanelEnableSync(enableSyncRes, 'vi', async () => null);
  assert.equal(failedRecoveryVi.restrictionMessage, null);
  assert.equal(failedRecoveryVi.syncErrorMessage, directRecoveryFailureMessage('vi'));
  assert.match(failedRecoveryVi.syncErrorMessage ?? '', /vẫn đang bật/i);
  assert.match(failedRecoveryVi.syncErrorMessage ?? '', /thử lại/i);

  // 3. Truly restricted pages still classify as restricted in EN & VI and skip recovery.
  const restrictedCases: Array<{ tabId: number; url: string; viMatch: RegExp; enMatch: RegExp }> = [
    {
      tabId: 52,
      url: 'chrome://extensions/',
      enMatch: /Browser internal pages/,
      viMatch: /Trang nội bộ của trình duyệt/,
    },
    {
      tabId: 53,
      url: 'https://chromewebstore.google.com/detail/example',
      enMatch: /Chrome Web Store blocks/,
      viMatch: /Chrome Web Store chặn/,
    },
    {
      tabId: 54,
      url: '',
      enMatch: /Waiting for page to load/,
      viMatch: /Đang chờ trang tải/,
    },
  ];

  for (const rc of restrictedCases) {
    const restrictedCoord = new TabCompanionSyncCoordinator({
      getGlobalEnabled: async () => true,
      getExtensionOrigin: () => 'chrome-extension://nudge-ext-id',
      tabs: {
        get: async () => ({ id: rc.tabId, url: rc.url, status: 'complete' }),
      },
    });
    const rRes = (await handleBackgroundMessage(
      { type: 'SYNC_GLOBAL_COMPANION', tabId: rc.tabId },
      { id: 'nudge-ext-id', url: 'chrome-extension://nudge-ext-id/sidepanel.html' },
      {
        runtimeId: 'nudge-ext-id',
        extensionBaseUrl: 'chrome-extension://nudge-ext-id/',
        confirmationStore: new BrowserConfirmationStore(),
        syncCoordinator: restrictedCoord,
      }
    )) as SidePanelSyncResponse;

    let restrictedRecoverCalls = 0;
    const enRestricted = await resolveActiveTabStatusSync(rRes, 'en', async () => {
      restrictedRecoverCalls += 1;
      return null;
    });
    const viRestricted = await resolveActiveTabStatusSync(rRes, 'vi', async () => {
      restrictedRecoverCalls += 1;
      return null;
    });

    assert.equal(restrictedRecoverCalls, 0);
    assert.equal(enRestricted.recoveryAttempted, false);
    assert.equal(enRestricted.syncErrorMessage, null);
    assert.match(enRestricted.restrictionMessage ?? '', rc.enMatch);
    assert.match(viRestricted.restrictionMessage ?? '', rc.viMatch);
  }

  // file:// access denied must also classify as restricted without recovery and localize to EN & VI
  const fileDeniedCoord = new TabCompanionSyncCoordinator({
    getGlobalEnabled: async () => true,
    getExtensionOrigin: () => 'chrome-extension://nudge-ext-id',
    tabs: {
      get: async () => ({ id: 55, url: 'file:///C:/demo/page.html', status: 'complete' }),
    },
    scripting: {
      executeScript: async () => {
        throw new Error('Cannot access contents of url "file:///C:/demo/page.html". Extension manifest must request permission');
      },
    },
  });
  const fileRes = (await handleBackgroundMessage(
    { type: 'SYNC_GLOBAL_COMPANION', tabId: 55 },
    { id: 'nudge-ext-id', url: 'chrome-extension://nudge-ext-id/sidepanel.html' },
    {
      runtimeId: 'nudge-ext-id',
      extensionBaseUrl: 'chrome-extension://nudge-ext-id/',
      confirmationStore: new BrowserConfirmationStore(),
      syncCoordinator: fileDeniedCoord,
    }
  )) as SidePanelSyncResponse;

  let fileRecoverCalls = 0;
  const fileEn = await resolveActiveTabStatusSync(fileRes, 'en', async () => {
    fileRecoverCalls += 1;
    return null;
  });
  const fileVi = await resolveActiveTabStatusSync(fileRes, 'vi', async () => {
    fileRecoverCalls += 1;
    return null;
  });
  assert.equal(fileRecoverCalls, 0);
  assert.equal(fileEn.syncErrorMessage, null);
  assert.match(fileEn.restrictionMessage ?? '', /Allow access to file URLs/);
  assert.match(fileVi.restrictionMessage ?? '', /Cho phép truy cập URL tệp/);

  // 4. Globally disabled idle tabs stay off without triggering recovery or error banners
  let idleRecoverCalls = 0;
  const idleResolved = await resolveActiveTabStatusSync(
    {
      ok: true,
      syncResult: { state: 'disabled_idle', eligibility: { reasonCode: 'ok', userMessage: 'Web page supported.' } },
    },
    'en',
    async () => {
      idleRecoverCalls += 1;
      return null;
    }
  );
  assert.equal(idleRecoverCalls, 0);
  assert.equal(idleResolved.recoveryAttempted, false);
  assert.equal(idleResolved.restrictionMessage, null);
  assert.equal(idleResolved.syncErrorMessage, null);
});

test('Bounded accessibility retry: classifies results, localizes affordance copy, and reuses existing paths', () => {
  const status: ExtensionMessage['status'] = {
    enabled: true,
    globalEnabled: true,
    hiddenLocally: false,
    sleeping: false,
    compact: true,
    viewMode: 'home',
    url: 'https://eligible.example.com/',
    activeGoal: null,
  };

  const success = resolveSidePanelRetry({ ok: true, status }, 'en');
  assert.equal(success.status, status);
  assert.equal(success.restrictionMessage, null);
  assert.equal(success.syncErrorMessage, null);

  const failedStatus = resolveSidePanelRetry({ ok: false, status }, 'en');
  assert.equal(failedStatus.status, undefined);
  assert.equal(failedStatus.restrictionMessage, null);
  assert.equal(failedStatus.syncErrorMessage, directRecoveryFailureMessage('en'));

  const restricted = resolveSidePanelRetry(
    { ok: false, restricted: true, errorMessage: 'This page is restricted.' },
    'en'
  );
  assert.equal(restricted.status, undefined);
  assert.equal(restricted.restrictionMessage, 'This page is restricted.');
  assert.equal(restricted.syncErrorMessage, null);

  const failedVi = resolveSidePanelRetry(null, 'vi');
  assert.equal(failedVi.restrictionMessage, null);
  assert.equal(failedVi.syncErrorMessage, directRecoveryFailureMessage('vi'));

  assert.match(directRecoveryFailureMessage('en'), /Retry connection/i);
  assert.match(directRecoveryFailureMessage('en'), /Select gesture/i);
  assert.match(directRecoveryFailureMessage('vi'), /Thử kết nối lại/);
  assert.match(directRecoveryFailureMessage('vi'), /cử chỉ Chọn/);
});

test('Side Panel retry source contracts: one bounded direct sync, accessible button, Select gesture, and consent isolation', () => {
  const sidepanelSrc = readFileSync(resolve('src/sidepanel/main.ts'), 'utf8');
  const retryIdx = sidepanelSrc.indexOf('async function retryActiveTabConnection()');
  const retryEndIdx = sidepanelSrc.indexOf('async function emitCommand(', retryIdx);
  assert.ok(retryIdx > 0 && retryEndIdx > retryIdx);
  const retryBlock = sidepanelSrc.slice(retryIdx, retryEndIdx);
  assert.equal((retryBlock.match(/sendToActiveTab\(/g) || []).length, 1);
  assert.match(retryBlock, /SYNC_GLOBAL_COMPANION/);
  assert.match(retryBlock, /enabled: true/);
  assert.match(retryBlock, /tabRetryInFlight/);
  assert.match(retryBlock, /retryGen !== tabRetryGeneration/);
  assert.match(retryBlock, /tabRetryInFlight = false/);
  assert.equal(retryBlock.includes('getUserMedia'), false);
  assert.equal(retryBlock.includes('startCamera'), false);
  assert.equal(retryBlock.includes('voiceController.start'), false);
  assert.equal(retryBlock.includes('confirmationToken'), false);

  const emitIdx = sidepanelSrc.indexOf('async function emitCommand(');
  const emitEndIdx = sidepanelSrc.indexOf('function pushGestureFeedbackSnapshot(', emitIdx);
  const emitBlock = sidepanelSrc.slice(emitIdx, emitEndIdx);
  assert.match(emitBlock, /cmd === 'SELECT' && tabSyncFailureMessage/);
  assert.match(emitBlock, /retryActiveTabConnection\(\)/);

  const buttonIdx = sidepanelSrc.indexOf('btnTabLocalAction.onclick = async () =>');
  const buttonEndIdx = sidepanelSrc.indexOf('btnApplyVoiceSuggestion.onclick', buttonIdx);
  const buttonBlock = sidepanelSrc.slice(buttonIdx, buttonEndIdx);
  assert.match(buttonBlock, /tabSyncFailureMessage/);
  assert.match(buttonBlock, /retryActiveTabConnection\(\)/);
  assert.match(buttonBlock, /tabRestrictionMessage \|\| !globalCompanionEnabled/);

  const syncFailureIdx = sidepanelSrc.indexOf('tabSyncText.textContent = tabSyncFailureMessage;');
  assert.ok(syncFailureIdx > 0);
  const syncFailureBlock = sidepanelSrc.slice(syncFailureIdx, syncFailureIdx + 600);
  assert.match(syncFailureBlock, /Retry connection/);
  assert.match(syncFailureBlock, /Thử kết nối lại/);
  assert.match(syncFailureBlock, /aria-busy/);
  assert.match(syncFailureBlock, /Select gesture/);

  const voiceIdx = sidepanelSrc.indexOf('async function toggleVoiceListening(');
  const voiceEndIdx = sidepanelSrc.indexOf('async function setVoiceModeExplicit(', voiceIdx);
  const voiceBlock = sidepanelSrc.slice(voiceIdx, voiceEndIdx);
  assert.match(voiceBlock, /if \(tabSyncFailureMessage\)/);

  const html = readFileSync(resolve('sidepanel.html'), 'utf8');
  assert.match(html, /id="tab-sync-banner"[^>]*role="status"/);
  assert.match(html, /id="btn-tab-local-action"[^>]*type="button"/);
});

test('Task 1 & 2 Source Contracts: metrics removed, singleton & PING guarded, and mic never auto-activates on sync', () => {
  const overlayUiSrc = readFileSync(resolve('src/content/overlayUI.ts'), 'utf8');
  assert.equal(overlayUiSrc.includes('nudge-metrics'), false);
  assert.equal(overlayUiSrc.includes('Ước tính gọn'), false);
  assert.equal(overlayUiSrc.includes('Ước tính bước'), false);
  assert.equal(overlayUiSrc.includes('Hiển thị:'), false);
  assert.equal(overlayUiSrc.includes('Lệnh:'), false);
  assert.equal(overlayUiSrc.includes('deduplicateDomArtifacts'), true);

  const contentSrc = readFileSync(resolve('src/content/index.ts'), 'utf8');
  assert.equal(contentSrc.includes("Symbol.for('nudge.companion.controller.singleton.v1')"), true);
  assert.equal(contentSrc.includes("msg.type === 'PING'"), true);
  assert.equal(contentSrc.includes('COMPANION_STATUS_CHANGED'), true);
  assert.equal(contentSrc.includes('hideLocally'), true);
  assert.equal(contentSrc.includes('disableGlobally'), true);

  // activateOverlay and applyGlobalSync must never auto-enable microphone
  const activateIdx = contentSrc.indexOf('private async activateOverlay()');
  const activateEndIdx = contentSrc.indexOf('private async deactivateOverlay()', activateIdx);
  assert.ok(activateIdx > 0 && activateEndIdx > activateIdx);
  const activateBlock = contentSrc.slice(activateIdx, activateEndIdx);
  assert.equal(activateBlock.includes('getUserMedia'), false);
  assert.equal(activateBlock.includes('toggleVoiceFromOverlay'), false);
  assert.equal(activateBlock.includes('standaloneVoiceController?.start'), false);

  const sidepanelSrc = readFileSync(resolve('src/sidepanel/main.ts'), 'utf8');
  const syncIdx = sidepanelSrc.indexOf('async function syncActiveTabStatus()');
  const syncEndIdx = sidepanelSrc.indexOf('function updateVoiceConflictUi(', syncIdx);
  assert.ok(syncIdx > 0 && syncEndIdx > syncIdx);
  const syncBlock = sidepanelSrc.slice(syncIdx, syncEndIdx);
  assert.equal(syncBlock.includes('toggleVoiceListening'), false);
  assert.equal(syncBlock.includes('voiceController.start'), false);
  assert.equal(syncBlock.includes('startCamera'), false);
  assert.equal(syncBlock.includes('resolveActiveTabStatusSync'), true);

  const toggleIdx = sidepanelSrc.indexOf('btnToggleOverlay.onclick = async () =>');
  const toggleEndIdx = sidepanelSrc.indexOf('btnPauseWake.onclick = async () =>', toggleIdx);
  assert.ok(toggleIdx > 0 && toggleEndIdx > toggleIdx);
  const toggleBlock = sidepanelSrc.slice(toggleIdx, toggleEndIdx);
  assert.equal(toggleBlock.includes('recoverSidePanelEnableSync'), true);
  assert.equal(toggleBlock.includes('toggleVoiceListening'), false);
  assert.equal(toggleBlock.includes('voiceController.start'), false);
  assert.equal(toggleBlock.includes('startCamera'), false);

  const voiceIdx = sidepanelSrc.indexOf('async function toggleVoiceListening(');
  const voiceEndIdx = sidepanelSrc.indexOf('async function setVoiceModeExplicit(', voiceIdx);
  assert.ok(voiceIdx > 0 && voiceEndIdx > voiceIdx);
  const voiceBlock = sidepanelSrc.slice(voiceIdx, voiceEndIdx);
  assert.equal(voiceBlock.includes('if (tabSyncFailureMessage)'), true);

  const syncRecoverySrc = readFileSync(resolve('src/sidepanel/syncRecovery.ts'), 'utf8');
  assert.equal(syncRecoverySrc.includes('getUserMedia'), false);
  assert.equal(syncRecoverySrc.includes('startCamera'), false);
  assert.equal(syncRecoverySrc.includes('voiceController'), false);
  assert.equal(syncRecoverySrc.includes('confirmationToken'), false);
  assert.equal(syncRecoverySrc.includes('EXECUTE_BROWSER_INTENT'), false);
});

test('English-First Localization: defaults to English + en-US and preserves Vietnamese secondary option', async () => {
  assert.equal(DEFAULT_UI_LANGUAGE, 'en');
  assert.equal(DEFAULT_VOICE_SETTINGS.language, 'en-US');
  assert.equal(await loadUiLanguage(), 'en');

  const viRe =
    /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđÀÁẠẢÃÂẦẤẬẨẪĂẰẮẶẲẴÈÉẸẺẼÊỀẾỆỂỄÌÍỊỈĨÒÓỌỎÕÔỒỐỘỔỖƠỜỚỢỞỠÙÚỤỦŨƯỪỨỰỬỮỲÝỴỶỸĐ]/;
  for (const [k, v] of Object.entries(SIDEPANEL_STRINGS.en)) {
    assert.equal(viRe.test(v), false, `English string "${k}" must not contain Vietnamese characters: ${v}`);
  }
  assert.ok(SIDEPANEL_STRINGS.vi.tabHome === 'Trang chủ');

  const mem = new Map<string, string>();
  const prevStorage = (globalThis as { localStorage?: unknown }).localStorage;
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
    assert.equal(await loadUiLanguage(), 'en');
    await saveUiLanguage('vi');
    assert.equal(await loadUiLanguage(), 'vi');
    await saveUiLanguage('en');
    assert.equal(await loadUiLanguage(), 'en');
  } finally {
    if (prevStorage === undefined) delete (globalThis as { localStorage?: unknown }).localStorage;
    else (globalThis as { localStorage?: unknown }).localStorage = prevStorage;
  }

  for (const htmlFile of ['index.html', 'permission.html', 'sandbox.html', 'sidepanel.html']) {
    const html = readFileSync(resolve(htmlFile), 'utf8');
    assert.match(html, /<html lang="en"/, `${htmlFile} must default to <html lang="en">`);
  }
  const manifest = readFileSync(resolve('public/manifest.json'), 'utf8');
  assert.equal(viRe.test(manifest), false, 'manifest.json must be English-first');
});

test('Production Resilience UI: OverlayUI and Side Panel expose accessible AI fallback status in EN & VI', () => {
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
      priorityItems: [makeActionItem(1, { label: 'Search' })],
      groups: [{ id: 'g1', title: 'Links', icon: '🔗', items: [makeActionItem(2)] }],
      hasActiveIntent: false,
    });
    const baseState: OverlayRenderState = {
      enabled: true,
      compact: true,
      sleeping: false,
      viewMode: 'home',
      viewHeading: 'Page actions',
      viewSubtitle: 'Pick 1 of 5 choices',
      pageIntent: 'Browse',
      controlMode: 'two_motion',
      scanProgress: 0,
      focusIndex: 0,
      activeChoices: choices,
      keyboard: new ClusterKeyboardState(),
      keyboardOptions: [],
      riskPending: null,
      autoFillPending: null,
      activeIntentPlan: null,
      activeRoutingDecision: null,
      optionPickerPending: null,
      formReviewPending: null,
      aiStatus: {
        available: false,
        fallbackActive: true,
        reason: 'rate_limited',
        retryAfterMs: 9000,
        cooldownUntilMs: Date.now() + 9000,
        remainingRequests: 0,
        remainingTokens: 200,
        updatedAt: Date.now(),
      },
      metrics: {
        totalActionsOnPage: 10,
        visibleChoices: 5,
        reductionPct: 50,
        motionsUsed: 0,
        actionsCompleted: 0,
        estimatedStepSavingsPct: 0,
      },
      toastMessage: '',
    };

    ui.render(baseState);
    const host = fakeDoc.querySelectorAll(`#${HOST_ID}`)[0] as unknown as InstanceType<typeof FakeElement>;
    const shadow = host.shadowRoot!;
    const statusNodes = shadow.querySelectorAllByClass('nudge-ai-status');
    assert.equal(statusNodes.length, 1, 'compact overlay must still display accessible AI fallback status');
    assert.equal(statusNodes[0].className.includes('is-warning'), true);
    assert.equal(statusNodes[0].getAttribute('role'), 'status');
    assert.equal(statusNodes[0].getAttribute('aria-live'), 'polite');
    const enText = statusNodes[0].collectText();
    assert.match(enText, /standard matching/i);
    assert.match(enText, /~9s/);

    ui.render({ ...baseState, uiLang: 'vi' });
    const shadowVi = host.shadowRoot!;
    const viStatusNodes = shadowVi.querySelectorAllByClass('nudge-ai-status');
    assert.equal(viStatusNodes.length, 1);
    assert.match(viStatusNodes[0].collectText(), /khớp chuẩn/i);

    ui.render({ ...baseState, aiStatus: null });
    assert.equal(host.shadowRoot!.querySelectorAllByClass('nudge-ai-status').length, 0);
  } finally {
    if (prevDoc === undefined) delete (globalThis as { document?: unknown }).document;
    else (globalThis as { document?: unknown }).document = prevDoc;
  }

  const sidepanelHtml = readFileSync(resolve('sidepanel.html'), 'utf8');
  assert.match(sidepanelHtml, /id="ai-status-banner"[^>]*role="status"[^>]*aria-live="polite"/);

  const contentSrc = readFileSync(resolve('src/content/index.ts'), 'utf8');
  assert.equal(contentSrc.includes('refreshDOM(options: { allowAi?: boolean } = {})'), true);
  assert.equal(contentSrc.includes('this.cancelPendingIntentRequest()'), true);
  assert.equal(contentSrc.includes('isAbortError(err)'), true);
  assert.equal(contentSrc.includes('nonTextInputTypes'), true);
});

test('Reduced Motion Accessibility: honors prefers-reduced-motion while preserving gesture feedback and focus navigation', () => {
  const prevWin = (globalThis as { window?: unknown }).window;
  const prevDoc = (globalThis as { document?: unknown }).document;
  const { FakeElement, body, fakeDoc } = makeFakeDomEnvironment();
  let scrollCalls: Array<ScrollIntoViewOptions | boolean | undefined> = [];

  class ScrollableFakeElement extends FakeElement {
    getBoundingClientRect() {
      return { top: -120, bottom: -40, left: 20, right: 160, width: 140, height: 80 };
    }
    scrollIntoView(opts?: ScrollIntoViewOptions | boolean) {
      scrollCalls.push(opts);
    }
    querySelector(selector: string): FakeElement | null {
      if (selector.startsWith('#')) {
        return this.getElementById(selector.slice(1));
      }
      if (selector.startsWith('.')) {
        return this.querySelectorAllByClass(selector.slice(1))[0] ?? null;
      }
      return null;
    }
    after(...nodes: Array<FakeElement | string>): void {
      if (!this.parentElement) return;
      const parent = this.parentElement;
      const idx = parent.children.indexOf(this);
      if (idx < 0) return;
      const inserted: FakeElement[] = [];
      for (const n of nodes) {
        if (typeof n !== 'string') {
          n.remove();
          n.parentElement = parent;
          inserted.push(n);
        }
      }
      parent.children.splice(idx + 1, 0, ...inserted);
    }
  }

  fakeDoc.createElement = (tag: string) => new ScrollableFakeElement(tag);

  let reducedMatch = false;
  (globalThis as { document?: unknown }).document = fakeDoc;
  (globalThis as { window?: unknown }).window = {
    innerHeight: 800,
    matchMedia: (query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)' ? reducedMatch : false,
    }),
  };

  try {
    // 1. Default motion preference preserves smooth scrolling & default ring transitions
    reducedMatch = false;
    assert.equal(prefersReducedMotion(), false);
    assert.equal(getScrollBehavior(), 'smooth');
    assert.equal(getMotionTransition('all 120ms ease'), 'all 120ms ease');

    const targetDefault = new ScrollableFakeElement('BUTTON');
    body.appendChild(targetDefault as unknown as InstanceType<typeof FakeElement>);

    const ui = new OverlayUI(
      () => {},
      () => {},
      () => {}
    );
    ui.highlightTarget(targetDefault as unknown as HTMLElement);
    const ring = fakeDoc.querySelectorAll(`#${HIGHLIGHT_RING_ID}`)[0] as unknown as InstanceType<typeof FakeElement>;
    assert.equal(ring.style.transition, 'all 120ms ease');
    assert.deepEqual(scrollCalls.at(-1), { behavior: 'smooth', block: 'center' });

    // 2. Reduced motion switches scrollIntoView to 'auto' and disables ring transition
    reducedMatch = true;
    assert.equal(prefersReducedMotion(), true);
    assert.equal(getScrollBehavior(), 'auto');
    assert.equal(getMotionTransition('all 120ms ease'), 'none');

    ui.highlightTarget(targetDefault as unknown as HTMLElement);
    assert.equal(ring.style.transition, 'none');
    assert.equal(ring.style.display, 'block');
    assert.deepEqual(scrollCalls.at(-1), { behavior: 'auto', block: 'center' });

    // 3. Gesture hold meter, single-switch scan progress bar, and focused card markers stay intact
    const choices = buildHomeChoices({
      priorityItems: [makeActionItem(1, { label: 'Search' })],
      groups: [{ id: 'g1', title: 'Links', icon: '🔗', items: [makeActionItem(2)] }],
      hasActiveIntent: false,
    });

    ui.render({
      enabled: true,
      compact: false,
      sleeping: false,
      viewMode: 'home',
      viewHeading: 'Page actions',
      viewSubtitle: 'Pick 1 of 5 choices',
      pageIntent: 'Browse',
      controlMode: 'single_switch',
      scanProgress: 0.64,
      focusIndex: 2,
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
        phase: 'holding_long',
        controlMode: 'single_switch',
        progress: 0.75,
        signalRatio: 0.9,
        label: 'Hold blink',
        actionLabel: 'Back',
        detail: 'Keep holding for Back',
        timestamp: 1000,
      },
      metrics: {
        totalActionsOnPage: 10,
        visibleChoices: 5,
        reductionPct: 50,
        motionsUsed: 0,
        actionsCompleted: 0,
        estimatedStepSavingsPct: 0,
      },
      toastMessage: '',
    });

    const host = fakeDoc.querySelectorAll(`#${HOST_ID}`)[0] as unknown as InstanceType<typeof FakeElement>;
    const shadow = host.shadowRoot!;
    const styleEl = shadow.children.find((c) => c.tagName === 'STYLE');
    assert.ok(styleEl);
    assert.match(styleEl.textContent, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
    assert.match(styleEl.textContent, /\.nudge-scan-fill[\s\S]*\.nudge-card[\s\S]*\.nudge-gesture-meter-fill/);

    const scanFill = shadow.querySelectorAllByClass('nudge-scan-fill')[0];
    assert.equal(scanFill.style.width, '64%');

    const meterFill = shadow.querySelectorAllByClass('nudge-gesture-meter-fill')[0];
    assert.equal(meterFill.style.width, '75%');
    const meterPct = shadow.querySelectorAllByClass('nudge-gesture-meter-pct')[0];
    assert.equal(meterPct.textContent, '75%');

    const cards = shadow.querySelectorAllByClass('nudge-card');
    assert.equal(cards[2].className.includes('is-focused'), true);
    assert.equal(cards[2].getAttribute('aria-current'), 'true');
  } finally {
    if (prevWin === undefined) delete (globalThis as { window?: unknown }).window;
    else (globalThis as { window?: unknown }).window = prevWin;
    if (prevDoc === undefined) delete (globalThis as { document?: unknown }).document;
    else (globalThis as { document?: unknown }).document = prevDoc;
  }

  // 4. Side panel CSS & content script source checks
  const sidepanelCss = readFileSync(resolve('src/sidepanel/styles.css'), 'utf8');
  assert.match(sidepanelCss, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  assert.match(sidepanelCss, /\.progress-fill[\s\S]*transition:\s*none/);

  const contentSrc = readFileSync(resolve('src/content/index.ts'), 'utf8');
  assert.equal(contentSrc.includes("behavior: 'smooth'"), false);
  assert.equal(contentSrc.includes('getScrollBehavior()'), true);

  const overlayUiSrc = readFileSync(resolve('src/content/overlayUI.ts'), 'utf8');
  assert.equal(overlayUiSrc.includes("behavior: 'smooth'"), false);
  assert.equal(overlayUiSrc.includes('getScrollBehavior()'), true);
  assert.equal(overlayUiSrc.includes('getMotionTransition('), true);
});


