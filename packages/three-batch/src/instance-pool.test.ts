import { BoxGeometry, type InstancedMesh, Matrix4, MeshBasicMaterial, SphereGeometry } from "three";
import { WebGLAttributes } from "three/src/renderers/webgl/WebGLAttributes.js";
import { describe, expect, test } from "vitest";

import { InstancePool, type InstancePoolOptions } from "./instance-pool.ts";

const x = (value: number) => new Matrix4().makeTranslation(value, 0, 0);

const onePart = (options: InstancePoolOptions = {}) =>
  new InstancePool([{ geometry: new BoxGeometry(), material: new MeshBasicMaterial() }], options);

const fill = (pool: InstancePool, xs: number[]) => {
  pool.begin();

  for (const value of xs) {
    pool.push(x(value));
  }

  pool.end();

  return pool.group.children[0] as InstancedMesh;
};

/** three's own attribute uploads over a buffer that only remembers: what the GPU would hold. */
const fakeGpu = () => {
  const uploads: number[] = [];
  let bound: { data: Float32Array };
  const attributes = new WebGLAttributes({
    FLOAT: 5126,
    createBuffer: () => ({ data: new Float32Array() }),
    bindBuffer: (_type: number, buffer: typeof bound) => (bound = buffer),
    bufferData: (_type: number, array: Float32Array) => {
      bound.data = array.slice();
      uploads.push(array.length);
    },
    bufferSubData: (_type: number, byte: number, array: Float32Array, start = 0, count = 0) => {
      const part = count ? array.subarray(start, start + count) : array;

      bound.data.set(part, byte / 4);
      uploads.push(part.length);
    },
  } as unknown as WebGLRenderingContext);

  return {
    /** Floats sent, one entry per upload. */
    uploads,
    /** Draw a frame: the copies' x as the GPU has them. */
    draw: (mesh: InstancedMesh) => {
      if (!mesh.visible) {
        return [];
      }

      attributes.update(mesh.instanceMatrix, 34962);

      const { data } = attributes.get(mesh.instanceMatrix)!.buffer as unknown as typeof bound;

      return Array.from({ length: mesh.count }, (_, i) => data[i * 16 + 12]);
    },
  };
};

describe("InstancePool", () => {
  test("draws exactly the copies pushed each frame, every part together", () => {
    const pool = new InstancePool(
      [
        { geometry: new BoxGeometry(), material: new MeshBasicMaterial({ name: "tyre" }) },
        { geometry: new SphereGeometry(), material: new MeshBasicMaterial({ name: "hub" }) },
      ],
      { name: "wheels", capacity: 2, configure: (mesh) => (mesh.castShadow = true) },
    );
    const meshes = () => pool.group.children as InstancedMesh[];

    expect(meshes().map((mesh) => mesh.name)).toEqual(["wheels:tyre", "wheels:hub"]);

    pool.begin();
    pool.push(new Matrix4().makeTranslation(1, 0, 0));
    pool.push(new Matrix4().makeTranslation(2, 0, 0));
    // Past its room: the pool grows and keeps what was pushed.
    pool.push(new Matrix4().makeTranslation(3, 0, 0));
    pool.end();

    expect(pool.capacity).toBe(4);
    expect(meshes()).toHaveLength(2);
    expect(meshes().every((mesh) => mesh.count === 3 && mesh.castShadow)).toBe(true);
    expect(meshes()[1]!.getMatrixAt(0, new Matrix4()).elements[12]).toBe(1);
    expect(meshes()[1]!.getMatrixAt(2, new Matrix4()).elements[12]).toBe(3);

    pool.begin();
    pool.push(new Matrix4());
    pool.end();
    expect(meshes()[0]!.count).toBe(1);

    pool.dispose();
    expect(pool.group.children).toHaveLength(0);
  });

  test("uploads only the copies in use, and everything they need after growth", () => {
    const gpu = fakeGpu();
    const pool = onePart({ capacity: 4 });

    // A new buffer goes up whole.
    expect(gpu.draw(fill(pool, [1, 2]))).toEqual([1, 2]);
    expect(gpu.draw(fill(pool, [3, 4, 5]))).toEqual([3, 4, 5]);
    expect(gpu.draw(fill(pool, [6]))).toEqual([6]);
    expect(gpu.uploads).toEqual([64, 48, 16]);

    // Two frames filled between draws: the last one counts, with one range.
    fill(pool, [1, 2, 3]);
    expect(gpu.draw(fill(pool, [7, 8]))).toEqual([7, 8]);
    expect(gpu.uploads.slice(3)).toEqual([32]);

    // Grown mid-frame: a new buffer, then ranges again.
    expect(gpu.draw(fill(pool, [1, 2, 3, 4, 5]))).toEqual([1, 2, 3, 4, 5]);
    expect(gpu.draw(fill(pool, [9, 8]))).toEqual([9, 8]);
    expect(gpu.uploads.slice(4)).toEqual([128, 32]);
  });

  test("hides an empty pool and uploads nothing until copies return", () => {
    const pool = onePart();
    const mesh = pool.group.children[0] as InstancedMesh;

    expect(mesh.visible).toBe(false);
    fill(pool, []);
    expect([mesh.visible, mesh.instanceMatrix.version]).toEqual([false, 0]);

    fill(pool, [1]);
    expect([mesh.visible, mesh.instanceMatrix.version]).toEqual([true, 1]);

    fill(pool, []);
    fill(pool, []);
    expect([mesh.visible, mesh.count, mesh.instanceMatrix.version]).toEqual([false, 0, 1]);

    fill(pool, [2]);
    expect([mesh.visible, mesh.instanceMatrix.version]).toEqual([true, 2]);
  });

  test("cull bounds the copies in use; configure holds through hiding and growth", () => {
    const pool = onePart({
      capacity: 1,
      cull: true,
      configure: (mesh) => {
        mesh.castShadow = true;
        mesh.layers.set(3);
      },
    });

    expect(fill(pool, [0, 10]).boundingSphere!.center.x).toBe(5);
    fill(pool, []);

    const mesh = fill(pool, [20]);

    expect(mesh.boundingSphere!.center.x).toBe(20);
    expect([mesh.visible, mesh.frustumCulled, mesh.castShadow, mesh.layers.mask]).toEqual([
      true,
      true,
      true,
      1 << 3,
    ]);
  });
});
