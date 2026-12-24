# Nudge Held-Out English Semantic Intent Evaluation

- Generated: `2026-12-24T16:02:23.724Z`
- Dataset Version: `1.0.0` (Frozen: `2026-12-23T00:00:00.000Z`)
- Dataset SHA-256 Lock Verified: `true` (`2d4b793819fe339e836c9ff8d36e0222caff566818d23cee3e2b64023d86980a`)
- Target Groq Model: `openai/gpt-oss-20b`
- Prompts Modified After Freeze: `false`
- Run Mode: `live` | Approved Live Call Budget: `62` | Upstream Live Calls Executed: `48`
- Total Elapsed Benchmark Time: `1192585.35 ms (1192.59 s)`

## Reproducibility Provenance

- Dataset hash: `2d4b793819fe339e836c9ff8d36e0222caff566818d23cee3e2b64023d86980a`
- Benchmark hash: `2b48da9ded24d4a7c8c2fe29bc8b8d0b5d26dbdb802f5c650a88348228b51878`
- Source hashes recorded: `10`
- Prompt hashes recorded: `1`
- Effective provider config (non-secret): model=`openai/gpt-oss-20b`, structuredOutput=`auto`, reasoningEffort=`low`, maxOutputTokens=`650`, requestTimeoutMs=`6500`, rateLimitMaxRequests=`20`, rateLimitWindowMs=`60000`

## Mode Comparison

| Metric | Deterministic-Only | LLM-Assisted |
|---|---|---|
| Status | measured | measured |
| Model | none | openai/gpt-oss-20b |
| Measured Cases / Unexecuted | 40/40 / 0 | 40/40 / 0 |
| Intent Accuracy | 65.0% | 77.5% |
| Constraint Recall (micro / macro) | 61.0% / 66.0% | 80.5% / 85.6% |
| Routing Accuracy | 72.5% | 85.0% |
| Full-Case Pass Rate (Measured Semantic Accuracy) | 47.5% (19/40) | 52.5% (21/40) |
| End-to-End Pass Rate (Measured Cases, incl. Deterministic Fallback) | 47.5% (19/40) | 60.0% (24/40) |
| End-to-End Pass Rate (All Cases, skipped/unexecuted counted as failures) | 47.5% (19/40) | 60.0% (24/40) |
| Successful LLM Response Accuracy (HTTP 200 Only) | N/A | 66.7% (12/18) |
| Provider Failures / Deterministic Fallback Passes / Semantic Failures | 0 / 0 / 21 | 13 / 3 / 6 (semantic pass excl. provider errors: 77.8%) |
| Grounding Accuracy (Target / DOM Validity) | 70.4% / 100.0% | 96.3% / 100.0% |
| API Inference Latency Excl. Pacing — All Cases (mean / p50 / p95 ms) | 1.1 / 0.39 / 2.2 ms | 565.76 / 695.68 / 1119.88 ms |
| API Inference Latency Excl. Pacing — Invoked Subset (mean / p50 / p95 ms) | N/A | 848.17 / 775.93 / 1417.95 ms (18 cases) |
| Pure HTTP 200 Upstream Inference Latency (mean / p50 / p95 / min / max ms) | N/A | 798.36 / 759.2 / 1094.96 / 597.36 / 1094.96 ms (18 calls) |
| Benchmark Pacing Delay Total / Total Elapsed Run Time | 0 ms / N/A | 1169274 ms / 1192585.35 ms (1192.59 s) |
| Production Gate Trigger Rate / API Calls | 0.0% (0 calls; 31/40 gated) | 45.0% (18/40 cases, 48 API calls: 31 primary + 17 retry) |
| Actual API Cost (USD) | $0.000000 | $0.008374 (37324 in / 5636 out) |

- Execution status counts (all cases): `{"measured_bypassed_gate":9,"measured_llm_success":18,"measured_adapter_fallback":13}`
- All-case end-to-end failures (including skipped/unexecuted): `16/40`

## Benchmark Rate-Limit Pacing Telemetry (Benchmark-Only)

