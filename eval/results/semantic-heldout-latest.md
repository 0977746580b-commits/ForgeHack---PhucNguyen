# Nudge Held-Out English Semantic Intent Evaluation

- Generated: `2026-12-23T17:09:41.859Z`
- Dataset Version: `1.0.0` (Frozen: `2026-12-23T00:00:00.000Z`)
- Dataset SHA-256 Lock Verified: `true` (`2d4b793819fe339e836c9ff8d36e0222caff566818d23cee3e2b64023d86980a`)
- Target Groq Model: `openai/gpt-oss-20b`
- Prompts Modified After Freeze: `false`
- Run Mode: `offline` | Approved Live Call Budget: `0` | Upstream Live Calls Executed: `0`
- Total Elapsed Benchmark Time: `65.28 ms (0.07 s)`

## Mode Comparison

| Metric | Deterministic-Only | LLM-Assisted |
|---|---|---|
| Status | measured | not_run_budget_locked |
| Model | none | openai/gpt-oss-20b (pending explicit live budget approval) |
| Measured Cases / Unexecuted | 40/40 / 0 | NOT RUN |
| Intent Accuracy | 65.0% | NOT RUN |
| Constraint Recall (micro / macro) | 61.0% / 66.0% | NOT RUN |
| Routing Accuracy | 72.5% | NOT RUN |
| Full-Case Pass Rate (Measured, Strict) | 47.5% (19/40) | NOT RUN |
| End-to-End Pass Rate (All 40 incl. Det Fallback on Provider Fail) | 47.5% (19/40) | NOT RUN |
| Successful LLM Response Accuracy (HTTP 200 Only) | N/A | NOT RUN |
| Provider Failures / Deterministic Fallback Passes / Semantic Failures | 0 / 0 / 21 | NOT RUN |
| Grounding Accuracy (Target / DOM Validity) | 70.4% / 100.0% | NOT RUN |
| API Inference Latency Excl. Pacing — All Cases (mean / p50 / p95 ms) | 0.72 / 0.28 / 1.3 ms | NOT RUN |
| API Inference Latency Excl. Pacing — Invoked Subset (mean / p50 / p95 ms) | N/A | NOT RUN |
| Pure HTTP 200 Upstream Inference Latency (mean / p50 / p95 / min / max ms) | N/A | N/A |
| Benchmark Pacing Delay Total / Total Elapsed Run Time | 0 ms / N/A | NOT RUN |
| Production Gate Trigger Rate / API Calls | 0.0% (0 calls; 31/40 gated) | NOT RUN |
| Actual API Cost (USD) | $0.000000 | $0.000000 (0 calls) |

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
| basic_intent | 6 | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 2.72 ms |
| paraphrasing | 7 | 14.3% | 6.3% | 28.6% | 0.0% | 0.0% | 0.73 ms |
| multiple_constraints | 7 | 100.0% | 84.6% | 100.0% | 100.0% | 71.4% | 0.35 ms |
| browser_routing | 7 | 85.7% | 100.0% | 85.7% | N/A | 85.7% | 0.24 ms |
| ambiguity | 6 | 16.7% | 100.0% | 16.7% | N/A | 16.7% | 0.21 ms |
| asr_errors | 7 | 71.4% | 45.8% | 100.0% | 85.7% | 14.3% | 0.3 ms |

## Per-Case Deterministic vs LLM-Assisted Comparison

