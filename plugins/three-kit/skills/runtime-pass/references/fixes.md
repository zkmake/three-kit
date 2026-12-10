# Fixes, by symptom

Find the finding's symptom, take its fix, and keep the look, the contracts and the frame order. Loaded by steps 3 and 5. Each fix is plain three.js unless it says R3F; the R3F ones name their vanilla equivalent.

## Shaders

- **Procedural noise per pixel** (fbm, value noise, `fract(sin(dot(…)))` hashes, many `sin()` waves): a four-octave fbm is sixteen hashes, and a ground shader can run a hundred per pixel. Build one shared tileable noise `DataTexture` at module load (a `Uint8Array`, so it builds in Node tests too: 256², RGBA8, one periodic noise per channel, say smooth noise, 2-octave and 4-octave fbm, fine noise), `RepeatWrapping`, mipmapped, linear filtering. Pass it as one shared uniform and replace each noise call with a texture tap at `world / period`; rotate or offset combined taps so the tiling doesn't show.
- **Heavy materials over many pixels**: a far or small surface on a heavy material. A cheaper material there (Lambert or basic for what's lit flat), fewer lights reaching it, detail that fades out with distance.
- **Transparent layers**: three-audit's `overdraw(camera)` lists every blended draw and how many screens it covers, as nothing culls them. Fewer layers, smaller quads, `alphaTest` in place of blending where the edge allows.
- **Detail under a sparse mask**: noise computed on every pixel, then multiplied by a stripe, edge, wetness or grime mask that is zero on most of them. Branch on the mask first (`if (stripe > 0.001) { … }`): the mask is spatially coherent, so whole GPU warps skip the work.
- Keep the material class: a custom-shader material whose roughness or normal drives the lighting presets stays a standard material unless every preset is shot before and after.

## Uploads

`needsUpdate = true` copies the whole buffer to the GPU, its full capacity, every time it's set.

- **Hide when empty**: `mesh.visible = count > 0`, so the renderer skips the pool entirely.
- **Upload on change**: keep what was uploaded last (a live count, or a state key like a light's stage), and set `needsUpdate` only when it changed. A pool that was empty and still is uploads nothing.
- **Upload the live part**: `attr.clearUpdateRanges(); attr.addUpdateRange(0, count * attr.itemSize); attr.needsUpdate = true;`.
- **Compact in place**: a write cursor (`items[write++] = item; items.length = write`) instead of `filter`.
- **Visibility on change**: for `BatchedMesh.setVisibleAt`, keep a `Uint8Array` of last states and call it only on a flip.

## Instances and batches

- **An opaque `BatchedMesh` sorting**: three sorts every batch's instances by camera distance before each render by default. `sortObjects = false` when the material isn't transparent; keep it on transparent batches.
- **Bounds recomputed in the loop**: `computeBoundingSphere()` on an `InstancedMesh` walks every instance. For a small moving pool, `frustumCulled = false` and cull it by distance from the entities' own positions.
- **Copies refilled every frame** (wheels, debris): three-batch's `InstancePool`; many moving copies of one model, `FollowBatch`.

## The frame loop

- **Allocation in the loop**: hoist scratch `Vector3`, `Matrix4`, arrays to module or `useRef` scope, write into an `out` argument instead of returning a new object, and drop spreads, `filter` and `map` from per-frame code.
- **Searching the scene every frame**: `getObjectByName` and `traverse` once, when the rig is built; keep the handles (`root.userData.handles`). Query a spline once per frame per object, not once per use.
- **Camera matrices**: call `updateProjectionMatrix()` only when fov, aspect or view offset changed.
- **Actors far off screen**: past a generous range from the camera or the player (squared distance), set the rest pose once and return early. A loop that runs every N frames does one pass at once on a screen change, so nothing pops in late.
- **Two worlds in one canvas** (a garage or menu beside the level): keep both visible only while boot compiles shaders (`compileAsync`), then show only the current one and return early from every loop of the other.
- **Per-item hooks that exist for one case**: move the case into its own child component, mounted only where it applies, so the rest register no loop.

## R3F specifics

- **Rendering while paused**: `<Canvas frameloop={paused ? "demand" : "always"}>`; call `invalidate()` on resize or input. Vanilla: `renderer.setAnimationLoop(null)` on pause, render on resize.
- **Boot hooks mounted forever**: `{!loaded && <LoadingReporter />}`, so the boot check stops when boot does. Vanilla: remove the callback once it fires.
- **Many drei `<Billboard>`s**: each runs its own `useFrame`. A plain group, its quaternion copied from the camera's in the item's existing loop, only when it's visible and in range. Vanilla: one manager loop over the billboards.
- **Priorities**: a hook that reads what another writes runs after it. Write the order down (for example simulation and camera, then the default, then instance pools, then offscreen captures, then the composer's render) and give a moved hook a priority strictly between the hooks it sits between. Vanilla: the step order in `tick()`.

## Shadows and passes

- **Shadow map too big**: 4096² is four times 2048²'s texels and memory. Drop to 2048², with the shadow camera tightened to the play view so texel density near the camera holds. Which objects cast and how big the shadow camera's box is: the perf-pass skill's [fixes](../../perf-pass/references/fixes.md), _The shadow pass_.
- **Shadow fitting allocates or repeats**: reuse an `out` object and scratch vectors; move one-time light and shadow-camera setup (layers, map size) to mount.
- **Shaded twice for an overlay pass**: an object on both layer 0 and the overlay layer (`layers.enable`) is shaded in both passes. Put it on the overlay layer alone (`layers.set(OVERLAY)`) and enable that layer on the light's `shadow.camera.layers`: three's shadow map renders with the shadow camera's layers when they include any layer past 0, so the object still casts in the first pass.

## Post-processing

- **Bloom levels**: each mipmap-blur level is two fullscreen passes. 5 levels in place of 7–8 is four passes saved, hard to tell apart on small emissive lights; shoot it.
- **Fullscreen passes**: three-audit's `ledger()` counts them (`fullscreenPasses`, `fullscreenPixels`). Merge effects into fewer passes, run them at a lower resolution, or drop one the play view can't tell apart.
- **A composer with nothing to do**: when no blooming thing is in view, render with `renderer.render(scene, camera)` and skip the composer.

## Physics

- **Stepping with no live bodies**: count the live dynamic bodies in a small store (register on spawn, unregister on rest or removal) and pause the world at zero (`<Physics paused={paused || live === 0}>`, or skip `world.step`). It wakes on the frame a body spawns.
- **Colliders from the visual mesh**: build a coarse collider mesh (fewer segments, no decorative detail) for the trimesh, and dispose the temporary geometry once its arrays are taken.

## Boot and resources

- **Readbacks at boot**: rendering thumbnails or portraits to a target and reading them back (`readRenderTargetPixels`, `toDataURL`) stalls the pipeline each time. Mount the capture when the screen that shows them opens, at the smallest size that looks right, and keep its instance pools apart from the live scene's.
- **Leaks**: dispose every temporary geometry, material and render target (merges, collider building, `PMREMGenerator`). Index procedural grids: 4 vertices and 6 indices a quad, not 6 vertices.

## HUD and DOM

- **Forced reflow**: read every layout value first (all `offsetWidth`/`offsetHeight` of the visible tags), then write every style. Never read after a write in the same frame.
- **Writes that change nothing**: cache the last value, rounded or formatted, and write only when it differs. Stop the loop while paused (keeping its clock in step, so nothing jumps on resume), and snap damped values to rest below a small threshold.

## Pixel ratio

- **Uncapped** (`setPixelRatio(devicePixelRatio)` with no ceiling, 3 on many phones): adaptive pixel ratio with three-quality, as the kit-adopt skill wires it. It is the app's setting, not a row in the table: the benchmark pins the same rung on both builds.

## Draws

Draws cost time on both CPU and GPU. Batching, culling cells, far copies and when a split into cells costs more than it saves: the perf-pass skill's [fixes](../../perf-pass/references/fixes.md), _Draws_ and _Triangles_.
