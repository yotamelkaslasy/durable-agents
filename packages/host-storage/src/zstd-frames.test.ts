import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  JournalRangeError,
  compressZstdFrame,
  decompressZstdFrame,
  decompressZstdFrames,
  decompressZstdPrefix,
  readJournalRanges,
  scanJournalRanges,
  scanZstdFrames,
  type JournalRangeOptions,
  type JournalUnitRef,
} from "./zstd-frames.js";

test("concatenated frames decode independently and preserve boundaries", async () => {
  const first = await compressZstdFrame('{"a":1}\n');
  const second = await compressZstdFrame('{"b":2}\n');
  const joined = Buffer.concat([first, second]);
  const scan = scanZstdFrames(joined);
  assert.equal(scan.frames.length, 2);
  assert.equal(scan.tornStart, undefined);
  assert.equal(
    decompressZstdFrame(joined.subarray(scan.frames[0]!.start, scan.frames[0]!.end)).toString(),
    '{"a":1}\n',
  );
  assert.equal(
    decompressZstdFrame(joined.subarray(scan.frames[1]!.start, scan.frames[1]!.end)).toString(),
    '{"b":2}\n',
  );
});

// Older Node versions' `zstdDecompressSync` stops at the first frame boundary (newer Node decodes
// concatenated frames as one stream), so the one-pass reader must walk the frames itself.
test("one pass decodes every concatenated frame, not only the first", async () => {
  const frames = [
    await compressZstdFrame('{"type":"header"}\n'),
    await compressZstdFrame('{"type":"commit","seq":1}\n'),
    await compressZstdFrame('{"type":"commit","seq":2}\n'),
  ];
  assert.equal(
    decompressZstdFrames(Buffer.concat(frames)).toString(),
    '{"type":"header"}\n{"type":"commit","seq":1}\n{"type":"commit","seq":2}\n',
  );
});

test("a truncated final frame is reported as torn and its prefix decodes", async () => {
  const frame = await compressZstdFrame('{"line":"complete-value"}\n');
  const torn = frame.subarray(0, frame.length - 2);
  const scan = scanZstdFrames(torn);
  assert.equal(scan.frames.length, 0);
  assert.equal(scan.tornStart, 0);
  const prefix = await decompressZstdPrefix(torn);
  assert.ok(prefix.toString().startsWith('{"line":'));
});

test("invalid frame magic is corruption, not a torn frame", () => {
  assert.throws(() => scanZstdFrames(Buffer.from("not a zstd frame")), /invalid frame magic/);
});

test("a checksum failure inside a complete frame rejects on decompress", async () => {
  const frame = await compressZstdFrame('{"a":1}\n');
  const corrupt = Buffer.from(frame);
  const last = corrupt.length - 1;
  corrupt.writeUInt8(corrupt.readUInt8(last) ^ 0xff, last);
  assert.throws(() => decompressZstdFrame(corrupt));
});

async function rangeFixture(
  contents: Buffer,
): Promise<{ readonly directory: string; readonly file: string }> {
  const directory = await mkdtemp(join(tmpdir(), "da-range-"));
  const file = join(directory, "journal.bin");
  await writeFile(file, contents, { mode: 0o600 });
  return { directory, file };
}

function rangeOptions(
  expectedFileBytes: number,
  overrides: Partial<JournalRangeOptions> = {},
): JournalRangeOptions {
  return {
    expectedFileBytes,
    readChunkBytes: 3,
    maxEncodedUnitBytes: 1_048_576,
    maxDecodedUnitBytes: 1_048_576,
    ...overrides,
  };
}

async function unitsOf(
  file: string,
  encoding: "none" | "zstd",
  expected: number,
): Promise<JournalUnitRef[]> {
  const units: JournalUnitRef[] = [];
  for await (const item of scanJournalRanges(file, encoding, rangeOptions(expected))) {
    if (item.kind !== "unit") throw new Error(`unexpected ${item.kind}`);
    units.push(item.unit);
  }
  return units;
}

