import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { after, test } from "node:test";
import type { ToolResultMessage } from "@earendil-works/pi-ai";
import {
  READ_IMAGE_MODEL_UNSUPPORTED,
  READ_INVALID_ARGUMENT,
  READ_LIMIT,
  READ_NOT_FOUND,
  READ_NOT_TEXT,
} from "@durable-agents/host-tools";
import { MOCK_MODEL_ID, type MockModelsOptions } from "../testing/mock-models.js";
import {
  cleanupTempDirs,
  openToolHarness,
  scripted,
  tempDir,
  textOf,
  toolTurn,
} from "./test-harness.js";

/**
 * The read envelope over the real harness: a text read's model channel is upstream's
 * `<path>/<type>/<content>` frame with numbered rows and a continuation/EOF footer, its details
 * carry the same window as `lines: [{ number, text }]` beside `totalLines` and Pi's own
 * `truncation` record, and malformed windows, offsets past EOF and binary files are typed refusals.
 */

after(cleanupTempDirs);

/** A valid 1x1 PNG; Pi's read routes it to the image branch rather than failing. */
const PIXEL_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function details(result: ToolResultMessage | undefined): Record<string, unknown> {
  return (result?.details ?? {}) as Record<string, unknown>;
}

/** The exact envelope grammar, so an assertion states only its body. */
function envelope(path: string, body: string): string {
  return `<path>${path}</path>\n<type>file</type>\n<content>\n${body}\n</content>`;
}

test("a windowed read renders the envelope and records its numbered rows", async () => {
  const workspace = await tempDir();
  await writeFile(join(workspace, "five.txt"), "l1\nl2\nl3\nl4\nl5\n", "utf8");
  const harness = await openToolHarness({
    workspace,
    reply: scripted([
      toolTurn("read", { path: "five.txt", offset: 2, limit: 2 }, "windowed-read"),
      "done",
      toolTurn("read", { path: "five.txt", offset: 3 }, "offset-only-read"),
      "done",
    ]),
  });
  try {
    await harness.run("windowed", "read-details-windowed");
    await harness.run("offset only", "read-details-offset");
    const results = await harness.toolResults();
    const windowed = results[0];
    assert.ok(windowed);
    assert.notEqual(windowed.isError, true);
    // Pi's own continuation diagnostic is replaced by the envelope's footer.
    assert.equal(
      textOf(windowed),
      envelope("five.txt", "2: l2\n3: l3\n\n(Showing lines 2-3 of 5. Use offset=4 to continue.)"),
    );
    assert.deepEqual(details(windowed), {
      lines: [
        { number: 2, text: "l2" },
        { number: 3, text: "l3" },
      ],
      totalLines: 5,
    });

    const offsetOnly = results[1];
    assert.ok(offsetOnly);
    assert.notEqual(offsetOnly.isError, true);
    assert.equal(
      textOf(offsetOnly),
      envelope("five.txt", "3: l3\n4: l4\n5: l5\n\n(End of file - total 5 lines)"),
    );
    assert.deepEqual(details(offsetOnly), {
      lines: [
        { number: 3, text: "l3" },
        { number: 4, text: "l4" },
        { number: 5, text: "l5" },
      ],
      totalLines: 5,
    });
  } finally {
    await harness.close();
  }
});

