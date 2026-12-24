---
"@zkmake/three-meter": patch
---

GPU time works on three r188, which removed the `trackTimestamp` and `resolveTimestampsAsync` it was read through: the GPU row had gone blank on `WebGPURenderer`. It now uses the timers behind three's `GPUTimer`, with nothing to set up, on the WebGL2 fallback too, and counts compute passes. The number still means busy time. r187 and older work as before, with `trackTimestamp: true`. `WebGPURenderer` from `@types/three` 0.188 is accepted as a `PerfRenderer`.
