/**
 * What the renderer sends the GPU each frame: buffer and texture uploads and their KB, and how
 * often it binds a framebuffer. Neither draw counts nor triangles show it, so a static batch that
 * re-uploads its matrices every frame goes unseen.
 *
 * For the recording only, it wraps the calls every upload goes through: the WebGL2 context's, or
 * the WebGPU device queue's. Both report what's really sent, partial ranges included. Afterwards it
 * looks the uploaded arrays and images up in the scenes that were rendered, to say whose they are.
 */
import type { BufferAttribute, InterleavedBufferAttribute, Mesh, Object3D, Texture } from "three";

import { textureName } from "./color-issues.ts";
import { nameOf } from "./draw-ledger.ts";
import { FRAME_TIMEOUT, nextFrame } from "./frames.ts";
import { patch } from "./patch.ts";
import {
  type AnyObject3D,
  asObject3D,
  isBatched,
  isDrawable,
  isInstanced,
  materialsOf,
  walk,
  withHidden,
} from "./scene.ts";
import { texturesOf } from "./texture-memory.ts";

/** What the counter reads. Typed loosely, so a renderer from any copy of three's types fits. */
export type TrafficRenderer = {
  /** To know the scenes drawn, whose objects the uploads are matched to. */
  render(scene: AnyObject3D, camera: object): void;
  /** `WebGLRenderer`: the WebGL2 context. */
  getContext?(): unknown;
  /** `WebGPURenderer`: its backend holds the device, or the WebGL2 context it fell back to. */
  backend?: unknown;
};

export type RecordBusTrafficOptions = {
  /** Frames to record and average over. Default 60. */
  frames?: number;
  /**
   * Record this many calls of this (the app's own render, sync or async) instead of animation
   * frames. For a tab in the background, where no frames come.
   */
  render?: () => unknown;
  /** How long to wait for each animation frame before failing, in ms. Default 2000. */
  timeout?: number;
};

/** Per frame, averaged over the recording. */
export type TrafficTotal = { uploads: number; kb: number };

/**
 * `float texture`: a batch's matrices or colours, a skeleton's bones. `integer texture`: a batch's
 * draw list. `texture`: images, canvases, video, and any other data.
 */
export type TrafficKind = "buffer" | "float texture" | "integer texture" | "texture";

export type TrafficRow = TrafficTotal & {
  /** The object it belongs to, named as in the draw ledger, or the texture's name. */
  name: string;
  /** What was sent: `position`, `matrices`, `draw list`, `bones`, `uniforms`… */
  data: string;
  kind: TrafficKind;
  /** Recorded frames it was uploaded in: all of them is a cost, one is a load. */
  frames: number;
  /** Not enumerable: kept out of JSON and `console.table`. */
  readonly object: Object3D | Texture | null;
};

/** Every count is per frame, averaged over `frames`. */
export type BusTraffic = TrafficTotal & {
  /** Frames recorded. */
  frames: number;
  /** Vertex, index, instance and uniform buffers. */
  buffers: TrafficTotal;
  floatTextures: TrafficTotal;
  integerTextures: TrafficTotal;
  /** Images, canvases, video, and any other data. */
  otherTextures: TrafficTotal;
  /** `bindFramebuffer` calls, or on WebGPU the render passes begun. */
  framebufferBinds: number;
  /** What was uploaded, most KB first. */
  rows: TrafficRow[];
};

export type BusTrafficRecording = {
  /** Mark the end of a frame. Without one, the whole recording counts as a single frame. */
  frame: () => void;
  /** Restore the renderer and return what it sent since `beginBusTraffic`. */
  end: () => BusTraffic;
};

type Upload = {
  kind: TrafficKind;
  bytes: number;
  /** The array, image or element uploaded, to look its owner up by. */
  source: unknown;
  /** What to call it when no object owns it. */
  label: string;
};

type Method = (...args: never[]) => unknown;
type Methods = Record<string, Method | undefined>;

type Listeners = { upload: (upload: Upload) => void; bind: () => void };

