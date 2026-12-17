---
"@zkmake/three-batch": patch
---

Less work per frame for the same picture. `InstancePool` uploads only the matrices in use, not its full capacity, and hides its meshes while it has no copies, so an empty pool costs no draw and no upload. It now sets each mesh's `visible` itself: to hide a pool, use `group.visible`. `FollowBatch` no longer sorts the instances of opaque batches, which three did in every pass. Sorting also drew near instances first; to have it back, or to use `setCustomSort`, set `mesh.sortObjects = true` in `configure`.
