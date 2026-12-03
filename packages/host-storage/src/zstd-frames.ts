import { createHash } from "node:crypto";
import { open, stat } from "node:fs/promises";
import { constants, zstdCompress, zstdDecompress, zstdDecompressSync } from "node:zlib";
import { promisify } from "node:util";

/**
 * Zstandard container primitives for the session journal. The journal is a
 * concatenation of independently decodable, checksummed frames: one frame for
 * the header and one frame per append. The structural scanner below finds
 * complete frames without decompressing them so a torn tail can be repaired
 * and a complete prefix recovered.
 *
 * Node 24 ships these entry points; no dependency is added.
 */
const ZSTD_MAGIC = 0xfd2fb528;
const compress = promisify(zstdCompress);
const decompress = promisify(zstdDecompress);

const CHECKSUM_OPTIONS = {
  params: { [constants.ZSTD_c_checksumFlag]: 1 },
};

const PREFIX_OPTIONS = {
  finishFlush: constants.ZSTD_e_flush,
};

interface ZstdFrameRange {
  readonly start: number;
  readonly end: number;
}

export interface ZstdFrameScan {
  readonly frames: readonly { readonly start: number; readonly end: number }[];
  /** Start of an incomplete final frame when EOF cuts one off. */
  readonly tornStart?: number;
  /**
   * The first structurally invalid span, when the bytes are not a valid frame concatenation.
   * `message` is the scanner's reason without the store's prefix (`invalid frame magic at byte 12`).
   */
  readonly failure?: { readonly offset: number; readonly message: string };
}

function corrupt(message: string): Error {
  return new Error(`corrupt session journal: ${message}`);
}

/**
 * Locate structurally complete Zstandard frames in a concatenated stream, reporting the
 * first structural failure instead of throwing. The inspector uses this so a bad span later
 * in the file does not hide the complete frames before it; `scanZstdFrames` is the strict
 * form the store's own reader uses.
 */
export function inspectZstdFrames(buffer: Buffer): ZstdFrameScan {
  const frames: ZstdFrameRange[] = [];
  let offset = 0;
  while (offset < buffer.length) {
    const start = offset;
    if (buffer.length - offset < 4) return { frames, tornStart: start };
    if (buffer.readUInt32LE(offset) !== ZSTD_MAGIC) {
      return {
        frames,
        failure: { offset: start, message: `invalid frame magic at byte ${start}` },
      };
    }
    offset += 4;

    if (offset >= buffer.length) return { frames, tornStart: start };
    const descriptor = buffer.readUInt8(offset);
    offset += 1;
    if ((descriptor & 0x08) !== 0) {
      return {
        frames,
        failure: { offset: offset - 1, message: `reserved frame-header bit at byte ${offset - 1}` },
      };
    }

    const contentSizeFlag = descriptor >>> 6;
    const singleSegment = (descriptor & 0x20) !== 0;
    const checksum = (descriptor & 0x04) !== 0;
    const dictionaryFlag = descriptor & 0x03;
    const dictionaryBytes = dictionaryFlag === 3 ? 4 : dictionaryFlag;
    const contentSizeBytes = contentSizeFlag === 0 ? (singleSegment ? 1 : 0) : 1 << contentSizeFlag;
    const remainingHeaderBytes = (singleSegment ? 0 : 1) + dictionaryBytes + contentSizeBytes;
    if (buffer.length - offset < remainingHeaderBytes) return { frames, tornStart: start };
    offset += remainingHeaderBytes;

    for (;;) {
      if (buffer.length - offset < 3) return { frames, tornStart: start };
      const blockHeader = buffer.readUIntLE(offset, 3);
      offset += 3;
      const lastBlock = (blockHeader & 1) !== 0;
      const blockType = (blockHeader >>> 1) & 0x03;
      const blockSize = blockHeader >>> 3;
      if (blockType === 0x03) {
        return {
          frames,
          failure: { offset: offset - 3, message: `reserved block type at byte ${offset - 3}` },
        };
      }
      const payloadBytes = blockType === 0x01 ? 1 : blockSize;
      if (buffer.length - offset < payloadBytes) return { frames, tornStart: start };
      offset += payloadBytes;
      if (lastBlock) break;
    }

    if (checksum) {
      if (buffer.length - offset < 4) return { frames, tornStart: start };
      offset += 4;
    }
    frames.push({ start, end: offset });
  }
  return { frames };
}