/** Hears every call of a method, and leaves what it does and returns alone. */
const listen = (target: object, key: string, hear: (args: unknown[], result: unknown) => void) => {
  const methods = target as Methods;
  const original = methods[key];

  if (typeof original !== "function") {
    return () => {};
  }

  return patch(methods, key, function (this: unknown, ...args: never[]) {
    const result = original.apply(this, args);

    hear(args, result);

    return result;
  });
};

type Viewed = { byteLength?: number; length?: number; BYTES_PER_ELEMENT?: number };

/**
 * Bytes an upload reads from `source`, `offset` and `length` in its elements. Left out (or a WebGL
 * 0), `length` is the rest of it.
 */
const bytesFrom = (source: unknown, offset: unknown, length: unknown) => {
  const view = source as Viewed;
  // An ArrayBuffer or DataView has no elements: its offsets are bytes.
  const size = view.BYTES_PER_ELEMENT ?? 1;

  return typeof length === "number" && length > 0
    ? length * size
    : Math.max(0, (view.byteLength ?? 0) - (typeof offset === "number" ? offset * size : 0));
};

// WebGL's constants, by value: a context mocked in a test has none.
const UNIFORM_BUFFER = 0x8a11;
const CHANNELS: Record<number, number> = {
  0x1902: 1, // DEPTH_COMPONENT
  0x1903: 1, // RED
  0x1906: 1, // ALPHA
  0x1909: 1, // LUMINANCE
  0x8d94: 1, // RED_INTEGER
  0x190a: 2, // LUMINANCE_ALPHA
  0x8227: 2, // RG
  0x8228: 2, // RG_INTEGER
  0x1907: 3, // RGB
  0x8c40: 3, // SRGB
  0x8d98: 3, // RGB_INTEGER
};
const INTEGER_FORMATS = new Set([0x8d94, 0x8228, 0x8d98, 0x8d99]);
const FLOAT_TYPES = new Set([0x1406, 0x140b]); // FLOAT, HALF_FLOAT
const CHANNEL_BYTES: Record<number, number> = {
  0x1402: 2, // SHORT
  0x1403: 2, // UNSIGNED_SHORT
  0x1404: 4, // INT
  0x1405: 4, // UNSIGNED_INT
  0x1406: 4, // FLOAT
  0x140b: 2, // HALF_FLOAT
};
/** Types that pack every channel of a texel into one number. */
const PACKED_BYTES: Record<number, number> = {
  0x8033: 2, // UNSIGNED_SHORT_4_4_4_4
  0x8034: 2, // UNSIGNED_SHORT_5_5_5_1
  0x8363: 2, // UNSIGNED_SHORT_5_6_5
  0x8368: 4, // UNSIGNED_INT_2_10_10_10_REV
  0x84fa: 4, // UNSIGNED_INT_24_8
  0x8c3b: 4, // UNSIGNED_INT_10F_11F_11F_REV
  0x8c3e: 4, // UNSIGNED_INT_5_9_9_9_REV
  0x8dad: 8, // FLOAT_32_UNSIGNED_INT_24_8_REV
};

const texelBytes = (format: number, type: number) =>
  PACKED_BYTES[type] ?? (CHANNELS[format] ?? 4) * (CHANNEL_BYTES[type] ?? 1);

const textureKind = (float: boolean, integer: boolean): TrafficKind =>
  integer ? "integer texture" : float ? "float texture" : "texture";

type Element = Partial<
  Record<
    "width" | "height" | "videoWidth" | "videoHeight" | "naturalWidth" | "naturalHeight",
    number
  >
>;

const pixelsOf = (source: unknown) => {
  const element = source as Element;

  return (
    (element.videoWidth ?? element.naturalWidth ?? element.width ?? 0) *
    (element.videoHeight ?? element.naturalHeight ?? element.height ?? 0)
  );
};

/** A null source only allocates, and a number is an offset into a buffer already on the GPU. */
const isSent = (source: unknown) => typeof source === "object" && source !== null;

