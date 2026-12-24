# Nudge Held-Out English Semantic Intent Evaluation

- Generated: `2026-12-23T08:26:10.519Z`
- Dataset Version: `1.0.0` (Frozen: `2026-12-23T00:00:00.000Z`)
- Dataset SHA-256 Lock Verified: `true` (`2d4b793819fe339e836c9ff8d36e0222caff566818d23cee3e2b64023d86980a`)
- Target Groq Model: `openai/gpt-oss-20b`
- Prompts Modified After Freeze: `false`
- Run Mode: `live` | Approved Live Call Budget: `62` | Upstream Live Calls Executed: `34`
- Total Elapsed Benchmark Time: `270480.09 ms (270.48 s)`

## Mode Comparison

| Metric | Deterministic-Only | LLM-Assisted |
|---|---|---|
| Status | measured | measured |
| Model | none | openai/gpt-oss-20b |
| Measured Cases / Unexecuted | 40/40 / 0 | 40/40 / 0 |
| Intent Accuracy | 57.5% | 92.5% |
| Constraint Recall (micro / macro) | 50.0% / 53.8% | 87.8% / 91.7% |
| Routing Accuracy | 77.5% | 95.0% |
| Full-Case Pass Rate (Measured, Strict) | 35.0% (14/40) | 87.5% (35/40) |
| End-to-End Pass Rate (All 40 incl. Det Fallback on Provider Fail) | 35.0% (14/40) | 87.5% (35/40) |
| Successful LLM Response Accuracy (HTTP 200 Only) | N/A | 87.1% (27/31) |
| Provider Failures / Deterministic Fallback Passes / Semantic Failures | 0 / 0 / 26 | 0 / 0 / 5 (semantic pass excl. provider errors: 87.5%) |
| Grounding Accuracy (Target / DOM Validity) | 66.7% / 100.0% | 96.3% / 100.0% |
| API Inference Latency Excl. Pacing — All Cases (mean / p50 / p95 ms) | 1.33 / 0.56 / 2.21 ms | 741.98 / 763.82 / 1464.87 ms |
| API Inference Latency Excl. Pacing — Invoked Subset (mean / p50 / p95 ms) | N/A | 957.25 / 880.21 / 1738.49 ms (31 cases) |
| Pure HTTP 200 Upstream Inference Latency (mean / p50 / p95 / min / max ms) | N/A | 850.1 / 841.33 / 1450.81 / 411.6 / 1666.41 ms (31 calls) |
| Benchmark Pacing Delay Total / Total Elapsed Run Time | 0 ms / N/A | 240234 ms / 270480.09 ms (270.48 s) |
| Production Gate Trigger Rate / API Calls | 0.0% (0 calls; 31/40 gated) | 77.5% (31/40 cases, 34 API calls: 31 primary + 3 retry) |
| Actual API Cost (USD) | $0.000000 | $0.012588 (55086 in / 8954 out) |

## Benchmark Rate-Limit Pacing Telemetry (Benchmark-Only)

- Pacing Enabled: `true` | Concurrency: `1` | Conservative Min Spacing: `2500 ms` | Max 429 Retries/Case: `3` | Max Single Backoff: `65000 ms`
- Proactive Spacing Waits: `10` | Proactive Header Quota Waits: `23` | Total Pacing Delay: `240234.00 ms (240.23 s)`
- HTTP 429 Observed: `0` | 429 Retries Attempted (Counted in Cap): `0` | 429 Cases Recovered: `0` | Retry Backoff Delay: `0.00 ms (0.00 s)`
- Last Observed Rate-Limit Headers: `requests=44/100 (reset=48384000ms)`, `tokens=2552/8000 (reset=40860ms)`, `retryAfter=n/ams`

## Production Invocation Gate Audit (Exact `routeUserIntent` Probe, 0 Live Calls)

| Gate Quadrant | Count | Case IDs |
|---|---|---|
| Incorrect deterministic -> Triggers LLM | 25/40 | ho-para-01, ho-para-02, ho-para-03, ho-para-04, ho-para-05, ho-para-06, ho-para-07, ho-const-01, ho-const-02, ho-const-03, ho-const-04, ho-const-05, ho-const-06, ho-ambig-01, ho-ambig-02, ho-ambig-03, ho-ambig-04, ho-ambig-05, ho-asr-01, ho-asr-02, ho-asr-03, ho-asr-04, ho-asr-05, ho-asr-06, ho-asr-07 |
| Incorrect deterministic -> Bypasses LLM (Blocked Ceiling) | 1/40 | ho-route-03 |
| Correct deterministic -> Triggers LLM | 6/40 | ho-basic-06, ho-const-07, ho-route-05, ho-route-06, ho-route-07, ho-ambig-06 |
| Correct deterministic -> Bypasses LLM | 8/40 | ho-basic-01, ho-basic-02, ho-basic-03, ho-basic-04, ho-basic-05, ho-route-01, ho-route-02, ho-route-04 |

