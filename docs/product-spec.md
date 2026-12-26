# Nudge v7 product specification

**Status:** Release QA baseline  
**Date:** 2026-12-25  
**Scope:** Existing Nudge v7 implementation for the ForgeHacks 2026 release

This document records the product contract that is already expressed by the implementation and established product decisions. It is not a feature proposal. Where the implementation has a deliberate limitation, the limitation is stated rather than converted into a requirement.

## Product purpose and users

Nudge is an accessibility prototype for people with limited reach, tremor, or reduced fine-motor control. It is also intended for accessibility researchers and extension developers. Nudge provides a gesture- and voice-assisted companion layer for navigating ordinary web pages while retaining keyboard fallback.

Nudge is not a medical, safety-critical, or financial decision system. Consequential browser and page actions therefore require bounded targets, validation, and explicit confirmation rather than autonomous execution.

## Core operating model

### Hands-free operation after initial setup

After the user has explicitly enabled Nudge and granted the required camera permission, gesture navigation can operate without repeated pointer or keyboard input. Camera and hand landmark processing runs locally through the bundled MediaPipe Tasks Vision assets. The companion layer is injected only into eligible pages, and the background coordinator keeps at most one companion host per tab.

Hands-free does **not** mean that Nudge silently turns on the microphone. Microphone access remains off until the user explicitly starts voice listening. Keyboard fallback remains available when camera tracking, gesture input, or speech recognition is unavailable.

Global enablement is separate from local visibility:

- Global enablement propagates to eligible open tabs.
- A user may hide the companion locally on the current URL without disabling Nudge globally.
- A later page reload may create a fresh page state and restore the globally enabled companion.
- Browser-internal, extension, unsupported, unreadable, and otherwise restricted pages are not injected.
- Sync results must represent whether the content script actually acknowledged the requested global state. A transient `sync_failed` response preserves the user's global enabled preference, permits a single bounded direct-tab recovery/injection attempt by the Side Panel, and reports a localized temporary failure distinct from a permanent page restriction when that recovery attempt cannot reconnect. While that temporary failure is visible, the Side Panel exposes one bounded retry per activation on the existing banner button and the existing camera `Select` gesture when camera tracking is active; spoken voice retry remains unavailable when the microphone is off or blocked by sync failure to preserve explicit microphone consent.

## Intent-driven navigation and web search

Users may express an `intent goal` in natural language through the Side Panel, overlay, or voice intent mode. Nudge first uses a deterministic router and DOM-grounded compilation to decide whether the goal is:

- a page intent that can be satisfied by the current page;
- a browser intent such as web search, history navigation, or another bounded browser action;
- an `intent workspace` requiring a sequence of validated page steps; or
- unclear, unsupported, or ambiguous, in which case Nudge presents a clarification card rather than guessing.

Page search and web search are distinct. An informational request that the current page cannot satisfy may be proposed as a fresh web search, but incidental links, page navigation labels, and unrelated controls must not be treated as the requested destination. Nudge does not invent URLs for unknown sites.

Search, filtering, sort, and in-stock constraints are compiled into bounded plans when their target controls can be grounded in the current DOM. Safe search/filter plans may execute automatically when validation succeeds. Browser actions that can change navigation state or close a tab remain behind the browser confirmation safeguard.

Intent state is scoped to the tab and URL. Cross-navigation state may persist for the intended continuation within its TTL, then must re-ground against the new page. A new goal cancels the previous pending intent request; stale asynchronous results must not replace the current goal, workspace, or confirmation state.

Semantic assistance is optional. It requires explicit user consent and a configured secure backend proxy. The backend receives only the redacted DOM catalog permitted by the privacy policy. If the semantic adapter fails, times out, is cancelled, is rate limited, or is unavailable, Nudge reports the condition and falls back to deterministic routing or an uncertainty/clarification state. Live provider calls are disabled by default and provider credentials remain server-side.

## Gesture calibration and feedback

