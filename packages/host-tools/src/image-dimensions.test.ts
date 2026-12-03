import assert from "node:assert/strict";
import { test } from "node:test";
import { imageDimensions } from "./image-dimensions.js";

/**
 * The image header parser: every supported format's own size field, and `undefined` on any
 * doubt. A malformed or unknown payload is never an exception and never an invented number.
 */

/** A byte buffer with the little helpers the format headers are written with. */
function bytes(length: number): Uint8Array {
  return new Uint8Array(length);
}

function putUint16LE(target: Uint8Array, offset: number, value: number): void {
  target[offset] = value & 0xff;
  target[offset + 1] = (value >>> 8) & 0xff;
}

function putUint24LE(target: Uint8Array, offset: number, value: number): void {
  target[offset] = value & 0xff;
  target[offset + 1] = (value >>> 8) & 0xff;
  target[offset + 2] = (value >>> 16) & 0xff;
}

function putUint32BE(target: Uint8Array, offset: number, value: number): void {
  target[offset] = (value >>> 24) & 0xff;
  target[offset + 1] = (value >>> 16) & 0xff;
  target[offset + 2] = (value >>> 8) & 0xff;
  target[offset + 3] = value & 0xff;
}

function putUint32LE(target: Uint8Array, offset: number, value: number): void {
  target[offset] = value & 0xff;
  target[offset + 1] = (value >>> 8) & 0xff;
  target[offset + 2] = (value >>> 16) & 0xff;
  target[offset + 3] = (value >>> 24) & 0xff;
}

function base64(data: Uint8Array): string {
  return Buffer.from(data).toString("base64");
}

/** A PNG header: signature, IHDR length and type, then big-endian width and height. */
function png(width: number, height: number): Uint8Array {
  const data = bytes(33);
  data.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  putUint32BE(data, 8, 13);
  data.set([0x49, 0x48, 0x44, 0x52], 12);
  putUint32BE(data, 16, width);
  putUint32BE(data, 20, height);
  data[24] = 8;
  data[25] = 6;
  return data;
}

/** A GIF: the version signature, then the logical screen's little-endian width and height. */
function gif(width: number, height: number): Uint8Array {
  const data = bytes(13);
  data.set([0x47, 0x49, 0x46, 0x38, 0x39, 0x61], 0);
  putUint16LE(data, 6, width);
  putUint16LE(data, 8, height);
  data[10] = 0;
  data[11] = 0;
  data[12] = 0;
  return data;
}

/** One JPEG segment: its marker, its length (including the two length bytes) and its body. */
function segment(marker: number, body: readonly number[]): number[] {
  const length = body.length + 2;
  return [0xff, marker, (length >>> 8) & 0xff, length & 0xff, ...body];
}

/** A JPEG: SOI, the given head segments, then one SOF0 with height before width. */
function jpeg(width: number, height: number, head: readonly number[] = []): Uint8Array {
  const sofBody = [8, (height >>> 8) & 0xff, height & 0xff, (width >>> 8) & 0xff, width & 0xff, 3];
  const data = [0xff, 0xd8, ...head, ...segment(0xc0, sofBody), 0xff, 0xd9];
  return Uint8Array.from(data);
}

/** The 12-byte RIFF/WEBP header, then a chunk type and its body. */
function webp(chunk: string, body: readonly number[]): Uint8Array {
  const chunkBytes = [...Buffer.from(chunk, "ascii")];
  const data = bytes(20 + body.length);
  data.set([...Buffer.from("RIFF", "ascii")], 0);
  putUint32LE(data, 4, 12 + 8 + body.length);
  data.set([...Buffer.from("WEBP", "ascii")], 8);
  data.set(chunkBytes, 12);
  putUint32LE(data, 16, body.length);
  data.set(body, 20);
  return data;
}

