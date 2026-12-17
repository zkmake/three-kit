import {
  BatchedMesh,
  Bone,
  BoxGeometry,
  DataTexture,
  DynamicDrawUsage,
  InstancedMesh,
  Mesh,
  MeshBasicMaterial,
  type Object3D,
  PerspectiveCamera,
  Scene,
  Skeleton,
  SkinnedMesh,
  type Texture,
} from "three";
import { afterEach, describe, expect, test, vi } from "vitest";

import { beginBusTraffic, recordBusTraffic, type TrafficRenderer } from "./bus-traffic.ts";
import { installAuditHelpers } from "./console-helpers.ts";

const ARRAY_BUFFER = 0x8892;
const UNIFORM_BUFFER = 0x8a11;
const TEXTURE_2D = 0x0de1;
const FRAMEBUFFER = 0x8d40;
const RGBA = 0x1908;
const RED_INTEGER = 0x8d94;
const UNSIGNED_BYTE = 0x1401;
const UNSIGNED_INT = 0x1405;
const FLOAT = 0x1406;
const HALF_FLOAT = 0x140b;
const UNSIGNED_SHORT_5_6_5 = 0x8363;
const STATIC_DRAW = 0x88e4;

/** A WebGL2 context's upload calls: on the prototype, as a browser's are. */
class FakeGL {
  calls = 0;

  bufferData(..._args: unknown[]) {
    this.calls += 1;
  }
  bufferSubData(..._args: unknown[]) {
    this.calls += 1;
  }
  texImage2D(..._args: unknown[]) {
    this.calls += 1;
  }
  texSubImage2D(..._args: unknown[]) {
    this.calls += 1;
  }
  texSubImage3D(..._args: unknown[]) {
    this.calls += 1;
  }
  compressedTexSubImage2D(..._args: unknown[]) {
    this.calls += 1;
  }
  bindFramebuffer(..._args: unknown[]) {
    this.calls += 1;
  }
}

const camera = new PerspectiveCamera();

/** A renderer whose every `render()` sends what `draw` does. */
const fakeRenderer = (draw: (gl: FakeGL) => void = () => {}) => {
  const gl = new FakeGL();
  const renderer: TrafficRenderer = {
    render: () => draw(gl),
    getContext: () => gl,
  };

  return { gl, renderer };
};

const total = (uploads: number, bytes: number) => ({
  uploads,
  kb: Math.round((bytes / 1024) * 100) / 100,
});

const named = <Named extends Object3D>(object: Named, name: string) => {
  object.name = name;

  return object;
};

