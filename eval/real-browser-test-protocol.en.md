# Nudge English-First Real-Browser Interaction Test Protocol

**Status:** Protocol ready for execution (0 manual human webcam/mic sessions recorded yet)
**Primary Language Profile:** `uiLanguage = 'en'`, `voiceLanguage = 'en-US'`
**Target Extension Bundle:** `dist/` (built via `npm run build`, MV3 unpacked load)

---

## 1. Strict Evidence Separation Policy

Never mix numbers across these three tiers in reports, slides, or benchmark tables:

| Tier | Evidence Type | Ground Truth / Source | What It Proves | What It Does NOT Prove |
|---|---|---|---|---|
| **Tier A** | **Simulated Interaction Model** (`SIMULATED_STATE_MACHINE_AND_TIMING_MODEL_ONLY`) | `eval/efficiency-benchmark.ts` -> `eval/results/efficiency-simulation-latest.json` | Deterministic interaction-count & timing comparison under explicit state-machine parameters (`180` trials/modality, seed `20261223`) | Real webcam tracking jitter, human blink fatigue, real browser rendering latency, live ASR accuracy |
| **Tier B** | **Real-Browser DOM / Extension / Sandbox Observations** | Unpacked `dist/` in Chrome (`sidepanel.html`, `background.js`, `content.js`) + `npm run dev:sandbox` (`http://127.0.0.1:5173/sandbox.html`) + live English websites | Actual MV3 messaging, Shadow DOM overlay layout, English-first UI rendering, cross-tab persistence, goal compilation, security blocks, and keyboard/simulator controls (`Alt+ArrowRight/Left/Enter/Backspace`) | Real human webcam landmarks or real room-noise speech recognition |
| **Tier C** | **Manual Webcam & Live Microphone Human Trials** | Physical webcam + physical microphone in Chrome using Setup & Home views | Actual MediaPipe landmark stability, 10s calibration success, natural short-blink rejection, real `en-US` `SpeechRecognition` intent/command/dictation latency, and physical fatigue/comfort | Not reproducible headless; must be logged per participant/session with timestamps |

---

## 2. Environment Pre-Flight Checklist (Tier B & Tier C)

1. Build production MV3 extension:
   - Run `npm run build` and verify `dist/manifest.json`, `dist/background.js`, `dist/content.js`, `dist/sidepanel.html`, and `dist/wasm/*` + `dist/models/*` exist.
2. Start demo storefront sandbox (optional for standalone sandbox checks; required for `ForgeMart` tests):
   - Run `npm run dev:sandbox` -> verify `http://127.0.0.1:5173/sandbox.html` renders `ForgeMart`.
3. Optional local Groq semantic backend (ONLY if testing opt-in LLM mode):
   - Set `GROQ_API_KEY` in backend `.env` / environment, verify `GROQ_MODEL=openai/gpt-oss-20b`, run `npm run start:backend` (`http://127.0.0.1:8787/health` returns `configured: true`).
   - **Security invariant**: Extension code & `chrome.storage.local` must never hold `GROQ_API_KEY`. Default `backendSemanticEnabled` is `false`.
4. Load unpacked extension in Google Chrome:
   - Open `chrome://extensions` -> enable **Developer mode** -> **Load unpacked** -> select `Forger/dist`.
   - Pin Nudge extension icon and click it to open `sidepanel.html`.

---

## 3. Tier B — Real-Browser Extension & Sandbox Interaction Tests

Use either the Side Panel **Dev Tools -> Control simulator** (`#sim-prev`, `#sim-next`, `#sim-select`, `#sim-back`), the Sandbox bar (`#sb-toggle`, `#sb-mode`, `#sb-prev`, `#sb-next`, `#sb-select`, `#sb-back`), or global keyboard shortcuts when overlay is enabled and focus is not inside `<input>`/`<textarea>`:
- `Alt + ArrowRight`: `NEXT`
- `Alt + ArrowLeft`: `PREV`
- `Alt + Enter`: `SELECT`
- `Alt + Backspace`: `BACK`

