import {
  ATTACHMENT_MAX_FILES,
  ATTACHMENT_MAX_IMAGE_BYTES,
  ATTACHMENT_MAX_IMAGE_EDGE,
  ATTACHMENT_MAX_TEXT_BYTES,
  ATTACHMENT_MAX_TOTAL_BYTES,
  ATTACHMENT_TEXT_MAX_CHARS,
} from "@durable-agents/contracts";
import type { SubmitAttachment } from "@durable-agents/contracts";

/** The rail's caps live on the wire contract; re-exported so consumers keep this import path. */
export {
  ATTACHMENT_MAX_FILES,
  ATTACHMENT_MAX_IMAGE_BYTES,
  ATTACHMENT_MAX_IMAGE_EDGE,
  ATTACHMENT_MAX_TEXT_BYTES,
  ATTACHMENT_MAX_TOTAL_BYTES,
};

export type ChatAttachment = {
  id: string;
  name: string;
  kind: "text" | "image";
  /** What travels: an image's decoded payload bytes, a text file's source size. */
  size?: number;
  text?: string;
  dataUrl?: string;
};

/** One file the rail refused, with the reason it states. The reference keeps this private too. */
type AttachmentRejection = {
  name: string;
  reason: string;
};

export type AttachmentReadResult = {
  accepted: ChatAttachment[];
  rejected: AttachmentRejection[];
};

const DATA_URL_RE = /^data:([^;,]+);base64,(.+)$/i;

/** The reference's own data-URL header parse (`utils/chat-attachments.ts:35-41`), kept for the wire fold. */
function decodeDataUrl(dataUrl: string): { value: string; mimeType: string } | null {
  const match = DATA_URL_RE.exec(dataUrl);
  if (!match?.[1] || !match[2]) return null;
  return { value: match[2], mimeType: match[1] };
}

/** The harness's raster image types; every other `image/*` is refused as an unsupported image. */
const RASTER_IMAGE_MIMES: readonly string[] = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
];

/** Non-`text/*` document and script types a file picker reports for text files. */
const TEXT_APPLICATION_MIMES: readonly string[] = [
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

/** A file's lowercased media type without parameters; `""` when the browser reported none. */
function mimeTypeOf(file: File): string {
  const type = file.type.trim().toLowerCase();
  const semicolon = type.indexOf(";");
  return semicolon === -1 ? type : type.slice(0, semicolon).trim();
}

function isTextMime(mimeType: string): boolean {
  return mimeType.startsWith("text/") || TEXT_APPLICATION_MIMES.includes(mimeType);
}

/** Integer KB, the unit the cap reasons and the reference's own toast already use. */
function kb(bytes: number): string {
  return `${Math.round(bytes / 1024)}KB`;
}

function textBytes(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

/** Base64's decoded length without materializing the bytes: the quantity the caps count. */
function base64DecodedLength(value: string): number {
  if (value.length === 0) return 0;
  const padding = value.endsWith("==") ? 2 : value.endsWith("=") ? 1 : 0;
  return Math.floor((value.length * 3) / 4) - padding;
}

function unsupportedFileType(mimeType: string): string {
  return `unsupported file type (${mimeType.length === 0 ? "no type" : mimeType})`;
}

function tooLargeAfterResizing(bytes: number): string {
  return `too large (${kb(bytes)} > ${kb(ATTACHMENT_MAX_IMAGE_BYTES)} limit after resizing)`;
}

function tooLargeTotal(bytes: number): string {
  return `too large (${kb(bytes)} total > ${kb(ATTACHMENT_MAX_TOTAL_BYTES)} limit)`;
}

/** The intrinsic size of one decodable image, in pixels. */
export type ImageSize = { readonly width: number; readonly height: number };

/** Encoded image bytes backed by a plain ArrayBuffer, the shape a Blob accepts. */
export type ImageBytes = Uint8Array<ArrayBuffer>;

/**
 * The browser-only half of image normalization, kept behind a seam so the decision logic
 * runs in Vitest (which has no canvas): the page uses the default codec, a test supplies
 * its own.
 */
export type CanvasImageCodec = {
  /** Decode the file and report its intrinsic size, with EXIF orientation applied. */
  measure(file: File): Promise<ImageSize>;
  /** Draw the decoded image at exactly `size` and encode it as lossless PNG. */
  encodePng(file: File, size: ImageSize): Promise<ImageBytes>;
  /** Draw the decoded image at exactly `size` and encode it as JPEG at `quality`. */
  encodeJpeg(file: File, size: ImageSize, quality: number): Promise<ImageBytes>;
};

/**
 * The one canvas step, named so the module's only untested code is small: decode the
 * first frame (an animated GIF/WebP normalized this way keeps it), draw it scaled, encode
 * in the requested format. `quality` is JPEG's alone; PNG is lossless and ignores it.
 */
async function encodeWithCanvas(
  file: File,
  size: ImageSize,
  mimeType: string,
  quality?: number,
): Promise<ImageBytes> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  try {
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext("2d");
    if (context === null) throw new Error("a 2d canvas context is required to normalize an image");
    context.drawImage(bitmap, 0, 0, size.width, size.height);
    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve, mimeType, quality);
    });
    if (blob === null) throw new Error("the canvas encoded no image");
    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    bitmap.close();
  }
}

