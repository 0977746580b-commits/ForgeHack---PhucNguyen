# Nudge final release readiness audit

**Base:** `main` @ `8599bf0` · **Date:** 2026-12-26 · **Method:** read-only source review, single agent

## Scope and method

The approved plan was three read-only subagents with cross-review: Accessibility, Security, and Integration QA. This run has no subagent tool, so the fallback in the approval applied. One agent audited all three areas in sequence and cross-checked the areas against each other.

No production code was modified. No live API call, `.env` read, secret access, test run, git change or merge happened. The working tree's modified `.env.example` was not opened.

This is a static review. Test and build results quoted below come from `docs/qa-evidence.md` and were not reproduced here. Vixentio's own checks run after this change.

## Verdict

**Ready with conditions.** I found no P0 blocker. Two P1 items should be resolved or explicitly accepted before the release. Details follow.

## Prioritized findings

### P1: should be resolved or accepted before release

**P1-1. The permission footprint is broad (Security).**
- `public/manifest.json` requests `<all_urls>` host permissions and an `<all_urls>` content script. It also requests `tabs` and `scripting`.
- `activeTab` is already requested, and `scripting` plus `<all_urls>` makes it redundant for injection.
- This probably matters for Chrome Web Store review and for user trust. Nudge needs per-page DOM access to work, so the breadth may be inherent.
- Recommendation: record why it is needed. Consider narrowing to `activeTab` plus optional host permissions after release.

**P1-2. Motion does not honour `prefers-reduced-motion` (Accessibility).**
- Nothing in `src` references `prefers-reduced-motion`.
- Transitions are in `src/sidepanel/styles.css:396,648` and `src/content/overlayUI.ts:252,289,622,725`.
- Smooth scrolling is in `src/content/index.ts:3480` and `src/content/overlayUI.ts:738`.
- All are short, 70–150 ms, so the harm is small. The playbook check `motion.reduced` still fails on source.
- This matters more for an accessibility product aimed at users with limited motion tolerance.
- Recommendation: add a reduced-motion media query. Switch the two `scrollIntoView` calls to `behavior: 'auto'` when the preference is set.

### P2: fix soon

**P2-1. Backend CORS reflects any loopback origin and any well-formed extension origin (Security).**
- `isAllowedOrigin` in `server/guards.ts:296` accepts a missing `Origin`, any `chrome-extension://<32 chars>` origin, and any `http(s)` loopback origin.
- The backend is a local proxy, so this is likely acceptable. It does mean any installed extension can call it.
- Recommendation: pin the extension ID through `NUDGE_ALLOWED_ORIGINS` in release docs. Consider rejecting other extension IDs when the allow-list is set.

**P2-2. Voice-only recovery from `sync_failed` is unsupported by design (Accessibility, Integration).**
- `docs/qa-evidence.md` documents this honestly. The retry works through the banner button (keyboard) and the Select gesture when the camera is active.
- A user who relies on voice alone cannot recover without a manual reload.
- Recommendation: keep the consent-first behavior and state this limit in the user-facing help.

**P2-3. Test coverage is source-contract heavy in places (Integration QA).**
- The sync-retry tests in `tests/overlay-sync.unit.test.ts` partly assert on source text.
- Those checks pass if the code is refactored incorrectly while keeping the strings.
- The real MV3 background-to-content flow was exercised only through the Vite fallback, which `docs/qa-evidence.md` states. Browser traces in `eval/results/browser-traces` cover the main flows.
- Recommendation: before release, run `eval/real-browser-test-protocol.en.md` once in Chrome.

### P3: observations

- **P3-1.** The live semantic benchmark results are archived. The frozen dataset and lock file are intact. Re-run live evals only with an explicit decision, since they call a real API.
- **P3-2.** `BrowserConfirmationStore` has a 250 ms minimum dwell. That is short for motor-impaired users, but it is a floor, not a required wait. The 30 s expiry is comfortable.
- **P3-3.** The large files are `content/index.ts` (4.3k lines), `intentCompiler.ts`, `sidepanel/main.ts` and `intentRouter.ts`. They raise regression risk but need no pre-release action.

## Area results

### Accessibility: gestures, hands-free navigation, recovery

