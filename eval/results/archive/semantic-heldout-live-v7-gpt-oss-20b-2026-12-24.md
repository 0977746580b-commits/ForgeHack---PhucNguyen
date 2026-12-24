# Nudge Held-Out English Semantic Intent Evaluation

- Generated: `2026-12-24T12:42:12.934Z`
- Dataset Version: `1.0.0` (Frozen: `2026-12-23T00:00:00.000Z`)
- Dataset SHA-256 Lock Verified: `true` (`2d4b793819fe339e836c9ff8d36e0222caff566818d23cee3e2b64023d86980a`)
- Target Groq Model: `openai/gpt-oss-20b`
- Prompts Modified After Freeze: `false`
- Run Mode: `live` | Approved Live Call Budget: `62` | Upstream Live Calls Executed: `31`
- Total Elapsed Benchmark Time: `253263.14 ms (253.26 s)`

## Mode Comparison

| Metric | Deterministic-Only | LLM-Assisted |
|---|---|---|
| Status | measured | partial_budget_exhausted |
| Model | none | openai/gpt-oss-20b |
| Measured Cases / Unexecuted | 40/40 / 0 | 38/40 / 2 |
| Intent Accuracy | 65.0% | 86.8% |
| Constraint Recall (micro / macro) | 61.0% / 66.0% | 87.5% / 88.2% |
| Routing Accuracy | 72.5% | 86.8% |
| Full-Case Pass Rate (Measured, Strict) | 47.5% (19/40) | 81.6% (31/38) |
| End-to-End Pass Rate (All 40 incl. Det Fallback on Provider Fail) | 47.5% (19/40) | 81.6% (31/38) |
| Successful LLM Response Accuracy (HTTP 200 Only) | N/A | 75.9% (22/29) |
| Provider Failures / Deterministic Fallback Passes / Semantic Failures | 0 / 0 / 21 | 0 / 0 / 7 (semantic pass excl. provider errors: 81.6%) |
| Grounding Accuracy (Target / DOM Validity) | 70.4% / 100.0% | 88.5% / 100.0% |
| API Inference Latency Excl. Pacing — All Cases (mean / p50 / p95 ms) | 0.56 / 0.19 / 0.99 ms | 671.75 / 720.09 / 1798.82 ms |
| API Inference Latency Excl. Pacing — Invoked Subset (mean / p50 / p95 ms) | N/A | 880.15 / 970.38 / 1798.82 ms (29 cases) |
| Pure HTTP 200 Upstream Inference Latency (mean / p50 / p95 / min / max ms) | N/A | 942.01 / 924.25 / 1837.76 / 0 / 2033.33 ms (29 calls) |
| Benchmark Pacing Delay Total / Total Elapsed Run Time | 0 ms / N/A | 221178 ms / 253263.14 ms (253.26 s) |
| Production Gate Trigger Rate / API Calls | 0.0% (0 calls; 31/40 gated) | 76.3% (29/38 cases, 31 API calls: 29 primary + 2 retry) |
| Actual API Cost (USD) | $0.000000 | $0.011558 (52330 in / 7393 out) |

## Benchmark Rate-Limit Pacing Telemetry (Benchmark-Only)

- Pacing Enabled: `true` | Concurrency: `1` | Conservative Min Spacing: `2500 ms` | Max 429 Retries/Case: `3` | Max Single Backoff: `65000 ms`
- Proactive Spacing Waits: `2` | Proactive Header Quota Waits: `28` | Total Pacing Delay: `221178.00 ms (221.18 s)`
- HTTP 429 Observed: `0` | 429 Retries Attempted (Counted in Cap): `0` | 429 Cases Recovered: `0` | Retry Backoff Delay: `0.00 ms (0.00 s)`
- Last Observed Rate-Limit Headers: `requests=69/100 (reset=26784000ms)`, `tokens=2864/8000 (reset=38520ms)`, `retryAfter=n/ams`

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
| basic_intent | 6 | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 2.41 ms |
| paraphrasing | 7 | 14.3% | 6.3% | 28.6% | 0.0% | 0.0% | 0.5 ms |
| multiple_constraints | 7 | 100.0% | 84.6% | 100.0% | 100.0% | 71.4% | 0.23 ms |
| browser_routing | 7 | 85.7% | 100.0% | 85.7% | N/A | 85.7% | 0.11 ms |
| ambiguity | 6 | 16.7% | 100.0% | 16.7% | N/A | 16.7% | 0.16 ms |
| asr_errors | 7 | 71.4% | 45.8% | 100.0% | 85.7% | 14.3% | 0.19 ms |