test("a full read renders the envelope with its own line count", async () => {
  const workspace = await tempDir();
  await writeFile(join(workspace, "three.txt"), "one\ntwo\nthree\n", "utf8");
  await writeFile(join(workspace, "unterminated.txt"), "one\ntwo", "utf8");
  await writeFile(join(workspace, "empty.txt"), "", "utf8");
  const harness = await openToolHarness({
    workspace,
    reply: scripted([
      toolTurn("read", { path: "three.txt" }, "full-read"),
      "done",
      toolTurn("read", { path: "unterminated.txt" }, "unterminated-read"),
      "done",
      toolTurn("read", { path: "empty.txt" }, "empty-read"),
      "done",
    ]),
  });
  try {
    await harness.run("full", "read-details-full");
    await harness.run("unterminated", "read-details-unterminated");
    await harness.run("empty", "read-details-empty");
    const results = await harness.toolResults();

    const full = results[0];
    assert.ok(full);
    assert.notEqual(full.isError, true);
    assert.equal(
      textOf(full),
      envelope("three.txt", "1: one\n2: two\n3: three\n\n(End of file - total 3 lines)"),
    );
    assert.deepEqual(details(full), {
      lines: [
        { number: 1, text: "one" },
        { number: 2, text: "two" },
        { number: 3, text: "three" },
      ],
      totalLines: 3,
    });

    // Without the trailing newline the last partial line counts too.
    const unterminated = results[1];
    assert.ok(unterminated);
    assert.equal(
      textOf(unterminated),
      envelope("unterminated.txt", "1: one\n2: two\n\n(End of file - total 2 lines)"),
    );
    assert.equal(details(unterminated)["totalLines"], 2);

    // An empty file is a read of zero lines: the envelope is the footer alone.
    const empty = results[2];
    assert.ok(empty);
    assert.equal(textOf(empty), envelope("empty.txt", "(End of file - total 0 lines)"));
    assert.deepEqual(details(empty), { lines: [], totalLines: 0 });
  } finally {
    await harness.close();
  }
});

test("a read truncated by Pi's own line cap keeps both the record and the envelope", async () => {
  const workspace = await tempDir();
  // Short lines, so the 2000-line cap is what ends Pi's window and the footer names the total.
  const line = "line";
  await writeFile(join(workspace, "long.txt"), `${line}\n`.repeat(2500), "utf8");
  const harness = await openToolHarness({
    workspace,
    reply: scripted([toolTurn("read", { path: "long.txt" }, "truncated-read")]),
  });
  try {
    await harness.run("truncated", "read-details-truncated");
    const result = (await harness.toolResults())[0];
    assert.ok(result);
    assert.notEqual(result.isError, true);
    const record = details(result);
    // Pi's cut survives; the host's count is display lines, not newlines.
    assert.equal(typeof record["truncation"], "object");
    const truncation = record["truncation"] as Record<string, unknown>;
    assert.equal(truncation["truncated"], true);
    assert.equal(truncation["truncatedBy"], "lines");
    assert.equal(record["totalLines"], 2500);
    const rows = record["lines"] as readonly { number: number; text: string }[];
    assert.equal(rows.length, READ_LIMIT);
    assert.deepEqual(rows[0], { number: 1, text: line });
    assert.deepEqual(rows.at(-1), { number: READ_LIMIT, text: line });
    // The wrapper renders the generated rows and the continuation footer; the harness's own
    // 2000-line output retention then keeps the beginning of a maximal 2000-row read, so the
    // real-harness assertion is the envelope's head plus the structured window.
    assert.equal(
      textOf(result).startsWith(
        `<path>long.txt</path>\n<type>file</type>\n<content>\n1: line\n2: line\n`,
      ),
      true,
    );
  } finally {
    await harness.close();
  }
});

test("an image read records its mime type, decoded size and dimensions, and no line count", async () => {
  const workspace = await tempDir();
  // A valid 1x1 PNG, so the read routes to the image branch rather than failing.
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  );
  await writeFile(join(workspace, "pixel.png"), png);
  const harness = await openToolHarness({
    workspace,
    reply: scripted([toolTurn("read", { path: "pixel.png" }, "image-read")]),
  });
  try {
    await harness.run("image", "read-details-image");
    const result = (await harness.toolResults())[0];
    assert.ok(result);
    assert.notEqual(result.isError, true);
    // The model channel keeps the image block itself; the committed details carry the fact
    // only — the block's mime type, its decoded size measured from the base64 length, and the
    // 1x1 pixel size its own IHDR declares.
    assert.equal(
      result.content.some((block) => block.type === "image"),
      true,
    );
    const fact = details(result)["image"] as Record<string, unknown>;
    assert.deepEqual(fact, {
      mimeType: "image/png",
      bytes: png.byteLength,
      width: 1,
      height: 1,
    });
    assert.deepEqual(Object.keys(fact).sort(), ["bytes", "height", "mimeType", "width"]);
    assert.equal(JSON.stringify(result.details).includes(png.toString("base64")), false);
    assert.equal(details(result)["totalLines"], undefined);
  } finally {
    await harness.close();
  }
});

