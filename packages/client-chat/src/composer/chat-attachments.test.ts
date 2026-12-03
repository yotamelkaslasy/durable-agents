import {
  ATTACHMENT_MAX_FILES,
  ATTACHMENT_MAX_IMAGE_BYTES,
  ATTACHMENT_MAX_TOTAL_BYTES,
  ATTACHMENT_TEXT_MAX_CHARS,
} from "@durable-agents/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  appendAttachments,
  appendAttachmentsWithinBudget,
  attachmentPayloadBytes,
  readFilesAsAttachments,
  toSubmitAttachments,
  type CanvasImageCodec,
  type ChatAttachment,
  type ImageBytes,
  type ImageSize,
} from "./chat-attachments.ts";

const PNG_1X1 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const PNG_BYTES = Uint8Array.from(atob(PNG_1X1), (ch) => ch.charCodeAt(0));

/** A file the fake codec never decodes: only its bytes and reported MIME matter. */
function imageFile(name: string, type = "image/png", bytes: ImageBytes = PNG_BYTES): File {
  return new File([bytes], name, { type });
}

function textFile(name: string, body: string, type = "text/plain"): File {
  return new File([body], name, { type });
}

/** The canvas seam as a test double: it measures and encodes without a canvas. */
function fakeCodec(options: {
  readonly size: ImageSize;
  /** Encoded PNG bytes for the nth PNG encode call; defaults to a within-cap PNG. */
  readonly pngBytes?: (call: number) => number;
  /** Encoded JPEG bytes for the nth JPEG encode call, by quality. */
  readonly encodedBytes?: (call: number, quality: number) => number;
  readonly undecodable?: boolean;
  readonly pngThrows?: boolean;
  readonly encodeThrows?: boolean;
}) {
  const measured: File[] = [];
  const encodedPng: ImageSize[] = [];
  const encoded: { size: ImageSize; quality: number }[] = [];
  const codec: CanvasImageCodec = {
    async measure(file) {
      if (options.undecodable === true) throw new Error("no bitmap for these bytes");
      measured.push(file);
      return options.size;
    },
    async encodePng(_file, size) {
      if (options.pngThrows === true) throw new Error("the canvas encoded no image");
      const call = encodedPng.length;
      encodedPng.push(size);
      return new Uint8Array(options.pngBytes?.(call) ?? ATTACHMENT_MAX_IMAGE_BYTES);
    },
    async encodeJpeg(_file, size, quality) {
      if (options.encodeThrows === true) throw new Error("the canvas encoded no image");
      const bytes = options.encodedBytes?.(encoded.length, quality) ?? ATTACHMENT_MAX_IMAGE_BYTES;
      encoded.push({ size, quality });
      return new Uint8Array(bytes);
    },
  };
  return { codec, measured, encodedPng, encoded };
}

describe("toSubmitAttachments", () => {
  it("strips the data URL header and keeps the mime type for an image", () => {
    expect(
      toSubmitAttachments([
        {
          id: "img-1",
          name: "cat.png",
          kind: "image",
          dataUrl: `data:image/png;base64,${PNG_1X1}`,
        },
      ]),
    ).toEqual([{ kind: "image", name: "cat.png", mimeType: "image/png", data: PNG_1X1 }]);
  });

  it("sends a text file as its name and text", () => {
    expect(
      toSubmitAttachments([{ id: "notes", name: "notes.md", kind: "text", text: "# hi" }]),
    ).toEqual([{ kind: "text", name: "notes.md", text: "# hi" }]);
  });

  it("travels as text when an image carries no decodable data URL", () => {
    expect(
      toSubmitAttachments([
        { id: "odd", name: "odd.png", kind: "image", dataUrl: "https://x/odd.png" },
      ]),
    ).toEqual([{ kind: "text", name: "odd.png", text: "" }]);
  });

  it("keeps the whole batch, in order", () => {
    const attachments: ChatAttachment[] = [
      { id: "a", name: "a.txt", kind: "text", text: "a" },
      { id: "b", name: "b.png", kind: "image", dataUrl: `data:image/png;base64,${PNG_1X1}` },
    ];

    expect(toSubmitAttachments(attachments).map((file) => file.kind)).toEqual(["text", "image"]);
  });
});

