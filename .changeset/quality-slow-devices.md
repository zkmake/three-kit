---
"@zkmake/three-quality": patch
---

Adapts on devices under 4 fps. A frame over `gapMs` now counts as a gap only when it's also 4× the one before it, so steadily long frames no longer stop the controller in `warming`. A window also needs `minFrames` (5) frames, so a step isn't undone as `cpu-bound` on the evidence of two frames.