/**
 * Locate structurally complete Zstandard frames in a concatenated stream.
 * Invalid complete structure rejects; EOF inside the final frame reports its
 * start so the caller can truncate or salvage it.
 */
export function scanZstdFrames(buffer: Buffer): ZstdFrameScan {
  const scan = inspectZstdFrames(buffer);
  if (scan.failure !== undefined) throw corrupt(scan.failure.message);
  return scan;
}

/** Compress one independently decodable, checksummed frame. */
export async function compressZstdFrame(input: Buffer | string): Promise<Buffer> {
  return compress(input, CHECKSUM_OPTIONS);
}

/** Decompress one structurally complete frame. */
export function decompressZstdFrame(input: Buffer): Buffer {
  return zstdDecompressSync(input);
}

/**
 * Decode every complete frame in a concatenated journal buffer, in order.
 *
 * A journal is one frame per commit, so a reader that wants the committed records must
 * walk the frames. Decoding the whole buffer in one call is not enough: on older Node versions
 * (the declared engines floor) `zstdDecompressSync` stops at the first frame boundary,
 * while newer Node decodes concatenated frames as one stream. A single call would
 * therefore return only the header of any journal that has commits. A torn final frame
 * is ignored here; recovery owns repairing it.
 */
export function decompressZstdFrames(input: Buffer): Buffer {
  const scan = scanZstdFrames(input);
  return Buffer.concat(
    scan.frames.map((frame) => decompressZstdFrame(input.subarray(frame.start, frame.end))),
  );
}

/** Recover the readable prefix of a torn frame; only complete JSONL lines are usable. */
export async function decompressZstdPrefix(input: Buffer): Promise<Buffer> {
  return decompress(input, PREFIX_OPTIONS);
}

/** One physical byte span in a journal file. */
export type JournalRange = { readonly offset: number; readonly length: number };

/** A preparation-issued unit: the exact encoded span and the hash the scanner computed. */
export type JournalUnitRef = {
  readonly range: JournalRange;
  readonly encodedSha256: string;
};

/**
 * Bounds and accounting for positioned range work. Offsets/lengths are bytes; every read is
 * reported, including a short read, and every decode is charged separately.
 */
export type JournalRangeOptions = {
  readonly signal?: AbortSignal;
  readonly expectedFileBytes: number;
  readonly readChunkBytes: number;
  readonly maxEncodedUnitBytes: number;
  readonly maxDecodedUnitBytes: number;
  readonly onRead?: (event: { offset: number; requested: number; returned: number }) => void;
  readonly onDecode?: (event: { range: JournalRange; decodedBytes: number }) => void;
};

/** One scanner item. A corrupt/torn item ends the scan; it is not a unit. */
export type JournalRangeScanItem =
  | { readonly kind: "unit"; readonly unit: JournalUnitRef }
  | { readonly kind: "torn-tail"; readonly range: JournalRange }
  | { readonly kind: "corrupt"; readonly offset: number; readonly reason: string };

export type JournalRangeCode =
  | "JOURNAL_RANGE_INVALID"
  | "JOURNAL_RANGE_IO"
  | "JOURNAL_RANGE_CHANGED"
  | "JOURNAL_RANGE_CORRUPT"
  | "JOURNAL_RANGE_LIMIT"
  | "JOURNAL_RANGE_CANCELLED";

const RANGE_REASON_MAX = 400;

function rangeReason(reason: string): string {
  const printable = reason.replace(/[^\x20-\x7E]/g, " ");
  return printable.length <= RANGE_REASON_MAX
    ? printable
    : printable.slice(0, RANGE_REASON_MAX - 3) + "...";
}

/** A typed storage failure for positioned journal work. */
export class JournalRangeError extends Error {
  readonly code: JournalRangeCode;
  readonly file: string;
  readonly offset: number | undefined;
  readonly field: string | undefined;
  readonly reason: string;