describe("attachmentPayloadBytes", () => {
  it("counts an image's decoded bytes and a text attachment's UTF-8 length", () => {
    expect(
      attachmentPayloadBytes({
        id: "i",
        name: "i.png",
        kind: "image",
        size: 999,
        dataUrl: "data:image/png;base64,AQID",
      }),
    ).toBe(3);
    expect(
      attachmentPayloadBytes({ id: "t", name: "t.md", kind: "text", size: 999, text: "héllo" }),
    ).toBe(6);
  });

  it("falls back to the recorded size when an image carries no decodable data URL", () => {
    expect(
      attachmentPayloadBytes({ id: "i", name: "i.png", kind: "image", size: 512, dataUrl: "nope" }),
    ).toBe(512);
  });
});

describe("readFilesAsAttachments", () => {
  it("passes a legal image through byte for byte, decoding nothing else", async () => {
    const { codec, encoded } = fakeCodec({ size: { width: 800, height: 600 } });
    const file = imageFile("dot.png");

    const result = await readFilesAsAttachments([file], { codec });

    expect(result.rejected).toEqual([]);
    expect(result.accepted).toHaveLength(1);
    const accepted = result.accepted[0];
    expect(accepted?.kind).toBe("image");
    expect(accepted?.id).toBe(`dot.png-${PNG_BYTES.length}`);
    expect(accepted?.size).toBe(PNG_BYTES.length);
    // The same bytes the file carries, not a re-encode.
    expect(accepted?.dataUrl).toBe(`data:image/png;base64,${PNG_1X1}`);
    expect(encoded).toHaveLength(0);
  });

  it("passes an animated GIF inside the limits through untouched", async () => {
    const { codec, encoded } = fakeCodec({ size: { width: 300, height: 200 } });
    const file = imageFile("anim.gif", "image/gif");

    const result = await readFilesAsAttachments([file], { codec });

    expect(result.accepted[0]?.dataUrl).toMatch(/^data:image\/gif;base64,/);
    expect(encoded).toHaveLength(0);
  });

  it("downscales an oversized PNG source as PNG when it fits, keeping its alpha", async () => {
    const { codec, encodedPng, encoded } = fakeCodec({
      size: { width: 4000, height: 3000 },
      pngBytes: () => 500_000,
    });
    const file = imageFile("diagram.png", "image/png", new Uint8Array(8));

    const result = await readFilesAsAttachments([file], { codec });

    expect(result.rejected).toEqual([]);
    const accepted = result.accepted[0];
    expect(accepted?.kind).toBe("image");
    expect(accepted?.size).toBe(500_000);
    expect(accepted?.dataUrl).toMatch(/^data:image\/png;base64,/);
    expect(encodedPng).toEqual([{ width: 2000, height: 1500 }]);
    expect(encoded).toHaveLength(0);
  });

  it("falls back to the JPEG ladder when the scaled PNG is still too large", async () => {
    const { codec, encodedPng, encoded } = fakeCodec({
      size: { width: 4000, height: 3000 },
      pngBytes: () => 1_500_000,
      encodedBytes: () => 500_000,
    });
    const file = imageFile("photo.png", "image/png", new Uint8Array(8));

    const result = await readFilesAsAttachments([file], { codec });

    expect(result.rejected).toEqual([]);
    const accepted = result.accepted[0];
    expect(accepted?.size).toBe(500_000);
    expect(accepted?.dataUrl).toMatch(/^data:image\/jpeg;base64,/);
    expect(encodedPng).toEqual([{ width: 2000, height: 1500 }]);
    expect(encoded).toEqual([{ size: { width: 2000, height: 1500 }, quality: 0.9 }]);
  });

  it("normalizes a non-PNG source with the JPEG ladder only", async () => {
    const { codec, encodedPng, encoded } = fakeCodec({
      size: { width: 4000, height: 3000 },
      encodedBytes: () => 500_000,
    });
    const file = imageFile("photo.webp", "image/webp", new Uint8Array(8));

    const result = await readFilesAsAttachments([file], { codec });

    expect(result.accepted[0]?.dataUrl).toMatch(/^data:image\/jpeg;base64,/);
    expect(encodedPng).toHaveLength(0);
    expect(encoded).toEqual([{ size: { width: 2000, height: 1500 }, quality: 0.9 }]);
  });

  it("walks the JPEG quality ladder until an encode fits the per-image cap", async () => {
    const { codec, encodedPng, encoded } = fakeCodec({
      size: { width: 4000, height: 3000 },
      pngBytes: () => 1_500_000,
      encodedBytes: (call) => (call === 0 ? 1_500_000 : 900_000),
    });
    const file = imageFile("photo.png", "image/png", new Uint8Array(8));

    const result = await readFilesAsAttachments([file], { codec });

    expect(result.rejected).toEqual([]);
    expect(result.accepted[0]?.size).toBe(900_000);
    expect(result.accepted[0]?.size).toBeLessThanOrEqual(ATTACHMENT_MAX_IMAGE_BYTES);
    // The too-large PNG was tried once before the ladder started.
    expect(encodedPng).toHaveLength(1);
    expect(encoded.map((call) => call.quality)).toEqual([0.9, 0.8]);
    // Every rung draws the same scaled size.
    expect(encoded[1]?.size).toEqual({ width: 2000, height: 1500 });
  });

  it("refuses an image still over the cap after the ladder, naming its size", async () => {
    const { codec, encodedPng, encoded } = fakeCodec({
      size: { width: 4000, height: 3000 },
      pngBytes: () => 1_500_000,
      encodedBytes: () => 1_500_000,
    });
    const file = imageFile("huge.png", "image/png", new Uint8Array(8));

    const result = await readFilesAsAttachments([file], { codec });

    expect(result.accepted).toEqual([]);
    expect(result.rejected).toEqual([
      { name: "huge.png", reason: "too large (1465KB > 977KB limit after resizing)" },
    ]);
    // Refused rather than truncated, after the PNG attempt and every ladder rung.
    expect(encodedPng).toHaveLength(1);
    expect(encoded.map((call) => call.quality)).toEqual([0.9, 0.8, 0.7]);
  });

  it("spends the per-submission total across the batch, naming the running total", async () => {
    const { codec } = fakeCodec({ size: { width: 800, height: 600 } });
    const files = ["a.png", "b.png", "c.png"].map((name) =>
      imageFile(name, "image/png", new Uint8Array(850_000)),
    );

    const result = await readFilesAsAttachments(files, { codec });

    expect(result.accepted.map((file) => file.name)).toEqual(["a.png", "b.png"]);
    expect(result.rejected).toEqual([
      { name: "c.png", reason: "too large (2490KB total > 2344KB limit)" },
    ]);
  });

  it("refuses a file that would overflow the draft's already attached bytes", async () => {
    const { codec } = fakeCodec({ size: { width: 800, height: 600 } });
    const file = imageFile("next.png", "image/png", new Uint8Array(900_000));

    const result = await readFilesAsAttachments([file], { codec, existingBytes: 2_000_000 });

    expect(result.accepted).toEqual([]);
    expect(result.rejected).toEqual([
      { name: "next.png", reason: "too large (2832KB total > 2344KB limit)" },
    ]);
  });

  it("accepts a submission exactly at the total, since the cap is exceeded not reached", async () => {
    const { codec } = fakeCodec({ size: { width: 800, height: 600 } });
    const file = imageFile("edge.png", "image/png", new Uint8Array(ATTACHMENT_MAX_IMAGE_BYTES));

    const result = await readFilesAsAttachments([file], {
      codec,
      existingBytes: ATTACHMENT_MAX_TOTAL_BYTES - ATTACHMENT_MAX_IMAGE_BYTES,
    });

    expect(result.rejected).toEqual([]);
    expect(result.accepted[0]?.size).toBe(ATTACHMENT_MAX_IMAGE_BYTES);
  });

  it("refuses a binary file and names the type", async () => {
    const result = await readFilesAsAttachments([
      new File([new Uint8Array(4)], "report.pdf", { type: "application/pdf" }),
      new File([new Uint8Array(4)], "sheet.xlsx", {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      }),
      new File([new Uint8Array(4)], "bundle.zip", { type: "application/zip" }),
    ]);

    expect(result.accepted).toEqual([]);
    expect(result.rejected).toEqual([
      { name: "report.pdf", reason: "unsupported file type (application/pdf)" },
      {
        name: "sheet.xlsx",
        reason:
          "unsupported file type (application/vnd.openxmlformats-officedocument.spreadsheetml.sheet)",
      },
      { name: "bundle.zip", reason: "unsupported file type (application/zip)" },
    ]);
  });

  it("refuses an image type outside the four raster types as an unsupported image", async () => {
    const { codec, measured } = fakeCodec({ size: { width: 10, height: 10 } });
    const svg = new File(["<svg/>"], "icon.svg", { type: "image/svg+xml" });

    const result = await readFilesAsAttachments([svg], { codec });

    expect(result.accepted).toEqual([]);
    expect(result.rejected).toEqual([
      { name: "icon.svg", reason: "unsupported image type (image/svg+xml)" },
    ]);
    expect(measured).toHaveLength(0);
  });

  it("refuses a file the browser reported no type for", async () => {
    const result = await readFilesAsAttachments([new File(["mystery"], "mystery", { type: "" })]);

    expect(result.rejected).toEqual([
      { name: "mystery", reason: "unsupported file type (no type)" },
    ]);
  });

  it("keeps the accepted text MIME set unchanged", async () => {
    const types = [
      "text/plain",
      "text/markdown",
      "text/csv",
      "text/x-python",
      "application/json",
      "application/xml",
      "application/xhtml+xml",
      "application/javascript",
      "application/typescript",
      "application/x-yaml",
      "application/yaml",
      "application/toml",
      "application/x-sh",
    ];
    const files = types.map((type, index) => textFile(`file-${index}`, `body ${index}`, type));

    const result = await readFilesAsAttachments(files);

    expect(result.rejected).toEqual([]);
    expect(result.accepted.map((file) => file.kind)).toEqual(types.map(() => "text"));
  });

  it("refuses an image no canvas can decode", async () => {
    const { codec } = fakeCodec({ size: { width: 10, height: 10 }, undecodable: true });
    const file = imageFile("broken.png");

    const result = await readFilesAsAttachments([file], { codec });

    expect(result.rejected).toEqual([{ name: "broken.png", reason: "could not decode image" }]);
  });

  it("refuses an image whose PNG re-encode the canvas failed", async () => {
    const { codec } = fakeCodec({
      size: { width: 4000, height: 3000 },
      pngThrows: true,
    });
    const file = imageFile("odd.png", "image/png", new Uint8Array(8));

    const result = await readFilesAsAttachments([file], { codec });

    expect(result.rejected).toEqual([{ name: "odd.png", reason: "could not re-encode image" }]);
  });

  it("rejects an over-limit text file against the text limit", async () => {
    const notes = textFile("notes.txt", "x".repeat(60_000));

    const result = await readFilesAsAttachments([notes]);

    expect(result.accepted).toEqual([]);
    expect(result.rejected).toEqual([
      { name: "notes.txt", reason: "too large (59KB > 49KB limit)" },
    ]);
  });

  it("keeps the first 32,000 characters and ids the file by name and size", async () => {
    const content = `${"a".repeat(40_000)}TAIL`;
    const big = textFile("big.txt", content);

    const result = await readFilesAsAttachments([big]);

    expect(result.rejected).toEqual([]);
    expect(result.accepted).toHaveLength(1);
    const accepted = result.accepted[0];
    expect(accepted?.id).toBe(`big.txt-${content.length}`);
    expect(accepted?.size).toBe(content.length);
    expect(accepted?.text?.length).toBe(ATTACHMENT_TEXT_MAX_CHARS);
    expect(accepted?.text?.includes("TAIL")).toBe(false);
  });

  it("reads every file in a batch instead of silently slicing to 5", async () => {
    const { codec } = fakeCodec({ size: { width: 10, height: 10 } });
    const files = Array.from({ length: 6 }, (_, index) => imageFile(`dot-${index}.png`));

    const result = await readFilesAsAttachments(files, { codec });

    expect(result.accepted).toHaveLength(6);
  });
});