/**
 * The WebGL2 texture uploads: how many leading arguments come before the size, and how many size
 * arguments there are. `format, type, source` follow, after `border` in the `texImage` ones.
 */
const TEXTURE_CALLS = [
  { key: "texSubImage2D", at: 4, sizes: 2, border: 0 },
  { key: "texImage2D", at: 3, sizes: 2, border: 1 },
  { key: "texSubImage3D", at: 5, sizes: 3, border: 0 },
  { key: "texImage3D", at: 3, sizes: 3, border: 1 },
] as const;

const COMPRESSED_CALLS = [
  "compressedTexSubImage2D",
  "compressedTexImage2D",
  "compressedTexSubImage3D",
  "compressedTexImage3D",
] as const;

const listenWebGL = (gl: object, { upload, bind }: Listeners) => {
  const buffer = (target: unknown, source: unknown, offset: unknown, length: unknown) => {
    // A size in place of the data only allocates.
    if (isSent(source)) {
      upload({
        kind: "buffer",
        bytes: bytesFrom(source, offset, length),
        source,
        label: target === UNIFORM_BUFFER ? "uniforms" : "",
      });
    }
  };

  return [
    listen(gl, "bufferSubData", ([target, , source, offset, length]) =>
      buffer(target, source, offset, length),
    ),
    listen(gl, "bufferData", ([target, source, , offset, length]) =>
      buffer(target, source, offset, length),
    ),
    ...TEXTURE_CALLS.map(({ key, at, sizes, border }) =>
      listen(gl, key, (args) => {
        // An element uploads at its own size, with no size arguments: `…, format, type, source`.
        const sized = args.length > at + 3;
        const [format, type, source] = args.slice(sized ? at + sizes + border : at);

        if (isSent(source)) {
          const pixels = sized
            ? args.slice(at, at + sizes).reduce<number>((all, size) => all * Number(size), 1)
            : pixelsOf(source);

          upload({
            kind: textureKind(FLOAT_TYPES.has(Number(type)), INTEGER_FORMATS.has(Number(format))),
            bytes: pixels * texelBytes(Number(format), Number(type)),
            source,
            label: "",
          });
        }
      }),
    ),
    ...COMPRESSED_CALLS.map((key) =>
      listen(gl, key, (args) => {
        const source = args.find(isSent);

        if (source) {
          upload({ kind: "texture", bytes: bytesFrom(source, 0, 0), source, label: "" });
        }
      }),
    ),
    listen(gl, "bindFramebuffer", bind),
  ];
};

/** Bytes per texel of a WebGPU format, or `null` for a block-compressed one. */
const formatBytes = (format: string) => {
  const [, channels, bits] = /^(r|rg|rgba|bgra)(8|16|32)[a-z]/.exec(format) ?? [];

  if (channels && bits) {
    return (channels.length * Number(bits)) / 8;
  }

  return /^(rgb9e5|rgb10a2|rg11b10)/.test(format) ? 4 : null;
};

type Extent =
  | readonly number[]
  | { width: number; height?: number | undefined; depthOrArrayLayers?: number | undefined };

const texelsOf = (size: unknown) => {
  const extent = size as Extent;
  const [width = 1, height = 1, depth = 1] = Array.isArray(extent)
    ? (extent as number[])
    : [
        (extent as { width: number }).width,
        (extent as { height?: number }).height,
        (extent as { depthOrArrayLayers?: number }).depthOrArrayLayers,
      ];

  return { texels: width * height * depth, height };
};

type Destination = { texture?: { format?: string; label?: string } };
type Layout = { bytesPerRow?: number; rowsPerImage?: number } | undefined;

/** `GPUBufferUsage.UNIFORM`, by value. */
const UNIFORM_USAGE = 0x40;

