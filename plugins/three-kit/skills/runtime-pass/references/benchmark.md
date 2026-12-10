# Benchmark: base against the pass, in production

How to measure frame time so before and after compare. Loaded by steps 2, 4 and 5. Dev builds run unminified React, dev-only checks and hot reload: their milliseconds don't count.

## Two builds

- **Base** from git, untouched by the working tree: `git worktree add <scratch>/base <base>` (or `git archive <base> | tar -x -C <scratch>/base`), install and build there with the project's production build.
- **Pass** from the working tree, built the same way.
- Serve both statically at once, on two ports, with `Cache-Control: no-store`, so each load is fresh and either can be reloaded at any time.

## One browser, held still

- A browser your agent can script, one session at a time, with GPU timing (Chrome or Edge for WebGL; WebGPU needs the renderer's `trackTimestamp`). A hidden pane or background tab gets no animation frames: drive a shown pane, or go headless.
- One fixed viewport for every run (1280 × 800 landscape); note the device pixel ratio with the table.
- The same settings on both: time of day, weather, level, seed, every option the app keeps in storage. Clear storage before each run, or set it the same way.
- Mute the app once loaded (its own mute setting, `media.muted`).
- Adaptive quality: pin the same rung on both (three-quality's `pin`, the best rung unless the user says otherwise), so both draw the same pixels; then, once per build, unpin and note where it settles (`state.dpr`, `state.phase === "steady"`). A pass that settles at a better rung has won pixels too. The pass never caps pixel ratio or quality to win a row.
- `?debug` (or the app's flag) on both, so three-meter samples.

## Sampling a play position

1. Reach it the same way on both builds and wait until it settles: loaded, shaders compiled, the camera at rest or in its loop, a second or two of frames.
2. Take 20 or more samples 250 ms apart from the monitor: `monitor.getSample()` for `cpu`, `gpu.ms` and `render.calls`. Keep the median and p95 of each.
3. Read `monitor.getFrameStats()` once at the end for p99 and hitches.
4. Active play gets a repeat run; a row whose two runs disagree by more than its delta is noise, not a result.
5. Boot and pause have their own numbers: stalls (readbacks, long tasks in the Performance panel or a `PerformanceObserver` for `longtask`), frames rendered while paused, uploads and physics steps per second where a counter can be added for the run.

## The table

```md
| Play position | GPU ms med / p95 | CPU ms med / p95 | Draws med | DPR  | Notes                |
| ------------- | ---------------- | ---------------- | --------- | ---- | -------------------- |
| menu          | 2.95 / 4.40      | 1.00 / 1.20      | 222       | 1.25 |                      |
| play (run 1)  | 3.45 / 9.90      | 3.75 / 4.30      | 214       | 1.25 | p99 18 ms, 4 hitches |
```

Keep it in the pass's notes; the report's before → after comes from it.

## Shots

At each play position and every lighting preset or quality tier the app has, one shot per build from the same camera. Compare each pair by eye, and where the camera can be held still, with `three-studio diff` (the pixel share that changed; about 0.1% or under reads as identical). Check the console on both: the pass adds no errors or warnings.