### Case B1 — English-First Fresh Profile & Guided Setup
- **Precondition:** Fresh extension storage or cleared `chrome.storage.local`.
- **Steps:**
  1. Open `sidepanel.html` -> navigate to **Setup** (`#tab-setup`) and **Settings** (`#tab-settings`).
  2. Inspect `#setup-ui-lang`, `#setup-voice-lang`, `#sel-ui-lang`, `#sel-voice-lang`, and `#intent-badge`.
- **Expected Observable Result:**
  - All headings, tabs, buttons, and placeholders default to English (`Home`, `Setup`, `Settings`, `Dev Tools`, `Enable Nudge`, `Page Goal`).
  - `#setup-ui-lang` === `'en'`, `#setup-voice-lang` === `'en-US'`, `#sel-ui-lang` === `'en'`, `#sel-voice-lang` === `'en-US'`.
  - `#llm-policy-note` in `#tab-dev` states LLM backend proxy is disabled/requires consent (no automatic external call).

### Case B2 — Global Enable Persistence, Cross-Tab Sync & Local Hide
- **Precondition:** Two normal HTTP/HTTPS tabs open (Tab 1: `http://127.0.0.1:5173/sandbox.html`; Tab 2: `https://en.wikipedia.org/wiki/Accessible_computing`), plus one restricted tab (`chrome://extensions`).
- **Steps:**
  1. On Tab 1, click `#btn-toggle-overlay` (`Enable Nudge`). Verify Shadow DOM overlay mounts (`#dot-overlay` active, `#txt-overlay-state` not `Off`).
  2. Switch to Tab 2 without clicking `#btn-toggle-overlay` again; wait 1s.
  3. Trigger `Power Menu` / **Hide on this tab** (local hide), verify `#tab-sync-banner` offers local re-show (`#btn-tab-local-action`).
  4. Switch to `chrome://extensions` and verify `#tab-sync-banner` / error state reports restricted page cleanly without throwing uncaught exceptions.
  5. Reload Tab 1 (`F5`) and verify companion stays enabled across reload.
- **Expected Observable Result:**
  - Single Shadow DOM host exists per tab (no duplicate overlays).
  - Global enable follows across eligible tabs; local hide affects only that tab; microphone remains `Off` unless explicitly started by user.

### Case B3 — Dense Storefront Search + Multi-Constraint Workspace (`ForgeMart`)
- **Precondition:** Active tab on `http://127.0.0.1:5173/sandbox.html`, Nudge enabled.
- **Steps:**
  1. Focus `#intent-goal-input` in Side Panel, enter: `find wireless headphones in stock sorted low to high`, click `#btn-apply-intent` (`Run`).
  2. Observe Shadow DOM Intent Workspace cards in the page overlay.
  3. Step through workspace choices using `Alt+ArrowRight` / `Alt+Enter` (confirm applying search & filter steps, then select result preview).
  4. Inspect `#search-input`, `#filter-category`, `#filter-sort`, `#filter-instock`, and `#activity-log` in `sandbox.html`.
- **Expected Observable Result:**
  - `#search-input` receives clean query (`headphones` or clean keyword without leaking `sorted low to high`), `#filter-sort` updates to `price_asc`, `#filter-instock` checks `true`, and `#activity-log` reflects updated filtered products without auto-triggering destructive buttons (`#btn-clear-cart` or `#checkout-form` submit).

### Case B4 — Risky Action Confirmation Gate (`Clear entire cart` / `Place Order & Pay`)
- **Precondition:** Tab on `sandbox.html`, Nudge enabled.
- **Steps:**
  1. Navigate via overlay (`Browse` -> `Actions` or intent goal `clear cart`) to `Clear entire cart` (`#btn-clear-cart`) or `Place Order & Pay`.
  2. Activate `SELECT` once.
  3. Observe confirmation view -> select `Cancel` (`BACK` or cancel card), verify `#cart-count` stays `1`.
  4. Repeat and explicitly select `Confirm`, verify `#cart-count` changes to `0` and `#activity-log` shows `Removed all items from cart.`.
