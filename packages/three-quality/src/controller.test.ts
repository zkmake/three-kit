import { describe, expect, test } from "vitest";

import { createQualityController, type QualityController } from "./controller.ts";

const VSYNC = 1000 / 60;

/**
 * Feeds `durationMs` of frames, each as long as `frameFor` says at the current level. Returns the
 * level changes in order, each with the frame time fed until it.
 */
const timeline = (
  controller: QualityController,
  frameFor: (level: number) => number,
  durationMs: number,
) => {
  const changes: { at: number; level: number }[] = [];

  for (let elapsed = 0; elapsed < durationMs;) {
    const frameMs = frameFor(controller.state.level);
    elapsed += frameMs;
    const changed = controller.add(frameMs);

    if (changed !== null) {
      changes.push({ at: elapsed, level: changed });
    }
  }

  return changes;
};

/** The level changes alone. */
const drive = (...args: Parameters<typeof timeline>) =>
  timeline(...args).map((change) => change.level);

/** A fill-rate-bound frame: each level down is cheaper, level 2 makes the refresh. */
const gpuBound = (level: number) => [30, 22, VSYNC, VSYNC][level]!;

describe("createQualityController", () => {
  test("judges nothing while warming up", () => {
    const controller = createQualityController({ levels: 4 });

    expect(drive(controller, () => 40, 1900)).toEqual([]);
    expect(controller.state).toMatchObject({ level: 0, p90Ms: null, phase: "warming" });
  });

  test("holds the best level while frames make the target", () => {
    const controller = createQualityController({ levels: 4 });

    expect(drive(controller, () => VSYNC, 20_000)).toEqual([]);
    expect(controller.state.phase).toBe("steady");
    expect(controller.state.p90Ms).toBeCloseTo(VSYNC);
  });

  test("steps down until frames make the target", () => {
    const controller = createQualityController({ levels: 4 });

    // Warmup, then a window and a settle per step: two steps take 2 + 1 + 1.5 + 1.5 s.
    expect(drive(controller, gpuBound, 6500)).toEqual([1, 2]);
    expect(controller.state).toMatchObject({ level: 2, phase: "steady" });
  });

  test("tries a level up after time on target, goes back if it's slow, and waits longer", () => {
    const controller = createQualityController({ levels: 4 });
    const [, settled, up, back, upAgain, backAgain] = timeline(controller, gpuBound, 30_000);

    expect([settled, up, back, upAgain, backAgain].map((change) => change?.level)).toEqual([
      2, 1, 2, 1, 2,
    ]);
    // A settle, then five on-target windows; after the failed try, ten. A window ends on the frame
    // that fills it, so each runs a little over.
    expect(up!.at - settled!.at).toBeGreaterThanOrEqual(5500);
    expect(up!.at - settled!.at).toBeLessThan(5700);
    expect(upAgain!.at - back!.at).toBeGreaterThanOrEqual(10_500);
    expect(upAgain!.at - back!.at).toBeLessThan(10_800);
  });

  test("keeps a level up that holds the target", () => {
    const controller = createQualityController({ levels: 4 });
    let fast = false;
    drive(controller, gpuBound, 6500);
    // The scene got lighter: every level makes the refresh now.
    fast = true;

    expect(drive(controller, (level) => (fast ? VSYNC : gpuBound(level)), 15_000)).toEqual([1, 0]);
    expect(controller.state.level).toBe(0);
  });

  test("undoes a step down that didn't speed frames up, and stops lowering", () => {
    const controller = createQualityController({ levels: 4 });

    // CPU-bound: 30 ms whatever the pixel ratio.
    expect(drive(controller, () => 30, 5000)).toEqual([1, 0]);
    expect(controller.state).toMatchObject({ level: 0, phase: "cpu-bound" });
    expect(drive(controller, () => 30, 14_000)).toEqual([]);
  });

  test("doesn't keep a step that only slips under the slow line", () => {
    const controller = createQualityController({ levels: 4 });

    // Just over 20 ms, then just under: noise, not a gain, and not on target.
    expect(drive(controller, (level) => (level === 0 ? 20.5 : 19.5), 5000)).toEqual([1, 0]);
    expect(controller.state.phase).toBe("cpu-bound");
  });

  test("retries a cpu-bound verdict after a while, then waits twice as long", () => {
    const controller = createQualityController({ levels: 4 });
    const changes = timeline(controller, () => 30, 70_000);
    const verdicts = changes.filter((change) => change.level === 0).map((change) => change.at);

    // The verdict, a retry after 15 s of slow windows, then one after 30 (each plus its check).
    expect(changes.map((change) => change.level)).toEqual([1, 0, 1, 0, 1, 0]);
    expect(verdicts[1]! - verdicts[0]!).toBeGreaterThan(15_000);
    expect(verdicts[1]! - verdicts[0]!).toBeLessThan(17_500);
    expect(verdicts[2]! - verdicts[1]!).toBeGreaterThan(30_000);
    expect(verdicts[2]! - verdicts[1]!).toBeLessThan(33_500);
  });

  test("a retry that pays lowers past the old verdict", () => {
    const controller = createQualityController({ levels: 4 });
    let compiling = true;
    // A window of shader compiles fakes the verdict…
    drive(controller, () => 30, 5000);
    expect(controller.state.phase).toBe("cpu-bound");
    compiling = false;

    // …and the retry finds the pixels were the cost after all.
    expect(drive(controller, (level) => (compiling ? 30 : gpuBound(level)), 20_000)).toEqual([
      1, 2,
    ]);
  });

  test("adapts on a device whose every frame is longer than gapMs", () => {
    const controller = createQualityController({ levels: 3 });

    const changes = timeline(controller, (level) => [560, 300, 150][level]!, 20_000);

    expect(changes.map((change) => change.level)).toEqual([1, 2]);
    expect(controller.state.level).toBe(2);
    expect(controller.state.phase).not.toBe("cpu-bound");
  });

  test("judges a step on minFrames, so two slow frames after it can't fake cpu-bound", () => {
    const controller = createQualityController({ levels: 2 });
    let frameAfterStep = 0;

    // A step that pays, once the frames just after it are through. A 1 s window would only see those.
    timeline(controller, (level) => (level === 0 ? 560 : frameAfterStep++ < 3 ? 600 : 200), 12_000);

    expect(controller.state.level).toBe(1);
    expect(controller.state.phase).not.toBe("cpu-bound");
  });

  test("still treats one long frame on a slow device as a gap", () => {
    const controller = createQualityController({ levels: 2, warmupMs: 0 });

    for (let i = 0; i < 3; i += 1) {
      controller.add(300);
    }

    // A hidden tab: the window with its three frames starts over, so two more don't reach minFrames.
    controller.add(5000);
    controller.add(300);
    controller.add(300);
    expect(controller.state.p90Ms).toBeNull();
  });

  test("ignores one hitch in a window, and starts over after a gap", () => {
    const controller = createQualityController({ levels: 4 });
    drive(controller, () => VSYNC, 3000);

    let frame = 0;
    // A 120 ms shader compile in every second of frames.
    expect(drive(controller, () => (++frame % 60 === 0 ? 120 : VSYNC), 5000)).toEqual([]);
    // A hidden tab: one 2 s frame, never judged.
    expect(controller.add(2000)).toBeNull();
    expect(controller.state.level).toBe(0);
  });

  test("a pinned level holds whatever the frames, until unpinned", () => {
    const controller = createQualityController({ levels: 4 });

    expect(controller.pin(3)).toBe(3);
    expect(drive(controller, () => VSYNC, 20_000)).toEqual([]);
    expect(controller.state).toMatchObject({ level: 3, phase: "pinned" });

    controller.pin(0);
    expect(drive(controller, () => 30, 5000)).toEqual([]);

    controller.pin(null);
    expect(controller.state.phase).toBe("steady");
    expect(drive(controller, gpuBound, 4000)).toEqual([1, 2]);
  });

  test("starts at a given level and clamps to the ladder", () => {
    expect(createQualityController({ level: 2, levels: 4 }).state.level).toBe(2);
    expect(createQualityController({ level: 9, levels: 4 }).state.level).toBe(3);

    const controller = createQualityController({ level: 3, levels: 4 });
    controller.reset(2, 5);
    expect(controller.state).toMatchObject({ level: 1, levels: 2 });
  });

  test("never lowers past the last level", () => {
    const controller = createQualityController({ levels: 2 });

    expect(drive(controller, (level) => [40, 30][level]!, 10_000)).toEqual([1]);
    expect(controller.state).toMatchObject({ level: 1, phase: "steady" });
  });

  test("holds a different frame rate", () => {
    const controller = createQualityController({ levels: 3, targetFps: 30 });

    expect(drive(controller, () => 30, 10_000)).toEqual([]);
    expect(controller.state.targetFps).toBe(30);
  });
});
