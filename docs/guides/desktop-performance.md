# Desktop memory and graphics checks

Use fresh synthetic profiles; do not run the graphics comparisons in parallel or under a build. A renderer's JS heap, macOS process physical footprint, and RSS measure different things. Report them separately.

## Traces and long chats

`TraceRecorder` keeps node metadata and UTF-8 byte offsets. It reads raw node, response and context details from the original JSONL on demand. Dirty data remains in memory until a successful write. `ConversationTraces` keeps running recorders pinned and ordinarily keeps at most eight unused recorders; a failed write prevents eviction. Cold indexing is still synchronous and proportional to file size. The largest individual record must still fit in memory.

Histories of up to 48 turns keep the original layout. Above that threshold, `useChatTurnWindow` measures and mounts the visible turns plus a buffer, retaining the latest and focused turns (at most 50 mounted). The turn navigator is windowed separately. This bounds DOM, not the model's context, the renderer's message data, or the size of one exceptionally long turn.

```sh
node --import ./packages/agent/test/register-ts.mjs --experimental-transform-types --test packages/agent/test/{runtime-tracing,trace,trace-usage}.test.ts
node_modules/.bin/electron apps/desktop/test/history-bench.mjs 20 --verify
node_modules/.bin/electron apps/desktop/test/history-bench.mjs 200 --verify
node apps/desktop/test/turn-nav-ui.mjs
```

On the same Apple Silicon machine, three 10.2 MiB JSONL files (640 unique 16 KiB tool outputs per file) added 30.6 MiB to the old post-GC JS heap and 0.7 MiB to the indexed heap; the measured detail from each file round-tripped intact. In the 200-turn Electron fixture, the initial document went from 18,306 to 381 elements and the post-GC renderer heap from 36.9 to 20.8 MiB. Scrolling with one new streamed turn mounted at most eight turns in that run; 20 turns still mounted all 20. Use the correctness and mounting limits for regression gates, not machine-specific timings.

## macOS graphics comparisons

Build once and run one variant per **fresh Electron process**. The test uses a real built chat window with 20 synthetic turns. It records five physical-footprint samples per phase and the GPU process's CPU time, first at rest and then during a synthetic text delta every 50 ms. It does not invoke a model, read a user's chat, or change production graphics preferences.

```sh
pnpm build
for variant in baseline no-text-motion no-css-motion reduced-motion header-only no-blur no-vibrancy; do
  node_modules/.bin/electron apps/desktop/test/graphics-bench.mjs "$variant"
done
```

Sample on macOS arm64, Electron 44.5.1, 1200 × 800 CSS pixels, DPR 1, framed layout with glass sidebars. Each value is the range across fresh runs of the per-run **median GPU process physical footprint** during streaming (at least two runs per variant). CPU percentages measure work on the GPU **process's CPU threads**, not hardware GPU utilization.

| Change in test window only | Streaming GPU footprint | GPU process CPU |
| --- | ---: | ---: |
| Baseline | 244–252 MiB | 26–33% |
| Disable only new Markdown text animations | 186–190 MiB | 19% |
| Disable CSS animations and transitions | 179–182 MiB | 18–19% |
| Also request reduced motion in Chromium | 178–180 MiB | 11–12% |
| Restrict the main/workbench glass layer to the 52 px header | 223–227 MiB | 21–22% |
| Remove shell CSS backdrop blur | 220–221 MiB | 22–23% |
| Disable native macOS vibrancy only | 243–248 MiB | 27% |

The first tuning target is `.md-fresh` in `apps/desktop/src/renderer/styles/17-motion.css`: test a simpler or coalesced entry effect without removing visual feedback. Limiting the painted area of the glass layer is a smaller, independent candidate. Savings are not additive. The native-vibrancy result does not measure WindowServer; neither this window size nor its display scale reproduces an arbitrary installed session's peak. These switches are diagnostic only.
