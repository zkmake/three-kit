/**
 * Runs three's own backend and timestamp pool over a fake `GPUDevice`: r187, the
 * last with `trackTimestamp`, and r188, the first with timers. The timer reads
 * internals, so a hand-written stand-in would go on passing after three changes
 * them. Once the catalog's three is past r188, read `three` in its place here.
 */
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";

import { GpuTimer } from "./gpu-timer.ts";
import type { FrameTimer, PerfRenderer } from "./types.ts";

const NS_PER_MS = 1e6;
/** GPU clocks never read 0 (that's an unwritten query). */
const BASE_MS = 5000;

type Pass = [beginMs: number, endMs: number];
type Writes = { begin: number; querySet: { times: BigUint64Array } };

/** What the pools use of a `GPUDevice`: query sets, two buffers, and a copy between them. */
const fakeDevice = () => ({
  createBuffer: ({ size }: { size: number }) => ({
    bytes: new ArrayBuffer(size),
    destroy() {},
    getMappedRange(offset = 0, length = size) {
      return this.bytes.slice(offset, offset + length);
    },
    async mapAsync() {
      this.mapState = "mapped";
    },
    mapState: "unmapped",
    unmap() {
      this.mapState = "unmapped";
    },
  }),
  createCommandEncoder: () => ({
    copyBufferToBuffer(from: { bytes: ArrayBuffer }, _at: number, to: { bytes: ArrayBuffer }) {
      new Uint8Array(to.bytes).set(new Uint8Array(from.bytes));
    },
    finish() {},
    resolveQuerySet(
      set: { times: BigUint64Array },
      first: number,
      count: number,
      to: { bytes: ArrayBuffer },
    ) {
      new BigUint64Array(to.bytes).set(set.times.subarray(first, first + count));
    },
  }),
  createQuerySet: ({ count }: { count: number }) => ({
    destroy() {},
    times: new BigUint64Array(count),
  }),
  queue: { submit() {} },
});

const write = ({ begin, querySet }: Writes, [from, to]: Pass) => {
  querySet.times[begin] = BigInt((BASE_MS + from) * NS_PER_MS);
  querySet.times[begin + 1] = BigInt((BASE_MS + to) * NS_PER_MS);
};

/** `import()` by variable: `three/src` has no types for these files. */
const load = async (path: string) => ((await import(path)) as { default: any }).default;

const flush = async () => {
  for (let turn = 0; turn < 20; turn += 1) {
    await Promise.resolve();
  }
};

const rendererWith = (parts: Partial<PerfRenderer>) => parts as PerfRenderer;

beforeAll(() => {
  vi.stubGlobal("GPUBufferUsage", { COPY_DST: 8, COPY_SRC: 4, MAP_READ: 1, QUERY_RESOLVE: 512 });
  vi.stubGlobal("GPUMapMode", { READ: 1 });
});

afterAll(() => {
  vi.unstubAllGlobals();
});