test("a text-only route's image read is a real typed refusal", async () => {
  // The catalog's declared modalities are the gate's only input: with the scripted model
  // declaring text only, the real harness assembly refuses the image result after Pi's read.
  const workspace = await tempDir();
  await writeFile(join(workspace, "pixel.png"), Buffer.from(PIXEL_PNG, "base64"));
  const harness = await openToolHarness({
    workspace,
    reply: scripted([toolTurn("read", { path: "pixel.png" }, "text-only-image-read")]),
    modelInput: ["text"],
  });
  try {
    await harness.run("read the image", "read-details-text-only-image");
    const result = (await harness.toolResults())[0];
    assert.ok(result);
    assert.equal(result.isError, true);
    const record = details(result);
    assert.equal(record["code"], READ_IMAGE_MODEL_UNSUPPORTED);
    assert.equal(record["path"], "pixel.png");
    assert.equal(
      record["error"],
      `cannot read "pixel.png" as an image: model "${MOCK_MODEL_ID}" does not declare image input; switch to an image-capable model to read images`,
    );
    // The committed result is the refusal, not the block: no image bytes reach the session log.
    assert.equal(
      result.content.some((block) => block.type === "image"),
      false,
    );
    assert.equal(JSON.stringify(result.details).includes(PIXEL_PNG), false);
  } finally {
    await harness.close();
  }
});

test("an image block in a tool result reaches the model request", async () => {
  const workspace = await tempDir();
  await writeFile(join(workspace, "pixel.png"), Buffer.from(PIXEL_PNG, "base64"));
  // The scripted reply receives the provider's `TranscriptContext` (the mock's `lastUserText`
  // only returns user text), so the second request inspects the assembled messages directly.
  let requests = 0;
  let sawImage: boolean | null = null;
  const reply: NonNullable<MockModelsOptions["reply"]> = (_prompt, context) => {
    requests += 1;
    if (requests === 1) return toolTurn("read", { path: "pixel.png" }, "image-block-read");
    sawImage =
      context !== undefined &&
      context.messages.some(
        (message) =>
          message.role === "toolResult" &&
          message.toolName === "read" &&
          // The exact payload, not just any image block: this is the PNG the read returned.
          message.content.some((block) => block.type === "image" && block.data === PIXEL_PNG),
      );
    return sawImage ? "saw-image" : "no-image";
  };
  const harness = await openToolHarness({ workspace, reply });
  try {
    await harness.run("read the image", "read-details-image-block");
    assert.equal(requests, 2, "the run made exactly the tool-call request and the answer");
    // The committed tool result carries the block...
    const result = (await harness.toolResults())[0];
    assert.ok(result);
    assert.equal(
      result.content.some((block) => block.type === "image"),
      true,
    );
    // ...and the next model request received it. False would mean the harness assembly strips
    // the block before the provider adapters see it.
    assert.equal(sawImage, true, "the model request must carry the tool result's image block");
  } finally {
    await harness.close();
  }
});

test("an image path outside the workspace is refused by the execution environment", async () => {
  // A real PNG outside the harness's bound workspace: if the read path used node:fs it would
  // return this image; the confined environment refuses the resolved path instead, which is
  // what proves the read (and the image block's bytes) go through `api.env`.
  const workspace = await tempDir();
  const outside = await tempDir("da-tools-outside-");
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  );
  await writeFile(join(outside, "outside.png"), png);
  const harness = await openToolHarness({
    workspace,
    reply: scripted([
      toolTurn("read", { path: `../${basename(outside)}/outside.png` }, "outside-read"),
    ]),
  });
  try {
    await harness.run("outside", "read-details-image-outside");
    const result = (await harness.toolResults())[0];
    assert.ok(result);
    assert.equal(result.isError, true);
    // No image block and no committed fact: the environment refused before Pi produced one.
    assert.equal(
      result.content.some((block) => block.type === "image"),
      false,
    );
    assert.equal(details(result)["image"], undefined);
    assert.match(textOf(result), /outside the session workspace/);
  } finally {
    await harness.close();
  }
});

