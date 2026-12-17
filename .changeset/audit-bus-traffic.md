---
"@zkmake/three-audit": minor
---

`recordBusTraffic` counts what the renderer sends the GPU each frame: buffer uploads, texture uploads (float and integer data apart from the rest) and framebuffer binds, in calls and KB, averaged over 60 frames. Each upload is traced to the object or texture it belongs to, so a static batch re-uploading its matrices shows up by name. `traffic()` is its console helper, `beginBusTraffic` records any span, and `printBusTraffic` prints the tables. Works on WebGL and WebGPU.