  constructor(
    code: JournalRangeCode,
    file: string,
    reason: string,
    details: { offset?: number; field?: string; cause?: unknown } = {},
  ) {
    super(reason, details.cause === undefined ? undefined : { cause: details.cause });
    this.name = "JournalRangeError";
    this.code = code;
    this.file = file;
    this.offset = details.offset;
    this.field = details.field;
    this.reason = rangeReason(reason);
  }
}

class RangeEof extends Error {}

function rangeError(
  code: JournalRangeCode,
  file: string,
  reason: string,
  details: { offset?: number; field?: string; cause?: unknown } = {},
): JournalRangeError {
  return new JournalRangeError(code, file, reason, details);
}

function validatePositive(value: number, field: string, file: string): void {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw rangeError("JOURNAL_RANGE_INVALID", file, `${field} must be a positive safe integer`, {
      field,
    });
  }
}

function validateOptions(file: string, options: JournalRangeOptions): void {
  if (!Number.isSafeInteger(options.expectedFileBytes) || options.expectedFileBytes < 0) {
    throw rangeError(
      "JOURNAL_RANGE_INVALID",
      file,
      "expectedFileBytes must be a nonnegative safe integer",
      {
        field: "expectedFileBytes",
      },
    );
  }
  validatePositive(options.readChunkBytes, "readChunkBytes", file);
  validatePositive(options.maxEncodedUnitBytes, "maxEncodedUnitBytes", file);
  validatePositive(options.maxDecodedUnitBytes, "maxDecodedUnitBytes", file);
  if (options.readChunkBytes > options.maxEncodedUnitBytes) {
    throw rangeError(
      "JOURNAL_RANGE_INVALID",
      file,
      "readChunkBytes cannot exceed maxEncodedUnitBytes",
      {
        field: "readChunkBytes",
      },
    );
  }
}

function checkAbort(file: string, options: JournalRangeOptions): void {
  if (options.signal?.aborted === true) {
    throw rangeError("JOURNAL_RANGE_CANCELLED", file, "range work was cancelled");
  }
}

async function openRangeFile(
  file: string,
  options: JournalRangeOptions,
): Promise<{ handle: Awaited<ReturnType<typeof open>>; fileSize: number }> {
  checkAbort(file, options);
  let info;
  try {
    info = await stat(file);
  } catch (cause) {
    throw rangeError("JOURNAL_RANGE_CHANGED", file, "journal file is missing or unreadable", {
      cause,
    });
  }
  if (!info.isFile()) {
    throw rangeError("JOURNAL_RANGE_INVALID", file, "journal path is not a regular file");
  }
  if (info.size !== options.expectedFileBytes) {
    throw rangeError(
      "JOURNAL_RANGE_CHANGED",
      file,
      "journal length differs from the prepared length",
      {
        field: "expectedFileBytes",
      },
    );
  }
  try {
    return { handle: await open(file, "r"), fileSize: info.size };
  } catch (cause) {
    throw rangeError("JOURNAL_RANGE_IO", file, "cannot open the journal file", { cause });
  }
}

/** One bounded positional read; a short read is returned as-is and charged. */
async function readAt(
  handle: Awaited<ReturnType<typeof open>>,
  file: string,
  offset: number,
  length: number,
  options: JournalRangeOptions,
): Promise<Buffer> {
  checkAbort(file, options);
  const buffer = Buffer.allocUnsafe(length);
  let result;
  try {
    result = await handle.read(buffer, 0, length, offset);
  } catch (cause) {
    throw rangeError("JOURNAL_RANGE_IO", file, "positioned journal read failed", {
      offset,
      cause,
    });
  }
  options.onRead?.({ offset, requested: length, returned: result.bytesRead });
  if (result.bytesRead === 0) throw new RangeEof();
  return buffer.subarray(0, result.bytesRead);
}

/** Read exactly `length` bytes in bounded calls. */
async function readExact(
  handle: Awaited<ReturnType<typeof open>>,
  file: string,
  offset: number,
  length: number,
  options: JournalRangeOptions,
): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let position = offset;
  let remaining = length;
  while (remaining > 0) {
    checkAbort(file, options);
    const request = Math.min(remaining, options.readChunkBytes);
    const chunk = await readAt(handle, file, position, request, options);
    chunks.push(chunk);
    position += chunk.length;
    remaining -= chunk.length;
  }
  return chunks.length === 1 ? chunks[0]! : Buffer.concat(chunks, length);
}