test("a binary file is a typed FS_NOT_TEXT refusal, not mojibake", async () => {
  const workspace = await tempDir();
  await writeFile(join(workspace, "data.bin"), Buffer.from([0x61, 0x00, 0x62]));
  const harness = await openToolHarness({
    workspace,
    reply: scripted([toolTurn("read", { path: "data.bin" }, "binary-read")]),
  });
  try {
    await harness.run("binary", "read-details-binary");
    const result = (await harness.toolResults())[0];
    assert.ok(result);
    assert.equal(result.isError, true);
    const record = details(result);
    assert.equal(record["code"], READ_NOT_TEXT);
    assert.equal(record["path"], "data.bin");
    const message = String(record["error"]);
    assert.match(message, /Cannot read "data\.bin": binary file/);
    assert.match(message, /Use bash/);
    // The model channel is the refusal, never the decoded replacement characters.
    assert.equal(textOf(result), message);
    assert.equal(textOf(result).includes("\uFFFD"), false);
  } finally {
    await harness.close();
  }
});

test("an offset past EOF is a typed FS_NOT_FOUND refusal naming the count", async () => {
  const workspace = await tempDir();
  await writeFile(join(workspace, "five.txt"), "l1\nl2\nl3\nl4\nl5\n", "utf8");
  const harness = await openToolHarness({
    workspace,
    reply: scripted([toolTurn("read", { path: "five.txt", offset: 6 }, "past-eof-read")]),
  });
  try {
    await harness.run("past eof", "read-details-past-eof");
    const result = (await harness.toolResults())[0];
    assert.ok(result);
    assert.equal(result.isError, true);
    assert.equal(details(result)["code"], READ_NOT_FOUND);
    assert.equal(textOf(result), 'offset 6 is out of range for "five.txt" (5 lines)');
  } finally {
    await harness.close();
  }
});

test("a malformed window is a typed FS_INVALID_ARGUMENT refusal", async () => {
  const workspace = await tempDir();
  await writeFile(join(workspace, "notes.txt"), "one\ntwo\n", "utf8");
  const harness = await openToolHarness({
    workspace,
    reply: scripted([
      toolTurn("read", { path: "notes.txt", offset: 0 }, "zero-offset"),
      "done",
      toolTurn("read", { path: "notes.txt", limit: READ_LIMIT + 1 }, "over-cap-limit"),
      "done",
      toolTurn("read", { path: "notes.txt", offset: 1.5 }, "fractional-offset"),
      "done",
    ]),
  });
  try {
    await harness.run("zero", "read-details-zero");
    await harness.run("over cap", "read-details-over-cap");
    await harness.run("fractional", "read-details-fractional");
    const results = await harness.toolResults();

    for (const result of results) {
      assert.ok(result);
      assert.equal(result.isError, true);
      assert.equal(details(result)["code"], READ_INVALID_ARGUMENT);
    }
    assert.equal(
      textOf(results[0] ?? ({} as ToolResultMessage)),
      "offset must be a positive integer",
    );
    assert.equal(
      textOf(results[1] ?? ({} as ToolResultMessage)),
      `limit must be less than or equal to ${READ_LIMIT}`,
    );
    assert.equal(
      textOf(results[2] ?? ({} as ToolResultMessage)),
      "offset must be a positive integer",
    );
  } finally {
    await harness.close();
  }
});

test("a failed read is untouched", async () => {
  const workspace = await tempDir();
  const harness = await openToolHarness({
    workspace,
    reply: scripted([toolTurn("read", { path: "missing.txt" }, "missing-read")]),
  });
  try {
    await harness.run("missing", "read-details-missing");
    const result = (await harness.toolResults())[0];
    assert.ok(result);
    assert.equal(result.isError, true);
    assert.equal(details(result)["totalLines"], undefined);
    assert.equal(details(result)["lines"], undefined);
  } finally {
    await harness.close();
  }
});