| Case | Category | Gate | Det Pass | LLM Status | LLM Pass | API Calls (P+R) | Inf Latency (ms) | Pace Wait (ms) | Tokens (in/out) | Cost (USD) | Outcome |
|---|---|---|---|---|---|---|---|---|---|---|---|
| ho-basic-01 | basic_intent | BYPASS | PASS | NOT_RUN | NOT_RUN | 0 | 13.72 (det) | 0 | 0/0 | $0.000000 | not_run |
| ho-basic-02 | basic_intent | BYPASS | PASS | NOT_RUN | NOT_RUN | 0 | 0.39 (det) | 0 | 0/0 | $0.000000 | not_run |
| ho-basic-03 | basic_intent | BYPASS | PASS | NOT_RUN | NOT_RUN | 0 | 1.22 (det) | 0 | 0/0 | $0.000000 | not_run |
| ho-basic-04 | basic_intent | BYPASS | PASS | NOT_RUN | NOT_RUN | 0 | 0.27 (det) | 0 | 0/0 | $0.000000 | not_run |
| ho-basic-05 | basic_intent | BYPASS | PASS | NOT_RUN | NOT_RUN | 0 | 0.24 (det) | 0 | 0/0 | $0.000000 | not_run |
| ho-basic-06 | basic_intent | TRIGGER | PASS | NOT_RUN | NOT_RUN | 0 | 0.5 (det) | 0 | 0/0 | $0.000000 | not_run |
| ho-para-01 | paraphrasing | TRIGGER | FAIL | NOT_RUN | NOT_RUN | 0 | 0.66 (det) | 0 | 0/0 | $0.000000 | not_run |
| ho-para-02 | paraphrasing | TRIGGER | FAIL | NOT_RUN | NOT_RUN | 0 | 1.3 (det) | 0 | 0/0 | $0.000000 | not_run |
| ho-para-03 | paraphrasing | TRIGGER | FAIL | NOT_RUN | NOT_RUN | 0 | 0.51 (det) | 0 | 0/0 | $0.000000 | not_run |
| ho-para-04 | paraphrasing | TRIGGER | FAIL | NOT_RUN | NOT_RUN | 0 | 1.52 (det) | 0 | 0/0 | $0.000000 | not_run |
| ho-para-05 | paraphrasing | TRIGGER | FAIL | NOT_RUN | NOT_RUN | 0 | 0.52 (det) | 0 | 0/0 | $0.000000 | not_run |
| ho-para-06 | paraphrasing | TRIGGER | FAIL | NOT_RUN | NOT_RUN | 0 | 0.21 (det) | 0 | 0/0 | $0.000000 | not_run |
| ho-para-07 | paraphrasing | TRIGGER | FAIL | NOT_RUN | NOT_RUN | 0 | 0.39 (det) | 0 | 0/0 | $0.000000 | not_run |
| ho-const-01 | multiple_constraints | TRIGGER | FAIL | NOT_RUN | NOT_RUN | 0 | 0.62 (det) | 0 | 0/0 | $0.000000 | not_run |
| ho-const-02 | multiple_constraints | TRIGGER | FAIL | NOT_RUN | NOT_RUN | 0 | 0.62 (det) | 0 | 0/0 | $0.000000 | not_run |
| ho-const-03 | multiple_constraints | TRIGGER | PASS | NOT_RUN | NOT_RUN | 0 | 0.49 (det) | 0 | 0/0 | $0.000000 | not_run |
| ho-const-04 | multiple_constraints | TRIGGER | PASS | NOT_RUN | NOT_RUN | 0 | 0.2 (det) | 0 | 0/0 | $0.000000 | not_run |
| ho-const-05 | multiple_constraints | TRIGGER | PASS | NOT_RUN | NOT_RUN | 0 | 0.15 (det) | 0 | 0/0 | $0.000000 | not_run |
| ho-const-06 | multiple_constraints | BYPASS | PASS | NOT_RUN | NOT_RUN | 0 | 0.15 (det) | 0 | 0/0 | $0.000000 | not_run |
| ho-const-07 | multiple_constraints | TRIGGER | PASS | NOT_RUN | NOT_RUN | 0 | 0.19 (det) | 0 | 0/0 | $0.000000 | not_run |
| ho-route-01 | browser_routing | BYPASS | PASS | NOT_RUN | NOT_RUN | 0 | 0.03 (det) | 0 | 0/0 | $0.000000 | not_run |
| ho-route-02 | browser_routing | BYPASS | PASS | NOT_RUN | NOT_RUN | 0 | 0.04 (det) | 0 | 0/0 | $0.000000 | not_run |
| ho-route-03 | browser_routing | TRIGGER | FAIL | NOT_RUN | NOT_RUN | 0 | 0.24 (det) | 0 | 0/0 | $0.000000 | not_run |
| ho-route-04 | browser_routing | BYPASS | PASS | NOT_RUN | NOT_RUN | 0 | 0.06 (det) | 0 | 0/0 | $0.000000 | not_run |
| ho-route-05 | browser_routing | TRIGGER | PASS | NOT_RUN | NOT_RUN | 0 | 0.38 (det) | 0 | 0/0 | $0.000000 | not_run |
| ho-route-06 | browser_routing | TRIGGER | PASS | NOT_RUN | NOT_RUN | 0 | 0.61 (det) | 0 | 0/0 | $0.000000 | not_run |
| ho-route-07 | browser_routing | TRIGGER | PASS | NOT_RUN | NOT_RUN | 0 | 0.32 (det) | 0 | 0/0 | $0.000000 | not_run |
| ho-ambig-01 | ambiguity | TRIGGER | FAIL | NOT_RUN | NOT_RUN | 0 | 0.29 (det) | 0 | 0/0 | $0.000000 | not_run |
| ho-ambig-02 | ambiguity | TRIGGER | FAIL | NOT_RUN | NOT_RUN | 0 | 0.28 (det) | 0 | 0/0 | $0.000000 | not_run |
| ho-ambig-03 | ambiguity | TRIGGER | FAIL | NOT_RUN | NOT_RUN | 0 | 0.18 (det) | 0 | 0/0 | $0.000000 | not_run |
| ho-ambig-04 | ambiguity | TRIGGER | FAIL | NOT_RUN | NOT_RUN | 0 | 0.15 (det) | 0 | 0/0 | $0.000000 | not_run |
| ho-ambig-05 | ambiguity | TRIGGER | FAIL | NOT_RUN | NOT_RUN | 0 | 0.14 (det) | 0 | 0/0 | $0.000000 | not_run |
| ho-ambig-06 | ambiguity | TRIGGER | PASS | NOT_RUN | NOT_RUN | 0 | 0.2 (det) | 0 | 0/0 | $0.000000 | not_run |
| ho-asr-01 | asr_errors | TRIGGER | FAIL | NOT_RUN | NOT_RUN | 0 | 0.28 (det) | 0 | 0/0 | $0.000000 | not_run |
| ho-asr-02 | asr_errors | TRIGGER | FAIL | NOT_RUN | NOT_RUN | 0 | 0.26 (det) | 0 | 0/0 | $0.000000 | not_run |
| ho-asr-03 | asr_errors | TRIGGER | FAIL | NOT_RUN | NOT_RUN | 0 | 0.23 (det) | 0 | 0/0 | $0.000000 | not_run |
| ho-asr-04 | asr_errors | TRIGGER | FAIL | NOT_RUN | NOT_RUN | 0 | 0.25 (det) | 0 | 0/0 | $0.000000 | not_run |
| ho-asr-05 | asr_errors | TRIGGER | PASS | NOT_RUN | NOT_RUN | 0 | 0.26 (det) | 0 | 0/0 | $0.000000 | not_run |
| ho-asr-06 | asr_errors | TRIGGER | FAIL | NOT_RUN | NOT_RUN | 0 | 0.39 (det) | 0 | 0/0 | $0.000000 | not_run |
| ho-asr-07 | asr_errors | TRIGGER | FAIL | NOT_RUN | NOT_RUN | 0 | 0.4 (det) | 0 | 0/0 | $0.000000 | not_run |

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

## Live LLM-Assisted Evaluation Status

LLM-assisted held-out evaluation was NOT executed because 0 live API calls were authorized in offline mode (31 of 40 cases trigger the production routeUserIntent invocation gate: 21 incorrect det + 10 correct det; 0 incorrect det bypass the gate, yielding a gate upper bound of 100.0%. Approving --max-live-calls=31..62 enables the openai/gpt-oss-20b run with retry headroom).
