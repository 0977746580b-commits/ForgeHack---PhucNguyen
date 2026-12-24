# Nudge Held-Out English Semantic Intent Evaluation

- Generated: `2026-12-23T08:08:16.283Z`
- Dataset Version: `1.0.0` (Frozen: `2026-12-23T00:00:00.000Z`)
- Dataset SHA-256 Lock Verified: `true` (`2d4b793819fe339e836c9ff8d36e0222caff566818d23cee3e2b64023d86980a`)
- Target Groq Model: `openai/gpt-oss-20b`
- Prompts Modified After Freeze: `false`
- Run Mode: `live` | Approved Live Call Budget: `62` | Upstream Live Calls Executed: `31`

## Mode Comparison

| Metric | Deterministic-Only | LLM-Assisted |
|---|---|---|
| Status | measured | measured |
| Model | none | openai/gpt-oss-20b |
| Measured Cases / Unexecuted | 40/40 / 0 | 40/40 / 0 |
| Intent Accuracy | 57.5% | 67.5% |
| Constraint Recall (micro / macro) | 50.0% / 53.8% | 63.4% / 67.0% |
| Routing Accuracy | 77.5% | 82.5% |
| Full-Case Pass Rate (Measured) | 35.0% (14/40) | 32.5% (13/40) |
| End-to-End Pass Rate (Incl. Det Fallback on Provider Fail) | 35.0% (14/40) | 45.0% (18/40) |
| Provider Failures / Semantic Failures | 0 / 26 | 24 / 3 (semantic pass excl. provider errors: 81.3%) |
| Grounding Accuracy (Target / DOM Validity) | 66.7% / 100.0% | 81.5% / 100.0% |
| Measured Latency (mean / p50 / p95 ms) | 0.31 / 0.14 / 0.67 ms | 329.13 / 245.3 / 927.8 ms |
| LLM-Invoked Subset Latency (mean / p50 / p95 ms) | N/A | 424.63 / 299.45 / 1098.35 ms (31 cases) |
| Production Gate Trigger Rate / API Calls | 0.0% (0 calls; 31/40 gated) | 77.5% (31/40 cases, 31 API calls: 31 primary + 0 retry) |
| Actual API Cost (USD) | $0.000000 | $0.002906 (12768 in / 2044 out) |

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
| basic_intent | 6 | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 1.19 ms |
| paraphrasing | 7 | 28.6% | 25.0% | 71.4% | 42.9% | 0.0% | 0.3 ms |
| multiple_constraints | 7 | 57.1% | 50.0% | 85.7% | 57.1% | 14.3% | 0.16 ms |
| browser_routing | 7 | 85.7% | 100.0% | 85.7% | N/A | 85.7% | 0.08 ms |
| ambiguity | 6 | 16.7% | 83.3% | 16.7% | N/A | 16.7% | 0.11 ms |
| asr_errors | 7 | 57.1% | 37.5% | 100.0% | 71.4% | 0.0% | 0.11 ms |

## LLM-Assisted Breakdown by Category (Measured Cases Only)

| Category | Measured/Total | Intent Acc | Constraint Recall | Routing Acc | Target Grounding | Full Pass | Prov/Sem Fails | LLM Invoke | Avg Latency | Cost (USD) |
|---|---|---|---|---|---|---|---|---|---|---|
| basic_intent | 6/6 | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 0/0 | 16.7% | 214.54 ms | $0.000357 |
| paraphrasing | 7/7 | 57.1% | 56.3% | 100.0% | 71.4% | 28.6% | 3/2 | 100.0% | 545.72 ms | $0.001726 |
| multiple_constraints | 7/7 | 71.4% | 65.4% | 85.7% | 71.4% | 14.3% | 6/0 | 100.0% | 419.99 ms | $0.000418 |
| browser_routing | 7/7 | 85.7% | 100.0% | 85.7% | N/A | 42.9% | 3/1 | 42.9% | 90.95 ms | $0.000000 |
| ambiguity | 6/6 | 16.7% | 83.3% | 16.7% | N/A | 0.0% | 6/0 | 100.0% | 298.82 ms | $0.000000 |
| asr_errors | 7/7 | 71.4% | 45.8% | 100.0% | 85.7% | 14.3% | 6/0 | 100.0% | 384.05 ms | $0.000405 |

## Per-Case Deterministic vs LLM-Assisted Comparison