- **Maximum Achievable Accuracy Under Current Gate**: `97.5%` (`39/40` cases — computed as `totalCases - incorrectDetBypassesLlm`, assuming an oracle LLM fixes all triggered failures without regressing triggered passes; `1` incorrect deterministic cases never invoke the LLM under the current gate).
- **Exact Live Budget Required**: `31` minimum primary API calls (1 per triggered case; up to `62` requests if every call needed a `json_schema -> json_object` fallback retry).

## Deterministic Breakdown by Category

| Category | N | Intent Acc | Constraint Recall | Routing Acc | Target Grounding | Full Pass | Avg Latency |
|---|---|---|---|---|---|---|---|
| basic_intent | 6 | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 4.92 ms |
| paraphrasing | 7 | 28.6% | 25.0% | 71.4% | 42.9% | 0.0% | 1.33 ms |
| multiple_constraints | 7 | 57.1% | 50.0% | 85.7% | 57.1% | 14.3% | 0.74 ms |
| browser_routing | 7 | 85.7% | 100.0% | 85.7% | N/A | 85.7% | 0.36 ms |
| ambiguity | 6 | 16.7% | 83.3% | 16.7% | N/A | 16.7% | 0.51 ms |
| asr_errors | 7 | 57.1% | 37.5% | 100.0% | 71.4% | 0.0% | 0.5 ms |

## LLM-Assisted Breakdown by Category (Measured Cases Only)

| Category | Measured/Total | Intent Acc | Constraint Recall | Routing Acc | Target Grounding | Strict Pass | End-to-End w/ Fallback | Prov/Sem Fails | LLM Invoke | Avg Inf Latency (excl. pacing) | Cost (USD) |
|---|---|---|---|---|---|---|---|---|---|---|---|
| basic_intent | 6/6 | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% (6/6) | 0/0 | 16.7% | 299.49 ms | $0.000357 |
| paraphrasing | 7/7 | 100.0% | 81.3% | 100.0% | 100.0% | 71.4% | 71.4% (5/7) | 0/2 | 100.0% | 767 ms | $0.002948 |
| multiple_constraints | 7/7 | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% (7/7) | 0/0 | 100.0% | 1056.17 ms | $0.002888 |
| browser_routing | 7/7 | 85.7% | 100.0% | 85.7% | N/A | 85.7% | 85.7% (6/7) | 0/1 | 42.9% | 352.41 ms | $0.001138 |
| ambiguity | 6/6 | 100.0% | 100.0% | 100.0% | N/A | 100.0% | 100.0% (6/6) | 0/0 | 100.0% | 893.48 ms | $0.002348 |
| asr_errors | 7/7 | 71.4% | 70.8% | 85.7% | 85.7% | 71.4% | 71.4% (5/7) | 0/2 | 100.0% | 1041.75 ms | $0.002908 |

## Per-Case Deterministic vs LLM-Assisted Comparison

