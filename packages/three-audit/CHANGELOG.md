# @zkmake/three-audit

## 0.9.0

### Minor Changes

- [`7347f42`](https://github.com/zkmake/three-kit/commit/7347f4288f47694dd77da70af627b209e7dfa3b7) Thanks [@zkmake](https://github.com/zkmake)! - `recordBusTraffic` counts what the renderer sends the GPU each frame: buffer uploads, texture uploads (float and integer data apart from the rest) and framebuffer binds, in calls and KB, averaged over 60 frames. Each upload is traced to the object or texture it belongs to, so a static batch re-uploading its matrices shows up by name. `traffic()` is its console helper, `beginBusTraffic` records any span, and `printBusTraffic` prints the tables. Works on WebGL and WebGPU.

## 0.8.0

### Minor Changes

- [`34347e5`](https://github.com/zkmake/three-kit/commit/34347e5a47a2ad6eb3a5ae712d9e76fe1a279329) Thanks [@zkmake](https://github.com/zkmake)! - New checks. `findIntersections` finds parts poking through each other, `findFloating` and `findSunk` parts off or under the ground, `findUnnamedMeshes` the meshes other rows can't name, `findShadowIssues` and `findColorIssues` setups that draw wrong, `textureMemory` what the textures cost on the GPU, `transparentOverdraw` the draws nothing culls and, with a camera, how many screens they cover. Each is a console helper (`intersect`, `floating`, `sunk`, `unnamed`, `shadows`, `colors`, `texmem`, `overdraw`), in `auditScene`, and, but for the two measurements, a Vitest matcher; the CLI gains `--ground <y>` and `--intersections`. `checkBudget`, `toFitBudget` and the CLI now hold `frame.textureMB`, which nothing read before. `summarizeScene` gains `unnamed`, `shadowIssues` and `colorIssues`. `installAuditHelpers` takes `camera`, which `<Studio>` and `<DevTools>` now pass. The CLI reads each image's size from its header for texture memory, and meshopt files with a fallback buffer now load.

## 0.7.0

### Minor Changes

- [`b223b4f`](https://github.com/zkmake/three-kit/commit/b223b4fa10693f0a49a69c0611b561e00f520d9d) Thanks [@zkmake](https://github.com/zkmake)! - `ledger()`, `beginLedger()` and `recordDrawLedger()` work on `WebGPURenderer`, on either backend. A pass with an unnamed scene goes by its target texture's name before `render 1`. Fixes for geometry a shader positions: a 2D `position` no longer reports a false NaN or skews measurements, and z-fighting leaves out such geometry and node materials with a `positionNode` or `vertexNode`, whose stored positions aren't where they draw.

## 0.6.1

### Patch Changes

- [`4359329`](https://github.com/zkmake/three-kit/commit/43593292b5757807f0ac7327e0d166f97150ee35) Thanks [@zkmake](https://github.com/zkmake)! - README: documents `parseModel`, `createNodeDracoLoader`, `ledgerTable`, the console helpers' options and `auditRoot`, every `auditScene` field, row shapes and options of the checks, and the CLI's `--help`, `--version`, `--json` shape and empty-mesh warning; fixes the tag fallback (names only for `bbox` and `clearance`) and a misplaced shadow-pass note.

## 0.6.0

### Minor Changes

- [`706c4d6`](https://github.com/zkmake/three-kit/commit/706c4d6533edd90150704757e874c02b2f8a1b40) Thanks [@zkmake](https://github.com/zkmake)! - `@zkmake/three-audit/budgets`: `defineBudgets` and `parseBudgets` alone, in a chunk with no imports. An app whose own code imports its budgets file (three-meter's HUD, three-devtools' `<DevTools budgets>`) now ships that, not the whole package: importing `defineBudgets` from the main entry put every check in the app's first load, and kept a lazy `import("@zkmake/three-audit")` from splitting off.

## 0.5.0

### Minor Changes

- [`2da80c1`](https://github.com/zkmake/three-kit/commit/2da80c1bbae6f99857f40af3363bd2a00b3ecde3) Thanks [@zkmake](https://github.com/zkmake)! - The draw ledger counts triangles per object and group (`triangles`, `passTriangles` on each row, a column in `printDrawLedger`), and a `BatchedMesh`'s are the instances three actually drew after per-instance culling, not every visible one.

## 0.4.0

### Minor Changes

- [`e999256`](https://github.com/zkmake/three-kit/commit/e999256d9a08bfbde980e4518a2c0b5033b18660) Thanks [@zkmake](https://github.com/zkmake)! - Budgets and Vitest matchers. `defineBudgets({ frame, parts })` is one typed, frozen budgets file per app; `parseBudgets` and `checkBudget` read and measure against it. `@zkmake/three-audit/vitest` adds `toFitBudget`, `toHaveNoZFighting` and `toHaveCleanGeometry` to `expect` on import, with failures that list actual against budget, the costliest meshes and the z-fighting pairs (Vitest 5, optional peer). `triangles(target)` counts a geometry's or an object's triangles. The CLI takes `--budgets <file>` (JSON or a module's default export) and `--part <name>`, and fails a model over its part's or the frame's budget.

### Patch Changes

- [`ae37944`](https://github.com/zkmake/three-kit/commit/ae37944548b22cb3e6bd4bb202bfdac239ee412b) Thanks [@zkmake](https://github.com/zkmake)! - The `bin` path is written `dist/cli.js`, as npm stores it, so publishing no longer warns that it corrected package.json. The command installs as before.

## 0.3.2

### Patch Changes

- [`6b8fa7e`](https://github.com/zkmake/three-kit/commit/6b8fa7e3425760467a689167bb1d8e61dd0dac81) Thanks [@zkmake](https://github.com/zkmake)! - npm's homepage link now goes to the package's page on [zkmake.github.io/three-kit](https://zkmake.github.io/three-kit/) instead of its folder on GitHub.

## 0.3.1

### Patch Changes

- [`4e44e26`](https://github.com/zkmake/three-kit/commit/4e44e2670dd4341a7cfc9f1be405dee850c792ea) Thanks [@zkmake](https://github.com/zkmake)! - Fix: since 0.2.2, three-audit skipped hidden objects, which included the parts a three-batch bake
  hides, so z-fighting found nothing under a bake. three-audit now checks a bake's parts in place of
  its merge by default (`bakes: "sources"`; `"merged"` checks what's drawn) for z-fighting, NaN and
  empty geometry, `bbox` and `clearance`. three-batch flags the parts it hides with
  `userData.bakeSource`; bakes without the flag are recognised by their `bakedResult` merge.

## 0.3.0

### Minor Changes

- [`064b712`](https://github.com/zkmake/three-kit/commit/064b712db73e9eb1aee3eeb0e902e9cbdd7034de) Thanks [@zkmake](https://github.com/zkmake)! - - `geometryCensus` breaks a `BatchedMesh` down by geometry (instances × triangles each), names them
    with `label(batch, geometryId)`, and gives every row its `share` of the total, flagged
    `overBudget` past `budget`.
  - `summarizeScene` / `summary(tag)` return one count per check for a tagged object, with
    `zFighting: false` to skip the slow one. `auditScene` / `report(tag)` narrow to a tag, and add
    `draws` and `emptyMeshes`. There is a new `findEmptyMeshes`.
  - `measureBounds` / `bbox(target)` give an object's world envelope. `measureClearance` /
    `clearance(a, b)` give the gap between two objects, measured between triangles.
  - The draw ledger adds `passStats`: draws, casters, triangles and target size per pass, with
    fullscreen post passes counted in `fullscreenPasses` and `fullscreenPixels`.
  - `countDraws` counts the draw calls one main pass makes.

## 0.2.2

### Patch Changes

- [`f97fa95`](https://github.com/zkmake/three-kit/commit/f97fa95bf2e42d3eb44effaf61d04f6daa129422) Thanks [@zkmake](https://github.com/zkmake)! - Fixes for agent-driven use. Frame tools no longer hang in a background tab: `ledger()`,
  `recordDrawLedger` and `blackFrames()` fail after 2 s and say why, and `ledger({ render })` records
  one call of the app's own render. `beginLedger()` is a new global. z-fighting rows name the shared
  planes and facing, the overlap's area and centre, and fold identical pairs into one row with a
  `count`. Rows name meshes by their named ancestors, and the ledger names unnamed objects the same
  way. z-fighting leaves out hidden objects, `InstancedBufferGeometry`, pairs that can't fight on
  depth, and polygon-offset materials. Every helper is also on `threeAudit`, and `{ globals: false }`
  installs only that. Scene and renderer parameters are typed structurally, so an app on a newer
  `@types/three` needs no casts.

## 0.2.1

### Patch Changes

- [`0abebb2`](https://github.com/zkmake/three-kit/commit/0abebb2f8f052d109b3de1a7753644629c76aef0) Thanks [@zkmake](https://github.com/zkmake)! - `findZFighting`: a pair counts only when each triangle's corners lie within `gap` of the other's plane, measured at the triangles. Plane offsets were compared from the world origin, so far from it two faces a degree or two apart could pair while metres apart (a coupled wagon or a station 25 m out reported fights between parts that never touch).

## 0.2.0

### Minor Changes

- [`086e47b`](https://github.com/zkmake/three-kit/commit/086e47bf7d335c12ad0781aab00fe03c470b666b) Thanks [@zkmake](https://github.com/zkmake)! - `three-audit` CLI: check `.glb` / `.gltf` models for z-fighting and NaN geometry from the command line, exit 1 on failures for CI, `--json` for machines. `@zkmake/three-audit/node` exports `loadModel` for tests. Textures are stripped before loading; Draco (via `draco3dgltf`) and Meshopt (via `meshoptimizer`) models decode when those are installed.

## 0.1.0

### Minor Changes

- First release: z-fighting, NaN geometry and triangle checks for three.js scenes, a one-frame draw-call ledger, a black-frame probe, and console helpers.
