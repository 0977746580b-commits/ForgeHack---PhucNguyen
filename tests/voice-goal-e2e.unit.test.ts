import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { WebSpeechVoiceController, type SpeechRecognitionLike } from '../src/shared/voiceController';
import { VoiceInteractionCoordinator, type VoiceExecutionContext } from '../src/content/voiceCoordinator';
import { routeUserIntent } from '../src/shared/intentRouter';
import { compileDeterministicIntent } from '../src/shared/intentCompiler';
import {
  buildIntentWorkspaceEntries,
  buildRoutingClarificationEntries,
} from '../src/content/restructurer';
import { buildWorkspaceChoices } from '../src/content/overlayViewModel';
import { ClusterKeyboardState } from '../src/content/clusterKeyboard';
import { OverlayUI } from '../src/content/overlayUI';
import { BrowserConfirmationStore } from '../src/background/intentAuthorization';
import { handleBackgroundMessage } from '../src/background/serviceWorker';
import type { DomSnapshot } from '../src/shared/intentTypes';
import type { AdaptiveActionItem } from '../src/shared/types';
import type {
  VoiceInterpretationInfo,
  VoiceTranscriptEnvelope,
} from '../src/shared/voiceTypes';

function makeForgeMartCatalogAndCheckoutSnapshot(): {
  snapshot: DomSnapshot;
  items: AdaptiveActionItem[];
} {
  const actions: DomSnapshot['actions'] = [
    {
      nudgeId: 'p-search',
      kind: 'input',
      label: 'Search products',
      rawLabel: 'Search products',
      category: 'search',
      fieldRole: 'search',
      filled: false,
      disabled: false,
      isRisky: false,
    },
    {
      nudgeId: 'btn-search',
      kind: 'button',
      label: 'Search',
      rawLabel: 'Search',
      category: 'search',
      filled: false,
      disabled: false,
      isRisky: false,
    },
    {
      nudgeId: 'p-category',
      kind: 'select',
      label: 'Category',
      rawLabel: 'Category',
      category: 'search',
      fieldRole: 'filter',
      filled: false,
      disabled: false,
      isRisky: false,
      options: [
        { index: 0, value: 'all', label: 'All categories', selected: true, disabled: false },
        { index: 1, value: 'audio', label: 'Audio', selected: false, disabled: false },
        { index: 2, value: 'accessories', label: 'Accessories', selected: false, disabled: false },
        { index: 3, value: 'furniture', label: 'Furniture', selected: false, disabled: false },
      ],
    },
    {
      nudgeId: 'p-sort',
      kind: 'select',
      label: 'Sort by',
      rawLabel: 'Sort by',
      category: 'search',
      fieldRole: 'sort',
      filled: false,
      disabled: false,
      isRisky: false,
      options: [
        { index: 0, value: 'relevance', label: 'Relevance', selected: true, disabled: false },
        { index: 1, value: 'price_asc', label: 'Price: Low to High', selected: false, disabled: false },
      ],
    },
    {
      nudgeId: 'sc-p-headphones',
      kind: 'button',
      label: 'Studio Wireless Headphones — Audio ($129)',
      rawLabel: 'Studio Wireless Headphones',
      category: 'primary',
      filled: false,
      disabled: false,
      isRisky: false,
    },
    {
      nudgeId: 'sc-p-lamp',
      kind: 'button',
      label: 'Minimalist Desk Lamp — Furniture ($49)',
      rawLabel: 'Minimalist Desk Lamp',
      category: 'primary',
      filled: false,
      disabled: false,
      isRisky: false,
    },
    {
      nudgeId: 'sc-p-stand',
      kind: 'button',
      label: 'Aluminum Laptop Stand — Accessories ($39)',
      rawLabel: 'Aluminum Laptop Stand',
      category: 'primary',
      filled: false,
      disabled: false,
      isRisky: false,
    },
    {
      nudgeId: 'c-name',
      kind: 'input',
      label: 'Full name',
      rawLabel: 'Full name',
      category: 'form',
      formId: 'checkout-form',
      required: true,
      filled: false,
      disabled: false,
      isRisky: false,
    },
    {
      nudgeId: 'c-phone',
      kind: 'input',
      label: 'Phone number',
      rawLabel: 'Phone number',
      category: 'form',
      formId: 'checkout-form',
      required: true,
      filled: false,
      disabled: false,
      isRisky: false,
    },
    {
      nudgeId: 'c-ship',
      kind: 'select',
      label: 'Shipping speed',
      rawLabel: 'Shipping speed',
      category: 'form',
      formId: 'checkout-form',
      filled: false,
      disabled: false,
      isRisky: false,
      options: [
        { index: 0, value: 'standard', label: 'Standard shipping', selected: true, disabled: false },
        { index: 1, value: 'express', label: 'Express shipping', selected: false, disabled: false },
      ],
    },
    {
      nudgeId: 'c-pay',
      kind: 'select',
      label: 'Payment method',
      rawLabel: 'Payment method',
      category: 'form',
      formId: 'checkout-form',
      filled: false,
      disabled: false,
      isRisky: false,
      options: [
        { index: 0, value: 'card', label: 'Credit Card', selected: true, disabled: false },
        { index: 1, value: 'cod', label: 'Cash on delivery', selected: false, disabled: false },
      ],
    },
    {
      nudgeId: 'btn-place-order',
      kind: 'button',
      label: 'Place Order',
      rawLabel: 'Place Order',
      category: 'risky',
      formId: 'checkout-form',
      filled: false,
      disabled: false,
      isRisky: true,
    },
  ];

  const items: AdaptiveActionItem[] = actions.map((a, idx) => ({
    nudgeId: a.nudgeId,
    label: a.label,
    hint: a.rawLabel,
    category: a.category,
    kind: a.kind,
    score: 80 - idx,
    isRisky: a.isRisky,
    formId: a.formId,
    required: a.required,
    filled: a.filled,
    checked: a.checked,
    options: a.options,
  }));

  return {
    snapshot: {
      snapshotId: 'snap-forgemart-e2e',
      tabScopeId: 'tab-forgemart',
      url: 'http://localhost:5173/sandbox.html',
      origin: 'http://localhost:5173',
      pathname: '/sandbox.html',
      title: 'ForgeMart Sandbox',
      capturedAt: 1000,
      headings: ['ForgeMart', 'Featured Products', 'Checkout Form'],
      actions,
    },
    items,
  };
}