## LLM-Assisted Breakdown by Category (Measured Cases Only)

| Category | Measured/Total | Intent Acc | Constraint Recall | Routing Acc | Target Grounding | Strict Pass | End-to-End w/ Fallback | Prov/Sem Fails | LLM Invoke | Avg Inf Latency (excl. pacing) | Cost (USD) |
|---|---|---|---|---|---|---|---|---|---|---|---|
| basic_intent | 6/6 | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% (6/6) | 0/0 | 16.7% | 156.35 ms | $0.000420 |
| paraphrasing | 6/7 | 50.0% | 33.3% | 50.0% | 50.0% | 16.7% | 16.7% (1/6) | 0/5 | 100.0% | 529.1 ms | $0.001407 |
| multiple_constraints | 7/7 | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% (7/7) | 0/0 | 85.7% | 773.08 ms | $0.002435 |
| browser_routing | 7/7 | 85.7% | 100.0% | 85.7% | N/A | 85.7% | 85.7% (6/7) | 0/1 | 57.1% | 541.08 ms | $0.001697 |
| ambiguity | 5/6 | 80.0% | 100.0% | 80.0% | N/A | 80.0% | 80.0% (4/5) | 0/1 | 100.0% | 826.75 ms | $0.002209 |
| asr_errors | 7/7 | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% (7/7) | 0/0 | 100.0% | 1154.4 ms | $0.003390 |

## Per-Case Deterministic vs LLM-Assisted Comparison