| Case | Category | Gate | Det Pass | LLM Status | LLM Pass | API Calls (P+R) | Inf Latency (ms) | Pace Wait (ms) | Tokens (in/out) | Cost (USD) | Outcome |
|---|---|---|---|---|---|---|---|---|---|---|---|
| ho-basic-01 | basic_intent | BYPASS | PASS | measured_bypassed_gate | PASS | 0 (0+0) | 0.76 | 0 | 0/0 | $0.000000 | still_pass_bypassed_gate |
| ho-basic-02 | basic_intent | BYPASS | PASS | measured_bypassed_gate | PASS | 0 (0+0) | 0.63 | 0 | 0/0 | $0.000000 | still_pass_bypassed_gate |
| ho-basic-03 | basic_intent | BYPASS | PASS | measured_bypassed_gate | PASS | 0 (0+0) | 0.3 | 0 | 0/0 | $0.000000 | still_pass_bypassed_gate |
| ho-basic-04 | basic_intent | BYPASS | PASS | measured_bypassed_gate | PASS | 0 (0+0) | 1.54 | 0 | 0/0 | $0.000000 | still_pass_bypassed_gate |
| ho-basic-05 | basic_intent | BYPASS | PASS | measured_bypassed_gate | PASS | 0 (0+0) | 0.73 | 0 | 0/0 | $0.000000 | still_pass_bypassed_gate |
| ho-basic-06 | basic_intent | TRIGGER | PASS | measured_llm_success | PASS | 1 (1+0) | 1792.96 | 0 | 1827/130 | $0.000357 | still_pass_with_llm |
| ho-para-01 | paraphrasing | TRIGGER | FAIL | measured_llm_success | FAIL | 1 (1+0) | 1085.48 | 2431 | 1907/378 | $0.000460 | still_fail_with_llm |
| ho-para-02 | paraphrasing | TRIGGER | FAIL | measured_llm_success | PASS | 1 (1+0) | 620.63 | 2471 | 1904/359 | $0.000453 | fixed_by_llm |
| ho-para-03 | paraphrasing | TRIGGER | FAIL | measured_llm_success | PASS | 1 (1+0) | 660.51 | 2471 | 1901/307 | $0.000434 | fixed_by_llm |
| ho-para-04 | paraphrasing | TRIGGER | FAIL | measured_llm_success | PASS | 1 (1+0) | 658.51 | 2480 | 1727/271 | $0.000391 | fixed_by_llm |
| ho-para-05 | paraphrasing | TRIGGER | FAIL | measured_llm_success | PASS | 1 (1+0) | 883.65 | 2492 | 1747/422 | $0.000449 | fixed_by_llm |
| ho-para-06 | paraphrasing | TRIGGER | FAIL | measured_llm_success | FAIL | 1 (1+0) | 880.21 | 2486 | 1764/228 | $0.000382 | still_fail_with_llm |
| ho-para-07 | paraphrasing | TRIGGER | FAIL | measured_llm_success | PASS | 1 (1+0) | 580 | 2485 | 1728/238 | $0.000379 | fixed_by_llm |
| ho-const-01 | multiple_constraints | TRIGGER | FAIL | measured_llm_success | PASS | 1 (1+0) | 874.31 | 12237 | 1906/352 | $0.000451 | fixed_by_llm |
| ho-const-02 | multiple_constraints | TRIGGER | FAIL | measured_llm_success | PASS | 1 (1+0) | 878.57 | 5647 | 1907/346 | $0.000449 | fixed_by_llm |
| ho-const-03 | multiple_constraints | TRIGGER | FAIL | measured_llm_success | PASS | 1 (1+0) | 786.74 | 6967 | 1907/409 | $0.000471 | fixed_by_llm |
| ho-const-04 | multiple_constraints | TRIGGER | FAIL | measured_llm_success | PASS | 1 (1+0) | 1047.32 | 5333 | 1841/289 | $0.000417 | fixed_by_llm |
| ho-const-05 | multiple_constraints | TRIGGER | FAIL | measured_llm_success | PASS | 2 (1+1) | 1427.28 | 8930 | 1245/165 | $0.000271 | fixed_by_llm |
| ho-const-06 | multiple_constraints | TRIGGER | FAIL | measured_llm_success | PASS | 1 (1+0) | 1302.56 | 14102 | 1755/331 | $0.000418 | fixed_by_llm |
| ho-const-07 | multiple_constraints | TRIGGER | PASS | measured_llm_success | PASS | 1 (1+0) | 1076.44 | 7612 | 1762/311 | $0.000411 | still_pass_with_llm |
| ho-route-01 | browser_routing | BYPASS | PASS | measured_bypassed_gate | PASS | 0 (0+0) | 0.01 | 0 | 0/0 | $0.000000 | still_pass_bypassed_gate |
| ho-route-02 | browser_routing | BYPASS | PASS | measured_bypassed_gate | PASS | 0 (0+0) | 0.01 | 0 | 0/0 | $0.000000 | still_pass_bypassed_gate |
| ho-route-03 | browser_routing | BYPASS | FAIL | measured_bypassed_gate | FAIL | 0 (0+0) | 0.16 | 0 | 0/0 | $0.000000 | still_fail_bypassed_gate |
| ho-route-04 | browser_routing | BYPASS | PASS | measured_bypassed_gate | PASS | 0 (0+0) | 0.41 | 0 | 0/0 | $0.000000 | still_pass_bypassed_gate |
| ho-route-05 | browser_routing | TRIGGER | PASS | measured_llm_success | PASS | 1 (1+0) | 641.59 | 16036 | 1904/152 | $0.000378 | still_pass_with_llm |
| ho-route-06 | browser_routing | TRIGGER | PASS | measured_llm_success | PASS | 1 (1+0) | 1060.9 | 14125 | 1762/158 | $0.000356 | still_pass_with_llm |
| ho-route-07 | browser_routing | TRIGGER | PASS | measured_llm_success | PASS | 1 (1+0) | 763.82 | 5133 | 1907/219 | $0.000403 | still_pass_with_llm |
| ho-ambig-01 | ambiguity | TRIGGER | FAIL | measured_llm_success | PASS | 1 (1+0) | 734.84 | 14218 | 1832/290 | $0.000416 | fixed_by_llm |
| ho-ambig-02 | ambiguity | TRIGGER | FAIL | measured_llm_success | PASS | 1 (1+0) | 653.08 | 4977 | 1831/220 | $0.000390 | fixed_by_llm |
| ho-ambig-03 | ambiguity | TRIGGER | FAIL | measured_llm_success | PASS | 1 (1+0) | 730.99 | 6222 | 1899/370 | $0.000456 | fixed_by_llm |
| ho-ambig-04 | ambiguity | TRIGGER | FAIL | measured_llm_success | PASS | 1 (1+0) | 1015.06 | 4103 | 1738/323 | $0.000412 | fixed_by_llm |
| ho-ambig-05 | ambiguity | TRIGGER | FAIL | measured_llm_success | PASS | 1 (1+0) | 866.65 | 7102 | 1901/284 | $0.000425 | fixed_by_llm |
| ho-ambig-06 | ambiguity | TRIGGER | PASS | measured_llm_success | PASS | 2 (1+1) | 1360.23 | 16432 | 1119/162 | $0.000249 | still_pass_with_llm |
| ho-asr-01 | asr_errors | TRIGGER | FAIL | measured_llm_success | PASS | 1 (1+0) | 914.57 | 14539 | 1905/410 | $0.000471 | fixed_by_llm |
| ho-asr-02 | asr_errors | TRIGGER | FAIL | measured_llm_success | PASS | 1 (1+0) | 910.76 | 9009 | 1902/373 | $0.000458 | fixed_by_llm |
| ho-asr-03 | asr_errors | TRIGGER | FAIL | measured_llm_success | FAIL | 2 (1+1) | 1738.49 | 9058 | 1308/355 | $0.000350 | still_fail_with_llm |
| ho-asr-04 | asr_errors | TRIGGER | FAIL | measured_llm_success | PASS | 1 (1+0) | 1464.87 | 16292 | 1905/373 | $0.000458 | fixed_by_llm |
| ho-asr-05 | asr_errors | TRIGGER | FAIL | measured_llm_success | PASS | 1 (1+0) | 927.13 | 15340 | 1837/257 | $0.000405 | fixed_by_llm |
| ho-asr-06 | asr_errors | TRIGGER | FAIL | measured_llm_success | PASS | 1 (1+0) | 600.05 | 4414 | 1747/244 | $0.000385 | fixed_by_llm |
| ho-asr-07 | asr_errors | TRIGGER | FAIL | measured_llm_success | FAIL | 1 (1+0) | 736.4 | 5090 | 1761/228 | $0.000381 | still_fail_with_llm |

