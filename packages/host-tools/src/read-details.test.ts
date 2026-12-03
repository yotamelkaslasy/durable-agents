import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  ToolExecutionApi,
  ToolExecutionResult,
  ToolRegistration,
} from "@earendil-works/pi-durable";
import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import { Type } from "typebox";
import { withFileObservation } from "./file-observation.js";
import {
  READ_IMAGE_MODEL_UNSUPPORTED,
  READ_INVALID_ARGUMENT,
  READ_LIMIT,
  READ_NOT_FOUND,
  READ_NOT_TEXT,
  base64DecodedBytes,
  buildReadEnvelope,
  displayLineCount,
  scannedTotalLines,
  withReadDetails,
} from "./read-details.js";
import type { ReadLine } from "./read-details.js";
import { isToolPark } from "./tool-park.js";

/**
 * The read envelope and its safety checks: validation before execution, a typed EOF refusal, the
 * 8 KiB binary gate, and upstream model envelope with its structured window.
 */

const CONTEXT = {} as never;

/**
 * What the fake harness answers for the calling route: the image gate's two inputs, the routed
 * model ref (`api.agent`) and that model's catalog entry (`api.models.getModel`). The failure
 * arms stand for a harness that cannot resolve the route at all.
 */
type StubRoute =
  | { readonly kind: "model"; readonly modelId: string; readonly input: readonly string[] }
  | { readonly kind: "absent-model" }
  | { readonly kind: "missing-model"; readonly modelId: string }
  | { readonly kind: "agent-throws" }
  | { readonly kind: "models-throw"; readonly modelId: string }
  | { readonly kind: "models-absent"; readonly modelId: string };

/** The route every text read ignores, and the one an image read needs: an image-capable model. */
const IMAGE_ROUTE: StubRoute = { kind: "model", modelId: "mock-1", input: ["text", "image"] };

/** A routed model that takes text only: the gate's refusal case. */
const TEXT_ROUTE: StubRoute = { kind: "model", modelId: "text-only", input: ["text"] };

/** The api a wrapped read sees; `env` is the stub below and `route` is the calling model. */
function api(env: ExecutionEnv | undefined, route: StubRoute = IMAGE_ROUTE): ToolExecutionApi {
  const stub = {
    conversationId: "conv",
    callId: "call-read",
    env,
    async agent() {
      if (route.kind === "agent-throws") throw new Error("no agent");
      if (route.kind === "absent-model") return { model: undefined };
      return { model: { provider: "stub", modelId: route.modelId } };
    },
    ...(route.kind === "models-absent"
      ? {}
      : {
          models: {
            getModel(_provider: string, modelId: string) {
              if (route.kind === "models-throw") throw new Error("no catalog");
              if (route.kind !== "model" || modelId !== route.modelId) return undefined;
              return { input: route.input };
            },
          },
        }),
  };
  return stub as unknown as ToolExecutionApi;
}

/** The result a fake read returns; `executes` records every call, so a refusal proves it never ran. */
function readTool(result: ToolExecutionResult, executes: unknown[] = []): ToolRegistration {
  return {
    name: "read",
    description: "A fake read.",
    parameters: Type.Object({
      path: Type.String(),
      offset: Type.Optional(Type.Number()),
      limit: Type.Optional(Type.Number()),
    }),
    async execute(args: Record<string, unknown>) {
      executes.push(args);
      return result;
    },
  } as unknown as ToolRegistration;
}

/** A text result, with details and diagnostics as a real Pi read would attach them. */
function textResult(
  text: string,
  options: {
    readonly details?: ExecutionResultDetails;
    readonly diagnostics?: readonly {
      readonly severity: "info" | "warn" | "error";
      readonly message: string;
    }[];
  } = {},
): ToolExecutionResult {
  return {
    output: text === "" ? [] : [{ type: "text", text }],
    ...(options.details === undefined ? {} : { details: options.details }),
    ...(options.diagnostics === undefined ? {} : { diagnostics: options.diagnostics }),
  };
}

/** The JSON details a fake result carries; the wrapper only ever spreads them. */
type ExecutionResultDetails = NonNullable<ToolExecutionResult["details"]>;

/** The model channel's text, the one place this suite reads an envelope back. */
function textOf(result: ToolExecutionResult): string {
  return (result.output ?? [])
    .flatMap((block) => (block.type === "text" ? [block.text] : []))
    .join("");
}