describe("bus traffic", () => {
  test("counts buffer uploads by the range sent, not the whole array", () => {
    const { gl, renderer } = fakeRenderer();
    const recording = beginBusTraffic(renderer);
    const array = new Float32Array(1024);

    gl.bufferSubData(ARRAY_BUFFER, 0, array); // all 4096 bytes
    gl.bufferSubData(ARRAY_BUFFER, 1024, array, 256, 256); // a three update range: 1024
    gl.bufferSubData(ARRAY_BUFFER, 0, array, 512); // from there to the end: 2048
    gl.bufferSubData(ARRAY_BUFFER, 0, array, 512, 0); // WebGL reads 0 as the rest: 2048
    gl.bufferData(ARRAY_BUFFER, new Uint16Array(512), STATIC_DRAW); // 1024
    gl.bufferData(ARRAY_BUFFER, new ArrayBuffer(1024), STATIC_DRAW); // 1024
    gl.bufferData(ARRAY_BUFFER, 4096, STATIC_DRAW); // only allocates

    const traffic = recording.end();

    expect(traffic.buffers).toEqual({ uploads: 6, kb: 11 });
    expect(traffic).toMatchObject({ frames: 1, uploads: 6, kb: 11 });
    expect(gl.calls).toBe(7);
  });

  test("counts texture bytes by texel, float and integer data apart", () => {
    const { gl, renderer } = fakeRenderer();
    const recording = beginBusTraffic(renderer);
    const data = new Float32Array(32 * 32 * 4);
    const image = { width: 64, height: 32 };
    const video = { videoWidth: 32, videoHeight: 32, width: 0, height: 0 };

    gl.texSubImage2D(TEXTURE_2D, 0, 0, 0, 32, 32, RGBA, FLOAT, data); // 16 KB
    gl.texSubImage2D(TEXTURE_2D, 0, 0, 4, 32, 1, RGBA, HALF_FLOAT, data); // one row: 0.25 KB
    gl.texSubImage2D(TEXTURE_2D, 0, 0, 0, 32, 32, RED_INTEGER, UNSIGNED_INT, new Uint32Array(1024)); // 4 KB
    gl.texSubImage2D(TEXTURE_2D, 0, 0, 0, RGBA, UNSIGNED_BYTE, image); // 8 KB
    gl.texImage2D(TEXTURE_2D, 0, RGBA, RGBA, UNSIGNED_BYTE, video); // 4 KB
    gl.texImage2D(
      TEXTURE_2D,
      0,
      RGBA,
      32,
      32,
      0,
      RGBA,
      UNSIGNED_SHORT_5_6_5,
      new Uint16Array(1024),
    ); // 2 KB
    gl.texSubImage3D(TEXTURE_2D, 0, 0, 0, 0, 16, 16, 4, RGBA, UNSIGNED_BYTE, new Uint8Array(4096)); // 4 KB
    gl.compressedTexSubImage2D(TEXTURE_2D, 0, 0, 0, 32, 32, 0x93b0, new Uint8Array(1024)); // 1 KB
    gl.texImage2D(TEXTURE_2D, 0, RGBA, 32, 32, 0, RGBA, UNSIGNED_BYTE, null); // only allocates
    gl.texSubImage2D(TEXTURE_2D, 0, 0, 0, 32, 32, RGBA, UNSIGNED_BYTE, 0); // from a GPU buffer

    expect(recording.end()).toMatchObject({
      floatTextures: { uploads: 2, kb: 16.25 },
      integerTextures: { uploads: 1, kb: 4 },
      otherTextures: { uploads: 5, kb: 19 },
      buffers: { uploads: 0, kb: 0 },
      uploads: 8,
      kb: 39.25,
    });
  });

  test("averages over the frames marked, and says in how many each was sent", () => {
    const every = new Float32Array(256);
    const once = new Float32Array(1024);
    const { gl, renderer } = fakeRenderer(() => {
      gl.bindFramebuffer(FRAMEBUFFER, {});
      gl.bindFramebuffer(FRAMEBUFFER, null);
      gl.bufferSubData(ARRAY_BUFFER, 0, every);
    });
    const geometry = new BoxGeometry();
    const mesh = named(new Mesh(geometry, new MeshBasicMaterial()), "flag");

    (geometry.attributes.position as { array: unknown }).array = every;
    (geometry.attributes.normal as { array: unknown }).array = once;

    const scene = new Scene().add(mesh);
    const recording = beginBusTraffic(renderer);

    gl.bufferData(ARRAY_BUFFER, once, STATIC_DRAW);

    for (let frame = 0; frame < 4; frame += 1) {
      renderer.render(scene, camera);
      recording.frame();
    }

    expect(recording.end()).toEqual({
      frames: 4,
      uploads: 1.25,
      kb: 2,
      buffers: { uploads: 1.25, kb: 2 },
      floatTextures: { uploads: 0, kb: 0 },
      integerTextures: { uploads: 0, kb: 0 },
      otherTextures: { uploads: 0, kb: 0 },
      framebufferBinds: 2,
      rows: [
        { name: "flag", data: "position", kind: "buffer", uploads: 1, kb: 1, frames: 4 },
        { name: "flag", data: "normal", kind: "buffer", uploads: 0.25, kb: 1, frames: 1 },
      ],
    });
  });

  test("names what batches, instances, skeletons and textures send", () => {
    const material = new MeshBasicMaterial({ name: "paint" });
    const batch = named(new BatchedMesh(16, 100, 100, material), "trees");
    const instanced = named(new InstancedMesh(new BoxGeometry(), material, 8), "bullets");
    const skinned = named(new SkinnedMesh(new BoxGeometry(), material), "dragon");
    const label = new DataTexture(new Uint8Array(64 * 64 * 4), 64, 64);
    const { _matricesTexture: matrices, _indirectTexture: indirect } = batch as unknown as Record<
      string,
      DataTexture
    >;

    instanced.instanceMatrix.setUsage(DynamicDrawUsage);
    skinned.bind(new Skeleton([new Bone()]));
    skinned.skeleton.computeBoneTexture();
    label.name = "scoreboard";
    material.map = label as Texture;

    const bones = skinned.skeleton.boneTexture!;
    const send = (gl: FakeGL, texture: DataTexture, format: number, type: number) => {
      const { width, height, data } = texture.image;

      gl.texSubImage2D(TEXTURE_2D, 0, 0, 0, width, height, format, type, data);
    };
    const { renderer } = fakeRenderer((gl) => {
      send(gl, matrices!, RGBA, FLOAT);
      send(gl, indirect!, RED_INTEGER, UNSIGNED_INT);
      send(gl, bones, RGBA, FLOAT);
      send(gl, label, RGBA, UNSIGNED_BYTE);
      gl.bufferSubData(ARRAY_BUFFER, 0, instanced.instanceMatrix.array);
      gl.bufferSubData(UNIFORM_BUFFER, 0, new Float32Array(4));
      gl.bufferSubData(UNIFORM_BUFFER, 16, new Float32Array(4));
      gl.bufferSubData(ARRAY_BUFFER, 0, new Float32Array(1));
    });
    const recording = beginBusTraffic(renderer);

    renderer.render(new Scene().add(batch, instanced, skinned), camera);

    const { rows } = recording.end();

    expect(rows.map(({ name, data, kind }) => [name, data, kind])).toEqual([
      ["scoreboard", "in paint", "texture"],
      ["trees", "matrices", "float texture"],
      ["bullets", "matrices", "buffer"],
      ["dragon", "bones", "float texture"],
      ["trees", "draw list", "integer texture"],
      ["", "uniforms", "buffer"],
      ["(unknown)", "", "buffer"],
    ]);
    expect(rows[2]).toMatchObject(total(1, 8 * 16 * 4));
    expect(rows[5]).toMatchObject({ uploads: 2 });
    expect(rows[1]!.object).toBe(batch);
    expect(rows[0]!.object).toBe(label);
    expect(Object.keys(rows[0]!)).not.toContain("object");
  });

  test("an array several objects share names the first, and how many more", () => {
    const geometry = new BoxGeometry();
    const material = new MeshBasicMaterial();
    const scene = new Scene().add(
      named(new Mesh(geometry, material), "a"),
      named(new Mesh(geometry, material), "b"),
      named(new Mesh(geometry, material), "c"),
    );
    const { renderer } = fakeRenderer((gl) =>
      gl.bufferSubData(ARRAY_BUFFER, 0, geometry.attributes.position!.array),
    );
    const recording = beginBusTraffic(renderer);

    renderer.render(scene, camera);

    expect(recording.end().rows).toMatchObject([{ name: "a +2", data: "position" }]);
  });

  test("restores the context and the renderer", () => {
    const { gl, renderer } = fakeRenderer();
    const { render } = renderer;
    const recording = beginBusTraffic(renderer);

    expect(Object.hasOwn(gl, "bufferSubData")).toBe(true);
    recording.end();

    expect(Object.keys(gl)).toEqual(["calls"]);
    expect(gl.bufferSubData).toBe(FakeGL.prototype.bufferSubData);
    expect(renderer.render).toBe(render);
  });

  test("refuses a renderer with no context or device yet", () => {
    expect(() => beginBusTraffic({ render: () => {} })).toThrow(/WebGLRenderer/);
    expect(() => beginBusTraffic({ render: () => {}, backend: { device: null } })).toThrow(/init/);
  });
});