async function* scanZstd(
  handle: Awaited<ReturnType<typeof open>>,
  file: string,
  bytes: number,
  options: JournalRangeOptions,
): AsyncGenerator<JournalRangeScanItem> {
  let offset = 0;
  while (offset < bytes) {
    checkAbort(file, options);
    const start = offset;
    const hash = createHash("sha256");
    const read = async (length: number): Promise<Buffer> => {
      if (offset - start + length > options.maxEncodedUnitBytes) {
        throw rangeError("JOURNAL_RANGE_LIMIT", file, "encoded unit exceeds maxEncodedUnitBytes", {
          offset: start,
          field: "maxEncodedUnitBytes",
        });
      }
      const chunk = await readExact(handle, file, offset, length, options);
      offset += chunk.length;
      hash.update(chunk);
      return chunk;
    };
    try {
      const magic = await read(4);
      if (magic.readUInt32LE(0) !== ZSTD_MAGIC) {
        yield {
          kind: "corrupt",
          offset: start,
          reason: `invalid frame magic at byte ${String(start)}`,
        };
        return;
      }
      const descriptor = (await read(1)).readUInt8(0);
      if ((descriptor & 0x08) !== 0) {
        yield {
          kind: "corrupt",
          offset: offset - 1,
          reason: `reserved frame-header bit at byte ${String(offset - 1)}`,
        };
        return;
      }
      const contentSizeFlag = descriptor >>> 6;
      const singleSegment = (descriptor & 0x20) !== 0;
      const checksum = (descriptor & 0x04) !== 0;
      const dictionaryFlag = descriptor & 0x03;
      const dictionaryBytes = dictionaryFlag === 3 ? 4 : dictionaryFlag;
      const contentSizeBytes =
        contentSizeFlag === 0 ? (singleSegment ? 1 : 0) : 1 << contentSizeFlag;
      const headerBytes = (singleSegment ? 0 : 1) + dictionaryBytes + contentSizeBytes;
      if (headerBytes > 0) await read(headerBytes);
      for (;;) {
        const blockHeader = (await read(3)).readUIntLE(0, 3);
        const lastBlock = (blockHeader & 1) !== 0;
        const blockType = (blockHeader >>> 1) & 0x03;
        const blockSize = blockHeader >>> 3;
        if (blockType === 0x03) {
          yield {
            kind: "corrupt",
            offset: offset - 3,
            reason: `reserved block type at byte ${String(offset - 3)}`,
          };
          return;
        }
        const payloadBytes = blockType === 0x01 ? 1 : blockSize;
        if (payloadBytes > 0) await read(payloadBytes);
        if (lastBlock) break;
      }
      if (checksum) await read(4);
      const length = offset - start;
      if (length > options.maxEncodedUnitBytes) {
        throw rangeError("JOURNAL_RANGE_LIMIT", file, "encoded unit exceeds maxEncodedUnitBytes", {
          offset: start,
          field: "maxEncodedUnitBytes",
        });
      }
      yield {
        kind: "unit",
        unit: { range: { offset: start, length }, encodedSha256: hash.digest("hex") },
      };
    } catch (error) {
      if (error instanceof RangeEof) {
        yield {
          kind: "torn-tail",
          range: { offset: start, length: Math.max(0, bytes - start) },
        };
        return;
      }
      if (error instanceof JournalRangeError) {
        if (error.code === "JOURNAL_RANGE_CORRUPT") {
          yield {
            kind: "corrupt",
            offset: error.offset ?? start,
            reason: error.reason,
          };
          return;
        }
        if (error.code === "JOURNAL_RANGE_LIMIT" || error.code === "JOURNAL_RANGE_CANCELLED") {
          throw error;
        }
      }
      throw error;
    }
  }
}

