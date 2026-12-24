# Recovered First Corrected v7 Live Run

> Recovery record only. This document preserves facts directly visible in the retained Terminal tab output after the first live execution. It is **not** a reconstructed JSON evidence file or a replacement for the original run artifact. Missing fields are explicitly marked unavailable.

## Run identity

- Recovery source: retained Terminal tab 3 output
- Original command:
  `node scripts/eval-suite.mjs semantic --mode=live --max-live-calls=62 --model=openai/gpt-oss-20b --save-json=eval/results/archive/semantic-heldout-live-v7-corrected-gpt-oss-20b-2026-12-24.json --save-md=eval/results/archive/semantic-heldout-live-v7-corrected-gpt-oss-20b-2026-12-24.md`
- Model: `openai/gpt-oss-20b`
- Dataset: frozen 40-case English held-out set
- Approved maximum upstream calls: `62`
- Run timestamp: unavailable in retained terminal output
- Original JSON/Markdown artifacts: overwritten by the later run at the same output paths

## Directly recovered aggregate results

- Dataset SHA-256: `2d4b793819fe339e836c9ff8d36e0222caff566818d23cee3e2b64023d86980a`
- Dataset cases: `40`
- Measured cases: `40/40`
- Unexecuted cases: `0`
- Intent accuracy: `97.5%`
- Constraint recall: `97.6%`
- Routing accuracy: `97.5%`
- Strict semantic pass: `92.5% (37/40)`
- End-to-end measured pass: `92.5% (37/40)`
- End-to-end all-case pass: `92.5% (37/40)`
- Successful LLM response accuracy, HTTP 200 only: `90.3% (28/31)`
- Provider failures: `0`
- Semantic failures: `3`
- Inference P50 excluding pacing: `1115.06 ms`
- Inference P95 excluding pacing: `2212.77 ms`
- Total pacing delay: `886995 ms`
- Total benchmark elapsed time: `930684.1 ms`
- Total upstream calls: `59`
- Primary calls: `31`
- Retry calls: `28`
- Reported cost: `$0.014533`

The terminal output did not retain the first run's exact input/output token totals, effective provider configuration, source hashes, benchmark hash, prompt hashes, or full per-case scoring payloads.

## Directly recovered rate-limit evidence

The streamed per-case lines show a run that recovered through retries rather than falling back:

- `ho-basic-06`: `3/62` calls, `429s=2`, `pace=5750 ms`
- Most paraphrasing and constraint cases: one 429 and one retry each, with pacing generally between approximately 26 and 35 seconds
- `ho-route-07`: `38/62` calls, `429s=2`, `pace=32692 ms`
- Ambiguity cases: one 429 per case, except the output showed successful recovery for each
- `ho-asr-01` and `ho-asr-02`: one 429 each
- `ho-asr-03` through `ho-asr-07`: zero 429s in the streamed lines

The streamed retry counts sum to the reported `28` retry calls. No `measured_adapter_fallback`, timeout, cancellation, or budget-exhausted status appeared in the first run's retained output. The run reached 59/62 calls and measured all 40 cases.

## Difference from the final second run

| Metric | First run recovered from terminal | Final second run archive |
|---|---:|---:|
| Measured cases | 40/40 | 40/40 |
| Strict semantic pass | 37/40 — 92.5% | 21/40 — 52.5% |
| End-to-end all-case pass | 37/40 — 92.5% | 24/40 — 60.0% |
| Provider failures | 0 | 13 |
| Semantic failures | 3 | 6 |
| Total calls | 59 (31 primary + 28 retries) | 48 (31 primary + 17 retries) |
| Pacing delay | 886.995 s | 1169.274 s |
| Inference P50 | 1115.06 ms | 695.68 ms |
| Inference P95 | 2212.77 ms | 1119.88 ms |
| Reported cost | $0.014533 | $0.00837404 |

### Rate-limit condition distinction

- **First run:** the retained output shows 28 retry calls and successful recovery for all 31 LLM-triggered cases. It recorded no provider failures and no adapter fallbacks.
- **Final second run:** the archived report records 30 HTTP 429 responses, 17 retries, only 1 recovered rate-limited case, and 13 `measured_adapter_fallback:rate_limited` cases. The second run therefore had materially more persistent throttling despite spending longer in pacing waits.

The final second-run evidence remains in:

- `semantic-heldout-live-v7-corrected-gpt-oss-20b-2026-12-24.json`
- `semantic-heldout-live-v7-corrected-gpt-oss-20b-2026-12-24.md`

This recovery note intentionally does not claim any unavailable first-run per-case failures, provenance hashes, exact headers, or token totals.