| Check | Result | Evidence |
|---|---|---|
| Gesture conflict detection | Pass | `src/sidepanel/gesturePolicy.ts` flags identical Move and Select gestures. It locks Select and warns on coupled pairs. |
| Never trapped | Pass | `prependBackItem` adds Back at index 0 of every submenu (`src/content/safetyLayer.ts`). |
| Safe default focus on risky confirm | Pass | `createRiskConfirmation` defaults to Cancel. |
| Retry on sync failure | Pass | A keyboard-focusable button, the Select gesture, and a one-shot guard (`tabRetryInFlight`, generation token). |
| Restricted pages | Pass | They show no retry. |
| Reduced motion | **Fail** | See P1-2. |
| Voice-only recovery | Limitation | See P2-2. |

### Security: consent, permissions, grounding, consequential actions

| Check | Result | Evidence |
|---|---|---|
| Message sender validation | Pass | `validateMessageSender` checks the runtime ID and the extension origin for extension pages. It requires a valid tab ID for content scripts. |
| Cross-tab isolation | Pass | `resolveAuthorizedTabId` returns `cross_tab_forbidden` when a content script requests another tab. |
| Consequential action gate | Pass | A single-use token bound to tab, action kind, operation and URL. It has a 30 s expiry and a dwell time. The check is server-side and ignores a client-supplied `requiresConfirmation: false` (`serviceWorker.ts:~322`). `close_tab` is always consequential. |
| LLM backend consent | Pass | The service worker requires `backendSemanticEnabled`. The endpoint is pinned to the persisted consent URL. `explicit_user_consent_required` is returned otherwise. |
| URL validation | Pass | `validateExplicitHttpUrl` gates `web_search` and `open_website`. |
| Sensitive field handling | Pass | `isSensitiveInput` (`domExtractor.ts`) excludes password, OTP, card and similar fields from extraction and keyboard prediction. |
| Permission breadth | Concern | See P1-1. |
| Backend origin policy | Concern | See P2-1. |
| CSP | Pass | `script-src 'self' 'wasm-unsafe-eval'` is the minimum MediaPipe needs. |

### Integration QA: voice, cross-tab sync, intent routing, coverage

| Check | Result | Evidence |
|---|---|---|
| Cross-tab sync | Pass | `TabCompanionSyncCoordinator` serializes work per tab with a lock. It has typed states and separates restricted pages from temporary failures. |
| Sync recovery | Pass | Bounded and one-shot, with EN/VI messages (`syncRecovery.ts`). |
| Microphone during sync failure | Pass | `toggleVoiceListening` refuses to start while sync is failed. |
| Intent routing and misrouting | Pass | Dedicated suites: `router`, `intent`, `intent-misrouting`, `voice-goal-e2e`. |
| Voice parsing | Pass | `voice.unit`, `voice-goal-e2e`. |
| Safety eval | Pass (reported) | 28/28 per `docs/qa-evidence.md`. Not re-run here. |
| Unit test count | Pass (reported) | 117 passed, per `docs/qa-evidence.md`. Not re-run here. |
| Real-browser MV3 coverage | Gap | See P2-3. |

## Cross-review of regression risk

- **Reduced-motion fix against the retry banner:** a media query is additive and touches no retry or consent logic. The `scrollIntoView` change affects focus-follow behavior only.
- **Narrowing host permissions against sync:** `tabSync` injects via `scripting.executeScript`, and `tabEligibility` classifies injection errors. Narrowing permissions would turn many tabs into `injection_failed` or `file_access_denied`. It must come with matching recovery wording and tests, so it is not a last-minute change.
- **Pinning backend origins against the confirmation store:** these are independent. The confirmation store lives in the service worker, so there is no interaction.

## Recommended release gate

1. Fix or explicitly accept P1-2 (reduced motion).
2. Document the justification for P1-1 (permissions).
3. Run the real-browser protocol once in Chrome (P2-3).
4. Run the project's own typecheck, lint, test and build checks on the release commit.
5. Merge only after human review. Nothing was merged here.

## Limits of this audit

- It is static analysis by a single agent. The three-agent exchange and cross-review were not performed in parallel.
- Findings outside the files named above were not examined line by line. I did not read the large files in full: `content/index.ts`, `intentCompiler.ts`, `intentRouter.ts` and `sidepanel/main.ts`.
- No dynamic testing, no live API calls, and no secrets were used.