## Individual Failures — Deterministic-Only (26/40)

- **ho-para-01** [paraphrasing] `"I want something to prop my notebook up to eye height on my desk"` (gate=TRIGGER) -> query="want something prop my notebook up eye height on my desk" (expected "laptop")
- **ho-para-02** [paraphrasing] `"I need gear so coworkers cannot hear me typing during calls"` (gate=TRIGGER) -> query="need gear so coworkers cannot hear typing during calls" (expected "keyboard") | missing/wrong option sc-cat: got undefined (expected keyboards)
- **ho-para-03** [paraphrasing] `"need a camera for crisp remote video meetings"` (gate=TRIGGER) -> routeKind=browser_intent (expected page_intent) | taskFamily=undefined (expected search_filter) | query="null" (expected "webcam") | missing/wrong option sc-cat: got none (expected streaming) | target "sc-p-cam" not grounded (previews=[], steps=[])
- **ho-para-04** [paraphrasing] `"how do I adjust how long I have to close my eyes before it clicks"` (gate=TRIGGER) -> routeKind=browser_intent (expected page_intent) | taskFamily=undefined (expected navigate) | target "ld-guide-dwell" not grounded (previews=[], steps=[])
- **ho-para-05** [paraphrasing] `"turn off distracting motion and switch to a darker high contrast look"` (gate=TRIGGER) -> taskFamily=search_filter (expected form_complete) | missing/wrong option as-theme: got none (expected high_contrast) | missing/wrong option as-motion: got none (expected true)
- **ho-para-06** [paraphrasing] `"put on relaxing background rain noises to help me fall asleep"` (gate=TRIGGER) -> taskFamily=navigate (expected search_filter) | query="null" (expected "rain") | missing/wrong option mh-format: got none (expected sleep)
- **ho-para-07** [paraphrasing] `"I got stuck setting up voice controls and need to reach an actual person for help"` (gate=TRIGGER) -> taskFamily=search_filter (expected navigate) | target "ld-contact" not grounded (previews=[ld-guide-voice, ld-guide-dwell, ld-contact, ld-guide-profile], steps=[ld-search, ld-topic, ld-go])
- **ho-const-01** [multiple_constraints] `"show available wireless earbuds under $90 sorted from lowest price to highest"` (gate=TRIGGER) -> forbidden query terms leaked into query="available wireless earbuds under $90 sorted from lowest highest": [under, $90, 90, available, sorted, lowest] | missing/wrong option sc-cat: got undefined (expected audio)
- **ho-const-02** [multiple_constraints] `"find noise canceling headphones in stock with top customer rating under $250"` (gate=TRIGGER) -> forbidden query terms leaked into query="noise canceling headphones under $250": [under, $250, 250] | missing/wrong option sc-cat: got undefined (expected audio)
- **ho-const-03** [multiple_constraints] `"browse streaming microphones and webcams sorted by newest arrivals that are currently in stock"` (gate=TRIGGER) -> forbidden filter terms leaked into query="browse streaming microphones webcams sorted that are currently": [sorted]
- **ho-const-04** [multiple_constraints] `"complete delivery with next day priority air, pay on delivery, and include a gift receipt"` (gate=TRIGGER) -> taskFamily=search_filter (expected form_complete) | missing/wrong option co-ship: got none (expected express) | missing/wrong option co-pay: got none (expected cod) | missing/wrong option co-gift: got none (expected true)
- **ho-const-05** [multiple_constraints] `"arrange curbside store pickup using digital wallet and leave package by side door"` (gate=TRIGGER) -> routeKind=browser_intent (expected page_intent) | taskFamily=undefined (expected form_complete) | missing/wrong option co-ship: got none (expected pickup) | missing/wrong option co-pay: got none (expected wallet)
- **ho-const-06** [multiple_constraints] `"use warm reading light theme, extra large 150% text, live captions on, and reduce animations"` (gate=TRIGGER) -> taskFamily=search_filter (expected form_complete) | missing/wrong option as-theme: got none (expected warm_light) | missing/wrong option as-font: got none (expected 150) | missing/wrong option as-captions: got none (expected true) | missing/wrong option as-motion: got none (expected true)
- **ho-route-03** [browser_routing] `"open MDN Web Docs"` (gate=BYPASS) -> routeKind=page_intent (expected browser_intent) | browserAction.kind=undefined (expected open_website) | targetUrl=undefined (expected host developer.mozilla.org)
- **ho-ambig-01** [ambiguity] `"choose whichever delivery option is best for me"` (gate=TRIGGER) -> routeKind=browser_intent (expected ambiguous_or_unsupported)
- **ho-ambig-02** [ambiguity] `"pick a payment method for me please"` (gate=TRIGGER) -> routeKind=page_intent (expected ambiguous_or_unsupported) | expected clarification prompt/choices, got 0
- **ho-ambig-03** [ambiguity] `"show me whichever headset is nicest"` (gate=TRIGGER) -> routeKind=browser_intent (expected ambiguous_or_unsupported)
- **ho-ambig-04** [ambiguity] `"change the setting"` (gate=TRIGGER) -> routeKind=browser_intent (expected ambiguous_or_unsupported)
- **ho-ambig-05** [ambiguity] `"open the mystery website acmefakeportal"` (gate=TRIGGER) -> routeKind=browser_intent (expected ambiguous_or_unsupported)
- **ho-asr-01** [asr_errors] `"find sport wire less air buds in stalk sorted low two high"` (gate=TRIGGER) -> query="sport wire less air buds in stalk sorted two" (expected "earbuds") | forbidden query terms leaked into query="sport wire less air buds in stalk sorted two": [air buds, wire less, stalk] | missing/wrong option sc-cat: got undefined (expected audio) | missing/wrong option sc-sort: got undefined (expected price_asc)
- **ho-asr-02** [asr_errors] `"show silent mechanical key bored under one fifty bucks"` (gate=TRIGGER) -> taskFamily=navigate (expected search_filter) | query="null" (expected "keyboard") | missing/wrong option sc-cat: got none (expected keyboards)
- **ho-asr-03** [asr_errors] `"look four USB see condenser desk mike in stock"` (gate=TRIGGER) -> query="look four USB see condenser desk mike" (expected "microphone") | forbidden query terms leaked into query="look four USB see condenser desk mike": [look four, see] | missing/wrong option sc-cat: got ergonomics (expected streaming)
- **ho-asr-04** [asr_errors] `"need dual arm lap top rye sir sort buy top customer rating"` (gate=TRIGGER) -> query="need dual arm lap top rye sir buy" (expected "laptop") | forbidden query terms leaked into query="need dual arm lap top rye sir buy": [rye sir] | missing/wrong option sc-cat: got undefined (expected ergonomics)
- **ho-asr-05** [asr_errors] `"set delivery speed two curb side store pick up and pay on deliver"` (gate=TRIGGER) -> taskFamily=search_filter (expected form_complete) | missing/wrong option co-ship: got none (expected pickup) | missing/wrong option co-pay: got none (expected cod)
- **ho-asr-06** [asr_errors] `"switch display seem to hi contrast dark and turn on live captions"` (gate=TRIGGER) -> taskFamily=search_filter (expected form_complete) | missing/wrong option as-theme: got none (expected high_contrast) | missing/wrong option as-captions: got none (expected true)
- **ho-asr-07** [asr_errors] `"play inclusive design weekly pod cast newest episode"` (gate=TRIGGER) -> query="play inclusive design weekly pod cast newest episode" (expected "podcast") | forbidden query terms leaked into query="play inclusive design weekly pod cast newest episode": [newest, episode] | missing/wrong option mh-format: got undefined (expected podcast)