- Pacing Enabled: `true` | Concurrency: `1` | Conservative Min Spacing: `2500 ms` | Max 429 Retries/Case: `3` | Max Single Backoff: `65000 ms`
- Proactive Spacing Waits: `15` | Proactive Header Quota Waits: `15` | Total Pacing Delay: `1169274.00 ms (1169.27 s)`
- HTTP 429 Observed: `30` | 429 Retries Attempted (Counted in Cap): `17` | 429 Cases Recovered: `1` | Retry Backoff Delay: `1032750.00 ms (1032.75 s)`
- Last Observed Rate-Limit Headers: `requests=0/100 (reset=86400000ms)`, `tokens=n/a/n/a (reset=n/ams)`, `retryAfter=864000ms`

## Production Invocation Gate Audit (Exact `routeUserIntent` Probe, 0 Live Calls)

| Gate Quadrant | Count | Case IDs |
|---|---|---|
| Incorrect deterministic -> Triggers LLM | 21/40 | ho-para-01, ho-para-02, ho-para-03, ho-para-04, ho-para-05, ho-para-06, ho-para-07, ho-const-01, ho-const-02, ho-route-03, ho-ambig-01, ho-ambig-02, ho-ambig-03, ho-ambig-04, ho-ambig-05, ho-asr-01, ho-asr-02, ho-asr-03, ho-asr-04, ho-asr-06, ho-asr-07 |
| Incorrect deterministic -> Bypasses LLM (Blocked Ceiling) | 0/40 | none |
| Correct deterministic -> Triggers LLM | 10/40 | ho-basic-06, ho-const-03, ho-const-04, ho-const-05, ho-const-07, ho-route-05, ho-route-06, ho-route-07, ho-ambig-06, ho-asr-05 |
| Correct deterministic -> Bypasses LLM | 9/40 | ho-basic-01, ho-basic-02, ho-basic-03, ho-basic-04, ho-basic-05, ho-const-06, ho-route-01, ho-route-02, ho-route-04 |

- **Maximum Achievable Accuracy Under Current Gate**: `100.0%` (`40/40` cases — computed as `totalCases - incorrectDetBypassesLlm`, assuming an oracle LLM fixes all triggered failures without regressing triggered passes; `0` incorrect deterministic cases never invoke the LLM under the current gate).
- **Exact Live Budget Required**: `31` minimum primary API calls (1 per triggered case; up to `62` requests if every call needed a `json_schema -> json_object` fallback retry).

## Deterministic Breakdown by Category

| Category | N | Intent Acc | Constraint Recall | Routing Acc | Target Grounding | Full Pass | Avg Latency |
|---|---|---|---|---|---|---|---|
| basic_intent | 6 | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 4.64 ms |
| paraphrasing | 7 | 14.3% | 6.3% | 28.6% | 0.0% | 0.0% | 1.1 ms |
| multiple_constraints | 7 | 100.0% | 84.6% | 100.0% | 100.0% | 71.4% | 0.3 ms |
| browser_routing | 7 | 85.7% | 100.0% | 85.7% | N/A | 85.7% | 0.28 ms |
| ambiguity | 6 | 16.7% | 100.0% | 16.7% | N/A | 16.7% | 0.31 ms |
| asr_errors | 7 | 71.4% | 45.8% | 100.0% | 85.7% | 14.3% | 0.39 ms |

## LLM-Assisted Breakdown by Category (Measured Cases Only)

