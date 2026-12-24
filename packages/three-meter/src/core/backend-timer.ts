/**
 * GPU frame timing on `WebGPURenderer` from three r188 on, WebGPU backend and
 * WebGL2 fallback alike. r188 dropped `trackTimestamp` and
 * `resolveTimestampsAsync` for `GPUTimer`, a thin wrapper over the backend's
 * `beginTimer` / `endTimer`. This calls those two directly: importing the class
 * would tie the core to `three/webgpu`.
 *
 * three reads the timers back itself, once a frame. Its result runs from the
 * first pass's start to the last one's end, idle gaps included, so on WebGPU
 * the passes are read through `gpu-busy.ts` and three's span is the fallback.
 */
import { tapTimerPool, type TimerPoolTap } from "./gpu-busy.ts";
import type { FrameTimer, PerfRenderer } from "./types.ts";

type TimerBackend = {
  beginTimer: () => object | null;
  endTimer: (timer: object | null) => Promise<{ delta: number } | null>;
  hasTimestamp?: boolean;
  timestampQueryPool?: unknown;
};

const timerBackend = (renderer: PerfRenderer): TimerBackend | null => {
  const backend = renderer.backend as Partial<TimerBackend> | null | undefined;

  return typeof backend?.beginTimer === "function" && typeof backend.endTimer === "function"
    ? (backend as TimerBackend)
    : null;
};

class BackendTimer implements FrameTimer {
  private lastMs = 0;
  private readonly renderer: PerfRenderer;
  private readonly maxPending: number;
  private pending = 0;
  private active: { backend: TimerBackend; timer: object } | null = null;
  private tappedPool: unknown = null;
  private tap: TimerPoolTap | null = null;
  private disposed = false;

  private constructor(renderer: PerfRenderer, maxPending: number) {
    this.renderer = renderer;
    this.maxPending = maxPending;
  }

  static create(renderer: PerfRenderer, maxPending: number): BackendTimer | null {
    return timerBackend(renderer) ? new BackendTimer(renderer, maxPending) : null;
  }

  /** Read live: false until `renderer.init()`, which can also swap the backend for WebGL2. */
  get available() {
    return timerBackend(this.renderer)?.hasTimestamp === true;
  }

  begin() {
    // Nothing is read back while three's own loop is stopped: don't pile up queries for it.
    if (this.active || this.pending >= this.maxPending) {
      return;
    }

    const backend = timerBackend(this.renderer);

    if (backend?.hasTimestamp !== true) {
      return;
    }

    const timer = backend.beginTimer();

    if (!timer) {
      return;
    }

    this.active = { backend, timer };
    this.tapPool(backend.timestampQueryPool);
    this.tap?.watch(timer);
  }

  end() {
    if (!this.active) {
      return;
    }

    const { backend, timer } = this.active;
    const { tap } = this;
    this.active = null;
    this.pending += 1;

    void backend
      .endTimer(timer)
      .then((result) => {
        const ms = tap?.take(timer) ?? result?.delta;

        // Zero is a frame that drew nothing, `null` a lost readback: keep the last reading.
        if (!this.disposed && result && ms) {
          this.lastMs = ms;
        }
      })
      .catch(() => {})
      .finally(() => {
        this.pending -= 1;
      });
  }

  getMs() {
    return this.lastMs;
  }

  dispose() {
    // An open timer would keep every later pass timed.
    this.end();
    this.disposed = true;
    this.tap?.detach();
    this.tap = null;
    this.tappedPool = null;
  }

  /** three makes the pool with its first timer. */
  private tapPool(pool: unknown) {
    if (!pool || pool === this.tappedPool) {
      return;
    }

    this.tap?.detach();
    this.tappedPool = pool;
    this.tap = tapTimerPool(pool);
  }
}

export { BackendTimer };