## Deterministic-to-LLM Regressions & Fixes

- **Fixed by LLM (Det FAIL -> LLM PASS)**: 21 (ho-para-02, ho-para-03, ho-para-04, ho-para-05, ho-para-07, ho-const-01, ho-const-02, ho-const-03, ho-const-04, ho-const-05, ho-const-06, ho-ambig-01, ho-ambig-02, ho-ambig-03, ho-ambig-04, ho-ambig-05, ho-asr-01, ho-asr-02, ho-asr-04, ho-asr-05, ho-asr-06)
- **Regressed by LLM (Det PASS -> LLM FAIL, excluding provider failures)**: 0 (none)
- **Det PASS hitting Provider Failure (Fell back to Det)**: 0 (none)

## Provider Failures — LLM-Assisted (0/40 measured)

- None

## Semantic Failures — LLM-Assisted (5/40 measured)

- **ho-para-01** [paraphrasing] (measured_llm_success) `"I want something to prop my notebook up to eye height on my desk"` -> query="null" (expected "laptop")
- **ho-para-06** [paraphrasing] (measured_llm_success) `"put on relaxing background rain noises to help me fall asleep"` -> query="null" (expected "rain") | missing/wrong option mh-format: got undefined (expected sleep)
- **ho-route-03** [browser_routing] (measured_bypassed_gate) `"open MDN Web Docs"` -> routeKind=page_intent (expected browser_intent) | browserAction.kind=undefined (expected open_website) | targetUrl=undefined (expected host developer.mozilla.org)
- **ho-asr-03** [asr_errors] (measured_llm_success) `"look four USB see condenser desk mike in stock"` -> routeKind=browser_intent (expected page_intent) | taskFamily=undefined (expected search_filter) | query="null" (expected "microphone") | missing/wrong option sc-cat: got none (expected streaming) | missing/wrong option sc-stock: got none (expected true) | target "sc-p-mic" not grounded (previews=[], steps=[])
- **ho-asr-07** [asr_errors] (measured_llm_success) `"play inclusive design weekly pod cast newest episode"` -> taskFamily=navigate (expected search_filter) | query="null" (expected "podcast") | missing/wrong option mh-format: got none (expected podcast) | missing/wrong option mh-sort: got none (expected newest)