describe("recordBusTraffic", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test("with render, records that many calls without waiting for a frame", async () => {
    const { renderer } = fakeRenderer((gl) => gl.bufferSubData(0, 0, new Float32Array(256)));
    const render = vi.fn(() => renderer.render(new Scene(), camera));

    expect(await recordBusTraffic(renderer, { render, frames: 5 })).toMatchObject({
      frames: 5,
      buffers: { uploads: 1, kb: 1 },
    });
    expect(render).toHaveBeenCalledTimes(5);
  });

  test("records animation frames, 60 unless told", async () => {
    const { gl, renderer } = fakeRenderer();
    const loop = () => gl.bufferSubData(ARRAY_BUFFER, 0, new Float32Array(256));

    vi.stubGlobal("cancelAnimationFrame", () => {});
    vi.stubGlobal("requestAnimationFrame", (callback: () => void) => {
      setTimeout(() => {
        loop();
        callback();
      }, 0);

      return 1;
    });

    expect(await recordBusTraffic(renderer)).toMatchObject({ frames: 60, kb: 1, uploads: 1 });
    expect(await recordBusTraffic(renderer, { frames: 2 })).toMatchObject({ frames: 2, kb: 1 });
  });

  test("fails when frames stop coming, and restores the context", async () => {
    const { gl, renderer } = fakeRenderer();
    let left = 3;

    vi.stubGlobal("document", { hidden: true });
    vi.stubGlobal("cancelAnimationFrame", () => {});
    vi.stubGlobal("requestAnimationFrame", (callback: () => void) => {
      left -= 1;

      if (left >= 0) {
        setTimeout(callback, 0);
      }

      return 1;
    });

    await expect(recordBusTraffic(renderer, { timeout: 20 })).rejects.toThrow(
      /recordBusTraffic got no animation frame.*document\.hidden.*\{ render \}/,
    );
    expect(Object.keys(gl)).toEqual(["calls"]);
  });

  test("restores the context when render throws", async () => {
    const { gl, renderer } = fakeRenderer();
    const render = () => Promise.reject(new Error("lost"));

    await expect(recordBusTraffic(renderer, { render })).rejects.toThrow("lost");
    expect(Object.keys(gl)).toEqual(["calls"]);
  });
});