async function* scanPlain(
  handle: Awaited<ReturnType<typeof open>>,
  file: string,
  bytes: number,
  options: JournalRangeOptions,
): AsyncGenerator<JournalRangeScanItem> {
  let fileOffset = 0;
  let bufferStart = 0;
  let pending: Buffer = Buffer.alloc(0);
  let hashed: Buffer = Buffer.alloc(0);
  while (fileOffset < bytes || pending.length > 0) {
    checkAbort(file, options);
    if (pending.length === 0) {
      const request = Math.min(options.readChunkBytes, bytes - fileOffset);
      const chunk = await readAt(handle, file, fileOffset, request, options);
      fileOffset += chunk.length;
      pending = chunk;
      bufferStart = fileOffset - pending.length;
    }
    const newline = pending.indexOf(0x0a);
    if (newline >= 0) {
      const unitBytes = pending.subarray(0, newline + 1);
      const all = hashed.length === 0 ? unitBytes : Buffer.concat([hashed, unitBytes]);
      const length = bufferStart + newline + 1 - (bufferStart - hashed.length);
      const offset = bufferStart - hashed.length;
      if (length > options.maxEncodedUnitBytes) {
        throw rangeError("JOURNAL_RANGE_LIMIT", file, "encoded unit exceeds maxEncodedUnitBytes", {
          offset,
          field: "maxEncodedUnitBytes",
        });
      }
      pending = pending.subarray(newline + 1);
      const nextStart = bufferStart + newline + 1;
      bufferStart = nextStart;
      hashed = Buffer.alloc(0);
      yield {
        kind: "unit",
        unit: {
          range: { offset, length },
          encodedSha256: createHash("sha256").update(all).digest("hex"),
        },
      };
      continue;
    }
    if (fileOffset >= bytes) {
      const length = pending.length + hashed.length;
      yield {
        kind: "torn-tail",
        range: { offset: bufferStart - hashed.length, length },
      };
      return;
    }
    if (pending.length + hashed.length > options.maxEncodedUnitBytes) {
      throw rangeError("JOURNAL_RANGE_LIMIT", file, "encoded unit exceeds maxEncodedUnitBytes", {
        offset: bufferStart - hashed.length,
        field: "maxEncodedUnitBytes",
      });
    }
    hashed = hashed.length === 0 ? pending : Buffer.concat([hashed, pending]);
    pending = Buffer.alloc(0);
  }
}

/**
 * Scan complete physical units in a plain or Zstandard journal. Scanning is preparation: it
 * reads/hashes complete units and never treats a torn suffix as a unit. I/O failures throw;
 * structural damage is yielded as one corrupt item, then the scan ends.
 */
export async function* scanJournalRanges(
  file: string,
  encoding: "none" | "zstd",
  options: JournalRangeOptions,
): AsyncGenerator<JournalRangeScanItem> {
  validateOptions(file, options);
  const { handle, fileSize } = await openRangeFile(file, options);
  try {
    if (encoding === "zstd") {
      yield* scanZstd(handle, file, fileSize, options);
    } else {
      yield* scanPlain(handle, file, fileSize, options);
    }
  } finally {
    await handle.close().catch(() => {});
  }
}

function validateUnit(file: string, unit: JournalUnitRef, options: JournalRangeOptions): void {
  if (!Number.isSafeInteger(unit.range.offset) || unit.range.offset < 0) {
    throw rangeError(
      "JOURNAL_RANGE_INVALID",
      file,
      "unit offset must be a nonnegative safe integer",
      {
        field: "offset",
      },
    );
  }
  validatePositive(unit.range.length, "length", file);
  if (!/^[0-9a-f]{64}$/.test(unit.encodedSha256)) {
    throw rangeError(
      "JOURNAL_RANGE_INVALID",
      file,
      "unit encodedSha256 must be lowercase SHA-256",
      {
        field: "encodedSha256",
      },
    );
  }
  if (unit.range.offset + unit.range.length > options.expectedFileBytes) {
    throw rangeError("JOURNAL_RANGE_INVALID", file, "unit range exceeds expectedFileBytes", {
      field: "range",
    });
  }
  if (unit.range.length > options.maxEncodedUnitBytes) {
    throw rangeError("JOURNAL_RANGE_LIMIT", file, "unit exceeds maxEncodedUnitBytes", {
      field: "maxEncodedUnitBytes",
    });
  }
}

