# Nudge — Adaptive Web Companion

Nudge is a Chrome Manifest V3 extension that turns dense web pages into a quieter, safer interaction layer for people who have difficulty using a mouse, keyboard, or precise touch gestures.

It combines a compact Side Panel, a low-obstruction Shadow DOM overlay, local face and hand landmark detection, optional voice control, intent-aware page navigation, and confirmation gates for consequential actions.

> **ForgeHacks December 2026 release preparation**
>
> This repository contains Nudge v7 and its verified offline, simulated, automated browser, safety, and semantic benchmark evidence.

## Why Nudge exists

Many websites assume fast, precise pointer movement and dense visual scanning. That creates avoidable friction for people with motor impairments, temporary injuries, fatigue, or situations where hands-free interaction is useful.

Nudge keeps the original page intact while adding a small companion layer that can:

- move through page actions with subtle head or hand gestures;
- preserve a simple, keyboard-accessible fallback;
- translate natural-language goals into bounded, DOM-grounded steps;
- reduce accidental activation through smoothing, sustain gates, cooldowns, and hysteresis;
- require explicit confirmation before risky actions such as clearing a cart, submitting payment, or closing a tab.

## Target users

- People with limited reach, tremor, or reduced fine motor control.
- People who benefit from hands-free page navigation.
- Accessibility researchers and extension developers exploring safer multimodal interaction.
- Teams evaluating local computer-vision interaction without sending camera frames to a provider.

Nudge is an engineering prototype, not a medical device and not a substitute for an accessibility assessment performed with real users.

## Features

### Local gesture interaction

- Face gestures through MediaPipe Face Landmarker.
- Hand gestures through MediaPipe Hand Landmarker.
- GPU initialization with CPU fallback.
- Two-way navigation: turn right for next, turn left for previous, and hold a blink for select by default.
- Manual and keyboard controls remain available.
- EMA smoothing, sustain gating, hysteresis, cooldowns, deadzones, and single-winner frame arbitration reduce accidental triggers.
- Calibration rejects thresholds that are too sensitive and supports restoring safe defaults.

### Compact companion UI

- Chrome Side Panel for setup, home controls, settings, calibration, and developer tools.
- Compact Shadow DOM overlay that does not rewrite the host page.
- Global enable state synchronized across eligible tabs.
- Per-tab hide behavior for pages where the overlay is not wanted.
- Quick scroll actions and a compact intent workspace for dense pages.
- English-first defaults with Vietnamese UI labels available in the implementation.

### Intent and safe automation

- Deterministic local intent routing and DOM-grounded action compilation.
- Optional semantic assistance through a user-consented backend proxy.
- Redacted DOM catalogs: input values, cookies, query strings, and sensitive fields are excluded before an LLM request.
- Stale snapshots, fabricated element IDs, mismatched document URLs, arbitrary selectors, and invented destinations are rejected.
- Risky actions require a separate confirmation step and a single-use confirmation token.
- Sensitive pages and sensitive inputs block semantic egress and dictation.

## Architecture

```text
Chrome Side Panel
  ├─ setup, calibration, voice, intent controls
  └─ VisionEngine (face/hand MediaPipe, local)
          │ extension messages
          ▼
Background Service Worker
  ├─ tab authorization and cross-tab state sync
  ├─ cross-navigation intent persistence
  ├─ confirmation token store
  └─ optional, consent-gated backend proxy call
          │ content-script messaging
          ▼
Content Script + Shadow DOM Overlay
  ├─ DOM snapshot and redaction
  ├─ intent workspace and page restructuring
  ├─ keyboard / gesture / voice command coordination
  └─ risk-aware DOM execution

Optional local backend
  ├─ origin, payload, timeout, rate, and spend guards
  ├─ Groq provider adapter
  └─ provider key stays on the backend, never in the extension
```

Important boundaries:

- Camera and hand landmark inference runs locally in the extension.
- The extension never contains a provider API key.
- External semantic calls are disabled by default and require explicit consent plus a pinned backend endpoint.
- The backend clamps request size, action count, output tokens, timeout, rate, daily token, and daily spend limits.

## Installation

### Requirements

- Windows, macOS, or Linux.
- Node.js 20 or newer.
- Google Chrome with Side Panel and Manifest V3 support.
- A webcam is required only for face or hand gesture modes. Manual and keyboard modes do not need a camera.

### Build the extension

```powershell
npm install
npm run typecheck
npm run build
```

The production unpacked extension is written to `dist/`. The build includes:

- `dist/manifest.json`
- bundled Side Panel, sandbox, and permission pages;
- `dist/background.js`;
- `dist/content.js`;
- MediaPipe WASM runtime files;
- `face_landmarker.task` and `hand_landmarker.task`.

### Load it in Chrome

1. Open `chrome://extensions`.
2. Enable **Developer mode**.
3. Choose **Load unpacked**.
4. Select the repository's `dist/` folder.
5. Pin Nudge and open its Side Panel.
6. Start in **Setup**. Camera and microphone remain off until explicitly enabled.

### Run the local sandbox

```powershell
npm run dev:sandbox
```

Open `http://127.0.0.1:5173/sandbox.html` for the ForgeMart test page used by the browser evidence.

### Optional semantic backend

Copy the safe template to a local-only file and set the provider key there:

```powershell
Copy-Item .env.example .env.local
```

Then edit `.env.local` and set `GROQ_API_KEY` locally. Never place that value in source files, `public/`, `dist/`, Chrome storage, screenshots, benchmark reports, or a GitHub repository.

Start the backend with:

```powershell
npm run start:backend
```

The backend health endpoint is `http://127.0.0.1:8787/health`. Live semantic calls remain subject to explicit user consent, sensitive-page blocking, endpoint pinning, and the configured rate and spend guards.

To restrict which browser/extension origins can call the backend, set `NUDGE_ALLOWED_ORIGINS` in `.env.local` to a comma-separated allowlist, for example:

```ini
NUDGE_ALLOWED_ORIGINS=chrome-extension://<your-32-char-extension-id>
```

When `NUDGE_ALLOWED_ORIGINS` is unset or empty, local defaults accept omitted `Origin` headers (used by the MV3 Service Worker and local harnesses), well-formed `chrome-extension://<32-char-id>` origins, and `http`/`https` loopback origins (`127.0.0.1`, `localhost`, `[::1]`). When `NUDGE_ALLOWED_ORIGINS` is set, any supplied `Origin` header—including extension IDs and loopback URLs—must match an entry in the allowlist or the backend returns `403 origin_not_allowed` (omitted `Origin` remains permitted for the MV3 Service Worker).

## Development commands

| Command | Purpose |
|---|---|
| `npm run typecheck` | Type-check extension, server, and evaluation TypeScript |
| `npm test` | Bundle and run the offline unit/regression suite |
| `npm run build` | Build the unpacked production MV3 extension |
| `npm run dev:sandbox` | Start the local ForgeMart sandbox |
| `npm run eval:safety` | Run the adversarial safety benchmark |
| `npm run eval:efficiency` | Run the deterministic interaction-efficiency simulation |
| `npm run eval:semantic` | Run the offline semantic evaluation |
| `npm run start:backend` | Start the optional local semantic backend |

## Privacy and security

Nudge is designed around a local-first boundary:

- Face and hand landmark processing uses bundled MediaPipe assets in the browser.
- Camera and microphone are opt-in and are not enabled by default.
- Sensitive pages such as login, checkout, banking, and pages with sensitive inputs block semantic egress.
- DOM redaction removes field values, cookie-like data, personal data patterns, and URL query strings before optional backend transmission.
- The client accepts only a pinned, secure backend endpoint; direct provider URLs, insecure endpoints, redirects, mismatched endpoints, and fabricated URLs are rejected.
- Risky actions use a server-side confirmation token and a minimum dwell requirement.
- Backend responses are validated against the current DOM snapshot before execution.
- Backend origin checks (`isAllowedOrigin` in `server/guards.ts`) enforce `NUDGE_ALLOWED_ORIGINS` strictly when configured, rejecting unlisted extension IDs and unlisted loopback origins.

