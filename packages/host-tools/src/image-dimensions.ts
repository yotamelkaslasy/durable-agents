/**
 * An image block's declared pixel size, read from the image header without an image library.
 *
 * Pi's read returns an image as one base64 block, and the local host commits only facts about it:
 * the media type, the decoded byte count and now the header's dimensions. This module reads just
 * the bytes each format states its size in and never decodes a pixel: PNG's IHDR, GIF's logical
 * screen, JPEG's first SOF segment, and WebP's VP8 (lossy), VP8L (lossless) or VP8X (extended)
 * chunk. Pi parses the same fields from the real bytes before it builds the block
 * (`pi-durable/dist/tools/image.js`'s `imageDimensions`), so a produced block always has a
 * readable header in one of the four inline formats.
 *
 * Every doubt yields `undefined` rather than a repair: an unknown media type, a signature that
 * does not match the declared type, a payload that is not canonical base64, a header cut short,
 * an all-zero size, a WebP chunk with the wrong frame signature, or a JPEG whose SOF segment lies
 * past the decoded head. A malformed payload is never an exception and never a number the bytes
 * did not state.
 *
 * The payload is decoded from its head only, in base64-aligned chunks: a PNG needs 24 bytes, a
 * GIF 10 and a WebP at most 30, so only the JPEG segment walk can go deeper than a few dozen.
 */

/** The width and height an image header declares, in pixels. */
type ImageDimensions = {
  readonly width: number;
  readonly height: number;
};

/**
 * The most payload bytes this parser decodes. A JPEG's segment walk is the only reader that
 * needs more than a few dozen bytes; past this bound the header states no dimensions instead of
 * an invented one.
 */
const MAX_HEAD_BYTES = 1024 * 1024;

/** A base64 chunk decoded per growth step: a multiple of four so every step starts a group. */
const DECODE_CHUNK_CHARS = 4 * 16 * 1024;

/** Canonical base64: Pi writes the block with `Buffer.toString("base64")` (no whitespace). */
const CANONICAL_BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

const PNG_SIGNATURE: readonly number[] = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** The declared media types this parser reads a header from, in Pi's own spelling. */
type ImageFormat = "png" | "gif" | "jpeg" | "webp";

function formatOf(mimeType: string): ImageFormat | undefined {
  switch (mimeType) {
    case "image/png":
      return "png";
    case "image/gif":
      return "gif";
    case "image/jpeg":
      return "jpeg";
    case "image/webp":
      return "webp";
    default:
      return undefined;
  }
}

/** A payload's decoded head, grown in base64-aligned steps and cached for the next read. */
type Head = {
  readonly data: string;
  decoded: Uint8Array;
  /** How many base64 characters of `data` `decoded` already covers. */
  decodedChars: number;
};

/**
 * The payload's first `bytes` bytes, decoding more of the head when the caller asks further.
 * `undefined` when the payload cannot cover them or the requested bound is past the parser's.
 */
function headBytes(head: Head, bytes: number): Uint8Array | undefined {
  if (bytes <= 0 || bytes > MAX_HEAD_BYTES) return undefined;
  const chars = Math.ceil(bytes / 3) * 4;
  if (chars > head.data.length) return undefined;
  while (head.decodedChars < chars) {
    const next = Math.min(chars, head.decodedChars + DECODE_CHUNK_CHARS);
    const chunk = head.data.slice(head.decodedChars, next);
    head.decoded = Buffer.concat([head.decoded, Buffer.from(chunk, "base64")]);
    head.decodedChars = next;
  }
  return head.decoded.length >= bytes ? head.decoded : undefined;
}

function asciiAt(bytes: Uint8Array, offset: number, text: string): boolean {
  if (bytes.length < offset + text.length) return false;
  for (let index = 0; index < text.length; index += 1) {
    if (bytes[offset + index] !== text.charCodeAt(index)) return false;
  }
  return true;
}

function bytesAt(bytes: Uint8Array, offset: number, expected: readonly number[]): boolean {
  if (bytes.length < offset + expected.length) return false;
  for (let index = 0; index < expected.length; index += 1) {
    if (bytes[offset + index] !== expected[index]) return false;
  }
  return true;
}

function uint16BE(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] ?? 0) << 8) | (bytes[offset + 1] ?? 0);
}

function uint16LE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8);
}

function uint32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] ?? 0) * 0x1000000 +
      ((bytes[offset + 1] ?? 0) << 16) +
      ((bytes[offset + 2] ?? 0) << 8) +
      (bytes[offset + 3] ?? 0)) >>>
    0
  );
}

function uint32LE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] ?? 0) +
      ((bytes[offset + 1] ?? 0) << 8) +
      ((bytes[offset + 2] ?? 0) << 16) +
      (bytes[offset + 3] ?? 0) * 0x1000000) >>>
    0
  );
}

function uint24LE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8) | ((bytes[offset + 2] ?? 0) << 16);
}

/** A declared size, or undefined when either side is zero (no real image states that). */
function sized(width: number, height: number): ImageDimensions | undefined {
  return width > 0 && height > 0 ? { width, height } : undefined;
}

