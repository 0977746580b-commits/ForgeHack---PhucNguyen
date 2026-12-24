# Nudge Secure Backend LLM Architecture (Design Draft — Live Calls Disabled)

> **Status:** Architecture & client contract implemented in `src/shared/llmAdapter.ts` with `liveCallsEnabled: false`. **No live LLM network calls are executed** until provider selection, privacy boundaries, cost controls, and backend deployment are reviewed and approved.

---

## 1. Security & Key Custody Boundary

```text
[Content Script] -> [Side Panel / Background] -> (HTTPS + User Session Token) -> [Nudge Backend Proxy] -> [LLM Provider API]
     |                        |                                                          |
  Fresh DOM             RedactedDomCatalog                                      Provider API Keys
  Snapshot              (no PII, no values,                                     (env / secret manager,
  (in-page)              no query params)                                        NEVER shipped to Chrome)
```

- **Zero Client-Side Secrets:** Provider API keys live exclusively on the backend proxy (`env` / secret vault). They are never bundled in `dist/`, stored in `chrome.storage.local`, or sent in client headers.
- **HTTPS-Only Proxy Endpoint:** `SecureBackendLlmAdapter` refuses non-`https://` endpoints and rejects secret-shaped strings via `assertNoClientSideSecrets()`.
- **Review Gate:** `DEFAULT_LLM_BACKEND_POLICY.liveCallsEnabled` defaults to `false`. Even if instantiated with a proxy URL, no transport call runs unless explicitly enabled after architecture review.

---

## 2. Privacy & Data Minimization (`RedactedDomCatalog`)

Before any request envelope (`SecureBackendRequestEnvelope`) leaves the extension:
1. `redactDomSnapshotForLLM(snapshot)` strips all input values, placeholder/hint text containing user data, cookies, and URL query strings (`origin + pathname` only).
2. `buildSecureBackendRequest()` caps the action catalog to `maxCatalogActions = 40` and truncates the spoken/typed goal to `240` characters.
3. Sensitive fields (`password`, `otp`, `cvv`, `card-number`, etc.) are never filled or dictated and carry `isRisky` / redacted metadata only.

---

## 3. Grounding & Anti-Hallucination Controls

The backend response (`SecureBackendResponseEnvelope`) supports two bounded tasks:
1. **Semantic Intent Routing (`routeHint`)**: Assists when phrasing is indirect (`page_intent` vs `browser_intent` vs `ambiguous_or_unsupported`).
2. **DOM-Grounded Action Ranking (`rankedActions` + `proposedPlan`)**:
   - Every proposed `nudgeId`, `expectedKind`, `expectedRawLabel`, and `select` option index/label is strictly verified against the live `DomSnapshot` by `validateIntentPlan()`.
   - Stale `snapshotId`, mismatched `documentUrl`, fabricated IDs, or attempts to downgrade `requiresConfirmation` on risky actions are automatically rejected.
   - **No Invented URLs:** The response schema (`proposedWebSearchQuery`) allows only a plain search query string, never an arbitrary destination URL.

---

## 4. Cost & Rate Controls (`LlmBudgetGuard`)

| Control | Default | Behavior on Breach |
|---|---|---|
| `liveCallsEnabled` | `false` | Immediate fallback to deterministic router/compiler |
| `dailyRequestCap` | `80 / day` | Blocks external calls; uses local deterministic plan |
| `minIntervalMs` | `1500 ms` | Debounces rapid voice/UI retries |
| `maxCatalogActions` | `40` | Bounds prompt token size per page |
| `maxOutputTokens` | `450` | Bounds response generation cost |
| `requestTimeoutMs` | `4500 ms` | Falls back cleanly on slow/offline networks |

---

## 5. Pre-Approval Checklist Before Enabling Live Calls

1. Select LLM provider & data retention policy (zero-data-retention / non-training tier).
2. Deploy authenticated Nudge Backend Proxy with per-user rate limiting and audit logging.
3. Review telemetry & consent notice in Side Panel before toggling `liveCallsEnabled: true`.