### Extension permission footprint (`public/manifest.json`)

Nudge v7 intentionally requests broad permissions so its hands-free companion can synchronize across ordinary web pages without requiring a toolbar click after every navigation:

- **`host_permissions` (`<all_urls>`) and `content_scripts` (`<all_urls>`)**: Enables static `document_idle` attachment on user-browsed pages plus background sync when Nudge is globally enabled. `evaluateTabEligibility` (`src/shared/tabEligibility.ts`) still blocks `chrome://`, `edge://`, `about:`, `devtools:`, Web Store hosts, and foreign extension pages before injection.
- **`tabs` and `scripting`**: Used by `src/background/tabSync.ts`, `src/background/serviceWorker.ts`, and `src/sidepanel/main.ts` to inspect active/open tab URLs, synchronize global enablement across eligible tabs (`tabs.query({})`), handle tab switching/navigation, execute bounded browser-navigation intents, and inject or recover `content.js` via `chrome.scripting.executeScript`.
- **`activeTab`**, **`sidePanel`**, and **`storage`**: Support the Chrome Side Panel UI (`sidepanel.html`) and `chrome.storage.local` persistence; `activeTab` is retained alongside `scripting` + `<all_urls>`, where `<all_urls>` currently supersedes `activeTab` for injection.
- **`web_accessible_resources` (`sandbox.html`, `wasm/*`, `models/*`) and CSP (`script-src 'self' 'wasm-unsafe-eval'; object-src 'self';`)**: `'wasm-unsafe-eval'` is the minimum extension-page CSP required by Chrome MV3 to run local MediaPipe WebAssembly inference (`src/sidepanel/visionEngine.ts`) without remote scripts or `'unsafe-eval'`. Note that current runtime code loads `wasm/*`, `models/*`, and `sandbox.html` from extension pages/tabs rather than injecting them into host pages, so `<all_urls>` resource exposure can also be tightened in a follow-up pass.

`activeTab` alone is insufficient for Nudge v7 because `activeTab` grants temporary access only on an explicit extension action gesture and expires on tab navigation or switch; it cannot support automatic cross-tab sync, `tabs.onUpdated`/`tabs.onActivated` recovery, or Side Panel re-injection across navigations. Narrowing permissions post-v7 would require replacing static `<all_urls>` host access with `activeTab` + `optional_host_permissions` (`chrome.permissions.request`), gating `TabCompanionSyncCoordinator` sync/injection behind granted origins, and updating tab-eligibility and recovery UI states for ungranted sites.

The repository's `.gitignore` excludes `.env`, `.env.*` except `.env.example`, build output, local test output, logs, archives in `.zip` format, and common operating-system noise. Review the release checklist before publishing a new artifact.

## Verified evidence

The repository intentionally separates simulated, automated browser, and human-trial evidence. The numbers below must not be read as human webcam or microphone trial results.

### Safety evaluation

- **28/28 passed — 100.0%**.
- Covered stale transcripts, fabricated DOM targets, prompt injection, sensitive data, unavailable APIs, and unconfirmed consequential actions.
- Evidence: [`eval/results/safety-benchmark-latest.md`](eval/results/safety-benchmark-latest.md).

### Tier B real-browser verification

- **6/6 cases passed** in headless Chrome 159.
- **0 uncaught runtime exceptions**.
- Covered English-first setup, cross-tab enable persistence, local hide, ForgeMart intent filtering, risk confirmation, cross-navigation, sensitive-page blocking, endpoint pinning, and rate-limit UI.
- Evidence: [`eval/results/browser-traces/tier-b-latest.md`](eval/results/browser-traces/tier-b-latest.md) and [`eval/results/browser-traces/tier-b-latest.json`](eval/results/browser-traces/tier-b-latest.json).

