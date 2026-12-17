# @zkmake/three-quality

## 0.1.3

### Patch Changes

- [`92c109b`](https://github.com/zkmake/three-kit/commit/92c109b23c246bfd43c5655a5b83e83ad3fdd3c0) Thanks [@zkmake](https://github.com/zkmake)! - Adapts on devices under 4 fps. A frame over `gapMs` now counts as a gap only when it's also 4× the one before it, so steadily long frames no longer stop the controller in `warming`. A window also needs `minFrames` (5) frames, so a step isn't undone as `cpu-bound` on the evidence of two frames.

## 0.1.2

### Patch Changes

- [`68aa35a`](https://github.com/zkmake/three-kit/commit/68aa35af166baa86e7b755311fcefe8c413b8b8e) Thanks [@zkmake](https://github.com/zkmake)! - Docs: how an app with its own debug switch uses `enabled`, and when to pass `maxPixels: Infinity`.

## 0.1.1

### Patch Changes

- [`4359329`](https://github.com/zkmake/three-kit/commit/43593292b5757807f0ac7327e0d166f97150ee35) Thanks [@zkmake](https://github.com/zkmake)! - README: documents `refresh()`, `dispose()`, `level` and `dpr` on the handle, the `storage` option, which options are vanilla only, the hooks' `store` argument, skipped half steps on the ladder, and three-devtools' `quality` option.

## 0.1.0

### Minor Changes

- [`f5ee578`](https://github.com/zkmake/three-kit/commit/f5ee578686d5165ada0ada9139b0fd4cceb852b4) Thanks [@zkmake](https://github.com/zkmake)! - First release: render quality that adapts to the device at runtime. `adaptQuality(renderer)` steps the pixel ratio down when the window's p90 frame misses the target and back up after sustained time on target, with hysteresis; undoes a step that didn't speed frames up (`cpu-bound`); turns the app's tiers off in order once the ratio bottoms out; remembers the settled setting per device and a player's `pin`. Frame timestamps only, so WebGL and WebGPU alike, zero dependencies. React Three Fiber: `<AdaptiveQuality>`, `useAdaptiveQuality`, `useQualityTier`, `qualityStore`.