/** A lossy WebP: frame tag, the 9d 01 2a start code, then 14-bit width and height. */
function webpVp8(width: number, height: number): Uint8Array {
  return webp("VP8 ", [
    0,
    0,
    0,
    0x9d,
    0x01,
    0x2a,
    width & 0xff,
    (width >>> 8) & 0x3f,
    height & 0xff,
    (height >>> 8) & 0x3f,
  ]);
}

/** A lossless WebP: the 0x2f signature, then packed (width-1), (height-1), alpha, version. */
function webpVp8l(width: number, height: number): Uint8Array {
  const packed = ((width - 1) | ((height - 1) << 14)) >>> 0;
  const body = bytes(5);
  body[0] = 0x2f;
  putUint32LE(body, 1, packed);
  return webp("VP8L", [...body]);
}

/** An extended WebP: flags, reserved bytes, then 24-bit (width-1) and (height-1). */
function webpVp8x(width: number, height: number): Uint8Array {
  const body = bytes(10);
  putUint24LE(body, 4, width - 1);
  putUint24LE(body, 7, height - 1);
  return webp("VP8X", [...body]);
}

test("PNG dimensions come from the IHDR chunk", () => {
  assert.deepEqual(imageDimensions(base64(png(1, 1)), "image/png"), { width: 1, height: 1 });
  assert.deepEqual(imageDimensions(base64(png(1496, 260)), "image/png"), {
    width: 1496,
    height: 260,
  });
  // The 32-bit fields are read unsigned: a width above the signed-int range stays a size.
  assert.deepEqual(imageDimensions(base64(png(0xffffffff, 1)), "image/png"), {
    width: 0xffffffff,
    height: 1,
  });
});

test("GIF dimensions come from the logical screen descriptor", () => {
  assert.deepEqual(imageDimensions(base64(gif(400, 300)), "image/gif"), {
    width: 400,
    height: 300,
  });
  // Both the 87a and 89a signatures are GIF.
  const old = gif(2, 3);
  old.set([0x47, 0x49, 0x46, 0x38, 0x37, 0x61], 0);
  assert.deepEqual(imageDimensions(base64(old), "image/gif"), { width: 2, height: 3 });
});

test("JPEG dimensions come from the first SOF segment", () => {
  assert.deepEqual(imageDimensions(base64(jpeg(640, 480)), "image/jpeg"), {
    width: 640,
    height: 480,
  });
  // A progressive SOF2 is in the same marker range.
  const progressive = jpeg(320, 200);
  progressive[3] = 0xc2;
  assert.deepEqual(imageDimensions(base64(progressive), "image/jpeg"), {
    width: 320,
    height: 200,
  });
  // The segment walk skips skipped segments, including a multi-kilobyte APP1 body.
  const app1 = segment(
    0xe1,
    Array.from({ length: 4096 }, () => 0x00),
  );
  assert.deepEqual(imageDimensions(base64(jpeg(800, 600, app1)), "image/jpeg"), {
    width: 800,
    height: 600,
  });
});

test("WebP dimensions come from the VP8, VP8L and VP8X chunks", () => {
  assert.deepEqual(imageDimensions(base64(webpVp8(320, 240)), "image/webp"), {
    width: 320,
    height: 240,
  });
  assert.deepEqual(imageDimensions(base64(webpVp8l(1000, 700)), "image/webp"), {
    width: 1000,
    height: 700,
  });
  assert.deepEqual(imageDimensions(base64(webpVp8x(4096, 2048)), "image/webp"), {
    width: 4096,
    height: 2048,
  });
});

test("a media type the parser does not read yields no dimensions", () => {
  const bmp = Uint8Array.from([0x42, 0x4d, 0x00, 0x00, 0x00, 0x00]);
  for (const mimeType of ["image/bmp", "image/x-png", "text/plain", ""]) {
    assert.equal(imageDimensions(base64(bmp), mimeType), undefined, mimeType);
  }
});