describe("appendAttachments", () => {
  const attachment = (id: string): ChatAttachment => ({ id, name: `${id}.txt`, kind: "text" });

  it("keeps the first batch when a second is picked", () => {
    expect(appendAttachments([attachment("a"), attachment("b")], [attachment("c")])).toEqual({
      next: [attachment("a"), attachment("b"), attachment("c")],
      dropped: [],
    });
  });

  it("drops files beyond the 5-file cap", () => {
    const current = [
      attachment("a"),
      attachment("b"),
      attachment("c"),
      attachment("d"),
      attachment("e"),
    ];
    const { next, dropped } = appendAttachments(current, [attachment("f")]);

    expect(next).toHaveLength(5);
    expect(dropped).toEqual([attachment("f")]);
  });

  it("de-duplicates the same id within one append", () => {
    expect(appendAttachments([attachment("a")], [attachment("a"), attachment("b")])).toEqual({
      next: [attachment("a"), attachment("b")],
      dropped: [],
    });
  });
});

describe("appendAttachmentsWithinBudget", () => {
  const textAttachment = (id: string, bytes: number): ChatAttachment => ({
    id,
    name: `${id}.txt`,
    kind: "text",
    size: bytes,
    text: "x".repeat(bytes),
  });
  const imageAttachment = (id: string, decodedBytes: number): ChatAttachment => ({
    id,
    name: `${id}.png`,
    kind: "image",
    // The recorded file size is a lie on purpose: the decoded data URL is what the budget counts.
    size: 1,
    dataUrl: `data:image/png;base64,${btoa("x".repeat(decodedBytes))}`,
  });

  it("de-duplicates by id instead of counting the duplicate as overflow", () => {
    const current = [textAttachment("a", 1)];

    const { next, dropped } = appendAttachmentsWithinBudget(current, [
      textAttachment("a", 1),
      textAttachment("b", 1),
    ]);

    expect(next.map((attachment) => attachment.id)).toEqual(["a", "b"]);
    expect(dropped).toEqual([]);
  });

  it("drops files beyond the five-file cap, keeping every attachment the draft holds", () => {
    const current = Array.from({ length: ATTACHMENT_MAX_FILES }, (_, index) =>
      textAttachment(`held-${index}`, 1),
    );
    const overflow = [textAttachment("one", 2), textAttachment("two", 3)];

    const { next, dropped } = appendAttachmentsWithinBudget(current, overflow);

    expect(next.map((attachment) => attachment.id)).toEqual(
      current.map((attachment) => attachment.id),
    );
    expect(dropped).toEqual(overflow);
  });

  it("spends decoded text bytes against the total and accepts exactly the cap", () => {
    const kept = textAttachment("kept", ATTACHMENT_MAX_TOTAL_BYTES - 3);
    const fits = textAttachment("fits", 3);
    const over = textAttachment("over", 1);

    const { next, dropped } = appendAttachmentsWithinBudget([kept], [fits, over]);

    expect(next.map((attachment) => attachment.id)).toEqual(["kept", "fits"]);
    expect(dropped).toEqual([over]);
  });

  it("spends decoded image bytes from the data URL, not the recorded file size", () => {
    const kept = textAttachment("kept", ATTACHMENT_MAX_TOTAL_BYTES - 400_000);
    const fits = imageAttachment("fits", 400_000);
    const over = imageAttachment("over", 400_001);

    const { next, dropped } = appendAttachmentsWithinBudget([kept], [fits, over]);

    expect(next.map((attachment) => attachment.id)).toEqual(["kept", "fits"]);
    expect(dropped).toEqual([over]);
  });
});
