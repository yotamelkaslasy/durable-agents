import { Type } from "typebox";

/**
 * The two kinds of file the composer can attach. The split is decided by MIME, never by
 * extension: only the harness's raster image types become `image`, and only a text MIME
 * becomes `text`. The wire's `text` arm carries no MIME, so the page's gate is the only
 * one a text file gets — the host cannot re-check what the wire does not carry.
 */
export const ATTACHMENT_KINDS = ["image", "text"] as const;

export type AttachmentKind = (typeof ATTACHMENT_KINDS)[number];

/**
 * One file the reader attached, as it travels to the host. An image carries base64
 * with no `data:` prefix; a text file carries its first `ATTACHMENT_TEXT_MAX_CHARS`
 * characters. The host folds these into the durable input it records, so the entry
 * says exactly what the model saw.
 */
export type SubmitAttachment =
  | {
      readonly kind: "image";
      readonly name: string;
      readonly mimeType: string;
      /** Base64, no `data:` prefix. */
      readonly data: string;
    }
  | { readonly kind: "text"; readonly name: string; readonly text: string };

/**
 * The rail's caps. The page applies them as a courtesy and the host enforces them
 * again, so a refused submission writes nothing rather than half of itself.
 *
 * The two byte caps are checked on the same quantity on both sides — a `File`'s size
 * becomes an image's decoded base64 length and a text file's UTF-8 length. Only
 * `ATTACHMENT_TEXT_MAX_CHARS` is the page's alone: it truncates what travels, which is
 * what keeps a text attachment under `ATTACHMENT_MAX_TEXT_BYTES` for the host as well.
 */
export const ATTACHMENT_MAX_FILES = 5;
export const ATTACHMENT_MAX_TEXT_BYTES = 50_000;
/**
 * Decoded bytes kept per image after normalization. A screenshot normalized to
 * `ATTACHMENT_MAX_IMAGE_EDGE` and re-encoded sits far below this; the cap exists so one
 * image cannot crowd out the frame budget, not so that phone photos are refused.
 */
export const ATTACHMENT_MAX_IMAGE_BYTES = 1_000_000;
/**
 * Decoded bytes kept across one submission's attachments. The page normalizes before it
 * sends, so this is the number that keeps a legal submit's base64 frame under the
 * gateway's 4 MiB frame cap: 2,400,000 decoded bytes encode to about 3.2 MB, leaving room
 * for the request envelope and the text parts.
 */
export const ATTACHMENT_MAX_TOTAL_BYTES = 2_400_000;
/**
 * Longest edge kept when an image is normalized, in pixels. The page downscales with the
 * browser's own canvas; the harness re-checks the same inline limits (2000 px, 4.5 MB) at
 * the request, so normalizing here is what keeps a large screenshot admissible.
 */
export const ATTACHMENT_MAX_IMAGE_EDGE = 2000;
/** Characters kept from a text file. The rest is dropped, as the reference drops it. */
export const ATTACHMENT_TEXT_MAX_CHARS = 32_000;

const [attachmentImage, attachmentText] = ATTACHMENT_KINDS;

/**
 * One file the reader attached. The host folds it into the durable input, so the
 * committed entry records exactly what the model saw: a text file as an
 * `Attached file:` block, an image as its label followed by the image part.
 */
export const AttachmentSchema = Type.Union([
  Type.Object({
    kind: Type.Literal(attachmentImage),
    name: Type.String(),
    mimeType: Type.String(),
    /** Base64, no `data:` prefix. */
    data: Type.String(),
  }),
  Type.Object({
    kind: Type.Literal(attachmentText),
    name: Type.String(),
    text: Type.String(),
  }),
]);