Gesture controls are calibrated independently from voice controls. Calibration collects a resting baseline and active measurements for the enabled gesture channels, including separate directional peaks where the selected profile supports them. Calibration requires enough valid landmark frames and meaningful separation between baseline and active motion.

A calibration result is accepted only when its threshold is safely bounded between baseline and peak, within the configured comfort floor and upper bound. Tracking loss or insufficient separation fails calibration rather than creating a hair-trigger threshold. Cancelling calibration returns to the idle phase without saving a partial result.

At runtime, gesture activation is guarded by the detector pipeline:

- smoothing, deadzones, sustain timing, hysteresis, and cooldowns reduce noise;
- a short action fires on release only after its sustain condition is met;
- a long action does not also emit the short action;
- a tracking-loss event requires a neutral release before rearming;
- frame arbitration selects one strongest event and applies the safety tie-break policy;
- sleep mode and its wake gesture remain explicit states.

The overlay provides visible gesture feedback for the active signal, arming/holding/cancellation, trigger, and release-to-rearm states. Feedback is anchored near the focused card or sleep control and does not replace the underlying focus model.

## Voice recognition lifecycle and cancellation

Voice is an explicit, user-started interaction. The Web Speech recognition lifecycle is bound to a session, recognition instance, target tab, target URL, voice mode, and captured dictation/form target where relevant.

The lifecycle contract is:

1. Starting a session resets deduplication, utterance sequencing, interim text, speech state, and captured target state.
2. Only callbacks from the active recognition instance and active session may be accepted.
3. Final transcript envelopes retain capture time, speech end time, finalization time, target tab scope, URL, and target identifiers.
4. Duplicate and interim recognition events must not execute an action twice.
5. Stale transcripts are rejected when the session, mode, tab, URL, target snapshot, or freshness window no longer matches.
6. Stop, cancel, invalidation, error, and page disposal clear the active recognition state so late callbacks cannot act on a new session.
7. Recognition may reopen after a normal `onend` only while the user still intends to stay active and permission remains available.
8. Voice cancellation clears pending interpretation/confirmation state and returns the user to the appropriate home or intent workspace without authorizing an action.

Voice modes remain separate: command mode controls bounded motion/navigation commands, intent mode submits a goal to the intent pipeline, and dictation mode writes only into a validated selected field. Voice interpretation never bypasses consequential-action confirmation.

## DOM-grounded actions and confirmation safeguards

Nudge may act only on targets grounded in a current DOM snapshot. Each actionable target carries a stable `nudgeId`; plans are checked against the current snapshot ID, tab scope, URL, target membership, and relevant option identity before execution. Arbitrary selectors, fabricated target IDs, invented URLs, stale snapshots, and mismatched options are rejected.

Form filling is scoped to the selected form and target field. Sensitive, read-only, disabled, hidden, or otherwise invalid fields are not eligible for dictation or autofill. Autofill previews show the proposed values before the user applies them, and risky fields/actions require an explicit confirmation step.

Consequential actions use a safety layer with these properties:

- risk is classified from the action and target;
- the user sees a proposal or confirmation state before execution;
- confirmation is explicit rather than inferred from a voice transcript or gesture hover;
- browser confirmation tokens are single-use, tab-bound, action-bound, time-limited, and dwell-checked;
- a token cannot be replayed, used from another tab, or used before the minimum confirmation dwell;
- cancellation clears the pending token and does not execute the action.

A browser action that requires confirmation is not treated as completed until the validated confirmation path succeeds.

## Camera privacy, microphone consent, and API failure handling

### Camera and gesture privacy

Camera frames and face/hand landmarks are processed locally by the extension's MediaPipe runtime. The product does not require camera frames to be sent to the semantic backend. Camera initialization may fall back from GPU to CPU, but a failed camera or landmark path must leave keyboard and other non-camera workflows usable.

### Microphone consent

Microphone use is opt-in. Nudge must not request or start microphone capture as a side effect of global companion sync, overlay activation, page navigation, or camera initialization. The user explicitly starts voice listening, and microphone errors or unsupported speech recognition produce a visible failure state while preserving gesture and keyboard workflows.

