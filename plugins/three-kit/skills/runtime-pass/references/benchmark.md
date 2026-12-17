# Benchmark: base against the pass, in production

How to measure frame time so before and after compare. Loaded by steps 1, 2, 4 and 5. Dev builds run unminified React, dev-only checks and hot reload: their milliseconds don't count.

## Two builds

- **Base** from git, untouched by the working tree: `git worktree add <scratch>/base <base>` (or `git archive <base> | tar -x -C <scratch>/base`), install and build there with the project's production build.
- **Pass** from the working tree, built the same way.
- Serve both statically at once, on two ports, with `Cache-Control: no-store`, so each load is fresh and either can be reloaded at any time.

## One browser, held still

- A browser your agent can script, one session at a time, with GPU timing (Chrome or Edge for WebGL; WebGPU needs the renderer's `trackTimestamp`). A hidden pane or background tab gets no animation frames: drive a shown pane, or go headless.
- One fixed viewport for every run (1280 × 800 landscape); note the device pixel ratio with the table.
- The same settings on both: time of day, weather, level, random seed (the app's own, if it has one), every option the app keeps in storage. Clear storage before each run, or set it the same way.
- Mute the app once loaded (its own mute setting, `media.muted`).
- Adaptive quality: pin the same rung on both (three-quality's `pin`, the best rung unless the user says otherwise), so both draw the same pixels; then, once per build, unpin and note where it settles (`state.dpr`, `state.phase === "steady"`). A pass that settles at a better rung has won pixels too. The pass never caps pixel ratio or quality to win a row.
- `?debug` (or the app's flag) on both, so three-meter samples.

## Sampling a play position

1. Reach it the same way on both builds and wait until it settles: loaded, shaders compiled, the camera at rest or in its loop, a second or two of frames.
2. Take 20 or more samples 250 ms apart from the monitor: `monitor.getSample()` for `cpu`, `gpu.ms` and `render.calls`. Keep the median and p95 of each.
3. Read `monitor.getFrameStats()` once at the end for p99 and hitches.
4. Active play gets a repeat run; a row whose two runs disagree by more than its delta is noise, not a result.
5. Boot and still screens have their own numbers: at boot, stalls (readbacks, long tasks from a `PerformanceObserver` for `longtask`) and `renderer.info` (textures, programs); on pause and results, frames rendered a second, which should be 0.
6. No GPU timer in the browser at hand: time the frame with `gl.finish()` after the render, and compare those numbers only with each other.

## Counters

Frame time says a position is slow; counters say what the bus and the passes carry. In a run of their own, since they add CPU time, wrap these methods on the renderer's WebGL2 context (`renderer.getContext()`) from a script in the page, and divide by the frames counted:

- `bufferSubData` and `bufferData`: attribute and instance uploads. For bytes, use the call's `length` argument × the array's bytes per element when it has one: three passes the whole array even when it sends a range.
- `texSubImage2D`: data textures, width × height × bytes a texel. A float texture uploading every frame is a batch's matrices (`setMatrixAt`) or a skeleton's bones; an unsigned integer one is a batch's draw list.
- `bindFramebuffer`: passes, each bloom level and shadow map included.

On `WebGPURenderer`, the device queue's `writeBuffer` and `writeTexture` are the uploads. three-audit's `ledger()` already counts draws and triangles over every pass, shadows included.

## The table

```md
| Play position | GPU ms med / p95 | CPU ms med / p95 | Draws med | Uploads a frame | Binds | DPR  | Notes                |
| ------------- | ---------------- | ---------------- | --------- | --------------- | ----- | ---- | -------------------- |
| menu          | 2.95 / 4.40      | 1.00 / 1.20      | 222       | 5 KB in 12      | 29    | 1.25 |                      |
| play (run 1)  | 3.45 / 9.90      | 3.75 / 4.30      | 214       | 112 KB in 31    | 29    | 1.25 | p99 18 ms, 4 hitches |
```

Keep it in the pass's notes; the report's before → after comes from it.

## Shots

At each play position and every lighting preset or quality tier the app has, one shot per build from the same camera. Compare each pair by eye, and where the camera can be held still, with `three-studio diff` (the pixel share that changed; about 0.1% or under reads as identical). Check the console on both: the pass adds no errors or warnings.
