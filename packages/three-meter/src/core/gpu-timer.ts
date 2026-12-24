/**
 * Real GPU frame timing.
 *
 * WebGPURenderer, three r188 on: `backend-timer.ts`.
 *
 * WebGPU, r187 and older: Three's `trackTimestamp` + `resolveTimestampsAsync` (ms, a frame or
 * two late), read as busy time through `gpu-busy.ts` since three's own number
 * sums overlapping passes. Never calls `getExtension`: that is what remounted
 * the canvas.
 *
 * WebGL2 fallback (Safari without WebGPU, or a forced GL backend):
 * `EXT_disjoint_timer_query_webgl2`, same pool-of-queries pattern as the
 * platform-typing monitor.
 */
import { BackendTimer } from "./backend-timer.ts";
import { type PoolTap, tapTimestampPool } from "./gpu-busy.ts";
import type { FrameTimer, PerfRenderer } from "./types.ts";

type DisjointTimerQueryExt = {
  readonly GPU_DISJOINT_EXT: number;
  readonly TIME_ELAPSED_EXT: number;
};

class GpuTimer implements FrameTimer {
  readonly available = true;
  private lastMs = 0;
  private readonly webgpu: PerfRenderer | null;
  private webgpuInFlight = false;
  private tappedPool: unknown = null;
  private tap: PoolTap | null = null;
  private readonly gl: WebGL2RenderingContext | null;
  private readonly ext: DisjointTimerQueryExt | null;
  private readonly free: WebGLQuery[] = [];
  private readonly pending: WebGLQuery[] = [];
  private active: WebGLQuery | null = null;

  private constructor(
    webgpu: PerfRenderer | null,
    gl: WebGL2RenderingContext | null,
    ext: DisjointTimerQueryExt | null,
    poolSize: number,
  ) {
    this.webgpu = webgpu;
    this.gl = gl;
    this.ext = ext;

    if (!gl) {
      return;
    }

    for (let index = 0; index < poolSize; index += 1) {
      const query = gl.createQuery();

      if (query) {
        this.free.push(query);
      }
    }
  }

  static create(renderer: PerfRenderer, poolSize: number): FrameTimer | null {
    const backendTimer = BackendTimer.create(renderer, poolSize);

    if (backendTimer) {
      return backendTimer;
    }

    const backend = renderer.backend as { trackTimestamp?: boolean } | undefined;

    if (backend?.trackTimestamp && renderer.resolveTimestampsAsync) {
      return new GpuTimer(renderer, null, null, poolSize);
    }

    const context = renderer.getContext?.();

    if (!(context instanceof WebGL2RenderingContext)) {
      return null;
    }

    const ext = context.getExtension(
      "EXT_disjoint_timer_query_webgl2",
    ) as DisjointTimerQueryExt | null;

    return ext ? new GpuTimer(null, context, ext, poolSize) : null;
  }

  begin() {
    if (this.webgpu || !this.gl || !this.ext) {
      return;
    }

    const query = this.free.pop();

    if (!query) {
      this.active = null;

      return;
    }

    this.active = query;
    this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, query);
  }

  end() {
    if (this.webgpu) {
      this.pollWebgpu();

      return;
    }

    if (this.gl && this.ext && this.active) {
      this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);
      this.pending.push(this.active);
      this.active = null;
    }

    this.pollWebgl();
  }

  getMs() {
    return this.lastMs;
  }

  dispose() {
    if (this.gl && this.ext && this.active) {
      this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);
      this.active = null;
    }

    if (this.gl) {
      for (const query of this.free) {
        this.gl.deleteQuery(query);
      }

      for (const query of this.pending) {
        this.gl.deleteQuery(query);
      }
    }

    this.free.length = 0;
    this.pending.length = 0;
    this.tap?.detach();
    this.tap = null;
    this.tappedPool = null;
  }

  private pollWebgpu() {
    const resolve = this.webgpu?.resolveTimestampsAsync;

    if (!resolve || this.webgpuInFlight) {
      return;
    }

    this.tapPool();
    this.webgpuInFlight = true;

    void resolve
      .call(this.webgpu, "render")
      .then((ms) => {
        if (this.tap) {
          // No new frame resolved (three handed back its last value): keep ours.
          this.lastMs = this.tap.take() ?? this.lastMs;
        } else if (typeof ms === "number" && Number.isFinite(ms)) {
          this.lastMs = ms;
        }

        this.webgpuInFlight = false;
      })
      .catch(() => {
        this.webgpuInFlight = false;
      });
  }

  /** three makes the render pool on the first timed frame, and anew after a reset. */
  private tapPool() {
    const backend = this.webgpu?.backend as
      | { timestampQueryPool?: { render?: unknown } }
      | undefined;
    const pool = backend?.timestampQueryPool?.render;

    if (!pool || pool === this.tappedPool) {
      return;
    }

    this.tap?.detach();
    this.tappedPool = pool;
    this.tap = tapTimestampPool(pool);
  }

  private pollWebgl() {
    if (!this.gl || !this.ext) {
      return;
    }

    const disjoint = this.gl.getParameter(this.ext.GPU_DISJOINT_EXT) as boolean;

    if (disjoint) {
      while (this.pending.length > 0) {
        this.free.push(this.pending.shift()!);
      }

      return;
    }

    while (this.pending.length > 0) {
      const query = this.pending[0]!;
      const ready = this.gl.getQueryParameter(query, this.gl.QUERY_RESULT_AVAILABLE) as boolean;

      if (!ready) {
        break;
      }

      this.pending.shift();
      const ns = this.gl.getQueryParameter(query, this.gl.QUERY_RESULT) as number;
      this.lastMs = ns / 1e6;
      this.free.push(query);
    }
  }
}

export { GpuTimer };
