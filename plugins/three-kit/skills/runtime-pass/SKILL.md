---
name: runtime-pass
description: Cut a three.js / React Three Fiber game's frame time, CPU and GPU milliseconds, without touching the look. Audits the hot path (shaders, buffer uploads, the frame loop, shadows, post-processing, physics, startup stalls, the DOM HUD) into ranked findings, fixes them, and proves each with a production benchmark of before against after, reverting what doesn't pay. Use when the user asks for a runtime pass, or to cut a game's CPU or GPU time, stutter or idle work.
argument-hint: "[app or play position]"
disable-model-invocation: true
---

# Runtime pass: the frame's time, finding by finding

Loop: **detect → audit → baseline → fix → benchmark → prune → report**, for one **app**. The perf-pass skill cuts what the frame _draws_ (triangles, calls); this one cuts what the frame _costs in time_: milliseconds of CPU and GPU, and the **idle work** behind them. A finding that comes down to too many draws or triangles goes to the perf-pass skill. Every number comes from a production build in a real browser, never a dev build and never an estimate; every "looks the same" is a screenshot pair.

Words used below:

- **App**: the one the user named when invoking the skill; in a monorepo, one workspace.
- **Frame time**: CPU ms and GPU ms per frame, from three-meter's monitor (`getSample()`: `cpu`, `gpu.ms`, `render.calls`; `getFrameStats()`: p99, hitches). GPU time needs Chrome or Edge (WebGL2's timer query) or WebGPU (on three r187 or older, with the renderer's `trackTimestamp`).
- **Hot path**: code that runs every frame or every pixel: the render loop (`useFrame`, `requestAnimationFrame`, `setAnimationLoop`), fragment shaders over large areas, and HUD loops beside the canvas.
- **Idle work**: hot-path work that changes nothing on screen: uploading an empty particle pool, re-uploading a batch that didn't move, stepping physics with no live bodies, rendering behind a pause screen, animating actors far off screen, rewriting a HUD value that didn't change. The cheapest milliseconds to win, and usually the most.
- **Bus traffic**: what the CPU sends the GPU each frame, in uploads and KB. It shows in neither the draw count nor the triangles, so it is counted apart ([references/benchmark.md](references/benchmark.md), _Counters_).
- **Play position**: a moment in play the benchmark samples: boot, menu or idle, the peak effect (bloom, particles, weather), active play (with a repeat run), pause and results. As the perf-pass skill uses the word, with boot and the still screens added, since time is spent there too.
- **Finding**: one audit hit: file and line, the signal, which side it costs (CPU, GPU, bus, stall), its play positions, and a rank (P0 every frame at every play position, P1 at some, P2 once or small).
- **Base**: the commit the pass starts from. **Benchmark**: base and the pass each built for production, served side by side, sampled at every play position the same way.
- **Look**: what the player sees, every lighting preset and quality tier included. A fix keeps it; the pass never wins time by lowering pixel ratio, quality rungs or effects.

The tools are the `@zkmake/*` packages. This skill names their calls; the README of the installed version (`node_modules/@zkmake/<name>/README.md`) is the only authority on their signatures, so install a package before reading up on it. Paths below are relative to this skill's directory.

## 0. Detect

- The stack: R3F or vanilla three, three's version and renderer (WebGL or WebGPU), and what rides on it: drei, physics (Rapier, cannon), `postprocessing` or three's own passes, shadow maps or baked shadows, `@zkmake/three-batch`, custom shaders (`.glsl`, `onBeforeCompile`, `three-custom-shader-material`, TSL).
- The contracts: the look the project wrote down (its `3D-STYLE.md` and agent notes: presets, effects and pixel ratio chosen on purpose), tests that pin draws, triangles or budgets (`toFitBudget`, `defineBudgets`), seeded replays that must stay identical, the frame's order (`useFrame` priorities, or the steps of the vanilla `tick()`), and the project's build, typecheck, lint and test commands.
- The meter: three-devtools (or three-meter) behind `?debug`, its handle (`monitor`) reachable from a script in the page, and three-quality's handle if the app adapts. Missing: run the kit-adopt skill first, or wire `mountDevTools` in by hand.
- The play positions, settled with the user, each reachable the same way every time (a URL parameter, a console call, a scripted input).

Done when the stack, the contracts, the frame order and the play positions are written at the top of the pass's notes, and `monitor.getSample()` answers in the running app.

## 1. Audit

Sweep the hot path with [references/audit.md](references/audit.md), area by area, reading every hit in its context: a signal is a lead, the code around it is the finding. Shaders, uploads and post-processing first: they cost at every play position, and noise per pixel over a large surface is often the largest single cost. Then run the counters on the base for the bus traffic no search finds.

Done when every area in the audit table has been swept, every large upload is traced to its source, and every hit is a finding or dismissed with a reason, and the findings are written ranked P0 → P2 in the pass's notes before a line of code changes.

## 2. Baseline

Build the base for production and sample it at every play position, as [references/benchmark.md](references/benchmark.md) says. Shoot every play position too (and every lighting preset or quality tier the app has): these are the _before_ shots.

Done when the baseline table has a row per play position with GPU, CPU (median and p95), draws, bus traffic and framebuffer binds, and its shots are saved.

## 3. Fix

Take the findings in rank order. For each, find its symptom in [references/fixes.md](references/fixes.md) and apply the fix, keeping the look, the contracts and the frame order. One finding, one commit-sized change, so the prune step can take one back alone.

- Use the kit's calls where one fits (three-batch for batching, culling cells and pools; three-quality for pixel ratio); build only what they lack.
- Every temporary geometry, material or render target a fix creates is disposed when it is done.
- A fix that moves a `useFrame` priority or a step of the loop states the order before and after.

Done when every P0 and P1 finding is fixed or set aside with a reason, and typecheck, lint, tests and the production build are green.

## 4. Benchmark

Build the pass for production and sample it exactly as the base was ([references/benchmark.md](references/benchmark.md)), then shoot the same play positions and presets and compare each pair by eye: detached or misplaced parts, shading, shadows, bloom, pop-in on a screen change. Watch each still screen wake: no jump, no hitch. The console is clean.

Done when the table has before and after for every play position, and every shot pair reads the same.

## 5. Prune

A fix stays only if the benchmark shows it paid, in milliseconds, hitches or bus traffic. Take back any fix whose play positions got slower, or whose draws or triangles rose without a larger win in time or traffic, rebuild and benchmark again. The usual two: culling cells split too small (the perf-pass skill's [fixes](../perf-pass/references/fixes.md), _Draws_), and culling turned off on a batch wider than the view.

Done when no play position is slower than the base, and every rise in draws or triangles is named with the win that paid for it.

## 6. Report

Open with the table:

| Play position | GPU ms, med / p95, before → after | CPU ms, med / p95, before → after | Draws, before → after | Uploads a frame, before → after |
| ------------- | --------------------------------- | --------------------------------- | --------------------- | ------------------------------- |
|               |                                   |                                   |                       |                                 |

Then idle work removed (physics steps a second, frames a second on still screens, boot stalls, framebuffer binds), each finding with its fix or why it stayed, what was taken back in the prune and why, and the findings left for a next pass. Where the project keeps a `3D-STYLE.md`, add a _Pass log_ row and a pitfall for anything the pass tripped on.

Done when the report, the notes and the style guide carry the pass, and every number in the report comes from the benchmark.