/** The seam's default: the page's own canvas, no dependency. */
const browserCanvasCodec: CanvasImageCodec = {
  async measure(file) {
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    try {
      return { width: bitmap.width, height: bitmap.height };
    } finally {
      bitmap.close();
    }
  },
  encodePng: (file, size) => encodeWithCanvas(file, size, "image/png"),
  encodeJpeg: (file, size, quality) => encodeWithCanvas(file, size, "image/jpeg", quality),
};

/** JPEG qualities tried in order until one encode fits the per-image cap. */
const NORMALIZE_QUALITIES = [0.9, 0.8, 0.7] as const;

type NormalizedImage = {
  readonly bytes: ImageBytes;
  readonly mimeType: string;
  readonly width: number;
  readonly height: number;
};

type ImageNormalizeResult =
  | { readonly ok: true; readonly image: NormalizedImage }
  | { readonly ok: false; readonly reason: string };

/** Scale to the longest edge; a source inside it keeps its exact size. */
function scaledSize(width: number, height: number, maxEdge: number): ImageSize {
  const longest = Math.max(width, height);
  if (longest <= maxEdge) return { width, height };
  const scale = maxEdge / longest;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

function encodedAt(bytes: ImageBytes, size: ImageSize, mimeType: string): ImageNormalizeResult {
  return {
    ok: true,
    image: { bytes, mimeType, width: size.width, height: size.height },
  };
}

/**
 * The decision half of normalization: an image inside both caps passes through byte for
 * byte. Otherwise a PNG source is first re-encoded as PNG at the scaled edge, so a
 * transparent diagram keeps its alpha when the PNG fits; any other source, and a PNG too
 * large as PNG, takes the JPEG quality ladder and keeps the first encode that fits. When
 * every rung misses, the smallest encode comes back and the reader refuses it with its
 * size rather than truncating.
 */
async function normalizeImage(
  file: File,
  mimeType: string,
  codec: CanvasImageCodec,
): Promise<ImageNormalizeResult> {
  let source: ImageSize;
  try {
    source = await codec.measure(file);
  } catch {
    // Bytes no canvas can decode have no edge to measure and no image the model could read.
    return { ok: false, reason: "could not decode image" };
  }
  if (
    Math.max(source.width, source.height) <= ATTACHMENT_MAX_IMAGE_EDGE &&
    file.size <= ATTACHMENT_MAX_IMAGE_BYTES
  ) {
    return {
      ok: true,
      image: {
        bytes: new Uint8Array(await file.arrayBuffer()),
        mimeType,
        width: source.width,
        height: source.height,
      },
    };
  }
  const target = scaledSize(source.width, source.height, ATTACHMENT_MAX_IMAGE_EDGE);
  try {
    if (mimeType === "image/png") {
      const png = await codec.encodePng(file, target);
      if (png.byteLength <= ATTACHMENT_MAX_IMAGE_BYTES) return encodedAt(png, target, "image/png");
    }
    const [firstQuality, ...lowerQualities] = NORMALIZE_QUALITIES;
    let smallest = await codec.encodeJpeg(file, target, firstQuality);
    if (smallest.byteLength <= ATTACHMENT_MAX_IMAGE_BYTES)
      return encodedAt(smallest, target, "image/jpeg");
    for (const quality of lowerQualities) {
      const bytes = await codec.encodeJpeg(file, target, quality);
      if (bytes.byteLength < smallest.byteLength) smallest = bytes;
      if (bytes.byteLength <= ATTACHMENT_MAX_IMAGE_BYTES)
        return encodedAt(bytes, target, "image/jpeg");
    }
    return encodedAt(smallest, target, "image/jpeg");
  } catch {
    // The canvas refused the draw or the encode; the reader states the refusal for the file.
    return { ok: false, reason: "could not re-encode image" };
  }
}

/**
 * How the page reads a dropped or picked batch: split by MIME (never by extension), refuse
 * what the wire has no arm for, and normalize an image before it counts against the caps.
 */
export type AttachmentReadOptions = {
  /** Decoded payload bytes the draft already holds; the per-submission total includes them. */
  readonly existingBytes?: number;
  /** The canvas seam; the page uses the default and a test supplies a fake. */
  readonly codec?: CanvasImageCodec;
};

/** Decoded payload bytes one attachment adds: an image's base64 length, a text file's UTF-8 length. */
export function attachmentPayloadBytes(attachment: ChatAttachment): number {
  if (attachment.kind === "text") return textBytes(attachment.text ?? "");
  const source = attachment.dataUrl === undefined ? null : decodeDataUrl(attachment.dataUrl);
  return source === null ? (attachment.size ?? 0) : base64DecodedLength(source.value);
}

export async function readFilesAsAttachments(
  files: FileList | File[],
  options: AttachmentReadOptions = {},
): Promise<AttachmentReadResult> {
  const list = Array.from(files);
  const codec = options.codec ?? browserCanvasCodec;
  const accepted: ChatAttachment[] = [];
  const rejected: AttachmentRejection[] = [];
  let totalBytes = options.existingBytes ?? 0;
  for (const file of list) {
    const name = file.name;
    const mimeType = mimeTypeOf(file);
    if (mimeType.startsWith("image/")) {
      if (!RASTER_IMAGE_MIMES.includes(mimeType)) {
        rejected.push({ name, reason: `unsupported image type (${mimeType})` });
        continue;
      }
      const normalized = await normalizeImage(file, mimeType, codec);
      if (!normalized.ok) {
        rejected.push({ name, reason: normalized.reason });
        continue;
      }
      const { bytes } = normalized.image;
      if (bytes.byteLength > ATTACHMENT_MAX_IMAGE_BYTES) {
        rejected.push({ name, reason: tooLargeAfterResizing(bytes.byteLength) });
        continue;
      }
      if (totalBytes + bytes.byteLength > ATTACHMENT_MAX_TOTAL_BYTES) {
        rejected.push({ name, reason: tooLargeTotal(totalBytes + bytes.byteLength) });
        continue;
      }
      totalBytes += bytes.byteLength;
      accepted.push({
        id: `${name}-${file.size}`,
        name,
        kind: "image",
        size: bytes.byteLength,
        dataUrl: await readAsDataUrl(new Blob([bytes], { type: normalized.image.mimeType })),
      });
      continue;
    }
    if (!isTextMime(mimeType)) {
      rejected.push({ name, reason: unsupportedFileType(mimeType) });
      continue;
    }
    if (file.size > ATTACHMENT_MAX_TEXT_BYTES) {
      rejected.push({
        name,
        reason: `too large (${(file.size / 1024).toFixed(0)}KB > ${(ATTACHMENT_MAX_TEXT_BYTES / 1024).toFixed(0)}KB limit)`,
      });
      continue;
    }
    const text = (await file.text()).slice(0, ATTACHMENT_TEXT_MAX_CHARS);
    const bytes = textBytes(text);
    if (totalBytes + bytes > ATTACHMENT_MAX_TOTAL_BYTES) {
      rejected.push({ name, reason: tooLargeTotal(totalBytes + bytes) });
      continue;
    }
    totalBytes += bytes;
    accepted.push({
      id: `${name}-${file.size}`,
      name,
      kind: "text",
      size: file.size,
      text,
    });
  }
  return { accepted, rejected };
}

/**
 * The wire shape one submission carries. The host folds these into the durable input
 * (the page does no folding), so the `Attached file:`/`Attached image:` labels are the
 * host's business; an image whose data URL cannot be decoded travels as its text file,
 * exactly as the reference's own fold falls back.
 */
export function toSubmitAttachments(attachments: readonly ChatAttachment[]): SubmitAttachment[] {
  const submit: SubmitAttachment[] = [];
  for (const file of attachments) {
    if (file.kind === "image" && file.dataUrl !== undefined) {
      const source = decodeDataUrl(file.dataUrl);
      if (source !== null) {
        submit.push({
          kind: "image",
          name: file.name,
          mimeType: source.mimeType,
          data: source.value,
        });
        continue;
      }
    }
    submit.push({ kind: "text", name: file.name, text: file.text ?? "" });
  }
  return submit;
}

export function appendAttachments(
  current: ChatAttachment[],
  incoming: ChatAttachment[],
): { next: ChatAttachment[]; dropped: ChatAttachment[] } {
  const seen = new Set(current.map((attachment) => attachment.id));
  const next = [...current];
  const dropped: ChatAttachment[] = [];
  for (const attachment of incoming) {
    if (seen.has(attachment.id)) continue;
    if (next.length >= ATTACHMENT_MAX_FILES) {
      dropped.push(attachment);
      continue;
    }
    seen.add(attachment.id);
    next.push(attachment);
  }
  return { next, dropped };
}

/**
 * Append a read batch to the draft that exists when it lands, enforcing both caps against
 * that draft. `readFilesAsAttachments` spends the bytes it reads, but a read is
 * asynchronous: another pick may have spent part of the same total by the time this one
 * completes, so the budget is re-checked here instead of trusting the read's
 * `existingBytes`. An attachment the draft already holds is never dropped; a file that no
 * longer fits is the overflow the caller reports. A duplicate id is skipped silently, the
 * way `appendAttachments` treats it.
 */
export function appendAttachmentsWithinBudget(
  current: readonly ChatAttachment[],
  incoming: readonly ChatAttachment[],
): { next: ChatAttachment[]; dropped: ChatAttachment[] } {
  const seen = new Set(current.map((attachment) => attachment.id));
  const next = [...current];
  const dropped: ChatAttachment[] = [];
  let totalBytes = current.reduce(
    (total, attachment) => total + attachmentPayloadBytes(attachment),
    0,
  );
  for (const attachment of incoming) {
    if (seen.has(attachment.id)) continue;
    const bytes = attachmentPayloadBytes(attachment);
    if (next.length >= ATTACHMENT_MAX_FILES || totalBytes + bytes > ATTACHMENT_MAX_TOTAL_BYTES) {
      dropped.push(attachment);
      continue;
    }
    seen.add(attachment.id);
    next.push(attachment);
    totalBytes += bytes;
  }
  return { next, dropped };
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${unitValue(bytes / 1024)} KB`;
  return `${unitValue(bytes / (1024 * 1024))} MB`;
}

function unitValue(value: number): string {
  return value >= 10 ? String(Math.round(value)) : String(Math.round(value * 10) / 10);
}

export function fileExtension(name: string): string {
  const dot = name.lastIndexOf(".");
  if (dot <= 0 || dot === name.length - 1) return "";
  return name
    .slice(dot + 1)
    .toUpperCase()
    .slice(0, 8);
}

function readAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
    reader.onerror = () => reject(reader.error ?? new Error("Failed to read file"));
    reader.readAsDataURL(blob);
  });
}