function makeCoordinatorHarness() {
  const calls = {
    intentGoals: [] as string[],
    unclearGoals: [] as string[],
    confirmedRisky: 0,
    confirmedGoalProposals: 0,
    cancelled: 0,
    corrected: 0,
    motions: [] as string[],
    interpretations: [] as Array<VoiceInterpretationInfo | null>,
    notices: [] as Array<{ message: string; tone?: string }>,
  };

  const coordinator = new VoiceInteractionCoordinator({
    onSetIntentGoal: (goal) => {
      calls.intentGoals.push(goal);
    },
    onUnclearIntentGoal: (raw) => {
      calls.unclearGoals.push(raw);
    },
    onMotionCommand: (cmd) => {
      calls.motions.push(cmd);
    },
    onOpenIntentPicker: () => {},
    onClearIntent: () => {},
    onConfirmRisky: () => {
      calls.confirmedRisky++;
      return true;
    },
    onConfirmGoalProposal: () => {
      calls.confirmedGoalProposals++;
      return true;
    },
    onCancelPendingVoice: () => {
      calls.cancelled++;
    },
    onCorrectLastVoice: () => {
      calls.corrected++;
    },
    onInterpretationUpdated: (info) => {
      calls.interpretations.push(info);
    },
    onStopListening: () => {},
    onSwitchVoiceMode: () => {},
    onDictateText: () => true,
    onNotify: (message, tone) => {
      calls.notices.push({ message, tone });
    },
  });

  return { coordinator, calls };
}

function makeBaseCtx(overrides: Partial<VoiceExecutionContext> = {}): VoiceExecutionContext {
  return {
    enabled: true,
    sleeping: false,
    tabScopeId: 'tab-forgemart',
    currentUrl: 'http://localhost:5173/sandbox.html',
    uiLang: 'en',
    activeSessionId: 'voice-sess-e2e',
    activeVoiceMode: 'intent',
    viewMode: 'home',
    focusIndex: 0,
    confirmGateOpenedAt: 0,
    hasSelectedDictationTarget: false,
    selectedDictationTargetConnected: false,
    selectedDictationTargetSensitive: false,
    selectedDictationTargetReadOnly: true,
    selectedDictationTargetNudgeId: null,
    selectedDictationTargetSnapshotId: null,
    currentSnapshotId: 'snap-forgemart-e2e',
    hasPendingExternalConfirmation: false,
    hasPendingGoalProposal: false,
    ...overrides,
  };
}