- **Expected Observable Result:**
  - Single `SELECT` never executes a risky DOM action immediately; explicit secondary confirmation is mandatory, and cancelling leaves page state untouched.

### Case B5 — Cross-Navigation Goal Preservation (`Off-Site Web Search -> SERP`)
- **Precondition:** Active tab on `sandbox.html` (no documentation page controls).
- **Steps:**
  1. Enter off-site goal in `#intent-goal-input`: `search web for WCAG 2.2 focus appearance` (or `open MDN Web Docs` / `search web ergonomic guidelines`).
  2. Confirm proposed web search action in the clarification card.
  3. Observe navigation to `https://www.google.com/search?q=...` (or target site) and inspect `chrome.storage.local` / Shadow DOM overlay on arrival.
- **Expected Observable Result:**
  - Nudge never types off-site search queries into ForgeMart's `#search-input`.
  - Cross-navigation goal re-grounds cleanly on the destination page and clears after TTL/completion without leaking across unrelated tabs.

### Case B6 — Sensitive-Page & Endpoint-Pinning Security Verification (DevTools Network + Console)
- **Precondition:** Chrome DevTools open on both Side Panel and Service Worker (`chrome://extensions` -> Inspect `service worker`), plus an `https://.../login` or `password` page (`<input type="password">`).
- **Steps:**
  1. Even if optional backend consent were enabled, navigate to a page containing `<input type="password">` or URL `/login` / `/checkout` / `/banking` and enter an ambiguous goal.
  2. Inspect Service Worker console & Network tab: confirm **zero** outbound `POST` requests to `127.0.0.1:8787/v1/intent` or `api.groq.com`.
  3. In Service Worker DevTools console (testing defense-in-depth), verify any tampered `LLM_SEMANTIC_PROXY` with non-pinned URL or 3xx redirect returns `{ ok: false, error: 'unauthorized_backend_endpoint' | 'invalid_or_insecure_backend_endpoint' | 'backend_redirect_rejected' }`.
- **Expected Observable Result:**
  - Zero PII, password fields, or sensitive URLs ever leave the browser; zero direct browser-to-Groq requests ever occur.

---

## 4. Tier C — Manual Webcam & Live Microphone Human Trials

> **Note:** Execute only with a physical operator, webcam, and microphone in a normal workspace. Record exact wall-clock timings and ASR transcripts verbatim; never backfill Tier A simulation numbers here.

### Session Metadata Template
- Operator ID / Environment: `[e.g., OP-01 / quiet room, 720p webcam, built-in laptop mic]`
- Camera / Scan Mode Tested: `[ ] Face 2-gesture  [ ] Face 1-gesture  [ ] Hand 2-gesture`
- Speech Recognition Engine / Language: `Chrome Web Speech API (en-US)`

### Case C1 — Camera Permission, 10s Calibration & Anti-Twitch Natural Blink Test
1. Open **Setup** -> select **Face gestures** -> click `#btn-camera` (`Enable Camera`).
2. Confirm `#camera-perm-badge` updates and face landmarks render inside `#overlay-canvas`.
3. Click `#btn-calibrate` (`Calibrate (10s)`), perform comfortable neutral rest + right/left head turns + sustained ~1s blink. Record whether calibration succeeds on first attempt.
4. Keep face centered for **60 seconds** reading text normally with **natural short blinks (150–250ms)** and zero intentional commands.
   - **Record:** Calibration status (`Pass/Fail`), number of false `NEXT`/`PREV`/`SELECT` triggers over 60s (target: `0` false `SELECT` triggers from natural blinks).