test("a payload that is not the declared format yields no dimensions", () => {
  // Every cross-pair the signatures can reach, in both directions.
  assert.equal(imageDimensions(base64(png(1, 1)), "image/gif"), undefined);
  assert.equal(imageDimensions(base64(png(1, 1)), "image/jpeg"), undefined);
  assert.equal(imageDimensions(base64(gif(1, 1)), "image/png"), undefined);
  assert.equal(imageDimensions(base64(jpeg(10, 10)), "image/webp"), undefined);
  assert.equal(imageDimensions(base64(webpVp8(10, 10)), "image/png"), undefined);
});

test("a malformed or truncated payload yields no dimensions and never throws", () => {
  const cases: readonly (readonly [string, string])[] = [
    ["", "image/png"],
    ["not base64!", "image/png"],
    ["AAAA", "image/png"],
    ["====", "image/png"],
    // A PNG cut before its IHDR dimensions.
    [base64(png(1, 1).subarray(0, 12)), "image/png"],
    // A PNG signature with a wrong first-chunk type.
    [
      base64(
        Uint8Array.from([
          0x89,
          0x50,
          0x4e,
          0x47,
          0x0d,
          0x0a,
          0x1a,
          0x0a,
          0,
          0,
          0,
          13,
          ...Buffer.from("IDAT"),
          0,
          0,
          0,
          1,
          0,
          0,
          0,
          1,
        ]),
      ),
      "image/png",
    ],
    // A zero width or height is no size.
    [base64(png(0, 10)), "image/png"],
    [base64(gif(10, 0)), "image/gif"],
    // A GIF header cut inside the logical screen descriptor.
    [base64(gif(10, 10).subarray(0, 8)), "image/gif"],
    // A JPEG that reaches EOI before any SOF.
    [base64(Uint8Array.from([0xff, 0xd8, 0xff, 0xd9])), "image/jpeg"],
    // A JPEG segment with a length below the length fields themselves.
    [base64(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x00])), "image/jpeg"],
    // A JPEG that stops before its SOF.
    [base64(jpeg(10, 10).subarray(0, 8)), "image/jpeg"],
    // WebP VP8 with the wrong keyframe start code.
    [
      base64(
        (() => {
          const data = webpVp8(10, 10);
          data[24] = 0x9e;
          return data;
        })(),
      ),
      "image/webp",
    ],
    // WebP VP8L with the wrong signature byte.
    [
      base64(
        (() => {
          const data = webpVp8l(10, 10);
          data[20] = 0x2e;
          return data;
        })(),
      ),
      "image/webp",
    ],
    // WebP VP8X cut before its 24-bit size fields.
    [base64(webpVp8x(10, 10).subarray(0, 28)), "image/webp"],
    // WebP RIFF container with an unknown chunk type.
    [base64(webp("VP8Y", [1, 2, 3, 4])), "image/webp"],
  ];
  for (const [data, mimeType] of cases) {
    assert.equal(imageDimensions(data, mimeType), undefined, `${mimeType} ${data.slice(0, 16)}`);
  }

  // Arbitrary payloads are never an exception, whatever the bytes and the declared type.
  for (const data of ["zzzz", "////", "AAAA", "abcd".repeat(64)]) {
    for (const mimeType of ["image/png", "image/jpeg", "image/gif", "image/webp"]) {
      assert.doesNotThrow(() => imageDimensions(data, mimeType));
    }
  }
});

test("a lossless WebP in which both packed sizes are one pixel still reads 1x1", () => {
  assert.deepEqual(imageDimensions(base64(webpVp8l(1, 1)), "image/webp"), {
    width: 1,
    height: 1,
  });
});

test("the WebP lossless reader rejects a non-zero version field", () => {
  const data = webpVp8l(400, 300);
  // Bits 29-31 are the version; one set bit is a format this reader does not know.
  data[21 + 3] = (data[21 + 3] ?? 0) | 0x20;
  assert.equal(imageDimensions(base64(data), "image/webp"), undefined);
});