/** PNG: the signature, then the IHDR chunk's width and height as big-endian 32-bit integers. */
function pngDimensions(head: Head): ImageDimensions | undefined {
  const bytes = headBytes(head, 24);
  if (bytes === undefined) return undefined;
  // A valid PNG's first chunk is IHDR (length 13); the signature alone promises no header.
  if (uint32BE(bytes, 8) !== 13 || !asciiAt(bytes, 12, "IHDR")) return undefined;
  return sized(uint32BE(bytes, 16), uint32BE(bytes, 20));
}

/** GIF: the logical screen descriptor's width and height, little-endian 16-bit integers. */
function gifDimensions(head: Head): ImageDimensions | undefined {
  const bytes = headBytes(head, 10);
  if (bytes === undefined) return undefined;
  return sized(uint16LE(bytes, 6), uint16LE(bytes, 8));
}

/**
 * JPEG: walk the segment stream after SOI to the first SOF segment (SOF0-SOF15 except DHT, JPG
 * and DAC, which share the marker range). Its frame header carries height then width, big-endian.
 * A marker before SOF that carries no segment length (SOI, TEM, RSTn, SOS, EOI) means the header
 * has no dimensions to state.
 */
function jpegDimensions(head: Head): ImageDimensions | undefined {
  let offset = 2;
  for (;;) {
    const bytes = headBytes(head, offset + 2);
    if (bytes === undefined) return undefined;
    if (bytes[offset] !== 0xff) return undefined;
    const marker = bytes[offset + 1] ?? 0;
    // A fill byte: the marker itself follows the next 0xff.
    if (marker === 0xff) {
      offset += 1;
      continue;
    }
    if (
      marker === 0x01 ||
      marker === 0xd8 ||
      marker === 0xd9 ||
      marker === 0xda ||
      (marker >= 0xd0 && marker <= 0xd7)
    ) {
      return undefined;
    }
    const segment = headBytes(head, offset + 4);
    if (segment === undefined) return undefined;
    const length = uint16BE(segment, offset + 2);
    // Every remaining marker carries a length that includes its own two bytes.
    if (length < 2) return undefined;
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      const frame = headBytes(head, offset + 9);
      if (frame === undefined) return undefined;
      return sized(uint16BE(frame, offset + 7), uint16BE(frame, offset + 5));
    }
    offset += 2 + length;
    if (offset > MAX_HEAD_BYTES) return undefined;
  }
}

/** WebP's shared RIFF/WEBP container check, then the chunk-type-specific size fields. */
function webpDimensions(head: Head): ImageDimensions | undefined {
  const header = headBytes(head, 16);
  if (header === undefined) return undefined;
  if (asciiAt(header, 12, "VP8 ")) {
    const bytes = headBytes(head, 30);
    if (bytes === undefined) return undefined;
    // The lossy keyframe starts 9d 01 2a after its three-byte frame tag; 14-bit width then height.
    if (!bytesAt(bytes, 23, [0x9d, 0x01, 0x2a])) return undefined;
    return sized(uint16LE(bytes, 26) & 0x3fff, uint16LE(bytes, 28) & 0x3fff);
  }
  if (asciiAt(header, 12, "VP8L")) {
    const bytes = headBytes(head, 25);
    if (bytes === undefined) return undefined;
    // The lossless signature byte, then 14-bit (width-1), 14-bit (height-1), alpha, version.
    if (bytes[20] !== 0x2f) return undefined;
    const bits = uint32LE(bytes, 21);
    if (bits >>> 29 !== 0) return undefined;
    return sized((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1);
  }
  if (asciiAt(header, 12, "VP8X")) {
    const bytes = headBytes(head, 30);
    if (bytes === undefined) return undefined;
    // Canvas width-1 and height-1 are little-endian 24-bit integers.
    return sized(uint24LE(bytes, 24) + 1, uint24LE(bytes, 27) + 1);
  }
  return undefined;
}

/**
 * The width and height the image's own header declares, or `undefined` on any doubt.
 * @param data - the image block's base64 payload, exactly as Pi produced it.
 * @param mimeType - the media type the block declares.
 */
export function imageDimensions(data: string, mimeType: string): ImageDimensions | undefined {
  try {
    const format = formatOf(mimeType);
    if (format === undefined) return undefined;
    if (data.length === 0 || data.length % 4 !== 0 || !CANONICAL_BASE64.test(data))
      return undefined;
    const head: Head = { data, decoded: new Uint8Array(0), decodedChars: 0 };
    const signature = headBytes(head, 12);
    if (signature === undefined) return undefined;
    const sniffed = bytesAt(signature, 0, PNG_SIGNATURE)
      ? "png"
      : asciiAt(signature, 0, "GIF87a") || asciiAt(signature, 0, "GIF89a")
        ? "gif"
        : asciiAt(signature, 0, "RIFF") && asciiAt(signature, 8, "WEBP")
          ? "webp"
          : bytesAt(signature, 0, [0xff, 0xd8, 0xff])
            ? "jpeg"
            : undefined;
    // The bytes must be the format the block declares: a mislabeled or corrupt image states no
    // size, even when another format's header happens to be readable.
    if (sniffed !== format) return undefined;
    if (format === "png") return pngDimensions(head);
    if (format === "gif") return gifDimensions(head);
    if (format === "jpeg") return jpegDimensions(head);
    return webpDimensions(head);
  } catch {
    // A payload this parser cannot decode states no dimensions; it is never a thrown failure.
    return undefined;
  }
}