const listenWebGPU = (device: { queue: object }, { upload, bind }: Listeners) => [
  listen(device.queue, "writeBuffer", ([target, , source, offset, size]) => {
    const { label, usage = 0 } = target as { label?: string; usage?: number };

    upload({
      kind: "buffer",
      // Unlike WebGL's, a size of 0 writes nothing.
      bytes: size === 0 ? 0 : bytesFrom(source, offset, size),
      source,
      label: usage & UNIFORM_USAGE ? "uniforms" : (label ?? ""),
    });
  }),
  listen(device.queue, "writeTexture", ([target, source, layout, size]) => {
    const { format = "", label = "" } = (target as Destination).texture ?? {};
    const perTexel = formatBytes(format);
    const { texels, height } = texelsOf(size);
    const { bytesPerRow, rowsPerImage } = (layout as Layout) ?? {};
    const whole = (source as Viewed).byteLength ?? 0;

    upload({
      kind: textureKind(/float/.test(format), /[us]int$/.test(format)),
      bytes:
        perTexel === null
          ? Math.min(whole, (bytesPerRow ?? whole) * (rowsPerImage ?? height))
          : texels * perTexel,
      source,
      label,
    });
  }),
  listen(device.queue, "copyExternalImageToTexture", ([image, target, size]) => {
    const { format = "", label = "" } = (target as Destination).texture ?? {};

    upload({
      kind: "texture",
      bytes: texelsOf(size).texels * (formatBytes(format) ?? 4),
      source: (image as { source: unknown }).source,
      label,
    });
  }),
  // An encoder lasts one frame, so the passes are heard on each as it's made.
  listen(device, "createCommandEncoder", (_args, encoder) => {
    if (isSent(encoder)) {
      listen(encoder as object, "beginRenderPass", bind);
    }
  }),
];

type Owner = { name: string; data: string; object: Object3D | Texture; others: number };

/** Every array and image the scenes hold, by what three would upload, and whose it is. */
const ownersIn = (scenes: Iterable<Object3D>) => {
  const owners = new Map<unknown, Owner>();
  const seen = new Set<object>();

  const own = (source: unknown, name: string, data: string, object: Object3D | Texture) => {
    if (!isSent(source)) {
      return;
    }

    const known = owners.get(source);

    if (!known) {
      owners.set(source, { name, data, object, others: 0 });
    } else if (known.object !== object) {
      known.others += 1;
    }
  };

  const attribute = (
    value: BufferAttribute | InterleavedBufferAttribute | null | undefined,
    name: string,
    data: string,
    object: Object3D,
  ) => {
    const interleaved = (value as InterleavedBufferAttribute | undefined)?.data;

    own(interleaved?.array ?? value?.array, name, data, object);
  };

  const texture = (value: Texture, name: string, data: string, object: Object3D | Texture) => {
    const { image, mipmaps } = value as { image: unknown; mipmaps?: unknown[] };

    for (const part of [
      ...(Array.isArray(image) ? (image as unknown[]) : [image]),
      ...(mipmaps ?? []),
    ]) {
      own(part, name, data, object);
      own((part as { data?: unknown } | null | undefined)?.data, name, data, object);
    }
  };

  const internal = (value: unknown, name: string, data: string, object: Object3D) => {
    if ((value as Texture | null | undefined)?.isTexture === true) {
      texture(value as Texture, name, data, object);
    }
  };

  const visit = (object: Object3D) => {
    if (seen.has(object)) {
      return;
    }

    seen.add(object);

    const { background, environment } = object as { background?: unknown; environment?: unknown };

    for (const [slot, value] of Object.entries({ background, environment })) {
      if ((value as Texture | null | undefined)?.isTexture === true) {
        texture(value as Texture, textureName(value as Texture), slot, value as Texture);
      }
    }

    if (!isDrawable(object)) {
      return;
    }

    const mesh = object as Mesh;
    const materials = materialsOf(mesh);
    const name = nameOf(object, materials[0]);

    if (isInstanced(mesh)) {
      attribute(mesh.instanceMatrix, name, "matrices", object);
      attribute(mesh.instanceColor, name, "colors", object);
      internal(mesh.morphTexture, name, "morphs", object);
    }

    if (isBatched(mesh)) {
      const batch = mesh as unknown as Record<string, unknown>;

      internal(batch._matricesTexture, name, "matrices", object);
      internal(batch._indirectTexture, name, "draw list", object);
      internal(batch._colorsTexture, name, "colors", object);
    }

    const { skeleton } = object as {
      skeleton?: { boneMatrices?: unknown; boneTexture?: unknown };
    };

    own(skeleton?.boneMatrices, name, "bones", object);
    internal(skeleton?.boneTexture, name, "bones", object);

    attribute(mesh.geometry.index, name, "index", object);

    for (const [key, value] of Object.entries(mesh.geometry.attributes)) {
      attribute(value, name, key, object);
    }

    for (const value of Object.values(mesh.geometry.morphAttributes ?? {}).flat()) {
      attribute(value, name, "morphs", object);
    }

    for (const material of materials) {
      for (const value of seen.has(material) ? [] : texturesOf(material)) {
        texture(value, textureName(value), `in ${material.name || material.type}`, value);
      }

      seen.add(material);
    }
  };

  for (const scene of scenes) {
    walk(scene, {}, visit);
  }

  return owners;
};