| Case | Category | Gate | Det Pass | LLM Status | LLM Pass | API Calls (P+R) | Inf Latency (ms) | Pace Wait (ms) | Tokens (in/out) | Cost (USD) | Outcome |
|---|---|---|---|---|---|---|---|---|---|---|---|
| ho-basic-01 | basic_intent | BYPASS | PASS | measured_bypassed_gate | PASS | 0 (0+0) | 0.29 | 0 | 0/0 | $0.000000 | still_pass_bypassed_gate |
| ho-basic-02 | basic_intent | BYPASS | PASS | measured_bypassed_gate | PASS | 0 (0+0) | 0.25 | 0 | 0/0 | $0.000000 | still_pass_bypassed_gate |
| ho-basic-03 | basic_intent | BYPASS | PASS | measured_bypassed_gate | PASS | 0 (0+0) | 0.13 | 0 | 0/0 | $0.000000 | still_pass_bypassed_gate |
| ho-basic-04 | basic_intent | BYPASS | PASS | measured_bypassed_gate | PASS | 0 (0+0) | 0.45 | 0 | 0/0 | $0.000000 | still_pass_bypassed_gate |
| ho-basic-05 | basic_intent | BYPASS | PASS | measured_bypassed_gate | PASS | 0 (0+0) | 0.14 | 0 | 0/0 | $0.000000 | still_pass_bypassed_gate |
| ho-basic-06 | basic_intent | TRIGGER | PASS | measured_llm_success | PASS | 1 (1+0) | 936.83 | 0 | 2079/186 | $0.000420 | still_pass_with_llm |
| ho-para-01 | paraphrasing | TRIGGER | FAIL | measured_llm_success | FAIL | 1 (1+0) | 1067.46 | 2479 | 2159/332 | $0.000487 | still_fail_with_llm |
| ho-para-02 | paraphrasing | TRIGGER | FAIL | measured_llm_success | FAIL | 1 (1+0) | 1023.96 | 2492 | 2156/367 | $0.000499 | still_fail_with_llm |
| ho-para-03 | paraphrasing | TRIGGER | FAIL | measured_llm_success | FAIL | 1 (1+0) | 1083.18 | 13927 | 0/0 | $0.000000 | still_fail_with_llm |
| ho-para-04 | paraphrasing | TRIGGER | FAIL | unexecuted_budget_exhausted | UNEXECUTED | 0 (0+0) | 15014.02 | 0 | 0/0 | $0.000000 | unexecuted_budget_exhausted |
| ho-para-05 | paraphrasing | TRIGGER | FAIL | measured_llm_success | FAIL | 1 (1+0) | 0 | 16313 | 0/0 | $0.000000 | still_fail_with_llm |
| ho-para-06 | paraphrasing | TRIGGER | FAIL | measured_llm_success | FAIL | 1 (1+0) | 0 | 18817 | 0/0 | $0.000000 | still_fail_with_llm |
| ho-para-07 | paraphrasing | TRIGGER | FAIL | measured_llm_success | PASS | 2 (1+1) | 0 | 20475 | 1980/238 | $0.000422 | fixed_by_llm |
| ho-const-01 | multiple_constraints | TRIGGER | FAIL | measured_llm_success | PASS | 1 (1+0) | 972.69 | 5903 | 2158/448 | $0.000528 | fixed_by_llm |
| ho-const-02 | multiple_constraints | TRIGGER | FAIL | measured_llm_success | PASS | 1 (1+0) | 847.81 | 5701 | 2159/381 | $0.000504 | fixed_by_llm |
| ho-const-03 | multiple_constraints | TRIGGER | PASS | measured_llm_success | PASS | 1 (1+0) | 1157.11 | 8063 | 2159/428 | $0.000521 | still_pass_with_llm |
| ho-const-04 | multiple_constraints | TRIGGER | PASS | measured_llm_success | PASS | 1 (1+0) | 970.38 | 6076 | 2093/264 | $0.000451 | still_pass_with_llm |
| ho-const-05 | multiple_constraints | TRIGGER | PASS | measured_llm_success | PASS | 1 (1+0) | 1396.77 | 6228 | 2091/208 | $0.000430 | still_pass_with_llm |
| ho-const-06 | multiple_constraints | BYPASS | PASS | measured_bypassed_gate | PASS | 0 (0+0) | 0.47 | 0 | 0/0 | $0.000000 | still_pass_bypassed_gate |
| ho-const-07 | multiple_constraints | TRIGGER | PASS | measured_llm_success | PASS | 1 (1+0) | 66.35 | 14948 | 0/0 | $0.000000 | still_pass_with_llm |
| ho-route-01 | browser_routing | BYPASS | PASS | measured_bypassed_gate | PASS | 0 (0+0) | 0.09 | 0 | 0/0 | $0.000000 | still_pass_bypassed_gate |
| ho-route-02 | browser_routing | BYPASS | PASS | measured_bypassed_gate | PASS | 0 (0+0) | 0.04 | 0 | 0/0 | $0.000000 | still_pass_bypassed_gate |
| ho-route-03 | browser_routing | TRIGGER | FAIL | measured_llm_success | FAIL | 1 (1+0) | 1708.72 | 4515 | 1969/218 | $0.000413 | still_fail_with_llm |
| ho-route-04 | browser_routing | BYPASS | PASS | measured_bypassed_gate | PASS | 0 (0+0) | 0.18 | 0 | 0/0 | $0.000000 | still_pass_bypassed_gate |
| ho-route-05 | browser_routing | TRIGGER | PASS | measured_llm_success | PASS | 1 (1+0) | 590.24 | 5777 | 2156/166 | $0.000426 | still_pass_with_llm |
| ho-route-06 | browser_routing | TRIGGER | PASS | measured_llm_success | PASS | 1 (1+0) | 634.57 | 5006 | 2014/174 | $0.000405 | still_pass_with_llm |
| ho-route-07 | browser_routing | TRIGGER | PASS | measured_llm_success | PASS | 1 (1+0) | 853.73 | 5468 | 2159/236 | $0.000452 | still_pass_with_llm |
| ho-ambig-01 | ambiguity | TRIGGER | FAIL | measured_llm_success | PASS | 1 (1+0) | 1132.47 | 4548 | 2084/257 | $0.000447 | fixed_by_llm |
| ho-ambig-02 | ambiguity | TRIGGER | FAIL | measured_llm_success | PASS | 1 (1+0) | 600.83 | 4517 | 2083/230 | $0.000437 | fixed_by_llm |
| ho-ambig-03 | ambiguity | TRIGGER | FAIL | unexecuted_budget_exhausted | UNEXECUTED | 0 (0+0) | 15011.32 | 0 | 0/0 | $0.000000 | unexecuted_budget_exhausted |
| ho-ambig-04 | ambiguity | TRIGGER | FAIL | measured_llm_success | PASS | 2 (1+1) | 0 | 21197 | 1990/361 | $0.000468 | fixed_by_llm |
| ho-ambig-05 | ambiguity | TRIGGER | FAIL | measured_llm_success | FAIL | 1 (1+0) | 1798.82 | 6612 | 2153/168 | $0.000426 | still_fail_with_llm |
| ho-ambig-06 | ambiguity | TRIGGER | PASS | measured_llm_success | PASS | 1 (1+0) | 601.64 | 3677 | 1965/267 | $0.000430 | still_pass_with_llm |
| ho-asr-01 | asr_errors | TRIGGER | FAIL | measured_llm_success | PASS | 1 (1+0) | 1000.49 | 4323 | 2157/376 | $0.000502 | fixed_by_llm |
| ho-asr-02 | asr_errors | TRIGGER | FAIL | measured_llm_success | PASS | 1 (1+0) | 1229.55 | 6573 | 2154/397 | $0.000509 | fixed_by_llm |
| ho-asr-03 | asr_errors | TRIGGER | FAIL | measured_llm_success | PASS | 1 (1+0) | 930.01 | 5823 | 2154/412 | $0.000514 | fixed_by_llm |
| ho-asr-04 | asr_errors | TRIGGER | FAIL | measured_llm_success | PASS | 1 (1+0) | 1843.57 | 7037 | 2157/364 | $0.000498 | fixed_by_llm |
| ho-asr-05 | asr_errors | TRIGGER | PASS | measured_llm_success | PASS | 1 (1+0) | 720.09 | 5823 | 2089/226 | $0.000436 | still_pass_with_llm |
| ho-asr-06 | asr_errors | TRIGGER | FAIL | measured_llm_success | PASS | 1 (1+0) | 1291.28 | 4404 | 1999/371 | $0.000473 | fixed_by_llm |
| ho-asr-07 | asr_errors | TRIGGER | FAIL | measured_llm_success | PASS | 1 (1+0) | 1065.78 | 4456 | 2013/318 | $0.000457 | fixed_by_llm |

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