Dictation and semantic assistance are additionally blocked on sensitive pages and sensitive inputs. Sensitive values and synthetic PII are scrubbed from catalogs and requests.

### Semantic/API failures

The optional backend proxy is the only permitted route for live provider calls. The client does not contain the provider secret, direct provider hosts are blocked, endpoints are pinned, redirects are rejected, and server-side origin allowlist (`NUDGE_ALLOWED_ORIGINS`), request, rate, timeout, and spend guards apply. When `NUDGE_ALLOWED_ORIGINS` is configured, supplied `Origin` headers (including `chrome-extension://` and loopback origins) must match the allowlist, while omitted `Origin` remains permitted for the MV3 Service Worker and local harnesses.

## Extension permissions and security boundaries

Nudge v7 relies on `sidePanel`, `activeTab`, `tabs`, `storage`, `scripting`, `<all_urls>` `host_permissions` / `content_scripts`, `web_accessible_resources` (`sandbox.html`, `wasm/*`, `models/*`), and `script-src 'self' 'wasm-unsafe-eval'; object-src 'self';` in `public/manifest.json`. `tabs`, `scripting`, and `<all_urls>` are required in v7 for cross-tab global companion synchronization (`src/background/tabSync.ts`), URL eligibility checks before injection (`src/shared/tabEligibility.ts`), bounded Side Panel tab recovery (`src/sidepanel/main.ts`), and background tab navigation actions (`src/background/serviceWorker.ts`); `activeTab` alone expires on navigation and cannot authorize automatic cross-tab or Side Panel sync. Narrowing to `activeTab` plus `optional_host_permissions` is a post-v7 architectural change requiring explicit per-origin permission prompts and ungranted-origin states in `TabCompanionSyncCoordinator`.

Failure behavior is deterministic and user-visible:

- a timeout, cancellation, provider error, quota/cooldown response, or unavailable backend is classified distinctly where the UI and telemetry expose that distinction;
- the adapter does not silently turn an ungrounded or uncertain result into a successful action;
- deterministic routing remains the first-line path and fallback;
- uncertain fallback results request clarification instead of fabricating a target;
- cancellation aborts in-flight work and prevents late results from mutating a newer request;
- sensitive-page and consent failures block egress before a provider call.

## Accessibility and interaction requirements

The Side Panel and in-page companion must remain usable with gesture selection, voice where explicitly enabled, and keyboard fallback. Interactive choices are real buttons with an explicit current/focused indication. The companion has a labelled region, live status messaging, and alert/status toasts appropriate to their severity.

The internal gesture focus model is authoritative for gesture navigation. Rendering must not expose a stale selection after a state transition, and actions must remain understandable when live status or toast text is announced by assistive technology.

## Release boundaries and evidence

This specification describes the feature-frozen Nudge v7 implementation. It does not add new capabilities, promise a human usability study, or convert benchmark simulations into human-performance claims. Release evidence must distinguish deterministic simulation, real-browser verification, and any physical webcam/microphone trials. No Tier C physical trial is claimed by this release record.

Primary implementation references:

- `src/content/index.ts` — page controller, intent state, form safety, browser confirmation, and global sync.
- `src/background/tabSync.ts` — per-tab synchronization, eligibility, injection, and acknowledgement handling.
- `src/shared/voiceController.ts` and `src/content/voiceCoordinator.ts` — voice lifecycle and stale-state guards.
- `src/sidepanel/calibration.ts` and `src/shared/filters.ts` — calibration and gesture safety thresholds.
- `src/sidepanel/main.ts` — camera/gesture lifecycle and tracking-loss rearming.
- `src/content/pageScroller.ts` and `src/content/overlayUI.ts` — scroll targeting and accessible companion rendering.
- `src/shared/llmAdapter.ts` and `server/handler.ts` — optional semantic assistance, privacy, fallback, and backend failure policy.