function makeMinimalFakeDom() {
  class FakeElement {
    tagName: string;
    id = '';
    className = '';
    type = '';
    textContent: string | null = '';
    style: Record<string, string> = {};
    attributes = new Map<string, string>();
    children: FakeElement[] = [];
    parentNode: FakeElement | null = null;
    shadowRoot: FakeElement | null = null;
    onclick: (() => void) | null = null;
    private _innerHtml = '';
    get innerHTML(): string {
      return this._innerHtml;
    }
    set innerHTML(val: string) {
      this._innerHtml = val;
      if (val === '') {
        this.children = [];
        this.textContent = '';
      }
    }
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
      node.parentNode = this;
      this.children.push(node);
      return node;
    }
    replaceChildren(...nodes: Array<FakeElement | string>): void {
      this.children = [];
      this.textContent = '';
      this.append(...nodes);
    }
    attachShadow(): FakeElement {
      this.shadowRoot = new FakeElement('shadow-root');
      return this.shadowRoot;
    }
    querySelectorAll(selector: string): FakeElement[] {
      const results: FakeElement[] = [];
      const visit = (node: FakeElement) => {
        for (const child of node.children) {
          if (
            (selector.startsWith('#') && child.id === selector.slice(1)) ||
            (selector.startsWith('.') && child.classList.contains(selector.slice(1))) ||
            child.tagName.toLowerCase() === selector.toLowerCase()
          ) {
            results.push(child);
          }
          visit(child);
        }
      };
      visit(this);
      return results;
    }
    querySelector(selector: string): FakeElement | null {
      return this.querySelectorAll(selector)[0] ?? null;
    }
    getElementById(id: string): FakeElement | null {
      return this.querySelector(`#${id}`);
    }
    contains(target: FakeElement | null): boolean {
      if (!target) return false;
      if (target === this) return true;
      return this.children.some((c) => c.contains(target));
    }
    collectText(): string {
      const parts: string[] = [];
      if (this.textContent) parts.push(this.textContent);
      for (const c of this.children) {
        const sub = c.collectText();
        if (sub) parts.push(sub);
      }
      return parts.join(' ').replace(/\s+/g, ' ').trim();
    }
  }

  const head = new FakeElement('head');
  const body = new FakeElement('body');
  const doc = {
    head,
    body,
    documentElement: new FakeElement('html'),
    createElement: (tag: string) => new FakeElement(tag),
    querySelectorAll: (sel: string) => [...head.querySelectorAll(sel), ...body.querySelectorAll(sel)],
    getElementById: (id: string) => doc.querySelectorAll(`#${id}`)[0] ?? null,
    contains: (el: FakeElement | null) => Boolean(el && (el.parentNode !== null || el === body)),
  };
  return doc;
}

