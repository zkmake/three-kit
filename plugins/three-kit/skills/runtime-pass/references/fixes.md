# Fixes, by symptom

Find the finding's symptom, take its fix, and keep the look, the contracts and the frame order. Loaded by steps 3 and 5. Each fix is plain three.js unless it says R3F; the R3F ones name their vanilla equivalent.

## Shaders

- **Procedural noise per pixel** (fbm, value noise, `fract(sin(dot(…)))` hashes, many `sin()` waves): a four-octave fbm is sixteen hashes, and a ground shader can run a hundred per pixel. Build one shared tileable noise `DataTexture` at module load (a `Uint8Array`, so it builds in Node tests too: 256², RGBA8, one periodic noise per channel, say smooth noise, 2-octave and 4-octave fbm, fine noise), `RepeatWrapping`, mipmapped, linear filtering. Pass it as one shared uniform and replace each noise call with a texture tap at `world / period`; rotate or offset combined taps so the tiling doesn't show. Seed it from a small generator of its own: `Math.random()` would shift a seeded replay. Screen-space noise in a post effect takes the same texture, without mipmaps.
- **`sin()` hashes per vertex** (outline hulls, wind, displacement over tens of thousands of vertices): an arithmetic hash, such as Hoskins' `p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z);`. The pattern changes, so shoot it.
- **Heavy materials over many pixels**: a far or small surface on a heavy material. A cheaper material there (Lambert or basic for what's lit flat), fewer lights reaching it, detail that fades out with distance.
- **Transparent layers**: three-audit's `overdraw(camera)` lists every blended draw and how many screens it covers, as nothing culls them. Fewer layers, smaller quads, `alphaTest` in place of blending where the edge allows.
- **Detail under a sparse mask**: noise computed on every pixel, then multiplied by a stripe, edge, wetness or grime mask that is zero on most of them. Branch on the mask first (`if (stripe > 0.001) { … }`): the mask is spatially coherent, so whole GPU warps skip the work. The same gate fits anything costly that most pixels don't need: polar maths (`atan`, `pow`) inside its ring's radius, an HSV recolour on tinted vertices only, the extra taps of a finite-difference bump behind a uniform for smooth surfaces, fine grain up to the distance where it stops showing. Sample a mipmapped texture outside the branch, or with `textureGrad`: its derivatives are undefined inside one.
- **Blended while fully opaque**: clouds or props left `transparent: true` for a fade that happens now and then are sorted, and shade every layer. Set `transparent = opacity < 0.999`, and `needsUpdate` on the flip only. The two states are two shader programs: compile both at boot, or the first flip hitches.
- **Anisotropy on surfaces seen face on** (signs, sprites, letters): 1 is enough; keep 4 or more for ground seen at a slant.
- Keep the material class: a custom-shader material whose roughness or normal drives the lighting presets stays a standard material unless every preset is shot before and after.

## Uploads

`needsUpdate = true` copies the whole buffer or texture to the GPU, its full capacity, every time it's set. Batches and skinned meshes keep their matrices in textures, so their uploads show as `texSubImage2D`, not `bufferSubData`.

- **Hide when empty**: `mesh.visible = count > 0`. At `count = 0` three still binds the pool's program and uploads its buffers; hidden, it skips both.
- **Upload on change**: keep what was uploaded last (a live count, or a state key like a light's stage), and set `needsUpdate` only when it changed. A pool that was empty and still is uploads nothing.
- **Upload the live part**: `attr.clearUpdateRanges(); attr.addUpdateRange(0, count * attr.itemSize); attr.needsUpdate = true;`.
- **Compact in place**: a write cursor (`items[write++] = item; items.length = write`) instead of `filter`.
- **A few movers in a big static batch**: one `setMatrixAt` re-uploads every instance's matrix. Move the movers (the cars in a city batch) into a small batch of their own, so the static one never uploads after boot. It costs a draw.
- **One axis moving** (key caps, bobbing props): write that float into `instanceMatrix.array` (`index * 16 + 13` is y) in place of a full `compose`, and flag only the mesh that moved.
- **Skinned actors out of view**: each visible `SkinnedMesh` uploads its bone texture every frame. Hide it and stop its mixer when it's out of range (_The frame loop_, far actors).

## Instances and batches

- **An opaque `BatchedMesh` sorting**: by default three sorts every batch's instances by camera distance in every pass, shadows included. `sortObjects = false` when the material isn't transparent; keep it on transparent batches. `FollowBatch` already does this in three-batch after 0.1.3; before, set it in `configure`. Sorting also draws near things first, which spares hidden pixels: on a batch with a heavy shader, check GPU time too.
- **A batch re-uploading its draw list**: with `sortObjects` or `perObjectFrustumCulled` on, three rebuilds and uploads the list every pass. Turn both off only for a small batch that is in view whole or not at all (a crane, a plane): then an unchanged batch costs nothing. A batch that spans more than the view keeps its culling, whatever its instance count: without it, everything off screen draws.
- **Bounds recomputed in the loop**: `computeBoundingSphere()` on an `InstancedMesh` walks every instance. For a small moving pool, `frustumCulled = false` and cull it by distance from the entities' own positions.
- **Copies refilled every frame** (wheels, debris): three-batch's `InstancePool`, which after 0.1.3 uploads only the live part and hides itself when empty; many moving copies of one model, `FollowBatch`.

## The frame loop

- **Allocation in the loop**: hoist scratch `Vector3`, `Matrix4`, arrays to module or `useRef` scope, write into an `out` argument instead of returning a new object, and drop spreads, `filter` and `map` from per-frame code. Bursts draw from a fixed pool of reused particles. Geometry built during play (a mesh cut on each keystroke) runs plain `for` loops over typed arrays.
- **Searching the scene every frame**: `getObjectByName` and `traverse` once, when the rig is built; keep the handles (`root.userData.handles`). Query a spline once per frame per object, not once per use.
- **Camera matrices**: call `updateProjectionMatrix()` only when fov, aspect or view offset changed.
- **Actors far off screen**: past a generous range from the camera or the player (squared distance, distance along the track, or height in a vertical world), hide it, set the rest pose once and return early, its `AnimationMixer` and any culling pass over its area included. A loop that runs every N frames does one pass at once on a screen change, so nothing pops in late.
- **Two worlds in one canvas** (a garage or menu beside the level): keep both visible only while boot compiles shaders (`compileAsync`), then show only the current one and return early from every loop of the other.
- **Per-item hooks that exist for one case**: move the case into its own child component, mounted only where it applies, so the rest register no loop.
- **A light switched with `visible`**: the count of lights, and of those casting shadows, is compiled into every lit material, so a flip recompiles them all mid-play. Fade `intensity` to 0 and leave the light on; switch lights only with a quality tier.

## R3F specifics

- **Rendering a still screen** (pause, results, a blurred intro; a CSS `backdrop-filter` over the canvas re-blurs every frame too): `<Canvas frameloop={asleep ? "demand" : "always"}>`, with `invalidate()` when something on it changes. Sleep only screens where nothing moves: a title with an idle animation stays awake. Hold the app's own clock while asleep, so nothing jumps on waking. Vanilla: `renderer.setAnimationLoop(null)`, render on resize.
- **Re-rendering the `<Canvas>` parent**: a component holding the canvas or a large scene that subscribes to run state re-renders all of it on each change, physics bodies included. Subscribe in a small child, or select only the value used (the lantern count, not the tally). For the frameloop, a child inside the canvas calls `useThree((s) => s.setFrameloop)`; R3F sets it back to the `<Canvas>` prop whenever that parent renders, so the parent must not.
- **Boot hooks mounted forever**: `{!loaded && <LoadingReporter />}`, so the boot check stops when boot does. Vanilla: remove the callback once it fires.
- **Dev tooling in production**: tuning panels (Leva), HDR loaders and debug hooks mounted but hidden. Load them behind the debug flag or `import.meta.env.DEV`, so the build drops them.
- **Many drei `<Billboard>`s**: each runs its own `useFrame`. A plain group, its quaternion copied from the camera's in the item's existing loop, only when it's visible and in range. Vanilla: one manager loop over the billboards.
- **Priorities**: a hook that reads what another writes runs after it. Write the order down (for example simulation and camera, then the default, then instance pools, then offscreen captures, then the composer's render) and give a moved hook a priority strictly between the hooks it sits between. Vanilla: the step order in `tick()`.

## Shadows and passes

- **Shadow map too big**: halving its side quarters the texels and memory. Tighten the shadow camera to the play view first, then take the smallest map that keeps the density: shadow camera width ÷ map side is world units a texel, and a 16-unit stage is crisp at 512² (0.03), where a wide landscape needs 2048². For weak devices, make shadows a three-quality tier, read in a small child component so the switch re-renders only the lights. Which objects cast and how big the shadow camera's box is: the perf-pass skill's [fixes](../../perf-pass/references/fixes.md), _The shadow pass_.
- **Shadow fitting allocates or repeats**: reuse an `out` object and scratch vectors; move one-time light and shadow-camera setup (layers, map size) to mount.
- **Shaded twice for an overlay pass**: an object on both layer 0 and the overlay layer (`layers.enable`) is shaded in both passes. Put it on the overlay layer alone (`layers.set(OVERLAY)`) and enable that layer on the light's `shadow.camera.layers`: three then picks casters by the shadow camera's layers, so the object still casts in the first pass. `WebGLRenderer` does this from r187 (`WebGPURenderer` earlier); before it, casters follow the main camera's layers and the object's shadow would vanish. Check `shadow.camera.layers` in the installed `WebGLShadowMap.js`.

## Post-processing

- **Bloom levels**: each mipmap-blur level is two fullscreen passes. 5 levels in place of 7 saves four, hard to tell apart on small emissive lights; shoot it.
- **Fullscreen passes**: three-audit's `ledger()` counts them (`fullscreenPasses`, `fullscreenPixels`). Merge effects into fewer passes, run them at a lower resolution, or drop one the play view can't tell apart.
- **A composer with nothing to do**: when no blooming thing is in view, render with `renderer.render(scene, camera)` and skip the composer.
- **An effect at zero strength**: a separate pass for something that shows only on impact (chromatic aberration, a flash) still blits the whole screen. Set its `enabled` with the effect; when it is the last pass, hand `renderToScreen` to the one before it while it's off.

## Physics

- **Stepping with no live bodies**: count the live dynamic bodies in a small store (register on spawn, unregister on rest or removal) and pause the world at zero (`<Physics paused={paused || live === 0}>`, or skip `world.step`). It wakes on the frame a body spawns.
- **Colliders from the visual mesh**: build a coarse collider mesh (fewer segments, no decorative detail) for the trimesh, and dispose the temporary geometry once its arrays are taken.
- **Reading bodies whose pose is known**: `translation()` and `rotation()` cross into WASM and allocate on every call. A locked or kinematic body follows a pose the game computed: draw it from that, and set the body only when the pose changed.

## Boot and resources

- **Readbacks at boot**: rendering thumbnails or portraits to a target and reading them back (`readRenderTargetPixels`, `toDataURL`) stalls the pipeline each time. Mount the capture when the screen that shows them opens, at the smallest size that looks right, and keep its instance pools apart from the live scene's.
- **Built on first use, mid-play**: an extruded letter, a texture or a shader made when it first appears is a hitch of several milliseconds. Build the known set at boot, and warm its materials with `compileAsync`.
- **An environment nothing reads**: `scene.environment` lights Standard, Physical, Lambert and Phong materials. In a toon, basic or custom-shader scene, the `PMREMGenerator` and its room are boot passes, shader programs and a texture for nothing; remove them once no material in the scene reads it.
- **The same thing built twice**: a texture cache keyed by more than changes the picture, a layout two components each compute. Key by what it depends on and share it. Texture sizes are the perf-pass skill's [fixes](../../perf-pass/references/fixes.md), _Loading, bytes, memory_.
- **Leaks**: dispose every temporary geometry, material and render target (merges, collider building, `PMREMGenerator`). Index procedural grids: 4 vertices and 6 indices a quad, not 6 vertices.

## HUD and DOM

- **Forced reflow**: read every layout value first (all `offsetWidth`/`offsetHeight` of the visible tags), then write every style. Sizes that rarely change are measured once, in a layout effect or a `ResizeObserver`, and kept. `void el.offsetWidth` to restart a CSS animation forces a layout on every hit: `el.animate(…)` restarts without one (and honours `prefers-reduced-motion` only if you check it).
- **Writes that change nothing**: cache the last value, rounded or formatted, and write only when it differs. Snap damped values to rest below a small threshold, then stop the loop until the next input or resize; stop it while paused too, its clock kept in step so nothing jumps on resume.
- **`backdrop-filter` over live play**: the browser re-blurs the canvas behind it every frame, a GPU cost three's timer doesn't see. A near-opaque fill on HUD that shows during play; blur only over a canvas that is asleep.

## Pixel ratio

- **Uncapped** (`setPixelRatio(devicePixelRatio)` with no ceiling, 3 on many phones): adaptive pixel ratio with three-quality, as the kit-adopt skill wires it. It is the app's setting, not a row in the table: the benchmark pins the same rung on both builds.

## Draws

Draws cost time on both CPU and GPU. Batching, culling cells, far copies and when a split into cells costs more than it saves: the perf-pass skill's [fixes](../../perf-pass/references/fixes.md), _Draws_ and _Triangles_.
