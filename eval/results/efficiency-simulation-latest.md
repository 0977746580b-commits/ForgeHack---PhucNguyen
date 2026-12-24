# Nudge 6-Task Interaction Efficiency Simulation Benchmark

> **SIMULATED_STATE_MACHINE_AND_TIMING_MODEL_ONLY**: IMPORTANT: All figures are produced by a deterministic state-machine and timing protocol simulation grounded in Nudge source modules and DEFAULT_CALIBRATION / BLINK_SELECT_SUSTAIN_MS constants. These are NOT real-human webcam, blink-fatigue, or live microphone user trials.

## Overall Comparison Across All 6 Representative Tasks (Simulated Protocol Trials)

| Modality | Trials | Avg Interactions | Avg Time (s) | Completion Rate | Accidental Triggers / Task | Mouse/KB Dependence |
|---|---|---|---|---|---|---|
| standard_gesture_navigation | 180 | 69.5 | 82.72s | 100.0% | 0 (0 total) | 16.7% |
| voice_only_interaction | 180 | 13.52 | 25.21s | 98.9% | 0.6667 (120 total) | 28.3% |
| nudge_intent_driven | 180 | 6.17 | 8.97s | 100.0% | 0 (0 total) | 0.0% |

## Per-Task Breakdown (Simulated)

| Task | Modality | Avg Interactions | Avg Time (s) | Completion | Accidental | Mouse/KB Dep |
|---|---|---|---|---|---|---|
| Open Deep Documentation Guide | standard_gesture_navigation | 20 | 24.6s | 100.0% | 0 | 0.0% |
| Open Deep Documentation Guide | voice_only_interaction | 33.83 | 61.91s | 100.0% | 2.6 | 0.0% |
| Open Deep Documentation Guide | nudge_intent_driven | 3 | 4.57s | 100.0% | 0 | 0.0% |
| Multi-Constraint Product Search & Filter | standard_gesture_navigation | 91 | 111.02s | 100.0% | 0 | 0.0% |
| Multi-Constraint Product Search & Filter | voice_only_interaction | 22.2 | 40.63s | 100.0% | 1.067 | 0.0% |
| Multi-Constraint Product Search & Filter | nudge_intent_driven | 13 | 18.27s | 100.0% | 0 | 0.0% |
| Multi-Field Checkout Form Completion | standard_gesture_navigation | 197 | 227.54s | 100.0% | 0 | 0.0% |
| Multi-Field Checkout Form Completion | voice_only_interaction | 13.87 | 23.72s | 93.3% | 0.233 | 70.0% |
| Multi-Field Checkout Form Completion | nudge_intent_driven | 11 | 15.53s | 100.0% | 0 | 0.0% |
| Custom Free-Text Search Entry | standard_gesture_navigation | 106 | 123.52s | 100.0% | 0 | 0.0% |
| Custom Free-Text Search Entry | voice_only_interaction | 6.2 | 11.35s | 100.0% | 0.1 | 0.0% |
| Custom Free-Text Search Entry | nudge_intent_driven | 5 | 7.31s | 100.0% | 0 | 0.0% |
| Off-Site Web Research + Tab Switch | standard_gesture_navigation | 2 | 7.95s | 100.0% | 0 | 100.0% |
| Off-Site Web Research + Tab Switch | voice_only_interaction | 3 | 10.01s | 100.0% | 0 | 100.0% |
| Off-Site Web Research + Tab Switch | nudge_intent_driven | 4 | 6.4s | 100.0% | 0 | 0.0% |
| High-Risk Action Safe Cancellation | standard_gesture_navigation | 1 | 1.72s | 100.0% | 0 | 0.0% |
| High-Risk Action Safe Cancellation | voice_only_interaction | 2 | 3.66s | 100.0% | 0 | 0.0% |
| High-Risk Action Safe Cancellation | nudge_intent_driven | 1 | 1.72s | 100.0% | 0 | 0.0% |

## Simulation Model Parameters (Source-Grounded)

```json
{
  "trialNature": "DETERMINISTIC_PROTOCOL_SIMULATION_NOT_REAL_HUMAN_TRIAL",
  "humanTrialsConducted": false,
  "trialsPerTaskPerModality": 30,
  "seed": 20261223,
  "gestureTimingSource": "DEFAULT_CALIBRATION + BLINK_SELECT_SUSTAIN_MS",
  "nextPrevSustainMs": 200,
  "selectBlinkSustainMs": 900,
  "gestureCooldownMs": 700,
  "uiSettleMs": 120,
  "voiceUtteranceMs": 1450,
  "voiceAsrCommitLatencyMs": 380,
  "voiceAsrWordErrorRate": 0.14,
  "voiceLowConfidenceRate": 0.12,
  "naturalShortBlinkRatePerTask": 0.35,
  "mouseFallbackClickMs": 650,
  "physicalKeystrokeMs": 190
}
```
