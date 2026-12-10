# Audit: sweeping the hot path

What to search for, area by area, and what each hit means. Loaded by step 1. A hit is a lead: open the file, find whether it runs every frame or every pixel, at which play positions, and what it costs there. Each area's fixes are in [fixes.md](fixes.md) under the same heading.

## The sweep

| Area                  | Search for                                                                                                                                                                                                         | A finding when                                                                                                                                                |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fragment shaders      | `fbm(`, `noise(`, `valueNoise(`, `voronoi(`, `fract(sin(dot(`, `sin(` in `.glsl`, `.frag`, `onBeforeCompile`, `csm_`, TSL `Fn(`                                                                                    | noise or hash loops run per pixel over large areas (ground, road, water, sky, clouds), or detail is computed everywhere then multiplied by a mostly-zero mask |
| Buffer uploads        | `needsUpdate = true` on `instanceMatrix`, `instanceColor`, `BufferAttribute`, `InstancedBufferAttribute`, `DataTexture`                                                                                            | set every frame unconditionally, above all on pools that are often empty (particles, skid marks, debris, blob shadows, signal lights)                         |
| Instances and batches | `new BatchedMesh`, `createBatch`, `sortObjects`, `setVisibleAt`, `computeBoundingSphere`, `computeBoundingBox`, `frustumCulled`                                                                                    | an opaque `BatchedMesh` left sorting (three's default); bounds recomputed in the loop; visibility set every frame whether or not it changed                   |
| The frame loop        | `useFrame`, `requestAnimationFrame`, `setAnimationLoop`, then inside them: `new Vector3`/`Matrix4`/`Quaternion`, `.clone()`, `[...`, `.filter(`, `.map(`, `getObjectByName`, `traverse(`, `updateProjectionMatrix` | allocation, scene-graph search or a repeated spline query every frame; work for actors far off screen; a second world or screen updating while hidden         |
| R3F specifics         | `<Canvas` without `frameloop`, `paused`, drei `<Billboard>`, `<Html>`, `<Text>`, `useFrame(` with a priority, boot or loading components                                                                           | rendering at full rate while paused; many per-item helpers each with its own `useFrame`; one-shot boot hooks still mounted; a new hook at the wrong priority  |
| Shadows               | `shadow-mapSize`, `mapSize`, `shadow.camera`, `castShadow`, the shadow window or fit code                                                                                                                          | a 4096 map, a shadow camera far bigger than the play view, small or ground-hugging casters, allocation in the fit, setup repeated every frame                 |
| Multi-pass rendering  | `layers.enable`, `layers.set`, more than one `render(` per frame, render targets                                                                                                                                   | an object on both the main and an overlay layer, so it is shaded twice and its pools updated twice                                                            |
| Post-processing       | `EffectComposer`, `BloomEffect`, `mipmapBlur`, `levels`, `UnrealBloomPass`                                                                                                                                         | 7–8 bloom levels (two fullscreen passes each); the composer running when nothing on screen blooms                                                             |
| Physics               | `<Physics`, `RigidBody`, `TrimeshCollider`, `world.step`                                                                                                                                                           | stepping every frame with no live dynamic body; trimesh colliders built from the visual mesh                                                                  |
| Boot and resources    | `readRenderTargetPixels`, `readPixels`, `toDataURL`, `compileAsync`, `PMREMGenerator`, `mergeGeometries`, `.dispose(`                                                                                              | synchronous GPU readbacks at boot (thumbnails, portraits); temporary geometry or materials never disposed; non-indexed procedural grids                       |
| HUD and DOM           | `offsetWidth`, `offsetHeight`, `getBoundingClientRect`, `style.`, `setAttribute`, `textContent` inside rAF or `useFrame`                                                                                           | layout read after a style write in the same loop (a forced reflow per item); values rewritten every frame unchanged, or while paused                          |

## Reading a hit

- **Every frame, or every pixel?** A hit in a mount effect costs once; the same line in `useFrame` costs at 120 Hz. A shader line costs per pixel it covers: the ground and the sky cover most of the screen.
- **Which play positions?** A garage loop that runs during the race, a race loop that runs in the garage, an actor 2 km behind the player: the cost is real wherever the code runs, not only where it shows.
- **Which side?** Shaders and fullscreen passes are GPU; loops, sorts and allocation are CPU; `needsUpdate` is the bus (CPU to GPU copy, the whole buffer unless a range is set); readbacks are a stall (the CPU waits on the GPU).
- **What does it touch?** A shader whose material drives a lighting preset or time of day, a loop whose order other hooks rely on, a mesh a test counts: name the contract in the finding, so the fix keeps it.

## Findings

```md
| Rank | Finding                                     | Where                   | Side | Play positions | Fix (fixes.md)            |
| ---- | ------------------------------------------- | ----------------------- | ---- | -------------- | ------------------------- |
| P0   | 7 four-octave fbm per ground pixel          | ground-fragment.glsl:40 | GPU  | all            | Shaders: noise texture    |
| P0   | 4 particle pools uploaded whole every frame | particles.tsx:88        | bus  | all            | Uploads: dirty and ranged |
```
