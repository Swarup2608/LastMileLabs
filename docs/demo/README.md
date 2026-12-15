# Demo video

[control-tower-demo.mp4](control-tower-demo.mp4) is a 3:02 walkthrough of the Control Tower, recorded with Playwright on the real running stack (API, web, MongoDB) with synthetic seed data. Captions name each step. The order followed is ORD-20261216-0271.

| Time | Step | What it shows |
|---|---|---|
| 0:06 | 1 | The problem, measured |
| 0:19 | 2 | Sign in |
| 0:24 | 3 | Today at a glance |
| 0:34 | 4 | A client email arrives |
| 0:39 | 5 | Parse and score |
| 0:46 | 6 | Flagged for review, with causes |
| 1:00 | 7 | Thirty minutes pass |
| 1:06 | 8 | The client opens the link |
| 1:17 | 9 | Back to the agent |
| 1:22 | 10 | Scored HIGH, with the reason |
| 1:36 | 11 | Apply the suggested carrier |
| 1:47 | 12 | The delay notice |
| 1:54 | 13 | Human approval is required |
| 2:06 | 14 | Sent, and on the record |
| 2:12 | 15 | The numbers move |
| 2:20 | 16 | A different role |
| 2:29 | 17 | Read-only for viewers |
| 2:40 | 18 | What if we fixed the causes? |
| 2:47 | 19 | The clients at stake |
| 2:53 | 20 | Outcome |

The recording runs without an LLM configured, so the app shows its "LLM degraded" banner: emails are parsed by the rule-based extractor and explanations use templates. Risk scores are rule-based either way. Fill in the AZURE_OPENAI_* keys in .env before recording to show the LLM path.

## 30-second cut

[control-tower-30s.mp4](control-tower-30s.mp4) (0:30) is a highlight reel of the same recording: title, the measured problem, the email parsed and flagged, the client's fix link, the order scored HIGH with its reason, human approval, and the outcome card. Re-cut it with `python3 tests/e2e/demo/cut-short.py` after re-recording.

## Re-record

```bash
npm run demo:video
```

This starts its own API (4100) and production web build (3100) on a scratch database (lml_e2e), pins the clock to 12:00 IST, records the walkthrough in `tests/e2e/demo/demo.spec.mjs`, converts it to H.264 MP4 with ffmpeg, writes `timestamps.json`, and stops what it started. Needs MongoDB on localhost:27017 and ffmpeg.