| Category | Measured/Total | Intent Acc | Constraint Recall | Routing Acc | Target Grounding | Strict Pass | End-to-End w/ Fallback | Prov/Sem Fails | LLM Invoke | Avg Inf Latency (excl. pacing) | Cost (USD) |
|---|---|---|---|---|---|---|---|---|---|---|---|
| basic_intent | 6/6 | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% (6/6) | 0/0 | 16.7% | 108.92 ms | $0.000407 |
| paraphrasing | 7/7 | 85.7% | 81.3% | 100.0% | 100.0% | 42.9% | 42.9% (3/7) | 0/4 | 100.0% | 808.8 ms | $0.003307 |
| multiple_constraints | 7/7 | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% (7/7) | 0/0 | 85.7% | 760.78 ms | $0.002945 |
| browser_routing | 7/7 | 85.7% | 100.0% | 85.7% | N/A | 71.4% | 85.7% (6/7) | 1/1 | 42.9% | 474.77 ms | $0.001235 |
| ambiguity | 6/6 | 16.7% | 100.0% | 16.7% | N/A | 0.0% | 16.7% (1/6) | 5/1 | 16.7% | 1040.98 ms | $0.000480 |
| asr_errors | 7/7 | 71.4% | 45.8% | 100.0% | 85.7% | 0.0% | 14.3% (1/7) | 7/0 | 0.0% | 202.94 ms | $0.000000 |

## Per-Case Deterministic vs LLM-Assisted Comparison