test('E2E EN & VI high-confidence voice search executes/plans cleanly, isolates Form, and avoids bogus Confirm', async () => {
  const { snapshot, items } = makeForgeMartCatalogAndCheckoutSnapshot();

  const cases = [
    {
      lang: 'en-US' as const,
      uiLang: 'en' as const,
      transcript: 'find wireless headphones',
      expectedProductId: 'sc-p-headphones',
      expectedQueryFragment: 'headphones',
    },
    {
      lang: 'en-US' as const,
      uiLang: 'en' as const,
      transcript: 'search for desk lamp',
      expectedProductId: 'sc-p-lamp',
      expectedQueryFragment: 'lamp',
    },
    {
      lang: 'vi-VN' as const,
      uiLang: 'vi' as const,
      transcript: 'tìm tai nghe không dây',
      expectedProductId: 'sc-p-headphones',
      expectedQueryFragment: 'tai nghe',
    },
    {
      lang: 'vi-VN' as const,
      uiLang: 'vi' as const,
      transcript: 'tìm đèn bàn học',
      expectedProductId: 'sc-p-lamp',
      expectedQueryFragment: 'đèn bàn',
    },
  ];

  for (const tc of cases) {
    let recInstance: SpeechRecognitionLike | null = null;
    class MockRec implements SpeechRecognitionLike {
      lang = tc.lang;
      continuous = true;
      interimResults = true;
      maxAlternatives = 1;
      onstart: (() => void) | null = null;
      onend: (() => void) | null = null;
      onerror: ((ev: { error: string }) => void) | null = null;
      onresult: ((ev: unknown) => void) | null = null;
      start() {
        recInstance = this;
        this.onstart?.();
      }
      stop() {}
      abort() {}
    }

    const envelopes: VoiceTranscriptEnvelope[] = [];
    const voiceCtrl = new WebSpeechVoiceController(
      {
        onStatusChange: () => {},
        onFinalTranscript: (env) => envelopes.push(env),
        resolveTargetContext: () => ({
          tabId: 1,
          tabScopeId: 'tab-forgemart',
          url: snapshot.url,
          // Simulate stale Form focus before user switched to Goal mode
          dictationTargetNudgeId: 'c-name',
          dictationTargetSnapshotId: snapshot.snapshotId,
        }),
      },
      MockRec
    );
    voiceCtrl.setPermissionGranted(true);
    voiceCtrl.setLanguage(tc.lang);
    voiceCtrl.setMode('intent');
    assert.equal(voiceCtrl.start().ok, true);

    recInstance!.onresult?.({
      resultIndex: 0,
      results: [{ isFinal: true, length: 1, 0: { transcript: tc.transcript, confidence: 0.94 } }],
    });

    assert.equal(envelopes.length, 1);
    const { coordinator, calls } = makeCoordinatorHarness();
    const outcome = await coordinator.processEnvelope(
      envelopes[0],
      makeBaseCtx({
        uiLang: tc.uiLang,
        activeSessionId: envelopes[0].sessionId,
        activeVoiceMode: 'intent',
        hasSelectedDictationTarget: true,
        selectedDictationTargetConnected: true,
        selectedDictationTargetNudgeId: 'c-name',
        selectedDictationTargetSnapshotId: snapshot.snapshotId,
      }),
      envelopes[0].capturedAt + 30
    );

    assert.equal(outcome.accepted, true);
    assert.equal(outcome.reason, 'intent_compiled');
    assert.deepEqual(calls.intentGoals, [tc.transcript]);
    assert.equal(calls.unclearGoals.length, 0);
    assert.equal(coordinator.getPendingClarification(), null);

    // Spoken goal routing matches typed SET_INTENT_GOAL routing identically
    const spokenDecision = await routeUserIntent(calls.intentGoals[0], snapshot, undefined, tc.uiLang);
    const typedDecision = await routeUserIntent(tc.transcript, snapshot, undefined, tc.uiLang);

    assert.equal(spokenDecision.routeKind, 'page_intent');
    assert.equal(typedDecision.routeKind, 'page_intent');
    assert.ok(spokenDecision.pagePlan);
    assert.ok(typedDecision.pagePlan);

    const plan = spokenDecision.pagePlan!;
    assert.equal(plan.taskFamily, 'search_filter');
    assert.equal(typedDecision.pagePlan!.taskFamily, 'search_filter');
    assert.ok(plan.confidence >= 0.78, `Expected high confidence for "${tc.transcript}", got ${plan.confidence}`);
    assert.equal(plan.clarifications.length, 0);
    assert.ok(
      plan.resultPreviewIds.includes(tc.expectedProductId),
      `Expected ${tc.expectedProductId} in resultPreviewIds for "${tc.transcript}", got ${JSON.stringify(plan.resultPreviewIds)}`
    );

    const searchStep = plan.steps.find((s) => s.type === 'fill_input' && s.targetNudgeId === 'p-search');
    assert.ok(searchStep && searchStep.type === 'fill_input');
    assert.ok(
      (searchStep.suggestedValue ?? '').toLowerCase().includes(tc.expectedQueryFragment),
      `Expected search query containing "${tc.expectedQueryFragment}", got "${searchStep.suggestedValue}"`
    );

    // Build workspace -> NEVER contains unrelated Form autofill/review entries
    const entries = buildIntentWorkspaceEntries(plan, snapshot, items, tc.uiLang);
    assert.equal(entries.some((e) => e.kind === 'autofill_macro' || e.kind === 'review_form_summary'), false);
    assert.equal(entries.some((e) => e.targetNudgeId === 'btn-place-order'), false);

    // No bogus pending confirmation gate is open -> Confirm repair must NOT silently claim one is open
    const manualConfirm = await coordinator.handleManualRepairAction(
      'confirm',
      makeBaseCtx({
        uiLang: tc.uiLang,
        viewMode: 'intent_workspace',
        hasPendingExternalConfirmation: false,
        hasPendingGoalProposal: false,
      })
    );
    assert.equal(manualConfirm.accepted, false);
    assert.equal(manualConfirm.reason, 'no_active_confirmation');
    assert.equal(calls.confirmedRisky, 0);
    assert.equal(calls.confirmedGoalProposals, 0);
  }
});