describe("bus traffic on WebGPU", () => {
  class FakeQueue {
    writeBuffer(..._args: unknown[]) {}
    writeTexture(..._args: unknown[]) {}
    copyExternalImageToTexture(..._args: unknown[]) {}
  }

  class FakeDevice {
    queue = new FakeQueue();

    createCommandEncoder() {
      return { beginRenderPass: () => ({ end: () => {} }) };
    }
  }

  test("counts what the queue writes, and the render passes", () => {
    const device = new FakeDevice();
    const { queue } = device;
    const renderer: TrafficRenderer = { render: () => {}, backend: { device } };
    const recording = beginBusTraffic(renderer);
    const array = new Float32Array(1024);

    queue.writeBuffer({ label: "wind", usage: 0x20 }, 0, array, 0); // 4 KB
    queue.writeBuffer({ label: "", usage: 0x20 }, 1024, array, 256, 256); // 1 KB, in elements
    queue.writeBuffer({ label: "", usage: 0x20 }, 0, array, 0, 0); // nothing
    queue.writeBuffer({ label: "object", usage: 0x48 }, 0, new ArrayBuffer(2048), 1024); // 1 KB
    queue.writeTexture(
      { texture: { format: "rgba32float", label: "" } },
      array,
      { bytesPerRow: 256 },
      { width: 16, height: 16 },
    ); // 4 KB
    queue.writeTexture(
      { texture: { format: "r32uint", label: "" } },
      new Uint32Array(256),
      { bytesPerRow: 64 },
      [16, 16],
    ); // 1 KB
    queue.writeTexture(
      { texture: { format: "bc7-rgba-unorm", label: "" } },
      new Uint8Array(1024),
      { bytesPerRow: 128, rowsPerImage: 8 },
      { width: 32, height: 32 },
    ); // 1 KB
    queue.copyExternalImageToTexture(
      { source: { width: 32, height: 32 } },
      { texture: { format: "rgba8unorm-srgb", label: "poster" } },
      { width: 32, height: 32, depthOrArrayLayers: 1 },
    ); // 4 KB

    const encoder = device.createCommandEncoder();

    encoder.beginRenderPass();
    encoder.beginRenderPass();

    const traffic = recording.end();

    encoder.beginRenderPass();

    expect(traffic).toMatchObject({
      buffers: { uploads: 4, kb: 6 },
      floatTextures: { uploads: 1, kb: 4 },
      integerTextures: { uploads: 1, kb: 1 },
      otherTextures: { uploads: 2, kb: 5 },
      framebufferBinds: 2,
    });
    expect(traffic.rows.map(({ name, data }) => name || data)).toContain("poster");
    expect(traffic.rows.map(({ name, data }) => name || data)).toContain("uniforms");
    expect(Object.keys(queue)).toEqual([]);
    expect(Object.keys(device)).toEqual(["queue"]);
  });

  test("on its WebGL2 backend, counts the context it fell back to", () => {
    const gl = new FakeGL();
    const recording = beginBusTraffic({ render: () => {}, backend: { gl } });

    gl.bufferSubData(ARRAY_BUFFER, 0, new Float32Array(256));
    expect(recording.end().buffers).toEqual({ uploads: 1, kb: 1 });
  });
});

describe("traffic()", () => {
  const scope = globalThis as Record<string, unknown>;

  test("records, prints and returns it, and needs a renderer", async () => {
    const { renderer } = fakeRenderer((gl) => {
      for (let index = 0; index < 14; index += 1) {
        gl.texSubImage2D(TEXTURE_2D, 0, 0, 0, 16, 16, RGBA, UNSIGNED_BYTE, { index });
      }
    });
    const group = vi.spyOn(console, "group").mockImplementation(() => {});
    const table = vi.spyOn(console, "table").mockImplementation(() => {});

    vi.spyOn(console, "groupEnd").mockImplementation(() => {});

    let uninstall = installAuditHelpers(new Scene(), { renderer: renderer as never });
    const traffic = scope.traffic as (options: object) => Promise<unknown>;

    expect(
      await traffic({ frames: 1, render: () => renderer.render(new Scene(), camera) }),
    ).toMatchObject({ otherTextures: { uploads: 14, kb: 14 } });
    expect(group).toHaveBeenCalledWith(expect.stringContaining("14 KB in 14 uploads"));
    expect(table).toHaveBeenCalled();
    uninstall();

    uninstall = installAuditHelpers(new Scene());
    expect(scope.traffic as () => void).toThrow(/renderer/);
    uninstall();
    expect(scope.traffic).toBeUndefined();
    vi.restoreAllMocks();
  });
});