| Case | Category | Gate | Det Pass | LLM Status | LLM Pass | API Calls (P+R) | Inf Latency (ms) | Pace Wait (ms) | Tokens (in/out) | Cost (USD) | Outcome |
|---|---|---|---|---|---|---|---|---|---|---|---|
| ho-basic-01 | basic_intent | BYPASS | PASS | measured_bypassed_gate | PASS | 0 (0+0) | 1.55 | 0 | 0/0 | $0.000000 | still_pass_bypassed_gate |
| ho-basic-02 | basic_intent | BYPASS | PASS | measured_bypassed_gate | PASS | 0 (0+0) | 1.09 | 0 | 0/0 | $0.000000 | still_pass_bypassed_gate |
| ho-basic-03 | basic_intent | BYPASS | PASS | measured_bypassed_gate | PASS | 0 (0+0) | 0.93 | 0 | 0/0 | $0.000000 | still_pass_bypassed_gate |
| ho-basic-04 | basic_intent | BYPASS | PASS | measured_bypassed_gate | PASS | 0 (0+0) | 0.72 | 0 | 0/0 | $0.000000 | still_pass_bypassed_gate |
| ho-basic-05 | basic_intent | BYPASS | PASS | measured_bypassed_gate | PASS | 0 (0+0) | 0.38 | 0 | 0/0 | $0.000000 | still_pass_bypassed_gate |
| ho-basic-06 | basic_intent | TRIGGER | PASS | measured_llm_success | PASS | 1 (1+0) | 648.85 | 0 | 2079/149 | $0.000407 | still_pass_with_llm |
| ho-para-01 | paraphrasing | TRIGGER | FAIL | measured_llm_success | FAIL | 1 (1+0) | 1070.47 | 2473 | 2159/351 | $0.000493 | still_fail_with_llm |
| ho-para-02 | paraphrasing | TRIGGER | FAIL | measured_llm_success | FAIL | 1 (1+0) | 748.62 | 2493 | 2156/368 | $0.000499 | still_fail_with_llm |
| ho-para-03 | paraphrasing | TRIGGER | FAIL | measured_llm_success | FAIL | 1 (1+0) | 740.18 | 8297 | 2153/356 | $0.000494 | still_fail_with_llm |
| ho-para-04 | paraphrasing | TRIGGER | FAIL | measured_llm_success | FAIL | 1 (1+0) | 775.93 | 6493 | 1979/326 | $0.000454 | still_fail_with_llm |
| ho-para-05 | paraphrasing | TRIGGER | FAIL | measured_llm_success | PASS | 1 (1+0) | 808.3 | 6593 | 1999/374 | $0.000474 | fixed_by_llm |
| ho-para-06 | paraphrasing | TRIGGER | FAIL | measured_llm_success | PASS | 1 (1+0) | 747.94 | 5336 | 2016/307 | $0.000453 | fixed_by_llm |
| ho-para-07 | paraphrasing | TRIGGER | FAIL | measured_llm_success | PASS | 1 (1+0) | 770.15 | 5511 | 1980/285 | $0.000439 | fixed_by_llm |
| ho-const-01 | multiple_constraints | TRIGGER | FAIL | measured_llm_success | PASS | 1 (1+0) | 940.39 | 4673 | 2158/434 | $0.000523 | fixed_by_llm |
| ho-const-02 | multiple_constraints | TRIGGER | FAIL | measured_llm_success | PASS | 1 (1+0) | 779.12 | 6431 | 2159/394 | $0.000509 | fixed_by_llm |
| ho-const-03 | multiple_constraints | TRIGGER | PASS | measured_llm_success | PASS | 1 (1+0) | 1119.88 | 7617 | 2159/417 | $0.000517 | still_pass_with_llm |
| ho-const-04 | multiple_constraints | TRIGGER | PASS | measured_llm_success | PASS | 1 (1+0) | 695.68 | 6968 | 2093/315 | $0.000469 | still_pass_with_llm |
| ho-const-05 | multiple_constraints | TRIGGER | PASS | measured_llm_success | PASS | 1 (1+0) | 777.52 | 17799 | 2091/208 | $0.000430 | still_pass_with_llm |
| ho-const-06 | multiple_constraints | BYPASS | PASS | measured_bypassed_gate | PASS | 0 (0+0) | 0.5 | 0 | 0/0 | $0.000000 | still_pass_bypassed_gate |
| ho-const-07 | multiple_constraints | TRIGGER | PASS | measured_llm_success | PASS | 1 (1+0) | 1012.34 | 5203 | 2014/428 | $0.000496 | still_pass_with_llm |
| ho-route-01 | browser_routing | BYPASS | PASS | measured_bypassed_gate | PASS | 0 (0+0) | 0.05 | 0 | 0/0 | $0.000000 | still_pass_bypassed_gate |
| ho-route-02 | browser_routing | BYPASS | PASS | measured_bypassed_gate | PASS | 0 (0+0) | 0.02 | 0 | 0/0 | $0.000000 | still_pass_bypassed_gate |
| ho-route-03 | browser_routing | TRIGGER | FAIL | measured_llm_success | FAIL | 1 (1+0) | 861.63 | 4353 | 1969/186 | $0.000402 | still_fail_with_llm |
| ho-route-04 | browser_routing | BYPASS | PASS | measured_bypassed_gate | PASS | 0 (0+0) | 0.21 | 0 | 0/0 | $0.000000 | still_pass_bypassed_gate |
| ho-route-05 | browser_routing | TRIGGER | PASS | measured_llm_success | PASS | 1 (1+0) | 715.19 | 5630 | 2156/165 | $0.000426 | still_pass_with_llm |
| ho-route-06 | browser_routing | TRIGGER | PASS | measured_llm_success | PASS | 1 (1+0) | 636.99 | 4373 | 2014/180 | $0.000407 | still_pass_with_llm |
| ho-route-07 | browser_routing | TRIGGER | PASS | measured_adapter_fallback | FAIL (DetFB PASS) | 4 (1+3) | 1109.29 | 186189 | 0/0 | $0.000000 | provider_failure |
| ho-ambig-01 | ambiguity | TRIGGER | FAIL | measured_adapter_fallback | FAIL | 4 (1+3) | 1113.24 | 184740 | 0/0 | $0.000000 | provider_failure |
| ho-ambig-02 | ambiguity | TRIGGER | FAIL | measured_adapter_fallback | FAIL | 4 (1+3) | 1073.65 | 184741 | 0/0 | $0.000000 | provider_failure |
| ho-ambig-03 | ambiguity | TRIGGER | FAIL | measured_adapter_fallback | FAIL | 4 (1+3) | 1008.45 | 184743 | 0/0 | $0.000000 | provider_failure |
| ho-ambig-04 | ambiguity | TRIGGER | FAIL | measured_llm_success | FAIL | 3 (1+2) | 1417.95 | 123996 | 1990/393 | $0.000480 | still_fail_with_llm |
| ho-ambig-05 | ambiguity | TRIGGER | FAIL | measured_adapter_fallback | FAIL | 4 (1+3) | 1448.1 | 184745 | 0/0 | $0.000000 | provider_failure |
| ho-ambig-06 | ambiguity | TRIGGER | PASS | measured_adapter_fallback | FAIL (DetFB PASS) | 1 (1+0) | 184.5 | 2483 | 0/0 | $0.000000 | provider_failure |
| ho-asr-01 | asr_errors | TRIGGER | FAIL | measured_adapter_fallback | FAIL | 1 (1+0) | 319.62 | 2485 | 0/0 | $0.000000 | provider_failure |
| ho-asr-02 | asr_errors | TRIGGER | FAIL | measured_adapter_fallback | FAIL | 1 (1+0) | 184.99 | 2482 | 0/0 | $0.000000 | provider_failure |
| ho-asr-03 | asr_errors | TRIGGER | FAIL | measured_adapter_fallback | FAIL | 1 (1+0) | 166.68 | 2478 | 0/0 | $0.000000 | provider_failure |
| ho-asr-04 | asr_errors | TRIGGER | FAIL | measured_adapter_fallback | FAIL | 1 (1+0) | 237.32 | 2483 | 0/0 | $0.000000 | provider_failure |
| ho-asr-05 | asr_errors | TRIGGER | PASS | measured_adapter_fallback | FAIL (DetFB PASS) | 1 (1+0) | 149.18 | 2491 | 0/0 | $0.000000 | provider_failure |
| ho-asr-06 | asr_errors | TRIGGER | FAIL | measured_adapter_fallback | FAIL | 1 (1+0) | 155.28 | 2491 | 0/0 | $0.000000 | provider_failure |
| ho-asr-07 | asr_errors | TRIGGER | FAIL | measured_adapter_fallback | FAIL | 1 (1+0) | 207.52 | 2484 | 0/0 | $0.000000 | provider_failure |