test("range scan yields exact zstd units and read decodes only them", async () => {
  const first = await compressZstdFrame('{"a":1}\n');
  const second = await compressZstdFrame('{"b":2}\n');
  const bytes = Buffer.concat([first, second]);
  const { directory, file } = await rangeFixture(bytes);
  try {
    const units = await unitsOf(file, "zstd", bytes.length);
    assert.deepEqual(
      units.map((unit) => unit.range),
      [
        { offset: 0, length: first.length },
        { offset: first.length, length: second.length },
      ],
    );
    assert.equal(units[0]!.encodedSha256, createHash("sha256").update(first).digest("hex"));
    const reads: { offset: number; requested: number; returned: number }[] = [];
    const decodes: number[] = [];
    const decoded: string[] = [];
    for await (const item of readJournalRanges(file, "zstd", units, {
      ...rangeOptions(bytes.length),
      onRead: (event) => reads.push(event),
      onDecode: (event) => decodes.push(event.decodedBytes),
    })) {
      decoded.push(item.decoded.toString());
    }
    assert.deepEqual(decoded, ['{"a":1}\n', '{"b":2}\n']);
    assert.ok(reads.length > 0);
    assert.equal(
      decodes.reduce((sum, value) => sum + value, 0),
      16,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("plain range scan keeps newline units and reports a torn suffix", async () => {
  const complete = Buffer.from("one\ntwo\n");
  const { directory, file } = await rangeFixture(complete);
  try {
    const units = await unitsOf(file, "none", complete.length);
    assert.deepEqual(
      units.map((unit) => unit.range),
      [
        { offset: 0, length: 4 },
        { offset: 4, length: 4 },
      ],
    );
    const items = [];
    for await (const item of scanJournalRanges(file, "none", rangeOptions(complete.length))) {
      items.push(item);
    }
    assert.equal(items.length, 2);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }

  const torn = Buffer.from("one\ntwo");
  const second = await rangeFixture(torn);
  try {
    const items = [];
    for await (const item of scanJournalRanges(second.file, "none", rangeOptions(torn.length))) {
      items.push(item);
    }
    assert.equal(items[0]?.kind, "unit");
    assert.deepEqual(items[1], { kind: "torn-tail", range: { offset: 4, length: 3 } });
  } finally {
    await rm(second.directory, { recursive: true, force: true });
  }
});

test("an empty journal has no units and invalid magic is one corrupt item", async () => {
  const empty = await rangeFixture(Buffer.alloc(0));
  try {
    const items = [];
    for await (const item of scanJournalRanges(empty.file, "zstd", rangeOptions(0)))
      items.push(item);
    assert.deepEqual(items, []);
  } finally {
    await rm(empty.directory, { recursive: true, force: true });
  }

  const corrupt = await rangeFixture(Buffer.from("not a frame"));
  try {
    const items = [];
    for await (const item of scanJournalRanges(corrupt.file, "zstd", rangeOptions(11)))
      items.push(item);
    assert.equal(items.length, 1);
    assert.equal(items[0]?.kind, "corrupt");
  } finally {
    await rm(corrupt.directory, { recursive: true, force: true });
  }
});

test("range reads refuse changed lengths, bad hashes, overlaps and decode bombs", async () => {
  const frame = await compressZstdFrame("x".repeat(1024));
  const { directory, file } = await rangeFixture(frame);
  try {
    const unit: JournalUnitRef = {
      range: { offset: 0, length: frame.length },
      encodedSha256: createHash("sha256").update(frame).digest("hex"),
    };
    await assert.rejects(
      (async () => {
        for await (const _item of scanJournalRanges(file, "zstd", rangeOptions(frame.length + 1))) {
          void _item;
        }
      })(),
      (error: unknown) =>
        error instanceof JournalRangeError && error.code === "JOURNAL_RANGE_CHANGED",
    );
    await assert.rejects(
      (async () => {
        for await (const _item of readJournalRanges(
          file,
          "zstd",
          [unit],
          rangeOptions(frame.length, {
            maxDecodedUnitBytes: 10,
          }),
        )) {
          void _item;
        }
      })(),
      (error: unknown) =>
        error instanceof JournalRangeError && error.code === "JOURNAL_RANGE_LIMIT",
    );
    await assert.rejects(
      (async () => {
        for await (const _item of readJournalRanges(
          file,
          "zstd",
          [{ ...unit, encodedSha256: "0".repeat(64) }],
          rangeOptions(frame.length),
        )) {
          void _item;
        }
      })(),
      (error: unknown) =>
        error instanceof JournalRangeError && error.code === "JOURNAL_RANGE_INVALID",
    );
    await assert.rejects(
      (async () => {
        for await (const _item of readJournalRanges(
          file,
          "zstd",
          [unit, { ...unit, range: { offset: 1, length: frame.length - 1 } }],
          rangeOptions(frame.length),
        )) {
          void _item;
        }
      })(),
      (error: unknown) =>
        error instanceof JournalRangeError && error.code === "JOURNAL_RANGE_INVALID",
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("a selected later unit causes no reads outside its own span", async () => {
  const first = await compressZstdFrame('{"first":1}\n');
  const second = await compressZstdFrame('{"second":2}\n');
  const bytes = Buffer.concat([first, second]);
  const { directory, file } = await rangeFixture(bytes);
  try {
    const units = await unitsOf(file, "zstd", bytes.length);
    const events: { offset: number; requested: number; returned: number }[] = [];
    for await (const _item of readJournalRanges(file, "zstd", [units[1]!], {
      ...rangeOptions(bytes.length),
      onRead: (event) => events.push(event),
    })) {
      void _item;
    }
    assert.ok(events.length > 0);
    assert.ok(
      events.every(
        (event) => event.offset >= first.length && event.offset + event.returned <= bytes.length,
      ),
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("range cancellation is typed and distinct from exhaustion", async () => {
  const frame = await compressZstdFrame("data\n");
  const { directory, file } = await rangeFixture(frame);
  try {
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(
      (async () => {
        for await (const _item of scanJournalRanges(
          file,
          "zstd",
          rangeOptions(frame.length, {
            signal: controller.signal,
          }),
        )) {
          void _item;
        }
      })(),
      (error: unknown) =>
        error instanceof JournalRangeError && error.code === "JOURNAL_RANGE_CANCELLED",
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