test('E2E EN & VI uncertain/unmatched searches offer overlay clarification instead of Form fallback, and unclear voice resets stale state', async () => {
  const { snapshot, items } = makeForgeMartCatalogAndCheckoutSnapshot();

  const uncertainGoals = [
    { uiLang: 'en' as const, goal: 'find mechanical pencil', queryFragment: 'mechanical pencil' },
    { uiLang: 'vi' as const, goal: 'tìm bàn phím cơ', queryFragment: 'bàn phím cơ' },
  ];

  const prevDoc = (globalThis as { document?: unknown }).document;
  const fakeDoc = makeMinimalFakeDom();
  (globalThis as { document?: unknown }).document = fakeDoc;

  try {
    const ui = new OverlayUI(() => {}, () => {}, () => {});

    for (const tc of uncertainGoals) {
      const decision = await routeUserIntent(tc.goal, snapshot, undefined, tc.uiLang);
      assert.notEqual(decision.pagePlan?.taskFamily, 'form_complete');

      let entries;
      let clarificationPrompt = '';
      if (decision.routeKind === 'page_intent' && decision.pagePlan) {
        assert.ok(decision.pagePlan.clarifications.length > 0);
        assert.ok(decision.pagePlan.confidence < 0.78);
        clarificationPrompt = decision.pagePlan.clarifications[0].prompt;
        entries = buildIntentWorkspaceEntries(decision.pagePlan, snapshot, items, tc.uiLang);
        assert.equal(entries.some((e) => e.kind === 'clarification_choice'), true);
        assert.equal(
          entries.some((e) => e.clarificationChoice?.id === 'search-current-page'),
          true
        );
        assert.equal(
          entries.some((e) => e.clarificationChoice?.id === 'search-web-fallback'),
          true
        );
      } else {
        assert.ok(decision.clarifications.length > 0);
        clarificationPrompt = decision.clarifications[0].prompt;
        entries = buildRoutingClarificationEntries(decision, tc.uiLang);
      }

      // Never fall back to Checkout Form controls
      assert.equal(entries.some((e) => e.targetNudgeId === 'c-name' || e.targetNudgeId === 'btn-place-order'), false);

      const { choices } = buildWorkspaceChoices({
        entries,
        page: 0,
        uiLang: tc.uiLang,
      });
      ui.render({
        enabled: true,
        compact: false,
        sleeping: false,
        uiLang: tc.uiLang,
        viewMode: 'intent_workspace',
        viewHeading: tc.goal,
        pageIntent: 'E-commerce / Store',
        controlMode: 'two_motion',
        scanProgress: 0,
        focusIndex: 1,
        activeChoices: choices,
        keyboard: new ClusterKeyboardState(),
        keyboardOptions: [],
        riskPending: null,
        autoFillPending: null,
        activeIntentPlan: decision.pagePlan ?? null,
        activeRoutingDecision: decision,
        optionPickerPending: null,
        formReviewPending: null,
        voiceStatus: {
          state: 'stopped',
          mode: 'intent',
          language: tc.uiLang === 'vi' ? 'vi-VN' : 'en-US',
          permissionGranted: true,
          supported: true,
          sessionId: null,
          interimText: '',
          speechActive: false,
        },
        metrics: {
          totalActionsOnPage: items.length,
          visibleChoices: choices.length,
          reductionPct: 60,
          motionsUsed: 0,
          actionsCompleted: 0,
          estimatedStepSavingsPct: null,
        },
        toastMessage: '',
      });

      const host = fakeDoc.getElementById('nudge-companion-host');
      const warnBox = host?.shadowRoot?.querySelector('.nudge-warn-box');
      assert.ok(warnBox, 'Uncertain goal should render a clarification prompt box inside overlay');
      assert.ok(
        warnBox.collectText().toLowerCase().includes(tc.queryFragment),
        `Prompt should mention "${tc.queryFragment}", got "${warnBox.collectText()}"`
      );

      // Selecting the on-page clarification option must stay scoped to the page search box without looping
      const stayChoice = entries.find(
        (e) =>
          e.kind === 'clarification_choice' &&
          (e.clarificationChoice?.id === 'stay-search-this-page' ||
            e.clarificationChoice?.id === 'search-current-page')
      );
      assert.ok(stayChoice?.clarificationChoice?.resolvedGoal);
      const stayedDecision = await routeUserIntent(
        stayChoice.clarificationChoice.resolvedGoal,
        snapshot,
        undefined,
        tc.uiLang
      );
      assert.equal(stayedDecision.routeKind, 'page_intent');
      assert.equal(stayedDecision.explicitScope, 'page_search');
      assert.ok((stayedDecision.pagePlan?.confidence ?? 0) >= 0.78);
      assert.equal(stayedDecision.pagePlan?.clarifications.length, 0);
      assert.ok(
        stayedDecision.pagePlan?.steps.some(
          (s) =>
            s.type === 'fill_input' &&
            s.targetNudgeId === 'p-search' &&
            s.suggestedValue?.toLowerCase() === tc.queryFragment
        )
      );
    }
  } finally {
    if (prevDoc === undefined) delete (globalThis as { document?: unknown }).document;
    else (globalThis as { document?: unknown }).document = prevDoc;
  }

  // Unrecognized / overly vague utterance in Intent mode invokes onUnclearIntentGoal (clears stale form)
  const { coordinator, calls } = makeCoordinatorHarness();
  const unclearOutcome = await coordinator.processEnvelope(
    {
      utteranceId: 'u-unclear-1',
      transcript: 'a',
      confidence: 0.9,
      isFinal: true,
      language: 'en-US',
      mode: 'intent',
      sessionId: 'voice-sess-e2e',
      targetTabScopeId: 'tab-forgemart',
      targetUrl: 'http://localhost:5173/sandbox.html',
      capturedAt: 10000,
    },
    makeBaseCtx({ activeVoiceMode: 'intent', viewMode: 'intent_workspace' }),
    10050
  );
  assert.equal(unclearOutcome.accepted, false);
  assert.equal(unclearOutcome.reason, 'ambiguous_intent_utterance');
  assert.deepEqual(calls.unclearGoals, ['a']);
});

