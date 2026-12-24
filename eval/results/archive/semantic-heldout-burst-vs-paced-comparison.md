# Nudge Held-Out English Semantic Benchmark: Burst vs. Paced Comparison (`openai/gpt-oss-20b`)

- Dataset: `eval/datasets/semantic-intent-heldout-v1.en.json` (v`1.0.0`, 40 cases, frozen `2026-12-23T00:00:00.000Z`)
- SHA-256 Lock Verified: `true` (`2d4b793819fe339e836c9ff8d36e0222caff566818d23cee3e2b64023d86980a`)
- Model / Prompts / Routing / Scorer Modified: `false` (benchmark-only pacing changes in `eval/semantic-benchmark.ts`)
- Archived Burst Artifact: [`semantic-heldout-burst-gpt-oss-20b-2026-12-23T08-08-16Z.json`](./semantic-heldout-burst-gpt-oss-20b-2026-12-23T08-08-16Z.json)
- Archived Paced Artifact: [`semantic-heldout-paced-gpt-oss-20b-2026-12-23T08-26-10Z.json`](./semantic-heldout-paced-gpt-oss-20b-2026-12-23T08-26-10Z.json)

## 1. Side-by-Side Run Comparison

| Metric | Deterministic-Only | Burst Live Run (`08:08:16Z`) | Paced Live Run (`08:26:10Z`) | Delta (Paced vs. Burst) |
|---|---|---|---|---|
| Concurrency / Pacing | N/A | Burst (no proactive pacing / no 429 retry) | Sequential (`concurrency = 1`), header + Retry-After pacing | Rate-limit aware |
| Hard Upstream Request Cap | `0` | `62` | `62` | Same cap |
| Upstream API Calls Executed | `0` | `31` (`31` primary + `0` retry) | `34` (`31` primary + `3` `400 -> json_object` retries) | `+3` calls (`+0` 429 retries) |
| HTTP 429 Responses Observed | `0` | `24 / 31` (`77.4%`) | `0 / 34` (`0.0%`) | `-24` HTTP 429s |
| Full End-to-End Accuracy (All 40 Cases, incl. Det Fallback) | `35.0%` (`14/40`) | `45.0%` (`18/40`) | `87.5%` (`35/40`) | `+42.5 pp` (`+17` cases) |
| Strict Full-Case Pass Rate (All 40 Cases) | `35.0%` (`14/40`) | `32.5%` (`13/40`) | `87.5%` (`35/40`) | `+55.0 pp` (`+22` cases) |
| Successful LLM Response Accuracy (HTTP 200 Only) | N/A | `71.4%` (`5/7`) | `87.1%` (`27/31`) | `+15.7 pp` (`+24` HTTP 200 calls) |
| Provider Failures / Det Fallback Passes | `0` / `0` | `24` / `5` | `0` / `0` | `-24` provider failures |
| Semantic Failures | `26` | `3` | `5` | `+2` (on `31` vs `7` LLM responses) |
| Intent Accuracy | `57.5%` | `67.5%` | `92.5%` | `+25.0 pp` |
| Constraint Recall (micro / macro) | `50.0%` / `53.8%` | `63.4%` / `67.0%` | `87.8%` / `91.7%` | `+24.4 pp` / `+24.7 pp` |
| Routing Accuracy | `77.5%` | `82.5%` | `95.0%` | `+12.5 pp` |
| Target Grounding / DOM Validity | `66.7%` / `100.0%` | `81.5%` / `100.0%` | `96.3%` / `100.0%` | `+14.8 pp` / `0.0 pp` |
| Fixed by LLM / Regressed by LLM | N/A | `+4` / `0` | `+21` / `0` | `+17` fixed (`0` regressions) |
| Inference Latency Excl. Pacing — All 40 (mean / p50 / p95 ms) | `1.33` / `0.56` / `2.21` | `329.13` / `245.30` / `927.80` | `741.98` / `763.82` / `1464.87` | Reflects full 200s vs fast 429s |
| Pure HTTP 200 Inference Latency (mean / p50 / p95 ms) | N/A | N/A (not isolated in burst) | `850.10` / `841.33` / `1450.81` (`min=411.60`, `max=1666.41`) | `31` HTTP 200 calls |
| Total Benchmark Pacing Delay | `0 ms` | `0 ms` | `240,234.00 ms` (`240.23 s`) | `10` spacing + `23` header waits |
| Total Elapsed Benchmark Time | N/A | Not separately recorded | `270,480.09 ms` (`270.48 s`) | Full paced run ~4m 30s |
| Tokens (Input / Output / Total) | `0 / 0 / 0` | `12,768 / 2,044 / 14,812` | `55,086 / 8,954 / 64,040` | Full 31-case coverage |
| Estimated Cost (USD) | `$0.000000` | `$0.002906` | `$0.012588` | `+$0.009682` |