- **Fixed by LLM (Det FAIL -> LLM PASS)**: 12 (ho-para-07, ho-const-01, ho-const-02, ho-ambig-01, ho-ambig-02, ho-ambig-04, ho-asr-01, ho-asr-02, ho-asr-03, ho-asr-04, ho-asr-06, ho-asr-07)
- **Regressed by LLM (Det PASS -> LLM FAIL, excluding provider failures)**: 0 (none)
- **Det PASS hitting Provider Failure (Fell back to Det)**: 0 (none)

## Provider Failures — LLM-Assisted (0/38 measured)

- None

## Semantic Failures — LLM-Assisted (7/38 measured)

- **ho-para-01** [paraphrasing] (measured_llm_success) `"I want something to prop my notebook up to eye height on my desk"` -> query="null" (expected "laptop")
- **ho-para-02** [paraphrasing] (measured_llm_success) `"I need gear so coworkers cannot hear me typing during calls"` -> query="null" (expected "keyboard")
- **ho-para-03** [paraphrasing] (measured_llm_success) `"need a camera for crisp remote video meetings"` -> routeKind=browser_intent (expected page_intent) | taskFamily=undefined (expected search_filter) | query="null" (expected "webcam") | missing/wrong option sc-cat: got none (expected streaming) | target "sc-p-cam" not grounded (previews=[], steps=[])
- **ho-para-05** [paraphrasing] (measured_llm_success) `"turn off distracting motion and switch to a darker high contrast look"` -> routeKind=browser_intent (expected page_intent) | taskFamily=undefined (expected form_complete) | missing/wrong option as-theme: got none (expected high_contrast) | missing/wrong option as-motion: got none (expected true)
- **ho-para-06** [paraphrasing] (measured_llm_success) `"put on relaxing background rain noises to help me fall asleep"` -> routeKind=browser_intent (expected page_intent) | taskFamily=undefined (expected search_filter) | query="null" (expected "rain") | missing/wrong option mh-format: got none (expected sleep) | target "mh-link-rain" not grounded (previews=[], steps=[])
- **ho-route-03** [browser_routing] (measured_llm_success) `"open MDN Web Docs"` -> browserAction.kind=web_search (expected open_website) | targetUrl=https://www.google.com/search?q=MDN+Web+Docs (expected host developer.mozilla.org)
- **ho-ambig-05** [ambiguity] (measured_llm_success) `"open the mystery website acmefakeportal"` -> routeKind=browser_intent (expected ambiguous_or_unsupported)

## Unexecuted Cases — Budget Exhausted (2/40, excluded from measured metrics)

- **ho-para-04** [paraphrasing] `"how do I adjust how long I have to close my eyes before it clicks"` -> budget_exhausted
- **ho-ambig-03** [ambiguity] `"show me whichever headset is nicest"` -> budget_exhausted