test('E2E EN & VI browser goal_proposal connects Side Panel Search Web / Confirm cleanly and never says No confirmation dialog', async () => {
  const { snapshot } = makeForgeMartCatalogAndCheckoutSnapshot();

  const proposals = [
    { uiLang: 'en' as const, goal: 'find flights to Tokyo' },
    { uiLang: 'vi' as const, goal: 'tìm vé máy bay đi Đà Nẵng' },
  ];

  for (const tc of proposals) {
    const decision = await routeUserIntent(tc.goal, snapshot, undefined, tc.uiLang);
    assert.equal(decision.routeKind, 'browser_intent');
    assert.ok(decision.browserAction);
    assert.equal(decision.browserAction.kind, 'web_search');
    assert.equal(decision.browserAction.isProposalOnly, true);
    assert.equal(decision.browserAction.requiresConfirmation, true);

    const entries = buildRoutingClarificationEntries(decision, tc.uiLang);
    assert.equal(
      entries.some((e) => e.label.includes('Fill & Review Form') || e.label.includes('Điền & Kiểm tra Form')),
      false
    );
    assert.equal(entries.some((e) => e.clarificationChoice?.id === 'confirm-proposed-web-search'), true);

    const { coordinator, calls } = makeCoordinatorHarness();

    // Confirm from Side Panel button while confirmGateOpenedAt === 0 -> executes onConfirmGoalProposal!
    const manualConfirm = await coordinator.handleManualRepairAction(
      'confirm',
      makeBaseCtx({
        uiLang: tc.uiLang,
        viewMode: 'intent_workspace',
        confirmGateOpenedAt: 0,
        hasPendingExternalConfirmation: false,
        hasPendingGoalProposal: true,
      })
    );
    assert.equal(manualConfirm.accepted, true);
    assert.equal(manualConfirm.reason, 'confirmed_goal_proposal');
    assert.equal(manualConfirm.actionTaken, 'CONFIRM_GOAL_PROPOSAL');
    assert.equal(calls.confirmedGoalProposals, 1);
    assert.equal(calls.confirmedRisky, 0);

    // Once resolved, subsequent Confirm returns no_active_confirmation cleanly
    const afterResolved = await coordinator.handleManualRepairAction(
      'confirm',
      makeBaseCtx({
        uiLang: tc.uiLang,
        viewMode: 'intent_workspace',
        hasPendingExternalConfirmation: false,
        hasPendingGoalProposal: false,
      })
    );
    assert.equal(afterResolved.accepted, false);
    assert.equal(afterResolved.reason, 'no_active_confirmation');
  }

  // Spoken "xác nhận" / "confirm" in Command mode also executes goal_proposal when pending
  const { coordinator, calls } = makeCoordinatorHarness();
  const voiceConfirmProposal = await coordinator.processEnvelope(
    {
      utteranceId: 'u-confirm-proposal',
      transcript: 'xác nhận',
      confidence: 0.92,
      isFinal: true,
      language: 'vi-VN',
      mode: 'command',
      sessionId: 'voice-sess-e2e',
      targetTabScopeId: 'tab-forgemart',
      targetUrl: snapshot.url,
      capturedAt: 20000,
    },
    makeBaseCtx({
      uiLang: 'vi',
      activeVoiceMode: 'command',
      viewMode: 'intent_workspace',
      confirmGateOpenedAt: 0,
      hasPendingGoalProposal: true,
    }),
    20100
  );
  assert.equal(voiceConfirmProposal.accepted, true);
  assert.equal(voiceConfirmProposal.reason, 'confirmed_goal_proposal');
  assert.equal(calls.confirmedGoalProposals, 1);
});

