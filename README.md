# Nudge — The web, without a mouse

**An AI-powered Chrome extension that helps people with limited motor mobility navigate the web using natural speech and personalized gestures.**

Built for **ForgeHacks December 2026 | AI for Social Good**.

## Why Nudge?

Most websites assume precise mouse movement and comfortable typing. Nudge takes a different approach: instead of turning facial movements into a virtual cursor, it adapts the webpage's interactive elements into accessible action cards, organized around the user's intent.

## Features

- **Hands-free navigation:** Configurable face and hand gestures, with independent calibration and real-time activation feedback.
- **Intent-driven browsing:** Natural-language goals guide search, navigation, and supported form interactions.
- **Adaptive interface:** Simplified action cards, scrolling, cross-tab synchronization, and English/Vietnamese support.
- **Privacy and safety:** Local camera processing, opt-in sensors, redacted DOM context, explicit confirmation for risky actions, and fallback when AI is unavailable.

## How it works

```mermaid
flowchart LR
    A[Face or hand gestures] --> B[Local MediaPipe]
    C[Voice] --> D[Intent router + optional Groq AI]
    E[Webpage DOM] --> D
    B --> F[Accessible action cards]
    D --> G[DOM validation] --> F
    F --> H[Safety and confirmation] --> I[Browser action]
```

**Tech stack:** TypeScript, Chrome Manifest V3, MediaPipe, Web Speech API, Groq `openai/gpt-oss-20b`, Node.js, Vite.

## Quick start

Requires Node.js 20+, Chrome, and optionally a webcam/microphone.

```bash
npm install
npm run build
```

1. Open `chrome://extensions`, enable Developer mode, and select **Load unpacked**.
2. Load the `dist/` folder and open Nudge's Side Panel.
3. Enable the companion and configure gestures in Setup.

Local gesture and deterministic navigation do not require an API key. To enable semantic AI, copy `.env.example` to `.env.local`, configure `GROQ_API_KEY`, run `npm run start:backend`, and enable the backend with explicit consent in Nudge's settings. Never commit API keys.

## Evaluation

| Metric | Result |
|---|---:|
| Automated tests | **119/119 passed** |
| Safety evaluation | **28/28 passed** |
| Simulated task time: sequential gestures | 82.72 s |
| Simulated task time: Nudge intent-driven | **8.97 s** |
| Nudge simulated interactions per task | **6.17** |

These efficiency results are simulations, not human usability trials. On 40 held-out English semantic cases, the recovered first live AI run achieved 37/40 (92.5%) end-to-end success; the fully archived second run achieved 24/40 (60%) with 13 rate-limited provider fallbacks. Both results are retained transparently.

[Safety evidence](eval/results/safety-benchmark-latest.md) · [Efficiency report](eval/results/efficiency-simulation-latest.md) · [Live benchmark archive](eval/results/archive/)

## Sponsor tools and multi-agent development

- **Prelint:** Caught a cross-tab recovery regression in [PR #1](https://github.com/0977746580b-commits/ForgeHack---PhucNguyen/pull/1), leading to a regression test, bounded recovery, and gesture-controlled retry.
- **Vixentio:** A single-agent [release audit](docs/vixentio-release-audit.md) informed a subsequent coordinated workflow with three independent coding subagents, improving reduced-motion support, origin enforcement, and integration QA. [Multi-agent evidence](docs/multi-agent-workflow.md) · [Release PR #3](https://github.com/0977746580b-commits/ForgeHack---PhucNguyen/pull/3).

## Limitations and next steps

Nudge is a prototype intended for supported webpages. Real-world validation with people who have limited motor mobility is still needed. Voice recognition and semantic assistance can fail; voice-only recovery while the microphone is off remains unsupported. Broad host permissions support cross-tab operation; a finer-grained permission model is planned. See [QA and limitations](docs/qa-evidence.md) and [third-party notices](THIRD_PARTY_NOTICES.md). No repository-wide license has been declared.

**Our goal is not to build a better mouse. It is to make the web usable without one.**