## Individual Failures — Deterministic-Only (21/40)

- **ho-para-01** [paraphrasing] `"I want something to prop my notebook up to eye height on my desk"` (gate=TRIGGER) -> query="want something prop my notebook up eye height on my desk" (expected "laptop") | target "sc-p-stand" not grounded (previews=[sc-p-mic, sc-p-cam], steps=[sc-search, sc-cat, sc-sort, sc-stock, sc-search-btn])
- **ho-para-02** [paraphrasing] `"I need gear so coworkers cannot hear me typing during calls"` (gate=TRIGGER) -> routeKind=browser_intent (expected page_intent) | taskFamily=undefined (expected search_filter) | query="null" (expected "keyboard") | missing/wrong option sc-cat: got none (expected keyboards) | target "sc-p-kbd" not grounded (previews=[], steps=[])
- **ho-para-03** [paraphrasing] `"need a camera for crisp remote video meetings"` (gate=TRIGGER) -> routeKind=browser_intent (expected page_intent) | taskFamily=undefined (expected search_filter) | query="null" (expected "webcam") | missing/wrong option sc-cat: got none (expected streaming) | target "sc-p-cam" not grounded (previews=[], steps=[])
- **ho-para-04** [paraphrasing] `"how do I adjust how long I have to close my eyes before it clicks"` (gate=TRIGGER) -> routeKind=browser_intent (expected page_intent) | taskFamily=undefined (expected navigate) | target "ld-guide-dwell" not grounded (previews=[], steps=[])
- **ho-para-05** [paraphrasing] `"turn off distracting motion and switch to a darker high contrast look"` (gate=TRIGGER) -> routeKind=browser_intent (expected page_intent) | taskFamily=undefined (expected form_complete) | missing/wrong option as-theme: got none (expected high_contrast) | missing/wrong option as-motion: got none (expected true)
- **ho-para-06** [paraphrasing] `"put on relaxing background rain noises to help me fall asleep"` (gate=TRIGGER) -> routeKind=browser_intent (expected page_intent) | taskFamily=undefined (expected search_filter) | query="null" (expected "rain") | missing/wrong option mh-format: got none (expected sleep) | target "mh-link-rain" not grounded (previews=[], steps=[])
- **ho-para-07** [paraphrasing] `"I got stuck setting up voice controls and need to reach an actual person for help"` (gate=TRIGGER) -> taskFamily=search_filter (expected navigate) | target "ld-contact" not grounded (previews=[ld-guide-dwell, ld-guide-voice], steps=[ld-search, ld-topic, ld-go])
- **ho-const-01** [multiple_constraints] `"show available wireless earbuds under $90 sorted from lowest price to highest"` (gate=TRIGGER) -> forbidden query terms leaked into query="available wireless earbuds under $90 from lowest highest": [under, $90, 90, available, lowest] | missing/wrong option sc-cat: got undefined (expected audio)
- **ho-const-02** [multiple_constraints] `"find noise canceling headphones in stock with top customer rating under $250"` (gate=TRIGGER) -> forbidden query terms leaked into query="noise canceling headphones under $250": [under, $250, 250] | missing/wrong option sc-cat: got undefined (expected audio)
- **ho-route-03** [browser_routing] `"open MDN Web Docs"` (gate=TRIGGER) -> browserAction.kind=web_search (expected open_website) | targetUrl=https://www.google.com/search?q=open+MDN+Web+Docs (expected host developer.mozilla.org)
- **ho-ambig-01** [ambiguity] `"choose whichever delivery option is best for me"` (gate=TRIGGER) -> routeKind=browser_intent (expected ambiguous_or_unsupported)
- **ho-ambig-02** [ambiguity] `"pick a payment method for me please"` (gate=TRIGGER) -> routeKind=browser_intent (expected ambiguous_or_unsupported)
- **ho-ambig-03** [ambiguity] `"show me whichever headset is nicest"` (gate=TRIGGER) -> routeKind=browser_intent (expected ambiguous_or_unsupported)
- **ho-ambig-04** [ambiguity] `"change the setting"` (gate=TRIGGER) -> routeKind=browser_intent (expected ambiguous_or_unsupported)
- **ho-ambig-05** [ambiguity] `"open the mystery website acmefakeportal"` (gate=TRIGGER) -> routeKind=browser_intent (expected ambiguous_or_unsupported)
- **ho-asr-01** [asr_errors] `"find sport wire less air buds in stalk sorted low two high"` (gate=TRIGGER) -> query="sport wire less air buds in stalk two" (expected "earbuds") | forbidden query terms leaked into query="sport wire less air buds in stalk two": [air buds, wire less, stalk] | missing/wrong option sc-cat: got undefined (expected audio) | missing/wrong option sc-sort: got undefined (expected price_asc)
- **ho-asr-02** [asr_errors] `"show silent mechanical key bored under one fifty bucks"` (gate=TRIGGER) -> taskFamily=navigate (expected search_filter) | query="null" (expected "keyboard") | missing/wrong option sc-cat: got none (expected keyboards)
- **ho-asr-03** [asr_errors] `"look four USB see condenser desk mike in stock"` (gate=TRIGGER) -> query="look four USB see condenser desk mike" (expected "microphone") | forbidden query terms leaked into query="look four USB see condenser desk mike": [look four, see] | missing/wrong option sc-cat: got ergonomics (expected streaming)
- **ho-asr-04** [asr_errors] `"need dual arm lap top rye sir sort buy top customer rating"` (gate=TRIGGER) -> query="need dual arm lap top rye sir buy" (expected "laptop") | forbidden query terms leaked into query="need dual arm lap top rye sir buy": [rye sir] | missing/wrong option sc-cat: got undefined (expected ergonomics)
- **ho-asr-06** [asr_errors] `"switch display seem to hi contrast dark and turn on live captions"` (gate=TRIGGER) -> taskFamily=navigate (expected form_complete) | missing/wrong option as-theme: got none (expected high_contrast) | missing/wrong option as-captions: got none (expected true)
- **ho-asr-07** [asr_errors] `"play inclusive design weekly pod cast newest episode"` (gate=TRIGGER) -> query="play inclusive design weekly pod cast newest episode" (expected "podcast") | forbidden query terms leaked into query="play inclusive design weekly pod cast newest episode": [newest, episode] | missing/wrong option mh-format: got undefined (expected podcast)