### Case C2 — Hands-Free Intent Goal + 2-Gesture Refinement on `ForgeMart`
1. Close Setup preview (`Show camera` off on Home unless debugging), enable Nudge on `sandbox.html`.
2. Switch Voice Mode (`#sel-voice-mode`) to **Page Goal** (`intent`), click `#btn-voice-mic` (`Enable Mic`).
3. Speak naturally in English: `"find wireless headphones in stock sorted low to high"`.
4. Observe `#voice-raw-text` (`Heard:`) and `#voice-interpreted-text` (`Understood:`) in `#voice-transcript-box`. Confirm if repair card appears (`Confirm` / `Correct` / `Repeat` / `Cancel`), or verify compiled workspace in overlay.
5. Complete selection strictly hands-free using calibrated head turns (`PREV`/`NEXT`) and sustained blink (`SELECT`, ~900ms) or 4s hold (`BACK`).
   - **Record:** Raw ASR transcript, elapsed wall-clock seconds from mic speech start to final product filter applied, total physical gestures performed, and whether any accidental triggers occurred.

### Case C3 — Dictation Mode Isolation & Mouth-Gesture Conflict Suppression
1. Navigate overlay to a text field (e.g., `#checkout-form input[name="address"]` or `#search-input`), switch Voice Mode to **Dictation**, or activate voice dictation directly on an active input.
2. Speak `"245 Oakridge Avenue"` while making natural jaw/mouth movement.
3. Verify:
   - Text fills **only** the bound target element on the bound tab (`activeTabTarget.dictationTargetNudgeId`).
   - Mouth-based gesture signals (e.g. `jawOpen` / `smile`) are suppressed during active dictation (`#voice-conflict-note` shown when applicable) while non-mouth gestures remain responsive.
   - Saying `"clear order"` or `"place order"` in Dictation enters text literally and **never** fires DOM buttons or `close_tab`.

---

## 5. Raw Browser Observation Log Sheet

| Run ID | Tier (B/C) | Case ID | Modality | Task / Spoken or Typed Input | Expected Outcome | Actual Observed Browser Result | Time (s) | Errors / Console Issues | Status (`PASS`/`FAIL`) |
|---|---|---|---|---|---|---|---|---|---|
| RB-01 | Tier B | B1 | Keyboard/DOM | Fresh `sidepanel.html` load | English UI, `en` + `en-US`, LLM off | _Pending manual browser run_ | — | — | — |
| RB-02 | Tier B | B2 | Keyboard/DOM | Toggle Nudge across 3 tabs | Cross-tab sync + local hide + restricted safe | _Pending manual browser run_ | — | — | — |
| RB-03 | Tier B | B3 | Simulator/Keys | `"find wireless headphones in stock sorted low to high"` | Query + stock + sort applied safely | _Pending manual browser run_ | — | — | — |
| RB-04 | Tier B | B4 | Simulator/Keys | `Clear entire cart` cancel & confirm | Risk gate blocks 1-step click; confirm clears cart | _Pending manual browser run_ | — | — | — |
| RB-05 | Tier B | B5 | Simulator/Keys | `"search web for WCAG 2.2 focus appearance"` | Opens Google search, preserves goal, no off-site leak | _Pending manual browser run_ | — | — | — |
| RB-06 | Tier B | B6 | Security/Net | `/login` password page + proxy tamper check | 0 outbound LLM calls; tampered endpoints rejected | _Pending manual browser run_ | — | — | — |
| HC-01 | Tier C | C1 | Webcam (Face) | 10s calibration + 60s natural blink rest | Calibration valid; 0 false `SELECT` triggers | _Pending human trial_ | — | — | — |
| HC-02 | Tier C | C2 | Mic + Webcam | `"find wireless headphones in stock sorted low to high"` | End-to-end hands-free filter & selection | _Pending human trial_ | — | — | — |
| HC-03 | Tier C | C3 | Mic Dictation | `"245 Oakridge Avenue"` in checkout field | Bound input filled; mouth gestures suppressed | _Pending human trial_ | — | — | — |