## 2. Paced Per-Category Accuracy (`openai/gpt-oss-20b`, 40/40 Measured)

| Category | Cases | Det Pass | Burst E2E w/ Fallback | Paced E2E / Strict Pass | Paced HTTP 200 Pass | Paced Intent | Paced Constraint (micro) | Paced Routing | Avg Inf Latency (excl. pacing) | Cost (USD) |
|---|---|---|---|---|---|---|---|---|---|---|
| `basic_intent` | 6 | `100.0%` (6/6) | `100.0%` (6/6) | `100.0%` (6/6) | `100.0%` (1/1) | `100.0%` | `100.0%` | `100.0%` | `299.49 ms` | `$0.000357` |
| `paraphrasing` | 7 | `0.0%` (0/7) | `28.6%` (2/7) | `71.4%` (5/7) | `71.4%` (5/7) | `100.0%` | `81.3%` | `100.0%` | `767.00 ms` | `$0.002948` |
| `multiple_constraints` | 7 | `14.3%` (1/7) | `28.6%` (2/7) | `100.0%` (7/7) | `100.0%` (7/7) | `100.0%` | `100.0%` | `100.0%` | `1056.17 ms` | `$0.002888` |
| `browser_routing` | 7 | `85.7%` (6/7) | `85.7%` (6/7) | `85.7%` (6/7) | `100.0%` (3/3) | `85.7%` | `100.0%` | `85.7%` | `352.41 ms` | `$0.001138` |
| `ambiguity` | 6 | `16.7%` (1/6) | `16.7%` (1/6) | `100.0%` (6/6) | `100.0%` (6/6) | `100.0%` | `100.0%` | `100.0%` | `893.48 ms` | `$0.002348` |
| `asr_errors` | 7 | `0.0%` (0/7) | `14.3%` (1/7) | `71.4%` (5/7) | `71.4%` (5/7) | `71.4%` | `70.8%` | `85.7%` | `1041.75 ms` | `$0.002908` |

## 3. Remaining Semantic Failures in Paced Run (5/40)

1. `ho-para-01` (`paraphrasing`, LLM 200): `"I want something to prop my notebook up to eye height on my desk"` — correctly chose `sc-cat=ergonomics`, `sc-stock=true`, grounded `sc-p-stand`, but set `extractedQuery=null` (expected `"laptop"`).
2. `ho-para-06` (`paraphrasing`, LLM 200): `"put on relaxing background rain noises to help me fall asleep"` — grounded `mh-link-rain`, but omitted `extractedQuery="rain"` and `mh-format=sleep`.
3. `ho-route-03` (`browser_routing`, bypassed gate): `"open MDN Web Docs"` — did not trigger `routeUserIntent`'s LLM gate; deterministic router mapped to on-page `navigate` (`ld-go`) instead of `browser_intent` (`open_website` -> `developer.mozilla.org`).
4. `ho-asr-03` (`asr_errors`, LLM 200 after `400 -> json_object` retry): `"look four USB see condenser desk mike in stock"` — routed to `browser_intent` instead of `page_intent` (`search_filter`, `"microphone"`, `sc-cat=streaming`, `sc-stock=true`, `sc-p-mic`).
5. `ho-asr-07` (`asr_errors`, LLM 200): `"play inclusive design weekly pod cast newest episode"` — selected `taskFamily="navigate"` (`mh-link-a11y`) instead of `search_filter` (`"podcast"`, `mh-format=podcast`, `mh-sort=newest`).