function normalizeUnits(
  file: string,
  units: readonly JournalUnitRef[],
  options: JournalRangeOptions,
): JournalUnitRef[] {
  const normalized = units.map((unit) => {
    validateUnit(file, unit, options);
    return unit;
  });
  normalized.sort((left, right) => left.range.offset - right.range.offset);
  const result: JournalUnitRef[] = [];
  for (const unit of normalized) {
    const previous = result.at(-1);
    if (previous === undefined) {
      result.push(unit);
      continue;
    }
    if (
      previous.range.offset === unit.range.offset &&
      previous.range.length === unit.range.length
    ) {
      if (previous.encodedSha256 !== unit.encodedSha256) {
        throw rangeError("JOURNAL_RANGE_INVALID", file, "duplicate range has a different hash", {
          field: "encodedSha256",
        });
      }
      continue;
    }
    if (unit.range.offset < previous.range.offset + previous.range.length) {
      throw rangeError("JOURNAL_RANGE_INVALID", file, "unit ranges overlap", { field: "range" });
    }
    result.push(unit);
  }
  return result;
}

function decodeUnit(
  file: string,
  encoding: "none" | "zstd",
  encoded: Buffer,
  unit: JournalUnitRef,
  options: JournalRangeOptions,
): Buffer {
  let decoded: Buffer;
  if (encoding === "none") {
    decoded = encoded;
  } else {
    let scan: ZstdFrameScan;
    try {
      scan = inspectZstdFrames(encoded);
    } catch (cause) {
      throw rangeError("JOURNAL_RANGE_CORRUPT", file, "cannot inspect the unit frame", {
        offset: unit.range.offset,
        cause,
      });
    }
    if (
      scan.failure !== undefined ||
      scan.tornStart !== undefined ||
      scan.frames.length !== 1 ||
      scan.frames[0]!.start !== 0 ||
      scan.frames[0]!.end !== encoded.length
    ) {
      throw rangeError("JOURNAL_RANGE_CORRUPT", file, "unit is not exactly one complete frame", {
        offset: unit.range.offset,
      });
    }
    try {
      decoded = zstdDecompressSync(encoded, { maxOutputLength: options.maxDecodedUnitBytes });
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code === "ERR_BUFFER_TOO_LARGE") {
        throw rangeError("JOURNAL_RANGE_LIMIT", file, "decoded unit exceeds maxDecodedUnitBytes", {
          offset: unit.range.offset,
          field: "maxDecodedUnitBytes",
        });
      }
      throw rangeError("JOURNAL_RANGE_CORRUPT", file, "unit checksum or frame decode failed", {
        offset: unit.range.offset,
        cause: error,
      });
    }
  }
  if (decoded.length > options.maxDecodedUnitBytes) {
    throw rangeError("JOURNAL_RANGE_LIMIT", file, "decoded unit exceeds maxDecodedUnitBytes", {
      offset: unit.range.offset,
      field: "maxDecodedUnitBytes",
    });
  }
  options.onDecode?.({ range: unit.range, decodedBytes: decoded.length });
  return decoded;
}

/**
 * Read only the supplied preparation-issued units, in physical order, with bounded short
 * reads. The reader verifies each encoded hash before decode and never probes a boundary
 * outside the supplied spans.
 */
export async function* readJournalRanges(
  file: string,
  encoding: "none" | "zstd",
  units: readonly JournalUnitRef[],
  options: JournalRangeOptions,
): AsyncGenerator<{ readonly unit: JournalUnitRef; readonly decoded: Buffer }> {
  validateOptions(file, options);
  const normalized = normalizeUnits(file, units, options);
  const { handle } = await openRangeFile(file, options);
  try {
    for (const unit of normalized) {
      checkAbort(file, options);
      const encoded = await readExact(handle, file, unit.range.offset, unit.range.length, options);
      const actual = createHash("sha256").update(encoded).digest("hex");
      if (actual !== unit.encodedSha256) {
        throw rangeError("JOURNAL_RANGE_INVALID", file, "unit encoded hash does not match", {
          offset: unit.range.offset,
          field: "encodedSha256",
        });
      }
      yield { unit, decoded: decodeUnit(file, encoding, encoded, unit, options) };
    }
  } catch (error) {
    if (error instanceof RangeEof) {
      throw rangeError("JOURNAL_RANGE_CHANGED", file, "unexpected EOF during a unit read");
    }
    throw error;
  } finally {
    await handle.close().catch(() => {});
  }
}