describe("three r188 on: the backend's timers", () => {
  const setup = async ({ poolSize = 5 } = {}) => {
    const Backend = await load("three-r188/src/renderers/common/Backend.js");
    const Pool = await load("three-r188/src/renderers/webgpu/utils/WebGPUTimestampQueryPool.js");
    let supported = true;

    class FakeBackend extends Backend {
      get hasTimestamp() {
        return supported;
      }
      createTimestampQueryPool() {
        return new Pool(fakeDevice());
      }
    }

    const backend = new FakeBackend();
    const timer = GpuTimer.create(
      rendererWith({ backend, resolveTimestampsAsync: async () => null }),
      poolSize,
    )!;

    return {
      backend,
      /** Draws passes the way `WebGPUBackend.initTimestampQuery` does. */
      draw(passes: Pass[]) {
        for (const pass of passes) {
          const begin = backend.timestampQueryPool?.allocateQueries() ?? null;

          if (begin !== null) {
            write({ begin, querySet: backend.timestampQueryPool.querySet }, pass);
          }
        }
      },
      /** three's loop does this at the start of each frame. */
      async readBack() {
        backend.resolveTimestamps();
        await flush();
      },
      setSupported(value: boolean) {
        supported = value;
      },
      timer: timer as FrameTimer,
    };
  };

  test("reads busy time: overlap once, idle gaps left out", async () => {
    const { draw, readBack, timer } = await setup();

    timer.begin();
    draw([
      [0.2, 1.6],
      [0, 0.7],
      [4, 6],
    ]);
    timer.end();
    await readBack();

    expect(timer.available).toBe(true);
    expect(timer.getMs()).toBeCloseTo(3.6, 6);
  });

  test("holds each frame to its own passes, and keeps the last over an empty one", async () => {
    const { draw, readBack, timer } = await setup();

    timer.begin();
    draw([[0, 5]]);
    timer.end();
    timer.begin();
    draw([[20, 22]]);
    timer.end();
    await readBack();
    expect(timer.getMs()).toBeCloseTo(2, 6);

    timer.begin();
    timer.end();
    await readBack();
    expect(timer.getMs()).toBeCloseTo(2, 6);
  });

  test("falls back to three's span when the pool can't be tapped", async () => {
    const { backend, draw, readBack, timer } = await setup();
    backend.beginTimer();
    // The pool as r188 made it, minus the member the tap knows it by.
    const pool = backend.timestampQueryPool;
    backend.timestampQueryPool = new Proxy(pool, {
      get: (target, key) => {
        const value = key === "queryTimers" ? undefined : target[key];

        return typeof value === "function" ? value.bind(target) : value;
      },
    });

    timer.begin();
    draw([
      [0, 1],
      [4, 6],
    ]);
    timer.end();
    await readBack();

    expect(timer.getMs()).toBeCloseTo(6, 6);
  });

  test("turns available once the renderer is ready", async () => {
    const { draw, readBack, setSupported, timer } = await setup();
    setSupported(false);

    timer.begin();
    timer.end();
    expect(timer.available).toBe(false);

    setSupported(true);
    timer.begin();
    draw([[0, 1]]);
    timer.end();
    await readBack();
    expect(timer.available).toBe(true);
    expect(timer.getMs()).toBeCloseTo(1, 6);
  });

  test("stops timing while nothing is read back, then goes on", async () => {
    const { backend, draw, readBack, timer } = await setup({ poolSize: 2 });

    for (let frame = 0; frame < 10; frame += 1) {
      timer.begin();
      draw([[frame, frame + 1]]);
      timer.end();
    }

    expect(backend.timestampQueryPool.currentQueryIndex).toBe(4);

    await readBack();
    timer.begin();
    draw([[50, 53]]);
    timer.end();
    await readBack();
    expect(timer.getMs()).toBeCloseTo(3, 6);
  });

  test("dispose ends the open timer and gives the pool back", async () => {
    const { backend, draw, readBack, timer } = await setup();

    timer.begin();
    draw([[0, 1]]);
    const pool = backend.timestampQueryPool;
    expect(Object.hasOwn(pool, "_resolveQueries")).toBe(true);

    timer.dispose();
    expect(pool.timers.size).toBe(0);
    expect(pool._resolveQueries).toBe(Object.getPrototypeOf(pool)._resolveQueries);
    await readBack();
    expect(timer.getMs()).toBe(0);
  });
});

describe("three r187 and older: the timestamp pool", () => {
  test("reads busy time", async () => {
    const Pool = await load("three-r187/src/renderers/webgpu/utils/WebGPUTimestampQueryPool.js");
    const pool = new Pool(fakeDevice(), "render", 16);
    const timer = GpuTimer.create(
      rendererWith({
        backend: { timestampQueryPool: { render: pool }, trackTimestamp: true },
        resolveTimestampsAsync: () => pool.resolveQueriesAsync(),
      }),
      5,
    )!;
    const passes: [string, Pass][] = [
      ["r:1:0:f1", [0.2, 1.6]],
      ["r:2:0:f1", [0, 0.7]],
      ["r:3:0:f1", [4, 6]],
    ];

    timer.begin();
    for (const [uid, pass] of passes) {
      write({ begin: pool.allocateQueriesForContext(uid), querySet: pool.querySet }, pass);
    }
    timer.end();
    await flush();

    expect(timer.getMs()).toBeCloseTo(3.6, 6);
  });
});
