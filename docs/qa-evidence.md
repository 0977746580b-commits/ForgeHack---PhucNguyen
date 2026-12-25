# Final QA evidence

**Date:** 2026-12-25  
**Branch:** `fix/final-accessibility-qa`  
**Original QA commits:** `48910bf` (`Fix truthful cross-tab sync status`), `9166f5a` (`Record final QA evidence`)

## Original challenge evidence

- Pull request: [#1 — Final accessibility and reliability improvements](https://github.com/0977746580b-commits/ForgeHack---PhucNguyen/pull/1)
- Head branch: `fix/final-accessibility-qa`
- Base branch: `main`
- Original commit `48910bf135af9448f66bf793f4a8c676dd3e0526` fixed false success after a failed content-script acknowledgement.
- Evidence commit `9166f5a333b58898b23be2a1243e2c55d1c4985f` recorded that finding and the initial offline QA results.

The original Prelint formal review approved those commits but recommended **Ship with changes**. Its review identified this follow-up regression: the new truthful `sync_failed` result was treated by the Side Panel as a restricted-page result, so the previous direct-tab retry/injection path was skipped. Prelint also called out the technical English-only message, the need to distinguish a temporary tab failure from an unsupported page, the need to explain that global enablement remains on, and the need to keep retries bounded. The visible review contained no file-specific paths or explicit severity labels.

## Verified follow-up finding: transient sync failure suppressed recovery

### Root cause

`TabCompanionSyncCoordinator` correctly changed failed acknowledgement results to `ok: false`, `state: 'sync_failed'`, and an error message. The existing Side Panel branches in `syncActiveTabStatus()` and the enable button treated any `syncResult.errorMessage` as `tabRestrictionMessage` and marked the result handled. That made an eligible webpage appear `Restricted` and prevented the existing `sendToActiveTab(..., true)` direct recovery/injection path from running.

A second contributing issue in `sendToActiveTab()` treated an undefined message response as `{ ok: true }` and marked every injection failure as restricted, including transient `injection_failed` errors.

### Before behavior

1. A supported tab's content script acknowledged `PING` but failed or disconnected during `SYNC_GLOBAL_COMPANION`.
2. Background returned a truthful `sync_failed` result.
3. Side Panel copied the technical English error into the permanent restriction slot.
4. Side Panel skipped direct recovery and showed the eligible page as restricted.
5. Voice activation could proceed to another enable attempt without a dedicated temporary-sync guard.

### After behavior

1. `sync_failed` is classified as a temporary recoverable connection failure, not a restriction.
2. Side Panel makes at most one direct recovery attempt for the current operation, allowing the existing content-script injection path to run.
3. A successful direct recovery applies the returned page status and clears the temporary error.
4. If recovery fails, the UI reports a localized English or Vietnamese temporary failure that says the global preference remains enabled and asks the user to reload and try again.
5. `disabled_idle` produces no restriction or sync error and never injects an idle tab.
6. Browser-internal pages, Chrome Web Store pages, pending/unreadable URLs, unsupported schemes, and file-access denial remain permanent restrictions and do not trigger direct recovery.
7. `sendToActiveTab()` now treats missing acknowledgements as failures and distinguishes permanent restrictions from transient injection failures.
8. Voice activation stops on a temporary sync failure rather than chaining another recovery attempt before microphone startup.

The recovery path only sends page-status or overlay-enable messages. It does not call camera or microphone APIs, change consent state, consume confirmation tokens, or bypass consequential-action confirmation gates. The persisted global preference is not cleared when one tab cannot acknowledge synchronization.

## Regression coverage

`tests/overlay-sync.unit.test.ts` now exercises the shared Side Panel recovery helpers against the real `TabCompanionSyncCoordinator` and `handleBackgroundMessage` paths. It covers:

- `sync_failed` after a live content script disconnect;
- one bounded direct recovery attempt with a successful status response;
- one bounded failed recovery attempt with truthful `overlayActive`/status behavior;
- preserved global enabled preference;
- distinct temporary sync error versus `restrictionMessage === null`;
- browser-internal, Chrome Web Store, pending URL, and `file://` access-denied restrictions;
- no recovery for `disabled_idle`;
- English and Vietnamese messages;
- no microphone/camera activation or confirmation-gate bypass in the recovery path.

## Verification evidence

- `npm test`: **115 passed, 0 failed**
- `npm run typecheck`: **passed**
- `npm run build`: **passed**
- `npm run eval:safety`: **28/28 (100%)**
- Live Groq calls: **none**
- Frozen benchmark datasets and archive artifacts: **untouched**; the current safety report files record the latest 28/28 run and differ from the prior reports only in their generated timestamp

## Follow-up review status

The follow-up fix is committed as `bf83f67a565363943db2b3975b5db01010dcbea3` and pushed to `fix/final-accessibility-qa`. It has not been merged. PR #1 remains open at [0977746580b-commits/ForgeHack---PhucNguyen#1](https://github.com/0977746580b-commits/ForgeHack---PhucNguyen/pull/1).

The follow-up Prelint reviews approved `bf83f67`, `52f233f`, and `e427893`. The earlier Prelint comment (`#issuecomment-8070522313`) remained the substantive follow-up finding: it agreed that the failure is truthful, temporary failures are separated from restrictions, recovery is one-shot, and microphone startup is safely blocked, and recommended an accessible retry control (keyboard/gesture, or another bounded retry affordance) for users who cannot manually reload.

## Accessibility retry follow-up

**Date:** 2026-12-26  
**Scope:** Address Prelint's remaining accessibility concern on PR #1 (`#issuecomment-8070522313`) without adding unrelated features or loosening sensor consent gates.

### Reused existing retry paths and bounded behavior

1. **Existing banner button (`#btn-tab-local-action`)**: When `tabSyncFailureMessage` is active (and `tabRestrictionMessage` is null and `globalCompanionEnabled` is true), `#tab-sync-banner` (`role="status"`) keeps the existing keyboard-focusable `<button type="button">` visible with localized labels (`Retry connection` / `Thử kết nối lại`, and `Retrying...` / `Đang thử lại...` with `aria-busy="true"` and `disabled = true` while in flight).
2. **Existing camera gesture path (`emitCommand('SELECT')`)**: When camera tracking (or the Side Panel simulator `Select` control) emits `SELECT` while `tabSyncFailureMessage` is set, `emitCommand('SELECT')` routes to `retryActiveTabConnection()` rather than dropping `COMMAND` against a disconnected tab. This supports both 1-gesture (`single_switch`) and 2-gesture (`two_motion`) users who already have camera tracking active.
3. **One bounded attempt per explicit activation**: `retryActiveTabConnection()` in `src/sidepanel/main.ts` executes at most one direct `sendToActiveTab({ type: 'SYNC_GLOBAL_COMPANION', enabled: true }, true)` pass per click or gesture activation, guarded by `tabRetryInFlight` and a generation token (`tabRetryGeneration`) that cancels stale completion updates if the user switches tabs, navigates, or runs full shutdown. No background timers, polling, or retry loops are added.
4. **Updated EN/VI failure wording**: `directRecoveryFailureMessage()` in `src/sidepanel/syncRecovery.ts` now informs users that global Nudge stays enabled for supported tabs and tells them they can use `Retry connection` (`Thử kết nối lại`), their `Select gesture` (`cử chỉ Chọn`), or reload and try again.
5. **Consent and safety isolation**: Neither `retryActiveTabConnection()` nor `resolveSidePanelRetry()` calls `getUserMedia`, starts camera or microphone tracking, or touches confirmation tokens / `EXECUTE_BROWSER_INTENT`. Permanently restricted pages (`tabRestrictionMessage`) never display or allow retry.

### Honest limitation: spoken voice retry without active microphone

A genuinely hands-free **spoken voice retry** while the microphone is off is **not feasible** without breaking explicit microphone consent and safety boundaries:

- Microphone access is strictly opt-in, and `toggleVoiceListening()` (`src/sidepanel/main.ts`) intentionally refuses to start speech recognition when `tabSyncFailureMessage` is active so microphone activation never triggers secondary recovery loops on an unverified tab.
- Adding an always-on background voice listener or auto-starting the microphone during sync failure would violate Nudge's privacy and consent model (`docs/product-spec.md`).
- Consequently, touchless retry on `sync_failed` is available when camera gesture tracking is already active (or via keyboard/switch focus on `#btn-tab-local-action`), while pure voice-only retry without prior camera/keyboard/pointer input remains unsupported by design.

### Additional regression & live preview verification

- **Tests added in `tests/overlay-sync.unit.test.ts`**:
  - `resolveSidePanelRetry()` handling for `{ ok: true, status }`, `{ ok: false, status }`, restricted failure, `null` response, and localized EN/VI `Retry connection` / `Select gesture` guidance.
  - Source contracts verifying one `sendToActiveTab` (`SYNC_GLOBAL_COMPANION`) call inside `retryActiveTabConnection()`, `tabRetryInFlight` + `tabRetryGeneration` guards, `emitCommand('SELECT')` and `#btn-tab-local-action` routing, `toggleVoiceListening()` sync-failure block, and absence of sensor/confirmation calls.
- **`npm test`**: **117 passed, 0 failed**
- **`npm run typecheck`**: **passed**
- **`npm run build`**: **passed**
- **`npm run eval:safety`**: **28/28 (100%)** (timestamp-only diff on `eval/results/safety-benchmark-latest.{json,md}` reverted with `git checkout --`)
- **Side Panel live preview (`sidepanel.html` via Vite)**: Verified `Try again` status, `#tab-sync-banner` (`role="status"`), visible `#btn-tab-local-action` (`Retry connection` / `Thử kết nối lại` in EN and VI), bounded click retry without console/server errors, and `#sim-select` `Select` gesture command path emitting `Latest command: RETRY_CONNECTION` when disconnected. Note: Vite dev server exercises the Side Panel fallback (`chrome.tabs` absent), not live MV3 background/content injection in Chrome.