/** The exact envelope grammar, so an assertion states only its body. */
function envelope(path: string, body: string): string {
  return `<path>${path}</path>\n<type>file</type>\n<content>\n${body}\n</content>`;
}

type StubFile = string | Uint8Array;

/** Calls the stub environment received, so a read can prove one scan and no double work. */
type EnvCalls = {
  absolutePath: string[];
  openBinaryReader: number;
  reads: number;
  scans: number;
  closes: number;
};

function emptyCalls(): EnvCalls {
  return { absolutePath: [], openBinaryReader: 0, reads: 0, scans: 0, closes: 0 };
}

function bytesOf(file: StubFile | undefined): Uint8Array {
  if (file === undefined) return new Uint8Array(0);
  return typeof file === "string" ? new TextEncoder().encode(file) : file;
}

function fileInfoOf(path: string, bytes: Uint8Array) {
  return { name: path, path, kind: "file" as const, size: bytes.length, mtimeMs: 0 };
}

function stubEnv(
  files: Readonly<Record<string, StubFile>>,
  calls: EnvCalls,
  overrides: { readonly openFails?: boolean; readonly scanFails?: boolean } = {},
): ExecutionEnv {
  const absolute = (path: string) => (path.startsWith("/") ? path : `/ws/${path}`);
  const bytesFor = (path: string) => bytesOf(files[path.replace(/^\/ws\//, "")]);
  const env = {
    id: "stub",
    cwd: "/ws",
    async absolutePath(path: string) {
      calls.absolutePath.push(path);
      return { ok: true as const, value: absolute(path) };
    },
    async canonicalPath(path: string) {
      return { ok: true as const, value: absolute(path) };
    },
    async fileInfo(path: string) {
      return { ok: true as const, value: fileInfoOf(path, bytesFor(path)) };
    },
    async openBinaryReader(path: string) {
      calls.openBinaryReader += 1;
      if (overrides.openFails === true) {
        return { ok: false as const, error: { message: "missing" } };
      }
      const bytes = bytesFor(path);
      return {
        ok: true as const,
        value: {
          async info() {
            return { ok: true as const, value: fileInfoOf(path, bytes) };
          },
          async read(offset: number, length: number) {
            calls.reads += 1;
            return { ok: true as const, value: bytes.subarray(offset, offset + length) };
          },
          async scanLines() {
            calls.scans += 1;
            if (overrides.scanFails === true) {
              return { ok: false as const, error: { message: "scan failed" } };
            }
            let newlines = 0;
            for (const byte of bytes) if (byte === 0x0a) newlines += 1;
            return {
              ok: true as const,
              value: {
                newlines,
                start: 0,
                end: bytes.length,
                firstLineEnd: 0,
                lastLineStart: 0,
                selectedBytes: bytes.length,
                firstLineBytes: 0,
              },
            };
          },
          async close() {
            calls.closes += 1;
          },
        },
      };
    },
  };
  return env as unknown as ExecutionEnv;
}

/** Run one read through the wrapper with the stub api. */
async function execute(
  tool: ToolRegistration,
  args: Record<string, unknown>,
  env: ExecutionEnv | undefined,
  route: StubRoute = IMAGE_ROUTE,
): Promise<ToolExecutionResult> {
  const result = await tool.execute(args, api(env, route), CONTEXT);
  assert.ok(!isToolPark(result), "this fixture completes without parking");
  return result;
}

test("the display line count follows what a read shows", () => {
  assert.equal(displayLineCount(""), 0);
  assert.equal(displayLineCount("one"), 1);
  assert.equal(displayLineCount("one\n"), 1);
  assert.equal(displayLineCount("one\ntwo"), 2);
  assert.equal(displayLineCount("one\ntwo\n"), 2);
  assert.equal(displayLineCount("\n"), 1);
  assert.equal(displayLineCount("\n\n"), 2);
});

test("a whole-file scan's count applies the trailing-newline rule", () => {
  assert.equal(scannedTotalLines(0, 0, false), 0);
  assert.equal(scannedTotalLines(0, 4, false), 1);
  assert.equal(scannedTotalLines(3, 8, true), 3);
  assert.equal(scannedTotalLines(2, 5, false), 3);
});

test("a base64 payload's decoded size comes from its length and padding", () => {
  for (const data of ["", "AAAA", "AA==", "AAA=", "iVBORw0KGgo=", "aGVsbG8gd29ybGQ="]) {
    assert.equal(base64DecodedBytes(data), Buffer.from(data, "base64").length, data);
  }
  // A malformed payload can never report a negative size.
  assert.equal(base64DecodedBytes("="), 0);
});

test("the envelope numbers its rows and states the end of the file", () => {
  const lines: ReadLine[] = [
    { number: 1, text: "first line" },
    { number: 2, text: "second line" },
  ];
  assert.equal(
    buildReadEnvelope("notes.txt", { offset: 1, lines, totalLines: 2, truncatedByBytes: false }),
    envelope("notes.txt", "1: first line\n2: second line\n\n(End of file - total 2 lines)"),
  );
});

test("the footer prefers the byte cap, then remaining lines, then EOF", () => {
  const lines: ReadLine[] = [
    { number: 2, text: "b" },
    { number: 3, text: "c" },
  ];
  assert.equal(
    buildReadEnvelope("log.txt", { offset: 2, lines, totalLines: 5, truncatedByBytes: true }),
    envelope(
      "log.txt",
      "2: b\n3: c\n\n(Output capped. Showing lines 2-3. Use offset=4 to continue.)",
    ),
  );
  assert.equal(
    buildReadEnvelope("log.txt", { offset: 2, lines, totalLines: 5, truncatedByBytes: false }),
    envelope("log.txt", "2: b\n3: c\n\n(Showing lines 2-3 of 5. Use offset=4 to continue.)"),
  );
});

test("an empty window's envelope is the footer alone", () => {
  assert.equal(
    buildReadEnvelope("empty.txt", {
      offset: 1,
      lines: [],
      totalLines: 0,
      truncatedByBytes: false,
    }),
    envelope("empty.txt", "(End of file - total 0 lines)"),
  );
});

test("a malformed offset is refused before the read executes", async () => {
  const calls = emptyCalls();
  const env = stubEnv({ "notes.txt": "one\n" }, calls);
  for (const offset of [0, -1, 1.5]) {
    const executes: unknown[] = [];
    const result = await execute(
      withReadDetails(readTool(textResult("one\n"), executes)),
      { path: "notes.txt", offset },
      env,
    );
    assert.equal(result.isError, true, `offset ${offset}`);
    assert.equal(
      (result.details as Record<string, unknown>)["code"],
      READ_INVALID_ARGUMENT,
      `offset ${offset}`,
    );
    assert.match(textOf(result), /offset must be a positive integer/, `offset ${offset}`);
    assert.deepEqual(executes, [], `offset ${offset} never ran the tool`);
  }
});

test("a malformed limit or one over Pi's cap is refused before the read executes", async () => {
  const env = stubEnv({ "notes.txt": "one\n" }, emptyCalls());
  for (const limit of [0, -1, 2.5]) {
    const executes: unknown[] = [];
    const result = await execute(
      withReadDetails(readTool(textResult("one\n"), executes)),
      { path: "notes.txt", limit },
      env,
    );
    assert.equal(result.isError, true, `limit ${limit}`);
    assert.equal((result.details as Record<string, unknown>)["code"], READ_INVALID_ARGUMENT);
    assert.match(textOf(result), /limit must be a positive integer/, `limit ${limit}`);
    assert.deepEqual(executes, []);
  }

  const executes: unknown[] = [];
  const overCap = await execute(
    withReadDetails(readTool(textResult("one\n"), executes)),
    { path: "notes.txt", limit: READ_LIMIT + 1 },
    env,
  );
  assert.equal(overCap.isError, true);
  assert.equal((overCap.details as Record<string, unknown>)["code"], READ_INVALID_ARGUMENT);
  assert.equal(textOf(overCap), `limit must be less than or equal to ${READ_LIMIT}`);
  assert.deepEqual(executes, []);
});

test("a limit at Pi's own cap is a valid window", async () => {
  const executes: unknown[] = [];
  const env = stubEnv({ "notes.txt": "one\ntwo\n" }, emptyCalls());
  const result = await execute(
    withReadDetails(readTool(textResult("one\ntwo\n"), executes)),
    { path: "notes.txt", limit: READ_LIMIT },
    env,
  );
  assert.notEqual(result.isError, true);
  assert.equal(executes.length, 1);
  assert.equal(
    textOf(result),
    envelope("notes.txt", "1: one\n2: two\n\n(End of file - total 2 lines)"),
  );
});

test("an offset past EOF is refused naming the display count, before execution", async () => {
  const env = stubEnv({ "log.txt": "a\nb\nc\n" }, emptyCalls());
  const executes: unknown[] = [];
  const result = await execute(
    withReadDetails(readTool(textResult("c\n"), executes)),
    { path: "log.txt", offset: 4 },
    env,
  );
  assert.equal(result.isError, true);
  assert.equal((result.details as Record<string, unknown>)["code"], READ_NOT_FOUND);
  assert.equal((result.details as Record<string, unknown>)["path"], "log.txt");
  assert.equal(textOf(result), 'offset 4 is out of range for "log.txt" (3 lines)');
  assert.deepEqual(executes, []);
});

test("offset 1 of an empty file is allowed and offset 2 is not", async () => {
  const env = stubEnv({ "empty.txt": "" }, emptyCalls());
  const executes: unknown[] = [];
  const wrapped = withReadDetails(readTool(textResult(""), executes));

  const first = await execute(wrapped, { path: "empty.txt", offset: 1 }, env);
  assert.notEqual(first.isError, true);
  assert.equal(textOf(first), envelope("empty.txt", "(End of file - total 0 lines)"));
  assert.deepEqual(first.details, { lines: [], totalLines: 0 });

  const past = await execute(wrapped, { path: "empty.txt", offset: 2 }, env);
  assert.equal(past.isError, true);
  assert.equal((past.details as Record<string, unknown>)["code"], READ_NOT_FOUND);
  assert.equal(textOf(past), 'offset 2 is out of range for "empty.txt" (0 lines)');
});

test("a full read renders the envelope, records the window, and strips Pi's diagnostics", async () => {
  const calls = emptyCalls();
  const env = stubEnv({ "notes.txt": "one\ntwo\n" }, calls);
  const result = await execute(
    withReadDetails(
      readTool(
        textResult("one\ntwo\n", {
          diagnostics: [
            { severity: "info", message: "Showing lines 1-2 of 2. Use offset=3 to continue." },
          ],
        }),
      ),
    ),
    { path: "notes.txt" },
    env,
  );
  assert.notEqual(result.isError, true);
  assert.equal(
    textOf(result),
    envelope("notes.txt", "1: one\n2: two\n\n(End of file - total 2 lines)"),
  );
  assert.deepEqual(result.details, {
    lines: [
      { number: 1, text: "one" },
      { number: 2, text: "two" },
    ],
    totalLines: 2,
  });
  // The footer replaced Pi's continuation diagnostic instead of repeating it.
  assert.deepEqual(result.diagnostics, []);
  // A plain full read counts its own text: only the gate's sample opens the file, no scan.
  assert.equal(calls.openBinaryReader, 1);
  assert.equal(calls.scans, 0);
  assert.equal(calls.closes, 1);
});

test("a windowed read numbers its rows from the offset and ends at EOF", async () => {
  const calls = emptyCalls();
  const env = stubEnv({ "log.txt": "a\nb\nc\n" }, calls);
  const result = await execute(
    withReadDetails(readTool(textResult("b\nc"))),
    { path: "log.txt", offset: 2 },
    env,
  );
  assert.equal(textOf(result), envelope("log.txt", "2: b\n3: c\n\n(End of file - total 3 lines)"));
  assert.deepEqual(result.details, {
    lines: [
      { number: 2, text: "b" },
      { number: 3, text: "c" },
    ],
    totalLines: 3,
  });
  // A requested window pre-scans once (open, sample, scan, close): one reader for the count.
  assert.equal(calls.openBinaryReader, 1);
  assert.equal(calls.scans, 1);
  assert.equal(calls.closes, 1);
});

test("a user limit that leaves lines behind states how to continue", async () => {
  const calls = emptyCalls();
  const env = stubEnv({ "log.txt": "1\n2\n3\n4\n5\n" }, calls);
  const result = await execute(
    withReadDetails(
      readTool(
        textResult("1\n2", {
          diagnostics: [
            { severity: "info", message: "3 more lines in file. Use offset=3 to continue." },
          ],
        }),
      ),
    ),
    { path: "log.txt", limit: 2 },
    env,
  );
  assert.equal(
    textOf(result),
    envelope("log.txt", "1: 1\n2: 2\n\n(Showing lines 1-2 of 5. Use offset=3 to continue.)"),
  );
  assert.deepEqual(result.details, {
    lines: [
      { number: 1, text: "1" },
      { number: 2, text: "2" },
    ],
    totalLines: 5,
  });
  assert.deepEqual(result.diagnostics, []);
  // A limit is a requested window too: the pre-scan is the only file read before execution.
  assert.equal(calls.openBinaryReader, 1);
  assert.equal(calls.scans, 1);
  assert.equal(calls.closes, 1);
});

test("a line-truncated read keeps Pi's record beside the window and the total", async () => {
  const calls = emptyCalls();
  const env = stubEnv({ "big.txt": "1\n2\n3\n4\n5\n" }, calls);
  const truncation = { truncated: true, truncatedBy: "lines", outputLines: 4, totalLines: 5 };
  const result = await execute(
    withReadDetails(
      readTool(
        textResult("1\n2\n3\n4", {
          details: { truncation },
          diagnostics: [
            { severity: "info", message: "Showing lines 1-4 of 5. Use offset=5 to continue." },
          ],
        }),
      ),
    ),
    { path: "big.txt" },
    env,
  );
  assert.equal(
    textOf(result),
    envelope(
      "big.txt",
      "1: 1\n2: 2\n3: 3\n4: 4\n\n(Showing lines 1-4 of 5. Use offset=5 to continue.)",
    ),
  );
  assert.deepEqual(result.details, {
    truncation,
    lines: [
      { number: 1, text: "1" },
      { number: 2, text: "2" },
      { number: 3, text: "3" },
      { number: 4, text: "4" },
    ],
    totalLines: 5,
  });
  assert.deepEqual(result.diagnostics, []);
  // Pi turned the full read into a window, so its total comes from one post-execution scan.
  assert.equal(calls.openBinaryReader, 2);
  assert.equal(calls.scans, 1);
});

test("a byte-capped read states the cap instead of a total", async () => {
  const env = stubEnv({ "big.txt": "1\n2\n3\n4\n" }, emptyCalls());
  const truncation = { truncated: true, truncatedBy: "bytes", outputLines: 2, totalLines: 4 };
  const result = await execute(
    withReadDetails(readTool(textResult("1\n2", { details: { truncation } }))),
    { path: "big.txt" },
    env,
  );
  assert.equal(
    textOf(result),
    envelope(
      "big.txt",
      "1: 1\n2: 2\n\n(Output capped. Showing lines 1-2. Use offset=3 to continue.)",
    ),
  );
  assert.deepEqual((result.details as Record<string, unknown>)["truncation"], truncation);
});

test("rows are stripped of CR and keep their absolute numbers", async () => {
  const env = stubEnv({ "crlf.txt": "a\r\nb\r\n" }, emptyCalls());
  const result = await execute(
    withReadDetails(readTool(textResult("a\r\nb\r\n"))),
    { path: "crlf.txt" },
    env,
  );
  assert.equal(textOf(result).includes("\r"), false);
  assert.equal(textOf(result), envelope("crlf.txt", "1: a\n2: b\n\n(End of file - total 2 lines)"));
  assert.deepEqual(result.details, {
    lines: [
      { number: 1, text: "a" },
      { number: 2, text: "b" },
    ],
    totalLines: 2,
  });
});

test("an empty file is a valid read with a footer and no rows", async () => {
  const executes: unknown[] = [];
  const env = stubEnv({ "empty.txt": "" }, emptyCalls());
  const result = await execute(
    withReadDetails(readTool(textResult(""), executes)),
    { path: "empty.txt" },
    env,
  );
  assert.notEqual(result.isError, true);
  assert.equal(executes.length, 1);
  assert.equal(textOf(result), envelope("empty.txt", "(End of file - total 0 lines)"));
  assert.deepEqual(result.details, { lines: [], totalLines: 0 });
});

test("Pi's over-cap first line keeps its result and gains only the total", async () => {
  const env = stubEnv({ "huge.txt": "x\n" }, emptyCalls());
  const base = textResult("the first 50 KB of a giant line", {
    details: { truncation: { truncated: true, truncatedBy: "bytes", firstLineExceedsLimit: true } },
    diagnostics: [{ severity: "warn", message: "Line 1 is huge; showing its first 50KB." }],
  });
  const result = await execute(withReadDetails(readTool(base)), { path: "huge.txt" }, env);
  assert.equal(textOf(result), textOf(base));
  assert.deepEqual(result.diagnostics, base.diagnostics);
  assert.deepEqual(result.details, {
    truncation: { truncated: true, truncatedBy: "bytes", firstLineExceedsLimit: true },
    totalLines: 1,
  });
});

test("a count the host cannot compute keeps Pi's result", async () => {
  const base = textResult("window", {
    diagnostics: [{ severity: "info", message: "3 more lines in file. Use offset=3 to continue." }],
  });
  for (const overrides of [{ openFails: true }, { scanFails: true }]) {
    // A non-empty file, so the scan path (not the empty-file short circuit) is what fails.
    const env = stubEnv({ "log.txt": "a\nb\nc\n" }, emptyCalls(), overrides);
    const result = await execute(
      withReadDetails(readTool(base)),
      { path: "log.txt", offset: 2 },
      env,
    );
    assert.equal(result, base, JSON.stringify(overrides));
  }
});

test("a host with no environment counts a full read from its own text", async () => {
  const wrapped = withReadDetails(readTool(textResult("only line")));
  const result = await execute(wrapped, { path: "notes.txt" }, undefined);
  assert.notEqual(result.isError, true);
  assert.equal(
    textOf(result),
    envelope("notes.txt", "1: only line\n\n(End of file - total 1 lines)"),
  );
  assert.deepEqual(result.details, { lines: [{ number: 1, text: "only line" }], totalLines: 1 });
});

test("a host with no environment cannot count a window and keeps Pi's result", async () => {
  const base = textResult("window");
  const result = await execute(
    withReadDetails(readTool(base)),
    { path: "log.txt", offset: 2 },
    undefined,
  );
  assert.equal(result, base);
});

test("a host with no environment still validates the window", async () => {
  const wrapped = withReadDetails(readTool(textResult("only line")));
  const refused = await execute(wrapped, { path: "notes.txt", limit: 0 }, undefined);
  assert.equal(refused.isError, true);
  assert.equal((refused.details as Record<string, unknown>)["code"], READ_INVALID_ARGUMENT);
});

/** A valid 1x1 PNG, so Pi's read routes it to the image branch instead of failing. */
const PIXEL_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

/** An image result as Pi's read returns it: one image block and its info diagnostic. */
function imageResult(): ToolExecutionResult {
  return {
    output: [{ type: "image", data: PIXEL_PNG, mimeType: "image/png" }],
    diagnostics: [{ severity: "info", message: "Read image file [image/png]." }],
  };
}

test("an image result records its media type, decoded size and header dimensions", async () => {
  const bytes = Buffer.from(PIXEL_PNG, "base64");
  const env = stubEnv({ "pixel.png": bytes }, emptyCalls());
  const image = imageResult();
  const result = await execute(withReadDetails(readTool(image)), { path: "pixel.png" }, env);
  assert.equal(result.isError, undefined);
  const fact = (result.details as Record<string, unknown>)["image"] as Record<string, unknown>;
  assert.deepEqual(fact, { mimeType: "image/png", bytes: bytes.length, width: 1, height: 1 });
  assert.deepEqual(result.output, image.output);
  assert.deepEqual(result.diagnostics, image.diagnostics);
  assert.equal((result.details as Record<string, unknown>)["totalLines"], undefined);
  // The committed fact is facts only: the payload stays in the model channel.
  assert.equal(JSON.stringify(result.details).includes(PIXEL_PNG), false);
});

test("an image whose header states no size records the fact without dimensions", async () => {
  // The block's payload is not a readable PNG header; the fact must not invent a size.
  const image: ToolExecutionResult = {
    output: [{ type: "image", data: "AAAA", mimeType: "image/png" }],
  };
  const result = await execute(withReadDetails(readTool(image)), { path: "pixel.png" }, undefined);
  assert.equal(result.isError, undefined);
  assert.deepEqual((result.details as Record<string, unknown>)["image"], {
    mimeType: "image/png",
    bytes: 3,
  });
});

test("an image-capable routed model passes the gate and keeps the image block", async () => {
  const image = imageResult();
  // No environment at all: the gate and the fact come from the block, never from a file read.
  const result = await execute(withReadDetails(readTool(image)), { path: "pixel.png" }, undefined);
  assert.equal(result.isError, undefined);
  assert.deepEqual(result.output, image.output);
  assert.deepEqual((result.details as Record<string, unknown>)["image"], {
    mimeType: "image/png",
    bytes: Buffer.from(PIXEL_PNG, "base64").length,
    width: 1,
    height: 1,
  });
});

test("a text-only routed model refuses an image result with upstream's copy and a stable code", async () => {
  const env = stubEnv({ "pixel.png": Buffer.from(PIXEL_PNG, "base64") }, emptyCalls());
  const executes: unknown[] = [];
  const result = await execute(
    withReadDetails(readTool(imageResult(), executes)),
    { path: "pixel.png" },
    env,
    TEXT_ROUTE,
  );
  assert.equal(result.isError, true);
  const details = result.details as Record<string, unknown>;
  assert.equal(details["code"], READ_IMAGE_MODEL_UNSUPPORTED);
  assert.equal(details["path"], "pixel.png");
  const message =
    'cannot read "pixel.png" as an image: model "text-only" does not declare image input; switch to an image-capable model to read images';
  assert.equal(details["error"], message);
  // The model channel is the refusal, not the image block.
  assert.deepEqual(result.output, [{ type: "text", text: message }]);
  assert.equal(details["image"], undefined);
  assert.equal(JSON.stringify(result.details).includes(PIXEL_PNG), false);
  // Pi's read ran first: its block is the only proof the result is an image.
  assert.equal(executes.length, 1);
});

test("an image result with no readable path is still gated and names a stand-in", async () => {
  const executes: unknown[] = [];
  // No `path` argument at all: a malformed call is never evidence of capability.
  const refused = await execute(
    withReadDetails(readTool(imageResult(), executes)),
    {},
    undefined,
    TEXT_ROUTE,
  );
  assert.equal(refused.isError, true);
  const details = refused.details as Record<string, unknown>;
  assert.equal(details["code"], READ_IMAGE_MODEL_UNSUPPORTED);
  assert.equal(
    details["error"],
    'cannot read "<unknown path>" as an image: model "text-only" does not declare image input; switch to an image-capable model to read images',
  );
  // The stand-in names the result in the copy only; the typed details carry no path.
  assert.equal("path" in details, false);
  assert.equal(details["image"], undefined);
  assert.equal(executes.length, 1);

  // The capable route still commits the fact with no path: the gate does not require one.
  const accepted = await execute(withReadDetails(readTool(imageResult())), {}, undefined);
  assert.equal(accepted.isError, undefined);
  assert.deepEqual((accepted.details as Record<string, unknown>)["image"], {
    mimeType: "image/png",
    bytes: Buffer.from(PIXEL_PNG, "base64").length,
    width: 1,
    height: 1,
  });
});

test("an image result is refused when the model route cannot be resolved", async () => {
  const env = stubEnv({ "pixel.png": Buffer.from(PIXEL_PNG, "base64") }, emptyCalls());
  const message =
    'cannot read "pixel.png" as an image: the current model route could not be resolved';
  const routes = [
    { kind: "absent-model" },
    { kind: "missing-model", modelId: "gone" },
    { kind: "agent-throws" },
    { kind: "models-throw", modelId: "mock-1" },
    { kind: "models-absent", modelId: "mock-1" },
  ] as const;
  for (const route of routes) {
    const result = await execute(
      withReadDetails(readTool(imageResult())),
      { path: "pixel.png" },
      env,
      route,
    );
    assert.equal(result.isError, true, route.kind);
    const details = result.details as Record<string, unknown>;
    assert.equal(details["code"], READ_IMAGE_MODEL_UNSUPPORTED, route.kind);
    assert.equal(details["path"], "pixel.png", route.kind);
    assert.equal(details["error"], message, route.kind);
  }
});

test("a text read is unchanged by the image gate, whatever the route declares", async () => {
  const env = stubEnv({ "notes.txt": "one\n" }, emptyCalls());
  for (const route of [IMAGE_ROUTE, TEXT_ROUTE]) {
    const result = await execute(
      withReadDetails(readTool(textResult("one\n"))),
      { path: "notes.txt" },
      env,
      route,
    );
    assert.equal(result.isError, undefined);
    assert.equal(textOf(result), envelope("notes.txt", "1: one\n\n(End of file - total 1 lines)"));
  }
});

test("a failed read is untouched even when the file's bytes are binary", async () => {
  const env = stubEnv({ "data.bin": Uint8Array.from([0x61, 0x00, 0x62]) }, emptyCalls());
  const failure: ToolExecutionResult = {
    output: [{ type: "text", text: "Cannot read it" }],
    isError: true,
  };
  const result = await execute(withReadDetails(readTool(failure)), { path: "data.bin" }, env);
  assert.equal(result, failure);
});

test("a NUL byte in the first 8 KiB is a typed FS_NOT_TEXT refusal", async () => {
  const env = stubEnv({ "data.bin": Uint8Array.from([0x61, 0x00, 0x62]) }, emptyCalls());
  const result = await execute(
    withReadDetails(readTool(textResult("a\uFFFDb"))),
    { path: "data.bin" },
    env,
  );
  assert.equal(result.isError, true);
  const details = result.details as Record<string, unknown>;
  assert.equal(details["code"], READ_NOT_TEXT);
  assert.equal(details["path"], "data.bin");
  const message = String(details["error"]);
  assert.match(message, /Cannot read "data\.bin": binary file \(a NUL byte/);
  assert.match(message, /Use bash/);
  // The model channel is the refusal, never the decoded mojibake.
  assert.equal(textOf(result), message);
  assert.equal(textOf(result).includes("\uFFFD"), false);
});

test("invalid UTF-8 in the sample is the same refusal", async () => {
  const env = stubEnv({ "data.bin": Uint8Array.from([0x61, 0xff, 0xfe, 0x62]) }, emptyCalls());
  const result = await execute(
    withReadDetails(readTool(textResult("a\uFFFDb"))),
    { path: "data.bin" },
    env,
  );
  assert.equal(result.isError, true);
  assert.equal((result.details as Record<string, unknown>)["code"], READ_NOT_TEXT);
  assert.match(String((result.details as Record<string, unknown>)["error"]), /invalid UTF-8 text/);
  assert.match(textOf(result), /Use bash/);
});

test("the gate samples only the first 8 KiB", async () => {
  const late = new Uint8Array(8194).fill(0x61);
  late[8192] = 0x00;
  const env = stubEnv({ "late.bin": late }, emptyCalls());
  const result = await execute(
    withReadDetails(readTool(textResult("text"))),
    { path: "late.bin" },
    env,
  );
  assert.equal(result.isError, undefined);
  assert.equal(textOf(result), envelope("late.bin", "1: text\n\n(End of file - total 1 lines)"));
});

test("a sample that ends inside a UTF-8 sequence is not binary", async () => {
  const split = new Uint8Array(8193).fill(0x61);
  split[8191] = 0xc3;
  split[8192] = 0xa9;
  const env = stubEnv({ "split.txt": split }, emptyCalls());
  const result = await execute(
    withReadDetails(readTool(textResult("text"))),
    { path: "split.txt" },
    env,
  );
  assert.equal(result.isError, undefined);
  assert.equal((result.details as Record<string, unknown>)["totalLines"], 1);
});

test("inside the observation wrap a refused read reports no touch", async () => {
  const env = stubEnv(
    { "data.bin": Uint8Array.from([0x61, 0x00, 0x62]), "notes.txt": "one\n" },
    emptyCalls(),
  );
  const touches: string[] = [];
  const observed = (result: ToolExecutionResult): ToolRegistration =>
    withFileObservation(withReadDetails(readTool(result)), new Map(), {
      onFileTouched: (_sessionId, path) => {
        touches.push(path);
      },
    });

  const refused = await execute(observed(textResult("a\uFFFDb")), { path: "data.bin" }, env);
  assert.equal(refused.isError, true);
  assert.deepEqual(touches, []);

  // The same composition does report a successful text read, so the assertion is not vacuous.
  const ok = await execute(observed(textResult("one\n")), { path: "notes.txt" }, env);
  assert.notEqual(ok.isError, true);
  assert.deepEqual(touches, ["/ws/notes.txt"]);
});

test("any other tool is returned unchanged", () => {
  const tool = readTool(textResult("x"));
  const other = { ...tool, name: "write" } as ToolRegistration;
  assert.equal(withReadDetails(other), other);
});