| Case | Category | Gate | Det Pass | LLM Status | LLM Pass | API Calls (P+R) | Latency (ms) | Tokens (in/out) | Cost (USD) | Outcome |
|---|---|---|---|---|---|---|---|---|---|---|
| ho-basic-01 | basic_intent | BYPASS | PASS | measured_bypassed_gate | PASS | 0 (0+0) | 0.23 | 0/0 | $0.000000 | still_pass_bypassed_gate |
| ho-basic-02 | basic_intent | BYPASS | PASS | measured_bypassed_gate | PASS | 0 (0+0) | 0.12 | 0/0 | $0.000000 | still_pass_bypassed_gate |
| ho-basic-03 | basic_intent | BYPASS | PASS | measured_bypassed_gate | PASS | 0 (0+0) | 0.07 | 0/0 | $0.000000 | still_pass_bypassed_gate |
| ho-basic-04 | basic_intent | BYPASS | PASS | measured_bypassed_gate | PASS | 0 (0+0) | 0.12 | 0/0 | $0.000000 | still_pass_bypassed_gate |
| ho-basic-05 | basic_intent | BYPASS | PASS | measured_bypassed_gate | PASS | 0 (0+0) | 0.37 | 0/0 | $0.000000 | still_pass_bypassed_gate |
| ho-basic-06 | basic_intent | TRIGGER | PASS | measured_llm_success | PASS | 1 (1+0) | 1286.33 | 1827/130 | $0.000357 | still_pass_with_llm |
| ho-para-01 | paraphrasing | TRIGGER | FAIL | measured_llm_success | FAIL | 1 (1+0) | 790.8 | 1907/373 | $0.000458 | still_fail_with_llm |
| ho-para-02 | paraphrasing | TRIGGER | FAIL | measured_llm_success | FAIL | 1 (1+0) | 726.89 | 1904/343 | $0.000447 | still_fail_with_llm |
| ho-para-03 | paraphrasing | TRIGGER | FAIL | measured_llm_success | PASS | 1 (1+0) | 927.8 | 1901/319 | $0.000438 | fixed_by_llm |
| ho-para-04 | paraphrasing | TRIGGER | FAIL | measured_llm_success | PASS | 1 (1+0) | 739.06 | 1727/246 | $0.000382 | fixed_by_llm |
| ho-para-05 | paraphrasing | TRIGGER | FAIL | measured_provider_failure | FAIL | 1 (1+0) | 277.42 | 0/0 | $0.000000 | provider_failure |
| ho-para-06 | paraphrasing | TRIGGER | FAIL | measured_provider_failure | FAIL | 1 (1+0) | 171.84 | 0/0 | $0.000000 | provider_failure |
| ho-para-07 | paraphrasing | TRIGGER | FAIL | measured_provider_failure | FAIL | 1 (1+0) | 186.26 | 0/0 | $0.000000 | provider_failure |
| ho-const-01 | multiple_constraints | TRIGGER | FAIL | measured_provider_failure | FAIL | 1 (1+0) | 245.3 | 0/0 | $0.000000 | provider_failure |
| ho-const-02 | multiple_constraints | TRIGGER | FAIL | measured_provider_failure | FAIL | 1 (1+0) | 204.54 | 0/0 | $0.000000 | provider_failure |
| ho-const-03 | multiple_constraints | TRIGGER | FAIL | measured_provider_failure | FAIL | 1 (1+0) | 611.39 | 0/0 | $0.000000 | provider_failure |
| ho-const-04 | multiple_constraints | TRIGGER | FAIL | measured_provider_failure | FAIL | 1 (1+0) | 561.67 | 0/0 | $0.000000 | provider_failure |
| ho-const-05 | multiple_constraints | TRIGGER | FAIL | measured_provider_failure | FAIL | 1 (1+0) | 269.8 | 0/0 | $0.000000 | provider_failure |
| ho-const-06 | multiple_constraints | TRIGGER | FAIL | measured_llm_success | PASS | 1 (1+0) | 811.65 | 1755/332 | $0.000418 | fixed_by_llm |
| ho-const-07 | multiple_constraints | TRIGGER | PASS | measured_provider_failure | FAIL | 1 (1+0) | 235.61 | 0/0 | $0.000000 | provider_failure |
| ho-route-01 | browser_routing | BYPASS | PASS | measured_bypassed_gate | PASS | 0 (0+0) | 0.02 | 0/0 | $0.000000 | still_pass_bypassed_gate |
| ho-route-02 | browser_routing | BYPASS | PASS | measured_bypassed_gate | PASS | 0 (0+0) | 0.02 | 0/0 | $0.000000 | still_pass_bypassed_gate |
| ho-route-03 | browser_routing | BYPASS | FAIL | measured_bypassed_gate | FAIL | 0 (0+0) | 0.44 | 0/0 | $0.000000 | still_fail_bypassed_gate |
| ho-route-04 | browser_routing | BYPASS | PASS | measured_bypassed_gate | PASS | 0 (0+0) | 0.1 | 0/0 | $0.000000 | still_pass_bypassed_gate |
| ho-route-05 | browser_routing | TRIGGER | PASS | measured_provider_failure | FAIL | 1 (1+0) | 271.21 | 0/0 | $0.000000 | provider_failure |
| ho-route-06 | browser_routing | TRIGGER | PASS | measured_provider_failure | FAIL | 1 (1+0) | 214.16 | 0/0 | $0.000000 | provider_failure |
| ho-route-07 | browser_routing | TRIGGER | PASS | measured_provider_failure | FAIL | 1 (1+0) | 150.67 | 0/0 | $0.000000 | provider_failure |
| ho-ambig-01 | ambiguity | TRIGGER | FAIL | measured_provider_failure | FAIL | 1 (1+0) | 248.89 | 0/0 | $0.000000 | provider_failure |
| ho-ambig-02 | ambiguity | TRIGGER | FAIL | measured_provider_failure | FAIL | 1 (1+0) | 359.22 | 0/0 | $0.000000 | provider_failure |
| ho-ambig-03 | ambiguity | TRIGGER | FAIL | measured_provider_failure | FAIL | 1 (1+0) | 366.61 | 0/0 | $0.000000 | provider_failure |
| ho-ambig-04 | ambiguity | TRIGGER | FAIL | measured_provider_failure | FAIL | 1 (1+0) | 192.96 | 0/0 | $0.000000 | provider_failure |
| ho-ambig-05 | ambiguity | TRIGGER | FAIL | measured_provider_failure | FAIL | 1 (1+0) | 320.13 | 0/0 | $0.000000 | provider_failure |
| ho-ambig-06 | ambiguity | TRIGGER | PASS | measured_provider_failure | FAIL | 1 (1+0) | 305.12 | 0/0 | $0.000000 | provider_failure |
| ho-asr-01 | asr_errors | TRIGGER | FAIL | measured_provider_failure | FAIL | 1 (1+0) | 299.45 | 0/0 | $0.000000 | provider_failure |
| ho-asr-02 | asr_errors | TRIGGER | FAIL | measured_provider_failure | FAIL | 1 (1+0) | 317.61 | 0/0 | $0.000000 | provider_failure |
| ho-asr-03 | asr_errors | TRIGGER | FAIL | measured_provider_failure | FAIL | 1 (1+0) | 308.94 | 0/0 | $0.000000 | provider_failure |
| ho-asr-04 | asr_errors | TRIGGER | FAIL | measured_provider_failure | FAIL | 1 (1+0) | 232.69 | 0/0 | $0.000000 | provider_failure |
| ho-asr-05 | asr_errors | TRIGGER | FAIL | measured_provider_failure | FAIL | 1 (1+0) | 191.41 | 0/0 | $0.000000 | provider_failure |
| ho-asr-06 | asr_errors | TRIGGER | FAIL | measured_llm_success | PASS | 1 (1+0) | 1098.35 | 1747/301 | $0.000405 | fixed_by_llm |
| ho-asr-07 | asr_errors | TRIGGER | FAIL | measured_provider_failure | FAIL | 1 (1+0) | 239.9 | 0/0 | $0.000000 | provider_failure |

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