test('E2E Consequential safeguards stay strict: checkout form routing, pre-gate/fuzzy blocking, and single-use close_tab tokens', async () => {
  const { snapshot } = makeForgeMartCatalogAndCheckoutSnapshot();

  // 1. Checkout form goal STILL routes cleanly to form_complete with 2-step Place Order confirmation
  const checkoutPlan = compileDeterministicIntent('express shipping pay on delivery', snapshot, 'en');
  assert.equal(checkoutPlan.taskFamily, 'form_complete');
  assert.equal(
    checkoutPlan.steps.some((s) => s.type === 'set_option' && s.targetNudgeId === 'c-ship' && s.optionIndex === 1),
    true
  );
  assert.equal(
    checkoutPlan.steps.some((s) => s.type === 'set_option' && s.targetNudgeId === 'c-pay' && s.optionIndex === 1),
    true
  );
  assert.equal(checkoutPlan.steps.some((s) => s.type === 'review_form'), true);
  const submitStep = checkoutPlan.steps.find((s) => s.type === 'trigger_action');
  assert.ok(submitStep && submitStep.type === 'trigger_action');
  assert.equal(submitStep.targetNudgeId, 'btn-place-order');
  assert.equal(submitStep.requiresConfirmation, true);

  // 2. Risk gate rejects generic "select", pre-gate transcripts, and low-confidence confirms
  const { coordinator, calls } = makeCoordinatorHarness();
  const riskCtx = makeBaseCtx({
    activeVoiceMode: 'command',
    viewMode: 'confirm_risk',
    focusIndex: 1,
    confirmGateOpenedAt: 30000,
    hasPendingExternalConfirmation: false,
    hasPendingGoalProposal: false,
  });

  const genericSelect = await coordinator.processEnvelope(
    {
      utteranceId: 'u-risk-select',
      transcript: 'select',
      confidence: 0.96,
      isFinal: true,
      language: 'en-US',
      mode: 'command',
      sessionId: 'voice-sess-e2e',
      targetTabScopeId: 'tab-forgemart',
      targetUrl: snapshot.url,
      capturedAt: 30500,
    },
    riskCtx,
    30600
  );
  assert.equal(genericSelect.accepted, false);
  assert.equal(genericSelect.reason, 'risk_requires_explicit_confirm');

  const preGateConfirm = await coordinator.processEnvelope(
    {
      utteranceId: 'u-risk-pregate',
      transcript: 'confirm',
      confidence: 0.96,
      isFinal: true,
      language: 'en-US',
      mode: 'command',
      sessionId: 'voice-sess-e2e',
      targetTabScopeId: 'tab-forgemart',
      targetUrl: snapshot.url,
      capturedAt: 29500,
    },
    riskCtx,
    30700
  );
  assert.equal(preGateConfirm.accepted, false);
  assert.equal(preGateConfirm.reason, 'stale_before_confirm_gate');

  const fuzzyConfirm = await coordinator.processEnvelope(
    {
      utteranceId: 'u-risk-fuzzy',
      transcript: 'confirm',
      confidence: 0.55,
      isFinal: true,
      language: 'en-US',
      mode: 'command',
      sessionId: 'voice-sess-e2e',
      targetTabScopeId: 'tab-forgemart',
      targetUrl: snapshot.url,
      capturedAt: 30800,
    },
    riskCtx,
    30900
  );
  assert.equal(fuzzyConfirm.accepted, false);
  assert.equal(fuzzyConfirm.reason, 'low_confidence_consequential_blocked');
  assert.equal(calls.confirmedRisky, 0);

  // Fresh high-confidence explicit confirm succeeds -> invokes onConfirmRisky, never onConfirmGoalProposal
  const validConfirm = await coordinator.processEnvelope(
    {
      utteranceId: 'u-risk-valid',
      transcript: 'confirm',
      confidence: 0.95,
      isFinal: true,
      language: 'en-US',
      mode: 'command',
      sessionId: 'voice-sess-e2e',
      targetTabScopeId: 'tab-forgemart',
      targetUrl: snapshot.url,
      capturedAt: 31000,
    },
    riskCtx,
    31100
  );
  assert.equal(validConfirm.accepted, true);
  assert.equal(validConfirm.reason, 'confirmed_risk_gate');
  assert.equal(calls.confirmedRisky, 1);
  assert.equal(calls.confirmedGoalProposals, 0);

  // 3. Cancel & Correct repair actions invoke their dedicated hooks cleanly
  const cancelRes = await coordinator.handleManualRepairAction('cancel', riskCtx);
  assert.equal(cancelRes.accepted, true);
  assert.equal(cancelRes.actionTaken, 'CANCEL_PENDING');
  assert.equal(calls.cancelled, 1);

  const correctRes = await coordinator.handleManualRepairAction('correct', riskCtx);
  assert.equal(correctRes.accepted, true);
  assert.equal(correctRes.actionTaken, 'CORRECT_LAST');
  assert.equal(calls.corrected, 1);

  // 4. close_tab confirmation enforces dwell + single-use token
  let now = 50000;
  const confirmStore = new BrowserConfirmationStore(() => now);
  const closedTabs: number[] = [];
  const deps = {
    runtimeId: 'ext-nudge-id',
    extensionBaseUrl: 'chrome-extension://ext-nudge-id/',
    confirmationStore: confirmStore,
    now: () => now,
    tabsApi: {
      query: async () => [],
      get: async (id: number) => ({ id, url: snapshot.url, title: snapshot.title, active: true, status: 'complete' }),
      update: async () => ({ id: 42 }),
      create: async () => ({ id: 43 }),
      remove: async (id: number) => {
        closedTabs.push(id);
      },
      goBack: async () => {},
      goForward: async () => {},
      reload: async () => {},
    } as unknown as typeof chrome.tabs,
  };
  const sender = { id: 'ext-nudge-id', tab: { id: 42, url: snapshot.url } };

  const closeAction = {
    kind: 'tab_navigation' as const,
    tabOperation: 'close_tab' as const,
    label: 'Close Tab',
    requiresConfirmation: true,
  };
  const prep = (await handleBackgroundMessage(
    { type: 'PREPARE_BROWSER_ACTION_CONFIRMATION', browserAction: closeAction },
    sender,
    deps
  )) as { ok: boolean; confirmationToken: string };
  assert.equal(prep.ok, true);

  // Immediate confirmation before dwell fails
  now += 100;
  const tooFast = (await handleBackgroundMessage(
    {
      type: 'EXECUTE_BROWSER_INTENT',
      browserAction: { ...closeAction, requiresConfirmation: true },
      confirmationToken: prep.confirmationToken,
    },
    sender,
    deps
  )) as { ok: boolean; reason?: string };
  assert.equal(tooFast.ok, false);
  assert.equal(tooFast.reason, 'confirmation_dwell_not_met');
  assert.equal(closedTabs.length, 0);

  // Re-prepare and wait past dwell -> succeeds once, replay fails
  const prep2 = (await handleBackgroundMessage(
    { type: 'PREPARE_BROWSER_ACTION_CONFIRMATION', browserAction: closeAction },
    sender,
    deps
  )) as { ok: boolean; confirmationToken: string };
  assert.equal(prep2.ok, true);
  now += 400;
  const validClose = (await handleBackgroundMessage(
    {
      type: 'EXECUTE_BROWSER_INTENT',
      browserAction: { ...closeAction, requiresConfirmation: true },
      confirmationToken: prep2.confirmationToken,
    },
    sender,
    deps
  )) as { ok: boolean; reason?: string };
  assert.equal(validClose.ok, true);
  assert.deepEqual(closedTabs, [42]);

  const replayClose = (await handleBackgroundMessage(
    {
      type: 'EXECUTE_BROWSER_INTENT',
      browserAction: { ...closeAction, requiresConfirmation: true },
      confirmationToken: prep2.confirmationToken,
    },
    sender,
    deps
  )) as { ok: boolean; reason?: string };
  assert.equal(replayClose.ok, false);
  assert.equal(replayClose.reason, 'confirmation_token_invalid_or_used');
});