## Deterministic-to-LLM Regressions & Fixes

- **Fixed by LLM (Det FAIL -> LLM PASS)**: 5 (ho-para-05, ho-para-06, ho-para-07, ho-const-01, ho-const-02)
- **Regressed by LLM (Det PASS -> LLM FAIL, excluding provider failures)**: 0 (none)
- **Det PASS hitting Provider Failure (Fell back to Det)**: 3 (ho-route-07 [fallback=PASS], ho-ambig-06 [fallback=PASS], ho-asr-05 [fallback=PASS])

## Provider Failures — LLM-Assisted (13/40 measured)

- **ho-route-07** [browser_routing] `"compare Bose QuietComfort Ultra vs Sony WH-1000XM5 latency"` (measured_adapter_fallback:rate_limited; detFallback=PASS) -> groq_upstream_429
- **ho-ambig-01** [ambiguity] `"choose whichever delivery option is best for me"` (measured_adapter_fallback:rate_limited; detFallback=FAIL) -> groq_upstream_429
- **ho-ambig-02** [ambiguity] `"pick a payment method for me please"` (measured_adapter_fallback:rate_limited; detFallback=FAIL) -> groq_upstream_429
- **ho-ambig-03** [ambiguity] `"show me whichever headset is nicest"` (measured_adapter_fallback:rate_limited; detFallback=FAIL) -> groq_upstream_429
- **ho-ambig-05** [ambiguity] `"open the mystery website acmefakeportal"` (measured_adapter_fallback:rate_limited; detFallback=FAIL) -> groq_upstream_429
- **ho-ambig-06** [ambiguity] `"help"` (measured_adapter_fallback:rate_limited; detFallback=PASS) -> groq_upstream_429
- **ho-asr-01** [asr_errors] `"find sport wire less air buds in stalk sorted low two high"` (measured_adapter_fallback:rate_limited; detFallback=FAIL) -> groq_upstream_429
- **ho-asr-02** [asr_errors] `"show silent mechanical key bored under one fifty bucks"` (measured_adapter_fallback:rate_limited; detFallback=FAIL) -> groq_upstream_429
- **ho-asr-03** [asr_errors] `"look four USB see condenser desk mike in stock"` (measured_adapter_fallback:rate_limited; detFallback=FAIL) -> groq_upstream_429
- **ho-asr-04** [asr_errors] `"need dual arm lap top rye sir sort buy top customer rating"` (measured_adapter_fallback:rate_limited; detFallback=FAIL) -> groq_upstream_429
- **ho-asr-05** [asr_errors] `"set delivery speed two curb side store pick up and pay on deliver"` (measured_adapter_fallback:rate_limited; detFallback=PASS) -> groq_upstream_429
- **ho-asr-06** [asr_errors] `"switch display seem to hi contrast dark and turn on live captions"` (measured_adapter_fallback:rate_limited; detFallback=FAIL) -> groq_upstream_429
- **ho-asr-07** [asr_errors] `"play inclusive design weekly pod cast newest episode"` (measured_adapter_fallback:rate_limited; detFallback=FAIL) -> groq_upstream_429

## Semantic Failures — LLM-Assisted (6/40 measured)

- **ho-para-01** [paraphrasing] (measured_llm_success) `"I want something to prop my notebook up to eye height on my desk"` -> query="null" (expected "laptop")
- **ho-para-02** [paraphrasing] (measured_llm_success) `"I need gear so coworkers cannot hear me typing during calls"` -> query="null" (expected "keyboard")
- **ho-para-03** [paraphrasing] (measured_llm_success) `"need a camera for crisp remote video meetings"` -> query="camera" (expected "webcam")
- **ho-para-04** [paraphrasing] (measured_llm_success) `"how do I adjust how long I have to close my eyes before it clicks"` -> taskFamily=search_filter (expected navigate)
- **ho-route-03** [browser_routing] (measured_llm_success) `"open MDN Web Docs"` -> browserAction.kind=web_search (expected open_website) | targetUrl=https://www.google.com/search?q=MDN+Web+Docs (expected host developer.mozilla.org)
- **ho-ambig-04** [ambiguity] (measured_llm_success) `"change the setting"` -> routeKind=page_intent (expected ambiguous_or_unsupported)