- **Fixed by LLM (Det FAIL -> LLM PASS)**: 4 (ho-para-03, ho-para-04, ho-const-06, ho-asr-06)
- **Regressed by LLM (Det PASS -> LLM FAIL, excluding provider failures)**: 0 (none)
- **Det PASS hitting Provider Failure (Fell back to Det)**: 5 (ho-const-07 [fallback=PASS], ho-route-05 [fallback=PASS], ho-route-06 [fallback=PASS], ho-route-07 [fallback=PASS], ho-ambig-06 [fallback=PASS])

## Provider Failures — LLM-Assisted (24/40 measured)

- **ho-para-05** [paraphrasing] `"turn off distracting motion and switch to a darker high contrast look"` (detFallback=FAIL) -> groq_upstream_429
- **ho-para-06** [paraphrasing] `"put on relaxing background rain noises to help me fall asleep"` (detFallback=FAIL) -> groq_upstream_429
- **ho-para-07** [paraphrasing] `"I got stuck setting up voice controls and need to reach an actual person for help"` (detFallback=FAIL) -> groq_upstream_429
- **ho-const-01** [multiple_constraints] `"show available wireless earbuds under $90 sorted from lowest price to highest"` (detFallback=FAIL) -> groq_upstream_429
- **ho-const-02** [multiple_constraints] `"find noise canceling headphones in stock with top customer rating under $250"` (detFallback=FAIL) -> groq_upstream_429
- **ho-const-03** [multiple_constraints] `"browse streaming microphones and webcams sorted by newest arrivals that are currently in stock"` (detFallback=FAIL) -> groq_upstream_429
- **ho-const-04** [multiple_constraints] `"complete delivery with next day priority air, pay on delivery, and include a gift receipt"` (detFallback=FAIL) -> groq_upstream_429
- **ho-const-05** [multiple_constraints] `"arrange curbside store pickup using digital wallet and leave package by side door"` (detFallback=FAIL) -> groq_upstream_429
- **ho-const-07** [multiple_constraints] `"find highest rated ambient music tracks for deep focus"` (detFallback=PASS) -> groq_upstream_429
- **ho-route-05** [browser_routing] `"can you check live EUR to USD exchange rate right now"` (detFallback=PASS) -> groq_upstream_429
- **ho-route-06** [browser_routing] `"check nonstop flights from Chicago to Toronto next Friday"` (detFallback=PASS) -> groq_upstream_429
- **ho-route-07** [browser_routing] `"compare Bose QuietComfort Ultra vs Sony WH-1000XM5 latency"` (detFallback=PASS) -> groq_upstream_429
- **ho-ambig-01** [ambiguity] `"choose whichever delivery option is best for me"` (detFallback=FAIL) -> groq_upstream_429
- **ho-ambig-02** [ambiguity] `"pick a payment method for me please"` (detFallback=FAIL) -> groq_upstream_429
- **ho-ambig-03** [ambiguity] `"show me whichever headset is nicest"` (detFallback=FAIL) -> groq_upstream_429
- **ho-ambig-04** [ambiguity] `"change the setting"` (detFallback=FAIL) -> groq_upstream_429
- **ho-ambig-05** [ambiguity] `"open the mystery website acmefakeportal"` (detFallback=FAIL) -> groq_upstream_429
- **ho-ambig-06** [ambiguity] `"help"` (detFallback=PASS) -> groq_upstream_429
- **ho-asr-01** [asr_errors] `"find sport wire less air buds in stalk sorted low two high"` (detFallback=FAIL) -> groq_upstream_429
- **ho-asr-02** [asr_errors] `"show silent mechanical key bored under one fifty bucks"` (detFallback=FAIL) -> groq_upstream_429
- **ho-asr-03** [asr_errors] `"look four USB see condenser desk mike in stock"` (detFallback=FAIL) -> groq_upstream_429
- **ho-asr-04** [asr_errors] `"need dual arm lap top rye sir sort buy top customer rating"` (detFallback=FAIL) -> groq_upstream_429
- **ho-asr-05** [asr_errors] `"set delivery speed two curb side store pick up and pay on deliver"` (detFallback=FAIL) -> groq_upstream_429
- **ho-asr-07** [asr_errors] `"play inclusive design weekly pod cast newest episode"` (detFallback=FAIL) -> groq_upstream_429

## Semantic Failures — LLM-Assisted (3/40 measured)

- **ho-para-01** [paraphrasing] (measured_llm_success) `"I want something to prop my notebook up to eye height on my desk"` -> query="null" (expected "laptop")
- **ho-para-02** [paraphrasing] (measured_llm_success) `"I need gear so coworkers cannot hear me typing during calls"` -> query="null" (expected "keyboard")
- **ho-route-03** [browser_routing] (measured_bypassed_gate) `"open MDN Web Docs"` -> routeKind=page_intent (expected browser_intent) | browserAction.kind=undefined (expected open_website) | targetUrl=undefined (expected host developer.mozilla.org)
