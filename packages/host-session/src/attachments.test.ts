import assert from "node:assert/strict";
import { test } from "node:test";
import type { SubmitAttachment } from "@durable-agents/contracts";
import type { UserInput } from "@earendil-works/pi-durable";
import { inputOf } from "./attachments.js";
import { AttachmentLimitError } from "./errors.js";

const image = (name: string, bytes: number): SubmitAttachment => ({
  kind: "image",
  name,
  mimeType: "image/png",
  data: Buffer.alloc(bytes).toString("base64"),
});

const text = (name: string, body: string): SubmitAttachment => ({ kind: "text", name, text: body });

/** The folded parts, asserted only when the input is not the plain string it can be. */
function parts(input: UserInput): Exclude<UserInput, string> {
  assert.notEqual(typeof input, "string");
  if (typeof input === "string") throw new Error("expected a folded part list");
  return input;
}

test("a legal submission folds every image, label first", () => {
  const input = parts(inputOf("see this", [image("shot.png", 900_000)]));

  assert.deepEqual(
    input.map((part) => part.type),
    ["text", "text", "image"],
  );
});

test("a submission exactly at the per-submission total is admitted", () => {
  const input = parts(
    inputOf("", [image("a.png", 800_000), image("b.png", 800_000), image("c.png", 800_000)]),
  );

  // The cap is exceeded, not reached: exactly 2,400,000 decoded bytes still folds.
  assert.deepEqual(
    input.map((part) => part.type),
    ["text", "image", "text", "image", "text", "image"],
  );
});

test("a submission over the per-submission total is refused and names the total", () => {
  const files = ["a.png", "b.png", "c.png", "d.png"].map((name) => image(name, 700_000));

  assert.throws(
    () => inputOf("", files),
    (error: unknown) =>
      error instanceof AttachmentLimitError &&
      error.message === "Attachments too large: 2734KB total > 2344KB limit",
  );
});

test("a single over-limit image keeps its own file-level reason", () => {
  assert.throws(
    () => inputOf("", [image("big.png", 1_100_000)]),
    (error: unknown) =>
      error instanceof AttachmentLimitError &&
      error.message === "big.png: too large (1074KB > 977KB limit)",
  );
});

test("five text files at their own cap stay inside the total", () => {
  const files = Array.from({ length: 5 }, (_, index) =>
    text(`note-${index}.txt`, "x".repeat(50_000)),
  );

  const input = parts(inputOf("", files));

  assert.equal(input.length, 5);
});

test("an over-limit text file keeps its own file-level reason", () => {
  assert.throws(
    () => inputOf("", [text("big.txt", "x".repeat(60_000))]),
    (error: unknown) =>
      error instanceof AttachmentLimitError &&
      error.message === "big.txt: too large (59KB > 49KB limit)",
  );
});

test("more than five attachments are refused before any content is read", () => {
  const files = Array.from({ length: 6 }, (_, index) => text(`note-${index}.txt`, "x"));

  assert.throws(
    () => inputOf("", files),
    (error: unknown) =>
      error instanceof AttachmentLimitError &&
      error.message === "Attachment limit reached: 6 files (limit 5)",
  );
});

test("a hand-built image attachment must declare an image MIME", () => {
  assert.throws(
    () =>
      inputOf("", [
        { kind: "image", name: "report.pdf", mimeType: "application/pdf", data: "AAAA" },
      ]),
    (error: unknown) =>
      error instanceof AttachmentLimitError &&
      error.message === "Unsupported image type: application/pdf",
  );
});

test("a hand-built image attachment must carry strict base64", () => {
  assert.throws(
    () =>
      inputOf("", [{ kind: "image", name: "odd.png", mimeType: "image/png", data: "not b4se64!" }]),
    (error: unknown) =>
      error instanceof AttachmentLimitError &&
      error.message === "Image data is not base64: odd.png",
  );
});

test("an attachment name must not be blank", () => {
  assert.throws(
    () => inputOf("", [text("  ", "x")]),
    (error: unknown) =>
      error instanceof AttachmentLimitError &&
      error.message === "Attachment name must not be empty",
  );
});