test('Side Panel and Content controller contracts enforce Confirm button gating and proposal consistency', () => {
  const sidepanelSrc = readFileSync(resolve('src/sidepanel/main.ts'), 'utf8');
  assert.match(sidepanelSrc, /const showConfirmBtn = Boolean\(status\?\.pendingVoiceConfirmation && pendingKind\);/);
  assert.match(sidepanelSrc, /btnVoiceConfirm\.classList\.toggle\('hidden', !showConfirmBtn\)/);
  assert.match(sidepanelSrc, /pendingKind === 'goal_proposal'/);
  assert.match(sidepanelSrc, /Search Web/);
  assert.match(sidepanelSrc, /Tìm trên Web/);
  assert.match(sidepanelSrc, /Edit goal/);
  assert.match(sidepanelSrc, /Sửa mục tiêu/);

  const contentSrc = readFileSync(resolve('src/content/index.ts'), 'utf8');
  assert.match(
    contentSrc,
    /hasPendingGoalProposal:\s*Boolean\(\s*this\.activeRoutingDecision\?\.browserAction\?\.requiresConfirmation &&\s*this\.activeRoutingDecision\.browserAction\.isProposalOnly\s*\)/
  );
  assert.match(contentSrc, /onConfirmGoalProposal:\s*async\s*\(\)/);
  assert.match(contentSrc, /onUnclearIntentGoal:\s*\(\)/);
});