const round = (value: number) => Math.round(value * 100) / 100;

type Tally = { uploads: number; bytes: number };
type SourceTally = Tally & { kind: TrafficKind; label: string; frames: Set<number> };

/**
 * Start counting what the renderer sends. Call `frame()` after each frame, then `end()` to restore
 * the renderer and read it.
 */
export const beginBusTraffic = (renderer: TrafficRenderer): BusTrafficRecording => {
  const backend = renderer.backend as { device?: { queue?: object }; gl?: object } | undefined;
  const gl = (backend ? backend.gl : renderer.getContext?.()) as Methods | null | undefined;
  const device = backend?.device;

  if (!device?.queue && typeof gl?.bufferSubData !== "function") {
    throw new TypeError(
      "three-audit: the bus traffic counter needs a WebGLRenderer, or a WebGPURenderer after its init()",
    );
  }

  const scenes = new Set<Object3D>();
  const sources = new Map<unknown, SourceTally>();
  const kinds: Record<TrafficKind, Tally> = {
    buffer: { uploads: 0, bytes: 0 },
    "float texture": { uploads: 0, bytes: 0 },
    "integer texture": { uploads: 0, bytes: 0 },
    texture: { uploads: 0, bytes: 0 },
  };
  let frames = 0;
  let binds = 0;
  let live = true;

  const listeners: Listeners = {
    upload: ({ kind, bytes, source, label }) => {
      const known = sources.get(source) ?? {
        kind,
        label,
        uploads: 0,
        bytes: 0,
        frames: new Set<number>(),
      };

      sources.set(source, known);
      known.frames.add(frames);

      for (const tally of [known, kinds[kind]]) {
        tally.uploads += 1;
        tally.bytes += bytes;
      }
    },
    bind: () => {
      // A WebGPU encoder made during the recording may still be in use after it.
      binds += live ? 1 : 0;
    },
  };

  const restores = [
    listen(renderer, "render", ([scene]) => {
      if (isSent(scene)) {
        scenes.add(asObject3D(scene as AnyObject3D));
      }
    }),
    ...(device?.queue
      ? listenWebGPU(device as { queue: object }, listeners)
      : listenWebGL(gl as object, listeners)),
  ];

  return {
    frame: () => {
      frames += 1;
    },
    end: () => {
      live = false;
      restores.forEach((restore) => restore());

      const recorded = Math.max(1, frames);
      const perFrame = ({ uploads, bytes }: Tally): TrafficTotal => ({
        uploads: round(uploads / recorded),
        kb: round(bytes / 1024 / recorded),
      });
      const owners = ownersIn(scenes);
      const rows = new Map<string, SourceTally & Owner>();

      // Folded by name, as the ledger is; what no object owns (uniforms, say) by its label.
      for (const [source, tally] of sources) {
        const owner = owners.get(source);
        const name = owner
          ? `${owner.name}${owner.others > 0 ? ` +${owner.others}` : ""}`
          : tally.label === "uniforms"
            ? ""
            : tally.label || "(unknown)";
        const data = owner?.data ?? (tally.label === "uniforms" ? "uniforms" : "");
        const key = JSON.stringify([tally.kind, name, data]);
        const row = rows.get(key);

        if (row) {
          row.uploads += tally.uploads;
          row.bytes += tally.bytes;
          tally.frames.forEach((frame) => row.frames.add(frame));
        } else {
          rows.set(key, {
            ...tally,
            name,
            data,
            object: owner?.object as Owner["object"],
            others: 0,
          });
        }
      }

      return {
        frames: recorded,
        ...perFrame(
          Object.values(kinds).reduce((all, { uploads, bytes }) => ({
            uploads: all.uploads + uploads,
            bytes: all.bytes + bytes,
          })),
        ),
        buffers: perFrame(kinds.buffer),
        floatTextures: perFrame(kinds["float texture"]),
        integerTextures: perFrame(kinds["integer texture"]),
        otherTextures: perFrame(kinds.texture),
        framebufferBinds: round(binds / recorded),
        rows: [...rows.values()]
          .sort((a, b) => b.bytes - a.bytes || b.frames.size - a.frames.size)
          .map((row) =>
            withHidden(
              {
                name: row.name,
                data: row.data,
                kind: row.kind,
                ...perFrame(row),
                frames: Math.min(recorded, row.frames.size),
              },
              "object",
              row.object ?? null,
            ),
          ),
      };
    },
  };
};