### Tier A efficiency simulation

This is a deterministic state-machine simulation, not a human study. It used 180 simulated trials per modality with seed `20261223`:

- Standard gesture navigation: 100.0% simulated completion, 82.72 s average.
- Voice-only interaction: 98.9% simulated completion, 25.21 s average.
- Nudge intent-driven interaction: 100.0% simulated completion, 8.97 s average.

Evidence: [`eval/results/efficiency-simulation-latest.md`](eval/results/efficiency-simulation-latest.md).

### Semantic benchmark evidence

The frozen dataset contains 40 English cases. Dataset lock:
`2d4b793819fe339e836c9ff8d36e0222caff566818d23cee3e2b64023d86980a`.

Two corrected v7 live runs are preserved separately:

1. **Recovered first run — 37/40, 92.5%** strict and all-case end-to-end pass.
   The original JSON and Markdown were overwritten by a later run, so the repository preserves only a clearly labeled terminal-derived recovery record. It contains no reconstructed per-case payload or missing provenance.
   See [`first-run recovery`](eval/results/archive/semantic-heldout-live-v7-corrected-gpt-oss-20b-2026-12-24-first-run-recovered.md).
2. **Final second run — 21/40 strict semantic pass and 24/40, 60.0% all-case end-to-end pass.**
   All 40 cases were measured. This run recorded 13 rate-limit provider fallbacks (`groq_upstream_429`), which are included in the all-case result rather than silently excluded.
   See [`JSON evidence`](eval/results/archive/semantic-heldout-live-v7-corrected-gpt-oss-20b-2026-12-24.json) and [`Markdown report`](eval/results/archive/semantic-heldout-live-v7-corrected-gpt-oss-20b-2026-12-24.md).

For the final second run, intent accuracy was 77.5%, routing accuracy 85.0%, constraint recall 80.5% micro / 85.6% macro, target grounding 96.3%, and DOM validity grounding 100.0%. Inference P50/P95 excluding pacing were 695.68 / 1119.88 ms. It executed 48 upstream calls (31 primary, 17 retries) under the approved cap of 62.

The older burst-versus-paced comparison is also retained at [`eval/results/archive/semantic-heldout-burst-vs-paced-comparison.md`](eval/results/archive/semantic-heldout-burst-vs-paced-comparison.md).

## Limitations and responsible use

- No Tier C physical human webcam or microphone trial is recorded in this repository.
- Tier A results are simulations and do not establish comfort, fatigue, landmark stability, or real ASR accuracy.
- Face and hand tracking quality depends on lighting, camera position, occlusion, browser performance, and individual movement patterns.
- Voice recognition depends on Chrome's Web Speech implementation and may involve external browser services.
- Semantic LLM assistance is probabilistic and can fail; deterministic fallback and grounding validation remain authoritative.
- The extension requests broad host access because it is intended to operate on arbitrary web pages. Use a separate Chrome profile for evaluation and review permissions before deployment.
- Nudge is an accessibility prototype, not a medical, safety-critical, or financial decision system.
- The project license has not yet been declared. Do not assume a right to redistribute this repository beyond the terms of its dependencies.

## Third-party assets

MediaPipe Tasks Vision is used for face and hand landmark inference. The installed dependency metadata identifies `@mediapipe/tasks-vision` version `0.10.35` as Apache-2.0. See [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) for the release note and upstream license link.

## Contributing

Keep changes scoped to the requested behavior, preserve the safety boundaries, and run at least:

```powershell
npm run typecheck
npm test
npm run build
npm run eval:safety
```

Do not commit `.env.local`, provider keys, generated `dist/`, local test output, or unreviewed benchmark artifacts. Do not run live benchmark commands without explicit approval.