/**
 * Record what an app that renders from `requestAnimationFrame` (three's `setAnimationLoop`, React
 * Three Fiber) sends the GPU, averaged over 60 animation frames, or `frames`. A still screen that
 * renders nothing counts 0. Browser only.
 *
 * With `render`, records that many calls of it instead. Without, fails after `timeout` when no
 * frame comes (a background tab), rather than waiting for ever. Either way the renderer is restored.
 */
export const recordBusTraffic = async (
  renderer: TrafficRenderer,
  options: RecordBusTrafficOptions = {},
): Promise<BusTraffic> => {
  const { render, timeout = FRAME_TIMEOUT } = options;
  const frames = Math.max(1, Math.floor(options.frames ?? 60));
  const next = async () => {
    if (render) {
      await render();
    } else {
      await nextFrame(
        "recordBusTraffic",
        timeout,
        "Bring the tab to the front, or pass { render } to record calls of your own.",
      );
    }
  };

  if (!render) {
    await next();
  }

  const recording = beginBusTraffic(renderer);

  try {
    for (let frame = 0; frame < frames; frame += 1) {
      // oxlint-disable-next-line no-await-in-loop -- one frame after another is the point
      await next();
      recording.frame();
    }
  } catch (error) {
    recording.end();
    throw error;
  }

  return recording.end();
};

/** Rows printed before the rest collapse. */
const PRINTED = 12;

/** The traffic as console tables: by kind, then what was uploaded, the small ones collapsed. */
export const printBusTraffic = (traffic: BusTraffic) => {
  const { frames, uploads, kb, framebufferBinds, rows } = traffic;

  /* oxlint-disable no-console -- printing is this function's job */
  console.group(
    `Bus traffic a frame: ${kb} KB in ${uploads} uploads, ${framebufferBinds} framebuffer binds (${frames} frames)`,
  );
  console.table({
    buffers: traffic.buffers,
    "float textures": traffic.floatTextures,
    "integer textures": traffic.integerTextures,
    "other textures": traffic.otherTextures,
  });

  if (rows.length > 0) {
    console.table(rows.slice(0, PRINTED));
  }

  if (rows.length > PRINTED) {
    console.groupCollapsed(`${rows.length - PRINTED} more`);
    console.table(rows.slice(PRINTED));
    console.groupEnd();
  }

  console.groupEnd();
  /* oxlint-enable no-console */
};
